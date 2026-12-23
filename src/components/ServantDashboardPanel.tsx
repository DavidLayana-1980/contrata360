import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Clock,
  FileText,
  FolderOpen,
  Link2,
  Plus,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import { ENTITY_AREAS, PHASE_LABELS, type ProcessListItem } from '../types/processes.ts';
import { INDIVIDUAL_ROLES, type WorkspaceBootstrap } from '../types/workspace.ts';

const AREA_LABELS: Record<string, string> = {
  ...Object.fromEntries(ENTITY_AREAS.map((a) => [a.code, a.label])),
  ...Object.fromEntries(INDIVIDUAL_ROLES.map((r) => [r.code, r.label])),
};

interface ServantDashboardPanelProps {
  data: WorkspaceBootstrap;
  onOpenProcess: (processId: number, initialTab?: string) => void;
  onCreateNewProcess: () => void;
  onLinkAccessCode: () => void;
  onGoToSection: (section: 'processes' | 'calculators' | 'templates' | 'profile') => void;
}

interface ProcessSummaryItem extends ProcessListItem {
  myRoles?: string[];
  openAuditObservations?: number;
  lastEditedAt?: string | null;
}

const AUDIT_ROLE_CODE = 'AUDITORIA_INTERNA';

export function ServantDashboardPanel({
  data,
  onOpenProcess,
  onCreateNewProcess,
  onLinkAccessCode,
  onGoToSection,
}: ServantDashboardPanelProps) {
  const [processes, setProcesses] = useState<ProcessSummaryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [viewFilter, setViewFilter] = useState<'ALL' | 'URGENT' | 'AUDIT_REVIEW' | 'READY_EXPORT'>(
    'ALL',
  );

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/processes?mode=INDIVIDUAL_SERVANT');
      const json = (await res.json()) as { processes?: ProcessSummaryItem[]; error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo cargar tu cartera de expedientes.');
      }
      setProcesses(json.processes ?? []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error cargando expedientes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  const activeProcesses = useMemo(
    () => processes.filter((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELADO_ART34'),
    [processes],
  );

  const pendingDocumentsCount = useMemo(
    () =>
      processes.reduce((acc, p) => {
        const expectedMinimum = p.currentPhase === 'PREPARATORIA' ? 3 : 5;
        return acc + Math.max(0, expectedMinimum - p.documentCount);
      }, 0),
    [processes],
  );

  const urgentAlertsCount = useMemo(
    () =>
      processes.filter(
        (p) =>
          p.dualClock.overallStatus === 'LEGAL_BREACHED' ||
          p.dualClock.overallStatus === 'SLA_BREACHED' ||
          p.dualClock.overallStatus === 'SLA_AT_RISK' ||
          (p.openAuditObservations ?? 0) > 0,
      ).length,
    [processes],
  );

  const readyToExportCount = useMemo(
    () =>
      processes.filter(
        (p) =>
          p.currentPhase === 'CIERRE_EVALUACION' ||
          p.dualClock.progressPct >= 80 ||
          p.documentCount >= 4,
      ).length,
    [processes],
  );

  const lastWorkedProcess = useMemo(() => {
    if (processes.length === 0) return null;
    return [...processes].sort((a, b) => {
      const timeA = new Date(a.lastEditedAt || a.createdAt).getTime();
      const timeB = new Date(b.lastEditedAt || b.createdAt).getTime();
      return timeB - timeA;
    })[0];
  }, [processes]);

  const sercopCertWarning = useMemo(() => {
    if (!data.user.sercopCertNumber) {
      return 'Aún no registras tu Certificación de Operador del SNCP (SERCOP) en Mi Perfil y Entidad.';
    }
    if (data.user.sercopCertExpiresAt) {
      const days = Math.ceil(
        (new Date(data.user.sercopCertExpiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
      );
      if (days < 0) {
        return `Tu Certificación de Operador SERCOP (${data.user.sercopCertNumber}) venció hace ${Math.abs(days)} días. Recuerda renovarla.`;
      }
      if (days <= 30) {
        return `Tu Certificación de Operador SERCOP (${data.user.sercopCertNumber}) caduca en ${days} días.`;
      }
    }
    return null;
  }, [data.user.sercopCertNumber, data.user.sercopCertExpiresAt]);

  const filteredProcesses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return processes.filter((p) => {
      if (q) {
        const hay = `${p.code} ${p.soceCode ?? ''} ${p.title} ${p.cpcCode} ${p.entityName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (roleFilter !== 'ALL') {
        const roles = p.myRoles && p.myRoles.length > 0 ? p.myRoles : [p.currentAreaCode];
        if (!roles.includes(roleFilter)) return false;
      }
      if (viewFilter === 'URGENT') {
        return (
          p.dualClock.overallStatus === 'LEGAL_BREACHED' ||
          p.dualClock.overallStatus === 'SLA_BREACHED' ||
          p.dualClock.overallStatus === 'SLA_AT_RISK'
        );
      }
      if (viewFilter === 'AUDIT_REVIEW') {
        return (
          (p.openAuditObservations ?? 0) > 0 ||
          p.currentPhase === 'PREPARATORIA' ||
          p.currentPhase === 'PRECONTRACTUAL' ||
          (p.myRoles ?? []).includes(AUDIT_ROLE_CODE)
        );
      }
      if (viewFilter === 'READY_EXPORT') {
        return p.currentPhase === 'CIERRE_EVALUACION' || p.documentCount >= 4;
      }
      return true;
    });
  }, [processes, search, roleFilter, viewFilter]);

  const actionableTasks = useMemo(() => {
    const items: Array<{
      processId: number;
      processCode: string;
      title: string;
      urgency: 'HIGH' | 'MEDIUM' | 'NORMAL';
      detail: string;
      tab: string;
    }> = [];

    for (const p of processes) {
      if (p.dualClock.overallStatus === 'LEGAL_BREACHED' || p.dualClock.overallStatus === 'SLA_BREACHED') {
        items.push({
          processId: p.id,
          processCode: p.code,
          title: `Plazo vencido en ${p.title}`,
          urgency: 'HIGH',
          detail: `Fase: ${PHASE_LABELS[p.currentPhase] || p.currentPhase} · Revisar cronograma del expediente.`,
          tab: 'cronograma',
        });
      } else if (p.dualClock.overallStatus === 'SLA_AT_RISK') {
        items.push({
          processId: p.id,
          processCode: p.code,
          title: `Plazo próximo a vencer en ${p.title}`,
          urgency: 'MEDIUM',
          detail: `Área actual: ${p.currentAreaLabel}`,
          tab: 'cronograma',
        });
      }

      if ((p.openAuditObservations ?? 0) > 0) {
        items.push({
          processId: p.id,
          processCode: p.code,
          title: `${p.openAuditObservations} observación(es) de Control Interno pendientes`,
          urgency: 'HIGH',
          detail: `${p.title} · Revisar antes de cambiar de fase.`,
          tab: 'control',
        });
      } else if (p.documentCount < 2) {
        items.push({
          processId: p.id,
          processCode: p.code,
          title: `Completar documentos preparatorios`,
          urgency: 'NORMAL',
          detail: `${p.title} · ${p.documentCount} documento(s) cargado(s).`,
          tab: 'preparatoria',
        });
      }
    }

    return items.slice(0, 6);
  }, [processes]);

  const institutionName =
    data.user.institutionProfile?.entityName ||
    data.memberships.find((m) => m.type === 'ENTITY')?.name ||
    'Perfil institucional pendiente de completar';

  return (
    <div className="space-y-8">
      {/* Encabezado operativo limpio con 1 ancla primaria */}
      <section className="flex flex-col gap-4 border-b border-ec-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500">
            Mesa de trabajo operativa · {institutionName}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ec-blue-950 text-balance">
            Inicio y Mis Procesos
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Gestiona tus expedientes de contratación pública por fase y según el rol que desempeñas en cada trámite.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onLinkAccessCode}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-ec-border bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Link2 className="h-3.5 w-3.5 text-slate-500" />
            <span>Vincular código</span>
          </button>
          {lastWorkedProcess && (
            <button
              type="button"
              onClick={() => onOpenProcess(lastWorkedProcess.id)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-ec-blue-200 bg-ec-blue-50 px-3.5 py-2 text-xs font-semibold text-ec-blue-900 transition-colors hover:bg-ec-blue-100 whitespace-nowrap shrink-0"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Continuar donde me quedé</span>
            </button>
          )}
          <button
            type="button"
            onClick={onCreateNewProcess}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-ec-blue-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Nuevo Expediente</span>
          </button>
        </div>
      </section>

      {/* Aviso preventivo no bloqueante si falta o caduca Certificación SERCOP */}
      {sercopCertWarning && (
        <div className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>{sercopCertWarning}</span>
          </div>
          <button
            type="button"
            onClick={() => onGoToSection('profile')}
            className="text-xs font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-700 whitespace-nowrap shrink-0"
          >
            Actualizar en Mi Perfil y Entidad
          </button>
        </div>
      )}

      {/* 4 KPIs Operacionales en rejilla plana de 1 solo nivel */}
      <section aria-label="Indicadores operativos" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-ec-border bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Expedientes activos</p>
          <p className="mt-2 font-mono text-2xl font-bold text-ec-blue-950 tabular-nums">
            {loading ? '—' : activeProcesses.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Total en cartera: <span className="font-mono tabular-nums">{processes.length}</span>
          </p>
        </div>

        <div className="rounded-lg border border-ec-border bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Documentos pendientes</p>
          <p className="mt-2 font-mono text-2xl font-bold text-ec-blue-950 tabular-nums">
            {loading ? '—' : pendingDocumentsCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Estimado por fase activa</p>
        </div>

        <div className="rounded-lg border border-ec-border bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Alertas urgentes</p>
          <p
            className={`mt-2 font-mono text-2xl font-bold tabular-nums ${
              urgentAlertsCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {loading ? '—' : urgentAlertsCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Plazos próximos u observaciones</p>
        </div>

        <div className="rounded-lg border border-ec-border bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Listos para cierre / exportar</p>
          <p className="mt-2 font-mono text-2xl font-bold text-emerald-700 tabular-nums">
            {loading ? '—' : readyToExportCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">Con paquete ZIP disponible</p>
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Tareas Accionables Priorizadas */}
      <section className="rounded-lg border border-ec-border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ec-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-ec-blue-950">Tareas accionables hoy</h2>
            <p className="text-xs text-slate-500">
              Pendientes críticos de tus expedientes ordenados por prioridad de plazo y control interno.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onGoToSection('calculators')}
            className="text-xs font-semibold text-ec-blue-800 hover:underline whitespace-nowrap"
          >
            Abrir Calculadoras →
          </button>
        </div>

        {loading ? (
          <div className="space-y-2 p-5">
            <div className="h-10 animate-pulse rounded bg-slate-100" />
            <div className="h-10 animate-pulse rounded bg-slate-100" />
          </div>
        ) : actionableTasks.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-6 text-sm text-slate-600">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
            <span>No tienes tareas vencidas ni alertas pendientes en este momento.</span>
          </div>
        ) : (
          <ul className="divide-y divide-ec-border">
            {actionableTasks.map((task, idx) => (
              <li
                key={`${task.processId}-${idx}`}
                className="flex flex-col gap-2 px-5 py-3.5 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-ec-blue-900">
                      {task.processCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        task.urgency === 'HIGH'
                          ? 'font-semibold text-red-700'
                          : task.urgency === 'MEDIUM'
                            ? 'font-semibold text-amber-700'
                            : 'text-slate-600'
                      }
                    >
                      {task.urgency === 'HIGH'
                        ? 'Prioridad alta'
                        : task.urgency === 'MEDIUM'
                          ? 'Atención próxima'
                          : 'Seguimiento'}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-sm font-medium text-slate-900">{task.title}</p>
                  <p className="truncate text-xs text-slate-500">{task.detail}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenProcess(task.processId, task.tab)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-ec-blue-800 hover:text-ec-blue-950 whitespace-nowrap shrink-0"
                >
                  <span>Atender</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Cartera de Expedientes */}
      <section className="rounded-lg border border-ec-border bg-white">
        <div className="flex flex-col gap-3 border-b border-ec-border px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-ec-blue-950">Cartera de Expedientes</h2>
            <p className="text-xs text-slate-500">
              Filtra por tu rol asignado o por estado de revisión y control.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: 'Todos' },
                  { id: 'URGENT', label: 'Plazos urgentes' },
                  { id: 'AUDIT_REVIEW', label: 'En revisión / Observaciones' },
                  { id: 'READY_EXPORT', label: 'Listos para cierre' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewFilter(tab.id)}
                  className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    viewFilter === tab.id
                      ? 'bg-white text-ec-blue-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-b border-ec-border px-5 py-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por código interno, código SERCOP, objeto o CPC..."
              className="min-h-[38px] w-full rounded-md border border-ec-border bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-ec-blue-700 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filtrar por rol en el expediente"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="min-h-[38px] rounded-md border border-ec-border bg-white px-3 text-xs font-medium text-slate-700 focus:border-ec-blue-700 focus:outline-none"
          >
            <option value="ALL">Todos mis roles</option>
            {INDIVIDUAL_ROLES.map((r) => (
              <option key={r.code} value={r.code}>
                {r.label}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="space-y-3 p-5">
            <div className="h-14 animate-pulse rounded bg-slate-100" />
            <div className="h-14 animate-pulse rounded bg-slate-100" />
            <div className="h-14 animate-pulse rounded bg-slate-100" />
          </div>
        ) : filteredProcesses.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Briefcase className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-800">
              {processes.length === 0
                ? 'Todavía no tienes expedientes registrados'
                : 'No hay expedientes que coincidan con el filtro seleccionado'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {processes.length === 0
                ? 'Abre tu primer expediente para generar documentos desde la Fuente Única de Verdad o vincula un código asignado por tu entidad.'
                : 'Prueba limpiar la búsqueda o cambiar el filtro de rol.'}
            </p>
            {processes.length === 0 && (
              <div className="mt-4 flex justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onCreateNewProcess}
                  className="inline-flex items-center gap-1.5 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Abrir primer expediente</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-ec-border bg-slate-50/70 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3">Expediente y Objeto</th>
                  <th className="px-4 py-3">Fase y Rol</th>
                  <th className="px-4 py-3 text-right">Presupuesto</th>
                  <th className="px-4 py-3">Avance documental</th>
                  <th className="px-4 py-3">Plazos</th>
                  <th className="px-5 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ec-border">
                {filteredProcesses.map((proc) => {
                  const docProgress = Math.min(100, Math.max(proc.dualClock.progressPct, proc.documentCount * 20));
                  const isAudit = (proc.myRoles ?? []).includes(AUDIT_ROLE_CODE);
                  const roleLabel =
                    proc.myRoles && proc.myRoles.length > 0
                      ? proc.myRoles.map((r) => AREA_LABELS[r] || r).join(', ')
                      : proc.currentAreaLabel;

                  return (
                    <tr
                      key={proc.id}
                      className="transition-colors hover:bg-slate-50/80"
                    >
                      <td className="max-w-md px-5 py-3.5">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono font-semibold text-ec-blue-900">
                            {proc.code}
                          </span>
                          {proc.soceCode && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{proc.soceCode}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{proc.procedureLabel}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenProcess(proc.id)}
                          className="mt-0.5 block truncate text-left text-sm font-semibold text-slate-900 hover:text-ec-blue-800"
                        >
                          {proc.title}
                        </button>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                          <span>CPC {proc.cpcCode}</span>
                          {proc.entityName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{proc.entityName}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <p className="text-xs font-semibold text-slate-800">
                          {PHASE_LABELS[proc.currentPhase] || proc.currentPhase}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {isAudit ? 'Control Interno / Auditoría (Solo lectura)' : roleLabel}
                        </p>
                      </td>

                      <td className="px-4 py-3.5 text-right align-top font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        USD {Number(proc.budgetUsd).toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <div className="w-36">
                          <div className="flex items-center justify-between text-xs text-slate-600">
                            <span className="flex items-center gap-1">
                              <FileText className="h-3 w-3 text-slate-400" />
                              {proc.documentCount} doc(s)
                            </span>
                            <span className="font-mono tabular-nums">{docProgress}%</span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full rounded-full bg-ec-blue-800 transition-all"
                              style={{ width: `${docProgress}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top text-xs whitespace-nowrap">
                        {proc.dualClock.overallStatus === 'LEGAL_BREACHED' ||
                        proc.dualClock.overallStatus === 'SLA_BREACHED' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <Clock className="h-3.5 w-3.5" />
                            Plazo vencido
                          </span>
                        ) : proc.dualClock.overallStatus === 'SLA_AT_RISK' ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                            <Clock className="h-3.5 w-3.5" />
                            Próximo a vencer
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Al día</span>
                        )}
                        {(proc.openAuditObservations ?? 0) > 0 && (
                          <span className="mt-1 flex items-center gap-1 font-medium text-amber-800">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {proc.openAuditObservations} obs. control
                          </span>
                        )}
                      </td>

                      <td className="px-5 py-3.5 text-right align-top whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenProcess(proc.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-ec-border bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50"
                        >
                          <span>Abrir</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}