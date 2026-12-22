import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileSearch,
  FileUp,
  FolderLock,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  VAULT_CATEGORIES,
  type BidAnalysisDto,
  type SupplierVaultItemDto,
  type SupplierVaultResponse,
} from '../types/block5.ts';

interface SupplierWorkspacePanelProps {
  data: WorkspaceBootstrap;
}

type SupplierTab = 'bids' | 'vault';

const SAMPLE_TDR_TEXT = `TÉRMINOS DE REFERENCIA — ADQUISICIÓN DE ESTACIONES DE TRABAJO Y PORTÁTILES
1. ESPECIFICACIONES TÉCNICAS: Se requiere exclusivamente marca ThinkPro X15 con carta de distribuidor exclusivo del fabricante.
2. PLAZO DE ENTREGA: Entrega inmediata en 48 horas a partir de la suscripción de la orden.
3. REQUISITOS HABILITANTES: Experiencia específica acreditada con actas de entrega-recepción definitivas, estados financieros y declaración de patrimonio, personal técnico con título SENESCYT, garantía técnica de 36 meses y cumplimiento de Valor Agregado Ecuatoriano (VAE).
4. PROCEDIMIENTO REFERENCIAL: En caso de declararse desierto se tramitará por Cotización de bienes conforme normativa anterior y se solicitará certificación ISO 9001 obligatoria.`;

function formatShortDate(iso: string | null): string {
  if (!iso) return 'Sin vencimiento';
  return new Date(iso).toLocaleDateString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

function renderVaultStatus(status: SupplierVaultItemDto['status']) {
  if (status === 'VALID') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Vigente
      </span>
    );
  }
  if (status === 'EXPIRING_SOON') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
        <Clock className="h-3.5 w-3.5" />
        Por vencer
      </span>
    );
  }
  if (status === 'EXPIRED') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
        <AlertOctagon className="h-3.5 w-3.5" />
        Vencido
      </span>
    );
  }
  return <span className="text-xs text-slate-500">Pendiente</span>;
}

function renderRequirementStatus(status: BidAnalysisDto['requirementsMatrix'][number]['vaultStatus']) {
  switch (status) {
    case 'READY':
      return <span className="text-xs font-medium text-emerald-700">Respaldado en bóveda</span>;
    case 'EXPIRING_SOON':
      return <span className="text-xs font-medium text-amber-700">Por vencer</span>;
    case 'EXPIRED':
      return <span className="text-xs font-medium text-red-700">Vencido en bóveda</span>;
    case 'CPC_MISMATCH':
      return <span className="text-xs font-semibold text-red-700">CPC no habilitado en RUP</span>;
    case 'MISSING':
      return <span className="text-xs font-medium text-amber-700">Faltante en bóveda</span>;
    default:
      return <span className="text-xs text-slate-600">Verificación manual</span>;
  }
}

