import crypto from 'node:crypto';
import { Router } from 'express';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  areaCodeEnum,
  documentTemplates,
  normativeRules,
  organizationMemberships,
  organizations,
  procedureTypeEnum,
  processDocuments,
  processParticipants,
  processReturns,
  processTasks,
  processes,
  returnCategoryEnum,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  evaluateEntitlementGuard,
  recordAuditEvent,
} from '../services/entitlements.ts';
import {
  addBusinessHours,
  buildInitialProcessTasks,
  computeProcessDualClockSummary,
  DEFAULT_AREA_SLA_HOURS,
} from '../services/dual-clock.ts';
import {
  evaluateGenEligibility,
  getCurrentNormativeVersion,
  PROCEDURE_LABELS,
  SERCOP_04_RETENTION_THRESHOLD_USD,
  type RecommendedProcedure,
} from '../services/normative-engine.ts';
import { AREA_LABELS, evaluateParticipantAssignment } from '../services/sod-engine.ts';
import {
  buildCleanDocxBuffer,
  extractTextFromDocxBuffer,
  MAX_DOCX_UPLOAD_BYTES,
  renderDocxFromExistingTemplate,
  runNormativeAntivirus,
  STANDARD_TEMPLATE_VARIABLES,
} from '../services/template-antivirus.ts';
import { inspectEcuadorIdStructure } from '../services/ecuador-id-lookup.ts';

export const processesRouter = Router();

const SYSTEM_BASE_TEMPLATES: Array<{
  docType: string;
  name: string;
  isoCode: string;
  isOfficialSercopInalterable: boolean;
  bodyText: string;
}> = [
  {
    docType: 'INFORME_NECESIDAD',
    name: 'Informe de Necesidad (Base LOSNCP Oct 2025 / DE 193)',
    isoCode: 'BASE-LOSNCP-IN-2026',
    isOfficialSercopInalterable: false,
    bodyText: [
      'ENTIDAD CONTRATANTE: {{organization_name}} (RUC: {{organization_ruc}})',
      'EXPEDIENTE: {{process_code}} · CÓDIGO SOCE: {{soce_code}}',
      'FECHA DE EMISIÓN: {{generated_date}} · EJERCICIO FISCAL: {{fiscal_year}}',
      '',
      '1. OBJETO DE LA CONTRATACIÓN',
      '{{title}}',
      '{{object_description}}',
      '',
      '2. PROCEDIMIENTO RECOMENDADO Y JUSTIFICACIÓN CPC NIVEL 9',
      'Procedimiento vigente (LOSNCP Ref. Oct 2025): {{procedure_label}}',
      'Código CPC Nivel 9: {{cpc_code}}',
      'Justificación técnica del CPC: {{cpc_justification}}',
      'Presupuesto Referencial (sin IVA): {{budget_usd}}',
      '',
      '3. VERIFICACIÓN DE CUMPLIMIENTO NORMATIVO (2025/2026)',
      '- Se verifica cumplimiento del Perfil de Integridad vigente y control anti-fraccionamiento anual.',
      '- {{sercop_04_retention_clause}}',
      '- Marco normativo aplicado: {{normative_version}}.',
      '',
      '4. RESPONSABLE DE ELABORACIÓN',
      'Área actual del expediente: {{current_area}} (Fase: {{current_phase}}).',
    ].join('\n'),
  },
  {
    docType: 'TDR_ESPECIFICACIONES',
    name: 'Términos de Referencia / Especificaciones Técnicas (Alineado DE 461)',
    isoCode: 'BASE-LOSNCP-TDR-2026',
    isOfficialSercopInalterable: false,
    bodyText: [
      'TÉRMINOS DE REFERENCIA / ESPECIFICACIONES TÉCNICAS',
      'Entidad Contratante: {{organization_name}} (RUC: {{organization_ruc}})',
      'Expediente: {{process_code}} · Procedimiento: {{procedure_label}}',
      'CPC Nivel 9: {{cpc_code}} · Presupuesto Referencial: {{budget_usd}}',
      '',
      '1. ANTECEDENTES Y OBJETO',
      '{{title}}',
      '{{object_description}}',
      '',
      '2. REQUISITOS HABILITANTES Y PERFIL DE INTEGRIDAD',
      'El oferente deberá acreditar RUP habilitado para el CPC {{cpc_code}}, cumplimiento de obligaciones tributarias/patronales y Perfil de Integridad 2026 conforme normativa SERCOP.',
      '',
      '3. FORMA DE PAGO Y RETENCIÓN DECRETO EJECUTIVO 461',
      '{{sercop_04_retention_clause}}',
      '',
      '4. ADMINISTRACIÓN Y RECEPCIÓN (SEGREGACIÓN NCI 401-01)',
      'La recepción se efectuará con la intervención del Administrador del Contrato y un Técnico No Interviniente en la ejecución, separado del Guardalmacén.',
    ].join('\n'),
  },
  {
    docType: 'ACTA_RECEPCION',
    name: 'Acta de Entrega-Recepción (Con Control SoD NCI 401-01)',
    isoCode: 'BASE-LOSNCP-ACTA-2026',
    isOfficialSercopInalterable: false,
    bodyText: [
      'ACTA DE ENTREGA-RECEPCIÓN DEFINITIVA',
      'Entidad Contratante: {{organization_name}} (RUC: {{organization_ruc}})',
      'Expediente: {{process_code}} · Código SOCE: {{soce_code}}',
      'Fecha: {{generated_date}}',
      '',
      '1. DATOS DEL CONTRATO / ORDEN',
      'Objeto: {{title}}',
      'Procedimiento: {{procedure_label}} · CPC Nivel 9: {{cpc_code}}',
      'Monto Contratado / Referencial: {{budget_usd}}',
      'Contratista / Proveedor: {{awarded_supplier_name}} (RUC: {{awarded_supplier_ruc}})',
      '',
      '2. LIQUIDACIÓN Y CONTROL DE RETENCIÓN DE 461',
      '{{sercop_04_retention_clause}}',
      '',
      '3. CONSTANCIA DE SEGREGACIÓN DE FUNCIONES (NCI 401-01)',
      'Suscriben el Administrador del Contrato, el Técnico No Interviniente en la ejecución y el contratista, dejando constancia de recepción independiente del Guardalmacén.',
    ].join('\n'),
  },
];

async function ensureBaseTemplatesSeeded(): Promise<void> {
  const existing = await db
    .select({ id: documentTemplates.id })
    .from(documentTemplates)
    .where(isNull(documentTemplates.organizationId))
    .limit(1);

  if (existing.length > 0) return;

  for (const tpl of SYSTEM_BASE_TEMPLATES) {
    const scan = runNormativeAntivirus({ plainText: tpl.bodyText, docType: tpl.docType });
    const docxBuffer = await buildCleanDocxBuffer({
      title: tpl.name,
      isoCode: tpl.isoCode,
      bodyText: tpl.bodyText,
      values: {},
    });
    const stored = await storageAdapter.putObject(
      `templates/system/${tpl.isoCode.toLowerCase()}.docx`,
      docxBuffer,
    );

    await db.insert(documentTemplates).values({
      organizationId: null,
      docType: tpl.docType,
      name: tpl.name,
      isoCode: tpl.isoCode,
      isOfficialSercopInalterable: tpl.isOfficialSercopInalterable,
      storageKey: stored.storageKey,
      mappedVariables: scan.extractedVariables,
      antivirusStatus: scan.status,
      antivirusFindings: scan.findings,
    });
  }
}

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeDownloadFilename(name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return safe.endsWith('.docx') ? safe : `${safe}.docx`;
}

