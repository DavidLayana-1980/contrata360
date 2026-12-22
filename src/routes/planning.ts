import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  alertAcknowledgements,
  marketStudies,
  marketStudyQuotes,
  organizations,
  pacItems,
  pacReforms,
  procedureTypeEnum,
  processes,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import { PROCEDURE_LABELS, type RecommendedProcedure } from '../services/normative-engine.ts';
import {
  analyzeMarketStudyQuotes,
  buildUnifiedBilateralAlerts,
  computePacCertificationHash,
  computePacReformHash,
  sanitizeCsvCell,
} from '../services/preparatory-planning.ts';
import { buildCleanDocxBuffer } from '../services/template-antivirus.ts';
import {
  MARKET_COMPLIANCE_LABELS,
  MARKET_METHOD_LABELS,
  MARKET_QUOTE_SOURCE_LABELS,
  PAC_QUARTER_LABELS,
  PAC_STATUS_LABELS,
  type PacQuarter,
  type PlanningOverviewResponse,
} from '../types/planning.ts';

export const planningRouter = Router();
planningRouter.use(requireAuth);

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeFileName(name: string, ext: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return safe.endsWith(ext) ? safe : `${safe}${ext}`;
}

async function authorizeScopedItem(params: {
  organizationId: number | null;
  ownerUserId: number | null;
  dbUserId: number;
}): Promise<boolean> {
  if (params.ownerUserId !== null && params.ownerUserId === params.dbUserId) return true;
  if (params.organizationId) {
    const access = await assertUserCanAccessOrg(params.dbUserId, params.organizationId);
    return access.allowed;
  }
  return false;
}

// ============================================================================
// 1. OVERVIEW DE FASE PREPARATORIA (PAC + REFORMAS + ESTUDIOS DE MERCADO)
// ============================================================================

