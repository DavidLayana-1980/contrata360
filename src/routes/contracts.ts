import { Router } from 'express';
import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  contractGuarantees,
  contractPaymentInstallments,
  contractReceptionActs,
  guaranteeStatusEnum,
  guaranteeTypeEnum,
  organizationMemberships,
  organizations,
  processParticipants,
  processes,
  receptionActTypeEnum,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  evaluateEntitlementGuard,
  getUserOrganizationsAndClients,
  recordAuditEvent,
} from '../services/entitlements.ts';
import {
  buildContractSummary,
  calculateInstallmentFinancials,
  computeEffectiveGuaranteeStatus,
  computeInstallmentIntegrityHash,
  evaluateReceptionActSod,
  listSignerCandidatesForProcess,
} from '../services/contract-execution.ts';
import { PROCEDURE_LABELS, type RecommendedProcedure } from '../services/normative-engine.ts';
import { buildCleanDocxBuffer } from '../services/template-antivirus.ts';
import {
  GUARANTEE_TYPE_LABELS,
  RECEPTION_ACT_TYPE_LABELS,
  type GuaranteeStatus,
} from '../types/contracts.ts';

export const contractsRouter = Router();

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeDocxName(name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
  return safe.endsWith('.docx') ? safe : `${safe}.docx`;
}

async function authorizeBilateralContractAccess(
  processId: number,
  dbUserId: number,
): Promise<{
  proc: typeof processes.$inferSelect | null;
  allowed: boolean;
  accessRole: 'ENTITY_OR_OWNER' | 'SUPPLIER_CONTRACTOR';
}> {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return { proc: null, allowed: false, accessRole: 'ENTITY_OR_OWNER' };

  // 1. Acceso por Entidad Contratante
  if (proc.organizationId) {
    const orgAccess = await assertUserCanAccessOrg(dbUserId, proc.organizationId);
    if (orgAccess.allowed) {
      return { proc, allowed: true, accessRole: 'ENTITY_OR_OWNER' };
    }
  }

  // 2. Acceso por propietario individual o participante asignado
  if (proc.ownerUserId === dbUserId) {
    return { proc, allowed: true, accessRole: 'ENTITY_OR_OWNER' };
  }

  const [participant] = await db
    .select({ id: processParticipants.id })
    .from(processParticipants)
    .where(and(eq(processParticipants.processId, processId), eq(processParticipants.userId, dbUserId)))
    .limit(1);
  if (participant) {
    return { proc, allowed: true, accessRole: 'ENTITY_OR_OWNER' };
  }

  // 3. Acceso bilateral de Proveedor / Contratista adjudicado (coincidencia exacta por RUC)
  if (proc.awardedSupplierRuc) {
    const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUserId);
    const userSupplierRucs = new Set<string>([
      ...memberships.filter((m) => m.type === 'SUPPLIER').map((m) => m.ruc),
      ...clientRucs.map((c) => c.ruc),
    ]);
    if (userSupplierRucs.has(proc.awardedSupplierRuc)) {
      return { proc, allowed: true, accessRole: 'SUPPLIER_CONTRACTOR' };
    }
  }

  return { proc, allowed: false, accessRole: 'ENTITY_OR_OWNER' };
}

// ============================================================================
// 1. LISTAR EXPEDIENTES DISPONIBLES PARA EJECUCIÓN CONTRACTUAL BILATERAL
// ============================================================================

