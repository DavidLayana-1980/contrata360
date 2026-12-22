import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileCheck2,
  FileWarning,
  LayoutDashboard,
  Lock,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import type { WorkspaceSection } from './WorkspaceSidebar.tsx';
import {
  DOSSIER_INTEGRITY_LABELS,
  DOSSIER_PHASE_LABELS,
  MODIFICATION_STATUS_LABELS,
  MODIFICATION_TYPE_LABELS,
  TERMINATION_STATUS_LABELS,
  TERMINATION_TYPE_LABELS,
  type ContractModificationType,
  type ContractTerminationType,
  type ExecutiveDashboardResponse,
  type ProcessClosureOverviewResponse,
} from '../types/closure.ts';

interface ExecutiveClosurePanelProps {
  data: WorkspaceBootstrap;
  onNavigateSection: (section: WorkspaceSection) => void;
}

type ClosureTab = 'dashboard' | 'dossier' | 'modifications';

function formatUsd(amount: number): string {
  return new Intl.NumberFormat('es-EC', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return iso.slice(0, 10);
}

export function ExecutiveClosurePanel({
  data,
  onNavigateSection,
}: ExecutiveClosurePanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;

  const [activeTab, setActiveTab] = useState<ClosureTab>('dashboard');
  const [dashboard, setDashboard] = useState<ExecutiveDashboardResponse | null>(null);
  const [selectedProcessId, setSelectedProcessId] = useState<number | null>(null);
  const [processOverview, setProcessOverview] = useState<ProcessClosureOverviewResponse | null>(null);
  const [selectedExportId, setSelectedExportId] = useState<number | null>(null);

  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [loadingProcess, setLoadingProcess] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Formulario Modificación Contractual (Arts. 85-89)
  const [modNumber, setModNumber] = useState('MOD-2026-001');
  const [modType, setModType] = useState<ContractModificationType>('CONTRATO_COMPLEMENTARIO');
  const [modDeltaAmount, setModDeltaAmount] = useState('0');
  const [modDeltaDays, setModDeltaDays] = useState('0');
  const [modBudgetCert, setModBudgetCert] = useState('');
  const [modJustification, setModJustification] = useState('');

  // Formulario Terminación Contractual (Arts. 92-95)
  const [termNumber, setTermNumber] = useState('TERM-2026-001');
  const [termType, setTermType] = useState<ContractTerminationType>('CUMPLIMIENTO_OBLIGACIONES');
  const [termCausal, setTermCausal] = useState('');
  const [termLiquidation, setTermLiquidation] = useState('');
  const [termPendingBalance, setTermPendingBalance] = useState('0');
  const [termPenalties, setTermPenalties] = useState('0');
  const [termExecuteGuarantees, setTermExecuteGuarantees] = useState(false);
  const [termNotifySercop, setTermNotifySercop] = useState(false);

  // Formulario Resolución de Terminación existente
  const [resolvingTermId, setResolvingTermId] = useState<number | null>(null);
  const [resolveResNumber, setResolveResNumber] = useState('RES-TERM-2026-001');
  const [resolveDefense, setResolveDefense] = useState('');
  const [resolveLiquidation, setResolveLiquidation] = useState('');
  const [resolvePendingBalance, setResolvePendingBalance] = useState('0');
  const [resolvePenalties, setResolvePenalties] = useState('0');
  const [resolveExecuteGuarantees, setResolveExecuteGuarantees] = useState(false);
  const [resolveNotifySercop, setResolveNotifySercop] = useState(false);
  const [resolveConfirmElapsed, setResolveConfirmElapsed] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoadingDashboard(true);
    setErrorMsg(null);
    try {
      const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const res = await authFetch(`/api/closure/executive-dashboard${qs}`);
      const payload = (await res.json()) as ExecutiveDashboardResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo cargar el Dashboard Ejecutivo 360°.');
      }
      setDashboard(payload);
      setSelectedProcessId((prev) => {
        if (prev && payload.processes.some((p) => p.id === prev)) return prev;
        return payload.processes[0]?.id ?? null;
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando indicadores 360°.');
    } finally {
      setLoadingDashboard(false);
    }
  }, [activeOrgId]);

  const loadProcessOverview = useCallback(async (processId: number) => {
    setLoadingProcess(true);
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/closure/processes/${processId}/overview`);
      const payload = (await res.json()) as ProcessClosureOverviewResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo cargar el expediente del proceso.');
      }
      setProcessOverview(payload);
      setSelectedExportId((prev) => {
        if (prev && payload.dossierExports.some((d) => d.id === prev)) return prev;
        return payload.dossierExports[0]?.id ?? null;
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando el detalle de cierre.');
    } finally {
      setLoadingProcess(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (selectedProcessId) {
      void loadProcessOverview(selectedProcessId);
    } else {
      setProcessOverview(null);
      setSelectedExportId(null);
    }
  }, [selectedProcessId, loadProcessOverview]);

  const downloadDocx = async (url: string, fallbackName: string) => {
    setBusyAction(url);
    setErrorMsg(null);
    try {
      const res = await authFetch(url);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'No se pudo descargar el documento .docx.');
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = fallbackName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error descargando archivo .docx.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSealDossier = async () => {
    if (!selectedProcessId) return;
    setBusyAction('seal-dossier');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await authFetch(
        `/api/closure/processes/${selectedProcessId}/dossier/verify-and-seal`,
        { method: 'POST' },
      );
      const payload = (await res.json()) as {
        dossierExport?: { id: number; folioCode: string; totalFolios: number };
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo foliar y sellar el expediente CGE.');
      }
      setNoticeMsg(
        `Expediente foliado ${payload.dossierExport?.folioCode} sellado con ${payload.dossierExport?.totalFolios} folios y raíz Merkle SHA-256 verificada.`,
      );
      if (payload.dossierExport?.id) {
        setSelectedExportId(payload.dossierExport.id);
      }
      await Promise.all([loadProcessOverview(selectedProcessId), loadDashboard()]);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error sellando expediente CGE.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateModification = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProcessId) return;
    setBusyAction('create-mod');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await authFetch(`/api/closure/processes/${selectedProcessId}/modifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modificationNumber: modNumber.trim(),
          modificationType: modType,
          deltaAmountUsd: Number(modDeltaAmount || 0),
          deltaDays: Number(modDeltaDays || 0),
          budgetCertNumber: modBudgetCert.trim() || null,
          justification: modJustification.trim(),
        }),
      });
      const payload = (await res.json()) as { warning?: string | null; error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo registrar la modificación.');
      }
      if (payload.warning) {
        setErrorMsg(payload.warning);
      } else {
        setNoticeMsg(`Modificación ${modNumber.trim()} registrada en borrador técnico con sello SHA-256.`);
      }
      setModJustification('');
      setModDeltaAmount('0');
      setModDeltaDays('0');
      await Promise.all([loadProcessOverview(selectedProcessId), loadDashboard()]);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error registrando modificación.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveModification = async (modId: number) => {
    if (!selectedProcessId) return;
    setBusyAction(`approve-mod-${modId}`);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await authFetch(`/api/closure/modifications/${modId}/approve`, {
        method: 'PATCH',
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo aprobar la modificación.');
      }
      setNoticeMsg('Modificación contractual aprobada dentro del tope legal vigente.');
      await Promise.all([loadProcessOverview(selectedProcessId), loadDashboard()]);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error aprobando modificación.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateTermination = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProcessId) return;
    setBusyAction('create-term');
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await authFetch(`/api/closure/processes/${selectedProcessId}/terminations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminationNumber: termNumber.trim(),
          terminationType: termType,
          causalSummary: termCausal.trim(),
          economicLiquidationSummary: termLiquidation.trim(),
          pendingBalanceUsd: Number(termPendingBalance || 0),
          penaltiesAppliedUsd: Number(termPenalties || 0),
          executeGuarantees: termExecuteGuarantees,
          notifySercopIncumplido: termNotifySercop,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo iniciar la terminación contractual.');
      }
      setNoticeMsg(
        termType === 'UNILATERAL_ENTIDAD'
          ? 'Notificación previa de terminación unilateral emitida (término legal obligatorio de 10 días hábiles · Art. 95 LOSNCP).'
          : `Trámite de terminación ${termNumber.trim()} iniciado en liquidación.`,
      );
      setTermCausal('');
      setTermLiquidation('');
      await Promise.all([loadProcessOverview(selectedProcessId), loadDashboard()]);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error iniciando terminación.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResolveTermination = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProcessId || !resolvingTermId) return;
    setBusyAction(`resolve-term-${resolvingTermId}`);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await authFetch(`/api/closure/terminations/${resolvingTermId}/resolve`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resolutionNumber: resolveResNumber.trim(),
          contractorDefenseText: resolveDefense.trim() || null,
          economicLiquidationSummary: resolveLiquidation.trim(),
          pendingBalanceUsd: Number(resolvePendingBalance || 0),
          penaltiesAppliedUsd: Number(resolvePenalties || 0),
          executeGuarantees: resolveExecuteGuarantees,
          notifySercopIncumplido: resolveNotifySercop,
          confirmNoticeElapsed: resolveConfirmElapsed,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo expedir la resolución de terminación.');
      }
      setNoticeMsg('Resolución de terminación expedida, sellada con SHA-256 y proceso trasladado a Cierre CGE.');
      setResolvingTermId(null);
      setResolveDefense('');
      setResolveLiquidation('');
      await Promise.all([loadProcessOverview(selectedProcessId), loadDashboard()]);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error resolviendo terminación.');
    } finally {
      setBusyAction(null);
    }
  };

  const selectedExport =
    processOverview?.dossierExports.find((d) => d.id === selectedExportId) ??
    processOverview?.dossierExports[0] ??
    null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
            Cierre Integral · LOCGE Arts. 40/45 · LOSNCP Arts. 85–95
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Dashboard Ejecutivo 360° y Expediente CGE
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {dashboard?.scopeLabel ?? 'Consolidado transversal de contratación pública y control criptográfico.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadDashboard();
              if (selectedProcessId) void loadProcessOverview(selectedProcessId);
            }}
            disabled={loadingDashboard || loadingProcess}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingDashboard ? 'animate-spin' : ''}`} />
            Actualizar 360°
          </button>
        </div>
      </div>

      {noticeMsg && (
        <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Navegación por pestañas */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        {(
          [
            { id: 'dashboard', label: 'Dashboard Ejecutivo 360°', icon: LayoutDashboard },
            { id: 'dossier', label: 'Expediente Foliado CGE (SHA-256)', icon: ShieldCheck },
            { id: 'modifications', label: 'Modificaciones (Arts. 85–89) y Terminación (Arts. 92–95)', icon: Scale },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Selector de proceso cuando se está en Expediente CGE o Modificaciones/Terminación */}
      {activeTab !== 'dashboard' && (
        <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <label htmlFor="closure-process-select" className="block text-xs font-medium text-slate-500">
              Expediente / Contrato seleccionado
            </label>
            {dashboard && dashboard.processes.length > 0 ? (
              <select
                id="closure-process-select"
                value={selectedProcessId ?? ''}
                onChange={(e) => setSelectedProcessId(Number(e.target.value))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {dashboard.processes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.title} ({formatUsd(p.budgetUsd)})
                  </option>
                ))}
              </select>
            ) : (
              <p className="mt-1 text-sm text-slate-600">
                No existen procesos visibles en este entorno. Crea o abre un expediente en Expedientes y SoD.
              </p>
            )}
          </div>

          {processOverview && (
            <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:border-t-0 sm:pt-0">
              <div>
                <span className="block text-slate-400">Presupuesto</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatUsd(processOverview.process.budgetUsd)}
                </span>
              </div>
              <div>
                <span className="block text-slate-400">Fase actual</span>
                <span className="font-medium text-slate-900">{processOverview.process.currentPhase}</span>
              </div>
              <div>
                <span className="block text-slate-400">Permiso</span>
                <span className="font-medium text-slate-900">
                  {processOverview.canManageContract ? 'Gestión entidad' : 'Consulta / Descarga'}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: DASHBOARD EJECUTIVO 360°                                   */}
      {/* ================================================================= */}
      {activeTab === 'dashboard' && dashboard && (
        <div className="space-y-6">
          {/* 4 KPI cards principales */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Portafolio en Seguimiento</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {dashboard.portfolioKpis.totalProcesses}
              </p>
              <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                {formatUsd(dashboard.portfolioKpis.totalBudgetUsd)} acumulado
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Preparatoria (PAC / Art. 149)</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {dashboard.portfolioKpis.preparatoryPacItems} PAC
              </p>
              <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                {dashboard.portfolioKpis.marketStudiesCount} estudios ·{' '}
                {formatUsd(dashboard.portfolioKpis.preparatoryPacBudgetUsd)}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Ejecución &amp; Retención DE 461</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatUsd(dashboard.portfolioKpis.paidInstallmentsUsd)}
              </p>
              <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                {dashboard.portfolioKpis.activeGuaranteesCount} garantías (
                {dashboard.portfolioKpis.expiringGuaranteesCount} por vencer) · 0,4%:{' '}
                {formatUsd(dashboard.portfolioKpis.sercop04RetainedUsd)}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Cierre y Foliación CGE</p>
              <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {dashboard.portfolioKpis.intactDossiersCount}/{dashboard.portfolioKpis.sealedCgeDossiersCount}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Íntegros SHA-256 · {dashboard.portfolioKpis.approvedModificationsCount} modif. ·{' '}
                {dashboard.portfolioKpis.terminationsCount} terminaciones
              </p>
            </div>
          </div>

          {/* Distribución por fase + accesos rápidos */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Estado transversal por fase LOSNCP
                </h2>
                <p className="text-xs text-slate-500">
                  Pulsa una fase para saltar directamente a su mesa operativa.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                <span>
                  Preguntas Art. 72 pendientes:{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {dashboard.portfolioKpis.precontractualPendingQuestions}
                  </strong>
                </span>
                <span>
                  Convalidaciones abiertas:{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {dashboard.portfolioKpis.precontractualOpenConvalidations}
                  </strong>
                </span>
                <span>
                  Modificaciones bloqueadas (&gt;tope):{' '}
                  <strong className="font-mono text-red-700 tabular-nums">
                    {dashboard.portfolioKpis.blockedModificationsCount}
                  </strong>
                </span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {dashboard.phaseDistribution.map((item) => {
                const targetSection: WorkspaceSection =
                  item.phase === 'PREPARATORIA'
                    ? 'planning'
                    : item.phase === 'PRECONTRACTUAL'
                      ? 'precontractual'
                      : item.phase === 'CONTRACTUAL'
                        ? 'contracts'
                        : 'audit';
                return (
                  <button
                    key={item.phase}
                    type="button"
                    onClick={() => onNavigateSection(targetSection)}
                    className="group flex flex-col justify-between rounded-md border border-slate-200 bg-slate-50/50 p-3.5 text-left transition-colors hover:border-slate-400 hover:bg-white"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-600">{item.label}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-slate-900" />
                    </div>
                    <p className="mt-2 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {item.count}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                      {formatUsd(item.budgetUsd)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tabla maestra del portafolio */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Cartera de Expedientes y Salud CGE
              </h2>
            </div>

            {dashboard.processes.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-slate-500">
                Aún no existen expedientes registrados en este contexto. Crea tu primer proceso en
                Expedientes y SoD.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Expediente</th>
                      <th className="px-4 py-3 font-semibold">Fase</th>
                      <th className="px-4 py-3 font-semibold text-right">Presupuesto</th>
                      <th className="px-4 py-3 font-semibold text-center">Modif. / Term.</th>
                      <th className="px-4 py-3 font-semibold">Expediente CGE</th>
                      <th className="px-4 py-3 font-semibold text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dashboard.processes.map((proc) => (
                      <tr key={proc.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-mono font-semibold text-slate-900">{proc.code}</div>
                          <div className="max-w-xs truncate text-slate-600">{proc.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {proc.procedureLabel}
                            {proc.de461Applies ? ' · Aplica DE 461 (0,4%)' : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-700">{proc.currentPhase}</td>
                        <td className="px-4 py-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                          {formatUsd(proc.budgetUsd)}
                        </td>
                        <td className="px-4 py-3 text-center font-mono text-slate-700 tabular-nums">
                          {proc.modificationsCount} / {proc.terminationsCount}
                        </td>
                        <td className="px-4 py-3">
                          {proc.latestDossierStatus === 'VERIFIED_INTACT' ? (
                            <span className="font-medium text-emerald-700">
                              Íntegro ({proc.latestDossierFolios} folios)
                            </span>
                          ) : proc.latestDossierStatus === 'TAMPER_DETECTED' ? (
                            <span className="font-medium text-red-700">Alerta en cadena SHA-256</span>
                          ) : proc.latestDossierStatus === 'WARNING_INCOMPLETE' ? (
                            <span className="font-medium text-amber-700">
                              Incompleto ({proc.latestDossierFolios} folios)
                            </span>
                          ) : (
                            <span className="text-slate-400">Sin foliar</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedProcessId(proc.id);
                                setActiveTab('dossier');
                              }}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Foliar CGE
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedProcessId(proc.id);
                                setActiveTab('modifications');
                              }}
                              className="rounded border border-slate-900 bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              Modif./Cierre
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: EXPEDIENTE ELECTRÓNICO ÚNICO FOLIADO CGE (SHA-256)          */}
      {/* ================================================================= */}
      {activeTab === 'dossier' && processOverview && (
        <div className="space-y-6">
          <div className="flex flex-col justify-between gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Verificación Criptográfica y Foliación Automática CGE
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Reúne cronológicamente Preparatoria (PAC/Mercado), Precontractual, Gobernanza SHA-256,
                Ejecución Contractual y Cierre; valida cada enlace hash y genera una raíz Merkle SHA-256.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {processOverview.canManageContract && (
                <button
                  type="button"
                  onClick={() => void handleSealDossier()}
                  disabled={busyAction === 'seal-dossier'}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <FileCheck2 className="h-4 w-4" />
                  {busyAction === 'seal-dossier'
                    ? 'Verificando cadena…'
                    : 'Verificar y foliar expediente CGE'}
                </button>
              )}
              {selectedExport && (
                <button
                  type="button"
                  onClick={() =>
                    void downloadDocx(
                      `/api/closure/dossier-exports/${selectedExport.id}/docx`,
                      `Expediente_Foliado_${selectedExport.folioCode}.docx`,
                    )
                  }
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Índice Foliado (.docx)
                </button>
              )}
            </div>
          </div>

          {processOverview.dossierExports.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-slate-500">Versiones selladas:</span>
              {processOverview.dossierExports.map((exp) => (
                <button
                  key={exp.id}
                  type="button"
                  onClick={() => setSelectedExportId(exp.id)}
                  className={`rounded border px-2.5 py-1 font-mono ${
                    selectedExport?.id === exp.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {exp.folioCode} ({exp.totalFolios})
                </button>
              ))}
            </div>
          )}

          {selectedExport ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Código de Foliación</p>
                  <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                    {selectedExport.folioCode}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Sellado {formatDate(selectedExport.createdAt)} por {selectedExport.exportedByName}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs text-slate-500">Folios Verificados</p>
                  <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {selectedExport.verifiedHashesCount} / {selectedExport.totalFolios}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Rupturas de cadena: {selectedExport.brokenChainCount}
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-white p-4 sm:col-span-2">
                  <p className="text-xs text-slate-500">Dictamen Criptográfico y Raíz Merkle SHA-256</p>
                  <p
                    className={`mt-1 text-sm font-semibold ${
                      selectedExport.integrityStatus === 'VERIFIED_INTACT'
                        ? 'text-emerald-700'
                        : selectedExport.integrityStatus === 'TAMPER_DETECTED'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {DOSSIER_INTEGRITY_LABELS[selectedExport.integrityStatus]}
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-slate-600">
                    {selectedExport.rootMerkleSha256}
                  </p>
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-800">
                  Manifiesto Cronológico Foliado (Folio 001 a Folio{' '}
                  {String(selectedExport.totalFolios).padStart(3, '0')})
                </div>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Folio</th>
                        <th className="px-3 py-2.5 font-semibold">Fase</th>
                        <th className="px-3 py-2.5 font-semibold">Documento / Pieza</th>
                        <th className="px-3 py-2.5 font-semibold">Fecha</th>
                        <th className="px-3 py-2.5 font-semibold">Huella SHA-256</th>
                        <th className="px-3 py-2.5 font-semibold">Integridad</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedExport.manifest.map((item) => (
                        <tr key={item.folioNumber} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-mono font-bold text-slate-900 tabular-nums">
                            {String(item.folioNumber).padStart(3, '0')}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {DOSSIER_PHASE_LABELS[item.phase]}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-mono font-medium text-slate-900">
                              {item.documentCode}
                            </span>
                            <span className="block text-slate-600">{item.title}</span>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums">
                            {formatDate(item.recordedAt)}
                          </td>
                          <td
                            className="px-3 py-2.5 font-mono text-[11px] text-slate-500"
                            title={item.sha256Hash}
                          >
                            {item.sha256Hash.slice(0, 16)}…
                          </td>
                          <td className="px-3 py-2.5">
                            {item.chainVerified ? (
                              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Íntegro
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-red-700">
                                <ShieldAlert className="h-3.5 w-3.5" />
                                {item.verificationNote}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
              Este expediente aún no tiene un corte foliado CGE. Pulsa{' '}
              <strong className="text-slate-800">Verificar y foliar expediente CGE</strong> para
              generar el índice oficial con raíz Merkle SHA-256.
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: MODIFICACIONES (ARTS. 85–89) Y TERMINACIÓN (ARTS. 92–95)   */}
      {/* ================================================================= */}
      {activeTab === 'modifications' && processOverview && (
        <div className="space-y-8">
          {/* Medidores de tope legal acumulado */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {processOverview.capUtilization.map((cap) => {
              const barPct = Math.min(100, (cap.usedPct / Math.max(0.01, cap.legalCapPct)) * 100);
              return (
                <div key={cap.modificationType} className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-700">{cap.label}</p>
                  <div className="mt-2 flex items-baseline justify-between font-mono tabular-nums">
                    <span className="text-lg font-bold text-slate-900">{cap.usedPct.toFixed(2)}%</span>
                    <span className="text-xs text-slate-500">Tope {cap.legalCapPct.toFixed(2)}%</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full ${barPct >= 90 ? 'bg-red-600' : barPct >= 70 ? 'bg-amber-500' : 'bg-slate-900'}`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    Aprobado: {formatUsd(cap.usedAmountUsd)} · Disponible: {cap.remainingPct.toFixed(2)}%
                  </p>
                </div>
              );
            })}
          </div>

          {/* SECCIÓN A: MODIFICACIONES CONTRACTUALES */}
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                A. Modificaciones Contractuales (Arts. 85–89 LOSNCP)
              </h2>
              <p className="text-xs text-slate-600">
                Control automático de topes legales (8% Complementario, 5% Diferencia en Cantidades, 2%
                Órdenes de Trabajo, 0% monto en Prórroga/Suspensión) y alerta de refuerzo de garantía Art. 74.
              </p>
            </div>

            {processOverview.canManageContract && (
              <form onSubmit={(e) => void handleCreateModification(e)} className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Número de instrumento</label>
                  <input
                    type="text"
                    required
                    value={modNumber}
                    onChange={(e) => setModNumber(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Tipo de modificación</label>
                  <select
                    value={modType}
                    onChange={(e) => setModType(e.target.value as ContractModificationType)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {(Object.keys(MODIFICATION_TYPE_LABELS) as ContractModificationType[]).map((k) => (
                      <option key={k} value={k}>
                        {MODIFICATION_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Incremento económico (USD)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={modDeltaAmount}
                    onChange={(e) => setModDeltaAmount(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Variación de plazo (días)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={modDeltaDays}
                    onChange={(e) => setModDeltaDays(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Certificación presupuestaria (si incrementa monto)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. CERT-PRES-2026-041"
                    value={modBudgetCert}
                    onChange={(e) => setModBudgetCert(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Justificación técnica y jurídica (causas imprevistas o técnicas)
                  </label>
                  <textarea
                    required
                    minLength={15}
                    rows={2}
                    value={modJustification}
                    onChange={(e) => setModJustification(e.target.value)}
                    placeholder="Detalla el informe técnico del Administrador / Fiscalizador que motiva la modificación..."
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={busyAction === 'create-mod'}
                    className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {busyAction === 'create-mod' ? 'Evaluando tope…' : 'Registrar modificación'}
                  </button>
                </div>
              </form>
            )}

            {processOverview.modifications.length > 0 && (
              <div className="divide-y divide-slate-100 border-t border-slate-200 pt-2">
                {processOverview.modifications.map((m) => (
                  <div key={m.id} className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-slate-900">{m.modificationNumber}</span>
                        <span className="font-medium text-slate-700">
                          {MODIFICATION_TYPE_LABELS[m.modificationType]}
                        </span>
                        <span
                          className={`font-semibold ${
                            m.status === 'APPROVED' || m.status === 'EXECUTED'
                              ? 'text-emerald-700'
                              : m.status === 'REJECTED_OVER_CAP'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          · {MODIFICATION_STATUS_LABELS[m.status]}
                        </span>
                      </div>
                      <p className="text-slate-600">{m.justification}</p>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        Delta: {formatUsd(m.deltaAmountUsd)} · Acumulado: {m.cumulativePct.toFixed(2)}% / Tope{' '}
                        {m.legalCapPct.toFixed(2)}% · Plazo: +{m.deltaDays} días
                        {m.guaranteeReinforcementRequired ? ' · Requiere refuerzo garantía Art. 74' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {processOverview.canManageContract && m.status === 'DRAFT' && !m.exceedsLegalCap && (
                        <button
                          type="button"
                          onClick={() => void handleApproveModification(m.id)}
                          disabled={busyAction === `approve-mod-${m.id}`}
                          className="rounded border border-emerald-700 bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                        >
                          Aprobar
                        </button>
                      )}
                      {m.exceedsLegalCap && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
                          <Lock className="h-3.5 w-3.5" />
                          Bloqueado &gt;tope
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void downloadDocx(
                            `/api/closure/modifications/${m.id}/docx`,
                            `Modificacion_${m.modificationNumber}.docx`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        .docx
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* SECCIÓN B: TERMINACIÓN CONTRACTUAL */}
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                B. Terminación Contractual (Arts. 92–95 LOSNCP)
              </h2>
              <p className="text-xs text-slate-600">
                Cierre normal por cumplimiento, mutuo acuerdo, sentencia/laudo o terminación anticipada y
                unilateral con control obligatorio del término previo de 10 días hábiles (Art. 95).
              </p>
            </div>

            {processOverview.canManageContract && (
              <form onSubmit={(e) => void handleCreateTermination(e)} className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Código de trámite</label>
                  <input
                    type="text"
                    required
                    value={termNumber}
                    onChange={(e) => setTermNumber(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Causal legal de terminación</label>
                  <select
                    value={termType}
                    onChange={(e) => setTermType(e.target.value as ContractTerminationType)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {(Object.keys(TERMINATION_TYPE_LABELS) as ContractTerminationType[]).map((k) => (
                      <option key={k} value={k}>
                        {TERMINATION_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Resumen de causal e informe técnico-económico
                  </label>
                  <textarea
                    required
                    minLength={15}
                    rows={2}
                    value={termCausal}
                    onChange={(e) => setTermCausal(e.target.value)}
                    placeholder="Sustenta los antecedentes contractuales, acta definitiva o incumplimiento acreditado..."
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Saldo pendiente (USD)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={termPendingBalance}
                    onChange={(e) => setTermPendingBalance(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Multas consolidadas (USD)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={termPenalties}
                    onChange={(e) => setTermPenalties(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div className="flex flex-col justify-center gap-1.5 pt-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={termExecuteGuarantees}
                      onChange={(e) => setTermExecuteGuarantees(e.target.checked)}
                    />
                    Ordenar ejecución de garantías
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={termNotifySercop}
                      onChange={(e) => setTermNotifySercop(e.target.checked)}
                    />
                    Notificar contratista incumplido SERCOP
                  </label>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Liquidación económica preliminar (opcional)
                  </label>
                  <input
                    type="text"
                    value={termLiquidation}
                    onChange={(e) => setTermLiquidation(e.target.value)}
                    placeholder="Detalle de planillas devengadas, amortización de anticipo y retenciones..."
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={busyAction === 'create-term'}
                    className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {busyAction === 'create-term'
                      ? 'Registrando…'
                      : termType === 'UNILATERAL_ENTIDAD'
                        ? 'Emitir notificación previa 10 días (Art. 95)'
                        : 'Iniciar trámite de terminación'}
                  </button>
                </div>
              </form>
            )}

            {processOverview.terminations.length > 0 && (
              <div className="divide-y divide-slate-100 border-t border-slate-200 pt-2">
                {processOverview.terminations.map((t) => (
                  <div key={t.id} className="space-y-3 py-3">
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{t.terminationNumber}</span>
                          <span className="font-medium text-slate-700">
                            {TERMINATION_TYPE_LABELS[t.terminationType]}
                          </span>
                          <span
                            className={`font-semibold ${
                              t.status === 'RESOLVED' || t.status === 'ARCHIVED'
                                ? 'text-emerald-700'
                                : t.status === 'NOTICE_10_DAYS_ISSUED'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            · {TERMINATION_STATUS_LABELS[t.status]}
                          </span>
                        </div>
                        <p className="text-slate-600">{t.causalSummary}</p>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Saldo: {formatUsd(t.pendingBalanceUsd)} · Multas: {formatUsd(t.penaltiesAppliedUsd)}
                          {t.priorNoticeDueAt
                            ? ` · Vence aviso Art. 95: ${formatDate(t.priorNoticeDueAt)} (${t.noticeDaysRemaining ?? 0} días)`
                            : ''}
                          {t.resolutionNumber ? ` · Res.: ${t.resolutionNumber}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {processOverview.canManageContract && t.status !== 'RESOLVED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setResolvingTermId(t.id);
                              setResolvePendingBalance(String(t.pendingBalanceUsd));
                              setResolvePenalties(String(t.penaltiesAppliedUsd));
                              setResolveLiquidation(t.economicLiquidationSummary || '');
                              setResolveExecuteGuarantees(t.executeGuarantees);
                              setResolveNotifySercop(t.notifySercopIncumplido);
                              setResolveConfirmElapsed(false);
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            <FileWarning className="h-3.5 w-3.5" />
                            Expedir resolución
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            void downloadDocx(
                              `/api/closure/terminations/${t.id}/docx`,
                              `Terminacion_${t.terminationNumber}.docx`,
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          .docx
                        </button>
                      </div>
                    </div>

                    {resolvingTermId === t.id && (
                      <form
                        onSubmit={(e) => void handleResolveTermination(e)}
                        className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-4 md:grid-cols-3"
                      >
                        <div>
                          <label className="block text-xs font-medium text-slate-700">Nro. de Resolución</label>
                          <input
                            type="text"
                            required
                            value={resolveResNumber}
                            onChange={(e) => setResolveResNumber(e.target.value)}
                            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700">Saldo final (USD)</label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={resolvePendingBalance}
                            onChange={(e) => setResolvePendingBalance(e.target.value)}
                            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700">Multas finales (USD)</label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={resolvePenalties}
                            onChange={(e) => setResolvePenalties(e.target.value)}
                            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                        {t.terminationType === 'UNILATERAL_ENTIDAD' && (
                          <div className="md:col-span-3">
                            <label className="block text-xs font-medium text-slate-700">
                              Descargo / contestación del contratista (Art. 95 LOSNCP)
                            </label>
                            <textarea
                              rows={2}
                              value={resolveDefense}
                              onChange={(e) => setResolveDefense(e.target.value)}
                              placeholder="Resume el descargo ingresado dentro de los 10 días término o deja en blanco si no presentó..."
                              className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        )}
                        <div className="md:col-span-3">
                          <label className="block text-xs font-medium text-slate-700">
                            Liquidación técnico-económica definitiva
                          </label>
                          <textarea
                            required
                            minLength={15}
                            rows={2}
                            value={resolveLiquidation}
                            onChange={(e) => setResolveLiquidation(e.target.value)}
                            placeholder="Detalla valores devengados, amortización del anticipo, multas y saldo líquido..."
                            className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div className="md:col-span-3 flex flex-wrap items-center gap-4 text-xs text-slate-700">
                          <label className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={resolveExecuteGuarantees}
                              onChange={(e) => setResolveExecuteGuarantees(e.target.checked)}
                            />
                            Ejecutar garantías
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={resolveNotifySercop}
                              onChange={(e) => setResolveNotifySercop(e.target.checked)}
                            />
                            Notificar contratista incumplido SERCOP
                          </label>
                          {t.terminationType === 'UNILATERAL_ENTIDAD' && (
                            <label className="inline-flex items-center gap-1.5 font-medium text-amber-800">
                              <input
                                type="checkbox"
                                checked={resolveConfirmElapsed}
                                onChange={(e) => setResolveConfirmElapsed(e.target.checked)}
                              />
                              Confirmo cumplimiento del término previo Art. 95 (10 días)
                            </label>
                          )}
                        </div>
                        <div className="md:col-span-3 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setResolvingTermId(null)}
                            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={busyAction === `resolve-term-${t.id}`}
                            className="rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            Confirmar y sellar resolución
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}