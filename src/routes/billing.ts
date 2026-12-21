import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { ensureCatalogSeeded } from '../db/bootstrap-data.ts';
import {
  b2gBillingOrders,
  billingWebhookEvents,
  commercialContinuityStates,
  creditLedgerEntries,
  organizations,
  plans,
  subscriptions,
  users,
} from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { assertUserCanAccessOrg, recordAuditEvent } from '../services/entitlements.ts';
import {
  createB2gProforma,
  ECUADOR_IVA_RATE_PCT,
  grantCreditsAtomic,
  issueB2gSriInvoiceAndPayment,
  processB2cWebhookEvent,
  reconcileCommercialContinuityForOrg,
  registerB2gPurchaseOrderAndActivate,
  restorePortablePersonalPlan,
  signBillingWebhookPayload,
  verifyBillingWebhookSignature,
} from '../services/billing-continuity.ts';
import type { BillingOverviewResponse } from '../types/billing.ts';

export const billingRouter = Router();

interface RawBodyRequest extends Request {
  rawBody?: string;
}

const b2cWebhookBodySchema = z.object({
  eventId: z.string().trim().min(4).max(120),
  eventType: z.enum([
    'payment.succeeded',
    'subscription.renewed',
    'credits.topup.succeeded',
    'payment.failed',
    'subscription.cancelled',
  ]),
  subscriptionId: z.number().int().positive().optional(),
  organizationId: z.number().int().positive().nullable().optional(),
  userId: z.number().int().positive().nullable().optional(),
  amountUsd: z.number().min(0).max(1_000_000).optional(),
  creditsToGrant: z.number().int().min(1).max(5000).optional(),
  currency: z.string().trim().length(3).optional(),
});

// ============================================================================
// 1. WEBHOOKS B2C (SIMULADOR AUTENTICADO ANTES DEL RECEPTOR SERVER-TO-SERVER)
// ============================================================================

const simulateWebhookSchema = z.object({
  provider: z.enum(['STRIPE', 'PAYPHONE', 'KUSHKI', 'PLACETOPAY']),
  eventType: z.enum([
    'payment.succeeded',
    'subscription.renewed',
    'credits.topup.succeeded',
    'payment.failed',
    'subscription.cancelled',
  ]),
  subscriptionId: z.number().int().positive(),
  amountUsd: z.number().min(0).max(100_000).default(29),
  creditsToGrant: z.number().int().min(1).max(1000).optional(),
});

billingRouter.post('/webhooks/simulate', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (process.env['NODE_ENV'] === 'production') {
      res.status(403).json({
        error: 'La simulación de eventos webhook solo está habilitada en entornos no productivos.',
      });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = simulateWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Parámetros de evento webhook inválidos.' });
      return;
    }

    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, parsed.data.subscriptionId))
      .limit(1);

    if (!sub) {
      res.status(404).json({ error: 'Suscripción objetivo no encontrada.' });
      return;
    }

    if (sub.ownerType === 'USER' && sub.ownerUserId !== dbUser.id) {
      res.status(403).json({ error: 'No tienes permiso sobre esta suscripción.' });
      return;
    }

    if (sub.ownerType === 'ORGANIZATION' && sub.ownerOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, sub.ownerOrgId);
      if (!access.allowed || !access.isOrgAdmin) {
        res.status(403).json({
          error: 'Solo un administrador de la organización puede ejecutar pruebas de webhook.',
        });
        return;
      }
    }

    const eventPayload = {
      eventId: `evt_${parsed.data.provider.toLowerCase()}_${crypto.randomBytes(6).toString('hex')}`,
      eventType: parsed.data.eventType,
      subscriptionId: sub.id,
      organizationId: sub.ownerOrgId,
      userId: sub.ownerUserId ?? dbUser.id,
      amountUsd: parsed.data.amountUsd,
      creditsToGrant: parsed.data.creditsToGrant,
      currency: 'USD',
    };

    const rawPayload = JSON.stringify(eventPayload);
    const signingKey =
      process.env['BILLING_WEBHOOK_SECRET']?.trim() ||
      crypto
        .createHash('sha256')
        .update(`dev-webhook-key:${process.env['SESSION_SECRET'] || 'local'}`)
        .digest('hex');
    const signature = signBillingWebhookPayload(rawPayload, signingKey);
    const verified = verifyBillingWebhookSignature(rawPayload, signature, signingKey);

    const result = await processB2cWebhookEvent({
      provider: parsed.data.provider,
      rawPayload,
      payload: eventPayload,
      signatureVerified: verified,
      actorUserId: dbUser.id,
    });

    res.status(201).json({
      simulated: true,
      provider: parsed.data.provider,
      eventId: eventPayload.eventId,
      signatureVerified: verified,
      ...result,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/billing/webhooks/simulate:', error);
    res.status(500).json({ error: 'No se pudo procesar el evento webhook de prueba.' });
  }
});

