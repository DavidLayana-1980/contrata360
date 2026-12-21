import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import { db } from '../db/index.ts';
import {
  consultantClientRucs,
  entitlements,
  onboardingDocuments,
  onboardingRequirements,
  organizationMemberships,
  organizations,
  plans,
  subscriptions,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  evaluateOnboardingForContext,
  getUserOrganizationsAndClients,
  recordAuditEvent,
  resolveEntitlements,
  type OperatingMode,
} from '../services/entitlements.ts';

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

const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  defaultMode: operatingModeSchema.optional(),
  sercopCertNumber: z.string().trim().max(60).nullable().optional(),
  sercopCertExpiresAt: z.string().datetime().nullable().optional(),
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
  fileBase64: z.string().max(2_800_000).nullable().optional(), // ~2MB máximo
  issuedAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  metadataJson: z.record(z.string(), z.unknown()).optional(),
});

// GET /api/workspace/bootstrap
workspaceRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const { memberships, clientRucs } = await getUserOrganizationsAndClients(dbUser.id);
    const availablePlans = await db.select().from(plans).where(eq(plans.isActive, true));

    const requestedMode = operatingModeSchema.safeParse(req.query['mode']);
    const mode: OperatingMode = requestedMode.success ? requestedMode.data : dbUser.defaultMode;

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

    // Para Consultor Multi-RUC, la suscripción reside en la org Consultor o en el usuario
    const subscriptionOrgId =
      mode === 'CONSULTANT_MULTI_RUC'
        ? memberships.find((m) => m.type === 'CONSULTANT')?.organizationId ?? activeOrgId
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

    res.json({
      user: {
        id: dbUser.id,
        uid: dbUser.uid,
        email: dbUser.email,
        fullName: dbUser.fullName,
        defaultMode: dbUser.defaultMode,
        sercopCertNumber: dbUser.sercopCertNumber,
        sercopCertExpiresAt: dbUser.sercopCertExpiresAt?.toISOString() ?? null,
      },
      activeContext: {
        mode,
        activeOrgId,
        activeRoleScope: mode === 'INDIVIDUAL_SERVANT' ? activeRoleScope : null,
      },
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

// PATCH /api/workspace/profile
workspaceRouter.patch('/profile', async (req: AuthRequest, res) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Datos de perfil inválidos.', details: parsed.error.flatten() });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const data = parsed.data;

    const [updated] = await db
      .update(users)
      .set({
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
        ...(data.defaultMode !== undefined ? { defaultMode: data.defaultMode } : {}),
        ...(data.sercopCertNumber !== undefined ? { sercopCertNumber: data.sercopCertNumber } : {}),
        ...(data.sercopCertExpiresAt !== undefined
          ? {
              sercopCertExpiresAt: data.sercopCertExpiresAt
                ? new Date(data.sercopCertExpiresAt)
                : null,
            }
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
      details: { defaultMode: updated.defaultMode, hasSercopCert: Boolean(updated.sercopCertNumber) },
    });

    res.json({ user: updated });
  } catch (error) {
    console.error('Error in PATCH /api/workspace/profile:', error);
    res.status(500).json({ error: 'No se pudo actualizar el perfil.' });
  }
});

// POST /api/workspace/organizations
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

    // Si es un RUC cliente gestionado por un Consultor Multi-RUC, verificar acceso y cuota max_rucs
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

    const [createdOrg] = await db
      .insert(organizations)
      .values({
        type: input.type,
        name: input.name,
        ruc: input.ruc,
        entitySizeMode: input.entitySizeMode,
        createdByUserId: dbUser.id,
      })
      .returning();

    if (input.parentConsultantOrgId && input.type === 'SUPPLIER') {
      await db.insert(consultantClientRucs).values({
        consultantOrgId: input.parentConsultantOrgId,
        supplierOrgId: createdOrg.id,
        grantedByUserId: dbUser.id,
      });
    } else {
      const defaultArea =
        input.areaCode ??
        (input.type === 'ENTITY'
          ? 'COMPRAS_PUBLICAS'
          : 'PROVEEDOR_GERENCIA');

      await db.insert(organizationMemberships).values({
        organizationId: createdOrg.id,
        userId: dbUser.id,
        areaCode: defaultArea,
        jobTitle: input.jobTitle || (input.type === 'ENTITY' ? 'Responsable de Compras' : 'Representante / Gestor'),
        isOrgAdmin: true,
      });
    }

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
      res.status(403).json({ error: 'Solo el administrador institucional puede modificar esta configuración.' });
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

// POST /api/workspace/subscriptions/activate
workspaceRouter.post('/subscriptions/activate', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();

    const parsed = activatePlanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Solicitud de plan inválida.', details: parsed.error.flatten() });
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
        res.status(400).json({ error: 'Debes seleccionar o crear una organización para activar este plan.' });
        return;
      }
      const access = await assertUserCanAccessOrg(dbUser.id, organizationId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la organización indicada.' });
        return;
      }
    }

    // Cancelar suscripciones previas activas del mismo propietario para mantener estado limpio
    if (ownerType === 'USER') {
      await db
        .update(subscriptions)
        .set({ status: 'CANCELLED', updatedAt: new Date() })
        .where(and(eq(subscriptions.ownerUserId, dbUser.id), eq(subscriptions.status, 'ACTIVE')));
    } else if (organizationId) {
      await db
        .update(subscriptions)
        .set({ status: 'CANCELLED', updatedAt: new Date() })
        .where(
          and(eq(subscriptions.ownerOrgId, organizationId), eq(subscriptions.status, 'ACTIVE')),
        );
    }

    const periodEnd = new Date();
    periodEnd.setDate(periodEnd.getDate() + (selectedPlan.billingCycle === 'ANNUAL' ? 365 : 30));

    const initialCredits =
      typeof selectedPlan.entitlementsJson?.['limit.monthly_bid_credits'] === 'number'
        ? (selectedPlan.entitlementsJson['limit.monthly_bid_credits'] as number)
        : 0;

    const [createdSub] = await db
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
        subscriptionId: createdSub.id,
        featureKey,
        isEnabled: typeof val === 'boolean' ? val : true,
        numericLimit: typeof val === 'number' ? val : null,
      }),
    );

    if (entitlementRows.length > 0) {
      await db.insert(entitlements).values(entitlementRows);
    }

    await recordAuditEvent({
      organizationId: ownerType === 'ORGANIZATION' ? organizationId : null,
      actorUserId: dbUser.id,
      action: 'SUBSCRIPTION_ACTIVATED',
      entityType: 'subscriptions',
      entityId: String(createdSub.id),
      details: { planCode: selectedPlan.code, ownerType },
    });

    res.status(201).json({ subscription: createdSub, plan: selectedPlan });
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
      res
        .status(400)
        .json({ error: 'Datos de documento de onboarding inválidos.', details: parsed.error.flatten() });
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
        res.status(400).json({ error: 'Se requiere una organización activa para registrar este documento.' });
        return;
      }
      const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a esta organización.' });
        return;
      }
    }

    // Bloquear marcar como "No aplica" documentos obligatorios (excepto GEN para entidades sin GEN)
    if (
      input.status === 'NOT_APPLICABLE' &&
      requirement.severity === 'REQUIRED_BLOCKING' &&
      requirement.code !== 'ENT_GEN_RESOLUCION_CPCS'
    ) {
      res.status(400).json({
        error: 'Este documento es obligatorio/bloqueante para operar y no puede marcarse como No aplica.',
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

    const [existing] = await db.select().from(onboardingDocuments).where(existingCondition).limit(1);

    const issuedAtDate = input.issuedAt ? new Date(input.issuedAt) : null;
    const expiresAtDate = input.expiresAt ? new Date(input.expiresAt) : null;

    let savedDoc;
    if (existing) {
      const [updated] = await db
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
      savedDoc = updated;
    } else {
      const [inserted] = await db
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
      savedDoc = inserted;
    }

    // Si el documento corresponde a GEN de la entidad, sincronizamos campos GEN de organizations
    if (
      requirement.code === 'ENT_GEN_RESOLUCION_CPCS' &&
      input.ownerType === 'ORGANIZATION' &&
      input.organizationId
    ) {
      const meta = input.metadataJson ?? {};
      const allowedCpcs = Array.isArray(meta['genAllowedCpcs'])
        ? meta['genAllowedCpcs'].filter((c): c is string => typeof c === 'string' && /^\d{5,9}$/.test(c))
        : [];
      const resolution =
        typeof meta['genSercopResolution'] === 'string' ? meta['genSercopResolution'] : null;
      const publishedAt =
        typeof meta['genReglamentoPublishedAt'] === 'string' && meta['genReglamentoPublishedAt']
          ? new Date(meta['genReglamentoPublishedAt'])
          : null;

      await db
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
      },
    });

    res.json({ document: savedDoc });
  } catch (error) {
    console.error('Error in PUT /api/workspace/onboarding/:requirementId:', error);
    res.status(500).json({ error: 'No se pudo guardar el documento de onboarding.' });
  }
});