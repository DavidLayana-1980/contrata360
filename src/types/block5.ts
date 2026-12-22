import type { OrganizationSriProfileDto } from './workspace.ts';

export interface SupplierVaultItemDto {
  id: number;
  supplierOrgId: number;
  category:
    | 'RUP'
    | 'RUC'
    | 'SRI'
    | 'IESS'
    | 'PERFIL_INTEGRIDAD'
    | 'NOMBRAMIENTO'
    | 'EXPERIENCIA'
    | 'FINANCIERO'
    | 'TECNICO';
  title: string;
  fileName: string | null;
  sha256Hash: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'NOT_APPLICABLE';
  metadataJson: Record<string, unknown>;
  updatedAt: string;
}

export interface SupplierVaultResponse {
  organization: { id: number; name: string; ruc: string; type: string } | null;
  sriProfile?: OrganizationSriProfileDto | null;
  items: SupplierVaultItemDto[];
  rupEnabledCpcs: string[];
  summary: {
    total: number;
    valid: number;
    expiringSoon: number;
    expired: number;
    rupEnabledCpcsCount: number;
  };
}

export interface ParsedRupCertificateDto {
  rucDetected: string | null;
  rupStatus: 'HABILITADO' | 'NO_HABILITADO' | 'PENDIENTE_VERIFICACION';
  rupNumber: string | null;
  issuedAt: string | null;
  enabledCpcs: string[];
  rawTextLength: number;
  rawPreview: string;
  parserSource: 'PDF_SERCOP' | 'TEXT_PASTE';
  warnings: string[];
}

export interface BidRequirementItemDto {
  id: string;
  code: string;
  category: string;
  title: string;
  mandatory: boolean;
  vaultStatus: 'READY' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'CPC_MISMATCH' | 'MANUAL';
  matchedVaultTitle: string | null;
  detail: string;
  checked: boolean;
}

export interface BidEvaluationParamDto {
  id: string;
  criterion: string;
  method: 'CUMPLE_NO_CUMPLE' | 'PUNTAJE' | 'PUJA_ECONOMICA' | 'VERIFICACION';
  weightHint: string;
  notes: string;
}

export interface BidRiskAlertDto {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  code: string;
  title: string;
  detail: string;
  citation: string;
  recommendedAction: 'PREGUNTAR_SOCE' | 'AJUSTAR_OFERTA' | 'EVALUAR_NO_GO' | 'REGULARIZAR_BOVEDA';
}

export interface GeneratedSoceQuestionDto {
  id: string;
  topic: string;
  questionText: string;
  legalBasis: string;
}

export interface BidFieldOverrideRecordDto {
  field: 'soceCode' | 'cpcCode' | 'budgetUsd' | 'procedureType' | 'entityName';
  previousValue: string;
  newValue: string;
  reason: string;
  level: 'LEVEL_2_PLIEGO';
  actorUserId: number;
  actorName: string;
  overriddenAt: string;
}

export interface BidRiskOverrideRecordDto {
  requirementId: string;
  requirementCode: string;
  vaultStatus: string;
  reason: string;
  level: 'LEVEL_3_HARD_LOCK';
  actorUserId: number;
  actorName: string;
  overriddenAt: string;
}

export interface BidFieldLocksDto {
  frozenAt?: string | null;
  frozenByDecision?: 'SUBMITTED' | 'AWARDED' | null;
  frozenByUserId?: number | null;
  overrides?: BidFieldOverrideRecordDto[];
  riskOverrides?: BidRiskOverrideRecordDto[];
}

