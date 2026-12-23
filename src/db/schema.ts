import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// ENUMS DE DOMINIO (Contratación Pública Ecuador — LOSNCP 2025 / DE 193 / DE 461)
// ============================================================================

export const organizationTypeEnum = pgEnum('organization_type', [
  'ENTITY',
  'SUPPLIER',
  'CONSULTANT',
]);

export const entitySizeModeEnum = pgEnum('entity_size_mode', [
  'STRICT_CORPORATE',
  'SMALL_ENTITY_LT3',
]);

export const areaCodeEnum = pgEnum('area_code', [
  'REQUIRENTE',
  'PLANIFICACION_PAC',
  'COMPRAS_PUBLICAS',
  'FINANCIERO_PRESUPUESTO',
  'JURIDICO',
  'COMISION_TECNICA',
  'MAXIMA_AUTORIDAD',
  'ADMINISTRADOR_CONTRATO',
  'FISCALIZADOR',
  'TECNICO_RECEPCION',
  'GUARDALMACEN_BODEGA',
  'CONTABILIDAD_TESORERIA',
  'AUDITORIA_INTERNA',
  'PROVEEDOR_GERENCIA',
  'PROVEEDOR_OFERTAS',
  'PROVEEDOR_TECNICO',
  'PROVEEDOR_FINANCIERO',
]);

export const userOperatingModeEnum = pgEnum('user_operating_mode', [
  'ENTITY_MULTIAREA',
  'INDIVIDUAL_SERVANT',
  'SUPPLIER',
  'CONSULTANT_MULTI_RUC',
]);

export const planAudienceEnum = pgEnum('plan_audience', [
  'PUBLIC_SERVANT',
  'ENTITY',
  'SUPPLIER',
  'CONSULTANT_MULTI_RUC',
]);

export const subscriptionOwnerTypeEnum = pgEnum('subscription_owner_type', [
  'USER',
  'ORGANIZATION',
]);

export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'ACTIVE',
  'TRIAL',
  'PAST_DUE',
  'CANCELLED',
  'PAUSED_COVERED',
]);

export const requirementSeverityEnum = pgEnum('requirement_severity', [
  'REQUIRED_BLOCKING',
  'OPTIONAL_ADVISORY',
]);

export const onboardingDocStatusEnum = pgEnum('onboarding_doc_status', [
  'VALID',
  'EXPIRING_SOON',
  'EXPIRED',
  'MISSING',
  'NOT_APPLICABLE',
]);

export const normativeLevelEnum = pgEnum('normative_level', [
  'LEGAL',
  'INTERNAL_POLICY',
  'BEST_PRACTICE',
]);

export const procedureTypeEnum = pgEnum('procedure_type', [
  'CATALOGO_ELECTRONICO',
  'INFIMA_CUANTIA',
  'SUBASTA_INVERSA',
  'LICITACION',
  'CONCURSO_CONSULTORIA',
  'GIRO_ESPECIFICO_NEGOCIO',
  'REGIMEN_ESPECIAL',
]);

export const processPhaseEnum = pgEnum('process_phase', [
  'PREPARATORIA',
  'PRECONTRACTUAL',
  'CONTRACTUAL',
  'CIERRE_EVALUACION',
]);

export const taskStatusEnum = pgEnum('task_status', [
  'PENDING',
  'IN_PROGRESS',
  'RETURNED',
  'COMPLETED',
  'BLOCKED',
]);

export const returnCategoryEnum = pgEnum('return_category', [
  'LEGAL',
  'INTERNAL_POLICY',
  'TECHNICAL_NUMERIC',
]);

export const documentVisibilityEnum = pgEnum('document_visibility', [
  'PRIVATE_ORG',
  'SHARED_CONTRACT',
  'PUBLIC_TEMPLATE',
]);

export const antivirusStatusEnum = pgEnum('antivirus_status', [
  'PASS',
  'WARN',
  'FAIL',
]);

export const bidDecisionEnum = pgEnum('bid_decision', [
  'ANALYZING',
  'GO',
  'NO_GO',
  'SUBMITTED',
  'AWARDED',
  'NOT_AWARDED',
]);

export const participantLifecycleEnum = pgEnum('participant_lifecycle', [
  'ACTIVE',
  'SUBROGATED',
  'EXCUSED',
  'REVOKED',
]);

export const subrogationReasonEnum = pgEnum('subrogation_reason', [
  'VACACIONES',
  'LICENCIA_MEDICA',
  'DESVINCULACION',
  'EXCUSA_CONFLICTO_INTERES',
  'ROTACION_ADMINISTRATIVA',
  'DELEGACION_MOTIVADA',
]);

export const federationStatusEnum = pgEnum('federation_status', [
  'PENDING_CONSENT',
  'APPROVED_CONSOLIDATED',
  'REJECTED',
  'CANCELLED',
]);

export const failureRootCauseEnum = pgEnum('failure_root_cause', [
  'TDR_DEFICIENTE',
  'CPC_INCORRECTO',
  'PRESUPUESTO_IRREAL',
  'ERROR_SOCE_PLAZOS',
  'INHABILIDAD_OFERENTE',
  'VIOLACION_SOD',
  'FALTA_CONCURRENCIA',
  'REQUISITO_RESTRICTIVO',
  'DEMORA_INTERNA_BUROCRACIA',
  'OTRO',
]);

export const internalPolicyDocTypeEnum = pgEnum('internal_policy_doc_type', [
  'REGLAMENTO_INTERNO',
  'INSTRUCTIVO_COMPRAS',
  'RESOLUCION_DELEGACION',
  'MANUAL_PROCESOS',
  'FLUJO_APROBACIONES',
]);

export const policyComplianceStatusEnum = pgEnum('policy_compliance_status', [
  'COMPATIBLE',
  'COMPATIBLE_WITH_OBSERVATIONS',
  'CONFLICT_LEGAL',
]);

export const simplificationStatusEnum = pgEnum('simplification_status', [
  'PROPOSED',
  'ACCEPTED',
  'APPLIED',
  'DISMISSED',
]);

export const creditLedgerTxTypeEnum = pgEnum('credit_ledger_tx_type', [
  'GRANT_PLAN_CYCLE',
  'GRANT_TOPUP',
  'CONSUME_BID_ANALYSIS',
  'CONSUME_TEMPLATE_SCAN',
  'CONSUME_AUDIT_EXPORT',
  'REFUND_REVERSAL',
  'CONTINUITY_CREDIT',
  'EXPIRATION',
]);

export const continuityStatusEnum = pgEnum('continuity_status', [
  'ACTIVE_PERSONAL',
  'PAUSED_COVERED_BY_ENTITY',
  'RESUMED_PORTABLE',
  'MIGRATED_EXPANSION_FLOOR',
]);

export const b2gOrderStatusEnum = pgEnum('b2g_order_status', [
  'PROFORMA_ISSUED',
  'OC_RECEIVED',
  'SRI_INVOICE_ISSUED',
  'PAID_CONFIRMED',
  'CANCELLED',
]);

export const webhookProcessStatusEnum = pgEnum('webhook_process_status', [
  'PROCESSED',
  'IGNORED_DUPLICATE',
  'FAILED',
]);

export const guaranteeTypeEnum = pgEnum('guarantee_type', [
  'FIEL_CUMPLIMIENTO',
  'BUEN_USO_ANTICIPO',
  'GARANTIA_TECNICA',
]);

export const guaranteeStatusEnum = pgEnum('guarantee_status', [
  'ACTIVE',
  'EXPIRING_SOON',
  'EXPIRED',
  'RELEASED',
  'EXECUTED',
]);

export const paymentInstallmentStatusEnum = pgEnum('payment_installment_status', [
  'DRAFT',
  'SUBMITTED',
  'TECH_APPROVED',
  'ADMIN_APPROVED',
  'PAID',
  'OBSERVED',
]);

export const receptionActTypeEnum = pgEnum('reception_act_type', [
  'PARCIAL',
  'PROVISIONAL',
  'DEFINITIVA',
  'UNICA',
]);

// Bloque 11: Plan Anual de Contratación (PAC Art. 22 LOSNCP) y Estudio de Mercado (Art. 149 RGLOSNCP)
export const pacQuarterEnum = pgEnum('pac_quarter', ['C1', 'C2', 'C3']);

export const pacItemStatusEnum = pgEnum('pac_item_status', [
  'PLANNED',
  'CERTIFIED',
  'IN_PROCESS',
  'EXECUTED',
  'REFORMED_OUT',
]);

export const pacReformTypeEnum = pgEnum('pac_reform_type', [
  'INCREMENTO',
  'REDUCCION',
  'REPROGRAMACION_CUATRIMESTRE',
  'ELIMINACION',
  'INCLUSION',
]);

export const marketQuoteSourceEnum = pgEnum('market_quote_source', [
  'PROFORMA_PROVEEDOR',
  'HISTORICO_SERCOP',
  'CATALOGO_REFERENCIAL',
  'COTIZACION_INTERNACIONAL',
]);

export const marketSelectionMethodEnum = pgEnum('market_selection_method', [
  'MEDIANA',
  'PROMEDIO',
  'MENOR_VALOR',
  'PROMEDIO_SIN_ATIPICOS',
]);

export const marketComplianceStatusEnum = pgEnum('market_compliance_status', [
  'CONFORME_ART149',
  'OBSERVADO_MIN_PROFORMAS',
  'ALERTA_DISPERSION',
]);

// Bloque 12: Fase Precontractual Bilateral (Comisión Técnica Art. 18, Preguntas Art. 72, Convalidación Art. 79 y Calificación Arts. 32-33)
export const qaStatusEnum = pgEnum('qa_status', [
  'PENDING',
  'ANSWERED',
  'CLARIFIED_OFICIO',
]);

export const convalidationErrorClassEnum = pgEnum('convalidation_error_class', [
  'ERROR_FORMA_CONVALIDABLE',
  'ERROR_FONDO_NO_CONVALIDABLE',
]);

export const convalidationStatusEnum = pgEnum('convalidation_status', [
  'REQUESTED',
  'RESPONDED',
  'ACCEPTED',
  'REJECTED_UNCORRECTED',
  'EXPIRED',
]);

export const precontractualBidStatusEnum = pgEnum('precontractual_bid_status', [
  'RECEIVED',
  'IN_CONVALIDATION',
  'QUALIFIED',
  'DISQUALIFIED',
  'RECOMMENDED_AWARD',
]);

export const precontractualRecommendationEnum = pgEnum('precontractual_recommendation', [
  'ADJUDICAR',
  'DECLARAR_DESIERTO_SIN_OFERTAS',
  'DECLARAR_DESIERTO_INHABILITADOS',
  'DECLARAR_DESIERTO_INCONVENIENTE',
  'CANCELAR_ART34',
]);

// Bloque 13: Cierre Productivo — Modificaciones (Arts. 85-89), Terminación (Arts. 92-95) y Expediente Foliado CGE
export const contractModificationTypeEnum = pgEnum('contract_modification_type', [
  'CONTRATO_COMPLEMENTARIO',
  'DIFERENCIA_CANTIDADES',
  'ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE',
  'PRORROGA_PLAZO',
  'SUSPENSION_PLAZO',
]);

