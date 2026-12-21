import { Router } from 'express';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  areaCodeEnum,
  failureRootCauseEnum,
  internalNormativeDocuments,
  internalPolicyDocTypeEnum,
  knowledgeBankEntries,
  organizationMemberships,
  organizations,
  processFailureEvents,
  processParticipants,
  processPhaseEnum,
  processReturns,
  processTasks,
  processes,
  simplificationStatusEnum,
  tenantConfigurations,
  users,
  workflowSimplificationRecommendations,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { isEntityPortalEnabledServer } from '../lib/config.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  analyzeInternalNormativeAndWorkflow,
  computeResponsibleBestPractices,
} from '../services/analytics-policy.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import { AREA_LABELS } from '../services/sod-engine.ts';
import {
  FAILURE_ROOT_CAUSE_LABELS,
  INTERNAL_POLICY_DOC_TYPE_LABELS,
  PHASE_LABELS,
  POLICY_COMPLIANCE_LABELS,
  PROCESS_OUTCOME_LABELS,
  SIMPLIFICATION_CATEGORY_LABELS,
  SIMPLIFICATION_STATUS_LABELS,
  type BreakdownMetricItem,
  type FailureRootCause,
  type InternalPolicyDocType,
  type PolicyComplianceStatus,
  type SimplificationCategory,
  type SimplificationStatus,
  type StatusDistributionItem,
} from '../types/analytics-policy.ts';

export const analyticsPolicyRouter = Router();

const FAILURE_STATUSES = new Set([
  'DESIERTO_SIN_OFERTAS',
  'DESIERTO_INCONVENIENTE',
  'DESIERTO_INHABILITADOS',
  'CANCELADO_ART34',
  'ANULADO_ERROR_PROCEDIMIENTO',
]);

const SUCCESS_STATUSES = new Set(['AWARDED', 'IN_EXECUTION', 'COMPLETED']);

const PROCEDURE_LABELS: Record<string, string> = {
  CATALOGO_ELECTRONICO: 'Catálogo Electrónico',
  INFIMA_CUANTIA: 'Ínfima Cuantía (USD 10k)',
  SUBASTA_INVERSA: 'Subasta Inversa Electrónica',
  LICITACION: 'Licitación',
  CONCURSO_CONSULTORIA: 'Concurso de Consultoría',
  GIRO_ESPECIFICO_NEGOCIO: 'Giro Específico de Negocio',
  REGIMEN_ESPECIAL: 'Régimen Especial',
};

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

async function resolveOrgEntityContext(orgId: number, userId: number) {
  const [org] = await db
    .select()
    .from(organizations)
    .where(and(eq(organizations.id, orgId), eq(organizations.type, 'ENTITY')))
    .limit(1);

  if (!org) {
    return { org: null, allowed: false, isOrgAdmin: false, memberAreas: [] as string[], config: null };
  }

  const access = await assertUserCanAccessOrg(userId, orgId);
  if (!access.allowed) {
    return { org, allowed: false, isOrgAdmin: false, memberAreas: [] as string[], config: null };
  }

  const memberships = await db
    .select({ areaCode: organizationMemberships.areaCode })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.isActive, true),
      ),
    );

  const [config] = await db
    .select()
    .from(tenantConfigurations)
    .where(eq(tenantConfigurations.organizationId, orgId))
    .limit(1);

  return {
    org,
    allowed: true,
    isOrgAdmin: access.isOrgAdmin,
    memberAreas: memberships.map((m) => m.areaCode),
    config: config ?? null,
  };
}

// ============================================================================
// 1. TABLERO DE SEGUIMIENTO, ANALÍTICA DE FALLOS Y MEJORES PRÁCTICAS (ENTIDADES)
// ============================================================================

