import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  marketStudies,
  pacItems,
  precontractualBids,
  processAuditObservations,
  processAuditTrail,
  processDocuments,
  processParticipants,
  processes,
} from '../db/schema.ts';
import { AREA_LABELS } from './sod-engine.ts';

export const AUDIT_CONTROL_ROLE_CODE = 'AUDITORIA_INTERNA';

const OPERATIVE_ROLES_TRIGGERING_SELF_CONTROL = new Set<string>([
  'REQUIRENTE',
  'PLANIFICACION_PAC',
  'COMPRAS_PUBLICAS',
  'COMISION_TECNICA',
  'ADMINISTRADOR_CONTRATO',
  'FISCALIZADOR',
  'MAXIMA_AUTORIDAD',
  'FINANCIERO_PRESUPUESTO',
  'JURIDICO',
]);

export interface ContextualRoleResolution {
  activeRoleCode: string;
  activeRoleLabel: string;
  allAssignedRoles: string[];
  isReadOnlyAuditMode: boolean;
  selfControlAlertNci401: boolean;
  selfControlReason: string | null;
}

/**
 * Resuelve el rol contextual del usuario dentro de un expediente específico
 * y evalúa la Alerta de Autocontrol NCI 401-01 si accede como Control Interno / Auditoría
 * habiendo intervenido previamente en roles operativos en el mismo expediente.
 */
export async function resolveContextualRoleForProcess(params: {
  processId: number;
  userId: number;
  requestedRoleCode?: string | null;
}): Promise<ContextualRoleResolution> {
  const [proc] = await db
    .select({
      ownerUserId: processes.ownerUserId,
      currentAreaCode: processes.currentAreaCode,
    })
    .from(processes)
    .where(eq(processes.id, params.processId))
    .limit(1);

  const participantRows = await db
    .select({
      areaCode: processParticipants.areaCode,
      lifecycleStatus: processParticipants.lifecycleStatus,
    })
    .from(processParticipants)
    .where(
      and(
        eq(processParticipants.processId, params.processId),
        eq(processParticipants.userId, params.userId),
      ),
    );

  const trailRows = await db
    .select({
      rolEnExpediente: processAuditTrail.rolEnExpediente,
      accion: processAuditTrail.accion,
    })
    .from(processAuditTrail)
    .where(
      and(
        eq(processAuditTrail.processId, params.processId),
        eq(processAuditTrail.actorUserId, params.userId),
      ),
    )
    .limit(50);

  const allAssignedRoles = Array.from(new Set(participantRows.map((r) => r.areaCode)));
  const activeParticipantRoles = participantRows
    .filter((r) => r.lifecycleStatus === 'ACTIVE')
    .map((r) => r.areaCode);

  let activeRoleCode = params.requestedRoleCode?.trim() || '';
  if (!activeRoleCode) {
    if (activeParticipantRoles.includes(AUDIT_CONTROL_ROLE_CODE) && activeParticipantRoles.length === 1) {
      activeRoleCode = AUDIT_CONTROL_ROLE_CODE;
    } else if (activeParticipantRoles.length > 0) {
      activeRoleCode = activeParticipantRoles[0]!;
    } else if (proc?.ownerUserId === params.userId) {
      activeRoleCode = proc.currentAreaCode || 'REQUIRENTE';
    } else {
      activeRoleCode = 'REQUIRENTE';
    }
  }

  // Si el usuario tiene únicamente el rol AUDITORIA_INTERNA asignado y no es propietario operativo, forzar solo lectura
  const forcedAuditOnly =
    allAssignedRoles.includes(AUDIT_CONTROL_ROLE_CODE) &&
    !allAssignedRoles.some((r) => OPERATIVE_ROLES_TRIGGERING_SELF_CONTROL.has(r)) &&
    proc?.ownerUserId !== params.userId;

  const isReadOnlyAuditMode =
    forcedAuditOnly || activeRoleCode === AUDIT_CONTROL_ROLE_CODE;

  const priorOperativeRoles = new Set<string>();
  for (const r of allAssignedRoles) {
    if (OPERATIVE_ROLES_TRIGGERING_SELF_CONTROL.has(r)) {
      priorOperativeRoles.add(r);
    }
  }
  for (const t of trailRows) {
    if (t.accion !== 'REGISTRO_OBSERVACION' && t.rolEnExpediente !== 'Control Interno / Auditoría') {
      priorOperativeRoles.add(t.rolEnExpediente);
    }
  }

  const selfControlAlertNci401 = isReadOnlyAuditMode && priorOperativeRoles.size > 0;
  const selfControlReason = selfControlAlertNci401
    ? `Alerta de Autocontrol (NCI 401-01): Registras participación operativa previa en este expediente (${Array.from(priorOperativeRoles)
        .map((r) => AREA_LABELS[r] || r)
        .join(', ')}). Toda supervisión en modo Control Interno quedará condicionada en la bitácora forense.`
    : null;

  return {
    activeRoleCode: isReadOnlyAuditMode ? AUDIT_CONTROL_ROLE_CODE : activeRoleCode,
    activeRoleLabel: isReadOnlyAuditMode
      ? 'Control Interno / Auditoría'
      : AREA_LABELS[activeRoleCode] || activeRoleCode,
    allAssignedRoles,
    isReadOnlyAuditMode,
    selfControlAlertNci401,
    selfControlReason,
  };
}

