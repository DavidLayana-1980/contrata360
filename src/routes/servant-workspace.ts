import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, isNull, or } from 'drizzle-orm';
import JSZip from 'jszip';
import { extractText } from 'unpdf';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  documentTemplates,
  processAuditObservations,
  processAuditTrail,
  processDocuments,
  processParticipants,
  processes,
  type FirmaEcFileVerificationItem,
  type ProcessSourceOfTruth,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  AUDIT_CONTROL_ROLE_CODE,
  appendForensicTrailEntry,
  computeProcessIntegrityAndDiscrepancies,
  resolveContextualRoleForProcess,
} from '../services/audit-control-engine.ts';
import { buildFoliatedDossierManifest } from '../services/closure-engine.ts';
import { assertUserCanAccessOrg } from '../services/entitlements.ts';
import { verifyFirmaEcUpload } from '../services/firmaec-verifier.ts';
import {
  INFIMA_FIXED_THRESHOLD_USD,
  PROCEDURE_LABELS,
  getCurrentNormativeVersion,
  type RecommendedProcedure,
} from '../services/normative-engine.ts';
import {
  calculateBudgetDispersion,
  calculateContractPenalties,
  calculateEconomicLiquidation,
  calculateEvaluationMatrix,
  calculateExperienceThresholds,
  calculateFinancialRatios,
  calculateGuaranteesParameterized,
  calculateModificationCaps,
  calculatePolynomialPriceAdjustment,
  calculateProcedureSelection,
  calculateSoceSchedule,
} from '../services/procurement-calculators.ts';
import { AREA_LABELS } from '../services/sod-engine.ts';
import {
  MAX_DOCX_UPLOAD_BYTES,
  buildCleanDocxBuffer,
  extractTextFromDocxBuffer,
  runNormativeAntivirus,
} from '../services/template-antivirus.ts';
import {
  SIX_DOMAIN_VARIABLE_DICTIONARY,
  buildFullTemplateValuesMap,
  detectDocxComplexStructure,
  reconcileTemplateIntoThreeBuckets,
  renderDocxWithDraftWatermark,
} from '../services/template-reconciliation.ts';

export const servantWorkspaceRouter = Router();
servantWorkspaceRouter.use(requireAuth);

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 140) || 'documento';
}

async function authorizeServantProcess(dbUserId: number, processId: number) {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return { allowed: false, proc: null };

  if (proc.ownerUserId === dbUserId) {
    return { allowed: true, proc };
  }
  if (proc.organizationId) {
    const orgAccess = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    if (orgAccess.allowed) {
      return { allowed: true, proc };
    }
  }
  const [part] = await db
    .select({ id: processParticipants.id })
    .from(processParticipants)
    .where(and(eq(processParticipants.processId, processId), eq(processParticipants.userId, dbUserId)))
    .limit(1);
  if (part) {
    return { allowed: true, proc };
  }

  return { allowed: false, proc: null };
}

// ============================================================================
// 1. EXPEDIENTE CONSOLIDADO (FUENTE ÚNICA DE VERDAD, RBAC CONTEXTUAL, INTEGRIDAD)
// ============================================================================

// GET /api/servant/processes/:processId/overview?role=...
servantWorkspaceRouter.get('/processes/:processId/overview', async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de expediente inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
    if (!allowed || !proc) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const requestedRole = typeof req.query['role'] === 'string' ? req.query['role'] : null;
    const [roleCtx, integrity, docs, trail] = await Promise.all([
      resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: requestedRole,
      }),
      computeProcessIntegrityAndDiscrepancies(processId),
      db
        .select()
        .from(processDocuments)
        .where(eq(processDocuments.processId, processId))
        .orderBy(desc(processDocuments.createdAt)),
      db
        .select()
        .from(processAuditTrail)
        .where(eq(processAuditTrail.processId, processId))
        .orderBy(desc(processAuditTrail.createdAt))
        .limit(80),
    ]);

    res.json({
      process: {
        ...proc,
        budgetUsd: Number(proc.budgetUsd),
        procedureLabel:
          PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
        currentAreaLabel: AREA_LABELS[proc.currentAreaCode] || proc.currentAreaCode,
        sourceOfTruth: proc.sourceOfTruthJson ?? {},
        frozenTemplateVersionMap: proc.frozenTemplateVersionMapJson ?? {},
        createdAt: proc.createdAt.toISOString(),
        updatedAt: proc.updatedAt.toISOString(),
      },
      roleContext: roleCtx,
      integrity,
      documents: docs.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
      })),
      forensicTrail: trail.map((t) => ({
        expediente_id: t.expedienteCode,
        documento_id: t.documentoIdRef,
        version: t.versionLabel,
        actor_id: t.actorIdCode,
        rol_en_expediente: t.rolEnExpediente,
        accion: t.accion,
        detalle: t.detalle,
        timestamp: t.createdAt.toISOString(),
        hash_referencia_archivo: t.hashReferenciaArchivo,
      })),
    });
  } catch (err) {
    console.error('GET /api/servant/processes/:processId/overview failed:', err);
    res.status(500).json({ error: 'No se pudo cargar el expediente.' });
  }
});

const updateTruthSchema = z.object({
  title: z.string().trim().min(3).max(240).optional(),
  objectDescription: z.string().trim().max(4000).optional(),
  soceCode: z.string().trim().max(80).nullable().optional(),
  cpcCode: z.string().trim().regex(/^\d{5,9}$/).optional(),
  cpcJustification: z.string().trim().max(2000).optional(),
  budgetUsd: z.number().nonnegative().max(999_999_999).optional(),
  currentPhase: z
    .enum(['PREPARATORIA', 'PRECONTRACTUAL', 'CONTRACTUAL', 'CIERRE_EVALUACION'])
    .optional(),
  awardedSupplierRuc: z.string().trim().max(20).nullable().optional(),
  awardedSupplierName: z.string().trim().max(200).nullable().optional(),
  entityName: z.string().trim().max(200).nullable().optional(),
  entityRuc: z.string().trim().max(20).nullable().optional(),
  sourceOfTruth: z.record(z.string(), z.unknown()).optional(),
  activeRoleCode: z.string().trim().max(60).optional(),
});

