import crypto from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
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

export type OperatingMode =
  | 'ENTITY_MULTIAREA'
  | 'INDIVIDUAL_SERVANT'
  | 'SUPPLIER'
  | 'CONSULTANT_MULTI_RUC';

export type ComputedDocStatus = 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'NOT_APPLICABLE';

export interface EvaluatedOnboardingItem {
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

const CAPABILITY_LABELS: Record<string, string> = {
  'carril.giro_especifico_negocio': 'Carril Giro Específico de Negocio (GEN)',
  'validacion.delegaciones_firma': 'Validación de delegaciones de firma',
  'flujo.politicas_internas_etiquetadas': 'Etiquetado de Políticas Internas vs. LOSNCP',
  'validacion.cruce_pac': 'Cruce automático con PAC vigente',
  'docs.exportacion_membrete_propio': 'Exportación en plantillas ISO propias (.docx)',
  'sod.alerta_certificacion_sercop': 'Alerta de Certificación SERCOP en asignaciones SoD',
  'calculo.plazos_multas': 'Cálculo de plazos contractuales y multas',
  'calculo.retencion_04': 'Cálculo automático retención 0,4% SERCOP (>= $1M)',
  'alertas.sla_pagos_entidad': 'Alertas de SLA interno de pagos',
  'alertas.certificacion_sercop': 'Alerta de vigencia de Certificación SERCOP',
  'docs.informe_necesidad_tdr': 'Generación de Informe de Necesidad y TDR',
  'radar.acumulado_pac_area': 'Cruce de acumulado anual contra PAC del área',
  'operacion.compras_publicas': 'Operación habilitada de Compras Públicas',
  'docs.antivirus_plantillas_propias': 'Antivirus Normativo sobre formatos propios',
  'analisis.cruce_cpc_rup': 'Cruce automático de CPCs habilitados en RUP',
  'oferta.armado_paquete': 'Armado guiado de paquete de oferta',
  'oferta.cierre_habilitante': 'Cierre habilitante de oferta para SOCE',
  'alertas.caducidad_sri_iess': 'Alertas preventivas de caducidad SRI / IESS',
  'boveda.cruce_automatico_tdr': 'Cruce automático de bóveda contra requisitos TDR',
};

export function computeLiveDocStatus(
  rawStatus: ComputedDocStatus | undefined,
  expiresAt: Date | null | undefined,
): ComputedDocStatus {
  if (!rawStatus || rawStatus === 'MISSING') return 'MISSING';
  if (rawStatus === 'NOT_APPLICABLE') return 'NOT_APPLICABLE';

  if (expiresAt) {
    const now = Date.now();
    const diffDays = (expiresAt.getTime() - now) / (1000 * 60 * 60 * 24);
    if (diffDays < 0) return 'EXPIRED';
    if (diffDays <= 30) return 'EXPIRING_SOON';
  }
  return 'VALID';
}

export async function recordAuditEvent(params: {
  organizationId?: number | null;
  processId?: number | null;
  actorUserId: number;
  actorAreaCode?: (typeof auditLogs.$inferInsert)['actorAreaCode'];
  action: string;
  entityType: string;
  entityId: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  const details = params.details ?? {};
  const payloadHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        actorUserId: params.actorUserId,
        details,
      }),
    )
    .digest('hex');

  await db.insert(auditLogs).values({
    organizationId: params.organizationId ?? null,
    processId: params.processId ?? null,
    actorUserId: params.actorUserId,
    actorAreaCode: params.actorAreaCode ?? null,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    payloadHash,
    detailsJson: details,
  });
}