export interface ProcessDiscrepancyItem {
  code: string;
  severity: 'INFO' | 'FORMAL_WARNING' | 'CGE_MATERIAL_RISK';
  title: string;
  detail: string;
  fieldRef: string;
}

const REQUIRED_DOCS_BY_PROCEDURE: Record<string, Array<{ docType: string; label: string; phase: string }>> = {
  INFIMA_CUANTIA: [
    { docType: 'INFORME_NECESIDAD', label: 'Informe de Necesidad', phase: 'PREPARATORIA' },
    { docType: 'TDR_ESPECIFICACIONES', label: 'TDR / Especificaciones Técnicas', phase: 'PREPARATORIA' },
    { docType: 'ACTA_RECEPCION', label: 'Acta de Entrega-Recepción / Factura', phase: 'CONTRACTUAL' },
  ],
  DEFAULT: [
    { docType: 'INFORME_NECESIDAD', label: 'Informe de Necesidad', phase: 'PREPARATORIA' },
    { docType: 'TDR_ESPECIFICACIONES', label: 'TDR / Especificaciones Técnicas', phase: 'PREPARATORIA' },
    { docType: 'ESTUDIO_MERCADO', label: 'Estudio de Mercado', phase: 'PREPARATORIA' },
    { docType: 'RESOLUCION_INICIO', label: 'Resolución de Inicio', phase: 'PRECONTRACTUAL' },
    { docType: 'CONTRATO', label: 'Contrato / Orden', phase: 'CONTRACTUAL' },
    { docType: 'ACTA_RECEPCION', label: 'Acta de Entrega-Recepción', phase: 'CONTRACTUAL' },
  ],
};

/**
 * Motor algorítmico de discrepancias cruzadas y semáforo de integridad procesal
 * (ITN ↔ Estudio de Mercado ↔ PAC ↔ Certificación Presupuestaria ↔ Adjudicación ↔ Contrato ↔ FirmaEC ↔ Recepción Presunta).
 */
