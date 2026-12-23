export type OperatingMode =
  | 'ENTITY_MULTIAREA'
  | 'INDIVIDUAL_SERVANT'
  | 'SUPPLIER'
  | 'CONSULTANT_MULTI_RUC';

export type ComputedDocStatus = 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'NOT_APPLICABLE';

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

export interface WorkspaceUser {
  id: number;
  uid: string;
  email: string;
  cedula: string | null;
  fullName: string;
  defaultMode: OperatingMode;
  sercopCertNumber: string | null;
  sercopCertExpiresAt: string | null;
  institutionProfile?: ServantInstitutionProfile;
}

export interface TenantAreaConfig {
  areaCode: string;
  customLabel: string;
  enabled: boolean;
  slaHours: number;
}

export interface TenantConfigurationRecord {
  id?: number;
  organizationId: number;
  customAreasJson: TenantAreaConfig[];
  sodPolicyOverridesJson: {
    entitySizeMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3';
    enforceSercopCertBlocking: boolean;
    voiceNoVoteThresholdUsd: number;
    allowDelegatedAuthoritySignoff: boolean;
  };
  slaConfigOverridesJson: Record<string, number>;
  internalNormativeSummary: string;
  internalNormativeConfigJson: Record<string, unknown>;
  brandingConfigJson: {
    displayName: string;
    shortCode: string;
    primaryColor: string;
    accentColor: string;
    logoUrl: string | null;
    documentHeaderTitle: string;
    documentFooterText: string;
  };
  featureFlagsJson: {
    enableGenGovernance: boolean;
    enableInternalPolicyModule: boolean;
    enableFailureAnalytics: boolean;
    enableFederatedConsolidation: boolean;
    enableCustomWorkflowSteps: boolean;
  };
  updatedAt: string;
}

export interface OrgRupProfileDto {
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

export interface OrganizationSriProfileDto {
  sriLegalName: string | null;
  sriCommercialName: string | null;
  sriStatus: string | null;
  sriMainActivity: string | null;
  sriTaxpayerType: string | null;
  sriRegime: string | null;
  sriAccountingRequired: boolean | null;
  sriRetentionAgent: boolean | null;
  sriSpecialTaxpayer: boolean | null;
  sriPhantomTaxpayer: boolean;
  sriMainAddress: string | null;
  sriLegalRepName: string | null;
  sriLegalRepId: string | null;
  sriProvinceName: string | null;
  sriVerifiedAt: string | null;
  rupStatus: string | null;
  rupNumber: string | null;
  rupVerifiedAt: string | null;
  rupProfile: OrgRupProfileDto;
}

export interface OrganizationMembership {
  membershipId: number;
  organizationId: number;
  type: 'ENTITY' | 'SUPPLIER' | 'CONSULTANT';
  name: string;
  ruc: string;
  entitySizeMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3';
  genEnabled: boolean;
  genSercopResolution: string | null;
  genReglamentoPublishedAt: string | null;
  genAllowedCpcs: string[];
  areaCode: string;
  jobTitle: string;
  isOrgAdmin: boolean;
  sriStatus?: string | null;
  sriMainActivity?: string | null;
  sriVerifiedAt?: string | null;
  rupStatus?: string | null;
}

export interface ConsultantClientRuc {
  linkId: number;
  consultantOrgId: number;
  supplierOrgId: number;
  name: string;
  ruc: string;
  sriStatus?: string | null;
  sriMainActivity?: string | null;
  sriVerifiedAt?: string | null;
  rupStatus?: string | null;
}

export interface PlanRecord {
  id: number;
  code: string;
  name: string;
  description: string;
  audience: 'PUBLIC_SERVANT' | 'ENTITY' | 'SUPPLIER' | 'CONSULTANT_MULTI_RUC';
  billingCycle: string;
  priceUsd: string;
  entitlementsJson: Record<string, boolean | number>;
}

export interface ActiveSubscription {
  subscriptionId: number;
  ownerType: 'USER' | 'ORGANIZATION';
  status: string;
  creditBalance: number;
  planId: number;
  planCode: string;
  planName: string;
  audience: string;
  billingCycle: string;
  priceUsd: string;
  entitlementsJson: Record<string, boolean | number>;
  currentPeriodEnd: string | null;
}

export interface OnboardingItem {
  requirementId: number;
  code: string;
  targetMode: OperatingMode;
  roleScope: string | null;
  title: string;
  description: string;
  severity: 'REQUIRED_BLOCKING' | 'OPTIONAL_ADVISORY';
  unlockedCapabilities: string[];
  warningWhenMissing: string;
  status: ComputedDocStatus;
  documentId: number | null;
  fileName: string | null;
  sha256Hash: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  metadataJson: Record<string, unknown>;
  updatedAt: string | null;
}

export interface CapabilityGate {
  capability: string;
  label: string;
  status: 'READY' | 'BLOCKED' | 'DEGRADED';
  reason: string;
  missingRequirementCode?: string;
}

export interface WorkspaceBootstrap {
  entityPortalEnabled: boolean;
  user: WorkspaceUser;
  activeContext: {
    mode: OperatingMode;
    activeOrgId: number | null;
    activeRoleScope: string | null;
  };
  tenantConfig: TenantConfigurationRecord | null;
  activeOrgSriProfile?: OrganizationSriProfileDto | null;
  memberships: OrganizationMembership[];
  clientRucs: ConsultantClientRuc[];
  plans: PlanRecord[];
  activeSubscriptions: ActiveSubscription[];
  resolvedEntitlements: Record<string, boolean | number>;
  onboarding: {
    items: OnboardingItem[];
    capabilityGates: CapabilityGate[];
    advisoryWarnings: string[];
    summary: {
      total: number;
      requiredTotal: number;
      requiredReady: number;
      optionalTotal: number;
      optionalReady: number;
    };
  };
}

export const MODE_LABELS: Record<OperatingMode, string> = {
  ENTITY_MULTIAREA: 'Entidad Multi-Área',
  INDIVIDUAL_SERVANT: 'Mi Puesto Individual',
  SUPPLIER: 'Proveedor / Oferente',
  CONSULTANT_MULTI_RUC: 'Consultor Multi-RUC',
};

export const INDIVIDUAL_ROLES = [
  { code: 'REQUIRENTE', label: 'Área Requirente' },
  { code: 'COMPRAS_PUBLICAS', label: 'Compras Públicas' },
  { code: 'COMISION_TECNICA', label: 'Comisión Técnica / Delegado' },
  { code: 'ADMINISTRADOR_CONTRATO', label: 'Administrador de Contrato' },
  { code: 'FINANCIERO_PRESUPUESTO', label: 'Financiero / Presupuesto / Contabilidad' },
  { code: 'JURIDICO', label: 'Jurídico / Procuraduría' },
  { code: 'MAXIMA_AUTORIDAD', label: 'Máxima Autoridad / Delegado' },
  { code: 'FISCALIZADOR', label: 'Fiscalizador de Obra' },
  { code: 'GUARDALMACEN_BODEGA', label: 'Guardalmacén / Bodega' },
  { code: 'TECNICO_RECEPCION', label: 'Técnico No Interviniente (Recepción)' },
  { code: 'AUDITORIA_INTERNA', label: 'Control Interno / Auditoría (Solo lectura)' },
] as const;