export const contractModificationStatusEnum = pgEnum('contract_modification_status', [
  'DRAFT',
  'APPROVED',
  'REJECTED_OVER_CAP',
  'EXECUTED',
]);

export const contractTerminationTypeEnum = pgEnum('contract_termination_type', [
  'CUMPLIMIENTO_OBLIGACIONES',
  'MUTUO_ACUERDO',
  'SENTENCIA_LAUDO',
  'UNILATERAL_ENTIDAD',
]);

export const contractTerminationStatusEnum = pgEnum('contract_termination_status', [
  'NOTICE_10_DAYS_ISSUED',
  'IN_LIQUIDATION',
  'RESOLVED',
  'ARCHIVED',
]);

export const dossierIntegrityStatusEnum = pgEnum('dossier_integrity_status', [
  'VERIFIED_INTACT',
  'WARNING_INCOMPLETE',
  'TAMPER_DETECTED',
]);

// ============================================================================
// 1. IDENTIDAD, SESIONES REVOCABLES Y MULTI-TENANCY CONFIGURABLE POR ENTIDAD
// ============================================================================

export interface ServantInstitutionProfile {
  entityName?: string;
  entityRuc?: string;
  siglas?: string;
  ubicacionCompleta?: string;
  maximaAutoridad?: string;
  cargoMaximaAutoridad?: string;
  correlativoPrefix?: string;
  jobTitle?: string;
  defaultRoleCode?: string;
  headerTitle?: string;
  footerText?: string;
  pieAmountUsd?: number;
  pieFiscalYear?: number;
  localHolidays?: string[];
  customEntityVariables?: Record<string, string>;
  lopdpConsentAcceptedAt?: string | null;
}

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

export interface TemplateReconciliationBucketItem {
  variable: string;
  domain: string;
  label: string;
  suggestedClause?: string;
  mappedSource?: string;
}

export interface TemplateReconciliationSnapshot {
  conciledRequired?: TemplateReconciliationBucketItem[];
  missingRequired?: TemplateReconciliationBucketItem[];
  entityCustom?: TemplateReconciliationBucketItem[];
  renderMode?: 'DIRECT_XML_INJECTION' | 'ASSISTED_STRUCTURED_DRAFT';
  structuralNote?: string;
  customMappings?: Record<string, string>;
  reconciledAt?: string;
}

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(), // Identificador externo (Firebase UID / local:<uuid> / OIDC sub)
    email: text('email').notNull(),
    cedula: text('cedula'), // Cédula ecuatoriana (10 dígitos) verificada en SRI — clave canónica de identidad
    passwordHash: text('password_hash'), // Hash scrypt para autenticación local
    tokenVersion: integer('token_version').notNull().default(1), // Incremento revoca todas las sesiones activas
    fullName: text('full_name').notNull().default(''),
    sercopCertNumber: text('sercop_cert_number'),
    sercopCertExpiresAt: timestamp('sercop_cert_expires_at'),
    defaultMode: userOperatingModeEnum('default_mode').notNull().default('ENTITY_MULTIAREA'),
    institutionProfileJson: jsonb('institution_profile_json')
      .$type<ServantInstitutionProfile>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_users_email').on(table.email),
    index('idx_users_cedula').on(table.cedula),
  ],
);

export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    jti: text('jti').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull(), // SHA-256 del token firmado (nunca texto plano)
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_user_sessions_user').on(table.userId),
    index('idx_user_sessions_expires').on(table.expiresAt),
  ],
);

export interface OrgRupProfileSnapshot {
  rupStatus?: 'HABILITADO' | 'NO_HABILITADO' | 'PENDIENTE_VERIFICACION';
  rupNumber?: string | null;
  rucDetected?: string | null;
  issuedAt?: string | null;
  enabledCpcs?: string[];
  sourceFileName?: string | null;
  sourceSha256?: string | null;
  parserSource?: 'PDF_SERCOP' | 'TEXT_PASTE' | 'MANUAL';
  importedAt?: string | null;
}

export interface BidFieldOverrideRecord {
  field: 'soceCode' | 'cpcCode' | 'budgetUsd' | 'procedureType' | 'entityName';
  previousValue: string;
  newValue: string;
  reason: string;
  level: 'LEVEL_2_PLIEGO';
  actorUserId: number;
  actorName: string;
  overriddenAt: string;
}

export interface BidRiskOverrideRecord {
  requirementId: string;
  requirementCode: string;
  vaultStatus: string;
  reason: string;
  level: 'LEVEL_3_HARD_LOCK';
  actorUserId: number;
  actorName: string;
  overriddenAt: string;
}

export interface BidFieldLocksSnapshot {
  frozenAt?: string | null;
  frozenByDecision?: 'SUBMITTED' | 'AWARDED' | null;
  frozenByUserId?: number | null;
  overrides?: BidFieldOverrideRecord[];
  riskOverrides?: BidRiskOverrideRecord[];
}

export const organizations = pgTable(
  'organizations',
  {
    id: serial('id').primaryKey(),
    type: organizationTypeEnum('type').notNull(),
    name: text('name').notNull(),
    ruc: text('ruc').notNull(),
    entitySizeMode: entitySizeModeEnum('entity_size_mode').notNull().default('STRICT_CORPORATE'),
    // Persistencia completa de los 13 campos oficiales del SRI (Nivel 1: Blindaje Azul)
    sriLegalName: text('sri_legal_name'),
    sriCommercialName: text('sri_commercial_name'),
    sriStatus: text('sri_status'),
    sriMainActivity: text('sri_main_activity'),
    sriTaxpayerType: text('sri_taxpayer_type'),
    sriRegime: text('sri_regime'),
    sriAccountingRequired: boolean('sri_accounting_required'),
    sriRetentionAgent: boolean('sri_retention_agent'),
    sriSpecialTaxpayer: boolean('sri_special_taxpayer'),
    sriPhantomTaxpayer: boolean('sri_phantom_taxpayer').notNull().default(false),
    sriMainAddress: text('sri_main_address'),
    sriLegalRepName: text('sri_legal_rep_name'),
    sriLegalRepId: text('sri_legal_rep_id'),
    sriProvinceName: text('sri_province_name'),
    sriVerifiedAt: timestamp('sri_verified_at'),
    // Perfil RUP extraído del Certificado PDF oficial del SERCOP
    rupStatus: text('rup_status'),
    rupNumber: text('rup_number'),
    rupVerifiedAt: timestamp('rup_verified_at'),
    rupProfileJson: jsonb('rup_profile_json')
      .$type<OrgRupProfileSnapshot>()
      .notNull()
      .default({}),
    // Gobierno de Giro Específico de Negocio (GEN) — Empresas Públicas
    genEnabled: boolean('gen_enabled').notNull().default(false),
    genSercopResolution: text('gen_sercop_resolution'),
    genReglamentoPublishedAt: timestamp('gen_reglamento_published_at'),
    genAllowedCpcs: jsonb('gen_allowed_cpcs').$type<string[]>().notNull().default([]),
    // SLAs internos por área (en horas hábiles) y feriados cantonales/nacionales
    internalSlaConfig: jsonb('internal_sla_config')
      .$type<Record<string, number>>()
      .notNull()
      .default({
        REQUIRENTE: 24,
        PLANIFICACION_PAC: 16,
        COMPRAS_PUBLICAS: 24,
        FINANCIERO_PRESUPUESTO: 16,
        JURIDICO: 24,
        MAXIMA_AUTORIDAD: 16,
        GUARDALMACEN_BODEGA: 16,
        CONTABILIDAD_TESORERIA: 24,
      }),
    holidayCalendar: jsonb('holiday_calendar').$type<string[]>().notNull().default([]),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_organizations_ruc_type').on(table.ruc, table.type),
    index('idx_organizations_type').on(table.type),
  ],
);

export interface TenantAreaConfigItem {
  areaCode: string;
  customLabel: string;
  enabled: boolean;
  slaHours: number;
}

export interface TenantSodOverrides {
  entitySizeMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3';
  enforceSercopCertBlocking: boolean;
  voiceNoVoteThresholdUsd: number;
  allowDelegatedAuthoritySignoff: boolean;
}

export interface TenantBrandingConfig {
  displayName: string;
  shortCode: string;
  primaryColor: string;
  accentColor: string;
  logoUrl: string | null;
  documentHeaderTitle: string;
  documentFooterText: string;
}

export interface TenantFeatureFlags {
  enableGenGovernance: boolean;
  enableInternalPolicyModule: boolean;
  enableFailureAnalytics: boolean;
  enableFederatedConsolidation: boolean;
  enableCustomWorkflowSteps: boolean;
}

export const tenantConfigurations = pgTable(
  'tenant_configurations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    customAreasJson: jsonb('custom_areas_json').$type<TenantAreaConfigItem[]>().notNull().default([]),
    sodPolicyOverridesJson: jsonb('sod_policy_overrides_json')
      .$type<TenantSodOverrides>()
      .notNull()
      .default({
        entitySizeMode: 'STRICT_CORPORATE',
        enforceSercopCertBlocking: false,
        voiceNoVoteThresholdUsd: 500000,
        allowDelegatedAuthoritySignoff: true,
      }),
    slaConfigOverridesJson: jsonb('sla_config_overrides_json')
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    internalNormativeSummary: text('internal_normative_summary').notNull().default(''),
    internalNormativeConfigJson: jsonb('internal_normative_config_json')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    brandingConfigJson: jsonb('branding_config_json')
      .$type<TenantBrandingConfig>()
      .notNull()
      .default({
        displayName: '',
        shortCode: '',
        primaryColor: '#0f172a',
        accentColor: '#0284c7',
        logoUrl: null,
        documentHeaderTitle: '',
        documentFooterText: '',
      }),
    featureFlagsJson: jsonb('feature_flags_json')
      .$type<TenantFeatureFlags>()
      .notNull()
      .default({
        enableGenGovernance: true,
        enableInternalPolicyModule: true,
        enableFailureAnalytics: true,
        enableFederatedConsolidation: true,
        enableCustomWorkflowSteps: true,
      }),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_tenant_config_org').on(table.organizationId)],
);