// PATCH /api/servant/processes/:processId/source-of-truth
servantWorkspaceRouter.patch(
  '/processes/:processId/source-of-truth',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Identificador de expediente inválido.' });
        return;
      }

      const parsed = updateTruthSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Datos de Fuente Única de Verdad inválidos.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const roleCtx = await resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: parsed.data.activeRoleCode ?? null,
      });

      if (roleCtx.isReadOnlyAuditMode) {
        res.status(403).json({
          error:
            'Modo Control Interno / Auditoría es estrictamente de solo lectura. No puedes modificar datos ni documentos del expediente.',
        });
        return;
      }

      const currentTruth: ProcessSourceOfTruth = proc.sourceOfTruthJson ?? {};
      const nextVersion = (currentTruth.versionNumber ?? 1) + 1;
      const incomingTruth = (parsed.data.sourceOfTruth ?? {}) as Partial<ProcessSourceOfTruth>;

      const mergedTruth: ProcessSourceOfTruth = {
        ...currentTruth,
        ...incomingTruth,
        versionNumber: nextVersion,
        lastEditedAt: new Date().toISOString(),
        lastEditedPhase: parsed.data.currentPhase ?? proc.currentPhase,
      };

      const nextBudget = parsed.data.budgetUsd ?? Number(proc.budgetUsd);
      const [updated] = await db
        .update(processes)
        .set({
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.objectDescription !== undefined
            ? { objectDescription: parsed.data.objectDescription }
            : {}),
          ...(parsed.data.soceCode !== undefined ? { soceCode: parsed.data.soceCode } : {}),
          ...(parsed.data.cpcCode !== undefined ? { cpcCode: parsed.data.cpcCode } : {}),
          ...(parsed.data.cpcJustification !== undefined
            ? { cpcJustification: parsed.data.cpcJustification }
            : {}),
          ...(parsed.data.budgetUsd !== undefined
            ? {
                budgetUsd: nextBudget.toFixed(2),
                requiresSercop04Retention: nextBudget >= 1_000_000,
              }
            : {}),
          ...(parsed.data.currentPhase !== undefined
            ? { currentPhase: parsed.data.currentPhase }
            : {}),
          ...(parsed.data.awardedSupplierRuc !== undefined
            ? { awardedSupplierRuc: parsed.data.awardedSupplierRuc }
            : {}),
          ...(parsed.data.awardedSupplierName !== undefined
            ? { awardedSupplierName: parsed.data.awardedSupplierName }
            : {}),
          ...(parsed.data.entityName !== undefined ? { entityName: parsed.data.entityName } : {}),
          ...(parsed.data.entityRuc !== undefined ? { entityRuc: parsed.data.entityRuc } : {}),
          sourceOfTruthJson: mergedTruth,
          updatedAt: new Date(),
        })
        .where(eq(processes.id, processId))
        .returning();

      // Principio de Preservación Documental:
      // Documentos cerrados o firmados NUNCA se sobrescriben; se marcan como desactualizados frente a nueva versión
      const existingDocs = await db
        .select({ id: processDocuments.id, lifecycleState: processDocuments.lifecycleState })
        .from(processDocuments)
        .where(eq(processDocuments.processId, processId));

      let markedOutdatedCount = 0;
      for (const d of existingDocs) {
        if (d.lifecycleState === 'FINALIZED' || d.lifecycleState === 'SIGNED') {
          await db
            .update(processDocuments)
            .set({ isOutdatedAgainstTruth: true })
            .where(eq(processDocuments.id, d.id));
          markedOutdatedCount += 1;
        }
      }

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        versionLabel: `v${nextVersion}`,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: roleCtx.activeRoleLabel,
        accion: 'ACTUALIZACION_FUENTE_VERDAD',
        detalle: `Actualización v${nextVersion} de datos maestros del expediente. ${
          markedOutdatedCount > 0
            ? `${markedOutdatedCount} documento(s) cerrado(s)/firmado(s) marcado(s) como desactualizado(s) preservando inalterabilidad.`
            : 'Sin documentos cerrados afectados.'
        }`,
      });

      res.json({
        process: updated,
        versionNumber: nextVersion,
        markedOutdatedCount,
      });
    } catch (err) {
      console.error('PATCH /source-of-truth failed:', err);
      res.status(500).json({ error: 'No se pudo actualizar la Fuente Única de Verdad.' });
    }
  },
);

// POST /api/servant/processes/:processId/ingest-support — Bandeja de Ingesta Inteligente (100% local con unpdf)
servantWorkspaceRouter.post(
  '/processes/:processId/ingest-support',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Identificador de expediente inválido.' });
        return;
      }

      const schema = z.object({
        fileName: z.string().trim().min(1).max(200),
        fileBase64: z.string().min(10).max(16_000_000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Carga un archivo PDF o texto válido.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const buffer = Buffer.from(parsed.data.fileBase64, 'base64');
      let extractedText = '';
      if (parsed.data.fileName.toLowerCase().endsWith('.pdf')) {
        const result = await extractText(new Uint8Array(buffer), { mergePages: true });
        extractedText = typeof result.text === 'string' ? result.text : '';
      } else {
        extractedText = buffer.toString('utf8');
      }

      // Reconocimiento semántico determinístico de campos presupuestarios / contratación Ecuador
      const partidaMatch = extractedText.match(
        /(?:partida\s+presupuestaria|estructura\s+program[áa]tica|item\s+presupuestario)\s*[:#-]?\s*([0-9]{2}[.\-][0-9]{2}[.\-][0-9]{2}(?:[.\-][0-9]{2,4})?[^\n]{0,60})/i,
      );
      const certMatch = extractedText.match(
        /(?:certificaci[oó]n\s+presupuestaria|cert\.?\s*n[°º.]?|compromiso\s+n[°º.]?)\s*[:#-]?\s*([A-Z0-9\-\/]{3,35})/i,
      );
      const cpcMatch = extractedText.match(/\bcpc\s*(?:nivel\s*9)?\s*[:#-]?\s*(\d{9})\b/i);
      const rucMatch = extractedText.match(/\b(\d{10}001)\b/);
      const amountMatch = extractedText.match(
        /(?:usd|us\$|\$)\s*([0-9]{1,3}(?:[.,][0-9]{3})*(?:[.,][0-9]{2}))/i,
      );
      const daysMatch = extractedText.match(
        /(?:plazo(?:\s+de\s+ejecuci[oó]n)?)\s*[:#-]?\s*(\d{1,3})\s*(d[ií]as\s*(?:h[áa]biles|calendario)?)/i,
      );

      let parsedAmount: number | null = null;
      if (amountMatch?.[1]) {
        const rawNum = amountMatch[1].replace(/\./g, '').replace(',', '.');
        const n = Number(rawNum);
        if (Number.isFinite(n) && n > 0) parsedAmount = n;
      }

      res.json({
        fileName: parsed.data.fileName,
        extractedCharCount: extractedText.length,
        preview: extractedText.slice(0, 600),
        suggestions: {
          budgetPartida: partidaMatch?.[1]?.trim() || null,
          budgetCertNumber: certMatch?.[1]?.trim() || null,
          cpcCode: cpcMatch?.[1] || null,
          detectedRuc: rucMatch?.[1] || null,
          budgetUsd: parsedAmount,
          executionDays: daysMatch?.[1] ? Number(daysMatch[1]) : null,
          executionDayType:
            daysMatch?.[2] && /h[áa]bil/i.test(daysMatch[2]) ? 'HABILES' : 'CALENDARIO',
        },
      });
    } catch (err) {
      console.error('POST /ingest-support failed:', err);
      res.status(500).json({ error: 'No se pudo analizar el documento soporte.' });
    }
  },
);

// POST /api/servant/processes/:processId/justified-exceptions — Excepción Justificada sin bloqueo duro
servantWorkspaceRouter.post(
  '/processes/:processId/justified-exceptions',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Identificador de expediente inválido.' });
        return;
      }

      const schema = z.object({
        phase: z.string().trim().min(2).max(40),
        stepCode: z.string().trim().min(2).max(60),
        stepLabel: z.string().trim().min(3).max(160),
        reason: z.string().trim().min(10).max(1500),
        legalBasis: z.string().trim().min(3).max(240),
        evidenceRef: z.string().trim().max(240).optional(),
        activeRoleCode: z.string().trim().max(60).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Completa la motivación y sustento legal de la excepción.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const roleCtx = await resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: parsed.data.activeRoleCode ?? null,
      });
      if (roleCtx.isReadOnlyAuditMode) {
        res.status(403).json({ error: 'Control Interno / Auditoría es de solo lectura.' });
        return;
      }

      const truth: ProcessSourceOfTruth = proc.sourceOfTruthJson ?? {};
      const entry = {
        id: `EXC-${Date.now().toString(36).toUpperCase()}`,
        phase: parsed.data.phase,
        stepCode: parsed.data.stepCode,
        stepLabel: parsed.data.stepLabel,
        reason: parsed.data.reason,
        legalBasis: parsed.data.legalBasis,
        evidenceRef: parsed.data.evidenceRef ?? null,
        recordedByUserId: dbUser.id,
        recordedByName: dbUser.fullName || dbUser.email,
        recordedAt: new Date().toISOString(),
      };

      const updatedTruth: ProcessSourceOfTruth = {
        ...truth,
        justifiedExceptions: [...(truth.justifiedExceptions ?? []), entry],
      };

      await db
        .update(processes)
        .set({ sourceOfTruthJson: updatedTruth, updatedAt: new Date() })
        .where(eq(processes.id, processId));

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: roleCtx.activeRoleLabel,
        accion: 'EXCEPCION_JUSTIFICADA',
        detalle: `[${entry.phase}] ${entry.stepLabel}: ${entry.reason} (Base: ${entry.legalBasis})`,
      });

      res.status(201).json({ exception: entry });
    } catch (err) {
      console.error('POST /justified-exceptions failed:', err);
      res.status(500).json({ error: 'No se pudo registrar la excepción justificada.' });
    }
  },
);

