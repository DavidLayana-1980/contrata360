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
import { syncVaultToOnboarding } from '../services/vault-onboarding-sync.ts';

export const supplierRouter = Router();

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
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

    const items = await db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.supplierOrgId, orgId))
      .orderBy(desc(supplierVaultItems.updatedAt));

    const enriched = items.map((item) => {
      const effectiveStatus = computeVaultItemEffectiveStatus(item.status, item.expiresAt);
      return {
        id: item.id,
        supplierOrgId: item.supplierOrgId,
        category: item.category,
        title: item.title,
        fileName: item.fileName,
        sha256Hash: item.sha256Hash,
        issuedAt: item.issuedAt ? item.issuedAt.toISOString() : null,
        expiresAt: item.expiresAt ? item.expiresAt.toISOString() : null,
        status: effectiveStatus,
        metadataJson: item.metadataJson,
        updatedAt: item.updatedAt.toISOString(),
      };
    });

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
  title: z.string().trim().min(3).max(180),
  fileName: z.string().trim().max(180).nullable().optional(),
  fileBase64: z.string().max(4_800_000).optional(),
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

    if (input.fileBase64) {
      const buffer = Buffer.from(input.fileBase64, 'base64');
      if (buffer.byteLength > MAX_DOCX_UPLOAD_BYTES) {
        res.status(400).json({ error: 'El archivo adjunto excede el máximo permitido de 3 MB.' });
        return;
      }
      const safeName = sanitizeFilename(input.fileName || `${input.category.toLowerCase()}.bin`);
      const key = `vault/org-${input.organizationId}/${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${safeName}`;
      const stored = await storageAdapter.putObject(key, buffer);
      storageKey = stored.storageKey;
      sha256Hash = stored.sha256Hash;
    }

    const issuedDate = input.issuedAt ? new Date(input.issuedAt) : null;
    const expiresDate = input.expiresAt ? new Date(input.expiresAt) : null;
    const effectiveStatus = computeVaultItemEffectiveStatus(input.status ?? 'VALID', expiresDate);

    const cleanedCpcs = (input.rupEnabledCpcs ?? [])
      .map((c) => c.replace(/\D/g, ''))
      .filter((c) => c.length >= 5 && c.length <= 9);

    const metadataJson: Record<string, unknown> = {
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.category === 'RUP' ? { rupEnabledCpcs: Array.from(new Set(cleanedCpcs)) } : {}),
    };

    const [created] = await db
      .insert(supplierVaultItems)
      .values({
        supplierOrgId: input.organizationId,
        category: input.category,
        title: input.title,
        fileName: input.fileName || null,
        storageKey,
        sha256Hash,
        issuedAt: issuedDate && !Number.isNaN(issuedDate.getTime()) ? issuedDate : null,
        expiresAt: expiresDate && !Number.isNaN(expiresDate.getTime()) ? expiresDate : null,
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
        title: created.title,
        status: created.status,
        rupCpcsCount: cleanedCpcs.length,
        syncedRequirementCodes: syncResult.syncedRequirementCodes,
      },
    });

    res.status(201).json({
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
    };

    const [created] = await db
      .insert(supplierVaultItems)
      .values({
        supplierOrgId: input.organizationId,
        category: 'RUP',
        title: `Certificado RUP SERCOP (${extracted.rupStatus})${extracted.rupNumber ? ` · ${extracted.rupNumber}` : ''}`,
        fileName: input.fileName || (input.pdfBase64 ? `Certificado_RUP_${org.ruc}.pdf` : null),
        storageKey,
        sha256Hash,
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