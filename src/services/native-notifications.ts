import crypto from 'node:crypto';
import * as webpush from 'web-push';
import { and, desc, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import {
  contractGuarantees,
  nativeNotifications,
  organizationMemberships,
  organizations,
  processes,
  processTasks,
  supplierNotificationPreferences,
  supplierVaultItems,
  users,
  webPushSubscriptions,
} from '../db/schema.ts';
import { computeDaysRemaining } from './vault-folders.ts';

// ============================================================================
// 1. CONFIGURACIÓN WEB PUSH (VAPID — ESTÁNDAR W3C SIN COSTOS POR MENSAJE)
// ============================================================================

let vapidInitialized = false;
let vapidEnabled = false;

function ensureVapidConfigured(): boolean {
  if (vapidInitialized) return vapidEnabled;
  vapidInitialized = true;

  const publicKey = process.env['VAPID_PUBLIC_KEY']?.trim() || '';
  const privateKey = process.env['VAPID_PRIVATE_KEY']?.trim() || '';
  const subject = process.env['VAPID_SUBJECT']?.trim() || 'mailto:alertas@contrata360.local';

  if (publicKey.length >= 20 && privateKey.length >= 20) {
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      vapidEnabled = true;
    } catch (error) {
      console.warn('[Contrata 360] Claves VAPID inválidas; Web Push desactivado:', error);
      vapidEnabled = false;
    }
  } else {
    vapidEnabled = false;
  }

  return vapidEnabled;
}

export function getWebPushPublicConfig(): {
  enabled: boolean;
  publicKey: string | null;
} {
  const enabled = ensureVapidConfigured();
  return {
    enabled,
    publicKey: enabled ? process.env['VAPID_PUBLIC_KEY']?.trim() || null : null,
  };
}

// ============================================================================
// 2. ENLACES DIRECTOS GRATUITOS (wa.me, mailto:) Y CALENDARIO RFC 5545 (.ics)
// ============================================================================

export function buildWhatsAppDirectUrl(
  phoneE164: string | null | undefined,
  message: string,
): string | null {
  const digits = (phoneE164 ?? '').replace(/\D/g, '');
  const trimmedMsg = message.trim().slice(0, 1200);
  if (!trimmedMsg) return null;
  if (digits.length >= 10 && digits.length <= 15) {
    return `https://wa.me/${digits}?text=${encodeURIComponent(trimmedMsg)}`;
  }
  return `https://wa.me/?text=${encodeURIComponent(trimmedMsg)}`;
}