// POST /api/servant/processes/:processId/documents/generate-draft — Genera .docx con marca de agua borrador y congelamiento de versión
servantWorkspaceRouter.post(
  '/processes/:processId/documents/generate-draft',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Identificador de expediente inválido.' });
        return;
      }

      const schema = z.object({
        templateId: z.number().int().positive().nullable().optional(),
        phase: z.enum(['PREPARATORIA', 'PRECONTRACTUAL', 'CONTRACTUAL', 'CIERRE_EVALUACION']),
        docType: z.string().trim().min(2).max(60),
        customTitle: z.string().trim().max(180).optional(),
        lifecycleState: z.enum(['DRAFT', 'FINALIZED']).default('DRAFT'),
        activeRoleCode: z.string().trim().max(60).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Parámetros de generación inválidos.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const roleCtx = await resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: parsed.data.activeRoleCode ?? null,
      });
      if (roleCtx.isReadOnlyAuditMode) {
        res.status(403).json({ error: 'Control Interno / Auditoría es de solo lectura.' });
        return;
      }

      // Verificar si el expediente ya tiene una versión congelada para este docType
      const frozenMap = { ...(proc.frozenTemplateVersionMapJson ?? {}) };
      const frozenRef = frozenMap[parsed.data.docType];
      const effectiveTemplateId = frozenRef?.templateId ?? parsed.data.templateId ?? null;

      let tplRow = null;
      if (effectiveTemplateId) {
        const [found] = await db
          .select()
          .from(documentTemplates)
          .where(eq(documentTemplates.id, effectiveTemplateId))
          .limit(1);
        tplRow = found ?? null;
      }

      let templateBuffer: Buffer | null = null;
      if (tplRow?.storageKey) {
        try {
          templateBuffer = await storageAdapter.getObject(tplRow.storageKey);
        } catch {
          templateBuffer = null;
        }
      }

      const currentNorm = await getCurrentNormativeVersion();
      const truth: ProcessSourceOfTruth = proc.sourceOfTruthJson ?? {};
      const valuesMap = buildFullTemplateValuesMap({
        process: {
          code: proc.code,
          soceCode: proc.soceCode,
          title: proc.title,
          objectDescription: proc.objectDescription,
          procedureLabel:
            PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
          cpcCode: proc.cpcCode,
          cpcJustification: proc.cpcJustification,
          budgetUsd: Number(proc.budgetUsd),
          fiscalYear: proc.fiscalYear,
          currentPhase: proc.currentPhase,
          currentAreaLabel: AREA_LABELS[proc.currentAreaCode] || proc.currentAreaCode,
          awardedSupplierName: proc.awardedSupplierName,
          awardedSupplierRuc: proc.awardedSupplierRuc,
          requiresSercop04Retention: proc.requiresSercop04Retention,
          entityName: proc.entityName,
          entityRuc: proc.entityRuc,
          sourceOfTruth: truth,
        },
        profile: dbUser.institutionProfileJson ?? {},
        userFullName: dbUser.fullName || dbUser.email,
        userCedula: dbUser.cedula,
        normativeVersionCode: currentNorm?.code || 'LOSNCP-2025-DE461-2026',
        isoCode: tplRow?.isoCode,
      });

      const docTitle = parsed.data.customTitle || tplRow?.name || `${parsed.data.docType} — ${proc.code}`;
      const fallbackBody = [
        'ENTIDAD CONTRATANTE: {{entidad.razon_social}} (RUC: {{entidad.ruc}})',
        'UBICACIÓN: {{entidad.ubicacion_completa}}',
        'EXPEDIENTE: {{expediente.codigo_interno}} · CÓDIGO SERCOP: {{expediente.codigo_proceso}}',
        'PROCEDIMIENTO: {{expediente.tipo_proceso}} · CPC NIVEL 9: {{expediente.codigo_cpc}}',
        '',
        '1. OBJETO DE LA CONTRATACIÓN',
        '{{expediente.objeto}}',
        '{{object_description}}',
        '',
        '2. PRESUPUESTO REFERENCIAL, PARTIDA Y PLAZO',
        'Presupuesto referencial (sin IVA): {{economico.presupuesto_referencial}} ({{economico.presupuesto_letras}})',
        'Partida presupuestaria: {{economico.partida_presupuestaria}}',
        'Anticipo pactado: {{economico.anticipo_porcentaje}}',
        'Plazo de ejecución: {{temporal.plazo_dias}} {{temporal.tipo_plazo}}',
        '',
        '3. RESPONSABILIDAD Y SUSCRIPCIÓN',
        'Máxima Autoridad / Delegado: {{entidad.maxima_autoridad}} — {{entidad.cargo_maxima_autoridad}}',
        'Área Requirente: {{firmas.area_requirente}}',
        'Administrador de Contrato: {{firmas.administrador_contrato}}',
      ].join('\n');

      const isDraft = parsed.data.lifecycleState === 'DRAFT';
      const docxBuffer = await renderDocxWithDraftWatermark({
        templateBuffer,
        title: docTitle,
        isoCode: tplRow?.isoCode,
        fallbackBodyText: fallbackBody,
        values: valuesMap,
        isDraft,
      });

      const sha256Hash = crypto.createHash('sha256').update(docxBuffer).digest('hex');
      const existingSameType = await db
        .select({ id: processDocuments.id })
        .from(processDocuments)
        .where(
          and(
            eq(processDocuments.processId, processId),
            eq(processDocuments.docType, parsed.data.docType),
          ),
        );
      const nextDocVersion = existingSameType.length + 1;
      const safeFileName = sanitizeFilename(
        `${proc.code}_${parsed.data.docType}_v${nextDocVersion}${isDraft ? '_BORRADOR' : ''}.docx`,
      );

      const stored = await storageAdapter.putObject(
        `processes/${processId}/${parsed.data.phase.toLowerCase()}/${safeFileName}`,
        docxBuffer,
      );

      const [docRow] = await db
        .insert(processDocuments)
        .values({
          processId,
          templateId: tplRow?.id ?? null,
          phase: parsed.data.phase,
          docType: parsed.data.docType,
          fileName: safeFileName,
          storageKey: stored.storageKey,
          sha256Hash,
          version: nextDocVersion,
          lifecycleState: parsed.data.lifecycleState,
          templateVersionUsed: tplRow?.templateVersion ?? 1,
          sourceOfTruthVersionAtGen: truth.versionNumber ?? 1,
          isOutdatedAgainstTruth: false,
          watermarkApplied: isDraft,
          uploadedByUserId: dbUser.id,
        })
        .returning();

      // Congelar versión de plantilla en este expediente para estabilidad jurídica
      if (tplRow && !frozenMap[parsed.data.docType]) {
        frozenMap[parsed.data.docType] = {
          templateId: tplRow.id,
          templateVersion: tplRow.templateVersion,
          frozenAt: new Date().toISOString(),
        };
        await db
          .update(processes)
          .set({ frozenTemplateVersionMapJson: frozenMap, updatedAt: new Date() })
          .where(eq(processes.id, processId));
      }

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        documentoIdRef: `${parsed.data.docType}-V${nextDocVersion}`,
        versionLabel: `${nextDocVersion}.0`,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: roleCtx.activeRoleLabel,
        accion: isDraft ? 'GENERACION_BORRADOR_DOCX' : 'EMISION_DOCUMENTO_FINAL',
        detalle: `Documento ${safeFileName} generado desde plantilla v${tplRow?.templateVersion ?? 1}${
          isDraft ? ' con marca de agua de borrador no vinculante.' : '.'
        }`,
        hashReferenciaArchivo: sha256Hash,
      });

      res.status(201).json({
        document: { ...docRow, createdAt: docRow.createdAt.toISOString() },
        downloadBase64: docxBuffer.toString('base64'),
      });
    } catch (err) {
      console.error('POST /documents/generate-draft failed:', err);
      res.status(500).json({ error: 'No se pudo generar el documento.' });
    }
  },
);

