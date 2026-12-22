import { and, desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  expirationAlertDispatches,
  organizations,
  supplierNotificationPreferences,
  supplierVaultItems,
} from '../db/schema.ts';
import { recordAuditEvent } from './entitlements.ts';
import { computeVaultItemEffectiveStatus } from './pliego-analyzer.ts';
import { computeDaysRemaining } from './vault-folders.ts';

export const CURRENT_LOPDP_CONSENT_VERSION = 'LOPDP-EC-2026-V1';

export interface NotificationPreferencesSnapshot {
  organizationId: number;
  userId: number;
  emailEnabled: boolean;
  emailAddress: string | null;
  whatsappEnabled: boolean;
  whatsappPhoneE164: string | null;
  alertDaysBefore: number[];
  includeExpiredDigest: boolean;
  lopdpOptIn: boolean;
  lopdpConsentVersion: string;
  lopdpConsentedAt: string | null;
  lopdpRevokedAt: string | null;
  updatedAt: string | null;
  providersConfigured: {
    email: boolean;
    whatsapp: boolean;
  };
}

export interface EvaluatedAlertCandidate {
  vaultItemId: number;
  title: string;
  category: string;
  folderCode: string;
  expiresAt: string;
  daysRemaining: number;
  thresholdMatched: number;
  severity: 'EXPIRED' | 'CRITICAL_7D' | 'WARNING_15D' | 'NOTICE_30D';
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '***';
  const visible = user.slice(0, Math.min(2, user.length));
  return `${visible}***@${domain}`;
}

export function maskPhoneE164(phone: string): string {
  const clean = phone.replace(/[^\d+]/g, '');
  if (clean.length < 7) return '***';
  return `${clean.slice(0, 5)}****${clean.slice(-3)}`;
}

/**
 * Normaliza números celulares ecuatorianos a formato E.164 (+5939XXXXXXXX).
 */
