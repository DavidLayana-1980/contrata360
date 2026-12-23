export interface DualClockMetrics {
  overallStatus: 'ON_TRACK' | 'SLA_AT_RISK' | 'SLA_BREACHED' | 'LEGAL_BREACHED';
  activeTaskCount: number;
  completedTaskCount: number;
  totalTaskCount: number;
  progressPct: number;
  breachedSlaTasks: number;
  breachedLegalTasks: number;
  bottleneckArea: string | null;
  nextSlaDueAt: string | null;
  nextLegalDueAt: string | null;
}

export interface ProcessListItem {
  id: number;
  organizationId: number | null;
  entityRuc: string | null;
  entityName: string | null;
  workScope: 'INSTITUTIONAL_WORK' | 'PERSONAL_DRAFT';
  originMode: 'ENTITY_DIRECT' | 'INDIVIDUAL_DIRECT' | 'CONSOLIDATED_FROM_INDIVIDUAL';
  code: string;
  soceCode: string | null;
  title: string;
  objectDescription: string;
  procedureType: string;
  procedureLabel: string;
  cpcCode: string;
  budgetUsd: number;
  fiscalYear: number;
  currentPhase: string;
  currentAreaCode: string;
  currentAreaLabel: string;
  isGenProcess: boolean;
  requiresSercop04Retention: boolean;
  internalPolicyExtraHours: number;
  status: string;
  participantCount: number;
  documentCount: number;
  returnsSummary: {
    legal: number;
    internalPolicy: number;
    open: number;
  };
  dualClock: DualClockMetrics;
  createdAt: string;
}

export interface ProcessParticipantItem {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  sercopCertNumber: string | null;
  sercopCertExpiresAt: string | null;
  areaCode: string;
  areaLabel: string;
  processRole: string;
  hasVote: boolean;
  sodExceptionApproved: boolean;
  sodExceptionJustification: string | null;
  assignedAt: string;
}

export interface ProcessTaskItem {
  id: number;
  phase: string;
  areaCode: string;
  areaLabel: string;
  title: string;
  parallelGroup: string | null;
  sequenceOrder: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'RETURNED' | 'COMPLETED' | 'BLOCKED';
  assignedUserId: number | null;
  enteredAt: string | null;
  completedAt: string | null;
  slaDueAt: string | null;
  legalDueAt: string | null;
}

