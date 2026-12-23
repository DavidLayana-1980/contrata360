import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import { db } from '../db/index.ts';
import {
  consultantClientRucs,
  creditLedgerEntries,
  entitlements,
  onboardingDocuments,
  onboardingRequirements,
  organizationMemberships,
  organizations,
  plans,
  subscriptions,
  tenantConfigurations,
  users,
  type TenantAreaConfigItem,
  type TenantBrandingConfig,
  type TenantFeatureFlags,
  type TenantSodOverrides,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { isEntityPortalEnabledServer } from '../lib/config.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  inspectEcuadorIdStructure,
  lookupEcuadorIdentification,
} from '../services/ecuador-id-lookup.ts';
import {
  buildSriColumnsFromLookup,
  revalidateOrganizationSriProfile,
  serializeOrgSriProfile,
} from '../services/sri-profile-sync.ts';
import { syncOnboardingToVault } from '../services/vault-onboarding-sync.ts';
import {
  assertUserCanAccessOrg,
  evaluateOnboardingForContext,
  getUserOrganizationsAndClients,
  recordAuditEvent,
  resolveEntitlements,
  type OperatingMode,
} from '../services/entitlements.ts';
import { reconcileCommercialContinuityForOrg } from '../services/billing-continuity.ts';

export const workspaceRouter = Router();
workspaceRouter.use(requireAuth);

const operatingModeSchema = z.enum([
  'ENTITY_MULTIAREA',
  'INDIVIDUAL_SERVANT',
  'SUPPLIER',
  'CONSULTANT_MULTI_RUC',
]);

const areaCodeSchema = z.enum([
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

const institutionProfileSchema = z
  .object({
    entityName: z.string().trim().max(200).optional(),
    entityRuc: z
      .string()
      .trim()
      .transform((v) => v.replace(/\D/g, ''))
      .refine((v) => v === '' || /^\d{13}$/.test(v), 'El RUC institucional debe tener 13 dígitos.')
      .optional(),
    siglas: z.string().trim().max(32).optional(),
    ubicacionCompleta: z.string().trim().max(260).optional(),
    maximaAutoridad: z.string().trim().max(160).optional(),
    cargoMaximaAutoridad: z.string().trim().max(160).optional(),
    correlativoPrefix: z.string().trim().max(48).optional(),
    jobTitle: z.string().trim().max(140).optional(),
    defaultRoleCode: z.string().trim().max(60).optional(),
    headerTitle: z.string().trim().max(180).optional(),
    footerText: z.string().trim().max(240).optional(),
    pieAmountUsd: z.number().positive().max(999_999_999_999).optional(),
    pieFiscalYear: z.number().int().min(2020).max(2040).optional(),
    localHolidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(60).optional(),
    customEntityVariables: z.record(z.string(), z.string().max(400)).optional(),
    lopdpConsentAcceptedAt: z.string().datetime().nullable().optional(),
  })
  .optional();

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  cedula: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v === '' || /^\d{10}$/.test(v), 'La cédula debe tener 10 dígitos.')
    .optional(),
  defaultMode: operatingModeSchema.optional(),
  sercopCertNumber: z.string().trim().max(60).nullable().optional(),
  sercopCertExpiresAt: z.string().datetime().nullable().optional(),
  institutionProfile: institutionProfileSchema,
});

const createOrganizationSchema = z.object({
  type: z.enum(['ENTITY', 'SUPPLIER', 'CONSULTANT']),
  name: z.string().trim().min(3).max(160),
  ruc: z.string().regex(/^\d{13}$/, 'El RUC ecuatoriano debe tener exactamente 13 dígitos numéricos.'),
  entitySizeMode: z.enum(['STRICT_CORPORATE', 'SMALL_ENTITY_LT3']).default('STRICT_CORPORATE'),
  areaCode: areaCodeSchema.optional(),
  jobTitle: z.string().trim().max(120).optional(),
  parentConsultantOrgId: z.number().int().positive().optional(),
});

const updateOrgSettingsSchema = z.object({
  entitySizeMode: z.enum(['STRICT_CORPORATE', 'SMALL_ENTITY_LT3']).optional(),
  genEnabled: z.boolean().optional(),
  genSercopResolution: z.string().trim().max(120).nullable().optional(),
  genReglamentoPublishedAt: z.string().datetime().nullable().optional(),
  genAllowedCpcs: z.array(z.string().regex(/^\d{5,9}$/)).max(200).optional(),
});

