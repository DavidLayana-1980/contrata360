import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  contractGuarantees,
  contractModifications,
  contractPaymentInstallments,
  contractReceptionActs,
  contractTerminations,
  electronicDossierExports,
  marketStudies,
  organizations,
  pacItems,
  precontractualBids,
  precontractualConvalidations,
  precontractualQualificationActs,
  precontractualQuestions,
  processDocuments,
  processParticipants,
  processRoleSubmissions,
  processes,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  getUserOrganizationsAndClients,
  recordAuditEvent,
} from '../services/entitlements.ts';
import {
  buildFoliatedDossierManifest,
  computeNoticeDaysRemaining,
  computeTerminationSha256,
  computeUnilateralNoticeDueAt,
  evaluateContractModification,
  MODIFICATION_LEGAL_RULES,
  TERMINATION_LEGAL_CITATIONS,
  type DossierArtifactInput,
} from '../services/closure-engine.ts';
import { PROCEDURE_LABELS, type RecommendedProcedure } from '../services/normative-engine.ts';
import { buildCleanDocxBuffer } from '../services/template-antivirus.ts';
import {
  DOSSIER_INTEGRITY_LABELS,
  DOSSIER_PHASE_LABELS,
  MODIFICATION_STATUS_LABELS,
  MODIFICATION_TYPE_LABELS,
  TERMINATION_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
  type ContractModificationType,
  type ExecutiveDashboardResponse,
  type ModificationCapUtilizationDto,
  type ProcessClosureOverviewResponse,
} from '../types/closure.ts';

export const closureRouter = Router();
closureRouter.use(requireAuth);

const DE_461_THRESHOLD_USD = 1_000_000;
const MS_PER_DAY = 1000 * 60 * 60 * 24;

const PHASE_LABELS: Record<string, string> = {
  PREPARATORIA: 'Fase Preparatoria',
  PRECONTRACTUAL: 'Fase Precontractual',
  CONTRACTUAL: 'Ejecución Contractual',
  CIERRE_EVALUACION: 'Cierre y Archivo CGE',
};

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeFileName(name: string, ext: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return safe.endsWith(ext) ? safe : `${safe}${ext}`;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

interface ClosureProcessAccess {
  allowed: boolean;
  canManageContract: boolean;
  userSupplierRucs: string[];
  process: typeof processes.$inferSelect | null;
}

async function resolveClosureProcessAccess(
  dbUserId: number,
  processId: number,
): Promise<ClosureProcessAccess> {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) {
    return { allowed: false, canManageContract: false, userSupplierRucs: [], process: null };
  }

  const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUserId);
  const supplierOrgIds = Array.from(
    new Set([
      ...memberships.filter((m) => m.type === 'SUPPLIER').map((m) => m.organizationId),
      ...clientRucs.map((c) => c.supplierOrgId),
    ]),
  );

  const supplierOrgs =
    supplierOrgIds.length > 0
      ? await db
          .select({ ruc: organizations.ruc })
          .from(organizations)
          .where(inArray(organizations.id, supplierOrgIds))
      : [];
  const userSupplierRucs = supplierOrgs.map((s) => s.ruc).filter(Boolean);

  if (proc.ownerUserId !== null && proc.ownerUserId === dbUserId) {
    return { allowed: true, canManageContract: true, userSupplierRucs, process: proc };
  }

  if (proc.organizationId) {
    const orgAccess = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    if (orgAccess.allowed) {
      const isEntityOrg = memberships.some(
        (m) => m.organizationId === proc.organizationId && m.type === 'ENTITY',
      );
      return {
        allowed: true,
        canManageContract: isEntityOrg || orgAccess.isOrgAdmin,
        userSupplierRucs,
        process: proc,
      };
    }
  }

  const [participant] = await db
    .select({ id: processParticipants.id, areaCode: processParticipants.areaCode })
    .from(processParticipants)
    .where(and(eq(processParticipants.processId, processId), eq(processParticipants.userId, dbUserId)))
    .limit(1);

  if (participant) {
    const isSupplierArea = participant.areaCode.startsWith('PROVEEDOR_');
    return {
      allowed: true,
      canManageContract: !isSupplierArea,
      userSupplierRucs,
      process: proc,
    };
  }

  if (userSupplierRucs.length > 0) {
    if (proc.awardedSupplierRuc && userSupplierRucs.includes(proc.awardedSupplierRuc)) {
      return { allowed: true, canManageContract: false, userSupplierRucs, process: proc };
    }
    const [matchingBid] = await db
      .select({ id: precontractualBids.id })
      .from(precontractualBids)
      .where(
        and(
          eq(precontractualBids.processId, processId),
          inArray(precontractualBids.supplierRuc, userSupplierRucs),
        ),
      )
      .limit(1);
    if (matchingBid) {
      return { allowed: true, canManageContract: false, userSupplierRucs, process: proc };
    }
  }

  return { allowed: false, canManageContract: false, userSupplierRucs, process: null };
}

async function resolveUserNames(userIds: Array<number | null | undefined>): Promise<Map<number, string>> {
  const unique = Array.from(new Set(userIds.filter((id): id is number => typeof id === 'number' && id > 0)));
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, fullName: users.fullName, email: users.email })
    .from(users)
    .where(inArray(users.id, unique));
  return new Map(rows.map((u) => [u.id, u.fullName || u.email]));
}

// ============================================================================
// 1. DASHBOARD EJECUTIVO 360° (PORTAFOLIO TRANSVERSAL)
// ============================================================================