export const organizationMemberships = pgTable(
  'organization_memberships',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    areaCode: areaCodeEnum('area_code').notNull(),
    jobTitle: text('job_title').notNull().default(''),
    isOrgAdmin: boolean('is_org_admin').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_membership_org_user_area').on(
      table.organizationId,
      table.userId,
      table.areaCode,
    ),
    index('idx_membership_user').on(table.userId),
  ],
);
export const consultantClientRucs = pgTable(
  'consultant_client_rucs',
  {
    id: serial('id').primaryKey(),
    consultantOrgId: integer('consultant_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    supplierOrgId: integer('supplier_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    grantedByUserId: integer('granted_by_user_id').references(() => users.id),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_consultant_supplier_pair').on(table.consultantOrgId, table.supplierOrgId),
  ],
);

// ============================================================================
// 2. MONETIZACIÓN MODULAR (PLANS, SUBSCRIPTIONS, ENTITLEMENTS)
// ============================================================================

export const plans = pgTable('plans', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  audience: planAudienceEnum('audience').notNull(),
  billingCycle: text('billing_cycle').notNull().default('MONTHLY'), // MONTHLY | ANNUAL | CREDITS
  priceUsd: numeric('price_usd', { precision: 10, scale: 2 }).notNull().default('0.00'),
  entitlementsJson: jsonb('entitlements_json')
    .$type<Record<string, boolean | number>>()
    .notNull()
    .default({}),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: serial('id').primaryKey(),
    ownerType: subscriptionOwnerTypeEnum('owner_type').notNull(),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
    ownerOrgId: integer('owner_org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    planId: integer('plan_id')
      .references(() => plans.id)
      .notNull(),
    status: subscriptionStatusEnum('status').notNull().default('ACTIVE'),
    creditBalance: integer('credit_balance').notNull().default(0),
    currentPeriodStart: timestamp('current_period_start').defaultNow().notNull(),
    currentPeriodEnd: timestamp('current_period_end'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_subscriptions_owner_user').on(table.ownerUserId),
    index('idx_subscriptions_owner_org').on(table.ownerOrgId),
  ],
);

export const entitlements = pgTable(
  'entitlements',
  {
    id: serial('id').primaryKey(),
    subscriptionId: integer('subscription_id')
      .references(() => subscriptions.id, { onDelete: 'cascade' })
      .notNull(),
    featureKey: text('feature_key').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    numericLimit: integer('numeric_limit'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_entitlement_sub_feature').on(table.subscriptionId, table.featureKey)],
);

// ============================================================================
// 3. MOTOR NORMATIVO VERSIONADO Y CATÁLOGO CPC NIVEL 9
// ============================================================================

export const normativeVersions = pgTable('normative_versions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  effectiveFrom: timestamp('effective_from').notNull(),
  effectiveTo: timestamp('effective_to'),
  summary: text('summary').notNull().default(''),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const normativeRules = pgTable(
  'normative_rules',
  {
    id: serial('id').primaryKey(),
    normativeVersionId: integer('normative_version_id')
      .references(() => normativeVersions.id, { onDelete: 'cascade' })
      .notNull(),
    ruleCode: text('rule_code').notNull(),
    phase: processPhaseEnum('phase'),
    procedureType: procedureTypeEnum('procedure_type'),
    level: normativeLevelEnum('level').notNull().default('LEGAL'),
    citation: text('citation').notNull(),
    literalText: text('literal_text').notNull(),
    whatProceeds: text('what_proceeds').notNull(),
    whatDoesNotProceed: text('what_does_not_proceed').notNull(),
    isBlocking: boolean('is_blocking').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_rule_version_code').on(table.normativeVersionId, table.ruleCode),
    index('idx_rules_phase_proc').on(table.phase, table.procedureType),
  ],
);

export const cpcCatalog = pgTable(
  'cpc_catalog',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(), // CPC Nivel 9
    parentCode5: text('parent_code_5').notNull(),
    description: text('description').notNull(),
    isCatalogoElectronico: boolean('is_catalogo_electronico').notNull().default(false),
    isRestricted: boolean('is_restricted').notNull().default(false),
    requiresDesbloqueoFlow: boolean('requires_desbloqueo_flow').notNull().default(false),
    isNormalized: boolean('is_normalized').notNull().default(true),
    isConsultoria: boolean('is_consultoria').notNull().default(false),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_cpc_parent5').on(table.parentCode5)],
);

// ============================================================================
// 4. ONBOARDING DOCUMENTAL DIFERENCIADO (OBLIGATORIO vs OPCIONAL POR ROL)
// ============================================================================

export const onboardingRequirements = pgTable('onboarding_requirements', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  targetMode: userOperatingModeEnum('target_mode').notNull(),
  roleScope: areaCodeEnum('role_scope'), // Null si aplica a toda la organización/modalidad
  title: text('title').notNull(),
  description: text('description').notNull(),
  severity: requirementSeverityEnum('severity').notNull(),
  unlockedCapabilities: jsonb('unlocked_capabilities').$type<string[]>().notNull().default([]),
  warningWhenMissing: text('warning_when_missing').notNull(),
  isActive: boolean('is_active').notNull().default(true),
});

export const onboardingDocuments = pgTable(
  'onboarding_documents',
  {
    id: serial('id').primaryKey(),
    ownerType: subscriptionOwnerTypeEnum('owner_type').notNull(),
    ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
    ownerOrgId: integer('owner_org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    requirementId: integer('requirement_id')
      .references(() => onboardingRequirements.id, { onDelete: 'cascade' })
      .notNull(),
    status: onboardingDocStatusEnum('status').notNull().default('MISSING'),
    fileName: text('file_name'),
    storageKey: text('storage_key'),
    sha256Hash: text('sha256_hash'),
    issuedAt: timestamp('issued_at'),
    expiresAt: timestamp('expires_at'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_onboarding_docs_user').on(table.ownerUserId, table.requirementId),
    index('idx_onboarding_docs_org').on(table.ownerOrgId, table.requirementId),
  ],
);

// ============================================================================
// 5. EXPEDIENTES, SEGREGACIÓN (SoD), DOBLE RELOJ Y DEVOLUCIONES
// ============================================================================

export const processes = pgTable(
  'processes',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    ownerUserId: integer('owner_user_id').references(() => users.id), // Modo Individual "Mi Puesto"
    entityRuc: text('entity_ruc'), // RUC (13 dígitos) de la entidad contratante — obligatorio para consolidación federada
    entityName: text('entity_name'), // Razón social verificada en SRI de la entidad contratante
    workScope: text('work_scope').notNull().default('INSTITUTIONAL_WORK'), // INSTITUTIONAL_WORK | PERSONAL_DRAFT
    originMode: text('origin_mode').notNull().default('ENTITY_DIRECT'), // ENTITY_DIRECT | INDIVIDUAL_DIRECT | CONSOLIDATED_FROM_INDIVIDUAL
    code: text('code').notNull().unique(),
    soceCode: text('soce_code'),
    title: text('title').notNull(),
    objectDescription: text('object_description').notNull(),
    procedureType: procedureTypeEnum('procedure_type').notNull(),
    normativeVersionId: integer('normative_version_id')
      .references(() => normativeVersions.id)
      .notNull(),
    cpcCode: text('cpc_code').notNull(),
    cpcJustification: text('cpc_justification').notNull().default(''),
    budgetUsd: numeric('budget_usd', { precision: 14, scale: 2 }).notNull(),
    fiscalYear: integer('fiscal_year').notNull(),
    currentPhase: processPhaseEnum('current_phase').notNull().default('PREPARATORIA'),
    currentAreaCode: areaCodeEnum('current_area_code').notNull().default('REQUIRENTE'),
    isGenProcess: boolean('is_gen_process').notNull().default(false),
    awardedSupplierRuc: text('awarded_supplier_ruc'),
    awardedSupplierName: text('awarded_supplier_name'),
    legalDueAt: timestamp('legal_due_at'),
    internalSlaDueAt: timestamp('internal_sla_due_at'),
    internalPolicyExtraHours: numeric('internal_policy_extra_hours', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    contractSignedAt: timestamp('contract_signed_at'),
    requiresSercop04Retention: boolean('requires_sercop_04_retention').notNull().default(false),
    sourceOfTruthJson: jsonb('source_of_truth_json')
      .$type<ProcessSourceOfTruth>()
      .notNull()
      .default({}),
    frozenTemplateVersionMapJson: jsonb('frozen_template_version_map_json')
      .$type<Record<string, { templateId: number; templateVersion: number; frozenAt: string }>>()
      .notNull()
      .default({}),
    status: text('status').notNull().default('ACTIVE'), // ACTIVE | AWARDED | IN_EXECUTION | COMPLETED | DESIERTO_* | CANCELADO_ART34 | ANULADO_ERROR_PROCEDIMIENTO
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_processes_org_year_cpc').on(table.organizationId, table.fiscalYear, table.cpcCode),
    index('idx_processes_org_status_year').on(table.organizationId, table.status, table.fiscalYear),
    index('idx_processes_entity_ruc_soce').on(table.entityRuc, table.soceCode),
    index('idx_processes_owner_user').on(table.ownerUserId),
  ],
);

export const processParticipants = pgTable(
  'process_participants',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id)
      .notNull(),
    areaCode: areaCodeEnum('area_code').notNull(),
    processRole: text('process_role').notNull(),
    hasVote: boolean('has_vote').notNull().default(true), // False para voz sin voto (Financiero/Jurídico >= $500k)
    sodExceptionApproved: boolean('sod_exception_approved').notNull().default(false),
    sodExceptionJustification: text('sod_exception_justification'),
    excuseObjectionReason: text('excuse_objection_reason'),
    // Bloque 7: ciclo de vida del rol, origen bidireccional y cadena de subrogación
    lifecycleStatus: participantLifecycleEnum('lifecycle_status').notNull().default('ACTIVE'),
    assignedFromPortal: text('assigned_from_portal').notNull().default('ENTITY_CONSOLE'), // ENTITY_CONSOLE | INDIVIDUAL_SELF_CLAIM | DELEGATION_CODE | FEDERATION
    subrogatedFromParticipantId: integer('subrogated_from_participant_id'),
    assignedAt: timestamp('assigned_at').defaultNow().notNull(),
    endedAt: timestamp('ended_at'),
  },
  (table) => [
    uniqueIndex('uq_process_participant_role').on(table.processId, table.userId, table.areaCode),
    index('idx_process_participant_active').on(table.processId, table.areaCode, table.lifecycleStatus),
  ],
);

export const processAccessGrants = pgTable(
  'process_access_grants',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    accessCode: text('access_code').notNull().unique(), // Código de delegación (ej. PRC-4F8A-9C12)
    areaCode: areaCodeEnum('area_code').notNull(),
    processRole: text('process_role').notNull(),
    invitedEmail: text('invited_email'), // Opcional: restringe el canje a un correo específico
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    redeemedByUserId: integer('redeemed_by_user_id').references(() => users.id),
    redeemedAt: timestamp('redeemed_at'),
    expiresAt: timestamp('expires_at'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_process_grants_org').on(table.organizationId),
    index('idx_process_grants_process').on(table.processId),
  ],
);

export const processTasks = pgTable(
  'process_tasks',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    phase: processPhaseEnum('phase').notNull(),
    areaCode: areaCodeEnum('area_code').notNull(),
    title: text('title').notNull(),
    parallelGroup: text('parallel_group'), // Agrupa carriles en paralelo antes de una compuerta (Gate)
    sequenceOrder: integer('sequence_order').notNull().default(1),
    status: taskStatusEnum('status').notNull().default('PENDING'),
    assignedUserId: integer('assigned_user_id').references(() => users.id),
    enteredAt: timestamp('entered_at'),
    completedAt: timestamp('completed_at'),
    slaDueAt: timestamp('sla_due_at'),
    legalDueAt: timestamp('legal_due_at'),
    normativeRuleId: integer('normative_rule_id').references(() => normativeRules.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_tasks_process_phase').on(table.processId, table.phase)],
);

export const processReturns = pgTable(
  'process_returns',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    taskId: integer('task_id').references(() => processTasks.id, { onDelete: 'set null' }),
    fromAreaCode: areaCodeEnum('from_area_code').notNull(),
    toAreaCode: areaCodeEnum('to_area_code').notNull(),
    returnedByUserId: integer('returned_by_user_id')
      .references(() => users.id)
      .notNull(),
    // Supremacía normativa: INTERNAL_POLICY nunca puede disfrazarse de LEGAL
    category: returnCategoryEnum('category').notNull(),
    normativeRuleId: integer('normative_rule_id').references(() => normativeRules.id),
    observedField: text('observed_field').notNull(),
    reason: text('reason').notNull(),
    requiredFix: text('required_fix').notNull(),
    extraHoursAdded: numeric('extra_hours_added', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_returns_process').on(table.processId)],
);

// ============================================================================
// 6. PLANTILLAS PROPIAS (.docx/.xlsx), ANTIVIRUS NORMATIVO Y EXPEDIENTE DIGITAL
// ============================================================================

export const documentTemplates = pgTable(
  'document_templates',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }), // Null = plantilla base oficial del sistema
    docType: text('doc_type').notNull(), // INFORME_NECESIDAD | TDR | ESTUDIO_MERCADO | ACTA_RECEPCION | etc.
    name: text('name').notNull(),
    isoCode: text('iso_code'),
    isOfficialSercopInalterable: boolean('is_official_sercop_inalterable').notNull().default(false),
    storageKey: text('storage_key'),
    mappedVariables: jsonb('mapped_variables').$type<string[]>().notNull().default([]),
    reconciliationJson: jsonb('reconciliation_json')
      .$type<TemplateReconciliationSnapshot>()
      .notNull()
      .default({}),
    antivirusStatus: antivirusStatusEnum('antivirus_status').notNull().default('PASS'),
    antivirusFindings: jsonb('antivirus_findings')
      .$type<Array<{ severity: string; code: string; message: string; citation?: string }>>()
      .notNull()
      .default([]),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_templates_org_doctype').on(table.organizationId, table.docType)],
);

export const processDocuments = pgTable(
  'process_documents',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    templateId: integer('template_id').references(() => documentTemplates.id, {
      onDelete: 'set null',
    }),
    phase: processPhaseEnum('phase').notNull(),
    docType: text('doc_type').notNull(),
    fileName: text('file_name').notNull(),
    storageKey: text('storage_key').notNull(),
    sha256Hash: text('sha256_hash').notNull(),
    version: integer('version').notNull().default(1),
    lifecycleState: text('lifecycle_state').notNull().default('DRAFT'), // DRAFT | FINALIZED | SIGNED
    templateVersionUsed: integer('template_version_used'),
    sourceOfTruthVersionAtGen: integer('source_of_truth_version_at_gen').notNull().default(1),
    isOutdatedAgainstTruth: boolean('is_outdated_against_truth').notNull().default(false),
    watermarkApplied: boolean('watermark_applied').notNull().default(false),
    firmaEcReportJson: jsonb('firma_ec_report_json').$type<FirmaEcFileVerificationItem | null>(),
    visibility: documentVisibilityEnum('visibility').notNull().default('PRIVATE_ORG'),
    hasElectronicSignature: boolean('has_electronic_signature').notNull().default(false),
    uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_process_docs_process_phase').on(table.processId, table.phase)],
);

// ============================================================================
// 7. WORKSPACE PROVEEDOR (BÓVEDA HABILITANTE Y MESA DE ANÁLISIS DE PLIEGOS/TDR)
// ============================================================================

export const supplierVaultItems = pgTable(
  'supplier_vault_items',
  {
    id: serial('id').primaryKey(),
    supplierOrgId: integer('supplier_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    folderCode: text('folder_code').notNull().default('01_LEGAL_CORPORATIVO'),
    reusabilityScope: text('reusability_scope').notNull().default('REUSABLE_PERMANENT'),
    category: text('category').notNull(), // RUP | RUC | SRI | IESS | PERFIL_INTEGRIDAD | EXPERIENCIA | NOMBRAMIENTO | FINANCIERO | TECNICO
    title: text('title').notNull(),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    fileSizeBytes: integer('file_size_bytes'),
    storageKey: text('storage_key'),
    sha256Hash: text('sha256_hash'),
    currentVersion: integer('current_version').notNull().default(1),
    validityDays: integer('validity_days'),
    issuedAt: timestamp('issued_at'),
    expiresAt: timestamp('expires_at'),
    status: onboardingDocStatusEnum('status').notNull().default('VALID'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_vault_supplier_cat').on(table.supplierOrgId, table.category),
    index('idx_vault_supplier_folder').on(table.supplierOrgId, table.folderCode),
    index('idx_vault_supplier_expires').on(table.supplierOrgId, table.expiresAt),
  ],
);

export const supplierVaultItemVersions = pgTable(
  'supplier_vault_item_versions',
  {
    id: serial('id').primaryKey(),
    vaultItemId: integer('vault_item_id')
      .references(() => supplierVaultItems.id, { onDelete: 'cascade' })
      .notNull(),
    supplierOrgId: integer('supplier_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    versionNumber: integer('version_number').notNull(),
    title: text('title').notNull(),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    fileSizeBytes: integer('file_size_bytes'),
    storageKey: text('storage_key'),
    sha256Hash: text('sha256_hash'),
    issuedAt: timestamp('issued_at'),
    expiresAt: timestamp('expires_at'),
    replacedReason: text('replaced_reason').notNull().default('Actualización de respaldo documental'),
    archivedByUserId: integer('archived_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    archivedAt: timestamp('archived_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_vault_item_version').on(table.vaultItemId, table.versionNumber),
    index('idx_vault_versions_org').on(table.supplierOrgId, table.archivedAt),
  ],
);

export const supplierNotificationPreferences = pgTable(
  'supplier_notification_preferences',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    emailEnabled: boolean('email_enabled').notNull().default(false),
    emailAddress: text('email_address'),
    whatsappEnabled: boolean('whatsapp_enabled').notNull().default(false),
    whatsappPhoneE164: text('whatsapp_phone_e164'),
    alertDaysBeforeJson: jsonb('alert_days_before_json')
      .$type<number[]>()
      .notNull()
      .default([30, 15, 7, 1]),
    includeExpiredDigest: boolean('include_expired_digest').notNull().default(true),
    lopdpOptIn: boolean('lopdp_opt_in').notNull().default(false),
    lopdpConsentVersion: text('lopdp_consent_version').notNull().default('LOPDP-EC-2026-V1'),
    lopdpConsentedAt: timestamp('lopdp_consented_at'),
    lopdpRevokedAt: timestamp('lopdp_revoked_at'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_supplier_notif_pref_org_user').on(table.organizationId, table.userId),
  ],
);

export const expirationAlertDispatches = pgTable(
  'expiration_alert_dispatches',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    vaultItemId: integer('vault_item_id')
      .references(() => supplierVaultItems.id, { onDelete: 'cascade' })
      .notNull(),
    channel: text('channel').notNull(), // EMAIL | WHATSAPP
    recipientMasked: text('recipient_masked').notNull(),
    thresholdDays: integer('threshold_days').notNull(),
    daysRemaining: integer('days_remaining').notNull(),
    status: text('status').notNull(), // DISPATCHED | QUEUED_NO_PROVIDER | SKIPPED_NO_OPT_IN | FAILED
    providerName: text('provider_name').notNull().default('NONE'),
    messagePreview: text('message_preview').notNull(),
    errorMessage: text('error_message'),
    dispatchedAt: timestamp('dispatched_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_exp_alert_org_time').on(table.organizationId, table.dispatchedAt),
    index('idx_exp_alert_item_channel').on(table.vaultItemId, table.channel, table.thresholdDays),
  ],
);

export const bidAnalyses = pgTable(
  'bid_analyses',
  {
    id: serial('id').primaryKey(),
    supplierOrgId: integer('supplier_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    soceCode: text('soce_code').notNull(),
    entityName: text('entity_name').notNull(),
    processTitle: text('process_title').notNull(),
    procedureType: procedureTypeEnum('procedure_type').notNull(),
    cpcCode: text('cpc_code').notNull(),
    budgetUsd: numeric('budget_usd', { precision: 14, scale: 2 }).notNull(),
    decision: bidDecisionEnum('decision').notNull().default('ANALYZING'),
    goNoGoReason: text('go_no_go_reason'),
    pliegoStorageKey: text('pliego_storage_key'),
    tdrStorageKey: text('tdr_storage_key'),
    requirementsMatrixJson: jsonb('requirements_matrix_json')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    evaluationParamsJson: jsonb('evaluation_params_json')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    riskAlertsJson: jsonb('risk_alerts_json')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    generatedQuestionsJson: jsonb('generated_questions_json')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    // Blindaje de campos críticos (Nivel 2: overrides de pliego; Nivel 3: riesgos y congelamiento SUBMITTED/AWARDED)
    fieldLocksJson: jsonb('field_locks_json')
      .$type<BidFieldLocksSnapshot>()
      .notNull()
      .default({}),
    createdByUserId: integer('created_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_bids_supplier').on(table.supplierOrgId)],
);

// ============================================================================
// 8. BANCO DE REFERENCIAS / BUENAS PRÁCTICAS Y AUDITORÍA INMUTABLE (CGE)
// ============================================================================

export const knowledgeBankEntries = pgTable(
  'knowledge_bank_entries',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }), // Null = plantilla comunitaria curada y anonimizada
    visibility: documentVisibilityEnum('visibility').notNull().default('PRIVATE_ORG'),
    cpcCode: text('cpc_code').notNull(),
    procedureType: procedureTypeEnum('procedure_type').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    lessonsLearned: text('lessons_learned').notNull().default(''),
    sourceProcessId: integer('source_process_id').references(() => processes.id, {
      onDelete: 'set null',
    }),
    isAnonymizedVerified: boolean('is_anonymized_verified').notNull().default(false),
    templateDataJson: jsonb('template_data_json')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_knowledge_cpc_proc').on(table.cpcCode, table.procedureType)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    processId: integer('process_id').references(() => processes.id, { onDelete: 'set null' }),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorAreaCode: areaCodeEnum('actor_area_code'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    payloadHash: text('payload_hash').notNull(),
    detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_org_created').on(table.organizationId, table.createdAt),
    index('idx_audit_process_created').on(table.processId, table.createdAt),
  ],
);

// ============================================================================
// 9. BLOQUE 7: GRAFO DE ROLES, NO INJERENCIA (SHA-256), SUBROGACIÓN Y LOPDP
// ============================================================================

export const roleContextReadMatrix = pgTable(
  'role_context_read_matrix',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }), // Null = matriz nacional base; non-null = override multi-tenant por entidad
    readerAreaCode: areaCodeEnum('reader_area_code').notNull(),
    sourceAreaCode: areaCodeEnum('source_area_code').notNull(),
    canRead: boolean('can_read').notNull().default(true),
    rationale: text('rationale').notNull().default(''),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_context_read_matrix').on(
      table.organizationId,
      table.readerAreaCode,
      table.sourceAreaCode,
    ),
    index('idx_context_matrix_org').on(table.organizationId),
  ],
);
export const processRoleSubmissions = pgTable(
  'process_role_submissions',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    participantId: integer('participant_id')
      .references(() => processParticipants.id, { onDelete: 'restrict' })
      .notNull(),
    areaCode: areaCodeEnum('area_code').notNull(),
    versionNumber: integer('version_number').notNull(),
    submissionType: text('submission_type').notNull(),
    title: text('title').notNull(),
    contentText: text('content_text').notNull(),
    structuredDataJson: jsonb('structured_data_json')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    attachmentName: text('attachment_name'),
    previousSubmissionId: integer('previous_submission_id'),
    previousHash: text('previous_hash').notNull().default('GENESIS'),
    contentSha256: text('content_sha256').notNull(),
    chainSha256: text('chain_sha256').notNull(),
    submittedByUserId: integer('submitted_by_user_id')
      .references(() => users.id)
      .notNull(),
    submittedByCedula: text('submitted_by_cedula'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_submission_proc_area_version').on(
      table.processId,
      table.areaCode,
      table.versionNumber,
    ),
    index('idx_submissions_process_area').on(table.processId, table.areaCode),
  ],
);

