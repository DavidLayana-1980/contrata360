export type OperatingMode =
  | 'ENTITY_MULTIAREA'
  | 'INDIVIDUAL_SERVANT'
  | 'SUPPLIER'
  | 'CONSULTANT_MULTI_RUC';

export type ComputedDocStatus = 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'NOT_APPLICABLE';

export interface WorkspaceUser {
  id: number;
  uid: string;
  email: string;
  cedula: string | null;
  fullName: string;
  defaultMode: OperatingMode;
  sercopCertNumber: string | null;
  sercopCertExpiresAt: string | null;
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
}

export interface ConsultantClientRuc {
  linkId: number;
  consultantOrgId: number;
  supplierOrgId: number;
  name: string;
  ruc: string;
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
  { code: 'ADMINISTRADOR_CONTRATO', label: 'Administrador de Contrato' },
  { code: 'REQUIRENTE', label: 'Área Requirente' },
  { code: 'COMPRAS_PUBLICAS', label: 'Compras Públicas' },
] as const;