closureRouter.get('/executive-dashboard', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const requestedOrgId = parsePositiveInt(req.query['orgId']);

    const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUser.id);
    const entityOrgIds = memberships
      .filter((m) => m.type === 'ENTITY')
      .map((m) => m.organizationId);
    const supplierOrgIds = Array.from(
      new Set([
        ...memberships.filter((m) => m.type === 'SUPPLIER').map((m) => m.organizationId),
        ...clientRucs.map((c) => c.supplierOrgId),
      ]),
    );

    let scopeLabel = `Portafolio consolidado · ${dbUser.fullName || dbUser.email}`;
    let scopedEntityOrgIds = entityOrgIds;

    if (requestedOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, requestedOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la organización solicitada.' });
        return;
      }
      const [orgRow] = await db
        .select({ id: organizations.id, name: organizations.name, type: organizations.type })
        .from(organizations)
        .where(eq(organizations.id, requestedOrgId))
        .limit(1);
      if (orgRow) {
        scopeLabel = `${orgRow.name} (${orgRow.type === 'ENTITY' ? 'Entidad Contratante' : 'Proveedor'})`;
      }
      scopedEntityOrgIds = entityOrgIds.includes(requestedOrgId) ? [requestedOrgId] : [];
    }

    const supplierOrgs =
      supplierOrgIds.length > 0
        ? await db
            .select({ id: organizations.id, ruc: organizations.ruc })
            .from(organizations)
            .where(
              requestedOrgId && supplierOrgIds.includes(requestedOrgId)
                ? eq(organizations.id, requestedOrgId)
                : inArray(organizations.id, supplierOrgIds),
            )
        : [];
    const supplierRucs = supplierOrgs.map((s) => s.ruc).filter(Boolean);

    const participantRows = await db
      .select({ processId: processParticipants.processId })
      .from(processParticipants)
      .where(eq(processParticipants.userId, dbUser.id));
    const participantProcessIds = participantRows.map((p) => p.processId);

    const supplierBidRows =
      supplierRucs.length > 0
        ? await db
            .select({ processId: precontractualBids.processId })
            .from(precontractualBids)
            .where(inArray(precontractualBids.supplierRuc, supplierRucs))
        : [];
    const supplierBidProcessIds = supplierBidRows.map((b) => b.processId);

    const directProcessIds = Array.from(new Set([...participantProcessIds, ...supplierBidProcessIds]));

    const processConditions = [];
    if (requestedOrgId) {
      if (scopedEntityOrgIds.length > 0) {
        processConditions.push(eq(processes.organizationId, requestedOrgId));
      } else if (supplierRucs.length > 0) {
        processConditions.push(inArray(processes.awardedSupplierRuc, supplierRucs));
        if (supplierBidProcessIds.length > 0) {
          processConditions.push(inArray(processes.id, supplierBidProcessIds));
        }
      }
    } else {
      processConditions.push(eq(processes.ownerUserId, dbUser.id));
      if (scopedEntityOrgIds.length > 0) {
        processConditions.push(inArray(processes.organizationId, scopedEntityOrgIds));
      }
      if (directProcessIds.length > 0) {
        processConditions.push(inArray(processes.id, directProcessIds));
      }
      if (supplierRucs.length > 0) {
        processConditions.push(inArray(processes.awardedSupplierRuc, supplierRucs));
      }
    }

    const visibleProcesses =
      processConditions.length > 0
        ? await db
            .select()
            .from(processes)
            .where(or(...processConditions))
            .orderBy(desc(processes.updatedAt))
            .limit(100)
        : [];

    const processIds = visibleProcesses.map((p) => p.id);

    // Preparatoria: PAC & Market Studies
    const pacConditions = requestedOrgId
      ? scopedEntityOrgIds.length > 0
        ? [eq(pacItems.organizationId, requestedOrgId)]
        : []
      : [
          eq(pacItems.ownerUserId, dbUser.id),
          ...(scopedEntityOrgIds.length > 0 ? [inArray(pacItems.organizationId, scopedEntityOrgIds)] : []),
        ];

    const pacRows =
      pacConditions.length > 0
        ? await db
            .select({
              id: pacItems.id,
              plannedBudgetUsd: pacItems.plannedBudgetUsd,
            })
            .from(pacItems)
            .where(or(...pacConditions))
        : [];

    const studyConditions = requestedOrgId
      ? scopedEntityOrgIds.length > 0
        ? [eq(marketStudies.organizationId, requestedOrgId)]
        : []
      : [
          eq(marketStudies.ownerUserId, dbUser.id),
          ...(scopedEntityOrgIds.length > 0
            ? [inArray(marketStudies.organizationId, scopedEntityOrgIds)]
            : []),
        ];

    const studyRows =
      studyConditions.length > 0
        ? await db
            .select({ id: marketStudies.id })
            .from(marketStudies)
            .where(or(...studyConditions))
        : [];

    // Consultas cross-phase sobre los procesos visibles
    const [
      qaRows,
      bidRows,
      convRows,
      guaranteeRows,
      installmentRows,
      modRows,
      termRows,
      dossierRows,
    ] =
      processIds.length > 0
        ? await Promise.all([
            db
              .select({ id: precontractualQuestions.id, status: precontractualQuestions.status })
              .from(precontractualQuestions)
              .where(inArray(precontractualQuestions.processId, processIds)),
            db
              .select({ id: precontractualBids.id, status: precontractualBids.status })
              .from(precontractualBids)
              .where(inArray(precontractualBids.processId, processIds)),
            db
              .select({ id: precontractualConvalidations.id, status: precontractualConvalidations.status })
              .from(precontractualConvalidations)
              .where(inArray(precontractualConvalidations.processId, processIds)),
            db
              .select({
                id: contractGuarantees.id,
                status: contractGuarantees.status,
                expiresAt: contractGuarantees.expiresAt,
              })
              .from(contractGuarantees)
              .where(inArray(contractGuarantees.processId, processIds)),
            db
              .select({
                id: contractPaymentInstallments.id,
                status: contractPaymentInstallments.status,
                payableTotalUsd: contractPaymentInstallments.payableTotalUsd,
                sercop04RetentionUsd: contractPaymentInstallments.sercop04RetentionUsd,
              })
              .from(contractPaymentInstallments)
              .where(inArray(contractPaymentInstallments.processId, processIds)),
            db
              .select({
                id: contractModifications.id,
                processId: contractModifications.processId,
                status: contractModifications.status,
              })
              .from(contractModifications)
              .where(inArray(contractModifications.processId, processIds)),
            db
              .select({
                id: contractTerminations.id,
                processId: contractTerminations.processId,
                status: contractTerminations.status,
              })
              .from(contractTerminations)
              .where(inArray(contractTerminations.processId, processIds)),
            db
              .select({
                id: electronicDossierExports.id,
                processId: electronicDossierExports.processId,
                integrityStatus: electronicDossierExports.integrityStatus,
                totalFolios: electronicDossierExports.totalFolios,
                createdAt: electronicDossierExports.createdAt,
              })
              .from(electronicDossierExports)
              .where(inArray(electronicDossierExports.processId, processIds))
              .orderBy(desc(electronicDossierExports.createdAt)),
          ])
        : [[], [], [], [], [], [], [], []];

    const now = new Date();
    const activeGuarantees = guaranteeRows.filter((g) => g.status === 'ACTIVE');
    const expiringGuaranteesCount = activeGuarantees.filter((g) => {
      const daysLeft = Math.ceil((g.expiresAt.getTime() - now.getTime()) / MS_PER_DAY);
      return daysLeft <= 15;
    }).length;

    const paidInstallmentsUsd = round2(
      installmentRows
        .filter((i) => i.status === 'PAID')
        .reduce((acc, i) => acc + Number(i.payableTotalUsd || 0), 0),
    );
    const sercop04RetainedUsd = round2(
      installmentRows.reduce((acc, i) => acc + Number(i.sercop04RetentionUsd || 0), 0),
    );

    const modsByProcess = new Map<number, number>();
    for (const m of modRows) {
      modsByProcess.set(m.processId, (modsByProcess.get(m.processId) ?? 0) + 1);
    }

    const termsByProcess = new Map<number, number>();
    for (const t of termRows) {
      termsByProcess.set(t.processId, (termsByProcess.get(t.processId) ?? 0) + 1);
    }

    const latestDossierByProcess = new Map<
      number,
      { integrityStatus: typeof electronicDossierExports.$inferSelect.integrityStatus; totalFolios: number }
    >();
    for (const d of dossierRows) {
      if (!latestDossierByProcess.has(d.processId)) {
        latestDossierByProcess.set(d.processId, {
          integrityStatus: d.integrityStatus,
          totalFolios: d.totalFolios,
        });
      }
    }

    const phaseMap = new Map<string, { count: number; budgetUsd: number }>([
      ['PREPARATORIA', { count: 0, budgetUsd: 0 }],
      ['PRECONTRACTUAL', { count: 0, budgetUsd: 0 }],
      ['CONTRACTUAL', { count: 0, budgetUsd: 0 }],
      ['CIERRE_EVALUACION', { count: 0, budgetUsd: 0 }],
    ]);

    let totalBudgetUsd = 0;
    const processRows = visibleProcesses.map((p) => {
      const budget = Number(p.budgetUsd || 0);
      totalBudgetUsd += budget;
      const bucket = phaseMap.get(p.currentPhase) ?? { count: 0, budgetUsd: 0 };
      bucket.count += 1;
      bucket.budgetUsd = round2(bucket.budgetUsd + budget);
      phaseMap.set(p.currentPhase, bucket);

      const latestDossier = latestDossierByProcess.get(p.id);
      return {
        id: p.id,
        code: p.code,
        title: p.title,
        procedureType: p.procedureType,
        procedureLabel:
          PROCEDURE_LABELS[p.procedureType as RecommendedProcedure] ?? p.procedureType,
        currentPhase: p.currentPhase,
        status: p.status,
        budgetUsd: round2(budget),
        awardedSupplierName: p.awardedSupplierName ?? null,
        de461Applies: budget >= DE_461_THRESHOLD_USD,
        modificationsCount: modsByProcess.get(p.id) ?? 0,
        terminationsCount: termsByProcess.get(p.id) ?? 0,
        latestDossierStatus: latestDossier?.integrityStatus ?? null,
        latestDossierFolios: latestDossier?.totalFolios ?? 0,
        updatedAt: p.updatedAt.toISOString(),
      };
    });

    const response: ExecutiveDashboardResponse = {
      scopeLabel,
      generatedAt: now.toISOString(),
      portfolioKpis: {
        totalProcesses: visibleProcesses.length,
        totalBudgetUsd: round2(totalBudgetUsd),
        preparatoryPacItems: pacRows.length,
        preparatoryPacBudgetUsd: round2(
          pacRows.reduce((acc, r) => acc + Number(r.plannedBudgetUsd || 0), 0),
        ),
        marketStudiesCount: studyRows.length,
        precontractualPendingQuestions: qaRows.filter((q) => q.status === 'PENDING').length,
        precontractualActiveBids: bidRows.length,
        precontractualOpenConvalidations: convRows.filter((c) => c.status === 'REQUESTED').length,
        activeGuaranteesCount: activeGuarantees.length,
        expiringGuaranteesCount,
        paidInstallmentsUsd,
        sercop04RetainedUsd,
        approvedModificationsCount: modRows.filter(
          (m) => m.status === 'APPROVED' || m.status === 'EXECUTED',
        ).length,
        blockedModificationsCount: modRows.filter((m) => m.status === 'REJECTED_OVER_CAP').length,
        terminationsCount: termRows.length,
        sealedCgeDossiersCount: dossierRows.length,
        intactDossiersCount: dossierRows.filter((d) => d.integrityStatus === 'VERIFIED_INTACT')
          .length,
      },
      phaseDistribution: Array.from(phaseMap.entries()).map(([phase, stats]) => ({
        phase,
        label: PHASE_LABELS[phase] ?? phase,
        count: stats.count,
        budgetUsd: stats.budgetUsd,
      })),
      processes: processRows,
    };

    res.json(response);
  } catch (error: unknown) {
    console.error('Error en GET /api/closure/executive-dashboard:', error);
    res.status(500).json({ error: 'No se pudo cargar el Dashboard Ejecutivo 360°.' });
  }
});

