export type ObjectType = 'BIENES' | 'SERVICIOS' | 'CONSULTORIA' | 'OBRA';

export interface NormativeVersionSummary {
  id?: number;
  code: string;
  title: string;
  effectiveFrom?: string;
  summary?: string;
}

export interface NormativeRuleItem {
  id: number;
  normativeVersionId: number;
  ruleCode: string;
  phase: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION' | null;
  procedureType: string | null;
  level: 'LEGAL' | 'INTERNAL_POLICY' | 'BEST_PRACTICE';
  citation: string;
  literalText: string;
  whatProceeds: string;
  whatDoesNotProceed: string;
  isBlocking: boolean;
}

export interface CpcCatalogItem {
  id: number;
  code: string;
  parentCode5: string;
  description: string;
  isCatalogoElectronico: boolean;
  isRestricted: boolean;
  requiresDesbloqueoFlow: boolean;
  isNormalized: boolean;
  isConsultoria: boolean;
  inActiveOrgGenWhitelist?: boolean;
}

export interface GenEvaluationResult {
  applicable: boolean;
  allowed: boolean;
  organizationName: string | null;
  genEnabled: boolean;
  sercopResolution: string | null;
  reglamentoPublishedAt: string | null;
  reglamentoWithin30Days: boolean | null;
  cpcInWhitelist: boolean;
  allowedCpcsCount: number;
  blockingReasons: string[];
}

export interface SimulationResponse {
  normativeVersion: NormativeVersionSummary | null;
  recommendedProcedure: string;
  recommendedProcedureLabel: string;
  rationale: string;
  cpcInfo: CpcCatalogItem | null;
  genEvaluation: GenEvaluationResult;
  fragmentation: {
    fiscalYear: number;
    cpcCode: string | null;
    parentCode5: string | null;
    existingCpcCount: number;
    existingCpcTotalUsd: number;
    projectedCpcTotalUsd: number;
    existingParent5Count: number;
    existingParent5TotalUsd: number;
    projectedParent5TotalUsd: number;
    infimaThresholdUsd: number;
    riskLevel: 'NONE' | 'WARNING' | 'BLOCKING_FRAGMENTATION';
    summary: string;
    matchingProcesses: Array<{
      id: number;
      code: string;
      title: string;
      cpcCode: string;
      procedureType: string;
      budgetUsd: number;
      awardedSupplierRuc: string | null;
    }>;
  };
  recurrence: {
    checkedSupplierRuc: string | null;
    priorAwardCount: number;
    projectedAwardCount: number;
    hasRecurrenceAlert: boolean;
    summary: string;
    priorProcesses: Array<{
      id: number;
      code: string;
      title: string;
      fiscalYear: number;
      budgetUsd: number;
      awardedSupplierName: string | null;
    }>;
  };
  triggers: {
    requiresFinanceLegalVoiceNoVote: boolean;
    requiresSercop04Retention: boolean;
    sercop04RetentionUsd: number;
    preliminaryMarketConsultationRecommended: boolean;
  };
  complianceAlerts: Array<{
    severity: 'BLOCKING' | 'WARNING' | 'INFO';
    code: string;
    title: string;
    detail: string;
    citation: string;
  }>;
  applicableRules: NormativeRuleItem[];
}

export interface AnnualRadarReport {
  fiscalYear: number;
  totals: {
    processCount: number;
    totalBudgetUsd: number;
    fragmentationAlerts: number;
    recurrenceAlerts: number;
  };
  cpcFamilies: Array<{
    parentCode5: string;
    cpcCodes: string[];
    processCount: number;
    infimaCount: number;
    totalUsd: number;
    infimaTotalUsd: number;
    pctOfInfimaCap: number;
    riskLevel: 'NONE' | 'WARNING' | 'BLOCKING_FRAGMENTATION';
    processes: Array<{
      id: number;
      code: string;
      title: string;
      cpcCode: string;
      procedureType: string;
      budgetUsd: number;
    }>;
  }>;
  recurrencePairs: Array<{
    supplierRuc: string;
    supplierName: string;
    servantUserId: number;
    servantName: string;
    procedureCount: number;
    processCodes: string[];
    totalAwardedUsd: number;
    isRecurrentAlert: boolean;
  }>;
  recentEntries: Array<{
    id: number;
    code: string;
    title: string;
    cpcCode: string;
    procedureType: string;
    budgetUsd: number;
    isGenProcess: boolean;
    awardedSupplierRuc: string | null;
    awardedSupplierName: string | null;
    createdAt: string;
  }>;
}

export const PROCEDURE_TYPE_OPTIONS = [
  { value: 'CATALOGO_ELECTRONICO', label: 'Catálogo Electrónico' },
  { value: 'INFIMA_CUANTIA', label: 'Ínfima Cuantía (≤ $10.000)' },
  { value: 'SUBASTA_INVERSA', label: 'Subasta Inversa Electrónica' },
  { value: 'LICITACION', label: 'Licitación' },
  { value: 'CONCURSO_CONSULTORIA', label: 'Concurso Público de Consultoría' },
  { value: 'GIRO_ESPECIFICO_NEGOCIO', label: 'Giro Específico de Negocio (GEN)' },
  { value: 'REGIMEN_ESPECIAL', label: 'Régimen Especial' },
] as const;

export const LEVEL_LABELS: Record<NormativeRuleItem['level'], string> = {
  LEGAL: 'Obligación Legal',
  INTERNAL_POLICY: 'Política Interna',
  BEST_PRACTICE: 'Buena Práctica',
};

export const PHASE_LABELS: Record<string, string> = {
  PREPARATORIA: 'Fase Preparatoria',
  PRECONTRACTUAL: 'Fase Precontractual',
  CONTRACTUAL: 'Fase Contractual',
  CIERRE_EVALUACION: 'Cierre y Evaluación',
};