planningRouter.get('/overview', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    const yearRaw = Number(req.query['fiscalYear']);
    const fiscalYear =
      Number.isInteger(yearRaw) && yearRaw >= 2024 && yearRaw <= 2032
        ? yearRaw
        : new Date().getFullYear();

    let activeOrgId: number | null = null;
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la planificación de esta organización.' });
        return;
      }
      activeOrgId = orgId;
    }

    const pacWhere = activeOrgId
      ? and(eq(pacItems.organizationId, activeOrgId), eq(pacItems.fiscalYear, fiscalYear))
      : and(eq(pacItems.ownerUserId, dbUser.id), eq(pacItems.fiscalYear, fiscalYear));

    const pacRows = await db
      .select()
      .from(pacItems)
      .where(pacWhere)
      .orderBy(desc(pacItems.createdAt))
      .limit(120);

    const procWhere = activeOrgId
      ? eq(processes.organizationId, activeOrgId)
      : eq(processes.ownerUserId, dbUser.id);

    const procRows = await db
      .select({
        id: processes.id,
        code: processes.code,
        title: processes.title,
        budgetUsd: processes.budgetUsd,
        cpcCode: processes.cpcCode,
      })
      .from(processes)
      .where(procWhere)
      .orderBy(desc(processes.createdAt))
      .limit(60);

    const procCodeMap = new Map(procRows.map((p) => [p.id, p.code]));
    const pacCodeMap = new Map(pacRows.map((p) => [p.id, p.pacCode]));

    // Reformas asociadas a las partidas visibles
    const pacIds = pacRows.map((p) => p.id);
    const reformRows =
      pacIds.length > 0
        ? await db
            .select({
              reform: pacReforms,
              approverName: users.fullName,
              approverEmail: users.email,
            })
            .from(pacReforms)
            .innerJoin(users, eq(pacReforms.approvedByUserId, users.id))
            .where(inArray(pacReforms.pacItemId, pacIds))
            .orderBy(desc(pacReforms.createdAt))
            .limit(40)
        : [];

    // Estudios de mercado Art. 149
    const studyWhere = activeOrgId
      ? eq(marketStudies.organizationId, activeOrgId)
      : eq(marketStudies.ownerUserId, dbUser.id);

    const studyRows = await db
      .select()
      .from(marketStudies)
      .where(studyWhere)
      .orderBy(desc(marketStudies.createdAt))
      .limit(50);

    const studyIds = studyRows.map((s) => s.id);
    const quoteRows =
      studyIds.length > 0
        ? await db
            .select()
            .from(marketStudyQuotes)
            .where(inArray(marketStudyQuotes.marketStudyId, studyIds))
            .orderBy(marketStudyQuotes.id)
        : [];

    const quotesByStudy = new Map<number, typeof quoteRows>();
    for (const q of quoteRows) {
      const list = quotesByStudy.get(q.marketStudyId) ?? [];
      list.push(q);
      quotesByStudy.set(q.marketStudyId, list);
    }

    // KPIs consolidados del PAC
    const activePacRows = pacRows.filter((p) => p.status !== 'REFORMED_OUT');
    const totalPlannedUsd = Number(
      activePacRows.reduce((acc, p) => acc + Number(p.plannedBudgetUsd), 0).toFixed(2),
    );
    const totalCommittedUsd = Number(
      activePacRows.reduce((acc, p) => acc + Number(p.committedBudgetUsd), 0).toFixed(2),
    );
    const totalAvailableUsd = Number(Math.max(0, totalPlannedUsd - totalCommittedUsd).toFixed(2));
    const certifiedCount = activePacRows.filter(
      (p) => p.status === 'CERTIFIED' || p.status === 'IN_PROCESS' || p.status === 'EXECUTED',
    ).length;

    const byQuarter: Record<PacQuarter, { count: number; plannedUsd: number }> = {
      C1: { count: 0, plannedUsd: 0 },
      C2: { count: 0, plannedUsd: 0 },
      C3: { count: 0, plannedUsd: 0 },
    };
    for (const p of activePacRows) {
      byQuarter[p.quarter].count += 1;
      byQuarter[p.quarter].plannedUsd = Number(
        (byQuarter[p.quarter].plannedUsd + Number(p.plannedBudgetUsd)).toFixed(2),
      );
    }

    const payload: PlanningOverviewResponse = {
      fiscalYear,
      activeOrgId,
      summary: {
        fiscalYear,
        totalItems: activePacRows.length,
        certifiedCount,
        totalPlannedUsd,
        totalCommittedUsd,
        totalAvailableUsd,
        executionCoveragePct:
          totalPlannedUsd > 0 ? Number(((totalCommittedUsd / totalPlannedUsd) * 100).toFixed(1)) : 0,
        byQuarter,
      },
      pacItems: pacRows.map((p) => {
        const planned = Number(p.plannedBudgetUsd);
        const committed = Number(p.committedBudgetUsd);
        return {
          id: p.id,
          organizationId: p.organizationId,
          fiscalYear: p.fiscalYear,
          pacCode: p.pacCode,
          budgetLineCode: p.budgetLineCode,
          cpcCode: p.cpcCode,
          description: p.description,
          purchaseType: p.purchaseType,
          procedureType: p.procedureType,
          procedureLabel:
            PROCEDURE_LABELS[p.procedureType as RecommendedProcedure] ?? p.procedureType,
          quarter: p.quarter,
          plannedBudgetUsd: planned,
          committedBudgetUsd: committed,
          availableBudgetUsd: Number(Math.max(0, planned - committed).toFixed(2)),
          status: p.status,
          linkedProcessId: p.linkedProcessId,
          linkedProcessCode: p.linkedProcessId ? (procCodeMap.get(p.linkedProcessId) ?? null) : null,
          certificationNumber: p.certificationNumber,
          certifiedAt: p.certifiedAt ? p.certifiedAt.toISOString() : null,
          certificationSha256: p.certificationSha256,
          notes: p.notes,
          createdAt: p.createdAt.toISOString(),
        };
      }),
      reforms: reformRows.map((r) => ({
        id: r.reform.id,
        pacItemId: r.reform.pacItemId,
        pacCode: pacCodeMap.get(r.reform.pacItemId) ?? `PAC #${r.reform.pacItemId}`,
        reformResolutionNumber: r.reform.reformResolutionNumber,
        reformType: r.reform.reformType,
        previousBudgetUsd: Number(r.reform.previousBudgetUsd),
        newBudgetUsd: Number(r.reform.newBudgetUsd),
        previousQuarter: r.reform.previousQuarter,
        newQuarter: r.reform.newQuarter,
        justification: r.reform.justification,
        sha256Hash: r.reform.sha256Hash,
        approvedByName: r.approverName || r.approverEmail,
        createdAt: r.reform.createdAt.toISOString(),
      })),
      marketStudies: studyRows.map((s) => ({
        id: s.id,
        organizationId: s.organizationId,
        pacItemId: s.pacItemId,
        pacCode: s.pacItemId ? (pacCodeMap.get(s.pacItemId) ?? null) : null,
        processId: s.processId,
        processCode: s.processId ? (procCodeMap.get(s.processId) ?? null) : null,
        studyCode: s.studyCode,
        title: s.title,
        cpcCode: s.cpcCode,
        purchaseType: s.purchaseType,
        selectionMethod: s.selectionMethod,
        computedBudgetUsd: Number(s.computedBudgetUsd),
        minQuoteUsd: Number(s.minQuoteUsd),
        maxQuoteUsd: Number(s.maxQuoteUsd),
        meanQuoteUsd: Number(s.meanQuoteUsd),
        medianQuoteUsd: Number(s.medianQuoteUsd),
        dispersionPct: Number(s.dispersionPct),
        outlierCount: s.outlierCount,
        legalComplianceStatus: s.legalComplianceStatus,
        technicalJustification: s.technicalJustification,
        integritySha256: s.integritySha256,
        quotes: (quotesByStudy.get(s.id) ?? []).map((q) => ({
          id: q.id,
          sourceType: q.sourceType,
          supplierRuc: q.supplierRuc,
          supplierName: q.supplierName,
          quoteNumber: q.quoteNumber,
          quotedAt: q.quotedAt.toISOString(),
          unitPriceUsd: Number(q.unitPriceUsd),
          quantity: Number(q.quantity),
          subtotalUsd: Number(q.subtotalUsd),
          isOutlier: q.isOutlier,
          outlierReason: q.outlierReason,
          excludedFromCalculation: q.excludedFromCalculation,
        })),
        createdAt: s.createdAt.toISOString(),
      })),
      linkableProcesses: procRows.map((p) => ({
        id: p.id,
        code: p.code,
        title: p.title,
        budgetUsd: Number(p.budgetUsd),
        cpcCode: p.cpcCode,
      })),
    };

    res.json(payload);
  } catch (error: unknown) {
    console.error('Error en GET /api/planning/overview:', error);
    res.status(500).json({ error: 'No se pudo cargar la fase preparatoria y el PAC.' });
  }
});

