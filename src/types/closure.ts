import type { FoliatedDossierItem } from '../db/schema.ts';

export type ContractModificationType =
  | 'CONTRATO_COMPLEMENTARIO'
  | 'DIFERENCIA_CANTIDADES'
  | 'ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE'
  | 'PRORROGA_PLAZO'
  | 'SUSPENSION_PLAZO';

export type ContractModificationStatus =
  | 'DRAFT'
  | 'APPROVED'
  | 'REJECTED_OVER_CAP'
  | 'EXECUTED';

export type ContractTerminationType =
  | 'CUMPLIMIENTO_OBLIGACIONES'
  | 'MUTUO_ACUERDO'
  | 'SENTENCIA_LAUDO'
  | 'UNILATERAL_ENTIDAD';

export type ContractTerminationStatus =
  | 'NOTICE_10_DAYS_ISSUED'
  | 'IN_LIQUIDATION'
  | 'RESOLVED'
  | 'ARCHIVED';

export type DossierIntegrityStatus =
  | 'VERIFIED_INTACT'
  | 'WARNING_INCOMPLETE'
  | 'TAMPER_DETECTED';

export const MODIFICATION_TYPE_LABELS: Record<ContractModificationType, string> = {
  CONTRATO_COMPLEMENTARIO: 'Contrato Complementario (Art. 87 · Tope 8%)',
  DIFERENCIA_CANTIDADES: 'Diferencia en Cantidades (Art. 88 · Tope 5%)',
  ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE: 'Orden de Trabajo Costo + % (Art. 89 · Tope 2%)',
  PRORROGA_PLAZO: 'Prórroga de Plazo (Art. 289 RGLOSNCP · 0% monto)',
  SUSPENSION_PLAZO: 'Suspensión de Plazo (Fuerza Mayor · 0% monto)',
};

export const MODIFICATION_STATUS_LABELS: Record<ContractModificationStatus, string> = {
  DRAFT: 'Borrador técnico',
  APPROVED: 'Aprobada / Vigente',
  REJECTED_OVER_CAP: 'Bloqueada (supera tope legal)',
  EXECUTED: 'Ejecutada',
};

export const TERMINATION_TYPE_LABELS: Record<ContractTerminationType, string> = {
  CUMPLIMIENTO_OBLIGACIONES: 'Cumplimiento de Obligaciones (Art. 92 num. 1)',
  MUTUO_ACUERDO: 'Mutuo Acuerdo (Art. 93)',
  SENTENCIA_LAUDO: 'Sentencia o Laudo Ejecutoriado (Art. 92 num. 3)',
  UNILATERAL_ENTIDAD: 'Terminación Unilateral (Arts. 94–95 · 10 días término)',
};

export const TERMINATION_STATUS_LABELS: Record<ContractTerminationStatus, string> = {
  NOTICE_10_DAYS_ISSUED: 'Notificación previa 10 días (Art. 95)',
  IN_LIQUIDATION: 'En liquidación técnico-económica',
  RESOLVED: 'Resuelta y notificada',
  ARCHIVED: 'Archivada en expediente CGE',
};

export const DOSSIER_INTEGRITY_LABELS: Record<DossierIntegrityStatus, string> = {
  VERIFIED_INTACT: 'Cadena íntegra verificada (SHA-256)',
  WARNING_INCOMPLETE: 'Expediente con folios pendientes',
  TAMPER_DETECTED: 'Inconsistencia detectada en cadena SHA-256',
};

export const DOSSIER_PHASE_LABELS: Record<FoliatedDossierItem['phase'], string> = {
  PREPARATORIA: 'Fase Preparatoria (PAC / Mercado)',
  PRECONTRACTUAL: 'Fase Precontractual (Comisión / Actas)',
  GOBERNANZA_SOD: 'Gobernanza Multi-Área (SHA-256)',
  CONTRACTUAL: 'Ejecución Contractual (DE 461 / NCI 401)',
  CIERRE_CGE: 'Modificaciones, Terminación y Cierre CGE',
};