contractsRouter.get('/processes', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
    }

    let orgRecord: typeof organizations.$inferSelect | null = null;
    if (orgId) {
      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      orgRecord = org ?? null;
    }

    let rows: Array<typeof processes.$inferSelect> = [];
    if (orgRecord && orgRecord.type === 'ENTITY') {
      rows = await db
        .select()
        .from(processes)
        .where(eq(processes.organizationId, orgRecord.id))
        .orderBy(desc(processes.updatedAt))
        .limit(50);
    } else if (orgRecord && orgRecord.type === 'SUPPLIER') {
      // Bilateralidad: el proveedor ve únicamente contratos adjudicados a su RUC
      rows = await db
        .select()
        .from(processes)
        .where(eq(processes.awardedSupplierRuc, orgRecord.ruc))
        .orderBy(desc(processes.updatedAt))
        .limit(50);
    } else {
      const partRows = await db
        .select({ processId: processParticipants.processId })
        .from(processParticipants)
        .where(eq(processParticipants.userId, dbUser.id));
      const partIds = partRows.map((p) => p.processId);

      rows = await db
        .select()
        .from(processes)
        .where(
          partIds.length > 0
            ? or(eq(processes.ownerUserId, dbUser.id), inArray(processes.id, partIds))
            : eq(processes.ownerUserId, dbUser.id),
        )
        .orderBy(desc(processes.updatedAt))
        .limit(50);
    }

    res.json({
      processes: rows.map((p) => ({
        id: p.id,
        code: p.code,
        soceCode: p.soceCode,
        title: p.title,
        procedureLabel: PROCEDURE_LABELS[p.procedureType as RecommendedProcedure] || p.procedureType,
        cpcCode: p.cpcCode,
        budgetUsd: Number(p.budgetUsd),
        status: p.status,
        currentPhase: p.currentPhase,
        awardedSupplierName: p.awardedSupplierName,
        awardedSupplierRuc: p.awardedSupplierRuc,
        requiresSercop04Retention: p.requiresSercop04Retention,
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/contracts/processes:', error);
    res.status(500).json({ error: 'No se pudieron listar los contratos disponibles.' });
  }
});

// ============================================================================
// 2. RESUMEN INTEGRAL DE EJECUCIÓN CONTRACTUAL DE UN PROCESO
// ============================================================================

contractsRouter.get('/:processId/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
    if (!authz.proc) {
      res.status(404).json({ error: 'Expediente no encontrado.' });
      return;
    }
    if (!authz.allowed) {
      res.status(403).json({ error: 'No tienes permiso para consultar la ejecución de este contrato.' });
      return;
    }

    const proc = authz.proc;
    const [guarantees, installments, acts, signerCandidates] = await Promise.all([
      db
        .select()
        .from(contractGuarantees)
        .where(eq(contractGuarantees.processId, proc.id))
        .orderBy(asc(contractGuarantees.expiresAt)),
      db
        .select()
        .from(contractPaymentInstallments)
        .where(eq(contractPaymentInstallments.processId, proc.id))
        .orderBy(asc(contractPaymentInstallments.installmentNumber)),
      db
        .select()
        .from(contractReceptionActs)
        .where(eq(contractReceptionActs.processId, proc.id))
        .orderBy(desc(contractReceptionActs.signedAt)),
      listSignerCandidatesForProcess(proc.id),
    ]);

    // Enriquecer nombres de firmantes de actas
    const signerIds = Array.from(
      new Set(
        acts.flatMap((a) =>
          [a.contractAdminUserId, a.nonInterveningTechUserId, a.warehouseUserId].filter(
            (x): x is number => typeof x === 'number',
          ),
        ),
      ),
    );
    const signerRows =
      signerIds.length > 0
        ? await db
            .select({ id: users.id, fullName: users.fullName, email: users.email })
            .from(users)
            .where(inArray(users.id, signerIds))
        : [];
    const userLabelMap = new Map(signerRows.map((u) => [u.id, u.fullName || u.email]));

    // También incluir miembros activos de la organización como candidatos para Técnico No Interviniente / Guardalmacén
    const orgMemberCandidates = proc.organizationId
      ? await db
          .select({
            userId: users.id,
            fullName: users.fullName,
            email: users.email,
            areaCode: organizationMemberships.areaCode,
            processRole: organizationMemberships.jobTitle,
          })
          .from(organizationMemberships)
          .innerJoin(users, eq(organizationMemberships.userId, users.id))
          .where(
            and(
              eq(organizationMemberships.organizationId, proc.organizationId),
              eq(organizationMemberships.isActive, true),
            ),
          )
      : [];

    const mergedSignersMap = new Map<
      number,
      { userId: number; fullName: string; email: string; areaCode: string; processRole: string }
    >();
    for (const s of signerCandidates) {
      mergedSignersMap.set(s.userId, s);
    }
    for (const m of orgMemberCandidates) {
      if (!mergedSignersMap.has(m.userId)) {
        mergedSignersMap.set(m.userId, {
          userId: m.userId,
          fullName: m.fullName || m.email,
          email: m.email,
          areaCode: m.areaCode,
          processRole: m.processRole || 'Servidor de la entidad',
        });
      }
    }

    const summary = buildContractSummary({
      contractBudgetUsd: Number(proc.budgetUsd),
      requiresSercop04Retention: proc.requiresSercop04Retention,
      guarantees: guarantees.map((g) => ({
        status: g.status as GuaranteeStatus,
        expiresAt: g.expiresAt,
        renewalAlertDays: g.renewalAlertDays,
      })),
      installments,
      receptionActs: acts,
    });

    res.json({
      process: {
        id: proc.id,
        code: proc.code,
        soceCode: proc.soceCode,
        title: proc.title,
        procedureLabel:
          PROCEDURE_LABELS[proc.procedureType as RecommendedProcedure] || proc.procedureType,
        cpcCode: proc.cpcCode,
        budgetUsd: Number(proc.budgetUsd),
        status: proc.status,
        currentPhase: proc.currentPhase,
        awardedSupplierName: proc.awardedSupplierName,
        awardedSupplierRuc: proc.awardedSupplierRuc,
        requiresSercop04Retention: proc.requiresSercop04Retention,
      },
      accessRole: authz.accessRole,
      summary,
      guarantees: guarantees.map((g) => {
        const eff = computeEffectiveGuaranteeStatus(
          g.status as GuaranteeStatus,
          g.expiresAt,
          g.renewalAlertDays,
        );
        return {
          id: g.id,
          processId: g.processId,
          guaranteeType: g.guaranteeType,
          policyNumber: g.policyNumber,
          issuerName: g.issuerName,
          amountUsd: Number(g.amountUsd),
          coveragePct: Number(g.coveragePct),
          issuedAt: g.issuedAt.toISOString(),
          expiresAt: g.expiresAt.toISOString(),
          status: g.status,
          effectiveStatus: eff.effectiveStatus,
          daysUntilExpiry: eff.daysUntilExpiry,
          renewalAlertDays: g.renewalAlertDays,
          custodyNotes: g.custodyNotes,
          releasedAt: g.releasedAt ? g.releasedAt.toISOString() : null,
          createdAt: g.createdAt.toISOString(),
        };
      }),
      installments: installments.map((i) => ({
        id: i.id,
        processId: i.processId,
        installmentNumber: i.installmentNumber,
        title: i.title,
        deliverableSummary: i.deliverableSummary,
        dueDate: i.dueDate.toISOString(),
        deliveredAt: i.deliveredAt ? i.deliveredAt.toISOString() : null,
        delayDays: i.delayDays,
        netAmountUsd: Number(i.netAmountUsd),
        ivaRatePct: Number(i.ivaRatePct),
        ivaAmountUsd: Number(i.ivaAmountUsd),
        dailyPenaltyPerMil: Number(i.dailyPenaltyPerMil),
        penaltyAmountUsd: Number(i.penaltyAmountUsd),
        sercop04RetentionUsd: Number(i.sercop04RetentionUsd),
        advanceAmortizationUsd: Number(i.advanceAmortizationUsd),
        payableTotalUsd: Number(i.payableTotalUsd),
        supplierInvoiceNumber: i.supplierInvoiceNumber,
        bceCurReference: i.bceCurReference,
        status: i.status,
        observationNote: i.observationNote,
        paidAt: i.paidAt ? i.paidAt.toISOString() : null,
        integritySha256: i.integritySha256,
        createdAt: i.createdAt.toISOString(),
      })),
      receptionActs: acts.map((a) => ({
        id: a.id,
        processId: a.processId,
        actType: a.actType,
        actNumber: a.actNumber,
        signedAt: a.signedAt.toISOString(),
        contractAdminUserId: a.contractAdminUserId,
        contractAdminName: userLabelMap.get(a.contractAdminUserId) || `Usuario #${a.contractAdminUserId}`,
        nonInterveningTechUserId: a.nonInterveningTechUserId,
        nonInterveningTechName: a.nonInterveningTechUserId
          ? userLabelMap.get(a.nonInterveningTechUserId) || `Usuario #${a.nonInterveningTechUserId}`
          : null,
        warehouseUserId: a.warehouseUserId,
        warehouseName: a.warehouseUserId
          ? userLabelMap.get(a.warehouseUserId) || `Usuario #${a.warehouseUserId}`
          : null,
        sodVerifiedNci401: a.sodVerifiedNci401,
        sodVerificationNote: a.sodVerificationNote,
        technicalConformitySummary: a.technicalConformitySummary,
        economicLiquidationJson: a.economicLiquidationJson,
        sha256Hash: a.sha256Hash,
        createdAt: a.createdAt.toISOString(),
      })),
      availableSigners: Array.from(mergedSignersMap.values()),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/contracts/:processId/overview:', error);
    res.status(500).json({ error: 'No se pudo cargar el tablero de ejecución contractual.' });
  }
});

// ============================================================================
// 3. GARANTÍAS CONTRACTUALES (LOSNCP ARTS. 73–76)
// ============================================================================

const createGuaranteeSchema = z.object({
  guaranteeType: z.enum(guaranteeTypeEnum.enumValues),
  policyNumber: z.string().trim().min(3).max(80),
  issuerName: z.string().trim().min(3).max(160),
  amountUsd: z.number().positive().max(1_000_000_000),
  coveragePct: z.number().min(0.1).max(100).default(5),
  issuedAt: z.string().min(8),
  expiresAt: z.string().min(8),
  renewalAlertDays: z.number().int().min(5).max(90).default(15),
  custodyNotes: z.string().trim().max(500).default(''),
});

contractsRouter.post('/:processId/guarantees', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
    if (!authz.proc || !authz.allowed) {
      res.status(403).json({ error: 'No tienes permiso para registrar garantías en este contrato.' });
      return;
    }

    const parsed = createGuaranteeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de la garantía contractual.',
      });
      return;
    }

    const input = parsed.data;
    const issuedDate = new Date(input.issuedAt);
    const expiresDate = new Date(input.expiresAt);
    if (Number.isNaN(issuedDate.getTime()) || Number.isNaN(expiresDate.getTime())) {
      res.status(400).json({ error: 'Las fechas de emisión y vencimiento no son válidas.' });
      return;
    }
    if (expiresDate <= issuedDate) {
      res.status(400).json({ error: 'La fecha de vencimiento debe ser posterior a la fecha de emisión.' });
      return;
    }

    const eff = computeEffectiveGuaranteeStatus('ACTIVE', expiresDate, input.renewalAlertDays);

    const [created] = await db
      .insert(contractGuarantees)
      .values({
        processId: authz.proc.id,
        organizationId: authz.proc.organizationId,
        guaranteeType: input.guaranteeType,
        policyNumber: input.policyNumber,
        issuerName: input.issuerName,
        amountUsd: input.amountUsd.toFixed(2),
        coveragePct: input.coveragePct.toFixed(2),
        issuedAt: issuedDate,
        expiresAt: expiresDate,
        status: eff.effectiveStatus,
        renewalAlertDays: input.renewalAlertDays,
        custodyNotes: input.custodyNotes,
        recordedByUserId: dbUser.id,
      })
      .returning();

    await recordAuditEvent({
      organizationId: authz.proc.organizationId,
      processId: authz.proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: 'ADMINISTRADOR_CONTRATO',
      action: 'CONTRACT_GUARANTEE_REGISTERED',
      entityType: 'contract_guarantee',
      entityId: String(created.id),
      details: {
        guaranteeType: created.guaranteeType,
        policyNumber: created.policyNumber,
        issuerName: created.issuerName,
        amountUsd: input.amountUsd,
        expiresAt: expiresDate.toISOString(),
      },
    });

    res.status(201).json({ guarantee: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/contracts/:processId/guarantees:', error);
    res.status(500).json({ error: 'No se pudo registrar la garantía contractual.' });
  }
});

