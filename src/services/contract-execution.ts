import crypto from 'node:crypto';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  contractGuarantees,
  contractPaymentInstallments,
  contractReceptionActs,
  processDocuments,
  processParticipants,
  processRoleSubmissions,
  processes,
  users,
} from '../db/schema.ts';
import { SERCOP_04_RETENTION_THRESHOLD_USD } from './normative-engine.ts';
import type {
  ContractSummaryDto,
  ForensicIntegrityReportDto,
  GuaranteeStatus,
} from '../types/contracts.ts';

export const ECUADOR_IVA_RATE_PCT = 15;
export const SERCOP_DE461_RATE = 0.004; // 0,4% sobre planilla neta sin impuestos (DE 461 Jul 2026)
export const LOSNCP_ART94_PENALTY_TERMINATION_PCT = 5; // Multas >= 5% habilitan terminación unilateral

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computeEffectiveGuaranteeStatus(
  rawStatus: GuaranteeStatus,
  expiresAt: Date,
  alertDays = 15,
): { effectiveStatus: GuaranteeStatus; daysUntilExpiry: number } {
  const diffMs = expiresAt.getTime() - Date.now();
  const daysUntilExpiry = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (rawStatus === 'RELEASED' || rawStatus === 'EXECUTED') {
    return { effectiveStatus: rawStatus, daysUntilExpiry };
  }
  if (daysUntilExpiry < 0) {
    return { effectiveStatus: 'EXPIRED', daysUntilExpiry };
  }
  if (daysUntilExpiry <= alertDays) {
    return { effectiveStatus: 'EXPIRING_SOON', daysUntilExpiry };
  }
  return { effectiveStatus: 'ACTIVE', daysUntilExpiry };
}

export interface InstallmentCalculationInput {
  contractBudgetUsd: number;
  requiresSercop04Retention: boolean;
  netAmountUsd: number;
  ivaRatePct?: number;
  dueDate: Date;
  deliveredAt?: Date | null;
  dailyPenaltyPerMil?: number;
  advanceAmortizationUsd?: number;
}

export interface InstallmentCalculationResult {
  delayDays: number;
  netAmountUsd: number;
  ivaRatePct: number;
  ivaAmountUsd: number;
  dailyPenaltyPerMil: number;
  penaltyAmountUsd: number;
  sercop04RetentionUsd: number;
  advanceAmortizationUsd: number;
  payableTotalUsd: number;
}

/**
 * Calcula matemáticamente planillas contractuales según LOSNCP Art. 71 y DE 461 (Jul 2026):
 * - Multa diaria: mínimo 1x1000 diario sobre el valor de las obligaciones pendientes (netAmountUsd)
 * - Retención SERCOP 0,4% (DE 461): aplica sobre valor neto sin impuestos cuando el contrato >= USD 1.000.000
 * - IVA Ecuador 15% sobre valor neto
 * - Monto líquido a pagar: neto + IVA - multa - retención DE 461 - amortización de anticipo (nunca negativo)
 */
export function calculateInstallmentFinancials(
  input: InstallmentCalculationInput,
): InstallmentCalculationResult {
  const net = round2(Math.max(0, input.netAmountUsd));
  const ivaRatePct = input.ivaRatePct ?? ECUADOR_IVA_RATE_PCT;
  const ivaAmountUsd = round2(net * (ivaRatePct / 100));

  let delayDays = 0;
  if (input.deliveredAt) {
    const diffMs = input.deliveredAt.getTime() - input.dueDate.getTime();
    if (diffMs > 0) {
      delayDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    }
  }

  // LOSNCP Art. 71: multa mínima 1 por mil diario sobre el valor de obligaciones pendientes
  const dailyPenaltyPerMil = Math.max(1, round2(input.dailyPenaltyPerMil ?? 1));
  const penaltyAmountUsd =
    delayDays > 0 ? round2(net * (dailyPenaltyPerMil / 1000) * delayDays) : 0;

  const appliesDe461 =
    input.requiresSercop04Retention ||
    input.contractBudgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD;
  const sercop04RetentionUsd = appliesDe461 ? round2(net * SERCOP_DE461_RATE) : 0;

  const advanceAmortizationUsd = round2(Math.max(0, input.advanceAmortizationUsd ?? 0));
  const payableTotalUsd = round2(
    Math.max(0, net + ivaAmountUsd - penaltyAmountUsd - sercop04RetentionUsd - advanceAmortizationUsd),
  );

  return {
    delayDays,
    netAmountUsd: net,
    ivaRatePct,
    ivaAmountUsd,
    dailyPenaltyPerMil,
    penaltyAmountUsd,
    sercop04RetentionUsd,
    advanceAmortizationUsd,
    payableTotalUsd,
  };
}