analyticsPolicyRouter.get('/dashboard/:orgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isEntityPortalEnabledServer()) {
      res.status(403).json({ error: 'El Portal de Entidades Públicas no está habilitado.' });
      return;
    }

    await ensureCatalogSeeded();
    const orgId = parsePositiveInt(req.params['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'Identificador de entidad inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const ctx = await resolveOrgEntityContext(orgId, dbUser.id);

    if (!ctx.org) {
      res.status(404).json({ error: 'Entidad contratante no encontrada.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({ error: 'No tienes membresía activa en esta entidad contratante.' });
      return;
    }

    const featureEnabled = ctx.config?.featureFlagsJson?.enableFailureAnalytics ?? true;
    const fiscalYearParam = req.query['fiscalYear'] ? Number(req.query['fiscalYear']) : null;
    const filterYear =
      fiscalYearParam && Number.isInteger(fiscalYearParam) && fiscalYearParam >= 2020
        ? fiscalYearParam
        : null;

    const allOrgProcesses = await db
      .select()
      .from(processes)
      .where(eq(processes.organizationId, orgId))
      .orderBy(desc(processes.updatedAt));

    const availableYears = Array.from(new Set(allOrgProcesses.map((p) => p.fiscalYear))).sort(
      (a, b) => b - a,
    );

    const filteredProcesses = filterYear
      ? allOrgProcesses.filter((p) => p.fiscalYear === filterYear)
      : allOrgProcesses;

    const processIds = filteredProcesses.map((p) => p.id);
    const processById = new Map(filteredProcesses.map((p) => [p.id, p]));

    const [failureRows, participantRows, taskRows, returnRows, orgMemberRows, curatedRows] =
      await Promise.all([
        processIds.length > 0
          ? db
              .select()
              .from(processFailureEvents)
              .where(
                and(
                  eq(processFailureEvents.organizationId, orgId),
                  inArray(processFailureEvents.processId, processIds),
                ),
              )
              .orderBy(desc(processFailureEvents.occurredAt))
          : Promise.resolve([]),
        processIds.length > 0
          ? db
              .select()
              .from(processParticipants)
              .where(inArray(processParticipants.processId, processIds))
          : Promise.resolve([]),
        processIds.length > 0
          ? db.select().from(processTasks).where(inArray(processTasks.processId, processIds))
          : Promise.resolve([]),
        processIds.length > 0
          ? db.select().from(processReturns).where(inArray(processReturns.processId, processIds))
          : Promise.resolve([]),
        db
          .select({
            userId: organizationMemberships.userId,
            areaCode: organizationMemberships.areaCode,
            fullName: users.fullName,
            email: users.email,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(organizationMemberships.userId, users.id))
          .where(
            and(
              eq(organizationMemberships.organizationId, orgId),
              eq(organizationMemberships.isActive, true),
            ),
          ),
        db
          .select({
            id: knowledgeBankEntries.id,
            title: knowledgeBankEntries.title,
            cpcCode: knowledgeBankEntries.cpcCode,
            procedureType: knowledgeBankEntries.procedureType,
            lessonsLearned: knowledgeBankEntries.lessonsLearned,
          })
          .from(knowledgeBankEntries)
          .where(
            or(
              eq(knowledgeBankEntries.organizationId, orgId),
              isNull(knowledgeBankEntries.organizationId),
            ),
          )
          .orderBy(desc(knowledgeBankEntries.createdAt))
          .limit(6),
      ]);

    const userNameById = new Map<number, string>();
    for (const m of orgMemberRows) {
      userNameById.set(m.userId, m.fullName || m.email);
    }

    // Distribución por estado de proceso
    const statusMap = new Map<string, { count: number; budgetUsd: number }>();
    let activeProcesses = 0;
    let successfulProcesses = 0;
    let failedOrCancelledProcesses = 0;
    let totalInternalPolicyExtraHours = 0;

    for (const proc of filteredProcesses) {
      const budget = Number(proc.budgetUsd || 0);
      totalInternalPolicyExtraHours += Number(proc.internalPolicyExtraHours || 0);
      const curr = statusMap.get(proc.status) ?? { count: 0, budgetUsd: 0 };
      curr.count += 1;
      curr.budgetUsd = round2(curr.budgetUsd + budget);
      statusMap.set(proc.status, curr);

      if (FAILURE_STATUSES.has(proc.status)) {
        failedOrCancelledProcesses += 1;
      } else if (SUCCESS_STATUSES.has(proc.status)) {
        successfulProcesses += 1;
      } else {
        activeProcesses += 1;
      }
    }

    const statusDistribution: StatusDistributionItem[] = Array.from(statusMap.entries())
      .map(([status, stats]) => ({
        status,
        label: PROCESS_OUTCOME_LABELS[status] ?? status,
        count: stats.count,
        budgetUsd: stats.budgetUsd,
        isFailure: FAILURE_STATUSES.has(status),
      }))
      .sort((a, b) => b.count - a.count);

    // Agregaciones de fallos por causa raíz, fase, área y procedimiento
    const causeAgg = new Map<string, BreakdownMetricItem>();
    const phaseAgg = new Map<string, BreakdownMetricItem>();
    const areaAgg = new Map<string, BreakdownMetricItem>();
    const procTypeAgg = new Map<string, BreakdownMetricItem>();

    let totalReworkHoursLost = 0;
    let totalBudgetImpactedUsd = 0;
    let preventableFailures = 0;

    const accumulate = (
      map: Map<string, BreakdownMetricItem>,
      key: string,
      label: string,
      rework: number,
      budget: number,
      preventable: boolean,
    ) => {
      const existing = map.get(key) ?? {
        key,
        label,
        count: 0,
        reworkHoursLost: 0,
        budgetImpactedUsd: 0,
        preventableCount: 0,
      };
      existing.count += 1;
      existing.reworkHoursLost = round2(existing.reworkHoursLost + rework);
      existing.budgetImpactedUsd = round2(existing.budgetImpactedUsd + budget);
      if (preventable) existing.preventableCount += 1;
      map.set(key, existing);
    };

    for (const ev of failureRows) {
      const proc = processById.get(ev.processId);
      const rework = Number(ev.reworkHoursLost || 0);
      const budget = Number(ev.budgetImpactedUsd || 0);
      totalReworkHoursLost = round2(totalReworkHoursLost + rework);
      totalBudgetImpactedUsd = round2(totalBudgetImpactedUsd + budget);
      if (ev.preventable) preventableFailures += 1;

      accumulate(
        causeAgg,
        ev.rootCauseCategory,
        FAILURE_ROOT_CAUSE_LABELS[ev.rootCauseCategory as FailureRootCause] ?? ev.rootCauseCategory,
        rework,
        budget,
        ev.preventable,
      );
      accumulate(
        phaseAgg,
        ev.failedPhase,
        PHASE_LABELS[ev.failedPhase] ?? ev.failedPhase,
        rework,
        budget,
        ev.preventable,
      );
      accumulate(
        areaAgg,
        ev.responsibleAreaCode,
        AREA_LABELS[ev.responsibleAreaCode] ?? ev.responsibleAreaCode,
        rework,
        budget,
        ev.preventable,
      );
      if (proc) {
        accumulate(
          procTypeAgg,
          proc.procedureType,
          PROCEDURE_LABELS[proc.procedureType] ?? proc.procedureType,
          rework,
          budget,
          ev.preventable,
        );
      }
    }

    const sortBreakdown = (map: Map<string, BreakdownMetricItem>) =>
      Array.from(map.values()).sort((a, b) => b.count - a.count || b.reworkHoursLost - a.reworkHoursLost);

    const totalProcesses = filteredProcesses.length;
    const closedTotal = successfulProcesses + failedOrCancelledProcesses;
    const successRatePct =
      closedTotal > 0
        ? round2((successfulProcesses / closedTotal) * 100)
        : totalProcesses > 0
          ? round2(((totalProcesses - failedOrCancelledProcesses) / totalProcesses) * 100)
          : 0;
    const failureRatePct =
      totalProcesses > 0 ? round2((failedOrCancelledProcesses / totalProcesses) * 100) : 0;
    const preventableFailurePct =
      failureRows.length > 0 ? round2((preventableFailures / failureRows.length) * 100) : 0;

    const responsibleBestPractices = computeResponsibleBestPractices({
      members: orgMemberRows.map((m) => ({
        userId: m.userId,
        fullName: m.fullName || m.email,
        areaCode: m.areaCode,
      })),
      participants: participantRows.map((p) => ({
        processId: p.processId,
        userId: p.userId,
        areaCode: p.areaCode,
      })),
      tasks: taskRows.map((t) => ({
        processId: t.processId,
        areaCode: t.areaCode,
        assignedUserId: t.assignedUserId,
        status: t.status,
        completedAt: t.completedAt,
        slaDueAt: t.slaDueAt,
      })),
      returns: returnRows.map((r) => ({
        processId: r.processId,
        toAreaCode: r.toAreaCode,
        category: r.category,
        extraHoursAdded: r.extraHoursAdded,
      })),
      failures: failureRows.map((f) => ({
        processId: f.processId,
        responsibleAreaCode: f.responsibleAreaCode,
        responsibleUserId: f.responsibleUserId,
      })),
    });

    const canRecordFailures =
      ctx.isOrgAdmin ||
      ctx.memberAreas.some((a) =>
        ['MAXIMA_AUTORIDAD', 'AUDITORIA_INTERNA', 'COMPRAS_PUBLICAS', 'JURIDICO'].includes(a),
      );

    res.json({
      organization: {
        id: ctx.org.id,
        name: ctx.org.name,
        ruc: ctx.org.ruc,
      },
      canRecordFailures,
      featureEnabled,
      filters: {
        fiscalYear: filterYear,
        availableYears,
      },
      summary: {
        totalProcesses,
        activeProcesses,
        successfulProcesses,
        failedOrCancelledProcesses,
        successRatePct,
        failureRatePct,
        totalFailureEvents: failureRows.length,
        preventableFailurePct,
        totalReworkHoursLost,
        totalInternalPolicyExtraHours: round2(totalInternalPolicyExtraHours),
        totalBudgetImpactedUsd,
      },
      statusDistribution,
      byRootCause: sortBreakdown(causeAgg),
      byPhase: sortBreakdown(phaseAgg),
      byArea: sortBreakdown(areaAgg),
      byProcedureType: sortBreakdown(procTypeAgg),
      responsibleBestPractices,
      recentFailureEvents: failureRows.slice(0, 40).map((ev) => {
        const proc = processById.get(ev.processId);
        return {
          id: ev.id,
          processId: ev.processId,
          processCode: proc?.code ?? `PRC-${ev.processId}`,
          processTitle: proc?.title ?? 'Expediente',
          procedureType: proc ? PROCEDURE_LABELS[proc.procedureType] ?? proc.procedureType : 'N/A',
          outcomeType: ev.outcomeType,
          outcomeLabel: PROCESS_OUTCOME_LABELS[ev.outcomeType] ?? ev.outcomeType,
          failedPhase: PHASE_LABELS[ev.failedPhase] ?? ev.failedPhase,
          responsibleAreaCode: ev.responsibleAreaCode,
          responsibleAreaLabel: AREA_LABELS[ev.responsibleAreaCode] ?? ev.responsibleAreaCode,
          responsibleUserName: ev.responsibleUserId
            ? userNameById.get(ev.responsibleUserId) ?? `Usuario #${ev.responsibleUserId}`
            : null,
          rootCauseCategory: ev.rootCauseCategory as FailureRootCause,
          rootCauseLabel:
            FAILURE_ROOT_CAUSE_LABELS[ev.rootCauseCategory as FailureRootCause] ??
            ev.rootCauseCategory,
          legalCitation: ev.legalCitation,
          summary: ev.summary,
          correctiveAction: ev.correctiveAction,
          reworkHoursLost: Number(ev.reworkHoursLost || 0),
          budgetImpactedUsd: Number(ev.budgetImpactedUsd || 0),
          preventable: ev.preventable,
          occurredAt: ev.occurredAt.toISOString(),
        };
      }),
      curatedPractices: curatedRows,
      processes: filteredProcesses.map((p) => ({
        id: p.id,
        code: p.code,
        title: p.title,
        status: p.status,
        currentPhase: p.currentPhase,
        currentAreaCode: p.currentAreaCode,
        budgetUsd: Number(p.budgetUsd || 0),
        fiscalYear: p.fiscalYear,
        procedureType: PROCEDURE_LABELS[p.procedureType] ?? p.procedureType,
      })),
      members: orgMemberRows.map((m) => ({
        userId: m.userId,
        fullName: m.fullName || m.email,
        areaCode: m.areaCode,
        areaLabel: AREA_LABELS[m.areaCode] ?? m.areaCode,
      })),
    });
  } catch (error: unknown) {
    console.error('Failed GET /api/analytics-policy/dashboard/:orgId:', error);
    res.status(500).json({ error: 'No se pudo cargar el tablero de seguimiento y analítica de fallos.' });
  }
});

// ============================================================================
// 2. REGISTRAR EVENTO DE FALLO / DESIERTO / CANCELACIÓN ART. 34 / NULIDAD
// ============================================================================

const createFailureSchema = z.object({
  organizationId: z.number().int().positive(),
  processId: z.number().int().positive(),
  outcomeType: z.enum([
    'DESIERTO_SIN_OFERTAS',
    'DESIERTO_INCONVENIENTE',
    'DESIERTO_INHABILITADOS',
    'CANCELADO_ART34',
    'ANULADO_ERROR_PROCEDIMIENTO',
    'FALLO_FASE_CRITICO',
  ]),
  failedPhase: z.enum(processPhaseEnum.enumValues),
  responsibleAreaCode: z.enum(areaCodeEnum.enumValues),
  responsibleUserId: z.number().int().positive().nullable().optional(),
  rootCauseCategory: z.enum(failureRootCauseEnum.enumValues),
  legalCitation: z.string().trim().min(4).max(240),
  summary: z.string().trim().min(10).max(2000),
  correctiveAction: z.string().trim().max(2000).optional().default(''),
  reworkHoursLost: z.number().min(0).max(5000).default(0),
  budgetImpactedUsd: z.number().min(0).max(1_000_000_000).optional(),
  preventable: z.boolean().default(true),
  updateProcessStatus: z.boolean().default(true),
});

analyticsPolicyRouter.post('/failures', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isEntityPortalEnabledServer()) {
      res.status(403).json({ error: 'El Portal de Entidades Públicas no está habilitado.' });
      return;
    }

    const parsed = createFailureSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Datos de fallo o cierre inválidos.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const input = parsed.data;
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const ctx = await resolveOrgEntityContext(input.organizationId, dbUser.id);

    if (!ctx.org || !ctx.allowed) {
      res.status(403).json({ error: 'Sin acceso a la entidad contratante indicada.' });
      return;
    }

    const canRecord =
      ctx.isOrgAdmin ||
      ctx.memberAreas.some((a) =>
        ['MAXIMA_AUTORIDAD', 'AUDITORIA_INTERNA', 'COMPRAS_PUBLICAS', 'JURIDICO'].includes(a),
      );
    if (!canRecord) {
      res.status(403).json({
        error:
          'Solo el Administrador institucional, Máxima Autoridad, Compras Públicas, Jurídico o Auditoría Interna pueden registrar fallos o declaratorias.',
      });
      return;
    }

    const [proc] = await db
      .select()
      .from(processes)
      .where(
        and(eq(processes.id, input.processId), eq(processes.organizationId, input.organizationId)),
      )
      .limit(1);

    if (!proc) {
      res.status(404).json({ error: 'El expediente no pertenece a esta entidad contratante.' });
      return;
    }

    const budgetImpacted =
      input.budgetImpactedUsd !== undefined
        ? input.budgetImpactedUsd
        : Number(proc.budgetUsd || 0);

    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(processFailureEvents)
        .values({
          processId: proc.id,
          organizationId: input.organizationId,
          outcomeType: input.outcomeType,
          failedPhase: input.failedPhase,
          responsibleAreaCode: input.responsibleAreaCode,
          responsibleUserId: input.responsibleUserId ?? null,
          rootCauseCategory: input.rootCauseCategory,
          legalCitation: input.legalCitation,
          summary: input.summary,
          correctiveAction: input.correctiveAction,
          reworkHoursLost: input.reworkHoursLost.toFixed(2),
          budgetImpactedUsd: budgetImpacted.toFixed(2),
          preventable: input.preventable,
          recordedByUserId: dbUser.id,
        })
        .returning();

      if (input.updateProcessStatus && FAILURE_STATUSES.has(input.outcomeType)) {
        await tx
          .update(processes)
          .set({
            status: input.outcomeType,
            updatedAt: new Date(),
          })
          .where(eq(processes.id, proc.id));
      }

      return inserted;
    });

    await recordAuditEvent({
      organizationId: input.organizationId,
      processId: proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: input.responsibleAreaCode,
      action: 'PROCESS_FAILURE_RECORDED',
      entityType: 'process_failure_events',
      entityId: String(created.id),
      details: {
        outcomeType: input.outcomeType,
        failedPhase: input.failedPhase,
        rootCauseCategory: input.rootCauseCategory,
        legalCitation: input.legalCitation,
        reworkHoursLost: input.reworkHoursLost,
        budgetImpactedUsd: budgetImpacted,
        processStatusUpdated: input.updateProcessStatus && FAILURE_STATUSES.has(input.outcomeType),
      },
    });

    res.status(201).json({ failureEvent: created });
  } catch (error: unknown) {
    console.error('Failed POST /api/analytics-policy/failures:', error);
    res.status(500).json({ error: 'No se pudo registrar el evento de fallo del expediente.' });
  }
});

