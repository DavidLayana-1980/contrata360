import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  Calendar,
  Check,
  CheckCheck,
  Clock,
  Mail,
  MessageSquare,
  RefreshCw,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';

interface NativeNotificationItem {
  id: number;
  organizationId: number | null;
  sourceType: string;
  sourceEntityId: string | null;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  title: string;
  body: string;
  dueAt: string | null;
  actionUrl: string | null;
  whatsappUrl: string | null;
  mailtoUrl: string | null;
  isRead: boolean;
  readAt: string | null;
  snoozedUntil: string | null;
  pushDeliveredAt: string | null;
  createdAt: string;
}

interface InboxPayload {
  unreadCount: number;
  webPush: {
    serverEnabled: boolean;
    publicKey: string | null;
    activeSubscriptionsCount: number;
  };
  notifications: NativeNotificationItem[];
  error?: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function isSafeExternalUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.startsWith('https://wa.me/') || url.startsWith('mailto:');
}

function formatSourceLabel(sourceType: string): string {
  switch (sourceType) {
    case 'VAULT_EXPIRY':
      return 'Bóveda Habilitante';
    case 'CONTRACT_GUARANTEE':
      return 'Garantía Contractual';
    case 'PROCESS_TASK':
      return 'Plazo de Expediente';
    default:
      return 'Seguimiento';
  }
}

interface NotificationCenterBellProps {
  organizationId?: number | null;
}