export async function getUserOrganizationsAndClients(userId: number) {
  const memberships = await db
    .select({
      membershipId: organizationMemberships.id,
      organizationId: organizations.id,
      type: organizations.type,
      name: organizations.name,
      ruc: organizations.ruc,
      entitySizeMode: organizations.entitySizeMode,
      genEnabled: organizations.genEnabled,
      genSercopResolution: organizations.genSercopResolution,
      genReglamentoPublishedAt: organizations.genReglamentoPublishedAt,
      genAllowedCpcs: organizations.genAllowedCpcs,
      sriStatus: organizations.sriStatus,
      sriMainActivity: organizations.sriMainActivity,
      sriVerifiedAt: organizations.sriVerifiedAt,
      rupStatus: organizations.rupStatus,
      areaCode: organizationMemberships.areaCode,
      jobTitle: organizationMemberships.jobTitle,
      isOrgAdmin: organizationMemberships.isOrgAdmin,
    })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .where(and(eq(organizationMemberships.userId, userId), eq(organizationMemberships.isActive, true)));

  const consultantOrgIds = memberships
    .filter((m) => m.type === 'CONSULTANT')
    .map((m) => m.organizationId);

  let clientRucs: Array<{
    linkId: number;
    consultantOrgId: number;
    supplierOrgId: number;
    name: string;
    ruc: string;
    sriStatus: string | null;
    sriMainActivity: string | null;
    sriVerifiedAt: Date | null;
    rupStatus: string | null;
  }> = [];

  if (consultantOrgIds.length > 0) {
    clientRucs = await db
      .select({
        linkId: consultantClientRucs.id,
        consultantOrgId: consultantClientRucs.consultantOrgId,
        supplierOrgId: organizations.id,
        name: organizations.name,
        ruc: organizations.ruc,
        sriStatus: organizations.sriStatus,
        sriMainActivity: organizations.sriMainActivity,
        sriVerifiedAt: organizations.sriVerifiedAt,
        rupStatus: organizations.rupStatus,
      })
      .from(consultantClientRucs)
      .innerJoin(organizations, eq(consultantClientRucs.supplierOrgId, organizations.id))
      .where(
        and(
          inArray(consultantClientRucs.consultantOrgId, consultantOrgIds),
          eq(consultantClientRucs.isActive, true),
        ),
      );
  }

  return {
    memberships: memberships.map((m) => ({
      ...m,
      sriVerifiedAt: m.sriVerifiedAt ? m.sriVerifiedAt.toISOString() : null,
    })),
    clientRucs: clientRucs.map((c) => ({
      ...c,
      sriVerifiedAt: c.sriVerifiedAt ? c.sriVerifiedAt.toISOString() : null,
    })),
  };
}

