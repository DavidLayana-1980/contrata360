import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  FAILURE_ROOT_CAUSE_LABELS,
  PHASE_LABELS,
  PROCESS_OUTCOME_LABELS,
  type BreakdownMetricItem,
  type FailureAnalyticsDashboardResponse,
  type FailureOutcomeType,
  type FailureRootCause,
} from '../types/analytics-policy.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';

interface FailureAnalyticsPanelProps {
  data: WorkspaceBootstrap;
}

const FAILURE_OUTCOME_OPTIONS: Array<{ value: FailureOutcomeType; label: string; defaultCitation: string }> = [
  {
    value: 'DESIERTO_SIN_OFERTAS',
    label: 'Desierto · Sin ofertas presentadas',
    defaultCitation: 'LOSNCP Art. 33 literal a)',
  },
  {
    value: 'DESIERTO_INHABILITADOS',
    label: 'Desierto · Ofertas inhabilitadas',
    defaultCitation: 'LOSNCP Art. 33 literal b)',
  },
  {
    value: 'DESIERTO_INCONVENIENTE',
    label: 'Desierto · Inconveniente institucional',
    defaultCitation: 'LOSNCP Art. 33 literal c)',
  },
  {
    value: 'CANCELADO_ART34',
    label: 'Cancelado · Antes de las 24h previas a entrega',
    defaultCitation: 'LOSNCP Art. 34',
  },
  {
    value: 'ANULADO_ERROR_PROCEDIMIENTO',
    label: 'Anulado · Error sustancial de procedimiento',
    defaultCitation: 'COA Art. 105 / LOSNCP Art. 99',
  },
  {
    value: 'FALLO_FASE_CRITICO',
    label: 'Incidente crítico de fase (sin cierre de proceso)',
    defaultCitation: 'RGLOSNCP DE 193 / NCI 401-01 CGE',
  },
];