// ============================================================================
// 2. OVERVIEW DE CIERRE, MODIFICACIONES, TERMINACIÓN Y EXPEDIENTE POR PROCESO
// ============================================================================

closureRouter.get('/processes/:processId/overview', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de proceso inválido.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso autorizado a este expediente.' });
      return;
    }

    const proc = access.process;
    const budgetUsd = round2(Number(proc.budgetUsd || 0));

    const [modRows, termRows, dossierRows] = await Promise.all([
      db
        .select()
        .from(contractModifications)
        .where(eq(contractModifications.processId, processId))
        .orderBy(desc(contractModifications.createdAt)),
      db
        .select()
        .from(contractTerminations)
        .where(eq(contractTerminations.processId, processId))
        .orderBy(desc(contractTerminations.createdAt)),
      db
        .select()
        .from(electronicDossierExports)
        .where(eq(electronicDossierExports.processId, processId))
        .orderBy(desc(electronicDossierExports.createdAt)),
    ]);

    const userNames = await resolveUserNames([
      ...modRows.flatMap((m) => [m.createdByUserId, m.approvedByUserId]),
      ...termRows.map((t) => t.issuedByUserId),
      ...dossierRows.map((d) => d.exportedByUserId),
    ]);

    const monetaryTypes: ContractModificationType[] = [
      'CONTRATO_COMPLEMENTARIO',
      'DIFERENCIA_CANTIDADES',
      'ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE',
    ];

    const capUtilization: ModificationCapUtilizationDto[] = monetaryTypes.map((type) => {
      const rule = MODIFICATION_LEGAL_RULES[type];
      const usedAmountUsd = round2(
        modRows
          .filter(
            (m) =>
              m.modificationType === type &&
              (m.status === 'APPROVED' || m.status === 'EXECUTED'),
          )
          .reduce((acc, m) => acc + Number(m.deltaAmountUsd || 0), 0),
      );
      const usedPct = budgetUsd > 0 ? round2((usedAmountUsd / budgetUsd) * 100) : 0;
      const remainingPct = round2(Math.max(0, rule.legalCapPct - usedPct));
      return {
        modificationType: type,
        label: MODIFICATION_TYPE_LABELS[type],
        legalCapPct: rule.legalCapPct,
        usedAmountUsd,
        usedPct,
        remainingPct,
      };
    });

    const response: ProcessClosureOverviewResponse = {
      process: {
        id: proc.id,
        code: proc.code,
        title: proc.title,
        procedureType: proc.procedureType,
        procedureLabel:
          PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] ?? proc.procedureType,
        currentPhase: proc.currentPhase,
        status: proc.status,
        budgetUsd,
        awardedSupplierName: proc.awardedSupplierName ?? null,
        awardedSupplierRuc: proc.awardedSupplierRuc ?? null,
        de461Applies: budgetUsd >= DE_461_THRESHOLD_USD,
      },
      canManageContract: access.canManageContract,
      capUtilization,
      modifications: modRows.map((m) => ({
        id: m.id,
        processId: m.processId,
        modificationNumber: m.modificationNumber,
        modificationType: m.modificationType,
        legalCitation: m.legalCitation,
        originalBudgetUsd: Number(m.originalBudgetUsd),
        deltaAmountUsd: Number(m.deltaAmountUsd),
        cumulativePct: Number(m.cumulativePct),
        legalCapPct: Number(m.legalCapPct),
        exceedsLegalCap: m.exceedsLegalCap,
        deltaDays: m.deltaDays,
        justification: m.justification,
        budgetCertNumber: m.budgetCertNumber ?? null,
        guaranteeReinforcementRequired: m.guaranteeReinforcementRequired,
        status: m.status,
        sha256Hash: m.sha256Hash,
        createdByName: userNames.get(m.createdByUserId) ?? 'Funcionario',
        approvedByName: m.approvedByUserId ? (userNames.get(m.approvedByUserId) ?? 'Autoridad') : null,
        approvedAt: m.approvedAt ? m.approvedAt.toISOString() : null,
        createdAt: m.createdAt.toISOString(),
      })),
      terminations: termRows.map((t) => ({
        id: t.id,
        processId: t.processId,
        terminationNumber: t.terminationNumber,
        terminationType: t.terminationType,
        legalCitation: t.legalCitation,
        causalSummary: t.causalSummary,
        priorNoticeIssuedAt: t.priorNoticeIssuedAt ? t.priorNoticeIssuedAt.toISOString() : null,
        priorNoticeDueAt: t.priorNoticeDueAt ? t.priorNoticeDueAt.toISOString() : null,
        noticeDaysRemaining: computeNoticeDaysRemaining(t.priorNoticeDueAt),
        contractorDefenseText: t.contractorDefenseText ?? null,
        economicLiquidationSummary: t.economicLiquidationSummary,
        pendingBalanceUsd: Number(t.pendingBalanceUsd),
        penaltiesAppliedUsd: Number(t.penaltiesAppliedUsd),
        executeGuarantees: t.executeGuarantees,
        notifySercopIncumplido: t.notifySercopIncumplido,
        resolutionNumber: t.resolutionNumber ?? null,
        status: t.status,
        sha256Hash: t.sha256Hash,
        issuedByName: userNames.get(t.issuedByUserId) ?? 'Autoridad',
        resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
        createdAt: t.createdAt.toISOString(),
      })),
      dossierExports: dossierRows.map((d) => ({
        id: d.id,
        processId: d.processId,
        folioCode: d.folioCode,
        totalFolios: d.totalFolios,
        verifiedHashesCount: d.verifiedHashesCount,
        brokenChainCount: d.brokenChainCount,
        integrityStatus: d.integrityStatus,
        manifest: d.manifestJson ?? [],
        rootMerkleSha256: d.rootMerkleSha256,
        exportedByName: userNames.get(d.exportedByUserId) ?? 'Auditor / Custodio',
        createdAt: d.createdAt.toISOString(),
      })),
    };

    res.json(response);
  } catch (error: unknown) {
    console.error('Error en GET /api/closure/processes/:processId/overview:', error);
    res.status(500).json({ error: 'No se pudo cargar el expediente de cierre del proceso.' });
  }
});

