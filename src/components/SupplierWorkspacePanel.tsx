import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileCheck2,
  FileSearch,
  FileText,
  FileUp,
  FolderLock,
  FolderOpen,
  History,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  VAULT_CATEGORIES,
  VAULT_FOLDERS_UI,
  type BidAnalysisDto,
  type BidRequirementItemDto,
  type ParsedRupCertificateDto,
  type SupplierVaultItemDto,
  type SupplierVaultResponse,
  type VaultFolderCode,
  type VaultItemVersionDto,
  type VaultReusabilityScope,
} from '../types/block5.ts';
import { SupplierVaultAlertsPanel } from './SupplierVaultAlertsPanel.tsx';
import { SupplierEnablementGuidePanel } from './SupplierEnablementGuidePanel.tsx';
import { SupplierOfferCopilotPanel } from './SupplierOfferCopilotPanel.tsx';

interface SupplierWorkspacePanelProps {
  data: WorkspaceBootstrap;
}

type SupplierTab = 'bids' | 'vault' | 'guide' | 'copilot';
type VaultSubTab = 'documents' | 'alerts';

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

function formatFileSize(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatScopeLabel(scope: VaultReusabilityScope): string {
  if (scope === 'REUSABLE_PERMANENT') return 'Reutilizable permanente';
  if (scope === 'REUSABLE_PERIODIC') return 'Reutilizable periódico';
  return 'Específico de proceso SOCE';
}

function computePreviewExpiryDate(issuedDateStr: string, validityDays: number | null): string | null {
  if (!issuedDateStr || !validityDays) return null;
  const parsed = new Date(`${issuedDateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  parsed.setUTCDate(parsed.getUTCDate() + validityDays);
  return parsed.toISOString().slice(0, 10);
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

  // Formulario y navegación Bóveda Habilitante (6 Carpetas · Bloque 16)
  const [vaultSubTab, setVaultSubTab] = useState<VaultSubTab>('documents');
  const [selectedFolder, setSelectedFolder] = useState<'ALL' | VaultFolderCode>('ALL');
  const [selectedScopeFilter, setSelectedScopeFilter] = useState<
    'ALL' | 'REUSABLE' | 'PROCESS_SPECIFIC'
  >('ALL');
  const [vaultSearch, setVaultSearch] = useState('');

  const [vaultCategory, setVaultCategory] = useState<SupplierVaultItemDto['category']>('RUP');
  const [vaultFolderCode, setVaultFolderCode] =
    useState<VaultFolderCode>('02_HABILITACION_SERCOP');
  const [vaultReusabilityScope, setVaultReusabilityScope] =
    useState<VaultReusabilityScope>('REUSABLE_PERMANENT');
  const [vaultTitle, setVaultTitle] = useState('');
  const [vaultIssuedAt, setVaultIssuedAt] = useState('');
  const [vaultExpiresAt, setVaultExpiresAt] = useState('');
  const [vaultCpcsText, setVaultCpcsText] = useState('');
  const [vaultNotes, setVaultNotes] = useState('');
  const [vaultFileName, setVaultFileName] = useState('');
  const [vaultFileBase64, setVaultFileBase64] = useState<string | undefined>(undefined);
  const [vaultFileMime, setVaultFileMime] = useState<string | undefined>(undefined);
  const [savingVault, setSavingVault] = useState(false);

  // Descarga autenticada, reemplazo versionado e historial de versiones (Bloque 16)
  const [downloadingItemId, setDownloadingItemId] = useState<number | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<SupplierVaultItemDto | null>(null);
  const [replaceTitle, setReplaceTitle] = useState('');
  const [replaceFolderCode, setReplaceFolderCode] =
    useState<VaultFolderCode>('01_LEGAL_CORPORATIVO');
  const [replaceScope, setReplaceScope] = useState<VaultReusabilityScope>('REUSABLE_PERMANENT');
  const [replaceIssuedAt, setReplaceIssuedAt] = useState('');
  const [replaceExpiresAt, setReplaceExpiresAt] = useState('');
  const [replaceReason, setReplaceReason] = useState('');
  const [replaceFileName, setReplaceFileName] = useState('');
  const [replaceFileBase64, setReplaceFileBase64] = useState<string | undefined>(undefined);
  const [replaceFileMime, setReplaceFileMime] = useState<string | undefined>(undefined);
  const [replacingItem, setReplacingItem] = useState(false);

  const [versionsTarget, setVersionsTarget] = useState<SupplierVaultItemDto | null>(null);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsList, setVersionsList] = useState<VaultItemVersionDto[]>([]);

  // Nivel 1 (Blindaje Azul): revalidación SRI directa desde Bóveda
  const [revalidatingSri, setRevalidatingSri] = useState(false);

  // Importador Automático de Certificado RUP (PDF SERCOP o texto)
  const [rupFileName, setRupFileName] = useState('');
  const [rupPdfBase64, setRupPdfBase64] = useState<string | undefined>(undefined);
  const [rupPastedText, setRupPastedText] = useState('');
  const [rupManualCpcs, setRupManualCpcs] = useState('');
  const [rupPreview, setRupPreview] = useState<ParsedRupCertificateDto | null>(null);
  const [parsingRup, setParsingRup] = useState(false);
  const [importingRup, setImportingRup] = useState(false);

  // Nivel 2 (Blindaje Dorado): edición auditada de campos críticos del pliego
  const [showOverridePanel, setShowOverridePanel] = useState(false);
  const [ovSoceCode, setOvSoceCode] = useState('');
  const [ovEntityName, setOvEntityName] = useState('');
  const [ovProcedureType, setOvProcedureType] = useState('SUBASTA_INVERSA');
  const [ovCpcCode, setOvCpcCode] = useState('');
  const [ovBudgetUsd, setOvBudgetUsd] = useState('');
  const [ovReason, setOvReason] = useState('');
  const [ovConfirmed, setOvConfirmed] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);

  // Nivel 3 (Blindaje Rojo): confirmación reforzada de riesgo descalificante en checklist
  const [pendingRiskReq, setPendingRiskReq] = useState<BidRequirementItemDto | null>(null);
  const [riskOverrideReason, setRiskOverrideReason] = useState('');
  const [riskOverrideAccepted, setRiskOverrideAccepted] = useState(false);
  const [savingRiskOverride, setSavingRiskOverride] = useState(false);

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
      setShowOverridePanel(false);
      setOvSoceCode(selectedBid.soceCode);
      setOvEntityName(selectedBid.entityName);
      setOvProcedureType(selectedBid.procedureType);
      setOvCpcCode(selectedBid.cpcCode);
      setOvBudgetUsd(String(selectedBid.budgetUsd));
      setOvReason('');
      setOvConfirmed(false);
      setPendingRiskReq(null);
      setRiskOverrideReason('');
      setRiskOverrideAccepted(false);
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

  const handleVaultCategoryChange = (nextCategory: SupplierVaultItemDto['category']) => {
    setVaultCategory(nextCategory);
    const catMeta = VAULT_CATEGORIES.find((c) => c.code === nextCategory);
    if (catMeta) {
      setVaultFolderCode(catMeta.defaultFolder);
      const folderMeta = VAULT_FOLDERS_UI.find((f) => f.code === catMeta.defaultFolder);
      if (folderMeta) {
        setVaultReusabilityScope(folderMeta.defaultScope);
      }
    }
  };

  const handleVaultFolderChange = (nextFolder: VaultFolderCode) => {
    setVaultFolderCode(nextFolder);
    const folderMeta = VAULT_FOLDERS_UI.find((f) => f.code === nextFolder);
    if (folderMeta) {
      setVaultReusabilityScope(folderMeta.defaultScope);
    }
  };

  const handleVaultFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setBannerError('El archivo de respaldo excede el máximo permitido de 5 MB.');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setVaultFileName(file.name);
      setVaultFileBase64(base64);
      setVaultFileMime(file.type || undefined);
      setBannerError(null);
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

  const isSelectedBidFrozen = Boolean(
    selectedBid &&
      (selectedBid.decision === 'SUBMITTED' ||
        selectedBid.decision === 'AWARDED' ||
        selectedBid.fieldLocks?.frozenAt),
  );

  const handleToggleChecklistItem = async (bidId: number, req: BidRequirementItemDto) => {
    setBannerError(null);
    if (isSelectedBidFrozen) {
      setBannerError(
        'Expediente congelado (Blindaje Rojo Nivel 3): la oferta ya fue presentada o adjudicada y no admite cambios en el checklist.',
      );
      return;
    }

    const isHighRiskUnchecked =
      !req.checked &&
      (req.vaultStatus === 'CPC_MISMATCH' ||
        req.vaultStatus === 'EXPIRED' ||
        (req.code === 'HAB-01' && req.vaultStatus !== 'READY'));

    if (isHighRiskUnchecked) {
      setPendingRiskReq(req);
      setRiskOverrideReason('');
      setRiskOverrideAccepted(false);
      return;
    }

    try {
      const res = await authFetch(`/api/supplier/bids/${bidId}`, {
        method: 'PATCH',
        body: JSON.stringify({ toggleRequirementId: req.id }),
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

  const handleConfirmRiskOverride = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedBid || !pendingRiskReq) return;
    setSavingRiskOverride(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/supplier/bids/${selectedBid.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          toggleRequirementId: pendingRiskReq.id,
          riskOverrideConfirmed: riskOverrideAccepted,
          overrideReason: riskOverrideReason.trim(),
        }),
      });
      const payload = (await res.json()) as { bid?: BidAnalysisDto; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la excepción.');
      if (payload.bid) {
        setBids((prev) => prev.map((b) => (b.id === selectedBid.id ? payload.bid! : b)));
      }
      setBannerSuccess(
        `Excepción Nivel 3 registrada en auditoría para ${pendingRiskReq.code}. Recuerda regularizar tu RUP/Bóveda antes de subir al SOCE.`,
      );
      setPendingRiskReq(null);
      setRiskOverrideReason('');
      setRiskOverrideAccepted(false);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando excepción crítica.');
    } finally {
      setSavingRiskOverride(false);
    }
  };

  const handleSaveLevel2Override = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedBid) return;
    setSavingOverride(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/supplier/bids/${selectedBid.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          overrideConfirmed: ovConfirmed,
          overrideReason: ovReason.trim(),
          overrideFields: {
            soceCode: ovSoceCode.trim(),
            entityName: ovEntityName.trim(),
            procedureType: ovProcedureType,
            cpcCode: ovCpcCode.replace(/\D/g, ''),
            budgetUsd: Number(ovBudgetUsd),
          },
        }),
      });
      const payload = (await res.json()) as { bid?: BidAnalysisDto; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar los parámetros del pliego.');
      if (payload.bid) {
        setBids((prev) => prev.map((b) => (b.id === selectedBid.id ? payload.bid! : b)));
      }
      setShowOverridePanel(false);
      setOvReason('');
      setOvConfirmed(false);
      setBannerSuccess(
        'Parámetros críticos del pliego actualizados con trazabilidad Nivel 2 y cruce RUP/DE 461 recalculado.',
      );
    } catch (err: unknown) {
      setBannerError(
        err instanceof Error ? err.message : 'Error actualizando parámetros protegidos.',
      );
    } finally {
      setSavingOverride(false);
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
      setBannerSuccess(
        decision === 'SUBMITTED' || decision === 'AWARDED'
          ? 'Decisión registrada y expediente congelado (Blindaje Rojo Nivel 3) para integridad de auditoría.'
          : 'Decisión de participación registrada con trazabilidad.',
      );
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error guardando decisión.');
    } finally {
      setSavingDecision(false);
    }
  };
  const handleRevalidateSriFromVault = async () => {
    if (!activeOrgId) return;
    setRevalidatingSri(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/workspace/organizations/${activeOrgId}/sri-revalidate`, {
        method: 'POST',
      });
      const payload = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo revalidar con el SRI.');
      setBannerSuccess(payload.message || 'Ficha oficial del SRI revalidada.');
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error revalidando RUC en el SRI.');
    } finally {
      setRevalidatingSri(false);
    }
  };

  const runRupPreview = async (params: {
    pdfBase64?: string;
    fileName?: string;
    pastedText?: string;
  }) => {
    if (!activeOrgId) return;
    setParsingRup(true);
    setBannerError(null);
    try {
      const manual = rupManualCpcs
        .split(/[\s,;]+/)
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => c.length >= 5 && c.length <= 9);
      const res = await authFetch('/api/supplier/rup/import-pdf', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          fileName: params.fileName,
          pdfBase64: params.pdfBase64,
          pastedText: params.pastedText,
          manualCpcs: manual,
          dryRun: true,
        }),
      });
      const payload = (await res.json()) as {
        parsed?: ParsedRupCertificateDto;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo analizar el Certificado RUP.');
      setRupPreview(payload.parsed ?? null);
    } catch (err: unknown) {
      setRupPreview(null);
      setBannerError(err instanceof Error ? err.message : 'Error leyendo el Certificado RUP.');
    } finally {
      setParsingRup(false);
    }
  };

  const handleRupPdfChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setBannerError('Sube el Certificado RUP descargado desde el SERCOP en formato PDF (.pdf).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setBannerError('El archivo PDF del Certificado RUP excede el máximo permitido de 5 MB.');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setRupFileName(file.name);
      setRupPdfBase64(base64);
      await runRupPreview({ pdfBase64: base64, fileName: file.name, pastedText: rupPastedText });
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error cargando PDF del RUP.');
    }
  };

  const handleConfirmImportRup = async () => {
    if (!activeOrgId || (!rupPdfBase64 && rupPastedText.trim().length < 10)) return;
    setImportingRup(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const manual = rupManualCpcs
        .split(/[\s,;]+/)
        .map((c) => c.replace(/\D/g, ''))
        .filter((c) => c.length >= 5 && c.length <= 9);

      const res = await authFetch('/api/supplier/rup/import-pdf', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          fileName: rupFileName || undefined,
          pdfBase64: rupPdfBase64,
          pastedText: rupPastedText || undefined,
          manualCpcs: manual,
          dryRun: false,
        }),
      });
      const payload = (await res.json()) as {
        parsed?: ParsedRupCertificateDto;
        rupEnabledCpcs?: string[];
        syncedRequirementCodes?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo importar el Certificado RUP.');

      setBannerSuccess(
        `Certificado RUP importado (${payload.rupEnabledCpcs?.length ?? 0} CPCs habilitados) y sincronizado automáticamente con Onboarding Documental.`,
      );
      setRupFileName('');
      setRupPdfBase64(undefined);
      setRupPastedText('');
      setRupManualCpcs('');
      setRupPreview(null);
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error importando Certificado RUP.');
    } finally {
      setImportingRup(false);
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
          folderCode: vaultFolderCode,
          reusabilityScope: vaultReusabilityScope,
          title: vaultTitle,
          fileName: vaultFileName || null,
          mimeType: vaultFileMime || null,
          fileBase64: vaultFileBase64,
          issuedAt: vaultIssuedAt || null,
          expiresAt: vaultExpiresAt || null,
          rupEnabledCpcs: vaultCategory === 'RUP' ? cpcs : undefined,
          notes: vaultNotes || undefined,
        }),
      });
      const payload = (await res.json()) as { expiryAutoCalculated?: boolean; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar en la bóveda.');

      setBannerSuccess(
        payload.expiryAutoCalculated
          ? 'Documento guardado en su carpeta con fecha de caducidad calculada automáticamente y sincronizado con Onboarding.'
          : 'Documento habilitante guardado y sincronizado con el análisis de pliegos.',
      );
      setVaultTitle('');
      setVaultIssuedAt('');
      setVaultExpiresAt('');
      setVaultCpcsText('');
      setVaultNotes('');
      setVaultFileName('');
      setVaultFileBase64(undefined);
      setVaultFileMime(undefined);
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error guardando en bóveda.');
    } finally {
      setSavingVault(false);
    }
  };

  const handleDownloadVaultItem = async (item: SupplierVaultItemDto) => {
    setDownloadingItemId(item.id);
    setBannerError(null);
    try {
      const res = await authFetch(`/api/supplier/vault/${item.id}/download`);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar el documento.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.fileName || `${item.category}_v${item.currentVersion}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando respaldo.');
    } finally {
      setDownloadingItemId(null);
    }
  };

  const handleDownloadVersion = async (
    itemId: number,
    versionNumber: number,
    fallbackName: string,
  ) => {
    setBannerError(null);
    try {
      const res = await authFetch(
        `/api/supplier/vault/${itemId}/versions/${versionNumber}/download`,
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar la versión histórica.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando versión histórica.');
    }
  };

  const openReplaceModal = (item: SupplierVaultItemDto) => {
    setVaultSubTab('documents');
    setReplaceTarget(item);
    setReplaceTitle(item.title);
    setReplaceFolderCode(item.folderCode);
    setReplaceScope(item.reusabilityScope);
    setReplaceIssuedAt(item.issuedAt ? item.issuedAt.slice(0, 10) : '');
    setReplaceExpiresAt('');
    setReplaceReason('');
    setReplaceFileName('');
    setReplaceFileBase64(undefined);
    setReplaceFileMime(undefined);
    setBannerError(null);
  };

  const handleReplaceFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setBannerError('El nuevo archivo excede el máximo permitido de 5 MB.');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setReplaceFileName(file.name);
      setReplaceFileBase64(base64);
      setReplaceFileMime(file.type || undefined);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error leyendo el nuevo archivo.');
    }
  };

  const handleSubmitReplace = async (e: FormEvent) => {
    e.preventDefault();
    if (!replaceTarget) return;
    setReplacingItem(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/supplier/vault/${replaceTarget.id}/replace`, {
        method: 'PUT',
        body: JSON.stringify({
          title: replaceTitle.trim(),
          folderCode: replaceFolderCode,
          reusabilityScope: replaceScope,
          issuedAt: replaceIssuedAt || null,
          expiresAt: replaceExpiresAt || null,
          fileName: replaceFileName || undefined,
          mimeType: replaceFileMime || undefined,
          fileBase64: replaceFileBase64,
          replacedReason: replaceReason.trim() || undefined,
        }),
      });
      const payload = (await res.json()) as {
        archivedVersionNumber?: number;
        item?: { currentVersion?: number };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo reemplazar el documento.');

      setBannerSuccess(
        `Documento actualizado a v${payload.item?.currentVersion ?? replaceTarget.currentVersion + 1}. La versión anterior (v${payload.archivedVersionNumber ?? replaceTarget.currentVersion}) quedó archivada en el historial.`,
      );
      setReplaceTarget(null);
      await loadAll();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error reemplazando documento.');
    } finally {
      setReplacingItem(false);
    }
  };

  const openVersionsModal = async (item: SupplierVaultItemDto) => {
    setVersionsTarget(item);
    setVersionsLoading(true);
    setVersionsList([]);
    setBannerError(null);
    try {
      const res = await authFetch(`/api/supplier/vault/${item.id}/versions`);
      const payload = (await res.json()) as {
        versions?: VaultItemVersionDto[];
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cargar el historial de versiones.');
      setVersionsList(payload.versions ?? []);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error consultando versiones.');
    } finally {
      setVersionsLoading(false);
    }
  };

  const handleJumpToReplaceById = (itemId: number) => {
    const found = vault?.items.find((i) => i.id === itemId);
    if (found) {
      openReplaceModal(found);
    } else {
      setVaultSubTab('documents');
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
        <button
          type="button"
          onClick={() => setTab('guide')}
          className={`inline-flex min-h-[42px] items-center gap-2 border-b-2 pb-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
            tab === 'guide'
              ? 'border-ec-blue-900 text-ec-blue-900'
              : 'border-transparent text-slate-500 hover:text-ec-blue-900'
          }`}
        >
          <BookOpenCheck className="h-4 w-4" />
          Guía SRI / RUP
        </button>
        <button
          type="button"
          onClick={() => setTab('copilot')}
          className={`inline-flex min-h-[42px] items-center gap-2 border-b-2 pb-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
            tab === 'copilot'
              ? 'border-ec-blue-900 text-ec-blue-900'
              : 'border-transparent text-slate-500 hover:text-ec-blue-900'
          }`}
        >
          <FileCheck2 className="h-4 w-4" />
          Copiloto Oferta y FirmaEC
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
                  {isSelectedBidFrozen && (
                    <div className="flex items-start gap-3 rounded-lg border border-ec-red-200 bg-ec-red-50 px-5 py-3.5 text-xs text-ec-red-700">
                      <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <p className="font-semibold">
                          Expediente congelado (Blindaje Rojo Nivel 3 —{' '}
                          {selectedBid.decision === 'AWARDED'
                            ? 'Oferta adjudicada'
                            : 'Oferta presentada'}
                          )
                        </p>
                        <p className="mt-0.5 text-ec-red-700/90">
                          Los parámetros normativos del pliego y el checklist habilitante están
                          sellados para preservar la trazabilidad de auditoría
                          {selectedBid.fieldLocks?.frozenAt
                            ? ` desde el ${new Date(selectedBid.fieldLocks.frozenAt).toLocaleString('es-EC')}`
                            : ''}
                          .
                        </p>
                      </div>
                    </div>
                  )}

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
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isSelectedBidFrozen}
                          onClick={() => setShowOverridePanel((v) => !v)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-ec-gold-500/70 bg-amber-50/80 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-45 whitespace-nowrap"
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          {showOverridePanel
                            ? 'Cerrar edición Nivel 2'
                            : 'Editar parámetros (Nivel 2)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadQuestionsDocx(selectedBid)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Descargar preguntas (.docx)
                        </button>
                      </div>
                    </div>

                    {/* Panel Nivel 2 (Blindaje Dorado): edición auditada de parámetros críticos */}
                    {showOverridePanel && !isSelectedBidFrozen && (
                      <form
                        onSubmit={(e) => void handleSaveLevel2Override(e)}
                        className="mt-4 space-y-3 rounded-lg border border-ec-gold-500/70 bg-amber-50/50 p-4"
                      >
                        <div className="flex items-start gap-2">
                          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-ec-gold-600" />
                          <div>
                            <p className="text-xs font-semibold text-amber-950">
                              Blindaje Dorado Nivel 2 — Edición auditada de parámetros del pliego
                            </p>
                            <p className="mt-0.5 text-[11px] text-amber-900/90">
                              Modificar código SOCE, CPC, presupuesto o procedimiento recalculará
                              automáticamente el cruce RUP, la retención 0,4 % (DE 461) y dejará
                              registro en la bitácora de auditoría.
                            </p>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Código SOCE
                            </label>
                            <input
                              type="text"
                              required
                              value={ovSoceCode}
                              onChange={(e) => setOvSoceCode(e.target.value)}
                              className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              CPC Nivel 9
                            </label>
                            <input
                              type="text"
                              required
                              value={ovCpcCode}
                              onChange={(e) => setOvCpcCode(e.target.value.replace(/\D/g, ''))}
                              className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Presupuesto sin IVA (USD)
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="1"
                              required
                              value={ovBudgetUsd}
                              onChange={(e) => setOvBudgetUsd(e.target.value)}
                              className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Procedimiento
                            </label>
                            <select
                              value={ovProcedureType}
                              onChange={(e) => setOvProcedureType(e.target.value)}
                              className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-700">
                              Entidad contratante
                            </label>
                            <input
                              type="text"
                              required
                              value={ovEntityName}
                              onChange={(e) => setOvEntityName(e.target.value)}
                              className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Motivo auditado de la modificación (mínimo 10 caracteres)
                          </label>
                          <input
                            type="text"
                            required
                            minLength={10}
                            value={ovReason}
                            onChange={(e) => setOvReason(e.target.value)}
                            placeholder="Ej. Corrección por alcance publicado en acta de preguntas y aclaraciones SOCE."
                            className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>

                        <label className="flex items-start gap-2 text-xs text-amber-950">
                          <input
                            type="checkbox"
                            checked={ovConfirmed}
                            onChange={(e) => setOvConfirmed(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-amber-500"
                          />
                          <span>
                            Confirmo la modificación de campos protegidos y asumo el recálculo
                            normativo del expediente.
                          </span>
                        </label>

                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setShowOverridePanel(false)}
                            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={savingOverride || !ovConfirmed || ovReason.trim().length < 10}
                            className="rounded-md bg-ec-blue-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
                          >
                            {savingOverride ? 'Recalculando…' : 'Aplicar cambio auditado'}
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Historial de modificaciones Nivel 2 si existen */}
                    {selectedBid.fieldLocks?.overrides &&
                      selectedBid.fieldLocks.overrides.length > 0 && (
                        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/40 px-3.5 py-2.5 text-[11px] text-amber-950">
                          <p className="font-semibold">
                            Historial de modificaciones protegidas Nivel 2 (
                            {selectedBid.fieldLocks.overrides.length})
                          </p>
                          <ul className="mt-1 space-y-1">
                            {selectedBid.fieldLocks.overrides.slice(-3).map((ov, i) => (
                              <li key={`${ov.overriddenAt}-${ov.field}-${i}`}>
                                <span className="font-mono font-semibold">{ov.field}</span>:{' '}
                                {ov.previousValue} → {ov.newValue} · &ldquo;{ov.reason}&rdquo; (
                                {ov.actorName})
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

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
                            { value: 'SUBMITTED', label: 'Oferta presentada (Congelar)' },
                            { value: 'AWARDED', label: 'Adjudicada' },
                          ] as const
                        ).map((opt) => {
                          const disabledByFreeze =
                            isSelectedBidFrozen && (opt.value === 'GO' || opt.value === 'NO_GO');
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={savingDecision || disabledByFreeze}
                              onClick={() => void handleUpdateDecision(opt.value)}
                              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-45 ${
                                selectedBid.decision === opt.value
                                  ? 'bg-ec-blue-900 text-white'
                                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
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
                      {selectedBid.requirementsMatrix.map((req) => {
                        const isRiskProtected =
                          !req.checked &&
                          (req.vaultStatus === 'CPC_MISMATCH' ||
                            req.vaultStatus === 'EXPIRED' ||
                            (req.code === 'HAB-01' && req.vaultStatus !== 'READY'));
                        return (
                          <label
                            key={req.id}
                            className={`flex items-start justify-between gap-4 px-5 py-3 ${
                              isSelectedBidFrozen
                                ? 'cursor-not-allowed opacity-75'
                                : 'cursor-pointer hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <input
                                type="checkbox"
                                checked={req.checked}
                                disabled={isSelectedBidFrozen}
                                onChange={() => void handleToggleChecklistItem(selectedBid.id, req)}
                                className="mt-1"
                              />
                              <div>
                                <p className="text-sm font-medium text-slate-900">
                                  <span className="font-mono text-xs text-slate-500">
                                    {req.code}
                                  </span>{' '}
                                  · {req.title}
                                  {isRiskProtected && (
                                    <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-semibold text-ec-red-700">
                                      <ShieldAlert className="h-3 w-3" />
                                      Bloqueo Nivel 3
                                    </span>
                                  )}
                                </p>
                                <p className="mt-0.5 text-xs text-slate-600">{req.detail}</p>
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              {renderRequirementStatus(req.vaultStatus)}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                    {selectedBid.fieldLocks?.riskOverrides &&
                      selectedBid.fieldLocks.riskOverrides.length > 0 && (
                        <div className="border-t border-ec-red-200 bg-ec-red-50/70 px-5 py-3 text-[11px] text-ec-red-700">
                          <p className="font-semibold">
                            Excepciones de riesgo Nivel 3 registradas (
                            {selectedBid.fieldLocks.riskOverrides.length})
                          </p>
                          <ul className="mt-1 space-y-1">
                            {selectedBid.fieldLocks.riskOverrides.map((ro, idx) => (
                              <li key={`${ro.overriddenAt}-${ro.requirementCode}-${idx}`}>
                                <span className="font-mono font-semibold">
                                  {ro.requirementCode}
                                </span>{' '}
                                ({ro.vaultStatus}): &ldquo;{ro.reason}&rdquo; — {ro.actorName}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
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
      {/* TAB 2: BÓVEDA HABILITANTE EN 6 CARPETAS, VERSIONES Y ALERTAS      */}
      {/* ================================================================= */}
      {tab === 'vault' && (
        <div className="space-y-6">
          {/* Sub-pestañas de la Bóveda */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setVaultSubTab('documents')}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  vaultSubTab === 'documents'
                    ? 'bg-ec-blue-900 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Documentos en 6 Carpetas
                <span className="font-mono tabular-nums opacity-80">
                  ({vault?.summary.total ?? 0})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setVaultSubTab('alerts')}
                className={`inline-flex min-h-[38px] items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  vaultSubTab === 'alerts'
                    ? 'bg-ec-blue-900 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Bell className="h-3.5 w-3.5" />
                Alertas de Vencimiento y LOPDP
                {(vault?.expiryDashboard?.expiredCount ?? 0) +
                  (vault?.expiryDashboard?.critical7dCount ?? 0) >
                  0 && (
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      vaultSubTab === 'alerts' ? 'text-ec-gold-300' : 'text-ec-red-700'
                    }`}
                  >
                    (
                    {(vault?.expiryDashboard?.expiredCount ?? 0) +
                      (vault?.expiryDashboard?.critical7dCount ?? 0)}
                    )
                  </span>
                )}
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Reutilizables vigentes:{' '}
              <strong className="font-mono text-emerald-700 tabular-nums">
                {vault?.expiryDashboard?.reusableValidCount ?? 0}
              </strong>
              {' · '}Por proceso SOCE:{' '}
              <strong className="font-mono text-ec-blue-900 tabular-nums">
                {vault?.expiryDashboard?.processSpecificCount ?? 0}
              </strong>
            </p>
          </div>

          {vaultSubTab === 'alerts' ? (
            <SupplierVaultAlertsPanel
              organizationId={activeOrgId}
              organizationName={vault?.organization?.name || 'Empresa activa'}
              expiryDashboard={vault?.expiryDashboard ?? null}
              onJumpToReplaceItem={handleJumpToReplaceById}
            />
          ) : (
            <div className="space-y-6">
              {/* Franja Nivel 1 (Blindaje Azul): Resumen SRI verificado */}
              <div className="rounded-lg border border-ec-blue-200 bg-ec-blue-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-ec-blue-950">
                      <Lock className="h-3.5 w-3.5 text-ec-blue-800" />
                      Perfil SRI Blindado Nivel 1 · {vault?.organization?.name || 'Empresa activa'}{' '}
                      (RUC{' '}
                      <span className="font-mono tabular-nums">
                        {vault?.organization?.ruc || '—'}
                      </span>
                      )
                    </p>
                    <p className="mt-1 text-xs text-slate-700">
                      Estado SRI:{' '}
                      <strong
                        className={
                          vault?.sriProfile?.sriStatus?.toUpperCase() === 'ACTIVO'
                            ? 'text-emerald-700'
                            : 'text-ec-red-700'
                        }
                      >
                        {vault?.sriProfile?.sriStatus || 'Sin revalidar'}
                      </strong>
                      {' · '}Actividad principal:{' '}
                      <span>{vault?.sriProfile?.sriMainActivity || 'Pulsa Revalidar SRI'}</span>
                      {' · '}RUP:{' '}
                      <strong>{vault?.sriProfile?.rupStatus || 'Pendiente importar PDF'}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={revalidatingSri}
                    onClick={() => void handleRevalidateSriFromVault()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
                  >
                    {revalidatingSri ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    {revalidatingSri ? 'Consultando SRI…' : 'Revalidar SRI'}
                  </button>
                </div>
              </div>

              {/* Navegador de las 6 Carpetas Reutilizables */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-ec-blue-950">
                    Organización en 6 Carpetas (Reutilizables vs. Específicos de Proceso SOCE)
                  </h3>
                  {selectedFolder !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setSelectedFolder('ALL')}
                      className="text-xs font-medium text-ec-blue-800 hover:underline"
                    >
                      Ver todas las carpetas
                    </button>
                  )}
                </div>
                <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {(vault?.folders ?? []).map((folder) => {
                    const active = selectedFolder === folder.code;
                    const alertCount = folder.expiredCount + folder.expiringCount;
                    return (
                      <button
                        key={folder.code}
                        type="button"
                        onClick={() =>
                          setSelectedFolder((prev) =>
                            prev === folder.code ? 'ALL' : folder.code,
                          )
                        }
                        className={`rounded-lg border p-3.5 text-left transition-colors ${
                          active
                            ? 'border-ec-blue-900 bg-ec-blue-900 text-white'
                            : 'border-slate-200 bg-white hover:border-ec-blue-300 hover:bg-ec-blue-50/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className={`text-xs font-semibold ${
                              active ? 'text-white' : 'text-ec-blue-950'
                            }`}
                          >
                            {folder.label}
                          </p>
                          <span
                            className={`font-mono text-xs font-bold tabular-nums ${
                              active ? 'text-ec-gold-300' : 'text-ec-blue-900'
                            }`}
                          >
                            {folder.totalCount}
                          </span>
                        </div>
                        <p
                          className={`mt-1 text-[11px] leading-snug ${
                            active ? 'text-slate-200' : 'text-slate-500'
                          }`}
                        >
                          {folder.defaultScope === 'PROCESS_SPECIFIC'
                            ? 'Un solo uso por proceso SOCE'
                            : folder.defaultValidityDays
                              ? `Reutilizable · vigencia típica ${folder.defaultValidityDays} d`
                              : 'Reutilizable permanente'}
                        </p>
                        {alertCount > 0 && (
                          <p
                            className={`mt-1.5 font-mono text-[11px] font-semibold tabular-nums ${
                              active
                                ? 'text-ec-gold-300'
                                : folder.expiredCount > 0
                                  ? 'text-ec-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {folder.expiredCount > 0
                              ? `${folder.expiredCount} vencido(s)`
                              : `${folder.expiringCount} por vencer`}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Importador Automático de Certificado RUP (PDF oficial SERCOP) */}
              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-ec-blue-950">
                      <FileText className="h-4 w-4 text-ec-blue-800" />
                      Importador automático de Certificado RUP (PDF SERCOP)
                    </h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Sube el PDF descargado del portal del SERCOP (o pega su texto) para extraer
                      automáticamente tu estado RUP, fecha de emisión y todos los códigos CPC Nivel
                      5/9. Se guarda en Carpeta 02 y se sincroniza con Onboarding Documental.
                    </p>
                  </div>
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-12">
                  <div className="space-y-3 lg:col-span-5">
                    <label className="flex min-h-[82px] cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-ec-blue-200 bg-ec-blue-50/60 px-3 py-4 text-xs font-medium text-ec-blue-900 hover:bg-ec-blue-100/70">
                      {parsingRup ? (
                        <Loader2 className="h-4 w-4 animate-spin text-ec-blue-700" />
                      ) : (
                        <FileUp className="h-4 w-4 text-ec-blue-700" />
                      )}
                      <span className="truncate">
                        {parsingRup
                          ? 'Extrayendo CPCs y estado RUP…'
                          : rupFileName || 'Seleccionar Certificado RUP (.pdf · máx. 5 MB)'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={(e) => void handleRupPdfChange(e)}
                        className="hidden"
                      />
                    </label>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700">
                        O pega el texto / tabla de CPCs del Certificado RUP (opcional)
                      </label>
                      <textarea
                        rows={3}
                        value={rupPastedText}
                        onChange={(e) => setRupPastedText(e.target.value)}
                        placeholder="Ej. RUC: 1791234567001 · Estado: HABILITADO · CPC 452300011 Equipos de cómputo · CPC 831410011 Consultoría informática…"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:border-ec-blue-700 focus:outline-none"
                      />
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={parsingRup || (!rupPdfBase64 && rupPastedText.trim().length < 10)}
                          onClick={() =>
                            void runRupPreview({
                              pdfBase64: rupPdfBase64,
                              fileName: rupFileName || undefined,
                              pastedText: rupPastedText,
                            })
                          }
                          className="min-h-[38px] rounded-md border border-ec-blue-700/40 bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 disabled:opacity-45"
                        >
                          Previsualizar extracción
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50/70 p-4 lg:col-span-7">
                    {!rupPreview ? (
                      <p className="text-xs text-slate-600">
                        Sube tu Certificado RUP en PDF o pega el texto del SOCE y pulsa{' '}
                        <strong>Previsualizar extracción</strong> para revisar el RUC, estado RUP y
                        los códigos CPC detectados antes de guardarlos en la Bóveda.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        <div className="grid gap-2 sm:grid-cols-3">
                          <div>
                            <p className="text-[11px] font-medium text-slate-500">RUC detectado</p>
                            <p className="font-mono text-xs font-semibold text-ec-ink tabular-nums">
                              {rupPreview.rucDetected || 'No detectado'}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] font-medium text-slate-500">Estado RUP</p>
                            <p
                              className={`text-xs font-semibold ${
                                rupPreview.rupStatus === 'HABILITADO'
                                  ? 'text-emerald-700'
                                  : rupPreview.rupStatus === 'NO_HABILITADO'
                                    ? 'text-ec-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {rupPreview.rupStatus}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] font-medium text-slate-500">
                              Emisión / N.° Cert.
                            </p>
                            <p className="font-mono text-xs text-slate-800 tabular-nums">
                              {rupPreview.issuedAt || 'Hoy'}
                              {rupPreview.rupNumber ? ` · ${rupPreview.rupNumber}` : ''}
                            </p>
                          </div>
                        </div>

                        {rupPreview.warnings.length > 0 && (
                          <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                            {rupPreview.warnings.map((w, idx) => (
                              <p key={idx}>{w}</p>
                            ))}
                          </div>
                        )}

                        <div>
                          <p className="text-[11px] font-semibold text-slate-700">
                            CPCs detectados automáticamente ({rupPreview.enabledCpcs.length})
                          </p>
                          <p className="mt-1 font-mono text-xs text-ec-blue-900 tabular-nums">
                            {rupPreview.enabledCpcs.length > 0
                              ? rupPreview.enabledCpcs.join(' · ')
                              : 'Ninguno detectado automáticamente.'}
                          </p>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-700">
                            Agregar CPCs adicionales si tu PDF está escaneado (separados por coma)
                          </label>
                          <input
                            type="text"
                            value={rupManualCpcs}
                            onChange={(e) => setRupManualCpcs(e.target.value)}
                            placeholder="Ej. 452300011, 831410011"
                            className="mt-1 min-h-[38px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                          />
                        </div>

                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setRupPreview(null);
                              setRupFileName('');
                              setRupPdfBase64(undefined);
                            }}
                            className="min-h-[38px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                          >
                            Descartar
                          </button>
                          <button
                            type="button"
                            disabled={importingRup}
                            onClick={() => void handleConfirmImportRup()}
                            className="min-h-[38px] rounded-md bg-ec-blue-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
                          >
                            {importingRup
                              ? 'Importando y sincronizando…'
                              : 'Confirmar e importar RUP a Bóveda y Onboarding'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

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
                        Aún no registras los códigos CPC de tu RUP. Usa el importador de PDF
                        superior o registra un documento categoría RUP en el formulario derecho para
                        validar compatibilidad automática en cada pliego.
                      </p>
                    )}
                  </div>

                  {/* Filtros de ámbito y búsqueda */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'ALL', label: 'Todos' },
                          { id: 'REUSABLE', label: 'Reutilizables' },
                          { id: 'PROCESS_SPECIFIC', label: 'Por proceso SOCE' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSelectedScopeFilter(opt.id)}
                          className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                            selectedScopeFilter === opt.id
                              ? 'bg-ec-blue-900 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={vaultSearch}
                        onChange={(e) => setVaultSearch(e.target.value)}
                        placeholder="Buscar título, archivo o categoría…"
                        className="w-full rounded-md border border-slate-300 py-1.5 pl-8 pr-3 text-xs focus:border-ec-blue-700 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Tabla de documentos con descarga autenticada, reemplazo versionado e historial */}
                  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <tr>
                          <th className="px-4 py-3">Documento, carpeta y versión</th>
                          <th className="px-4 py-3">Vigencia</th>
                          <th className="px-4 py-3">Estado</th>
                          <th className="px-4 py-3 text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {(() => {
                          const q = vaultSearch.trim().toLowerCase();
                          const filteredItems = (vault?.items ?? []).filter((item) => {
                            if (selectedFolder !== 'ALL' && item.folderCode !== selectedFolder) {
                              return false;
                            }
                            if (
                              selectedScopeFilter === 'REUSABLE' &&
                              item.reusabilityScope === 'PROCESS_SPECIFIC'
                            ) {
                              return false;
                            }
                            if (
                              selectedScopeFilter === 'PROCESS_SPECIFIC' &&
                              item.reusabilityScope !== 'PROCESS_SPECIFIC'
                            ) {
                              return false;
                            }
                            if (q) {
                              const hay = `${item.title} ${item.category} ${item.fileName ?? ''} ${item.folderCode}`.toLowerCase();
                              if (!hay.includes(q)) return false;
                            }
                            return true;
                          });

                          if (filteredItems.length === 0) {
                            return (
                              <tr>
                                <td
                                  colSpan={4}
                                  className="px-4 py-8 text-center text-xs text-slate-500"
                                >
                                  {vault && vault.items.length > 0
                                    ? 'No hay documentos que coincidan con el filtro o carpeta seleccionada.'
                                    : 'Tu bóveda está vacía. Registra tu RUP, RUC, SRI, IESS y Perfil de Integridad para automatizar la revisión de cada oferta.'}
                                </td>
                              </tr>
                            );
                          }

                          return filteredItems.map((item) => {
                            const folderLabel =
                              VAULT_FOLDERS_UI.find((f) => f.code === item.folderCode)
                                ?.shortLabel ?? item.folderCode;
                            const sizeText = formatFileSize(item.fileSizeBytes);
                            return (
                              <tr key={item.id} className="hover:bg-slate-50/60">
                                <td className="px-4 py-3">
                                  <p className="font-medium text-slate-900">
                                    {item.title}{' '}
                                    <span className="font-mono text-[11px] font-semibold text-ec-blue-800">
                                      v{item.currentVersion}
                                    </span>
                                  </p>
                                  <p className="mt-0.5 text-xs text-slate-500">
                                    {folderLabel} · {item.category} ·{' '}
                                    {formatScopeLabel(item.reusabilityScope)}
                                  </p>
                                  {item.fileName && (
                                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                                      {item.fileName}
                                      {sizeText ? ` · ${sizeText}` : ''}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                  <p>{formatShortDate(item.expiresAt)}</p>
                                  {item.daysRemaining !== null && (
                                    <p
                                      className={`mt-0.5 text-[11px] font-medium ${
                                        item.daysRemaining <= 0
                                          ? 'text-ec-red-700'
                                          : item.daysRemaining <= 7
                                            ? 'text-ec-red-700'
                                            : item.daysRemaining <= 30
                                              ? 'text-amber-700'
                                              : 'text-slate-500'
                                      }`}
                                    >
                                      {item.daysRemaining <= 0
                                        ? `Vencido hace ${Math.abs(item.daysRemaining)} d`
                                        : `En ${item.daysRemaining} d`}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  {renderVaultStatus(item.status)}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <div className="flex flex-wrap justify-end gap-1.5">
                                    {item.hasFile && (
                                      <button
                                        type="button"
                                        disabled={downloadingItemId === item.id}
                                        onClick={() => void handleDownloadVaultItem(item)}
                                        title="Descargar respaldo autenticado"
                                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-ec-blue-900 hover:bg-ec-blue-50 disabled:opacity-50"
                                      >
                                        {downloadingItemId === item.id ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <Download className="h-3.5 w-3.5" />
                                        )}
                                        Descargar
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => openReplaceModal(item)}
                                      title="Reemplazar archivo o fechas archivando la versión actual"
                                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                    >
                                      <Upload className="h-3.5 w-3.5" />
                                      Reemplazar
                                    </button>
                                    {item.archivedVersionsCount > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => void openVersionsModal(item)}
                                        title="Ver historial de versiones archivadas"
                                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                      >
                                        <History className="h-3.5 w-3.5" />
                                        <span className="font-mono tabular-nums">
                                          {item.archivedVersionsCount + 1}
                                        </span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteVaultItem(item.id)}
                                      title="Retirar de la bóveda"
                                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-red-50 hover:text-red-700"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
                {/* Formulario lateral de registro en 6 carpetas con auto-vencimiento */}
                <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
                  <h3 className="text-sm font-semibold text-ec-blue-950">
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
                          handleVaultCategoryChange(
                            e.target.value as SupplierVaultItemDto['category'],
                          )
                        }
                        className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {VAULT_CATEGORIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Carpeta de Bóveda
                        </label>
                        <select
                          value={vaultFolderCode}
                          onChange={(e) =>
                            handleVaultFolderChange(e.target.value as VaultFolderCode)
                          }
                          className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                        >
                          {VAULT_FOLDERS_UI.map((f) => (
                            <option key={f.code} value={f.code}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Ámbito de uso
                        </label>
                        <select
                          value={vaultReusabilityScope}
                          onChange={(e) =>
                            setVaultReusabilityScope(e.target.value as VaultReusabilityScope)
                          }
                          className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                        >
                          <option value="REUSABLE_PERMANENT">Reutilizable permanente</option>
                          <option value="REUSABLE_PERIODIC">Reutilizable periódico</option>
                          <option value="PROCESS_SPECIFIC">Específico de proceso SOCE</option>
                        </select>
                      </div>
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
                        placeholder="Ej. Certificado de Cumplimiento Tributario SRI Abril 2026"
                        className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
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
                          className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums"
                        />
                        <p className="mt-1 text-[11px] text-slate-500">
                          Se cruzan automáticamente contra el CPC de cada pliego que analices.
                        </p>
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Fecha emisión
                        </label>
                        <input
                          type="date"
                          value={vaultIssuedAt}
                          onChange={(e) => setVaultIssuedAt(e.target.value)}
                          className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Fecha vencimiento (opcional)
                        </label>
                        <input
                          type="date"
                          value={vaultExpiresAt}
                          onChange={(e) => setVaultExpiresAt(e.target.value)}
                          className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                        />
                      </div>
                    </div>

                    {(() => {
                      const catMeta = VAULT_CATEGORIES.find((c) => c.code === vaultCategory);
                      const autoDays = catMeta?.defaultValidityDays ?? null;
                      if (!autoDays) return null;
                      const previewIso = !vaultExpiresAt
                        ? computePreviewExpiryDate(vaultIssuedAt, autoDays)
                        : null;
                      return (
                        <p className="text-[11px] text-ec-blue-800">
                          {previewIso
                            ? `Caducidad automática estimada: ${previewIso} (+${autoDays} días desde emisión).`
                            : `Vigencia periódica estándar: ${autoDays} días. Si ingresas la fecha de emisión y dejas el vencimiento vacío, se calculará automáticamente.`}
                        </p>
                      );
                    })()}

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Archivo de respaldo (PDF, Word, Excel, imagen · máx. 5 MB)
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
                        className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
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
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: GUÍA "CERO ABANDONO" SRI / RUP / FIRMAEC / SOCE (BLOQUE 17)*/}
      {/* ================================================================= */}
      {tab === 'guide' && (
        <SupplierEnablementGuidePanel
          organizationId={activeOrgId}
          onNavigateTab={(targetTab) => setTab(targetTab)}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 4: COPILOTO PLIEGO-A-OFERTA Y VERIFICADOR FIRMAEC (BLOQUE 17) */}
      {/* ================================================================= */}
      {tab === 'copilot' && (
        <SupplierOfferCopilotPanel
          organizationId={activeOrgId}
          organizationName={vault?.organization?.name || 'Empresa activa'}
        />
      )}

      {/* Modal Nivel 3 (Blindaje Rojo): confirmación reforzada ante riesgo descalificante */}
      {pendingRiskReq && selectedBid && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-lg border border-ec-red-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-ec-red-700" />
                <div>
                  <p className="text-xs font-semibold text-ec-red-700">
                    Blindaje Rojo Nivel 3 — Riesgo de descalificación inmediata
                  </p>
                  <h3 className="mt-0.5 text-base font-bold text-slate-900">
                    {pendingRiskReq.code} · {pendingRiskReq.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingRiskReq(null)}
                aria-label="Cerrar alerta"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 rounded-md border border-ec-red-200 bg-ec-red-50 px-3.5 py-2.5 text-xs text-ec-red-700">
              <p className="font-semibold">Estado detectado: {pendingRiskReq.vaultStatus}</p>
              <p className="mt-1">{pendingRiskReq.detail}</p>
            </div>

            <form onSubmit={(e) => void handleConfirmRiskOverride(e)} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Justificación obligatoria para auditoría (mínimo 15 caracteres)
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={15}
                  value={riskOverrideReason}
                  onChange={(e) => setRiskOverrideReason(e.target.value)}
                  placeholder="Ej. Trámite de habilitación de CPC en curso en SOCE con ticket #2026-4418 antes del cierre de ofertas."
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-ec-red-700 focus:outline-none"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={riskOverrideAccepted}
                  onChange={(e) => setRiskOverrideAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-ec-red-700"
                />
                <span>
                  Asumo bajo mi responsabilidad marcar este requisito pese a la alerta crítica de
                  descalificación en el SOCE y autorizo el registro en la bitácora de auditoría.
                </span>
              </label>

              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setPendingRiskReq(null)}
                  className="min-h-[40px] rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar (recomendado)
                </button>
                <button
                  type="submit"
                  disabled={
                    savingRiskOverride ||
                    !riskOverrideAccepted ||
                    riskOverrideReason.trim().length < 15
                  }
                  className="min-h-[40px] rounded-md bg-ec-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {savingRiskOverride ? 'Registrando excepción…' : 'Confirmar excepción Nivel 3'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Bloque 16: Reemplazar documento archivando versión anterior */}
      {replaceTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-ec-blue-800">
                  Actualización versionada · v{replaceTarget.currentVersion} → v
                  {replaceTarget.currentVersion + 1}
                </p>
                <h3 className="mt-0.5 text-base font-bold text-ec-blue-950">
                  Reemplazar documento en Bóveda
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReplaceTarget(null)}
                aria-label="Cerrar modal de reemplazo"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-2 text-xs text-slate-600">
              La versión vigente (v{replaceTarget.currentVersion}) y su huella SHA-256 se archivarán
              automáticamente en el historial de auditoría.
            </p>

            <form onSubmit={(e) => void handleSubmitReplace(e)} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Título / referencia del documento
                </label>
                <input
                  type="text"
                  required
                  value={replaceTitle}
                  onChange={(e) => setReplaceTitle(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Carpeta</label>
                  <select
                    value={replaceFolderCode}
                    onChange={(e) => setReplaceFolderCode(e.target.value as VaultFolderCode)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    {VAULT_FOLDERS_UI.map((f) => (
                      <option key={f.code} value={f.code}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Ámbito</label>
                  <select
                    value={replaceScope}
                    onChange={(e) => setReplaceScope(e.target.value as VaultReusabilityScope)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    <option value="REUSABLE_PERMANENT">Reutilizable permanente</option>
                    <option value="REUSABLE_PERIODIC">Reutilizable periódico</option>
                    <option value="PROCESS_SPECIFIC">Específico de proceso SOCE</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nueva fecha de emisión
                  </label>
                  <input
                    type="date"
                    value={replaceIssuedAt}
                    onChange={(e) => setReplaceIssuedAt(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nueva fecha de vencimiento (opcional)
                  </label>
                  <input
                    type="date"
                    value={replaceExpiresAt}
                    onChange={(e) => setReplaceExpiresAt(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Nuevo archivo de respaldo (opcional · máx. 5 MB)
                </label>
                <input
                  type="file"
                  onChange={(e) => void handleReplaceFileChange(e)}
                  className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700"
                />
                {replaceFileName && (
                  <p className="mt-1 font-mono text-[11px] text-ec-blue-800">
                    Seleccionado: {replaceFileName}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Motivo de la renovación / reemplazo
                </label>
                <input
                  type="text"
                  value={replaceReason}
                  onChange={(e) => setReplaceReason(e.target.value)}
                  placeholder="Ej. Renovación mensual Certificado SRI / IESS sin mora"
                  className="mt-1 min-h-[40px] w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setReplaceTarget(null)}
                  className="min-h-[40px] rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={replacingItem}
                  className="min-h-[40px] rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
                >
                  {replacingItem
                    ? 'Archivando y actualizando…'
                    : `Guardar como v${replaceTarget.currentVersion + 1}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Bloque 16: Historial de versiones archivadas */}
      {versionsTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-semibold text-ec-blue-800">
                  Historial de versiones · {versionsTarget.category}
                </p>
                <h3 className="mt-0.5 text-base font-bold text-ec-blue-950">
                  {versionsTarget.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setVersionsTarget(null)}
                aria-label="Cerrar historial"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="rounded-md border border-ec-blue-200 bg-ec-blue-50/70 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ec-blue-950">
                      Versión vigente: v{versionsTarget.currentVersion}
                      {versionsTarget.fileName ? ` · ${versionsTarget.fileName}` : ''}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                      Vence: {formatShortDate(versionsTarget.expiresAt)}
                      {versionsTarget.sha256Hash
                        ? ` · SHA-256 ${versionsTarget.sha256Hash.slice(0, 14)}…`
                        : ''}
                    </p>
                  </div>
                  {versionsTarget.hasFile && (
                    <button
                      type="button"
                      onClick={() => void handleDownloadVaultItem(versionsTarget)}
                      className="inline-flex items-center gap-1 rounded border border-ec-blue-700/40 bg-white px-2.5 py-1 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Descargar v{versionsTarget.currentVersion}
                    </button>
                  )}
                </div>
              </div>

              {versionsLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cargando versiones archivadas…
                </div>
              ) : versionsList.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No existen versiones anteriores archivadas para este documento.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Versión</th>
                        <th className="px-3 py-2">Archivo y motivo</th>
                        <th className="px-3 py-2">Archivada</th>
                        <th className="px-3 py-2 text-right">Respaldo</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {versionsList.map((v) => (
                        <tr key={v.id} className="hover:bg-slate-50/60">
                          <td className="px-3 py-2.5 font-mono font-semibold text-slate-800">
                            v{v.versionNumber}
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-medium text-slate-900">
                              {v.fileName || v.title}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {v.replacedReason || 'Versión archivada'}
                              {v.sha256Hash ? ` · SHA-256 ${v.sha256Hash.slice(0, 10)}…` : ''}
                            </p>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                            {formatShortDate(v.archivedAt)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {v.hasFile ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDownloadVersion(
                                    versionsTarget.id,
                                    v.versionNumber,
                                    v.fileName || `${versionsTarget.category}_v${v.versionNumber}.pdf`,
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-ec-blue-900 hover:bg-ec-blue-50"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Descargar
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">Sin archivo</span>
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
        </div>
      )}
    </div>
  );
}