// ============================================================================
// 2. CREAR PARTIDA DEL PAC (LOSNCP Art. 22)
// ============================================================================

const createPacItemSchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  fiscalYear: z.number().int().min(2024).max(2032).default(new Date().getFullYear()),
  pacCode: z.string().trim().min(3).max(60),
  budgetLineCode: z.string().trim().min(3).max(40),
  cpcCode: z
    .string()
    .trim()
    .regex(/^\d{5,9}$/, 'Ingresa un código CPC numérico (5 a 9 dígitos).'),
  description: z.string().trim().min(8).max(400),
  purchaseType: z.enum(['BIEN', 'SERVICIO', 'OBRA', 'CONSULTORIA']).default('BIEN'),
  procedureType: z.enum(procedureTypeEnum.enumValues),
  quarter: z.enum(['C1', 'C2', 'C3']).default('C1'),
  plannedBudgetUsd: z.number().positive().max(1_000_000_000),
  notes: z.string().trim().max(500).optional(),
});

planningRouter.post('/pac', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = createPacItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de la partida PAC.',
      });
      return;
    }

    const orgId = parsed.data.organizationId ?? null;
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso para registrar partidas PAC en esta entidad.' });
        return;
      }
    }

    const [created] = await db
      .insert(pacItems)
      .values({
        organizationId: orgId,
        ownerUserId: dbUser.id,
        fiscalYear: parsed.data.fiscalYear,
        pacCode: parsed.data.pacCode.toUpperCase(),
        budgetLineCode: parsed.data.budgetLineCode,
        cpcCode: parsed.data.cpcCode,
        description: parsed.data.description,
        purchaseType: parsed.data.purchaseType,
        procedureType: parsed.data.procedureType,
        quarter: parsed.data.quarter,
        plannedBudgetUsd: parsed.data.plannedBudgetUsd.toFixed(2),
        committedBudgetUsd: '0.00',
        status: 'PLANNED',
        notes: parsed.data.notes ?? null,
      })
      .returning();

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      action: 'PAC_ITEM_CREATED',
      entityType: 'pac_items',
      entityId: String(created.id),
      details: {
        pacCode: created.pacCode,
        fiscalYear: created.fiscalYear,
        cpcCode: created.cpcCode,
        quarter: created.quarter,
        plannedBudgetUsd: Number(created.plannedBudgetUsd),
      },
    });

    res.status(201).json({ item: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/planning/pac:', error);
    res.status(500).json({ error: 'No se pudo registrar la partida en el PAC.' });
  }
});

// ============================================================================
// 3. CERTIFICAR PARTIDA PAC (SELLO SHA-256 + VÍNCULO OPCIONAL A EXPEDIENTE)
// ============================================================================

const certifyPacSchema = z.object({
  linkedProcessId: z.number().int().positive().nullable().optional(),
  committedBudgetUsd: z.number().min(0).max(1_000_000_000).optional(),
});

planningRouter.post('/pac/:itemId/certify', async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de partida PAC inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = certifyPacSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de certificación PAC inválidos.' });
      return;
    }

    const [item] = await db.select().from(pacItems).where(eq(pacItems.id, itemId)).limit(1);
    if (!item) {
      res.status(404).json({ error: 'Partida PAC no encontrada.' });
      return;
    }

    const allowed = await authorizeScopedItem({
      organizationId: item.organizationId,
      ownerUserId: item.ownerUserId,
      dbUserId: dbUser.id,
    });
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso para certificar esta partida PAC.' });
      return;
    }

    if (item.status === 'REFORMED_OUT') {
      res.status(409).json({
        error: 'No se puede certificar una partida eliminada mediante reforma del PAC.',
      });
      return;
    }

    const plannedUsd = Number(item.plannedBudgetUsd);
    const committedUsd = parsed.data.committedBudgetUsd ?? plannedUsd;
    if (committedUsd > plannedUsd) {
      res.status(400).json({
        error: `El monto a comprometer (USD ${committedUsd.toFixed(2)}) excede el presupuesto vigente en el PAC (USD ${plannedUsd.toFixed(2)}). Registra una reforma primero.`,
      });
      return;
    }

    let linkedProcessId = parsed.data.linkedProcessId ?? item.linkedProcessId;
    if (linkedProcessId) {
      const [proc] = await db
        .select({ id: processes.id, organizationId: processes.organizationId, ownerUserId: processes.ownerUserId })
        .from(processes)
        .where(eq(processes.id, linkedProcessId))
        .limit(1);
      if (!proc) {
        res.status(404).json({ error: 'Expediente vinculado no encontrado.' });
        return;
      }
      const procAllowed = await authorizeScopedItem({
        organizationId: proc.organizationId,
        ownerUserId: proc.ownerUserId,
        dbUserId: dbUser.id,
      });
      if (!procAllowed) {
        res.status(403).json({ error: 'No tienes acceso al expediente seleccionado.' });
        return;
      }
    }

    const now = new Date();
    const certificationNumber =
      item.certificationNumber ??
      `CERT-PAC-${item.fiscalYear}-${String(item.id).padStart(4, '0')}`;
    const certificationSha256 = computePacCertificationHash({
      pacItemId: item.id,
      pacCode: item.pacCode,
      fiscalYear: item.fiscalYear,
      budgetLineCode: item.budgetLineCode,
      cpcCode: item.cpcCode,
      plannedBudgetUsd: plannedUsd,
      certificationNumber,
      certifiedAtIso: now.toISOString(),
    });

    const nextStatus = linkedProcessId ? 'IN_PROCESS' : 'CERTIFIED';

    const [updated] = await db
      .update(pacItems)
      .set({
        status: nextStatus,
        committedBudgetUsd: committedUsd.toFixed(2),
        linkedProcessId,
        certificationNumber,
        certifiedAt: now,
        certificationSha256,
        updatedAt: now,
      })
      .where(eq(pacItems.id, item.id))
      .returning();

    await recordAuditEvent({
      organizationId: item.organizationId,
      processId: linkedProcessId,
      actorUserId: dbUser.id,
      action: 'PAC_CERTIFICATION_ISSUED',
      entityType: 'pac_items',
      entityId: String(item.id),
      details: {
        certificationNumber,
        certificationSha256,
        committedBudgetUsd: committedUsd,
        linkedProcessId,
      },
    });

    res.json({ item: updated });
  } catch (error: unknown) {
    console.error('Error en POST /api/planning/pac/:itemId/certify:', error);
    res.status(500).json({ error: 'No se pudo emitir la Certificación PAC.' });
  }
});