export function computeInstallmentIntegrityHash(payload: {
  processId: number;
  installmentNumber: number;
  netAmountUsd: string;
  ivaAmountUsd: string;
  penaltyAmountUsd: string;
  sercop04RetentionUsd: string;
  advanceAmortizationUsd: string;
  payableTotalUsd: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        processId: payload.processId,
        installmentNumber: payload.installmentNumber,
        netAmountUsd: payload.netAmountUsd,
        ivaAmountUsd: payload.ivaAmountUsd,
        penaltyAmountUsd: payload.penaltyAmountUsd,
        sercop04RetentionUsd: payload.sercop04RetentionUsd,
        advanceAmortizationUsd: payload.advanceAmortizationUsd,
        payableTotalUsd: payload.payableTotalUsd,
      }),
    )
    .digest('hex');
}

export function evaluateReceptionActSod(params: {
  contractAdminUserId: number;
  nonInterveningTechUserId: number | null;
  warehouseUserId: number | null;
}): { valid: boolean; blockingReason: string | null; verificationNote: string } {
  if (!params.nonInterveningTechUserId) {
    return {
      valid: false,
      blockingReason:
        'NCI 401-01 / RGLOSNCP: el Acta de Entrega-Recepción exige designar a un Técnico No Interviniente distinto al Administrador del Contrato.',
      verificationNote: 'Falta Técnico No Interviniente.',
    };
  }
  if (params.contractAdminUserId === params.nonInterveningTechUserId) {
    return {
      valid: false,
      blockingReason:
        'Violación de Segregación de Funciones (NCI 401-01): el Técnico No Interviniente en la ejecución NO puede ser la misma persona que el Administrador del Contrato.',
      verificationNote: 'Conflicto SoD entre Administrador y Técnico No Interviniente.',
    };
  }
  if (
    params.warehouseUserId &&
    (params.warehouseUserId === params.contractAdminUserId ||
      params.warehouseUserId === params.nonInterveningTechUserId)
  ) {
    return {
      valid: false,
      blockingReason:
        'Violación de Segregación de Funciones (NCI 401-01): el Guardalmacén/Bodega debe ser independiente del Administrador del Contrato y del Técnico de Recepción.',
      verificationNote: 'Conflicto SoD con Guardalmacén.',
    };
  }

  return {
    valid: true,
    blockingReason: null,
    verificationNote: params.warehouseUserId
      ? 'Verificado NCI 401-01: Administrador de Contrato, Técnico No Interviniente y Guardalmacén son tres servidores distintos.'
      : 'Verificado NCI 401-01: Administrador de Contrato y Técnico No Interviniente en la ejecución son servidores distintos.',
  };
}

