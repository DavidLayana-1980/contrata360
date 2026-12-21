export type ParticipantLifecycleStatus = 'ACTIVE' | 'SUBROGATED' | 'EXCUSED' | 'REVOKED';

export type SubrogationReasonCode =
  | 'VACACIONES'
  | 'LICENCIA_MEDICA'
  | 'DESVINCULACION'
  | 'EXCUSA_CONFLICTO_INTERES'
  | 'ROTACION_ADMINISTRATIVA'
  | 'DELEGACION_MOTIVADA';

export type FederationRequestStatus =
  | 'PENDING_CONSENT'
  | 'APPROVED_CONSOLIDATED'
  | 'REJECTED'
  | 'CANCELLED';

export interface RoleGraphNode {
  participantId: number;
  userId: number;
  fullName: string;
  email: string;
  cedula: string | null;
  sercopCertNumber: string | null;
  areaCode: string;
  areaLabel: string;
  processRole: string;
  hasVote: boolean;
  lifecycleStatus: ParticipantLifecycleStatus;
  assignedFromPortal: string;
  subrogatedFromParticipantId: number | null;
  assignedAt: string;
  endedAt: string | null;
  isCurrentUser: boolean;
  canWrite: boolean;
  canReadContext: boolean;
  submissionCount: number;
  latestVersionNumber: number;
  latestChainSha256: string | null;
}

export interface RoleSubmissionItem {
  id: number;
  processId: number;
  participantId: number;
  areaCode: string;
  areaLabel: string;
  versionNumber: number;
  submissionType: string;
  title: string;
  contentText: string;
  structuredDataJson: Record<string, unknown>;
  attachmentName: string | null;
  previousHash: string;
  contentSha256: string;
  chainSha256: string;
  submittedByUserId: number;
  submittedByName: string;
  submittedByEmail: string;
  submittedByCedula: string | null;
  createdAt: string;
}

export interface RoleObservationItem {
  id: number;
  processId: number;
  targetSubmissionId: number;
  targetAreaCode: string;
  targetAreaLabel: string;
  authorUserId: number;
  authorName: string;
  authorEmail: string;
  authorRoleLabel: string;
  severity: 'INFO' | 'RECOMMENDATION' | 'LEGAL_ALERT';
  observationText: string;
  legalCitation: string | null;
  createdAt: string;
}

export interface RoleSubrogationItem {
  id: number;
  processId: number;
  areaCode: string;
  areaLabel: string;
  outgoingParticipantId: number;
  outgoingUserName: string;
  incomingParticipantId: number;
  incomingUserName: string;
  reasonCode: SubrogationReasonCode;
  reasonLabel: string;
  administrativeActRef: string;
  justification: string;
  handoverHash: string;
  executedByName: string;
  createdAt: string;
}

export interface RoleGraphContextEdge {
  readerAreaCode: string;
  readerAreaLabel: string;
  sourceAreaCode: string;
  sourceAreaLabel: string;
  rationale: string;
}

export interface ProcessRoleGraphResponse {
  processId: number;
  processCode: string;
  entityRuc: string | null;
  originMode: string;
  nonInterferenceLegalBasis: string;
  callerPermissions: {
    myActiveAreas: string[];
    readableAreas: string[];
    canObserveAll: boolean;
    canSubrogate: boolean;
    isEntityAdmin: boolean;
  };
  chainIntegrity: {
    valid: boolean;
    checkedCount: number;
    brokenSubmissionIds: number[];
    verifiedAt: string;
  };
  nodes: RoleGraphNode[];
  contextEdges: RoleGraphContextEdge[];
  submissions: RoleSubmissionItem[];
  observations: RoleObservationItem[];
  subrogations: RoleSubrogationItem[];
  availableUsers: Array<{
    userId: number;
    fullName: string;
    email: string;
    cedula: string | null;
    sercopCertNumber: string | null;
  }>;
}

export interface ContextMatrixRuleItem {
  readerAreaCode: string;
  readerAreaLabel: string;
  sourceAreaCode: string;
  sourceAreaLabel: string;
  canRead: boolean;
  rationale: string;
  isOrgOverride: boolean;
}

export interface DiscoverableIndividualProcess {
  processId: number;
  code: string;
  soceCode: string | null;
  title: string;
  procedureType: string;
  cpcCode: string;
  budgetUsd: number;
  fiscalYear: number;
  entityRuc: string;
  entityName: string | null;
  ownerUserId: number;
  ownerName: string;
  ownerEmailMasked: string;
  participantAreas: string[];
  submissionCount: number;
  existingRequestStatus: FederationRequestStatus | null;
  createdAt: string;
}

export interface FederationRequestItem {
  id: number;
  processId: number;
  processCode: string;
  processTitle: string;
  soceCode: string | null;
  entityRuc: string;
  organizationId: number;
  organizationName: string;
  organizationRuc: string;
  targetUserId: number;
  targetUserName: string;
  targetUserEmail: string;
  requestedByName: string;
  administrativeActRef: string;
  requestMessage: string;
  lopdpLegalBasis: string;
  status: FederationRequestStatus;
  decisionNote: string | null;
  consentReceiptHash: string | null;
  respondedAt: string | null;
  createdAt: string;
}

export const SUBROGATION_REASONS: Array<{ code: SubrogationReasonCode; label: string }> = [
  { code: 'VACACIONES', label: 'Vacaciones reglamentarias' },
  { code: 'LICENCIA_MEDICA', label: 'Licencia médica / calamidad doméstica' },
  { code: 'DESVINCULACION', label: 'Desvinculación o cese de funciones' },
  { code: 'EXCUSA_CONFLICTO_INTERES', label: 'Excusa motivada por conflicto de interés' },
  { code: 'ROTACION_ADMINISTRATIVA', label: 'Rotación o cambio administrativo' },
  { code: 'DELEGACION_MOTIVADA', label: 'Delegación motivada de autoridad' },
];

export const SUBMISSION_TYPES: Array<{ code: string; label: string }> = [
  { code: 'INFORME_TECNICO', label: 'Informe técnico / necesidad' },
  { code: 'TDR_ESPECIFICACIONES', label: 'TDR / Especificaciones técnicas' },
  { code: 'CERTIFICACION_PAC_PRESUPUESTO', label: 'Certificación PAC / Presupuestaria' },
  { code: 'PLIEGO_RESOLUCION', label: 'Pliego / Proyecto de resolución' },
  { code: 'ACTA_COMISION', label: 'Acta de Comisión Técnica / Evaluación' },
  { code: 'INFORME_ADMINISTRACION', label: 'Informe de Administración / Fiscalización' },
  { code: 'ACTA_RECEPCION_PAGO', label: 'Acta de recepción / Comprobante de pago' },
];