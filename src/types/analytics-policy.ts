export type ProcessOutcomeStatus =
  | 'ACTIVE'
  | 'AWARDED'
  | 'IN_EXECUTION'
  | 'COMPLETED'
  | 'DESIERTO_SIN_OFERTAS'
  | 'DESIERTO_INCONVENIENTE'
  | 'DESIERTO_INHABILITADOS'
  | 'CANCELADO_ART34'
  | 'ANULADO_ERROR_PROCEDIMIENTO';

export type FailureOutcomeType =
  | 'DESIERTO_SIN_OFERTAS'
  | 'DESIERTO_INCONVENIENTE'
  | 'DESIERTO_INHABILITADOS'
  | 'CANCELADO_ART34'
  | 'ANULADO_ERROR_PROCEDIMIENTO'
  | 'FALLO_FASE_CRITICO';

export type FailureRootCause =
  | 'TDR_DEFICIENTE'
  | 'CPC_INCORRECTO'
  | 'PRESUPUESTO_IRREAL'
  | 'ERROR_SOCE_PLAZOS'
  | 'INHABILIDAD_OFERENTE'
  | 'VIOLACION_SOD'
  | 'FALTA_CONCURRENCIA'
  | 'REQUISITO_RESTRICTIVO'
  | 'DEMORA_INTERNA_BUROCRACIA'
  | 'OTRO';

export type InternalPolicyDocType =
  | 'REGLAMENTO_INTERNO'
  | 'INSTRUCTIVO_COMPRAS'
  | 'RESOLUCION_DELEGACION'
  | 'MANUAL_PROCESOS'
  | 'FLUJO_APROBACIONES';

export type PolicyComplianceStatus =
  | 'COMPATIBLE'
  | 'COMPATIBLE_WITH_OBSERVATIONS'
  | 'CONFLICT_LEGAL';

export type SimplificationStatus = 'PROPOSED' | 'ACCEPTED' | 'APPLIED' | 'DISMISSED';

export type SimplificationCategory =
  | 'ELIMINATE_DUPLICATE_STEP'
  | 'PARALLELIZE_LANES'
  | 'REMOVE_REDUNDANT_DOC'
  | 'ALIGN_LEGAL_DEADLINE'
  | 'PRESERVE_SOD_CONTROL';

export interface WorkflowStepDto {
  stepOrder: number;
  name: string;
  areaCode: string;
  estimatedHours: number;
  requiredSignature: boolean;
  legalBasisType: 'LEGAL' | 'INTERNAL_POLICY';
  documentsRequested: string[];
  canRunInParallelWith?: string | null;
}

export interface PolicyFindingDto {
  code: string;
  severity: 'CONFLICT' | 'OBSERVATION' | 'SAFEGUARD';
  statute: string;
  title: string;
  detail: string;
  affectedSteps: string[];
}

export const PROCESS_OUTCOME_LABELS: Record<string, string> = {
  ACTIVE: 'En curso',
  AWARDED: 'Adjudicado',
  IN_EXECUTION: 'En ejecución contractual',
  COMPLETED: 'Finalizado / Liquidado',
  DESIERTO_SIN_OFERTAS: 'Desierto · Sin ofertas (Art. 33 a)',
  DESIERTO_INCONVENIENTE: 'Desierto · Inconveniente institucional (Art. 33 c)',
  DESIERTO_INHABILITADOS: 'Desierto · Ofertas inhabilitadas (Art. 33 b)',
  CANCELADO_ART34: 'Cancelado (Art. 34 LOSNCP)',
  ANULADO_ERROR_PROCEDIMIENTO: 'Anulado · Error de procedimiento',
  FALLO_FASE_CRITICO: 'Incidente crítico de fase (sin cierre)',
};

