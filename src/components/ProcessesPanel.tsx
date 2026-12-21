import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  FolderPlus,
  KeyRound,
  Loader2,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  ENTITY_AREAS,
  PHASE_LABELS,
  type DocumentTemplateItem,
  type ProcessDetailResponse,
  type ProcessListItem,
} from '../types/processes.ts';
import { RoleGovernancePanel } from './RoleGovernancePanel.tsx';

interface ProcessesPanelProps {
  data: WorkspaceBootstrap;
  initialProcessId?: number | null;
  onClearInitialProcess?: () => void;
}

type DetailTab = 'workflow' | 'sod' | 'governance' | 'returns' | 'documents';

interface SodConflictResponse {
  error: string;
  sod?: {
    requiresException: boolean;
    conflicts: Array<{
      code: string;
      conflictingAreaLabel: string;
      citation: string;
      reason: string;
    }>;
  };
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('es-EC', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderClockStatus(status: ProcessListItem['dualClock']['overallStatus']) {
  if (status === 'LEGAL_BREACHED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
        <AlertOctagon className="h-3.5 w-3.5" />
        Plazo legal vencido
      </span>
    );
  }
  if (status === 'SLA_BREACHED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
        <AlertTriangle className="h-3.5 w-3.5" />
        SLA interno vencido
      </span>
    );
  }
  if (status === 'SLA_AT_RISK') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
        <Clock className="h-3.5 w-3.5" />
        SLA próximo a vencer
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
      <CheckCircle2 className="h-3.5 w-3.5" />
      En plazo
    </span>
  );
}

