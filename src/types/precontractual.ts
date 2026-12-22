export type QaStatus = 'PENDING' | 'ANSWERED' | 'CLARIFIED_OFICIO';

export type ConvalidationErrorClass =
  | 'ERROR_FORMA_CONVALIDABLE'
  | 'ERROR_FONDO_NO_CONVALIDABLE';

export type ConvalidationStatus =
  | 'REQUESTED'
  | 'RESPONDED'
  | 'ACCEPTED'
  | 'REJECTED_UNCORRECTED'
  | 'EXPIRED';

export type PrecontractualBidStatus =
  | 'RECEIVED'
  | 'IN_CONVALIDATION'
  | 'QUALIFIED'
  | 'DISQUALIFIED'
  | 'RECOMMENDED_AWARD';

export type PrecontractualRecommendation =
  | 'ADJUDICAR'
  | 'DECLARAR_DESIERTO_SIN_OFERTAS'
  | 'DECLARAR_DESIERTO_INHABILITADOS'
  | 'DECLARAR_DESIERTO_INCONVENIENTE'
  | 'CANCELAR_ART34';

export type QaCategory = 'TECNICA' | 'LEGAL' | 'ECONOMICA' | 'PLAZOS' | 'GARANTIAS';

export const QA_STATUS_LABELS: Record<QaStatus, string> = {
  PENDING: 'Pendiente de respuesta',
  ANSWERED: 'Respondida en SOCE',
  CLARIFIED_OFICIO: 'Aclaración de oficio',
};

export const QA_CATEGORY_LABELS: Record<QaCategory, string> = {
  TECNICA: 'Especificaciones / TDR',
  LEGAL: 'Base legal / Pliegos',
  ECONOMICA: 'Presupuesto / Forma de pago',
  PLAZOS: 'Cronograma y plazos',
  GARANTIAS: 'Garantías contractuales',
};

export const CONVALIDATION_CLASS_LABELS: Record<ConvalidationErrorClass, string> = {
  ERROR_FORMA_CONVALIDABLE: 'Error de forma (Convalidable · Art. 79)',
  ERROR_FONDO_NO_CONVALIDABLE: 'Error de fondo (No convalidable · Rechazo)',
};

export const CONVALIDATION_STATUS_LABELS: Record<ConvalidationStatus, string> = {
  REQUESTED: 'Solicitada al oferente',
  RESPONDED: 'Respondida por oferente',
  ACCEPTED: 'Convalidación aceptada',
  REJECTED_UNCORRECTED: 'No subsanada / Rechazada',
  EXPIRED: 'Término vencido',
};

export const BID_STATUS_LABELS: Record<PrecontractualBidStatus, string> = {
  RECEIVED: 'Recibida',
  IN_CONVALIDATION: 'En convalidación',
  QUALIFIED: 'Habilitada / Cumple',
  DISQUALIFIED: 'Inhabilitada / No cumple',
  RECOMMENDED_AWARD: 'Recomendada para adjudicación',
};

export const RECOMMENDATION_LABELS: Record<PrecontractualRecommendation, string> = {
  ADJUDICAR: 'Recomendar Adjudicación (Art. 32 LOSNCP)',
  DECLARAR_DESIERTO_SIN_OFERTAS: 'Declarar Desierto · Sin ofertas (Art. 33 lit. a)',
  DECLARAR_DESIERTO_INHABILITADOS: 'Declarar Desierto · Oferentes inhabilitados (Art. 33 lit. b)',
  DECLARAR_DESIERTO_INCONVENIENTE: 'Declarar Desierto · Inconveniente institucional (Art. 33 lit. c)',
  CANCELAR_ART34: 'Cancelar procedimiento (Art. 34 LOSNCP)',
};

export interface PrecontractualProcessSummary {
  id: number;
  code: string;
  title: string;
  procedureType: string;
  procedureLabel: string;
  cpcCode: string;
  budgetUsd: number;
  currentPhase: string;
  status: string;
  canManageCommission: boolean;
}

export interface PrecontractualQuestionDto {
  id: number;
  processId: number;
  questionNumber: number;
  askedByLabel: string;
  askedByRuc: string | null;
  category: string;
  questionText: string;
  answerText: string | null;
  modifiesObjectWarning: boolean;
  status: QaStatus;
  answeredByName: string | null;
  answeredAt: string | null;
  sha256Hash: string;
  createdAt: string;
}

export interface PrecontractualBidDto {
  id: number;
  processId: number;
  supplierRuc: string;
  supplierName: string;
  bidCode: string;
  submittedAt: string;
  economicOfferUsd: number;
  vaeDeclaredPct: number;
  meetsIntegrity: boolean;
  meetsTechnical: boolean;
  meetsExperience: boolean;
  meetsFinancial: boolean;
  meetsVaeThreshold: boolean;
  technicalScore: number;
  economicScore: number;
  vaeBonusScore: number;
  totalScore: number;
  status: PrecontractualBidStatus;
  disqualificationReason: string | null;
  evaluationNotes: string;
  evaluatedAt: string | null;
  integritySha256: string;
  openConvalidationsCount: number;
}

export interface PrecontractualConvalidationDto {
  id: number;
  processId: number;
  bidId: number;
  bidCode: string;
  supplierRuc: string;
  supplierName: string;
  convalidationNumber: string;
  errorClass: ConvalidationErrorClass;
  legalBasis: string;
  defectDescription: string;
  requiredEvidence: string;
  businessDaysGranted: number;
  dueAt: string;
  effectiveStatus: ConvalidationStatus;
  daysRemaining: number;
  supplierResponseText: string | null;
  supplierEvidenceRef: string | null;
  respondedAt: string | null;
  commissionDecisionNote: string | null;
  decidedAt: string | null;
  sha256Hash: string;
  canSupplierRespond: boolean;
  createdAt: string;
}

export interface PrecontractualQualificationActDto {
  id: number;
  processId: number;
  actNumber: string;
  commissionChairName: string;
  commissionMembers: string[];
  recommendation: PrecontractualRecommendation;
  recommendedBidId: number | null;
  recommendedSupplierRuc: string | null;
  recommendedSupplierName: string | null;
  recommendedAmountUsd: number | null;
  totalBidsReceived: number;
  totalBidsQualified: number;
  legalMotivation: string;
  sha256Hash: string;
  issuedByName: string;
  issuedAt: string;
}

export interface PrecontractualOverviewResponse {
  processes: PrecontractualProcessSummary[];
  selectedProcess: PrecontractualProcessSummary | null;
  summary: {
    questionsTotal: number;
    questionsPending: number;
    questionsWithObjectWarning: number;
    bidsReceived: number;
    bidsQualified: number;
    bidsDisqualified: number;
    convalidationsOpen: number;
    actsIssued: number;
  };
  questions: PrecontractualQuestionDto[];
  bids: PrecontractualBidDto[];
  convalidations: PrecontractualConvalidationDto[];
  acts: PrecontractualQualificationActDto[];
}