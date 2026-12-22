import crypto from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  bidAnalyses,
  bidDecisionEnum,
  onboardingDocStatusEnum,
  organizations,
  plans,
  procedureTypeEnum,
  subscriptions,
  supplierOfferPackages,
  supplierVaultItems,
  supplierVaultItemVersions,
  type BidFieldLocksSnapshot,
  type BidFieldOverrideRecord,
  type BidRiskOverrideRecord,
  type OfferAnnexDraftItem,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { GeminiConfigurationError, isGeminiConfigured } from '../lib/gemini.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  evaluateEntitlementGuard,
  recordAuditEvent,
} from '../services/entitlements.ts';
import { consumeCreditsAtomic } from '../services/billing-continuity.ts';
import {
  getSupplierEnablementGuide,
  updateSupplierEnablementStep,
  type EnablementStepCode,
} from '../services/enablement-guide.ts';
import {
  evaluateAndDispatchVaultAlerts,
  getSupplierNotificationPreferences,
  normalizeEcuadorWhatsAppPhone,
  upsertSupplierNotificationPreferences,
} from '../services/expiration-alerts.ts';
import {
  MAX_FIRMAEC_UPLOAD_BYTES,
  verifyFirmaEcUpload,
} from '../services/firmaec-verifier.ts';
import {
  buildOfferAnnexesZipBuffer,
  extractPliegoAndGenerateOfferDrafts,
} from '../services/offer-copilot.ts';
import {
  analyzePliegoAndTdr,
  computeVaultItemEffectiveStatus,
  extractRupEnabledCpcs,
  type BidRequirementItem,
} from '../services/pliego-analyzer.ts';
import {
  MAX_RUP_PDF_BYTES,
  parseRupCertificateInput,
} from '../services/rup-pdf-parser.ts';
import { serializeOrgSriProfile } from '../services/sri-profile-sync.ts';
import {
  buildCleanDocxBuffer,
  extractTextFromDocxBuffer,
  MAX_DOCX_UPLOAD_BYTES,
} from '../services/template-antivirus.ts';
import {
  VAULT_FOLDER_DEFINITIONS,
  computeAutoExpiresAt,
  computeDaysRemaining,
  resolveReusabilityScope,
  resolveSafeDownloadMimeType,
  resolveVaultFolderForCategory,
  type VaultFolderCode,
} from '../services/vault-folders.ts';
import { syncVaultToOnboarding } from '../services/vault-onboarding-sync.ts';

export const supplierRouter = Router();

const VAULT_FOLDER_ENUM_VALUES = [
  '01_LEGAL_CORPORATIVO',
  '02_HABILITACION_SERCOP',
  '03_CUMPLIMIENTO_FISCAL_LABORAL',
  '04_FINANCIERO_PATRIMONIAL',
  '05_EXPERIENCIA_TECNICA',
  '06_PROCESO_ESPECIFICO',
] as const;

const VAULT_SCOPE_ENUM_VALUES = [
  'REUSABLE_PERMANENT',
  'REUSABLE_PERIODIC',
  'PROCESS_SPECIFIC',
] as const;

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
}

function resolveEffectiveFolderCode(item: {
  category: string;
  folderCode: string;
  metadataJson: Record<string, unknown> | null;
}): VaultFolderCode {
  const explicitSet = Boolean(item.metadataJson && item.metadataJson['explicitFolderSet']);
  if (!explicitSet && item.folderCode === '01_LEGAL_CORPORATIVO') {
    return resolveVaultFolderForCategory(item.category, null);
  }
  return resolveVaultFolderForCategory(item.category, item.folderCode);
}

// ============================================================================
// 1. BÓVEDA HABILITANTE DEL PROVEEDOR (AISLADA POR RUC / MULTI-RUC)
// ============================================================================

supplierRouter.get('/vault', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (!orgId) {
      res.status(400).json({
        error: 'Selecciona una empresa proveedora o RUC cliente activo para consultar su Bóveda.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para acceder a esta bóveda proveedora.' });
      return;
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    const [items, versionRows] = await Promise.all([
      db
        .select()
        .from(supplierVaultItems)
        .where(eq(supplierVaultItems.supplierOrgId, orgId))
        .orderBy(desc(supplierVaultItems.updatedAt)),
      db
        .select({
          vaultItemId: supplierVaultItemVersions.vaultItemId,
        })
        .from(supplierVaultItemVersions)
        .where(eq(supplierVaultItemVersions.supplierOrgId, orgId)),
    ]);

    const archivedVersionsByItem = new Map<number, number>();
    for (const v of versionRows) {
      archivedVersionsByItem.set(v.vaultItemId, (archivedVersionsByItem.get(v.vaultItemId) ?? 0) + 1);
    }

    const now = new Date();
    const enriched = items.map((item) => {
      const effectiveStatus = computeVaultItemEffectiveStatus(item.status, item.expiresAt);
      const effectiveFolder = resolveEffectiveFolderCode({
        category: item.category,
        folderCode: item.folderCode,
        metadataJson: item.metadataJson,
      });
      const effectiveScope = resolveReusabilityScope(effectiveFolder, item.reusabilityScope);
      const daysRemaining = computeDaysRemaining(item.expiresAt, now);

      return {
        id: item.id,
        supplierOrgId: item.supplierOrgId,
        category: item.category,
        folderCode: effectiveFolder,
        reusabilityScope: effectiveScope,
        title: item.title,
        fileName: item.fileName,
        mimeType: item.mimeType,
        fileSizeBytes: item.fileSizeBytes,
        hasFile: Boolean(item.storageKey),
        currentVersion: item.currentVersion,
        archivedVersionsCount: archivedVersionsByItem.get(item.id) ?? 0,
        validityDays: item.validityDays,
        daysRemaining,
        sha256Hash: item.sha256Hash,
        issuedAt: item.issuedAt ? item.issuedAt.toISOString() : null,
        expiresAt: item.expiresAt ? item.expiresAt.toISOString() : null,
        status: effectiveStatus,
        metadataJson: item.metadataJson,
        updatedAt: item.updatedAt.toISOString(),
      };
    });

    const folders = VAULT_FOLDER_DEFINITIONS.map((def) => {
      const folderItems = enriched.filter((i) => i.folderCode === def.code);
      return {
        code: def.code,
        order: def.order,
        label: def.label,
        shortLabel: def.shortLabel,
        description: def.description,
        defaultScope: def.defaultScope,
        defaultValidityDays: def.defaultValidityDays,
        totalCount: folderItems.length,
        validCount: folderItems.filter((i) => i.status === 'VALID').length,
        expiringCount: folderItems.filter((i) => i.status === 'EXPIRING_SOON').length,
        expiredCount: folderItems.filter((i) => i.status === 'EXPIRED').length,
      };
    });

    const upcomingExpiring = enriched
      .filter((i) => i.expiresAt && i.daysRemaining !== null && i.daysRemaining > 0)
      .sort((a, b) => (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999));

    const expiryDashboard = {
      expiredCount: enriched.filter(
        (i) => i.status === 'EXPIRED' || (i.daysRemaining !== null && i.daysRemaining <= 0),
      ).length,
      critical7dCount: enriched.filter(
        (i) => i.daysRemaining !== null && i.daysRemaining > 0 && i.daysRemaining <= 7,
      ).length,
      warning30dCount: enriched.filter(
        (i) => i.daysRemaining !== null && i.daysRemaining > 7 && i.daysRemaining <= 30,
      ).length,
      reusableValidCount: enriched.filter(
        (i) => i.reusabilityScope !== 'PROCESS_SPECIFIC' && i.status === 'VALID',
      ).length,
      processSpecificCount: enriched.filter((i) => i.reusabilityScope === 'PROCESS_SPECIFIC')
        .length,
      nextExpiringItem: upcomingExpiring[0]
        ? {
            id: upcomingExpiring[0].id,
            title: upcomingExpiring[0].title,
            category: upcomingExpiring[0].category,
            folderCode: upcomingExpiring[0].folderCode,
            expiresAt: upcomingExpiring[0].expiresAt!,
            daysRemaining: upcomingExpiring[0].daysRemaining!,
          }
        : null,
    };

    const rupEnabledCpcs = extractRupEnabledCpcs(items);
    const summary = {
      total: enriched.length,
      valid: enriched.filter((i) => i.status === 'VALID').length,
      expiringSoon: enriched.filter((i) => i.status === 'EXPIRING_SOON').length,
      expired: enriched.filter((i) => i.status === 'EXPIRED').length,
      rupEnabledCpcsCount: rupEnabledCpcs.length,
    };

    res.json({
      organization: org
        ? { id: org.id, name: org.name, ruc: org.ruc, type: org.type }
        : null,
      sriProfile: org ? serializeOrgSriProfile(org) : null,
      items: enriched,
      folders,
      expiryDashboard,
      rupEnabledCpcs,
      summary,
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/vault:', error);
    res.status(500).json({ error: 'No se pudo consultar la bóveda del proveedor.' });
  }
});

const upsertVaultItemSchema = z.object({
  organizationId: z.number().int().positive(),
  category: z.enum([
    'RUP',
    'RUC',
    'SRI',
    'IESS',
    'PERFIL_INTEGRIDAD',
    'NOMBRAMIENTO',
    'EXPERIENCIA',
    'FINANCIERO',
    'TECNICO',
  ]),
  folderCode: z.enum(VAULT_FOLDER_ENUM_VALUES).optional(),
  reusabilityScope: z.enum(VAULT_SCOPE_ENUM_VALUES).optional(),
  validityDays: z.number().int().min(1).max(3650).nullable().optional(),
  title: z.string().trim().min(3).max(180),
  fileName: z.string().trim().max(180).nullable().optional(),
  mimeType: z.string().trim().max(120).nullable().optional(),
  fileBase64: z.string().max(7_500_000).optional(),
  issuedAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  status: z.enum(onboardingDocStatusEnum.enumValues).optional(),
  rupEnabledCpcs: z.array(z.string().trim().min(5).max(9)).optional(),
  notes: z.string().trim().max(600).optional(),
});

supplierRouter.post('/vault', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = upsertVaultItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para registrar el documento en bóveda.',
      });
      return;
    }

    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para modificar esta bóveda.' });
      return;
    }

    let storageKey: string | null = null;
    let sha256Hash: string | null = null;
    let fileSizeBytes: number | null = null;
    let resolvedMimeType: string | null = null;

    if (input.fileBase64) {
      const buffer = Buffer.from(input.fileBase64, 'base64');
      if (buffer.byteLength > MAX_RUP_PDF_BYTES) {
        res.status(400).json({ error: 'El archivo adjunto excede el máximo permitido de 5 MB.' });
        return;
      }
      const safeName = sanitizeFilename(input.fileName || `${input.category.toLowerCase()}.bin`);
      const key = `vault/org-${input.organizationId}/${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${safeName}`;
      const stored = await storageAdapter.putObject(key, buffer);
      storageKey = stored.storageKey;
      sha256Hash = stored.sha256Hash;
      fileSizeBytes = buffer.byteLength;
      resolvedMimeType = resolveSafeDownloadMimeType(input.fileName || safeName, input.mimeType);
    }

    const folderCode = resolveVaultFolderForCategory(input.category, input.folderCode ?? null);
    const reusabilityScope = resolveReusabilityScope(folderCode, input.reusabilityScope ?? null);

    const rawIssuedDate = input.issuedAt ? new Date(input.issuedAt) : null;
    const issuedDate =
      rawIssuedDate && !Number.isNaN(rawIssuedDate.getTime()) ? rawIssuedDate : null;
    const rawExpiresDate = input.expiresAt ? new Date(input.expiresAt) : null;
    const explicitExpiresDate =
      rawExpiresDate && !Number.isNaN(rawExpiresDate.getTime()) ? rawExpiresDate : null;

    const expiryCalc = computeAutoExpiresAt({
      category: input.category,
      folderCode,
      issuedAt: issuedDate,
      explicitExpiresAt: explicitExpiresDate,
      validityDays: input.validityDays ?? null,
    });

    const effectiveStatus = computeVaultItemEffectiveStatus(
      input.status ?? 'VALID',
      expiryCalc.expiresAt,
    );

    const cleanedCpcs = (input.rupEnabledCpcs ?? [])
      .map((c) => c.replace(/\D/g, ''))
      .filter((c) => c.length >= 5 && c.length <= 9);

    const metadataJson: Record<string, unknown> = {
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.category === 'RUP' ? { rupEnabledCpcs: Array.from(new Set(cleanedCpcs)) } : {}),
      explicitFolderSet: Boolean(input.folderCode),
      expiryAutoCalculated: expiryCalc.autoCalculated,
    };

    const [created] = await db
      .insert(supplierVaultItems)
      .values({
        supplierOrgId: input.organizationId,
        category: input.category,
        folderCode,
        reusabilityScope,
        title: input.title,
        fileName: input.fileName || null,
        mimeType: resolvedMimeType,
        fileSizeBytes,
        storageKey,
        sha256Hash,
        currentVersion: 1,
        validityDays: expiryCalc.effectiveValidityDays,
        issuedAt: issuedDate,
        expiresAt: expiryCalc.expiresAt,
        status: effectiveStatus,
        metadataJson,
        updatedAt: new Date(),
      })
      .returning();

    const syncResult = await syncVaultToOnboarding(input.organizationId);

    await recordAuditEvent({
      organizationId: input.organizationId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_VAULT_ITEM_SAVED',
      entityType: 'supplier_vault_item',
      entityId: String(created.id),
      details: {
        category: created.category,
        folderCode: created.folderCode,
        reusabilityScope: created.reusabilityScope,
        title: created.title,
        status: created.status,
        expiryAutoCalculated: expiryCalc.autoCalculated,
        rupCpcsCount: cleanedCpcs.length,
        syncedRequirementCodes: syncResult.syncedRequirementCodes,
      },
    });

    res.status(201).json({
      item: {
        ...created,
        hasFile: Boolean(created.storageKey),
        archivedVersionsCount: 0,
        daysRemaining: computeDaysRemaining(created.expiresAt),
        issuedAt: created.issuedAt ? created.issuedAt.toISOString() : null,
        expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
        updatedAt: created.updatedAt.toISOString(),
      },
      expiryAutoCalculated: expiryCalc.autoCalculated,
      syncedRequirementCodes: syncResult.syncedRequirementCodes,
      rupEnabledCpcs: syncResult.rupEnabledCpcs,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/supplier/vault:', error);
    res.status(500).json({ error: 'No se pudo guardar el documento en la bóveda.' });
  }
});