const tenantConfigUpdateSchema = z.object({
  customAreasJson: z
    .array(
      z.object({
        areaCode: z.string().trim().min(2).max(60),
        customLabel: z.string().trim().min(2).max(100),
        enabled: z.boolean(),
        slaHours: z.number().int().min(4).max(720),
      }),
    )
    .max(30)
    .optional(),
  sodPolicyOverridesJson: z
    .object({
      entitySizeMode: z.enum(['STRICT_CORPORATE', 'SMALL_ENTITY_LT3']),
      enforceSercopCertBlocking: z.boolean(),
      voiceNoVoteThresholdUsd: z.number().min(100_000).max(5_000_000),
      allowDelegatedAuthoritySignoff: z.boolean(),
    })
    .optional(),
  slaConfigOverridesJson: z.record(z.string(), z.number().int().min(4).max(720)).optional(),
  internalNormativeSummary: z.string().trim().max(4000).optional(),
  internalNormativeConfigJson: z.record(z.string(), z.unknown()).optional(),
  brandingConfigJson: z
    .object({
      displayName: z.string().trim().max(160),
      shortCode: z.string().trim().max(24),
      primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color hexadecimal inválido.'),
      accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color hexadecimal inválido.'),
      logoUrl: z
        .string()
        .trim()
        .max(500)
        .refine(
          (val) => !val || val.startsWith('https://') || val.startsWith('/'),
          'La URL del logotipo debe iniciar con https:// o ruta local.',
        )
        .nullable(),
      documentHeaderTitle: z.string().trim().max(160),
      documentFooterText: z.string().trim().max(240),
    })
    .optional(),
  featureFlagsJson: z
    .object({
      enableGenGovernance: z.boolean(),
      enableInternalPolicyModule: z.boolean(),
      enableFailureAnalytics: z.boolean(),
      enableFederatedConsolidation: z.boolean(),
      enableCustomWorkflowSteps: z.boolean(),
    })
    .optional(),
});

const activatePlanSchema = z.object({
  planCode: z.string().trim().min(2).max(60),
  ownerType: z.enum(['USER', 'ORGANIZATION']),
  organizationId: z.number().int().positive().optional(),
});

const upsertOnboardingDocSchema = z.object({
  ownerType: z.enum(['USER', 'ORGANIZATION']),
  organizationId: z.number().int().positive().optional(),
  status: z.enum(['VALID', 'MISSING', 'NOT_APPLICABLE']),
  fileName: z.string().trim().max(180).nullable().optional(),
  fileBase64: z.string().max(2_800_000).nullable().optional(),
  issuedAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  metadataJson: z.record(z.string(), z.unknown()).optional(),
});

function buildDefaultTenantConfig(org: {
  id: number;
  name: string;
  ruc: string;
  entitySizeMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3';
  internalSlaConfig: Record<string, number>;
}): {
  organizationId: number;
  customAreasJson: TenantAreaConfigItem[];
  sodPolicyOverridesJson: TenantSodOverrides;
  slaConfigOverridesJson: Record<string, number>;
  internalNormativeSummary: string;
  internalNormativeConfigJson: Record<string, unknown>;
  brandingConfigJson: TenantBrandingConfig;
  featureFlagsJson: TenantFeatureFlags;
} {
  return {
    organizationId: org.id,
    customAreasJson: [],
    sodPolicyOverridesJson: {
      entitySizeMode: org.entitySizeMode,
      enforceSercopCertBlocking: false,
      voiceNoVoteThresholdUsd: 500000,
      allowDelegatedAuthoritySignoff: true,
    },
    slaConfigOverridesJson: org.internalSlaConfig ?? {},
    internalNormativeSummary: '',
    internalNormativeConfigJson: {},
    brandingConfigJson: {
      displayName: org.name,
      shortCode: org.ruc.slice(-4),
      primaryColor: '#0f172a',
      accentColor: '#0284c7',
      logoUrl: null,
      documentHeaderTitle: org.name,
      documentFooterText: `RUC ${org.ruc} · Gestión de Contratación Pública`,
    },
    featureFlagsJson: {
      enableGenGovernance: true,
      enableInternalPolicyModule: true,
      enableFailureAnalytics: true,
      enableFederatedConsolidation: true,
      enableCustomWorkflowSteps: true,
    },
  };
}

