import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  onboardingDocuments,
  onboardingRequirements,
  organizations,
  supplierVaultItems,
  type OrgRupProfileSnapshot,
} from '../db/schema.ts';
import { computeVaultItemEffectiveStatus, extractRupEnabledCpcs } from './pliego-analyzer.ts';
import {
  computeAutoExpiresAt,
  resolveReusabilityScope,
  resolveVaultFolderForCategory,
} from './vault-folders.ts';

/**
 * Mapa oficial de unificación bidireccional Bóveda (supplier_vault_items) ↔ Onboarding (onboarding_documents).
 * Evita duplicar cargas entre el módulo de Onboarding Documental y la Bóveda Habilitante del Oferente.
 */
const ONBOARDING_TO_VAULT_CATEGORIES: Record<string, string[]> = {
  SUP_RUP_CPCS: ['RUP'],
  SUP_RUC_PERFIL_INTEGRIDAD: ['RUC', 'PERFIL_INTEGRIDAD'],
  SUP_SRI_IESS: ['SRI', 'IESS'],
  SUP_NOMBRAMIENTO_EXPERIENCIA: ['NOMBRAMIENTO', 'EXPERIENCIA', 'FINANCIERO'],
};

const ONBOARDING_DEFAULT_VAULT_CATEGORY: Record<string, { category: string; defaultTitle: string }> = {
  SUP_RUP_CPCS: { category: 'RUP', defaultTitle: 'Certificado RUP habilitado (SERCOP)' },
  SUP_RUC_PERFIL_INTEGRIDAD: {
    category: 'PERFIL_INTEGRIDAD',
    defaultTitle: 'RUC y Perfil de Integridad SERCOP 2026',
  },
  SUP_SRI_IESS: {
    category: 'SRI',
    defaultTitle: 'Cumplimiento Tributario SRI / Patronal IESS',
  },
  SUP_NOMBRAMIENTO_EXPERIENCIA: {
    category: 'NOMBRAMIENTO',
    defaultTitle: 'Nombramiento / Respaldos Legales y Experiencia',
  },
};

function pickEarliestDate(dates: Array<Date | null>): Date | null {
  const valid = dates.filter((d): d is Date => Boolean(d && !Number.isNaN(d.getTime())));
  if (valid.length === 0) return null;
  return valid.reduce((min, cur) => (cur.getTime() < min.getTime() ? cur : min), valid[0]);
}

function pickLatestDate(dates: Array<Date | null>): Date | null {
  const valid = dates.filter((d): d is Date => Boolean(d && !Number.isNaN(d.getTime())));
  if (valid.length === 0) return null;
  return valid.reduce((max, cur) => (cur.getTime() > max.getTime() ? cur : max), valid[0]);
}

/**
 * Sincroniza la Bóveda del Proveedor hacia Onboarding Documental y hacia el perfil RUP de `organizations`.
 */
