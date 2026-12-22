import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSignature,
  Lock,
  Plus,
  Receipt,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  GUARANTEE_STATUS_LABELS,
  GUARANTEE_TYPE_LABELS,
  INSTALLMENT_STATUS_LABELS,
  RECEPTION_ACT_TYPE_LABELS,
  type ContractExecutionWorkspaceResponse,
  type GuaranteeStatus,
  type GuaranteeType,
  type InstallmentStatus,
  type ReceptionActType,
} from '../types/contracts.ts';

interface ContractExecutionPanelProps {
  data: WorkspaceBootstrap;
}

interface ContractProcessOption {
  id: number;
  code: string;
  soceCode: string | null;
  title: string;
  procedureLabel: string;
  cpcCode: string;
  budgetUsd: number;
  status: string;
  currentPhase: string;
  awardedSupplierName: string | null;
  awardedSupplierRuc: string | null;
  requiresSercop04Retention: boolean;
}

type ContractTab = 'installments' | 'guarantees' | 'receptions';

function formatUsd(amount: number): string {
  return `USD ${amount.toLocaleString('es-EC', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function ContractExecutionPanel({ data }: ContractExecutionPanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;

  const [processes, setProcesses] = useState<ContractProcessOption[]>([]);
  const [selectedProcessId, setSelectedProcessId] = useState<number | null>(null);
  const [overview, setOverview] = useState<ContractExecutionWorkspaceResponse | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [activeTab, setActiveTab] = useState<ContractTab>('installments');

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Formulario Nueva Planilla
  const [showNewInstallment, setShowNewInstallment] = useState(false);
  const [instTitle, setInstTitle] = useState('');
  const [instSummary, setInstSummary] = useState('');
  const [instDueDate, setInstDueDate] = useState(todayIso());
  const [instDeliveredAt, setInstDeliveredAt] = useState(todayIso());
  const [instNetAmount, setInstNetAmount] = useState('');
  const [instIvaRate, setInstIvaRate] = useState('15');
  const [instPenaltyPerMil, setInstPenaltyPerMil] = useState('1');
  const [instAdvanceAmort, setInstAdvanceAmort] = useState('0');
  const [instInvoice, setInstInvoice] = useState('');
  const [savingInstallment, setSavingInstallment] = useState(false);

  // Transición de planilla (pago / observación)
  const [curInputs, setCurInputs] = useState<Record<number, string>>({});
  const [obsInputs, setObsInputs] = useState<Record<number, string>>({});
  const [busyInstallmentId, setBusyInstallmentId] = useState<number | null>(null);

  // Formulario Nueva Garantía
  const [showNewGuarantee, setShowNewGuarantee] = useState(false);
  const [gType, setGType] = useState<GuaranteeType>('FIEL_CUMPLIMIENTO');
  const [gPolicy, setGPolicy] = useState('');
  const [gIssuer, setGIssuer] = useState('');
  const [gAmount, setGAmount] = useState('');
  const [gCoverage, setGCoverage] = useState('5');
  const [gIssuedAt, setGIssuedAt] = useState(todayIso());
  const [gExpiresAt, setGExpiresAt] = useState(addDaysIso(120));
  const [gAlertDays, setGAlertDays] = useState('15');
  const [gNotes, setGNotes] = useState('');
  const [savingGuarantee, setSavingGuarantee] = useState(false);

  // Formulario Nueva Acta de Entrega-Recepción
  const [showNewAct, setShowNewAct] = useState(false);
  const [actType, setActType] = useState<ReceptionActType>('DEFINITIVA');
  const [actNumber, setActNumber] = useState('');
  const [actSignedAt, setActSignedAt] = useState(todayIso());
  const [actAdminUserId, setActAdminUserId] = useState<string>('');
  const [actTechUserId, setActTechUserId] = useState<string>('');
  const [actWarehouseUserId, setActWarehouseUserId] = useState<string>('');
  const [actConformity, setActConformity] = useState('');
  const [savingAct, setSavingAct] = useState(false);
  const [closingContract, setClosingContract] = useState(false);

  const loadProcesses = useCallback(async () => {
    setLoadingList(true);
    setBannerError(null);
    try {
      const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const res = await authFetch(`/api/contracts/processes${qs}`);
      const payload = (await res.json()) as {
        processes?: ContractProcessOption[];
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudieron cargar los contratos.');
      const list = payload.processes ?? [];
      setProcesses(list);
      setSelectedProcessId((prev) =>
        prev && list.some((p) => p.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error cargando contratos.');
    } finally {
      setLoadingList(false);
    }
  }, [activeOrgId]);

  const loadOverview = useCallback(async (processId: number) => {
    setLoadingOverview(true);
    setBannerError(null);
    try {
      const res = await authFetch(`/api/contracts/${processId}/overview`);
      const payload = (await res.json()) as ContractExecutionWorkspaceResponse & { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cargar la ejecución contractual.');
      setOverview(payload);
      if (payload.availableSigners.length > 0) {
        setActAdminUserId((prev) => prev || String(payload.availableSigners[0].userId));
        if (payload.availableSigners.length > 1) {
          setActTechUserId((prev) => prev || String(payload.availableSigners[1].userId));
        }
      }
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error consultando el contrato.');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    void loadProcesses();
  }, [loadProcesses]);

  useEffect(() => {
    if (selectedProcessId) {
      void loadOverview(selectedProcessId);
    } else {
      setOverview(null);
    }
  }, [selectedProcessId, loadOverview]);

  const isEntity = overview?.accessRole === 'ENTITY_OR_OWNER';

  const handleCreateInstallment = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProcessId) return;
    setSavingInstallment(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/contracts/${selectedProcessId}/installments`, {
        method: 'POST',
        body: JSON.stringify({
          title: instTitle,
          deliverableSummary: instSummary,
          dueDate: instDueDate,
          deliveredAt: instDeliveredAt || null,
          netAmountUsd: Number(instNetAmount),
          ivaRatePct: Number(instIvaRate),
          dailyPenaltyPerMil: Number(instPenaltyPerMil),
          advanceAmortizationUsd: Number(instAdvanceAmort || 0),
          supplierInvoiceNumber: instInvoice.trim() || null,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la planilla.');
      setBannerSuccess('Planilla registrada con cálculo automático de IVA, multas Art. 71 y sello SHA-256.');
      setShowNewInstallment(false);
      setInstTitle('');
      setInstSummary('');
      setInstNetAmount('');
      setInstInvoice('');
      await loadOverview(selectedProcessId);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando planilla.');
    } finally {
      setSavingInstallment(false);
    }
  };

  const handleTransitionInstallment = async (
    installmentId: number,
    nextStatus: Extract<InstallmentStatus, 'TECH_APPROVED' | 'ADMIN_APPROVED' | 'PAID' | 'OBSERVED'>,
  ) => {
    if (!selectedProcessId) return;
    setBusyInstallmentId(installmentId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(
        `/api/contracts/${selectedProcessId}/installments/${installmentId}/transition`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            nextStatus,
            bceCurReference: curInputs[installmentId] || null,
            observationNote: obsInputs[installmentId] || null,
          }),
        },
      );
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar la planilla.');
      setBannerSuccess(`Planilla actualizada a: ${INSTALLMENT_STATUS_LABELS[nextStatus]}.`);
      await loadOverview(selectedProcessId);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error actualizando planilla.');
    } finally {
      setBusyInstallmentId(null);
    }
  };

  const handleCreateGuarantee = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProcessId) return;
    setSavingGuarantee(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/contracts/${selectedProcessId}/guarantees`, {
        method: 'POST',
        body: JSON.stringify({
          guaranteeType: gType,
          policyNumber: gPolicy,
          issuerName: gIssuer,
          amountUsd: Number(gAmount),
          coveragePct: Number(gCoverage),
          issuedAt: gIssuedAt,
          expiresAt: gExpiresAt,
          renewalAlertDays: Number(gAlertDays),
          custodyNotes: gNotes,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la garantía.');
      setBannerSuccess('Garantía contractual registrada bajo control LOSNCP Arts. 73–76.');
      setShowNewGuarantee(false);
      setGPolicy('');
      setGIssuer('');
      setGAmount('');
      setGNotes('');
      await loadOverview(selectedProcessId);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando garantía.');
    } finally {
      setSavingGuarantee(false);
    }
  };

  const handleUpdateGuaranteeStatus = async (guaranteeId: number, status: GuaranteeStatus) => {
    if (!selectedProcessId) return;
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(
        `/api/contracts/${selectedProcessId}/guarantees/${guaranteeId}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        },
      );
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cambiar el estado de la garantía.');
      setBannerSuccess(`Garantía marcada como: ${GUARANTEE_STATUS_LABELS[status]}.`);
      await loadOverview(selectedProcessId);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error actualizando garantía.');
    }
  };

  const handleCreateReceptionAct = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProcessId) return;
    setSavingAct(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/contracts/${selectedProcessId}/reception-acts`, {
        method: 'POST',
        body: JSON.stringify({
          actType,
          actNumber,
          signedAt: actSignedAt,
          contractAdminUserId: Number(actAdminUserId),
          nonInterveningTechUserId: actTechUserId ? Number(actTechUserId) : null,
          warehouseUserId: actWarehouseUserId ? Number(actWarehouseUserId) : null,
          technicalConformitySummary: actConformity,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo emitir el acta.');
      setBannerSuccess('Acta de Entrega-Recepción emitida, verificada bajo NCI 401-01 y sellada en Word (.docx).');
      setShowNewAct(false);
      setActNumber('');
      setActConformity('');
      await loadOverview(selectedProcessId);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error emitiendo acta.');
    } finally {
      setSavingAct(false);
    }
  };

  const handleDownloadAct = async (actId: number, actTypeCode: string, numberLabel: string) => {
    if (!selectedProcessId) return;
    setBannerError(null);
    try {
      const res = await authFetch(
        `/api/contracts/${selectedProcessId}/reception-acts/${actId}/download`,
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar el acta.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Acta_${actTypeCode}_${numberLabel}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando acta.');
    }
  };

  const handleCloseContract = async () => {
    if (!selectedProcessId) return;
    setClosingContract(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/contracts/${selectedProcessId}/close`, {
        method: 'POST',
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cerrar el contrato.');
      setBannerSuccess('Contrato cerrado formalmente y trasladado a fase de Cierre y Evaluación CGE.');
      await Promise.all([loadProcesses(), loadOverview(selectedProcessId)]);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error cerrando el contrato.');
    } finally {
      setClosingContract(false);
    }
  };

  const sodConflictClient =
    Boolean(actAdminUserId && actTechUserId && actAdminUserId === actTechUserId) ||
    Boolean(
      actWarehouseUserId &&
        (actWarehouseUserId === actAdminUserId || actWarehouseUserId === actTechUserId),
    );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Ejecución Contractual Bilateral y Liquidación
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Control de garantías (LOSNCP Arts. 73–76), planillas con multas Art. 71 y retención 0,4%
            SERCOP (DE 461), actas con segregación NCI 401-01 y cierre formal auditable.
          </p>
        </div>
      </div>

      {bannerError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {bannerError}
        </div>
      )}
      {bannerSuccess && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {bannerSuccess}
        </div>
      )}

      {/* Selector de expediente contractual */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[280px] flex-1">
            <label className="block text-xs font-medium text-slate-700">
              Contrato / Expediente en ejecución
            </label>
            {loadingList ? (
              <p className="mt-2 text-xs text-slate-500">Cargando contratos disponibles…</p>
            ) : processes.length > 0 ? (
              <select
                value={selectedProcessId ?? ''}
                onChange={(e) => setSelectedProcessId(Number(e.target.value))}
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {processes.map((proc) => (
                  <option key={proc.id} value={proc.id}>
                    {proc.code} · {proc.title} ({formatUsd(proc.budgetUsd)})
                  </option>
                ))}
              </select>
            ) : (
              <p className="mt-2 text-xs text-slate-500">
                No hay contratos vinculados a este entorno todavía. Crea un expediente en Expedientes
                y SoD o verifica el RUC adjudicado para operar en modo bilateral.
              </p>
            )}
          </div>

          {overview && (
            <div className="text-right text-xs text-slate-600">
              <p className="font-semibold text-slate-900">
                {isEntity ? 'Perfil: Entidad Contratante / Administrador' : 'Perfil: Contratista Adjudicado (Bilateral)'}
              </p>
              <p className="font-mono text-[11px] text-slate-500">
                Fase: {overview.process.currentPhase} · Estado: {overview.process.status}
              </p>
            </div>
          )}
        </div>
      </div>

      {loadingOverview && (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-xs text-slate-500">
          Cargando liquidación financiera, garantías y actas…
        </div>
      )}

      {overview && !loadingOverview && (
        <>
          {/* Alertas normativas críticas */}
          {overview.summary.penaltyTerminationRisk && (
            <div className="flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
              <div>
                <p className="font-semibold">
                  Alerta de Terminación Unilateral (LOSNCP Art. 94): multas alcanzan el{' '}
                  {overview.summary.penaltyPctOfBudget.toFixed(2)}% del monto contractual
                </p>
                <p className="mt-0.5 text-xs text-red-800">
                  Las multas acumuladas superan el umbral legal del 5%. El Administrador del Contrato
                  debe emitir informe motivado a la Máxima Autoridad y notificar al contratista.
                </p>
              </div>
            </div>
          )}

          {overview.summary.expiringOrExpiredGuaranteesCount > 0 && (
            <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold">
                  {overview.summary.expiringOrExpiredGuaranteesCount} garantía(s) por vencer o vencida(s)
                </p>
                <p className="mt-0.5 text-xs text-amber-900">
                  Mantener pólizas vencidas en ejecución genera glosa de Contraloría (LOCGE Art. 45).
                  Solicita renovación inmediata al contratista antes de autorizar el siguiente pago.
                </p>
              </div>
            </div>
          )}

          {/* 4 KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Ejecución presupuestaria</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {overview.summary.executionPct.toFixed(1)}%
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Planillado: {formatUsd(overview.summary.totalNetBilledUsd)} de{' '}
                {formatUsd(overview.summary.contractBudgetUsd)}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Multas Art. 71 LOSNCP</p>
              <p
                className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                  overview.summary.penaltyTerminationRisk
                    ? 'text-red-700'
                    : overview.summary.totalPenaltiesUsd > 0
                      ? 'text-amber-700'
                      : 'text-slate-900'
                }`}
              >
                {formatUsd(overview.summary.totalPenaltiesUsd)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {overview.summary.penaltyPctOfBudget.toFixed(2)}% del contrato (tope 5% Art. 94)
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Retención 0,4% SERCOP (DE 461)</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                {formatUsd(overview.summary.totalSercop04RetentionUsd)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {overview.summary.requiresSercop04Retention
                  ? 'Obligatoria (contrato ≥ USD 1.000.000)'
                  : 'No aplica (< USD 1.000.000)'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">Pagado confirmado (CUR BCE)</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
                {formatUsd(overview.summary.totalPaidUsd)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Saldo por devengar: {formatUsd(overview.summary.remainingBudgetUsd)}
              </p>
            </div>
          </div>

          {/* Pestañas internas */}
          <div className="flex flex-wrap gap-6 border-b border-slate-200">
            <button
              type="button"
              onClick={() => setActiveTab('installments')}
              className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === 'installments'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Receipt className="h-4 w-4" />
              Planillas, Multas y DE 461
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                ({overview.installments.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('guarantees')}
              className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === 'guarantees'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              Garantías LOSNCP Arts. 73–76
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                ({overview.guarantees.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('receptions')}
              className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === 'receptions'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileSignature className="h-4 w-4" />
              Actas NCI 401-01 y Cierre
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                ({overview.receptionActs.length})
              </span>
            </button>
          </div>

          {/* =============================================================== */}
          {/* TAB 1: PLANILLAS DE PAGO                                        */}
          {/* =============================================================== */}
          {activeTab === 'installments' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600">
                  Cálculo automático de IVA (15%), multa diaria ≥ 1x1000 sobre entregas tardías y
                  retención del 0,4% SERCOP (DE 461) cuando corresponda.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewInstallment((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showNewInstallment ? 'Cerrar formulario' : 'Registrar planilla de pago'}
                </button>
              </div>

              {showNewInstallment && (
                <form
                  onSubmit={(e) => void handleCreateInstallment(e)}
                  className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Nueva planilla de avance / entrega
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Título / Hito de la planilla
                      </label>
                      <input
                        type="text"
                        required
                        value={instTitle}
                        onChange={(e) => setInstTitle(e.target.value)}
                        placeholder="Ej. Planilla 1 — Entrega de equipamiento e instalación"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Factura SRI (opcional)
                      </label>
                      <input
                        type="text"
                        value={instInvoice}
                        onChange={(e) => setInstInvoice(e.target.value)}
                        placeholder="001-002-000001234"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Valor neto (USD sin IVA)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={instNetAmount}
                        onChange={(e) => setInstNetAmount(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">IVA (%)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="25"
                        value={instIvaRate}
                        onChange={(e) => setInstIvaRate(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Fecha límite contractual
                      </label>
                      <input
                        type="date"
                        required
                        value={instDueDate}
                        onChange={(e) => setInstDueDate(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Fecha entrega real
                      </label>
                      <input
                        type="date"
                        value={instDeliveredAt}
                        onChange={(e) => setInstDeliveredAt(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Multa diaria (x1000)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="1"
                        max="20"
                        value={instPenaltyPerMil}
                        onChange={(e) => setInstPenaltyPerMil(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                        <label className="block text-xs font-medium text-slate-700">
                        Amortización anticipo (USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={instAdvanceAmort}
                        onChange={(e) => setInstAdvanceAmort(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Detalle de entregables / informe de avance
                      </label>
                      <input
                        type="text"
                        value={instSummary}
                        onChange={(e) => setInstSummary(e.target.value)}
                        placeholder="Describe el producto, bien o servicio entregado"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewInstallment(false)}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingInstallment}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingInstallment ? 'Calculando y sellando…' : 'Registrar planilla'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {overview.installments.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                    No existen planillas registradas para este contrato todavía.
                  </div>
                ) : (
                  overview.installments.map((inst) => (
                    <div
                      key={inst.id}
                      className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-500">
                              Planilla #{inst.installmentNumber}
                            </span>
                            <h4 className="text-sm font-semibold text-slate-900">{inst.title}</h4>
                          </div>
                          {inst.deliverableSummary && (
                            <p className="mt-0.5 text-xs text-slate-600">{inst.deliverableSummary}</p>
                          )}
                          <p className="mt-1 font-mono text-[11px] text-slate-500">
                            Límite: {formatDate(inst.dueDate)} · Entrega: {formatDate(inst.deliveredAt)}{' '}
                            {inst.delayDays > 0 && (
                              <span className="font-semibold text-red-700">
                                ({inst.delayDays} días de retraso)
                              </span>
                            )}{' '}
                            · SHA-256: {inst.integritySha256.slice(0, 14)}…
                          </p>
                        </div>
                        <div className="text-right">
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                              inst.status === 'PAID'
                                ? 'bg-emerald-50 text-emerald-800'
                                : inst.status === 'OBSERVED'
                                  ? 'bg-red-50 text-red-800'
                                  : 'bg-slate-100 text-slate-800'
                            }`}
                          >
                            {INSTALLMENT_STATUS_LABELS[inst.status]}
                          </span>
                          <p className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                            Líquido a pagar: {formatUsd(inst.payableTotalUsd)}
                          </p>
                        </div>
                      </div>

                      <div className="grid gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:grid-cols-5">
                        <div>
                          <span className="text-slate-400">Neto:</span>{' '}
                          <span className="font-mono font-medium text-slate-800">
                            {formatUsd(inst.netAmountUsd)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">IVA ({inst.ivaRatePct}%):</span>{' '}
                          <span className="font-mono font-medium text-slate-800">
                            {formatUsd(inst.ivaAmountUsd)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Multa Art. 71:</span>{' '}
                          <span className="font-mono font-medium text-red-700">
                            -{formatUsd(inst.penaltyAmountUsd)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Ret. 0,4% DE 461:</span>{' '}
                          <span className="font-mono font-medium text-slate-800">
                            -{formatUsd(inst.sercop04RetentionUsd)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">CUR BCE:</span>{' '}
                          <span className="font-mono font-medium text-emerald-800">
                            {inst.bceCurReference || 'Pendiente'}
                          </span>
                        </div>
                      </div>

                      {inst.observationNote && (
                        <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          <strong>Observación registrada:</strong> {inst.observationNote}
                        </p>
                      )}

                      {isEntity && inst.status !== 'PAID' && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                          {inst.status === 'SUBMITTED' && (
                            <button
                              type="button"
                              disabled={busyInstallmentId === inst.id}
                              onClick={() =>
                                void handleTransitionInstallment(inst.id, 'TECH_APPROVED')
                              }
                              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Aval Técnico / Fiscalización
                            </button>
                          )}
                          {(inst.status === 'SUBMITTED' || inst.status === 'TECH_APPROVED') && (
                            <button
                              type="button"
                              disabled={busyInstallmentId === inst.id}
                              onClick={() =>
                                void handleTransitionInstallment(inst.id, 'ADMIN_APPROVED')
                              }
                              className="rounded-md border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              Aprobar Administrador
                            </button>
                          )}
                          <input
                            type="text"
                            value={curInputs[inst.id] ?? ''}
                            onChange={(e) =>
                              setCurInputs((prev) => ({ ...prev, [inst.id]: e.target.value }))
                            }
                            placeholder="Ref. CUR BCE para pago…"
                            className="rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                          />
                          <button
                            type="button"
                            disabled={busyInstallmentId === inst.id}
                            onClick={() => void handleTransitionInstallment(inst.id, 'PAID')}
                            className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            Registrar Pago
                          </button>
                          <input
                            type="text"
                            value={obsInputs[inst.id] ?? ''}
                            onChange={(e) =>
                              setObsInputs((prev) => ({ ...prev, [inst.id]: e.target.value }))
                            }
                            placeholder="Motivo si observa…"
                            className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busyInstallmentId === inst.id}
                            onClick={() => void handleTransitionInstallment(inst.id, 'OBSERVED')}
                            className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                          >
                            Observar
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: GARANTÍAS CONTRACTUALES LOSNCP                           */}
          {/* =============================================================== */}
          {activeTab === 'guarantees' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600">
                  Custodia y alertas preventivas de renovación (15 días antes del vencimiento) para
                  Fiel Cumplimiento (5%), Buen Uso del Anticipo (100%) y Garantía Técnica.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewGuarantee((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showNewGuarantee ? 'Cerrar formulario' : 'Registrar garantía / póliza'}
                </button>
              </div>

              {showNewGuarantee && (
                <form
                  onSubmit={(e) => void handleCreateGuarantee(e)}
                  className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Registro de garantía contractual (LOSNCP Arts. 73–76)
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Tipo</label>
                      <select
                        value={gType}
                        onChange={(e) => setGType(e.target.value as GuaranteeType)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="FIEL_CUMPLIMIENTO">Fiel Cumplimiento (5%)</option>
                        <option value="BUEN_USO_ANTICIPO">Buen Uso del Anticipo (100%)</option>
                        <option value="GARANTIA_TECNICA">Garantía Técnica</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Número de póliza / garantía
                      </label>
                      <input
                        type="text"
                        required
                        value={gPolicy}
                        onChange={(e) => setGPolicy(e.target.value)}
                        placeholder="POL-FC-2026-00912"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Aseguradora / Banco emisor
                      </label>
                      <input
                        type="text"
                        required
                        value={gIssuer}
                        onChange={(e) => setGIssuer(e.target.value)}
                        placeholder="Seguros Equinoccial / Banco del Pacífico"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Monto (USD)</label>
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        required
                        value={gAmount}
                        onChange={(e) => setGAmount(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Cobertura (%)</label>
                      <input
                        type="number"
                        step="0.1"
                        min="0.1"
                        max="100"
                        value={gCoverage}
                        onChange={(e) => setGCoverage(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Emisión</label>
                      <input
                        type="date"
                        required
                        value={gIssuedAt}
                        onChange={(e) => setGIssuedAt(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Vencimiento</label>
                      <input
                        type="date"
                        required
                        value={gExpiresAt}
                        onChange={(e) => setGExpiresAt(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Alerta previa (días)
                      </label>
                      <input
                        type="number"
                        min="5"
                        max="90"
                        value={gAlertDays}
                        onChange={(e) => setGAlertDays(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Notas de custodia Tesorería
                    </label>
                    <input
                      type="text"
                      value={gNotes}
                      onChange={(e) => setGNotes(e.target.value)}
                      placeholder="Ubicación física en caja fuerte de Tesorería / oficio de entrega"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewGuarantee(false)}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingGuarantee}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingGuarantee ? 'Guardando…' : 'Registrar garantía'}
                    </button>
                  </div>
                </form>
              )}

              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Garantía / Póliza</th>
                      <th className="px-4 py-3">Emisor</th>
                      <th className="px-4 py-3">Monto</th>
                      <th className="px-4 py-3">Vigencia</th>
                      <th className="px-4 py-3">Estado</th>
                      {isEntity && <th className="px-4 py-3">Acciones Tesorería</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {overview.guarantees.length === 0 ? (
                      <tr>
                        <td
                          colSpan={isEntity ? 6 : 5}
                          className="px-4 py-8 text-center text-xs text-slate-500"
                        >
                          Sin garantías registradas en este contrato.
                        </td>
                      </tr>
                    ) : (
                      overview.guarantees.map((g) => (
                        <tr key={g.id}>
                          <td className="px-4 py-3">
                            <p className="text-xs font-semibold text-slate-900">
                              {GUARANTEE_TYPE_LABELS[g.guaranteeType]}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">{g.policyNumber}</p>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700">{g.issuerName}</td>
                          <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 tabular-nums">
                            {formatUsd(g.amountUsd)} ({g.coveragePct}%)
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                            {formatDate(g.issuedAt)} → {formatDate(g.expiresAt)}
                            {g.effectiveStatus !== 'RELEASED' && g.effectiveStatus !== 'EXECUTED' && (
                              <span className="block text-[11px] text-slate-500">
                                {g.daysUntilExpiry >= 0
                                  ? `Restan ${g.daysUntilExpiry} días`
                                  : `Vencida hace ${Math.abs(g.daysUntilExpiry)} días`}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${
                                g.effectiveStatus === 'EXPIRED' || g.effectiveStatus === 'EXECUTED'
                                  ? 'bg-red-50 text-red-800'
                                  : g.effectiveStatus === 'EXPIRING_SOON'
                                    ? 'bg-amber-50 text-amber-800'
                                    : g.effectiveStatus === 'RELEASED'
                                      ? 'bg-slate-100 text-slate-700'
                                      : 'bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {GUARANTEE_STATUS_LABELS[g.effectiveStatus]}
                            </span>
                          </td>
                          {isEntity && (
                            <td className="px-4 py-3">
                              {g.status !== 'RELEASED' && g.status !== 'EXECUTED' ? (
                                <div className="flex flex-wrap gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleUpdateGuaranteeStatus(g.id, 'RELEASED')}
                                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    Liberar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleUpdateGuaranteeStatus(g.id, 'EXECUTED')}
                                    className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                                  >
                                    Ejecutar
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">Cerrada</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: ACTAS NCI 401-01 Y CIERRE FORMAL                         */}
          {/* =============================================================== */}
          {activeTab === 'receptions' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600">
                  La comisión de recepción exige segregación estricta NCI 401-01: el Técnico No
                  Interviniente y el Guardalmacén deben ser servidores distintos del Administrador.
                </p>
                {isEntity && (
                  <button
                    type="button"
                    onClick={() => setShowNewAct((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {showNewAct ? 'Cerrar formulario' : 'Emitir Acta de Recepción (.docx)'}
                  </button>
                )}
              </div>

              {showNewAct && isEntity && (
                <form
                  onSubmit={(e) => void handleCreateReceptionAct(e)}
                  className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Nueva Acta de Entrega-Recepción con liquidación y verificación SoD NCI 401-01
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Tipo de acta</label>
                      <select
                        value={actType}
                        onChange={(e) => setActType(e.target.value as ReceptionActType)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="DEFINITIVA">Recepción Definitiva</option>
                        <option value="UNICA">Recepción Única</option>
                        <option value="PROVISIONAL">Recepción Provisional</option>
                        <option value="PARCIAL">Recepción Parcial</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Número de acta</label>
                      <input
                        type="text"
                        required
                        value={actNumber}
                        onChange={(e) => setActNumber(e.target.value)}
                        placeholder="ACTA-REC-2026-001"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Fecha de suscripción
                      </label>
                      <input
                        type="date"
                        required
                        value={actSignedAt}
                        onChange={(e) => setActSignedAt(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Administrador del Contrato
                      </label>
                      <select
                        required
                        value={actAdminUserId}
                        onChange={(e) => setActAdminUserId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">Selecciona servidor…</option>
                        {overview.availableSigners.map((s) => (
                          <option key={s.userId} value={s.userId}>
                            {s.fullName} ({s.areaCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Técnico No Interviniente (obligatorio)
                      </label>
                      <select
                        required
                        value={actTechUserId}
                        onChange={(e) => setActTechUserId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">Selecciona servidor distinto…</option>
                        {overview.availableSigners.map((s) => (
                          <option key={s.userId} value={s.userId}>
                            {s.fullName} ({s.areaCode})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Guardalmacén / Bodega (opcional)
                      </label>
                      <select
                        value={actWarehouseUserId}
                        onChange={(e) => setActWarehouseUserId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="">No aplica / sin custodia de bienes</option>
                        {overview.availableSigners.map((s) => (
                          <option key={s.userId} value={s.userId}>
                            {s.fullName} ({s.areaCode})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {sodConflictClient && (
                    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      Conflicto NCI 401-01 detectado: el Administrador, el Técnico No Interviniente y
                      el Guardalmacén deben ser servidores distintos. El servidor bloqueará el acta si
                      se repite la misma persona.
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Informe de conformidad técnica y verificación de entregables
                    </label>
                    <textarea
                      rows={3}
                      required
                      minLength={15}
                      value={actConformity}
                      onChange={(e) => setActConformity(e.target.value)}
                      placeholder="Detalla el cumplimiento íntegro de las especificaciones técnicas, plazos y calidad verificada…"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewAct(false)}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingAct || sodConflictClient}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingAct ? 'Sellando acta .docx…' : 'Emitir y sellar Acta (.docx)'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {overview.receptionActs.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                    Todavía no se han emitido Actas de Entrega-Recepción para este contrato.
                  </div>
                ) : (
                  overview.receptionActs.map((act) => (
                    <div
                      key={act.id}
                      className="rounded-lg border border-slate-200 bg-white p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-slate-900">
                              {act.actNumber}
                            </span>
                            <span className="text-xs font-medium text-slate-600">
                              · {RECEPTION_ACT_TYPE_LABELS[act.actType]}
                            </span>
                            {act.sodVerifiedNci401 && (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                SoD NCI 401-01 verificado
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-600">
                            Admin: <strong>{act.contractAdminName}</strong> · Técnico No
                            Interviniente: <strong>{act.nonInterveningTechName ?? 'N/A'}</strong>
                            {act.warehouseName ? ` · Bodega: ${act.warehouseName}` : ''}
                          </p>
                          <p className="mt-1 font-mono text-[11px] text-slate-500">
                            Suscrita: {formatDate(act.signedAt)} · Sello SHA-256:{' '}
                            {act.sha256Hash.slice(0, 18)}…
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDownloadAct(act.id, act.actType, act.actNumber)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Descargar Acta (.docx)
                        </button>
                      </div>
                      <p className="text-xs text-slate-700">{act.technicalConformitySummary}</p>
                    </div>
                  ))
                )}
              </div>

              {/* Panel de Cierre Formal del Contrato */}
              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                      <Lock className="h-4 w-4 text-slate-700" />
                      Cierre Formal del Contrato y Archivo CGE
                    </h3>
                    {overview.process.status === 'COMPLETED' ? (
                      <p className="text-xs text-emerald-700 font-medium">
                        Este contrato ya se encuentra cerrado formalmente en fase de Cierre y
                        Evaluación. Puedes emitir el certificado forense en Auditoría CGE.
                      </p>
                    ) : overview.summary.readyForClosure ? (
                      <p className="text-xs text-emerald-700">
                        Todos los requisitos legales y de Contraloría están cumplidos. Listo para
                        cierre formal definitivo.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-amber-800">
                          Requisitos pendientes antes de habilitar el cierre formal:
                        </p>
                        <ul className="list-disc pl-5 text-xs text-slate-600 space-y-0.5">
                          {overview.summary.closureBlockers.map((blocker, idx) => (
                            <li key={idx}>{blocker}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {isEntity && overview.process.status !== 'COMPLETED' && (
                    <button
                      type="button"
                      disabled={!overview.summary.readyForClosure || closingContract}
                      onClick={() => void handleCloseContract()}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                    >
                      {closingContract ? 'Cerrando contrato…' : 'Cerrar Contrato Formalmente'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}