// GET /api/workspace/bootstrap
workspaceRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();

    const entityPortalEnabled = isEntityPortalEnabledServer();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUser.id);
    const availablePlans = await db.select().from(plans).where(eq(plans.isActive, true));

    const requestedMode = operatingModeSchema.safeParse(req.query['mode']);
    let mode: OperatingMode = requestedMode.success ? requestedMode.data : dbUser.defaultMode;
    if (!entityPortalEnabled && mode === 'ENTITY_MULTIAREA') {
      mode = 'INDIVIDUAL_SERVANT';
    }

    const requestedOrgIdRaw = req.query['orgId'];
    let activeOrgId: number | null =
      typeof requestedOrgIdRaw === 'string' && /^\d+$/.test(requestedOrgIdRaw)
        ? Number(requestedOrgIdRaw)
        : null;

    if (activeOrgId !== null) {
      const access = await assertUserCanAccessOrg(dbUser.id, activeOrgId);
      if (!access.allowed) {
        activeOrgId = null;
      }
    }

    if (activeOrgId === null) {
      if (mode === 'ENTITY_MULTIAREA') {
        activeOrgId = memberships.find((m) => m.type === 'ENTITY')?.organizationId ?? null;
      } else if (mode === 'SUPPLIER') {
        activeOrgId = memberships.find((m) => m.type === 'SUPPLIER')?.organizationId ?? null;
      } else if (mode === 'CONSULTANT_MULTI_RUC') {
        activeOrgId = clientRucs[0]?.supplierOrgId ?? null;
      }
    }

    const subscriptionOrgId =
      mode === 'CONSULTANT_MULTI_RUC'
        ? (memberships.find((m) => m.type === 'CONSULTANT')?.organizationId ?? activeOrgId)
        : activeOrgId;

    const { activeSubscriptions, resolvedEntitlements } = await resolveEntitlements(
      dbUser.id,
      subscriptionOrgId,
    );

    const requestedRole = areaCodeSchema.safeParse(req.query['role']);
    const activeRoleScope = requestedRole.success ? requestedRole.data : 'ADMINISTRADOR_CONTRATO';

    const onboarding = await evaluateOnboardingForContext({
      userId: dbUser.id,
      mode,
      roleScope: mode === 'INDIVIDUAL_SERVANT' ? activeRoleScope : null,
      activeOrgId,
    });

    // Cargar configuración multi-tenant y ficha oficial SRI/RUP de la organización activa
    let tenantConfig = null;
    let activeOrgSriProfile = null;
    if (activeOrgId) {
      const [orgRow] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, activeOrgId))
        .limit(1);

      if (orgRow) {
        activeOrgSriProfile = serializeOrgSriProfile(orgRow);
      }

      if (orgRow && orgRow.type === 'ENTITY') {
        const [existingCfg] = await db
          .select()
          .from(tenantConfigurations)
          .where(eq(tenantConfigurations.organizationId, orgRow.id))
          .limit(1);

        tenantConfig = existingCfg
          ? {
              ...existingCfg,
              updatedAt: existingCfg.updatedAt.toISOString(),
            }
          : {
              ...buildDefaultTenantConfig(orgRow),
              updatedAt: orgRow.updatedAt.toISOString(),
            };
      }
    }

    res.json({
      entityPortalEnabled,
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        cedula: dbUser.cedula,
        fullName: dbUser.fullName,
        defaultMode: dbUser.defaultMode,
        sercopCertNumber: dbUser.sercopCertNumber,
        sercopCertExpiresAt: dbUser.sercopCertExpiresAt?.toISOString() ?? null,
        institutionProfile: dbUser.institutionProfileJson ?? {},
      },
      activeContext: {
        mode,
        activeOrgId,
        activeRoleScope: mode === 'INDIVIDUAL_SERVANT' ? activeRoleScope : null,
      },
      activeOrgSriProfile,
      tenantConfig,
      memberships,
      clientRucs,
      plans: availablePlans,
      activeSubscriptions,
      resolvedEntitlements,
      onboarding,
    });
  } catch (error) {
    console.error('Error in GET /api/workspace/bootstrap:', error);
    res.status(500).json({ error: 'No se pudo cargar el entorno de trabajo.' });
  }
});

// GET /api/workspace/tenant-config/:orgId
workspaceRouter.get('/tenant-config/:orgId', async (req: AuthRequest, res) => {
  try {
    const orgId = Number(req.params['orgId']);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: 'Identificador de entidad inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes acceso a esta entidad.' });
      return;
    }

    const [orgRow] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!orgRow) {
      res.status(404).json({ error: 'Organización no encontrada.' });
      return;
    }

    const [existingCfg] = await db
      .select()
      .from(tenantConfigurations)
      .where(eq(tenantConfigurations.organizationId, orgId))
      .limit(1);

    res.json({
      canEdit: access.isOrgAdmin,
      tenantConfig: existingCfg
        ? { ...existingCfg, updatedAt: existingCfg.updatedAt.toISOString() }
        : { ...buildDefaultTenantConfig(orgRow), updatedAt: orgRow.updatedAt.toISOString() },
    });
  } catch (error) {
    console.error('Error in GET /api/workspace/tenant-config/:orgId:', error);
    res.status(500).json({ error: 'No se pudo consultar la configuración institucional.' });
  }
});