export const processRoleObservations = pgTable(
  'process_role_observations',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    targetSubmissionId: integer('target_submission_id')
      .references(() => processRoleSubmissions.id, { onDelete: 'cascade' })
      .notNull(),
    targetAreaCode: areaCodeEnum('target_area_code').notNull(),
    authorUserId: integer('author_user_id')
      .references(() => users.id)
      .notNull(),
    authorRoleLabel: text('author_role_label').notNull(),
    severity: text('severity').notNull().default('RECOMMENDATION'), // INFO | RECOMMENDATION | LEGAL_ALERT
    observationText: text('observation_text').notNull(),
    legalCitation: text('legal_citation'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_role_obs_process').on(table.processId),
    index('idx_role_obs_submission').on(table.targetSubmissionId),
  ],
);

export const processRoleSubrogations = pgTable(
  'process_role_subrogations',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    areaCode: areaCodeEnum('area_code').notNull(),
    outgoingParticipantId: integer('outgoing_participant_id')
      .references(() => processParticipants.id)
      .notNull(),
    incomingParticipantId: integer('incoming_participant_id')
      .references(() => processParticipants.id)
      .notNull(),
    reasonCode: subrogationReasonEnum('reason_code').notNull(),
    administrativeActRef: text('administrative_act_ref').notNull(),
    justification: text('justification').notNull(),
    handoverHash: text('handover_hash').notNull(),
    executedByUserId: integer('executed_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_subrogations_process').on(table.processId)],
);

