import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { nativeNotifications } from '../db/schema.ts';
import { getOrCreateUser } from '../db/users.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { assertUserCanAccessOrg } from '../services/entitlements.ts';
import {
  buildUserIcsCalendar,
  deactivateWebPushSubscription,
  getUserNotificationInbox,
  saveWebPushSubscription,
  sendWebPushToUser,
  syncNativeNotificationsForUser,
} from '../services/native-notifications.ts';

export const notificationsRouter = Router();

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

notificationsRouter.get('/inbox', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const orgId = parsePositiveInt(req.query['orgId']);
    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso sobre esta organización.' });
        return;
      }
    }

    const includeRead = String(req.query['includeRead'] ?? 'true') !== 'false';
    const shouldSync = String(req.query['sync'] ?? 'true') !== 'false';

    if (shouldSync) {
      await syncNativeNotificationsForUser({
        userId: dbUser.id,
        organizationId: orgId,
        sendPush: false,
      });
    }

    const inbox = await getUserNotificationInbox({
      userId: dbUser.id,
      organizationId: orgId,
      includeRead,
    });

    res.json(inbox);
  } catch (error: unknown) {
    console.error('Error en GET /api/notifications/inbox:', error);
    res.status(500).json({ error: 'No se pudo cargar la bandeja interna de alertas.' });
  }
});

notificationsRouter.post('/sweep', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const orgId = parsePositiveInt(req.body?.organizationId);

    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso sobre esta organización.' });
        return;
      }
    }

    const sweep = await syncNativeNotificationsForUser({
      userId: dbUser.id,
      organizationId: orgId,
      sendPush: true,
    });

    const inbox = await getUserNotificationInbox({
      userId: dbUser.id,
      organizationId: orgId,
      includeRead: true,
    });

    res.json({ sweep, ...inbox });
  } catch (error: unknown) {
    console.error('Error en POST /api/notifications/sweep:', error);
    res.status(500).json({ error: 'No se pudo ejecutar la revisión de alertas.' });
  }
});

notificationsRouter.patch('/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const id = parsePositiveInt(req.params['id']);
    if (!id) {
      res.status(400).json({ error: 'Identificador de notificación inválido.' });
      return;
    }

    const isRead = req.body?.isRead !== false;
    const now = new Date();
    const [updated] = await db
      .update(nativeNotifications)
      .set({
        isRead,
        readAt: isRead ? now : null,
        updatedAt: now,
      })
      .where(and(eq(nativeNotifications.id, id), eq(nativeNotifications.userId, dbUser.id)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Notificación no encontrada.' });
      return;
    }

    res.json({ ok: true, id: updated.id, isRead: updated.isRead });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/notifications/:id/read:', error);
    res.status(500).json({ error: 'No se pudo actualizar el estado de lectura.' });
  }
});

notificationsRouter.post('/mark-all-read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const now = new Date();
    await db
      .update(nativeNotifications)
      .set({ isRead: true, readAt: now, updatedAt: now })
      .where(and(eq(nativeNotifications.userId, dbUser.id), eq(nativeNotifications.isRead, false)));

    res.json({ ok: true });
  } catch (error: unknown) {
    console.error('Error en POST /api/notifications/mark-all-read:', error);
    res.status(500).json({ error: 'No se pudieron marcar todas las notificaciones como leídas.' });
  }
});

const snoozeSchema = z.object({
  hours: z.number().int().min(1).max(168).default(24),
});

notificationsRouter.patch('/:id/snooze', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const id = parsePositiveInt(req.params['id']);
    if (!id) {
      res.status(400).json({ error: 'Identificador inválido.' });
      return;
    }

    const parsed = snoozeSchema.safeParse(req.body ?? {});
    const hours = parsed.success ? parsed.data.hours : 24;
    const snoozedUntil = new Date(Date.now() + hours * 60 * 60 * 1000);

    const [updated] = await db
      .update(nativeNotifications)
      .set({ snoozedUntil, updatedAt: new Date() })
      .where(and(eq(nativeNotifications.id, id), eq(nativeNotifications.userId, dbUser.id)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Notificación no encontrada.' });
      return;
    }

    res.json({ ok: true, id: updated.id, snoozedUntil: snoozedUntil.toISOString() });
  } catch (error: unknown) {
    console.error('Error en PATCH /api/notifications/:id/snooze:', error);
    res.status(500).json({ error: 'No se pudo posponer la notificación.' });
  }
});

notificationsRouter.get('/calendar.ics', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const orgId = parsePositiveInt(req.query['orgId']);

    if (orgId) {
      const access = await assertUserCanAccessOrg(dbUser.id, orgId);
      if (!access.allowed) {
        res.status(403).json({ error: 'No tienes permiso sobre esta organización.' });
        return;
      }
    }

    const ics = await buildUserIcsCalendar({
      userId: dbUser.id,
      organizationId: orgId,
    });

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="contrata360-plazos.ics"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(ics);
  } catch (error: unknown) {
    console.error('Error en GET /api/notifications/calendar.ics:', error);
    res.status(500).json({ error: 'No se pudo generar el calendario .ics de plazos.' });
  }
});

const subscribePushSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({
    p256dh: z.string().min(10).max(500),
    auth: z.string().min(6).max(500),
  }),
});

notificationsRouter.post('/push/subscribe', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const parsed = subscribePushSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Suscripción Web Push inválida.',
      });
      return;
    }

    const saved = await saveWebPushSubscription({
      userId: dbUser.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 260) || null,
    });

    res.status(201).json({ ok: true, id: saved.id });
  } catch (error: unknown) {
    console.error('Error en POST /api/notifications/push/subscribe:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'No se pudo registrar la suscripción Web Push.',
    });
  }
});

notificationsRouter.post('/push/unsubscribe', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : undefined;
    await deactivateWebPushSubscription(dbUser.id, endpoint);
    res.json({ ok: true });
  } catch (error: unknown) {
    console.error('Error en POST /api/notifications/push/unsubscribe:', error);
    res.status(500).json({ error: 'No se pudo desactivar la suscripción Web Push.' });
  }
});

notificationsRouter.post('/push/test', requireAuth, async (req: AuthRequest, res) => {
  try {
    const identity = req.user!;
    const dbUser = await getOrCreateUser(identity.uid, identity.email, identity.name);

    const outcome = await sendWebPushToUser(dbUser.id, {
      title: 'Contrata 360 — Aviso de prueba activo',
      body: 'Las alertas nativas del navegador (Web Push) están operativas sin costo por mensaje.',
      url: '/',
      tag: 'contrata360-test',
    });

    res.json({ ok: outcome.sent > 0, ...outcome });
  } catch (error: unknown) {
    console.error('Error en POST /api/notifications/push/test:', error);
    res.status(500).json({ error: 'No se pudo enviar la notificación de prueba.' });
  }
});