// ============================================================================
// 3. MÓDULO DE NORMATIVA INTERNA Y SIMPLIFICACIÓN DE TRÁMITES (LOOETA / LOSNCP)
// ============================================================================

analyticsPolicyRouter.get('/policies/:orgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isEntityPortalEnabledServer()) {
      res.status(403).json({ error: 'El Portal de Entidades Públicas no está habilitado.' });
      return;
    }

    const orgId = parsePositiveInt(req.params['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'Identificador de entidad inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const ctx = await resolveOrgEntityContext(orgId, dbUser.id);

    if (!ctx.org) {
      res.status(404).json({ error: 'Entidad contratante no encontrada.' });
      return;
    }
    if (!ctx.allowed) {
      res.status(403).json({ error: 'No tienes acceso a esta entidad contratante.' });
      return;
    }

    const featureEnabled = ctx.config?.featureFlagsJson?.enableInternalPolicyModule ?? true;

    const docs = await db
      .select({
        doc: internalNormativeDocuments,
        uploaderName: users.fullName,
        uploaderEmail: users.email,
      })
      .from(internalNormativeDocuments)
      .innerJoin(users, eq(internalNormativeDocuments.uploadedByUserId, users.id))
      .where(eq(internalNormativeDocuments.organizationId, orgId))
      .orderBy(desc(internalNormativeDocuments.createdAt));

    const recs = await db
      .select({
        rec: workflowSimplificationRecommendations,
        deciderName: users.fullName,
        deciderEmail: users.email,
      })
      .from(workflowSimplificationRecommendations)
      .leftJoin(users, eq(workflowSimplificationRecommendations.decidedByUserId, users.id))
      .where(eq(workflowSimplificationRecommendations.organizationId, orgId))
      .orderBy(desc(workflowSimplificationRecommendations.createdAt));

    const recsByDocId = new Map<number, typeof recs>();
    for (const item of recs) {
      const arr = recsByDocId.get(item.rec.normativeDocumentId) ?? [];
      arr.push(item);
      recsByDocId.set(item.rec.normativeDocumentId, arr);
    }

    let conflictsDetected = 0;
    let observationsDetected = 0;
    let compatibleDocuments = 0;
    let totalBaselineHours = 0;
    let totalOptimizedHours = 0;
    let totalPotentialHoursSaved = 0;

    const formattedDocs = docs.map(({ doc, uploaderName, uploaderEmail }) => {
      if (doc.complianceStatus === 'CONFLICT_LEGAL') conflictsDetected += 1;
      else if (doc.complianceStatus === 'COMPATIBLE_WITH_OBSERVATIONS') observationsDetected += 1;
      else compatibleDocuments += 1;

      const base = Number(doc.baselineTotalHours || 0);
      const opt = Number(doc.optimizedTotalHours || 0);
      const saved = Number(doc.potentialHoursSaved || 0);
      totalBaselineHours = round2(totalBaselineHours + base);
      totalOptimizedHours = round2(totalOptimizedHours + opt);
      totalPotentialHoursSaved = round2(totalPotentialHoursSaved + saved);

      const docRecs = (recsByDocId.get(doc.id) ?? []).map(({ rec, deciderName, deciderEmail }) => ({
        id: rec.id,
        normativeDocumentId: rec.normativeDocumentId,
        recommendationCode: rec.recommendationCode,
        category: rec.category as SimplificationCategory,
        categoryLabel:
          SIMPLIFICATION_CATEGORY_LABELS[rec.category as SimplificationCategory] ?? rec.category,
        title: rec.title,
        description: rec.description,
        affectedAreas: rec.affectedAreasJson ?? [],
        legalBasis: rec.legalBasis,
        controlImpactCheck: rec.controlImpactCheck,
        estimatedHoursSaved: Number(rec.estimatedHoursSaved || 0),
        priority: rec.priority as 'HIGH' | 'MEDIUM' | 'LOW',
        status: rec.status as SimplificationStatus,
        statusLabel:
          SIMPLIFICATION_STATUS_LABELS[rec.status as SimplificationStatus] ?? rec.status,
        decisionNote: rec.decisionNote ?? null,
        decidedByName: deciderName || deciderEmail || null,
        decidedAt: rec.decidedAt ? rec.decidedAt.toISOString() : null,
        createdAt: rec.createdAt.toISOString(),
      }));

      return {
        id: doc.id,
        title: doc.title,
        docType: doc.docType as InternalPolicyDocType,
        docTypeLabel:
          INTERNAL_POLICY_DOC_TYPE_LABELS[doc.docType as InternalPolicyDocType] ?? doc.docType,
        resolutionNumber: doc.resolutionNumber,
        effectiveDate: doc.effectiveDate ? doc.effectiveDate.toISOString() : null,
        summary: doc.summary,
        rawContentText: doc.rawContentText,
        workflowSteps: doc.workflowStepsJson ?? [],
        complianceStatus: doc.complianceStatus as PolicyComplianceStatus,
        complianceLabel:
          POLICY_COMPLIANCE_LABELS[doc.complianceStatus as PolicyComplianceStatus] ??
          doc.complianceStatus,
        findings: doc.compatibilityFindingsJson ?? [],
        baselineTotalHours: base,
        optimizedTotalHours: opt,
        potentialHoursSaved: saved,
        sha256Hash: doc.sha256Hash,
        uploadedByName: uploaderName || uploaderEmail,
        createdAt: doc.createdAt.toISOString(),
        recommendations: docRecs,
      };
    });

    const appliedHoursSaved = round2(
      recs
        .filter((r) => r.rec.status === 'APPLIED')
        .reduce((acc, r) => acc + Number(r.rec.estimatedHoursSaved || 0), 0),
    );
    const pendingRecommendations = recs.filter((r) => r.rec.status === 'PROPOSED').length;
    const appliedRecommendations = recs.filter((r) => r.rec.status === 'APPLIED').length;

    const canManagePolicies =
      ctx.isOrgAdmin ||
      ctx.memberAreas.some((a) =>
        ['MAXIMA_AUTORIDAD', 'JURIDICO', 'COMPRAS_PUBLICAS', 'PLANIFICACION_PAC'].includes(a),
      );
    const canDecideRecommendations =
      ctx.isOrgAdmin ||
      ctx.memberAreas.some((a) =>
        ['MAXIMA_AUTORIDAD', 'AUDITORIA_INTERNA', 'JURIDICO'].includes(a),
      );

    res.json({
      organization: {
        id: ctx.org.id,
        name: ctx.org.name,
        ruc: ctx.org.ruc,
      },
      canManagePolicies,
      canDecideRecommendations,
      featureEnabled,
      summary: {
        totalDocuments: docs.length,
        conflictsDetected,
        observationsDetected,
        compatibleDocuments,
        totalBaselineHours,
        totalOptimizedHours,
        totalPotentialHoursSaved,
        appliedHoursSaved,
        pendingRecommendations,
        appliedRecommendations,
      },
      documents: formattedDocs,
    });
  } catch (error: unknown) {
    console.error('Failed GET /api/analytics-policy/policies/:orgId:', error);
    res.status(500).json({ error: 'No se pudo cargar la normativa interna y recomendaciones LOOETA.' });
  }
});