export const FAILURE_ROOT_CAUSE_LABELS: Record<FailureRootCause, string> = {
  TDR_DEFICIENTE: 'TDR / Especificaciones técnicas ambiguas o incompletas',
  CPC_INCORRECTO: 'CPC Nivel 9 mal clasificado o restringido sin desbloqueo',
  PRESUPUESTO_IRREAL: 'Presupuesto referencial fuera de mercado',
  ERROR_SOCE_PLAZOS: 'Error en plazos, cronograma o publicación SOCE',
  INHABILIDAD_OFERENTE: 'Inhabilidad sobreviniente o incumplimiento de oferentes',
  VIOLACION_SOD: 'Conflicto de segregación de funciones (NCI 401-01)',
  FALTA_CONCURRENCIA: 'Falta de concurrencia o difusión en mercado',
  REQUISITO_RESTRICTIVO: 'Parámetros de evaluación o experiencia restrictivos',
  DEMORA_INTERNA_BUROCRACIA: 'Cuello de botella o trámite interno redundante (LOOETA)',
  OTRO: 'Otra causa documentada',
};

export const INTERNAL_POLICY_DOC_TYPE_LABELS: Record<InternalPolicyDocType, string> = {
  REGLAMENTO_INTERNO: 'Reglamento Interno de Contratación',
  INSTRUCTIVO_COMPRAS: 'Instructivo Operativo de Compras Públicas',
  RESOLUCION_DELEGACION: 'Resolución de Delegación / Competencias',
  MANUAL_PROCESOS: 'Manual de Procesos e ISO',
  FLUJO_APROBACIONES: 'Flujo de Aprobaciones y Firmas Internas',
};

export const POLICY_COMPLIANCE_LABELS: Record<PolicyComplianceStatus, string> = {
  COMPATIBLE: 'Compatible con LOSNCP / LOOETA',
  COMPATIBLE_WITH_OBSERVATIONS: 'Compatible con oportunidades de simplificación',
  CONFLICT_LEGAL: 'Conflicto normativo detectado',
};

export const SIMPLIFICATION_CATEGORY_LABELS: Record<SimplificationCategory, string> = {
  ELIMINATE_DUPLICATE_STEP: 'Eliminar paso o firma duplicada',
  PARALLELIZE_LANES: 'Paralelizar carriles independientes',
  REMOVE_REDUNDANT_DOC: 'Suprimir requisito en poder del Estado (LOOETA)',
  ALIGN_LEGAL_DEADLINE: 'Alinear plazos y procedimientos a LOSNCP 2025 / DE 461',
  PRESERVE_SOD_CONTROL: 'Resguardar segregación NCI 401-01 CGE',
};

export const SIMPLIFICATION_STATUS_LABELS: Record<SimplificationStatus, string> = {
  PROPOSED: 'Propuesta',
  ACCEPTED: 'Aceptada',
  APPLIED: 'Aplicada',
  DISMISSED: 'Descartada',
};

export const PHASE_LABELS: Record<string, string> = {
  PREPARATORIA: 'Fase Preparatoria',
  PRECONTRACTUAL: 'Fase Precontractual',
  CONTRACTUAL: 'Fase Contractual',
  CIERRE_EVALUACION: 'Cierre y Evaluación',
};

export interface StatusDistributionItem {
  status: string;
  label: string;
  count: number;
  budgetUsd: number;
  isFailure: boolean;
}

export interface BreakdownMetricItem {
  key: string;
  label: string;
  count: number;
  reworkHoursLost: number;
  budgetImpactedUsd: number;
  preventableCount: number;
}

export interface ResponsibleBestPracticeItem {
  userId: number;
  fullName: string;
  primaryAreaCode: string;
  primaryAreaLabel: string;
  processesParticipated: number;
  tasksCompleted: number;
  slaOnTimeRatePct: number;
  legalReturnsReceived: number;
  internalPolicyReturnsReceived: number;
  failureEventsCount: number;
  zeroFailureRatePct: number;
  avgInternalExtraHours: number;
  recognitionLabel: string;
  bestPracticeHighlight: string;
}