const importRupPdfSchema = z.object({
  organizationId: z.number().int().positive(),
  fileName: z.string().trim().max(180).optional(),
  pdfBase64: z.string().max(7_500_000).optional(),
  pastedText: z.string().max(120_000).optional(),
  manualCpcs: z.array(z.string().trim().min(5).max(9)).optional(),
  dryRun: z.boolean().optional(),
});

supplierRouter.post('/rup/import-pdf', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsedBody = importRupPdfSchema.safeParse(req.body);
    if (!parsedBody.success) {
      res.status(400).json({
        error:
          parsedBody.error.issues[0]?.message ||
          'Envía un Certificado RUP en PDF (máx. 5 MB) o pega el texto del certificado.',
      });
      return;
    }

    const input = parsedBody.data;
    if (!input.pdfBase64 && (!input.pastedText || input.pastedText.trim().length < 10)) {
      res.status(400).json({
        error: 'Adjunta el archivo PDF del Certificado RUP del SERCOP o pega el texto del certificado.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para importar el RUP de esta organización.' });
      return;
    }

    const [org] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);

    if (!org) {
      res.status(404).json({ error: 'Organización no encontrada.' });
      return;
    }

    const extracted = await parseRupCertificateInput({
      pdfBase64: input.pdfBase64,
      pastedText: input.pastedText,
      expectedOrgRuc: org.ruc,
    });

    const manualClean = (input.manualCpcs ?? [])
      .map((c) => c.replace(/\D/g, ''))
      .filter((c) => c.length >= 5 && c.length <= 9);
    const mergedCpcs = Array.from(new Set([...extracted.enabledCpcs, ...manualClean]));

    if (input.dryRun) {
      res.json({
        saved: false,
        parsed: {
          ...extracted,
          enabledCpcs: mergedCpcs,
        },
      });
      return;
    }

    let storageKey: string | null = null;
    let sha256Hash: string | null = null;
    let fileSizeBytes: number | null = null;

    if (input.pdfBase64) {
      const buffer = Buffer.from(input.pdfBase64, 'base64');
      if (buffer.byteLength > MAX_RUP_PDF_BYTES) {
        res.status(400).json({ error: 'El Certificado RUP en PDF supera el límite de 5 MB.' });
        return;
      }
      const safeName = sanitizeFilename(input.fileName || `Certificado_RUP_${org.ruc}.pdf`);
      const key = `vault/org-${input.organizationId}/${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${safeName}`;
      const stored = await storageAdapter.putObject(key, buffer);
      storageKey = stored.storageKey;
      sha256Hash = stored.sha256Hash;
      fileSizeBytes = buffer.byteLength;
    }

    const issuedDate = extracted.issuedAt ? new Date(`${extracted.issuedAt}T00:00:00Z`) : new Date();
    const effectiveStatus =
      extracted.rupStatus === 'NO_HABILITADO' ? 'EXPIRED' : 'VALID';

    const metadataJson: Record<string, unknown> = {
      rupEnabledCpcs: mergedCpcs,
      rupStatus: extracted.rupStatus,
      rupNumber: extracted.rupNumber,
      rucDetected: extracted.rucDetected,
      parserSource: extracted.parserSource,
      warnings: extracted.warnings,
      importedAt: new Date().toISOString(),
      explicitFolderSet: true,
    };

    const [created] = await db
      .insert(supplierVaultItems)
      .values({
        supplierOrgId: input.organizationId,
        category: 'RUP',
        folderCode: '02_HABILITACION_SERCOP',
        reusabilityScope: 'REUSABLE_PERMANENT',
        title: `Certificado RUP SERCOP (${extracted.rupStatus})${extracted.rupNumber ? ` · ${extracted.rupNumber}` : ''}`,
        fileName: input.fileName || (input.pdfBase64 ? `Certificado_RUP_${org.ruc}.pdf` : null),
        mimeType: input.pdfBase64 ? 'application/pdf' : null,
        fileSizeBytes,
        storageKey,
        sha256Hash,
        currentVersion: 1,
        issuedAt: !Number.isNaN(issuedDate.getTime()) ? issuedDate : null,
        expiresAt: null,
        status: effectiveStatus,
        metadataJson,
        updatedAt: new Date(),
      })
      .returning();

    const syncResult = await syncVaultToOnboarding(input.organizationId);

    await recordAuditEvent({
      organizationId: input.organizationId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_RUP_PDF_IMPORTED',
      entityType: 'supplier_vault_item',
      entityId: String(created.id),
      details: {
        parserSource: extracted.parserSource,
        rucDetected: extracted.rucDetected,
        rupStatus: extracted.rupStatus,
        rupNumber: extracted.rupNumber,
        cpcsCount: mergedCpcs.length,
        warningsCount: extracted.warnings.length,
        syncedRequirementCodes: syncResult.syncedRequirementCodes,
      },
    });

    res.status(201).json({
      saved: true,
      parsed: {
        ...extracted,
        enabledCpcs: mergedCpcs,
      },
      item: {
        ...created,
        issuedAt: created.issuedAt ? created.issuedAt.toISOString() : null,
        expiresAt: created.expiresAt ? created.expiresAt.toISOString() : null,
        updatedAt: created.updatedAt.toISOString(),
      },
      syncedRequirementCodes: syncResult.syncedRequirementCodes,
      rupEnabledCpcs: syncResult.rupEnabledCpcs,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/supplier/rup/import-pdf:', error);
    const message =
      error instanceof Error ? error.message : 'No se pudo procesar el Certificado RUP.';
    res.status(400).json({ error: message });
  }
});