// PUT /api/workspace/tenant-config/:orgId — Multi-tenant configurable por GAD / EP sin reescribir código
workspaceRouter.put('/tenant-config/:orgId', async (req: AuthRequest, res) => {
  try {
    const orgId = Number(req.params['orgId']);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: 'Identificador de entidad inválido.' });
      return;
    }

    const parsed = tenantConfigUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Parámetros multi-tenant inválidos.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un Administrador Central de la entidad puede modificar la configuración institucional.',
      });
      return;
    }

    const input = parsed.data;

    const saved = await db.transaction(async (tx) => {
      const [orgRow] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);

      if (!orgRow) {
        return null;
      }

      const defaults = buildDefaultTenantConfig(orgRow);
      const [existing] = await tx
        .select()
        .from(tenantConfigurations)
        .where(eq(tenantConfigurations.organizationId, orgId))
        .limit(1);

      const mergedSla: Record<string, number> = {
        ...(orgRow.internalSlaConfig ?? {}),
        ...(existing?.slaConfigOverridesJson ?? {}),
        ...(input.slaConfigOverridesJson ?? {}),
      };

      if (input.customAreasJson) {
        for (const area of input.customAreasJson) {
          mergedSla[area.areaCode] = area.slaHours;
        }
      }

      const nextEntitySizeMode =
        input.sodPolicyOverridesJson?.entitySizeMode ??
        existing?.sodPolicyOverridesJson?.entitySizeMode ??
        orgRow.entitySizeMode;

      // Sincroniza organizaciones con SLA y rigor SoD actualizado
      await tx
        .update(organizations)
        .set({
          entitySizeMode: nextEntitySizeMode,
          internalSlaConfig: mergedSla,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));

      if (existing) {
        const [updated] = await tx
          .update(tenantConfigurations)
          .set({
            customAreasJson: input.customAreasJson ?? existing.customAreasJson,
            sodPolicyOverridesJson: input.sodPolicyOverridesJson ?? existing.sodPolicyOverridesJson,
            slaConfigOverridesJson: mergedSla,
            internalNormativeSummary:
              input.internalNormativeSummary ?? existing.internalNormativeSummary,
            internalNormativeConfigJson:
              input.internalNormativeConfigJson ?? existing.internalNormativeConfigJson,
            brandingConfigJson: input.brandingConfigJson ?? existing.brandingConfigJson,
            featureFlagsJson: input.featureFlagsJson ?? existing.featureFlagsJson,
            updatedByUserId: dbUser.id,
            updatedAt: new Date(),
          })
          .where(eq(tenantConfigurations.id, existing.id))
          .returning();
        return updated;
      }

      const [inserted] = await tx
        .insert(tenantConfigurations)
        .values({
          organizationId: orgId,
          customAreasJson: input.customAreasJson ?? defaults.customAreasJson,
          sodPolicyOverridesJson: input.sodPolicyOverridesJson ?? defaults.sodPolicyOverridesJson,
          slaConfigOverridesJson: mergedSla,
          internalNormativeSummary:
            input.internalNormativeSummary ?? defaults.internalNormativeSummary,
          internalNormativeConfigJson:
            input.internalNormativeConfigJson ?? defaults.internalNormativeConfigJson,
          brandingConfigJson: input.brandingConfigJson ?? defaults.brandingConfigJson,
          featureFlagsJson: input.featureFlagsJson ?? defaults.featureFlagsJson,
          updatedByUserId: dbUser.id,
        })
        .returning();

      return inserted;
    });

    if (!saved) {
      res.status(404).json({ error: 'Entidad no encontrada.' });
      return;
    }

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      action: 'TENANT_CONFIGURATION_UPDATED',
      entityType: 'tenant_configurations',
      entityId: String(saved.id),
      details: {
        entitySizeMode: saved.sodPolicyOverridesJson.entitySizeMode,
        customAreasCount: saved.customAreasJson.length,
        brandingDisplayName: saved.brandingConfigJson.displayName,
      },
    });

    res.json({
      tenantConfig: {
        ...saved,
        updatedAt: saved.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    console.error('Error in PUT /api/workspace/tenant-config/:orgId:', error);
    res.status(500).json({ error: 'No se pudo guardar la configuración multi-tenant.' });
  }
});

// PATCH /api/workspace/profile
workspaceRouter.patch('/profile', async (req: AuthRequest, res) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Datos de perfil inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const data = parsed.data;

    if (data.cedula && data.cedula.length === 10) {
      const check = inspectEcuadorIdStructure(data.cedula);
      if (!check.validChecksum) {
        res.status(400).json({ error: 'La cédula ingresada no tiene un dígito verificador válido.' });
        return;
      }
    }

    const mergedInstitutionProfile =
      data.institutionProfile !== undefined
        ? {
            ...(dbUser.institutionProfileJson ?? {}),
            ...data.institutionProfile,
          }
        : undefined;

    const [updated] = await db
      .update(users)
      .set({
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
        ...(data.cedula && data.cedula.length === 10 ? { cedula: data.cedula } : {}),
        ...(data.defaultMode !== undefined ? { defaultMode: data.defaultMode } : {}),
        ...(data.sercopCertNumber !== undefined ? { sercopCertNumber: data.sercopCertNumber } : {}),
        ...(data.sercopCertExpiresAt !== undefined
          ? {
              sercopCertExpiresAt: data.sercopCertExpiresAt
                ? new Date(data.sercopCertExpiresAt)
                : null,
            }
          : {}),
        ...(mergedInstitutionProfile !== undefined
          ? { institutionProfileJson: mergedInstitutionProfile }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(users.id, dbUser.id))
      .returning();

    await recordAuditEvent({
      actorUserId: dbUser.id,
      action: 'PROFILE_UPDATED',
      entityType: 'users',
      entityId: String(dbUser.id),
      details: {
        defaultMode: updated.defaultMode,
        hasCedula: Boolean(updated.cedula),
        hasSercopCert: Boolean(updated.sercopCertNumber),
      },
    });

    res.json({ user: updated });
  } catch (error) {
    console.error('Error in PATCH /api/workspace/profile:', error);
    res.status(500).json({ error: 'No se pudo actualizar el perfil.' });
  }
});