// ============================================================================
// 3. MODIFICACIONES CONTRACTUALES (ARTS. 85-89 LOSNCP)
// ============================================================================

const createModificationSchema = z.object({
  modificationNumber: z.string().trim().min(3).max(60),
  modificationType: z.enum([
    'CONTRATO_COMPLEMENTARIO',
    'DIFERENCIA_CANTIDADES',
    'ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE',
    'PRORROGA_PLAZO',
    'SUSPENSION_PLAZO',
  ]),
  deltaAmountUsd: z.coerce.number().min(0).max(500_000_000),
  deltaDays: z.coerce.number().int().min(0).max(3650).default(0),
  justification: z.string().trim().min(15).max(3000),
  budgetCertNumber: z.string().trim().max(80).optional().nullable(),
});

closureRouter.post('/processes/:processId/modifications', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de proceso inválido.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process || !access.canManageContract) {
      res.status(403).json({
        error: 'Solo la entidad contratante o el administrador del contrato puede registrar modificaciones.',
      });
      return;
    }

    const parsed = createModificationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de modificación inválidos.', details: parsed.error.flatten() });
      return;
    }

    const proc = access.process;
    const originalBudgetUsd = round2(Number(proc.budgetUsd || 0));

    const existingSameType = await db
      .select({ deltaAmountUsd: contractModifications.deltaAmountUsd, status: contractModifications.status })
      .from(contractModifications)
      .where(
        and(
          eq(contractModifications.processId, processId),
          eq(contractModifications.modificationType, parsed.data.modificationType),
        ),
      );

    const existingApprovedDeltaUsdSameType = existingSameType
      .filter((m) => m.status === 'APPROVED' || m.status === 'EXECUTED')
      .reduce((acc, m) => acc + Number(m.deltaAmountUsd || 0), 0);

    const evaluation = evaluateContractModification({
      processId,
      modificationNumber: parsed.data.modificationNumber,
      modificationType: parsed.data.modificationType,
      originalBudgetUsd,
      existingApprovedDeltaUsdSameType,
      deltaAmountUsd: parsed.data.deltaAmountUsd,
      deltaDays: parsed.data.deltaDays,
      justification: parsed.data.justification,
      budgetCertNumber: parsed.data.budgetCertNumber?.trim() || null,
    });

    const [created] = await db
      .insert(contractModifications)
      .values({
        processId,
        organizationId: proc.organizationId,
        modificationNumber: parsed.data.modificationNumber,
        modificationType: parsed.data.modificationType,
        legalCitation: evaluation.legalCitation,
        originalBudgetUsd: originalBudgetUsd.toFixed(2),
        deltaAmountUsd: round2(parsed.data.deltaAmountUsd).toFixed(2),
        cumulativePct: evaluation.cumulativePct.toFixed(2),
        legalCapPct: evaluation.legalCapPct.toFixed(2),
        exceedsLegalCap: evaluation.exceedsLegalCap,
        deltaDays: parsed.data.deltaDays,
        justification: parsed.data.justification,
        budgetCertNumber: parsed.data.budgetCertNumber?.trim() || null,
        guaranteeReinforcementRequired: evaluation.guaranteeReinforcementRequired,
        status: evaluation.status,
        sha256Hash: evaluation.sha256Hash,
        createdByUserId: dbUser.id,
      })
      .returning();

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      action: evaluation.exceedsLegalCap
        ? 'CONTRACT_MODIFICATION_BLOCKED_OVER_CAP'
        : 'CONTRACT_MODIFICATION_CREATED',
      entityType: 'contract_modification',
      entityId: String(created.id),
      details: {
        modificationNumber: created.modificationNumber,
        modificationType: created.modificationType,
        cumulativePct: evaluation.cumulativePct,
        legalCapPct: evaluation.legalCapPct,
        exceedsLegalCap: evaluation.exceedsLegalCap,
      },
    });

    res.status(201).json({
      modification: created,
      warning: evaluation.exceedsLegalCap
        ? `Bloqueo normativo automático: el acumulado (${evaluation.cumulativePct.toFixed(2)}%) excede el tope legal de ${evaluation.legalCapPct.toFixed(2)}% (${evaluation.legalCitation}).`
        : null,
    });
  } catch (error: unknown) {
    const pgCode = (error as { code?: string })?.code;
    if (pgCode === '23505') {
      res.status(409).json({ error: 'Ya existe una modificación con ese número en este proceso.' });
      return;
    }
    console.error('Error en POST /api/closure/processes/:processId/modifications:', error);
    res.status(500).json({ error: 'No se pudo registrar la modificación contractual.' });
  }
});