// Receptor server-to-server B2C (sin sesión, firma obligatoria HMAC-SHA256)
billingRouter.post('/webhooks/:provider', async (req: RawBodyRequest, res) => {
  try {
    const provider = String(req.params['provider'] || '').trim().toUpperCase();
    if (!['STRIPE', 'PAYPHONE', 'KUSHKI', 'PLACETOPAY'].includes(provider)) {
      res.status(400).json({ error: 'Pasarela de webhook no soportada.' });
      return;
    }

    const secret = process.env['BILLING_WEBHOOK_SECRET']?.trim();
    if (!secret) {
      res.status(503).json({
        error:
          'BILLING_WEBHOOK_SECRET no está configurado en el servidor. Configura el secreto HMAC antes de recibir webhooks.',
      });
      return;
    }

    const signatureHeader =
      (req.headers['x-billing-signature'] as string | undefined) ||
      (req.headers['x-webhook-signature'] as string | undefined) ||
      (req.headers['stripe-signature'] as string | undefined);

    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    const isValidSig = verifyBillingWebhookSignature(rawBody, signatureHeader, secret);
    if (!isValidSig) {
      res.status(401).json({
        error: 'Firma HMAC-SHA256 inválida o ausente en la solicitud de webhook.',
      });
      return;
    }

    const parsed = b2cWebhookBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Estructura de evento webhook inválida.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const result = await processB2cWebhookEvent({
      provider,
      rawPayload: rawBody,
      payload: parsed.data,
      signatureVerified: true,
      actorUserId: null,
    });

    res.status(200).json({
      received: true,
      provider,
      ...result,
    });
  } catch (error: unknown) {
    console.error('Error en POST /api/billing/webhooks/:provider:', error);
    res.status(500).json({ error: 'Error procesando evento de webhook de facturación.' });
  }
});

// ============================================================================
// 2. ENDPOINTS AUTENTICADOS (LEDGER, CONTINUIDAD COMERCIAL, B2G Y SIMULADOR B2C)
// ============================================================================

billingRouter.use(requireAuth);