// POST /api/workspace/organizations (Transacción ACID)
workspaceRouter.post('/organizations', async (req: AuthRequest, res) => {
  try {
    const parsed = createOrganizationSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Datos de organización inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const input = parsed.data;

    if (input.type === 'ENTITY' && !isEntityPortalEnabledServer()) {
      res.status(403).json({
        error:
          'El alta directa de Entidades Públicas está reservada cuando se activa el portal institucional.',
      });
      return;
    }

    if (input.parentConsultantOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, input.parentConsultantOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permisos sobre la organización consultora.' });
        return;
      }
      const { resolvedEntitlements } = await resolveEntitlements(
        dbUser.id,
        input.parentConsultantOrgId,
      );
      const maxRucs =
        typeof resolvedEntitlements['limit.max_rucs'] === 'number'
          ? (resolvedEntitlements['limit.max_rucs'] as number)
          : 1;
      const currentLinks = await db
        .select()
        .from(consultantClientRucs)
        .where(
          and(
            eq(consultantClientRucs.consultantOrgId, input.parentConsultantOrgId),
            eq(consultantClientRucs.isActive, true),
          ),
        );

      if (currentLinks.length >= maxRucs) {
        res.status(403).json({
          error: `Tu plan actual permite hasta ${maxRucs} RUC(s). Activa el Plan Consultor Multi-RUC para gestionar hasta 15 empresas aisladas.`,
        });
        return;
      }
    }

    // Nivel 1 (Blindaje Azul): capturar y persistir en servidor los 13 campos oficiales del SRI
    const sriLookup = await lookupEcuadorIdentification(input.ruc).catch(() => null);
    const sriCols = buildSriColumnsFromLookup(sriLookup);

    const createdOrg = await db.transaction(async (tx) => {
      const [org] = await tx
        .insert(organizations)
        .values({
          type: input.type,
          name: sriLookup?.foundInOfficialRegistry && sriLookup.legalName
            ? sriLookup.legalName
            : input.name,
          ruc: input.ruc,
          entitySizeMode: input.entitySizeMode,
          ...sriCols,
          createdByUserId: dbUser.id,
        })
        .returning();

      if (input.type === 'ENTITY') {
        await tx.insert(tenantConfigurations).values({
          organizationId: org.id,
          sodPolicyOverridesJson: {
            entitySizeMode: org.entitySizeMode,
            enforceSercopCertBlocking: false,
            voiceNoVoteThresholdUsd: 500000,
            allowDelegatedAuthoritySignoff: true,
          },
          brandingConfigJson: {
            displayName: org.name,
            shortCode: org.ruc.slice(-4),
            primaryColor: '#0f172a',
            accentColor: '#0284c7',
            logoUrl: null,
            documentHeaderTitle: org.name,
            documentFooterText: `RUC ${org.ruc} · Gestión de Contratación Pública`,
          },
          updatedByUserId: dbUser.id,
        });
      }

      if (input.parentConsultantOrgId && input.type === 'SUPPLIER') {
        await tx.insert(consultantClientRucs).values({
          consultantOrgId: input.parentConsultantOrgId,
          supplierOrgId: org.id,
          grantedByUserId: dbUser.id,
        });
      } else {
        const defaultArea =
          input.areaCode ?? (input.type === 'ENTITY' ? 'COMPRAS_PUBLICAS' : 'PROVEEDOR_GERENCIA');

        await tx.insert(organizationMemberships).values({
          organizationId: org.id,
          userId: dbUser.id,
          areaCode: defaultArea,
          jobTitle:
            input.jobTitle ||
            (input.type === 'ENTITY' ? 'Responsable de Compras' : 'Representante / Gestor'),
          isOrgAdmin: true,
        });
      }

      return org;
    });

    await recordAuditEvent({
      organizationId: createdOrg.id,
      actorUserId: dbUser.id,
      action: 'ORGANIZATION_CREATED',
      entityType: 'organizations',
      entityId: String(createdOrg.id),
      details: {
        type: createdOrg.type,
        ruc: createdOrg.ruc,
        entitySizeMode: createdOrg.entitySizeMode,
        parentConsultantOrgId: input.parentConsultantOrgId ?? null,
      },
    });

    res.status(201).json({ organization: createdOrg });
  } catch (error: unknown) {
    const pgCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : '';
    if (pgCode === '23505') {
      res.status(409).json({ error: 'Ya existe una organización registrada con ese RUC y tipo.' });
      return;
    }
    console.error('Error in POST /api/workspace/organizations:', error);
    res.status(500).json({ error: 'No se pudo crear la organización.' });
  }
});