const ENTITY_AREAS: Array<{ code: string; label: string }> = [
  { code: 'REQUIRENTE', label: 'Área Requirente' },
  { code: 'PLANIFICACION_PAC', label: 'Planificación / PAC' },
  { code: 'COMPRAS_PUBLICAS', label: 'Compras Públicas' },
  { code: 'FINANCIERO_PRESUPUESTO', label: 'Financiero / Presupuesto' },
  { code: 'JURIDICO', label: 'Asesoría Jurídica' },
  { code: 'COMISION_TECNICA', label: 'Comisión Técnica' },
  { code: 'MAXIMA_AUTORIDAD', label: 'Máxima Autoridad / Delegado' },
  { code: 'ADMINISTRADOR_CONTRATO', label: 'Administrador del Contrato' },
  { code: 'FISCALIZADOR', label: 'Fiscalizador' },
  { code: 'TECNICO_RECEPCION', label: 'Técnico de Recepción' },
  { code: 'GUARDALMACEN_BODEGA', label: 'Guardalmacén / Bodega' },
  { code: 'CONTABILIDAD_TESORERIA', label: 'Contabilidad / Tesorería' },
  { code: 'AUDITORIA_INTERNA', label: 'Auditoría Interna' },
];

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('es-EC', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function BreakdownBarList({
  title,
  subtitle,
  items,
  emptyLabel,
}: {
  title: string;
  subtitle: string;
  items: BreakdownMetricItem[];
  emptyLabel: string;
}) {
  const maxCount = Math.max(1, ...items.map((i) => i.count));
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-5 py-3.5">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
      </div>
      <div className="p-5">
        {items.length === 0 ? (
          <p className="text-xs text-slate-500">{emptyLabel}</p>
        ) : (
          <div className="space-y-3.5">
            {items.map((item) => {
              const widthPct = Math.max(8, Math.round((item.count / maxCount) * 100));
              return (
                <div key={item.key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-medium text-slate-800">{item.label}</span>
                    <span className="shrink-0 font-mono text-slate-600 tabular-nums">
                      {item.count} caso(s) · {item.reworkHoursLost.toFixed(1)}h ·{' '}
                      {formatUsd(item.budgetImpactedUsd)}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-sm bg-slate-100">
                    <div
                      className="h-full bg-slate-800 transition-all"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export function FailureAnalyticsPanel({ data }: FailureAnalyticsPanelProps) {
  const orgId = data.activeContext.activeOrgId;
  const [dashboard, setDashboard] = useState<FailureAnalyticsDashboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedYear, setSelectedYear] = useState<string>('');
  const [eventSearch, setEventSearch] = useState('');
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Estado del formulario de registro de fallo/desierto/cancelación
  const [formProcessId, setFormProcessId] = useState<string>('');
  const [formOutcomeType, setFormOutcomeType] = useState<FailureOutcomeType>('DESIERTO_SIN_OFERTAS');
  const [formPhase, setFormPhase] = useState<'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION'>('PRECONTRACTUAL');
  const [formAreaCode, setFormAreaCode] = useState<string>('REQUIRENTE');
  const [formResponsibleUserId, setFormResponsibleUserId] = useState<string>('');
  const [formRootCause, setFormRootCause] = useState<FailureRootCause>('TDR_DEFICIENTE');
  const [formLegalCitation, setFormLegalCitation] = useState<string>('LOSNCP Art. 33 literal a)');
  const [formSummary, setFormSummary] = useState<string>('');
  const [formCorrectiveAction, setFormCorrectiveAction] = useState<string>('');
  const [formReworkHours, setFormReworkHours] = useState<string>('16');
  const [formPreventable, setFormPreventable] = useState<boolean>(true);
  const [formUpdateStatus, setFormUpdateStatus] = useState<boolean>(true);

  const loadDashboard = useCallback(
    async (yearOverride?: string) => {
      if (!orgId) return;
      setLoading(true);
      setError(null);
      try {
        const yr = yearOverride !== undefined ? yearOverride : selectedYear;
        const qs = yr ? `?fiscalYear=${encodeURIComponent(yr)}` : '';
        const res = await authFetch(`/api/analytics-policy/dashboard/${orgId}${qs}`);
        const payload = (await res.json()) as FailureAnalyticsDashboardResponse & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || 'No se pudo cargar la analítica de fallos.');
        }
        setDashboard(payload);
        if (!formProcessId && payload.processes.length > 0) {
          setFormProcessId(String(payload.processes[0].id));
        }
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Error al cargar analítica.');
      } finally {
        setLoading(false);
      }
    },
    [orgId, selectedYear, formProcessId],
  );

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const filteredEvents = useMemo(() => {
    if (!dashboard) return [];
    const term = eventSearch.trim().toLowerCase();
    if (!term) return dashboard.recentFailureEvents;
    return dashboard.recentFailureEvents.filter(
      (ev) =>
        ev.processCode.toLowerCase().includes(term) ||
        ev.processTitle.toLowerCase().includes(term) ||
        ev.rootCauseLabel.toLowerCase().includes(term) ||
        ev.responsibleAreaLabel.toLowerCase().includes(term) ||
        ev.outcomeLabel.toLowerCase().includes(term) ||
        ev.summary.toLowerCase().includes(term),
    );
  }, [dashboard, eventSearch]);

  const handleOutcomeChange = (next: FailureOutcomeType) => {
    setFormOutcomeType(next);
    const opt = FAILURE_OUTCOME_OPTIONS.find((o) => o.value === next);
    if (opt) setFormLegalCitation(opt.defaultCitation);
  };

  const handleRecordFailure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !formProcessId) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/analytics-policy/failures', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organizationId: orgId,
          processId: Number(formProcessId),
          outcomeType: formOutcomeType,
          failedPhase: formPhase,
          responsibleAreaCode: formAreaCode,
          responsibleUserId: formResponsibleUserId ? Number(formResponsibleUserId) : null,
          rootCauseCategory: formRootCause,
          legalCitation: formLegalCitation.trim(),
          summary: formSummary.trim(),
          correctiveAction: formCorrectiveAction.trim(),
          reworkHoursLost: Number(formReworkHours || 0),
          preventable: formPreventable,
          updateProcessStatus: formUpdateStatus,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo registrar el fallo.');
      }
      setNotice('Evento de fallo registrado y consolidado en la bitácora de analítica institucional.');
      setFormSummary('');
      setFormCorrectiveAction('');
      setShowRecordForm(false);
      await loadDashboard();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al registrar el evento.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!orgId) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Selecciona una entidad contratante activa en la barra lateral para visualizar el tablero de
        seguimiento y analítica de fallos.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Tablero de Seguimiento, Analítica de Fallos y Mejores Prácticas
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Trazabilidad institucional de procesos en curso, adjudicados, desiertos (Art. 33),
            cancelados (Art. 34) y anulados, con diagnóstico por causa raíz y desempeño por
            responsable.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {dashboard && dashboard.filters.availableYears.length > 0 && (
            <select
              aria-label="Filtrar por ejercicio fiscal"
              value={selectedYear}
              onChange={(e) => {
                setSelectedYear(e.target.value);
                void loadDashboard(e.target.value);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-slate-900 focus:outline-none"
            >
              <option value="">Todos los ejercicios</option>
              {dashboard.filters.availableYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  Ejercicio {yr}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>

          {dashboard?.canRecordFailures && (
            <button
              type="button"
              onClick={() => setShowRecordForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {showRecordForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {showRecordForm ? 'Cerrar registro' : 'Registrar fallo o desierto'}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {dashboard && !dashboard.featureEnabled && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          El módulo de Analítica de Fallos está desactivado en la configuración multi-tenant de esta
          entidad. Actívalo en Entorno y Modalidad si deseas habilitar su registro operativo.
        </div>
      )}

      {showRecordForm && dashboard && (
        <form
          onSubmit={handleRecordFailure}
          className="rounded-lg border border-slate-300 bg-white p-5 space-y-4"
        >
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Registrar declaratoria de desierto, cancelación Art. 34, nulidad o incidente crítico
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Cada registro se vincula al expediente, queda en la auditoría CGE y alimenta las
              estadísticas de causas recurrentes.
            </p>
          </div>

          {dashboard.processes.length === 0 ? (
            <p className="text-xs text-amber-800">
              Aún no existen expedientes creados en esta entidad. Crea un expediente en la sección
              Expedientes y SoD antes de registrar eventos de fallo.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Expediente</label>
                  <select
                    required
                    value={formProcessId}
                    onChange={(e) => setFormProcessId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {dashboard.processes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} · {p.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Tipo de resultado / incidente
                  </label>
                  <select
                    required
                    value={formOutcomeType}
                    onChange={(e) => handleOutcomeChange(e.target.value as FailureOutcomeType)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {FAILURE_OUTCOME_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Causa raíz principal
                  </label>
                  <select
                    required
                    value={formRootCause}
                    onChange={(e) => setFormRootCause(e.target.value as FailureRootCause)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {(Object.keys(FAILURE_ROOT_CAUSE_LABELS) as FailureRootCause[]).map((key) => (
                      <option key={key} value={key}>
                        {FAILURE_ROOT_CAUSE_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Fase afectada</label>
                  <select
                    value={formPhase}
                    onChange={(e) =>
                      setFormPhase(
                        e.target.value as
                          | 'PREPARATORIA'
                          | 'PRECONTRACTUAL'
                          | 'CONTRACTUAL'
                          | 'CIERRE_EVALUACION',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {Object.entries(PHASE_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Área donde se originó
                  </label>
                  <select
                    value={formAreaCode}
                    onChange={(e) => setFormAreaCode(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    {ENTITY_AREAS.map((a) => (
                      <option key={a.code} value={a.code}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Responsable vinculado (opcional)
                  </label>
                  <select
                    value={formResponsibleUserId}
                    onChange={(e) => setFormResponsibleUserId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  >
                    <option value="">Solo a nivel de área</option>
                    {dashboard.members.map((m) => (
                      <option key={`${m.userId}-${m.areaCode}`} value={m.userId}>
                        {m.fullName} · {m.areaLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Sustento legal / resolución
                  </label>
                  <input
                    type="text"
                    required
                    value={formLegalCitation}
                    onChange={(e) => setFormLegalCitation(e.target.value)}
                    placeholder="Ej. LOSNCP Art. 33 literal a) / Resolución MOT-2026-014"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Horas de retrabajo estimadas
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={formReworkHours}
                    onChange={(e) => setFormReworkHours(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Descripción técnica del fallo
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={formSummary}
                    onChange={(e) => setFormSummary(e.target.value)}
                    placeholder="Detalla qué ocurrió en la fase, qué requisito o validación falló y la evidencia documental."
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Acción correctiva / lección aprendida
                  </label>
                  <textarea
                    rows={3}
                    value={formCorrectiveAction}
                    onChange={(e) => setFormCorrectiveAction(e.target.value)}
                    placeholder="Medida para evitar recurrencia en la reapertura o en futuros procesos."
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={formPreventable}
                      onChange={(e) => setFormPreventable(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Fallo prevenible en fase preparatoria
                  </label>
                  {formOutcomeType !== 'FALLO_FASE_CRITICO' && (
                    <label className="inline-flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={formUpdateStatus}
                        onChange={(e) => setFormUpdateStatus(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Actualizar estado del expediente a {PROCESS_OUTCOME_LABELS[formOutcomeType]}
                    </label>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {submitting ? 'Registrando…' : 'Guardar evento de fallo'}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {loading && !dashboard ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-200" />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-lg bg-slate-200" />
        </div>
      ) : dashboard ? (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Expedientes monitoreados</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {dashboard.summary.totalProcesses}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {dashboard.summary.activeProcesses} en curso · {dashboard.summary.successfulProcesses}{' '}
                adjudicados/cerrados
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                Desiertos, cancelados o anulados
              </div>
              <div
                className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                  dashboard.summary.failedOrCancelledProcesses > 0
                    ? 'text-red-700'
                    : 'text-emerald-700'
                }`}
              >
                {dashboard.summary.failedOrCancelledProcesses}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                Tasa de fallo: {dashboard.summary.failureRatePct.toFixed(1)}% ·{' '}
                {dashboard.summary.totalFailureEvents} evento(s)
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                Retrabajo y fricción interna
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                {dashboard.summary.totalReworkHoursLost.toFixed(1)}h
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                +{dashboard.summary.totalInternalPolicyExtraHours.toFixed(1)}h política interna ·{' '}
                {dashboard.summary.preventableFailurePct.toFixed(0)}% prevenibles
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Presupuesto impactado</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {formatUsd(dashboard.summary.totalBudgetImpactedUsd)}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                Efectividad de cierre: {dashboard.summary.successRatePct.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Distribución de Estados + Causas Recurrentes */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Seguimiento por estado de contratación
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Incluye procesos activos, adjudicados, desiertos Art. 33, cancelados Art. 34 y
                    anulados.
                  </p>
                </div>
                <BarChart3 className="h-4 w-4 text-slate-400" />
              </div>
              <div className="overflow-x-auto">
                {dashboard.statusDistribution.length === 0 ? (
                  <p className="p-5 text-xs text-slate-500">
                    Sin expedientes registrados para el filtro seleccionado.
                  </p>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Estado</th>
                        <th className="px-4 py-2.5 text-right font-medium">Expedientes</th>
                        <th className="px-5 py-2.5 text-right font-medium">Monto USD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dashboard.statusDistribution.map((row) => (
                        <tr key={row.status} className="hover:bg-slate-50">
                          <td className="px-5 py-2.5">
                            <span
                              className={`font-medium ${
                                row.isFailure ? 'text-red-700' : 'text-slate-800'
                              }`}
                            >
                              {row.label}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-slate-900 tabular-nums">
                            {row.count}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                            {formatUsd(row.budgetUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </section>

            <BreakdownBarList
              title="Problemas recurrentes por causa raíz"
              subtitle="Clasificación de causas que originan declaratorias de desierto, cancelación o nulidad."
              items={dashboard.byRootCause}
              emptyLabel="No se registran eventos de fallo aún. Usa «Registrar fallo o desierto» cuando ocurra un incidente."
            />
          </div>

          {/* Desglose por Fase y por Área */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <BreakdownBarList
              title="Incidencia por fase del proceso"
              subtitle="Identifica si los fallos nacen en Preparatoria, Precontractual, Contractual o Cierre."
              items={dashboard.byPhase}
              emptyLabel="Sin incidentes clasificados por fase."
            />
            <BreakdownBarList
              title="Incidencia por área institucional"
              subtitle="Volumen de incidentes y horas de retrabajo por unidad operativa."
              items={dashboard.byArea}
              emptyLabel="Sin incidentes clasificados por área."
            />
          </div>

          {/* Mejores Prácticas por Responsable */}
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Mejores prácticas y desempeño por responsable
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Indicadores reales calculados sobre expedientes asignados, cumplimiento de SLA,
                  devoluciones legales vs. política interna y tasa libre de fallos.
                </p>
              </div>
              <Award className="h-4 w-4 text-slate-400" />
            </div>
            <div className="overflow-x-auto">
              {dashboard.responsibleBestPractices.length === 0 ? (
                <p className="p-5 text-xs text-slate-500">
                  No hay miembros activos con expedientes asignados en esta entidad.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Responsable · Área</th>
                      <th className="px-3 py-2.5 text-right font-medium">Procesos</th>
                      <th className="px-3 py-2.5 text-right font-medium">SLA puntual</th>
                      <th className="px-3 py-2.5 text-right font-medium">Dev. Legal / Interna</th>
                      <th className="px-3 py-2.5 text-right font-medium">Sin fallos</th>
                      <th className="px-5 py-2.5 font-medium">Reconocimiento y práctica</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dashboard.responsibleBestPractices.map((row) => (
                      <tr key={row.userId} className="hover:bg-slate-50 align-top">
                        <td className="px-5 py-3">
                          <div className="font-medium text-slate-900">{row.fullName}</div>
                          <div className="text-[11px] text-slate-500">{row.primaryAreaLabel}</div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-800 tabular-nums">
                          {row.processesParticipated}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-slate-800 tabular-nums">
                          {row.slaOnTimeRatePct.toFixed(0)}%
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <span
                            className={
                              row.legalReturnsReceived > 0 ? 'text-red-700' : 'text-slate-700'
                            }
                          >
                            {row.legalReturnsReceived}
                          </span>
                          <span className="text-slate-400"> / </span>
                          <span className="text-amber-700">
                            {row.internalPolicyReturnsReceived}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <span
                            className={
                              row.zeroFailureRatePct >= 95
                                ? 'font-medium text-emerald-700'
                                : row.zeroFailureRatePct >= 75
                                  ? 'text-amber-700'
                                  : 'font-medium text-red-700'
                            }
                          >
                            {row.zeroFailureRatePct.toFixed(0)}%
                          </span>
                        </td>
                        <td className="px-5 py-3">
                          <div className="font-medium text-slate-900">{row.recognitionLabel}</div>
                          <div className="mt-0.5 text-[11px] text-slate-600">
                            {row.bestPracticeHighlight}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {/* Registro cronológico de fallos e incidentes */}
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Bitácora de fallos, desiertos y cancelaciones
                  </h2>
                  <p className="text-xs text-slate-500">
                    Detalle auditable con sustento legal, horas de retrabajo y acción correctiva.
                  </p>
                </div>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={eventSearch}
                  onChange={(e) => setEventSearch(e.target.value)}
                  placeholder="Filtrar código, causa o área…"
                  className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              {filteredEvents.length === 0 ? (
                <p className="p-5 text-xs text-slate-500">
                  No existen incidentes registrados que coincidan con el criterio actual.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">Expediente · Resultado</th>
                      <th className="px-4 py-2.5 font-medium">Fase · Área · Causa raíz</th>
                      <th className="px-4 py-2.5 font-medium">Detalle y acción correctiva</th>
                      <th className="px-5 py-2.5 text-right font-medium">Impacto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEvents.map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50 align-top">
                        <td className="px-5 py-3">
                          <div className="font-mono font-medium text-slate-900">
                            {ev.processCode}
                          </div>
                          <div className="text-slate-700">{ev.processTitle}</div>
                          <div className="mt-1 font-medium text-red-700">{ev.outcomeLabel}</div>
                          <div className="text-[11px] text-slate-500">{ev.legalCitation}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800">{ev.failedPhase}</div>
                          <div className="text-slate-600">
                            {ev.responsibleAreaLabel}
                            {ev.responsibleUserName ? ` · ${ev.responsibleUserName}` : ''}
                          </div>
                          <div className="mt-1 text-slate-900">{ev.rootCauseLabel}</div>
                        </td>
                        <td className="px-4 py-3 max-w-md">
                          <p className="text-slate-700">{ev.summary}</p>
                          {ev.correctiveAction && (
                            <p className="mt-1 text-[11px] text-emerald-800">
                              Acción correctiva: {ev.correctiveAction}
                            </p>
                          )}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-900">{formatUsd(ev.budgetImpactedUsd)}</div>
                          <div className="text-amber-700">{ev.reworkHoursLost.toFixed(1)}h retrabajo</div>
                          <div className="text-[11px] text-slate-500">
                            {ev.preventable ? 'Prevenible' : 'Externo'}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}