supplierRouter.delete('/vault/:itemId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de documento inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const [existing] = await db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.id, itemId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Documento no encontrado en bóveda.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para eliminar este documento.' });
      return;
    }

    await db.delete(supplierVaultItems).where(eq(supplierVaultItems.id, itemId));
    const syncResult = await syncVaultToOnboarding(existing.supplierOrgId);

    await recordAuditEvent({
      organizationId: existing.supplierOrgId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_VAULT_ITEM_DELETED',
      entityType: 'supplier_vault_item',
      entityId: String(itemId),
      details: {
        category: existing.category,
        title: existing.title,
        syncedRequirementCodes: syncResult.syncedRequirementCodes,
      },
    });

    res.json({ ok: true, syncedRequirementCodes: syncResult.syncedRequirementCodes });
  } catch (error: unknown) {
    console.error('Error en DELETE /api/supplier/vault/:itemId:', error);
    res.status(500).json({ error: 'No se pudo eliminar el documento de la bóveda.' });
  }
});
// ----------------------------------------------------------------------------
// 1A. REEMPLAZO VERSIONADO, HISTORIAL Y DESCARGA AUTENTICADA (BLOQUE 16)
// ----------------------------------------------------------------------------

const replaceVaultItemSchema = z.object({
  title: z.string().trim().min(3).max(180).optional(),
  folderCode: z.enum(VAULT_FOLDER_ENUM_VALUES).optional(),
  reusabilityScope: z.enum(VAULT_SCOPE_ENUM_VALUES).optional(),
  validityDays: z.number().int().min(1).max(3650).nullable().optional(),
  fileName: z.string().trim().max(180).nullable().optional(),
  mimeType: z.string().trim().max(120).nullable().optional(),
  fileBase64: z.string().max(7_500_000).optional(),
  issuedAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  status: z.enum(onboardingDocStatusEnum.enumValues).optional(),
  rupEnabledCpcs: z.array(z.string().trim().min(5).max(9)).optional(),
  notes: z.string().trim().max(600).optional(),
  replacedReason: z.string().trim().max(400).optional(),
});

supplierRouter.put('/vault/:itemId/replace', requireAuth, async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de documento inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = replaceVaultItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para reemplazar el documento.',
      });
      return;
    }

    const [existing] = await db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.id, itemId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Documento no encontrado en la bóveda.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para reemplazar este documento.' });
      return;
    }

    const input = parsed.data;
    let nextStorageKey = existing.storageKey;
    let nextSha256Hash = existing.sha256Hash;
    let nextFileName = existing.fileName;
    let nextMimeType = existing.mimeType;
    let nextFileSizeBytes = existing.fileSizeBytes;

    if (input.fileBase64) {
      const buffer = Buffer.from(input.fileBase64, 'base64');
      if (buffer.byteLength > MAX_RUP_PDF_BYTES) {
        res.status(400).json({ error: 'El nuevo archivo excede el máximo permitido de 5 MB.' });
        return;
      }
      const safeName = sanitizeFilename(
        input.fileName || existing.fileName || `${existing.category.toLowerCase()}.bin`,
      );
      const key = `vault/org-${existing.supplierOrgId}/${Date.now()}-v${existing.currentVersion + 1}-${crypto.randomBytes(3).toString('hex')}-${safeName}`;
      const stored = await storageAdapter.putObject(key, buffer);
      nextStorageKey = stored.storageKey;
      nextSha256Hash = stored.sha256Hash;
      nextFileName = input.fileName || safeName;
      nextMimeType = resolveSafeDownloadMimeType(nextFileName, input.mimeType);
      nextFileSizeBytes = buffer.byteLength;
    }

    const nextFolderCode = input.folderCode
      ? input.folderCode
      : resolveEffectiveFolderCode({
          category: existing.category,
          folderCode: existing.folderCode,
          metadataJson: existing.metadataJson,
        });
    const nextScope = resolveReusabilityScope(
      nextFolderCode,
      input.reusabilityScope ?? existing.reusabilityScope,
    );

    const rawIssued =
      input.issuedAt !== undefined
        ? input.issuedAt
          ? new Date(input.issuedAt)
          : null
        : existing.issuedAt;
    const nextIssuedAt = rawIssued && !Number.isNaN(rawIssued.getTime()) ? rawIssued : null;

    const rawExplicitExpires =
      input.expiresAt !== undefined
        ? input.expiresAt
          ? new Date(input.expiresAt)
          : null
        : null;
    const explicitExpiresAt =
      rawExplicitExpires && !Number.isNaN(rawExplicitExpires.getTime()) ? rawExplicitExpires : null;

    const expiryCalc = computeAutoExpiresAt({
      category: existing.category,
      folderCode: nextFolderCode,
      issuedAt: nextIssuedAt,
      explicitExpiresAt:
        input.expiresAt !== undefined ? explicitExpiresAt : (existing.expiresAt ?? null),
      validityDays: input.validityDays !== undefined ? input.validityDays : existing.validityDays,
    });

    const nextStatus = computeVaultItemEffectiveStatus(
      input.status ?? 'VALID',
      expiryCalc.expiresAt,
    );

    const nextMeta: Record<string, unknown> = {
      ...(existing.metadataJson ?? {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.folderCode ? { explicitFolderSet: true } : {}),
      expiryAutoCalculated: expiryCalc.autoCalculated,
      lastReplacedReason: input.replacedReason || null,
      lastReplacedAt: new Date().toISOString(),
    };

    if (existing.category === 'RUP' && input.rupEnabledCpcs) {
      const cleanedCpcs = input.rupEnabledCpcs
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => c.length >= 5 && c.length <= 9);
      nextMeta['rupEnabledCpcs'] = Array.from(new Set(cleanedCpcs));
    }

    const updated = await db.transaction(async (tx) => {
      await tx.insert(supplierVaultItemVersions).values({
        vaultItemId: existing.id,
        supplierOrgId: existing.supplierOrgId,
        versionNumber: existing.currentVersion,
        title: existing.title,
        fileName: existing.fileName,
        mimeType: existing.mimeType,
        fileSizeBytes: existing.fileSizeBytes,
        storageKey: existing.storageKey,
        sha256Hash: existing.sha256Hash,
        issuedAt: existing.issuedAt,
        expiresAt: existing.expiresAt,
        replacedReason: input.replacedReason || 'Renovación periódica de documento habilitante',
        archivedByUserId: dbUser.id,
        archivedAt: new Date(),
      });

      const [nextRow] = await tx
        .update(supplierVaultItems)
        .set({
          title: input.title ?? existing.title,
          folderCode: nextFolderCode,
          reusabilityScope: nextScope,
          fileName: nextFileName,
          mimeType: nextMimeType,
          fileSizeBytes: nextFileSizeBytes,
          storageKey: nextStorageKey,
          sha256Hash: nextSha256Hash,
          currentVersion: existing.currentVersion + 1,
          validityDays: expiryCalc.effectiveValidityDays,
          issuedAt: nextIssuedAt,
          expiresAt: expiryCalc.expiresAt,
          status: nextStatus,
          metadataJson: nextMeta,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(supplierVaultItems.id, existing.id),
            eq(supplierVaultItems.supplierOrgId, existing.supplierOrgId),
          ),
        )
        .returning();

      return nextRow;
    });

    const syncResult = await syncVaultToOnboarding(existing.supplierOrgId);

    await recordAuditEvent({
      organizationId: existing.supplierOrgId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_VAULT_ITEM_REPLACED',
      entityType: 'supplier_vault_item',
      entityId: String(existing.id),
      details: {
        previousVersion: existing.currentVersion,
        newVersion: updated.currentVersion,
        category: updated.category,
        folderCode: updated.folderCode,
        fileName: updated.fileName,
        replacedReason: input.replacedReason || null,
        syncedRequirementCodes: syncResult.syncedRequirementCodes,
      },
    });

    res.json({
      item: {
        ...updated,
        hasFile: Boolean(updated.storageKey),
        daysRemaining: computeDaysRemaining(updated.expiresAt),
        issuedAt: updated.issuedAt ? updated.issuedAt.toISOString() : null,
        expiresAt: updated.expiresAt ? updated.expiresAt.toISOString() : null,
        updatedAt: updated.updatedAt.toISOString(),
      },
      archivedVersionNumber: existing.currentVersion,
      syncedRequirementCodes: syncResult.syncedRequirementCodes,
    });
  } catch (error: unknown) {
    console.error('Error en PUT /api/supplier/vault/:itemId/replace:', error);
    res.status(500).json({ error: 'No se pudo reemplazar y versionar el documento.' });
  }
});