const workflowStepSchema = z.object({
  stepOrder: z.number().int().min(1).max(100),
  name: z.string().trim().min(3).max(200),
  areaCode: z.enum(areaCodeEnum.enumValues),
  estimatedHours: z.number().min(0.5).max(500),
  requiredSignature: z.boolean().default(false),
  legalBasisType: z.enum(['LEGAL', 'INTERNAL_POLICY']),
  documentsRequested: z.array(z.string().trim().min(1).max(160)).max(25).default([]),
  canRunInParallelWith: z.string().trim().max(120).nullable().optional(),
});

const createInternalPolicySchema = z.object({
  title: z.string().trim().min(5).max(240),
  docType: z.enum(internalPolicyDocTypeEnum.enumValues),
  resolutionNumber: z.string().trim().max(120).optional().default(''),
  effectiveDate: z.string().trim().optional().nullable(),
  summary: z.string().trim().min(10).max(2000),
  rawContentText: z.string().trim().max(20000).optional().default(''),
  workflowSteps: z.array(workflowStepSchema).min(1).max(40),
});

analyticsPolicyRouter.post('/policies/:orgId', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (!isEntityPortalEnabledServer()) {
      res.status(403).json({ error: 'El Portal de Entidades Públicas no está habilitado.' });
      return;
    }

    const orgId = parsePositiveInt(req.params['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'Identificador de entidad inválido.' });
      return;
    }

    const parsed = createInternalPolicySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Datos de normativa interna o flujo inválidos.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const input = parsed.data;
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const ctx = await resolveOrgEntityContext(orgId, dbUser.id);

    if (!ctx.org || !ctx.allowed) {
      res.status(403).json({ error: 'Sin acceso a la entidad contratante indicada.' });
      return;
    }

    const canManage =
      ctx.isOrgAdmin ||
      ctx.memberAreas.some((a) =>
        ['MAXIMA_AUTORIDAD', 'JURIDICO', 'COMPRAS_PUBLICAS', 'PLANIFICACION_PAC'].includes(a),
      );
    if (!canManage) {
      res.status(403).json({
        error:
          'Solo el Administrador institucional, Máxima Autoridad, Jurídico, Planificación o Compras Públicas pueden registrar normativa interna.',
      });
      return;
    }

    const analysis = analyzeInternalNormativeAndWorkflow({
      title: input.title,
      docType: input.docType,
      resolutionNumber: input.resolutionNumber,
      summary: input.summary,
      rawContentText: input.rawContentText,
      workflowSteps: input.workflowSteps,
    });

    const parsedDate =
      input.effectiveDate && !Number.isNaN(Date.parse(input.effectiveDate))
        ? new Date(input.effectiveDate)
        : null;

    const result = await db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(internalNormativeDocuments)
        .values({
          organizationId: orgId,
          title: input.title,
          docType: input.docType,
          resolutionNumber: input.resolutionNumber,
          effectiveDate: parsedDate,
          summary: input.summary,
          rawContentText: input.rawContentText,
          workflowStepsJson: input.workflowSteps,
          complianceStatus: analysis.complianceStatus,
          compatibilityFindingsJson: analysis.findings,
          baselineTotalHours: analysis.baselineTotalHours.toFixed(2),
          optimizedTotalHours: analysis.optimizedTotalHours.toFixed(2),
          potentialHoursSaved: analysis.potentialHoursSaved.toFixed(2),
          sha256Hash: analysis.sha256Hash,
          uploadedByUserId: dbUser.id,
        })
        .returning();

      const insertedRecs =
        analysis.recommendations.length > 0
          ? await tx
              .insert(workflowSimplificationRecommendations)
              .values(
                analysis.recommendations.map((r) => ({
                  organizationId: orgId,
                  normativeDocumentId: doc.id,
                  recommendationCode: r.recommendationCode,
                  category: r.category,
                  title: r.title,
                  description: r.description,
                  affectedAreasJson: r.affectedAreas,
                  legalBasis: r.legalBasis,
                  controlImpactCheck: r.controlImpactCheck,
                  estimatedHoursSaved: r.estimatedHoursSaved.toFixed(2),
                  priority: r.priority,
                  status: 'PROPOSED' as const,
                })),
              )
              .returning()
          : [];

      // Mantener sincronizado el resumen en tenant_configurations si existe
      await tx
        .update(tenantConfigurations)
        .set({
          internalNormativeSummary: `${input.title} (${POLICY_COMPLIANCE_LABELS[analysis.complianceStatus]})`,
          updatedByUserId: dbUser.id,
          updatedAt: new Date(),
        })
        .where(eq(tenantConfigurations.organizationId, orgId));

      return { doc, insertedRecs };
    });

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      action: 'INTERNAL_NORMATIVE_ANALYZED',
      entityType: 'internal_normative_documents',
      entityId: String(result.doc.id),
      details: {
        title: input.title,
        docType: input.docType,
        complianceStatus: analysis.complianceStatus,
        baselineTotalHours: analysis.baselineTotalHours,
        optimizedTotalHours: analysis.optimizedTotalHours,
        potentialHoursSaved: analysis.potentialHoursSaved,
        recommendationsCount: result.insertedRecs.length,
        sha256Hash: analysis.sha256Hash,
      },
    });

    res.status(201).json({
      document: result.doc,
      recommendations: result.insertedRecs,
      analysis,
    });
  } catch (error: unknown) {
    console.error('Failed POST /api/analytics-policy/policies/:orgId:', error);
    res.status(500).json({ error: 'No se pudo analizar y registrar la normativa interna.' });
  }
});

