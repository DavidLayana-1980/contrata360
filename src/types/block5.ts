import type { OrganizationSriProfileDto } from './workspace.ts';

export type VaultFolderCode =
  | '01_LEGAL_CORPORATIVO'
  | '02_HABILITACION_SERCOP'
  | '03_CUMPLIMIENTO_FISCAL_LABORAL'
  | '04_FINANCIERO_PATRIMONIAL'
  | '05_EXPERIENCIA_TECNICA'
  | '06_PROCESO_ESPECIFICO';

export type VaultReusabilityScope =
  | 'REUSABLE_PERMANENT'
  | 'REUSABLE_PERIODIC'
  | 'PROCESS_SPECIFIC';

export interface VaultFolderSummaryDto {
  code: VaultFolderCode;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
  defaultScope: VaultReusabilityScope;
  defaultValidityDays: number | null;
  totalCount: number;
  validCount: number;
  expiringCount: number;
  expiredCount: number;
}

export interface VaultItemVersionDto {
  id: number;
  vaultItemId: number;
  versionNumber: number;
  title: string;
  fileName: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  hasFile: boolean;
  sha256Hash: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  replacedReason: string | null;
  archivedAt: string;
}

export interface VaultExpiryDashboardDto {
  expiredCount: number;
  critical7dCount: number;
  warning30dCount: number;
  reusableValidCount: number;
  processSpecificCount: number;
  nextExpiringItem: {
    id: number;
    title: string;
    category: string;
    folderCode: VaultFolderCode;
    expiresAt: string;
    daysRemaining: number;
  } | null;
}

export interface NotificationPreferencesDto {
  organizationId: number;
  userId: number;
  emailEnabled: boolean;
  emailAddress: string | null;
  whatsappEnabled: boolean;
  whatsappPhoneE164: string | null;
  alertDaysBefore: number[];
  includeExpiredDigest: boolean;
  lopdpOptIn: boolean;
  lopdpConsentVersion: string;
  lopdpConsentedAt: string | null;
  lopdpRevokedAt: string | null;
  updatedAt: string | null;
  providersConfigured: {
    email: boolean;
    whatsapp: boolean;
  };
}

export interface EvaluatedAlertCandidateDto {
  vaultItemId: number;
  title: string;
  category: string;
  folderCode: string;
  expiresAt: string;
  daysRemaining: number;
  thresholdMatched: number;
  severity: 'EXPIRED' | 'CRITICAL_7D' | 'WARNING_15D' | 'NOTICE_30D';
}

