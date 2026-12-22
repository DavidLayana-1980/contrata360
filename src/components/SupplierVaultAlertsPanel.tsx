import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  EvaluatedAlertCandidateDto,
  ExpirationAlertDispatchDto,
  NotificationPreferencesDto,
  VaultExpiryDashboardDto,
} from '../types/block5.ts';

interface SupplierVaultAlertsPanelProps {
  organizationId: number;
  organizationName: string;
  expiryDashboard: VaultExpiryDashboardDto | null;
  onJumpToReplaceItem?: (itemId: number) => void;
}

const THRESHOLD_OPTIONS = [30, 15, 7, 1];

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateOnly(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function renderDispatchStatus(status: string) {
  if (status === 'DISPATCHED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Enviada
      </span>
    );
  }
  if (status === 'QUEUED_NO_PROVIDER') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-ec-blue-800">
        <Clock className="h-3.5 w-3.5" />
        Registrada (sin proveedor activo)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ec-red-700">
      <AlertOctagon className="h-3.5 w-3.5" />
      Error de envío
    </span>
  );
}

export function SupplierVaultAlertsPanel({
  organizationId,
  organizationName,
  expiryDashboard,
  onJumpToReplaceItem,
}: SupplierVaultAlertsPanelProps) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [evaluating, setEvaluating] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreferencesDto | null>(null);
  const [candidates, setCandidates] = useState<EvaluatedAlertCandidateDto[]>([]);
  const [dispatches, setDispatches] = useState<ExpirationAlertDispatchDto[]>([]);

  const [lopdpOptIn, setLopdpOptIn] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [emailAddress, setEmailAddress] = useState('');
  const [whatsappEnabled, setWhatsappEnabled] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [alertDaysBefore, setAlertDaysBefore] = useState<number[]>([30, 15, 7, 1]);
  const [includeExpiredDigest, setIncludeExpiredDigest] = useState(true);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadPreferences = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await authFetch(
        `/api/supplier/notifications/preferences?orgId=${organizationId}`,
      );
      const payload = (await res.json()) as {
        preferences?: NotificationPreferencesDto;
        candidates?: EvaluatedAlertCandidateDto[];
        recentDispatches?: ExpirationAlertDispatchDto[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudieron cargar las preferencias de alertas.');
      }
      if (payload.preferences) {
        const p = payload.preferences;
        setPrefs(p);
        setLopdpOptIn(p.lopdpOptIn);
        setEmailEnabled(p.emailEnabled);
        setEmailAddress(p.emailAddress ?? '');
        setWhatsappEnabled(p.whatsappEnabled);
        setWhatsappPhone(p.whatsappPhoneE164 ?? '');
        setAlertDaysBefore(p.alertDaysBefore.length > 0 ? p.alertDaysBefore : [30, 15, 7, 1]);
        setIncludeExpiredDigest(p.includeExpiredDigest);
      }
      setCandidates(payload.candidates ?? []);
      setDispatches(payload.recentDispatches ?? []);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error consultando alertas de vencimiento.');
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void loadPreferences();
  }, [loadPreferences]);

  const toggleThreshold = (days: number) => {
    setAlertDaysBefore((prev) => {
      if (prev.includes(days)) {
        if (prev.length === 1) return prev;
        return prev.filter((d) => d !== days);
      }
      return [...prev, days].sort((a, b) => b - a);
    });
  };

  const handleLopdpToggle = (checked: boolean) => {
    setLopdpOptIn(checked);
    if (!checked) {
      setEmailEnabled(false);
      setWhatsappEnabled(false);
    }
  };

  const handleSavePreferences = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/supplier/notifications/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          organizationId,
          lopdpOptIn,
          emailEnabled: lopdpOptIn ? emailEnabled : false,
          emailAddress: emailAddress.trim() || null,
          whatsappEnabled: lopdpOptIn ? whatsappEnabled : false,
          whatsappPhone: whatsappPhone.trim() || null,
          alertDaysBefore,
          includeExpiredDigest,
        }),
      });
      const payload = (await res.json()) as {
        preferences?: NotificationPreferencesDto;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudieron guardar las preferencias.');
      }
      if (payload.preferences) {
        setPrefs(payload.preferences);
        setWhatsappPhone(payload.preferences.whatsappPhoneE164 ?? '');
      }
      setSuccessMsg(
        lopdpOptIn
          ? 'Preferencias de alertas y consentimiento LOPDP guardados con trazabilidad de auditoría.'
          : 'Consentimiento LOPDP revocado: se desactivaron todos los canales externos de notificación.',
      );
      await loadPreferences();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error guardando preferencias.');
    } finally {
      setSaving(false);
    }
  };

  const handleEvaluateNow = async (forceDispatch = false) => {
    setEvaluating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/supplier/notifications/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          dryRun: false,
          forceDispatch,
        }),
      });
      const payload = (await res.json()) as {
        candidates?: EvaluatedAlertCandidateDto[];
        dispatchesCreated?: number;
        skippedReason?: string | null;
        recentDispatches?: ExpirationAlertDispatchDto[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo ejecutar la evaluación de alertas.');
      }
      setCandidates(payload.candidates ?? []);
      setDispatches(payload.recentDispatches ?? []);
      if (payload.skippedReason) {
        setErrorMsg(payload.skippedReason);
      } else if ((payload.candidates?.length ?? 0) === 0) {
        setSuccessMsg(
          'Evaluación completada: no hay documentos vencidos ni próximos a vencer dentro de tus umbrales configurados.',
        );
      } else if ((payload.dispatchesCreated ?? 0) === 0) {
        setSuccessMsg(
          `Se detectaron ${payload.candidates?.length ?? 0} documento(s) en ventana de alerta, pero ya fueron notificados en las últimas 24 horas (control anti-duplicados).`,
        );
      } else {
        setSuccessMsg(
          `Evaluación ejecutada: se procesaron ${payload.dispatchesCreated} notificación(es) para ${payload.candidates?.length ?? 0} documento(s) en riesgo.`,
        );
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error despachando alertas.');
    } finally {
      setEvaluating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Tablero de Vigencias Automáticas */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ec-blue-950">
              <Bell className="h-4 w-4 text-ec-blue-800" />
              Tablero de Vigencias y Vencimientos Automáticos · {organizationName}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              Control preventivo de certificados periódicos (SRI/IESS 30 días, Perfil de Integridad
              180 días, Financiero 365 días) para evitar descalificaciones en el SOCE.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadPreferences()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Actualizar tablero
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 border-y border-ec-border py-4 sm:grid-cols-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Vencidos</p>
            <p
              className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                (expiryDashboard?.expiredCount ?? 0) > 0 ? 'text-ec-red-700' : 'text-ec-blue-950'
              }`}
            >
              {expiryDashboard?.expiredCount ?? 0}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Críticos (≤ 7 días)</p>
            <p
              className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                (expiryDashboard?.critical7dCount ?? 0) > 0
                  ? 'text-ec-red-700'
                  : 'text-ec-blue-950'
              }`}
            >
              {expiryDashboard?.critical7dCount ?? 0}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Próximos (8 a 30 días)</p>
            <p
              className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                (expiryDashboard?.warning30dCount ?? 0) > 0
                  ? 'text-ec-gold-600'
                  : 'text-ec-blue-950'
              }`}
            >
              {expiryDashboard?.warning30dCount ?? 0}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500">Reutilizables vigentes</p>
            <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
              {expiryDashboard?.reusableValidCount ?? 0}
            </p>
          </div>
        </div>

        {expiryDashboard?.nextExpiringItem && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-ec-gold-500/40 bg-ec-gold-50/70 px-4 py-3 text-xs text-slate-800">
            <div>
              <span className="font-semibold text-ec-blue-950">Próximo vencimiento:</span>{' '}
              {expiryDashboard.nextExpiringItem.title} ({expiryDashboard.nextExpiringItem.category})
              {' · '}vence el{' '}
              <span className="font-mono font-semibold tabular-nums">
                {formatDateOnly(expiryDashboard.nextExpiringItem.expiresAt)}
              </span>{' '}
              (en{' '}
              <span className="font-mono font-semibold tabular-nums">
                {expiryDashboard.nextExpiringItem.daysRemaining} día(s)
              </span>
              ).
            </div>
            {onJumpToReplaceItem && (
              <button
                type="button"
                onClick={() => onJumpToReplaceItem(expiryDashboard.nextExpiringItem!.id)}
                className="min-h-[34px] rounded-md bg-ec-blue-900 px-3 py-1 text-xs font-semibold text-white hover:bg-ec-blue-700"
              >
                Renovar ahora
              </button>
            )}
          </div>
        )}

        {/* Documentos en ventana de alerta */}
        <div className="mt-4">
          <p className="text-xs font-semibold text-slate-700">
            Documentos en ventana de alerta ({candidates.length})
          </p>
          {candidates.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              Ningún documento de tu bóveda está vencido ni próximo a vencer según los días de
              anticipación configurados.
            </p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">Documento</th>
                    <th className="px-3 py-2.5">Vencimiento</th>
                    <th className="px-3 py-2.5">Urgencia</th>
                    <th className="px-3 py-2.5 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {candidates.map((c) => (
                    <tr key={c.vaultItemId} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-slate-900">{c.title}</p>
                        <p className="text-[11px] text-slate-500">{c.category}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 tabular-nums">
                        {formatDateOnly(c.expiresAt)}
                      </td>
                      <td className="px-3 py-2.5">
                        {c.severity === 'EXPIRED' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-ec-red-700">
                            <AlertOctagon className="h-3.5 w-3.5" />
                            Vencido hace {Math.abs(c.daysRemaining)} d
                          </span>
                        ) : c.severity === 'CRITICAL_7D' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-ec-red-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Crítico · {c.daysRemaining} d
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                            <Clock className="h-3.5 w-3.5" />
                            Vence en {c.daysRemaining} d
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {onJumpToReplaceItem && (
                          <button
                            type="button"
                            onClick={() => onJumpToReplaceItem(c.vaultItemId)}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-ec-blue-900 hover:bg-ec-blue-50"
                          >
                            Reemplazar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-ec-red-200 bg-ec-red-50 px-4 py-3 text-xs text-ec-red-700">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* Configuración de Canales y Consentimiento Explícito LOPDP Ecuador */}
      <form
        onSubmit={(e) => void handleSavePreferences(e)}
        className="space-y-5 rounded-lg border border-slate-200 bg-white p-5"
      >
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ec-blue-950">
            <ShieldCheck className="h-4 w-4 text-ec-blue-800" />
            Canales de Alerta (Email y WhatsApp) y Consentimiento LOPDP Ecuador
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            En cumplimiento de la Ley Orgánica de Protección de Datos Personales del Ecuador
            (LOPDP), Contrata 360 solo envía avisos externos cuando otorgas tu consentimiento
            expreso y puedes revocarlo en cualquier momento.
          </p>
        </div>

        {/* Bloque LOPDP Opt-In */}
        <div className="rounded-md border border-ec-blue-200 bg-ec-blue-50/60 p-4">
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={lopdpOptIn}
              onChange={(e) => handleLopdpToggle(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-ec-blue-700"
            />
            <span className="text-xs leading-relaxed text-slate-800">
              <strong className="text-ec-blue-950">
                Autorizo expresamente el tratamiento de mi correo y/o número WhatsApp (Versión{' '}
                {prefs?.lopdpConsentVersion || 'LOPDP-EC-2026-V1'})
              </strong>{' '}
              con la única finalidad de recibir recordatorios preventivos de caducidad de documentos
              habilitantes de mi Bóveda (RUP, SRI, IESS, Financiero y anexos). Conozco mi derecho de
              acceso, rectificación, eliminación y revocatoria inmediata desmarcando esta casilla.
            </span>
          </label>
          <p className="mt-2 pl-7 text-[11px] text-slate-600">
            {prefs?.lopdpOptIn && prefs.lopdpConsentedAt
              ? `Consentimiento vigente registrado el ${formatDateTime(prefs.lopdpConsentedAt)}.`
              : prefs?.lopdpRevokedAt
                ? `Consentimiento revocado el ${formatDateTime(prefs.lopdpRevokedAt)}. No se enviarán mensajes externos.`
                : 'Aún no has otorgado consentimiento para notificaciones externas.'}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* Canal Email */}
          <div className="space-y-3 rounded-md border border-slate-200 p-4">
            <label className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
              <span className="inline-flex items-center gap-2">
                <Mail className="h-4 w-4 text-ec-blue-800" />
                Alertas por Correo Electrónico
              </span>
              <input
                type="checkbox"
                disabled={!lopdpOptIn}
                checked={lopdpOptIn && emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 disabled:opacity-40"
              />
            </label>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Correo destinatario
              </label>
              <input
                type="email"
                disabled={!lopdpOptIn || !emailEnabled}
                value={emailAddress}
                onChange={(e) => setEmailAddress(e.target.value)}
                placeholder="Ej. ofertas@proveedor.ec"
                className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              {prefs?.providersConfigured.email
                ? 'Entrega directa por correo activa en este entorno.'
                : 'Las alertas se registrarán en la bitácora y saldrán automáticamente cuando se configure RESEND_API_KEY en el servidor.'}
            </p>
          </div>

          {/* Canal WhatsApp */}
          <div className="space-y-3 rounded-md border border-slate-200 p-4">
            <label className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
              <span className="inline-flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-emerald-700" />
                Alertas por WhatsApp (Ecuador)
              </span>
              <input
                type="checkbox"
                disabled={!lopdpOptIn}
                checked={lopdpOptIn && whatsappEnabled}
                onChange={(e) => setWhatsappEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 disabled:opacity-40"
              />
            </label>
            <div>
              <label className="block text-[11px] font-medium text-slate-600">
                Celular WhatsApp (formato Ecuador o E.164)
              </label>
              <input
                type="tel"
                disabled={!lopdpOptIn || !whatsappEnabled}
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
                placeholder="Ej. 0991234567 o +593991234567"
                className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              {prefs?.providersConfigured.whatsapp
                ? 'Entrega directa por WhatsApp Cloud API activa en este entorno.'
                : 'Las alertas se registrarán en la bitácora y saldrán automáticamente cuando se configure WhatsApp Cloud API en el servidor.'}
            </p>
          </div>
        </div>

        {/* Umbrales de anticipación */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
          <div>
            <p className="text-xs font-semibold text-slate-800">Días de anticipación</p>
            <div className="mt-2 flex flex-wrap gap-4">
              {THRESHOLD_OPTIONS.map((days) => (
                <label
                  key={days}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-700"
                >
                  <input
                    type="checkbox"
                    checked={alertDaysBefore.includes(days)}
                    onChange={() => toggleThreshold(days)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span className="font-mono tabular-nums">{days} día{days > 1 ? 's' : ''}</span>
                </label>
              ))}
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={includeExpiredDigest}
              onChange={(e) => setIncludeExpiredDigest(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            <span>Incluir documentos ya vencidos en el resumen</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={evaluating || saving}
            onClick={() => void handleEvaluateNow(false)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md border border-ec-blue-700/40 bg-white px-4 py-2 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 disabled:opacity-50"
          >
            {evaluating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            {evaluating ? 'Evaluando vencimientos…' : 'Evaluar y despachar alertas ahora'}
          </button>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
          >
            {saving ? 'Guardando…' : 'Guardar preferencias LOPDP'}
          </button>
        </div>
      </form>

      {/* Bitácora de Alertas Despachadas */}
      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-ec-blue-950">
            Bitácora reciente de alertas de vencimiento ({dispatches.length})
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Los destinatarios se almacenan enmascarados en cumplimiento del principio de
            minimización LOPDP y con control anti-duplicados de 24 horas.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Fecha</th>
                <th className="px-4 py-2.5">Canal y destino</th>
                <th className="px-4 py-2.5">Umbral</th>
                <th className="px-4 py-2.5">Estado</th>
                <th className="px-4 py-2.5">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {dispatches.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                    Aún no se han despachado alertas para esta organización.
                  </td>
                </tr>
              ) : (
                dispatches.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(d.dispatchedAt)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-slate-900">{d.channel}</span>
                      {' · '}
                      <span className="font-mono text-slate-600">{d.recipientMasked}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {d.daysRemaining <= 0
                        ? `Vencido (${Math.abs(d.daysRemaining)} d)`
                        : `≤ ${d.thresholdDays} d (${d.daysRemaining} d)`}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {renderDispatchStatus(d.status)}
                    </td>
                    <td className="max-w-xs truncate px-4 py-2.5 text-slate-600" title={d.errorMessage || d.messagePreview}>
                      {d.errorMessage || d.messagePreview}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}