export function SupplierWorkspacePanel({ data }: SupplierWorkspacePanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;
  const isSupplierContext =
    data.activeContext.mode === 'SUPPLIER' || data.activeContext.mode === 'CONSULTANT_MULTI_RUC';

  const [tab, setTab] = useState<SupplierTab>('bids');
  const [vault, setVault] = useState<SupplierVaultResponse | null>(null);
  const [bids, setBids] = useState<BidAnalysisDto[]>([]);
  const [selectedBidId, setSelectedBidId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Formulario de análisis de Pliego / TDR
  const [showAnalyzeForm, setShowAnalyzeForm] = useState(false);
  const [soceCode, setSoceCode] = useState('');
  const [entityRucLookup, setEntityRucLookup] = useState('');
  const [lookingUpEntity, setLookingUpEntity] = useState(false);
  const [entityLookupFeedback, setEntityLookupFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [entityName, setEntityName] = useState('');
  const [processTitle, setProcessTitle] = useState('');
  const [procedureType, setProcedureType] = useState('SUBASTA_INVERSA');
  const [cpcCode, setCpcCode] = useState('');
  const [budgetUsd, setBudgetUsd] = useState('');
  const [rawText, setRawText] = useState('');
  const [tdrFileName, setTdrFileName] = useState('');
  const [tdrFileBase64, setTdrFileBase64] = useState<string | undefined>(undefined);
  const [analyzing, setAnalyzing] = useState(false);

  // Decisión Go/No-Go en detalle
  const [decisionNote, setDecisionNote] = useState('');
  const [savingDecision, setSavingDecision] = useState(false);

  // Formulario Bóveda Habilitante
  const [vaultCategory, setVaultCategory] = useState<SupplierVaultItemDto['category']>('RUP');
  const [vaultTitle, setVaultTitle] = useState('');
  const [vaultIssuedAt, setVaultIssuedAt] = useState('');
  const [vaultExpiresAt, setVaultExpiresAt] = useState('');
  const [vaultCpcsText, setVaultCpcsText] = useState('');
  const [vaultNotes, setVaultNotes] = useState('');
  const [vaultFileName, setVaultFileName] = useState('');
  const [vaultFileBase64, setVaultFileBase64] = useState<string | undefined>(undefined);
  const [savingVault, setSavingVault] = useState(false);

  const loadAll = useCallback(async () => {
    if (!activeOrgId) return;
    setLoading(true);
    setBannerError(null);
    try {
      const [vaultRes, bidsRes] = await Promise.all([
        authFetch(`/api/supplier/vault?orgId=${activeOrgId}`),
        authFetch(`/api/supplier/bids?orgId=${activeOrgId}`),
      ]);
      const vaultJson = (await vaultRes.json()) as SupplierVaultResponse & { error?: string };
      const bidsJson = (await bidsRes.json()) as { bids?: BidAnalysisDto[]; error?: string };

      if (!vaultRes.ok) throw new Error(vaultJson.error || 'No se pudo cargar la bóveda.');
      if (!bidsRes.ok) throw new Error(bidsJson.error || 'No se pudieron cargar los análisis.');

      setVault(vaultJson);
      const nextBids = bidsJson.bids ?? [];
      setBids(nextBids);
      setSelectedBidId((prev) =>
        prev && nextBids.some((b) => b.id === prev) ? prev : (nextBids[0]?.id ?? null),
      );
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error cargando el espacio del proveedor.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedBid = bids.find((b) => b.id === selectedBidId) ?? null;

  useEffect(() => {
    if (selectedBid) {
      setDecisionNote(selectedBid.goNoGoReason ?? '');
    }
  }, [selectedBid]);

  // Verificación automática del RUC de la Entidad Contratante vía SRI
  useEffect(() => {
    const cleaned = entityRucLookup.replace(/\D/g, '');
    if (cleaned.length !== 13) {
      setEntityLookupFeedback(null);
      return;
    }
    let cancelled = false;
    setLookingUpEntity(true);
    setEntityLookupFeedback(null);
    void (async () => {
      try {
        const res = await fetch(`/api/auth/lookup-id/${cleaned}`);
        const payload = (await res.json()) as {
          validChecksum?: boolean;
          foundInOfficialRegistry?: boolean;
          legalName?: string | null;
          provinceName?: string;
          message?: string;
        };
        if (cancelled) return;
        if (payload.foundInOfficialRegistry && payload.legalName) {
          setEntityName(payload.legalName);
          setEntityLookupFeedback({
            ok: true,
            text: `Entidad verificada en SRI${payload.provinceName ? ` · ${payload.provinceName}` : ''}`,
          });
        } else if (payload.validChecksum === false) {
          setEntityLookupFeedback({
            ok: false,
            text: payload.message || 'El RUC no supera la verificación ecuatoriana.',
          });
        } else if (payload.message) {
          setEntityLookupFeedback({
            ok: true,
            text: payload.message,
          });
        }
      } catch {
        // Permite continuar con ingreso manual si SRI tarda en responder
      } finally {
        if (!cancelled) setLookingUpEntity(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entityRucLookup]);

  const handleTdrFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setBannerError('Sube el Pliego o TDR en formato Word (.docx) o pega el texto abajo.');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setTdrFileName(file.name);
      setTdrFileBase64(base64);
      setBannerError(null);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error leyendo el archivo .docx.');
    }
  };

  const handleVaultFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const base64 = await readFileAsBase64(file);
      setVaultFileName(file.name);
      setVaultFileBase64(base64);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error leyendo el respaldo.');
    }
  };

  const handleLoadSampleTdr = () => {
    setSoceCode('SIE-GAD-2026-014');
    setEntityRucLookup('1760003410001');
    setEntityName('Gobierno Autónomo Descentralizado Municipal');
    setProcessTitle('Adquisición de estaciones de trabajo y portátiles para gestión operativa');
    setProcedureType('SUBASTA_INVERSA');
    setCpcCode('452300011');
    setBudgetUsd('125000');
    setRawText(SAMPLE_TDR_TEXT);
    setBannerSuccess('Ejemplo de Pliego/TDR cargado. Pulsa "Analizar Pliego y TDR" para ver el diagnóstico.');
  };

  const handleAnalyzeBid = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    setAnalyzing(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch('/api/supplier/bids/analyze', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          soceCode,
          entityName,
          processTitle,
          procedureType,
          cpcCode,
          budgetUsd: Number(budgetUsd),
          tdrFileName: tdrFileName || undefined,
          tdrFileBase64,
          rawText,
        }),
      });
      const payload = (await res.json()) as {
        bid?: BidAnalysisDto;
        summary?: { recommendationSummary: string };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo completar el análisis del pliego.');

      setBannerSuccess(
        `Pliego ${payload.bid?.soceCode} analizado. ${payload.summary?.recommendationSummary ?? ''}`,
      );
      setShowAnalyzeForm(false);
      setSoceCode('');
      setEntityRucLookup('');
      setEntityName('');
      setProcessTitle('');
      setRawText('');
      setTdrFileName('');
      setTdrFileBase64(undefined);
      await loadAll();
      if (payload.bid?.id) {
        setSelectedBidId(payload.bid.id);
      }
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error analizando el Pliego/TDR.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleToggleChecklistItem = async (bidId: number, reqId: string) => {
    setBannerError(null);
    try {
      const res = await authFetch(`/api/supplier/bids/${bidId}`, {
        method: 'PATCH',
        body: JSON.stringify({ toggleRequirementId: reqId }),
      });
      const payload = (await res.json()) as { bid?: BidAnalysisDto; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar el requisito.');
      if (payload.bid) {
        setBids((prev) => prev.map((b) => (b.id === bidId ? payload.bid! : b)));
      }
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error actualizando checklist.');
    }
  };

  const handleUpdateDecision = async (decision: BidAnalysisDto['decision']) => {
    if (!selectedBid) return;
    setSavingDecision(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/supplier/bids/${selectedBid.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, goNoGoReason: decisionNote }),
      });
      const payload = (await res.json()) as { bid?: BidAnalysisDto; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar la decisión.');
      if (payload.bid) {
        setBids((prev) => prev.map((b) => (b.id === selectedBid.id ? payload.bid! : b)));
      }
      setBannerSuccess('Decisión de participación registrada con trazabilidad.');
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error guardando decisión.');
    } finally {
      setSavingDecision(false);
    }
  };

  const handleDownloadQuestionsDocx = async (bid: BidAnalysisDto) => {
    setBannerError(null);
    try {
      const res = await authFetch(`/api/supplier/bids/${bid.id}/export-questions-docx`, {
        method: 'POST',
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo generar el pliego de preguntas.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Preguntas_SOCE_${bid.soceCode.replace(/[^a-zA-Z0-9_-]/g, '_')}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando preguntas en Word.');
    }
  };

  const handleCopyQuestion = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setBannerSuccess('Pregunta copiada al portapapeles lista para pegar en el SOCE.');
    } catch {
      setBannerError('No se pudo copiar automáticamente; selecciona el texto manualmente.');
    }
  };

  const handleSaveVaultItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    setSavingVault(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const cpcs = vaultCpcsText
        .split(/[\s,;]+/)
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => c.length >= 5 && c.length <= 9);

      const res = await authFetch('/api/supplier/vault', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          category: vaultCategory,
          title: vaultTitle,
          fileName: vaultFileName || null,
          fileBase64: vaultFileBase64,
          issuedAt: vaultIssuedAt || null,
          expiresAt: vaultExpiresAt || null,
          rupEnabledCpcs: vaultCategory === 'RUP' ? cpcs : undefined,
          notes: vaultNotes || undefined,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar en la bóveda.');

      setBannerSuccess('Documento habilitante guardado y sincronizado con el análisis de pliegos.');
      setVaultTitle('');
      setVaultIssuedAt('');
      setVaultExpiresAt('');
      setVaultCpcsText('');
      setVaultNotes('');
      setVaultFileName('');
      setVaultFileBase64(undefined);
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error guardando en bóveda.');
    } finally {
      setSavingVault(false);
    }
  };

  const handleDeleteVaultItem = async (itemId: number) => {
    setBannerError(null);
    try {
      const res = await authFetch(`/api/supplier/vault/${itemId}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo eliminar el documento.');
      }
      setBannerSuccess('Documento retirado de la bóveda.');
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error eliminando documento.');
    }
  };

  if (!activeOrgId) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8">
        <h1 className="text-xl font-bold text-slate-900">Mesa de Pliegos y Bóveda del Oferente</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-600">
          {isSupplierContext
            ? 'Selecciona o registra primero una empresa proveedora (o un RUC cliente en modo Consultor Multi-RUC) en Entorno y Modalidad para analizar pliegos del SOCE y administrar tu bóveda habilitante.'
            : 'Este espacio está diseñado para Proveedores / Oferentes y Consultores Multi-RUC. Cambia la modalidad en la barra lateral para analizar pliegos publicados por entidades contratantes.'}
        </p>
      </div>
    );
  }

  const readyCheckCount = selectedBid
    ? selectedBid.requirementsMatrix.filter((r) => r.checked).length
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ec-blue-950">
            Mesa de Pliegos, TDR y Bóveda del Oferente
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Trabaja directamente sobre los pliegos y TDR publicados por la entidad: valida tu RUP y
            bóveda habilitante, detecta direccionamiento y prepara preguntas formales para el SOCE.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setTab('bids');
            setShowAnalyzeForm((v) => !v);
          }}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ec-blue-700 whitespace-nowrap shrink-0"
        >
          <FileSearch className="h-4 w-4" />
          {showAnalyzeForm ? 'Cerrar formulario' : 'Analizar nuevo Pliego / TDR'}
        </button>
      </div>

      {/* Franja de métricas clave */}
      <div className="grid grid-cols-2 gap-4 border-y border-ec-border py-4 sm:grid-cols-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Pliegos analizados</p>
          <p className="mt-1 font-mono text-xl font-bold text-ec-blue-950 tabular-nums">
            {bids.length}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">CPCs habilitados en tu RUP</p>
          <p className="mt-1 font-mono text-xl font-bold text-ec-blue-950 tabular-nums">
            {vault?.summary.rupEnabledCpcsCount ?? 0}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Documentos vigentes en bóveda</p>
          <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
            {vault?.summary.valid ?? 0}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Por vencer o vencidos</p>
          <p
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              (vault?.summary.expired ?? 0) > 0
                ? 'text-ec-red-700'
                : (vault?.summary.expiringSoon ?? 0) > 0
                  ? 'text-ec-gold-600'
                  : 'text-ec-blue-950'
            }`}
          >
            {(vault?.summary.expired ?? 0) + (vault?.summary.expiringSoon ?? 0)}
          </p>
        </div>
      </div>

      {bannerError && (
        <div className="rounded-lg border border-ec-red-200 bg-ec-red-50 px-4 py-3 text-sm text-ec-red-700">
          {bannerError}
        </div>
      )}
      {bannerSuccess && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {bannerSuccess}
        </div>
      )}

      {/* Pestañas principales */}
      <div className="flex flex-wrap gap-6 border-b border-ec-border">
        <button
          type="button"
          onClick={() => setTab('bids')}
          className={`inline-flex min-h-[42px] items-center gap-2 border-b-2 pb-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
            tab === 'bids'
              ? 'border-ec-blue-900 text-ec-blue-900'
              : 'border-transparent text-slate-500 hover:text-ec-blue-900'
          }`}
        >
          <ClipboardCheck className="h-4 w-4" />
          Mesa de Pliegos y TDR
          <span className="font-mono text-xs text-slate-400 tabular-nums">({bids.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('vault')}
          className={`inline-flex min-h-[42px] items-center gap-2 border-b-2 pb-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
            tab === 'vault'
              ? 'border-ec-blue-900 text-ec-blue-900'
              : 'border-transparent text-slate-500 hover:text-ec-blue-900'
          }`}
        >
          <FolderLock className="h-4 w-4" />
          Bóveda Habilitante y RUP
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            ({vault?.summary.total ?? 0})
          </span>
        </button>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: MESA DE ANÁLISIS DE PLIEGOS Y TDR                          */}
      {/* ================================================================= */}
      {tab === 'bids' && (
        <div className="space-y-6">
          {showAnalyzeForm && (
            <form
              onSubmit={(e) => void handleAnalyzeBid(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Cargar Pliego / TDR publicado por la Entidad
                  </h2>
                  <p className="text-xs text-slate-500">
                    Sube el documento Word (.docx) del SOCE o pega las especificaciones técnicas para
                    generar el checklist y detectar direccionamiento.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleLoadSampleTdr}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cargar pliego de ejemplo
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Código del proceso SOCE</label>
                  <input
                    type="text"
                    required
                    value={soceCode}
                    onChange={(e) => setSoceCode(e.target.value)}
                    placeholder="Ej. SIE-GADMQ-2026-014"
                    className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Cópialo del encabezado del pliego publicado en compraspublicas.gob.ec.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    RUC de la entidad (autocompleta desde SRI)
                  </label>
                  <div className="relative mt-1">
                    <input
                      type="text"
                      maxLength={13}
                      value={entityRucLookup}
                      onChange={(e) => setEntityRucLookup(e.target.value.replace(/\D/g, ''))}
                      placeholder="Ej. 1760003410001"
                      className="min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-ec-blue-700 focus:outline-none"
                    />
                    {lookingUpEntity && (
                      <Loader2 className="absolute right-2.5 top-3 h-4 w-4 animate-spin text-ec-blue-700" />
                    )}
                  </div>
                  {entityLookupFeedback && (
                    <p
                      className={`mt-1 text-[11px] font-medium ${
                        entityLookupFeedback.ok ? 'text-emerald-700' : 'text-ec-red-700'
                      }`}
                    >
                      {entityLookupFeedback.text}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Entidad Contratante</label>
                  <input
                    type="text"
                    required
                    value={entityName}
                    onChange={(e) => setEntityName(e.target.value)}
                    placeholder="Ej. Municipio del Distrito Metropolitano de Quito"
                    className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-ec-blue-700 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Objeto de la contratación
                  </label>
                  <input
                    type="text"
                    required
                    value={processTitle}
                    onChange={(e) => setProcessTitle(e.target.value)}
                    placeholder="Ej. Adquisición de computadores portátiles y monitores para gestión operativa"
                    className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-ec-blue-700 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Procedimiento</label>
                  <select
                    value={procedureType}
                    onChange={(e) => setProcedureType(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-ec-blue-700 focus:outline-none"
                  >
                    <option value="SUBASTA_INVERSA">Subasta Inversa Electrónica</option>
                    <option value="LICITACION">Licitación</option>
                    <option value="INFIMA_CUANTIA">Ínfima Cuantía</option>
                    <option value="CONCURSO_CONSULTORIA">Concurso de Consultoría</option>
                    <option value="CATALOGO_ELECTRONICO">Catálogo Electrónico</option>
                    <option value="GIRO_ESPECIFICO_NEGOCIO">Giro Específico de Negocio</option>
                    <option value="REGIMEN_ESPECIAL">Régimen Especial</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">CPC Nivel 9</label>
                    <input
                      type="text"
                      required
                      value={cpcCode}
                      onChange={(e) => setCpcCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="Ej. 452300011"
                      className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums focus:border-ec-blue-700 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Presup. sin IVA</label>
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      value={budgetUsd}
                      onChange={(e) => setBudgetUsd(e.target.value)}
                      placeholder="Ej. 85000.00"
                      className="mt-1 min-h-[42px] w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs tabular-nums focus:border-ec-blue-700 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label className="block text-xs font-medium text-slate-700">
                    Adjuntar Pliego / TDR (.docx)
                  </label>
                  <label className="mt-1 flex min-h-[88px] cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-ec-blue-200 bg-ec-blue-50/70 px-3 py-5 text-xs font-medium text-ec-blue-900 hover:bg-ec-blue-100/70">
                    <FileUp className="h-4 w-4 text-ec-blue-700" />
                    <span className="truncate">{tdrFileName || 'Seleccionar archivo Word (.docx)'}</span>
                    <input
                      type="file"
                      accept=".docx"
                      onChange={(e) => void handleTdrFileChange(e)}
                      className="hidden"
                    />
                  </label>
                </div>
                <div className="md:col-span-8">
                  <label className="block text-xs font-medium text-slate-700">
                    Texto del Pliego / TDR / Especificaciones Técnicas
                  </label>
                  <textarea
                    rows={4}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Ej. Plazo de entrega: 30 días calendario. Experiencia específica mínima: 2 actas de entrega-recepción definitiva en los últimos 5 años. Garantía técnica: 24 meses…"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-ec-blue-700 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAnalyzeForm(false)}
                  className="min-h-[42px] rounded-md border border-ec-border bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={analyzing}
                  className="min-h-[42px] rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
                >
                  {analyzing ? 'Analizando Pliego y TDR…' : 'Analizar Pliego y TDR'}
                </button>
              </div>
            </form>
          )}

          {loading && bids.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Cargando análisis de pliegos…
            </div>
          ) : bids.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-900">
                Todavía no has analizado ningún pliego para esta empresa.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Carga un Pliego o TDR del SOCE para convertirlo automáticamente en checklist
                habilitante, alertas de direccionamiento y preguntas listas para presentar.
              </p>
              <button
                type="button"
                onClick={() => setShowAnalyzeForm(true)}
                className="mt-4 inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                Analizar primer Pliego / TDR
              </button>
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Lista lateral de procesos analizados */}
              <div className="space-y-2 lg:col-span-4">
                <h2 className="text-xs font-semibold text-slate-500">Procesos analizados</h2>
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                  {bids.map((b) => {
                    const highAlerts = b.riskAlerts.filter((a) => a.severity === 'HIGH').length;
                    const active = b.id === selectedBid?.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setSelectedBidId(b.id)}
                        className={`block w-full px-4 py-3.5 text-left transition-colors ${
                          active ? 'bg-ec-blue-900 text-white' : 'hover:bg-ec-blue-50/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold tabular-nums">
                            {b.soceCode}
                          </span>
                          <span
                            className={`text-[11px] font-medium ${
                              active
                                ? 'text-slate-300'
                                : b.decision === 'GO' || b.decision === 'SUBMITTED'
                                  ? 'text-emerald-700'
                                  : b.decision === 'NO_GO'
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {b.decision === 'GO'
                              ? 'Ofertar (Go)'
                              : b.decision === 'NO_GO'
                                ? 'No ofertar'
                                : b.decision === 'SUBMITTED'
                                  ? 'Oferta enviada'
                                  : b.decision === 'AWARDED'
                                    ? 'Adjudicado'
                                    : 'En análisis'}
                          </span>
                        </div>
                        <p
                          className={`mt-1 line-clamp-2 text-sm font-medium ${
                            active ? 'text-white' : 'text-slate-900'
                          }`}
                        >
                          {b.processTitle}
                        </p>
                        <p
                          className={`mt-1 font-mono text-[11px] tabular-nums ${
                            active ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          CPC {b.cpcCode} · USD{' '}
                          {b.budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                          {highAlerts > 0 ? ` · ${highAlerts} alerta(s) crítica(s)` : ''}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Detalle completo del análisis seleccionado */}
              {selectedBid && (
                <div className="space-y-6 lg:col-span-8">
                  <div className="rounded-lg border border-slate-200 bg-white p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-xs text-slate-500 tabular-nums">
                          {selectedBid.soceCode} · {selectedBid.entityName}
                        </p>
                        <h3 className="mt-1 text-lg font-bold text-slate-900">
                          {selectedBid.processTitle}
                        </h3>
                        <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                          CPC {selectedBid.cpcCode} · USD{' '}
                          {selectedBid.budgetUsd.toLocaleString('es-EC', {
                            minimumFractionDigits: 2,
                          })}{' '}
                          · Checklist {readyCheckCount}/{selectedBid.requirementsMatrix.length}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDownloadQuestionsDocx(selectedBid)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Descargar preguntas (.docx)
                      </button>
                    </div>

                    {/* Decisión Go / No-Go */}
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <label className="block text-xs font-medium text-slate-700">
                        Decisión comercial y justificación (Go / No-Go)
                      </label>
                      <textarea
                        rows={2}
                        value={decisionNote}
                        onChange={(e) => setDecisionNote(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800"
                        placeholder="Documenta si conviene aclarar primero en SOCE, ofertar o descartar…"
                      />
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {(
                          [
                            { value: 'GO', label: 'Aprobar oferta (Go)' },
                            { value: 'NO_GO', label: 'Descartar (No-Go)' },
                            { value: 'SUBMITTED', label: 'Oferta presentada' },
                            { value: 'AWARDED', label: 'Adjudicada' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={savingDecision}
                            onClick={() => void handleUpdateDecision(opt.value)}
                            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                              selectedBid.decision === opt.value
                                ? 'bg-slate-900 text-white'
                                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Alertas de direccionamiento, inconsistencias y DE 461 */}
                  <div className="rounded-lg border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 px-5 py-3.5">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Alertas de direccionamiento, inconsistencias y riesgos (
                        {selectedBid.riskAlerts.length})
                      </h4>
                    </div>
                    {selectedBid.riskAlerts.length === 0 ? (
                      <p className="px-5 py-4 text-xs text-emerald-700">
                        Sin alertas críticas detectadas en el texto del TDR/Pliego analizado.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200">
                        {selectedBid.riskAlerts.map((alert) => (
                          <div key={alert.id} className="px-5 py-3.5">
                            <div className="flex items-start gap-2">
                              {alert.severity === 'HIGH' ? (
                                <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                              ) : (
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                              )}
                              <div>
                                <p className="text-sm font-semibold text-slate-900">{alert.title}</p>
                                <p className="mt-0.5 text-xs text-slate-700">{alert.detail}</p>
                                <p className="mt-1 font-mono text-[11px] text-slate-500">
                                  {alert.citation}
                                </p>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Checklist operativo de requisitos habilitantes cruzado con Bóveda */}
                  <div className="rounded-lg border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 px-5 py-3.5">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Checklist operativo de requisitos habilitantes (cruzado con tu Bóveda y RUP)
                      </h4>
                    </div>
                    <div className="divide-y divide-slate-200">
                      {selectedBid.requirementsMatrix.map((req) => (
                        <label
                          key={req.id}
                          className="flex cursor-pointer items-start justify-between gap-4 px-5 py-3 hover:bg-slate-50"
                        >
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={req.checked}
                              onChange={() => void handleToggleChecklistItem(selectedBid.id, req.id)}
                              className="mt-1"
                            />
                            <div>
                              <p className="text-sm font-medium text-slate-900">
                                <span className="font-mono text-xs text-slate-500">{req.code}</span> ·{' '}
                                {req.title}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-600">{req.detail}</p>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            {renderRequirementStatus(req.vaultStatus)}
                          </div>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Parámetros de evaluación */}
                  <div className="rounded-lg border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 px-5 py-3.5">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Parámetros de evaluación y calificación
                      </h4>
                    </div>
                    <div className="divide-y divide-slate-200">
                      {selectedBid.evaluationParams.map((ep) => (
                        <div key={ep.id} className="px-5 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-medium text-slate-900">{ep.criterion}</p>
                            <span className="font-mono text-xs text-slate-600">{ep.weightHint}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600">{ep.notes}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Preguntas sugeridas para etapa SOCE */}
                  <div className="rounded-lg border border-slate-200 bg-white">
                    <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                      <h4 className="text-sm font-semibold text-slate-900">
                        Preguntas y aclaraciones sugeridas para el SOCE (
                        {selectedBid.generatedQuestions.length})
                      </h4>
                    </div>
                    <div className="divide-y divide-slate-200">
                      {selectedBid.generatedQuestions.map((q, idx) => (
                        <div key={q.id} className="px-5 py-3.5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="text-xs font-semibold text-slate-900">
                                {idx + 1}. {q.topic}
                              </p>
                              <p className="mt-1 text-xs leading-relaxed text-slate-700">
                                {q.questionText}
                              </p>
                              <p className="mt-1 font-mono text-[11px] text-slate-500">
                                Base legal: {q.legalBasis}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyQuestion(q.questionText)}
                              className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <Copy className="h-3 w-3" />
                              Copiar
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: BÓVEDA HABILITANTE Y CPCS DEL RUP                          */}
      {/* ================================================================= */}
      {tab === 'vault' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <p className="text-xs font-semibold text-slate-900">
                CPCs habilitados en tu RUP ({vault?.rupEnabledCpcs.length ?? 0})
              </p>
              {vault && vault.rupEnabledCpcs.length > 0 ? (
                <p className="mt-1 font-mono text-xs text-slate-700 tabular-nums">
                  {vault.rupEnabledCpcs.join(' · ')}
                </p>
              ) : (
                <p className="mt-1 text-xs text-amber-700">
                  Aún no registras los códigos CPC de tu RUP. Registra un documento categoría RUP en
                  el formulario derecho para que Contrata 360 valide compatibilidad automática en cada
                  pliego.
                </p>
              )}
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Categoría y documento</th>
                    <th className="px-4 py-3">Vencimiento</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {!vault || vault.items.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">
                        Tu bóveda está vacía. Registra tu RUP, RUC, SRI, IESS y Perfil de Integridad
                        para automatizar la revisión de cada oferta.
                      </td>
                    </tr>
                  ) : (
                    vault.items.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{item.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {item.category}
                            {item.fileName ? ` · ${item.fileName}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                          {formatShortDate(item.expiresAt)}
                        </td>
                        <td className="px-4 py-3">{renderVaultStatus(item.status)}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDeleteVaultItem(item.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Quitar
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Registrar documento habilitante en Bóveda
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Todos los documentos quedan aislados exclusivamente para{' '}
              <strong>{vault?.organization?.name || 'la empresa activa'}</strong>.
            </p>

            <form onSubmit={(e) => void handleSaveVaultItem(e)} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Categoría</label>
                <select
                  value={vaultCategory}
                  onChange={(e) =>
                    setVaultCategory(e.target.value as SupplierVaultItemDto['category'])
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {VAULT_CATEGORIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Nombre o referencia del documento
                </label>
                <input
                  type="text"
                  required
                  value={vaultTitle}
                  onChange={(e) => setVaultTitle(e.target.value)}
                  placeholder="Ej. Certificado RUP vigente 2026 / Acta entrega-recepción GAD"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {vaultCategory === 'RUP' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    CPCs habilitados en tu RUP (separados por coma)
                  </label>
                  <input
                    type="text"
                    value={vaultCpcsText}
                    onChange={(e) => setVaultCpcsText(e.target.value)}
                    placeholder="452300011, 831410011, 35290"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Se cruzan automáticamente contra el CPC de cada pliego que analices.
                  </p>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Fecha emisión</label>
                  <input
                    type="date"
                    value={vaultIssuedAt}
                    onChange={(e) => setVaultIssuedAt(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Fecha vencimiento
                  </label>
                  <input
                    type="date"
                    value={vaultExpiresAt}
                    onChange={(e) => setVaultExpiresAt(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Archivo de respaldo (opcional, máx. 3 MB)
                </label>
                <input
                  type="file"
                  onChange={(e) => void handleVaultFileChange(e)}
                  className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Notas</label>
                <input
                  type="text"
                  value={vaultNotes}
                  onChange={(e) => setVaultNotes(e.target.value)}
                  placeholder="Observaciones o número de certificado…"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingVault}
                className="min-h-[42px] w-full rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ec-blue-700 disabled:opacity-50"
              >
                {savingVault ? 'Guardando en bóveda…' : 'Guardar documento en bóveda'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}