export interface ContractModificationDto {
  id: number;
  processId: number;
  modificationNumber: string;
  modificationType: ContractModificationType;
  legalCitation: string;
  originalBudgetUsd: number;
  deltaAmountUsd: number;
  cumulativePct: number;
  legalCapPct: number;
  exceedsLegalCap: boolean;
  deltaDays: number;
  justification: string;
  budgetCertNumber: string | null;
  guaranteeReinforcementRequired: boolean;
  status: ContractModificationStatus;
  sha256Hash: string;
  createdByName: string;
  approvedByName: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface ContractTerminationDto {
  id: number;
  processId: number;
  terminationNumber: string;
  terminationType: ContractTerminationType;
  legalCitation: string;
  causalSummary: string;
  priorNoticeIssuedAt: string | null;
  priorNoticeDueAt: string | null;
  noticeDaysRemaining: number | null;
  contractorDefenseText: string | null;
  economicLiquidationSummary: string;
  pendingBalanceUsd: number;
  penaltiesAppliedUsd: number;
  executeGuarantees: boolean;
  notifySercopIncumplido: boolean;
  resolutionNumber: string | null;
  status: ContractTerminationStatus;
  sha256Hash: string;
  issuedByName: string;
  resolvedAt: string | null;
  createdAt: string;
}

export interface ElectronicDossierExportDto {
  id: number;
  processId: number;
  folioCode: string;
  totalFolios: number;
  verifiedHashesCount: number;
  brokenChainCount: number;
  integrityStatus: DossierIntegrityStatus;
  manifest: FoliatedDossierItem[];
  rootMerkleSha256: string;
  exportedByName: string;
  createdAt: string;
}

export interface ModificationCapUtilizationDto {
  modificationType: ContractModificationType;
  label: string;
  legalCapPct: number;
  usedAmountUsd: number;
  usedPct: number;
  remainingPct: number;
}

export interface ExecutiveProcessPortfolioRow {
  id: number;
  code: string;
  title: string;
  procedureType: string;
  procedureLabel: string;
  currentPhase: string;
  status: string;
  budgetUsd: number;
  awardedSupplierName: string | null;
  de461Applies: boolean;
  modificationsCount: number;
  terminationsCount: number;
  latestDossierStatus: DossierIntegrityStatus | null;
  latestDossierFolios: number;
  updatedAt: string;
}

export interface ExecutiveDashboardResponse {
  scopeLabel: string;
  generatedAt: string;
  portfolioKpis: {
    totalProcesses: number;
    totalBudgetUsd: number;
    preparatoryPacItems: number;
    preparatoryPacBudgetUsd: number;
    marketStudiesCount: number;
    precontractualPendingQuestions: number;
    precontractualActiveBids: number;
    precontractualOpenConvalidations: number;
    activeGuaranteesCount: number;
    expiringGuaranteesCount: number;
    paidInstallmentsUsd: number;
    sercop04RetainedUsd: number;
    approvedModificationsCount: number;
    blockedModificationsCount: number;
    terminationsCount: number;
    sealedCgeDossiersCount: number;
    intactDossiersCount: number;
  };
  phaseDistribution: Array<{
    phase: string;
    label: string;
    count: number;
    budgetUsd: number;
  }>;
  processes: ExecutiveProcessPortfolioRow[];
}

export interface ProcessClosureOverviewResponse {
  process: {
    id: number;
    code: string;
    title: string;
    procedureType: string;
    procedureLabel: string;
    currentPhase: string;
    status: string;
    budgetUsd: number;
    awardedSupplierName: string | null;
    awardedSupplierRuc: string | null;
    de461Applies: boolean;
  };
  canManageContract: boolean;
  capUtilization: ModificationCapUtilizationDto[];
  modifications: ContractModificationDto[];
  terminations: ContractTerminationDto[];
  dossierExports: ElectronicDossierExportDto[];
}