// POST /api/servant/processes/:processId/documents/upload — Sube archivo y valida FirmaEC si es PDF
servantWorkspaceRouter.post(
  '/processes/:processId/documents/upload',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Identificador de expediente inválido.' });
        return;
      }

      const schema = z.object({
        phase: z.enum(['PREPARATORIA', 'PRECONTRACTUAL', 'CONTRACTUAL', 'CIERRE_EVALUACION']),
        docType: z.string().trim().min(2).max(60),
        fileName: z.string().trim().min(1).max(200),
        fileBase64: z.string().min(10).max(20_000_000),
        lifecycleState: z.enum(['DRAFT', 'FINALIZED', 'SIGNED']).default('FINALIZED'),
        activeRoleCode: z.string().trim().max(60).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Archivo inválido o incompleto.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const roleCtx = await resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: parsed.data.activeRoleCode ?? null,
      });
      if (roleCtx.isReadOnlyAuditMode) {
        res.status(403).json({ error: 'Control Interno / Auditoría es de solo lectura.' });
        return;
      }

      const buffer = Buffer.from(parsed.data.fileBase64, 'base64');
      const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');

      // Verificación automática de FirmaEC para archivos PDF
      let firmaEcItem: FirmaEcFileVerificationItem | null = null;
      let hasElectronicSignature = parsed.data.lifecycleState === 'SIGNED';
      if (parsed.data.fileName.toLowerCase().endsWith('.pdf')) {
        try {
          const report = await verifyFirmaEcUpload({
            fileName: parsed.data.fileName,
            fileBase64: parsed.data.fileBase64,
          });
          firmaEcItem = report.files[0] ?? null;
          if (firmaEcItem?.signatureDetected) {
            hasElectronicSignature = true;
          }
        } catch {
          firmaEcItem = null;
        }
      }

      const existingSameType = await db
        .select({ id: processDocuments.id })
        .from(processDocuments)
        .where(
          and(
            eq(processDocuments.processId, processId),
            eq(processDocuments.docType, parsed.data.docType),
          ),
        );
      const nextVersion = existingSameType.length + 1;
      const safeName = sanitizeFilename(parsed.data.fileName);
      const stored = await storageAdapter.putObject(
        `processes/${processId}/${parsed.data.phase.toLowerCase()}/v${nextVersion}_${safeName}`,
        buffer,
      );

      const truthVersion = proc.sourceOfTruthJson?.versionNumber ?? 1;
      const effectiveLifecycle = hasElectronicSignature ? 'SIGNED' : parsed.data.lifecycleState;

      const [docRow] = await db
        .insert(processDocuments)
        .values({
          processId,
          phase: parsed.data.phase,
          docType: parsed.data.docType,
          fileName: safeName,
          storageKey: stored.storageKey,
          sha256Hash,
          version: nextVersion,
          lifecycleState: effectiveLifecycle,
          sourceOfTruthVersionAtGen: truthVersion,
          isOutdatedAgainstTruth: false,
          watermarkApplied: false,
          firmaEcReportJson: firmaEcItem,
          hasElectronicSignature,
          uploadedByUserId: dbUser.id,
        })
        .returning();

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        documentoIdRef: `${parsed.data.docType}-V${nextVersion}`,
        versionLabel: `${nextVersion}.0`,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: roleCtx.activeRoleLabel,
        accion: hasElectronicSignature ? 'CARGA_DOCUMENTO_FIRMADO' : 'CARGA_DOCUMENTO',
        detalle: `Archivo ${safeName} cargado en fase ${parsed.data.phase}.${
          firmaEcItem
            ? ` Verificación FirmaEC: ${firmaEcItem.status}${firmaEcItem.ecuadorCaDetected ? ` (${firmaEcItem.ecuadorCaDetected})` : ''}.`
            : ''
        }`,
        hashReferenciaArchivo: sha256Hash,
      });

      res.status(201).json({
        document: { ...docRow, createdAt: docRow.createdAt.toISOString() },
        firmaEcItem,
      });
    } catch (err) {
      console.error('POST /documents/upload failed:', err);
      res.status(500).json({ error: 'No se pudo cargar el documento.' });
    }
  },
);

// PATCH /api/servant/processes/:processId/documents/:docId/lifecycle
servantWorkspaceRouter.patch(
  '/processes/:processId/documents/:docId/lifecycle',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      const docId = parsePositiveInt(req.params['docId']);
      if (!processId || !docId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const schema = z.object({
        lifecycleState: z.enum(['DRAFT', 'FINALIZED', 'SIGNED']),
        activeRoleCode: z.string().trim().max(60).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Estado documental inválido.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const roleCtx = await resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: parsed.data.activeRoleCode ?? null,
      });
      if (roleCtx.isReadOnlyAuditMode) {
        res.status(403).json({ error: 'Control Interno / Auditoría es de solo lectura.' });
        return;
      }
      const [updated] = await db
        .update(processDocuments)
        .set({
          lifecycleState: parsed.data.lifecycleState,
          hasElectronicSignature: parsed.data.lifecycleState === 'SIGNED',
        })
        .where(and(eq(processDocuments.id, docId), eq(processDocuments.processId, processId)))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Documento no encontrado.' });
        return;
      }

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        documentoIdRef: `${updated.docType}-V${updated.version}`,
        versionLabel: `${updated.version}.0`,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: roleCtx.activeRoleLabel,
        accion: 'CAMBIO_ESTADO_DOCUMENTAL',
        detalle: `Documento ${updated.fileName} marcado como ${parsed.data.lifecycleState}.`,
        hashReferenciaArchivo: updated.sha256Hash,
      });

      res.json({ document: { ...updated, createdAt: updated.createdAt.toISOString() } });
    } catch (err) {
      console.error('PATCH /documents/:docId/lifecycle failed:', err);
      res.status(500).json({ error: 'No se pudo actualizar el estado del documento.' });
    }
  },
);