export function normalizeEcuadorWhatsAppPhone(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('09')) {
    return `+593${digits.slice(1)}`;
  }
  if (digits.length === 9 && digits.startsWith('9')) {
    return `+593${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('5939')) {
    return `+${digits}`;
  }
  if (raw.trim().startsWith('+') && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function getAlertProviderStatus(): { email: boolean; whatsapp: boolean } {
  return {
    email: Boolean(process.env['RESEND_API_KEY']?.trim()),
    whatsapp: Boolean(
      process.env['WHATSAPP_CLOUD_TOKEN']?.trim() &&
        process.env['WHATSAPP_PHONE_NUMBER_ID']?.trim(),
    ),
  };
}

export async function getSupplierNotificationPreferences(params: {
  organizationId: number;
  userId: number;
  fallbackEmail: string;
}): Promise<NotificationPreferencesSnapshot> {
  const [row] = await db
    .select()
    .from(supplierNotificationPreferences)
    .where(
      and(
        eq(supplierNotificationPreferences.organizationId, params.organizationId),
        eq(supplierNotificationPreferences.userId, params.userId),
      ),
    )
    .limit(1);

  const providersConfigured = getAlertProviderStatus();

  if (!row) {
    return {
      organizationId: params.organizationId,
      userId: params.userId,
      emailEnabled: false,
      emailAddress: params.fallbackEmail,
      whatsappEnabled: false,
      whatsappPhoneE164: null,
      alertDaysBefore: [30, 15, 7, 1],
      includeExpiredDigest: true,
      lopdpOptIn: false,
      lopdpConsentVersion: CURRENT_LOPDP_CONSENT_VERSION,
      lopdpConsentedAt: null,
      lopdpRevokedAt: null,
      updatedAt: null,
      providersConfigured,
    };
  }

  return {
    organizationId: row.organizationId,
    userId: row.userId,
    emailEnabled: row.emailEnabled,
    emailAddress: row.emailAddress ?? params.fallbackEmail,
    whatsappEnabled: row.whatsappEnabled,
    whatsappPhoneE164: row.whatsappPhoneE164,
    alertDaysBefore: row.alertDaysBeforeJson,
    includeExpiredDigest: row.includeExpiredDigest,
    lopdpOptIn: row.lopdpOptIn,
    lopdpConsentVersion: row.lopdpConsentVersion,
    lopdpConsentedAt: row.lopdpConsentedAt ? row.lopdpConsentedAt.toISOString() : null,
    lopdpRevokedAt: row.lopdpRevokedAt ? row.lopdpRevokedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
    providersConfigured,
  };
}

export async function upsertSupplierNotificationPreferences(params: {
  organizationId: number;
  userId: number;
  emailEnabled: boolean;
  emailAddress: string | null;
  whatsappEnabled: boolean;
  whatsappPhoneE164: string | null;
  alertDaysBefore: number[];
  includeExpiredDigest: boolean;
  lopdpOptIn: boolean;
}): Promise<NotificationPreferencesSnapshot> {
  const [existing] = await db
    .select()
    .from(supplierNotificationPreferences)
    .where(
      and(
        eq(supplierNotificationPreferences.organizationId, params.organizationId),
        eq(supplierNotificationPreferences.userId, params.userId),
      ),
    )
    .limit(1);

  const now = new Date();
  const normalizedThresholds = Array.from(
    new Set(params.alertDaysBefore.filter((d) => Number.isInteger(d) && d >= 1 && d <= 90)),
  ).sort((a, b) => b - a);
  const safeThresholds = normalizedThresholds.length > 0 ? normalizedThresholds : [30, 15, 7, 1];

  // Regla estricta LOPDP Ecuador: sin opt-in explícito no se puede activar ningún canal saliente
  const effectiveEmailEnabled = params.lopdpOptIn ? params.emailEnabled : false;
  const effectiveWhatsappEnabled = params.lopdpOptIn ? params.whatsappEnabled : false;

  const consentedAt = params.lopdpOptIn
    ? existing?.lopdpOptIn && existing.lopdpConsentedAt
      ? existing.lopdpConsentedAt
      : now
    : (existing?.lopdpConsentedAt ?? null);
  const revokedAt = !params.lopdpOptIn && existing?.lopdpOptIn ? now : (existing?.lopdpRevokedAt ?? null);

  let saved;
  if (existing) {
    const [updated] = await db
      .update(supplierNotificationPreferences)
      .set({
        emailEnabled: effectiveEmailEnabled,
        emailAddress: params.emailAddress,
        whatsappEnabled: effectiveWhatsappEnabled,
        whatsappPhoneE164: params.whatsappPhoneE164,
        alertDaysBeforeJson: safeThresholds,
        includeExpiredDigest: params.includeExpiredDigest,
        lopdpOptIn: params.lopdpOptIn,
        lopdpConsentVersion: CURRENT_LOPDP_CONSENT_VERSION,
        lopdpConsentedAt: consentedAt,
        lopdpRevokedAt: params.lopdpOptIn ? null : revokedAt,
        updatedAt: now,
      })
      .where(eq(supplierNotificationPreferences.id, existing.id))
      .returning();
    saved = updated;
  } else {
    const [inserted] = await db
      .insert(supplierNotificationPreferences)
      .values({
        organizationId: params.organizationId,
        userId: params.userId,
        emailEnabled: effectiveEmailEnabled,
        emailAddress: params.emailAddress,
        whatsappEnabled: effectiveWhatsappEnabled,
        whatsappPhoneE164: params.whatsappPhoneE164,
        alertDaysBeforeJson: safeThresholds,
        includeExpiredDigest: params.includeExpiredDigest,
        lopdpOptIn: params.lopdpOptIn,
        lopdpConsentVersion: CURRENT_LOPDP_CONSENT_VERSION,
        lopdpConsentedAt: consentedAt,
        lopdpRevokedAt: null,
        updatedAt: now,
      })
      .returning();
    saved = inserted;
  }

  await recordAuditEvent({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorAreaCode: 'PROVEEDOR_GERENCIA',
    action: params.lopdpOptIn
      ? 'SUPPLIER_LOPDP_ALERT_PREFERENCES_SAVED'
      : 'SUPPLIER_LOPDP_ALERT_CONSENT_REVOKED',
    entityType: 'supplier_notification_preferences',
    entityId: String(saved.id),
    details: {
      lopdpOptIn: saved.lopdpOptIn,
      lopdpConsentVersion: saved.lopdpConsentVersion,
      emailEnabled: saved.emailEnabled,
      whatsappEnabled: saved.whatsappEnabled,
      alertDaysBefore: saved.alertDaysBeforeJson,
    },
  });

  return {
    organizationId: saved.organizationId,
    userId: saved.userId,
    emailEnabled: saved.emailEnabled,
    emailAddress: saved.emailAddress,
    whatsappEnabled: saved.whatsappEnabled,
    whatsappPhoneE164: saved.whatsappPhoneE164,
    alertDaysBefore: saved.alertDaysBeforeJson,
    includeExpiredDigest: saved.includeExpiredDigest,
    lopdpOptIn: saved.lopdpOptIn,
    lopdpConsentVersion: saved.lopdpConsentVersion,
    lopdpConsentedAt: saved.lopdpConsentedAt ? saved.lopdpConsentedAt.toISOString() : null,
    lopdpRevokedAt: saved.lopdpRevokedAt ? saved.lopdpRevokedAt.toISOString() : null,
    updatedAt: saved.updatedAt.toISOString(),
    providersConfigured: getAlertProviderStatus(),
  };
}

async function sendEmailViaResend(params: {
  to: string;
  subject: string;
  text: string;
}): Promise<{ ok: boolean; provider: string; error?: string }> {
  const apiKey = process.env['RESEND_API_KEY']?.trim();
  const from = process.env['ALERT_FROM_EMAIL']?.trim() || 'alertas@contrata360.ec';
  if (!apiKey) {
    return { ok: false, provider: 'NONE' };
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
      }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return {
        ok: false,
        provider: 'RESEND',
        error: `HTTP ${response.status}: ${body.slice(0, 180)}`,
      };
    }
    return { ok: true, provider: 'RESEND' };
  } catch (err: unknown) {
    return {
      ok: false,
      provider: 'RESEND',
      error: err instanceof Error ? err.message : 'Error de red enviando correo.',
    };
  }
}

async function sendWhatsAppViaMetaCloud(params: {
  toE164: string;
  bodyText: string;
}): Promise<{ ok: boolean; provider: string; error?: string }> {
  const token = process.env['WHATSAPP_CLOUD_TOKEN']?.trim();
  const phoneNumberId = process.env['WHATSAPP_PHONE_NUMBER_ID']?.trim();
  if (!token || !phoneNumberId) {
    return { ok: false, provider: 'NONE' };
  }
  const safePhoneId = phoneNumberId.replace(/\D/g, '');
  if (!safePhoneId) {
    return { ok: false, provider: 'WHATSAPP_CLOUD', error: 'WHATSAPP_PHONE_NUMBER_ID inválido.' };
  }

  try {
    const response = await fetch(
      `https://graph.facebook.com/v20.0/${safePhoneId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: params.toE164.replace(/^\+/, ''),
          type: 'text',
          text: { body: params.bodyText.slice(0, 1000) },
        }),
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return {
        ok: false,
        provider: 'WHATSAPP_CLOUD',
        error: `HTTP ${response.status}: ${body.slice(0, 180)}`,
      };
    }
    return { ok: true, provider: 'WHATSAPP_CLOUD' };
  } catch (err: unknown) {
    return {
      ok: false,
      provider: 'WHATSAPP_CLOUD',
      error: err instanceof Error ? err.message : 'Error de red enviando WhatsApp.',
    };
  }
}

