export type PacQuarter = 'C1' | 'C2' | 'C3';
export type PacItemStatus = 'PLANNED' | 'CERTIFIED' | 'IN_PROCESS' | 'EXECUTED' | 'REFORMED_OUT';
export type PacReformType =
  | 'INCREMENTO'
  | 'REDUCCION'
  | 'REPROGRAMACION_CUATRIMESTRE'
  | 'ELIMINACION'
  | 'INCLUSION';

export type MarketQuoteSource =
  | 'PROFORMA_PROVEEDOR'
  | 'HISTORICO_SERCOP'
  | 'CATALOGO_REFERENCIAL'
  | 'COTIZACION_INTERNACIONAL';

export type MarketSelectionMethod =
  | 'MEDIANA'
  | 'PROMEDIO'
  | 'MENOR_VALOR'
  | 'PROMEDIO_SIN_ATIPICOS';

export type MarketComplianceStatus =
  | 'CONFORME_ART149'
  | 'OBSERVADO_MIN_PROFORMAS'
  | 'ALERTA_DISPERSION';

export type AlertSeverity = 'CRITICA' | 'ALTA' | 'PREVENTIVA';
export type AlertSourceDomain =
  | 'GARANTIA_CONTRACTUAL'
  | 'DOBLE_RELOJ_PROCESO'
  | 'BOVEDA_PROVEEDOR'
  | 'EJECUCION_PAC';

export const PAC_QUARTER_LABELS: Record<PacQuarter, string> = {
  C1: 'C1 (Ene – Abr)',
  C2: 'C2 (May – Ago)',
  C3: 'C3 (Sep – Dic)',
};

export const PAC_STATUS_LABELS: Record<PacItemStatus, string> = {
  PLANNED: 'Planificado en PAC',
  CERTIFIED: 'Certificado PAC',
  IN_PROCESS: 'En contratación',
  EXECUTED: 'Ejecutado',
  REFORMED_OUT: 'Eliminado por reforma',
};

export const PAC_REFORM_TYPE_LABELS: Record<PacReformType, string> = {
  INCREMENTO: 'Incremento presupuestario',
  REDUCCION: 'Reducción presupuestaria',
  REPROGRAMACION_CUATRIMESTRE: 'Reprogramación de cuatrimestre',
  ELIMINACION: 'Eliminación de partida',
  INCLUSION: 'Inclusión de partida',
};

export const MARKET_QUOTE_SOURCE_LABELS: Record<MarketQuoteSource, string> = {
  PROFORMA_PROVEEDOR: 'Proforma de proveedor',
  HISTORICO_SERCOP: 'Histórico SOCE / SERCOP',
  CATALOGO_REFERENCIAL: 'Catálogo referencial',
  COTIZACION_INTERNACIONAL: 'Cotización internacional',
};

export const MARKET_METHOD_LABELS: Record<MarketSelectionMethod, string> = {
  PROMEDIO_SIN_ATIPICOS: 'Promedio depurado (sin atípicos)',
  MEDIANA: 'Mediana estadística',
  PROMEDIO: 'Promedio aritmético simple',
  MENOR_VALOR: 'Menor valor válido',
};

export const MARKET_COMPLIANCE_LABELS: Record<MarketComplianceStatus, string> = {
  CONFORME_ART149: 'Conforme Art. 149 RGLOSNCP',
  OBSERVADO_MIN_PROFORMAS: 'Observado: menos de 3 fuentes válidas',
  ALERTA_DISPERSION: 'Alerta: dispersión superior al 30%',
};

export interface PacItemDto {
  id: number;
  organizationId: number | null;
  fiscalYear: number;
  pacCode: string;
  budgetLineCode: string;
  cpcCode: string;
  description: string;
  purchaseType: string;
  procedureType: string;
  procedureLabel: string;
  quarter: PacQuarter;
  plannedBudgetUsd: number;
  committedBudgetUsd: number;
  availableBudgetUsd: number;
  status: PacItemStatus;
  linkedProcessId: number | null;
  linkedProcessCode: string | null;
  certificationNumber: string | null;
  certifiedAt: string | null;
  certificationSha256: string | null;
  notes: string | null;
  createdAt: string;
}

export interface PacReformDto {
  id: number;
  pacItemId: number;
  pacCode: string;
  reformResolutionNumber: string;
  reformType: PacReformType;
  previousBudgetUsd: number;
  newBudgetUsd: number;
  previousQuarter: PacQuarter;
  newQuarter: PacQuarter;
  justification: string;
  sha256Hash: string;
  approvedByName: string;
  createdAt: string;
}

export interface MarketStudyQuoteDto {
  id: number;
  sourceType: MarketQuoteSource;
  supplierRuc: string;
  supplierName: string;
  quoteNumber: string;
  quotedAt: string;
  unitPriceUsd: number;
  quantity: number;
  subtotalUsd: number;
  isOutlier: boolean;
  outlierReason: string | null;
  excludedFromCalculation: boolean;
}

export interface MarketStudyDto {
  id: number;
  organizationId: number | null;
  pacItemId: number | null;
  pacCode: string | null;
  processId: number | null;
  processCode: string | null;
  studyCode: string;
  title: string;
  cpcCode: string;
  purchaseType: string;
  selectionMethod: MarketSelectionMethod;
  computedBudgetUsd: number;
  minQuoteUsd: number;
  maxQuoteUsd: number;
  meanQuoteUsd: number;
  medianQuoteUsd: number;
  dispersionPct: number;
  outlierCount: number;
  legalComplianceStatus: MarketComplianceStatus;
  technicalJustification: string;
  integritySha256: string;
  quotes: MarketStudyQuoteDto[];
  createdAt: string;
}

export interface PacSummaryDto {
  fiscalYear: number;
  totalItems: number;
  certifiedCount: number;
  totalPlannedUsd: number;
  totalCommittedUsd: number;
  totalAvailableUsd: number;
  executionCoveragePct: number;
  byQuarter: Record<PacQuarter, { count: number; plannedUsd: number }>;
}

export interface PlanningOverviewResponse {
  fiscalYear: number;
  activeOrgId: number | null;
  summary: PacSummaryDto;
  pacItems: PacItemDto[];
  reforms: PacReformDto[];
  marketStudies: MarketStudyDto[];
  linkableProcesses: Array<{
    id: number;
    code: string;
    title: string;
    budgetUsd: number;
    cpcCode: string;
  }>;
}

export interface BilateralAlertDto {
  alertKey: string;
  domain: AlertSourceDomain;
  severity: AlertSeverity;
  title: string;
  detail: string;
  dueAt: string | null;
  daysRemaining: number | null;
  legalReference: string;
  targetSection: 'contracts' | 'processes' | 'supplier' | 'planning';
  entityLabel: string;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  acknowledgeNote: string | null;
}

export interface BilateralAlertsResponse {
  generatedAt: string;
  summary: {
    total: number;
    critical: number;
    high: number;
    preventive: number;
    unacknowledged: number;
  };
  alerts: BilateralAlertDto[];
}