async function resolveAndAuthorizeProcess(processId: number, dbUserId: number) {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return { proc: null, allowed: false, isOrgAdmin: false };

  if (proc.organizationId) {
    const access = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    if (access.allowed) {
      return { proc, allowed: true, isOrgAdmin: access.isOrgAdmin };
    }
    // Portal 2: acceso acotado exclusivamente al expediente asignado vía participación/código
    const [participant] = await db
      .select({ id: processParticipants.id })
      .from(processParticipants)
      .where(
        and(
          eq(processParticipants.processId, processId),
          eq(processParticipants.userId, dbUserId),
        ),
      )
      .limit(1);
    return { proc, allowed: Boolean(participant), isOrgAdmin: false };
  }

  const isOwner = proc.ownerUserId === dbUserId;
  if (isOwner) {
    return { proc, allowed: true, isOrgAdmin: true };
  }

  const [participant] = await db
    .select({ id: processParticipants.id })
    .from(processParticipants)
    .where(
      and(
        eq(processParticipants.processId, processId),
        eq(processParticipants.userId, dbUserId),
      ),
    )
    .limit(1);

  return { proc, allowed: Boolean(participant), isOrgAdmin: false };
}

// ============================================================================
// PLANTILLAS INSTITUCIONALES (.docx) Y ANTIVIRUS NORMATIVO 2025/2026
// (Declaradas antes de /:id para evitar colisiones de ruta)
// ============================================================================

processesRouter.get('/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    await ensureBaseTemplatesSeeded();

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgIdRaw = req.query['orgId'] ? Number(req.query['orgId']) : null;
    const activeOrgId = orgIdRaw && Number.isInteger(orgIdRaw) && orgIdRaw > 0 ? orgIdRaw : null;

    if (activeOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, activeOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a las plantillas de esta organización.' });
        return;
      }
    }

    const rows = await db
      .select()
      .from(documentTemplates)
      .where(
        activeOrgId
          ? or(
              isNull(documentTemplates.organizationId),
              eq(documentTemplates.organizationId, activeOrgId),
            )
          : isNull(documentTemplates.organizationId),
      )
      .orderBy(desc(documentTemplates.updatedAt));

    res.json({
      templates: rows,
      standardVariables: STANDARD_TEMPLATE_VARIABLES,
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/processes/templates:', error);
    res.status(500).json({ error: 'No se pudieron consultar las plantillas institucionales.' });
  }
});

const scanPreviewSchema = z.object({
  docType: z.string().trim().min(2).max(80),
  fileBase64: z.string().max(4_800_000).optional(),
  rawText: z.string().max(150_000).optional(),
});

processesRouter.post('/templates/scan-preview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = scanPreviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos inválidos para escanear la plantilla.' });
      return;
    }

    let plainText = (parsed.data.rawText ?? '').trim();
    if (parsed.data.fileBase64) {
      const buffer = Buffer.from(parsed.data.fileBase64, 'base64');
      if (buffer.byteLength > MAX_DOCX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'El archivo .docx supera el máximo permitido de 3 MB.' });
        return;
      }
      plainText = await extractTextFromDocxBuffer(buffer);
    }

    if (!plainText) {
      res
        .status(400)
        .json({ error: 'Adjunta un archivo .docx o pega el texto de la plantilla para analizar.' });
      return;
    }

    const scan = runNormativeAntivirus({ plainText, docType: parsed.data.docType });
    res.json({ scan });
  } catch (error: unknown) {
    console.error('Error en POST /api/processes/templates/scan-preview:', error);
    const message = error instanceof Error ? error.message : 'No se pudo analizar el archivo .docx.';
    res.status(400).json({ error: message });
  }
});

const uploadTemplateSchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  docType: z.string().trim().min(2).max(80),
  name: z.string().trim().min(3).max(160),
  isoCode: z.string().trim().max(60).nullable().optional(),
  fileName: z.string().trim().max(180).optional(),
  fileBase64: z.string().max(4_800_000).optional(),
  rawText: z.string().max(150_000).optional(),
});

processesRouter.post('/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = uploadTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Revisa los campos de la plantilla institucional.' });
      return;
    }

    const { organizationId, docType, name, isoCode, fileBase64, rawText } = parsed.data;
    if (!organizationId) {
      res.status(400).json({
        error:
          'Selecciona una Entidad Contratante activa para registrar plantillas institucionales propias.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para cargar plantillas en esta organización.' });
      return;
    }

    let docxBuffer: Buffer;
    let plainText: string;

    if (fileBase64) {
      docxBuffer = Buffer.from(fileBase64, 'base64');
      if (docxBuffer.byteLength > MAX_DOCX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'El archivo .docx excede el límite de 3 MB.' });
        return;
      }
      plainText = await extractTextFromDocxBuffer(docxBuffer);
    } else if (rawText && rawText.trim().length >= 10) {
      plainText = rawText.trim();
      docxBuffer = await buildCleanDocxBuffer({
        title: name,
        isoCode: isoCode ?? null,
        bodyText: plainText,
        values: {},
      });
    } else {
      res.status(400).json({
        error: 'Debes subir un archivo Word (.docx) o ingresar el texto base de la plantilla.',
      });
      return;
    }

    const scan = runNormativeAntivirus({ plainText, docType });
    const uniqueKey = `templates/org-${organizationId}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}.docx`;
    const stored = await storageAdapter.putObject(uniqueKey, docxBuffer);

    const [created] = await db
      .insert(documentTemplates)
      .values({
        organizationId,
        docType: docType.toUpperCase(),
        name,
        isoCode: isoCode || null,
        isOfficialSercopInalterable: false,
        storageKey: stored.storageKey,
        mappedVariables: scan.extractedVariables,
        antivirusStatus: scan.status,
        antivirusFindings: scan.findings,
        updatedAt: new Date(),
      })
      .returning();

    await recordAuditEvent({
      organizationId,
      actorUserId: dbUser.id,
      action: 'TEMPLATE_UPLOADED_AND_SCANNED',
      entityType: 'document_template',
      entityId: String(created.id),
      details: {
        docType: created.docType,
        isoCode: created.isoCode,
        antivirusStatus: created.antivirusStatus,
        findingsCount: scan.findings.length,
        variablesCount: scan.extractedVariables.length,
        sha256Hash: stored.sha256Hash,
      },
    });

    res.status(201).json({ template: created, scan });
  } catch (error: unknown) {
    console.error('Error en POST /api/processes/templates:', error);
    const message = error instanceof Error ? error.message : 'No se pudo registrar la plantilla.';
    res.status(400).json({ error: message });
  }
});

// ============================================================================
// EXPEDIENTES MULTI-ÁREA: LISTAR Y CREAR
// ============================================================================