supplierRouter.get('/vault/:itemId/versions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de documento inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const [existing] = await db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.id, itemId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Documento no encontrado en la bóveda.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para consultar el historial de versiones.' });
      return;
    }

    const versions = await db
      .select()
      .from(supplierVaultItemVersions)
      .where(
        and(
          eq(supplierVaultItemVersions.vaultItemId, existing.id),
          eq(supplierVaultItemVersions.supplierOrgId, existing.supplierOrgId),
        ),
      )
      .orderBy(desc(supplierVaultItemVersions.versionNumber));

    res.json({
      current: {
        id: existing.id,
        versionNumber: existing.currentVersion,
        title: existing.title,
        fileName: existing.fileName,
        mimeType: existing.mimeType,
        fileSizeBytes: existing.fileSizeBytes,
        hasFile: Boolean(existing.storageKey),
        sha256Hash: existing.sha256Hash,
        issuedAt: existing.issuedAt ? existing.issuedAt.toISOString() : null,
        expiresAt: existing.expiresAt ? existing.expiresAt.toISOString() : null,
        updatedAt: existing.updatedAt.toISOString(),
      },
      versions: versions.map((v) => ({
        id: v.id,
        vaultItemId: v.vaultItemId,
        versionNumber: v.versionNumber,
        title: v.title,
        fileName: v.fileName,
        mimeType: v.mimeType,
        fileSizeBytes: v.fileSizeBytes,
        hasFile: Boolean(v.storageKey),
        sha256Hash: v.sha256Hash,
        issuedAt: v.issuedAt ? v.issuedAt.toISOString() : null,
        expiresAt: v.expiresAt ? v.expiresAt.toISOString() : null,
        replacedReason: v.replacedReason,
        archivedAt: v.archivedAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/vault/:itemId/versions:', error);
    res.status(500).json({ error: 'No se pudo consultar el historial de versiones.' });
  }
});

supplierRouter.get('/vault/:itemId/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const itemId = parsePositiveInt(req.params['itemId']);
    if (!itemId) {
      res.status(400).json({ error: 'Identificador de documento inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const [existing] = await db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.id, itemId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Documento no encontrado en la bóveda.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para descargar este documento.' });
      return;
    }

    if (!existing.storageKey) {
      res.status(404).json({
        error:
          'Este registro solo contiene metadatos sin archivo adjunto. Usa "Reemplazar" para subir el PDF/respaldo.',
      });
      return;
    }

    const buffer = await storageAdapter.getObject(existing.storageKey);
    if (!buffer) {
      res.status(404).json({
        error:
          'El archivo binario ya no se encuentra en el almacenamiento temporal. Usa "Reemplazar" para subir nuevamente el respaldo.',
      });
      return;
    }

    const downloadName = sanitizeFilename(
      existing.fileName || `${existing.category}_v${existing.currentVersion}.pdf`,
    );
    const safeMime = resolveSafeDownloadMimeType(downloadName, existing.mimeType);

    await recordAuditEvent({
      organizationId: existing.supplierOrgId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_VAULT_ITEM_DOWNLOADED',
      entityType: 'supplier_vault_item',
      entityId: String(existing.id),
      details: {
        versionNumber: existing.currentVersion,
        fileName: downloadName,
        sha256Hash: existing.sha256Hash,
      },
    });

    res.setHeader('Content-Type', safeMime);
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(buffer.byteLength));
    res.send(buffer);
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/vault/:itemId/download:', error);
    res.status(500).json({ error: 'No se pudo descargar el documento de la bóveda.' });
  }
});

supplierRouter.get(
  '/vault/:itemId/versions/:versionNumber/download',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const itemId = parsePositiveInt(req.params['itemId']);
      const versionNumber = parsePositiveInt(req.params['versionNumber']);
      if (!itemId || !versionNumber) {
        res.status(400).json({ error: 'Identificador de documento o versión inválido.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const [existing] = await db
        .select()
        .from(supplierVaultItems)
        .where(eq(supplierVaultItems.id, itemId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Documento no encontrado en la bóveda.' });
        return;
      }

      const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso para descargar esta versión histórica.' });
        return;
      }

      const [versionRow] = await db
        .select()
        .from(supplierVaultItemVersions)
        .where(
          and(
            eq(supplierVaultItemVersions.vaultItemId, existing.id),
            eq(supplierVaultItemVersions.supplierOrgId, existing.supplierOrgId),
            eq(supplierVaultItemVersions.versionNumber, versionNumber),
          ),
        )
        .limit(1);

      if (!versionRow) {
        res.status(404).json({ error: 'Versión histórica no encontrada.' });
        return;
      }

      if (!versionRow.storageKey) {
        res.status(404).json({
          error: 'Esta versión archivada solo conservó metadatos sin archivo adjunto.',
        });
        return;
      }

      const buffer = await storageAdapter.getObject(versionRow.storageKey);
      if (!buffer) {
        res.status(404).json({
          error: 'El archivo binario de esta versión archivada ya no está disponible en almacenamiento.',
        });
        return;
      }

      const downloadName = sanitizeFilename(
        versionRow.fileName || `${existing.category}_v${versionRow.versionNumber}.pdf`,
      );
      const safeMime = resolveSafeDownloadMimeType(downloadName, versionRow.mimeType);

      await recordAuditEvent({
        organizationId: existing.supplierOrgId,
        actorUserId: dbUser.id,
        actorAreaCode: 'PROVEEDOR_OFERTAS',
        action: 'SUPPLIER_VAULT_ITEM_DOWNLOADED',
        entityType: 'supplier_vault_item_version',
        entityId: String(versionRow.id),
        details: {
          vaultItemId: existing.id,
          versionNumber: versionRow.versionNumber,
          fileName: downloadName,
          sha256Hash: versionRow.sha256Hash,
        },
      });

      res.setHeader('Content-Type', safeMime);
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.send(buffer);
    } catch (error: unknown) {
      console.error('Error en GET /api/supplier/vault/:itemId/versions/:v/download:', error);
      res.status(500).json({ error: 'No se pudo descargar la versión histórica.' });
    }
  },
);

// ----------------------------------------------------------------------------
// 1B. ALERTAS DE VENCIMIENTO (EMAIL / WHATSAPP + CONSENTIMIENTO LOPDP ECUADOR)
// ----------------------------------------------------------------------------

supplierRouter.get('/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'Selecciona una organización activa.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para ver preferencias de esta organización.' });
      return;
    }

    const [preferences, preview] = await Promise.all([
      getSupplierNotificationPreferences({
        organizationId: orgId,
        userId: dbUser.id,
        fallbackEmail: dbUser.email,
      }),
      evaluateAndDispatchVaultAlerts({
        organizationId: orgId,
        userId: dbUser.id,
        fallbackEmail: dbUser.email,
        dryRun: true,
      }),
    ]);

    res.json({
      preferences,
      candidates: preview.candidates,
      recentDispatches: preview.recentDispatches,
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/notifications/preferences:', error);
    res.status(500).json({ error: 'No se pudieron consultar las preferencias de alertas.' });
  }
});

const updateNotificationPrefsSchema = z.object({
  organizationId: z.number().int().positive(),
  emailEnabled: z.boolean(),
  emailAddress: z.string().trim().max(160).nullable().optional(),
  whatsappEnabled: z.boolean(),
  whatsappPhone: z.string().trim().max(32).nullable().optional(),
  alertDaysBefore: z.array(z.number().int().min(1).max(90)).min(1).max(6),
  includeExpiredDigest: z.boolean(),
  lopdpOptIn: z.boolean(),
});

supplierRouter.put('/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = updateNotificationPrefsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message || 'Verifica los datos de canales y consentimiento LOPDP.',
      });
      return;
    }

    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para configurar alertas de esta organización.' });
      return;
    }

    if (!input.lopdpOptIn && (input.emailEnabled || input.whatsappEnabled)) {
      res.status(400).json({
        error:
          'Conforme a la LOPDP del Ecuador, debes otorgar consentimiento explícito antes de activar alertas por correo electrónico o WhatsApp.',
      });
      return;
    }

    const rawEmail = (input.emailAddress ?? '').trim();
    if (input.emailEnabled) {
      const emailCheck = z.string().email().safeParse(rawEmail);
      if (!emailCheck.success) {
        res.status(400).json({
          error: 'Ingresa un correo electrónico válido para recibir alertas de vencimiento.',
        });
        return;
      }
    } else if (rawEmail && !z.string().email().safeParse(rawEmail).success) {
      res.status(400).json({ error: 'El correo electrónico ingresado no tiene un formato válido.' });
      return;
    }

    const normalizedWa = normalizeEcuadorWhatsAppPhone(input.whatsappPhone);
    if (input.whatsappEnabled && !normalizedWa) {
      res.status(400).json({
        error:
          'Ingresa un número celular válido de Ecuador para WhatsApp (ej. 0991234567 o +593991234567).',
      });
      return;
    }

    const preferences = await upsertSupplierNotificationPreferences({
      organizationId: input.organizationId,
      userId: dbUser.id,
      emailEnabled: input.emailEnabled,
      emailAddress: rawEmail || dbUser.email,
      whatsappEnabled: input.whatsappEnabled,
      whatsappPhoneE164: normalizedWa,
      alertDaysBefore: input.alertDaysBefore,
      includeExpiredDigest: input.includeExpiredDigest,
      lopdpOptIn: input.lopdpOptIn,
    });

    res.json({ preferences });
  } catch (error: unknown) {
    console.error('Error en PUT /api/supplier/notifications/preferences:', error);
    res.status(500).json({ error: 'No se pudieron guardar las preferencias de alertas.' });
  }
});

const evaluateAlertsSchema = z.object({
  organizationId: z.number().int().positive(),
  dryRun: z.boolean().optional(),
  forceDispatch: z.boolean().optional(),
});

supplierRouter.post('/notifications/evaluate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = evaluateAlertsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Indica la organización activa para evaluar alertas.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, parsed.data.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para evaluar alertas de esta organización.' });
      return;
    }

    const result = await evaluateAndDispatchVaultAlerts({
      organizationId: parsed.data.organizationId,
      userId: dbUser.id,
      fallbackEmail: dbUser.email,
      dryRun: parsed.data.dryRun ?? false,
      forceDispatch: parsed.data.forceDispatch ?? false,
    });

    res.json(result);
  } catch (error: unknown) {
    console.error('Error en POST /api/supplier/notifications/evaluate:', error);
    res.status(500).json({ error: 'No se pudo evaluar y despachar las alertas de vencimiento.' });
  }
});
// ============================================================================
// 2. MESA DE ANÁLISIS DE PLIEGOS Y TDR PARA OFERENTES
// ============================================================================