const updateGuaranteeStatusSchema = z.object({
  status: z.enum(guaranteeStatusEnum.enumValues),
  custodyNotes: z.string().trim().max(500).optional(),
});

contractsRouter.patch(
  '/:processId/guarantees/:guaranteeId/status',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      const guaranteeId = parsePositiveInt(req.params['guaranteeId']);
      if (!processId || !guaranteeId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
      const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
      if (!authz.proc || !authz.allowed || authz.accessRole !== 'ENTITY_OR_OWNER') {
        res.status(403).json({
          error: 'Solo el Administrador o la Entidad Contratante puede liberar o ejecutar garantías.',
        });
        return;
      }

      const parsed = updateGuaranteeStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Estado de garantía inválido.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(contractGuarantees)
        .where(
          and(
            eq(contractGuarantees.id, guaranteeId),
            eq(contractGuarantees.processId, authz.proc.id),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Garantía contractual no encontrada.' });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(contractGuarantees)
        .set({
          status: parsed.data.status,
          custodyNotes: parsed.data.custodyNotes ?? existing.custodyNotes,
          releasedAt: parsed.data.status === 'RELEASED' ? now : existing.releasedAt,
          updatedAt: now,
        })
        .where(eq(contractGuarantees.id, guaranteeId))
        .returning();

      await recordAuditEvent({
        organizationId: authz.proc.organizationId,
        processId: authz.proc.id,
        actorUserId: dbUser.id,
        actorAreaCode: 'CONTABILIDAD_TESORERIA',
        action: 'CONTRACT_GUARANTEE_STATUS_UPDATED',
        entityType: 'contract_guarantee',
        entityId: String(guaranteeId),
        details: {
          previousStatus: existing.status,
          nextStatus: updated.status,
          policyNumber: existing.policyNumber,
        },
      });

      res.json({ guarantee: updated });
    } catch (error: unknown) {
      console.error('Error en PATCH /api/contracts/:processId/guarantees/:guaranteeId/status:', error);
      res.status(500).json({ error: 'No se pudo actualizar el estado de la garantía.' });
    }
  },
);

// ============================================================================
// 4. PLANILLAS DE PAGO, MULTAS ART. 71 LOSNCP Y RETENCIÓN 0,4% DE 461
// ============================================================================

const createInstallmentSchema = z.object({
  title: z.string().trim().min(4).max(180),
  deliverableSummary: z.string().trim().max(1000).default(''),
  dueDate: z.string().min(8),
  deliveredAt: z.string().nullable().optional(),
  netAmountUsd: z.number().positive().max(1_000_000_000),
  ivaRatePct: z.number().min(0).max(25).default(15),
  dailyPenaltyPerMil: z.number().min(1).max(20).default(1),
  advanceAmortizationUsd: z.number().min(0).max(1_000_000_000).default(0),
  supplierInvoiceNumber: z.string().trim().max(40).nullable().optional(),
});
contractsRouter.post('/:processId/installments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
    if (!authz.proc || !authz.allowed) {
      res.status(403).json({ error: 'No tienes permiso para registrar planillas en este contrato.' });
      return;
    }

    // Guardia de módulo Administrador de Contrato cuando la entidad opera bajo plan medido
    if (authz.accessRole === 'ENTITY_OR_OWNER') {
      const guard = await evaluateEntitlementGuard({
        userId: dbUser.id,
        activeOrgId: authz.proc.organizationId,
        featureKey: 'mod.admin_contrato',
        featureLabel: 'Módulo Administrador de Contrato',
      });
      if (!guard.allowed) {
        res.status(guard.httpStatus).json({ error: guard.message, code: guard.code });
        return;
      }
    }

    const parsed = createInstallmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos de la planilla de pago.',
      });
      return;
    }

    const input = parsed.data;
    const dueDate = new Date(input.dueDate);
    const deliveredAt = input.deliveredAt ? new Date(input.deliveredAt) : null;
    if (
      Number.isNaN(dueDate.getTime()) ||
      (deliveredAt && Number.isNaN(deliveredAt.getTime()))
    ) {
      res.status(400).json({ error: 'Fechas de entrega inválidas.' });
      return;
    }

    const calc = calculateInstallmentFinancials({
      contractBudgetUsd: Number(authz.proc.budgetUsd),
      requiresSercop04Retention: authz.proc.requiresSercop04Retention,
      netAmountUsd: input.netAmountUsd,
      ivaRatePct: input.ivaRatePct,
      dueDate,
      deliveredAt,
      dailyPenaltyPerMil: input.dailyPenaltyPerMil,
      advanceAmortizationUsd: input.advanceAmortizationUsd,
    });

    const [latest] = await db
      .select({ installmentNumber: contractPaymentInstallments.installmentNumber })
      .from(contractPaymentInstallments)
      .where(eq(contractPaymentInstallments.processId, authz.proc.id))
      .orderBy(desc(contractPaymentInstallments.installmentNumber))
      .limit(1);

    const nextNumber = (latest?.installmentNumber ?? 0) + 1;
    const netStr = calc.netAmountUsd.toFixed(2);
    const ivaStr = calc.ivaAmountUsd.toFixed(2);
    const penStr = calc.penaltyAmountUsd.toFixed(2);
    const retStr = calc.sercop04RetentionUsd.toFixed(2);
    const advStr = calc.advanceAmortizationUsd.toFixed(2);
    const payStr = calc.payableTotalUsd.toFixed(2);

    const integritySha256 = computeInstallmentIntegrityHash({
      processId: authz.proc.id,
      installmentNumber: nextNumber,
      netAmountUsd: netStr,
      ivaAmountUsd: ivaStr,
      penaltyAmountUsd: penStr,
      sercop04RetentionUsd: retStr,
      advanceAmortizationUsd: advStr,
      payableTotalUsd: payStr,
    });

    const [created] = await db
      .insert(contractPaymentInstallments)
      .values({
        processId: authz.proc.id,
        organizationId: authz.proc.organizationId,
        installmentNumber: nextNumber,
        title: input.title,
        deliverableSummary: input.deliverableSummary,
        dueDate,
        deliveredAt,
        delayDays: calc.delayDays,
        netAmountUsd: netStr,
        ivaRatePct: calc.ivaRatePct.toFixed(2),
        ivaAmountUsd: ivaStr,
        dailyPenaltyPerMil: calc.dailyPenaltyPerMil.toFixed(2),
        penaltyAmountUsd: penStr,
        sercop04RetentionUsd: retStr,
        advanceAmortizationUsd: advStr,
        payableTotalUsd: payStr,
        supplierInvoiceNumber: input.supplierInvoiceNumber || null,
        status: 'SUBMITTED',
        submittedByUserId: dbUser.id,
        integritySha256,
      })
      .returning();

    await recordAuditEvent({
      organizationId: authz.proc.organizationId,
      processId: authz.proc.id,
      actorUserId: dbUser.id,
      actorAreaCode:
        authz.accessRole === 'SUPPLIER_CONTRACTOR' ? 'PROVEEDOR_FINANCIERO' : 'ADMINISTRADOR_CONTRATO',
      action: 'CONTRACT_INSTALLMENT_SUBMITTED',
      entityType: 'contract_payment_installment',
      entityId: String(created.id),
      details: {
        installmentNumber: nextNumber,
        netAmountUsd: calc.netAmountUsd,
        delayDays: calc.delayDays,
        penaltyAmountUsd: calc.penaltyAmountUsd,
        sercop04RetentionUsd: calc.sercop04RetentionUsd,
        payableTotalUsd: calc.payableTotalUsd,
        integritySha256,
      },
    });

    res.status(201).json({ installment: created, calculation: calc });
  } catch (error: unknown) {
    console.error('Error en POST /api/contracts/:processId/installments:', error);
    res.status(500).json({ error: 'No se pudo registrar la planilla de pago.' });
  }
});