closureRouter.patch('/modifications/:modId/approve', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const modId = parsePositiveInt(req.params['modId']);
    if (!modId) {
      res.status(400).json({ error: 'Identificador de modificación inválido.' });
      return;
    }

    const [mod] = await db
      .select()
      .from(contractModifications)
      .where(eq(contractModifications.id, modId))
      .limit(1);
    if (!mod) {
      res.status(404).json({ error: 'Modificación contractual no encontrada.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, mod.processId);
    if (!access.allowed || !access.process || !access.canManageContract) {
      res.status(403).json({ error: 'No tienes permiso para aprobar esta modificación.' });
      return;
    }

    if (mod.status === 'APPROVED' || mod.status === 'EXECUTED') {
      res.status(409).json({ error: 'Esta modificación ya se encuentra aprobada.' });
      return;
    }

    // Re-verificación determinista contra el acumulado real aprobado en BD
    const existingApproved = await db
      .select({ deltaAmountUsd: contractModifications.deltaAmountUsd })
      .from(contractModifications)
      .where(
        and(
          eq(contractModifications.processId, mod.processId),
          eq(contractModifications.modificationType, mod.modificationType),
          inArray(contractModifications.status, ['APPROVED', 'EXECUTED']),
          ),
      );

    const existingSum = existingApproved.reduce((acc, r) => acc + Number(r.deltaAmountUsd || 0), 0);
    const reEval = evaluateContractModification({
      processId: mod.processId,
      modificationNumber: mod.modificationNumber,
      modificationType: mod.modificationType,
      originalBudgetUsd: Number(mod.originalBudgetUsd),
      existingApprovedDeltaUsdSameType: existingSum,
      deltaAmountUsd: Number(mod.deltaAmountUsd),
      deltaDays: mod.deltaDays,
      justification: mod.justification,
      budgetCertNumber: mod.budgetCertNumber,
    });

    if (reEval.exceedsLegalCap || mod.exceedsLegalCap) {
      await db
        .update(contractModifications)
        .set({
          status: 'REJECTED_OVER_CAP',
          exceedsLegalCap: true,
          cumulativePct: reEval.cumulativePct.toFixed(2),
          updatedAt: new Date(),
        })
        .where(eq(contractModifications.id, mod.id));

      res.status(409).json({
        error: `Aprobación bloqueada: el monto acumulado (${reEval.cumulativePct.toFixed(2)}%) supera el tope legal máximo de ${reEval.legalCapPct.toFixed(2)}% establecido en ${reEval.legalCitation}.`,
      });
      return;
    }

    const now = new Date();
    const [updated] = await db
      .update(contractModifications)
      .set({
        status: 'APPROVED',
        cumulativePct: reEval.cumulativePct.toFixed(2),
        approvedByUserId: dbUser.id,
        approvedAt: now,
        sha256Hash: reEval.sha256Hash,
        updatedAt: now,
      })
      .where(eq(contractModifications.id, mod.id))
      .returning();

    await recordAuditEvent({
      organizationId: mod.organizationId,
      processId: mod.processId,
      actorUserId: dbUser.id,
      action: 'CONTRACT_MODIFICATION_APPROVED',
      entityType: 'contract_modification',
      entityId: String(mod.id),
      details: {
        modificationNumber: mod.modificationNumber,
        cumulativePct: reEval.cumulativePct,
        legalCapPct: reEval.legalCapPct,
      },
    });

    res.json({ modification: updated });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/closure/modifications/:modId/approve:', error);
    res.status(500).json({ error: 'No se pudo aprobar la modificación contractual.' });
  }
});

closureRouter.get('/modifications/:modId/docx', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const modId = parsePositiveInt(req.params['modId']);
    if (!modId) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }

    const [mod] = await db
      .select()
      .from(contractModifications)
      .where(eq(contractModifications.id, modId))
      .limit(1);
    if (!mod) {
      res.status(404).json({ error: 'Modificación no encontrada.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, mod.processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso a este documento.' });
      return;
    }

    const proc = access.process;
    const bodyText = [
      `RESOLUCIÓN / INSTRUMENTO MODIFICATORIO CONTRACTUAL — ${mod.modificationNumber}`,
      `Proceso: ${proc.code} — ${proc.title}`,
      `Contratista: ${proc.awardedSupplierName ?? 'No registrado'} (RUC: ${proc.awardedSupplierRuc ?? 'N/D'})`,
      `Tipo de modificación: ${MODIFICATION_TYPE_LABELS[mod.modificationType]}`,
      `Base legal: ${mod.legalCitation}`,
      `Estado: ${MODIFICATION_STATUS_LABELS[mod.status]}`,
      '',
      `1. VERIFICACIÓN DE TOPE LEGAL ACUMULADO:`,
      `- Presupuesto original del contrato: USD ${Number(mod.originalBudgetUsd).toFixed(2)}`,
      `- Incremento económico de esta modificación: USD ${Number(mod.deltaAmountUsd).toFixed(2)}`,
      `- Porcentaje acumulado de este tipo: ${Number(mod.cumulativePct).toFixed(2)}% (Tope legal: ${Number(mod.legalCapPct).toFixed(2)}%)`,
      `- Variación de plazo: ${mod.deltaDays} días calendario`,
      `- Certificación presupuestaria: ${mod.budgetCertNumber ?? 'No aplica / Sin incremento económico'}`,
      `- Refuerzo de garantía de fiel cumplimiento (Art. 74 LOSNCP): ${mod.guaranteeReinforcementRequired ? 'OBLIGATORIO antes de suscripción' : 'No requerido'}`,
      '',
      `2. JUSTIFICACIÓN TÉCNICA Y JURÍDICA:`,
      mod.justification,
      '',
      `3. SELLO CRIPTOGRÁFICO DE INTEGRIDAD:`,
      `SHA-256: ${mod.sha256Hash}`,
    ].join('\n');

    const buffer = buildCleanDocxBuffer({
      title: `Modificación Contractual ${mod.modificationNumber}`,
      isoCode: `MOD-${proc.code}`,
      bodyText,
      values: {
        CODIGO_PROCESO: proc.code,
        NUMERO_MODIFICACION: mod.modificationNumber,
        SHA256: mod.sha256Hash,
      },
    });

    const filename = sanitizeFileName(`Modificacion_${proc.code}_${mod.modificationNumber}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/closure/modifications/:modId/docx:', error);
    res.status(500).json({ error: 'No se pudo generar el documento .docx de la modificación.' });
  }
});

// ============================================================================
// 4. TERMINACIÓN CONTRACTUAL (ARTS. 92-95 LOSNCP)
// ============================================================================

const createTerminationSchema = z.object({
  terminationNumber: z.string().trim().min(3).max(60),
  terminationType: z.enum([
    'CUMPLIMIENTO_OBLIGACIONES',
    'MUTUO_ACUERDO',
    'SENTENCIA_LAUDO',
    'UNILATERAL_ENTIDAD',
  ]),
  causalSummary: z.string().trim().min(15).max(3000),
  economicLiquidationSummary: z.string().trim().max(3000).default(''),
  pendingBalanceUsd: z.coerce.number().min(0).max(500_000_000).default(0),
  penaltiesAppliedUsd: z.coerce.number().min(0).max(500_000_000).default(0),
  executeGuarantees: z.boolean().default(false),
  notifySercopIncumplido: z.boolean().default(false),
  resolutionNumber: z.string().trim().max(80).optional().nullable(),
});

closureRouter.post('/processes/:processId/terminations', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de proceso inválido.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process || !access.canManageContract) {
      res.status(403).json({
        error: 'Solo la entidad contratante puede iniciar el trámite de terminación contractual.',
      });
      return;
    }

    const parsed = createTerminationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de terminación inválidos.', details: parsed.error.flatten() });
      return;
    }

    const proc = access.process;
    const now = new Date();
    const isUnilateral = parsed.data.terminationType === 'UNILATERAL_ENTIDAD';
    const priorNoticeIssuedAt = isUnilateral ? now : null;
    const priorNoticeDueAt = isUnilateral ? computeUnilateralNoticeDueAt(now) : null;
    const status = isUnilateral ? 'NOTICE_10_DAYS_ISSUED' : 'IN_LIQUIDATION';
    const legalCitation = TERMINATION_LEGAL_CITATIONS[parsed.data.terminationType];

    const sha256Hash = computeTerminationSha256({
      processId,
      terminationNumber: parsed.data.terminationNumber,
      terminationType: parsed.data.terminationType,
      causalSummary: parsed.data.causalSummary,
      priorNoticeIssuedAtIso: priorNoticeIssuedAt ? priorNoticeIssuedAt.toISOString() : null,
      priorNoticeDueAtIso: priorNoticeDueAt ? priorNoticeDueAt.toISOString() : null,
      contractorDefenseText: null,
      economicLiquidationSummary: parsed.data.economicLiquidationSummary,
      pendingBalanceUsd: parsed.data.pendingBalanceUsd,
      penaltiesAppliedUsd: parsed.data.penaltiesAppliedUsd,
      executeGuarantees: parsed.data.executeGuarantees,
      notifySercopIncumplido: parsed.data.notifySercopIncumplido,
      resolutionNumber: parsed.data.resolutionNumber?.trim() || null,
      status,
    });

    const [created] = await db
      .insert(contractTerminations)
      .values({
        processId,
        organizationId: proc.organizationId,
        terminationNumber: parsed.data.terminationNumber,
        terminationType: parsed.data.terminationType,
        legalCitation,
        causalSummary: parsed.data.causalSummary,
        priorNoticeIssuedAt,
        priorNoticeDueAt,
        economicLiquidationSummary: parsed.data.economicLiquidationSummary,
        pendingBalanceUsd: round2(parsed.data.pendingBalanceUsd).toFixed(2),
        penaltiesAppliedUsd: round2(parsed.data.penaltiesAppliedUsd).toFixed(2),
        executeGuarantees: parsed.data.executeGuarantees,
        notifySercopIncumplido: parsed.data.notifySercopIncumplido,
        resolutionNumber: parsed.data.resolutionNumber?.trim() || null,
        status,
        sha256Hash,
        issuedByUserId: dbUser.id,
      })
      .returning();

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      action: isUnilateral
        ? 'CONTRACT_TERMINATION_UNILATERAL_NOTICE_10D'
        : 'CONTRACT_TERMINATION_INITIATED',
      entityType: 'contract_termination',
      entityId: String(created.id),
      details: {
        terminationNumber: created.terminationNumber,
        terminationType: created.terminationType,
        priorNoticeDueAt: priorNoticeDueAt ? priorNoticeDueAt.toISOString() : null,
      },
    });

    res.status(201).json({ termination: created });
  } catch (error: unknown) {
    const pgCode = (error as { code?: string })?.code;
    if (pgCode === '23505') {
      res.status(409).json({ error: 'Ya existe un trámite de terminación con ese número.' });
      return;
    }
    console.error('Error en POST /api/closure/processes/:processId/terminations:', error);
    res.status(500).json({ error: 'No se pudo iniciar el trámite de terminación contractual.' });
  }
});

const resolveTerminationSchema = z.object({
  resolutionNumber: z.string().trim().min(3).max(80),
  contractorDefenseText: z.string().trim().max(3000).optional().nullable(),
  economicLiquidationSummary: z.string().trim().min(15).max(3000),
  pendingBalanceUsd: z.coerce.number().min(0).max(500_000_000).default(0),
  penaltiesAppliedUsd: z.coerce.number().min(0).max(500_000_000).default(0),
  executeGuarantees: z.boolean().default(false),
  notifySercopIncumplido: z.boolean().default(false),
  confirmNoticeElapsed: z.boolean().default(false),
});

closureRouter.patch('/terminations/:termId/resolve', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const termId = parsePositiveInt(req.params['termId']);
    if (!termId) {
      res.status(400).json({ error: 'Identificador de terminación inválido.' });
      return;
    }

    const [term] = await db
      .select()
      .from(contractTerminations)
      .where(eq(contractTerminations.id, termId))
      .limit(1);
    if (!term) {
      res.status(404).json({ error: 'Trámite de terminación no encontrado.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, term.processId);
    if (!access.allowed || !access.process || !access.canManageContract) {
      res.status(403).json({ error: 'No tienes permiso para resolver esta terminación.' });
      return;
    }

    const parsed = resolveTerminationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de resolución inválidos.', details: parsed.error.flatten() });
      return;
    }

    const now = new Date();
    const hasDefense = Boolean(parsed.data.contractorDefenseText?.trim());
    if (
      term.terminationType === 'UNILATERAL_ENTIDAD' &&
      term.priorNoticeDueAt &&
      term.priorNoticeDueAt.getTime() > now.getTime() &&
      !parsed.data.confirmNoticeElapsed &&
      !hasDefense
    ) {
      res.status(409).json({
        error: `Art. 95 LOSNCP: el término previo de 10 días hábiles vence el ${term.priorNoticeDueAt.toISOString().slice(0, 10)}. Registra el descargo del contratista o confirma el vencimiento del término antes de expedir la resolución unilateral.`,
      });
      return;
    }

    const sha256Hash = computeTerminationSha256({
      processId: term.processId,
      terminationNumber: term.terminationNumber,
      terminationType: term.terminationType,
      causalSummary: term.causalSummary,
      priorNoticeIssuedAtIso: term.priorNoticeIssuedAt ? term.priorNoticeIssuedAt.toISOString() : null,
      priorNoticeDueAtIso: term.priorNoticeDueAt ? term.priorNoticeDueAt.toISOString() : null,
      contractorDefenseText: parsed.data.contractorDefenseText?.trim() || null,
      economicLiquidationSummary: parsed.data.economicLiquidationSummary,
      pendingBalanceUsd: parsed.data.pendingBalanceUsd,
      penaltiesAppliedUsd: parsed.data.penaltiesAppliedUsd,
      executeGuarantees: parsed.data.executeGuarantees,
      notifySercopIncumplido: parsed.data.notifySercopIncumplido,
      resolutionNumber: parsed.data.resolutionNumber,
      status: 'RESOLVED',
    });

    const [updated] = await db
      .update(contractTerminations)
      .set({
        resolutionNumber: parsed.data.resolutionNumber,
        contractorDefenseText: parsed.data.contractorDefenseText?.trim() || null,
        economicLiquidationSummary: parsed.data.economicLiquidationSummary,
        pendingBalanceUsd: round2(parsed.data.pendingBalanceUsd).toFixed(2),
        penaltiesAppliedUsd: round2(parsed.data.penaltiesAppliedUsd).toFixed(2),
        executeGuarantees: parsed.data.executeGuarantees,
        notifySercopIncumplido: parsed.data.notifySercopIncumplido,
        status: 'RESOLVED',
        resolvedAt: now,
        sha256Hash,
        updatedAt: now,
      })
      .where(eq(contractTerminations.id, term.id))
      .returning();

    // Actualizar fase del proceso a CIERRE_EVALUACION cuando se resuelve la terminación
    await db
      .update(processes)
      .set({
        currentPhase: 'CIERRE_EVALUACION',
        status: 'CLOSED',
        updatedAt: now,
      })
      .where(eq(processes.id, term.processId));

    await recordAuditEvent({
      organizationId: term.organizationId,
      processId: term.processId,
      actorUserId: dbUser.id,
      action: 'CONTRACT_TERMINATION_RESOLVED',
      entityType: 'contract_termination',
      entityId: String(term.id),
      details: {
        resolutionNumber: parsed.data.resolutionNumber,
        terminationType: term.terminationType,
        executeGuarantees: parsed.data.executeGuarantees,
        notifySercopIncumplido: parsed.data.notifySercopIncumplido,
      },
    });

    res.json({ termination: updated });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/closure/terminations/:termId/resolve:', error);
    res.status(500).json({ error: 'No se pudo expedir la resolución de terminación.' });
  }
});

closureRouter.get('/terminations/:termId/docx', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const termId = parsePositiveInt(req.params['termId']);
    if (!termId) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }

    const [term] = await db
      .select()
      .from(contractTerminations)
      .where(eq(contractTerminations.id, termId))
      .limit(1);
    if (!term) {
      res.status(404).json({ error: 'Trámite de terminación no encontrado.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, term.processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso a este documento.' });
      return;
    }

    const proc = access.process;
    const bodyText = [
      `ACTA / RESOLUCIÓN DE TERMINACIÓN CONTRACTUAL — ${term.terminationNumber}`,
      `Resolución Administrativa: ${term.resolutionNumber ?? 'En trámite de liquidación'}`,
      `Proceso: ${proc.code} — ${proc.title}`,
      `Contratista: ${proc.awardedSupplierName ?? 'No registrado'} (RUC: ${proc.awardedSupplierRuc ?? 'N/D'})`,
      `Modalidad de terminación: ${TERMINATION_TYPE_LABELS[term.terminationType]}`,
      `Fundamento legal: ${term.legalCitation}`,
      `Estado: ${TERMINATION_STATUS_LABELS[term.status]}`,
      '',
      `1. CAUSAL Y ANTECEDENTES:`,
      term.causalSummary,
      '',
      ...(term.terminationType === 'UNILATERAL_ENTIDAD'
        ? [
            `2. DEBIDO PROCESO ART. 95 LOSNCP (NOTIFICACIÓN PREVIA 10 DÍAS TÉRMINO):`,
            `- Fecha de notificación previa: ${term.priorNoticeIssuedAt ? term.priorNoticeIssuedAt.toISOString().slice(0, 10) : 'N/D'}`,
            `- Vencimiento del término (10 días hábiles): ${term.priorNoticeDueAt ? term.priorNoticeDueAt.toISOString().slice(0, 10) : 'N/D'}`,
            `- Descargo / justificación del contratista: ${term.contractorDefenseText ?? 'No presentado / Pendiente'}`,
            '',
          ]
        : []),
      `3. LIQUIDACIÓN TÉCNICO-ECONÓMICA:`,
      term.economicLiquidationSummary || 'Pendiente de liquidación definitiva.',
      `- Saldo pendiente por liquidar: USD ${Number(term.pendingBalanceUsd).toFixed(2)}`,
      `- Multas aplicadas / consolidadas: USD ${Number(term.penaltiesAppliedUsd).toFixed(2)}`,
      `- Ejecución de garantías (Art. 73-74 LOSNCP): ${term.executeGuarantees ? 'SÍ — Ordenar ejecución inmediata' : 'NO'}`,
      `- Notificación al SERCOP (Registro de Contratista Incumplido): ${term.notifySercopIncumplido ? 'SÍ — Notificar dentro de término legal' : 'NO'}`,
      '',
      `4. SELLO CRIPTOGRÁFICO DE INTEGRIDAD:`,
      `SHA-256: ${term.sha256Hash}`,
    ].join('\n');

    const buffer = buildCleanDocxBuffer({
      title: `Terminación Contractual ${term.terminationNumber}`,
      isoCode: `TERM-${proc.code}`,
      bodyText,
      values: {
        CODIGO_PROCESO: proc.code,
        NUMERO_TERMINACION: term.terminationNumber,
        SHA256: term.sha256Hash,
      },
    });

    const filename = sanitizeFileName(`Terminacion_${proc.code}_${term.terminationNumber}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/closure/terminations/:termId/docx:', error);
    res.status(500).json({ error: 'No se pudo generar el documento .docx de terminación.' });
  }
});