export interface ExpirationAlertDispatchDto {
  id: number;
  vaultItemId: number;
  channel: string;
  recipientMasked: string;
  thresholdDays: number;
  daysRemaining: number;
  status: string;
  providerName: string;
  messagePreview: string;
  errorMessage: string | null;
  dispatchedAt: string;
}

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
  folderCode: VaultFolderCode;
  reusabilityScope: VaultReusabilityScope;
  title: string;
  fileName: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  hasFile: boolean;
  currentVersion: number;
  archivedVersionsCount: number;
  validityDays: number | null;
  daysRemaining: number | null;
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
  folders: VaultFolderSummaryDto[];
  expiryDashboard: VaultExpiryDashboardDto;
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
  defaultFolder: VaultFolderCode;
  defaultValidityDays: number | null;
}> = [
  {
    code: 'RUP',
    label: 'RUP (SERCOP)',
    hint: 'Incluye tus CPCs habilitados para cruce automático',
    defaultFolder: '02_HABILITACION_SERCOP',
    defaultValidityDays: null,
  },
  {
    code: 'RUC',
    label: 'RUC activo (SRI)',
    hint: 'Actividad económica concordante',
    defaultFolder: '01_LEGAL_CORPORATIVO',
    defaultValidityDays: null,
  },
  {
    code: 'SRI',
    label: 'Cumplimiento Tributario SRI',
    hint: 'Certificado al día sin deuda en firme (vigencia típica 30 días)',
    defaultFolder: '03_CUMPLIMIENTO_FISCAL_LABORAL',
    defaultValidityDays: 30,
  },
  {
    code: 'IESS',
    label: 'Cumplimiento Patronal IESS',
    hint: 'Sin mora ni glosas patronales (vigencia típica 30 días)',
    defaultFolder: '03_CUMPLIMIENTO_FISCAL_LABORAL',
    defaultValidityDays: 30,
  },
  {
    code: 'PERFIL_INTEGRIDAD',
    label: 'Perfil de Integridad 2026',
    hint: 'Declaración vigente SERCOP (vigencia típica 180 días)',
    defaultFolder: '01_LEGAL_CORPORATIVO',
    defaultValidityDays: 180,
  },
  {
    code: 'NOMBRAMIENTO',
    label: 'Nombramiento / Rep. Legal',
    hint: 'Inscrito en Registro Mercantil',
    defaultFolder: '01_LEGAL_CORPORATIVO',
    defaultValidityDays: null,
  },
  {
    code: 'EXPERIENCIA',
    label: 'Experiencia Certificada',
    hint: 'Actas entrega-recepción definitivas / facturas',
    defaultFolder: '05_EXPERIENCIA_TECNICA',
    defaultValidityDays: null,
  },
  {
    code: 'FINANCIERO',
    label: 'Estados Financieros / IR',
    hint: 'Patrimonio e índices financieros (vigencia anual 365 días)',
    defaultFolder: '04_FINANCIERO_PATRIMONIAL',
    defaultValidityDays: 365,
  },
  {
    code: 'TECNICO',
    label: 'Respaldos Técnicos / Equipo',
    hint: 'Títulos SENESCYT, matrículas, fichas',
    defaultFolder: '05_EXPERIENCIA_TECNICA',
    defaultValidityDays: null,
  },
];

export const VAULT_FOLDERS_UI: Array<{
  code: VaultFolderCode;
  label: string;
  shortLabel: string;
  defaultScope: VaultReusabilityScope;
}> = [
  {
    code: '01_LEGAL_CORPORATIVO',
    label: '01. Legal y Corporativo',
    shortLabel: 'Legal',
    defaultScope: 'REUSABLE_PERMANENT',
  },
  {
    code: '02_HABILITACION_SERCOP',
    label: '02. Habilitación SERCOP / RUP',
    shortLabel: 'RUP / CPC',
    defaultScope: 'REUSABLE_PERMANENT',
  },
  {
    code: '03_CUMPLIMIENTO_FISCAL_LABORAL',
    label: '03. Cumplimiento SRI / IESS',
    shortLabel: 'SRI / IESS',
    defaultScope: 'REUSABLE_PERIODIC',
  },
  {
    code: '04_FINANCIERO_PATRIMONIAL',
    label: '04. Financiero y Patrimonial',
    shortLabel: 'Financiero',
    defaultScope: 'REUSABLE_PERIODIC',
  },
  {
    code: '05_EXPERIENCIA_TECNICA',
    label: '05. Experiencia, Personal y Equipo',
    shortLabel: 'Experiencia',
    defaultScope: 'REUSABLE_PERMANENT',
  },
  {
    code: '06_PROCESO_ESPECIFICO',
    label: '06. Específicos de Proceso SOCE',
    shortLabel: 'Por Proceso',
    defaultScope: 'PROCESS_SPECIFIC',
  },
];

// ============================================================================
// BLOQUE 17: GUÍA "CERO ABANDONO" SRI/RUP + COPILOTO OFERTAS + FIRMAEC
// ============================================================================

export type EnablementStepCode =
  | 'STEP_01_RUC_SRI'
  | 'STEP_02_CUMPLIMIENTO_SRI_IESS'
  | 'STEP_03_FIRMA_ELECTRONICA'
  | 'STEP_04_REGISTRO_RUP_SERCOP'
  | 'STEP_05_PERFIL_INTEGRIDAD'
  | 'STEP_06_BOVEDA_HABILITANTE'
  | 'STEP_07_PRIMERA_OFERTA_FIRMAEC';