const transitionInstallmentSchema = z.object({
  nextStatus: z.enum(['TECH_APPROVED', 'ADMIN_APPROVED', 'PAID', 'OBSERVED']),
  bceCurReference: z.string().trim().max(80).nullable().optional(),
  observationNote: z.string().trim().max(600).nullable().optional(),
});

contractsRouter.patch(
  '/:processId/installments/:installmentId/transition',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      const installmentId = parsePositiveInt(req.params['installmentId']);
      if (!processId || !installmentId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
      const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
      if (!authz.proc || !authz.allowed || authz.accessRole !== 'ENTITY_OR_OWNER') {
        res.status(403).json({
          error: 'Solo la Entidad Contratante o el Administrador puede aprobar, observar o liquidar planillas.',
        });
        return;
      }

      const parsed = transitionInstallmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Transición de planilla inválida.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(contractPaymentInstallments)
        .where(
          and(
            eq(contractPaymentInstallments.id, installmentId),
            eq(contractPaymentInstallments.processId, authz.proc.id),
          ),
        )
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Planilla no encontrada.' });
        return;
      }

      const { nextStatus, bceCurReference, observationNote } = parsed.data;
      if (nextStatus === 'PAID' && (!bceCurReference || bceCurReference.trim().length < 4)) {
        res.status(400).json({
          error: 'Para registrar el pago de la planilla debes ingresar la referencia CUR / transferencia BCE.',
        });
        return;
      }
      if (nextStatus === 'OBSERVED' && (!observationNote || observationNote.trim().length < 6)) {
        res.status(400).json({
          error: 'Indica el motivo técnico o normativo de la observación a la planilla.',
        });
        return;
      }

      const now = new Date();
      const [updated] = await db
        .update(contractPaymentInstallments)
        .set({
          status: nextStatus,
          bceCurReference: bceCurReference ? bceCurReference.trim() : existing.bceCurReference,
          observationNote: observationNote ? observationNote.trim() : existing.observationNote,
          approvedByTechUserId:
            nextStatus === 'TECH_APPROVED' ? dbUser.id : existing.approvedByTechUserId,
          approvedByAdminUserId:
            nextStatus === 'ADMIN_APPROVED' ? dbUser.id : existing.approvedByAdminUserId,
          paidAt: nextStatus === 'PAID' ? now : existing.paidAt,
          updatedAt: now,
        })
        .where(eq(contractPaymentInstallments.id, installmentId))
        .returning();

      await recordAuditEvent({
        organizationId: authz.proc.organizationId,
        processId: authz.proc.id,
        actorUserId: dbUser.id,
        actorAreaCode:
          nextStatus === 'PAID'
            ? 'CONTABILIDAD_TESORERIA'
            : nextStatus === 'TECH_APPROVED'
              ? 'FISCALIZADOR'
              : 'ADMINISTRADOR_CONTRATO',
        action: `CONTRACT_INSTALLMENT_${nextStatus}`,
        entityType: 'contract_payment_installment',
        entityId: String(installmentId),
        details: {
          installmentNumber: existing.installmentNumber,
          previousStatus: existing.status,
          nextStatus,
          bceCurReference: updated.bceCurReference,
          payableTotalUsd: Number(updated.payableTotalUsd),
        },
      });

      res.json({ installment: updated });
    } catch (error: unknown) {
      console.error('Error en PATCH /api/contracts/:processId/installments/:installmentId/transition:', error);
      res.status(500).json({ error: 'No se pudo actualizar el estado de la planilla.' });
    }
  },
);