export const federationConsolidationRequests = pgTable(
  'federation_consolidation_requests',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    entityRuc: text('entity_ruc').notNull(),
    targetUserId: integer('target_user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    requestedByUserId: integer('requested_by_user_id')
      .references(() => users.id)
      .notNull(),
    administrativeActRef: text('administrative_act_ref').notNull(),
    requestMessage: text('request_message').notNull(),
    status: federationStatusEnum('status').notNull().default('PENDING_CONSENT'),
    decisionNote: text('decision_note'),
    consentTextVersion: text('consent_text_version').notNull().default('LOPDP-EC-v1.0'),
    consentReceiptHash: text('consent_receipt_hash'),
    consentIpAddress: text('consent_ip_address'),
    respondedAt: timestamp('responded_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_federation_org_status').on(table.organizationId, table.status),
    index('idx_federation_target_user').on(table.targetUserId, table.status),
    index('idx_federation_process').on(table.processId),
  ],
);

// ============================================================================
// 10. BLOQUE 8: ANALÍTICA DE FALLOS, NORMATIVA INTERNA Y SIMPLIFICACIÓN LOOETA
// ============================================================================

export interface InternalWorkflowStep {
  stepOrder: number;
  name: string;
  areaCode: string;
  estimatedHours: number;
  requiredSignature: boolean;
  legalBasisType: 'LEGAL' | 'INTERNAL_POLICY';
  documentsRequested: string[];
  canRunInParallelWith?: string | null;
}

export interface PolicyCompatibilityFinding {
  code: string;
  severity: 'CONFLICT' | 'OBSERVATION' | 'SAFEGUARD';
  statute: string;
  title: string;
  detail: string;
  affectedSteps: string[];
}