// GET /api/servant/processes/:processId/export-zip?phase=... — Paquete ZIP real ordenado por fases SERCOP + Manifiesto CGE
servantWorkspaceRouter.get('/processes/:processId/export-zip', async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de expediente inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
    if (!allowed || !proc) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const phaseFilter = typeof req.query['phase'] === 'string' ? req.query['phase'] : null;
    const [docs, integrity, trail] = await Promise.all([
      db
        .select()
        .from(processDocuments)
        .where(eq(processDocuments.processId, processId))
        .orderBy(processDocuments.createdAt),
      computeProcessIntegrityAndDiscrepancies(processId),
      db
        .select()
        .from(processAuditTrail)
        .where(eq(processAuditTrail.processId, processId))
        .orderBy(processAuditTrail.createdAt),
    ]);

    const filteredDocs = phaseFilter ? docs.filter((d) => d.phase === phaseFilter) : docs;

    const folderByPhase: Record<string, string> = {
      PREPARATORIA: '01_Preparatoria',
      PRECONTRACTUAL: '02_Precontractual',
      CONTRACTUAL: '03_Contractual',
      CIERRE_EVALUACION: '04_Cierre_y_Archivo',
    };

    const zip = new JSZip();
    // Crear estructura formal de carpetas por fase SERCOP
    if (!phaseFilter) {
      for (const folder of Object.values(folderByPhase)) {
        zip.folder(folder);
      }
    }

    const dossierArtifacts = [];
    for (let i = 0; i < filteredDocs.length; i += 1) {
      const d = filteredDocs[i]!;
      const folder = folderByPhase[d.phase] || '04_Cierre_y_Archivo';
      const numberedName = `${String(i + 1).padStart(2, '0')}_${sanitizeFilename(d.fileName)}`;
      try {
        const buf = await storageAdapter.getObject(d.storageKey);
        zip.file(`${folder}/${numberedName}`, buf);
      } catch {
        zip.file(
          `${folder}/${numberedName}.txt`,
          `Referencia documental: ${d.fileName}\nSHA-256: ${d.sha256Hash}\nEstado: ${d.lifecycleState}`,
        );
      }

      dossierArtifacts.push({
        phase:
          d.phase === 'CIERRE_EVALUACION'
            ? ('CIERRE_CGE' as const)
            : (d.phase as 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL'),
        sourceType: d.docType,
        documentCode: `${d.docType}-V${d.version}`,
        title: d.fileName,
        recordedAt: d.createdAt,
        sha256Hash: d.sha256Hash,
      });
    }

    const manifest = buildFoliatedDossierManifest(dossierArtifacts);
    const observations = integrity?.observations ?? [];
    const discrepancies = integrity?.discrepancies ?? [];
    const exceptions = proc.sourceOfTruthJson?.justifiedExceptions ?? [];

    const manifestLines = [
      'MANIFIESTO E ÍNDICE FOLIADO DE EXPEDIENTE — CONTRATA 360 (SERCOP / CGE)',
      `Expediente interno: ${proc.code}`,
      `Código SERCOP: ${proc.soceCode || 'Pendiente'}`,
      `Entidad Contratante: ${proc.entityName || dbUser.institutionProfileJson?.entityName || 'No registrada'}`,
      `Objeto: ${proc.title}`,
      `Procedimiento: ${PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType}`,
      `Presupuesto referencial: USD ${Number(proc.budgetUsd).toLocaleString('es-EC', { minimumFractionDigits: 2 })}`,
      `Fecha de generación del paquete: ${new Date().toISOString()}`,
      `Integridad criptográfica (Raíz Merkle SHA-256): ${manifest.rootMerkleSha256}`,
      '',
      '1. ÍNDICE NUMERADO DE DOCUMENTOS Y HASHES SHA-256',
      ...manifest.items.map(
        (it) =>
          `Folio ${String(it.folioNumber).padStart(3, '0')} | ${it.phase} | ${it.title} | SHA-256: ${it.sha256Hash}`,
      ),
      '',
      `2. EXCEPCIONES JUSTIFICADAS REGISTRADAS (${exceptions.length})`,
      ...(exceptions.length > 0
        ? exceptions.map(
            (e) => `- [${e.phase}] ${e.stepLabel}: ${e.reason} (Base legal: ${e.legalBasis})`,
          )
        : ['- Sin excepciones operativas registradas.']),
      '',
      `3. DISCREPANCIAS AUTOMÁTICAS Y OBSERVACIONES DE CONTROL INTERNO (${discrepancies.length} / ${observations.length})`,
      ...discrepancies.map((d) => `- [${d.severity}] ${d.title}: ${d.detail}`),
      ...observations.map(
        (o) => `- [${o.severity} · ${o.status}] ${o.title} (${o.documentRefLabel}): ${o.detail}`,
      ),
      '',
      `4. BITÁCORA FORENSE DE ACTORES INTERVINIENTES (${trail.length} registros)`,
      ...trail.map(
        (t) =>
          `${t.createdAt.toISOString()} | ${t.actorIdCode} (${t.rolEnExpediente}) | ${t.accion} | ${t.detalle}`,
      ),
    ];

    const manifestDocx = await buildCleanDocxBuffer({
      title: `Manifiesto e Índice Foliado CGE — ${proc.code}`,
      isoCode: `MANIFIESTO-${proc.code}`,
      bodyText: manifestLines.join('\n'),
      values: {},
    });

    zip.file('00_MANIFIESTO_INDICE_CGE.docx', manifestDocx);
    zip.file(
      '00_manifest_integridad.json',
      JSON.stringify(
        {
          expediente: proc.code,
          codigo_sercop: proc.soceCode,
          generado_en: new Date().toISOString(),
          raiz_merkle_sha256: manifest.rootMerkleSha256,
          total_folios: manifest.totalFolios,
          estado_integridad: manifest.integrityStatus,
          folios: manifest.items,
          excepciones_justificadas: exceptions,
          discrepancias: discrepancies,
          observaciones_control_interno: observations,
          bitacora_forense: trail.map((t) => ({
            expediente_id: t.expedienteCode,
            documento_id: t.documentoIdRef,
            version: t.versionLabel,
            actor_id: t.actorIdCode,
            rol_en_expediente: t.rolEnExpediente,
            accion: t.accion,
            detalle: t.detalle,
            timestamp: t.createdAt.toISOString(),
            hash_referencia_archivo: t.hashReferenciaArchivo,
          })),
        },
        null,
        2,
      ),
    );

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const zipFileName = sanitizeFilename(
      `Expediente_${proc.code}${phaseFilter ? `_${phaseFilter}` : '_CGE_SERCOP'}.zip`,
    );

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFileName}"`);
    res.send(zipBuffer);
  } catch (err) {
    console.error('GET /export-zip failed:', err);
    res.status(500).json({ error: 'No se pudo generar el paquete ZIP del expediente.' });
  }
});

// ============================================================================
// 2. CENTRO DE CALCULADORAS (STANDALONE + "ENVIAR AL EXPEDIENTE")
// ============================================================================