// ============================================================================
// 4. DESCARGA DE CERTIFICACIÓN PAC EN WORD (.docx) CON SELLO SHA-256
// ============================================================================

planningRouter.get('/pac/:itemId/certification-docx', async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de partida PAC inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [item] = await db.select().from(pacItems).where(eq(pacItems.id, itemId)).limit(1);
    if (!item) {
      res.status(404).json({ error: 'Partida PAC no encontrada.' });
      return;
    }

    const allowed = await authorizeScopedItem({
      organizationId: item.organizationId,
      ownerUserId: item.ownerUserId,
      dbUserId: dbUser.id,
    });
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso para descargar esta Certificación PAC.' });
      return;
    }

    if (!item.certificationNumber || !item.certificationSha256) {
      res.status(409).json({
        error: 'La partida todavía no tiene Certificación PAC emitida. Certifícala primero.',
      });
      return;
    }

    let orgName = 'Entorno Individual / Servidor Público';
    let orgRuc = 'N/A';
    if (item.organizationId) {
      const [org] = await db
        .select({ name: organizations.name, ruc: organizations.ruc })
        .from(organizations)
        .where(eq(organizations.id, item.organizationId))
        .limit(1);
      if (org) {
        orgName = org.name;
        orgRuc = org.ruc;
      }
    }

    const bodyText = [
      'CERTIFICACIÓN DE CONSTAR EN EL PLAN ANUAL DE CONTRATACIÓN (PAC)',
      'Base legal: Art. 22 de la Ley Orgánica del Sistema Nacional de Contratación Pública (LOSNCP) y Art. 43 de su Reglamento General (DE 193).',
      '',
      'Número de Certificación: {{cert_number}}',
      'Entidad Contratante: {{org_name}} (RUC: {{org_ruc}})',
      'Ejercicio Fiscal: {{fiscal_year}} · Cuatrimestre: {{quarter}}',
      'Código PAC: {{pac_code}} · Partida Presupuestaria: {{budget_line}}',
      'Código CPC Nivel 9: {{cpc_code}} · Tipo de Compra: {{purchase_type}}',
      'Procedimiento Previsto: {{procedure_label}}',
      '',
      'Objeto de Contratación:',
      '{{description}}',
      '',
      'Detalle Presupuestario:',
      '- Presupuesto Planificado en PAC: USD {{planned_usd}}',
      '- Presupuesto Comprometido/Certificado: USD {{committed_usd}}',
      '- Estado Actual: {{status_label}}',
      '- Fecha y Hora de Certificación: {{certified_at}}',
      '',
      'Sello Criptográfico de Integridad (SHA-256 Contrata 360):',
      '{{sha256}}',
      '',
      'Emitido mediante Contrata 360 con trazabilidad inmutable para control posterior de la Contraloría General del Estado.',
    ].join('\n');

    const docxBuffer = await buildCleanDocxBuffer({
      title: `Certificación PAC ${item.certificationNumber}`,
      isoCode: item.certificationNumber,
      bodyText,
      values: {
        cert_number: item.certificationNumber,
        org_name: orgName,
        org_ruc: orgRuc,
        fiscal_year: String(item.fiscalYear),
        quarter: PAC_QUARTER_LABELS[item.quarter],
        pac_code: item.pacCode,
        budget_line: item.budgetLineCode,
        cpc_code: item.cpcCode,
        purchase_type: item.purchaseType,
        procedure_label:
          PROCEDURE_LABELS[item.procedureType as RecommendedProcedure] ?? item.procedureType,
        description: item.description,
        planned_usd: Number(item.plannedBudgetUsd).toFixed(2),
        committed_usd: Number(item.committedBudgetUsd).toFixed(2),
        status_label: PAC_STATUS_LABELS[item.status],
        certified_at: item.certifiedAt ? item.certifiedAt.toISOString() : new Date().toISOString(),
        sha256: item.certificationSha256,
      },
    });
    const filename = sanitizeFileName(`Certificacion_PAC_${item.pacCode}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(docxBuffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/planning/pac/:itemId/certification-docx:', error);
    res.status(500).json({ error: 'No se pudo generar el documento Word de Certificación PAC.' });
  }
});

// ============================================================================
// 5. REFORMA MOTIVADA AL PAC (TRANSACCIONAL + SELLO SHA-256)
// ============================================================================

const reformPacSchema = z.object({
  reformResolutionNumber: z.string().trim().min(3).max(80),
  reformType: z.enum([
    'INCREMENTO',
    'REDUCCION',
    'REPROGRAMACION_CUATRIMESTRE',
    'ELIMINACION',
    'INCLUSION',
  ]),
  newBudgetUsd: z.number().min(0).max(1_000_000_000),
  newQuarter: z.enum(['C1', 'C2', 'C3']),
  justification: z.string().trim().min(15).max(800),
});

planningRouter.post('/pac/:itemId/reform', async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de partida PAC inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = reformPacSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de la Reforma al PAC.',
      });
      return;
    }

    const [item] = await db.select().from(pacItems).where(eq(pacItems.id, itemId)).limit(1);
    if (!item) {
      res.status(404).json({ error: 'Partida PAC no encontrada.' });
      return;
    }

    const allowed = await authorizeScopedItem({
      organizationId: item.organizationId,
      ownerUserId: item.ownerUserId,
      dbUserId: dbUser.id,
    });
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso para reformar esta partida PAC.' });
      return;
    }

    const committedUsd = Number(item.committedBudgetUsd);
    const effectiveNewBudget =
      parsed.data.reformType === 'ELIMINACION' ? 0 : parsed.data.newBudgetUsd;

    if (effectiveNewBudget < committedUsd) {
      res.status(409).json({
        error: `No puedes reducir la partida por debajo del monto ya comprometido (USD ${committedUsd.toFixed(2)}).`,
      });
      return;
    }

    const previousBudgetUsd = Number(item.plannedBudgetUsd);
    const sha256Hash = computePacReformHash({
      pacItemId: item.id,
      reformResolutionNumber: parsed.data.reformResolutionNumber,
      reformType: parsed.data.reformType,
      previousBudgetUsd,
      newBudgetUsd: effectiveNewBudget,
      previousQuarter: item.quarter,
      newQuarter: parsed.data.newQuarter,
      justification: parsed.data.justification,
    });

    const result = await db.transaction(async (tx) => {
      const [reform] = await tx
        .insert(pacReforms)
        .values({
          pacItemId: item.id,
          organizationId: item.organizationId,
          reformResolutionNumber: parsed.data.reformResolutionNumber,
          reformType: parsed.data.reformType,
          previousBudgetUsd: previousBudgetUsd.toFixed(2),
          newBudgetUsd: effectiveNewBudget.toFixed(2),
          previousQuarter: item.quarter,
          newQuarter: parsed.data.newQuarter,
          justification: parsed.data.justification,
          sha256Hash,
          approvedByUserId: dbUser.id,
        })
        .returning();

      const nextStatus =
        parsed.data.reformType === 'ELIMINACION' ? 'REFORMED_OUT' : item.status;

      const [updatedItem] = await tx
        .update(pacItems)
        .set({
          plannedBudgetUsd: effectiveNewBudget.toFixed(2),
          quarter: parsed.data.newQuarter,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(pacItems.id, item.id))
        .returning();

      return { reform, updatedItem };
    });

    await recordAuditEvent({
      organizationId: item.organizationId,
      actorUserId: dbUser.id,
      action: 'PAC_REFORM_APPROVED',
      entityType: 'pac_reforms',
      entityId: String(result.reform.id),
      details: {
        pacCode: item.pacCode,
        reformResolutionNumber: parsed.data.reformResolutionNumber,
        reformType: parsed.data.reformType,
        previousBudgetUsd,
        newBudgetUsd: effectiveNewBudget,
        sha256Hash,
      },
    });

    res.status(201).json(result);
  } catch (error: unknown) {
    console.error('Error en POST /api/planning/pac/:itemId/reform:', error);
    res.status(500).json({ error: 'No se pudo registrar la Reforma al PAC.' });
  }
});

// ============================================================================
// 6. ESTUDIO DE MERCADO Y PRESUPUESTO REFERENCIAL (RGLOSNCP Art. 149)
// ============================================================================

const createMarketStudySchema = z.object({
  organizationId: z.number().int().positive().nullable().optional(),
  pacItemId: z.number().int().positive().nullable().optional(),
  processId: z.number().int().positive().nullable().optional(),
  studyCode: z.string().trim().min(3).max(60),
  title: z.string().trim().min(8).max(300),
  cpcCode: z
    .string()
    .trim()
    .regex(/^\d{5,9}$/, 'Ingresa un código CPC numérico (5 a 9 dígitos).'),
  purchaseType: z.enum(['BIEN', 'SERVICIO', 'OBRA', 'CONSULTORIA']).default('BIEN'),
  selectionMethod: z
    .enum(['MEDIANA', 'PROMEDIO', 'MENOR_VALOR', 'PROMEDIO_SIN_ATIPICOS'])
    .default('PROMEDIO_SIN_ATIPICOS'),
  technicalJustification: z.string().trim().min(15).max(1200),
  quotes: z
    .array(
      z.object({
        sourceType: z
          .enum([
            'PROFORMA_PROVEEDOR',
            'HISTORICO_SERCOP',
            'CATALOGO_REFERENCIAL',
            'COTIZACION_INTERNACIONAL',
          ])
          .default('PROFORMA_PROVEEDOR'),
        supplierRuc: z.string().trim().min(5).max(20),
        supplierName: z.string().trim().min(2).max(180),
        quoteNumber: z.string().trim().min(1).max(60),
        quotedAt: z.string().min(8),
        unitPriceUsd: z.number().positive().max(1_000_000_000),
        quantity: z.number().positive().max(10_000_000).default(1),
      }),
    )
    .min(1, 'Registra al menos 1 proforma o fuente de mercado.')
    .max(20),
});

planningRouter.post('/market-studies', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = createMarketStudySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos del Estudio de Mercado.',
      });
      return;
    }

    const orgId = parsed.data.organizationId ?? null;
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({
          error: 'No tienes permiso para registrar estudios de mercado en esta organización.',
        });
        return;
      }
    }

    if (parsed.data.pacItemId) {
      const [pacRow] = await db
        .select({ organizationId: pacItems.organizationId, ownerUserId: pacItems.ownerUserId })
        .from(pacItems)
        .where(eq(pacItems.id, parsed.data.pacItemId))
        .limit(1);
      if (!pacRow) {
        res.status(404).json({ error: 'La partida PAC seleccionada no existe.' });
        return;
      }
      const canUsePac = await authorizeScopedItem({
        organizationId: pacRow.organizationId,
        ownerUserId: pacRow.ownerUserId,
        dbUserId: dbUser.id,
      });
      if (!canUsePac) {
        res.status(403).json({ error: 'No tienes permiso sobre la partida PAC seleccionada.' });
        return;
      }
    }

    if (parsed.data.processId) {
      const [procRow] = await db
        .select({ organizationId: processes.organizationId, ownerUserId: processes.ownerUserId })
        .from(processes)
        .where(eq(processes.id, parsed.data.processId))
        .limit(1);
      if (!procRow) {
        res.status(404).json({ error: 'El expediente seleccionado no existe.' });
        return;
      }
      const canUseProc = await authorizeScopedItem({
        organizationId: procRow.organizationId,
        ownerUserId: procRow.ownerUserId,
        dbUserId: dbUser.id,
      });
      if (!canUseProc) {
        res.status(403).json({ error: 'No tienes permiso sobre el expediente seleccionado.' });
        return;
      }
    }

    const parsedQuotes = parsed.data.quotes.map((q) => {
      const date = new Date(q.quotedAt);
      if (Number.isNaN(date.getTime())) {
        throw new Error(`Fecha inválida en la proforma ${q.quoteNumber}.`);
      }
      return {
        sourceType: q.sourceType,
        supplierRuc: q.supplierRuc,
        supplierName: q.supplierName,
        quoteNumber: q.quoteNumber,
        quotedAt: date,
        unitPriceUsd: q.unitPriceUsd,
        quantity: q.quantity,
      };
    });

    const analysis = analyzeMarketStudyQuotes({
      studyCode: parsed.data.studyCode.toUpperCase(),
      cpcCode: parsed.data.cpcCode,
      selectionMethod: parsed.data.selectionMethod,
      quotes: parsedQuotes,
    });

    const created = await db.transaction(async (tx) => {
      const [study] = await tx
        .insert(marketStudies)
        .values({
          organizationId: orgId,
          ownerUserId: dbUser.id,
          pacItemId: parsed.data.pacItemId ?? null,
          processId: parsed.data.processId ?? null,
          studyCode: parsed.data.studyCode.toUpperCase(),
          title: parsed.data.title,
          cpcCode: parsed.data.cpcCode,
          purchaseType: parsed.data.purchaseType,
          selectionMethod: parsed.data.selectionMethod,
          computedBudgetUsd: analysis.computedBudgetUsd.toFixed(2),
          minQuoteUsd: analysis.minQuoteUsd.toFixed(2),
          maxQuoteUsd: analysis.maxQuoteUsd.toFixed(2),
          meanQuoteUsd: analysis.meanQuoteUsd.toFixed(2),
          medianQuoteUsd: analysis.medianQuoteUsd.toFixed(2),
          dispersionPct: analysis.dispersionPct.toFixed(2),
          outlierCount: analysis.outlierCount,
          legalComplianceStatus: analysis.legalComplianceStatus,
          technicalJustification: parsed.data.technicalJustification,
          integritySha256: analysis.integritySha256,
        })
        .returning();

      const insertedQuotes = await tx
        .insert(marketStudyQuotes)
        .values(
          analysis.quotes.map((q) => ({
            marketStudyId: study.id,
            sourceType: q.sourceType,
            supplierRuc: q.supplierRuc,
            supplierName: q.supplierName,
            quoteNumber: q.quoteNumber,
            quotedAt: q.quotedAt,
            unitPriceUsd: q.unitPriceUsd.toFixed(2),
            quantity: q.quantity.toFixed(2),
            subtotalUsd: q.subtotalUsd.toFixed(2),
            isOutlier: q.isOutlier,
            outlierReason: q.outlierReason,
            excludedFromCalculation: q.excludedFromCalculation,
          })),
        )
        .returning();

      return { study, quotes: insertedQuotes };
    });

    await recordAuditEvent({
      organizationId: orgId,
      processId: parsed.data.processId ?? null,
      actorUserId: dbUser.id,
      action: 'MARKET_STUDY_CREATED',
      entityType: 'market_studies',
      entityId: String(created.study.id),
      details: {
        studyCode: created.study.studyCode,
        computedBudgetUsd: analysis.computedBudgetUsd,
        dispersionPct: analysis.dispersionPct,
        outlierCount: analysis.outlierCount,
        legalComplianceStatus: analysis.legalComplianceStatus,
        integritySha256: analysis.integritySha256,
      },
    });

    res.status(201).json({
      study: created.study,
      quotes: created.quotes,
      findings: analysis.findings,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/planning/market-studies:', error);
    const msg =
      error instanceof Error ? error.message : 'No se pudo registrar el Estudio de Mercado.';
    res.status(400).json({ error: msg });
  }
});

// ============================================================================
// 7. EXPORTAR ESTUDIO DE MERCADO ART. 149 EN WORD (.docx) SELLADO SHA-256
// ============================================================================

planningRouter.get('/market-studies/:studyId/docx', async (req: AuthRequest, res) => {
  try {
    const studyId = parsePositiveInt(req.params['studyId']);
    if (!studyId) {
      res.status(400).json({ error: 'Identificador de Estudio de Mercado inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const [study] = await db
      .select()
      .from(marketStudies)
      .where(eq(marketStudies.id, studyId))
      .limit(1);

    if (!study) {
      res.status(404).json({ error: 'Estudio de Mercado no encontrado.' });
      return;
    }

    const allowed = await authorizeScopedItem({
      organizationId: study.organizationId,
      ownerUserId: study.ownerUserId,
      dbUserId: dbUser.id,
    });
    if (!allowed) {
      res.status(403).json({ error: 'No tienes permiso para descargar este Estudio de Mercado.' });
      return;
    }

    const quotes = await db
      .select()
      .from(marketStudyQuotes)
      .where(eq(marketStudyQuotes.marketStudyId, study.id))
      .orderBy(marketStudyQuotes.id);

    const quoteLines = quotes.map((q, idx) => {
      const flag = q.isOutlier
        ? ` [ATÍPICA${q.excludedFromCalculation ? ' — EXCLUIDA DEL CÁLCULO' : ''}: ${q.outlierReason ?? 'Desviación'}]`
        : ' [VÁLIDA]';
      return `${idx + 1}. ${q.supplierName} (RUC ${q.supplierRuc}) · ${MARKET_QUOTE_SOURCE_LABELS[q.sourceType]} · Ref. ${q.quoteNumber} · Fecha ${q.quotedAt.toISOString().slice(0, 10)} · Cant. ${Number(q.quantity).toFixed(2)} x USD ${Number(q.unitPriceUsd).toFixed(2)} = USD ${Number(q.subtotalUsd).toFixed(2)}${flag}`;
    });

    const bodyText = [
      'ESTUDIO DE MERCADO Y DETERMINACIÓN DEL PRESUPUESTO REFERENCIAL',
      'Base legal: Art. 149 del Reglamento General de la LOSNCP (DE 193) y Normativa Secundaria SERCOP.',
      '',
      'Código de Estudio: {{study_code}}',
      'Objeto: {{title}}',
      'CPC Nivel 9: {{cpc_code}} · Tipo: {{purchase_type}}',
      'Método de Cálculo Aplicado: {{method_label}}',
      'Estado de Conformidad Art. 149: {{compliance_label}}',
      '',
      '1. CUADRO COMPARATIVO DE FUENTES Y PROFORMAS',
      '{{quotes_block}}',
      '',
      '2. ANÁLISIS ESTADÍSTICO Y PRESUPUESTO REFERENCIAL DETERMINADO',
      '- Valor Mínimo Válido: USD {{min_usd}}',
      '- Valor Máximo Válido: USD {{max_usd}}',
      '- Promedio Aritmético: USD {{mean_usd}}',
      '- Mediana de Mercado: USD {{median_usd}}',
      '- Dispersión Estadística: {{dispersion_pct}}%',
      '- Cotizaciones Atípicas Detectadas: {{outlier_count}}',
      '- PRESUPUESTO REFERENCIAL DETERMINADO (sin IVA): USD {{computed_usd}}',
      '',
      '3. JUSTIFICACIÓN TÉCNICA DE LA SELECCIÓN',
      '{{justification}}',
      '',
      '4. SELLO CRIPTOGRÁFICO DE INTEGRIDAD (SHA-256 CONTRATA 360)',
      '{{sha256}}',
    ].join('\n');

    const docxBuffer = await buildCleanDocxBuffer({
      title: `Estudio de Mercado ${study.studyCode}`,
      isoCode: study.studyCode,
      bodyText,
      values: {
        study_code: study.studyCode,
        title: study.title,
        cpc_code: study.cpcCode,
        purchase_type: study.purchaseType,
        method_label: MARKET_METHOD_LABELS[study.selectionMethod],
        compliance_label: MARKET_COMPLIANCE_LABELS[study.legalComplianceStatus],
        quotes_block: quoteLines.join('\n'),
        min_usd: Number(study.minQuoteUsd).toFixed(2),
        max_usd: Number(study.maxQuoteUsd).toFixed(2),
        mean_usd: Number(study.meanQuoteUsd).toFixed(2),
        median_usd: Number(study.medianQuoteUsd).toFixed(2),
        dispersion_pct: Number(study.dispersionPct).toFixed(1),
        outlier_count: String(study.outlierCount),
        computed_usd: Number(study.computedBudgetUsd).toFixed(2),
        justification: study.technicalJustification,
        sha256: study.integritySha256,
      },
    });

    const filename = sanitizeFileName(`Estudio_Mercado_${study.studyCode}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(docxBuffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/planning/market-studies/:studyId/docx:', error);
    res.status(500).json({ error: 'No se pudo generar el Word del Estudio de Mercado.' });
  }
});