export const processFailureEvents = pgTable(
  'process_failure_events',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    outcomeType: text('outcome_type').notNull(), // DESIERTO_SIN_OFERTAS | DESIERTO_INCONVENIENTE | DESIERTO_INHABILITADOS | CANCELADO_ART34 | ANULADO_ERROR_PROCEDIMIENTO | FALLO_FASE_CRITICO
    failedPhase: processPhaseEnum('failed_phase').notNull(),
    responsibleAreaCode: areaCodeEnum('responsible_area_code').notNull(),
    responsibleUserId: integer('responsible_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    rootCauseCategory: failureRootCauseEnum('root_cause_category').notNull(),
    legalCitation: text('legal_citation').notNull(),
    summary: text('summary').notNull(),
    correctiveAction: text('corrective_action').notNull().default(''),
    reworkHoursLost: numeric('rework_hours_lost', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    budgetImpactedUsd: numeric('budget_impacted_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    preventable: boolean('preventable').notNull().default(true),
    recordedByUserId: integer('recorded_by_user_id')
      .references(() => users.id)
      .notNull(),
    occurredAt: timestamp('occurred_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_failure_events_org_outcome').on(table.organizationId, table.outcomeType),
    index('idx_failure_events_org_cause').on(table.organizationId, table.rootCauseCategory),
    index('idx_failure_events_process').on(table.processId),
  ],
);

export const internalNormativeDocuments = pgTable(
  'internal_normative_documents',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    docType: internalPolicyDocTypeEnum('doc_type').notNull(),
    resolutionNumber: text('resolution_number').notNull().default(''),
    effectiveDate: timestamp('effective_date'),
    summary: text('summary').notNull().default(''),
    rawContentText: text('raw_content_text').notNull().default(''),
    workflowStepsJson: jsonb('workflow_steps_json')
      .$type<InternalWorkflowStep[]>()
      .notNull()
      .default([]),
    complianceStatus: policyComplianceStatusEnum('compliance_status')
      .notNull()
      .default('COMPATIBLE'),
    compatibilityFindingsJson: jsonb('compatibility_findings_json')
      .$type<PolicyCompatibilityFinding[]>()
      .notNull()
      .default([]),
    baselineTotalHours: numeric('baseline_total_hours', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    optimizedTotalHours: numeric('optimized_total_hours', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    potentialHoursSaved: numeric('potential_hours_saved', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    sha256Hash: text('sha256_hash').notNull(),
    uploadedByUserId: integer('uploaded_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_internal_normatives_org').on(table.organizationId),
    index('idx_internal_normatives_status').on(table.organizationId, table.complianceStatus),
  ],
);

export const workflowSimplificationRecommendations = pgTable(
  'workflow_simplification_recommendations',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    normativeDocumentId: integer('normative_document_id')
      .references(() => internalNormativeDocuments.id, { onDelete: 'cascade' })
      .notNull(),
    recommendationCode: text('recommendation_code').notNull(),
    category: text('category').notNull(), // ELIMINATE_DUPLICATE_STEP | PARALLELIZE_LANES | REMOVE_REDUNDANT_DOC | ALIGN_LEGAL_DEADLINE | PRESERVE_SOD_CONTROL
    title: text('title').notNull(),
    description: text('description').notNull(),
    affectedAreasJson: jsonb('affected_areas_json').$type<string[]>().notNull().default([]),
    legalBasis: text('legal_basis').notNull(),
    controlImpactCheck: text('control_impact_check').notNull(),
    estimatedHoursSaved: numeric('estimated_hours_saved', { precision: 8, scale: 2 })
      .notNull()
      .default('0.00'),
    priority: text('priority').notNull().default('MEDIUM'), // HIGH | MEDIUM | LOW
    status: simplificationStatusEnum('status').notNull().default('PROPOSED'),
    decisionNote: text('decision_note'),
    decidedByUserId: integer('decided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedAt: timestamp('decided_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_simplification_recs_org_status').on(table.organizationId, table.status),
    index('idx_simplification_recs_doc').on(table.normativeDocumentId),
  ],
);

// ============================================================================
// 11. BLOQUE 9: LEDGER DE CRÉDITOS ATÓMICO, CONTINUIDAD COMERCIAL Y FACTURACIÓN DUAL (B2C / B2G)
// ============================================================================

export const creditLedgerEntries = pgTable(
  'credit_ledger_entries',
  {
    id: serial('id').primaryKey(),
    subscriptionId: integer('subscription_id')
      .references(() => subscriptions.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    txType: creditLedgerTxTypeEnum('tx_type').notNull(),
    deltaCredits: integer('delta_credits').notNull(), // Positivo para abono, negativo para consumo
    balanceAfter: integer('balance_after').notNull(),
    referenceType: text('reference_type').notNull(), // SUBSCRIPTION | BID_ANALYSIS | TOPUP | WEBHOOK | CONTINUITY | B2G_ORDER
    referenceId: text('reference_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    description: text('description').notNull(),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdByUserId: integer('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_credit_ledger_idempotency').on(table.idempotencyKey),
    index('idx_credit_ledger_subscription').on(table.subscriptionId, table.createdAt),
    index('idx_credit_ledger_org').on(table.organizationId, table.createdAt),
    index('idx_credit_ledger_user').on(table.userId, table.createdAt),
  ],
);

export const commercialContinuityStates = pgTable(
  'commercial_continuity_states',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    personalSubscriptionId: integer('personal_subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    coveringOrganizationId: integer('covering_organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    coveringSubscriptionId: integer('covering_subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    status: continuityStatusEnum('status').notNull().default('ACTIVE_PERSONAL'),
    zeroDoubleChargeActive: boolean('zero_double_charge_active').notNull().default(false),
    preservedRemainingDays: integer('preserved_remaining_days').notNull().default(0),
    expansionFloorSeats: integer('expansion_floor_seats').notNull().default(1),
    expansionFloorUsd: numeric('expansion_floor_usd', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    creditOffsetUsd: numeric('credit_offset_usd', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    continuityNote: text('continuity_note').notNull().default(''),
    lastTransitionAt: timestamp('last_transition_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_continuity_user').on(table.userId, table.status),
    index('idx_continuity_org').on(table.coveringOrganizationId, table.status),
  ],
);

export const billingWebhookEvents = pgTable(
  'billing_webhook_events',
  {
    id: serial('id').primaryKey(),
    provider: text('provider').notNull(), // STRIPE | PAYPHONE | KUSHKI | PLACETOPAY | SIMULATED_B2C
    externalEventId: text('external_event_id').notNull(),
    eventType: text('event_type').notNull(),
    signatureVerified: boolean('signature_verified').notNull().default(false),
    payloadHash: text('payload_hash').notNull(),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    status: webhookProcessStatusEnum('status').notNull().default('PROCESSED'),
    subscriptionId: integer('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    amountUsd: numeric('amount_usd', { precision: 10, scale: 2 }).notNull().default('0.00'),
    currency: text('currency').notNull().default('USD'),
    errorMessage: text('error_message'),
    processedAt: timestamp('processed_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_billing_webhook_external_event').on(table.provider, table.externalEventId),
    index('idx_billing_webhook_org').on(table.organizationId, table.createdAt),
    index('idx_billing_webhook_user').on(table.userId, table.createdAt),
  ],
);

export const b2gBillingOrders = pgTable(
  'b2g_billing_orders',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    planId: integer('plan_id')
      .references(() => plans.id)
      .notNull(),
    proformaNumber: text('proforma_number').notNull(),
    fiscalYear: integer('fiscal_year').notNull(),
    seatCount: integer('seat_count').notNull().default(10),
    unitPriceUsd: numeric('unit_price_usd', { precision: 10, scale: 2 }).notNull(),
    subtotalUsd: numeric('subtotal_usd', { precision: 10, scale: 2 }).notNull(),
    continuityDiscountUsd: numeric('continuity_discount_usd', { precision: 10, scale: 2 })
      .notNull()
      .default('0.00'),
    ivaRatePct: numeric('iva_rate_pct', { precision: 5, scale: 2 }).notNull().default('15.00'),
    ivaAmountUsd: numeric('iva_amount_usd', { precision: 10, scale: 2 }).notNull(),
    totalUsd: numeric('total_usd', { precision: 10, scale: 2 }).notNull(),
    expansionFloorProtected: boolean('expansion_floor_protected').notNull().default(true),
    cpcSuggested: text('cpc_suggested').notNull().default('831410011'),
    procurementChannel: text('procurement_channel').notNull().default('INFIMA_CUANTIA'),
    status: b2gOrderStatusEnum('status').notNull().default('PROFORMA_ISSUED'),
    purchaseOrderNumber: text('purchase_order_number'),
    budgetCertNumber: text('budget_cert_number'),
    soceProcessCode: text('soce_process_code'),
    activatedSubscriptionId: integer('activated_subscription_id').references(
      () => subscriptions.id,
      { onDelete: 'set null' },
    ),
    sriInvoiceSequential: text('sri_invoice_sequential'),
    sriAccessKey49: text('sri_access_key_49'),
    sriAuthorizedAt: timestamp('sri_authorized_at'),
    bceCurReference: text('bce_cur_reference'),
    paidAt: timestamp('paid_at'),
    validUntil: timestamp('valid_until').notNull(),
    proformaSha256: text('proforma_sha256').notNull(),
    notes: text('notes'),
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_b2g_orders_proforma_number').on(table.proformaNumber),
    index('idx_b2g_orders_org_status').on(table.organizationId, table.status),
  ],
);

// ============================================================================
// 12. BLOQUE 10: EJECUCIÓN CONTRACTUAL BILATERAL (GARANTÍAS, PLANILLAS, MULTAS DE 461 Y ACTAS NCI 401-01)
// ============================================================================

export const contractGuarantees = pgTable(
  'contract_guarantees',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    guaranteeType: guaranteeTypeEnum('guarantee_type').notNull(),
    policyNumber: text('policy_number').notNull(),
    issuerName: text('issuer_name').notNull(), // Aseguradora o Banco emisor
    amountUsd: numeric('amount_usd', { precision: 14, scale: 2 }).notNull(),
    coveragePct: numeric('coverage_pct', { precision: 6, scale: 2 }).notNull().default('5.00'),
    issuedAt: timestamp('issued_at').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    status: guaranteeStatusEnum('status').notNull().default('ACTIVE'),
    renewalAlertDays: integer('renewal_alert_days').notNull().default(15),
    custodyNotes: text('custody_notes').notNull().default(''),
    releasedAt: timestamp('released_at'),
    recordedByUserId: integer('recorded_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_contract_guarantees_process').on(table.processId, table.status),
    index('idx_contract_guarantees_expires').on(table.expiresAt),
  ],
);

export const contractPaymentInstallments = pgTable(
  'contract_payment_installments',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    installmentNumber: integer('installment_number').notNull(),
    title: text('title').notNull(),
    deliverableSummary: text('deliverable_summary').notNull().default(''),
    dueDate: timestamp('due_date').notNull(),
    deliveredAt: timestamp('delivered_at'),
    delayDays: integer('delay_days').notNull().default(0),
    netAmountUsd: numeric('net_amount_usd', { precision: 14, scale: 2 }).notNull(),
    ivaRatePct: numeric('iva_rate_pct', { precision: 5, scale: 2 }).notNull().default('15.00'),
    ivaAmountUsd: numeric('iva_amount_usd', { precision: 14, scale: 2 }).notNull(),
    dailyPenaltyPerMil: numeric('daily_penalty_per_mil', { precision: 6, scale: 2 })
      .notNull()
      .default('1.00'), // LOSNCP Art. 71: mínimo 1x1000 diario sobre obligación pendiente
    penaltyAmountUsd: numeric('penalty_amount_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    sercop04RetentionUsd: numeric('sercop_04_retention_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'), // Decreto Ejecutivo 461 (Jul 2026): 0,4% neto si contrato >= USD 1.000.000
    advanceAmortizationUsd: numeric('advance_amortization_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    payableTotalUsd: numeric('payable_total_usd', { precision: 14, scale: 2 }).notNull(),
    supplierInvoiceNumber: text('supplier_invoice_number'),
    bceCurReference: text('bce_cur_reference'),
    status: paymentInstallmentStatusEnum('status').notNull().default('SUBMITTED'),
    observationNote: text('observation_note'),
    submittedByUserId: integer('submitted_by_user_id')
      .references(() => users.id)
      .notNull(),
    approvedByTechUserId: integer('approved_by_tech_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedByAdminUserId: integer('approved_by_admin_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    paidAt: timestamp('paid_at'),
    integritySha256: text('integrity_sha256').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_contract_installment_num').on(table.processId, table.installmentNumber),
    index('idx_contract_installments_process').on(table.processId, table.status),
  ],
);

export const contractReceptionActs = pgTable(
  'contract_reception_acts',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    actType: receptionActTypeEnum('act_type').notNull(),
    actNumber: text('act_number').notNull(),
    signedAt: timestamp('signed_at').notNull(),
    contractAdminUserId: integer('contract_admin_user_id')
      .references(() => users.id)
      .notNull(),
    nonInterveningTechUserId: integer('non_intervening_tech_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    warehouseUserId: integer('warehouse_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    sodVerifiedNci401: boolean('sod_verified_nci401').notNull().default(false),
    sodVerificationNote: text('sod_verification_note').notNull().default(''),
    technicalConformitySummary: text('technical_conformity_summary').notNull(),
    economicLiquidationJson: jsonb('economic_liquidation_json')
      .$type<{
        contractBudgetUsd: number;
        totalNetBilledUsd: number;
        totalPenaltiesUsd: number;
        totalSercop04RetentionUsd: number;
        totalPaidUsd: number;
        remainingBalanceUsd: number;
      }>()
      .notNull(),
    storageKey: text('storage_key'),
    sha256Hash: text('sha256_hash').notNull(),
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_reception_act_process_number').on(table.processId, table.actNumber),
    index('idx_reception_acts_process').on(table.processId, table.actType),
  ],
);

// ============================================================================
// 16. FASE PREPARATORIA: PAC ART. 22 LOSNCP, ESTUDIO DE MERCADO ART. 149 Y ALERTAS
// ============================================================================

export const pacItems = pgTable(
  'pac_items',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id)
      .notNull(),
    fiscalYear: integer('fiscal_year').notNull().default(2026),
    pacCode: text('pac_code').notNull(),
    budgetLineCode: text('budget_line_code').notNull(), // Partida presupuestaria (ej. 530405)
    cpcCode: text('cpc_code').notNull(), // 9 dígitos CPC
    description: text('description').notNull(),
    purchaseType: text('purchase_type').notNull().default('BIEN'), // BIEN | SERVICIO | OBRA | CONSULTORIA
    procedureType: procedureTypeEnum('procedure_type').notNull(),
    quarter: pacQuarterEnum('quarter').notNull().default('C1'),
    plannedBudgetUsd: numeric('planned_budget_usd', { precision: 14, scale: 2 }).notNull(),
    committedBudgetUsd: numeric('committed_budget_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    status: pacItemStatusEnum('status').notNull().default('PLANNED'),
    linkedProcessId: integer('linked_process_id').references(() => processes.id, {
      onDelete: 'set null',
    }),
    certificationNumber: text('certification_number'),
    certifiedAt: timestamp('certified_at'),
    certificationSha256: text('certification_sha256'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_pac_items_org_year').on(table.organizationId, table.fiscalYear, table.quarter),
    index('idx_pac_items_owner_year').on(table.ownerUserId, table.fiscalYear),
    index('idx_pac_items_cpc').on(table.cpcCode),
  ],
);

export const pacReforms = pgTable(
  'pac_reforms',
  {
    id: serial('id').primaryKey(),
    pacItemId: integer('pac_item_id')
      .references(() => pacItems.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    reformResolutionNumber: text('reform_resolution_number').notNull(),
    reformType: pacReformTypeEnum('reform_type').notNull(),
    previousBudgetUsd: numeric('previous_budget_usd', { precision: 14, scale: 2 }).notNull(),
    newBudgetUsd: numeric('new_budget_usd', { precision: 14, scale: 2 }).notNull(),
    previousQuarter: pacQuarterEnum('previous_quarter').notNull(),
    newQuarter: pacQuarterEnum('new_quarter').notNull(),
    justification: text('justification').notNull(),
    sha256Hash: text('sha256_hash').notNull(),
    approvedByUserId: integer('approved_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_pac_reforms_item').on(table.pacItemId, table.createdAt)],
);
export const marketStudies = pgTable(
  'market_studies',
  {
    id: serial('id').primaryKey(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    ownerUserId: integer('owner_user_id')
      .references(() => users.id)
      .notNull(),
    pacItemId: integer('pac_item_id').references(() => pacItems.id, {
      onDelete: 'set null',
    }),
    processId: integer('process_id').references(() => processes.id, {
      onDelete: 'set null',
    }),
    studyCode: text('study_code').notNull(),
    title: text('title').notNull(),
    cpcCode: text('cpc_code').notNull(),
    purchaseType: text('purchase_type').notNull().default('BIEN'),
    selectionMethod: marketSelectionMethodEnum('selection_method')
      .notNull()
      .default('PROMEDIO_SIN_ATIPICOS'),
    computedBudgetUsd: numeric('computed_budget_usd', { precision: 14, scale: 2 }).notNull(),
    minQuoteUsd: numeric('min_quote_usd', { precision: 14, scale: 2 }).notNull(),
    maxQuoteUsd: numeric('max_quote_usd', { precision: 14, scale: 2 }).notNull(),
    meanQuoteUsd: numeric('mean_quote_usd', { precision: 14, scale: 2 }).notNull(),
    medianQuoteUsd: numeric('median_quote_usd', { precision: 14, scale: 2 }).notNull(),
    dispersionPct: numeric('dispersion_pct', { precision: 6, scale: 2 }).notNull().default('0.00'),
    outlierCount: integer('outlier_count').notNull().default(0),
    legalComplianceStatus: marketComplianceStatusEnum('legal_compliance_status')
      .notNull()
      .default('CONFORME_ART149'),
    technicalJustification: text('technical_justification').notNull(),
    integritySha256: text('integrity_sha256').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_market_studies_org').on(table.organizationId, table.createdAt),
    index('idx_market_studies_owner').on(table.ownerUserId, table.createdAt),
  ],
);

export const marketStudyQuotes = pgTable(
  'market_study_quotes',
  {
    id: serial('id').primaryKey(),
    marketStudyId: integer('market_study_id')
      .references(() => marketStudies.id, { onDelete: 'cascade' })
      .notNull(),
    sourceType: marketQuoteSourceEnum('source_type').notNull().default('PROFORMA_PROVEEDOR'),
    supplierRuc: text('supplier_ruc').notNull(),
    supplierName: text('supplier_name').notNull(),
    quoteNumber: text('quote_number').notNull(),
    quotedAt: timestamp('quoted_at').notNull(),
    unitPriceUsd: numeric('unit_price_usd', { precision: 14, scale: 2 }).notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 2 }).notNull().default('1.00'),
    subtotalUsd: numeric('subtotal_usd', { precision: 14, scale: 2 }).notNull(),
    isOutlier: boolean('is_outlier').notNull().default(false),
    outlierReason: text('outlier_reason'),
    excludedFromCalculation: boolean('excluded_from_calculation').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_market_quotes_study').on(table.marketStudyId)],
);

export const alertAcknowledgements = pgTable(
  'alert_acknowledgements',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    alertKey: text('alert_key').notNull(),
    note: text('note').notNull().default('Revisado por el responsable'),
    acknowledgedAt: timestamp('acknowledged_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_alert_ack_user_key').on(table.userId, table.alertKey),
    index('idx_alert_ack_org').on(table.organizationId),
  ],
);

// ============================================================================
// 17. BLOQUE 12: FASE PRECONTRACTUAL BILATERAL (PREGUNTAS ART. 72, CONVALIDACIÓN ART. 79, CALIFICACIÓN Y ADJUDICACIÓN)
// ============================================================================

export const precontractualQuestions = pgTable(
  'precontractual_questions',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    questionNumber: integer('question_number').notNull(),
    askedByLabel: text('asked_by_label').notNull().default('Oferente interesado (SOCE)'),
    askedByRuc: text('asked_by_ruc'),
    askedByUserId: integer('asked_by_user_id')
      .references(() => users.id)
      .notNull(),
    category: text('category').notNull().default('TECNICA'), // TECNICA | LEGAL | ECONOMICA | PLAZOS | GARANTIAS
    questionText: text('question_text').notNull(),
    answerText: text('answer_text'),
    modifiesObjectWarning: boolean('modifies_object_warning').notNull().default(false),
    status: qaStatusEnum('status').notNull().default('PENDING'),
    answeredByUserId: integer('answered_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    answeredAt: timestamp('answered_at'),
    sha256Hash: text('sha256_hash').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_precontractual_q_num').on(table.processId, table.questionNumber),
    index('idx_precontractual_q_process').on(table.processId, table.status),
  ],
);

export const precontractualBids = pgTable(
  'precontractual_bids',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    supplierRuc: text('supplier_ruc').notNull(),
    supplierName: text('supplier_name').notNull(),
    bidCode: text('bid_code').notNull(),
    submittedAt: timestamp('submitted_at').defaultNow().notNull(),
    economicOfferUsd: numeric('economic_offer_usd', { precision: 14, scale: 2 }).notNull(),
    vaeDeclaredPct: numeric('vae_declared_pct', { precision: 6, scale: 2 })
      .notNull()
      .default('0.00'),
    meetsIntegrity: boolean('meets_integrity').notNull().default(true),
    meetsTechnical: boolean('meets_technical').notNull().default(true),
    meetsExperience: boolean('meets_experience').notNull().default(true),
    meetsFinancial: boolean('meets_financial').notNull().default(true),
    meetsVaeThreshold: boolean('meets_vae_threshold').notNull().default(true),
    technicalScore: numeric('technical_score', { precision: 6, scale: 2 })
      .notNull()
      .default('0.00'),
    economicScore: numeric('economic_score', { precision: 6, scale: 2 })
      .notNull()
      .default('0.00'),
    vaeBonusScore: numeric('vae_bonus_score', { precision: 6, scale: 2 })
      .notNull()
      .default('0.00'),
    totalScore: numeric('total_score', { precision: 6, scale: 2 }).notNull().default('0.00'),
    status: precontractualBidStatusEnum('status').notNull().default('RECEIVED'),
    disqualificationReason: text('disqualification_reason'),
    evaluationNotes: text('evaluation_notes').notNull().default(''),
    evaluatedByUserId: integer('evaluated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    evaluatedAt: timestamp('evaluated_at'),
    integritySha256: text('integrity_sha256').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_precontractual_bid_proc_ruc').on(table.processId, table.supplierRuc),
    index('idx_precontractual_bids_process').on(table.processId, table.status),
  ],
);

export const precontractualConvalidations = pgTable(
  'precontractual_convalidations',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    bidId: integer('bid_id')
      .references(() => precontractualBids.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    convalidationNumber: text('convalidation_number').notNull(),
    errorClass: convalidationErrorClassEnum('error_class')
      .notNull()
      .default('ERROR_FORMA_CONVALIDABLE'),
    legalBasis: text('legal_basis').notNull().default('RGLOSNCP Art. 79 (Convalidación de errores de forma)'),
    defectDescription: text('defect_description').notNull(),
    requiredEvidence: text('required_evidence').notNull(),
    businessDaysGranted: integer('business_days_granted').notNull().default(2),
    dueAt: timestamp('due_at').notNull(),
    status: convalidationStatusEnum('status').notNull().default('REQUESTED'),
    supplierResponseText: text('supplier_response_text'),
    supplierEvidenceRef: text('supplier_evidence_ref'),
    respondedAt: timestamp('responded_at'),
    commissionDecisionNote: text('commission_decision_note'),
    decidedByUserId: integer('decided_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedAt: timestamp('decided_at'),
    sha256Hash: text('sha256_hash').notNull(),
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_precontractual_conv_process').on(table.processId, table.status),
    index('idx_precontractual_conv_bid').on(table.bidId),
  ],
);

export const precontractualQualificationActs = pgTable(
  'precontractual_qualification_acts',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    actNumber: text('act_number').notNull(),
    commissionChairName: text('commission_chair_name').notNull(),
    commissionMembersJson: jsonb('commission_members_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    recommendation: precontractualRecommendationEnum('recommendation').notNull(),
    recommendedBidId: integer('recommended_bid_id').references(() => precontractualBids.id, {
      onDelete: 'set null',
    }),
    recommendedSupplierRuc: text('recommended_supplier_ruc'),
    recommendedSupplierName: text('recommended_supplier_name'),
    recommendedAmountUsd: numeric('recommended_amount_usd', { precision: 14, scale: 2 }),
    totalBidsReceived: integer('total_bids_received').notNull().default(0),
    totalBidsQualified: integer('total_bids_qualified').notNull().default(0),
    legalMotivation: text('legal_motivation').notNull(),
    evaluationSnapshotJson: jsonb('evaluation_snapshot_json')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    sha256Hash: text('sha256_hash').notNull(),
    issuedByUserId: integer('issued_by_user_id')
      .references(() => users.id)
      .notNull(),
    issuedAt: timestamp('issued_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_precontractual_act_number').on(table.processId, table.actNumber),
    index('idx_precontractual_acts_process').on(table.processId, table.issuedAt),
  ],
);

// ============================================================================
// 18. BLOQUE 13: MODIFICACIONES (ARTS. 85-89), TERMINACIÓN (ARTS. 92-95) Y EXPEDIENTE FOLIADO CGE
// ============================================================================

export const contractModifications = pgTable(
  'contract_modifications',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    modificationNumber: text('modification_number').notNull(),
    modificationType: contractModificationTypeEnum('modification_type').notNull(),
    legalCitation: text('legal_citation').notNull(),
    originalBudgetUsd: numeric('original_budget_usd', { precision: 14, scale: 2 }).notNull(),
    deltaAmountUsd: numeric('delta_amount_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    cumulativePct: numeric('cumulative_pct', { precision: 6, scale: 2 }).notNull().default('0.00'),
    legalCapPct: numeric('legal_cap_pct', { precision: 6, scale: 2 }).notNull().default('8.00'),
    exceedsLegalCap: boolean('exceeds_legal_cap').notNull().default(false),
    deltaDays: integer('delta_days').notNull().default(0),
    justification: text('justification').notNull(),
    budgetCertNumber: text('budget_cert_number'),
    guaranteeReinforcementRequired: boolean('guarantee_reinforcement_required')
      .notNull()
      .default(false),
    status: contractModificationStatusEnum('status').notNull().default('DRAFT'),
    sha256Hash: text('sha256_hash').notNull(),
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedAt: timestamp('approved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_contract_mod_number').on(table.processId, table.modificationNumber),
    index('idx_contract_mods_process').on(table.processId, table.status),
  ],
);

export const contractTerminations = pgTable(
  'contract_terminations',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    terminationNumber: text('termination_number').notNull(),
    terminationType: contractTerminationTypeEnum('termination_type').notNull(),
    legalCitation: text('legal_citation').notNull(),
    causalSummary: text('causal_summary').notNull(),
    priorNoticeIssuedAt: timestamp('prior_notice_issued_at'),
    priorNoticeDueAt: timestamp('prior_notice_due_at'),
    contractorDefenseText: text('contractor_defense_text'),
    economicLiquidationSummary: text('economic_liquidation_summary').notNull().default(''),
    pendingBalanceUsd: numeric('pending_balance_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    penaltiesAppliedUsd: numeric('penalties_applied_usd', { precision: 14, scale: 2 })
      .notNull()
      .default('0.00'),
    executeGuarantees: boolean('execute_guarantees').notNull().default(false),
    notifySercopIncumplido: boolean('notify_sercop_incumplido').notNull().default(false),
    resolutionNumber: text('resolution_number'),
    status: contractTerminationStatusEnum('status').notNull().default('IN_LIQUIDATION'),
    sha256Hash: text('sha256_hash').notNull(),
    issuedByUserId: integer('issued_by_user_id')
      .references(() => users.id)
      .notNull(),
    resolvedAt: timestamp('resolved_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_contract_term_number').on(table.processId, table.terminationNumber),
    index('idx_contract_terms_process').on(table.processId, table.status),
  ],
);

export interface FoliatedDossierItem {
  folioNumber: number;
  phase: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'GOBERNANZA_SOD' | 'CONTRACTUAL' | 'CIERRE_CGE';
  sourceType: string;
  documentCode: string;
  title: string;
  recordedAt: string;
  sha256Hash: string;
  chainVerified: boolean;
  verificationNote: string;
}

export const electronicDossierExports = pgTable(
  'electronic_dossier_exports',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'set null',
    }),
    folioCode: text('folio_code').notNull(),
    totalFolios: integer('total_folios').notNull().default(0),
    verifiedHashesCount: integer('verified_hashes_count').notNull().default(0),
    brokenChainCount: integer('broken_chain_count').notNull().default(0),
    integrityStatus: dossierIntegrityStatusEnum('integrity_status')
      .notNull()
      .default('VERIFIED_INTACT'),
    manifestJson: jsonb('manifest_json').$type<FoliatedDossierItem[]>().notNull().default([]),
    rootMerkleSha256: text('root_merkle_sha256').notNull(),
    exportedByUserId: integer('exported_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_dossier_export_code').on(table.processId, table.folioCode),
    index('idx_dossier_exports_process').on(table.processId, table.createdAt),
  ],
);

// ============================================================================
// 17. GUÍA "CERO ABANDONO" SRI/RUP, COPILOTO PLIEGO-A-OFERTA Y VERIFICADOR FIRMAEC
// ============================================================================

export interface OfferAnnexDraftItem {
  id: string;
  code: string;
  title: string;
  mandatory: boolean;
  requiresFirmaEc: boolean;
  sourceReference: string;
  content: string;
  updatedAt: string;
}

export interface OfferPliegoExtractedSpec {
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

export interface FirmaEcFileVerificationItem {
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
  status: 'SIGNED_VALID_STRUCTURE' | 'SIGNED_WITH_WARNINGS' | 'UNSIGNED_PDF' | 'TAMPERED_OR_INVALID' | 'NON_PDF_FILE';
  findings: string[];
}

export interface FirmaEcVerificationReport {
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
  files: FirmaEcFileVerificationItem[];
}

export const supplierEnablementTrackers = pgTable(
  'supplier_enablement_trackers',
  {
    id: serial('id').primaryKey(),
    supplierOrgId: integer('supplier_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    completedStepCodesJson: jsonb('completed_step_codes_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    stepNotesJson: jsonb('step_notes_json')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    targetFirstBidDate: timestamp('target_first_bid_date'),
    updatedByUserId: integer('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_enablement_tracker_org').on(table.supplierOrgId)],
);

export const supplierOfferPackages = pgTable(
  'supplier_offer_packages',
  {
    id: serial('id').primaryKey(),
    supplierOrgId: integer('supplier_org_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    bidAnalysisId: integer('bid_analysis_id').references(() => bidAnalyses.id, {
      onDelete: 'set null',
    }),
    soceCode: text('soce_code').notNull(),
    entityName: text('entity_name').notNull(),
    processTitle: text('process_title').notNull(),
    procedureType: text('procedure_type').notNull().default('SUBASTA_INVERSA'),
    cpcCode: text('cpc_code').notNull().default(''),
    budgetUsd: numeric('budget_usd', { precision: 14, scale: 2 }).notNull().default('0.00'),
    sourceFileName: text('source_file_name'),
    sourceSha256Hash: text('source_sha256_hash'),
    extractionModel: text('extraction_model').notNull().default('gemini-helium'),
    extractedSpecJson: jsonb('extracted_spec_json')
      .$type<OfferPliegoExtractedSpec>()
      .notNull(),
    annexDraftsJson: jsonb('annex_drafts_json')
      .$type<OfferAnnexDraftItem[]>()
      .notNull()
      .default([]),
    firmaEcVerificationJson: jsonb('firma_ec_verification_json').$type<FirmaEcVerificationReport | null>(),
    status: text('status').notNull().default('DRAFT'), // DRAFT | ANNEXES_READY | FIRMAEC_VERIFIED
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_offer_packages_org').on(table.supplierOrgId, table.createdAt),
    index('idx_offer_packages_soce').on(table.supplierOrgId, table.soceCode),
  ],
);

// ============================================================================
// RELACIONES DRIZZLE
// ============================================================================

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(organizationMemberships),
  subscriptions: many(subscriptions),
  onboardingDocuments: many(onboardingDocuments),
  sessions: many(userSessions),
  creditLedgerEntries: many(creditLedgerEntries),
  continuityStates: many(commercialContinuityStates),
  pacItems: many(pacItems),
  marketStudies: many(marketStudies),
  alertAcknowledgements: many(alertAcknowledgements),
}));

export const organizationsRelations = relations(organizations, ({ one, many }) => ({
  tenantConfiguration: one(tenantConfigurations, {
    fields: [organizations.id],
    references: [tenantConfigurations.organizationId],
  }),
  memberships: many(organizationMemberships),
  subscriptions: many(subscriptions),
  processes: many(processes),
  onboardingDocuments: many(onboardingDocuments),
  templates: many(documentTemplates),
  vaultItems: many(supplierVaultItems),
  bidAnalyses: many(bidAnalyses),
  contextMatrixRules: many(roleContextReadMatrix),
  federationRequests: many(federationConsolidationRequests),
  failureEvents: many(processFailureEvents),
  internalNormativeDocuments: many(internalNormativeDocuments),
  simplificationRecommendations: many(workflowSimplificationRecommendations),
  creditLedgerEntries: many(creditLedgerEntries),
  b2gBillingOrders: many(b2gBillingOrders),
  webhookEvents: many(billingWebhookEvents),
  contractGuarantees: many(contractGuarantees),
  contractPaymentInstallments: many(contractPaymentInstallments),
  contractReceptionActs: many(contractReceptionActs),
  pacItems: many(pacItems),
  marketStudies: many(marketStudies),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one, many }) => ({
  plan: one(plans, {
    fields: [subscriptions.planId],
    references: [plans.id],
  }),
  entitlements: many(entitlements),
  creditLedgerEntries: many(creditLedgerEntries),
}));

export const processesRelations = relations(processes, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [processes.organizationId],
    references: [organizations.id],
  }),
  normativeVersion: one(normativeVersions, {
    fields: [processes.normativeVersionId],
    references: [normativeVersions.id],
  }),
  participants: many(processParticipants),
  tasks: many(processTasks),
  returns: many(processReturns),
  documents: many(processDocuments),
  roleSubmissions: many(processRoleSubmissions),
  roleObservations: many(processRoleObservations),
  roleSubrogations: many(processRoleSubrogations),
  federationRequests: many(federationConsolidationRequests),
  failureEvents: many(processFailureEvents),
  contractGuarantees: many(contractGuarantees),
  contractPaymentInstallments: many(contractPaymentInstallments),
  contractReceptionActs: many(contractReceptionActs),
  pacItems: many(pacItems),
  marketStudies: many(marketStudies),
  precontractualQuestions: many(precontractualQuestions),
  precontractualBids: many(precontractualBids),
  precontractualConvalidations: many(precontractualConvalidations),
  precontractualQualificationActs: many(precontractualQualificationActs),
  contractModifications: many(contractModifications),
  contractTerminations: many(contractTerminations),
  electronicDossierExports: many(electronicDossierExports),
}));

export const pacItemsRelations = relations(pacItems, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [pacItems.organizationId],
    references: [organizations.id],
  }),
  linkedProcess: one(processes, {
    fields: [pacItems.linkedProcessId],
    references: [processes.id],
  }),
  reforms: many(pacReforms),
  marketStudies: many(marketStudies),
}));