export async function syncVaultToOnboarding(organizationId: number): Promise<{
  syncedRequirementCodes: string[];
  rupEnabledCpcs: string[];
}> {
  const [vaultRows, supplierReqs] = await Promise.all([
    db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.supplierOrgId, organizationId))
      .orderBy(desc(supplierVaultItems.updatedAt)),
    db
      .select()
      .from(onboardingRequirements)
      .where(eq(onboardingRequirements.targetMode, 'SUPPLIER')),
  ]);

  const reqByCode = new Map(supplierReqs.map((r) => [r.code, r]));
  const rupEnabledCpcs = extractRupEnabledCpcs(vaultRows);
  const syncedRequirementCodes: string[] = [];

  for (const [reqCode, categories] of Object.entries(ONBOARDING_TO_VAULT_CATEGORIES)) {
    const req = reqByCode.get(reqCode);
    if (!req) continue;

    const matching = vaultRows.filter((v) => categories.includes(v.category.toUpperCase()));
    if (matching.length === 0) continue;

    const newest = matching[0];
    const effectiveStatuses = matching.map((m) =>
      computeVaultItemEffectiveStatus(m.status, m.expiresAt),
    );

    const hasValid = effectiveStatuses.some((s) => s === 'VALID' || s === 'EXPIRING_SOON');
    const allExpired = effectiveStatuses.every((s) => s === 'EXPIRED');
    const aggregateStatus = hasValid
      ? effectiveStatuses.every((s) => s === 'EXPIRING_SOON')
        ? 'EXPIRING_SOON'
        : 'VALID'
      : allExpired
        ? 'EXPIRED'
        : 'MISSING';

    const earliestExpiry = pickEarliestDate(matching.map((m) => m.expiresAt));
    const latestIssued = pickLatestDate(matching.map((m) => m.issuedAt));

    const metadataJson: Record<string, unknown> = {
      syncedFromVault: true,
      syncedVaultItemIds: matching.map((m) => m.id),
      syncedCategories: Array.from(new Set(matching.map((m) => m.category))),
      ...(reqCode === 'SUP_RUP_CPCS' ? { rupEnabledCpcs } : {}),
    };

    const [existingDoc] = await db
      .select()
      .from(onboardingDocuments)
      .where(
        and(
          eq(onboardingDocuments.ownerType, 'ORGANIZATION'),
          eq(onboardingDocuments.ownerOrgId, organizationId),
          eq(onboardingDocuments.requirementId, req.id),
        ),
      )
      .limit(1);

    if (existingDoc) {
      await db
        .update(onboardingDocuments)
        .set({
          status: aggregateStatus,
          fileName: newest.fileName ?? existingDoc.fileName,
          storageKey: newest.storageKey ?? existingDoc.storageKey,
          sha256Hash: newest.sha256Hash ?? existingDoc.sha256Hash,
          issuedAt: latestIssued ?? existingDoc.issuedAt,
          expiresAt: earliestExpiry ?? existingDoc.expiresAt,
          metadataJson: {
            ...(existingDoc.metadataJson as Record<string, unknown>),
            ...metadataJson,
          },
          updatedAt: new Date(),
        })
        .where(eq(onboardingDocuments.id, existingDoc.id));
    } else {
      await db.insert(onboardingDocuments).values({
        ownerType: 'ORGANIZATION',
        ownerOrgId: organizationId,
        requirementId: req.id,
        status: aggregateStatus,
        fileName: newest.fileName,
        storageKey: newest.storageKey,
        sha256Hash: newest.sha256Hash,
        issuedAt: latestIssued,
        expiresAt: earliestExpiry,
        metadataJson,
      });
    }

    syncedRequirementCodes.push(reqCode);
  }

  // Actualizar snapshot RUP en `organizations` cuando exista un ítem RUP en bóveda
  const rupItems = vaultRows.filter((v) => v.category.toUpperCase() === 'RUP');
  if (rupItems.length > 0) {
    const latestRup = rupItems[0];
    const meta = (latestRup.metadataJson ?? {}) as Record<string, unknown>;
    const [orgRow] = await db
      .select({ rupProfileJson: organizations.rupProfileJson, rupStatus: organizations.rupStatus })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);

    const existingProfile = (orgRow?.rupProfileJson ?? {}) as OrgRupProfileSnapshot;
    const derivedStatus =
      (typeof meta['rupStatus'] === 'string' ? meta['rupStatus'] : null) ??
      orgRow?.rupStatus ??
      'HABILITADO';

    await db
      .update(organizations)
      .set({
        rupStatus: derivedStatus,
        rupNumber:
          typeof meta['rupNumber'] === 'string'
            ? meta['rupNumber']
            : existingProfile.rupNumber ?? null,
        rupVerifiedAt: new Date(),
        rupProfileJson: {
          ...existingProfile,
          rupStatus: derivedStatus as OrgRupProfileSnapshot['rupStatus'],
          enabledCpcs: rupEnabledCpcs,
          sourceFileName: latestRup.fileName ?? existingProfile.sourceFileName ?? null,
          sourceSha256: latestRup.sha256Hash ?? existingProfile.sourceSha256 ?? null,
          issuedAt: latestRup.issuedAt
            ? latestRup.issuedAt.toISOString().slice(0, 10)
            : existingProfile.issuedAt ?? null,
          importedAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
  }

  return { syncedRequirementCodes, rupEnabledCpcs };
}

/**
 * Sincroniza un documento guardado desde Onboarding Documental hacia la Bóveda del Proveedor
 * para que la Mesa de Pliegos/TDR lo detecte de inmediato sin doble carga.
 */
export async function syncOnboardingToVault(params: {
  organizationId: number;
  requirementCode: string;
  status: 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'NOT_APPLICABLE';
  fileName: string | null;
  storageKey: string | null;
  sha256Hash: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
  metadataJson: Record<string, unknown>;
}): Promise<{ syncedVaultCategory: string | null }> {
  const mapping = ONBOARDING_DEFAULT_VAULT_CATEGORY[params.requirementCode];
  if (!mapping) return { syncedVaultCategory: null };

  const [existing] = await db
    .select()
    .from(supplierVaultItems)
    .where(
      and(
        eq(supplierVaultItems.supplierOrgId, params.organizationId),
        eq(supplierVaultItems.category, mapping.category),
      ),
    )
    .orderBy(desc(supplierVaultItems.updatedAt))
    .limit(1);

  const folderCode = resolveVaultFolderForCategory(mapping.category, null);
  const reusabilityScope = resolveReusabilityScope(folderCode, null);
  const expiryCalc = computeAutoExpiresAt({
    category: mapping.category,
    folderCode,
    issuedAt: params.issuedAt ?? existing?.issuedAt ?? null,
    explicitExpiresAt: params.expiresAt ?? existing?.expiresAt ?? null,
  });

  const mergedMeta: Record<string, unknown> = {
    ...(existing?.metadataJson ?? {}),
    ...params.metadataJson,
    syncedFromOnboardingCode: params.requirementCode,
  };

  if (existing) {
    await db
      .update(supplierVaultItems)
      .set({
        folderCode,
        reusabilityScope,
        validityDays: expiryCalc.effectiveValidityDays,
        fileName: params.fileName ?? existing.fileName,
        storageKey: params.storageKey ?? existing.storageKey,
        sha256Hash: params.sha256Hash ?? existing.sha256Hash,
        issuedAt: params.issuedAt ?? existing.issuedAt,
        expiresAt: expiryCalc.expiresAt,
        status: computeVaultItemEffectiveStatus(params.status, expiryCalc.expiresAt),
        metadataJson: mergedMeta,
        updatedAt: new Date(),
      })
      .where(eq(supplierVaultItems.id, existing.id));
  } else if (params.status !== 'MISSING' && params.status !== 'NOT_APPLICABLE') {
    await db.insert(supplierVaultItems).values({
      supplierOrgId: params.organizationId,
      category: mapping.category,
      folderCode,
      reusabilityScope,
      validityDays: expiryCalc.effectiveValidityDays,
      title: mapping.defaultTitle,
      fileName: params.fileName,
      storageKey: params.storageKey,
      sha256Hash: params.sha256Hash,
      issuedAt: params.issuedAt,
      expiresAt: expiryCalc.expiresAt,
      status: computeVaultItemEffectiveStatus(params.status, expiryCalc.expiresAt),
      metadataJson: mergedMeta,
      updatedAt: new Date(),
    });
  }

  // Si es SUP_RUP_CPCS, sincronizar también el snapshot RUP en organizations
  if (params.requirementCode === 'SUP_RUP_CPCS') {
    const rawCpcs = Array.isArray(params.metadataJson['rupEnabledCpcs'])
      ? params.metadataJson['rupEnabledCpcs'].map((c) => String(c).replace(/\D/g, '')).filter((c) => c.length >= 5)
      : [];
    await db
      .update(organizations)
      .set({
        rupStatus: params.status === 'VALID' ? 'HABILITADO' : 'PENDIENTE_VERIFICACION',
        rupVerifiedAt: new Date(),
        rupProfileJson: {
          rupStatus: params.status === 'VALID' ? 'HABILITADO' : 'PENDIENTE_VERIFICACION',
          enabledCpcs: Array.from(new Set(rawCpcs)),
          sourceFileName: params.fileName,
          sourceSha256: params.sha256Hash,
          parserSource: 'MANUAL',
          importedAt: new Date().toISOString(),
        },
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, params.organizationId));
  }

  return { syncedVaultCategory: mapping.category };
}