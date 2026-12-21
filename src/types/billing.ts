export type CreditLedgerTxType =
  | 'GRANT_PLAN_CYCLE'
  | 'GRANT_TOPUP'
  | 'CONSUME_BID_ANALYSIS'
  | 'CONSUME_TEMPLATE_SCAN'
  | 'CONSUME_AUDIT_EXPORT'
  | 'REFUND_REVERSAL'
  | 'CONTINUITY_CREDIT'
  | 'EXPIRATION';

export type ContinuityStatus =
  | 'ACTIVE_PERSONAL'
  | 'PAUSED_COVERED_BY_ENTITY'
  | 'RESUMED_PORTABLE'
  | 'MIGRATED_EXPANSION_FLOOR';

export type B2gOrderStatus =
  | 'PROFORMA_ISSUED'
  | 'OC_RECEIVED'
  | 'SRI_INVOICE_ISSUED'
  | 'PAID_CONFIRMED'
  | 'CANCELLED';

export type WebhookProcessStatus = 'PROCESSED' | 'IGNORED_DUPLICATE' | 'FAILED';

export type B2cWebhookProvider =
  | 'STRIPE'
  | 'PAYPHONE'
  | 'KUSHKI'
  | 'PLACETOPAY'
  | 'SIMULATED_B2C';

export interface CreditLedgerEntryItem {
  id: number;
  subscriptionId: number;
  organizationId: number | null;
  userId: number | null;
  txType: CreditLedgerTxType;
  deltaCredits: number;
  balanceAfter: number;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  description: string;
  metadataJson: Record<string, unknown>;
  createdAt: string;
}

export interface CommercialContinuityItem {
  id: number;
  userId: number;
  userFullName: string;
  userEmail: string;
  personalSubscriptionId: number | null;
  coveringOrganizationId: number | null;
  coveringOrganizationName: string | null;
  coveringSubscriptionId: number | null;
  status: ContinuityStatus;
  zeroDoubleChargeActive: boolean;
  preservedRemainingDays: number;
  expansionFloorSeats: number;
  expansionFloorUsd: number;
  creditOffsetUsd: number;
  continuityNote: string;
  lastTransitionAt: string;
}

export interface B2gBillingOrderItem {
  id: number;
  organizationId: number;
  organizationName: string;
  organizationRuc: string;
  planId: number;
  planCode: string;
  planName: string;
  proformaNumber: string;
  fiscalYear: number;
  seatCount: number;
  unitPriceUsd: number;
  subtotalUsd: number;
  continuityDiscountUsd: number;
  ivaRatePct: number;
  ivaAmountUsd: number;
  totalUsd: number;
  expansionFloorProtected: boolean;
  cpcSuggested: string;
  procurementChannel: string;
  status: B2gOrderStatus;
  purchaseOrderNumber: string | null;
  budgetCertNumber: string | null;
  soceProcessCode: string | null;
  activatedSubscriptionId: number | null;
  sriInvoiceSequential: string | null;
  sriAccessKey49: string | null;
  sriAuthorizedAt: string | null;
  bceCurReference: string | null;
  paidAt: string | null;
  validUntil: string;
  proformaSha256: string;
  notes: string | null;
  createdAt: string;
}

export interface BillingWebhookEventItem {
  id: number;
  provider: string;
  externalEventId: string;
  eventType: string;
  signatureVerified: boolean;
  payloadHash: string;
  status: WebhookProcessStatus;
  subscriptionId: number | null;
  organizationId: number | null;
  amountUsd: number;
  currency: string;
  errorMessage: string | null;
  processedAt: string;
}

export interface BillingSubscriptionSummary {
  id: number;
  ownerType: 'USER' | 'ORGANIZATION';
  ownerOrgId: number | null;
  planId: number;
  planCode: string;
  planName: string;
  audience: string;
  billingCycle: string;
  priceUsd: number;
  status: 'ACTIVE' | 'TRIAL' | 'PAST_DUE' | 'CANCELLED' | 'PAUSED_COVERED';
  creditBalance: number;
  currentPeriodStart: string;
  currentPeriodEnd: string | null;
}

export interface BillingOverviewResponse {
  activeOrgId: number | null;
  activeOrgName: string | null;
  activeOrgType: 'ENTITY' | 'SUPPLIER' | 'CONSULTANT' | null;
  isOrgAdmin: boolean;
  totalCreditBalance: number;
  subscriptions: BillingSubscriptionSummary[];
  ledgerEntries: CreditLedgerEntryItem[];
  continuity: {
    personalStates: CommercialContinuityItem[];
    entityCoveredMembers: CommercialContinuityItem[];
    zeroDoubleChargeMembersCount: number;
    totalCreditOffsetUsd: number;
    expansionFloorSeats: number;
    expansionFloorUsd: number;
  };
  b2gOrders: B2gBillingOrderItem[];
  webhookEvents: BillingWebhookEventItem[];
  webhookEndpointPath: string;
  webhookSecretConfigured: boolean;
  ivaRateEcuadorPct: number;
}

export const CREDIT_TX_LABELS: Record<CreditLedgerTxType, string> = {
  GRANT_PLAN_CYCLE: 'Asignación de ciclo',
  GRANT_TOPUP: 'Recarga de créditos',
  CONSUME_BID_ANALYSIS: 'Análisis de Pliego/TDR',
  CONSUME_TEMPLATE_SCAN: 'Escaneo normativo .docx',
  CONSUME_AUDIT_EXPORT: 'Exportación auditoría CGE',
  REFUND_REVERSAL: 'Reverso / Devolución',
  CONTINUITY_CREDIT: 'Abono por continuidad',
  EXPIRATION: 'Vencimiento de ciclo',
};

export const CONTINUITY_STATUS_LABELS: Record<ContinuityStatus, string> = {
  ACTIVE_PERSONAL: 'Plan personal activo',
  PAUSED_COVERED_BY_ENTITY: 'Pausado sin doble cobro (cubierto por entidad)',
  RESUMED_PORTABLE: 'Reanudado portable (días preservados)',
  MIGRATED_EXPANSION_FLOOR: 'Absorbido con piso de expansión',
};

export const B2G_STATUS_LABELS: Record<B2gOrderStatus, string> = {
  PROFORMA_ISSUED: 'Proforma emitida',
  OC_RECEIVED: 'OC / Certificación recibida (Licencia activa)',
  SRI_INVOICE_ISSUED: 'Factura electrónica SRI emitida',
  PAID_CONFIRMED: 'Pago confirmado (CUR / BCE)',
  CANCELLED: 'Anulada',
};