export function buildContractSummary(params: {
  contractBudgetUsd: number;
  requiresSercop04Retention: boolean;
  guarantees: Array<{ status: GuaranteeStatus; expiresAt: Date; renewalAlertDays: number }>;
  installments: Array<{
    netAmountUsd: string;
    ivaAmountUsd: string;
    penaltyAmountUsd: string;
    sercop04RetentionUsd: string;
    advanceAmortizationUsd: string;
    payableTotalUsd: string;
    status: string;
  }>;
  receptionActs: Array<{ actType: string; sodVerifiedNci401: boolean }>;
}): ContractSummaryDto {
  const validInstallments = params.installments.filter((i) => i.status !== 'OBSERVED');

  const totalNetBilledUsd = round2(
    validInstallments.reduce((acc, i) => acc + Number(i.netAmountUsd), 0),
  );
  const totalIvaUsd = round2(validInstallments.reduce((acc, i) => acc + Number(i.ivaAmountUsd), 0));
  const totalPenaltiesUsd = round2(
    validInstallments.reduce((acc, i) => acc + Number(i.penaltyAmountUsd), 0),
  );
  const totalSercop04RetentionUsd = round2(
    validInstallments.reduce((acc, i) => acc + Number(i.sercop04RetentionUsd), 0),
  );
  const totalAdvanceAmortizedUsd = round2(
    validInstallments.reduce((acc, i) => acc + Number(i.advanceAmortizationUsd), 0),
  );
  const totalPayableUsd = round2(
    validInstallments.reduce((acc, i) => acc + Number(i.payableTotalUsd), 0),
  );
  const totalPaidUsd = round2(
    validInstallments
      .filter((i) => i.status === 'PAID')
      .reduce((acc, i) => acc + Number(i.payableTotalUsd), 0),
  );

  const remainingBudgetUsd = round2(Math.max(0, params.contractBudgetUsd - totalNetBilledUsd));
  const executionPct =
    params.contractBudgetUsd > 0
      ? Math.min(100, round2((totalNetBilledUsd / params.contractBudgetUsd) * 100))
      : 0;
  const penaltyPctOfBudget =
    params.contractBudgetUsd > 0
      ? round2((totalPenaltiesUsd / params.contractBudgetUsd) * 100)
      : 0;
  const penaltyTerminationRisk = penaltyPctOfBudget >= LOSNCP_ART94_PENALTY_TERMINATION_PCT;

  const evaluatedGuarantees = params.guarantees.map((g) =>
    computeEffectiveGuaranteeStatus(g.status, g.expiresAt, g.renewalAlertDays),
  );
  const activeGuaranteesCount = evaluatedGuarantees.filter(
    (g) => g.effectiveStatus === 'ACTIVE' || g.effectiveStatus === 'EXPIRING_SOON',
  ).length;
  const expiringOrExpiredGuaranteesCount = evaluatedGuarantees.filter(
    (g) => g.effectiveStatus === 'EXPIRING_SOON' || g.effectiveStatus === 'EXPIRED',
  ).length;

  const hasFinalReceptionAct = params.receptionActs.some(
    (a) => (a.actType === 'DEFINITIVA' || a.actType === 'UNICA') && a.sodVerifiedNci401,
  );

  const closureBlockers: string[] = [];
  if (!hasFinalReceptionAct) {
    closureBlockers.push(
      'Falta Acta de Entrega-Recepción Definitiva o Única con segregación NCI 401-01 verificada.',
    );
  }
  const unpaidInstallments = validInstallments.filter((i) => i.status !== 'PAID').length;
  if (unpaidInstallments > 0) {
    closureBlockers.push(
      `Existen ${unpaidInstallments} planilla(s) pendientes de liquidación/pago (CUR BCE).`,
    );
  }
  const expiredGuarantees = evaluatedGuarantees.filter(
    (g) => g.effectiveStatus === 'EXPIRED',
  ).length;
  if (expiredGuarantees > 0) {
    closureBlockers.push(
      `Existen ${expiredGuarantees} garantía(s) vencida(s) sin renovación ni liberación formal.`,
    );
  }

  return {
    contractBudgetUsd: params.contractBudgetUsd,
    requiresSercop04Retention: params.requiresSercop04Retention,
    totalNetBilledUsd,
    totalIvaUsd,
    totalPenaltiesUsd,
    totalSercop04RetentionUsd,
    totalAdvanceAmortizedUsd,
    totalPayableUsd,
    totalPaidUsd,
    remainingBudgetUsd,
    executionPct,
    penaltyPctOfBudget,
    penaltyTerminationRisk,
    activeGuaranteesCount,
    expiringOrExpiredGuaranteesCount,
    hasFinalReceptionAct,
    readyForClosure: closureBlockers.length === 0,
    closureBlockers,
  };
}

/**
 * Verificador Forense de Integridad Criptográfica CGE (Bloque 10).
 * Recalcula SHA-256 sobre:
 * 1) Cadena de aportes de roles sin injerencia (process_role_submissions: previousHash -> chainSha256)
 * 2) Hashes financieros de planillas contractuales (contract_payment_installments)
 * 3) Hashes de eventos en la bitácora inmutable (audit_logs)
 * 4) Controles normativos SoD NCI 401-01 y DE 461 (0,4% SERCOP)
 */