export function ProcessesPanel({
  data,
  initialProcessId,
  onClearInitialProcess,
}: ProcessesPanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;
  const activeEntityOrg = data.memberships.find(
    (m) => m.organizationId === activeOrgId && m.type === 'ENTITY',
  );

  const [list, setList] = useState<ProcessListItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [selectedProcessId, setSelectedProcessId] = useState<number | null>(
    initialProcessId ?? null,
  );
  const [redeemCodeInput, setRedeemCodeInput] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);
  const [detail, setDetail] = useState<ProcessDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('workflow');

  const [templates, setTemplates] = useState<DocumentTemplateItem[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Formulario nuevo expediente
  const [newEntityRuc, setNewEntityRuc] = useState(activeEntityOrg?.ruc ?? '');
  const [newEntityName, setNewEntityName] = useState(activeEntityOrg?.name ?? '');
  const [newWorkScope, setNewWorkScope] = useState<'INSTITUTIONAL_WORK' | 'PERSONAL_DRAFT'>(
    'INSTITUTIONAL_WORK',
  );
  const [entityRucLoading, setEntityRucLoading] = useState(false);
  const [entityRucNote, setEntityRucNote] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newObject, setNewObject] = useState('');
  const [newProcedure, setNewProcedure] = useState('SUBASTA_INVERSA');
  const [newCpc, setNewCpc] = useState('452300011');
  const [newCpcJust, setNewCpcJust] = useState('');
  const [newBudget, setNewBudget] = useState('45000');
  const [newSoce, setNewSoce] = useState('');
  const [newIsGen, setNewIsGen] = useState(false);
  const [creating, setCreating] = useState(false);

  // Formulario SoD (participantes)
  const [assignMode, setAssignMode] = useState<'existing' | 'new'>('existing');
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [assignArea, setAssignArea] = useState('GUARDALMACEN_BODEGA');
  const [assignRole, setAssignRole] = useState('Delegado de Área');
  const [sodConflict, setSodConflict] = useState<SodConflictResponse | null>(null);
  const [approveSodException, setApproveSodException] = useState(false);
  const [sodJustification, setSodJustification] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Formulario Devolución (Supremacía Normativa)
  const [retCategory, setRetCategory] = useState<'LEGAL' | 'INTERNAL_POLICY' | 'TECHNICAL_NUMERIC'>(
    'INTERNAL_POLICY',
  );
  const [retFromArea, setRetFromArea] = useState('COMPRAS_PUBLICAS');
  const [retToArea, setRetToArea] = useState('REQUIRENTE');
  const [retTaskId, setRetTaskId] = useState<string>('');
  const [retRuleId, setRetRuleId] = useState<string>('');
  const [retField, setRetField] = useState('');
  const [retReason, setRetReason] = useState('');
  const [retFix, setRetFix] = useState('');
  const [retExtraHours, setRetExtraHours] = useState('8');
  const [submittingReturn, setSubmittingReturn] = useState(false);

  // Generación .docx
  const [generatingDoc, setGeneratingDoc] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setBannerError(null);
    try {
      const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const res = await authFetch(`/api/processes${qs}`);
      const payload = (await res.json()) as { processes?: ProcessListItem[]; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudieron cargar los expedientes.');
      setList(payload.processes ?? []);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error al cargar expedientes.');
    } finally {
      setLoadingList(false);
    }
  }, [activeOrgId]);

  const loadDetail = useCallback(
    async (processId: number) => {
      setLoadingDetail(true);
      setBannerError(null);
      try {
        const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
        const [detailRes, tplRes] = await Promise.all([
          authFetch(`/api/processes/${processId}`),
          authFetch(`/api/processes/templates${qs}`),
        ]);
        const detailJson = (await detailRes.json()) as ProcessDetailResponse & { error?: string };
        if (!detailRes.ok) throw new Error(detailJson.error || 'No se pudo cargar el expediente.');

        const tplJson = (await tplRes.json()) as { templates?: DocumentTemplateItem[] };
        setDetail(detailJson);
        const tplItems = tplJson.templates ?? [];
        setTemplates(tplItems);
        if (!selectedTemplateId && tplItems.length > 0) {
          const firstUsable = tplItems.find((t) => t.antivirusStatus !== 'FAIL') ?? tplItems[0];
          setSelectedTemplateId(String(firstUsable.id));
        }
        if (detailJson.availableUsers.length > 0 && !selectedUserId) {
          setSelectedUserId(String(detailJson.availableUsers[0].userId));
        }
        const activeTask = detailJson.tasks.find(
          (t) => t.status === 'IN_PROGRESS' || t.status === 'RETURNED',
        );
        if (activeTask) {
          setRetTaskId(String(activeTask.id));
        }
      } catch (err: unknown) {
        setBannerError(err instanceof Error ? err.message : 'Error al abrir el expediente.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [activeOrgId, selectedTemplateId, selectedUserId],
  );

  useEffect(() => {
    setSelectedProcessId(initialProcessId ?? null);
    setDetail(null);
    void loadList();
  }, [loadList, initialProcessId]);

  useEffect(() => {
    if (selectedProcessId) {
      void loadDetail(selectedProcessId);
    }
  }, [selectedProcessId, loadDetail]);

  useEffect(() => {
    if (activeEntityOrg) {
      setNewEntityRuc(activeEntityOrg.ruc);
      setNewEntityName(activeEntityOrg.name);
      setEntityRucNote(null);
    }
  }, [activeEntityOrg]);

  const lookupEntityRuc = async (rucValue: string) => {
    const clean = rucValue.replace(/\D/g, '');
    if (clean.length !== 13) return;
    setEntityRucLoading(true);
    setEntityRucNote(null);
    try {
      const res = await fetch(`/api/auth/lookup-id/${clean}`, { credentials: 'include' });
      const payload = (await res.json()) as {
        validChecksum?: boolean;
        legalName?: string | null;
        message?: string;
      };
      if (payload.legalName) {
        setNewEntityName(payload.legalName);
      }
      if (payload.message) {
        setEntityRucNote(payload.message);
      }
    } catch {
      // Permite completar el nombre manualmente si el SRI no responde
    } finally {
      setEntityRucLoading(false);
    }
  };

  useEffect(() => {
    if (activeEntityOrg) return;
    if (newEntityRuc.length === 13) {
      void lookupEntityRuc(newEntityRuc);
    } else {
      setEntityRucNote(null);
    }
  }, [newEntityRuc, activeEntityOrg]);

  const handleRedeemProcessCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!redeemCodeInput.trim()) return;
    setRedeemingCode(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch('/api/auth/redeem-process-code', {
        method: 'POST',
        body: JSON.stringify({ accessCode: redeemCodeInput.trim() }),
      });
      const payload = (await res.json()) as {
        processId?: number;
        processCode?: string;
        areaLabel?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo canjear el código de proceso.');

      setBannerSuccess(
        `Delegación confirmada para ${payload.processCode} (${payload.areaLabel}). Abriendo expediente…`,
      );
      setRedeemCodeInput('');
      await loadList();
      if (payload.processId) {
        setSelectedProcessId(payload.processId);
      }
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error al canjear código.');
    } finally {
      setRedeemingCode(false);
    }
  };

  const handleCreateProcess = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const effectiveRuc = activeEntityOrg ? activeEntityOrg.ruc : newEntityRuc.replace(/\D/g, '');
      if (effectiveRuc.length !== 13) {
        throw new Error('Ingresa el RUC institucional de 13 dígitos de la entidad contratante.');
      }

      const res = await authFetch('/api/processes', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          entityRuc: effectiveRuc,
          entityName: activeEntityOrg ? activeEntityOrg.name : newEntityName.trim() || null,
          workScope: newWorkScope,
          title: newTitle,
          objectDescription: newObject,
          soceCode: newSoce || null,
          procedureType: newProcedure,
          cpcCode: newCpc,
          cpcJustification: newCpcJust,
          budgetUsd: Number(newBudget),
          fiscalYear: new Date().getFullYear(),
          isGenProcess: newIsGen,
        }),
      });
      const payload = (await res.json()) as { process?: { id: number; code: string }; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo abrir el expediente.');

      setBannerSuccess(`Expediente ${payload.process?.code} abierto con ruta multi-área y Doble Reloj activo.`);
      setShowCreateForm(false);
      setNewTitle('');
      setNewObject('');
      setNewSoce('');
      setNewCpcJust('');
      await loadList();
      if (payload.process?.id) {
        setSelectedProcessId(payload.process.id);
      }
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error creando el expediente.');
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateTask = async (taskId: number, status: 'IN_PROGRESS' | 'COMPLETED') => {
    if (!detail) return;
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/processes/${detail.process.id}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const payload = (await res.json()) as { unlockedTaskIds?: number[]; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar el hito.');

      const unlocked = payload.unlockedTaskIds?.length ?? 0;
      setBannerSuccess(
        status === 'COMPLETED'
          ? unlocked > 0
            ? `Hito completado. Se activaron automáticamente ${unlocked} carril(es) siguiente(s) con SLA recalculado.`
            : 'Hito marcado como completado.'
          : 'Hito reactivado con reloj SLA interno.',
      );
      await loadDetail(detail.process.id);
      await loadList();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error actualizando hito.');
    }
  };

  const handleAssignParticipant = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setAssigning(true);
    setBannerError(null);
    setBannerSuccess(null);
    setSodConflict(null);

    try {
      const body: Record<string, unknown> = {
        areaCode: assignArea,
        processRole: assignRole,
        sodExceptionApproved: approveSodException,
        sodExceptionJustification: sodJustification,
      };
      if (assignMode === 'existing') {
        body['userId'] = Number(selectedUserId);
      } else {
        body['newMemberEmail'] = newMemberEmail;
        body['newMemberFullName'] = newMemberName;
      }

      const res = await authFetch(`/api/processes/${detail.process.id}/participants`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const payload = (await res.json()) as SodConflictResponse & {
        sod?: { warnings?: string[]; voiceNoVoteApplied?: boolean };
      };

      if (res.status === 409) {
        setSodConflict(payload);
        return;
      }
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo asignar el participante.');
      }

      const warnings = payload.sod?.warnings ?? [];
      setBannerSuccess(
        warnings.length > 0
          ? `Participante asignado. Aviso normativo: ${warnings.join(' ')}`
          : 'Participante asignado con validación SoD (NCI 401-01) conforme.',
      );
      setApproveSodException(false);
      setSodJustification('');
      setNewMemberEmail('');
      setNewMemberName('');
      await loadDetail(detail.process.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error en asignación SoD.');
    } finally {
      setAssigning(false);
    }
  };

  const handleCreateReturn = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSubmittingReturn(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await authFetch(`/api/processes/${detail.process.id}/returns`, {
        method: 'POST',
        body: JSON.stringify({
          taskId: retTaskId ? Number(retTaskId) : null,
          fromAreaCode: retFromArea,
          toAreaCode: retToArea,
          category: retCategory,
          normativeRuleId: retCategory === 'LEGAL' && retRuleId ? Number(retRuleId) : null,
          observedField: retField,
          reason: retReason,
          requiredFix: retFix,
          extraHoursAdded: Number(retExtraHours) || 0,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la devolución.');

      setBannerSuccess(
        retCategory === 'INTERNAL_POLICY'
          ? 'Devolución registrada explícitamente como POLÍTICA INTERNA (no disfrazada de bloqueo legal) y contabilizada en horas de fricción interna.'
          : 'Devolución registrada con trazabilidad y cita verificada.',
      );
      setRetField('');
      setRetReason('');
      setRetFix('');
      await loadDetail(detail.process.id);
      await loadList();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error al registrar devolución.');
    } finally {
      setSubmittingReturn(false);
    }
  };

  const handleResolveReturn = async (returnId: number) => {
    if (!detail) return;
    setBannerError(null);
    try {
      const res = await authFetch(
        `/api/processes/${detail.process.id}/returns/${returnId}/resolve`,
        { method: 'PATCH' },
      );
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo subsanar la devolución.');
      setBannerSuccess('Devolución marcada como subsanada y hito reactivado.');
      await loadDetail(detail.process.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error subsanando devolución.');
    }
  };

  const handleGenerateDoc = async () => {
    if (!detail || !selectedTemplateId) return;
    setGeneratingDoc(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/processes/${detail.process.id}/generate-doc`, {
        method: 'POST',
        body: JSON.stringify({ templateId: Number(selectedTemplateId) }),
      });
      const payload = (await res.json()) as { document?: { fileName: string }; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo generar el documento .docx.');
      setBannerSuccess(
        `Documento ${payload.document?.fileName} generado automáticamente con los datos del expediente y sellado con huella de integridad.`,
      );
      await loadDetail(detail.process.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error generando documento.');
    } finally {
      setGeneratingDoc(false);
    }
  };

  const handleDownloadDoc = async (docId: number, fileName: string) => {
    if (!detail) return;
    try {
      const res = await authFetch(
        `/api/processes/${detail.process.id}/documents/${docId}/download`,
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar el documento.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando .docx.');
    }
  };

  // Totales superiores
  const totalExtraPolicyHours = list.reduce((acc, p) => acc + p.internalPolicyExtraHours, 0);
  const breachedCount = list.filter(
    (p) =>
      p.dualClock.overallStatus === 'SLA_BREACHED' ||
      p.dualClock.overallStatus === 'LEGAL_BREACHED',
  ).length;
  const retention04Count = list.filter((p) => p.requiresSercop04Retention).length;

  // ============================================================================
  // VISTA DETALLE DE EXPEDIENTE ABIERTO
  // ============================================================================
  if (selectedProcessId && detail) {
    const p = detail.process;
    const isStrict = detail.organization.entitySizeMode === 'STRICT_CORPORATE';

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <button
              type="button"
              onClick={() => {
                setSelectedProcessId(null);
                setDetail(null);
                setSodConflict(null);
                onClearInitialProcess?.();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Volver a todos los expedientes
            </button>
            <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">{p.title}</h1>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              {p.code}
              {p.soceCode ? ` · SOCE ${p.soceCode}` : ''} · {p.procedureLabel} · CPC {p.cpcCode} ·
              USD {p.budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
            </p>
            {(p.entityRuc || p.entityName) && (
              <p className="mt-1 text-xs text-slate-500">
                Entidad contratante: <strong className="font-medium text-slate-700">{p.entityName || 'Entidad pública'}</strong>
                {p.entityRuc ? ` · RUC ${p.entityRuc}` : ''}
                {p.workScope === 'PERSONAL_DRAFT' ? ' · Borrador personal' : ' · Gestión institucional'}
              </p>
            )}
          </div>
          <div className="text-right">
            <div>{renderClockStatus(detail.dualClock.overallStatus)}</div>
            <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
              Avance {detail.dualClock.progressPct}% ({detail.dualClock.completedTaskCount}/
              {detail.dualClock.totalTaskCount} hitos) · Fricción interna: +
              {p.internalPolicyExtraHours.toFixed(1)}h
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

        {/* Navegación por pestañas del expediente */}
        <div className="flex flex-wrap gap-6 border-b border-slate-200">
          {(
            [
              { id: 'workflow', label: 'Flujo y Doble Reloj', count: detail.tasks.length },
              { id: 'sod', label: 'Segregación SoD (NCI 401-01)', count: detail.participants.length },
              {
                id: 'governance',
                label: 'Grafo de Roles y No Injerencia',
                count: detail.participants.length,
              },
              {
                id: 'returns',
                label: 'Devoluciones y Supremacía',
                count: detail.returns.length,
              },
              { id: 'documents', label: 'Documentos (.docx)', count: detail.documents.length },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setDetailTab(t.id)}
              className={`border-b-2 pb-3 text-sm font-medium transition-colors ${
                detailTab === t.id
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}{' '}
              <span className="ml-1 font-mono text-xs text-slate-400 tabular-nums">({t.count})</span>
            </button>
          ))}
        </div>

        {loadingDetail && (
          <p className="text-xs text-slate-500">Actualizando información del expediente…</p>
        )}

        {/* TAB 1: FLUJO MULTI-ÁREA Y DOBLE RELOJ */}
        {detailTab === 'workflow' && (
          <section className="space-y-4">
            <div className="grid gap-4 border-b border-slate-200 pb-4 sm:grid-cols-3">
              <div>
                <p className="text-xs font-medium text-slate-500">Área actual / cuello de botella</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {detail.process.currentAreaLabel}
                </p>
                <p className="text-xs text-slate-500">
                  {PHASE_LABELS[detail.process.currentPhase] || detail.process.currentPhase}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Próximo vencimiento SLA interno</p>
                <p className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {formatShortDate(detail.dualClock.nextSlaDueAt)}
                </p>
                <p className="text-xs text-slate-500">
                  Calculado en horas hábiles Ecuador (excluye feriados)
                </p>
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">Próximo hito legal / SOCE</p>
                <p className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {formatShortDate(detail.dualClock.nextLegalDueAt)}
                </p>
                <p className="text-xs text-slate-500">
                  {p.requiresSercop04Retention
                    ? 'Aplica retención 0,4% SERCOP (DE 461)'
                    : 'Sin retención 0,4% (< USD 1M)'}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Fase y Hito Operativo</th>
                    <th className="px-4 py-3">Área Responsable</th>
                    <th className="px-4 py-3">SLA Interno</th>
                    <th className="px-4 py-3">Plazo Legal</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {detail.tasks.map((task) => {
                    const slaBreached =
                      task.status !== 'COMPLETED' &&
                      task.slaDueAt &&
                      new Date(task.slaDueAt).getTime() < Date.now();
                    return (
                      <tr key={task.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                          {task.sequenceOrder}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{task.title}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {PHASE_LABELS[task.phase] || task.phase}
                            {task.parallelGroup ? ` · Carril paralelo (${task.parallelGroup})` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-slate-700">
                          {task.areaLabel}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums">
                          <span className={slaBreached ? 'font-semibold text-red-700' : 'text-slate-600'}>
                            {formatShortDate(task.slaDueAt)}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                          {formatShortDate(task.legalDueAt)}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {task.status === 'COMPLETED' && (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Completado
                            </span>
                          )}
                          {task.status === 'IN_PROGRESS' && (
                            <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                              <Clock className="h-3.5 w-3.5" />
                              En curso
                            </span>
                          )}
                          {task.status === 'RETURNED' && (
                            <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                              <RotateCcw className="h-3.5 w-3.5" />
                              Devuelto (Política/Técnica)
                            </span>
                          )}
                          {task.status === 'BLOCKED' && (
                            <span className="inline-flex items-center gap-1 font-medium text-red-700">
                              <AlertOctagon className="h-3.5 w-3.5" />
                              Bloqueado legalmente
                            </span>
                          )}
                          {task.status === 'PENDING' && (
                            <span className="text-slate-400">Pendiente</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {task.status === 'IN_PROGRESS' || task.status === 'RETURNED' ? (
                            <button
                              type="button"
                              onClick={() => void handleUpdateTask(task.id, 'COMPLETED')}
                              className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              Completar
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          ) : task.status === 'PENDING' ? (
                            <button
                              type="button"
                              onClick={() => void handleUpdateTask(task.id, 'IN_PROGRESS')}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Activar
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 2: SEGREGACIÓN DE FUNCIONES (SoD) */}
        {detailTab === 'sod' && (
          <section className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">
                  Servidores asignados al expediente
                </h2>
                <span className="text-xs font-medium text-slate-600">
                  Modo SoD:{' '}
                  <strong className="text-slate-900">
                    {isStrict ? 'Corporativo Estricto' : 'Entidad Pequeña (< 3 servidores)'}
                  </strong>
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Servidor</th>
                      <th className="px-4 py-3">Área / Rol</th>
                      <th className="px-4 py-3">Voto / SoD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {detail.participants.map((part) => (
                      <tr key={part.id}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-900">{part.fullName || part.email}</p>
                          <p className="font-mono text-xs text-slate-500">
                            {part.email}
                            {part.sercopCertNumber ? ` · SERCOP ${part.sercopCertNumber}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-xs font-semibold text-slate-900">{part.areaLabel}</p>
                          <p className="text-xs text-slate-500">{part.processRole}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {!part.hasVote ? (
                            <span className="inline-flex items-center gap-1 font-medium text-blue-700">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Voz sin voto (DE 193 ≥ $500k)
                            </span>
                          ) : (
                            <span className="text-slate-600">Con voz y voto</span>
                          )}
                          {part.sodExceptionApproved && (
                            <p className="mt-1 text-amber-700">
                              Excepción SoD (&lt;3 serv.): {part.sodExceptionJustification}
                            </p>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-slate-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Asignar rol con verificación NCI 401-01
                </h3>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Valida incompatibilidades (ej. Administrador ≠ Guardalmacén, Técnico Recepción ≠
                Ejecutor, Máxima Autoridad ≠ Comisión Técnica) y aplica voz sin voto si ≥ USD 500k.
              </p>

              <form onSubmit={(e) => void handleAssignParticipant(e)} className="mt-4 space-y-3">
                <div className="flex gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="radio"
                      checked={assignMode === 'existing'}
                      onChange={() => setAssignMode('existing')}
                    />
                    Servidor existente
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                    <input
                      type="radio"
                      checked={assignMode === 'new'}
                      onChange={() => setAssignMode('new')}
                    />
                    Registrar nuevo colega
                  </label>
                </div>

                {assignMode === 'existing' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Servidor</label>
                    <select
                      value={selectedUserId}
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      {detail.availableUsers.map((u) => (
                        <option key={u.userId} value={u.userId}>
                          {u.fullName} ({u.email})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Nombre completo
                      </label>
                      <input
                        type="text"
                        required
                        value={newMemberName}
                        onChange={(e) => setNewMemberName(e.target.value)}
                        placeholder="Ing. María Paz"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Correo institucional
                      </label>
                      <input
                        type="email"
                        required
                        value={newMemberEmail}
                        onChange={(e) => setNewMemberEmail(e.target.value)}
                        placeholder="mpaz@entidad.gob.ec"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700">Área / Función</label>
                  <select
                    value={assignArea}
                    onChange={(e) => setAssignArea(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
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
                    Designación en el expediente
                  </label>
                  <input
                    type="text"
                    required
                    value={assignRole}
                    onChange={(e) => setAssignRole(e.target.value)}
                    placeholder="Ej. Guardalmacén de Recepción / Delegado Financiero"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                {sodConflict && (
                  <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                    <p className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-4 w-4 shrink-0" />
                      Incompatibilidad SoD detectada
                    </p>
                    <p className="mt-1">{sodConflict.error}</p>
                    {sodConflict.sod?.conflicts.map((c) => (
                      <p key={c.code} className="mt-1.5 font-mono text-[11px] text-red-800">
                        {c.code} · {c.citation}
                      </p>
                    ))}

                    {sodConflict.sod?.requiresException && (
                      <div className="mt-3 space-y-2 border-t border-red-200 pt-3">
                        <label className="flex items-center gap-2 font-medium text-red-950">
                          <input
                            type="checkbox"
                            checked={approveSodException}
                            onChange={(e) => setApproveSodException(e.target.checked)}
                          />
                          Autorizar excepción controlada (Entidad &lt; 3 servidores)
                        </label>
                        <textarea
                          rows={2}
                          value={sodJustification}
                          onChange={(e) => setSodJustification(e.target.value)}
                          placeholder="Justificación escrita obligatoria (mín. 20 caracteres) para respaldo ante CGE…"
                          className="w-full rounded border border-red-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={assigning}
                  className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {assigning ? 'Verificando SoD…' : 'Validar y asignar participante'}
                </button>
              </form>
            </div>
          </section>
        )}

        {/* TAB 3: DEVOLUCIONES CON SUPREMACÍA NORMATIVA */}
        {detailTab === 'returns' && (
          <section className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                <strong className="text-slate-900">Regla de Supremacía Normativa:</strong> Ningún
                área puede bloquear un trámite invocando una política interna como si fuera
                prohibición legal. Toda devolución <strong>Obligación Legal</strong> exige citar un
                artículo vigente; toda <strong>Política Interna</strong> queda etiquetada aparte y
                cuantifica las horas extra de fricción interna (+
                <span className="font-mono tabular-nums">{p.internalPolicyExtraHours.toFixed(1)}h</span>
                ).
              </div>

              {detail.returns.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                  Sin devoluciones registradas en este expediente.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                  {detail.returns.map((ret) => (
                    <div key={ret.id} className="p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-semibold">
                          {ret.category === 'LEGAL' && (
                            <span className="inline-flex items-center gap-1.5 text-red-700">
                              <AlertOctagon className="h-3.5 w-3.5" />
                              Obligación Legal · {ret.ruleCitation}
                            </span>
                          )}
                          {ret.category === 'INTERNAL_POLICY' && (
                            <span className="inline-flex items-center gap-1.5 text-amber-700">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Política Interna (No bloqueante legal) · +{ret.extraHoursAdded}h
                            </span>
                          )}
                          {ret.category === 'TECHNICAL_NUMERIC' && (
                            <span className="inline-flex items-center gap-1.5 text-blue-700">
                              <RotateCcw className="h-3.5 w-3.5" />
                              Corrección Técnica / Numérica
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-xs text-slate-500 tabular-nums">
                          {formatShortDate(ret.createdAt)}
                        </span>
                      </div>

                      <p className="mt-2 text-sm font-medium text-slate-900">
                        {ret.fromAreaLabel} → {ret.toAreaLabel} · Campo: {ret.observedField}
                      </p>
                      <p className="mt-1 text-xs text-slate-700">{ret.reason}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        <strong className="text-slate-700">Corrección solicitada:</strong>{' '}
                        {ret.requiredFix}
                      </p>

                      <div className="mt-3 flex items-center justify-between text-xs">
                        <span className="text-slate-500">
                          Registrada por {ret.returnedByName || ret.returnedByEmail}
                        </span>
                        {ret.resolvedAt ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Subsanada ({formatShortDate(ret.resolvedAt)})
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleResolveReturn(ret.id)}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Marcar como subsanada
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
              <h3 className="text-sm font-semibold text-slate-900">Registrar devolución</h3>
              <form onSubmit={(e) => void handleCreateReturn(e)} className="mt-4 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Jerarquía de la observación
                  </label>
                  <select
                    value={retCategory}
                    onChange={(e) =>
                      setRetCategory(
                        e.target.value as 'LEGAL' | 'INTERNAL_POLICY' | 'TECHNICAL_NUMERIC',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="INTERNAL_POLICY">
                      Política Interna / Formato Institucional (Etiquetado, no bloquea legalmente)
                    </option>
                    <option value="LEGAL">
                      Obligación Legal (Exige citar artículo LOSNCP/RGLOSNCP)
                    </option>
                    <option value="TECHNICAL_NUMERIC">
                      Observación Técnica / Error Numérico
                    </option>
                  </select>
                </div>

                {retCategory === 'LEGAL' && (
                  <div>
                    <label className="block text-xs font-medium text-red-700">
                      Regla legal literal obligatoria (LOSNCP / DE 193 / DE 461)
                    </label>
                    <select
                      required
                      value={retRuleId}
                      onChange={(e) => setRetRuleId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-red-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">Selecciona la cita legal obligatoria…</option>
                      {detail.legalRules.map((rule) => (
                        <option key={rule.id} value={rule.id}>
                          {rule.ruleCode} · {rule.citation}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Área que devuelve</label>
                    <select
                      value={retFromArea}
                      onChange={(e) => setRetFromArea(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {ENTITY_AREAS.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Área destino</label>
                    <select
                      value={retToArea}
                      onChange={(e) => setRetToArea(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      {ENTITY_AREAS.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Campo o documento observado
                  </label>
                  <input
                    type="text"
                    required
                    value={retField}
                    onChange={(e) => setRetField(e.target.value)}
                    placeholder="Ej. Membrete ISO / Justificación de CPC Nivel 9"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Sustento de la devolución
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={retReason}
                    onChange={(e) => setRetReason(e.target.value)}
                    placeholder="Explica concretamente el motivo…"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Acción concreta para subsanar
                  </label>
                  <input
                    type="text"
                    required
                    value={retFix}
                    onChange={(e) => setRetFix(e.target.value)}
                    placeholder="Ej. Adjuntar código ISO o corregir CPC"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                {retCategory === 'INTERNAL_POLICY' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Horas hábiles extra estimadas por esta política interna
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="240"
                      value={retExtraHours}
                      onChange={(e) => setRetExtraHours(e.target.value)}
                      className="mt-1 w-32 rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submittingReturn}
                  className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {submittingReturn ? 'Registrando…' : 'Registrar devolución trazable'}
                </button>
              </form>
            </div>
          </section>
        )}

        {/* TAB 4: DOCUMENTOS (.docx) GENERADOS */}
        {detailTab === 'documents' && (
          <section className="space-y-5">
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Generar documento Word (.docx) lleno desde el expediente
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Contrata 360 completa automáticamente todos los campos{' '}
                <code className="font-mono">{'{{variable}}'}</code> preservando tu membrete
                institucional y bloquea cualquier plantilla observada por el Antivirus Normativo.
              </p>

              <div className="mt-4 flex flex-wrap items-end gap-3">
                <div className="min-w-[260px] flex-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Plantilla aprobada (base oficial o institucional)
                  </label>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => setSelectedTemplateId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        [{t.antivirusStatus}] {t.name} {t.isoCode ? `(${t.isoCode})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={generatingDoc || !selectedTemplateId}
                  onClick={() => void handleGenerateDoc()}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <FileText className="h-4 w-4" />
                  {generatingDoc ? 'Generando .docx…' : 'Generar .docx ahora'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Archivo</th>
                    <th className="px-4 py-3">Tipo y Fase</th>
                    <th className="px-4 py-3">Sello de integridad</th>
                    <th className="px-4 py-3">Fecha</th>
                    <th className="px-4 py-3 text-right">Descarga</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {detail.documents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-xs text-slate-500">
                        Aún no has generado documentos en este expediente. Selecciona una plantilla
                        arriba para crear el primer .docx.
                      </td>
                    </tr>
                  ) : (
                    detail.documents.map((doc) => (
                      <tr key={doc.id}>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {doc.fileName}{' '}
                          <span className="font-mono text-xs text-slate-500">v{doc.version}</span>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {doc.docType} · {PHASE_LABELS[doc.phase] || doc.phase}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                          {doc.sha256Hash.slice(0, 16)}…
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                          {formatShortDate(doc.createdAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleDownloadDoc(doc.id, doc.fileName)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Descargar .docx
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* TAB 5: GRAFO BIDIRECCIONAL DE ROLES, NO INJERENCIA (SHA-256) Y SUBROGACIÓN */}
        {detailTab === 'governance' && (
          <RoleGovernancePanel
            processId={p.id}
            onChanged={async () => {
              await loadDetail(p.id);
              await loadList();
            }}
          />
        )}
      </div>
    );
  }

  // ============================================================================
  // VISTA LISTADO DE EXPEDIENTES MULTI-ÁREA
  // ============================================================================
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Expedientes Multi-Área, SoD y Doble Reloj
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Gestiona trámites de principio a fin con segregación de funciones (NCI 401-01), SLAs
            internos desde Área Requirente y supremacía normativa en devoluciones.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          <FolderPlus className="h-4 w-4" />
          {showCreateForm ? 'Cerrar formulario' : 'Abrir nuevo expediente'}
        </button>
      </div>

      {/* KPIs en franja limpia */}
      <div className="grid gap-4 border-y border-slate-200 py-4 sm:grid-cols-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Expedientes activos</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {list.length}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Con alerta de Doble Reloj</p>
          <p
            className={`mt-1 font-mono text-xl font-bold tabular-nums ${
              breachedCount > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {breachedCount}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Horas extra por Política Interna</p>
          <p className="mt-1 font-mono text-xl font-bold text-amber-700 tabular-nums">
            +{totalExtraPolicyHours.toFixed(1)}h
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Sujetos a retención 0,4% (DE 461)</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {retention04Count}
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

      {/* Canje rápido de Código de Proceso para Portal 2 (Mi Puesto Individual) */}
      {data.activeContext.mode === 'INDIVIDUAL_SERVANT' && (
        <form
          onSubmit={(e) => void handleRedeemProcessCode(e)}
          className="flex flex-wrap items-end justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4"
        >
          <div className="min-w-[240px] flex-1">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <KeyRound className="h-3.5 w-3.5 text-slate-600" />
              Vincular expediente con código de acceso por proceso
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              Si tu entidad te delegó un expediente puntual, ingresa el código{' '}
              <span className="font-mono">PRC-XXXX-YYYY</span> para trabajar únicamente en ese proceso.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={redeemCodeInput}
              onChange={(e) => setRedeemCodeInput(e.target.value.toUpperCase())}
              placeholder="PRC-XXXX-YYYY"
              className="w-44 rounded-md border border-slate-300 px-3 py-2 font-mono text-xs uppercase tracking-wide"
            />
            <button
              type="submit"
              disabled={redeemingCode || !redeemCodeInput.trim()}
              className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {redeemingCode ? 'Validando…' : 'Abrir expediente'}
            </button>
          </div>
        </form>
      )}

      {showCreateForm && (
        <form
          onSubmit={(e) => void handleCreateProcess(e)}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Apertura de Expediente Multi-Área
          </h2>

          {/* Identificación obligatoria de Entidad Contratante (RUC 13 dígitos) */}
          {activeEntityOrg ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
              <span className="inline-flex items-center gap-2 font-medium text-slate-900">
                <Building2 className="h-3.5 w-3.5 text-slate-600" />
                {activeEntityOrg.name}
              </span>
              <span className="font-mono text-slate-600 tabular-nums">
                RUC {activeEntityOrg.ruc}
              </span>
            </div>
          ) : (
            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3.5">
              <p className="text-xs font-semibold text-slate-800">
                Entidad Contratante del expediente (requerido para trazabilidad e integración futura)
              </p>
              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    RUC de la entidad (13 dígitos)
                  </label>
                  <div className="mt-1 flex gap-1.5">
                    <input
                      type="text"
                      required
                      pattern="\d{13}"
                      maxLength={13}
                      value={newEntityRuc}
                      onChange={(e) => setNewEntityRuc(e.target.value.replace(/\D/g, ''))}
                      placeholder="1760003410001"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={newEntityRuc.length !== 13 || entityRucLoading}
                      onClick={() => void lookupEntityRuc(newEntityRuc)}
                      title="Verificar RUC en el SRI"
                      className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white px-2.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {entityRucLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Nombre oficial de la entidad
                  </label>
                  <input
                    type="text"
                    value={newEntityName}
                    onChange={(e) => setNewEntityName(e.target.value)}
                    placeholder={
                      entityRucLoading ? 'Consultando SRI…' : 'Se autocompleta con el RUC'
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Alcance del expediente
                  </label>
                  <select
                    value={newWorkScope}
                    onChange={(e) =>
                      setNewWorkScope(
                        e.target.value as 'INSTITUTIONAL_WORK' | 'PERSONAL_DRAFT',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="INSTITUTIONAL_WORK">Gestión institucional oficial</option>
                    <option value="PERSONAL_DRAFT">Borrador / práctica personal</option>
                  </select>
                </div>
              </div>
              {entityRucNote && <p className="text-xs text-slate-600">{entityRucNote}</p>}
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Objeto resumido / Título del proceso
              </label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Ej. Adquisición de equipamiento informático institucional"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Procedimiento LOSNCP vigente (Oct 2025 / DE 461)
              </label>
              <select
                value={newProcedure}
                onChange={(e) => setNewProcedure(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="INFIMA_CUANTIA">Ínfima Cuantía (≤ USD 10.000 sin IVA)</option>
                <option value="CATALOGO_ELECTRONICO">Catálogo Electrónico</option>
                <option value="SUBASTA_INVERSA">Subasta Inversa Electrónica</option>
                <option value="LICITACION">Licitación (No normalizados / Obras)</option>
                <option value="CONCURSO_CONSULTORIA">Concurso Público de Consultoría</option>
                <option value="GIRO_ESPECIFICO_NEGOCIO">Giro Específico de Negocio (GEN)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Descripción técnica del objeto
            </label>
            <textarea
              rows={2}
              required
              value={newObject}
              onChange={(e) => setNewObject(e.target.value)}
              placeholder="Alcance técnico, entregas esperadas y justificación institucional…"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700">CPC Nivel 9</label>
              <input
                type="text"
                required
                value={newCpc}
                onChange={(e) => setNewCpc(e.target.value)}
                placeholder="452300011"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Presupuesto referencial (USD sin IVA)
              </label>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={newBudget}
                onChange={(e) => setNewBudget(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Código SOCE (opcional)
              </label>
              <input
                type="text"
                value={newSoce}
                onChange={(e) => setNewSoce(e.target.value)}
                placeholder="SIE-EP-2026-001"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Justificación de selección del CPC Nivel 9
            </label>
            <input
              type="text"
              value={newCpcJust}
              onChange={(e) => setNewCpcJust(e.target.value)}
              placeholder="Ej. Verificado fuera de Catálogo Electrónico vigente; corresponde al bien normalizado."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={newIsGen}
              onChange={(e) => setNewIsGen(e.target.checked)}
            />
            Tramitar bajo Giro Específico de Negocio (requiere CPC en lista blanca GEN activa)
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {creating ? 'Abriendo expediente…' : 'Crear expediente con Doble Reloj'}
            </button>
          </div>
        </form>
      )}

      {/* Tabla de expedientes */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
            <tr>
              <th className="px-4 py-3">Expediente y Objeto</th>
              <th className="px-4 py-3">Procedimiento / CPC</th>
              <th className="px-4 py-3 text-right">Presupuesto</th>
              <th className="px-4 py-3">Área Actual</th>
              <th className="px-4 py-3">Doble Reloj</th>
              <th className="px-4 py-3 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {loadingList ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                  Cargando expedientes…
                </td>
              </tr>
            ) : list.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">
                  Todavía no existen expedientes en este entorno. Pulsa &ldquo;Abrir nuevo
                  expediente&rdquo; para iniciar un flujo multi-área.
                </td>
              </tr>
            ) : (
              list.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900">{item.title}</p>
                    <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                      {item.code}
                      {item.soceCode ? ` · ${item.soceCode}` : ''}
                      {item.entityRuc ? ` · RUC ${item.entityRuc}` : ''} ·{' '}
                      <Users className="inline h-3 w-3" /> {item.participantCount} ·{' '}
                      {item.documentCount} docs
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">
                    <p className="font-medium text-slate-900">{item.procedureLabel}</p>
                    <p className="font-mono text-slate-500 tabular-nums">CPC {item.cpcCode}</p>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    USD {item.budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                    {item.requiresSercop04Retention && (
                      <span className="block font-sans text-[11px] font-normal text-amber-700">
                        Ret. 0,4% DE 461
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <p className="font-medium text-slate-900">{item.currentAreaLabel}</p>
                    <p className="text-slate-500">
                      {PHASE_LABELS[item.currentPhase] || item.currentPhase}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    {renderClockStatus(item.dualClock.overallStatus)}
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                      {item.dualClock.progressPct}% · Política +{item.internalPolicyExtraHours}h
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProcessId(item.id);
                        setDetailTab('workflow');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 hover:bg-slate-100"
                    >
                      Gestionar
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}