// GET /api/billing/overview?orgId=...
billingRouter.get('/overview', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);

    const orgIdRaw = req.query['orgId'] ? Number(req.query['orgId']) : null;
    const requestedOrgId = orgIdRaw && Number.isInteger(orgIdRaw) && orgIdRaw > 0 ? orgIdRaw : null;

    let activeOrgId: number | null = null;
    let activeOrgName: string | null = null;
    let activeOrgType: 'ENTITY' | 'SUPPLIER' | 'CONSULTANT' | null = null;
    let isOrgAdmin = false;

    if (requestedOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, requestedOrgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes acceso a la facturación de esta organización.' });
        return;
      }
      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, requestedOrgId))
        .limit(1);
      if (org) {
        activeOrgId = org.id;
        activeOrgName = org.name;
        activeOrgType = org.type;
        isOrgAdmin = access.isOrgAdmin;
      }
    }

    // 1. Suscripciones relevantes (personales del usuario + organizacionales si hay org activa)
    const subRows = await db
      .select({
        id: subscriptions.id,
        ownerType: subscriptions.ownerType,
        ownerOrgId: subscriptions.ownerOrgId,
        planId: plans.id,
        planCode: plans.code,
        planName: plans.name,
        audience: plans.audience,
        billingCycle: plans.billingCycle,
        priceUsd: plans.priceUsd,
        status: subscriptions.status,
        creditBalance: subscriptions.creditBalance,
        currentPeriodStart: subscriptions.currentPeriodStart,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(
        activeOrgId
          ? or(eq(subscriptions.ownerUserId, dbUser.id), eq(subscriptions.ownerOrgId, activeOrgId))
          : eq(subscriptions.ownerUserId, dbUser.id),
      )
      .orderBy(desc(subscriptions.createdAt))
      .limit(20);

    const totalCreditBalance = subRows
      .filter((s) => s.status === 'ACTIVE' || s.status === 'TRIAL')
      .reduce((acc, s) => acc + s.creditBalance, 0);

    // 2. Ledger de créditos reciente
    const subIds = subRows.map((s) => s.id);
    const ledgerRows =
      subIds.length > 0
        ? await db
            .select()
            .from(creditLedgerEntries)
            .where(inArray(creditLedgerEntries.subscriptionId, subIds))
            .orderBy(desc(creditLedgerEntries.createdAt))
            .limit(40)
        : [];

    // 3. Continuidad Comercial (personal + entidad cubierta)
    const personalContRows = await db
      .select({
        state: commercialContinuityStates,
        userFullName: users.fullName,
        userEmail: users.email,
        orgName: organizations.name,
      })
      .from(commercialContinuityStates)
      .innerJoin(users, eq(commercialContinuityStates.userId, users.id))
      .leftJoin(
        organizations,
        eq(commercialContinuityStates.coveringOrganizationId, organizations.id),
      )
      .where(eq(commercialContinuityStates.userId, dbUser.id))
      .orderBy(desc(commercialContinuityStates.lastTransitionAt))
      .limit(10);

    const entityContRows =
      activeOrgId && activeOrgType === 'ENTITY'
        ? await db
            .select({
              state: commercialContinuityStates,
              userFullName: users.fullName,
              userEmail: users.email,
              orgName: organizations.name,
            })
            .from(commercialContinuityStates)
            .innerJoin(users, eq(commercialContinuityStates.userId, users.id))
            .leftJoin(
              organizations,
              eq(commercialContinuityStates.coveringOrganizationId, organizations.id),
            )
            .where(eq(commercialContinuityStates.coveringOrganizationId, activeOrgId))
            .orderBy(desc(commercialContinuityStates.lastTransitionAt))
            .limit(50)
        : [];

    const mapContinuity = (row: (typeof personalContRows)[number]) => ({
      id: row.state.id,
      userId: row.state.userId,
      userFullName: row.userFullName || row.userEmail,
      userEmail: row.userEmail,
      personalSubscriptionId: row.state.personalSubscriptionId,
      coveringOrganizationId: row.state.coveringOrganizationId,
      coveringOrganizationName: row.orgName ?? null,
      coveringSubscriptionId: row.state.coveringSubscriptionId,
      status: row.state.status,
      zeroDoubleChargeActive: row.state.zeroDoubleChargeActive,
      preservedRemainingDays: row.state.preservedRemainingDays,
      expansionFloorSeats: row.state.expansionFloorSeats,
      expansionFloorUsd: Number(row.state.expansionFloorUsd),
      creditOffsetUsd: Number(row.state.creditOffsetUsd),
      continuityNote: row.state.continuityNote,
      lastTransitionAt: row.state.lastTransitionAt.toISOString(),
    });

    const entityCoveredMembers = entityContRows.map(mapContinuity);
    const activeZeroDouble = entityCoveredMembers.filter((c) => c.zeroDoubleChargeActive);
    const totalCreditOffsetUsd = Number(
      activeZeroDouble.reduce((acc, c) => acc + c.creditOffsetUsd, 0).toFixed(2),
    );
    const expansionFloorSeats = entityCoveredMembers.reduce(
      (max, c) => Math.max(max, c.expansionFloorSeats),
      0,
    );
    const expansionFloorUsd = entityCoveredMembers.reduce(
      (max, c) => Math.max(max, c.expansionFloorUsd),
      0,
    );

    // 4. Órdenes B2G (Proformas, OC y Facturas SRI)
    const b2gRows =
      activeOrgId && activeOrgType === 'ENTITY'
        ? await db
            .select({
              order: b2gBillingOrders,
              orgName: organizations.name,
              orgRuc: organizations.ruc,
              planCode: plans.code,
              planName: plans.name,
            })
            .from(b2gBillingOrders)
            .innerJoin(organizations, eq(b2gBillingOrders.organizationId, organizations.id))
            .innerJoin(plans, eq(b2gBillingOrders.planId, plans.id))
            .where(eq(b2gBillingOrders.organizationId, activeOrgId))
            .orderBy(desc(b2gBillingOrders.createdAt))
            .limit(20)
        : [];

    // 5. Webhooks B2C recientes
    const webhookRows = await db
      .select()
      .from(billingWebhookEvents)
      .where(
        activeOrgId
          ? or(
              eq(billingWebhookEvents.organizationId, activeOrgId),
              eq(billingWebhookEvents.userId, dbUser.id),
            )
          : eq(billingWebhookEvents.userId, dbUser.id),
      )
      .orderBy(desc(billingWebhookEvents.processedAt))
      .limit(25);

    const payload: BillingOverviewResponse = {
      activeOrgId,
      activeOrgName,
      activeOrgType,
      isOrgAdmin,
      totalCreditBalance,
      subscriptions: subRows.map((s) => ({
        id: s.id,
        ownerType: s.ownerType,
        ownerOrgId: s.ownerOrgId,
        planId: s.planId,
        planCode: s.planCode,
        planName: s.planName,
        audience: s.audience,
        billingCycle: s.billingCycle,
        priceUsd: Number(s.priceUsd),
        status: s.status,
        creditBalance: s.creditBalance,
        currentPeriodStart: s.currentPeriodStart.toISOString(),
        currentPeriodEnd: s.currentPeriodEnd ? s.currentPeriodEnd.toISOString() : null,
      })),
      ledgerEntries: ledgerRows.map((e) => ({
        id: e.id,
        subscriptionId: e.subscriptionId,
        organizationId: e.organizationId,
        userId: e.userId,
        txType: e.txType,
        deltaCredits: e.deltaCredits,
        balanceAfter: e.balanceAfter,
        referenceType: e.referenceType,
        referenceId: e.referenceId,
        idempotencyKey: e.idempotencyKey,
        description: e.description,
        metadataJson: e.metadataJson,
        createdAt: e.createdAt.toISOString(),
      })),
      continuity: {
        personalStates: personalContRows.map(mapContinuity),
        entityCoveredMembers,
        zeroDoubleChargeMembersCount: activeZeroDouble.length,
        totalCreditOffsetUsd,
        expansionFloorSeats,
        expansionFloorUsd,
      },
      b2gOrders: b2gRows.map((r) => ({
        id: r.order.id,
        organizationId: r.order.organizationId,
        organizationName: r.orgName,
        organizationRuc: r.orgRuc,
        planId: r.order.planId,
        planCode: r.planCode,
        planName: r.planName,
        proformaNumber: r.order.proformaNumber,
        fiscalYear: r.order.fiscalYear,
        seatCount: r.order.seatCount,
        unitPriceUsd: Number(r.order.unitPriceUsd),
        subtotalUsd: Number(r.order.subtotalUsd),
        continuityDiscountUsd: Number(r.order.continuityDiscountUsd),
        ivaRatePct: Number(r.order.ivaRatePct),
        ivaAmountUsd: Number(r.order.ivaAmountUsd),
        totalUsd: Number(r.order.totalUsd),
        expansionFloorProtected: r.order.expansionFloorProtected,
        cpcSuggested: r.order.cpcSuggested,
        procurementChannel: r.order.procurementChannel,
        status: r.order.status,
        purchaseOrderNumber: r.order.purchaseOrderNumber,
        budgetCertNumber: r.order.budgetCertNumber,
        soceProcessCode: r.order.soceProcessCode,
        activatedSubscriptionId: r.order.activatedSubscriptionId,
        sriInvoiceSequential: r.order.sriInvoiceSequential,
        sriAccessKey49: r.order.sriAccessKey49,
        sriAuthorizedAt: r.order.sriAuthorizedAt ? r.order.sriAuthorizedAt.toISOString() : null,
        bceCurReference: r.order.bceCurReference,
        paidAt: r.order.paidAt ? r.order.paidAt.toISOString() : null,
        validUntil: r.order.validUntil.toISOString(),
        proformaSha256: r.order.proformaSha256,
        notes: r.order.notes,
        createdAt: r.order.createdAt.toISOString(),
      })),
      webhookEvents: webhookRows.map((w) => ({
        id: w.id,
        provider: w.provider,
        externalEventId: w.externalEventId,
        eventType: w.eventType,
        signatureVerified: w.signatureVerified,
        payloadHash: w.payloadHash,
        status: w.status,
        subscriptionId: w.subscriptionId,
        organizationId: w.organizationId,
        amountUsd: Number(w.amountUsd),
        currency: w.currency,
        errorMessage: w.errorMessage,
        processedAt: w.processedAt.toISOString(),
      })),
      webhookEndpointPath: '/api/billing/webhooks/:provider',
      webhookSecretConfigured: Boolean(process.env['BILLING_WEBHOOK_SECRET']?.trim()),
      ivaRateEcuadorPct: ECUADOR_IVA_RATE_PCT,
    };

    res.json(payload);
  } catch (error: unknown) {
    console.error('Error en GET /api/billing/overview:', error);
    res.status(500).json({ error: 'No se pudo cargar el estado de facturación y créditos.' });
  }
});