// POST /api/servant/calculators/run
servantWorkspaceRouter.post('/calculators/run', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      calculatorId: z.enum([
        'PROCEDURE_SELECTOR',
        'EXPERIENCE',
        'BUDGET_DISPERSION',
        'FINANCIAL_RATIOS',
        'EVALUATION_MATRIX',
        'SOCE_SCHEDULE',
        'PENALTIES',
        'GUARANTEES',
        'ECONOMIC_LIQUIDATION',
        'MODIFICATION_CAPS',
        'PRICE_ADJUSTMENT',
      ]),
      payload: z.record(z.string(), z.unknown()),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Calculadora o parámetros inválidos.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const localHolidays = dbUser.institutionProfileJson?.localHolidays ?? [];
    const p = parsed.data.payload;

    let result: Record<string, unknown>;
    switch (parsed.data.calculatorId) {
      case 'PROCEDURE_SELECTOR':
        result = calculateProcedureSelection(p as unknown as Parameters<typeof calculateProcedureSelection>[0]);
        break;
      case 'EXPERIENCE':
        result = calculateExperienceThresholds(p as unknown as Parameters<typeof calculateExperienceThresholds>[0]);
        break;
      case 'BUDGET_DISPERSION':
        result = calculateBudgetDispersion(p as unknown as Parameters<typeof calculateBudgetDispersion>[0]);
        break;
      case 'FINANCIAL_RATIOS':
        result = calculateFinancialRatios(p as unknown as Parameters<typeof calculateFinancialRatios>[0]);
        break;
      case 'EVALUATION_MATRIX':
        result = calculateEvaluationMatrix(p as unknown as Parameters<typeof calculateEvaluationMatrix>[0]);
        break;
      case 'SOCE_SCHEDULE':
        result = calculateSoceSchedule({
          ...(p as unknown as Parameters<typeof calculateSoceSchedule>[0]),
          localHolidays: Array.isArray(p['localHolidays'])
            ? (p['localHolidays'] as string[])
            : localHolidays,
        });
        break;
      case 'PENALTIES':
        result = calculateContractPenalties(p as unknown as Parameters<typeof calculateContractPenalties>[0]);
        break;
      case 'GUARANTEES':
        result = calculateGuaranteesParameterized(
          p as unknown as Parameters<typeof calculateGuaranteesParameterized>[0],
        );
        break;
      case 'ECONOMIC_LIQUIDATION':
        result = calculateEconomicLiquidation(
          p as unknown as Parameters<typeof calculateEconomicLiquidation>[0],
        );
        break;
      case 'MODIFICATION_CAPS':
        result = calculateModificationCaps(
          p as unknown as Parameters<typeof calculateModificationCaps>[0],
        );
        break;
      case 'PRICE_ADJUSTMENT':
        result = calculatePolynomialPriceAdjustment(
          p as unknown as Parameters<typeof calculatePolynomialPriceAdjustment>[0],
        );
        break;
    }

    res.json({ calculatorId: parsed.data.calculatorId, result });
  } catch (err) {
    console.error('POST /calculators/run failed:', err);
    res.status(500).json({ error: 'No se pudo ejecutar el cálculo solicitado.' });
  }
});

// POST /api/servant/calculators/anti-fragmentation-csv — Analizador con importador CSV/XLSX
servantWorkspaceRouter.post('/calculators/anti-fragmentation-csv', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      fiscalYear: z.number().int().min(2020).max(2040),
      proposedCpcCode: z.string().trim().regex(/^\d{5,9}$/),
      proposedBudgetUsd: z.number().nonnegative(),
      proposedSupplierRuc: z.string().trim().max(20).optional(),
      importedRows: z
        .array(
          z.object({
            code: z.string().trim().max(80).optional(),
            title: z.string().trim().max(200).optional(),
            cpcCode: z.string().trim().max(20),
            budgetUsd: z.number().nonnegative(),
            supplierRuc: z.string().trim().max(20).optional(),
          }),
        )
        .max(500)
        .default([]),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Ingresa un CPC válido (5 a 9 dígitos) y monto referencial.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const dbProcs = await db
      .select({
        code: processes.code,
        title: processes.title,
        cpcCode: processes.cpcCode,
        budgetUsd: processes.budgetUsd,
        awardedSupplierRuc: processes.awardedSupplierRuc,
      })
      .from(processes)
      .where(
        and(eq(processes.ownerUserId, dbUser.id), eq(processes.fiscalYear, parsed.data.fiscalYear)),
      );

    const combined = [
      ...dbProcs.map((p) => ({
        source: 'EXPEDIENTE_CONTRATA360',
        code: p.code,
        title: p.title,
        cpcCode: p.cpcCode,
        budgetUsd: Number(p.budgetUsd),
        supplierRuc: p.awardedSupplierRuc || '',
      })),
      ...parsed.data.importedRows.map((r, idx) => ({
        source: 'HISTORICO_IMPORTADO',
        code: r.code || `HIST-${idx + 1}`,
        title: r.title || 'Compra histórica importada',
        cpcCode: r.cpcCode.replace(/\D/g, ''),
        budgetUsd: r.budgetUsd,
        supplierRuc: (r.supplierRuc || '').replace(/\D/g, ''),
      })),
    ];

    const family5 = parsed.data.proposedCpcCode.slice(0, 5);
    const sameCpc = combined.filter((r) => r.cpcCode === parsed.data.proposedCpcCode);
    const sameFamily5 = combined.filter((r) => r.cpcCode.slice(0, 5) === family5);

    const existingCpcUsd = sameCpc.reduce((a, b) => a + b.budgetUsd, 0);
    const projectedCpcUsd = Number((existingCpcUsd + parsed.data.proposedBudgetUsd).toFixed(2));
    const existingFamilyUsd = sameFamily5.reduce((a, b) => a + b.budgetUsd, 0);
    const projectedFamilyUsd = Number((existingFamilyUsd + parsed.data.proposedBudgetUsd).toFixed(2));

    const cleanRuc = (parsed.data.proposedSupplierRuc || '').replace(/\D/g, '');
    const supplierMatches = cleanRuc ? combined.filter((r) => r.supplierRuc === cleanRuc) : [];

    const riskLevel =
      parsed.data.proposedBudgetUsd <= INFIMA_FIXED_THRESHOLD_USD &&
      projectedFamilyUsd > INFIMA_FIXED_THRESHOLD_USD
        ? 'CRITICAL_FRAGMENTATION'
        : projectedFamilyUsd >= INFIMA_FIXED_THRESHOLD_USD * 0.75
          ? 'WARNING'
          : 'OK';

    res.json({
      fiscalYear: parsed.data.fiscalYear,
      cpcCode: parsed.data.proposedCpcCode,
      family5,
      infimaCapUsd: INFIMA_FIXED_THRESHOLD_USD,
      existingCpcCount: sameCpc.length,
      projectedCpcUsd,
      existingFamilyCount: sameFamily5.length,
      projectedFamilyUsd,
      riskLevel,
      recurrenceAlert: Boolean(cleanRuc && supplierMatches.length >= 1),
      supplierPriorCount: supplierMatches.length,
      matches: sameFamily5,
      summary:
        riskLevel === 'CRITICAL_FRAGMENTATION'
          ? `Riesgo de fraccionamiento: el acumulado en familia CPC ${family5} alcanza USD ${projectedFamilyUsd.toFixed(2)}, superando el tope anual de Ínfima Cuantía (USD ${INFIMA_FIXED_THRESHOLD_USD.toLocaleString('es-EC')}).`
          : riskLevel === 'WARNING'
            ? `Atención preventiva: el acumulado en familia CPC ${family5} llega a USD ${projectedFamilyUsd.toFixed(2)} (${Math.round((projectedFamilyUsd / INFIMA_FIXED_THRESHOLD_USD) * 100)}% del tope anual).`
            : `Sin fraccionamiento detectado para CPC ${parsed.data.proposedCpcCode} (acumulado proyectado USD ${projectedFamilyUsd.toFixed(2)}).`,
    });
  } catch (err) {
    console.error('POST /calculators/anti-fragmentation-csv failed:', err);
    res.status(500).json({ error: 'No se pudo ejecutar el analizador anti-fraccionamiento.' });
  }
});