export async function resolveEntitlements(userId: number, activeOrgId: number | null) {
  const userSubs = await db
    .select({
      subscriptionId: subscriptions.id,
      ownerType: subscriptions.ownerType,
      status: subscriptions.status,
      creditBalance: subscriptions.creditBalance,
      planId: plans.id,
      planCode: plans.code,
      planName: plans.name,
      audience: plans.audience,
      billingCycle: plans.billingCycle,
      priceUsd: plans.priceUsd,
      entitlementsJson: plans.entitlementsJson,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(and(eq(subscriptions.ownerUserId, userId), eq(subscriptions.status, 'ACTIVE')));

  const orgSubs = activeOrgId
    ? await db
        .select({
          subscriptionId: subscriptions.id,
          ownerType: subscriptions.ownerType,
          status: subscriptions.status,
          creditBalance: subscriptions.creditBalance,
          planId: plans.id,
          planCode: plans.code,
          planName: plans.name,
          audience: plans.audience,
          billingCycle: plans.billingCycle,
          priceUsd: plans.priceUsd,
          entitlementsJson: plans.entitlementsJson,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
        })
        .from(subscriptions)
        .innerJoin(plans, eq(subscriptions.planId, plans.id))
        .where(and(eq(subscriptions.ownerOrgId, activeOrgId), eq(subscriptions.status, 'ACTIVE')))
    : [];

  const allSubs = [...userSubs, ...orgSubs];
  const subIds = allSubs.map((s) => s.subscriptionId);

  const merged: Record<string, boolean | number> = {};
  for (const sub of allSubs) {
    for (const [k, v] of Object.entries(sub.entitlementsJson || {})) {
      if (typeof v === 'boolean') {
        merged[k] = Boolean(merged[k]) || v;
      } else if (typeof v === 'number') {
        merged[k] = Math.max(typeof merged[k] === 'number' ? (merged[k] as number) : 0, v);
      }
    }
  }

  if (subIds.length > 0) {
    const customEntitlements = await db
      .select()
      .from(entitlements)
      .where(inArray(entitlements.subscriptionId, subIds));

    for (const row of customEntitlements) {
      if (row.numericLimit !== null) {
        merged[row.featureKey] = row.numericLimit;
      } else {
        merged[row.featureKey] = row.isEnabled;
      }
    }
  }

  return {
    activeSubscriptions: allSubs,
    resolvedEntitlements: merged,
  };
}

export async function evaluateOnboardingForContext(params: {
  userId: number;
  mode: OperatingMode;
  roleScope?: string | null;
  activeOrgId?: number | null;
}) {
  // En modo Consultor Multi-RUC se evalúa el onboarding del RUC proveedor seleccionado
  const effectiveTargetMode: OperatingMode =
    params.mode === 'CONSULTANT_MULTI_RUC' ? 'SUPPLIER' : params.mode;

  const allRequirements = await db
    .select()
    .from(onboardingRequirements)
    .where(
      and(
        eq(onboardingRequirements.targetMode, effectiveTargetMode),
        eq(onboardingRequirements.isActive, true),
      ),
    );

  // En modo Individual ("Mi Puesto"), filtramos estrictamente por el rol del funcionario
  const scopedRequirements =
    effectiveTargetMode === 'INDIVIDUAL_SERVANT' && params.roleScope
      ? allRequirements.filter(
          (r) => r.roleScope === null || r.roleScope === params.roleScope,
        )
      : allRequirements;

  const isOrgOwned = effectiveTargetMode === 'ENTITY_MULTIAREA' || effectiveTargetMode === 'SUPPLIER';
  const existingDocs = isOrgOwned
    ? params.activeOrgId
      ? await db
          .select()
          .from(onboardingDocuments)
          .where(
            and(
              eq(onboardingDocuments.ownerType, 'ORGANIZATION'),
              eq(onboardingDocuments.ownerOrgId, params.activeOrgId),
            ),
          )
      : []
    : await db
        .select()
        .from(onboardingDocuments)
        .where(
          and(
            eq(onboardingDocuments.ownerType, 'USER'),
            eq(onboardingDocuments.ownerUserId, params.userId),
          ),
        );

  const docByReqId = new Map(existingDocs.map((d) => [d.requirementId, d]));

  const items: EvaluatedOnboardingItem[] = scopedRequirements.map((req) => {
    const doc = docByReqId.get(req.id);
    const liveStatus = computeLiveDocStatus(doc?.status, doc?.expiresAt);

    return {
      requirementId: req.id,
      code: req.code,
      targetMode: req.targetMode,
      roleScope: req.roleScope,
      title: req.title,
      description: req.description,
      severity: req.severity,
      unlockedCapabilities: req.unlockedCapabilities,
      warningWhenMissing: req.warningWhenMissing,
      status: liveStatus,
      documentId: doc?.id ?? null,
      fileName: doc?.fileName ?? null,
      sha256Hash: doc?.sha256Hash ?? null,
      issuedAt: doc?.issuedAt ? doc.issuedAt.toISOString() : null,
      expiresAt: doc?.expiresAt ? doc.expiresAt.toISOString() : null,
      metadataJson: (doc?.metadataJson as Record<string, unknown>) ?? {},
      updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
    };
  });

  const capabilityGates: CapabilityGate[] = [];
  const advisoryWarnings: string[] = [];

  for (const item of items) {
    const isHealthy = item.status === 'VALID' || item.status === 'EXPIRING_SOON';
    for (const cap of item.unlockedCapabilities) {
      const label = CAPABILITY_LABELS[cap] || cap;
      if (isHealthy) {
        capabilityGates.push({
          capability: cap,
          label,
          status: 'READY',
          reason:
            item.status === 'EXPIRING_SOON'
              ? 'Operativo (documento próximo a vencer dentro de 30 días).'
              : 'Habilitado y respaldado.',
        });
      } else if (item.severity === 'REQUIRED_BLOCKING') {
        capabilityGates.push({
          capability: cap,
          label,
          status: 'BLOCKED',
          reason: item.warningWhenMissing,
          missingRequirementCode: item.code,
        });
      } else {
        capabilityGates.push({
          capability: cap,
          label,
          status: 'DEGRADED',
          reason: item.warningWhenMissing,
          missingRequirementCode: item.code,
        });
        advisoryWarnings.push(item.warningWhenMissing);
      }
    }
  }

  return {
    items,
    capabilityGates,
    advisoryWarnings: Array.from(new Set(advisoryWarnings)),
    summary: {
      total: items.length,
      requiredTotal: items.filter((i) => i.severity === 'REQUIRED_BLOCKING').length,
      requiredReady: items.filter(
        (i) =>
          i.severity === 'REQUIRED_BLOCKING' &&
          (i.status === 'VALID' || i.status === 'EXPIRING_SOON'),
      ).length,
      optionalTotal: items.filter((i) => i.severity === 'OPTIONAL_ADVISORY').length,
      optionalReady: items.filter(
        (i) =>
          i.severity === 'OPTIONAL_ADVISORY' &&
          (i.status === 'VALID' || i.status === 'EXPIRING_SOON'),
      ).length,
    },
  };
}

export async function assertUserCanAccessOrg(
  userId: number,
  orgId: number,
): Promise<{ allowed: boolean; isOrgAdmin: boolean }> {
  const [direct] = await db
    .select()
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.organizationId, orgId),
        eq(organizationMemberships.isActive, true),
      ),
    )
    .limit(1);

  if (direct) {
    return { allowed: true, isOrgAdmin: direct.isOrgAdmin };
  }

  // Verificar acceso aislado vía Consultor Multi-RUC
  const consultantOrgs = await db
    .select({ orgId: organizationMemberships.organizationId })
    .from(organizationMemberships)
    .innerJoin(organizations, eq(organizationMemberships.organizationId, organizations.id))
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizations.type, 'CONSULTANT'),
        eq(organizationMemberships.isActive, true),
      ),
    );

  if (consultantOrgs.length > 0) {
    const [link] = await db
      .select()
      .from(consultantClientRucs)
      .where(
        and(
          inArray(
            consultantClientRucs.consultantOrgId,
            consultantOrgs.map((c) => c.orgId),
          ),
          eq(consultantClientRucs.supplierOrgId, orgId),
          eq(consultantClientRucs.isActive, true),
        ),
      )
      .limit(1);

    if (link) {
      return { allowed: true, isOrgAdmin: true };
    }
  }

  return { allowed: false, isOrgAdmin: false };
}