supplierRouter.get('/bids', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (!orgId) {
      res.status(400).json({
        error: 'Selecciona una empresa proveedora o RUC cliente activo para consultar sus análisis de pliegos.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes acceso a las ofertas de esta organización.' });
      return;
    }

    const rows = await db
      .select()
      .from(bidAnalyses)
      .where(eq(bidAnalyses.supplierOrgId, orgId))
      .orderBy(desc(bidAnalyses.updatedAt))
      .limit(50);

    res.json({
      bids: rows.map((b) => ({
        id: b.id,
        supplierOrgId: b.supplierOrgId,
        soceCode: b.soceCode,
        entityName: b.entityName,
        processTitle: b.processTitle,
        procedureType: b.procedureType,
        cpcCode: b.cpcCode,
        budgetUsd: Number(b.budgetUsd),
        decision: b.decision,
        goNoGoReason: b.goNoGoReason,
        requirementsMatrix: b.requirementsMatrixJson,
        evaluationParams: b.evaluationParamsJson,
        riskAlerts: b.riskAlertsJson,
        generatedQuestions: b.generatedQuestionsJson,
        fieldLocks: b.fieldLocksJson ?? {},
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      })),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/bids:', error);
    res.status(500).json({ error: 'No se pudieron consultar los análisis de pliegos.' });
  }
});

const analyzeBidSchema = z.object({
  organizationId: z.number().int().positive(),
  soceCode: z.string().trim().min(3).max(80),
  entityName: z.string().trim().min(3).max(180),
  processTitle: z.string().trim().min(5).max(240),
  procedureType: z.enum(procedureTypeEnum.enumValues),
  cpcCode: z.string().trim().regex(/^\d{5,9}$/, 'El CPC debe tener entre 5 y 9 dígitos.'),
  budgetUsd: z.number().positive().max(1_000_000_000),
  tdrFileName: z.string().trim().max(180).optional(),
  tdrFileBase64: z.string().max(4_800_000).optional(),
  rawText: z.string().max(160_000).optional(),
});

supplierRouter.post('/bids/analyze', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = analyzeBidSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Verifica los datos del proceso a analizar.',
      });
      return;
    }

    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para analizar ofertas en esta organización.' });
      return;
    }

    // Guardia real de entitlement en servidor (Bloque 9)
    const entitlementCheck = await evaluateEntitlementGuard({
      userId: dbUser.id,
      activeOrgId: input.organizationId,
      featureKey: 'mod.supplier_bid_analyzer',
      featureLabel: 'Mesa de Análisis de Pliegos y TDR',
    });
    if (!entitlementCheck.allowed) {
      res.status(entitlementCheck.httpStatus).json({
        error: entitlementCheck.message,
        code: entitlementCheck.code,
      });
      return;
    }

    // Verificar si la suscripción activa de la organización/usuario opera por créditos mensuales
    const [meteredSub] = await db
      .select({
        id: subscriptions.id,
        ownerOrgId: subscriptions.ownerOrgId,
        ownerUserId: subscriptions.ownerUserId,
        creditBalance: subscriptions.creditBalance,
        entitlementsJson: plans.entitlementsJson,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(
        and(
          eq(subscriptions.ownerOrgId, input.organizationId),
          inArray(subscriptions.status, ['ACTIVE', 'TRIAL']),
        ),
      )
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);

    const isCreditMetered =
      Boolean(meteredSub) &&
      typeof meteredSub.entitlementsJson?.['limit.monthly_bid_credits'] === 'number';

    if (isCreditMetered && meteredSub && meteredSub.creditBalance < 1) {
      res.status(402).json({
        error:
          'Saldo de créditos de análisis agotado (0 disponibles). Recarga un paquete de créditos en Planes y Permisos → Ledger de Créditos.',
        code: 'CREDIT_BALANCE_INSUFFICIENT',
        creditBalance: meteredSub.creditBalance,
      });
      return;
    }

    let extractedText = (input.rawText ?? '').trim();
    let tdrStorageKey: string | null = null;

    if (input.tdrFileBase64) {
      const buffer = Buffer.from(input.tdrFileBase64, 'base64');
      if (buffer.byteLength > MAX_DOCX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'El archivo .docx del Pliego/TDR supera el máximo de 3 MB.' });
        return;
      }
      const docxText = await extractTextFromDocxBuffer(buffer);
      extractedText = [extractedText, docxText].filter(Boolean).join('\n\n');
      const safeName = sanitizeFilename(input.tdrFileName || `${input.soceCode}_tdr.docx`);
      const stored = await storageAdapter.putObject(
        `bids/org-${input.organizationId}/${Date.now()}-${safeName}`,
        buffer,
      );
      tdrStorageKey = stored.storageKey;
    }

    if (extractedText.length < 20) {
      res.status(400).json({
        error:
          'Adjunta el archivo .docx del Pliego/TDR o pega el texto de las especificaciones técnicas (mínimo 20 caracteres).',
      });
      return;
    }

    const vaultItems = await db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.supplierOrgId, input.organizationId));

    const analysis = analyzePliegoAndTdr({
      soceCode: input.soceCode,
      entityName: input.entityName,
      processTitle: input.processTitle,
      procedureType: input.procedureType,
      cpcCode: input.cpcCode,
      budgetUsd: input.budgetUsd,
      rawText: extractedText,
      vaultItems,
    });

    const [created] = await db
      .insert(bidAnalyses)
      .values({
        supplierOrgId: input.organizationId,
        soceCode: input.soceCode,
        entityName: input.entityName,
        processTitle: input.processTitle,
        procedureType: input.procedureType,
        cpcCode: input.cpcCode,
        budgetUsd: input.budgetUsd.toFixed(2),
        decision: 'ANALYZING',
        goNoGoReason: analysis.recommendationSummary,
        tdrStorageKey,
        requirementsMatrixJson: analysis.requirementsMatrix as unknown as Array<Record<string, unknown>>,
        evaluationParamsJson: analysis.evaluationParams as unknown as Array<Record<string, unknown>>,
        riskAlertsJson: analysis.riskAlerts as unknown as Array<Record<string, unknown>>,
        generatedQuestionsJson: analysis.generatedQuestions as unknown as Array<Record<string, unknown>>,
        createdByUserId: dbUser.id,
        updatedAt: new Date(),
      })
      .returning();

    // Consumo atómico en ledger de créditos (1 crédito por análisis de pliego/TDR)
    let creditBalanceAfter: number | null = null;
    if (isCreditMetered && meteredSub) {
      const debit = await consumeCreditsAtomic({
        subscriptionId: meteredSub.id,
        organizationId: input.organizationId,
        userId: dbUser.id,
        cost: 1,
        txType: 'CONSUME_BID_ANALYSIS',
        referenceType: 'BID_ANALYSIS',
        referenceId: String(created.id),
        idempotencyKey: `bid-analyze:${created.id}`,
        description: `Análisis de Pliego/TDR ${created.soceCode} (CPC ${created.cpcCode})`,
        metadata: { soceCode: created.soceCode, cpcCode: created.cpcCode },
        actorUserId: dbUser.id,
      });

      if (!debit.ok) {
        await db.delete(bidAnalyses).where(eq(bidAnalyses.id, created.id));
        res.status(402).json({
          error:
            'Saldo de créditos insuficiente al confirmar el análisis. Recarga créditos en Planes y Permisos.',
          code: debit.code,
          creditBalance: debit.currentBalance,
        });
        return;
      }
      creditBalanceAfter = debit.balanceAfter;
    }

    await recordAuditEvent({
      organizationId: input.organizationId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_PLIEGO_ANALYZED',
      entityType: 'bid_analysis',
      entityId: String(created.id),
      details: {
        soceCode: created.soceCode,
        cpcCode: created.cpcCode,
        budgetUsd: input.budgetUsd,
        alertsCount: analysis.riskAlerts.length,
        recommendedDecision: analysis.recommendedDecision,
        rupCpcVerified: analysis.rupCpcVerified,
        creditBalanceAfter,
      },
    });

    res.status(201).json({
      bid: {
        id: created.id,
        supplierOrgId: created.supplierOrgId,
        soceCode: created.soceCode,
        entityName: created.entityName,
        processTitle: created.processTitle,
        procedureType: created.procedureType,
        cpcCode: created.cpcCode,
        budgetUsd: Number(created.budgetUsd),
        decision: created.decision,
        goNoGoReason: created.goNoGoReason,
        requirementsMatrix: created.requirementsMatrixJson,
        evaluationParams: created.evaluationParamsJson,
        riskAlerts: created.riskAlertsJson,
        generatedQuestions: created.generatedQuestionsJson,
        fieldLocks: created.fieldLocksJson ?? {},
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
      summary: {
        recommendedDecision: analysis.recommendedDecision,
        recommendationSummary: analysis.recommendationSummary,
        rupCpcVerified: analysis.rupCpcVerified,
        retention04Usd: analysis.retention04Usd,
        creditBalanceAfter,
      },
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/supplier/bids/analyze:', error);
    const message = error instanceof Error ? error.message : 'No se pudo analizar el Pliego/TDR.';
    res.status(400).json({ error: message });
  }
});

const updateBidSchema = z.object({
  decision: z.enum(bidDecisionEnum.enumValues).optional(),
  goNoGoReason: z.string().trim().max(1000).optional(),
  toggleRequirementId: z.string().trim().max(80).optional(),
  riskOverrideConfirmed: z.boolean().optional(),
  overrideConfirmed: z.boolean().optional(),
  overrideReason: z.string().trim().max(500).optional(),
  overrideFields: z
    .object({
      soceCode: z.string().trim().min(3).max(80).optional(),
      entityName: z.string().trim().min(3).max(180).optional(),
      procedureType: z.enum(procedureTypeEnum.enumValues).optional(),
      cpcCode: z
        .string()
        .trim()
        .regex(/^\d{5,9}$/, 'El CPC debe tener entre 5 y 9 dígitos.')
        .optional(),
      budgetUsd: z.number().positive().max(1_000_000_000).optional(),
    })
    .optional(),
});