// PATCH /api/workspace/organizations/:id/settings
workspaceRouter.patch('/organizations/:id/settings', async (req: AuthRequest, res) => {
  try {
    const orgId = Number(req.params['id']);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: 'Identificador de organización inválido.' });
      return;
    }

    const parsed = updateOrgSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Parámetros de configuración inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed || !access.isOrgAdmin) {
      res
        .status(403)
        .json({ error: 'Solo el administrador institucional puede modificar esta configuración.' });
      return;
    }

    const data = parsed.data;
    const [updated] = await db
      .update(organizations)
      .set({
        ...(data.entitySizeMode !== undefined ? { entitySizeMode: data.entitySizeMode } : {}),
        ...(data.genEnabled !== undefined ? { genEnabled: data.genEnabled } : {}),
        ...(data.genSercopResolution !== undefined
          ? { genSercopResolution: data.genSercopResolution }
          : {}),
        ...(data.genReglamentoPublishedAt !== undefined
          ? {
              genReglamentoPublishedAt: data.genReglamentoPublishedAt
                ? new Date(data.genReglamentoPublishedAt)
                : null,
            }
          : {}),
        ...(data.genAllowedCpcs !== undefined ? { genAllowedCpcs: data.genAllowedCpcs } : {}),
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId))
      .returning();

    await recordAuditEvent({
      organizationId: orgId,
      actorUserId: dbUser.id,
      action: 'ORG_SETTINGS_UPDATED',
      entityType: 'organizations',
      entityId: String(orgId),
      details: {
        entitySizeMode: updated.entitySizeMode,
        genEnabled: updated.genEnabled,
        genAllowedCpcsCount: updated.genAllowedCpcs.length,
      },
    });

    res.json({ organization: updated });
  } catch (error) {
    console.error('Error in PATCH /api/workspace/organizations/:id/settings:', error);
    res.status(500).json({ error: 'No se pudo actualizar la configuración de la organización.' });
  }
});

// POST /api/workspace/organizations/:id/sri-revalidate (Nivel 1: Blindaje Azul — Revalidación oficial SRI)
workspaceRouter.post('/organizations/:id/sri-revalidate', async (req: AuthRequest, res) => {
  try {
    const orgId = Number(req.params['id']);
    if (!Number.isInteger(orgId) || orgId <= 0) {
      res.status(400).json({ error: 'Identificador de organización inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({
        error: 'No tienes permiso para revalidar la ficha oficial del SRI de esta organización.',
      });
      return;
    }

    const result = await revalidateOrganizationSriProfile({
      organizationId: orgId,
      actorUserId: dbUser.id,
    });

    if (!result.ok) {
      res.status(404).json({ error: result.message });
      return;
    }

    res.json(result);
  } catch (error) {
    console.error('Error in POST /api/workspace/organizations/:id/sri-revalidate:', error);
    res.status(502).json({
      error: 'No se pudo completar la revalidación contra el SRI en este momento.',
    });
  }
});