processesRouter.get('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgIdRaw = req.query['orgId'] ? Number(req.query['orgId']) : null;
    const activeOrgId = orgIdRaw && Number.isInteger(orgIdRaw) && orgIdRaw > 0 ? orgIdRaw : null;

    if (activeOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, activeOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a los expedientes de esta organización.' });
        return;
      }
    }

    let scopeCondition;
    if (activeOrgId) {
      scopeCondition = eq(processes.organizationId, activeOrgId);
    } else {
      const delegatedRows = await db
        .select({ processId: processParticipants.processId })
        .from(processParticipants)
        .where(eq(processParticipants.userId, dbUser.id));

      const delegatedIds = delegatedRows.map((r) => r.processId);
      scopeCondition =
        delegatedIds.length > 0
          ? or(eq(processes.ownerUserId, dbUser.id), inArray(processes.id, delegatedIds))
          : eq(processes.ownerUserId, dbUser.id);
    }

    const rows = await db
      .select()
      .from(processes)
      .where(scopeCondition)
      .orderBy(desc(processes.createdAt))
      .limit(50);

    const ids = rows.map((r) => r.id);

    const [allTasks, allParticipants, allReturns, allDocs] =
      ids.length > 0
        ? await Promise.all([
            db.select().from(processTasks).where(inArray(processTasks.processId, ids)),
            db.select().from(processParticipants).where(inArray(processParticipants.processId, ids)),
            db.select().from(processReturns).where(inArray(processReturns.processId, ids)),
            db.select().from(processDocuments).where(inArray(processDocuments.processId, ids)),
          ])
        : [[], [], [], []];

    const tasksByProc = new Map<number, typeof allTasks>();
    for (const t of allTasks) {
      const list = tasksByProc.get(t.processId) ?? [];
      list.push(t);
      tasksByProc.set(t.processId, list);
    }

    const partCount = new Map<number, number>();
    for (const p of allParticipants) {
      partCount.set(p.processId, (partCount.get(p.processId) ?? 0) + 1);
    }

    const returnsStats = new Map<number, { legal: number; internalPolicy: number; open: number }>();
    for (const r of allReturns) {
      const cur = returnsStats.get(r.processId) ?? { legal: 0, internalPolicy: 0, open: 0 };
      if (r.category === 'LEGAL') cur.legal += 1;
      if (r.category === 'INTERNAL_POLICY') cur.internalPolicy += 1;
      if (!r.resolvedAt) cur.open += 1;
      returnsStats.set(r.processId, cur);
    }

    const docCount = new Map<number, number>();
    for (const d of allDocs) {
      docCount.set(d.processId, (docCount.get(d.processId) ?? 0) + 1);
    }

    const items = rows.map((proc) => {
      const procTasks = tasksByProc.get(proc.id) ?? [];
      const dualClock = computeProcessDualClockSummary(procTasks);
      const ret = returnsStats.get(proc.id) ?? { legal: 0, internalPolicy: 0, open: 0 };

      return {
        id: proc.id,
        organizationId: proc.organizationId,
        entityRuc: proc.entityRuc,
        entityName: proc.entityName,
        workScope: proc.workScope,
        originMode: proc.originMode,
        code: proc.code,
        soceCode: proc.soceCode,
        title: proc.title,
        objectDescription: proc.objectDescription,
        procedureType: proc.procedureType,
        procedureLabel:
          PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
        cpcCode: proc.cpcCode,
        budgetUsd: Number(proc.budgetUsd),
        fiscalYear: proc.fiscalYear,
        currentPhase: proc.currentPhase,
        currentAreaCode: proc.currentAreaCode,
        currentAreaLabel: AREA_LABELS[proc.currentAreaCode] || proc.currentAreaCode,
        isGenProcess: proc.isGenProcess,
        requiresSercop04Retention: proc.requiresSercop04Retention,
        internalPolicyExtraHours: Number(proc.internalPolicyExtraHours),
        status: proc.status,
        participantCount: partCount.get(proc.id) ?? 0,
        documentCount: docCount.get(proc.id) ?? 0,
        returnsSummary: ret,
        dualClock,
        createdAt: proc.createdAt.toISOString(),
      };
    });

    res.json({ processes: items });
  } catch (error: unknown) {
    console.error('Error en GET /api/processes:', error);
    res.status(500).json({ error: 'No se pudieron listar los expedientes.' });
  }
});

const createProcessSchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  entityRuc: z
    .string()
    .trim()
    .regex(/^\d{13}$/, 'El RUC de la entidad contratante debe tener exactamente 13 dígitos.')
    .nullable()
    .optional(),
  entityName: z.string().trim().max(180).nullable().optional(),
  workScope: z.enum(['INSTITUTIONAL_WORK', 'PERSONAL_DRAFT']).default('INSTITUTIONAL_WORK'),
  title: z.string().trim().min(5).max(200),
  objectDescription: z.string().trim().min(5).max(2000),
  soceCode: z.string().trim().max(60).nullable().optional(),
  procedureType: z.enum(procedureTypeEnum.enumValues),
  cpcCode: z.string().trim().regex(/^\d{5,9}$/, 'El CPC debe tener entre 5 y 9 dígitos numéricos.'),
  cpcJustification: z.string().trim().max(1000).default(''),
  budgetUsd: z.number().positive().max(1_000_000_000),
  fiscalYear: z.number().int().min(2025).max(2030).default(new Date().getFullYear()),
  isGenProcess: z.boolean().default(false),
  awardedSupplierRuc: z.string().trim().max(13).nullable().optional(),
  awardedSupplierName: z.string().trim().max(160).nullable().optional(),
});