export const marketStudiesRelations = relations(marketStudies, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [marketStudies.organizationId],
    references: [organizations.id],
  }),
  pacItem: one(pacItems, {
    fields: [marketStudies.pacItemId],
    references: [pacItems.id],
  }),
  process: one(processes, {
    fields: [marketStudies.processId],
    references: [processes.id],
  }),
  quotes: many(marketStudyQuotes),
}));

export const precontractualBidsRelations = relations(precontractualBids, ({ one, many }) => ({
  process: one(processes, {
    fields: [precontractualBids.processId],
    references: [processes.id],
  }),
  convalidations: many(precontractualConvalidations),
}));

// ============================================================================
// 18. CENTRO NATIVO DE MENSAJES, ALERTAS Y WEB PUSH (SIN APIS DE PAGO)
// ============================================================================

export const nativeNotifications = pgTable(
  'native_notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    organizationId: integer('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    dedupeKey: text('dedupe_key').notNull(),
    sourceType: text('source_type').notNull().default('VAULT_EXPIRY'), // VAULT_EXPIRY | CONTRACT_GUARANTEE | PROCESS_TASK | SYSTEM
    sourceEntityId: text('source_entity_id'),
    severity: text('severity').notNull().default('WARNING'), // CRITICAL | WARNING | INFO
    title: text('title').notNull(),
    body: text('body').notNull(),
    dueAt: timestamp('due_at'),
    actionUrl: text('action_url'),
    whatsappUrl: text('whatsapp_url'),
    mailtoUrl: text('mailto_url'),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at'),
    snoozedUntil: timestamp('snoozed_until'),
    pushDeliveredAt: timestamp('push_delivered_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_native_notif_user_dedupe').on(table.userId, table.dedupeKey),
    index('idx_native_notif_user_read').on(table.userId, table.isRead, table.createdAt),
    index('idx_native_notif_org').on(table.organizationId, table.createdAt),
  ],
);