/**
 * Evalúa los vencimientos de la bóveda del proveedor y despacha alertas Email/WhatsApp
 * respetando estrictamente el opt-in LOPDP Ecuador y ventana anti-duplicados de 24 horas.
 */
export async function evaluateAndDispatchVaultAlerts(params: {
  organizationId: number;
  userId: number;
  fallbackEmail: string;
  dryRun?: boolean;
  forceDispatch?: boolean;
}): Promise<{
  candidates: EvaluatedAlertCandidate[];
  dispatchesCreated: number;
  skippedReason: string | null;
  recentDispatches: Array<{
    id: number;
    vaultItemId: number;
    channel: string;
    recipientMasked: string;
    thresholdDays: number;
    daysRemaining: number;
    status: string;
    providerName: string;
    messagePreview: string;
    errorMessage: string | null;
    dispatchedAt: string;
  }>;
}> {
  const [orgRow] = await db
    .select({ id: organizations.id, name: organizations.name, ruc: organizations.ruc })
    .from(organizations)
    .where(eq(organizations.id, params.organizationId))
    .limit(1);

  const prefs = await getSupplierNotificationPreferences({
    organizationId: params.organizationId,
    userId: params.userId,
    fallbackEmail: params.fallbackEmail,
  });

  const items = await db
    .select()
    .from(supplierVaultItems)
    .where(eq(supplierVaultItems.supplierOrgId, params.organizationId));

  const thresholds = [...prefs.alertDaysBefore].sort((a, b) => a - b); // asc: [1, 7, 15, 30]
  const maxThreshold = thresholds[thresholds.length - 1] ?? 30;
  const now = new Date();
  const candidates: EvaluatedAlertCandidate[] = [];

  for (const item of items) {
    if (!item.expiresAt) continue;
    const effectiveStatus = computeVaultItemEffectiveStatus(item.status, item.expiresAt);
    if (effectiveStatus === 'NOT_APPLICABLE') continue;

    const daysRemaining = computeDaysRemaining(item.expiresAt, now);
    if (daysRemaining === null) continue;

    if (daysRemaining <= 0) {
      if (prefs.includeExpiredDigest) {
        candidates.push({
          vaultItemId: item.id,
          title: item.title,
          category: item.category,
          folderCode: item.folderCode,
          expiresAt: item.expiresAt.toISOString(),
          daysRemaining,
          thresholdMatched: 0,
          severity: 'EXPIRED',
        });
      }
      continue;
    }

    if (daysRemaining <= maxThreshold) {
      const matched = thresholds.find((t) => daysRemaining <= t) ?? maxThreshold;
      const severity: EvaluatedAlertCandidate['severity'] =
        daysRemaining <= 7
          ? 'CRITICAL_7D'
          : daysRemaining <= 15
            ? 'WARNING_15D'
            : 'NOTICE_30D';
      candidates.push({
        vaultItemId: item.id,
        title: item.title,
        category: item.category,
        folderCode: item.folderCode,
        expiresAt: item.expiresAt.toISOString(),
        daysRemaining,
        thresholdMatched: matched,
        severity,
      });
    }
  }

  candidates.sort((a, b) => a.daysRemaining - b.daysRemaining);

  let dispatchesCreated = 0;
  let skippedReason: string | null = null;

  if (!params.dryRun && candidates.length > 0) {
    if (!prefs.lopdpOptIn) {
      skippedReason =
        'Consentimiento LOPDP no otorgado: no se enviaron notificaciones externas. Activa el opt-in explícito para recibir alertas por correo o WhatsApp.';
    } else if (!prefs.emailEnabled && !prefs.whatsappEnabled) {
      skippedReason =
        'No tienes ningún canal habilitado (Email o WhatsApp). Activa al menos un canal para despachar alertas.';
    } else {
      const cutoff24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const recent24h = await db
        .select()
        .from(expirationAlertDispatches)
        .where(
          and(
            eq(expirationAlertDispatches.organizationId, params.organizationId),
            gte(expirationAlertDispatches.dispatchedAt, cutoff24h),
          ),
        );

      const sentKeys = new Set(
        recent24h.map((r) => `${r.vaultItemId}:${r.channel}:${r.thresholdDays}`),
      );

      for (const candidate of candidates) {
        const statusPhrase =
          candidate.daysRemaining <= 0
            ? `VENCIDO hace ${Math.abs(candidate.daysRemaining)} día(s)`
            : `vence en ${candidate.daysRemaining} día(s) (${candidate.expiresAt.slice(0, 10)})`;

        const messageText = `Contrata 360 · Alerta de Bóveda (${orgRow?.name ?? 'Empresa'} · RUC ${orgRow?.ruc ?? 'N/A'}): El documento "${candidate.title}" [${candidate.category}] ${statusPhrase}. Renueva el respaldo en tu Bóveda para evitar descalificación en el SOCE.`;

        if (prefs.emailEnabled && prefs.emailAddress) {
          const key = `${candidate.vaultItemId}:EMAIL:${candidate.thresholdMatched}`;
          if (params.forceDispatch || !sentKeys.has(key)) {
            const sendRes = await sendEmailViaResend({
              to: prefs.emailAddress,
              subject: `[Contrata 360] Alerta de vigencia: ${candidate.title}`,
              text: messageText,
            });
            const dispatchStatus = sendRes.ok
              ? 'DISPATCHED'
              : sendRes.provider === 'NONE'
                ? 'QUEUED_NO_PROVIDER'
                : 'FAILED';

            await db.insert(expirationAlertDispatches).values({
              organizationId: params.organizationId,
              userId: params.userId,
              vaultItemId: candidate.vaultItemId,
              channel: 'EMAIL',
              recipientMasked: maskEmail(prefs.emailAddress),
              thresholdDays: candidate.thresholdMatched,
              daysRemaining: candidate.daysRemaining,
              status: dispatchStatus,
              providerName: sendRes.provider,
              messagePreview: messageText.slice(0, 320),
              errorMessage:
                dispatchStatus === 'QUEUED_NO_PROVIDER'
                  ? 'Alerta registrada y lista; configura RESEND_API_KEY en el servidor para envío SMTP/API real.'
                  : (sendRes.error ?? null),
            });
            dispatchesCreated += 1;
          }
        }

        if (prefs.whatsappEnabled && prefs.whatsappPhoneE164) {
          const key = `${candidate.vaultItemId}:WHATSAPP:${candidate.thresholdMatched}`;
          if (params.forceDispatch || !sentKeys.has(key)) {
            const sendRes = await sendWhatsAppViaMetaCloud({
              toE164: prefs.whatsappPhoneE164,
              bodyText: messageText,
            });
            const dispatchStatus = sendRes.ok
              ? 'DISPATCHED'
              : sendRes.provider === 'NONE'
                ? 'QUEUED_NO_PROVIDER'
                : 'FAILED';

            await db.insert(expirationAlertDispatches).values({
              organizationId: params.organizationId,
              userId: params.userId,
              vaultItemId: candidate.vaultItemId,
              channel: 'WHATSAPP',
              recipientMasked: maskPhoneE164(prefs.whatsappPhoneE164),
              thresholdDays: candidate.thresholdMatched,
              daysRemaining: candidate.daysRemaining,
              status: dispatchStatus,
              providerName: sendRes.provider,
              messagePreview: messageText.slice(0, 320),
              errorMessage:
                dispatchStatus === 'QUEUED_NO_PROVIDER'
                  ? 'Alerta registrada y lista; configura WHATSAPP_CLOUD_TOKEN y WHATSAPP_PHONE_NUMBER_ID para envío real.'
                  : (sendRes.error ?? null),
            });
            dispatchesCreated += 1;
          }
        }
      }

      if (dispatchesCreated > 0) {
        await recordAuditEvent({
          organizationId: params.organizationId,
          actorUserId: params.userId,
          actorAreaCode: 'PROVEEDOR_OFERTAS',
          action: 'SUPPLIER_EXPIRATION_ALERTS_EVALUATED',
          entityType: 'expiration_alert_dispatches',
          entityId: String(params.organizationId),
          details: {
            candidatesCount: candidates.length,
            dispatchesCreated,
          },
        });
      }
    }
  }

  const recentRows = await db
    .select()
    .from(expirationAlertDispatches)
    .where(eq(expirationAlertDispatches.organizationId, params.organizationId))
    .orderBy(desc(expirationAlertDispatches.dispatchedAt))
    .limit(20);

  return {
    candidates,
    dispatchesCreated,
    skippedReason,
    recentDispatches: recentRows.map((r) => ({
      id: r.id,
      vaultItemId: r.vaultItemId,
      channel: r.channel,
      recipientMasked: r.recipientMasked,
      thresholdDays: r.thresholdDays,
      daysRemaining: r.daysRemaining,
      status: r.status,
      providerName: r.providerName,
      messagePreview: r.messagePreview,
      errorMessage: r.errorMessage,
      dispatchedAt: r.dispatchedAt.toISOString(),
    })),
  };
}