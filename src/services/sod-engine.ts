import { VOICE_NO_VOTE_THRESHOLD_USD } from './normative-engine.ts';

export type EntityAreaCode =
  | 'REQUIRENTE'
  | 'PLANIFICACION_PAC'
  | 'COMPRAS_PUBLICAS'
  | 'FINANCIERO_PRESUPUESTO'
  | 'JURIDICO'
  | 'COMISION_TECNICA'
  | 'MAXIMA_AUTORIDAD'
  | 'ADMINISTRADOR_CONTRATO'
  | 'FISCALIZADOR'
  | 'TECNICO_RECEPCION'
  | 'GUARDALMACEN_BODEGA'
  | 'CONTABILIDAD_TESORERIA'
  | 'AUDITORIA_INTERNA';

export const AREA_LABELS: Record<string, string> = {
  REQUIRENTE: 'Área Requirente',
  PLANIFICACION_PAC: 'Planificación / PAC',
  COMPRAS_PUBLICAS: 'Compras Públicas',
  FINANCIERO_PRESUPUESTO: 'Financiero / Presupuesto',
  JURIDICO: 'Jurídico / Procuraduría',
  COMISION_TECNICA: 'Comisión Técnica',
  MAXIMA_AUTORIDAD: 'Máxima Autoridad / Delegado',
  ADMINISTRADOR_CONTRATO: 'Administrador de Contrato',
  FISCALIZADOR: 'Fiscalizador de Obra',
  TECNICO_RECEPCION: 'Técnico No Interviniente (Recepción)',
  GUARDALMACEN_BODEGA: 'Guardalmacén / Bodega',
  CONTABILIDAD_TESORERIA: 'Contabilidad / Tesorería',
  AUDITORIA_INTERNA: 'Auditoría Interna',
};

interface SodConflictRule {
  pair: [EntityAreaCode, EntityAreaCode];
  code: string;
  citation: string;
  reason: string;
  severity: 'CRITICAL' | 'HIGH';
}