processesRouter.post('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = createProcessSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para abrir el expediente.',
      });
      return;
    }

    const input = parsed.data;
    let orgRecord: typeof organizations.$inferSelect | null = null;

    if (input.organizationId) {
      const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, input.organizationId))
        .limit(1);
      orgRecord = org ?? null;
    }

    // Guardia real de cuota de expedientes activos (Bloque 9: limit.max_processes)
    const [{ count: existingProcCountRaw }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(processes)
      .where(
        input.organizationId
          ? eq(processes.organizationId, input.organizationId)
          : eq(processes.ownerUserId, dbUser.id),
      );
    const quotaCheck = await evaluateEntitlementGuard({
      userId: dbUser.id,
      activeOrgId: input.organizationId ?? null,
      featureKey: 'limit.max_processes',
      currentUsage: existingProcCountRaw ?? 0,
      featureLabel: 'Límite de expedientes activos',
    });
    if (!quotaCheck.allowed) {
      res.status(quotaCheck.httpStatus).json({
        error: quotaCheck.message,
        code: quotaCheck.code,
        limit: quotaCheck.limit,
        currentUsage: quotaCheck.currentUsage,
      });
      return;
    }

    // Identificación institucional obligatoria (llave del puente bidireccional por RUC)
    let resolvedEntityRuc: string | null = null;
    let resolvedEntityName: string | null = null;

    if (orgRecord && orgRecord.type === 'ENTITY') {
      resolvedEntityRuc = orgRecord.ruc;
      resolvedEntityName = orgRecord.name;
    } else {
      const candidateRuc = (input.entityRuc ?? '').trim();
      if (!candidateRuc) {
        res.status(400).json({
          error:
            'Ingresa el RUC de 13 dígitos de la entidad contratante para abrir el expediente y mantener trazabilidad institucional.',
        });
        return;
      }
      const rucInspection = inspectEcuadorIdStructure(candidateRuc);
      if (
        !rucInspection.validFormat ||
        !rucInspection.validChecksum ||
        rucInspection.idType !== 'RUC'
      ) {
        res.status(400).json({
          error:
            'El RUC de la entidad contratante no supera la validación oficial de 13 dígitos.',
        });
        return;
      }
      resolvedEntityRuc = candidateRuc;
      resolvedEntityName = input.entityName?.trim() || null;
    }

    const originMode =
      orgRecord && orgRecord.type === 'ENTITY' ? 'ENTITY_DIRECT' : 'INDIVIDUAL_DIRECT';

    // Validación dura de GEN si intenta abrir proceso bajo Giro Específico de Negocio
    if (input.isGenProcess || input.procedureType === 'GIRO_ESPECIFICO_NEGOCIO') {
      const genCheck = await evaluateGenEligibility(input.organizationId ?? null, input.cpcCode);
      if (!genCheck.allowed) {
        res.status(409).json({
          error: `Carril GEN bloqueado: ${genCheck.blockingReasons.join(' ')}`,
          genEvaluation: genCheck,
        });
        return;
      }
    }

    const currentVersion = await getCurrentNormativeVersion();
    if (!currentVersion) {
      res.status(500).json({ error: 'No se encontró versión normativa vigente.' });
      return;
    }

    const procCode = `EXP-${input.fiscalYear}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const taskSeeds = buildInitialProcessTasks({
      procedureType: input.procedureType,
      slaConfig: orgRecord?.internalSlaConfig ?? DEFAULT_AREA_SLA_HOURS,
      holidayCalendar: orgRecord?.holidayCalendar ?? [],
    });

    const firstTask = taskSeeds[0];
    const lastTask = taskSeeds[taskSeeds.length - 1];

    const created = await db.transaction(async (tx) => {
      const [insertedProc] = await tx
        .insert(processes)
        .values({
          organizationId: input.organizationId ?? null,
          ownerUserId: dbUser.id,
          entityRuc: resolvedEntityRuc,
          entityName: resolvedEntityName,
          workScope: input.workScope,
          originMode,
          code: procCode,
          soceCode: input.soceCode || null,
          title: input.title,
          objectDescription: input.objectDescription,
          procedureType: input.procedureType,
          normativeVersionId: currentVersion.id,
          cpcCode: input.cpcCode,
          cpcJustification: input.cpcJustification,
          budgetUsd: input.budgetUsd.toFixed(2),
          fiscalYear: input.fiscalYear,
          currentPhase: firstTask ? firstTask.phase : 'PREPARATORIA',
          currentAreaCode: firstTask ? firstTask.areaCode : 'REQUIRENTE',
          isGenProcess: input.isGenProcess || input.procedureType === 'GIRO_ESPECIFICO_NEGOCIO',
          awardedSupplierRuc: input.awardedSupplierRuc || null,
          awardedSupplierName: input.awardedSupplierName || null,
          legalDueAt: lastTask ? lastTask.legalDueAt : null,
          internalSlaDueAt: firstTask ? firstTask.slaDueAt : null,
          requiresSercop04Retention: input.budgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD,
          status: 'ACTIVE',
        })
        .returning();

      if (taskSeeds.length > 0) {
        await tx.insert(processTasks).values(
          taskSeeds.map((t, index) => ({
            processId: insertedProc.id,
            phase: t.phase,
            areaCode: t.areaCode,
            title: t.title,
            parallelGroup: t.parallelGroup,
            sequenceOrder: t.sequenceOrder,
            status: t.status,
            assignedUserId: index === 0 ? dbUser.id : null,
            enteredAt: t.enteredAt,
            slaDueAt: t.slaDueAt,
            legalDueAt: t.legalDueAt,
          })),
        );
      }

      await tx
        .insert(processParticipants)
        .values({
          processId: insertedProc.id,
          userId: dbUser.id,
          areaCode: 'REQUIRENTE',
          processRole: 'Responsable de Área Requirente (Apertura)',
          hasVote: true,
        })
        .onConflictDoNothing();

      return insertedProc;
    });

    await recordAuditEvent({
      organizationId: created.organizationId,
      processId: created.id,
      actorUserId: dbUser.id,
      actorAreaCode: 'REQUIRENTE',
      action: 'PROCESS_DOSSIER_CREATED',
      entityType: 'process',
      entityId: String(created.id),
      details: {
        code: created.code,
        entityRuc: created.entityRuc,
        workScope: created.workScope,
        originMode: created.originMode,
        procedureType: created.procedureType,
        cpcCode: created.cpcCode,
        budgetUsd: input.budgetUsd,
        requiresSercop04Retention: created.requiresSercop04Retention,
        seededTasks: taskSeeds.length,
      },
    });

    res.status(201).json({ process: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/processes:', error);
    res.status(500).json({ error: 'No se pudo crear el expediente multi-área.' });
  }
});

// ============================================================================
// DETALLE COMPLETO DEL EXPEDIENTE
// ============================================================================

processesRouter.get('/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
    if (!proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso para acceder a este expediente.' });
      return;
    }

    const [org] = proc.organizationId
      ? await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, proc.organizationId))
          .limit(1)
      : [];

    const [participants, tasks, returnsList, docs, legalRules, orgMembers] = await Promise.all([
      db
        .select({
          id: processParticipants.id,
          userId: processParticipants.userId,
          fullName: users.fullName,
          email: users.email,
          sercopCertNumber: users.sercopCertNumber,
          sercopCertExpiresAt: users.sercopCertExpiresAt,
          areaCode: processParticipants.areaCode,
          processRole: processParticipants.processRole,
          hasVote: processParticipants.hasVote,
          sodExceptionApproved: processParticipants.sodExceptionApproved,
          sodExceptionJustification: processParticipants.sodExceptionJustification,
          assignedAt: processParticipants.assignedAt,
        })
        .from(processParticipants)
        .innerJoin(users, eq(processParticipants.userId, users.id))
        .where(eq(processParticipants.processId, proc.id))
        .orderBy(asc(processParticipants.assignedAt)),

      db
        .select({
          id: processTasks.id,
          phase: processTasks.phase,
          areaCode: processTasks.areaCode,
          title: processTasks.title,
          parallelGroup: processTasks.parallelGroup,
          sequenceOrder: processTasks.sequenceOrder,
          status: processTasks.status,
          assignedUserId: processTasks.assignedUserId,
          enteredAt: processTasks.enteredAt,
          completedAt: processTasks.completedAt,
          slaDueAt: processTasks.slaDueAt,
          legalDueAt: processTasks.legalDueAt,
        })
        .from(processTasks)
        .where(eq(processTasks.processId, proc.id))
        .orderBy(asc(processTasks.sequenceOrder)),

      db
        .select({
          id: processReturns.id,
          taskId: processReturns.taskId,
          fromAreaCode: processReturns.fromAreaCode,
          toAreaCode: processReturns.toAreaCode,
          returnedByUserId: processReturns.returnedByUserId,
          returnedByName: users.fullName,
          returnedByEmail: users.email,
          category: processReturns.category,
          normativeRuleId: processReturns.normativeRuleId,
          ruleCode: normativeRules.ruleCode,
          ruleCitation: normativeRules.citation,
          observedField: processReturns.observedField,
          reason: processReturns.reason,
          requiredFix: processReturns.requiredFix,
          extraHoursAdded: processReturns.extraHoursAdded,
          resolvedAt: processReturns.resolvedAt,
          createdAt: processReturns.createdAt,
        })
        .from(processReturns)
        .innerJoin(users, eq(processReturns.returnedByUserId, users.id))
        .leftJoin(normativeRules, eq(processReturns.normativeRuleId, normativeRules.id))
        .where(eq(processReturns.processId, proc.id))
        .orderBy(desc(processReturns.createdAt)),

      db
        .select({
          id: processDocuments.id,
          templateId: processDocuments.templateId,
          phase: processDocuments.phase,
          docType: processDocuments.docType,
          fileName: processDocuments.fileName,
          sha256Hash: processDocuments.sha256Hash,
          version: processDocuments.version,
          hasElectronicSignature: processDocuments.hasElectronicSignature,
          createdAt: processDocuments.createdAt,
        })
        .from(processDocuments)
        .where(eq(processDocuments.processId, proc.id))
        .orderBy(desc(processDocuments.createdAt)),

      db
        .select({
          id: normativeRules.id,
          ruleCode: normativeRules.ruleCode,
          citation: normativeRules.citation,
          phase: normativeRules.phase,
          literalText: normativeRules.literalText,
        })
        .from(normativeRules)
        .where(
          and(
            eq(normativeRules.normativeVersionId, proc.normativeVersionId),
            eq(normativeRules.level, 'LEGAL'),
          ),
        )
        .orderBy(asc(normativeRules.ruleCode)),

      proc.organizationId
        ? db
            .select({
              userId: users.id,
              fullName: users.fullName,
              email: users.email,
              areaCode: organizationMemberships.areaCode,
              jobTitle: organizationMemberships.jobTitle,
              sercopCertNumber: users.sercopCertNumber,
            })
            .from(organizationMemberships)
            .innerJoin(users, eq(organizationMemberships.userId, users.id))
            .where(
              and(
                eq(organizationMemberships.organizationId, proc.organizationId),
                eq(organizationMemberships.isActive, true),
              ),
            )
        : Promise.resolve([
            {
              userId: dbUser.id,
              fullName: dbUser.fullName,
              email: dbUser.email,
              areaCode: 'REQUIRENTE' as const,
              jobTitle: 'Servidor Individual',
              sercopCertNumber: dbUser.sercopCertNumber,
            },
          ]),
    ]);

    // Usuarios únicos seleccionables para asignación SoD
    const uniqueUsersMap = new Map<
      number,
      { userId: number; fullName: string; email: string; sercopCertNumber: string | null }
    >();
    for (const m of orgMembers) {
      if (!uniqueUsersMap.has(m.userId)) {
        uniqueUsersMap.set(m.userId, {
          userId: m.userId,
          fullName: m.fullName || m.email,
          email: m.email,
          sercopCertNumber: m.sercopCertNumber,
        });
      }
    }
    for (const p of participants) {
      if (!uniqueUsersMap.has(p.userId)) {
        uniqueUsersMap.set(p.userId, {
          userId: p.userId,
          fullName: p.fullName || p.email,
          email: p.email,
          sercopCertNumber: p.sercopCertNumber,
        });
      }
    }

    const dualClock = computeProcessDualClockSummary(tasks);
    res.json({
      process: {
        id: proc.id,
        organizationId: proc.organizationId,
        entityRuc: proc.entityRuc,
        entityName: proc.entityName,
        workScope: proc.workScope,
        originMode: proc.originMode,
        code: proc.code,
        soceCode: proc.soceCode,
        title: proc.title,
        objectDescription: proc.objectDescription,
        procedureType: proc.procedureType,
        procedureLabel:
          PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
        cpcCode: proc.cpcCode,
        cpcJustification: proc.cpcJustification,
        budgetUsd: Number(proc.budgetUsd),
        fiscalYear: proc.fiscalYear,
        currentPhase: proc.currentPhase,
        currentAreaCode: proc.currentAreaCode,
        currentAreaLabel: AREA_LABELS[proc.currentAreaCode] || proc.currentAreaCode,
        isGenProcess: proc.isGenProcess,
        awardedSupplierRuc: proc.awardedSupplierRuc,
        awardedSupplierName: proc.awardedSupplierName,
        requiresSercop04Retention: proc.requiresSercop04Retention,
        internalPolicyExtraHours: Number(proc.internalPolicyExtraHours),
        status: proc.status,
        createdAt: proc.createdAt.toISOString(),
      },
      organization: org
        ? {
            id: org.id,
            name: org.name,
            ruc: org.ruc,
            entitySizeMode: org.entitySizeMode,
            internalSlaConfig: org.internalSlaConfig,
            holidayCalendar: org.holidayCalendar,
          }
        : {
            id: null,
            name: 'Mi Puesto Individual',
            ruc: null,
            entitySizeMode: 'SMALL_ENTITY_LT3' as const,
            internalSlaConfig: DEFAULT_AREA_SLA_HOURS,
            holidayCalendar: [],
          },
      dualClock,
      participants: participants.map((p) => ({
        ...p,
        areaLabel: AREA_LABELS[p.areaCode] || p.areaCode,
        sercopCertExpiresAt: p.sercopCertExpiresAt ? p.sercopCertExpiresAt.toISOString() : null,
        assignedAt: p.assignedAt.toISOString(),
      })),
      availableUsers: Array.from(uniqueUsersMap.values()),
      tasks: tasks.map((t) => ({
        ...t,
        areaLabel: AREA_LABELS[t.areaCode] || t.areaCode,
        enteredAt: t.enteredAt ? t.enteredAt.toISOString() : null,
        completedAt: t.completedAt ? t.completedAt.toISOString() : null,
        slaDueAt: t.slaDueAt ? t.slaDueAt.toISOString() : null,
        legalDueAt: t.legalDueAt ? t.legalDueAt.toISOString() : null,
      })),
      returns: returnsList.map((r) => ({
        ...r,
        fromAreaLabel: AREA_LABELS[r.fromAreaCode] || r.fromAreaCode,
        toAreaLabel: AREA_LABELS[r.toAreaCode] || r.toAreaCode,
        extraHoursAdded: Number(r.extraHoursAdded),
        resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
      })),
      documents: docs.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
      })),
      legalRules,
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/processes/:id:', error);
    res.status(500).json({ error: 'No se pudo cargar el detalle del expediente.' });
  }
});

// ============================================================================
// SEGREGACIÓN DE FUNCIONES (SoD) — ASIGNAR PARTICIPANTE CON CONTROL NCI 401-01
// ============================================================================

const assignParticipantSchema = z.object({
  userId: z.number().int().positive().optional(),
  // Permite registrar rápidamente un servidor colega por correo + nombre dentro de la entidad
  newMemberEmail: z.string().trim().email().optional(),
  newMemberFullName: z.string().trim().min(2).max(120).optional(),
  areaCode: z.enum(areaCodeEnum.enumValues),
  processRole: z.string().trim().min(3).max(140),
  hasVote: z.boolean().optional(),
  sodExceptionApproved: z.boolean().optional(),
  sodExceptionJustification: z.string().trim().max(600).optional(),
});

processesRouter.post('/:id/participants', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
    if (!proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso sobre este expediente.' });
      return;
    }

    const parsed = assignParticipantSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos inválidos para asignar el participante.' });
      return;
    }

    const input = parsed.data;
    let targetUser: typeof users.$inferSelect | undefined;

    if (input.userId) {
      const [found] = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
      if (found && found.id !== dbUser.id && proc.organizationId) {
        const [member] = await db
          .select({ id: organizationMemberships.id })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, proc.organizationId),
              eq(organizationMemberships.userId, found.id),
              eq(organizationMemberships.isActive, true),
            ),
          )
          .limit(1);
        if (!member) {
          res.status(403).json({
            error: 'Solo puedes asignar usuarios que pertenezcan a tu organización o registrar un nuevo colega por correo.',
          });
          return;
        }
      } else if (found && found.id !== dbUser.id && !proc.organizationId) {
        res.status(403).json({
          error: 'En modo Mi Puesto Individual solo puedes asignarte a ti mismo o registrar un colega por correo.',
        });
        return;
      }
      targetUser = found;
    } else if (input.newMemberEmail) {
      const normalizedEmail = input.newMemberEmail.toLowerCase();
      const [existingByEmail] = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

      if (existingByEmail) {
        targetUser = existingByEmail;
      } else {
        const syntheticUid = `invited:${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 24)}`;
        const [inserted] = await db
          .insert(users)
          .values({
            uid: syntheticUid,
            email: normalizedEmail,
            fullName: input.newMemberFullName || normalizedEmail.split('@')[0],
            defaultMode: 'ENTITY_MULTIAREA',
          })
          .returning();
        targetUser = inserted;
      }

      if (proc.organizationId && targetUser) {
        await db
          .insert(organizationMemberships)
          .values({
            organizationId: proc.organizationId,
            userId: targetUser.id,
            areaCode: input.areaCode,
            jobTitle: input.processRole,
            isOrgAdmin: false,
            isActive: true,
          })
          .onConflictDoNothing();
      }
    }

    if (!targetUser) {
      res.status(400).json({ error: 'Debes seleccionar un servidor o ingresar su correo institucional.' });
      return;
    }

    const [org] = proc.organizationId
      ? await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, proc.organizationId))
          .limit(1)
      : [];

    const existingParticipants = await db
      .select({
        userId: processParticipants.userId,
        areaCode: processParticipants.areaCode,
        processRole: processParticipants.processRole,
      })
      .from(processParticipants)
      .where(eq(processParticipants.processId, proc.id));

    const duplicateSameArea = existingParticipants.some(
      (p) => p.userId === targetUser!.id && p.areaCode === input.areaCode,
    );
    if (duplicateSameArea) {
      res.status(409).json({
        error: 'Este servidor ya se encuentra asignado a la misma área en el expediente.',
      });
      return;
    }

    const sodResult = evaluateParticipantAssignment({
      entitySizeMode: org?.entitySizeMode ?? 'SMALL_ENTITY_LT3',
      budgetUsd: Number(proc.budgetUsd),
      targetUserId: targetUser.id,
      targetAreaCode: input.areaCode,
      targetProcessRole: input.processRole,
      requestedHasVote: input.hasVote,
      existingParticipants,
      sodExceptionApproved: input.sodExceptionApproved,
      sodExceptionJustification: input.sodExceptionJustification,
      targetUserSercopCertNumber: targetUser.sercopCertNumber,
      targetUserSercopCertExpiresAt: targetUser.sercopCertExpiresAt,
    });

    if (!sodResult.allowed) {
      await recordAuditEvent({
        organizationId: proc.organizationId,
        processId: proc.id,
        actorUserId: dbUser.id,
        action: 'SOD_ASSIGNMENT_BLOCKED',
        entityType: 'process_participant',
        entityId: `${proc.id}:${targetUser.id}:${input.areaCode}`,
        details: {
          targetUserId: targetUser.id,
          targetAreaCode: input.areaCode,
          conflicts: sodResult.conflicts,
          requiresException: sodResult.requiresException,
        },
      });

      res.status(409).json({
        error: sodResult.blockingReason || 'Asignación bloqueada por Segregación de Funciones (SoD).',
        sod: sodResult,
      });
      return;
    }

    const [inserted] = await db
      .insert(processParticipants)
      .values({
        processId: proc.id,
        userId: targetUser.id,
        areaCode: input.areaCode,
        processRole: input.processRole,
        hasVote: sodResult.effectiveHasVote,
        sodExceptionApproved: sodResult.exceptionApplied,
        sodExceptionJustification: sodResult.exceptionApplied
          ? (input.sodExceptionJustification ?? '').trim()
          : null,
      })
      .returning();

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId: proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: input.areaCode,
      action: sodResult.exceptionApplied
        ? 'SOD_PARTICIPANT_ASSIGNED_WITH_EXCEPTION'
        : 'SOD_PARTICIPANT_ASSIGNED',
      entityType: 'process_participant',
      entityId: String(inserted.id),
      details: {
        assignedUserId: targetUser.id,
        areaCode: input.areaCode,
        hasVote: sodResult.effectiveHasVote,
        voiceNoVoteApplied: sodResult.voiceNoVoteApplied,
        exceptionApplied: sodResult.exceptionApplied,
        warnings: sodResult.warnings,
      },
    });

    res.status(201).json({
      participant: inserted,
      sod: sodResult,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/processes/:id/participants:', error);
    res.status(500).json({ error: 'No se pudo asignar el participante.' });
  }
});

// ============================================================================
// DOBLE RELOJ Y HANDOFFS ENTRE ÁREAS (TAREAS Y CARRILES PARALELOS)
// ============================================================================

const updateTaskSchema = z.object({
  status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'BLOCKED']),
});

processesRouter.patch('/:id/tasks/:taskId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    const taskId = parsePositiveInt(req.params['taskId']);
    if (!processId || !taskId) {
      res.status(400).json({ error: 'Identificadores de expediente o tarea inválidos.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
    if (!proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso sobre este expediente.' });
      return;
    }

    const parsed = updateTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Estado de tarea inválido.' });
      return;
    }

    const [org] = proc.organizationId
      ? await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, proc.organizationId))
          .limit(1)
      : [];

    const slaMap = { ...DEFAULT_AREA_SLA_HOURS, ...(org?.internalSlaConfig ?? {}) };
    const holidays = org?.holidayCalendar ?? [];

    const allTasks = await db
      .select()
      .from(processTasks)
      .where(eq(processTasks.processId, proc.id))
      .orderBy(asc(processTasks.sequenceOrder));

    const targetTask = allTasks.find((t) => t.id === taskId);
    if (!targetTask) {
      res.status(404).json({ error: 'Hito no encontrado en este expediente.' });
      return;
    }

    const now = new Date();
    const nextStatus = parsed.data.status;

    const taskSlaHours = slaMap[targetTask.areaCode] ?? 24;
    const updatedFields: Partial<typeof processTasks.$inferInsert> = {
      status: nextStatus,
      assignedUserId: targetTask.assignedUserId ?? dbUser.id,
    };

    if (nextStatus === 'IN_PROGRESS') {
      updatedFields.enteredAt = targetTask.enteredAt ?? now;
      updatedFields.slaDueAt =
        targetTask.slaDueAt ?? addBusinessHours(now, taskSlaHours, holidays);
      updatedFields.completedAt = null;
    } else if (nextStatus === 'COMPLETED') {
      updatedFields.enteredAt = targetTask.enteredAt ?? now;
      updatedFields.completedAt = now;
    }

    const { unlockedTaskIds, latestTasks } = await db.transaction(async (tx) => {
      await tx.update(processTasks).set(updatedFields).where(eq(processTasks.id, taskId));

      const refreshedTasks = allTasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: nextStatus,
              completedAt: nextStatus === 'COMPLETED' ? now : t.completedAt,
            }
          : t,
      );

      const unlockedIds: number[] = [];

      if (nextStatus === 'COMPLETED') {
        const sameGroupComplete = targetTask.parallelGroup
          ? refreshedTasks
              .filter((t) => t.parallelGroup === targetTask.parallelGroup)
              .every((t) => t.status === 'COMPLETED')
          : true;

        if (sameGroupComplete) {
          const nextPending = refreshedTasks.find(
            (t) => t.sequenceOrder > targetTask.sequenceOrder && t.status === 'PENDING',
          );
          if (nextPending) {
            const toActivate = nextPending.parallelGroup
              ? refreshedTasks.filter(
                  (t) =>
                    t.parallelGroup === nextPending.parallelGroup && t.status === 'PENDING',
                )
              : [nextPending];

            for (const activate of toActivate) {
              const areaHours = slaMap[activate.areaCode] ?? 24;
              const due = addBusinessHours(now, areaHours, holidays);
              await tx
                .update(processTasks)
                .set({
                  status: 'IN_PROGRESS',
                  enteredAt: now,
                  slaDueAt: due,
                })
                .where(eq(processTasks.id, activate.id));
              unlockedIds.push(activate.id);
            }
          }
        }
      }

      const freshTasks = await tx
        .select()
        .from(processTasks)
        .where(eq(processTasks.processId, proc.id))
        .orderBy(asc(processTasks.sequenceOrder));

      const activeTask =
        freshTasks.find((t) => t.status === 'IN_PROGRESS' || t.status === 'RETURNED') ??
        freshTasks[freshTasks.length - 1];
      const allCompleted =
        freshTasks.length > 0 && freshTasks.every((t) => t.status === 'COMPLETED');

      await tx
        .update(processes)
        .set({
          currentPhase: activeTask ? activeTask.phase : proc.currentPhase,
          currentAreaCode: activeTask ? activeTask.areaCode : proc.currentAreaCode,
          internalSlaDueAt: activeTask?.slaDueAt ?? null,
          status: allCompleted ? 'COMPLETED' : 'ACTIVE',
          updatedAt: now,
        })
        .where(eq(processes.id, proc.id));

      return { unlockedTaskIds: unlockedIds, latestTasks: freshTasks };
    });

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId: proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: targetTask.areaCode,
      action: 'PROCESS_TASK_UPDATED',
      entityType: 'process_task',
      entityId: String(taskId),
      details: {
        title: targetTask.title,
        previousStatus: targetTask.status,
        nextStatus,
        unlockedTaskIds,
      },
    });

    res.json({
      ok: true,
      unlockedTaskIds,
      dualClock: computeProcessDualClockSummary(latestTasks),
    });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/processes/:id/tasks/:taskId:', error);
    res.status(500).json({ error: 'No se pudo actualizar el hito del expediente.' });
  }
});

// ============================================================================
// DEVOLUCIONES CON SUPREMACÍA NORMATIVA (LEGAL vs. POLÍTICA INTERNA)
// ============================================================================

const createReturnSchema = z.object({
  taskId: z.number().int().positive().nullable().optional(),
  fromAreaCode: z.enum(areaCodeEnum.enumValues),
  toAreaCode: z.enum(areaCodeEnum.enumValues),
  category: z.enum(returnCategoryEnum.enumValues),
  normativeRuleId: z.number().int().positive().nullable().optional(),
  observedField: z.string().trim().min(3).max(160),
  reason: z.string().trim().min(10).max(1200),
  requiredFix: z.string().trim().min(5).max(1000),
  extraHoursAdded: z.number().min(0).max(500).default(0),
});

processesRouter.post('/:id/returns', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
    if (!proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso sobre este expediente.' });
      return;
    }

    const parsed = createReturnSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Completa todos los campos de la devolución.',
      });
      return;
    }

    const input = parsed.data;
    let verifiedRuleId: number | null = null;
    let verifiedRuleCitation: string | null = null;

    // REGLA DE SUPREMACÍA NORMATIVA:
    // 1) Una devolución LEGAL exige obligatoriamente citar una regla literal vigente (level = LEGAL).
    // 2) Una devolución INTERNAL_POLICY nunca puede vincularse a una regla legal ni disfrazarse de prohibición legal.
    if (input.category === 'LEGAL') {
      if (!input.normativeRuleId) {
        res.status(400).json({
          error:
            'Supremacía Normativa: una devolución de tipo OBLIGACIÓN LEGAL exige citar obligatoriamente una regla literal vigente de la LOSNCP/RGLOSNCP. Si se trata de un criterio o formato institucional, regístrala explícitamente como POLÍTICA INTERNA.',
        });
        return;
      }

      const [rule] = await db
        .select()
        .from(normativeRules)
        .where(
          and(
            eq(normativeRules.id, input.normativeRuleId),
            eq(normativeRules.level, 'LEGAL'),
          ),
        )
        .limit(1);

      if (!rule) {
        res.status(400).json({
          error:
            'La regla legal citada no existe o no tiene rango de Obligación Legal vigente en el catálogo.',
        });
        return;
      }
      verifiedRuleId = rule.id;
      verifiedRuleCitation = rule.citation;
    }

    const extraHours =
      input.category === 'INTERNAL_POLICY'
        ? Math.max(input.extraHoursAdded, 4) // Mínimo 4h estimadas si es fricción de política interna sin valor
        : input.extraHoursAdded;

    const createdReturn = await db.transaction(async (tx) => {
      const [ret] = await tx
        .insert(processReturns)
        .values({
          processId: proc.id,
          taskId: input.taskId ?? null,
          fromAreaCode: input.fromAreaCode,
          toAreaCode: input.toAreaCode,
          returnedByUserId: dbUser.id,
          category: input.category,
          normativeRuleId: verifiedRuleId,
          observedField: input.observedField,
          reason: input.reason,
          requiredFix: input.requiredFix,
          extraHoursAdded: extraHours.toFixed(2),
        })
        .returning();

      if (input.category === 'INTERNAL_POLICY') {
        const nextTotalExtra = Number(proc.internalPolicyExtraHours) + extraHours;
        await tx
          .update(processes)
          .set({
            internalPolicyExtraHours: nextTotalExtra.toFixed(2),
            updatedAt: new Date(),
          })
          .where(eq(processes.id, proc.id));
      }

      if (input.taskId) {
        await tx
          .update(processTasks)
          .set({
            status: input.category === 'LEGAL' ? 'BLOCKED' : 'RETURNED',
          })
          .where(and(eq(processTasks.id, input.taskId), eq(processTasks.processId, proc.id)));
      }

      return ret;
    });

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId: proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: input.fromAreaCode,
      action:
        input.category === 'INTERNAL_POLICY'
          ? 'PROCESS_RETURN_INTERNAL_POLICY_LOGGED'
          : 'PROCESS_RETURN_LEGAL_OR_TECH_LOGGED',
      entityType: 'process_return',
      entityId: String(createdReturn.id),
      details: {
        category: input.category,
        fromAreaCode: input.fromAreaCode,
        toAreaCode: input.toAreaCode,
        normativeRuleCitation: verifiedRuleCitation,
        extraHoursAdded: extraHours,
        observedField: input.observedField,
      },
    });

    res.status(201).json({ returnRecord: createdReturn });
  } catch (error: unknown) {
    console.error('Error en POST /api/processes/:id/returns:', error);
    res.status(500).json({ error: 'No se pudo registrar la devolución.' });
  }
});

processesRouter.patch(
  '/:id/returns/:returnId/resolve',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['id']);
      const returnId = parsePositiveInt(req.params['returnId']);
      if (!processId || !returnId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
      if (!proc || !allowed) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const [ret] = await db
        .select()
        .from(processReturns)
        .where(and(eq(processReturns.id, returnId), eq(processReturns.processId, proc.id)))
        .limit(1);

      if (!ret) {
        res.status(404).json({ error: 'Devolución no encontrada.' });
        return;
      }

      const now = new Date();
      await db.transaction(async (tx) => {
        await tx
          .update(processReturns)
          .set({ resolvedAt: now })
          .where(eq(processReturns.id, returnId));

        if (ret.taskId) {
          await tx
            .update(processTasks)
            .set({ status: 'IN_PROGRESS' })
            .where(and(eq(processTasks.id, ret.taskId), eq(processTasks.processId, proc.id)));
        }
      });

      await recordAuditEvent({
        organizationId: proc.organizationId,
        processId: proc.id,
        actorUserId: dbUser.id,
        action: 'PROCESS_RETURN_RESOLVED',
        entityType: 'process_return',
        entityId: String(returnId),
        details: { category: ret.category, resolvedAt: now.toISOString() },
      });

      res.json({ ok: true });
    } catch (error: unknown) {
      console.error('Error en PATCH /api/processes/:id/returns/:returnId/resolve:', error);
      res.status(500).json({ error: 'No se pudo marcar la devolución como subsanada.' });
    }
  },
);

// ============================================================================
// GENERACIÓN Y DESCARGA DE DOCUMENTOS (.docx) LLENADOS DESDE EL EXPEDIENTE
// ============================================================================

const generateDocSchema = z.object({
  templateId: z.number().int().positive(),
  customVariables: z.record(z.string(), z.string()).optional(),
});

processesRouter.post('/:id/generate-doc', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureBaseTemplatesSeeded();
    const processId = parsePositiveInt(req.params['id']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
    if (!proc || !allowed) {
      res.status(403).json({ error: 'No tienes permiso sobre este expediente.' });
      return;
    }

    const parsed = generateDocSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Selecciona una plantilla válida.' });
      return;
    }

    const [template] = await db
      .select()
      .from(documentTemplates)
      .where(eq(documentTemplates.id, parsed.data.templateId))
      .limit(1);

    if (!template) {
      res.status(404).json({ error: 'Plantilla no encontrada.' });
      return;
    }

    if (template.organizationId && template.organizationId !== proc.organizationId) {
      res.status(403).json({ error: 'La plantilla pertenece a otra organización.' });
      return;
    }

    // Antivirus Normativo bloquea la emisión oficial de documentos con cláusulas derogadas (FAIL)
    if (template.antivirusStatus === 'FAIL') {
      res.status(409).json({
        error:
          'Bloqueo Antivirus Normativo: esta plantilla contiene procedimientos o fórmulas derogadas por la reforma LOSNCP 2025/2026. Corrige la plantilla antes de generar documentos oficiales del expediente.',
        antivirusFindings: template.antivirusFindings,
      });
      return;
    }

    const [org] = proc.organizationId
      ? await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, proc.organizationId))
          .limit(1)
      : [];

    const currentVersion = await getCurrentNormativeVersion();
    const budgetNumber = Number(proc.budgetUsd);
    const retentionClause = proc.requiresSercop04Retention
      ? `Retención obligatoria DE 461 (0,4% SERCOP): Por igualar o superar USD 1.000.000, se retendrá el 0,4% del valor neto sin impuestos de cada planilla o factura (estimado USD ${(budgetNumber * 0.004).toFixed(2)}) a favor del SERCOP.`
      : 'No aplica retención del 0,4% SERCOP (DE 461) por ser cuantía inferior a USD 1.000.000.';

    const values: Record<string, string> = {
      process_code: proc.code,
      soce_code: proc.soceCode || 'PENDIENTE DE PUBLICACIÓN SOCE',
      title: proc.title,
      object_description: proc.objectDescription,
      procedure_label:
        PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
      cpc_code: proc.cpcCode,
      cpc_justification: proc.cpcJustification || 'Según ficha técnica del área requirente.',
      budget_usd: `USD ${budgetNumber.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      fiscal_year: String(proc.fiscalYear),
      organization_name: org?.name || proc.entityName || 'Servidor Público Individual (Mi Puesto)',
      organization_ruc: org?.ruc || proc.entityRuc || 'N/A',
      current_phase: proc.currentPhase,
      current_area: AREA_LABELS[proc.currentAreaCode] || proc.currentAreaCode,
      awarded_supplier_name: proc.awardedSupplierName || 'Por adjudicar',
      awarded_supplier_ruc: proc.awardedSupplierRuc || 'Por adjudicar',
      sercop_04_retention_clause: retentionClause,
      normative_version: currentVersion?.code || 'LOSNCP-2025-10-DE461-2026',
      generated_date: new Date().toISOString().slice(0, 10),
      iso_code: template.isoCode || 'S/C',
      ...(parsed.data.customVariables ?? {}),
    };

    let outputBuffer: Buffer;
    if (template.storageKey) {
      try {
        const templateBuffer = await storageAdapter.getObject(template.storageKey);
        outputBuffer = await renderDocxFromExistingTemplate(templateBuffer, values);
      } catch {
        outputBuffer = await buildCleanDocxBuffer({
          title: template.name,
          isoCode: template.isoCode,
          bodyText: `Expediente: {{process_code}}\nObjeto: {{title}}\nCPC: {{cpc_code}}\nPresupuesto: {{budget_usd}}\n{{sercop_04_retention_clause}}`,
          values,
        });
      }
    } else {
      outputBuffer = await buildCleanDocxBuffer({
        title: template.name,
        isoCode: template.isoCode,
        bodyText: `Expediente: {{process_code}}\nObjeto: {{title}}\nCPC: {{cpc_code}}\nPresupuesto: {{budget_usd}}\n{{sercop_04_retention_clause}}`,
        values,
      });
    }

    const priorSameType = await db
      .select({ version: processDocuments.version })
      .from(processDocuments)
      .where(
        and(
          eq(processDocuments.processId, proc.id),
          eq(processDocuments.docType, template.docType),
        ),
      )
      .orderBy(desc(processDocuments.version))
      .limit(1);

    const nextVersion = (priorSameType[0]?.version ?? 0) + 1;
    const safeFileName = sanitizeDownloadFilename(
      `${proc.code}_${template.docType}_v${nextVersion}.docx`,
    );
    const storageKey = `processes/proc-${proc.id}/${Date.now()}-${safeFileName}`;
    const stored = await storageAdapter.putObject(storageKey, outputBuffer);

    const [docRecord] = await db
      .insert(processDocuments)
      .values({
        processId: proc.id,
        templateId: template.id,
        phase: proc.currentPhase,
        docType: template.docType,
        fileName: safeFileName,
        storageKey: stored.storageKey,
        sha256Hash: stored.sha256Hash,
        version: nextVersion,
        visibility: 'PRIVATE_ORG',
        hasElectronicSignature: false,
        uploadedByUserId: dbUser.id,
      })
      .returning();

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId: proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: proc.currentAreaCode,
      action: 'PROCESS_DOCUMENT_GENERATED',
      entityType: 'process_document',
      entityId: String(docRecord.id),
      details: {
        templateId: template.id,
        docType: template.docType,
        version: nextVersion,
        fileName: safeFileName,
        sha256Hash: stored.sha256Hash,
      },
    });

    res.status(201).json({
      document: {
        ...docRecord,
        createdAt: docRecord.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/processes/:id/generate-doc:', error);
    res.status(500).json({ error: 'No se pudo generar el documento .docx.' });
  }
});

processesRouter.get(
  '/:id/documents/:docId/download',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['id']);
      const docId = parsePositiveInt(req.params['docId']);
      if (!processId || !docId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const { proc, allowed } = await resolveAndAuthorizeProcess(processId, dbUser.id);
      if (!proc || !allowed) {
        res.status(403).json({ error: 'No tienes permiso para descargar este documento.' });
        return;
      }

      const [doc] = await db
        .select()
        .from(processDocuments)
        .where(and(eq(processDocuments.id, docId), eq(processDocuments.processId, proc.id)))
        .limit(1);

      if (!doc) {
        res.status(404).json({ error: 'Documento no encontrado.' });
        return;
      }

      const buffer = await storageAdapter.getObject(doc.storageKey);
      const safeName = sanitizeDownloadFilename(doc.fileName);

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (error: unknown) {
      console.error('Error en GET /api/processes/:id/documents/:docId/download:', error);
      res.status(404).json({ error: 'No se encontró el archivo físico del documento.' });
    }
  },
);