export interface BidAnalysisDto {
  id: number;
  supplierOrgId: number;
  soceCode: string;
  entityName: string;
  processTitle: string;
  procedureType: string;
  cpcCode: string;
  budgetUsd: number;
  decision: 'ANALYZING' | 'GO' | 'NO_GO' | 'SUBMITTED' | 'AWARDED' | 'NOT_AWARDED';
  goNoGoReason: string | null;
  requirementsMatrix: BidRequirementItemDto[];
  evaluationParams: BidEvaluationParamDto[];
  riskAlerts: BidRiskAlertDto[];
  generatedQuestions: GeneratedSoceQuestionDto[];
  fieldLocks?: BidFieldLocksDto;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeEntryDto {
  id: number;
  organizationId: number | null;
  scope: 'PRIVATE_ORG' | 'CURATED_COMMUNITY';
  cpcCode: string;
  procedureType: string;
  procedureLabel: string;
  title: string;
  summary: string;
  lessonsLearned: string;
  isAnonymizedVerified: boolean;
  createdAt: string;
}

export interface AuditLogItemDto {
  id: number;
  processId: number | null;
  action: string;
  entityType: string;
  entityId: string;
  actorAreaCode: string | null;
  actorAreaLabel: string | null;
  actorEmail: string | null;
  actorName: string | null;
  payloadHash: string;
  detailsJson: Record<string, unknown>;
  createdAt: string;
}

export interface AuditDossierResponse {
  generatedAt: string;
  platform: string;
  standard: string;
  dossierIntegrityHash: string;
  organization: {
    id: number | null;
    name: string;
    ruc: string | null;
    entitySizeMode: string;
  };
  process: {
    id: number;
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
    currentAreaLabel: string;
    requiresSercop04Retention: boolean;
    internalPolicyExtraHours: number;
    status: string;
    createdAt: string;
  };
  complianceSummary: {
    sodParticipantsCount: number;
    sodExceptionsCount: number;
    voiceNoVoteCount: number;
    dualClockStatus: string;
    progressPct: number;
    completedTasks: number;
    totalTasks: number;
    legalReturnsCount: number;
    internalPolicyReturnsCount: number;
    technicalReturnsCount: number;
    internalPolicyExtraHours: number;
    sealedDocumentsCount: number;
    auditEventsCount: number;
  };
  participants: Array<{
    id: number;
    fullName: string;
    email: string;
    areaLabel: string;
    processRole: string;
    hasVote: boolean;
    sodExceptionApproved: boolean;
    sodExceptionJustification: string | null;
    assignedAt: string;
  }>;
  tasks: Array<{
    id: number;
    sequenceOrder: number;
    phase: string;
    areaLabel: string;
    title: string;
    status: string;
    slaDueAt: string | null;
    legalDueAt: string | null;
    completedAt: string | null;
  }>;
  returns: Array<{
    id: number;
    fromAreaLabel: string;
    toAreaLabel: string;
    category: string;
    ruleCitation: string | null;
    observedField: string;
    reason: string;
    extraHoursAdded: number;
    resolvedAt: string | null;
    createdAt: string;
  }>;
  documents: Array<{
    id: number;
    phase: string;
    docType: string;
    fileName: string;
    version: number;
    sha256Hash: string;
    createdAt: string;
  }>;
  contractExecution?: {
    contractBudgetUsd: number;
    requiresSercop04Retention: boolean;
    totalNetBilledUsd: number;
    totalPenaltiesUsd: number;
    totalSercop04RetentionUsd: number;
    totalPaidUsd: number;
    executionPct: number;
    penaltyPctOfBudget: number;
    penaltyTerminationRisk: boolean;
    activeGuaranteesCount: number;
    expiringOrExpiredGuaranteesCount: number;
    hasFinalReceptionAct: boolean;
    readyForClosure: boolean;
    closureBlockers: string[];
  };
  auditTrail: AuditLogItemDto[];
}

export const VAULT_CATEGORIES: Array<{
  code: SupplierVaultItemDto['category'];
  label: string;
  hint: string;
}> = [
  { code: 'RUP', label: 'RUP (SERCOP)', hint: 'Incluye tus CPCs habilitados para cruce automático' },
  { code: 'RUC', label: 'RUC activo (SRI)', hint: 'Actividad económica concordante' },
  { code: 'SRI', label: 'Cumplimiento Tributario SRI', hint: 'Certificado al día sin deuda en firme' },
  { code: 'IESS', label: 'Cumplimiento Patronal IESS', hint: 'Sin mora ni glosas patronales' },
  { code: 'PERFIL_INTEGRIDAD', label: 'Perfil de Integridad 2026', hint: 'Declaración vigente SERCOP' },
  { code: 'NOMBRAMIENTO', label: 'Nombramiento / Rep. Legal', hint: 'Inscrito en Registro Mercantil' },
  { code: 'EXPERIENCIA', label: 'Experiencia Certificada', hint: 'Actas entrega-recepción / facturas' },
  { code: 'FINANCIERO', label: 'Estados Financieros / IR', hint: 'Patrimonio e índices financieros' },
  { code: 'TECNICO', label: 'Respaldos Técnicos / Equipo', hint: 'Títulos SENESCYT, matrículas, fichas' },
];