// POST /api/servant/calculators/apply/:processId — Botón "Enviar al expediente"
servantWorkspaceRouter.post('/calculators/apply/:processId', async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Expediente inválido.' });
      return;
    }

    const schema = z.object({
      calculatorId: z.string().trim().min(2).max(60),
      label: z.string().trim().min(2).max(160),
      inputs: z.record(z.string(), z.unknown()),
      outputs: z.record(z.string(), z.unknown()),
      formulaSummary: z.string().trim().max(1000),
      syncBudgetUsd: z.number().positive().optional(),
      syncExecutionDays: z.number().int().positive().optional(),
      syncAdvancePct: z.number().min(0).max(70).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de cálculo incompletos para aplicar al expediente.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
    if (!allowed || !proc) {
      res.status(403).json({ error: 'No tienes acceso a este expediente.' });
      return;
    }

    const roleCtx = await resolveContextualRoleForProcess({ processId, userId: dbUser.id });
    if (roleCtx.isReadOnlyAuditMode) {
      res.status(403).json({
        error:
          'En modo Control Interno / Auditoría puedes reproducir y verificar fórmulas, pero no modificar el expediente.',
      });
      return;
    }

    const truth: ProcessSourceOfTruth = proc.sourceOfTruthJson ?? {};
    const nextVersion = (truth.versionNumber ?? 1) + 1;
    const snapshots = { ...(truth.calculatorSnapshots ?? {}) };
    snapshots[parsed.data.calculatorId] = {
      calculatorId: parsed.data.calculatorId,
      label: parsed.data.label,
      inputs: parsed.data.inputs,
      outputs: parsed.data.outputs,
      formulaSummary: parsed.data.formulaSummary,
      appliedByUserId: dbUser.id,
      appliedByName: dbUser.fullName || dbUser.email,
      appliedAt: new Date().toISOString(),
    };

    const updatedTruth: ProcessSourceOfTruth = {
      ...truth,
      versionNumber: nextVersion,
      calculatorSnapshots: snapshots,
      ...(parsed.data.syncExecutionDays !== undefined
        ? { executionDays: parsed.data.syncExecutionDays }
        : {}),
      ...(parsed.data.syncAdvancePct !== undefined
        ? { advancePct: parsed.data.syncAdvancePct }
        : {}),
      lastEditedAt: new Date().toISOString(),
    };

    await db
      .update(processes)
      .set({
        ...(parsed.data.syncBudgetUsd !== undefined
          ? {
              budgetUsd: parsed.data.syncBudgetUsd.toFixed(2),
              requiresSercop04Retention: parsed.data.syncBudgetUsd >= 1_000_000,
            }
          : {}),
        sourceOfTruthJson: updatedTruth,
        updatedAt: new Date(),
      })
      .where(eq(processes.id, processId));

    await appendForensicTrailEntry({
      processId,
      expedienteCode: proc.code,
      versionLabel: `v${nextVersion}`,
      actorUserId: dbUser.id,
      actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
      rolEnExpediente: roleCtx.activeRoleLabel,
      accion: `CALCULO_APLICADO_${parsed.data.calculatorId}`,
      detalle: `${parsed.data.label}: ${parsed.data.formulaSummary}`,
    });

    res.json({ ok: true, appliedAt: snapshots[parsed.data.calculatorId]!.appliedAt });
  } catch (err) {
    console.error('POST /calculators/apply/:processId failed:', err);
    res.status(500).json({ error: 'No se pudo enviar el cálculo al expediente.' });
  }
});

// ============================================================================
// 3. FORMATOS Y PLANTILLAS (CONCILIACIÓN 3 CUBETAS + VERSIONADO CONGELADO)
// ============================================================================

// GET /api/servant/templates
servantWorkspaceRouter.get('/templates', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const rows = await db
      .select()
      .from(documentTemplates)
      .where(
        or(
          and(isNull(documentTemplates.organizationId), isNull(documentTemplates.ownerUserId)),
          eq(documentTemplates.ownerUserId, dbUser.id),
        ),
      )
      .orderBy(desc(documentTemplates.updatedAt));

    const enriched = rows.map((tpl) => {
      const hasRecon =
        tpl.reconciliationJson &&
        ((tpl.reconciliationJson.conciledRequired?.length ?? 0) > 0 ||
          (tpl.reconciliationJson.missingRequired?.length ?? 0) > 0 ||
          (tpl.reconciliationJson.entityCustom?.length ?? 0) > 0);
      const reconciliation = hasRecon
        ? tpl.reconciliationJson
        : reconcileTemplateIntoThreeBuckets({
            plainText: tpl.mappedVariables.map((v) => `{{${v}}}`).join(' '),
            docType: tpl.docType,
          });
      return {
        ...tpl,
        reconciliation,
        updatedAt: tpl.updatedAt.toISOString(),
      };
    });

    res.json({
      templates: enriched,
      dictionary: SIX_DOMAIN_VARIABLE_DICTIONARY,
    });
  } catch (err) {
    console.error('GET /api/servant/templates failed:', err);
    res.status(500).json({ error: 'No se pudo cargar el catálogo de formatos y plantillas.' });
  }
});

// POST /api/servant/templates/upload — Carga .docx, conciliación 3 cubetas y versionado inmutable
servantWorkspaceRouter.post('/templates/upload', async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      docType: z.string().trim().min(2).max(60),
      name: z.string().trim().min(3).max(160),
      isoCode: z.string().trim().max(60).optional(),
      fileBase64: z.string().min(20).max(5_000_000),
      replaceTemplateId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de plantilla inválidos. Carga un archivo .docx.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const buffer = Buffer.from(parsed.data.fileBase64, 'base64');
    if (buffer.byteLength > MAX_DOCX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'El archivo .docx supera el límite máximo de 3 MB.' });
      return;
    }

    const plainText = await extractTextFromDocxBuffer(buffer);
    const hasComplexStructure = await detectDocxComplexStructure(buffer);
    const reconciliation = reconcileTemplateIntoThreeBuckets({
      plainText,
      docType: parsed.data.docType,
      hasComplexStructure,
    });
    const scan = runNormativeAntivirus({ plainText, docType: parsed.data.docType });

    // Regla de Congelamiento por Versión:
    // Al actualizar una plantilla existente, se crea una nueva versión v+1 preservando la anterior para expedientes ya iniciados
    let nextVersion = 1;
    if (parsed.data.replaceTemplateId) {
      const [prev] = await db
        .select({ templateVersion: documentTemplates.templateVersion })
        .from(documentTemplates)
        .where(eq(documentTemplates.id, parsed.data.replaceTemplateId))
        .limit(1);
      if (prev) {
        nextVersion = prev.templateVersion + 1;
      }
    }

    const stored = await storageAdapter.putObject(
      `templates/user-${dbUser.id}/${sanitizeFilename(parsed.data.docType)}_v${nextVersion}_${Date.now()}.docx`,
      buffer,
    );

    const [created] = await db
      .insert(documentTemplates)
      .values({
        organizationId: null,
        ownerUserId: dbUser.id,
        docType: parsed.data.docType,
        name: parsed.data.name,
        isoCode: parsed.data.isoCode || null,
        templateVersion: nextVersion,
        isOfficialSercopInalterable: false,
        storageKey: stored.storageKey,
        mappedVariables: scan.extractedVariables,
        reconciliationJson: reconciliation,
        antivirusStatus: scan.status,
        antivirusFindings: scan.findings,
      })
      .returning();

    res.status(201).json({
      template: { ...created, reconciliation, updatedAt: created.updatedAt.toISOString() },
      normativeChecks: scan.findings,
    });
  } catch (err) {
    console.error('POST /api/servant/templates/upload failed:', err);
    res.status(400).json({
      error: err instanceof Error ? err.message : 'No se pudo procesar la plantilla .docx.',
    });
  }
});