export const SOD_INCOMPATIBILITY_MATRIX: SodConflictRule[] = [
  {
    pair: ['ADMINISTRADOR_CONTRATO', 'GUARDALMACEN_BODEGA'],
    code: 'SOD-NCI-CUSTODIA-ADMIN',
    citation: 'NCI 401-01 (Acuerdo 004-CG-2023) y Reglamento de Bienes del Sector Público',
    reason:
      'Quien administra y controla la ejecución del contrato no puede simultáneamente custodiar e ingresar los bienes en bodega.',
    severity: 'CRITICAL',
  },
  {
    pair: ['TECNICO_RECEPCION', 'ADMINISTRADOR_CONTRATO'],
    code: 'SOD-RECEPCION-NO-INTERVINIENTE-ADMIN',
    citation: 'RGLOSNCP (DE 193) — Comisión de Recepción',
    reason:
      'El técnico que integra la comisión de recepción obligatoriamente no debe haber intervenido en la ejecución del contrato.',
    severity: 'CRITICAL',
  },
  {
    pair: ['TECNICO_RECEPCION', 'FISCALIZADOR'],
    code: 'SOD-RECEPCION-NO-INTERVINIENTE-FISC',
    citation: 'RGLOSNCP (DE 193) — Comisión de Recepción',
    reason:
      'El fiscalizador interviene en la ejecución de obra y está impedido de actuar como técnico no interviniente en la recepción.',
    severity: 'CRITICAL',
  },
  {
    pair: ['TECNICO_RECEPCION', 'REQUIRENTE'],
    code: 'SOD-RECEPCION-NO-INTERVINIENTE-REQ',
    citation: 'NCI 401-01 y RGLOSNCP (DE 193)',
    reason:
      'Para garantizar independencia en la verificación de entrega, evita asignar como técnico no interviniente al mismo servidor que levantó la necesidad.',
    severity: 'HIGH',
  },
  {
    pair: ['ADMINISTRADOR_CONTRATO', 'FISCALIZADOR'],
    code: 'SOD-ADMIN-VS-FISCALIZADOR',
    citation: 'NCI 408-17 y 408-19 (Acuerdo 004-CG-2023)',
    reason:
      'La administración del contrato y la fiscalización técnica son funciones de control cruzado incompatibles en la misma persona.',
    severity: 'CRITICAL',
  },
  {
    pair: ['MAXIMA_AUTORIDAD', 'COMISION_TECNICA'],
    code: 'SOD-AUTORIZACION-VS-EVALUACION',
    citation: 'NCI 401-01 (Separación de autorización y evaluación) y RGLOSNCP',
    reason:
      'La Máxima Autoridad que adjudica no puede integrar simultáneamente la Comisión Técnica que califica y recomienda la adjudicación.',
    severity: 'CRITICAL',
  },
  {
    pair: ['MAXIMA_AUTORIDAD', 'ADMINISTRADOR_CONTRATO'],
    code: 'SOD-AUTORIZACION-VS-EJECUCION',
    citation: 'NCI 401-01 (Acuerdo 004-CG-2023)',
    reason:
      'La autoridad contratante no debe concentrar la administración operativa directa del contrato que adjudicó.',
    severity: 'HIGH',
  },
  {
    pair: ['FINANCIERO_PRESUPUESTO', 'CONTABILIDAD_TESORERIA'],
    code: 'SOD-PRESUPUESTO-VS-PAGO',
    citation: 'NCI 401-01 y 405-01 (Separación de autorización, registro y desembolso)',
    reason:
      'Quien certifica disponibilidad presupuestaria no debe ser la misma persona que autoriza o ejecuta el pago final en Tesorería.',
    severity: 'HIGH',
  },
  {
    pair: ['FINANCIERO_PRESUPUESTO', 'REQUIRENTE'],
    code: 'SOD-PRESUPUESTO-VS-REQUIRENTE',
    citation: 'NCI 401-01 (Separación de inicio de necesidad y certificación de fondos)',
    reason:
      'Quien genera el requerimiento no debe emitir por sí mismo la certificación presupuestaria del expediente.',
    severity: 'HIGH',
  },
  {
    pair: ['COMPRAS_PUBLICAS', 'CONTABILIDAD_TESORERIA'],
    code: 'SOD-COMPRAS-VS-TESORERIA',
    citation: 'NCI 401-01 (Control interno de adquisiciones y pagos)',
    reason:
      'La unidad que gestiona el procedimiento en el SOCE debe estar separada del área de desembolsos y tesorería.',
    severity: 'CRITICAL',
  },
  {
    pair: ['AUDITORIA_INTERNA', 'REQUIRENTE'],
    code: 'SOD-AUDITORIA-INDEPENDENCIA',
    citation: 'LOCGE Art. 14 y NCI 100-02 (Independencia de Auditoría Interna)',
    reason:
      'Auditoría Interna no puede participar en decisiones administrativas ni operativas del expediente que luego auditará.',
    severity: 'CRITICAL',
  },
  {
    pair: ['AUDITORIA_INTERNA', 'COMPRAS_PUBLICAS'],
    code: 'SOD-AUDITORIA-INDEPENDENCIA-COMPRAS',
    citation: 'LOCGE Art. 14 y NCI 100-02',
    reason:
      'Auditoría Interna está impedida de operar trámites de Compras Públicas para preservar su independencia.',
    severity: 'CRITICAL',
  },
  {
    pair: ['AUDITORIA_INTERNA', 'COMISION_TECNICA'],
    code: 'SOD-AUDITORIA-INDEPENDENCIA-CT',
    citation: 'LOCGE Art. 14 y NCI 100-02',
    reason:
      'Auditoría Interna no puede integrar Comisiones Técnicas ni emitir recomendaciones vinculantes de adjudicación.',
    severity: 'CRITICAL',
  },
  {
    pair: ['AUDITORIA_INTERNA', 'ADMINISTRADOR_CONTRATO'],
    code: 'SOD-AUDITORIA-INDEPENDENCIA-ADMIN',
    citation: 'LOCGE Art. 14 y NCI 100-02',
    reason:
      'Auditoría Interna no puede administrar contratos por incompatibilidad absoluta de independencia.',
    severity: 'CRITICAL',
  },
];

const SERCOP_CERT_REQUIRED_AREAS = new Set<string>([
  'REQUIRENTE',
  'COMPRAS_PUBLICAS',
  'COMISION_TECNICA',
  'ADMINISTRADOR_CONTRATO',
]);

export interface ExistingParticipantRecord {
  userId: number;
  areaCode: string;
  processRole: string;
}

export interface SodEvaluationInput {
  entitySizeMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3';
  budgetUsd: number;
  targetUserId: number;
  targetAreaCode: string;
  targetProcessRole: string;
  requestedHasVote?: boolean;
  existingParticipants: ExistingParticipantRecord[];
  sodExceptionApproved?: boolean;
  sodExceptionJustification?: string | null;
  targetUserSercopCertNumber?: string | null;
  targetUserSercopCertExpiresAt?: Date | null;
}

export interface SodConflictDetail {
  code: string;
  conflictingAreaCode: string;
  conflictingAreaLabel: string;
  citation: string;
  reason: string;
  severity: 'CRITICAL' | 'HIGH';
}

export interface SodEvaluationResult {
  allowed: boolean;
  requiresException: boolean;
  exceptionApplied: boolean;
  effectiveHasVote: boolean;
  voiceNoVoteApplied: boolean;
  conflicts: SodConflictDetail[];
  warnings: string[];
  blockingReason: string | null;
}