// POST /api/billing/credits/topup
const topupSchema = z.object({
  subscriptionId: z.number().int().positive(),
  packCredits: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]),
  idempotencyKey: z.string().trim().min(6).max(120).optional(),
});

billingRouter.post('/credits/topup', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = topupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Selecciona un paquete válido (10, 25, 50 o 100 créditos).' });
      return;
    }

    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, parsed.data.subscriptionId))
      .limit(1);

    if (!sub || (sub.status !== 'ACTIVE' && sub.status !== 'TRIAL')) {
      res.status(404).json({ error: 'Suscripción activa no encontrada para acreditar créditos.' });
      return;
    }

    if (sub.ownerType === 'USER' && sub.ownerUserId !== dbUser.id) {
      res.status(403).json({ error: 'No tienes permiso sobre esta suscripción personal.' });
      return;
    }

    if (sub.ownerType === 'ORGANIZATION' && sub.ownerOrgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, sub.ownerOrgId);
      if (!access.allowed || !access.isOrgAdmin) {
        res.status(403).json({
          error: 'Solo un administrador de la organización puede recargar créditos organizacionales.',
        });
        return;
      }
    }

    const idempotencyKey =
      parsed.data.idempotencyKey || `topup:${sub.id}:${crypto.randomUUID()}`;

    const result = await grantCreditsAtomic({
      subscriptionId: sub.id,
      organizationId: sub.ownerOrgId,
      userId: sub.ownerUserId ?? dbUser.id,
      amount: parsed.data.packCredits,
      txType: 'GRANT_TOPUP',
      referenceType: 'TOPUP',
      referenceId: `PACK-${parsed.data.packCredits}`,
      idempotencyKey,
      description: `Recarga directa de paquete de ${parsed.data.packCredits} créditos de análisis`,
      metadata: { packCredits: parsed.data.packCredits },
      actorUserId: dbUser.id,
    });

    await recordAuditEvent({
      organizationId: sub.ownerOrgId,
      actorUserId: dbUser.id,
      action: 'CREDITS_TOPUP_GRANTED',
      entityType: 'credit_ledger_entries',
      entityId: String(result.entryId),
      details: {
        subscriptionId: sub.id,
        packCredits: parsed.data.packCredits,
        balanceAfter: result.balanceAfter,
        idempotentReplay: result.idempotentReplay,
      },
    });

    res.status(201).json(result);
  } catch (error: unknown) {
    console.error('Error en POST /api/billing/credits/topup:', error);
    res.status(500).json({ error: 'No se pudo procesar la recarga de créditos.' });
  }
});