// POST /api/workspace/subscriptions/activate (Transacción ACID + exige isOrgAdmin para planes org)
workspaceRouter.post('/subscriptions/activate', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();

    const parsed = activatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'Solicitud de plan inválida.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const { planCode, ownerType, organizationId } = parsed.data;

    const [selectedPlan] = await db.select().from(plans).where(eq(plans.code, planCode)).limit(1);
    if (!selectedPlan) {
      res.status(404).json({ error: 'Plan no encontrado.' });
      return;
    }

    if (ownerType === 'ORGANIZATION') {
      if (!organizationId) {
        res
          .status(400)
          .json({ error: 'Debes seleccionar o crear una organización para activar este plan.' });
        return;
      }
      const access = await assertUserCanAccessOrg(dbUser.id, organizationId);
      if (!access.allowed || !access.isOrgAdmin) {
        res.status(403).json({
          error: 'Solo un administrador de la organización puede activar o cambiar su suscripción.',
        });
        return;
      }
    }

    const periodEnd = new Date();
    periodEnd.setDate(periodEnd.getDate() + (selectedPlan.billingCycle === 'ANNUAL' ? 365 : 30));

    const initialCredits =
      typeof selectedPlan.entitlementsJson?.['limit.monthly_bid_credits'] === 'number'
        ? (selectedPlan.entitlementsJson['limit.monthly_bid_credits'] as number)
        : 0;

    const createdSub = await db.transaction(async (tx) => {
      if (ownerType === 'USER') {
        await tx
          .update(subscriptions)
          .set({ status: 'CANCELLED', updatedAt: new Date() })
          .where(and(eq(subscriptions.ownerUserId, dbUser.id), eq(subscriptions.status, 'ACTIVE')));
      } else if (organizationId) {
        await tx
          .update(subscriptions)
          .set({ status: 'CANCELLED', updatedAt: new Date() })
          .where(
            and(eq(subscriptions.ownerOrgId, organizationId), eq(subscriptions.status, 'ACTIVE')),
          );
      }

      const [sub] = await tx
        .insert(subscriptions)
        .values({
          ownerType,
          ownerUserId: ownerType === 'USER' ? dbUser.id : null,
          ownerOrgId: ownerType === 'ORGANIZATION' ? organizationId! : null,
          planId: selectedPlan.id,
          status: 'ACTIVE',
          creditBalance: initialCredits,
          currentPeriodEnd: periodEnd,
        })
        .returning();

      const entitlementRows = Object.entries(selectedPlan.entitlementsJson || {}).map(
        ([featureKey, val]) => ({
          subscriptionId: sub.id,
          featureKey,
          isEnabled: typeof val === 'boolean' ? val : true,
          numericLimit: typeof val === 'number' ? val : null,
        }),
      );

      if (entitlementRows.length > 0) {
        await tx.insert(entitlements).values(entitlementRows);
      }

      if (initialCredits > 0) {
        await tx.insert(creditLedgerEntries).values({
          subscriptionId: sub.id,
          organizationId: ownerType === 'ORGANIZATION' ? organizationId! : null,
          userId: ownerType === 'USER' ? dbUser.id : dbUser.id,
          txType: 'GRANT_PLAN_CYCLE',
          deltaCredits: initialCredits,
          balanceAfter: initialCredits,
          referenceType: 'SUBSCRIPTION',
          referenceId: String(sub.id),
          idempotencyKey: `sub-activate:${sub.id}`,
          description: `Asignación inicial de ${initialCredits} créditos del plan ${selectedPlan.name}`,
          metadataJson: { planCode: selectedPlan.code, ownerType },
          createdByUserId: dbUser.id,
        });
      }

      return sub;
    });

    // Continuidad comercial: si una Entidad Pública activa plan institucional, pausar planes personales (Cero Doble Cobro)
    let continuitySummary: Awaited<ReturnType<typeof reconcileCommercialContinuityForOrg>> | null =
      null;
    if (ownerType === 'ORGANIZATION' && organizationId) {
      continuitySummary = await reconcileCommercialContinuityForOrg({
        organizationId,
        coveringSubscriptionId: createdSub.id,
        actorUserId: dbUser.id,
      });
    }

    await recordAuditEvent({
      organizationId: ownerType === 'ORGANIZATION' ? organizationId : null,
      actorUserId: dbUser.id,
      action: 'SUBSCRIPTION_ACTIVATED',
      entityType: 'subscriptions',
      entityId: String(createdSub.id),
      details: {
        planCode: selectedPlan.code,
        ownerType,
        initialCredits,
        continuitySummary,
      },
    });

    res.status(201).json({
      subscription: createdSub,
      plan: selectedPlan,
      continuity: continuitySummary,
    });
  } catch (error) {
    console.error('Error in POST /api/workspace/subscriptions/activate:', error);
    res.status(500).json({ error: 'No se pudo activar el plan seleccionado.' });
  }
});

