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
  supplierVaultItems,
  supplierVaultItemVersions,
  type BidFieldLocksSnapshot,
  type BidFieldOverrideRecord,
  type BidRiskOverrideRecord,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { storageAdapter } from '../lib/storage-adapter.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  assertUserCanAccessOrg,
  evaluateEntitlementGuard,
  recordAuditEvent,
} from '../services/entitlements.ts';
import { consumeCreditsAtomic } from '../services/billing-continuity.ts';
import {
  evaluateAndDispatchVaultAlerts,
  getSupplierNotificationPreferences,
  normalizeEcuadorWhatsAppPhone,
  upsertSupplierNotificationPreferences,
} from '../services/expiration-alerts.ts';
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