export interface EnablementStepStateDto {
  code: EnablementStepCode;
  order: number;
  phase: 'SRI' | 'FIRMA_EC' | 'SERCOP_RUP' | 'SOCE_OFERTA';
  title: string;
  estimatedMinutes: number;
  summary: string;
  officialPortalLabel: string;
  officialPortalUrl: string;
  commonTrapWarning: string;
  checklistActions: string[];
  internalTargetTab: 'vault' | 'copilot' | 'bids';
  internalActionLabel: string;
  autoCompleted: boolean;
  autoReason: string | null;
  manualCompleted: boolean;
  completed: boolean;
  notes: string;
}

export interface SupplierEnablementGuideDto {
  organizationId: number;
  organizationName: string;
  organizationRuc: string;
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  remainingEstimatedMinutes: number;
  nextRecommendedStepCode: EnablementStepCode | null;
  nextRecommendedStepTitle: string | null;
  targetFirstBidDate: string | null;
  steps: EnablementStepStateDto[];
  updatedAt: string | null;
}

export interface OfferAnnexDraftDto {
  id: string;
  code: string;
  title: string;
  mandatory: boolean;
  requiresFirmaEc: boolean;
  sourceReference: string;
  content: string;
  updatedAt: string;
}

export interface OfferPliegoExtractedSpecDto {
  soceCode: string | null;
  entityName: string | null;
  processTitle: string | null;
  procedureType: string | null;
  cpcCode: string | null;
  budgetUsd: number | null;
  deliveryDays: number | null;
  offerValidityDays: number | null;
  paymentTerms: string | null;
  questionsDeadline: string | null;
  submissionDeadline: string | null;
  technicalRequirements: string[];
  experienceRequirements: string[];
  evaluationCriteria: string[];
  requiredGuarantees: string[];
  criticalAlerts: Array<{
    severity: 'HIGH' | 'MEDIUM' | 'INFO';
    title: string;
    detail: string;
  }>;
  summary: string;
}

export interface FirmaEcFileVerificationDto {
  fileName: string;
  extension: string;
  sizeBytes: number;
  sha256Hash: string;
  isPdf: boolean;
  signatureDetected: boolean;
  signatureCount: number;
  byteRangeValid: boolean;
  trailingBytesAfterSig: number;
  subFilters: string[];
  signerHint: string | null;
  issuerHint: string | null;
  ecuadorCaDetected: string | null;
  signingTimeHint: string | null;
  status:
    | 'SIGNED_VALID_STRUCTURE'
    | 'SIGNED_WITH_WARNINGS'
    | 'UNSIGNED_PDF'
    | 'TAMPERED_OR_INVALID'
    | 'NON_PDF_FILE';
  findings: string[];
}

export interface FirmaEcVerificationReportDto {
  packageFileName: string;
  packageType: 'PDF' | 'ZIP';
  packageSha256: string;
  totalFiles: number;
  pdfFilesCount: number;
  signedPdfCount: number;
  unsignedPdfCount: number;
  invalidOrTamperedCount: number;
  verdict: 'READY_FOR_SOCE' | 'WARNINGS' | 'BLOCKED';
  summary: string;
  verifiedAt: string;
  files: FirmaEcFileVerificationDto[];
}

export interface SupplierOfferPackageDto {
  id: number;
  supplierOrgId: number;
  bidAnalysisId: number | null;
  soceCode: string;
  entityName: string;
  processTitle: string;
  procedureType: string;
  cpcCode: string;
  budgetUsd: number;
  sourceFileName: string | null;
  sourceSha256Hash: string | null;
  extractionModel: string;
  extractedSpec: OfferPliegoExtractedSpecDto;
  annexDrafts: OfferAnnexDraftDto[];
  firmaEcVerification: FirmaEcVerificationReportDto | null;
  status: 'DRAFT' | 'ANNEXES_READY' | 'FIRMAEC_VERIFIED';
  createdAt: string;
  updatedAt: string;
}