export function buildMailtoDirectUrl(
  email: string | null | undefined,
  subject: string,
  body: string,
): string {
  const safeEmail = (email ?? '').trim().replace(/[\r\n]/g, '');
  const safeSubject = subject.trim().slice(0, 180);
  const safeBody = body.trim().slice(0, 1800);
  return `mailto:${encodeURIComponent(safeEmail)}?subject=${encodeURIComponent(safeSubject)}&body=${encodeURIComponent(safeBody)}`;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsUtcTimestamp(date: Date): string {
  const iso = date.toISOString();
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function formatIcsDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

export interface IcsCalendarEventInput {
  uid: string;
  summary: string;
  description: string;
  dueAt: Date;
  categories?: string;
}

export function buildIcsCalendarDocument(
  events: IcsCalendarEventInput[],
  calendarName = 'Contrata 360 — Plazos y Vencimientos',
): string {
  const nowStamp = formatIcsUtcTimestamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Contrata 360//Alertas Nativas LOSNCP//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    'X-WR-TIMEZONE:America/Guayaquil',
  ];

  for (const ev of events) {
    const startDay = formatIcsDateOnly(ev.dueAt);
    const endDate = new Date(ev.dueAt.getTime() + 24 * 60 * 60 * 1000);
    const endDay = formatIcsDateOnly(endDate);
    const safeUid = `${ev.uid.replace(/[^a-zA-Z0-9._-]/g, '_')}@contrata360.local`;

    lines.push(
      'BEGIN:VEVENT',
      `UID:${safeUid}`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${startDay}`,
      `DTEND;VALUE=DATE:${endDay}`,
      `SUMMARY:${escapeIcsText(ev.summary)}`,
      `DESCRIPTION:${escapeIcsText(ev.description)}`,
      ...(ev.categories ? [`CATEGORIES:${escapeIcsText(ev.categories)}`] : []),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P3D',
      `DESCRIPTION:${escapeIcsText(`Recordatorio 72h: ${ev.summary}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      `DESCRIPTION:${escapeIcsText(`Recordatorio 24h: ${ev.summary}`)}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

// ============================================================================
// 3. GESTIÓN DE SUSCRIPCIONES Y ENVÍO WEB PUSH (VAPID)
// ============================================================================

export function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function saveWebPushSubscription(params: {
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}) {
  if (!isValidPushEndpoint(params.endpoint)) {
    throw new Error('El endpoint de notificación Web Push no es un destino HTTPS válido.');
  }

  const now = new Date();
  const [existing] = await db
    .select()
    .from(webPushSubscriptions)
    .where(
      and(
        eq(webPushSubscriptions.userId, params.userId),
        eq(webPushSubscriptions.endpoint, params.endpoint),
      ),
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(webPushSubscriptions)
      .set({
        p256dh: params.p256dh,
        auth: params.auth,
        userAgent: params.userAgent ?? existing.userAgent,
        isActive: true,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(webPushSubscriptions.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(webPushSubscriptions)
    .values({
      userId: params.userId,
      endpoint: params.endpoint,
      p256dh: params.p256dh,
      auth: params.auth,
      userAgent: params.userAgent ?? null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return created;
}

export async function deactivateWebPushSubscription(userId: number, endpoint?: string) {
  const now = new Date();
  if (endpoint) {
    await db
      .update(webPushSubscriptions)
      .set({ isActive: false, updatedAt: now })
      .where(
        and(eq(webPushSubscriptions.userId, userId), eq(webPushSubscriptions.endpoint, endpoint)),
      );
    return;
  }
  await db
    .update(webPushSubscriptions)
    .set({ isActive: false, updatedAt: now })
    .where(eq(webPushSubscriptions.userId, userId));
}

export async function sendWebPushToUser(
  userId: number,
  payload: { title: string; body: string; url?: string; tag?: string },
): Promise<{ sent: number; failed: number; skippedReason?: string }> {
  if (!ensureVapidConfigured()) {
    return { sent: 0, failed: 0, skippedReason: 'VAPID_NOT_CONFIGURED' };
  }

  const subs = await db
    .select()
    .from(webPushSubscriptions)
    .where(and(eq(webPushSubscriptions.userId, userId), eq(webPushSubscriptions.isActive, true)));

  if (subs.length === 0) {
    return { sent: 0, failed: 0, skippedReason: 'NO_ACTIVE_SUBSCRIPTIONS' };
  }

  let sent = 0;
  let failed = 0;
  const serialized = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/',
    tag: payload.tag || 'contrata360-alert',
  });

  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        serialized,
        { TTL: 60 * 60 * 12 },
      );
      sent += 1;
      await db
        .update(webPushSubscriptions)
        .set({ lastDeliveredAt: new Date(), lastError: null, updatedAt: new Date() })
        .where(eq(webPushSubscriptions.id, sub.id));
    } catch (error: unknown) {
      failed += 1;
      const statusCode =
        typeof error === 'object' && error !== null && 'statusCode' in error
          ? Number((error as { statusCode?: unknown }).statusCode)
          : 0;
      const errMsg = error instanceof Error ? error.message.slice(0, 240) : 'Error Web Push';
      const gone = statusCode === 404 || statusCode === 410;
      await db
        .update(webPushSubscriptions)
        .set({
          isActive: gone ? false : sub.isActive,
          lastError: errMsg,
          updatedAt: new Date(),
        })
        .where(eq(webPushSubscriptions.id, sub.id));
    }
  }

  return { sent, failed };
}

// ============================================================================
// 4. SINCRONIZACIÓN UNIFICADA DE ALERTAS NATIVAS (BÓVEDA + GARANTÍAS + PLAZOS)
// ============================================================================

export interface UpsertNativeNotificationInput {
  userId: number;
  organizationId: number | null;
  dedupeKey: string;
  sourceType: 'VAULT_EXPIRY' | 'CONTRACT_GUARANTEE' | 'PROCESS_TASK' | 'SYSTEM';
  sourceEntityId?: string | null;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  title: string;
  body: string;
  dueAt?: Date | null;
  actionUrl?: string | null;
  whatsappUrl?: string | null;
  mailtoUrl?: string | null;
  sendPushIfNew?: boolean;
}

export async function upsertNativeNotification(
  input: UpsertNativeNotificationInput,
): Promise<{ created: boolean; pushSent: number; row: typeof nativeNotifications.$inferSelect }> {
  const now = new Date();
  const [existing] = await db
    .select()
    .from(nativeNotifications)
    .where(
      and(
        eq(nativeNotifications.userId, input.userId),
        eq(nativeNotifications.dedupeKey, input.dedupeKey),
      ),
    )
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(nativeNotifications)
      .set({
        severity: input.severity,
        title: input.title,
        body: input.body,
        dueAt: input.dueAt ?? existing.dueAt,
        whatsappUrl: input.whatsappUrl ?? existing.whatsappUrl,
        mailtoUrl: input.mailtoUrl ?? existing.mailtoUrl,
        updatedAt: now,
      })
      .where(eq(nativeNotifications.id, existing.id))
      .returning();
    return { created: false, pushSent: 0, row: updated };
  }

  const [created] = await db
    .insert(nativeNotifications)
    .values({
      userId: input.userId,
      organizationId: input.organizationId,
      dedupeKey: input.dedupeKey,
      sourceType: input.sourceType,
      sourceEntityId: input.sourceEntityId ?? null,
      severity: input.severity,
      title: input.title,
      body: input.body,
      dueAt: input.dueAt ?? null,
      actionUrl: input.actionUrl ?? '/',
      whatsappUrl: input.whatsappUrl ?? null,
      mailtoUrl: input.mailtoUrl ?? null,
      isRead: false,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  let pushSent = 0;
  if (input.sendPushIfNew && (input.severity === 'CRITICAL' || input.severity === 'WARNING')) {
    const pushOutcome = await sendWebPushToUser(input.userId, {
      title: input.title,
      body: input.body,
      url: input.actionUrl ?? '/',
      tag: input.dedupeKey,
    });
    pushSent = pushOutcome.sent;
    if (pushSent > 0) {
      await db
        .update(nativeNotifications)
        .set({ pushDeliveredAt: new Date() })
        .where(eq(nativeNotifications.id, created.id));
    }
  }

  return { created: true, pushSent, row: created };
}

export async function syncNativeNotificationsForUser(params: {
  userId: number;
  organizationId?: number | null;
  sendPush?: boolean;
}): Promise<{ createdCount: number; pushSentCount: number; scannedItems: number }> {
  const [userRow] = await db
    .select({ id: users.id, email: users.email, fullName: users.fullName })
    .from(users)
    .where(eq(users.id, params.userId))
    .limit(1);

  if (!userRow) {
    return { createdCount: 0, pushSentCount: 0, scannedItems: 0 };
  }

  const memberships = await db
    .select({
      organizationId: organizationMemberships.organizationId,
    })
    .from(organizationMemberships)
    .where(
      and(
        eq(organizationMemberships.userId, params.userId),
        eq(organizationMemberships.isActive, true),
      ),
    );

  const allowedOrgIds = Array.from(
    new Set(
      memberships
        .map((m) => m.organizationId)
        .filter((id) => !params.organizationId || id === params.organizationId),
    ),
  );

  let createdCount = 0;
  let pushSentCount = 0;
  let scannedItems = 0;

  if (allowedOrgIds.length > 0) {
    const [orgRows, prefRows, vaultRows, guaranteeRows] = await Promise.all([
      db.select().from(organizations).where(inArray(organizations.id, allowedOrgIds)),
      db
        .select()
        .from(supplierNotificationPreferences)
        .where(
          and(
            eq(supplierNotificationPreferences.userId, params.userId),
            inArray(supplierNotificationPreferences.organizationId, allowedOrgIds),
          ),
        ),
      db
        .select()
        .from(supplierVaultItems)
        .where(inArray(supplierVaultItems.supplierOrgId, allowedOrgIds)),
      db
        .select({
          id: contractGuarantees.id,
          processId: contractGuarantees.processId,
          organizationId: contractGuarantees.organizationId,
          guaranteeType: contractGuarantees.guaranteeType,
          policyNumber: contractGuarantees.policyNumber,
          issuerName: contractGuarantees.issuerName,
          expiresAt: contractGuarantees.expiresAt,
          renewalAlertDays: contractGuarantees.renewalAlertDays,
          status: contractGuarantees.status,
          processCode: processes.code,
          processTitle: processes.title,
        })
        .from(contractGuarantees)
        .innerJoin(processes, eq(contractGuarantees.processId, processes.id))
        .where(
          and(
            inArray(contractGuarantees.organizationId, allowedOrgIds),
            eq(contractGuarantees.status, 'ACTIVE'),
          ),
        ),
    ]);

    const orgById = new Map(orgRows.map((o) => [o.id, o]));
    const prefByOrgId = new Map(prefRows.map((p) => [p.organizationId, p]));

    // 1) Vencimientos de Bóveda Habilitante (SRI, IESS, RUP, Nombramientos, etc.)
    for (const item of vaultRows) {
      if (!item.expiresAt) continue;
      scannedItems += 1;
      const days = computeDaysRemaining(item.expiresAt);
      if (days === null || days > 30) continue;

      const org = orgById.get(item.supplierOrgId);
      const pref = prefByOrgId.get(item.supplierOrgId);
      const orgName = org?.name ?? `Organización #${item.supplierOrgId}`;
      const expiresDateStr = item.expiresAt.toISOString().slice(0, 10);
      const severity: 'CRITICAL' | 'WARNING' | 'INFO' =
        days < 0 || days <= 3 ? 'CRITICAL' : days <= 10 ? 'WARNING' : 'INFO';
      const bucket = days < 0 ? 'EXPIRED' : days <= 3 ? 'D3' : days <= 10 ? 'D10' : 'D30';

      const title =
        days < 0
          ? `Documento vencido (${item.category}): ${item.title}`
          : `Vence en ${days} día(s) (${item.category}): ${item.title}`;
      const body =
        days < 0
          ? `${orgName}: el documento "${item.title}" venció el ${expiresDateStr}. Renuévalo en tu Bóveda para evitar descalificación en el SOCE.`
          : `${orgName}: el documento "${item.title}" vence el ${expiresDateStr} (${days} día(s) restantes). Programa su renovación anticipada.`;

      const targetEmail = pref?.emailAddress || userRow.email;
      const result = await upsertNativeNotification({
        userId: params.userId,
        organizationId: item.supplierOrgId,
        dedupeKey: `vault:${item.id}:${bucket}:${expiresDateStr}`,
        sourceType: 'VAULT_EXPIRY',
        sourceEntityId: String(item.id),
        severity,
        title,
        body,
        dueAt: item.expiresAt,
        actionUrl: '/',
        whatsappUrl: buildWhatsAppDirectUrl(pref?.whatsappPhoneE164, `${title}\n${body}`),
        mailtoUrl: buildMailtoDirectUrl(targetEmail, `[Contrata 360] ${title}`, body),
        sendPushIfNew: params.sendPush ?? false,
      });
      if (result.created) createdCount += 1;
      pushSentCount += result.pushSent;
    }

    // 2) Vencimientos de Garantías Contractuales (Art. 73–76 LOSNCP)
    for (const g of guaranteeRows) {
      scannedItems += 1;
      const days = computeDaysRemaining(g.expiresAt);
      const threshold = Math.max(g.renewalAlertDays || 15, 15);
      if (days === null || days > threshold) continue;

      const expiresDateStr = g.expiresAt.toISOString().slice(0, 10);
      const severity: 'CRITICAL' | 'WARNING' = days <= 5 ? 'CRITICAL' : 'WARNING';
      const bucket = days < 0 ? 'EXPIRED' : days <= 5 ? 'D5' : 'D15';
      const title =
        days < 0
          ? `Garantía vencida (${g.policyNumber}) — ${g.processCode}`
          : `Garantía próxima a vencer en ${days} día(s) — ${g.processCode}`;
      const body = `Póliza ${g.policyNumber} (${g.issuerName}) del proceso "${g.processTitle}" vence el ${expiresDateStr}. Gestiona su renovación o devolución conforme a LOSNCP.`;

      const result = await upsertNativeNotification({
        userId: params.userId,
        organizationId: g.organizationId,
        dedupeKey: `guarantee:${g.id}:${bucket}:${expiresDateStr}`,
        sourceType: 'CONTRACT_GUARANTEE',
        sourceEntityId: String(g.id),
        severity,
        title,
        body,
        dueAt: g.expiresAt,
        actionUrl: '/',
        whatsappUrl: buildWhatsAppDirectUrl(null, `${title}\n${body}`),
        mailtoUrl: buildMailtoDirectUrl(userRow.email, `[Contrata 360] ${title}`, body),
        sendPushIfNew: params.sendPush ?? false,
      });
      if (result.created) createdCount += 1;
      pushSentCount += result.pushSent;
    }
  }

  // 3) Tareas de expedientes asignadas al usuario con plazo legal o SLA próximo / vencido
  const pendingTasks = await db
    .select({
      id: processTasks.id,
      processId: processTasks.processId,
      title: processTasks.title,
      slaDueAt: processTasks.slaDueAt,
      legalDueAt: processTasks.legalDueAt,
      status: processTasks.status,
      processCode: processes.code,
      organizationId: processes.organizationId,
    })
    .from(processTasks)
    .innerJoin(processes, eq(processTasks.processId, processes.id))
    .where(
      and(
        eq(processTasks.assignedUserId, params.userId),
        ne(processTasks.status, 'COMPLETED'),
      ),
    );

  for (const task of pendingTasks) {
    const dueDate = task.legalDueAt ?? task.slaDueAt;
    if (!dueDate) continue;
    scannedItems += 1;
    const days = computeDaysRemaining(dueDate);
    if (days === null || days > 5) continue;

    const dueDateStr = dueDate.toISOString().slice(0, 10);
    const severity: 'CRITICAL' | 'WARNING' = days <= 1 ? 'CRITICAL' : 'WARNING';
    const bucket = days < 0 ? 'OVERDUE' : days <= 1 ? 'D1' : 'D5';
    const title =
      days < 0
        ? `Plazo vencido en ${task.processCode}: ${task.title}`
        : `Plazo próximo (${days}d) en ${task.processCode}: ${task.title}`;
    const body = `La actividad "${task.title}" del expediente ${task.processCode} tiene fecha límite ${dueDateStr}. Registra su cumplimiento para preservar el Doble Reloj.`;

    const result = await upsertNativeNotification({
      userId: params.userId,
      organizationId: task.organizationId,
      dedupeKey: `task:${task.id}:${bucket}:${dueDateStr}`,
      sourceType: 'PROCESS_TASK',
      sourceEntityId: String(task.id),
      severity,
      title,
      body,
      dueAt: dueDate,
      actionUrl: '/',
      whatsappUrl: buildWhatsAppDirectUrl(null, `${title}\n${body}`),
      mailtoUrl: buildMailtoDirectUrl(userRow.email, `[Contrata 360] ${title}`, body),
      sendPushIfNew: params.sendPush ?? false,
    });
    if (result.created) createdCount += 1;
    pushSentCount += result.pushSent;
  }

  return { createdCount, pushSentCount, scannedItems };
}

export async function getUserNotificationInbox(params: {
  userId: number;
  organizationId?: number | null;
  includeRead?: boolean;
}) {
  const now = new Date();
  const baseConditions = [eq(nativeNotifications.userId, params.userId)];
  if (params.organizationId) {
    baseConditions.push(
      or(
        eq(nativeNotifications.organizationId, params.organizationId),
        isNull(nativeNotifications.organizationId),
      )!,
    );
  }
  if (!params.includeRead) {
    baseConditions.push(eq(nativeNotifications.isRead, false));
  }

  const [rows, activeSubs] = await Promise.all([
    db
      .select()
      .from(nativeNotifications)
      .where(and(...baseConditions))
      .orderBy(desc(nativeNotifications.createdAt))
      .limit(80),
    db
      .select({ id: webPushSubscriptions.id, endpoint: webPushSubscriptions.endpoint })
      .from(webPushSubscriptions)
      .where(
        and(
          eq(webPushSubscriptions.userId, params.userId),
          eq(webPushSubscriptions.isActive, true),
        ),
      ),
  ]);

  const visibleRows = rows.filter(
    (r) => !r.snoozedUntil || r.snoozedUntil.getTime() <= now.getTime(),
  );

  const unreadCount = visibleRows.filter((r) => !r.isRead).length;
  const pushConfig = getWebPushPublicConfig();

  return {
    unreadCount,
    webPush: {
      serverEnabled: pushConfig.enabled,
      publicKey: pushConfig.publicKey,
      activeSubscriptionsCount: activeSubs.length,
    },
    notifications: visibleRows.map((r) => ({
      id: r.id,
      organizationId: r.organizationId,
      sourceType: r.sourceType,
      sourceEntityId: r.sourceEntityId,
      severity: r.severity as 'CRITICAL' | 'WARNING' | 'INFO',
      title: r.title,
      body: r.body,
      dueAt: r.dueAt ? r.dueAt.toISOString() : null,
      actionUrl: r.actionUrl,
      whatsappUrl: r.whatsappUrl,
      mailtoUrl: r.mailtoUrl,
      isRead: r.isRead,
      readAt: r.readAt ? r.readAt.toISOString() : null,
      snoozedUntil: r.snoozedUntil ? r.snoozedUntil.toISOString() : null,
      pushDeliveredAt: r.pushDeliveredAt ? r.pushDeliveredAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function buildUserIcsCalendar(params: {
  userId: number;
  organizationId?: number | null;
}): Promise<string> {
  await syncNativeNotificationsForUser({
    userId: params.userId,
    organizationId: params.organizationId,
    sendPush: false,
  });

  const conditions = [eq(nativeNotifications.userId, params.userId)];
  if (params.organizationId) {
    conditions.push(eq(nativeNotifications.organizationId, params.organizationId));
  }

  const rows = await db
    .select()
    .from(nativeNotifications)
    .where(and(...conditions))
    .orderBy(desc(nativeNotifications.createdAt))
    .limit(100);

  const events: IcsCalendarEventInput[] = rows
    .filter((r) => r.dueAt !== null)
    .map((r) => ({
      uid: `c360-${r.id}-${crypto.createHash('sha1').update(r.dedupeKey).digest('hex').slice(0, 8)}`,
      summary: r.title,
      description: r.body,
      dueAt: r.dueAt!,
      categories: r.sourceType,
    }));

  return buildIcsCalendarDocument(events);
}

// ============================================================================
// 5. PROGRAMADOR INTERNO AUTO-HOSPEDADO (CON ADVISORY LOCK EN POSTGRESQL)
// ============================================================================

const SCHEDULER_ADVISORY_LOCK_KEY = 360202601;

export async function runGlobalScheduledNotificationSweep(): Promise<void> {
  let client;
  try {
    client = await pool.connect();
    const lockRes = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [SCHEDULER_ADVISORY_LOCK_KEY],
    );
    if (!lockRes.rows[0]?.locked) {
      return;
    }

    const userRows = await db.select({ id: users.id }).from(users).limit(500);
    for (const u of userRows) {
      await syncNativeNotificationsForUser({
        userId: u.id,
        sendPush: true,
      });
    }
  } catch (error) {
    console.warn('[Contrata 360] Barrido programado de alertas omitido:', error);
  } finally {
    if (client) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [SCHEDULER_ADVISORY_LOCK_KEY]);
      } catch {
        // Ignorar si la conexión se cerró
      }
      client.release();
    }
  }
}

export function startNativeNotificationScheduler(): () => void {
  const intervalMs = Math.max(
    5 * 60 * 1000,
    Number(process.env['ALERT_SWEEP_INTERVAL_MINUTES'] || 60) * 60 * 1000,
  );

  const initialTimer = setTimeout(() => {
    void runGlobalScheduledNotificationSweep();
  }, 45_000);
  initialTimer.unref();

  const periodicTimer = setInterval(() => {
    void runGlobalScheduledNotificationSweep();
  }, intervalMs);
  periodicTimer.unref();

  return () => {
    clearTimeout(initialTimer);
    clearInterval(periodicTimer);
  };
}