supplierRouter.patch('/bids/:bidId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bidId = parsePositiveInt(req.params['bidId']);
    if (!bidId) {
      res.status(400).json({ error: 'Identificador de análisis inválido.' });
      return;
    }

    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = updateBidSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para actualizar el análisis.',
      });
      return;
    }

    const [existing] = await db
      .select()
      .from(bidAnalyses)
      .where(eq(bidAnalyses.id, bidId))
      .limit(1);

    if (!existing) {
      res.status(404).json({ error: 'Análisis de oferta no encontrado.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para actualizar este análisis.' });
      return;
    }

    const existingLocks: BidFieldLocksSnapshot = existing.fieldLocksJson ?? {};
    const isFrozen =
      existing.decision === 'SUBMITTED' ||
      existing.decision === 'AWARDED' ||
      Boolean(existingLocks.frozenAt);

    // Nivel 3 (Blindaje Rojo): expediente congelado tras presentación o adjudicación
    const tryingToRevertDecision =
      parsed.data.decision !== undefined &&
      parsed.data.decision !== existing.decision &&
      !['SUBMITTED', 'AWARDED', 'NOT_AWARDED'].includes(parsed.data.decision);

    if (
      isFrozen &&
      (parsed.data.overrideFields || parsed.data.toggleRequirementId || tryingToRevertDecision)
    ) {
      res.status(409).json({
        error:
          'Expediente congelado (Blindaje Rojo Nivel 3): esta oferta ya fue marcada como presentada o adjudicada. No se permiten cambios en parámetros del pliego ni en el checklist habilitante para preservar la integridad de auditoría.',
        code: 'EXPEDIENTE_CONGELADO',
      });
      return;
    }

    const nextFieldLocks: BidFieldLocksSnapshot = {
      ...existingLocks,
      overrides: [...(existingLocks.overrides ?? [])],
      riskOverrides: [...(existingLocks.riskOverrides ?? [])],
    };

    let nextMatrix = existing.requirementsMatrixJson as unknown as BidRequirementItem[];
    let nextEvaluationParams = existing.evaluationParamsJson;
    let nextRiskAlerts = existing.riskAlertsJson;
    let nextQuestions = existing.generatedQuestionsJson;
    let nextSoceCode = existing.soceCode;
    let nextEntityName = existing.entityName;
    let nextProcedureType = existing.procedureType;
    let nextCpcCode = existing.cpcCode;
    let nextBudgetUsd = Number(existing.budgetUsd);
    let nextGoNoGoReason =
      parsed.data.goNoGoReason !== undefined ? parsed.data.goNoGoReason : existing.goNoGoReason;

    // Nivel 3 (Blindaje Rojo): bloqueo duro al marcar requisitos con CPC_MISMATCH o EXPIRED
    if (parsed.data.toggleRequirementId) {
      const target = nextMatrix.find((item) => item.id === parsed.data.toggleRequirementId);
      if (target) {
        const isHighRiskUnchecked =
          !target.checked &&
          (target.vaultStatus === 'CPC_MISMATCH' ||
            target.vaultStatus === 'EXPIRED' ||
            (target.code === 'HAB-01' && target.vaultStatus !== 'READY'));

        if (isHighRiskUnchecked) {
          const reason = (parsed.data.overrideReason ?? '').trim();
          if (!parsed.data.riskOverrideConfirmed || reason.length < 15) {
            res.status(409).json({
              error:
                'Blindaje Rojo Nivel 3: este requisito presenta riesgo descalificante (CPC no habilitado en RUP o respaldo vencido). Debes confirmar expresamente la excepción y registrar una justificación de al menos 15 caracteres.',
              code: 'RISK_OVERRIDE_REQUIRED',
              requirementId: target.id,
              requirementCode: target.code,
              vaultStatus: target.vaultStatus,
            });
            return;
          }

          const riskRecord: BidRiskOverrideRecord = {
            requirementId: target.id,
            requirementCode: target.code,
            vaultStatus: target.vaultStatus,
            reason,
            level: 'LEVEL_3_HARD_LOCK',
            actorUserId: dbUser.id,
            actorName: dbUser.fullName,
            overriddenAt: new Date().toISOString(),
          };
          nextFieldLocks.riskOverrides = [...(nextFieldLocks.riskOverrides ?? []), riskRecord];

          await recordAuditEvent({
            organizationId: existing.supplierOrgId,
            actorUserId: dbUser.id,
            actorAreaCode: 'PROVEEDOR_GERENCIA',
            action: 'SUPPLIER_BID_RISK_OVERRIDE',
            entityType: 'bid_analysis',
            entityId: String(bidId),
            details: {
              soceCode: existing.soceCode,
              requirementId: target.id,
              requirementCode: target.code,
              vaultStatus: target.vaultStatus,
              reason,
            },
          });
        }

        nextMatrix = nextMatrix.map((item) =>
          item.id === parsed.data.toggleRequirementId ? { ...item, checked: !item.checked } : item,
        );
      }
    }

    // Nivel 2 (Blindaje Dorado): modificación auditada de parámetros críticos del pliego
    if (parsed.data.overrideFields) {
      const f = parsed.data.overrideFields;
      const changes: Array<{
        field: BidFieldOverrideRecord['field'];
        previousValue: string;
        newValue: string;
      }> = [];

      if (f.soceCode && f.soceCode !== existing.soceCode) {
        changes.push({ field: 'soceCode', previousValue: existing.soceCode, newValue: f.soceCode });
        nextSoceCode = f.soceCode;
      }
      if (f.entityName && f.entityName !== existing.entityName) {
        changes.push({
          field: 'entityName',
          previousValue: existing.entityName,
          newValue: f.entityName,
        });
        nextEntityName = f.entityName;
      }
      if (f.procedureType && f.procedureType !== existing.procedureType) {
        changes.push({
          field: 'procedureType',
          previousValue: existing.procedureType,
          newValue: f.procedureType,
        });
        nextProcedureType = f.procedureType;
      }
      if (f.cpcCode && f.cpcCode !== existing.cpcCode) {
        changes.push({ field: 'cpcCode', previousValue: existing.cpcCode, newValue: f.cpcCode });
        nextCpcCode = f.cpcCode;
      }
      if (f.budgetUsd !== undefined && Math.abs(f.budgetUsd - Number(existing.budgetUsd)) > 0.009) {
        changes.push({
          field: 'budgetUsd',
          previousValue: Number(existing.budgetUsd).toFixed(2),
          newValue: f.budgetUsd.toFixed(2),
        });
        nextBudgetUsd = f.budgetUsd;
      }

      if (changes.length > 0) {
        const reason = (parsed.data.overrideReason ?? '').trim();
        if (!parsed.data.overrideConfirmed || reason.length < 10) {
          res.status(409).json({
            error:
              'Blindaje Dorado Nivel 2: los parámetros críticos del pliego (SOCE, CPC, presupuesto, procedimiento o entidad) requieren confirmación explícita y un motivo auditado de al menos 10 caracteres.',
            code: 'PLIEGO_OVERRIDE_REQUIRED',
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const newRecords: BidFieldOverrideRecord[] = changes.map((c) => ({
          ...c,
          reason,
          level: 'LEVEL_2_PLIEGO',
          actorUserId: dbUser.id,
          actorName: dbUser.fullName,
          overriddenAt: nowIso,
        }));
        nextFieldLocks.overrides = [...(nextFieldLocks.overrides ?? []), ...newRecords];

        // Recalcular matriz habilitante, retención DE 461 y cruce CPC RUP tras el override
        const vaultItems = await db
          .select()
          .from(supplierVaultItems)
          .where(eq(supplierVaultItems.supplierOrgId, existing.supplierOrgId));

        const prevCheckedByCode = new Map(nextMatrix.map((item) => [item.code, item.checked]));
        const recalculated = analyzePliegoAndTdr({
          soceCode: nextSoceCode,
          entityName: nextEntityName,
          processTitle: existing.processTitle,
          procedureType: nextProcedureType,
          cpcCode: nextCpcCode,
          budgetUsd: nextBudgetUsd,
          rawText: existing.processTitle,
          vaultItems,
        });

        nextMatrix = recalculated.requirementsMatrix.map((reqItem) => ({
          ...reqItem,
          checked:
            reqItem.vaultStatus === 'CPC_MISMATCH' || reqItem.vaultStatus === 'EXPIRED'
              ? false
              : (prevCheckedByCode.get(reqItem.code) ?? reqItem.checked),
        }));
        nextEvaluationParams =
          recalculated.evaluationParams as unknown as Array<Record<string, unknown>>;
        // Conservar alertas textuales previas del TDR y actualizar las de CPC / DE 461
        const preservedTextAlerts = (existing.riskAlertsJson as Array<Record<string, unknown>>).filter(
          (a) =>
            typeof a['code'] === 'string' &&
            !['RUP_CPC_MISMATCH', 'DE461_RETENTION_04'].includes(a['code']),
        );
        const freshStructuralAlerts = (
          recalculated.riskAlerts as unknown as Array<Record<string, unknown>>
        ).filter(
          (a) =>
            typeof a['code'] === 'string' &&
            ['RUP_CPC_MISMATCH', 'DE461_RETENTION_04'].includes(a['code']),
        );
        nextRiskAlerts = [...freshStructuralAlerts, ...preservedTextAlerts];
        nextQuestions = existing.generatedQuestionsJson;
        if (parsed.data.goNoGoReason === undefined) {
          nextGoNoGoReason = recalculated.recommendationSummary;
        }

        await recordAuditEvent({
          organizationId: existing.supplierOrgId,
          actorUserId: dbUser.id,
          actorAreaCode: 'PROVEEDOR_OFERTAS',
          action: 'SUPPLIER_BID_CRITICAL_FIELD_OVERRIDE',
          entityType: 'bid_analysis',
          entityId: String(bidId),
          details: {
            soceCode: nextSoceCode,
            reason,
            changes,
            rupCpcVerifiedAfter: recalculated.rupCpcVerified,
          },
        });
      }
    }

    const nextDecision = parsed.data.decision ?? existing.decision;
    if ((nextDecision === 'SUBMITTED' || nextDecision === 'AWARDED') && !nextFieldLocks.frozenAt) {
      nextFieldLocks.frozenAt = new Date().toISOString();
      nextFieldLocks.frozenByDecision = nextDecision;
      nextFieldLocks.frozenByUserId = dbUser.id;
    }

    const [updated] = await db
      .update(bidAnalyses)
      .set({
        soceCode: nextSoceCode,
        entityName: nextEntityName,
        procedureType: nextProcedureType,
        cpcCode: nextCpcCode,
        budgetUsd: nextBudgetUsd.toFixed(2),
        decision: nextDecision,
        goNoGoReason: nextGoNoGoReason,
        requirementsMatrixJson: nextMatrix as unknown as Array<Record<string, unknown>>,
        evaluationParamsJson: nextEvaluationParams,
        riskAlertsJson: nextRiskAlerts,
        generatedQuestionsJson: nextQuestions,
        fieldLocksJson: nextFieldLocks,
        updatedAt: new Date(),
      })
      .where(and(eq(bidAnalyses.id, bidId), eq(bidAnalyses.supplierOrgId, existing.supplierOrgId)))
      .returning();

    if (parsed.data.decision && parsed.data.decision !== existing.decision) {
      await recordAuditEvent({
        organizationId: existing.supplierOrgId,
        actorUserId: dbUser.id,
        actorAreaCode: 'PROVEEDOR_GERENCIA',
        action: 'SUPPLIER_BID_DECISION_UPDATED',
        entityType: 'bid_analysis',
        entityId: String(bidId),
        details: {
          soceCode: updated.soceCode,
          previousDecision: existing.decision,
          newDecision: updated.decision,
          frozen: Boolean(nextFieldLocks.frozenAt),
          reason: updated.goNoGoReason,
        },
      });
    }

    res.json({
      bid: {
        id: updated.id,
        supplierOrgId: updated.supplierOrgId,
        soceCode: updated.soceCode,
        entityName: updated.entityName,
        processTitle: updated.processTitle,
        procedureType: updated.procedureType,
        cpcCode: updated.cpcCode,
        budgetUsd: Number(updated.budgetUsd),
        decision: updated.decision,
        goNoGoReason: updated.goNoGoReason,
        requirementsMatrix: updated.requirementsMatrixJson,
        evaluationParams: updated.evaluationParamsJson,
        riskAlerts: updated.riskAlertsJson,
        generatedQuestions: updated.generatedQuestionsJson,
        fieldLocks: updated.fieldLocksJson ?? {},
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/supplier/bids/:bidId:', error);
    res.status(500).json({ error: 'No se pudo actualizar el análisis de oferta.' });
  }
});
supplierRouter.post(
  '/bids/:bidId/export-questions-docx',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const bidId = parsePositiveInt(req.params['bidId']);
      if (!bidId) {
        res.status(400).json({ error: 'Identificador inválido.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const [bid] = await db
        .select()
        .from(bidAnalyses)
        .where(eq(bidAnalyses.id, bidId))
        .limit(1);

      if (!bid) {
        res.status(404).json({ error: 'Análisis de pliego no encontrado.' });
        return;
      }

      const access = await assertUserCanAccessOrg(dbUser.id, bid.supplierOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso para exportar este documento.' });
        return;
      }

      const [supplierOrg] = await db
        .select({ name: organizations.name, ruc: organizations.ruc })
        .from(organizations)
        .where(eq(organizations.id, bid.supplierOrgId))
        .limit(1);

      const questions = bid.generatedQuestionsJson as Array<{
        topic?: string;
        questionText?: string;
        legalBasis?: string;
      }>;

      const lines = [
        `ENTIDAD CONTRATANTE: ${bid.entityName}`,
        `PROCESO SOCE: ${bid.soceCode}`,
        `OBJETO: ${bid.processTitle}`,
        `CPC NIVEL 9: ${bid.cpcCode} · PRESUPUESTO REFERENCIAL: USD ${Number(bid.budgetUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
        `OFERENTE: ${supplierOrg?.name ?? 'Proveedor'} (RUC: ${supplierOrg?.ruc ?? 'N/A'})`,
        `FECHA: ${new Date().toISOString().slice(0, 10)}`,
        '',
        'PREGUNTAS Y SOLICITUDES DE ACLARACIÓN PARA ETAPA SOCE',
        '',
        ...questions.flatMap((q, idx) => [
          `PREGUNTA ${idx + 1}: ${q.topic || 'Aclaración técnica/normativa'}`,
          `${q.questionText || ''}`,
          `Base normativa referencial: ${q.legalBasis || 'LOSNCP / RGLOSNCP (DE 193)'}`,
          '',
        ]),
      ];

      const docxBuffer = await buildCleanDocxBuffer({
        title: `Pliego de Preguntas y Aclaraciones — ${bid.soceCode}`,
        isoCode: 'CONTRATA360-PREGUNTAS-SOCE',
        bodyText: lines.join('\n'),
        values: { normative_version: 'LOSNCP 2025 / DE 193 / DE 461' },
      });

      const fileName = sanitizeFilename(`Preguntas_SOCE_${bid.soceCode}.docx`);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(docxBuffer);
    } catch (error: unknown) {
      console.error('Error en POST /api/supplier/bids/:bidId/export-questions-docx:', error);
      res.status(500).json({ error: 'No se pudo generar el pliego de preguntas en Word.' });
    }
  },
);

// ============================================================================
// 3. GUÍA "CERO ABANDONO" SRI / RUP / FIRMAEC / SOCE (BLOQUE 17)
// ============================================================================

const ENABLEMENT_STEP_ENUM = [
  'STEP_01_RUC_SRI',
  'STEP_02_CUMPLIMIENTO_SRI_IESS',
  'STEP_03_FIRMA_ELECTRONICA',
  'STEP_04_REGISTRO_RUP_SERCOP',
  'STEP_05_PERFIL_INTEGRIDAD',
  'STEP_06_BOVEDA_HABILITANTE',
  'STEP_07_PRIMERA_OFERTA_FIRMAEC',
] as const;

supplierRouter.get('/enablement-guide', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'Selecciona una empresa proveedora activa.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para acceder a esta organización.' });
      return;
    }

    const guide = await getSupplierEnablementGuide(orgId);
    res.json({ guide });
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/enablement-guide:', error);
    res.status(500).json({ error: 'No se pudo cargar la guía de habilitación SRI/RUP.' });
  }
});

const updateEnablementStepSchema = z.object({
  organizationId: z.number().int().positive(),
  stepCode: z.enum(ENABLEMENT_STEP_ENUM),
  completed: z.boolean().optional(),
  notes: z.string().max(600).optional(),
  targetFirstBidDate: z.string().nullable().optional(),
});

supplierRouter.put('/enablement-guide/step', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = updateEnablementStepSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos inválidos para actualizar el paso.',
      });
      return;
    }

    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para modificar esta guía.' });
      return;
    }

    const guide = await updateSupplierEnablementStep({
      organizationId: input.organizationId,
      userId: dbUser.id,
      stepCode: input.stepCode as EnablementStepCode,
      completed: input.completed,
      notes: input.notes,
      targetFirstBidDate: input.targetFirstBidDate,
    });

    res.json({ guide });
  } catch (error: unknown) {
    console.error('Error en PUT /api/supplier/enablement-guide/step:', error);
    res.status(500).json({ error: 'No se pudo actualizar el progreso de habilitación.' });
  }
});

// ============================================================================
// 4. COPILOTO PLIEGO PDF-A-OFERTA (GEMINI) + VERIFICADOR FIRMAEC (BLOQUE 17)
// ============================================================================

function serializeOfferPackage(row: typeof supplierOfferPackages.$inferSelect) {
  return {
    id: row.id,
    supplierOrgId: row.supplierOrgId,
    bidAnalysisId: row.bidAnalysisId,
    soceCode: row.soceCode,
    entityName: row.entityName,
    processTitle: row.processTitle,
    procedureType: row.procedureType,
    cpcCode: row.cpcCode,
    budgetUsd: Number(row.budgetUsd),
    sourceFileName: row.sourceFileName,
    sourceSha256Hash: row.sourceSha256Hash,
    extractionModel: row.extractionModel,
    extractedSpec: row.extractedSpecJson,
    annexDrafts: row.annexDraftsJson,
    firmaEcVerification: row.firmaEcVerificationJson ?? null,
    status: row.status as 'DRAFT' | 'ANNEXES_READY' | 'FIRMAEC_VERIFIED',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

supplierRouter.get('/offer-copilot/packages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (!orgId) {
      res.status(400).json({ error: 'Selecciona una organización activa.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, orgId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para ver los paquetes de oferta.' });
      return;
    }

    const rows = await db
      .select()
      .from(supplierOfferPackages)
      .where(eq(supplierOfferPackages.supplierOrgId, orgId))
      .orderBy(desc(supplierOfferPackages.updatedAt));

    res.json({
      geminiConfigured: isGeminiConfigured(),
      packages: rows.map(serializeOfferPackage),
    });
  } catch (error: unknown) {
    console.error('Error en GET /api/supplier/offer-copilot/packages:', error);
    res.status(500).json({ error: 'No se pudieron cargar los paquetes del copiloto de ofertas.' });
  }
});

const extractPliegoCopilotSchema = z.object({
  organizationId: z.number().int().positive(),
  bidAnalysisId: z.number().int().positive().nullable().optional(),
  fileName: z.string().trim().max(180).optional(),
  pdfBase64: z.string().max(11_500_000).optional(),
  pastedText: z.string().max(120_000).optional(),
});

supplierRouter.post('/offer-copilot/extract-pliego', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = extractPliegoCopilotSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          'Carga un Pliego en PDF (máx. 8 MB) o pega el texto del pliego.',
      });
      return;
    }

    const input = parsed.data;
    if (!input.pdfBase64 && (!input.pastedText || input.pastedText.trim().length < 30)) {
      res.status(400).json({
        error: 'Adjunta un archivo PDF del pliego SOCE o pega el texto completo del TDR/Pliego.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para usar el copiloto en esta empresa.' });
      return;
    }

    const [[org], vaultItems] = await Promise.all([
      db
        .select()
        .from(organizations)
        .where(eq(organizations.id, input.organizationId))
        .limit(1),
      db
        .select()
        .from(supplierVaultItems)
        .where(eq(supplierVaultItems.supplierOrgId, input.organizationId)),
    ]);

    if (!org) {
      res.status(404).json({ error: 'Organización proveedora no encontrada.' });
      return;
    }

    const rupEnabledCpcs = extractRupEnabledCpcs(vaultItems);
    const validVaultCategories = Array.from(
      new Set(
        vaultItems
          .filter((i) => computeVaultItemEffectiveStatus(i.status, i.expiresAt) === 'VALID')
          .map((i) => i.category),
      ),
    );

    const extraction = await extractPliegoAndGenerateOfferDrafts({
      pdfBase64: input.pdfBase64,
      pastedText: input.pastedText,
      fileName: input.fileName,
      supplierOrg: {
        name: org.name,
        ruc: org.ruc,
        sriStatus: org.sriStatus,
        sriMainActivity: org.sriMainActivity,
        sriLegalRepName: org.sriLegalRepName,
        sriAddress: org.sriMainAddress,
      },
      rupEnabledCpcs,
      validVaultCategories,
    });

    const spec = extraction.extractedSpec;
    const now = new Date();
    const [created] = await db
      .insert(supplierOfferPackages)
      .values({
        supplierOrgId: input.organizationId,
        bidAnalysisId: input.bidAnalysisId ?? null,
        soceCode: spec.soceCode || `PLIEGO-${now.getTime().toString().slice(-6)}`,
        entityName: spec.entityName || 'Entidad Contratante por confirmar',
        processTitle: spec.processTitle || input.fileName || 'Pliego analizado con Copiloto IA',
        procedureType: spec.procedureType || 'SUBASTA_INVERSA',
        cpcCode: spec.cpcCode || '',
        budgetUsd: (spec.budgetUsd ?? 0).toFixed(2),
        sourceFileName: input.fileName || null,
        sourceSha256Hash: extraction.sourceSha256Hash,
        extractionModel: extraction.extractionModel,
        extractedSpecJson: spec,
        annexDraftsJson: extraction.annexDrafts,
        firmaEcVerificationJson: null,
        status: extraction.annexDrafts.length > 0 ? 'ANNEXES_READY' : 'DRAFT',
        createdByUserId: dbUser.id,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await recordAuditEvent({
      organizationId: input.organizationId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_OFFER_COPILOT_EXTRACTED',
      entityType: 'supplier_offer_package',
      entityId: String(created.id),
      details: {
        soceCode: created.soceCode,
        cpcCode: created.cpcCode,
        annexDraftsCount: extraction.annexDrafts.length,
        alertsCount: spec.criticalAlerts.length,
        sourceSha256Hash: extraction.sourceSha256Hash,
      },
    });

    res.status(201).json({ package: serializeOfferPackage(created) });
  } catch (error: unknown) {
    console.error('Error en POST /api/supplier/offer-copilot/extract-pliego:', error);
    if (error instanceof GeminiConfigurationError) {
      res.status(503).json({ error: error.message });
      return;
    }
    const message =
      error instanceof Error
        ? error.message
        : 'No se pudo completar la extracción estructurada del pliego.';
    const statusCode = /API_KEY|PERMISSION_DENIED|403|429|RESOURCE_EXHAUSTED/i.test(message)
      ? 502
      : 400;
    res.status(statusCode).json({ error: message });
  }
});

const updateOfferPackageSchema = z.object({
  annexDrafts: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        code: z.string().trim().min(1).max(40),
        title: z.string().trim().min(2).max(200),
        mandatory: z.boolean(),
        requiresFirmaEc: z.boolean(),
        sourceReference: z.string().trim().max(200),
        content: z.string().max(40_000),
      }),
    )
    .min(1)
    .max(20),
});

supplierRouter.patch(
  '/offer-copilot/packages/:packageId',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const packageId = parsePositiveInt(req.params['packageId']);
      if (!packageId) {
        res.status(400).json({ error: 'Identificador de paquete de oferta inválido.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const parsed = updateOfferPackageSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message || 'Borradores de anexos inválidos.',
        });
        return;
      }

      const [existing] = await db
        .select()
        .from(supplierOfferPackages)
        .where(eq(supplierOfferPackages.id, packageId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Paquete de oferta no encontrado.' });
        return;
      }

      const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso para editar este paquete de oferta.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const nextDrafts: OfferAnnexDraftItem[] = parsed.data.annexDrafts.map((d) => ({
        ...d,
        updatedAt: nowIso,
      }));

      const [updated] = await db
        .update(supplierOfferPackages)
        .set({
          annexDraftsJson: nextDrafts,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(supplierOfferPackages.id, existing.id),
            eq(supplierOfferPackages.supplierOrgId, existing.supplierOrgId),
          ),
        )
        .returning();

      await recordAuditEvent({
        organizationId: existing.supplierOrgId,
        actorUserId: dbUser.id,
        actorAreaCode: 'PROVEEDOR_OFERTAS',
        action: 'SUPPLIER_OFFER_ANNEXES_UPDATED',
        entityType: 'supplier_offer_package',
        entityId: String(existing.id),
        details: { annexCount: nextDrafts.length },
      });

      res.json({ package: serializeOfferPackage(updated) });
    } catch (error: unknown) {
      console.error('Error en PATCH /api/supplier/offer-copilot/packages/:packageId:', error);
      res.status(500).json({ error: 'No se pudieron guardar los borradores de anexos.' });
    }
  },
);

supplierRouter.post(
  '/offer-copilot/packages/:packageId/export-zip',
  requireAuth,
  async (req: AuthRequest, res) => {
    try {
      const packageId = parsePositiveInt(req.params['packageId']);
      if (!packageId) {
        res.status(400).json({ error: 'Identificador de paquete inválido.' });
        return;
      }

      const identity = req.user!;
      const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

      const [existing] = await db
        .select()
        .from(supplierOfferPackages)
        .where(eq(supplierOfferPackages.id, packageId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Paquete de oferta no encontrado.' });
        return;
      }

      const access = await assertUserCanAccessOrg(dbUser.id, existing.supplierOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso para exportar este paquete.' });
        return;
      }

      const [org] = await db
        .select({ name: organizations.name, ruc: organizations.ruc })
        .from(organizations)
        .where(eq(organizations.id, existing.supplierOrgId))
        .limit(1);

      const zipBuffer = await buildOfferAnnexesZipBuffer({
        offerPackage: existing,
        supplierOrg: {
          name: org?.name ?? 'Oferente',
          ruc: org?.ruc ?? 'N/A',
        },
      });

      const downloadName = sanitizeFilename(`Borradores_Anexos_${existing.soceCode}.zip`);

      await recordAuditEvent({
        organizationId: existing.supplierOrgId,
        actorUserId: dbUser.id,
        actorAreaCode: 'PROVEEDOR_OFERTAS',
        action: 'SUPPLIER_OFFER_ANNEXES_EXPORTED_ZIP',
        entityType: 'supplier_offer_package',
        entityId: String(existing.id),
        details: { fileName: downloadName, byteLength: zipBuffer.byteLength },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Length', String(zipBuffer.byteLength));
      res.send(zipBuffer);
    } catch (error: unknown) {
      console.error('Error en POST /api/supplier/offer-copilot/packages/:packageId/export-zip:', error);
      res.status(500).json({ error: 'No se pudo generar el archivo .zip de anexos.' });
    }
  },
);

const verifyFirmaEcSchema = z.object({
  organizationId: z.number().int().positive(),
  packageId: z.number().int().positive().nullable().optional(),
  fileName: z.string().trim().min(3).max(200),
  fileBase64: z.string().min(20).max(21_000_000),
});

supplierRouter.post('/offer-copilot/verify-firmaec', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const parsed = verifyFirmaEcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error:
          parsed.error.issues[0]?.message ||
          `Carga un archivo .pdf o .zip firmado (máx. ${Math.round(MAX_FIRMAEC_UPLOAD_BYTES / (1024 * 1024))} MB).`,
      });
      return;
    }

    const input = parsed.data;
    const access = await assertUserCanAccessOrg(dbUser.id, input.organizationId);
    if (!access.allowed) {
      res.status(403).json({ error: 'No tienes permiso para verificar firmas en esta empresa.' });
      return;
    }

    const report = await verifyFirmaEcUpload({
      fileName: input.fileName,
      fileBase64: input.fileBase64,
    });

    let updatedPackage: ReturnType<typeof serializeOfferPackage> | null = null;
    if (input.packageId) {
      const [existingPkg] = await db
        .select()
        .from(supplierOfferPackages)
        .where(
          and(
            eq(supplierOfferPackages.id, input.packageId),
            eq(supplierOfferPackages.supplierOrgId, input.organizationId),
          ),
        )
        .limit(1);

      if (existingPkg) {
        const nextStatus =
          report.verdict === 'READY_FOR_SOCE' || report.verdict === 'WARNINGS'
            ? 'FIRMAEC_VERIFIED'
            : existingPkg.status;

        const [saved] = await db
          .update(supplierOfferPackages)
          .set({
            firmaEcVerificationJson: report,
            status: nextStatus,
            updatedAt: new Date(),
          })
          .where(eq(supplierOfferPackages.id, existingPkg.id))
          .returning();
        updatedPackage = serializeOfferPackage(saved);
      }
    }

    await recordAuditEvent({
      organizationId: input.organizationId,
      actorUserId: dbUser.id,
      actorAreaCode: 'PROVEEDOR_OFERTAS',
      action: 'SUPPLIER_FIRMAEC_PACKAGE_VERIFIED',
      entityType: input.packageId ? 'supplier_offer_package' : 'firmaec_upload',
      entityId: String(input.packageId ?? input.organizationId),
      details: {
        fileName: report.packageFileName,
        packageType: report.packageType,
        verdict: report.verdict,
        signedPdfCount: report.signedPdfCount,
        unsignedPdfCount: report.unsignedPdfCount,
        packageSha256: report.packageSha256,
      },
    });

    res.json({
      report,
      package: updatedPackage,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/supplier/offer-copilot/verify-firmaec:', error);
    const message =
      error instanceof Error
        ? error.message
        : 'No se pudo verificar la firma electrónica del archivo.';
    res.status(400).json({ error: message });
  }
});