// POST /api/billing/continuity/reconcile (Cero Doble Cobro + Expansion Floor para Entidad)
const reconcileSchema = z.object({
  organizationId: z.number().int().positive(),
});

billingRouter.post('/continuity/reconcile', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = reconcileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Organización inválida.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, parsed.data.organizationId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un administrador de la entidad puede conciliar la continuidad comercial.',
      });
      return;
    }

    const [activeOrgSub] = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.ownerOrgId, parsed.data.organizationId),
          inArray(subscriptions.status, ['ACTIVE', 'TRIAL']),
        ),
      )
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);

    if (!activeOrgSub) {
      res.status(409).json({
        error:
          'La entidad aún no tiene una licencia institucional activa. Activa el plan Institucional o registra una Orden de Compra B2G primero.',
      });
      return;
    }

    const result = await reconcileCommercialContinuityForOrg({
      organizationId: parsed.data.organizationId,
      coveringSubscriptionId: activeOrgSub.id,
      actorUserId: dbUser.id,
    });

    res.json({ ok: true, ...result });
  } catch (error: unknown) {
    console.error('Error en POST /api/billing/continuity/reconcile:', error);
    res.status(500).json({ error: 'No se pudo conciliar la continuidad comercial.' });
  }
});

// POST /api/billing/continuity/portability/resume (Personal Pro Portable)
const resumePortableSchema = z.object({
  reason: z.string().trim().min(5).max(300).default('Reanudación voluntaria de Personal Pro Portable'),
});