const updateRecommendationSchema = z.object({
  status: z.enum(simplificationStatusEnum.enumValues),
  decisionNote: z.string().trim().min(5).max(1000),
});

analyticsPolicyRouter.patch(
  '/policies/:orgId/recommendations/:recId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      if (!isEntityPortalEnabledServer()) {
        res.status(403).json({ error: 'El Portal de Entidades Públicas no está habilitado.' });
        return;
      }

      const orgId = parsePositiveInt(req.params['orgId']);
      const recId = parsePositiveInt(req.params['recId']);
      if (!orgId || !recId) {
        res.status(400).json({ error: 'Parámetros inválidos.' });
        return;
      }

      const parsed = updateRecommendationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Debes indicar un estado válido y una nota justificativa de al menos 5 caracteres.',
        });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
      const ctx = await resolveOrgEntityContext(orgId, dbUser.id);

      if (!ctx.org || !ctx.allowed) {
        res.status(403).json({ error: 'Sin acceso a la entidad contratante.' });
        return;
      }

      const canDecide =
        ctx.isOrgAdmin ||
        ctx.memberAreas.some((a) =>
          ['MAXIMA_AUTORIDAD', 'AUDITORIA_INTERNA', 'JURIDICO'].includes(a),
        );
      if (!canDecide) {
        res.status(403).json({
          error:
            'Solo el Administrador institucional, Máxima Autoridad, Jurídico o Auditoría Interna pueden resolver recomendaciones de simplificación.',
        });
        return;
      }

      const [existing] = await db
        .select()
        .from(workflowSimplificationRecommendations)
        .where(
          and(
            eq(workflowSimplificationRecommendations.id, recId),
            eq(workflowSimplificationRecommendations.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Recomendación no encontrada en esta entidad.' });
        return;
      }

      const [updated] = await db
        .update(workflowSimplificationRecommendations)
        .set({
          status: parsed.data.status,
          decisionNote: parsed.data.decisionNote,
          decidedByUserId: dbUser.id,
          decidedAt: new Date(),
        })
        .where(eq(workflowSimplificationRecommendations.id, recId))
        .returning();

      await recordAuditEvent({
        organizationId: orgId,
        actorUserId: dbUser.id,
        action: 'SIMPLIFICATION_RECOMMENDATION_DECIDED',
        entityType: 'workflow_simplification_recommendations',
        entityId: String(updated.id),
        details: {
          recommendationCode: updated.recommendationCode,
          previousStatus: existing.status,
          newStatus: updated.status,
          decisionNote: parsed.data.decisionNote,
          estimatedHoursSaved: Number(updated.estimatedHoursSaved || 0),
        },
      });

      res.json({ recommendation: updated });
    } catch (error: unknown) {
      console.error('Failed PATCH /api/analytics-policy/policies/:orgId/recommendations/:recId:', error);
      res.status(500).json({ error: 'No se pudo actualizar la recomendación de simplificación.' });
    }
  },
);