export async function getUserByUid(uid: string) {
  const [user] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  return user ?? null;
}

export interface EntitlementGuardResult {
  allowed: boolean;
  code: 'OK' | 'ENTITLEMENT_REQUIRED' | 'QUOTA_EXCEEDED';
  httpStatus: 200 | 402 | 403;
  hasActiveSubscription: boolean;
  resolvedValue: boolean | number | null;
  limit: number | null;
  currentUsage: number | null;
  message: string;
}

/**
 * Guardia real de entitlements en servidor (Bloque 9).
 * - Si `strictRequireSubscription` es false (por defecto para adopción sin fricción),
 *   aplica bloqueo duro cuando el usuario/organización tiene al menos una suscripción activa
 *   y el módulo no está incluido o se excede el límite numérico contratado.
 * - Si `strictRequireSubscription` es true, exige explícitamente una suscripción activa con la capacidad.
 */
export async function evaluateEntitlementGuard(params: {
  userId: number;
  activeOrgId: number | null;
  featureKey: string;
  currentUsage?: number;
  strictRequireSubscription?: boolean;
  featureLabel?: string;
}): Promise<EntitlementGuardResult> {
  const resolved = await resolveEntitlements(params.userId, params.activeOrgId);
  const hasActiveSubscription = resolved.activeSubscriptions.length > 0;
  const val = resolved.resolvedEntitlements[params.featureKey];
  const label = params.featureLabel || params.featureKey;

  if (!hasActiveSubscription) {
    if (params.strictRequireSubscription) {
      return {
        allowed: false,
        code: 'ENTITLEMENT_REQUIRED',
        httpStatus: 402,
        hasActiveSubscription: false,
        resolvedValue: null,
        limit: null,
        currentUsage: params.currentUsage ?? null,
        message: `Activa un plan que incluya "${label}" en Planes y Permisos para utilizar esta capacidad.`,
      };
    }
    return {
      allowed: true,
      code: 'OK',
      httpStatus: 200,
      hasActiveSubscription: false,
      resolvedValue: null,
      limit: null,
      currentUsage: params.currentUsage ?? null,
      message: 'Acceso permitido en evaluación inicial sin suscripción restringida.',
    };
  }

  // Validación de límite numérico (ej. limit.max_processes, limit.max_rucs)
  if (params.featureKey.startsWith('limit.')) {
    const numericLimit = typeof val === 'number' ? val : null;
    if (numericLimit !== null && typeof params.currentUsage === 'number') {
      if (params.currentUsage >= numericLimit) {
        return {
          allowed: false,
          code: 'QUOTA_EXCEEDED',
          httpStatus: 402,
          hasActiveSubscription: true,
          resolvedValue: numericLimit,
          limit: numericLimit,
          currentUsage: params.currentUsage,
          message: `Has alcanzado la cuota de ${numericLimit} para "${label}". Amplía tu plan o licencia institucional en Planes y Permisos.`,
        };
      }
    }
    return {
      allowed: true,
      code: 'OK',
      httpStatus: 200,
      hasActiveSubscription: true,
      resolvedValue: numericLimit,
      limit: numericLimit,
      currentUsage: params.currentUsage ?? null,
      message: 'Cuota disponible.',
    };
  }

  // Validación de módulo booleano (ej. mod.supplier_bid_analyzer, mod.auditoria_cge)
  if (val === true) {
    return {
      allowed: true,
      code: 'OK',
      httpStatus: 200,
      hasActiveSubscription: true,
      resolvedValue: true,
      limit: null,
      currentUsage: null,
      message: 'Módulo habilitado en la suscripción activa.',
    };
  }

  return {
    allowed: false,
    code: 'ENTITLEMENT_REQUIRED',
    httpStatus: 402,
    hasActiveSubscription: true,
    resolvedValue: false,
    limit: null,
    currentUsage: null,
    message: `Tu plan activo no incluye el módulo "${label}". Actualiza tu suscripción en Planes y Permisos.`,
  };
}