// PUT /api/workspace/onboarding/:requirementId
workspaceRouter.put('/onboarding/:requirementId', async (req: AuthRequest, res) => {
  try {
    const requirementId = Number(req.params['requirementId']);
    if (!Number.isInteger(requirementId) || requirementId <= 0) {
      res.status(400).json({ error: 'Identificador de requisito inválido.' });
      return;
    }

    const parsed = upsertOnboardingDocSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Datos de documento de onboarding inválidos.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const input = parsed.data;

    const [requirement] = await db
      .select()
      .from(onboardingRequirements)
      .where(eq(onboardingRequirements.id, requirementId))
      .limit(1);

    if (!requirement) {
      res.status(404).json({ error: 'Requisito de onboarding no encontrado.' });
      return;
    }

    if (input.ownerType === 'ORGANIZATION') {
      if (!input.organizationId) {
        res
          .status(400)
          .json({ error: 'Se requiere una organización activa para registrar este documento.' });
        return;
      }
      const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
    }

    if (
      input.status === 'NOT_APPLICABLE' &&
      requirement.severity === 'REQUIRED_BLOCKING' &&
      requirement.code !== 'ENT_GEN_RESOLUCION_CPCS'
    ) {
      res.status(400).json({
        error:
          'Este documento es obligatorio/bloqueante para operar y no puede marcarse como No aplica.',
      });
      return;
    }

    let storageKey: string | null = null;
    let sha256Hash: string | null = null;
    if (input.fileBase64 && input.fileName) {
      const safeFileName = input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const ownerPrefix =
        input.ownerType === 'ORGANIZATION' ? `org_${input.organizationId}` : `user_${dbUser.id}`;
      const buffer = Buffer.from(input.fileBase64, 'base64');
      const stored = await storageAdapter.putObject(
        `onboarding/${ownerPrefix}/${requirement.code}_${Date.now()}_${safeFileName}`,
        buffer,
      );
      storageKey = stored.storageKey;
      sha256Hash = stored.sha256Hash;
    }

    const existingCondition =
      input.ownerType === 'ORGANIZATION'
        ? and(
            eq(onboardingDocuments.ownerType, 'ORGANIZATION'),
            eq(onboardingDocuments.ownerOrgId, input.organizationId!),
            eq(onboardingDocuments.requirementId, requirementId),
          )
        : and(
            eq(onboardingDocuments.ownerType, 'USER'),
            eq(onboardingDocuments.ownerUserId, dbUser.id),
            eq(onboardingDocuments.requirementId, requirementId),
          );

    const issuedAtDate = input.issuedAt ? new Date(input.issuedAt) : null;
    const expiresAtDate = input.expiresAt ? new Date(input.expiresAt) : null;

    const savedDoc = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(onboardingDocuments)
        .where(existingCondition)
        .limit(1);

      let docRow;
      if (existing) {
        const [updated] = await tx
          .update(onboardingDocuments)
          .set({
            status: input.status,
            fileName: input.fileName ?? existing.fileName,
            storageKey: storageKey ?? existing.storageKey,
            sha256Hash: sha256Hash ?? existing.sha256Hash,
            issuedAt: issuedAtDate,
            expiresAt: expiresAtDate,
            metadataJson: input.metadataJson ?? existing.metadataJson,
            updatedAt: new Date(),
          })
          .where(eq(onboardingDocuments.id, existing.id))
          .returning();
        docRow = updated;
      } else {
        const [inserted] = await tx
          .insert(onboardingDocuments)
          .values({
            ownerType: input.ownerType,
            ownerUserId: input.ownerType === 'USER' ? dbUser.id : null,
            ownerOrgId: input.ownerType === 'ORGANIZATION' ? input.organizationId! : null,
            requirementId,
            status: input.status,
            fileName: input.fileName ?? null,
            storageKey,
            sha256Hash,
            issuedAt: issuedAtDate,
            expiresAt: expiresAtDate,
            metadataJson: input.metadataJson ?? {},
          })
          .returning();
        docRow = inserted;
      }

      if (
        requirement.code === 'ENT_GEN_RESOLUCION_CPCS' &&
        input.ownerType === 'ORGANIZATION' &&
        input.organizationId
      ) {
        const meta = input.metadataJson ?? {};
        const allowedCpcs = Array.isArray(meta['genAllowedCpcs'])
          ? meta['genAllowedCpcs'].filter(
              (c): c is string => typeof c === 'string' && /^\d{5,9}$/.test(c),
            )
          : [];
        const resolution =
          typeof meta['genSercopResolution'] === 'string' ? meta['genSercopResolution'] : null;
        const publishedAt =
          typeof meta['genReglamentoPublishedAt'] === 'string' && meta['genReglamentoPublishedAt']
            ? new Date(meta['genReglamentoPublishedAt'])
            : null;

        await tx
          .update(organizations)
          .set({
            genEnabled: input.status === 'VALID' && allowedCpcs.length > 0 && Boolean(resolution),
            genSercopResolution: resolution,
            genReglamentoPublishedAt: publishedAt,
            genAllowedCpcs: allowedCpcs,
            updatedAt: new Date(),
          })
          .where(eq(organizations.id, input.organizationId));
      }

      return docRow;
    });

    // Sincronización bidireccional Onboarding → Bóveda del Proveedor (Bloque 15)
    let syncedVaultCategory: string | null = null;
    if (input.ownerType === 'ORGANIZATION' && input.organizationId) {
      const syncResult = await syncOnboardingToVault({
        organizationId: input.organizationId,
        requirementCode: requirement.code,
        status: savedDoc.status,
        fileName: savedDoc.fileName,
        storageKey: savedDoc.storageKey,
        sha256Hash: savedDoc.sha256Hash,
        issuedAt: savedDoc.issuedAt,
        expiresAt: savedDoc.expiresAt,
        metadataJson: (savedDoc.metadataJson as Record<string, unknown>) ?? {},
      });
      syncedVaultCategory = syncResult.syncedVaultCategory;
    }

    await recordAuditEvent({
      organizationId: input.ownerType === 'ORGANIZATION' ? input.organizationId : null,
      actorUserId: dbUser.id,
      action: 'ONBOARDING_DOCUMENT_UPSERTED',
      entityType: 'onboarding_documents',
      entityId: String(savedDoc.id),
      details: {
        requirementCode: requirement.code,
        status: savedDoc.status,
        hasFile: Boolean(savedDoc.storageKey),
        syncedVaultCategory,
      },
    });

    res.json({ document: savedDoc, syncedVaultCategory });
  } catch (error) {
    console.error('Error in PUT /api/workspace/onboarding/:requirementId:', error);
    res.status(500).json({ error: 'No se pudo guardar el documento de onboarding.' });
  }
});