export type GuaranteeType = 'FIEL_CUMPLIMIENTO' | 'BUEN_USO_ANTICIPO' | 'GARANTIA_TECNICA';
export type GuaranteeStatus = 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED' | 'RELEASED' | 'EXECUTED';
export type InstallmentStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'TECH_APPROVED'
  | 'ADMIN_APPROVED'
  | 'PAID'
  | 'OBSERVED';
export type ReceptionActType = 'PARCIAL' | 'PROVISIONAL' | 'DEFINITIVA' | 'UNICA';

export const GUARANTEE_TYPE_LABELS: Record<GuaranteeType, string> = {
  FIEL_CUMPLIMIENTO: 'Fiel Cumplimiento (5%)',
  BUEN_USO_ANTICIPO: 'Buen Uso del Anticipo (100%)',
  GARANTIA_TECNICA: 'Garantía Técnica',
};

export const GUARANTEE_STATUS_LABELS: Record<GuaranteeStatus, string> = {
  ACTIVE: 'Vigente',
  EXPIRING_SOON: 'Por vencer (≤15 días)',
  EXPIRED: 'Vencida (riesgo CGE)',
  RELEASED: 'Devuelta / Liberada',
  EXECUTED: 'Ejecutada',
};

export const INSTALLMENT_STATUS_LABELS: Record<InstallmentStatus, string> = {
  DRAFT: 'Borrador',
  SUBMITTED: 'Presentada',
  TECH_APPROVED: 'Aval Técnico / Fiscalización',
  ADMIN_APPROVED: 'Aprobada por Administrador',
  PAID: 'Pagada (CUR BCE)',
  OBSERVED: 'Observada / Devuelta',
};

export const RECEPTION_ACT_TYPE_LABELS: Record<ReceptionActType, string> = {
  PARCIAL: 'Recepción Parcial',
  PROVISIONAL: 'Recepción Provisional',
  DEFINITIVA: 'Recepción Definitiva',
  UNICA: 'Recepción Única',
};

export interface ContractGuaranteeDto {
  id: number;
  processId: number;
  guaranteeType: GuaranteeType;
  policyNumber: string;
  issuerName: string;
  amountUsd: number;
  coveragePct: number;
  issuedAt: string;
  expiresAt: string;
  status: GuaranteeStatus;
  effectiveStatus: GuaranteeStatus;
  daysUntilExpiry: number;
  renewalAlertDays: number;
  custodyNotes: string;
  releasedAt: string | null;
  createdAt: string;
}

export interface ContractInstallmentDto {
  id: number;
  processId: number;
  installmentNumber: number;
  title: string;
  deliverableSummary: string;
  dueDate: string;
  deliveredAt: string | null;
  delayDays: number;
  netAmountUsd: number;
  ivaRatePct: number;
  ivaAmountUsd: number;
  dailyPenaltyPerMil: number;
  penaltyAmountUsd: number;
  sercop04RetentionUsd: number;
  advanceAmortizationUsd: number;
  payableTotalUsd: number;
  supplierInvoiceNumber: string | null;
  bceCurReference: string | null;
  status: InstallmentStatus;
  observationNote: string | null;
  paidAt: string | null;
  integritySha256: string;
  createdAt: string;
}

export interface ContractReceptionActDto {
  id: number;
  processId: number;
  actType: ReceptionActType;
  actNumber: string;
  signedAt: string;
  contractAdminUserId: number;
  contractAdminName: string;
  nonInterveningTechUserId: number | null;
  nonInterveningTechName: string | null;
  warehouseUserId: number | null;
  warehouseName: string | null;
  sodVerifiedNci401: boolean;
  sodVerificationNote: string;
  technicalConformitySummary: string;
  economicLiquidationJson: {
    contractBudgetUsd: number;
    totalNetBilledUsd: number;
    totalPenaltiesUsd: number;
    totalSercop04RetentionUsd: number;
    totalPaidUsd: number;
    remainingBalanceUsd: number;
  };
  sha256Hash: string;
  createdAt: string;
}

export interface ContractSummaryDto {
  contractBudgetUsd: number;
  requiresSercop04Retention: boolean;
  totalNetBilledUsd: number;
  totalIvaUsd: number;
  totalPenaltiesUsd: number;
  totalSercop04RetentionUsd: number;
  totalAdvanceAmortizedUsd: number;
  totalPayableUsd: number;
  totalPaidUsd: number;
  remainingBudgetUsd: number;
  executionPct: number;
  penaltyPctOfBudget: number;
  penaltyTerminationRisk: boolean; // >= 5% del monto del contrato (LOSNCP Art. 94)
  activeGuaranteesCount: number;
  expiringOrExpiredGuaranteesCount: number;
  hasFinalReceptionAct: boolean;
  readyForClosure: boolean;
  closureBlockers: string[];
}

export interface ContractExecutionWorkspaceResponse {
  process: {
    id: number;
    code: string;
    soceCode: string | null;
    title: string;
    procedureLabel: string;
    cpcCode: string;
    budgetUsd: number;
    status: string;
    currentPhase: string;
    awardedSupplierName: string | null;
    awardedSupplierRuc: string | null;
    requiresSercop04Retention: boolean;
  };
  accessRole: 'ENTITY_OR_OWNER' | 'SUPPLIER_CONTRACTOR';
  summary: ContractSummaryDto;
  guarantees: ContractGuaranteeDto[];
  installments: ContractInstallmentDto[];
  receptionActs: ContractReceptionActDto[];
  availableSigners: Array<{
    userId: number;
    fullName: string;
    email: string;
    areaCode: string;
    processRole: string;
  }>;
}

export interface ForensicIntegrityReportDto {
  verifiedAt: string;
  processId: number;
  processCode: string;
  overallStatus: 'VERIFIED_INTACT' | 'WARNINGS_FOUND' | 'TAMPER_DETECTED';
  certificateSha256: string;
  roleSubmissionChain: {
    totalSubmissions: number;
    areasChecked: number;
    brokenLinks: Array<{
      submissionId: number;
      areaCode: string;
      versionNumber: number;
      reason: string;
    }>;
    intact: boolean;
  };
  sealedArtifacts: {
    processDocumentsCount: number;
    installmentsCount: number;
    receptionActsCount: number;
    auditLogEventsCount: number;
    invalidInstallmentHashes: number[];
    invalidAuditLogIds: number[];
  };
  normativeControls: {
    sodParticipantsCount: number;
    hasDefinitiveReceptionAct: boolean;
    allReceptionActsSodVerified: boolean;
    sercop04RetentionCompliant: boolean;
  };
  warnings: string[];
}