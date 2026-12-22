import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Calculator,
  CalendarRange,
  CheckCircle2,
  Download,
  FileCheck2,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import type { WorkspaceSection } from './WorkspaceSidebar.tsx';
import {
  MARKET_COMPLIANCE_LABELS,
  MARKET_METHOD_LABELS,
  MARKET_QUOTE_SOURCE_LABELS,
  PAC_QUARTER_LABELS,
  PAC_REFORM_TYPE_LABELS,
  PAC_STATUS_LABELS,
  type AlertSeverity,
  type BilateralAlertsResponse,
  type MarketQuoteSource,
  type MarketSelectionMethod,
  type PacQuarter,
  type PacReformType,
  type PlanningOverviewResponse,
} from '../types/planning.ts';

interface PreparatoryPlanningPanelProps {
  data: WorkspaceBootstrap;
  onNavigateSection: (section: WorkspaceSection) => void;
}

type PlanningTab = 'pac' | 'market' | 'alerts';

interface QuoteDraft {
  sourceType: MarketQuoteSource;
  supplierRuc: string;
  supplierName: string;
  quoteNumber: string;
  quotedAt: string;
  unitPriceUsd: string;
  quantity: string;
}

function formatUsd(n: number): string {
  return `USD ${n.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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

function defaultQuoteDrafts(): QuoteDraft[] {
  const d = todayIso();
  return [
    {
      sourceType: 'PROFORMA_PROVEEDOR',
      supplierRuc: '',
      supplierName: '',
      quoteNumber: 'PROF-001',
      quotedAt: d,
      unitPriceUsd: '',
      quantity: '1',
    },
    {
      sourceType: 'PROFORMA_PROVEEDOR',
      supplierRuc: '',
      supplierName: '',
      quoteNumber: 'PROF-002',
      quotedAt: d,
      unitPriceUsd: '',
      quantity: '1',
    },
    {
      sourceType: 'HISTORICO_SERCOP',
      supplierRuc: '',
      supplierName: '',
      quoteNumber: 'SOCE-REF-003',
      quotedAt: d,
      unitPriceUsd: '',
      quantity: '1',
    },
  ];
}

export function PreparatoryPlanningPanel({
  data,
  onNavigateSection,
}: PreparatoryPlanningPanelProps) {
  const mode = data.activeContext.mode;
  const activeOrgId = data.activeContext.activeOrgId;
  const isSupplierSide = mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC';

  const [tab, setTab] = useState<PlanningTab>(isSupplierSide ? 'alerts' : 'pac');
  const [fiscalYear, setFiscalYear] = useState<number>(new Date().getFullYear());
  const [quarterFilter, setQuarterFilter] = useState<'ALL' | PacQuarter>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | AlertSeverity>('ALL');

  const [overview, setOverview] = useState<PlanningOverviewResponse | null>(null);
  const [alertsData, setAlertsData] = useState<BilateralAlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Formulario nueva partida PAC
  const [showNewPac, setShowNewPac] = useState(false);
  const [pacCode, setPacCode] = useState(`PAC-${new Date().getFullYear()}-001`);
  const [budgetLineCode, setBudgetLineCode] = useState('530405');
  const [pacCpc, setPacCpc] = useState('452300011');
  const [pacDesc, setPacDesc] = useState('');
  const [pacPurchaseType, setPacPurchaseType] = useState<'BIEN' | 'SERVICIO' | 'OBRA' | 'CONSULTORIA'>('BIEN');
  const [pacProcedure, setPacProcedure] = useState('SUBASTA_INVERSA');
  const [pacQuarter, setPacQuarter] = useState<PacQuarter>('C1');
  const [pacBudget, setPacBudget] = useState('');
  const [pacNotes, setPacNotes] = useState('');
  const [savingPac, setSavingPac] = useState(false);

  // Certificación y Reforma inline
  const [certifyingId, setCertifyingId] = useState<number | null>(null);
  const [linkProcessByPac, setLinkProcessByPac] = useState<Record<number, string>>({});
  const [reformTargetId, setReformTargetId] = useState<number | null>(null);
  const [reformResolution, setReformResolution] = useState('');
  const [reformType, setReformType] = useState<PacReformType>('INCREMENTO');
  const [reformNewBudget, setReformNewBudget] = useState('');
  const [reformNewQuarter, setReformNewQuarter] = useState<PacQuarter>('C2');
  const [reformJustification, setReformJustification] = useState('');
  const [savingReform, setSavingReform] = useState(false);

  // Formulario Estudio de Mercado Art. 149
  const [showNewStudy, setShowNewStudy] = useState(false);
  const [studyCode, setStudyCode] = useState(`EM-${new Date().getFullYear()}-001`);
  const [studyTitle, setStudyTitle] = useState('');
  const [studyCpc, setStudyCpc] = useState('452300011');
  const [studyPurchaseType, setStudyPurchaseType] = useState<'BIEN' | 'SERVICIO' | 'OBRA' | 'CONSULTORIA'>('BIEN');
  const [studyMethod, setStudyMethod] = useState<MarketSelectionMethod>('PROMEDIO_SIN_ATIPICOS');
  const [studyPacId, setStudyPacId] = useState<string>('');
  const [studyProcessId, setStudyProcessId] = useState<string>('');
  const [studyJustification, setStudyJustification] = useState(
    'Se compararon proformas vigentes de proveedores habilitados en el RUP e histórico SOCE conforme el Art. 149 del RGLOSNCP, depurando valores atípicos superiores al 25% de la mediana.',
  );
  const [quoteDrafts, setQuoteDrafts] = useState<QuoteDraft[]>(defaultQuoteDrafts);
  const [savingStudy, setSavingStudy] = useState(false);

  // Acuse de alertas
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});
  const [ackingKey, setAckingKey] = useState<string | null>(null);

  useEffect(() => {
    if (isSupplierSide && tab === 'pac') {
      setTab('alerts');
    }
  }, [isSupplierSide, tab]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setBannerError(null);
    try {
      const qs = new URLSearchParams();
      if (activeOrgId) qs.set('orgId', String(activeOrgId));
      qs.set('fiscalYear', String(fiscalYear));

      const alertQs = activeOrgId ? `?orgId=${activeOrgId}` : '';

      const [ovRes, alRes] = await Promise.all([
        authFetch(`/api/planning/overview?${qs.toString()}`),
        authFetch(`/api/planning/alerts${alertQs}`),
      ]);

      const ovJson = (await ovRes.json()) as PlanningOverviewResponse & { error?: string };
      const alJson = (await alRes.json()) as BilateralAlertsResponse & { error?: string };

      if (!ovRes.ok) throw new Error(ovJson.error || 'No se pudo cargar la fase preparatoria.');
      if (!alRes.ok) throw new Error(alJson.error || 'No se pudo cargar el centro de alertas.');

      setOverview(ovJson);
      setAlertsData(alJson);
    } catch (err: unknown) {
      setBannerError(
        err instanceof Error ? err.message : 'Error cargando planificación y alertas.',
      );
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, fiscalYear]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Vista previa en vivo del estudio de mercado
  const liveStudyPreview = useMemo(() => {
    const subtotals = quoteDrafts
      .map((q) => Number(q.unitPriceUsd) * Math.max(0.01, Number(q.quantity) || 1))
      .filter((v) => Number.isFinite(v) && v > 0)
      .sort((a, b) => a - b);
    if (subtotals.length === 0) return null;
    const min = subtotals[0]!;
    const max = subtotals[subtotals.length - 1]!;
    const mean = subtotals.reduce((a, b) => a + b, 0) / subtotals.length;
    const mid = Math.floor(subtotals.length / 2);
    const median =
      subtotals.length % 2 === 1 ? subtotals[mid]! : (subtotals[mid - 1]! + subtotals[mid]!) / 2;
    const dispersionPct = median > 0 ? ((max - min) / median) * 100 : 0;
    return { count: subtotals.length, min, max, mean, median, dispersionPct };
  }, [quoteDrafts]);

  const handleCreatePac = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPac(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch('/api/planning/pac', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          fiscalYear,
          pacCode,
          budgetLineCode,
          cpcCode: pacCpc,
          description: pacDesc,
          purchaseType: pacPurchaseType,
          procedureType: pacProcedure,
          quarter: pacQuarter,
          plannedBudgetUsd: Number(pacBudget),
          notes: pacNotes || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo registrar la partida PAC.');
      setBannerSuccess(`Partida ${pacCode.toUpperCase()} registrada en el PAC ${fiscalYear}.`);
      setShowNewPac(false);
      setPacDesc('');
      setPacBudget('');
      setPacNotes('');
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando partida PAC.');
    } finally {
      setSavingPac(false);
    }
  };

  const handleCertifyPac = async (itemId: number) => {
    setCertifyingId(itemId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const linkedRaw = linkProcessByPac[itemId];
      const linkedProcessId = linkedRaw ? Number(linkedRaw) : null;
      const res = await authFetch(`/api/planning/pac/${itemId}/certify`, {
        method: 'POST',
        body: JSON.stringify({ linkedProcessId }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo emitir la Certificación PAC.');
      setBannerSuccess(
        'Certificación PAC emitida y sellada criptográficamente (SHA-256). Ya puedes descargar el .docx.',
      );
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error certificando PAC.');
    } finally {
      setCertifyingId(null);
    }
  };

  const handleDownloadPacCert = async (itemId: number, code: string) => {
    setBannerError(null);
    try {
      const res = await authFetch(`/api/planning/pac/${itemId}/certification-docx`);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar la Certificación PAC.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Certificacion_PAC_${code}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando Certificación PAC.');
    }
  };

  const handleSubmitReform = async (e: FormEvent) => {
    e.preventDefault();
    if (!reformTargetId) return;
    setSavingReform(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/planning/pac/${reformTargetId}/reform`, {
        method: 'POST',
        body: JSON.stringify({
          reformResolutionNumber: reformResolution,
          reformType,
          newBudgetUsd: reformType === 'ELIMINACION' ? 0 : Number(reformNewBudget),
          newQuarter: reformNewQuarter,
          justification: reformJustification,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo registrar la reforma al PAC.');
      setBannerSuccess('Reforma motivada al PAC aprobada, aplicada y sellada con SHA-256.');
      setReformTargetId(null);
      setReformResolution('');
      setReformJustification('');
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando reforma PAC.');
    } finally {
      setSavingReform(false);
    }
  };

  const handleCreateMarketStudy = async (e: FormEvent) => {
    e.preventDefault();
    setSavingStudy(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const quotesPayload = quoteDrafts.map((q) => ({
        sourceType: q.sourceType,
        supplierRuc: q.supplierRuc,
        supplierName: q.supplierName,
        quoteNumber: q.quoteNumber,
        quotedAt: q.quotedAt,
        unitPriceUsd: Number(q.unitPriceUsd),
        quantity: Number(q.quantity) || 1,
      }));
      const res = await authFetch('/api/planning/market-studies', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          pacItemId: studyPacId ? Number(studyPacId) : null,
          processId: studyProcessId ? Number(studyProcessId) : null,
          studyCode,
          title: studyTitle,
          cpcCode: studyCpc,
          purchaseType: studyPurchaseType,
          selectionMethod: studyMethod,
          technicalJustification: studyJustification,
          quotes: quotesPayload,
        }),
      });
      const json = (await res.json()) as { error?: string; findings?: string[] };
      if (!res.ok) throw new Error(json.error || 'No se pudo registrar el Estudio de Mercado.');
      setBannerSuccess(
        `Estudio de Mercado ${studyCode.toUpperCase()} calculado y sellado conforme Art. 149 RGLOSNCP.`,
      );
      setShowNewStudy(false);
      setStudyTitle('');
      setQuoteDrafts(defaultQuoteDrafts());
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando Estudio de Mercado.');
    } finally {
      setSavingStudy(false);
    }
  };

  const handleDownloadStudyDocx = async (studyId: number, code: string) => {
    setBannerError(null);
    try {
      const res = await authFetch(`/api/planning/market-studies/${studyId}/docx`);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar el Estudio de Mercado.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Estudio_Mercado_${code}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando documento Word.');
    }
  };

  const handleAcknowledgeAlert = async (alertKey: string) => {
    setAckingKey(alertKey);
    setBannerError(null);
    try {
      const res = await authFetch('/api/planning/alerts/acknowledge', {
        method: 'POST',
        body: JSON.stringify({
          alertKey,
          organizationId: activeOrgId,
          note: ackNotes[alertKey]?.trim() || 'Revisado y en gestión por el responsable',
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo registrar el acuse de gestión.');
      setBannerSuccess('Alerta marcada como gestionada con trazabilidad en auditoría.');
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando acuse.');
    } finally {
      setAckingKey(null);
    }
  };

  const handleExportAlertsCsv = async () => {
    setBannerError(null);
    try {
      const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const res = await authFetch(`/api/planning/alerts/export-csv${qs}`);
      if (!res.ok) throw new Error('No se pudo exportar la matriz de alertas.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Alertas_Preventivas_Contrata360_${todayIso()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error exportando CSV.');
    }
  };

  const filteredPacItems = useMemo(() => {
    const items = overview?.pacItems ?? [];
    if (quarterFilter === 'ALL') return items;
    return items.filter((p) => p.quarter === quarterFilter);
  }, [overview, quarterFilter]);

  const filteredAlerts = useMemo(() => {
    const list = alertsData?.alerts ?? [];
    if (severityFilter === 'ALL') return list;
    return list.filter((a) => a.severity === severityFilter);
  }, [alertsData, severityFilter]);

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {isSupplierSide
              ? 'Centro de Alertas Preventivas y Análisis de Precios de Mercado'
              : 'Planificación PAC (Art. 22), Estudio de Mercado (Art. 149) y Alertas'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {isSupplierSide
              ? 'Supervisa vencimientos críticos de garantías, documentos habilitantes de tu bóveda y analiza proformas competitivas frente al mercado.'
              : 'Gestiona tu Plan Anual de Contratación (PAC), emite Certificaciones PAC (.docx), documenta Estudios de Mercado sin valores atípicos y controla vencimientos críticos.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isSupplierSide && (
            <select
              aria-label="Ejercicio fiscal PAC"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs font-medium text-slate-900 tabular-nums"
            >
              {[2025, 2026, 2027].map((yr) => (
                <option key={yr} value={yr}>
                  PAC {yr}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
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

      {/* Pestañas principales */}
      <div className="flex flex-wrap gap-6 border-b border-slate-200">
        {!isSupplierSide && (
          <button
            type="button"
            onClick={() => setTab('pac')}
            className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === 'pac'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <CalendarRange className="h-4 w-4" />
            PAC y Reformas (Art. 22)
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              ({overview?.summary.totalItems ?? 0})
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('market')}
          className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            tab === 'market'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Calculator className="h-4 w-4" />
          Estudio de Mercado (Art. 149)
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            ({overview?.marketStudies.length ?? 0})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab('alerts')}
          className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            tab === 'alerts'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <BellRing className="h-4 w-4" />
          Centro de Alertas Preventivas
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            ({alertsData?.summary.unacknowledged ?? 0} pend.)
          </span>
        </button>
      </div>

      {loading && !overview ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-lg bg-slate-200" />
          <div className="h-48 animate-pulse rounded-lg bg-slate-200" />
        </div>
      ) : null}

      {/* =================================================================== */}
      {/* TAB 1: PLAN ANUAL DE CONTRATACIÓN (PAC ART. 22 LOSNCP)              */}
      {/* =================================================================== */}
      {tab === 'pac' && !isSupplierSide && overview && (
        <div className="space-y-6">
          {/* Franja de KPIs PAC */}
          <div className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-4">
            <div>
              <p className="text-xs text-slate-500">Presupuesto PAC {overview.fiscalYear}</p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {formatUsd(overview.summary.totalPlannedUsd)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {overview.summary.totalItems} partidas activas
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Comprometido / Certificado</p>
              <p className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                {formatUsd(overview.summary.totalCommittedUsd)}
              </p>
              <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                {overview.summary.certifiedCount} certificadas ({overview.summary.executionCoveragePct}%)
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Saldo Disponible PAC</p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {formatUsd(overview.summary.totalAvailableUsd)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">Sin sobre-ejecución permitida</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Distribución Cuatrimestral</p>
              <p className="mt-1 font-mono text-xs text-slate-700 tabular-nums">
                C1: {overview.summary.byQuarter.C1.count} ({formatUsd(overview.summary.byQuarter.C1.plannedUsd)})
              </p>
              <p className="font-mono text-xs text-slate-700 tabular-nums">
                C2: {overview.summary.byQuarter.C2.count} · C3: {overview.summary.byQuarter.C3.count}
              </p>
            </div>
          </div>

          {/* Barra de filtro y acción */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['ALL', 'C1', 'C2', 'C3'] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuarterFilter(q)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    quarterFilter === q
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {q === 'ALL' ? 'Todos los cuatrimestres' : PAC_QUARTER_LABELS[q]}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowNewPac((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              {showNewPac ? 'Cerrar formulario' : 'Registrar partida PAC'}
            </button>
          </div>

          {/* Formulario alta PAC */}
          {showNewPac && (
            <form
              onSubmit={(e) => void handleCreatePac(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
            >
              <h2 className="text-sm font-semibold text-slate-900">
                Nueva partida en el Plan Anual de Contratación (Art. 22 LOSNCP)
              </h2>
              <div className="grid gap-4 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Código PAC</label>
                  <input
                    type="text"
                    required
                    value={pacCode}
                    onChange={(e) => setPacCode(e.target.value)}
                    placeholder="PAC-2026-001"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Partida presupuestaria
                  </label>
                  <input
                    type="text"
                    required
                    value={budgetLineCode}
                    onChange={(e) => setBudgetLineCode(e.target.value)}
                    placeholder="530405"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">CPC Nivel 9</label>
                  <input
                    type="text"
                    required
                    value={pacCpc}
                    onChange={(e) => setPacCpc(e.target.value.replace(/\D/g, ''))}
                    placeholder="452300011"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Presupuesto referencial (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={pacBudget}
                    onChange={(e) => setPacBudget(e.target.value)}
                    placeholder="48500.00"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Tipo de compra</label>
                  <select
                    value={pacPurchaseType}
                    onChange={(e) =>
                      setPacPurchaseType(
                        e.target.value as 'BIEN' | 'SERVICIO' | 'OBRA' | 'CONSULTORIA',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="BIEN">Bien</option>
                    <option value="SERVICIO">Servicio</option>
                    <option value="OBRA">Obra</option>
                    <option value="CONSULTORIA">Consultoría</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Procedimiento LOSNCP
                  </label>
                  <select
                    value={pacProcedure}
                    onChange={(e) => setPacProcedure(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="SUBASTA_INVERSA">Subasta Inversa Electrónica</option>
                    <option value="INFIMA_CUANTIA">Ínfima Cuantía</option>
                    <option value="CATALOGO_ELECTRONICO">Catálogo Electrónico</option>
                    <option value="LICITACION">Licitación</option>
                    <option value="CONCURSO_CONSULTORIA">Concurso de Consultoría</option>
                    <option value="GIRO_ESPECIFICO_NEGOCIO">Giro Específico de Negocio</option>
                    <option value="REGIMEN_ESPECIAL">Régimen Especial</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Cuatrimestre</label>
                  <select
                    value={pacQuarter}
                    onChange={(e) => setPacQuarter(e.target.value as PacQuarter)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="C1">C1 (Ene – Abr)</option>
                    <option value="C2">C2 (May – Ago)</option>
                    <option value="C3">C3 (Sep – Dic)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Descripción del objeto contractual en PAC
                </label>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={pacDesc}
                  onChange={(e) => setPacDesc(e.target.value)}
                  placeholder="Ej. Adquisición de equipamiento informático y licenciamiento institucional"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Observaciones / unidad requirente (opcional)
                </label>
                <input
                  type="text"
                  value={pacNotes}
                  onChange={(e) => setPacNotes(e.target.value)}
                  placeholder="Dirección Administrativa / Proyecto de Inversión"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewPac(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingPac}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingPac ? 'Guardando…' : 'Guardar en PAC'}
                </button>
              </div>
            </form>
          )}

          {/* Tabla de partidas PAC */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-4 py-3">Partida PAC / CPC</th>
                  <th className="px-4 py-3">Objeto y Procedimiento</th>
                  <th className="px-4 py-3">Cuatrimestre</th>
                  <th className="px-4 py-3 text-right">Planificado / Saldo</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredPacItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-xs text-slate-500">
                      No existen partidas PAC registradas para este ejercicio/cuatrimestre. Registra
                      tu primera partida para emitir Certificaciones PAC verificables.
                    </td>
                  </tr>
                ) : (
                  filteredPacItems.map((item) => (
                    <tr key={item.id} className="align-top hover:bg-slate-50/50">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="font-mono text-xs font-semibold text-slate-900">
                          {item.pacCode}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Part. {item.budgetLineCode} · CPC {item.cpcCode}
                        </p>
                      </td>
                      <td className="px-4 py-3 max-w-md">
                        <p className="text-xs font-medium text-slate-900">{item.description}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {item.purchaseType} · {item.procedureLabel}
                          {item.linkedProcessCode ? ` · Exp. ${item.linkedProcessCode}` : ''}
                        </p>
                        {item.certificationNumber && (
                          <p className="mt-0.5 font-mono text-[11px] text-emerald-700">
                            {item.certificationNumber} · SHA-256:{' '}
                            {item.certificationSha256?.slice(0, 12)}…
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {item.quarter}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        <p className="font-semibold text-slate-900">
                          {formatUsd(item.plannedBudgetUsd)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Disp: {formatUsd(item.availableBudgetUsd)}
                        </p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-xs">
                        <span
                          className={
                            item.status === 'REFORMED_OUT'
                              ? 'font-medium text-red-700'
                              : item.status === 'CERTIFIED' || item.status === 'IN_PROCESS'
                                ? 'font-medium text-emerald-700'
                                : 'font-medium text-slate-700'
                          }
                        >
                          {PAC_STATUS_LABELS[item.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.status !== 'REFORMED_OUT' && !item.certificationNumber && (
                            <>
                              {overview.linkableProcesses.length > 0 && (
                                <select
                                  aria-label="Vincular expediente"
                                  value={linkProcessByPac[item.id] ?? ''}
                                  onChange={(e) =>
                                    setLinkProcessByPac((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.value,
                                    }))
                                  }
                                  className="max-w-[140px] rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                                >
                                  <option value="">Sin vincular</option>
                                  {overview.linkableProcesses.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.code}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <button
                                type="button"
                                disabled={certifyingId === item.id}
                                onClick={() => void handleCertifyPac(item.id)}
                                className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                              >
                                <FileCheck2 className="h-3.5 w-3.5" />
                                {certifyingId === item.id ? 'Certificando…' : 'Certificar PAC'}
                              </button>
                            </>
                          )}
                          {item.certificationNumber && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadPacCert(item.id, item.pacCode)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Cert. .docx
                            </button>
                          )}
                          {item.status !== 'REFORMED_OUT' && (
                            <button
                              type="button"
                              onClick={() => {
                                setReformTargetId(item.id);
                                setReformNewBudget(String(item.plannedBudgetUsd));
                                setReformNewQuarter(item.quarter);
                                setReformResolution(`RES-PAC-${fiscalYear}-00${overview.reforms.length + 1}`);
                              }}
                              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              Reformar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Formulario de Reforma Motivada al PAC */}
          {reformTargetId && (
            <form
              onSubmit={(e) => void handleSubmitReform(e)}
              className="space-y-4 rounded-lg border border-slate-300 bg-white p-5"
            >
              <h3 className="text-sm font-semibold text-slate-900">
                Registrar Reforma Motivada al PAC (Resolución Administrativa)
              </h3>
              <div className="grid gap-4 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Número de Resolución
                  </label>
                  <input
                    type="text"
                    required
                    value={reformResolution}
                    onChange={(e) => setReformResolution(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Tipo de reforma</label>
                  <select
                    value={reformType}
                    onChange={(e) => setReformType(e.target.value as PacReformType)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {(Object.keys(PAC_REFORM_TYPE_LABELS) as PacReformType[]).map((k) => (
                      <option key={k} value={k}>
                        {PAC_REFORM_TYPE_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nuevo presupuesto (USD)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={reformType === 'ELIMINACION'}
                    required={reformType !== 'ELIMINACION'}
                    value={reformType === 'ELIMINACION' ? '0' : reformNewBudget}
                    onChange={(e) => setReformNewBudget(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nuevo cuatrimestre
                  </label>
                  <select
                    value={reformNewQuarter}
                    onChange={(e) => setReformNewQuarter(e.target.value as PacQuarter)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="C1">C1 (Ene – Abr)</option>
                    <option value="C2">C2 (May – Ago)</option>
                    <option value="C3">C3 (Sep – Dic)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Motivación técnica y presupuestaria (Art. 43 RGLOSNCP)
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={15}
                  value={reformJustification}
                  onChange={(e) => setReformJustification(e.target.value)}
                  placeholder="Sustenta la necesidad de la reforma presupuestaria o reprogramación de cuatrimestre…"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReformTargetId(null)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingReform}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingReform ? 'Aprobando y sellando…' : 'Aprobar reforma PAC'}
                </button>
              </div>
            </form>
          )}

          {/* Historial de Reformas */}
          {overview.reforms.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Historial auditable de reformas al PAC ({overview.reforms.length})
                </h3>
              </div>
              <div className="divide-y divide-slate-200">
                {overview.reforms.map((r) => (
                  <div key={r.id} className="px-5 py-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-slate-900">
                        <span className="font-mono">{r.reformResolutionNumber}</span> · {r.pacCode}{' '}
                        · {PAC_REFORM_TYPE_LABELS[r.reformType]}
                      </p>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatUsd(r.previousBudgetUsd)} → {formatUsd(r.newBudgetUsd)} ({r.previousQuarter}{' '}
                        → {r.newQuarter})
                      </span>
                    </div>
                    <p className="mt-1 text-slate-600">{r.justification}</p>
                    <p className="mt-1 font-mono text-[11px] text-slate-400">
                      Aprobó: {r.approvedByName} · {formatDate(r.createdAt)} · SHA-256:{' '}
                      {r.sha256Hash.slice(0, 16)}…
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: ESTUDIO DE MERCADO Y PRESUPUESTO REFERENCIAL (ART. 149)      */}
      {/* =================================================================== */}
      {tab === 'market' && overview && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 max-w-2xl">
              Documenta al menos 3 proformas o referencias SOCE (Art. 149 RGLOSNCP). El motor detecta
              automáticamente cotizaciones vencidas (&gt; 90 días) y atípicos (&gt; 25% sobre la
              mediana) antes de emitir el informe Word sellado.
            </p>
            <button
              type="button"
              onClick={() => setShowNewStudy((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              {showNewStudy ? 'Cerrar formulario' : 'Nuevo Estudio de Mercado'}
            </button>
          </div>

          {showNewStudy && (
            <form
              onSubmit={(e) => void handleCreateMarketStudy(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
            >
              <h2 className="text-sm font-semibold text-slate-900">
                Estudio de Mercado y Determinación de Presupuesto Referencial (Art. 149)
              </h2>

              <div className="grid gap-4 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Código Estudio</label>
                  <input
                    type="text"
                    required
                    value={studyCode}
                    onChange={(e) => setStudyCode(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">CPC Nivel 9</label>
                  <input
                    type="text"
                    required
                    value={studyCpc}
                    onChange={(e) => setStudyCpc(e.target.value.replace(/\D/g, ''))}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Tipo de compra</label>
                  <select
                    value={studyPurchaseType}
                    onChange={(e) =>
                      setStudyPurchaseType(
                        e.target.value as 'BIEN' | 'SERVICIO' | 'OBRA' | 'CONSULTORIA',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="BIEN">Bien</option>
                    <option value="SERVICIO">Servicio</option>
                    <option value="OBRA">Obra</option>
                    <option value="CONSULTORIA">Consultoría</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Método de determinación
                  </label>
                  <select
                    value={studyMethod}
                    onChange={(e) => setStudyMethod(e.target.value as MarketSelectionMethod)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {(Object.keys(MARKET_METHOD_LABELS) as MarketSelectionMethod[]).map((m) => (
                      <option key={m} value={m}>
                        {MARKET_METHOD_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Objeto del estudio de mercado
                  </label>
                  <input
                    type="text"
                    required
                    minLength={8}
                    value={studyTitle}
                    onChange={(e) => setStudyTitle(e.target.value)}
                    placeholder="Ej. Servicio de mantenimiento preventivo de servidores institucionales"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                {!isSupplierSide && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Partida PAC</label>
                      <select
                        value={studyPacId}
                        onChange={(e) => setStudyPacId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs"
                      >
                        <option value="">Opcional</option>
                        {overview.pacItems.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.pacCode}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Expediente</label>
                      <select
                        value={studyProcessId}
                        onChange={(e) => setStudyProcessId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs"
                      >
                        <option value="">Opcional</option>
                        {overview.linkableProcesses.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Filas de Proformas */}
              <div className="space-y-2.5 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Cuadro comparativo de proformas / fuentes ({quoteDrafts.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setQuoteDrafts((prev) => [
                        ...prev,
                        {
                          sourceType: 'PROFORMA_PROVEEDOR',
                          supplierRuc: '',
                          supplierName: '',
                          quoteNumber: `PROF-00${prev.length + 1}`,
                          quotedAt: todayIso(),
                          unitPriceUsd: '',
                          quantity: '1',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    Agregar fuente
                  </button>
                </div>

                {quoteDrafts.map((q, idx) => (
                  <div
                    key={idx}
                    className="grid gap-2 border-b border-slate-100 pb-3 sm:grid-cols-12 items-end"
                  >
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500">Fuente</label>
                      <select
                        value={q.sourceType}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, sourceType: e.target.value as MarketQuoteSource }
                                : row,
                            ),
                          )
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      >
                        {(Object.keys(MARKET_QUOTE_SOURCE_LABELS) as MarketQuoteSource[]).map(
                          (k) => (
                            <option key={k} value={k}>
                              {MARKET_QUOTE_SOURCE_LABELS[k]}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500">RUC Proveedor</label>
                      <input
                        type="text"
                        required
                        value={q.supplierRuc}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, supplierRuc: e.target.value } : row,
                            ),
                          )
                        }
                        placeholder="1790012345001"
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500">Razón Social</label>
                      <input
                        type="text"
                        required
                        value={q.supplierName}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, supplierName: e.target.value } : row,
                            ),
                          )
                        }
                        placeholder="Proveedor S.A."
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className="block text-[11px] text-slate-500">Ref.</label>
                      <input
                        type="text"
                        required
                        value={q.quoteNumber}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quoteNumber: e.target.value } : row,
                            ),
                          )
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-slate-500">Fecha</label>
                      <input
                        type="date"
                        required
                        value={q.quotedAt}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quotedAt: e.target.value } : row,
                            ),
                          )
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className="block text-[11px] text-slate-500">Cant.</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={q.quantity}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quantity: e.target.value } : row,
                            ),
                          )
                        }
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-1">
                      <label className="block text-[11px] text-slate-500">P. Unit.</label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={q.unitPriceUsd}
                        onChange={(e) =>
                          setQuoteDrafts((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unitPriceUsd: e.target.value } : row,
                            ),
                          )
                        }
                        placeholder="1500"
                        className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1.5 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {quoteDrafts.length > 1 && (
                        <button
                          type="button"
                          aria-label="Eliminar fuente"
                          onClick={() =>
                            setQuoteDrafts((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="rounded border border-slate-200 p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                {liveStudyPreview && (
                  <div className="flex flex-wrap items-center gap-6 rounded-md bg-slate-50 px-4 py-2.5 font-mono text-xs text-slate-700 tabular-nums">
                    <span>Mín: {formatUsd(liveStudyPreview.min)}</span>
                    <span>Mediana: {formatUsd(liveStudyPreview.median)}</span>
                    <span>Promedio: {formatUsd(liveStudyPreview.mean)}</span>
                    <span>Máx: {formatUsd(liveStudyPreview.max)}</span>
                    <span
                      className={
                        liveStudyPreview.dispersionPct > 30 ? 'font-semibold text-amber-700' : ''
                      }
                    >
                      Dispersión: {liveStudyPreview.dispersionPct.toFixed(1)}%
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Justificación técnica del método de cálculo
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={15}
                  value={studyJustification}
                  onChange={(e) => setStudyJustification(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewStudy(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingStudy}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingStudy ? 'Calculando y sellando…' : 'Calcular y sellar Estudio de Mercado'}
                </button>
              </div>
            </form>
          )}

          {/* Lista de Estudios de Mercado */}
          <div className="space-y-3">
            {overview.marketStudies.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                Aún no existen Estudios de Mercado registrados. Crea uno comparando al menos 3
                proformas o históricos SOCE para calcular tu Presupuesto Referencial sellado.
              </div>
            ) : (
              overview.marketStudies.map((study) => (
                <article
                  key={study.id}
                  className="rounded-lg border border-slate-200 bg-white p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-slate-900">
                          {study.studyCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">CPC {study.cpcCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{MARKET_METHOD_LABELS[study.selectionMethod]}</span>
                        {study.pacCode && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">PAC {study.pacCode}</span>
                          </>
                        )}
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-slate-900">{study.title}</h3>
                      <p className="mt-1 text-xs">
                        <span
                          className={
                            study.legalComplianceStatus === 'CONFORME_ART149'
                              ? 'font-medium text-emerald-700'
                              : 'font-medium text-amber-800'
                          }
                        >
                          {MARKET_COMPLIANCE_LABELS[study.legalComplianceStatus]}
                        </span>
                        <span className="mx-2 text-slate-300">·</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          SHA-256: {study.integritySha256.slice(0, 16)}…
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <p className="text-[11px] text-slate-500">Presupuesto Referencial</p>
                        <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                          {formatUsd(study.computedBudgetUsd)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDownloadStudyDocx(study.id, study.studyCode)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Word (.docx)
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-3 border-t border-slate-100 pt-3 font-mono text-xs text-slate-600 tabular-nums sm:grid-cols-5">
                    <div>Mínimo: {formatUsd(study.minQuoteUsd)}</div>
                    <div>Mediana: {formatUsd(study.medianQuoteUsd)}</div>
                    <div>Promedio: {formatUsd(study.meanQuoteUsd)}</div>
                    <div>Máximo: {formatUsd(study.maxQuoteUsd)}</div>
                    <div>
                      Dispersión: {study.dispersionPct.toFixed(1)}% ({study.outlierCount} atíp.)
                    </div>
                  </div>

                  <div className="overflow-x-auto border-t border-slate-100 pt-2">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[11px] text-slate-500">
                        <tr>
                          <th className="py-1.5 pr-3">Fuente / Proveedor</th>
                          <th className="py-1.5 pr-3">Ref. y Fecha</th>
                          <th className="py-1.5 pr-3 text-right">Subtotal</th>
                          <th className="py-1.5">Evaluación Art. 149</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {study.quotes.map((q) => (
                          <tr key={q.id}>
                            <td className="py-1.5 pr-3">
                              <span className="font-medium text-slate-900">{q.supplierName}</span>{' '}
                              <span className="font-mono text-slate-500">({q.supplierRuc})</span>
                            </td>
                            <td className="py-1.5 pr-3 font-mono text-slate-600">
                              {q.quoteNumber} · {formatDate(q.quotedAt)}
                            </td>
                            <td className="py-1.5 pr-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                              {formatUsd(q.subtotalUsd)}
                            </td>
                            <td className="py-1.5">
                              {q.isOutlier ? (
                                <span className="text-amber-800">
                                  Atípica{q.excludedFromCalculation ? ' (excluida)' : ''}:{' '}
                                  {q.outlierReason}
                                </span>
                              ) : (
                                <span className="text-emerald-700">Válida</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </article>
              ))
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: CENTRO UNIFICADO DE ALERTAS PREVENTIVAS BILATERALES          */}
      {/* =================================================================== */}
      {tab === 'alerts' && alertsData && (
        <div className="space-y-5">
          {/* KPIs Alertas */}
          <div className="grid gap-4 rounded-lg border border-slate-200 bg-white p-5 sm:grid-cols-4">
            <div>
              <p className="text-xs text-slate-500">Alertas Críticas (Vencidas)</p>
              <p className="mt-1 font-mono text-lg font-bold text-red-700 tabular-nums">
                {alertsData.summary.critical}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Prioridad Alta (Próximas)</p>
              <p className="mt-1 font-mono text-lg font-bold text-amber-700 tabular-nums">
                {alertsData.summary.high}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Preventivas (PAC / Seguimiento)</p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {alertsData.summary.preventive}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Pendientes de Acuse</p>
              <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                {alertsData.summary.unacknowledged} / {alertsData.summary.total}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['ALL', 'CRITICA', 'ALTA', 'PREVENTIVA'] as const).map((sev) => (
                <button
                  key={sev}
                  type="button"
                  onClick={() => setSeverityFilter(sev)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    severityFilter === sev
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {sev === 'ALL'
                    ? 'Todas'
                    : sev === 'CRITICA'
                      ? 'Críticas'
                      : sev === 'ALTA'
                        ? 'Altas'
                        : 'Preventivas'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void handleExportAlertsCsv()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Exportar matriz (.csv)
            </button>
          </div>

          {filteredAlerts.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center space-y-1.5">
              <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-700" />
              <p className="text-sm font-semibold text-slate-900">
                Sin vencimientos ni alertas críticas pendientes
              </p>
              <p className="text-xs text-slate-500">
                Todas las garantías contractuales, hitos del Doble Reloj, documentos de bóveda y
                partidas PAC se encuentran al día en este contexto.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAlerts.map((alert) => (
                <div
                  key={alert.alertKey}
                  className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            alert.severity === 'CRITICA'
                              ? 'text-red-700'
                              : alert.severity === 'ALTA'
                                ? 'text-amber-700'
                                : 'text-slate-700'
                          }`}
                        >
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {alert.severity}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono text-slate-600">{alert.entityLabel}</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-500">{alert.legalReference}</span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900">{alert.title}</h3>
                      <p className="text-xs text-slate-600">{alert.detail}</p>
                      {alert.dueAt && (
                        <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Fecha límite: {formatDate(alert.dueAt)}
                          {alert.daysRemaining !== null
                            ? alert.daysRemaining < 0
                              ? ` (Vencido hace ${Math.abs(alert.daysRemaining)} días)`
                              : ` (Restan ${alert.daysRemaining} días)`
                            : ''}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onNavigateSection(alert.targetSection)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      Ir al módulo
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    {alert.acknowledged ? (
                      <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Gestionada el {formatDate(alert.acknowledgedAt)} — {alert.acknowledgeNote}
                      </p>
                    ) : (
                      <div className="flex flex-1 flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={ackNotes[alert.alertKey] ?? ''}
                          onChange={(e) =>
                            setAckNotes((prev) => ({
                              ...prev,
                              [alert.alertKey]: e.target.value,
                            }))
                          }
                          placeholder="Registra acción preventiva / oficio de seguimiento…"
                          className="min-w-[240px] flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={ackingKey === alert.alertKey}
                          onClick={() => void handleAcknowledgeAlert(alert.alertKey)}
                          className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          {ackingKey === alert.alertKey ? 'Guardando…' : 'Acusar gestión'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}