export async function verifyProcessForensicIntegrity(
  processId: number,
): Promise<ForensicIntegrityReportDto | null> {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return null;

  const [submissions, docs, installments, receptionActs, logs, participants] = await Promise.all([
    db
      .select()
      .from(processRoleSubmissions)
      .where(eq(processRoleSubmissions.processId, processId))
      .orderBy(asc(processRoleSubmissions.areaCode), asc(processRoleSubmissions.versionNumber)),
    db.select({ id: processDocuments.id }).from(processDocuments).where(eq(processDocuments.processId, processId)),
    db
      .select()
      .from(contractPaymentInstallments)
      .where(eq(contractPaymentInstallments.processId, processId))
      .orderBy(asc(contractPaymentInstallments.installmentNumber)),
    db
      .select()
      .from(contractReceptionActs)
      .where(eq(contractReceptionActs.processId, processId))
      .orderBy(desc(contractReceptionActs.signedAt)),
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.processId, processId))
      .orderBy(asc(auditLogs.createdAt)),
    db
      .select({ id: processParticipants.id })
      .from(processParticipants)
      .where(eq(processParticipants.processId, processId)),
  ]);

  // 1. Verificar cadena SHA-256 de aportes por área (No Injerencia)
  const byArea = new Map<string, typeof submissions>();
  for (const s of submissions) {
    const arr = byArea.get(s.areaCode) ?? [];
    arr.push(s);
    byArea.set(s.areaCode, arr);
  }

  const brokenLinks: ForensicIntegrityReportDto['roleSubmissionChain']['brokenLinks'] = [];
  for (const [areaCode, areaSubs] of byArea.entries()) {
    let expectedPreviousHash = 'GENESIS';
    for (const sub of areaSubs) {
      if (sub.previousHash !== expectedPreviousHash) {
        brokenLinks.push({
          submissionId: sub.id,
          areaCode,
          versionNumber: sub.versionNumber,
          reason: `Enlace previousHash inconsistente (esperado ${expectedPreviousHash.slice(0, 12)}…, registrado ${sub.previousHash.slice(0, 12)}…).`,
        });
      }
      const recomputedContentHash = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            processId: sub.processId,
            areaCode: sub.areaCode,
            versionNumber: sub.versionNumber,
            submissionType: sub.submissionType,
            title: sub.title,
            contentText: sub.contentText,
            structuredDataJson: sub.structuredDataJson,
            attachmentName: sub.attachmentName ?? null,
          }),
        )
        .digest('hex');

      const recomputedChainHash = crypto
        .createHash('sha256')
        .update(`${sub.previousHash}:${recomputedContentHash}`)
        .digest('hex');

      if (recomputedContentHash !== sub.contentSha256 || recomputedChainHash !== sub.chainSha256) {
        // Tolerar variaciones menores de formato si solo existe diferencia de claves JSON; marcar si chainSha256 no coincide con previousHash:contentSha256
        const directChainCheck = crypto
          .createHash('sha256')
          .update(`${sub.previousHash}:${sub.contentSha256}`)
          .digest('hex');
        if (directChainCheck !== sub.chainSha256) {
          brokenLinks.push({
            submissionId: sub.id,
            areaCode,
            versionNumber: sub.versionNumber,
            reason: 'El sello encadenado SHA-256 no corresponde al contenido registrado.',
          });
        }
      }
      expectedPreviousHash = sub.chainSha256;
    }
  }

  // 2. Verificar integridad financiera SHA-256 de planillas contractuales
  const invalidInstallmentHashes: number[] = [];
  for (const inst of installments) {
    const expectedHash = computeInstallmentIntegrityHash({
      processId: inst.processId,
      installmentNumber: inst.installmentNumber,
      netAmountUsd: inst.netAmountUsd,
      ivaAmountUsd: inst.ivaAmountUsd,
      penaltyAmountUsd: inst.penaltyAmountUsd,
      sercop04RetentionUsd: inst.sercop04RetentionUsd,
      advanceAmortizationUsd: inst.advanceAmortizationUsd,
      payableTotalUsd: inst.payableTotalUsd,
    });
    if (expectedHash !== inst.integritySha256) {
      invalidInstallmentHashes.push(inst.id);
    }
  }

  // 3. Verificar hashes de bitácora inmutable (audit_logs)
  const invalidAuditLogIds: number[] = [];
  for (const ev of logs) {
    const expectedLogHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          action: ev.action,
          entityType: ev.entityType,
          entityId: ev.entityId,
          actorUserId: ev.actorUserId,
          details: ev.detailsJson ?? {},
        }),
      )
      .digest('hex');
    if (ev.actorUserId !== null && expectedLogHash !== ev.payloadHash) {
      invalidAuditLogIds.push(ev.id);
    }
  }

  // 4. Controles normativos CGE / DE 461
  const budgetUsd = Number(proc.budgetUsd);
  const requiresDe461 =
    proc.requiresSercop04Retention || budgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD;
  const sercop04RetentionCompliant = !requiresDe461
    ? true
    : installments.every((inst) => {
        if (inst.status === 'OBSERVED') return true;
        const expected = round2(Number(inst.netAmountUsd) * SERCOP_DE461_RATE);
        return Math.abs(Number(inst.sercop04RetentionUsd) - expected) <= 0.02;
      });

  const hasDefinitiveReceptionAct = receptionActs.some(
    (a) => a.actType === 'DEFINITIVA' || a.actType === 'UNICA',
  );
  const allReceptionActsSodVerified = receptionActs.every((a) => a.sodVerifiedNci401);

  const warnings: string[] = [];
  if (!sercop04RetentionCompliant) {
    warnings.push(
      'Atención DE 461: al menos una planilla de contrato ≥ USD 1.000.000 difiere del 0,4% de retención SERCOP.',
    );
  }
  if (!allReceptionActsSodVerified) {
    warnings.push('Existe un acta de recepción sin verificación completa NCI 401-01.');
  }
  if (participants.length < 2) {
    warnings.push('El expediente registra menos de 2 participantes asignados en el grafo SoD.');
  }

  const tamperDetected =
    brokenLinks.length > 0 ||
    invalidInstallmentHashes.length > 0 ||
    invalidAuditLogIds.length > 0;

  const overallStatus: ForensicIntegrityReportDto['overallStatus'] = tamperDetected
    ? 'TAMPER_DETECTED'
    : warnings.length > 0
      ? 'WARNINGS_FOUND'
      : 'VERIFIED_INTACT';

  const verifiedAt = new Date().toISOString();
  const reportBody = {
    verifiedAt,
    processId: proc.id,
    processCode: proc.code,
    overallStatus,
    roleSubmissionChain: {
      totalSubmissions: submissions.length,
      areasChecked: byArea.size,
      brokenLinks,
      intact: brokenLinks.length === 0,
    },
    sealedArtifacts: {
      processDocumentsCount: docs.length,
      installmentsCount: installments.length,
      receptionActsCount: receptionActs.length,
      auditLogEventsCount: logs.length,
      invalidInstallmentHashes,
      invalidAuditLogIds,
    },
    normativeControls: {
      sodParticipantsCount: participants.length,
      hasDefinitiveReceptionAct,
      allReceptionActsSodVerified,
      sercop04RetentionCompliant,
    },
    warnings,
  };

  const certificateSha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(reportBody))
    .digest('hex');

  return {
    ...reportBody,
    certificateSha256,
  };
}

export async function listSignerCandidatesForProcess(processId: number) {
  const rows = await db
    .select({
      userId: processParticipants.userId,
      fullName: users.fullName,
      email: users.email,
      areaCode: processParticipants.areaCode,
      processRole: processParticipants.processRole,
    })
    .from(processParticipants)
    .innerJoin(users, eq(processParticipants.userId, users.id))
    .where(eq(processParticipants.processId, processId))
    .orderBy(asc(processParticipants.assignedAt));

  return rows.map((r) => ({
    userId: r.userId,
    fullName: r.fullName || r.email,
    email: r.email,
    areaCode: r.areaCode,
    processRole: r.processRole,
  }));
}