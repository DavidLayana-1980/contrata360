import crypto from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  b2gBillingOrders,
  billingWebhookEvents,
  commercialContinuityStates,
  creditLedgerEntries,
  entitlements,
  organizationMemberships,
  organizations,
  plans,
  subscriptions,
  users,
} from '../db/schema.ts';
import { recordAuditEvent } from './entitlements.ts';
import type { CreditLedgerTxType } from '../types/billing.ts';

export const ECUADOR_IVA_RATE_PCT = 15;
export const INFIMA_CUANTIA_THRESHOLD_USD = 10_000;

export function roundUsd(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// 1. VERIFICACIÓN HMAC-SHA256 DE WEBHOOKS B2C (TIMING-SAFE)
// ============================================================================

export function signBillingWebhookPayload(rawPayload: string, secret: string): string {
  const digest = crypto.createHmac('sha256', secret).update(rawPayload, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

export function verifyBillingWebhookSignature(
  rawPayload: string,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const cleaned = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(rawPayload, 'utf8').digest('hex');
  const providedBuf = Buffer.from(cleaned.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) return false;

  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

// ============================================================================
// 2. LEDGER ATÓMICO DE CRÉDITOS (ACID + IDEMPOTENCIA)
// ============================================================================

export async function grantCreditsAtomic(params: {
  subscriptionId: number;
  organizationId: number | null;
  userId: number | null;
  amount: number;
  txType: CreditLedgerTxType;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  description: string;
  metadata?: Record<string, unknown>;
  actorUserId: number | null;
}): Promise<{
  ok: true;
  idempotentReplay: boolean;
  balanceAfter: number;
  entryId: number;
}> {
  if (!Number.isInteger(params.amount) || params.amount <= 0) {
    throw new Error('La cantidad de créditos a abonar debe ser un entero positivo.');
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(creditLedgerEntries)
      .where(eq(creditLedgerEntries.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing) {
      return {
        ok: true as const,
        idempotentReplay: true,
        balanceAfter: existing.balanceAfter,
        entryId: existing.id,
      };
    }

    const [updatedSub] = await tx
      .update(subscriptions)
      .set({
        creditBalance: sql`${subscriptions.creditBalance} + ${params.amount}`,
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.id, params.subscriptionId))
      .returning({ creditBalance: subscriptions.creditBalance });

    if (!updatedSub) {
      throw new Error('Suscripción no encontrada para acreditar saldo.');
    }

    const [entry] = await tx
      .insert(creditLedgerEntries)
      .values({
        subscriptionId: params.subscriptionId,
        organizationId: params.organizationId,
        userId: params.userId,
        txType: params.txType,
        deltaCredits: params.amount,
        balanceAfter: updatedSub.creditBalance,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        idempotencyKey: params.idempotencyKey,
        description: params.description,
        metadataJson: params.metadata ?? {},
        createdByUserId: params.actorUserId,
      })
      .returning({ id: creditLedgerEntries.id });

    return {
      ok: true as const,
      idempotentReplay: false,
      balanceAfter: updatedSub.creditBalance,
      entryId: entry.id,
    };
  });
}

export async function consumeCreditsAtomic(params: {
  subscriptionId: number;
  organizationId: number | null;
  userId: number | null;
  cost: number;
  txType: CreditLedgerTxType;
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  description: string;
  metadata?: Record<string, unknown>;
  actorUserId: number | null;
}): Promise<
  | { ok: true; idempotentReplay: boolean; balanceAfter: number; entryId: number }
  | { ok: false; code: 'CREDIT_BALANCE_INSUFFICIENT'; currentBalance: number }
> {
  if (!Number.isInteger(params.cost) || params.cost <= 0) {
    throw new Error('El costo de créditos debe ser un entero positivo.');
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(creditLedgerEntries)
      .where(eq(creditLedgerEntries.idempotencyKey, params.idempotencyKey))
      .limit(1);

    if (existing) {
      return {
        ok: true as const,
        idempotentReplay: true,
        balanceAfter: existing.balanceAfter,
        entryId: existing.id,
      };
    }

    // Actualización atómica condicional para evitar saldo negativo por concurrencia
    const [updatedSub] = await tx
      .update(subscriptions)
      .set({
        creditBalance: sql`${subscriptions.creditBalance} - ${params.cost}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(subscriptions.id, params.subscriptionId),
          sql`${subscriptions.creditBalance} >= ${params.cost}`,
        ),
      )
      .returning({ creditBalance: subscriptions.creditBalance });

    if (!updatedSub) {
      const [currentSub] = await tx
        .select({ creditBalance: subscriptions.creditBalance })
        .from(subscriptions)
        .where(eq(subscriptions.id, params.subscriptionId))
        .limit(1);

      return {
        ok: false as const,
        code: 'CREDIT_BALANCE_INSUFFICIENT' as const,
        currentBalance: currentSub?.creditBalance ?? 0,
      };
    }

    const [entry] = await tx
      .insert(creditLedgerEntries)
      .values({
        subscriptionId: params.subscriptionId,
        organizationId: params.organizationId,
        userId: params.userId,
        txType: params.txType,
        deltaCredits: -params.cost,
        balanceAfter: updatedSub.creditBalance,
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        idempotencyKey: params.idempotencyKey,
        description: params.description,
        metadataJson: params.metadata ?? {},
        createdByUserId: params.actorUserId,
      })
      .returning({ id: creditLedgerEntries.id });

    return {
      ok: true as const,
      idempotentReplay: false,
      balanceAfter: updatedSub.creditBalance,
      entryId: entry.id,
    };
  });
}

// ============================================================================
// 3. MOTOR DE CONTINUIDAD COMERCIAL:
//    - CERO DOBLE COBRO (Zero Double Charge)
//    - PERSONAL PRO PORTABLE (Portabilidad del plan individual)
//    - PISO DE EXPANSIÓN INSTITUCIONAL (Expansion Floor)
// ============================================================================

export async function reconcileCommercialContinuityForOrg(params: {
  organizationId: number;
  coveringSubscriptionId: number;
  actorUserId: number;
}): Promise<{
  pausedPersonalCount: number;
  totalCreditOffsetUsd: number;
  expansionFloorSeats: number;
  expansionFloorUsd: number;
}> {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, params.organizationId))
    .limit(1);

  if (!org || org.type !== 'ENTITY') {
    return {
      pausedPersonalCount: 0,
      totalCreditOffsetUsd: 0,
      expansionFloorSeats: 1,
      expansionFloorUsd: 0,
    };
  }

  const [coveringSubRow] = await db
    .select({
      subId: subscriptions.id,
      planPriceUsd: plans.priceUsd,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(eq(subscriptions.id, params.coveringSubscriptionId))
    .limit(1);

  if (!coveringSubRow) {
    return {
      pausedPersonalCount: 0,
      totalCreditOffsetUsd: 0,
      expansionFloorSeats: 1,
      expansionFloorUsd: 0,
    };
  }

  const activeMembers = await db
    .select({ userId: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, params.organizationId),
        eq(organizationMemberships.isActive, true),
      ),
    );

  const memberIds = activeMembers.map((m) => m.userId);
  const institutionalPrice = Number(coveringSubRow.planPriceUsd) || 0;
  const expansionFloorSeats = Math.max(memberIds.length, 5);
  const expansionFloorUsd = roundUsd(Math.max(institutionalPrice, expansionFloorSeats * 19));

  if (memberIds.length === 0) {
    return {
      pausedPersonalCount: 0,
      totalCreditOffsetUsd: 0,
      expansionFloorSeats,
      expansionFloorUsd,
    };
  }

  // Buscar suscripciones personales activas de los funcionarios de esta Entidad
  const personalSubs = await db
    .select({
      subId: subscriptions.id,
      userId: subscriptions.ownerUserId,
      periodEnd: subscriptions.currentPeriodEnd,
      planPriceUsd: plans.priceUsd,
      billingCycle: plans.billingCycle,
      planName: plans.name,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(subscriptions.planId, plans.id))
    .where(
      and(
        eq(subscriptions.ownerType, 'USER'),
        inArray(subscriptions.ownerUserId, memberIds),
        inArray(subscriptions.status, ['ACTIVE', 'TRIAL']),
      ),
    );

  const now = new Date();
  let pausedPersonalCount = 0;
  let totalCreditOffsetUsd = 0;

  await db.transaction(async (tx) => {
    for (const pSub of personalSubs) {
      if (!pSub.userId) continue;
      const cycleDays = pSub.billingCycle === 'ANNUAL' ? 365 : 30;
      const remainingMs = pSub.periodEnd ? pSub.periodEnd.getTime() - now.getTime() : 0;
      const preservedRemainingDays = Math.max(1, Math.min(cycleDays, Math.ceil(remainingMs / 86_400_000) || 15));
      const planPrice = Number(pSub.planPriceUsd) || 19;
      const creditOffsetUsd = roundUsd((planPrice / cycleDays) * preservedRemainingDays);

      // Pausar cobro personal (Cero Doble Cobro) conservando la suscripción para portabilidad
      await tx
        .update(subscriptions)
        .set({ status: 'PAUSED_COVERED', updatedAt: now })
        .where(eq(subscriptions.id, pSub.subId));

      const [existingState] = await tx
        .select()
        .from(commercialContinuityStates)
        .where(
          and(
            eq(commercialContinuityStates.userId, pSub.userId),
            eq(commercialContinuityStates.personalSubscriptionId, pSub.subId),
          ),
        )
        .limit(1);

      const note = `Cero Doble Cobro activo: tu plan personal "${pSub.planName}" se pausó automáticamente al activarse la licencia institucional de ${org.name}. Se preservan ${preservedRemainingDays} días (crédito prorrateado USD ${creditOffsetUsd.toFixed(2)}) con portabilidad garantizada.`;

      if (existingState) {
        await tx
          .update(commercialContinuityStates)
          .set({
            coveringOrganizationId: params.organizationId,
            coveringSubscriptionId: params.coveringSubscriptionId,
            status: 'PAUSED_COVERED_BY_ENTITY',
            zeroDoubleChargeActive: true,
            preservedRemainingDays,
            expansionFloorSeats,
            expansionFloorUsd: expansionFloorUsd.toFixed(2),
            creditOffsetUsd: creditOffsetUsd.toFixed(2),
            continuityNote: note,
            lastTransitionAt: now,
            updatedAt: now,
          })
          .where(eq(commercialContinuityStates.id, existingState.id));
      } else {
        await tx.insert(commercialContinuityStates).values({
          userId: pSub.userId,
          personalSubscriptionId: pSub.subId,
          coveringOrganizationId: params.organizationId,
          coveringSubscriptionId: params.coveringSubscriptionId,
          status: 'PAUSED_COVERED_BY_ENTITY',
          zeroDoubleChargeActive: true,
          preservedRemainingDays,
          expansionFloorSeats,
          expansionFloorUsd: expansionFloorUsd.toFixed(2),
          creditOffsetUsd: creditOffsetUsd.toFixed(2),
          continuityNote: note,
          lastTransitionAt: now,
          updatedAt: now,
        });
      }

      pausedPersonalCount += 1;
      totalCreditOffsetUsd = roundUsd(totalCreditOffsetUsd + creditOffsetUsd);
    }
  });

  if (pausedPersonalCount > 0) {
    await recordAuditEvent({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      action: 'CONTINUITY_ZERO_DOUBLE_CHARGE_APPLIED',
      entityType: 'commercial_continuity_states',
      entityId: String(params.coveringSubscriptionId),
      details: {
        pausedPersonalCount,
        totalCreditOffsetUsd,
        expansionFloorSeats,
        expansionFloorUsd,
      },
    });
  }

  return {
    pausedPersonalCount,
    totalCreditOffsetUsd,
    expansionFloorSeats,
    expansionFloorUsd,
  };
}

export async function restorePortablePersonalPlan(params: {
  userId?: number;
  coveringOrganizationId?: number;
  actorUserId?: number | null;
  reason: string;
}): Promise<{ restoredCount: number; restoredDaysTotal: number }> {
  const conditions = [eq(commercialContinuityStates.status, 'PAUSED_COVERED_BY_ENTITY')];
  if (params.userId) {
    conditions.push(eq(commercialContinuityStates.userId, params.userId));
  }
  if (params.coveringOrganizationId) {
    conditions.push(
      eq(commercialContinuityStates.coveringOrganizationId, params.coveringOrganizationId),
    );
  }

  const pausedStates = await db
    .select()
    .from(commercialContinuityStates)
    .where(and(...conditions));

  if (pausedStates.length === 0) {
    return { restoredCount: 0, restoredDaysTotal: 0 };
  }

  const now = new Date();
  let restoredCount = 0;
  let restoredDaysTotal = 0;

  await db.transaction(async (tx) => {
    for (const state of pausedStates) {
      const daysToRestore = Math.max(1, state.preservedRemainingDays || 1);
      const newPeriodEnd = new Date(now.getTime() + daysToRestore * 86_400_000);

      if (state.personalSubscriptionId) {
        await tx
          .update(subscriptions)
          .set({
            status: 'ACTIVE',
            currentPeriodEnd: newPeriodEnd,
            updatedAt: now,
          })
          .where(eq(subscriptions.id, state.personalSubscriptionId));
      }

      await tx
        .update(commercialContinuityStates)
        .set({
          status: 'RESUMED_PORTABLE',
          zeroDoubleChargeActive: false,
          continuityNote: `Personal Pro Portable reanudado automáticamente (${daysToRestore} días preservados hasta ${newPeriodEnd.toISOString().slice(0, 10)}). Motivo: ${params.reason}`,
          lastTransitionAt: now,
          updatedAt: now,
        })
        .where(eq(commercialContinuityStates.id, state.id));

      restoredCount += 1;
      restoredDaysTotal += daysToRestore;
    }
  });

  const effectiveAuditActorId =
    params.actorUserId && params.actorUserId > 0
      ? params.actorUserId
      : pausedStates[0]?.userId ?? null;

  if (effectiveAuditActorId) {
    await recordAuditEvent({
      organizationId: params.coveringOrganizationId ?? null,
      actorUserId: effectiveAuditActorId,
      action: 'CONTINUITY_PERSONAL_PORTABLE_RESUMED',
      entityType: 'commercial_continuity_states',
      entityId: String(params.userId ?? params.coveringOrganizationId ?? 0),
      details: {
        restoredCount,
        restoredDaysTotal,
        reason: params.reason,
      },
    });
  }

  return { restoredCount, restoredDaysTotal };
}

// ============================================================================
// 4. FACTURACIÓN B2G INSTITUCIONAL (PROFORMA, OC / CERTIFICACIÓN, FACTURA SRI 49 DÍGITOS)
// ============================================================================

function computeSriMod11CheckDigit(base48: string): string {
  const weights = [2, 3, 4, 5, 6, 7];
  let sum = 0;
  let weightIdx = 0;
  for (let i = base48.length - 1; i >= 0; i -= 1) {
    const digit = Number(base48[i]);
    sum += digit * weights[weightIdx];
    weightIdx = (weightIdx + 1) % weights.length;
  }
  const remainder = sum % 11;
  let checkDigit = 11 - remainder;
  if (checkDigit === 11) checkDigit = 0;
  if (checkDigit === 10) checkDigit = 1;
  return String(checkDigit);
}

/**
 * Genera una Clave de Acceso oficial de 49 dígitos del SRI Ecuador (Módulo 11)
 * Formato: DDMMAAAA (8) + TipoComp (2: 01 Factura) + RUC Emisor (13) + Ambiente (1: 2 Prod / 1 Pruebas)
 *        + Serie (6: estab+pto) + Secuencial (9) + Código Numérico (8) + Tipo Emisión (1: 1 Normal) + DV Mod11 (1)
 */
export function generateEcuadorSriAccessKey49(params: {
  issueDate: Date;
  issuerRuc?: string;
  establishmentCode?: string;
  emissionPointCode?: string;
  sequential9: string;
  environment?: '1' | '2';
}): string {
  const dd = String(params.issueDate.getDate()).padStart(2, '0');
  const mm = String(params.issueDate.getMonth() + 1).padStart(2, '0');
  const yyyy = String(params.issueDate.getFullYear());
  const ruc = (params.issuerRuc || process.env['SRI_ISSUER_RUC'] || '1790012345001')
    .replace(/\D/g, '')
    .padEnd(13, '0')
    .slice(0, 13);
  const env = params.environment || (process.env['NODE_ENV'] === 'production' ? '2' : '1');
  const estab = (params.establishmentCode || process.env['SRI_ESTABLISHMENT_CODE'] || '001')
    .replace(/\D/g, '')
    .padStart(3, '0')
    .slice(-3);
  const pto = (params.emissionPointCode || process.env['SRI_EMISSION_POINT_CODE'] || '001')
    .replace(/\D/g, '')
    .padStart(3, '0')
    .slice(-3);
  const seq = params.sequential9.replace(/\D/g, '').padStart(9, '0').slice(-9);
  const numericCode = String(crypto.randomInt(10_000_000, 99_999_999));

  const base48 = `${dd}${mm}${yyyy}01${ruc}${env}${estab}${pto}${seq}${numericCode}1`;
  const checkDigit = computeSriMod11CheckDigit(base48);
  return `${base48}${checkDigit}`;
}

export async function createB2gProforma(params: {
  organizationId: number;
  planCode: string;
  seatCount: number;
  fiscalYear: number;
  notes?: string;
  actorUserId: number;
}) {
  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, params.organizationId))
    .limit(1);

  if (!org) throw new Error('Organización no encontrada.');
  if (org.type !== 'ENTITY') {
    throw new Error('Las proformas institucionales B2G (OC / Certificación / SRI) aplican a Entidades Públicas.');
  }

  const [selectedPlan] = await db
    .select()
    .from(plans)
    .where(eq(plans.code, params.planCode))
    .limit(1);

  if (!selectedPlan) throw new Error('Plan institucional no encontrado.');

  // Calcular crédito prorrateado por Cero Doble Cobro de miembros con plan personal activo
  const activeMembers = await db
    .select({ userId: organizationMemberships.userId })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.organizationId, params.organizationId),
        eq(organizationMemberships.isActive, true),
      ),
    );

  let continuityDiscountUsd = 0;
  if (activeMembers.length > 0) {
    const memberIds = activeMembers.map((m) => m.userId);
    const activePersonalSubs = await db
      .select({
        periodEnd: subscriptions.currentPeriodEnd,
        priceUsd: plans.priceUsd,
        billingCycle: plans.billingCycle,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(
        and(
          eq(subscriptions.ownerType, 'USER'),
          inArray(subscriptions.ownerUserId, memberIds),
          inArray(subscriptions.status, ['ACTIVE', 'TRIAL']),
        ),
      );

    const now = Date.now();
    for (const pSub of activePersonalSubs) {
      const cycleDays = pSub.billingCycle === 'ANNUAL' ? 365 : 30;
      const remMs = pSub.periodEnd ? pSub.periodEnd.getTime() - now : 0;
      const remDays = Math.max(1, Math.min(cycleDays, Math.ceil(remMs / 86_400_000) || 15));
      continuityDiscountUsd = roundUsd(
        continuityDiscountUsd + ((Number(pSub.priceUsd) || 19) / cycleDays) * remDays,
      );
    }
  }

  // Precio base institucional + ajuste por escala de cupos con protección Expansion Floor
  const baseAnnualUsd = Number(selectedPlan.priceUsd) || 2400;
  const effectiveSeats = Math.max(params.seatCount, activeMembers.length, 5);
  const extraSeats = Math.max(0, effectiveSeats - 25);
  const subtotalUsd = roundUsd(baseAnnualUsd + extraSeats * 48);
  const unitPriceUsd = roundUsd(subtotalUsd / effectiveSeats);
  const cappedDiscount = Math.min(continuityDiscountUsd, roundUsd(subtotalUsd * 0.25));
  const netTaxableUsd = Math.max(0, roundUsd(subtotalUsd - cappedDiscount));
  const ivaAmountUsd = roundUsd(netTaxableUsd * (ECUADOR_IVA_RATE_PCT / 100));
  const totalUsd = roundUsd(netTaxableUsd + ivaAmountUsd);

  const procurementChannel =
    netTaxableUsd <= INFIMA_CUANTIA_THRESHOLD_USD ? 'INFIMA_CUANTIA' : 'SUBASTA_INVERSA';

  const randomCode = crypto.randomBytes(3).toString('hex').toUpperCase();
  const proformaNumber = `PROF-C360-${params.fiscalYear}-${randomCode}`;
  const validUntil = new Date(Date.now() + 30 * 86_400_000);

  const proformaSha256 = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        proformaNumber,
        organizationRuc: org.ruc,
        planCode: selectedPlan.code,
        fiscalYear: params.fiscalYear,
        seatCount: effectiveSeats,
        subtotalUsd,
        continuityDiscountUsd: cappedDiscount,
        ivaRatePct: ECUADOR_IVA_RATE_PCT,
        ivaAmountUsd,
        totalUsd,
      }),
    )
    .digest('hex');

  const [created] = await db
    .insert(b2gBillingOrders)
    .values({
      organizationId: org.id,
      planId: selectedPlan.id,
      proformaNumber,
      fiscalYear: params.fiscalYear,
      seatCount: effectiveSeats,
      unitPriceUsd: unitPriceUsd.toFixed(2),
      subtotalUsd: subtotalUsd.toFixed(2),
      continuityDiscountUsd: cappedDiscount.toFixed(2),
      ivaRatePct: ECUADOR_IVA_RATE_PCT.toFixed(2),
      ivaAmountUsd: ivaAmountUsd.toFixed(2),
      totalUsd: totalUsd.toFixed(2),
      expansionFloorProtected: true,
      cpcSuggested: '831410011',
      procurementChannel,
      status: 'PROFORMA_ISSUED',
      validUntil,
      proformaSha256,
      notes: params.notes?.trim() || null,
      createdByUserId: params.actorUserId,
    })
    .returning();

  await recordAuditEvent({
    organizationId: org.id,
    actorUserId: params.actorUserId,
    action: 'B2G_PROFORMA_ISSUED',
    entityType: 'b2g_billing_orders',
    entityId: String(created.id),
    details: {
      proformaNumber,
      seatCount: effectiveSeats,
      subtotalUsd,
      continuityDiscountUsd: cappedDiscount,
      ivaAmountUsd,
      totalUsd,
      procurementChannel,
      proformaSha256,
    },
  });

  return created;
}

export async function registerB2gPurchaseOrderAndActivate(params: {
  orderId: number;
  organizationId: number;
  purchaseOrderNumber: string;
  budgetCertNumber: string;
  soceProcessCode?: string | null;
  actorUserId: number;
}) {
  const [order] = await db
    .select()
    .from(b2gBillingOrders)
    .where(
      and(
        eq(b2gBillingOrders.id, params.orderId),
        eq(b2gBillingOrders.organizationId, params.organizationId),
      ),
    )
    .limit(1);

  if (!order) throw new Error('Orden/Proforma B2G no encontrada.');
  if (order.status === 'CANCELLED') {
    throw new Error('No se puede activar una proforma anulada.');
  }

  const [selectedPlan] = await db
    .select()
    .from(plans)
    .where(eq(plans.id, order.planId))
    .limit(1);

  if (!selectedPlan) throw new Error('Plan asociado a la proforma no encontrado.');

  const periodEnd = new Date();
  periodEnd.setDate(periodEnd.getDate() + (selectedPlan.billingCycle === 'ANNUAL' ? 365 : 30));

  const initialCredits =
    typeof selectedPlan.entitlementsJson?.['limit.monthly_bid_credits'] === 'number'
      ? (selectedPlan.entitlementsJson['limit.monthly_bid_credits'] as number)
      : 0;

  const { updatedOrder, createdSub } = await db.transaction(async (tx) => {
    await tx
      .update(subscriptions)
      .set({ status: 'CANCELLED', updatedAt: new Date() })
      .where(
        and(eq(subscriptions.ownerOrgId, order.organizationId), eq(subscriptions.status, 'ACTIVE')),
      );

    const [sub] = await tx
      .insert(subscriptions)
      .values({
        ownerType: 'ORGANIZATION',
        ownerUserId: null,
        ownerOrgId: order.organizationId,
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
        numericLimit:
          featureKey === 'limit.max_users'
            ? Math.max(order.seatCount, typeof val === 'number' ? val : order.seatCount)
            : typeof val === 'number'
              ? val
              : null,
      }),
    );

    if (entitlementRows.length > 0) {
      await tx.insert(entitlements).values(entitlementRows);
    }

    if (initialCredits > 0) {
      await tx.insert(creditLedgerEntries).values({
        subscriptionId: sub.id,
        organizationId: order.organizationId,
        userId: null,
        txType: 'GRANT_PLAN_CYCLE',
        deltaCredits: initialCredits,
        balanceAfter: initialCredits,
        referenceType: 'B2G_ORDER',
        referenceId: order.proformaNumber,
        idempotencyKey: `b2g-oc-grant:${order.id}:${sub.id}`,
        description: `Activación institucional por OC ${params.purchaseOrderNumber} (${order.proformaNumber})`,
        metadataJson: {
          purchaseOrderNumber: params.purchaseOrderNumber,
          budgetCertNumber: params.budgetCertNumber,
        },
        createdByUserId: params.actorUserId,
      });
    }

    const [ord] = await tx
      .update(b2gBillingOrders)
      .set({
        status: 'OC_RECEIVED',
        purchaseOrderNumber: params.purchaseOrderNumber.trim(),
        budgetCertNumber: params.budgetCertNumber.trim(),
        soceProcessCode: params.soceProcessCode?.trim() || null,
        activatedSubscriptionId: sub.id,
        approvedByUserId: params.actorUserId,
        updatedAt: new Date(),
      })
      .where(eq(b2gBillingOrders.id, order.id))
      .returning();

    return { updatedOrder: ord, createdSub: sub };
  });

  // Ejecutar Cero Doble Cobro + Expansion Floor para funcionarios de la Entidad
  const continuity = await reconcileCommercialContinuityForOrg({
    organizationId: order.organizationId,
    coveringSubscriptionId: createdSub.id,
    actorUserId: params.actorUserId,
  });

  await recordAuditEvent({
    organizationId: order.organizationId,
    actorUserId: params.actorUserId,
    action: 'B2G_OC_ACTIVATED',
    entityType: 'b2g_billing_orders',
    entityId: String(order.id),
    details: {
      proformaNumber: order.proformaNumber,
      purchaseOrderNumber: params.purchaseOrderNumber,
      budgetCertNumber: params.budgetCertNumber,
      subscriptionId: createdSub.id,
      continuity,
    },
  });

  return { order: updatedOrder, subscription: createdSub, continuity };
}

export async function issueB2gSriInvoiceAndPayment(params: {
  orderId: number;
  organizationId: number;
  sriInvoiceSequential?: string;
  sriAccessKey49?: string;
  bceCurReference?: string | null;
  markAsPaid?: boolean;
  actorUserId: number;
}) {
  const [order] = await db
    .select()
    .from(b2gBillingOrders)
    .where(
      and(
        eq(b2gBillingOrders.id, params.orderId),
        eq(b2gBillingOrders.organizationId, params.organizationId),
      ),
    )
    .limit(1);

  if (!order) throw new Error('Orden B2G no encontrada.');
  if (order.status === 'PROFORMA_ISSUED') {
    throw new Error('Registra primero la Orden de Compra y Certificación Presupuestaria antes de facturar en el SRI.');
  }

  const now = new Date();
  const estab = (process.env['SRI_ESTABLISHMENT_CODE'] || '001').padStart(3, '0').slice(-3);
  const pto = (process.env['SRI_EMISSION_POINT_CODE'] || '001').padStart(3, '0').slice(-3);
  const seqDigits = String(order.id + 1000).padStart(9, '0');
  const sequential =
    params.sriInvoiceSequential?.trim() || order.sriInvoiceSequential || `${estab}-${pto}-${seqDigits}`;

  const accessKey49 =
    params.sriAccessKey49?.trim() ||
    order.sriAccessKey49 ||
    generateEcuadorSriAccessKey49({
      issueDate: now,
      establishmentCode: estab,
      emissionPointCode: pto,
      sequential9: seqDigits,
    });

  if (!/^\d{49}$/.test(accessKey49)) {
    throw new Error('La Clave de Acceso del SRI debe tener exactamente 49 dígitos numéricos.');
  }

  const curRef = params.bceCurReference?.trim() || order.bceCurReference || null;
  const isPaid = Boolean(params.markAsPaid || curRef);

  const [updated] = await db
    .update(b2gBillingOrders)
    .set({
      sriInvoiceSequential: sequential,
      sriAccessKey49: accessKey49,
      sriAuthorizedAt: order.sriAuthorizedAt ?? now,
      bceCurReference: curRef,
      paidAt: isPaid ? order.paidAt ?? now : order.paidAt,
      status: isPaid ? 'PAID_CONFIRMED' : 'SRI_INVOICE_ISSUED',
      updatedAt: now,
    })
    .where(eq(b2gBillingOrders.id, order.id))
    .returning();

  await recordAuditEvent({
    organizationId: order.organizationId,
    actorUserId: params.actorUserId,
    action: isPaid ? 'B2G_PAYMENT_CONFIRMED_BCE' : 'B2G_SRI_INVOICE_ISSUED',
    entityType: 'b2g_billing_orders',
    entityId: String(order.id),
    details: {
      proformaNumber: order.proformaNumber,
      sriInvoiceSequential: sequential,
      sriAccessKey49: accessKey49,
      bceCurReference: curRef,
      totalUsd: Number(order.totalUsd),
    },
  });

  return updated;
}

// ============================================================================
// 5. PROCESADOR IDEMPOTENTE DE WEBHOOKS B2C (STRIPE / PAYPHONE / KUSHKI / PLACETOPAY)
// ============================================================================

export interface B2cWebhookPayload {
  eventId: string;
  eventType:
    | 'payment.succeeded'
    | 'subscription.renewed'
    | 'credits.topup.succeeded'
    | 'payment.failed'
    | 'subscription.cancelled';
  subscriptionId?: number;
  organizationId?: number | null;
  userId?: number | null;
  amountUsd?: number;
  creditsToGrant?: number;
  currency?: string;
}

export async function processB2cWebhookEvent(params: {
  provider: string;
  rawPayload: string;
  payload: B2cWebhookPayload;
  signatureVerified: boolean;
  actorUserId?: number | null;
}): Promise<{
  status: 'PROCESSED' | 'IGNORED_DUPLICATE';
  eventRecordId: number;
  balanceAfter?: number;
  subscriptionStatus?: string;
  portableRestoredCount?: number;
}> {
  const providerUpper = params.provider.trim().toUpperCase();
  const payloadHash = crypto.createHash('sha256').update(params.rawPayload, 'utf8').digest('hex');

  const [existing] = await db
    .select()
    .from(billingWebhookEvents)
    .where(
      and(
        eq(billingWebhookEvents.provider, providerUpper),
        eq(billingWebhookEvents.externalEventId, params.payload.eventId),
      ),
    )
    .limit(1);

  if (existing) {
    return {
      status: 'IGNORED_DUPLICATE',
      eventRecordId: existing.id,
    };
  }

  let targetSubId = params.payload.subscriptionId ?? null;
  let targetOrgId = params.payload.organizationId ?? null;
  let targetUserId = params.payload.userId ?? null;

  if (!targetSubId && (targetOrgId || targetUserId)) {
    const subQuery = targetOrgId
      ? await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.ownerOrgId, targetOrgId))
          .orderBy(desc(subscriptions.createdAt))
          .limit(1)
      : await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.ownerUserId, targetUserId!))
          .orderBy(desc(subscriptions.createdAt))
          .limit(1);
    if (subQuery[0]) {
      targetSubId = subQuery[0].id;
      targetOrgId = subQuery[0].ownerOrgId;
      targetUserId = subQuery[0].ownerUserId;
    }
  }

  let balanceAfter: number | undefined;
  let subscriptionStatus: string | undefined;
  let portableRestoredCount = 0;

  if (targetSubId) {
    const [subRow] = await db
      .select({
        id: subscriptions.id,
        ownerType: subscriptions.ownerType,
        ownerOrgId: subscriptions.ownerOrgId,
        ownerUserId: subscriptions.ownerUserId,
        billingCycle: plans.billingCycle,
        entitlementsJson: plans.entitlementsJson,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(eq(subscriptions.id, targetSubId))
      .limit(1);

    if (subRow) {
      targetOrgId = subRow.ownerOrgId;
      targetUserId = subRow.ownerUserId;

      if (
        params.payload.eventType === 'payment.succeeded' ||
        params.payload.eventType === 'subscription.renewed'
      ) {
        const nextPeriodEnd = new Date();
        nextPeriodEnd.setDate(
          nextPeriodEnd.getDate() + (subRow.billingCycle === 'ANNUAL' ? 365 : 30),
        );
        await db
          .update(subscriptions)
          .set({ status: 'ACTIVE', currentPeriodEnd: nextPeriodEnd, updatedAt: new Date() })
          .where(eq(subscriptions.id, subRow.id));
        subscriptionStatus = 'ACTIVE';

        const cycleCredits =
          params.payload.creditsToGrant ??
          (typeof subRow.entitlementsJson?.['limit.monthly_bid_credits'] === 'number'
            ? (subRow.entitlementsJson['limit.monthly_bid_credits'] as number)
            : 0);

        if (cycleCredits > 0) {
          const grant = await grantCreditsAtomic({
            subscriptionId: subRow.id,
            organizationId: subRow.ownerOrgId,
            userId: subRow.ownerUserId,
            amount: cycleCredits,
            txType: 'GRANT_PLAN_CYCLE',
            referenceType: 'WEBHOOK',
            referenceId: `${providerUpper}:${params.payload.eventId}`,
            idempotencyKey: `wh:${providerUpper}:${params.payload.eventId}`,
            description: `Renovación / pago B2C confirmado vía ${providerUpper}`,
            metadata: { eventType: params.payload.eventType, amountUsd: params.payload.amountUsd ?? 0 },
            actorUserId: params.actorUserId ?? null,
          });
          balanceAfter = grant.balanceAfter;
        }
      } else if (params.payload.eventType === 'credits.topup.succeeded') {
        const credits = Math.max(1, Math.min(5000, params.payload.creditsToGrant ?? 25));
        const grant = await grantCreditsAtomic({
          subscriptionId: subRow.id,
          organizationId: subRow.ownerOrgId,
          userId: subRow.ownerUserId,
          amount: credits,
          txType: 'GRANT_TOPUP',
          referenceType: 'WEBHOOK',
          referenceId: `${providerUpper}:${params.payload.eventId}`,
          idempotencyKey: `wh:${providerUpper}:${params.payload.eventId}`,
          description: `Recarga de ${credits} créditos confirmada vía ${providerUpper}`,
          metadata: { amountUsd: params.payload.amountUsd ?? 0 },
          actorUserId: params.actorUserId ?? null,
        });
        balanceAfter = grant.balanceAfter;
      } else if (params.payload.eventType === 'payment.failed') {
        await db
          .update(subscriptions)
          .set({ status: 'PAST_DUE', updatedAt: new Date() })
          .where(eq(subscriptions.id, subRow.id));
        subscriptionStatus = 'PAST_DUE';
      } else if (params.payload.eventType === 'subscription.cancelled') {
        await db
          .update(subscriptions)
          .set({ status: 'CANCELLED', updatedAt: new Date() })
          .where(eq(subscriptions.id, subRow.id));
        subscriptionStatus = 'CANCELLED';

        // Si se cancela una licencia institucional, reactivar automáticamente los planes Personal Pro Portable
        if (subRow.ownerType === 'ORGANIZATION' && subRow.ownerOrgId) {
          const restored = await restorePortablePersonalPlan({
            coveringOrganizationId: subRow.ownerOrgId,
            actorUserId: params.actorUserId ?? null,
            reason: `Cancelación de licencia institucional vía webhook ${providerUpper}`,
          });
          portableRestoredCount = restored.restoredCount;
        }
      }
    }
  }

  const [eventRecord] = await db
    .insert(billingWebhookEvents)
    .values({
      provider: providerUpper,
      externalEventId: params.payload.eventId,
      eventType: params.payload.eventType,
      signatureVerified: params.signatureVerified,
      payloadHash,
      payloadJson: params.payload as unknown as Record<string, unknown>,
      status: 'PROCESSED',
      subscriptionId: targetSubId,
      organizationId: targetOrgId,
      userId: targetUserId,
      amountUsd: roundUsd(params.payload.amountUsd ?? 0).toFixed(2),
      currency: (params.payload.currency || 'USD').toUpperCase(),
    })
    .returning({ id: billingWebhookEvents.id });

  if (params.actorUserId || targetUserId) {
    await recordAuditEvent({
      organizationId: targetOrgId,
      actorUserId: params.actorUserId ?? targetUserId!,
      action: 'B2C_WEBHOOK_PROCESSED',
      entityType: 'billing_webhook_events',
      entityId: String(eventRecord.id),
      details: {
        provider: providerUpper,
        externalEventId: params.payload.eventId,
        eventType: params.payload.eventType,
        signatureVerified: params.signatureVerified,
        balanceAfter,
        subscriptionStatus,
        portableRestoredCount,
      },
    });
  }

  return {
    status: 'PROCESSED',
    eventRecordId: eventRecord.id,
    balanceAfter,
    subscriptionStatus,
    portableRestoredCount,
  };
}