export interface FailureEventRowDto {
  id: number;
  processId: number;
  processCode: string;
  processTitle: string;
  procedureType: string;
  outcomeType: string;
  outcomeLabel: string;
  failedPhase: string;
  responsibleAreaCode: string;
  responsibleAreaLabel: string;
  responsibleUserName: string | null;
  rootCauseCategory: FailureRootCause;
  rootCauseLabel: string;
  legalCitation: string;
  summary: string;
  correctiveAction: string;
  reworkHoursLost: number;
  budgetImpactedUsd: number;
  preventable: boolean;
  occurredAt: string;
}

export interface ProcessOptionForFailureDto {
  id: number;
  code: string;
  title: string;
  status: string;
  currentPhase: string;
  currentAreaCode: string;
  budgetUsd: number;
  fiscalYear: number;
  procedureType: string;
}

export interface OrgMemberOptionDto {
  userId: number;
  fullName: string;
  areaCode: string;
  areaLabel: string;
}

export interface FailureAnalyticsDashboardResponse {
  organization: {
    id: number;
    name: string;
    ruc: string;
  };
  canRecordFailures: boolean;
  featureEnabled: boolean;
  filters: {
    fiscalYear: number | null;
    availableYears: number[];
  };
  summary: {
    totalProcesses: number;
    activeProcesses: number;
    successfulProcesses: number;
    failedOrCancelledProcesses: number;
    successRatePct: number;
    failureRatePct: number;
    totalFailureEvents: number;
    preventableFailurePct: number;
    totalReworkHoursLost: number;
    totalInternalPolicyExtraHours: number;
    totalBudgetImpactedUsd: number;
  };
  statusDistribution: StatusDistributionItem[];
  byRootCause: BreakdownMetricItem[];
  byPhase: BreakdownMetricItem[];
  byArea: BreakdownMetricItem[];
  byProcedureType: BreakdownMetricItem[];
  responsibleBestPractices: ResponsibleBestPracticeItem[];
  recentFailureEvents: FailureEventRowDto[];
  curatedPractices: Array<{
    id: number;
    title: string;
    cpcCode: string;
    procedureType: string;
    lessonsLearned: string;
  }>;
  processes: ProcessOptionForFailureDto[];
  members: OrgMemberOptionDto[];
}

export interface SimplificationRecommendationDto {
  id: number;
  normativeDocumentId: number;
  recommendationCode: string;
  category: SimplificationCategory;
  categoryLabel: string;
  title: string;
  description: string;
  affectedAreas: string[];
  legalBasis: string;
  controlImpactCheck: string;
  estimatedHoursSaved: number;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  status: SimplificationStatus;
  statusLabel: string;
  decisionNote: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface InternalNormativeDocDto {
  id: number;
  title: string;
  docType: InternalPolicyDocType;
  docTypeLabel: string;
  resolutionNumber: string;
  effectiveDate: string | null;
  summary: string;
  rawContentText: string;
  workflowSteps: WorkflowStepDto[];
  complianceStatus: PolicyComplianceStatus;
  complianceLabel: string;
  findings: PolicyFindingDto[];
  baselineTotalHours: number;
  optimizedTotalHours: number;
  potentialHoursSaved: number;
  sha256Hash: string;
  uploadedByName: string;
  createdAt: string;
  recommendations: SimplificationRecommendationDto[];
}

export interface InternalPoliciesResponse {
  organization: {
    id: number;
    name: string;
    ruc: string;
  };
  canManagePolicies: boolean;
  canDecideRecommendations: boolean;
  featureEnabled: boolean;
  summary: {
    totalDocuments: number;
    conflictsDetected: number;
    observationsDetected: number;
    compatibleDocuments: number;
    totalBaselineHours: number;
    totalOptimizedHours: number;
    totalPotentialHoursSaved: number;
    appliedHoursSaved: number;
    pendingRecommendations: number;
    appliedRecommendations: number;
  };
  documents: InternalNormativeDocDto[];
}