// ============================================================================
// 8. CENTRO UNIFICADO DE ALERTAS PREVENTIVAS BILATERALES + ACUSE + CSV
// ============================================================================

planningRouter.get('/alerts', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const orgId = parsePositiveInt(req.query['orgId']);

    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a las alertas de esta organización.' });
        return;
      }
    }

    const result = await buildUnifiedBilateralAlerts({
      userId: dbUser.id,
      activeOrgId: orgId,
    });

    res.json(result);
  } catch (error: unknown) {
    console.error('Error en GET /api/planning/alerts:', error);
    res.status(500).json({ error: 'No se pudo consolidar el centro de alertas preventivas.' });
  }
});

const ackAlertSchema = z.object({
  alertKey: z
    .string()
    .trim()
    .regex(/^(guarantee|task|vault|pac):\d+$/, 'Identificador de alerta inválido.'),
  organizationId: z.number().int().positive().nullable().optional(),
  note: z.string().trim().min(3).max(300).default('Revisado y en gestión por el responsable'),
});

planningRouter.post('/alerts/acknowledge', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = ackAlertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos de acuse de alerta inválidos.',
      });
      return;
    }

    const orgId = parsed.data.organizationId ?? null;
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
    }

    const now = new Date();
    await db
      .insert(alertAcknowledgements)
      .values({
        userId: dbUser.id,
        organizationId: orgId,
        alertKey: parsed.data.alertKey,
        note: parsed.data.note,
        acknowledgedAt: now,
      })
      .onConflictDoUpdate({
        target: [alertAcknowledgements.userId, alertAcknowledgements.alertKey],
        set: {
          note: parsed.data.note,
          acknowledgedAt: now,
        },
      });

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      action: 'BILATERAL_ALERT_ACKNOWLEDGED',
      entityType: 'alert_acknowledgements',
      entityId: parsed.data.alertKey,
      details: { note: parsed.data.note },
    });

    res.json({ ok: true, alertKey: parsed.data.alertKey, acknowledgedAt: now.toISOString() });
  } catch (error: unknown) {
    console.error('Error en POST /api/planning/alerts/acknowledge:', error);
    res.status(500).json({ error: 'No se pudo registrar el acuse de gestión de la alerta.' });
  }
});