// ============================================================================
// 5. ACTAS DE ENTREGA-RECEPCIÓN CON CONTROL SoD NCI 401-01 Y EXPORTACIÓN .DOCX
// ============================================================================

const createReceptionActSchema = z.object({
  actType: z.enum(receptionActTypeEnum.enumValues),
  actNumber: z.string().trim().min(3).max(80),
  signedAt: z.string().min(8),
  contractAdminUserId: z.number().int().positive(),
  nonInterveningTechUserId: z.number().int().positive().nullable(),
  warehouseUserId: z.number().int().positive().nullable().optional(),
  technicalConformitySummary: z.string().trim().min(15).max(3000),
});

contractsRouter.post('/:processId/reception-acts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
    if (!authz.proc || !authz.allowed || authz.accessRole !== 'ENTITY_OR_OWNER') {
      res.status(403).json({
        error: 'Solo la Entidad Contratante o el Administrador puede emitir Actas de Entrega-Recepción.',
      });
      return;
    }

    const parsed = createReceptionActSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Completa todos los campos del Acta de Recepción.',
      });
      return;
    }

    const input = parsed.data;
    const signedAt = new Date(input.signedAt);
    if (Number.isNaN(signedAt.getTime())) {
      res.status(400).json({ error: 'Fecha de suscripción inválida.' });
      return;
    }

    // Validación estricta SoD NCI 401-01 en servidor
    const sodCheck = evaluateReceptionActSod({
      contractAdminUserId: input.contractAdminUserId,
      nonInterveningTechUserId: input.nonInterveningTechUserId,
      warehouseUserId: input.warehouseUserId ?? null,
    });
    if (!sodCheck.valid) {
      await recordAuditEvent({
        organizationId: authz.proc.organizationId,
        processId: authz.proc.id,
        actorUserId: dbUser.id,
        actorAreaCode: 'ADMINISTRADOR_CONTRATO',
        action: 'RECEPTION_ACT_SOD_BLOCKED',
        entityType: 'contract_reception_act',
        entityId: `${authz.proc.id}:${input.actNumber}`,
        details: {
          actType: input.actType,
          contractAdminUserId: input.contractAdminUserId,
          nonInterveningTechUserId: input.nonInterveningTechUserId,
          warehouseUserId: input.warehouseUserId ?? null,
          reason: sodCheck.blockingReason,
        },
      });
      res.status(409).json({ error: sodCheck.blockingReason });
      return;
    }

    const [org] = authz.proc.organizationId
      ? await db
          .select()
          .from(organizations)
          .where(eq(organizations.id, authz.proc.organizationId))
          .limit(1)
      : [];

    const installments = await db
      .select()
      .from(contractPaymentInstallments)
      .where(eq(contractPaymentInstallments.processId, authz.proc.id));
    const guarantees = await db
      .select()
      .from(contractGuarantees)
      .where(eq(contractGuarantees.processId, authz.proc.id));

    const summary = buildContractSummary({
      contractBudgetUsd: Number(authz.proc.budgetUsd),
      requiresSercop04Retention: authz.proc.requiresSercop04Retention,
      guarantees: guarantees.map((g) => ({
        status: g.status as GuaranteeStatus,
        expiresAt: g.expiresAt,
        renewalAlertDays: g.renewalAlertDays,
      })),
      installments,
      receptionActs: [],
    });

    const signerIds = [
      input.contractAdminUserId,
      input.nonInterveningTechUserId,
      input.warehouseUserId,
    ].filter((x): x is number => typeof x === 'number');
    const signerRows = await db
      .select({ id: users.id, fullName: users.fullName, email: users.email })
      .from(users)
      .where(inArray(users.id, signerIds));
    const nameMap = new Map(signerRows.map((u) => [u.id, u.fullName || u.email]));

    const liquidation = {
      contractBudgetUsd: summary.contractBudgetUsd,
      totalNetBilledUsd: summary.totalNetBilledUsd,
      totalPenaltiesUsd: summary.totalPenaltiesUsd,
      totalSercop04RetentionUsd: summary.totalSercop04RetentionUsd,
      totalPaidUsd: summary.totalPaidUsd,
      remainingBalanceUsd: summary.remainingBudgetUsd,
    };

    const bodyLines = [
      `ACTA DE ENTREGA-RECEPCIÓN — ${RECEPTION_ACT_TYPE_LABELS[input.actType].toUpperCase()}`,
      `NÚMERO DE ACTA: ${input.actNumber} · FECHA: ${signedAt.toISOString().slice(0, 10)}`,
      `ENTIDAD CONTRATANTE: ${org?.name ?? authz.proc.entityName ?? 'Entidad Pública'} (RUC: ${org?.ruc ?? authz.proc.entityRuc ?? 'N/A'})`,
      `EXPEDIENTE: ${authz.proc.code} · CÓDIGO SOCE: ${authz.proc.soceCode ?? 'N/A'}`,
      `OBJETO: ${authz.proc.title}`,
      `CONTRATISTA: ${authz.proc.awardedSupplierName ?? 'N/A'} (RUC: ${authz.proc.awardedSupplierRuc ?? 'N/A'})`,
      '',
      '1. VERIFICACIÓN DE SEGREGACIÓN DE FUNCIONES (NCI 401-01 CGE)',
      `- Administrador del Contrato: ${nameMap.get(input.contractAdminUserId) ?? `ID ${input.contractAdminUserId}`}`,
      `- Técnico No Interviniente en la ejecución: ${nameMap.get(input.nonInterveningTechUserId!) ?? `ID ${input.nonInterveningTechUserId}`}`,
      ...(input.warehouseUserId
        ? [`- Guardalmacén / Bodega independiente: ${nameMap.get(input.warehouseUserId) ?? `ID ${input.warehouseUserId}`}`]
        : []),
      `- Resultado SoD: ${sodCheck.verificationNote}`,
      '',
      '2. CONFORMIDAD TÉCNICA Y CUMPLIMIENTO DEL OBJETO',
      input.technicalConformitySummary,
      '',
      '3. LIQUIDACIÓN ECONÓMICA (LOSNCP ART. 71 Y DECRETO EJECUTIVO 461)',
      `- Monto Contratado (sin IVA): USD ${liquidation.contractBudgetUsd.toFixed(2)}`,
      `- Valor Neto Planillado Acumulado: USD ${liquidation.totalNetBilledUsd.toFixed(2)}`,
      `- Multas Aplicadas (Art. 71 LOSNCP): USD ${liquidation.totalPenaltiesUsd.toFixed(2)}`,
      `- Retención 0,4% SERCOP (DE 461): USD ${liquidation.totalSercop04RetentionUsd.toFixed(2)}`,
      `- Total Pagado Confirmado (CUR BCE): USD ${liquidation.totalPaidUsd.toFixed(2)}`,
      `- Saldo Contractual por Devengar: USD ${liquidation.remainingBalanceUsd.toFixed(2)}`,
      '',
      '4. GARANTÍAS REGISTRADAS EN EL CONTRATO',
      ...(guarantees.length === 0
        ? ['Sin garantías registradas en el expediente contractual.']
        : guarantees.map(
            (g, idx) =>
              `${idx + 1}. ${GUARANTEE_TYPE_LABELS[g.guaranteeType]} · Póliza ${g.policyNumber} (${g.issuerName}) · USD ${Number(g.amountUsd).toFixed(2)} · Vence: ${g.expiresAt.toISOString().slice(0, 10)}`,
          )),
    ];

    const docxBuffer = await buildCleanDocxBuffer({
      title: `Acta de Recepción ${input.actNumber} — ${authz.proc.code}`,
      isoCode: 'CONTRATA360-ACTA-NCI401',
      bodyText: bodyLines.join('\n'),
      values: { normative_version: 'LOSNCP 2025 / DE 193 / DE 461 / NCI 401-01' },
    });

    const safeFile = sanitizeDocxName(`Acta_${input.actType}_${input.actNumber}.docx`);
    const stored = await storageAdapter.putObject(
      `contracts/proc-${authz.proc.id}/${Date.now()}-${safeFile}`,
      docxBuffer,
    );

    const [created] = await db
      .insert(contractReceptionActs)
      .values({
        processId: authz.proc.id,
        organizationId: authz.proc.organizationId,
        actType: input.actType,
        actNumber: input.actNumber,
        signedAt,
        contractAdminUserId: input.contractAdminUserId,
        nonInterveningTechUserId: input.nonInterveningTechUserId,
        warehouseUserId: input.warehouseUserId ?? null,
        sodVerifiedNci401: true,
        sodVerificationNote: sodCheck.verificationNote,
        technicalConformitySummary: input.technicalConformitySummary,
        economicLiquidationJson: liquidation,
        storageKey: stored.storageKey,
        sha256Hash: stored.sha256Hash,
        createdByUserId: dbUser.id,
      })
      .returning();

    await recordAuditEvent({
      organizationId: authz.proc.organizationId,
      processId: authz.proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: 'ADMINISTRADOR_CONTRATO',
      action: 'CONTRACT_RECEPTION_ACT_SIGNED',
      entityType: 'contract_reception_act',
      entityId: String(created.id),
      details: {
        actType: created.actType,
        actNumber: created.actNumber,
        sodVerifiedNci401: true,
        sha256Hash: stored.sha256Hash,
        liquidation,
      },
    });

    res.status(201).json({ receptionAct: created });
  } catch (error: unknown) {
    console.error('Error en POST /api/contracts/:processId/reception-acts:', error);
    res.status(500).json({ error: 'No se pudo emitir el Acta de Entrega-Recepción.' });
  }
});