export interface ProcessReturnItem {
  id: number;
  taskId: number | null;
  fromAreaCode: string;
  fromAreaLabel: string;
  toAreaCode: string;
  toAreaLabel: string;
  returnedByUserId: number;
  returnedByName: string;
  returnedByEmail: string;
  category: 'LEGAL' | 'INTERNAL_POLICY' | 'TECHNICAL_NUMERIC';
  normativeRuleId: number | null;
  ruleCode: string | null;
  ruleCitation: string | null;
  observedField: string;
  reason: string;
  requiredFix: string;
  extraHoursAdded: number;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ProcessDocumentItem {
  id: number;
  templateId: number | null;
  phase: string;
  docType: string;
  fileName: string;
  sha256Hash: string;
  version: number;
  hasElectronicSignature: boolean;
  createdAt: string;
}

export interface LegalRuleOption {
  id: number;
  ruleCode: string;
  citation: string;
  phase: string | null;
  literalText: string;
}

export interface ProcessDetailResponse {
  process: {
    id: number;
    organizationId: number | null;
    entityRuc: string | null;
    entityName: string | null;
    workScope: 'INSTITUTIONAL_WORK' | 'PERSONAL_DRAFT';
    originMode: 'ENTITY_DIRECT' | 'INDIVIDUAL_DIRECT' | 'CONSOLIDATED_FROM_INDIVIDUAL';
    code: string;
    soceCode: string | null;
    title: string;
    objectDescription: string;
    procedureType: string;
    procedureLabel: string;
    cpcCode: string;
    cpcJustification: string;
    budgetUsd: number;
    fiscalYear: number;
    currentPhase: string;
    currentAreaCode: string;
    currentAreaLabel: string;
    isGenProcess: boolean;
    awardedSupplierRuc: string | null;
    awardedSupplierName: string | null;
    requiresSercop04Retention: boolean;
    internalPolicyExtraHours: number;
    status: string;
    createdAt: string;
  };
  organization: {
    id: number | null;
    name: string;
    ruc: string | null;
    entitySizeMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3';
    internalSlaConfig: Record<string, number>;
    holidayCalendar: string[];
  };
  dualClock: DualClockMetrics;
  participants: ProcessParticipantItem[];
  availableUsers: Array<{
    userId: number;
    fullName: string;
    email: string;
    sercopCertNumber: string | null;
  }>;
  tasks: ProcessTaskItem[];
  returns: ProcessReturnItem[];
  documents: ProcessDocumentItem[];
  legalRules: LegalRuleOption[];
}

export interface AntivirusFinding {
  severity: 'FAIL' | 'WARN' | 'INFO';
  code: string;
  message: string;
  citation?: string;
}

export interface DocumentTemplateItem {
  id: number;
  organizationId: number | null;
  docType: string;
  name: string;
  isoCode: string | null;
  isOfficialSercopInalterable: boolean;
  storageKey: string | null;
  mappedVariables: string[];
  antivirusStatus: 'PASS' | 'WARN' | 'FAIL';
  antivirusFindings: AntivirusFinding[];
  updatedAt: string;
}

export interface StandardTemplateVariable {
  key: string;
  label: string;
  example: string;
}

export const PHASE_LABELS: Record<string, string> = {
  PREPARATORIA: 'Fase Preparatoria',
  PRECONTRACTUAL: 'Fase Precontractual',
  CONTRACTUAL: 'Fase Contractual',
  CIERRE_EVALUACION: 'Cierre y Evaluación',
};

export const ENTITY_AREAS: Array<{ code: string; label: string }> = [
  { code: 'REQUIRENTE', label: 'Área Requirente' },
  { code: 'PLANIFICACION_PAC', label: 'Planificación / PAC' },
  { code: 'COMPRAS_PUBLICAS', label: 'Compras Públicas' },
  { code: 'FINANCIERO_PRESUPUESTO', label: 'Financiero / Presupuesto' },
  { code: 'JURIDICO', label: 'Jurídico / Procuraduría' },
  { code: 'COMISION_TECNICA', label: 'Comisión Técnica' },
  { code: 'MAXIMA_AUTORIDAD', label: 'Máxima Autoridad / Delegado' },
  { code: 'ADMINISTRADOR_CONTRATO', label: 'Administrador de Contrato' },
  { code: 'FISCALIZADOR', label: 'Fiscalizador de Obra' },
  { code: 'TECNICO_RECEPCION', label: 'Técnico No Interviniente (Recepción)' },
  { code: 'GUARDALMACEN_BODEGA', label: 'Guardalmacén / Bodega' },
  { code: 'CONTABILIDAD_TESORERIA', label: 'Contabilidad / Tesorería' },
  { code: 'AUDITORIA_INTERNA', label: 'Auditoría Interna' },
];

export const DOC_TYPES: Array<{ code: string; label: string }> = [
  { code: 'INFORME_NECESIDAD', label: 'Informe de Necesidad' },
  { code: 'TDR_ESPECIFICACIONES', label: 'TDR / Especificaciones Técnicas' },
  { code: 'ESTUDIO_MERCADO', label: 'Estudio de Mercado' },
  { code: 'PLIEGOS_INSTITUCIONALES', label: 'Pliegos / Condiciones Particulares' },
  { code: 'RESOLUCION_INICIO', label: 'Resolución de Inicio' },
  { code: 'CONTRATO', label: 'Minuta / Contrato' },
  { code: 'ACTA_RECEPCION', label: 'Acta de Entrega-Recepción' },
];

export interface ProcessJustifiedExceptionRecord {
  id: string;
  phase: string;
  stepCode: string;
  stepLabel: string;
  reason: string;
  legalBasis: string;
  evidenceRef?: string | null;
  recordedByUserId: number;
  recordedByName: string;
  recordedAt: string;
}

export interface ProcessCalculatorSnapshotRecord {
  calculatorId: string;
  label: string;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  formulaSummary: string;
  appliedByUserId: number;
  appliedByName: string;
  appliedAt: string;
}

export interface ProcessSourceOfTruth {
  versionNumber?: number;
  executionDays?: number | null;
  executionDayType?: 'HABILES' | 'CALENDARIO';
  budgetPartida?: string | null;
  budgetCertNumber?: string | null;
  budgetCertAmountUsd?: number | null;
  pacItemCode?: string | null;
  advancePct?: number | null;
  awardedAmountUsd?: number | null;
  contractAmountUsd?: number | null;
  contractNumber?: string | null;
  supplierLegalRep?: string | null;
  requestingUnitName?: string | null;
  requestingUnitLead?: string | null;
  requestingUnitLeadCedula?: string | null;
  commissionLead?: string | null;
  contractAdminName?: string | null;
  contractAdminCedula?: string | null;
  receptionRequestedAt?: string | null;
  receptionDeadlineDays?: number | null;
  conflictOfInterestDeclaredAt?: string | null;
  conflictOfInterestDeclaredBy?: string | null;
  customMetadata?: Record<string, string>;
  justifiedExceptions?: ProcessJustifiedExceptionRecord[];
  calculatorSnapshots?: Record<string, ProcessCalculatorSnapshotRecord>;
  lastEditedAt?: string | null;
  lastEditedPhase?: string | null;
}