// PATCH /api/servant/templates/:templateId/mappings — Mapeo libre Cubeta 3
servantWorkspaceRouter.patch('/templates/:templateId/mappings', async (req: AuthRequest, res) => {
  try {
    const templateId = parsePositiveInt(req.params['templateId']);
    if (!templateId) {
      res.status(400).json({ error: 'Plantilla inválida.' });
      return;
    }

    const schema = z.object({
      customMappings: z.record(z.string(), z.string().max(240)),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Mapeo de campos inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [tpl] = await db
      .select()
      .from(documentTemplates)
      .where(eq(documentTemplates.id, templateId))
      .limit(1);

    if (!tpl || (tpl.ownerUserId !== null && tpl.ownerUserId !== dbUser.id)) {
      res.status(403).json({ error: 'No tienes permiso para editar esta plantilla.' });
      return;
    }

    const recon = tpl.reconciliationJson ?? {};
    const updatedCustom = (recon.entityCustom ?? []).map((item) => {
      const cleanVar = item.variable.replace(/^\{\{|\}\}$/g, '').trim();
      return {
        ...item,
        mappedSource: parsed.data.customMappings[cleanVar] ?? item.mappedSource ?? '',
      };
    });

    const nextRecon = {
      ...recon,
      entityCustom: updatedCustom,
      customMappings: parsed.data.customMappings,
      reconciledAt: new Date().toISOString(),
    };

    const [updated] = await db
      .update(documentTemplates)
      .set({ reconciliationJson: nextRecon, updatedAt: new Date() })
      .where(eq(documentTemplates.id, templateId))
      .returning();

    res.json({
      template: { ...updated, reconciliation: nextRecon, updatedAt: updated.updatedAt.toISOString() },
    });
  } catch (err) {
    console.error('PATCH /templates/:templateId/mappings failed:', err);
    res.status(500).json({ error: 'No se pudo guardar el mapeo de variables.' });
  }
});

// ============================================================================
// 4. RBAC CONTEXTUAL Y PANEL DE OBSERVACIONES (CONTROL INTERNO / AUDITORÍA)
// ============================================================================

// POST /api/servant/processes/:processId/audit-observations
servantWorkspaceRouter.post(
  '/processes/:processId/audit-observations',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      if (!processId) {
        res.status(400).json({ error: 'Expediente inválido.' });
        return;
      }

      const schema = z.object({
        documentId: z.number().int().positive().nullable().optional(),
        documentRefLabel: z.string().trim().min(2).max(180),
        fieldRef: z.string().trim().max(120).default(''),
        severity: z.enum(['INFO', 'FORMAL_WARNING', 'CGE_MATERIAL_RISK']),
        title: z.string().trim().min(3).max(200),
        detail: z.string().trim().min(5).max(2000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Completa el título y detalle de la observación.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const roleCtx = await resolveContextualRoleForProcess({
        processId,
        userId: dbUser.id,
        requestedRoleCode: AUDIT_CONTROL_ROLE_CODE,
      });

      let refSha: string | null = null;
      if (parsed.data.documentId) {
        const [doc] = await db
          .select({ sha256Hash: processDocuments.sha256Hash })
          .from(processDocuments)
          .where(eq(processDocuments.id, parsed.data.documentId))
          .limit(1);
        refSha = doc?.sha256Hash ?? null;
      }

      const [obs] = await db
        .insert(processAuditObservations)
        .values({
          processId,
          documentId: parsed.data.documentId ?? null,
          documentRefLabel: parsed.data.documentRefLabel,
          fieldRef: parsed.data.fieldRef,
          severity: parsed.data.severity,
          status: 'OPEN',
          title: parsed.data.title,
          detail: parsed.data.detail,
          selfControlAlertNci401: roleCtx.selfControlAlertNci401,
          createdByUserId: dbUser.id,
          createdByName: dbUser.fullName || dbUser.email,
          createdByRole: 'Control Interno / Auditoría',
          referenceFileSha256: refSha,
        })
        .returning();

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        documentoIdRef: parsed.data.documentRefLabel,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: 'Control Interno / Auditoría',
        accion: 'REGISTRO_OBSERVACION',
        detalle: `[${parsed.data.severity}] ${parsed.data.title}: ${parsed.data.detail}${
          roleCtx.selfControlAlertNci401 ? ' (Condicionamiento NCI 401-01: autocontrol previo detectado)' : ''
        }`,
        hashReferenciaArchivo: refSha,
      });

      res.status(201).json({
        observation: {
          ...obs,
          createdAt: obs.createdAt.toISOString(),
          updatedAt: obs.updatedAt.toISOString(),
          resolvedAt: obs.resolvedAt?.toISOString() ?? null,
        },
      });
    } catch (err) {
      console.error('POST /audit-observations failed:', err);
      res.status(500).json({ error: 'No se pudo registrar la observación de control interno.' });
    }
  },
);

// PATCH /api/servant/processes/:processId/audit-observations/:obsId
servantWorkspaceRouter.patch(
  '/processes/:processId/audit-observations/:obsId',
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      const obsId = parsePositiveInt(req.params['obsId']);
      if (!processId || !obsId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const schema = z.object({
        status: z.enum(['OPEN', 'RESOLVED_IN_PHASE', 'ACCEPTED_EXCEPTION']),
        authorityJustification: z.string().trim().max(1500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Estado de observación inválido.' });
        return;
      }

      const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
      const { allowed, proc } = await authorizeServantProcess(dbUser.id, processId);
      if (!allowed || !proc) {
        res.status(403).json({ error: 'No tienes acceso a este expediente.' });
        return;
      }

      const [updated] = await db
        .update(processAuditObservations)
        .set({
          status: parsed.data.status,
          authorityJustification: parsed.data.authorityJustification ?? null,
          resolvedByUserId: parsed.data.status === 'OPEN' ? null : dbUser.id,
          resolvedAt: parsed.data.status === 'OPEN' ? null : new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(processAuditObservations.id, obsId),
            eq(processAuditObservations.processId, processId),
          ),
        )
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Observación no encontrada.' });
        return;
      }

      await appendForensicTrailEntry({
        processId,
        expedienteCode: proc.code,
        documentoIdRef: updated.documentRefLabel,
        actorUserId: dbUser.id,
        actorIdCode: dbUser.cedula ? `USR-EC-${dbUser.cedula}` : `USR-${dbUser.id}`,
        rolEnExpediente: 'Control Interno / Auditoría',
        accion: 'ACTUALIZACION_OBSERVACION',
        detalle: `Observación "${updated.title}" pasó a estado ${parsed.data.status}${
          parsed.data.authorityJustification
            ? ` (Justificación: ${parsed.data.authorityJustification})`
            : ''
        }.`,
      });

      res.json({
        observation: {
          ...updated,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
          resolvedAt: updated.resolvedAt?.toISOString() ?? null,
        },
      });
    } catch (err) {
      console.error('PATCH /audit-observations/:obsId failed:', err);
      res.status(500).json({ error: 'No se pudo actualizar la observación.' });
    }
  },
);