export const webPushSubscriptions = pgTable(
  'web_push_subscriptions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    isActive: boolean('is_active').notNull().default(true),
    lastDeliveredAt: timestamp('last_delivered_at'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_web_push_user_endpoint').on(table.userId, table.endpoint),
    index('idx_web_push_user_active').on(table.userId, table.isActive),
  ],
);

// ============================================================================
// 19. CONTROL INTERNO / AUDITORÍA Y BITÁCORA FORENSE POR EXPEDIENTE (MI PUESTO)
// ============================================================================

export const processAuditObservations = pgTable(
  'process_audit_observations',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    documentId: integer('document_id').references(() => processDocuments.id, {
      onDelete: 'set null',
    }),
    documentRefLabel: text('document_ref_label').notNull().default('Expediente general'),
    fieldRef: text('field_ref').notNull().default(''),
    severity: text('severity').notNull().default('FORMAL_WARNING'), // INFO | FORMAL_WARNING | CGE_MATERIAL_RISK
    status: text('status').notNull().default('OPEN'), // OPEN | RESOLVED_IN_PHASE | ACCEPTED_EXCEPTION
    title: text('title').notNull(),
    detail: text('detail').notNull(),
    authorityJustification: text('authority_justification'),
    selfControlAlertNci401: boolean('self_control_alert_nci401').notNull().default(false),
    createdByUserId: integer('created_by_user_id')
      .references(() => users.id)
      .notNull(),
    createdByName: text('created_by_name').notNull(),
    createdByRole: text('created_by_role').notNull().default('Control Interno / Auditoría'),
    resolvedByUserId: integer('resolved_by_user_id').references(() => users.id),
    resolvedAt: timestamp('resolved_at'),
    referenceFileSha256: text('reference_file_sha256'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_proc_audit_obs_proc').on(table.processId, table.status),
    index('idx_proc_audit_obs_created').on(table.processId, table.createdAt),
  ],
);

export const processAuditTrail = pgTable(
  'process_audit_trail',
  {
    id: serial('id').primaryKey(),
    processId: integer('process_id')
      .references(() => processes.id, { onDelete: 'cascade' })
      .notNull(),
    expedienteCode: text('expediente_code').notNull(),
    documentoIdRef: text('documento_id_ref'),
    versionLabel: text('version_label').notNull().default('1.0'),
    actorUserId: integer('actor_user_id').references(() => users.id),
    actorIdCode: text('actor_id_code').notNull(),
    rolEnExpediente: text('rol_en_expediente').notNull(),
    accion: text('accion').notNull(),
    detalle: text('detalle').notNull(),
    hashReferenciaArchivo: text('hash_referencia_archivo'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_proc_audit_trail_proc_time').on(table.processId, table.createdAt),
  ],
);