billingRouter.post('/continuity/portability/resume', async (req: AuthRequest, res) => {
  try {
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = resumePortableSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Motivo de reanudación inválido.' });
      return;
    }

    const result = await restorePortablePersonalPlan({
      userId: dbUser.id,
      actorUserId: dbUser.id,
      reason: parsed.data.reason,
    });

    if (result.restoredCount === 0) {
      res.status(404).json({
        error: 'No tienes ningún plan personal pausado bajo cobertura institucional para reanudar.',
      });
      return;
    }

    res.json({ ok: true, ...result });
  } catch (error: unknown) {
    console.error('Error en POST /api/billing/continuity/portability/resume:', error);
    res.status(500).json({ error: 'No se pudo reanudar tu plan Personal Pro Portable.' });
  }
});

// POST /api/billing/b2g/proformas
const createProformaSchema = z.object({
  organizationId: z.number().int().positive(),
  planCode: z.string().trim().min(2).max(80).default('INSTITUCIONAL_MULTIAREA'),
  seatCount: z.number().int().min(5).max(2000).default(25),
  fiscalYear: z.number().int().min(2025).max(2032).default(new Date().getFullYear()),
  notes: z.string().trim().max(600).optional(),
});

billingRouter.post('/b2g/proformas', async (req: AuthRequest, res) => {
  try {
    await ensureCatalogSeeded();
    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = createProformaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Verifica los datos de la proforma institucional.' });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, parsed.data.organizationId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un administrador de la Entidad Pública puede emitir proformas institucionales.',
      });
      return;
    }

    const order = await createB2gProforma({
      organizationId: parsed.data.organizationId,
      planCode: parsed.data.planCode,
      seatCount: parsed.data.seatCount,
      fiscalYear: parsed.data.fiscalYear,
      notes: parsed.data.notes,
      actorUserId: dbUser.id,
    });

    res.status(201).json({ order });
  } catch (error: unknown) {
    console.error('Error en POST /api/billing/b2g/proformas:', error);
    const msg = error instanceof Error ? error.message : 'No se pudo generar la proforma B2G.';
    res.status(400).json({ error: msg });
  }
});