contractsRouter.get(
  '/:processId/reception-acts/:actId/download',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const processId = parsePositiveInt(req.params['processId']);
      const actId = parsePositiveInt(req.params['actId']);
      if (!processId || !actId) {
        res.status(400).json({ error: 'Identificadores inválidos.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
      const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
      if (!authz.proc || !authz.allowed) {
        res.status(403).json({ error: 'No tienes permiso para descargar esta acta.' });
        return;
      }

      const [act] = await db
        .select()
        .from(contractReceptionActs)
        .where(
          and(
            eq(contractReceptionActs.id, actId),
            eq(contractReceptionActs.processId, authz.proc.id),
          ),
        )
        .limit(1);

      if (!act || !act.storageKey) {
        res.status(404).json({ error: 'Archivo físico del acta no encontrado.' });
        return;
      }

      const buffer = await storageAdapter.getObject(act.storageKey);
      const safeName = sanitizeDocxName(`Acta_${act.actType}_${act.actNumber}.docx`);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (error: unknown) {
      console.error('Error en GET /api/contracts/:processId/reception-acts/:actId/download:', error);
      res.status(404).json({ error: 'No se pudo descargar el Acta de Recepción.' });
    }
  },
);

// ============================================================================
// 6. CIERRE FORMAL DEL CONTRATO CON VERIFICACIÓN DE REQUISITOS CGE
// ============================================================================

contractsRouter.post('/:processId/close', requireAuth, async (req: AuthRequest, res) => {
  try {
    const processId = parsePositiveInt(req.params['processId']);
    if (!processId) {
      res.status(400).json({ error: 'ID de expediente inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const authz = await authorizeBilateralContractAccess(processId, dbUser.id);
    if (!authz.proc || !authz.allowed || authz.accessRole !== 'ENTITY_OR_OWNER') {
      res.status(403).json({ error: 'Solo la Entidad Contratante puede cerrar formalmente el contrato.' });
      return;
    }

    const [guarantees, installments, acts] = await Promise.all([
      db.select().from(contractGuarantees).where(eq(contractGuarantees.processId, authz.proc.id)),
      db
        .select()
        .from(contractPaymentInstallments)
        .where(eq(contractPaymentInstallments.processId, authz.proc.id)),
      db
        .select()
        .from(contractReceptionActs)
        .where(eq(contractReceptionActs.processId, authz.proc.id)),
    ]);

    const summary = buildContractSummary({
      contractBudgetUsd: Number(authz.proc.budgetUsd),
      requiresSercop04Retention: authz.proc.requiresSercop04Retention,
      guarantees: guarantees.map((g) => ({
        status: g.status as GuaranteeStatus,
        expiresAt: g.expiresAt,
        renewalAlertDays: g.renewalAlertDays,
      })),
      installments,
      receptionActs: acts,
    });

    if (!summary.readyForClosure) {
      res.status(409).json({
        error: `No se puede cerrar el contrato todavía: ${summary.closureBlockers.join(' ')}`,
        closureBlockers: summary.closureBlockers,
      });
      return;
    }

    const now = new Date();
    const [updated] = await db
      .update(processes)
      .set({
        status: 'COMPLETED',
        currentPhase: 'CIERRE_EVALUACION',
        updatedAt: now,
      })
      .where(eq(processes.id, authz.proc.id))
      .returning();

    await recordAuditEvent({
      organizationId: authz.proc.organizationId,
      processId: authz.proc.id,
      actorUserId: dbUser.id,
      actorAreaCode: 'ADMINISTRADOR_CONTRATO',
      action: 'CONTRACT_FORMALLY_CLOSED',
      entityType: 'process',
      entityId: String(authz.proc.id),
      details: {
        totalNetBilledUsd: summary.totalNetBilledUsd,
        totalPenaltiesUsd: summary.totalPenaltiesUsd,
        totalSercop04RetentionUsd: summary.totalSercop04RetentionUsd,
        totalPaidUsd: summary.totalPaidUsd,
      },
    });

    res.json({ ok: true, process: updated, summary });
  } catch (error: unknown) {
    console.error('Error en POST /api/contracts/:processId/close:', error);
    res.status(500).json({ error: 'No se pudo completar el cierre del contrato.' });
  }
});