planningRouter.get('/alerts/export-csv', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const orgId = parsePositiveInt(req.query['orgId']);

    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
    }

    const data = await buildUnifiedBilateralAlerts({
      userId: dbUser.id,
      activeOrgId: orgId,
    });

    const headers = [
      'Severidad',
      'Dominio',
      'Alerta',
      'Entidad / Expediente',
      'Detalle',
      'Fecha Limite',
      'Dias Restantes',
      'Base Legal',
      'Estado Gestion',
      'Nota Gestion',
    ];

    const rows = data.alerts.map((a) =>
      [
        a.severity,
        a.domain,
        a.title,
        a.entityLabel,
        a.detail,
        a.dueAt ? a.dueAt.slice(0, 10) : 'N/A',
        a.daysRemaining !== null ? String(a.daysRemaining) : 'N/A',
        a.legalReference,
        a.acknowledged ? 'GESTIONADA' : 'PENDIENTE',
        a.acknowledgeNote ?? '',
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );

    const csvContent = `\uFEFF${headers.map(sanitizeCsvCell).join(',')}\n${rows.join('\n')}`;
    const filename = sanitizeFileName(
      `Alertas_Preventivas_Contrata360_${new Date().toISOString().slice(0, 10)}`,
      '.csv',
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csvContent);
  } catch (error: unknown) {
    console.error('Error en GET /api/planning/alerts/export-csv:', error);
    res.status(500).json({ error: 'No se pudo exportar la matriz de alertas.' });
  }
});