// PATCH /api/billing/b2g/orders/:orderId/purchase-order
const registerOcSchema = z.object({
  organizationId: z.number().int().positive(),
  purchaseOrderNumber: z.string().trim().min(3).max(80),
  budgetCertNumber: z.string().trim().min(3).max(80),
  soceProcessCode: z.string().trim().max(80).nullable().optional(),
});

billingRouter.patch('/b2g/orders/:orderId/purchase-order', async (req: AuthRequest, res) => {
  try {
    const orderId = Number(req.params['orderId']);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      res.status(400).json({ error: 'Identificador de proforma inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = registerOcSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Ingresa el número de Orden de Compra y Certificación Presupuestaria.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, parsed.data.organizationId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un administrador de la entidad puede registrar la Orden de Compra y activar la licencia.',
      });
      return;
    }

    const result = await registerB2gPurchaseOrderAndActivate({
      orderId,
      organizationId: parsed.data.organizationId,
      purchaseOrderNumber: parsed.data.purchaseOrderNumber,
      budgetCertNumber: parsed.data.budgetCertNumber,
      soceProcessCode: parsed.data.soceProcessCode,
      actorUserId: dbUser.id,
    });

    res.json(result);
  } catch (error: unknown) {
    console.error('Error en PATCH /api/billing/b2g/orders/:orderId/purchase-order:', error);
    const msg = error instanceof Error ? error.message : 'No se pudo registrar la Orden de Compra.';
    res.status(400).json({ error: msg });
  }
});

// PATCH /api/billing/b2g/orders/:orderId/sri-invoice
const sriInvoiceSchema = z.object({
  organizationId: z.number().int().positive(),
  sriInvoiceSequential: z
    .string()
    .trim()
    .regex(/^\d{3}-\d{3}-\d{9}$/, 'El secuencial SRI debe tener formato 001-001-000000001.')
    .optional(),
  sriAccessKey49: z
    .string()
    .trim()
    .regex(/^\d{49}$/, 'La Clave de Acceso del SRI debe tener exactamente 49 dígitos.')
    .optional(),
  bceCurReference: z.string().trim().max(80).nullable().optional(),
  markAsPaid: z.boolean().optional(),
});

billingRouter.patch('/b2g/orders/:orderId/sri-invoice', async (req: AuthRequest, res) => {
  try {
    const orderId = Number(req.params['orderId']);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      res.status(400).json({ error: 'Identificador de orden B2G inválido.' });
      return;
    }

    const dbUser = await getOrCreateUser(req.user!.uid, req.user!.email, req.user!.name);
    const parsed = sriInvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Datos de factura electrónica SRI inválidos.',
      });
      return;
    }

    const access = await assertUserCanAccessOrg(dbUser.id, parsed.data.organizationId);
    if (!access.allowed || !access.isOrgAdmin) {
      res.status(403).json({
        error: 'Solo un administrador de la entidad puede registrar facturación SRI o pago CUR.',
      });
      return;
    }

    const order = await issueB2gSriInvoiceAndPayment({
      orderId,
      organizationId: parsed.data.organizationId,
      sriInvoiceSequential: parsed.data.sriInvoiceSequential,
      sriAccessKey49: parsed.data.sriAccessKey49,
      bceCurReference: parsed.data.bceCurReference,
      markAsPaid: parsed.data.markAsPaid,
      actorUserId: dbUser.id,
    });

    res.json({ order });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/billing/b2g/orders/:orderId/sri-invoice:', error);
    const msg =
      error instanceof Error ? error.message : 'No se pudo emitir la factura electrónica SRI.';
    res.status(400).json({ error: msg });
  }
});