export async function computeProcessIntegrityAndDiscrepancies(processId: number) {
  const [proc] = await db.select().from(processes).where(eq(processes.id, processId)).limit(1);
  if (!proc) return null;

  const [docs, studies, linkedPac, bids, observations] = await Promise.all([
    db.select().from(processDocuments).where(eq(processDocuments.processId, processId)),
    db.select().from(marketStudies).where(eq(marketStudies.processId, processId)).orderBy(desc(marketStudies.createdAt)),
    db.select().from(pacItems).where(eq(pacItems.linkedProcessId, processId)),
    db.select().from(precontractualBids).where(eq(precontractualBids.processId, processId)),
    db
      .select()
      .from(processAuditObservations)
      .where(eq(processAuditObservations.processId, processId))
      .orderBy(desc(processAuditObservations.createdAt)),
  ]);

  const discrepancies: ProcessDiscrepancyItem[] = [];
  const truth = proc.sourceOfTruthJson ?? {};
  const budgetUsd = Number(proc.budgetUsd);

  // 1. Cotejo ITN / Expediente vs. Estudio de Mercado
  const latestStudy = studies[0];
  if (latestStudy) {
    const studyBudget = Number(latestStudy.computedBudgetUsd);
    if (Math.abs(studyBudget - budgetUsd) > 0.01) {
      discrepancies.push({
        code: 'DISC_ITN_VS_MERCADO',
        severity: 'CGE_MATERIAL_RISK',
        title: 'Discrepancia entre Presupuesto Referencial y Estudio de Mercado',
        detail: `El expediente registra USD ${budgetUsd.toFixed(2)}, pero el último Estudio de Mercado (${latestStudy.studyCode}) arrojó USD ${studyBudget.toFixed(2)}.`,
        fieldRef: 'economico.presupuesto_referencial',
      });
    }
  }

  // 2. Cotejo Presupuesto vs. Certificación Presupuestaria
  if (truth.budgetCertAmountUsd && truth.budgetCertAmountUsd > 0) {
    if (truth.budgetCertAmountUsd + 0.01 < budgetUsd) {
      discrepancies.push({
        code: 'DISC_PRESUPUESTO_VS_CERTIFICACION',
        severity: 'CGE_MATERIAL_RISK',
        title: 'Certificación presupuestaria inferior al presupuesto referencial',
        detail: `Certificación ${truth.budgetCertNumber || '(sin número)'} por USD ${truth.budgetCertAmountUsd.toFixed(2)} es menor al presupuesto referencial (USD ${budgetUsd.toFixed(2)}). Riesgo directo Art. 24 LOSNCP.`,
        fieldRef: 'economico.partida_presupuestaria',
      });
    }
  } else {
    discrepancies.push({
      code: 'WARN_SIN_CERTIFICACION_PRESUPUESTARIA',
      severity: 'FORMAL_WARNING',
      title: 'Sin número o monto de Certificación Presupuestaria registrado',
      detail: 'Registra el número de certificación y partida en la Fuente Única de Verdad antes de publicar el procedimiento.',
      fieldRef: 'economico.partida_presupuestaria',
    });
  }

  // 3. Cotejo Presupuesto vs. PAC vinculado
  const pacItem = linkedPac[0];
  if (pacItem) {
    const pacTotal = Number(pacItem.plannedBudgetUsd);
    if (budgetUsd > pacTotal + 0.01) {
      discrepancies.push({
        code: 'DISC_PRESUPUESTO_VS_PAC',
        severity: 'CGE_MATERIAL_RISK',
        title: 'Presupuesto del expediente supera la partida PAC vinculada',
        detail: `El expediente asciende a USD ${budgetUsd.toFixed(2)} frente a USD ${pacTotal.toFixed(2)} planificados en el PAC (${pacItem.budgetLineCode}). Requiere reforma PAC previa.`,
        fieldRef: 'expediente.pac',
      });
    }
    if (pacItem.cpcCode !== proc.cpcCode) {
      discrepancies.push({
        code: 'DISC_CPC_PAC_VS_EXPEDIENTE',
        severity: 'FORMAL_WARNING',
        title: 'CPC Nivel 9 difiere entre PAC y Expediente',
        detail: `PAC registra CPC ${pacItem.cpcCode} mientras el expediente usa CPC ${proc.cpcCode}.`,
        fieldRef: 'expediente.codigo_cpc',
      });
    }
  }

  // 4. Cotejo Oferta Adjudicada vs. Contrato Suscrito vs. Presupuesto Referencial
  const awardedBid = bids.find((b) => b.status === 'RECOMMENDED_AWARD');
  const awardedUsd = truth.awardedAmountUsd ?? (awardedBid ? Number(awardedBid.economicOfferUsd) : null);
  if (awardedUsd !== null && awardedUsd > budgetUsd + 0.01) {
    discrepancies.push({
      code: 'DISC_ADJUDICADO_SUPERA_REFERENCIAL',
      severity: 'CGE_MATERIAL_RISK',
      title: 'Monto adjudicado supera el presupuesto referencial',
      detail: `Monto adjudicado (USD ${awardedUsd.toFixed(2)}) excede el presupuesto referencial (USD ${budgetUsd.toFixed(2)}).`,
      fieldRef: 'economico.adjudicacion',
    });
  }
  if (awardedUsd !== null && truth.contractAmountUsd && Math.abs(truth.contractAmountUsd - awardedUsd) > 0.01) {
    discrepancies.push({
      code: 'DISC_ADJUDICADO_VS_CONTRATO',
      severity: 'CGE_MATERIAL_RISK',
      title: 'Diferencia entre monto adjudicado y valor del contrato suscrito',
      detail: `Adjudicación: USD ${awardedUsd.toFixed(2)} vs. Contrato ${truth.contractNumber || ''}: USD ${truth.contractAmountUsd.toFixed(2)}.`,
      fieldRef: 'economico.contrato',
    });
  }

  // 5. Documentos cerrados/firmados desactualizados frente a nueva versión de Fuente Única de Verdad
  const outdatedDocs = docs.filter((d) => d.isOutdatedAgainstTruth);
  for (const od of outdatedDocs) {
    discrepancies.push({
      code: `OUTDATED_DOC_${od.id}`,
      severity: 'FORMAL_WARNING',
      title: `Documento desactualizado frente a nueva versión del expediente: ${od.fileName}`,
      detail: `Este documento (${od.lifecycleState}) fue emitido con la versión v${od.sourceOfTruthVersionAtGen} de los datos maestros y actualmente rige v${truth.versionNumber ?? 1}. Evalúa emitir fe de erratas, addendum o nueva versión.`,
      fieldRef: `documento:${od.id}`,
    });
  }

  // 6. Control de Recepción Presunta (Art. 81 LOSNCP)
  if (truth.receptionRequestedAt) {
    const reqDt = new Date(truth.receptionRequestedAt);
    const limitDays = truth.receptionDeadlineDays ?? 10;
    const elapsedDays = Math.floor((Date.now() - reqDt.getTime()) / (1000 * 60 * 60 * 24));
    const remaining = limitDays - elapsedDays;
    if (remaining <= 3) {
      discrepancies.push({
        code: 'ALERTA_RECEPCION_PRESUNTA_ART81',
        severity: remaining < 0 ? 'CGE_MATERIAL_RISK' : 'FORMAL_WARNING',
        title:
          remaining < 0
            ? 'Riesgo crítico de Recepción Presunta de pleno derecho (Art. 81 LOSNCP)'
            : `Plazo próximo para Acta de Recepción (${remaining} día(s) restante(s))`,
        detail: `Solicitud de recepción recibida el ${truth.receptionRequestedAt.slice(0, 10)} (plazo ${limitDays} días). Sin observaciones ni suscripción formal opera recepción presunta con responsabilidad administrativa.`,
        fieldRef: 'temporal.recepcion_presunta',
      });
    }
  }

  // 7. Completitud documental según procedimiento
  const requiredList =
    REQUIRED_DOCS_BY_PROCEDURE[proc.procedureType] ?? REQUIRED_DOCS_BY_PROCEDURE['DEFAULT']!;
  const presentTypes = new Set(docs.map((d) => d.docType));
  const completenessChecklist = requiredList.map((req) => ({
    ...req,
    present: presentTypes.has(req.docType),
    signed: docs.some(
      (d) =>
        d.docType === req.docType &&
        (d.hasElectronicSignature || d.lifecycleState === 'SIGNED'),
    ),
  }));

  const missingCount = completenessChecklist.filter((c) => !c.present).length;
  const materialRiskCount = discrepancies.filter((d) => d.severity === 'CGE_MATERIAL_RISK').length;
  const openObsCount = observations.filter((o) => o.status === 'OPEN').length;

  const semaphore: 'GREEN' | 'AMBER' | 'RED' =
    materialRiskCount > 0 || observations.some((o) => o.status === 'OPEN' && o.severity === 'CGE_MATERIAL_RISK')
      ? 'RED'
      : missingCount > 0 || discrepancies.length > 0 || openObsCount > 0
        ? 'AMBER'
        : 'GREEN';

  return {
    semaphore,
    completenessChecklist,
    discrepancies,
    observations: observations.map((o) => ({
      ...o,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      resolvedAt: o.resolvedAt?.toISOString() ?? null,
    })),
    summary: {
      totalDocuments: docs.length,
      signedDocuments: docs.filter((d) => d.hasElectronicSignature || d.lifecycleState === 'SIGNED').length,
      outdatedDocuments: outdatedDocs.length,
      missingMandatoryDocs: missingCount,
      discrepanciesCount: discrepancies.length,
      materialRiskCount,
      openObservationsCount: openObsCount,
    },
  };
}

/**
 * Registra un evento inmutable en la Bitácora Forense del Expediente
 * cumpliendo el esquema JSON exacto de la Especificación Sección 3.
 */
export async function appendForensicTrailEntry(params: {
  processId: number;
  expedienteCode: string;
  documentoIdRef?: string | null;
  versionLabel?: string;
  actorUserId: number;
  actorIdCode: string;
  rolEnExpediente: string;
  accion: string;
  detalle: string;
  hashReferenciaArchivo?: string | null;
}) {
  await db.insert(processAuditTrail).values({
    processId: params.processId,
    expedienteCode: params.expedienteCode,
    documentoIdRef: params.documentoIdRef ?? null,
    versionLabel: params.versionLabel ?? '1.0',
    actorUserId: params.actorUserId,
    actorIdCode: params.actorIdCode,
    rolEnExpediente: params.rolEnExpediente,
    accion: params.accion,
    detalle: params.detalle,
    hashReferenciaArchivo: params.hashReferenciaArchivo ?? null,
  });
}