export function NotificationCenterBell({ organizationId }: NotificationCenterBellProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<NativeNotificationItem[]>([]);
  const [showOnlyUnread, setShowOnlyUnread] = useState(false);
  const [webPushServerEnabled, setWebPushServerEnabled] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadInbox = useCallback(
    async (sync = false) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (organizationId) params.set('orgId', String(organizationId));
        params.set('sync', sync ? 'true' : 'false');
        const res = await authFetch(`/api/notifications/inbox?${params.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as InboxPayload;
        setUnreadCount(data.unreadCount ?? 0);
        setNotifications(data.notifications ?? []);
        setWebPushServerEnabled(Boolean(data.webPush?.serverEnabled));
        setVapidPublicKey(data.webPush?.publicKey ?? null);
        setPushSubscribed((data.webPush?.activeSubscriptionsCount ?? 0) > 0);
      } catch {
        // Silencioso en carga de cabecera
      } finally {
        setLoading(false);
      }
    },
    [organizationId],
  );

  useEffect(() => {
    void loadInbox(true);
  }, [loadInbox]);

  const handleSweep = async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/notifications/sweep', {
        method: 'POST',
        body: JSON.stringify({ organizationId: organizationId ?? undefined }),
      });
      const data = (await res.json()) as InboxPayload & {
        sweep?: { createdCount: number; scannedItems: number };
      };
      if (!res.ok) {
        throw new Error(data.error || 'No se pudo actualizar la bandeja.');
      }
      setUnreadCount(data.unreadCount ?? 0);
      setNotifications(data.notifications ?? []);
      setFeedback(
        `Revisión completada: ${data.sweep?.scannedItems ?? 0} registros verificados (${data.sweep?.createdCount ?? 0} aviso(s) nuevos).`,
      );
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : 'Error al revisar alertas.');
    } finally {
      setLoading(false);
    }
  };

  const handleMarkRead = async (id: number, isRead = true) => {
    try {
      const res = await authFetch(`/api/notifications/${id}/read`, {
        method: 'PATCH',
        body: JSON.stringify({ isRead }),
      });
      if (!res.ok) return;
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead } : n)));
      setUnreadCount((prev) => Math.max(0, isRead ? prev - 1 : prev + 1));
    } catch {
      // No-op
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await authFetch('/api/notifications/mark-all-read', { method: 'POST' });
      if (!res.ok) return;
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      // No-op
    }
  };

  const handleSnooze = async (id: number) => {
    try {
      const res = await authFetch(`/api/notifications/${id}/snooze`, {
        method: 'PATCH',
        body: JSON.stringify({ hours: 24 }),
      });
      if (!res.ok) return;
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      setFeedback('Alerta pospuesta por 24 horas.');
    } catch {
      // No-op
    }
  };

  const handleDownloadIcs = async () => {
    setFeedback(null);
    try {
      const qs = organizationId ? `?orgId=${organizationId}` : '';
      const res = await authFetch(`/api/notifications/calendar.ics${qs}`);
      if (!res.ok) {
        throw new Error('No se pudo generar el archivo de calendario (.ics).');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'contrata360-plazos.ics';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback('Calendario .ics descargado. Impórtalo en Thunderbird, Nextcloud, Apple o Google Calendar.');
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : 'Error descargando .ics');
    }
  };

  const handleToggleWebPush = async () => {
    setPushBusy(true);
    setFeedback(null);
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        setFeedback('Tu navegador actual no soporta notificaciones Web Push nativas.');
        return;
      }

      if (pushSubscribed) {
        const reg = await navigator.serviceWorker.getRegistration('/sw.js');
        const sub = await reg?.pushManager.getSubscription();
        const endpoint = sub?.endpoint;
        if (sub) {
          await sub.unsubscribe();
        }
        await authFetch('/api/notifications/push/unsubscribe', {
          method: 'POST',
          body: JSON.stringify({ endpoint }),
        });
        setPushSubscribed(false);
        setFeedback('Avisos Web Push desactivados en este navegador.');
        return;
      }

      if (!webPushServerEnabled || !vapidPublicKey) {
        setFeedback(
          'Define VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY en tu servidor (npx web-push generate-vapid-keys) para habilitar Web Push sin costo.',
        );
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setFeedback('Permiso de notificaciones denegado en el navegador.');
        return;
      }

      const registration = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey.buffer as ArrayBuffer,
      });

      const subJson = subscription.toJSON();
      const res = await authFetch('/api/notifications/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: subJson.endpoint,
          keys: {
            p256dh: subJson.keys?.p256dh ?? '',
            auth: subJson.keys?.auth ?? '',
          },
        }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo registrar este navegador para Web Push.');
      }

      setPushSubscribed(true);
      setFeedback('Notificaciones nativas del navegador activadas (costo $0 por aviso).');
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : 'Error configurando Web Push.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestWebPush = async () => {
    setPushBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/notifications/push/test', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; sent?: number; skippedReason?: string };
      if (data.ok) {
        setFeedback(`Notificación de prueba enviada a ${data.sent ?? 1} navegador(es).`);
      } else {
        setFeedback(
          data.skippedReason === 'VAPID_NOT_CONFIGURED'
            ? 'Configura VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY en el servidor.'
            : 'Activa primero los avisos del navegador en este dispositivo.',
        );
      }
    } catch {
      setFeedback('No se pudo enviar la notificación de prueba.');
    } finally {
      setPushBusy(false);
    }
  };

  const visibleItems = showOnlyUnread
    ? notifications.filter((n) => !n.isRead)
    : notifications;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void loadInbox(false);
        }}
        aria-label="Abrir bandeja de alertas y vencimientos"
        className="relative inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-ec-border bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 whitespace-nowrap shrink-0"
      >
        <Bell className="h-4 w-4" />
        <span className="hidden sm:inline">Alertas</span>
        {unreadCount > 0 && (
          <span className="inline-flex min-w-[20px] items-center justify-center rounded bg-ec-red-600 px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-slate-900/30"
            onClick={() => setOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Centro nativo de mensajes y alertas"
            className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-ec-border bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-ec-border bg-ec-blue-950 px-4 py-3 text-white">
              <div>
                <h2 className="text-sm font-bold tracking-tight">
                  Bandeja Nativa de Plazos y Vencimientos
                </h2>
                <p className="text-[11px] text-ec-blue-100">
                  100% auto-hospedada · Web Push VAPID · Enlaces directos y calendario .ics
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar panel de alertas"
                className="rounded p-1.5 text-ec-blue-100 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleWebPush()}
                  disabled={pushBusy}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold ${
                    pushSubscribed
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-ec-blue-200 bg-white text-ec-blue-900 hover:bg-ec-blue-50'
                  }`}
                >
                  {pushSubscribed ? (
                    <>
                      <BellOff className="h-3.5 w-3.5" />
                      Desactivar Web Push
                    </>
                  ) : (
                    <>
                      <BellRing className="h-3.5 w-3.5" />
                      Activar avisos del navegador
                    </>
                  )}
                </button>

                {pushSubscribed && (
                  <button
                    type="button"
                    onClick={() => void handleTestWebPush()}
                    disabled={pushBusy}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Probar aviso
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleDownloadIcs()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Calendario .ics
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={showOnlyUnread}
                    onChange={(e) => setShowOnlyUnread(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  Solo no leídas ({unreadCount})
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSweep()}
                    disabled={loading}
                    className="inline-flex items-center gap-1 font-medium text-ec-blue-700 hover:underline"
                  >
                    <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                    Revisar ahora
                  </button>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkAllRead()}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-ec-blue-900"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      Leer todas
                    </button>
                  )}
                </div>
              </div>

              {feedback && (
                <div className="rounded border border-ec-blue-200 bg-ec-blue-50 px-2.5 py-1.5 text-[11px] text-ec-blue-900">
                  {feedback}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
              {visibleItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No tienes alertas pendientes en este filtro. El motor revisa automáticamente
                  vencimientos de Bóveda, Garantías y Plazos de Expedientes.
                </div>
              ) : (
                visibleItems.map((item) => {
                  const borderAccent =
                    item.severity === 'CRITICAL'
                      ? 'border-l-ec-red-600'
                      : item.severity === 'WARNING'
                        ? 'border-l-ec-gold-500'
                        : 'border-l-ec-blue-700';

                  return (
                    <article
                      key={item.id}
                      className={`border-l-4 px-4 py-3 ${borderAccent} ${
                        item.isRead ? 'bg-white' : 'bg-ec-blue-50/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            {item.severity === 'CRITICAL' && (
                              <AlertTriangle className="h-3.5 w-3.5 text-ec-red-600" />
                            )}
                            <span>{formatSourceLabel(item.sourceType)}</span>
                            {item.dueAt && (
                              <span className="font-mono text-slate-400">
                                · Límite {item.dueAt.slice(0, 10)}
                              </span>
                            )}
                          </div>
                          <h3 className="mt-0.5 text-xs font-bold text-slate-900">{item.title}</h3>
                        </div>
                        {!item.isRead && (
                          <button
                            type="button"
                            onClick={() => void handleMarkRead(item.id, true)}
                            title="Marcar como leída"
                            className="rounded border border-slate-200 bg-white p-1 text-slate-500 hover:text-emerald-700"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{item.body}</p>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                        {isSafeExternalUrl(item.whatsappUrl) && (
                          <a
                            href={item.whatsappUrl!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-800 hover:bg-emerald-100"
                          >
                            <MessageSquare className="h-3 w-3" />
                            WhatsApp directo
                          </a>
                        )}
                        {isSafeExternalUrl(item.mailtoUrl) && (
                          <a
                            href={item.mailtoUrl!}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Mail className="h-3 w-3" />
                            Abrir correo
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSnooze(item.id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <Clock className="h-3 w-3" />
                          Posponer 24h
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </aside>
        </>
      )}
    </div>
  );
}