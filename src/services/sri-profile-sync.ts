import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { organizations, type OrgRupProfileSnapshot } from '../db/schema.ts';
import {
  lookupEcuadorIdentification,
  type EcuadorIdLookupResult,
} from './ecuador-id-lookup.ts';
import { recordAuditEvent } from './entitlements.ts';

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
  rupProfile: OrgRupProfileSnapshot;
}

/**
 * Construye el mapa de columnas oficiales SRI para persistir en `organizations`.
 * Nivel 1 (Blindaje Azul): estos campos solo se pueblan desde el lookup oficial del SRI en servidor.
 */
export function buildSriColumnsFromLookup(lookup: EcuadorIdLookupResult | null) {
  if (!lookup || !lookup.foundInOfficialRegistry) {
    return {
      sriProvinceName: lookup?.provinceName || null,
    };
  }

  return {
    sriLegalName: lookup.legalName,
    sriCommercialName: lookup.commercialName,
    sriStatus: lookup.status,
    sriMainActivity: lookup.mainActivity,
    sriTaxpayerType: lookup.taxpayerType,
    sriRegime: lookup.regime,
    sriAccountingRequired: lookup.accountingRequired,
    sriRetentionAgent: lookup.retentionAgent,
    sriSpecialTaxpayer: lookup.specialTaxpayer,
    sriPhantomTaxpayer: lookup.phantomTaxpayer,
    sriMainAddress: lookup.mainAddress,
    sriLegalRepName: lookup.legalRepresentativeName,
    sriLegalRepId: lookup.legalRepresentativeId,
    sriProvinceName: lookup.provinceName || null,
    sriVerifiedAt: new Date(),
  };
}

export function serializeOrgSriProfile(row: {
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
  sriVerifiedAt: Date | null;
  rupStatus: string | null;
  rupNumber: string | null;
  rupVerifiedAt: Date | null;
  rupProfileJson: OrgRupProfileSnapshot | null;
}): OrganizationSriProfileDto {
  return {
    sriLegalName: row.sriLegalName,
    sriCommercialName: row.sriCommercialName,
    sriStatus: row.sriStatus,
    sriMainActivity: row.sriMainActivity,
    sriTaxpayerType: row.sriTaxpayerType,
    sriRegime: row.sriRegime,
    sriAccountingRequired: row.sriAccountingRequired,
    sriRetentionAgent: row.sriRetentionAgent,
    sriSpecialTaxpayer: row.sriSpecialTaxpayer,
    sriPhantomTaxpayer: Boolean(row.sriPhantomTaxpayer),
    sriMainAddress: row.sriMainAddress,
    sriLegalRepName: row.sriLegalRepName,
    sriLegalRepId: row.sriLegalRepId,
    sriProvinceName: row.sriProvinceName,
    sriVerifiedAt: row.sriVerifiedAt ? row.sriVerifiedAt.toISOString() : null,
    rupStatus: row.rupStatus,
    rupNumber: row.rupNumber,
    rupVerifiedAt: row.rupVerifiedAt ? row.rupVerifiedAt.toISOString() : null,
    rupProfile: row.rupProfileJson ?? {},
  };
}

/**
 * Revalida oficialmente en servidor los 13 campos del SRI para una organización existente
 * usando exclusivamente su RUC almacenado en base de datos (Nivel 1: Blindaje Azul).
 */
export async function revalidateOrganizationSriProfile(params: {
  organizationId: number;
  actorUserId: number;
}): Promise<{
  ok: boolean;
  foundInOfficialRegistry: boolean;
  message: string;
  sriProfile: OrganizationSriProfileDto | null;
  organizationName?: string;
}> {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, params.organizationId))
    .limit(1);

  if (!org) {
    return {
      ok: false,
      foundInOfficialRegistry: false,
      message: 'Organización no encontrada.',
      sriProfile: null,
    };
  }

  const lookup = await lookupEcuadorIdentification(org.ruc);
  const sriCols = buildSriColumnsFromLookup(lookup);

  const [updated] = await db
    .update(organizations)
    .set({
      ...sriCols,
      ...(lookup.foundInOfficialRegistry && lookup.legalName
        ? { name: lookup.legalName }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, org.id))
    .returning();

  await recordAuditEvent({
    organizationId: org.id,
    actorUserId: params.actorUserId,
    action: 'ORG_SRI_PROFILE_REVALIDATED',
    entityType: 'organizations',
    entityId: String(org.id),
    details: {
      ruc: org.ruc,
      foundInOfficialRegistry: lookup.foundInOfficialRegistry,
      sriStatus: updated.sriStatus,
      sriMainActivity: updated.sriMainActivity,
      sriPhantomTaxpayer: updated.sriPhantomTaxpayer,
      source: lookup.source,
    },
  });

  return {
    ok: true,
    foundInOfficialRegistry: lookup.foundInOfficialRegistry,
    message: lookup.foundInOfficialRegistry
      ? `Ficha oficial del SRI revalidada (${updated.sriStatus || 'ACTIVO'}). Los 13 campos fiscales quedaron blindados.`
      : lookup.message,
    sriProfile: serializeOrgSriProfile(updated),
    organizationName: updated.name,
  };
}