export function evaluateParticipantAssignment(input: SodEvaluationInput): SodEvaluationResult {
  const userExistingAreas = input.existingParticipants
    .filter((p) => p.userId === input.targetUserId)
    .map((p) => p.areaCode);

  const conflicts: SodConflictDetail[] = [];

  for (const existingArea of userExistingAreas) {
    for (const rule of SOD_INCOMPATIBILITY_MATRIX) {
      const [a, b] = rule.pair;
      const matches =
        (existingArea === a && input.targetAreaCode === b) ||
        (existingArea === b && input.targetAreaCode === a);
      if (matches) {
        conflicts.push({
          code: rule.code,
          conflictingAreaCode: existingArea,
          conflictingAreaLabel: AREA_LABELS[existingArea] || existingArea,
          citation: rule.citation,
          reason: rule.reason,
          severity: rule.severity,
        });
      }
    }
  }

  const warnings: string[] = [];

  const isFinanceOrLegal =
    input.targetAreaCode === 'FINANCIERO_PRESUPUESTO' || input.targetAreaCode === 'JURIDICO';
  const isCommissionContext =
    isFinanceOrLegal &&
    (input.budgetUsd >= VOICE_NO_VOTE_THRESHOLD_USD ||
      input.targetProcessRole.toLowerCase().includes('comisi'));

  let effectiveHasVote = input.requestedHasVote ?? true;
  let voiceNoVoteApplied = false;

  if (input.budgetUsd >= VOICE_NO_VOTE_THRESHOLD_USD && isFinanceOrLegal) {
    effectiveHasVote = false;
    voiceNoVoteApplied = true;
    warnings.push(
      `Regla DE 193 aplicada automáticamente: por monto ≥ USD 500.000, ${AREA_LABELS[input.targetAreaCode] || input.targetAreaCode} interviene en Comisión Técnica únicamente con VOZ SIN VOTO.`,
    );
  } else if (isCommissionContext && effectiveHasVote === false) {
    voiceNoVoteApplied = true;
  }

  if (SERCOP_CERT_REQUIRED_AREAS.has(input.targetAreaCode)) {
    if (!input.targetUserSercopCertNumber) {
      warnings.push(
        `El servidor asignado a ${AREA_LABELS[input.targetAreaCode] || input.targetAreaCode} aún no registra número de Certificación de Operador SERCOP en su perfil.`,
      );
    } else if (
      input.targetUserSercopCertExpiresAt &&
      input.targetUserSercopCertExpiresAt.getTime() < Date.now()
    ) {
      warnings.push(
        `La Certificación de Operador SERCOP (${input.targetUserSercopCertNumber}) del servidor se encuentra CADUCADA. Debe renovarse para evitar observaciones en fases preparatoria/precontractual/contractual.`,
      );
    }
  }

  if (conflicts.length === 0) {
    return {
      allowed: true,
      requiresException: false,
      exceptionApplied: false,
      effectiveHasVote,
      voiceNoVoteApplied,
      conflicts: [],
      warnings,
      blockingReason: null,
    };
  }

  const hasInternalAuditConflict = conflicts.some((c) => c.code.startsWith('SOD-AUDITORIA-'));
  if (hasInternalAuditConflict) {
    return {
      allowed: false,
      requiresException: false,
      exceptionApplied: false,
      effectiveHasVote,
      voiceNoVoteApplied,
      conflicts,
      warnings,
      blockingReason:
        'Bloqueo absoluto por independencia de Auditoría Interna (LOCGE Art. 14). Esta incompatibilidad no admite excepción.',
    };
  }

  if (input.entitySizeMode === 'STRICT_CORPORATE') {
    const first = conflicts[0];
    return {
      allowed: false,
      requiresException: false,
      exceptionApplied: false,
      effectiveHasVote,
      voiceNoVoteApplied,
      conflicts,
      warnings,
      blockingReason: `Bloqueo SoD (Modo Corporativo Estricto): el servidor ya participa como ${first.conflictingAreaLabel}. ${first.reason} (${first.citation}).`,
    };
  }

  const cleanJustification = (input.sodExceptionJustification ?? '').trim();
  if (input.sodExceptionApproved && cleanJustification.length >= 20) {
    warnings.push(
      `Excepción SoD registrada (Entidad < 3 servidores): la superposición de roles quedó motivada por escrito en el expediente y en la bitácora SHA-256 para respaldo ante CGE.`,
    );
    return {
      allowed: true,
      requiresException: true,
      exceptionApplied: true,
      effectiveHasVote,
      voiceNoVoteApplied,
      conflicts,
      warnings,
      blockingReason: null,
    };
  }

  return {
    allowed: false,
    requiresException: true,
    exceptionApplied: false,
    effectiveHasVote,
    voiceNoVoteApplied,
    conflicts,
    warnings,
    blockingReason:
      'Conflicto SoD detectado en modalidad Entidad Pequeña (< 3 servidores). Para continuar debes aprobar la excepción SoD e ingresar una justificación escrita mínima de 20 caracteres que se archivará en la bitácora auditable.',
  };
}