// ============================================================================
// 5. EXPEDIENTE ELECTRÓNICO ÚNICO FOLIADO CGE (LOCGE ARTS. 40/45 · NCI 401-01)
// ============================================================================

closureRouter.post('/processes/:processId/dossier/verify-and-seal', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'Identificador de proceso inválido.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, processId);
    if (!access.allowed || !access.process || !access.canManageContract) {
      res.status(403).json({
        error: 'Solo la entidad contratante o responsable del expediente puede foliar y sellar el expediente CGE.',
      });
      return;
    }

    const proc = access.process;

    // Recolectar todas las piezas documentales y actas de las 5 fases del proceso
    const [
      linkedPacRows,
      studyRows,
      qaRows,
      bidRows,
      convRows,
      qualActRows,
      roleSubRows,
      docRows,
      guaranteeRows,
      installmentRows,
      receptionRows,
      modRows,
      termRows,
      priorExports,
    ] = await Promise.all([
      db.select().from(pacItems).where(eq(pacItems.linkedProcessId, processId)),
      db.select().from(marketStudies).where(eq(marketStudies.processId, processId)),
      db.select().from(precontractualQuestions).where(eq(precontractualQuestions.processId, processId)),
      db.select().from(precontractualBids).where(eq(precontractualBids.processId, processId)),
      db
        .select()
        .from(precontractualConvalidations)
        .where(eq(precontractualConvalidations.processId, processId)),
      db
        .select()
        .from(precontractualQualificationActs)
        .where(eq(precontractualQualificationActs.processId, processId)),
      db.select().from(processRoleSubmissions).where(eq(processRoleSubmissions.processId, processId)),
      db.select().from(processDocuments).where(eq(processDocuments.processId, processId)),
      db.select().from(contractGuarantees).where(eq(contractGuarantees.processId, processId)),
      db
        .select()
        .from(contractPaymentInstallments)
        .where(eq(contractPaymentInstallments.processId, processId)),
      db.select().from(contractReceptionActs).where(eq(contractReceptionActs.processId, processId)),
      db.select().from(contractModifications).where(eq(contractModifications.processId, processId)),
      db.select().from(contractTerminations).where(eq(contractTerminations.processId, processId)),
      db
        .select({ id: electronicDossierExports.id })
        .from(electronicDossierExports)
        .where(eq(electronicDossierExports.processId, processId)),
    ]);

    const artifacts: DossierArtifactInput[] = [];

    // Folio base de apertura del expediente
    artifacts.push({
      phase: 'PREPARATORIA',
      sourceType: 'APERTURA_EXPEDIENTE',
      documentCode: proc.code,
      title: `Apertura de expediente: ${proc.title} (USD ${Number(proc.budgetUsd).toFixed(2)})`,
      recordedAt: proc.createdAt,
      sha256Hash: crypto
        .createHash('sha256')
        .update(`${proc.id}|${proc.code}|${proc.title}|${proc.budgetUsd}`)
        .digest('hex'),
    });

    for (const p of linkedPacRows) {
      artifacts.push({
        phase: 'PREPARATORIA',
        sourceType: 'CERTIFICACION_PAC',
        documentCode: p.certificationNumber || p.pacCode,
        title: `Línea PAC ${p.pacCode} · Partida ${p.budgetLineCode} · CPC ${p.cpcCode}`,
        recordedAt: p.certifiedAt ?? p.createdAt,
        sha256Hash:
          p.certificationSha256 ||
          crypto
            .createHash('sha256')
            .update(`PAC|${p.id}|${p.pacCode}|${p.plannedBudgetUsd}`)
            .digest('hex'),
      });
    }

    for (const s of studyRows) {
      artifacts.push({
        phase: 'PREPARATORIA',
        sourceType: 'ESTUDIO_MERCADO_ART149',
        documentCode: s.studyCode,
        title: `Estudio de Mercado Art. 149: ${s.title} (USD ${Number(s.computedBudgetUsd).toFixed(2)})`,
        recordedAt: s.createdAt,
        sha256Hash: s.integritySha256,
      });
    }

    for (const q of qaRows) {
      artifacts.push({
        phase: 'PRECONTRACTUAL',
        sourceType: 'PREGUNTA_ACLARACION_ART72',
        documentCode: `QA-${String(q.questionNumber).padStart(3, '0')}`,
        title: `Aclaración #${q.questionNumber} (${q.category}) — ${q.status}`,
        recordedAt: q.answeredAt ?? q.createdAt,
        sha256Hash: q.sha256Hash,
      });
    }

    for (const b of bidRows) {
      artifacts.push({
        phase: 'PRECONTRACTUAL',
        sourceType: 'OFERTA_EVALUADA',
        documentCode: b.bidCode,
        title: `Oferta ${b.supplierName} (RUC ${b.supplierRuc}) · USD ${Number(b.economicOfferUsd).toFixed(2)} · ${b.status}`,
        recordedAt: b.evaluatedAt ?? b.submittedAt,
        sha256Hash: b.integritySha256,
      });
    }

    for (const c of convRows) {
      artifacts.push({
        phase: 'PRECONTRACTUAL',
        sourceType: 'CONVALIDACION_ART79',
        documentCode: c.convalidationNumber,
        title: `Convalidación ${c.convalidationNumber} (${c.errorClass}) — ${c.status}`,
        recordedAt: c.decidedAt ?? c.createdAt,
        sha256Hash: c.sha256Hash,
      });
    }

    for (const a of qualActRows) {
      artifacts.push({
        phase: 'PRECONTRACTUAL',
        sourceType: 'ACTA_CALIFICACION',
        documentCode: a.actNumber,
        title: `Acta de Calificación ${a.actNumber} — Recomendación: ${a.recommendation}`,
        recordedAt: a.issuedAt,
        sha256Hash: a.sha256Hash,
      });
    }

    for (const sub of roleSubRows) {
      artifacts.push({
        phase: 'GOBERNANZA_SOD',
        sourceType: 'ENTREGA_ROL_SHA256',
        documentCode: `${sub.areaCode}-V${sub.versionNumber}`,
        title: `${sub.title} (${sub.areaCode} v${sub.versionNumber})`,
        recordedAt: sub.createdAt,
        sha256Hash: sub.chainSha256,
        areaCode: sub.areaCode,
        versionNumber: sub.versionNumber,
        previousHash: sub.previousHash,
      });
    }

    for (const doc of docRows) {
      const mappedPhase =
        doc.phase === 'PREPARATORIA'
          ? 'PREPARATORIA'
          : doc.phase === 'PRECONTRACTUAL'
            ? 'PRECONTRACTUAL'
            : doc.phase === 'CONTRACTUAL'
              ? 'CONTRACTUAL'
              : 'CIERRE_CGE';
      artifacts.push({
        phase: mappedPhase,
        sourceType: `DOCUMENTO_${doc.docType}`,
        documentCode: `DOC-V${doc.version}-${doc.id}`,
        title: `${doc.fileName} (${doc.docType} v${doc.version})`,
        recordedAt: doc.createdAt,
        sha256Hash: doc.sha256Hash,
      });
    }

    for (const g of guaranteeRows) {
      artifacts.push({
        phase: 'CONTRACTUAL',
        sourceType: 'GARANTIA_ART73',
        documentCode: g.policyNumber,
        title: `Garantía ${g.guaranteeType} · ${g.issuerName} · USD ${Number(g.amountUsd).toFixed(2)}`,
        recordedAt: g.issuedAt,
        sha256Hash: crypto
          .createHash('sha256')
          .update(`GAR|${g.id}|${g.policyNumber}|${g.amountUsd}|${g.expiresAt.toISOString()}`)
          .digest('hex'),
      });
    }

    for (const inst of installmentRows) {
      artifacts.push({
        phase: 'CONTRACTUAL',
        sourceType: 'PLANILLA_PAGO_DE461',
        documentCode: `PLANILLA-${String(inst.installmentNumber).padStart(2, '0')}`,
        title: `Planilla #${inst.installmentNumber}: ${inst.title} · Neto USD ${Number(inst.netAmountUsd).toFixed(2)} · ${inst.status}`,
        recordedAt: inst.paidAt ?? inst.createdAt,
        sha256Hash: inst.integritySha256,
      });
    }

    for (const act of receptionRows) {
      artifacts.push({
        phase: 'CONTRACTUAL',
        sourceType: 'ACTA_RECEPCION_NCI401',
        documentCode: act.actNumber,
        title: `Acta de Recepción ${act.actType} ${act.actNumber} (SoD NCI 401-01: ${act.sodVerifiedNci401 ? 'VERIFICADO' : 'PENDIENTE'})`,
        recordedAt: act.signedAt,
        sha256Hash: act.sha256Hash,
      });
    }

    for (const mod of modRows) {
      artifacts.push({
        phase: 'CIERRE_CGE',
        sourceType: 'MODIFICACION_ART85_89',
        documentCode: mod.modificationNumber,
        title: `Modificación ${mod.modificationType} ${mod.modificationNumber} (${Number(mod.cumulativePct).toFixed(2)}% / ${mod.status})`,
        recordedAt: mod.approvedAt ?? mod.createdAt,
        sha256Hash: mod.sha256Hash,
      });
    }

    for (const term of termRows) {
      artifacts.push({
        phase: 'CIERRE_CGE',
        sourceType: 'TERMINACION_ART92_95',
        documentCode: term.terminationNumber,
        title: `Terminación ${term.terminationType} ${term.terminationNumber} (${term.status})`,
        recordedAt: term.resolvedAt ?? term.createdAt,
        sha256Hash: term.sha256Hash,
      });
    }

    const built = buildFoliatedDossierManifest(artifacts);
    const nextVersion = priorExports.length + 1;
    const folioCode = `CGE-${proc.code}-V${String(nextVersion).padStart(2, '0')}`;

    const [saved] = await db
      .insert(electronicDossierExports)
      .values({
        processId,
        organizationId: proc.organizationId,
        folioCode,
        totalFolios: built.totalFolios,
        verifiedHashesCount: built.verifiedHashesCount,
        brokenChainCount: built.brokenChainCount,
        integrityStatus: built.integrityStatus,
        manifestJson: built.items,
        rootMerkleSha256: built.rootMerkleSha256,
        exportedByUserId: dbUser.id,
      })
      .returning();

    await recordAuditEvent({
      organizationId: proc.organizationId,
      processId,
      actorUserId: dbUser.id,
      action: 'CGE_DOSSIER_VERIFIED_AND_SEALED',
      entityType: 'electronic_dossier_export',
      entityId: String(saved.id),
      details: {
        folioCode: saved.folioCode,
        totalFolios: saved.totalFolios,
        verifiedHashesCount: saved.verifiedHashesCount,
        brokenChainCount: saved.brokenChainCount,
        integrityStatus: saved.integrityStatus,
        rootMerkleSha256: saved.rootMerkleSha256,
      },
    });

    res.status(201).json({
      dossierExport: {
        id: saved.id,
        processId: saved.processId,
        folioCode: saved.folioCode,
        totalFolios: saved.totalFolios,
        verifiedHashesCount: saved.verifiedHashesCount,
        brokenChainCount: saved.brokenChainCount,
        integrityStatus: saved.integrityStatus,
        manifest: saved.manifestJson,
        rootMerkleSha256: saved.rootMerkleSha256,
        exportedByName: dbUser.fullName || dbUser.email,
        createdAt: saved.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/closure/processes/:processId/dossier/verify-and-seal:', error);
    res.status(500).json({ error: 'No se pudo foliar y sellar el expediente electrónico CGE.' });
  }
});

closureRouter.get('/dossier-exports/:exportId/docx', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const exportId = parsePositiveInt(req.params['exportId']);
    if (!exportId) {
      res.status(400).json({ error: 'Identificador de expediente inválido.' });
      return;
    }

    const [exp] = await db
      .select()
      .from(electronicDossierExports)
      .where(eq(electronicDossierExports.id, exportId))
      .limit(1);
    if (!exp) {
      res.status(404).json({ error: 'Expediente foliado CGE no encontrado.' });
      return;
    }

    const access = await resolveClosureProcessAccess(dbUser.id, exp.processId);
    if (!access.allowed || !access.process) {
      res.status(403).json({ error: 'No tienes acceso a este expediente foliado.' });
      return;
    }

    const proc = access.process;
    const manifestLines = (exp.manifestJson ?? []).map(
      (item) =>
        `Folio ${String(item.folioNumber).padStart(3, '0')} | ${DOSSIER_PHASE_LABELS[item.phase]} | ${item.documentCode} | ${item.title} | ${item.recordedAt.slice(0, 10)} | SHA-256: ${item.sha256Hash} | ${item.chainVerified ? 'ÍNTEGRO' : 'ALERTA: ' + item.verificationNote}`,
    );

    const bodyText = [
      `ÍNDICE OFICIAL DEL EXPEDIENTE ELECTRÓNICO ÚNICO FOLIADO CGE`,
      `Base legal: LOCGE Arts. 40 y 45 · Norma de Control Interno NCI 401-01 · LOSNCP`,
      `Código de foliación: ${exp.folioCode}`,
      `Proceso: ${proc.code} — ${proc.title}`,
      `Presupuesto referencial / contrato: USD ${Number(proc.budgetUsd).toFixed(2)}`,
      `Contratista adjudicado: ${proc.awardedSupplierName ?? 'En proceso'} (RUC: ${proc.awardedSupplierRuc ?? 'N/D'})`,
      `Fecha de sellado: ${exp.createdAt.toISOString()}`,
      '',
      `RESUMEN DE VERIFICACIÓN CRIPTOGRÁFICA:`,
      `- Total de folios numerados: ${exp.totalFolios}`,
      `- Folios con sello SHA-256 verificado: ${exp.verifiedHashesCount}`,
      `- Rupturas de cadena detectadas: ${exp.brokenChainCount}`,
      `- Dictamen de integridad: ${DOSSIER_INTEGRITY_LABELS[exp.integrityStatus]}`,
      `- Raíz Merkle SHA-256 del expediente completo: ${exp.rootMerkleSha256}`,
      '',
      `DETALLE CRONOLÓGICO FOLIADO (FOLIO 001 A FOLIO ${String(exp.totalFolios).padStart(3, '0')}):`,
      ...manifestLines,
    ].join('\n');

    const buffer = buildCleanDocxBuffer({
      title: `Índice Foliado CGE ${exp.folioCode}`,
      isoCode: exp.folioCode,
      bodyText,
      values: {
        CODIGO_PROCESO: proc.code,
        FOLIO_CGE: exp.folioCode,
        MERKLE_ROOT_SHA256: exp.rootMerkleSha256,
      },
    });

    const filename = sanitizeFileName(`Expediente_Foliado_CGE_${exp.folioCode}`, '.docx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/closure/dossier-exports/:exportId/docx:', error);
    res.status(500).json({ error: 'No se pudo exportar el Índice Foliado CGE en formato .docx.' });
  }
});