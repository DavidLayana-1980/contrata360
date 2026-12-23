import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  Calculator,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  FilePlus2,
  FileSearch,
  FileText,
  FolderArchive,
  Gavel,
  History,
  Link2,
  Lock,
  Plus,
  Save,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import { NormativeHintPopover } from './NormativeHintPopover.tsx';
import type { CalculatorTabId } from './ServantCalculatorsPanel.tsx';
import {
  DOC_TYPES,
  PHASE_LABELS,
  type ProcessCalculatorSnapshotRecord,
  type ProcessDetailResponse,
  type ProcessJustifiedExceptionRecord,
  type ProcessListItem,
  type ProcessSourceOfTruth,
} from '../types/processes.ts';
import { INDIVIDUAL_ROLES, type WorkspaceBootstrap } from '../types/workspace.ts';

export type ExpedienteTabId =
  | 'PREPARATORIA'
  | 'PRECONTRACTUAL'
  | 'CONTRACTUAL'
  | 'CIERRE'
  | 'CRONOGRAMA'
  | 'AUDITORIA';

interface ServantExpedientesPanelProps {
  data: WorkspaceBootstrap;
  initialProcessId?: number | null;
  initialTab?: ExpedienteTabId | null;
  initialModal?: 'CREATE' | 'LINK_CODE' | null;
  onClearInitialIntent?: () => void;
  onOpenCalculator: (calcId: CalculatorTabId, processId: number) => void;
}

interface ServantDocItem {
  id: number;
  phase: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION';
  docType: string;
  fileName: string;
  sha256Hash: string;
  version: number;
  lifecycleState: 'DRAFT' | 'FINALIZED' | 'SIGNED';
  templateVersionUsed: number;
  sourceOfTruthVersionAtGen: number;
  isOutdatedAgainstTruth: boolean;
  watermarkApplied: boolean;
  hasElectronicSignature: boolean;
  firmaEcReportJson?: {
    status?: string;
    signatureDetected?: boolean;
    ecuadorCaDetected?: string | null;
    summary?: string;
  } | null;
  createdAt: string;
}

interface AuditObservationItem {
  id: number;
  documentId: number | null;
  documentRefLabel: string;
  fieldRef: string;
  severity: 'INFO' | 'FORMAL_WARNING' | 'CGE_MATERIAL_RISK';
  status: 'OPEN' | 'RESOLVED_IN_PHASE' | 'ACCEPTED_EXCEPTION';
  title: string;
  detail: string;
  authorityJustification: string | null;
  selfControlAlertNci401: boolean;
  createdByName: string;
  createdByRole: string;
  createdAt: string;
  resolvedAt: string | null;
}

interface ProcessOverviewPayload {
  process: {
    id: number;
    code: string;
    soceCode: string | null;
    title: string;
    objectDescription: string;
    procedureType: string;
    procedureLabel: string;
    cpcCode: string;
    cpcJustification: string;
    budgetUsd: number;
    fiscalYear: number;
    currentPhase: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION';
    currentAreaCode: string;
    currentAreaLabel: string;
    awardedSupplierRuc: string | null;
    awardedSupplierName: string | null;
    entityName: string | null;
    entityRuc: string | null;
    requiresSercop04Retention: boolean;
    status: string;
    sourceOfTruth: ProcessSourceOfTruth;
    frozenTemplateVersionMap: Record<
      string,
      { templateId: number; templateVersion: number; frozenAt: string }
    >;
    createdAt: string;
    updatedAt: string;
  };
  roleContext: {
    activeRoleCode: string;
    activeRoleLabel: string;
    allAssignedRoles: string[];
    isReadOnlyAuditMode: boolean;
    selfControlAlertNci401: boolean;
    selfControlReason: string | null;
  };
  integrity: {
    semaphore: 'GREEN' | 'AMBER' | 'RED';
    completenessChecklist: Array<{
      docType: string;
      label: string;
      phase: string;
      present: boolean;
      signed: boolean;
    }>;
    discrepancies: Array<{
      code: string;
      severity: 'INFO' | 'FORMAL_WARNING' | 'CGE_MATERIAL_RISK';
      title: string;
      detail: string;
      fieldRef: string;
    }>;
    observations: AuditObservationItem[];
    summary: {
      totalDocuments: number;
      signedDocuments: number;
      outdatedDocuments: number;
      missingMandatoryDocs: number;
      discrepanciesCount: number;
      materialRiskCount: number;
      openObservationsCount: number;
    };
  };
  documents: ServantDocItem[];
  forensicTrail: Array<{
    expediente_id: string;
    documento_id: string | null;
    version: string | null;
    actor_id: string;
    rol_en_expediente: string;
    accion: string;
    detalle: string;
    timestamp: string;
    hash_referencia_archivo: string | null;
  }>;
}

interface IngestSuggestions {
  fileName: string;
  extractedCharCount: number;
  preview: string;
  suggestions: {
    budgetPartida: string | null;
    budgetCertNumber: string | null;
    cpcCode: string | null;
    detectedRuc: string | null;
    budgetUsd: number | null;
    executionDays: number | null;
    executionDayType: 'HABILES' | 'CALENDARIO';
  };
}

interface TemplateOption {
  id: number;
  docType: string;
  name: string;
  templateVersion: number;
}

const PROCEDURE_CREATE_OPTIONS = [
  { value: 'INFIMA_CUANTIA', label: 'Ínfima Cuantía' },
  { value: 'CATALOGO_ELECTRONICO', label: 'Catálogo Electrónico' },
  { value: 'SUBASTA_INVERSA_ELECTRONICA', label: 'Subasta Inversa Electrónica (SIE)' },
  { value: 'MENOR_CUANTIA', label: 'Menor Cuantía' },
  { value: 'COTIZACION', label: 'Cotización' },
  { value: 'LICITACION', label: 'Licitación' },
  { value: 'CONSULTORIA_CONTRATACION_DIRECTA', label: 'Consultoría — Contratación Directa' },
  { value: 'CONSULTORIA_LISTA_CORTA', label: 'Consultoría — Lista Corta' },
  { value: 'CONSULTORIA_CONCURSO_PUBLICO', label: 'Consultoría — Concurso Público' },
  { value: 'REGIMEN_ESPECIAL', label: 'Régimen Especial' },
  { value: 'EMERGENCIA', label: 'Situación de Emergencia' },
];

const SERCOP_FOLDERS: Array<{
  phase: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION';
  folderName: string;
  title: string;
}> = [
  { phase: 'PREPARATORIA', folderName: '01_Preparatoria', title: 'Fase Preparatoria' },
  { phase: 'PRECONTRACTUAL', folderName: '02_Precontractual', title: 'Fase Precontractual' },
  { phase: 'CONTRACTUAL', folderName: '03_Contractual', title: 'Fase Contractual / Ejecución' },
  { phase: 'CIERRE_EVALUACION', folderName: '04_Cierre_y_Archivo', title: 'Cierre y Archivo CGE' },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

function triggerBase64Download(base64: string, fileName: string, mime: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ServantExpedientesPanel({
  data,
  initialProcessId,
  initialTab,
  initialModal,
  onClearInitialIntent,
  onOpenCalculator,
}: ServantExpedientesPanelProps) {
  const [processes, setProcesses] = useState<ProcessListItem[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(initialProcessId ?? null);
  const [activeTab, setActiveTab] = useState<ExpedienteTabId>(initialTab ?? 'PREPARATORIA');
  const [activeRoleOverride, setActiveRoleOverride] = useState<string>('');

  const [overview, setOverview] = useState<ProcessOverviewPayload | null>(null);
  const [scheduleDetail, setScheduleDetail] = useState<ProcessDetailResponse | null>(null);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(false);

  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savingTruth, setSavingTruth] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);

  // Modales: Nuevo expediente / Vincular código
  const [showCreateModal, setShowCreateModal] = useState(initialModal === 'CREATE');
  const [showLinkModal, setShowLinkModal] = useState(initialModal === 'LINK_CODE');

  // Formulario Nuevo Expediente
  const profile = data.user.institutionProfile ?? {};
  const [newTitle, setNewTitle] = useState('');
  const [newObject, setNewObject] = useState('');
  const [newProcedure, setNewProcedure] = useState('SUBASTA_INVERSA_ELECTRONICA');
  const [newCpc, setNewCpc] = useState('');
  const [newBudget, setNewBudget] = useState('');
  const [newSoceCode, setNewSoceCode] = useState('');
  const [creatingProcess, setCreatingProcess] = useState(false);

  // Formulario Vincular Código
  const [accessCode, setAccessCode] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);

  // Fuente Única de Verdad (editable)
  const [truthForm, setTruthForm] = useState({
    title: '',
    objectDescription: '',
    soceCode: '',
    cpcCode: '',
    cpcJustification: '',
    budgetUsd: '',
    currentPhase: 'PREPARATORIA' as
      | 'PREPARATORIA'
      | 'PRECONTRACTUAL'
      | 'CONTRACTUAL'
      | 'CIERRE_EVALUACION',
    budgetPartida: '',
    budgetCertNumber: '',
    budgetCertAmountUsd: '',
    executionDays: '',
    executionDayType: 'CALENDARIO' as 'HABILES' | 'CALENDARIO',
    advancePercent: '',
    contractAmountUsd: '',
    awardedSupplierName: '',
    awardedSupplierRuc: '',
    requiringAreaLead: '',
    contractAdministrator: '',
    receptionRequestedAt: '',
    receptionLimitDays: '10',
    noInhabilidadesDeclared: false,
    conflictOfInterestCleared: false,
    entityName: '',
    entityRuc: '',
  });

  // Ingesta Inteligente (unpdf)
  const [ingesting, setIngesting] = useState(false);
  const [ingestResult, setIngestResult] = useState<IngestSuggestions | null>(null);

  // Generación rápida de borrador .docx
  const [draftDocType, setDraftDocType] = useState('INFORME_NECESIDAD');
  const [draftTemplateId, setDraftTemplateId] = useState<string>('');
  const [draftLifecycle, setDraftLifecycle] = useState<'DRAFT' | 'FINALIZED'>('DRAFT');
  const [generatingDraft, setGeneratingDraft] = useState(false);

  // Carga directa de archivo soporte (con FirmaEC)
  const [uploadDocType, setUploadDocType] = useState('ACTA_RECEPCION');
  const [uploadPhase, setUploadPhase] = useState<
    'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION'
  >('CONTRACTUAL');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Excepción justificada
  const [excStepLabel, setExcStepLabel] = useState('');
  const [excLegalBasis, setExcLegalBasis] = useState('');
  const [excReason, setExcReason] = useState('');
  const [excEvidenceRef, setExcEvidenceRef] = useState('');
  const [savingException, setSavingException] = useState(false);

  // Nueva Observación de Control Interno / Auditoría
  const [obsTitle, setObsTitle] = useState('');
  const [obsDocRef, setObsDocRef] = useState('Expediente general');
  const [obsFieldRef, setObsFieldRef] = useState('');
  const [obsSeverity, setObsSeverity] = useState<'INFO' | 'FORMAL_WARNING' | 'CGE_MATERIAL_RISK'>(
    'FORMAL_WARNING',
  );
  const [obsDetail, setObsDetail] = useState('');
  const [savingObs, setSavingObs] = useState(false);
  const [resolvingObsId, setResolvingObsId] = useState<number | null>(null);
  const [resolutionJustification, setResolutionJustification] = useState('');

  useEffect(() => {
    if (initialProcessId) setSelectedId(initialProcessId);
    if (initialTab) setActiveTab(initialTab);
    if (initialModal === 'CREATE') setShowCreateModal(true);
    if (initialModal === 'LINK_CODE') setShowLinkModal(true);
    if (initialProcessId || initialTab || initialModal) {
      onClearInitialIntent?.();
    }
  }, [initialProcessId, initialTab, initialModal, onClearInitialIntent]);

  const loadProcessList = useCallback(async () => {
    setLoadingList(true);
    try {
      const [procRes, tplRes] = await Promise.all([
        authFetch('/api/processes?mode=INDIVIDUAL_SERVANT'),
        authFetch('/api/servant/templates'),
      ]);
      const procJson = (await procRes.json()) as { processes?: ProcessListItem[]; error?: string };
      if (!procRes.ok) {
        throw new Error(procJson.error || 'No se pudieron cargar tus expedientes.');
      }
      const list = procJson.processes ?? [];
      setProcesses(list);
      setSelectedId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0]?.id ?? null;
      });

      if (tplRes.ok) {
        const tplJson = (await tplRes.json()) as { templates?: TemplateOption[] };
        setTemplates(tplJson.templates ?? []);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error cargando expedientes.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadProcessList();
  }, [loadProcessList]);

  const loadSelectedOverview = useCallback(
    async (procId: number, roleCode?: string) => {
      setLoadingOverview(true);
      setErrorMessage(null);
      try {
        const qs = roleCode ? `?role=${encodeURIComponent(roleCode)}` : '';
        const [ovRes, detRes] = await Promise.all([
          authFetch(`/api/servant/processes/${procId}/overview${qs}`),
          authFetch(`/api/processes/${procId}`),
        ]);
        const ovJson = (await ovRes.json()) as ProcessOverviewPayload & { error?: string };
        if (!ovRes.ok) {
          throw new Error(ovJson.error || 'No se pudo cargar el detalle del expediente.');
        }
        setOverview(ovJson);
        setActiveRoleOverride(ovJson.roleContext.activeRoleCode);

        const p = ovJson.process;
        const t = p.sourceOfTruth ?? {};
        setTruthForm({
          title: p.title || '',
          objectDescription: p.objectDescription || '',
          soceCode: p.soceCode || '',
          cpcCode: p.cpcCode || '',
          cpcJustification: p.cpcJustification || '',
          budgetUsd: String(p.budgetUsd ?? ''),
          currentPhase: p.currentPhase,
          budgetPartida: t.budgetPartida || '',
          budgetCertNumber: t.budgetCertNumber || '',
          budgetCertAmountUsd:
            t.budgetCertAmountUsd !== undefined && t.budgetCertAmountUsd !== null
              ? String(t.budgetCertAmountUsd)
              : '',
          executionDays:
            t.executionDays !== undefined && t.executionDays !== null
              ? String(t.executionDays)
              : '',
          executionDayType: t.executionDayType === 'HABILES' ? 'HABILES' : 'CALENDARIO',
          advancePercent:
            t.advancePct !== undefined && t.advancePct !== null ? String(t.advancePct) : '',
          contractAmountUsd:
            t.contractAmountUsd !== undefined && t.contractAmountUsd !== null
              ? String(t.contractAmountUsd)
              : '',
          awardedSupplierName: p.awardedSupplierName || '',
          awardedSupplierRuc: p.awardedSupplierRuc || '',
          requiringAreaLead: t.requestingUnitLead || data.user.fullName || '',
          contractAdministrator: t.contractAdminName || '',
          receptionRequestedAt: t.receptionRequestedAt ? t.receptionRequestedAt.slice(0, 10) : '',
          receptionLimitDays: String(t.receptionDeadlineDays ?? 10),
          noInhabilidadesDeclared: t.customMetadata?.noInhabilidadesDeclared === 'true',
          conflictOfInterestCleared: Boolean(t.conflictOfInterestDeclaredAt),
          entityName: p.entityName || profile.entityName || '',
          entityRuc: p.entityRuc || profile.entityRuc || '',
        });

        if (detRes.ok) {
          const detJson = (await detRes.json()) as ProcessDetailResponse;
          setScheduleDetail(detJson);
        } else {
          setScheduleDetail(null);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Error cargando el expediente.');
      } finally {
        setLoadingOverview(false);
      }
    },
    [data.user.fullName, profile.entityName, profile.entityRuc],
  );

  useEffect(() => {
    if (selectedId) {
      void loadSelectedOverview(selectedId);
    } else {
      setOverview(null);
      setScheduleDetail(null);
    }
  }, [selectedId, loadSelectedOverview]);

  const isReadOnly = Boolean(overview?.roleContext.isReadOnlyAuditMode);

  const handleRoleSwitch = (nextRole: string) => {
    setActiveRoleOverride(nextRole);
    if (selectedId) {
      void loadSelectedOverview(selectedId, nextRole);
    }
  };

  const handleCreateProcess = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingProcess(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const budgetNum = Number(newBudget);
      if (!Number.isFinite(budgetNum) || budgetNum <= 0) {
        throw new Error('Ingresa un presupuesto referencial mayor a 0.');
      }
      const res = await authFetch('/api/processes', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: null,
          entityRuc:
            profile.entityRuc && /^\d{13}$/.test(profile.entityRuc) ? profile.entityRuc : null,
          entityName: profile.entityName || null,
          workScope: 'INSTITUTIONAL_WORK',
          title: newTitle.trim(),
          objectDescription: newObject.trim(),
          soceCode: newSoceCode.trim() || null,
          procedureType: newProcedure,
          cpcCode: newCpc.trim(),
          cpcJustification: 'CPC clasificado desde Mi Puesto según objeto de contratación.',
          budgetUsd: budgetNum,
          fiscalYear: profile.pieFiscalYear || new Date().getFullYear(),
          isGenProcess: false,
        }),
      });
      const json = (await res.json()) as { process?: { id: number }; error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo abrir el expediente.');
      }
      setShowCreateModal(false);
      setNewTitle('');
      setNewObject('');
      setNewCpc('');
      setNewBudget('');
      setNewSoceCode('');
      await loadProcessList();
      if (json.process?.id) {
        setSelectedId(json.process.id);
        setActiveTab('PREPARATORIA');
      }
      setStatusMessage('Expediente creado correctamente y listo para trabajar en fase Preparatoria.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error abriendo el expediente.');
    } finally {
      setCreatingProcess(false);
    }
  };

  const handleRedeemCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!accessCode.trim()) return;
    setRedeemingCode(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await authFetch('/api/auth/redeem-process-code', {
        method: 'POST',
        body: JSON.stringify({ accessCode: accessCode.trim() }),
      });
      const json = (await res.json()) as {
        processId?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'El código de acceso no es válido o expiró.');
      }
      setShowLinkModal(false);
      setAccessCode('');
      await loadProcessList();
      if (json.processId) {
        setSelectedId(json.processId);
      }
      setStatusMessage(json.message || 'Expediente vinculado a tu cartera correctamente.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'No se pudo vincular el código.');
    } finally {
      setRedeemingCode(false);
    }
  };

  const handleSaveTruth = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!selectedId || isReadOnly) return;
    setSavingTruth(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await authFetch(`/api/servant/processes/${selectedId}/source-of-truth`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: truthForm.title.trim(),
          objectDescription: truthForm.objectDescription.trim(),
          soceCode: truthForm.soceCode.trim() || null,
          cpcCode: truthForm.cpcCode.trim() || undefined,
          cpcJustification: truthForm.cpcJustification.trim(),
          budgetUsd: truthForm.budgetUsd ? Number(truthForm.budgetUsd) : undefined,
          currentPhase: truthForm.currentPhase,
          awardedSupplierName: truthForm.awardedSupplierName.trim() || null,
          awardedSupplierRuc: truthForm.awardedSupplierRuc.trim() || null,
          entityName: truthForm.entityName.trim() || null,
          entityRuc: truthForm.entityRuc.trim() || null,
          activeRoleCode: activeRoleOverride || undefined,
          sourceOfTruth: {
            budgetPartida: truthForm.budgetPartida.trim() || undefined,
            budgetCertNumber: truthForm.budgetCertNumber.trim() || undefined,
            budgetCertAmountUsd: truthForm.budgetCertAmountUsd
              ? Number(truthForm.budgetCertAmountUsd)
              : undefined,
            executionDays: truthForm.executionDays ? Number(truthForm.executionDays) : undefined,
            executionDayType: truthForm.executionDayType,
            advancePct: truthForm.advancePercent ? Number(truthForm.advancePercent) : undefined,
            contractAmountUsd: truthForm.contractAmountUsd
              ? Number(truthForm.contractAmountUsd)
              : undefined,
            requestingUnitLead: truthForm.requiringAreaLead.trim() || undefined,
            contractAdminName: truthForm.contractAdministrator.trim() || undefined,
            receptionRequestedAt: truthForm.receptionRequestedAt
              ? new Date(`${truthForm.receptionRequestedAt}T00:00:00.000Z`).toISOString()
              : undefined,
            receptionDeadlineDays: truthForm.receptionLimitDays
              ? Number(truthForm.receptionLimitDays)
              : 10,
            conflictOfInterestDeclaredAt: truthForm.conflictOfInterestCleared
              ? overview?.process.sourceOfTruth.conflictOfInterestDeclaredAt ||
                new Date().toISOString()
              : null,
            conflictOfInterestDeclaredBy: truthForm.conflictOfInterestCleared
              ? data.user.fullName || data.user.email
              : null,
            customMetadata: {
              ...(overview?.process.sourceOfTruth.customMetadata ?? {}),
              noInhabilidadesDeclared: truthForm.noInhabilidadesDeclared ? 'true' : 'false',
            },
          },
        }),
      });
      const json = (await res.json()) as {
        outdatedMarkedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudieron guardar los datos del expediente.');
      }
      await loadSelectedOverview(selectedId, activeRoleOverride);
      await loadProcessList();
      setStatusMessage(
        json.outdatedMarkedCount && json.outdatedMarkedCount > 0
          ? `Fuente Única de Verdad actualizada. Se preservaron ${json.outdatedMarkedCount} documento(s) previo(s) marcados como «Desactualizado frente a nueva versión del expediente».`
          : 'Fuente Única de Verdad actualizada y registrada en bitácora forense.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error guardando datos del expediente.');
    } finally {
      setSavingTruth(false);
    }
  };

  const handleIngestSupportFile = async (file: File | null) => {
    if (!file || !selectedId) return;
    setIngesting(true);
    setErrorMessage(null);
    setIngestResult(null);
    try {
      const base64 = await fileToBase64(file);
      const res = await authFetch(`/api/servant/processes/${selectedId}/ingest-support`, {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, fileBase64: base64 }),
      });
      const json = (await res.json()) as IngestSuggestions & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo leer el archivo soporte.');
      }
      setIngestResult(json);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error en ingesta inteligente.');
    } finally {
      setIngesting(false);
    }
  };

  const applyIngestSuggestions = () => {
    if (!ingestResult) return;
    const s = ingestResult.suggestions;
    setTruthForm((prev) => ({
      ...prev,
      budgetPartida: s.budgetPartida ?? prev.budgetPartida,
      budgetCertNumber: s.budgetCertNumber ?? prev.budgetCertNumber,
      cpcCode: s.cpcCode ?? prev.cpcCode,
      budgetUsd: s.budgetUsd ? String(s.budgetUsd) : prev.budgetUsd,
      executionDays: s.executionDays ? String(s.executionDays) : prev.executionDays,
      executionDayType: s.executionDayType ?? prev.executionDayType,
    }));
    setStatusMessage(
      'Sugerencias aplicadas al formulario. Revisa los valores y pulsa «Guardar Fuente Única de Verdad».',
    );
  };

  const handleGenerateDraft = async (
    phase: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL' | 'CIERRE_EVALUACION',
    docTypeOverride?: string,
  ) => {
    if (!selectedId || isReadOnly) return;
    setGeneratingDraft(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const effectiveDocType = docTypeOverride || draftDocType;
      const res = await authFetch(`/api/servant/processes/${selectedId}/documents/generate-draft`, {
        method: 'POST',
        body: JSON.stringify({
          templateId: draftTemplateId ? Number(draftTemplateId) : null,
          phase,
          docType: effectiveDocType,
          lifecycleState: draftLifecycle,
          activeRoleCode: activeRoleOverride || undefined,
        }),
      });
      const json = (await res.json()) as {
        document?: ServantDocItem;
        downloadBase64?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo generar el documento .docx.');
      }
      if (json.downloadBase64 && json.document) {
        triggerBase64Download(
          json.downloadBase64,
          json.document.fileName,
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
      }
      await loadSelectedOverview(selectedId, activeRoleOverride);
      setStatusMessage(
        draftLifecycle === 'DRAFT'
          ? `Borrador ${json.document?.fileName} generado con marca de agua no vinculante y guardado en el expediente.`
          : `Documento final ${json.document?.fileName} emitido y congelado en el expediente.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error generando documento.');
    } finally {
      setGeneratingDraft(false);
    }
  };

  const handleUploadDocument = async (file: File | null) => {
    if (!file || !selectedId || isReadOnly) return;
    setUploadingDoc(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const base64 = await fileToBase64(file);
      const res = await authFetch(`/api/servant/processes/${selectedId}/documents/upload`, {
        method: 'POST',
        body: JSON.stringify({
          phase: uploadPhase,
          docType: uploadDocType,
          fileName: file.name,
          fileBase64: base64,
          lifecycleState: 'FINALIZED',
          activeRoleCode: activeRoleOverride || undefined,
        }),
      });
      const json = (await res.json()) as {
        document?: ServantDocItem;
        firmaEcItem?: { status?: string; signatureDetected?: boolean; ecuadorCaDetected?: string | null };
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo cargar el archivo al expediente.');
      }
      await loadSelectedOverview(selectedId, activeRoleOverride);
      setStatusMessage(
        json.firmaEcItem?.signatureDetected
          ? `Documento ${json.document?.fileName} cargado con FirmaEC detectada (${json.firmaEcItem.ecuadorCaDetected || 'PKI Ecuador'}).`
          : `Documento ${json.document?.fileName} archivado con hash SHA-256 en el expediente.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error subiendo documento.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleChangeDocLifecycle = async (
    docId: number,
    lifecycleState: 'DRAFT' | 'FINALIZED' | 'SIGNED',
  ) => {
    if (!selectedId || isReadOnly) return;
    setErrorMessage(null);
    try {
      const res = await authFetch(
        `/api/servant/processes/${selectedId}/documents/${docId}/lifecycle`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            lifecycleState,
            activeRoleCode: activeRoleOverride || undefined,
          }),
        },
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo cambiar el estado documental.');
      }
      await loadSelectedOverview(selectedId, activeRoleOverride);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error actualizando estado documental.');
    }
  };

  const handleSaveException = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedId || isReadOnly) return;
    setSavingException(true);
    setErrorMessage(null);
    try {
      const res = await authFetch(`/api/servant/processes/${selectedId}/justified-exceptions`, {
        method: 'POST',
        body: JSON.stringify({
          phase: overview?.process.currentPhase ?? 'PREPARATORIA',
          stepCode: excStepLabel.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 48) || 'PASO',
          stepLabel: excStepLabel.trim(),
          legalBasis: excLegalBasis.trim(),
          reason: excReason.trim(),
          evidenceRef: excEvidenceRef.trim() || undefined,
          activeRoleCode: activeRoleOverride || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo registrar la excepción justificada.');
      }
      setExcStepLabel('');
      setExcLegalBasis('');
      setExcReason('');
      setExcEvidenceRef('');
      await loadSelectedOverview(selectedId, activeRoleOverride);
      setStatusMessage('Excepción justificada registrada en el expediente y en la bitácora forense.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error guardando excepción.');
    } finally {
      setSavingException(false);
    }
  };

  const handleCreateObservation = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setSavingObs(true);
    setErrorMessage(null);
    try {
      const res = await authFetch(`/api/servant/processes/${selectedId}/audit-observations`, {
        method: 'POST',
        body: JSON.stringify({
          documentRefLabel: obsDocRef.trim() || 'Expediente general',
          fieldRef: obsFieldRef.trim(),
          severity: obsSeverity,
          title: obsTitle.trim(),
          detail: obsDetail.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo registrar la observación.');
      }
      setObsTitle('');
      setObsDetail('');
      setObsFieldRef('');
      await loadSelectedOverview(selectedId, activeRoleOverride);
      setStatusMessage('Observación de Control Interno registrada en bitácora forense.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error registrando observación.');
    } finally {
      setSavingObs(false);
    }
  };

  const handleUpdateObservationStatus = async (
    obsId: number,
    status: 'RESOLVED_IN_PHASE' | 'ACCEPTED_EXCEPTION',
  ) => {
    if (!selectedId) return;
    setErrorMessage(null);
    try {
      const res = await authFetch(
        `/api/servant/processes/${selectedId}/audit-observations/${obsId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status,
            authorityJustification: resolutionJustification.trim() || undefined,
          }),
        },
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo actualizar la observación.');
      }
      setResolvingObsId(null);
      setResolutionJustification('');
      await loadSelectedOverview(selectedId, activeRoleOverride);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error actualizando observación.');
    }
  };

  const handleExportZip = async (phase?: string) => {
    if (!selectedId) return;
    setExportingZip(true);
    setErrorMessage(null);
    try {
      const qs = phase ? `?phase=${encodeURIComponent(phase)}` : '';
      const res = await authFetch(`/api/servant/processes/${selectedId}/export-zip${qs}`);
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'No se pudo empaquetar el expediente ZIP.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      const code = overview?.process.code || `EXP-${selectedId}`;
      anchor.download = `${code}_${phase || 'CGE_SERCOP_COMPLETO'}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatusMessage(
        phase
          ? `Paquete ZIP de fase ${phase} descargado con índice de integridad.`
          : 'Expediente completo listo para CGE / SERCOP (.zip) descargado con manifiesto e índice foliado.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Error exportando ZIP.');
    } finally {
      setExportingZip(false);
    }
  };

  // Cálculo en vivo de Recepción Presunta Art. 81 LOSNCP
  const art81Timer = useMemo(() => {
    if (!truthForm.receptionRequestedAt) return null;
    const reqDate = new Date(`${truthForm.receptionRequestedAt}T00:00:00.000Z`);
    if (Number.isNaN(reqDate.getTime())) return null;
    const limitDays = Math.max(1, Number(truthForm.receptionLimitDays) || 10);
    const deadline = new Date(reqDate.getTime() + limitDays * 86_400_000);
    const elapsedDays = Math.floor((Date.now() - reqDate.getTime()) / 86_400_000);
    const remainingDays = limitDays - elapsedDays;
    return {
      deadlineIso: deadline.toISOString().slice(0, 10),
      remainingDays,
      limitDays,
    };
  }, [truthForm.receptionRequestedAt, truthForm.receptionLimitDays]);

  const docsByPhase = useMemo(() => {
    const map = new Map<string, ServantDocItem[]>();
    for (const folder of SERCOP_FOLDERS) map.set(folder.phase, []);
    for (const doc of overview?.documents ?? []) {
      const arr = map.get(doc.phase) ?? [];
      arr.push(doc);
      map.set(doc.phase, arr);
    }
    return map;
  }, [overview?.documents]);

  const exceptions: ProcessJustifiedExceptionRecord[] =
    overview?.process.sourceOfTruth?.justifiedExceptions ?? [];
  const calcSnapshots: ProcessCalculatorSnapshotRecord[] = Object.values(
    overview?.process.sourceOfTruth?.calculatorSnapshots ?? {},
  );

  return (
    <div className="space-y-6">
      {/* Encabezado y barra de cartera */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ec-blue-950">Expedientes</h1>
          <p className="mt-1 text-sm text-slate-600">
            Carpeta única por proceso con Fuente Única de Verdad, trazabilidad forense y descarga lista para SERCOP / CGE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowLinkModal(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-ec-border bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Link2 className="h-3.5 w-3.5 text-slate-500" />
            <span>+ Vincular código</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>+ Abrir nuevo expediente</span>
          </button>
        </div>
      </div>

      {/* Selector rápido de expediente */}
      <div className="rounded-lg border border-ec-border bg-white p-4">
        {loadingList ? (
          <div className="h-10 w-full animate-pulse rounded bg-slate-100" />
        ) : processes.length === 0 ? (
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <p className="text-sm font-semibold text-ec-blue-950">
                Aún no tienes expedientes en tu cartera
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                Abre tu primer expediente individual o vincula un código entregado por tu entidad.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Abrir primer expediente</span>
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
              <label
                htmlFor="servant-expediente-selector"
                className="text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                Expediente activo:
              </label>
              <select
                id="servant-expediente-selector"
                value={selectedId ?? ''}
                onChange={(e) => setSelectedId(Number(e.target.value))}
                className="min-h-[40px] w-full max-w-xl rounded-md border border-ec-border bg-white px-3 py-2 text-sm font-medium text-ec-blue-950 focus:border-ec-blue-700 focus:outline-none"
              >
                {processes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.title} ({PHASE_LABELS[p.currentPhase] || p.currentPhase})
                  </option>
                ))}
              </select>
            </div>

            {overview && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="contextual-role-selector"
                    className="text-xs font-medium text-slate-600 whitespace-nowrap"
                  >
                    Mi rol aquí:
                  </label>
                  <select
                    id="contextual-role-selector"
                    value={activeRoleOverride}
                    onChange={(e) => handleRoleSwitch(e.target.value)}
                    className="min-h-[38px] rounded-md border border-ec-border bg-ec-canvas px-2.5 py-1.5 text-xs font-semibold text-ec-blue-950 focus:border-ec-blue-700 focus:outline-none"
                  >
                    {INDIVIDUAL_ROLES.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={() => void handleExportZip()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-ec-blue-900 bg-ec-blue-50 px-3 py-1.5 text-xs font-semibold text-ec-blue-950 hover:bg-ec-blue-100 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <FolderArchive className="h-3.5 w-3.5" />
                  <span>{exportingZip ? 'Empaquetando…' : 'Exportar ZIP CGE / SERCOP'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {statusMessage && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <span>{statusMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-700 hover:text-emerald-950"
            aria-label="Cerrar aviso"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-ec-red-200 bg-ec-red-50 px-4 py-3 text-sm text-ec-red-800">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ec-red-700" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-ec-red-700 hover:text-ec-red-950"
            aria-label="Cerrar error"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Cuerpo del expediente activo */}
      {loadingOverview && !overview ? (
        <div className="space-y-4">
          <div className="h-24 animate-pulse rounded-lg bg-slate-200" />
          <div className="h-64 animate-pulse rounded-lg bg-slate-200" />
        </div>
      ) : overview ? (
        <div className="space-y-5">
          {/* Alerta NCI 401-01 Autocontrol y/o banner Solo Lectura */}
          {overview.roleContext.isReadOnlyAuditMode && (
            <div className="rounded-lg border border-ec-blue-200 bg-ec-blue-50 px-4 py-3 text-sm text-ec-blue-950">
              <div className="flex items-start gap-2.5">
                <Eye className="mt-0.5 h-4 w-4 shrink-0 text-ec-blue-800" />
                <div>
                  <p className="font-semibold">
                    Modo Control Interno / Auditoría (Solo lectura estricta)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-700">
                    Puedes revisar el expediente completo, verificar discrepancias, registrar observaciones y descargar el paquete CGE. La edición de datos y generación/carga de documentos está bloqueada para preservar la independencia de control.
                  </p>
                </div>
              </div>
            </div>
          )}

          {overview.roleContext.selfControlAlertNci401 && overview.roleContext.selfControlReason && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <p className="font-semibold">Alerta de Autocontrol — NCI 401-01 (CGE)</p>
                  <p className="mt-0.5 text-xs text-amber-900">
                    {overview.roleContext.selfControlReason}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Resumen superior del expediente */}
          <div className="rounded-lg border border-ec-border bg-white p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span className="font-mono font-semibold text-ec-blue-950">
                    {overview.process.code}
                  </span>
                  {overview.process.soceCode && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono">SOCE: {overview.process.soceCode}</span>
                    </>
                  )}
                  <span className="text-slate-300">·</span>
                  <span>{overview.process.procedureLabel}</span>
                  <span className="text-slate-300">·</span>
                  <span className="font-mono">CPC {overview.process.cpcCode}</span>
                </div>
                <h2 className="mt-1.5 text-lg font-bold text-ec-blue-950">
                  {overview.process.title}
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Versión Fuente Única de Verdad:{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    v{overview.process.sourceOfTruth.versionNumber ?? 1}
                  </span>{' '}
                  · Presupuesto referencial:{' '}
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    USD {overview.process.budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                  </span>
                  {overview.process.requiresSercop04Retention && (
                    <span className="ml-2 font-medium text-ec-blue-800">
                      · Aplica retención 0,4% DE 461
                    </span>
                  )}
                </p>
              </div>

              {/* Semáforo de integridad procesal */}
              <div className="flex items-center gap-4 border-t border-slate-100 pt-3 lg:border-t-0 lg:pt-0 shrink-0">
                <div className="text-right">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                    Integridad procesal
                  </p>
                  <p
                    className={`mt-0.5 text-sm font-bold ${
                      overview.integrity.semaphore === 'GREEN'
                        ? 'text-emerald-700'
                        : overview.integrity.semaphore === 'AMBER'
                          ? 'text-amber-700'
                          : 'text-ec-red-700'
                    }`}
                  >
                    {overview.integrity.semaphore === 'GREEN'
                      ? 'Listo / Consistente'
                      : overview.integrity.semaphore === 'AMBER'
                        ? 'Con pendientes o alertas'
                        : 'Riesgo material CGE'}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-slate-500">
                    {overview.integrity.summary.totalDocuments} docs ·{' '}
                    {overview.integrity.summary.signedDocuments} firmados ·{' '}
                    {overview.integrity.summary.discrepanciesCount} discrepancias
                  </p>
                </div>
              </div>
            </div>

            {/* Pestañas del ciclo de vida */}
            <div
              className="mt-5 flex gap-1 overflow-x-auto border-t border-ec-border pt-3"
              role="tablist"
              aria-label="Fases del expediente"
            >
              {(
                [
                  { id: 'PREPARATORIA', label: '1. Preparatoria', icon: FileText },
                  { id: 'PRECONTRACTUAL', label: '2. Precontractual', icon: Gavel },
                  { id: 'CONTRACTUAL', label: '3. Contractual / Ejecución', icon: FileCheck2 },
                  { id: 'CIERRE', label: '4. Cierre / Archivo', icon: Archive },
                  { id: 'CRONOGRAMA', label: 'Cronograma', icon: CalendarClock },
                  { id: 'AUDITORIA', label: 'Control Interno / Auditoría', icon: ShieldCheck },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                const badgeCount =
                  tab.id === 'AUDITORIA'
                    ? overview.integrity.summary.discrepanciesCount +
                      overview.integrity.summary.openObservationsCount
                    : tab.id === 'CIERRE'
                      ? overview.integrity.summary.outdatedDocuments
                      : 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-ec-blue-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-ec-blue-950'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{tab.label}</span>
                    {badgeCount > 0 && (
                      <span
                        className={`ml-1 rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ================================================================ */}
          {/* TAB 1: PREPARATORIA (Fuente Única de Verdad + Ingesta + Borrador) */}
          {/* ================================================================ */}
          {activeTab === 'PREPARATORIA' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <form
                onSubmit={(e) => void handleSaveTruth(e)}
                className="space-y-5 rounded-lg border border-ec-border bg-white p-5 lg:col-span-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-ec-blue-950">
                      Fuente Única de Verdad del Expediente
                    </h3>
                    <NormativeHintPopover
                      title="Consistencia documental Art. 22–24 LOSNCP"
                      citation="LOSNCP Arts. 22, 23, 24 · RGLOSNCP DE 193"
                      summary="Todo monto, CPC, partida presupuestaria y plazo registrado aquí alimenta automáticamente tus borradores .docx y el motor de detección de discrepancias CGE. Modificar estos campos nunca sobrescribe documentos ya finalizados o firmados."
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenCalculator('PROCEDURE_SELECTOR', overview.process.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-ec-blue-800 hover:underline whitespace-nowrap shrink-0"
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    <span>Validar procedimiento en Calculadoras</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Título / Objeto corto de la contratación
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={truthForm.title}
                      onChange={(e) => setTruthForm({ ...truthForm, title: e.target.value })}
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Descripción técnica / alcance del objeto
                    </label>
                    <textarea
                      rows={3}
                      disabled={isReadOnly}
                      value={truthForm.objectDescription}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, objectDescription: e.target.value })
                      }
                      className="mt-1 w-full rounded-md border border-ec-border px-3 py-2 text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Código SOCE (SERCOP)
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      placeholder="Ej. SIE-GAD-2026-001"
                      value={truthForm.soceCode}
                      onChange={(e) => setTruthForm({ ...truthForm, soceCode: e.target.value })}
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Código CPC Nivel 9
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={truthForm.cpcCode}
                      onChange={(e) => setTruthForm({ ...truthForm, cpcCode: e.target.value })}
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Presupuesto Referencial sin IVA (USD)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      disabled={isReadOnly}
                      value={truthForm.budgetUsd}
                      onChange={(e) => setTruthForm({ ...truthForm, budgetUsd: e.target.value })}
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Fase actual del expediente
                    </label>
                    <select
                      disabled={isReadOnly}
                      value={truthForm.currentPhase}
                      onChange={(e) =>
                        setTruthForm({
                          ...truthForm,
                          currentPhase: e.target.value as typeof truthForm.currentPhase,
                        })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                    >
                      <option value="PREPARATORIA">Preparatoria</option>
                      <option value="PRECONTRACTUAL">Precontractual</option>
                      <option value="CONTRACTUAL">Contractual / Ejecución</option>
                      <option value="CIERRE_EVALUACION">Cierre / Archivo</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Partida presupuestaria
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      placeholder="Ej. 53.04.02 — Edificios y locales"
                      value={truthForm.budgetPartida}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, budgetPartida: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Nro. Certificación Presupuestaria
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      placeholder="Ej. CERT-FIN-2026-0142"
                      value={truthForm.budgetCertNumber}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, budgetCertNumber: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Monto Certificado (USD)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      disabled={isReadOnly}
                      placeholder="Para cotejo automático Art. 24"
                      value={truthForm.budgetCertAmountUsd}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, budgetCertAmountUsd: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-50"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Plazo (días)
                      </label>
                      <input
                        type="number"
                        min="1"
                        disabled={isReadOnly}
                        value={truthForm.executionDays}
                        onChange={(e) =>
                          setTruthForm({ ...truthForm, executionDays: e.target.value })
                        }
                        className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700">
                        Tipo de plazo
                      </label>
                      <select
                        disabled={isReadOnly}
                        value={truthForm.executionDayType}
                        onChange={(e) =>
                          setTruthForm({
                            ...truthForm,
                            executionDayType: e.target.value as 'HABILES' | 'CALENDARIO',
                          })
                        }
                        className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border bg-white px-2.5 py-2 text-sm disabled:bg-slate-50"
                      >
                        <option value="CALENDARIO">Calendario</option>
                        <option value="HABILES">Hábiles</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Responsable Área Requirente
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={truthForm.requiringAreaLead}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, requiringAreaLead: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 text-sm disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Administrador de Contrato designado
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={truthForm.contractAdministrator}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, contractAdministrator: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 text-sm disabled:bg-slate-50"
                    />
                  </div>
                </div>

                {!isReadOnly && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                    <div className="flex flex-wrap gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => onOpenCalculator('BUDGET_DISPERSION', overview.process.id)}
                        className="font-semibold text-ec-blue-800 hover:underline"
                      >
                        Estudio de mercado (dispersión) →
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenCalculator('ANTI_FRAGMENTATION', overview.process.id)}
                        className="font-semibold text-ec-blue-800 hover:underline"
                      >
                        Control anti-fraccionamiento →
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={savingTruth}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingTruth ? 'Guardando…' : 'Guardar Fuente Única de Verdad'}</span>
                    </button>
                  </div>
                )}
              </form>

              {/* Columna derecha: Ingesta inteligente + Borradores + Excepciones */}
              <div className="space-y-5">
                {/* Bandeja de Ingesta Inteligente (unpdf local) */}
                <div className="rounded-lg border border-ec-border bg-white p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <FileSearch className="h-4 w-4 text-ec-blue-800" />
                    <h4 className="text-sm font-bold text-ec-blue-950">
                      Ingesta Inteligente de Soportes (PDF local)
                    </h4>
                  </div>
                  <p className="text-xs text-slate-600">
                    Sube una certificación presupuestaria, proforma o solicitud en PDF para extraer automáticamente partida, CPC, monto y plazo sin salir de la plataforma.
                  </p>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-ec-blue-300 bg-ec-blue-50/60 px-3 py-3 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50">
                    <Upload className="h-4 w-4" />
                    <span>{ingesting ? 'Analizando PDF…' : 'Seleccionar PDF o TXT soporte'}</span>
                    <input
                      type="file"
                      accept=".pdf,.txt"
                      disabled={ingesting || isReadOnly}
                      className="hidden"
                      onChange={(e) => void handleIngestSupportFile(e.target.files?.[0] ?? null)}
                    />
                  </label>

                  {ingestResult && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 text-xs space-y-2">
                      <p className="font-semibold text-emerald-950">
                        Campos detectados en {ingestResult.fileName}:
                      </p>
                      <ul className="space-y-1 text-emerald-900 font-mono text-[11px]">
                        {ingestResult.suggestions.budgetPartida && (
                          <li>Partida: {ingestResult.suggestions.budgetPartida}</li>
                        )}
                        {ingestResult.suggestions.budgetCertNumber && (
                          <li>Certificación: {ingestResult.suggestions.budgetCertNumber}</li>
                        )}
                        {ingestResult.suggestions.cpcCode && (
                          <li>CPC: {ingestResult.suggestions.cpcCode}</li>
                        )}
                        {ingestResult.suggestions.budgetUsd && (
                          <li>Monto: USD {ingestResult.suggestions.budgetUsd.toFixed(2)}</li>
                        )}
                        {ingestResult.suggestions.executionDays && (
                          <li>
                            Plazo: {ingestResult.suggestions.executionDays}{' '}
                            {ingestResult.suggestions.executionDayType}
                          </li>
                        )}
                      </ul>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={applyIngestSuggestions}
                          className="w-full rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                        >
                          Aplicar sugerencias al expediente
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Emisión rápida de borrador .docx */}
                <div className="rounded-lg border border-ec-border bg-white p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <FilePlus2 className="h-4 w-4 text-ec-blue-800" />
                    <h4 className="text-sm font-bold text-ec-blue-950">
                      Generar documento (.docx)
                    </h4>
                  </div>
                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Tipo documental
                      </label>
                      <select
                        disabled={isReadOnly}
                        value={draftDocType}
                        onChange={(e) => setDraftDocType(e.target.value)}
                        className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 text-xs"
                      >
                        {DOC_TYPES.map((dt) => (
                          <option key={dt.code} value={dt.code}>
                            {dt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Plantilla (opcional — usa versión congelada si ya existe)
                      </label>
                      <select
                        disabled={isReadOnly}
                        value={draftTemplateId}
                        onChange={(e) => setDraftTemplateId(e.target.value)}
                        className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">Plantilla base del sistema</option>
                        {templates
                          .filter((t) => t.docType === draftDocType)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} (v{t.templateVersion})
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Estado de emisión
                      </label>
                      <select
                        disabled={isReadOnly}
                        value={draftLifecycle}
                        onChange={(e) =>
                          setDraftLifecycle(e.target.value as 'DRAFT' | 'FINALIZED')
                        }
                        className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="DRAFT">Borrador (con marca de agua no vinculante)</option>
                        <option value="FINALIZED">Documento finalizado (listo para FirmaEC)</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      disabled={isReadOnly || generatingDraft}
                      onClick={() => void handleGenerateDraft('PREPARATORIA')}
                      className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-md bg-ec-blue-900 px-3 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        {generatingDraft ? 'Generando .docx…' : 'Generar y descargar .docx'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Excepción Justificada (Flujo flexible sin bloqueo duro) */}
                <form
                  onSubmit={(e) => void handleSaveException(e)}
                  className="rounded-lg border border-ec-border bg-white p-4 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-ec-blue-950">
                      Registrar excepción justificada
                    </h4>
                    <NormativeHintPopover
                      title="Continuidad operativa con trazabilidad"
                      citation="NCI 401-01 · Principio de motivación"
                      summary="La plataforma nunca bloquea tu gestión con candados rígidos. Si un paso no aplica por régimen especial, cuantía o emergencia, regístralo aquí con su base legal para blindar el expediente ante CGE."
                    />
                  </div>
                  <input
                    type="text"
                    required
                    disabled={isReadOnly}
                    placeholder="Paso omitido o excepcional (ej. Comisión Técnica no aplica)"
                    value={excStepLabel}
                    onChange={(e) => setExcStepLabel(e.target.value)}
                    className="min-h-[36px] w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    required
                    disabled={isReadOnly}
                    placeholder="Base legal (ej. Art. 58 RGLOSNCP / Ínfima Cuantía)"
                    value={excLegalBasis}
                    onChange={(e) => setExcLegalBasis(e.target.value)}
                    className="min-h-[36px] w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <textarea
                    rows={2}
                    required
                    disabled={isReadOnly}
                    placeholder="Motivación técnica / jurídica concreta..."
                    value={excReason}
                    onChange={(e) => setExcReason(e.target.value)}
                    className="w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    disabled={isReadOnly}
                    placeholder="Referencia documental / memorando (opcional)"
                    value={excEvidenceRef}
                    onChange={(e) => setExcEvidenceRef(e.target.value)}
                    className="min-h-[36px] w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={isReadOnly || savingException}
                    className="w-full rounded-md border border-ec-blue-900 bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-950 hover:bg-ec-blue-50 disabled:opacity-50"
                  >
                    {savingException ? 'Guardando…' : 'Asentar excepción en bitácora'}
                  </button>

                  {exceptions.length > 0 && (
                    <ul className="mt-2 space-y-1.5 border-t border-slate-100 pt-2">
                      {exceptions.map((ex) => (
                        <li key={ex.id} className="rounded bg-slate-50 p-2 text-[11px]">
                          <p className="font-semibold text-slate-900">{ex.stepLabel}</p>
                          <p className="text-slate-600">
                            {ex.legalBasis} · {ex.reason}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </form>
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 2: PRECONTRACTUAL                                            */}
          {/* ================================================================ */}
          {activeTab === 'PRECONTRACTUAL' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="space-y-5 rounded-lg border border-ec-border bg-white p-5 lg:col-span-2">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-ec-blue-950">
                      Gestión Precontractual y Comisión Técnica
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Control de integridad, inhabilidades (Arts. 62–63 LOSNCP), convalidación y evaluación de ofertas.
                    </p>
                  </div>
                  <NormativeHintPopover
                    title="Transparencia e Inhabilidades Precontractuales"
                    citation="LOSNCP Arts. 62, 63 · RGLOSNCP Arts. 72, 79"
                    summary="Verifica que los miembros de la Comisión Técnica o el Delegado declaren ausencia de conflicto de interés e inhabilidades antes de calificar ofertas."
                  />
                </div>

                <div className="space-y-3 rounded-lg border border-slate-200 bg-ec-canvas p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
                    Declaraciones de integridad del expediente
                  </p>
                  <label className="flex items-start gap-2.5 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      disabled={isReadOnly}
                      checked={truthForm.noInhabilidadesDeclared}
                      onChange={(e) =>
                        setTruthForm({
                          ...truthForm,
                          noInhabilidadesDeclared: e.target.checked,
                        })
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-ec-blue-900"
                    />
                    <span>
                      <strong>Verificación de Inhabilidades Generales y Especiales (Arts. 62–63 LOSNCP):</strong>{' '}
                      Se dejó constancia de que los oferentes calificados no registran inhabilidades, incumplimientos ni impedimentos vigentes en SERCOP/CGE.
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      disabled={isReadOnly}
                      checked={truthForm.conflictOfInterestCleared}
                      onChange={(e) =>
                        setTruthForm({
                          ...truthForm,
                          conflictOfInterestCleared: e.target.checked,
                        })
                      }
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-ec-blue-900"
                    />
                    <span>
                      <strong>Declaración de ausencia de conflicto de interés (Comisión Técnica / Delegado):</strong>{' '}
                      Los servidores intervinientes no mantienen parentesco ni relación patrimonial con los oferentes participantes.
                    </span>
                  </label>
                  {!isReadOnly && (
                    <div className="pt-2">
                      <button
                        type="button"
                        disabled={savingTruth}
                        onClick={() => void handleSaveTruth()}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-ec-blue-950"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>Guardar declaraciones</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Accesos directos a Calculadoras Precontractuales */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      {
                        id: 'SOCE_SCHEDULE',
                        title: 'Cronograma SOCE (días hábiles Ecuador)',
                        desc: 'Calcula fechas de preguntas, ofertas, convalidación y adjudicación con feriados.',
                      },
                      {
                        id: 'EVALUATION_MATRIX',
                        title: 'Matriz de Evaluación (Cumple/No Cumple + Puntaje)',
                        desc: 'Pondera ofertas y guarda el acta de cálculo directamente en el expediente.',
                      },
                      {
                        id: 'EXPERIENCE',
                        title: 'Experiencia General y Específica',
                        desc: 'Verifica umbrales mínimos admisibles sin barreras discriminatorias.',
                      },
                      {
                        id: 'FINANCIAL_RATIOS',
                        title: 'Índices Financieros (Solvencia y Endeudamiento)',
                        desc: 'Valida balances del oferente según parámetros del pliego.',
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenCalculator(item.id, overview.process.id)}
                      className="rounded-lg border border-ec-border bg-white p-3.5 text-left transition-colors hover:border-ec-blue-400 hover:bg-ec-blue-50/40"
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-ec-blue-950">
                        <Calculator className="h-3.5 w-3.5 text-ec-blue-800" />
                        <span>{item.title}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600">{item.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Generación rápida de documentos precontractuales */}
              <div className="space-y-4 rounded-lg border border-ec-border bg-white p-5">
                <h4 className="text-sm font-bold text-ec-blue-950">
                  Documentos clave de Fase Precontractual
                </h4>
                <p className="text-xs text-slate-600">
                  Emite borradores prellenados desde la Fuente Única de Verdad o sube actas firmadas.
                </p>
                <div className="space-y-2">
                  {[
                    { docType: 'RESOLUCION_INICIO', label: 'Resolución de Inicio y Aprobación de Pliegos' },
                    { docType: 'ACTA_CONVALIDACION', label: 'Acta de Preguntas / Convalidación de Errores' },
                    { docType: 'RESOLUCION_ADJUDICACION', label: 'Resolución de Adjudicación' },
                  ].map((doc) => (
                    <button
                      key={doc.docType}
                      type="button"
                      disabled={isReadOnly || generatingDraft}
                      onClick={() => void handleGenerateDraft('PRECONTRACTUAL', doc.docType)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-ec-border px-3 py-2.5 text-left text-xs font-semibold text-ec-blue-950 hover:bg-ec-blue-50 disabled:opacity-50"
                    >
                      <span>{doc.label}</span>
                      <Download className="h-3.5 w-3.5 shrink-0 text-ec-blue-800" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 3: CONTRACTUAL / EJECUCIÓN                                   */}
          {/* ================================================================ */}
          {activeTab === 'CONTRACTUAL' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <form
                onSubmit={(e) => void handleSaveTruth(e)}
                className="space-y-5 rounded-lg border border-ec-border bg-white p-5 lg:col-span-2"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-ec-blue-950">
                      Administración Contractual, Garantías y Recepción
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Datos del contratista, anticipo, seguimiento del plazo de recepción Art. 81 LOSNCP y retención DE 461.
                    </p>
                  </div>
                  <NormativeHintPopover
                    title="Recepción Presunta (Art. 81 LOSNCP)"
                    citation="LOSNCP Art. 81 · RGLOSNCP Art. 320"
                    summary="Si el contratista solicita formalmente la recepción y la entidad no formula observaciones ni suscribe el acta dentro del término legal/contractual (usualmente 10 días), opera la recepción de pleno derecho con responsabilidad para el Administrador."
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Contratista / Proveedor adjudicado
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={truthForm.awardedSupplierName}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, awardedSupplierName: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 text-sm disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      RUC del contratista
                    </label>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      maxLength={13}
                      value={truthForm.awardedSupplierRuc}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, awardedSupplierRuc: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Monto contratado sin IVA (USD)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      disabled={isReadOnly}
                      value={truthForm.contractAmountUsd}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, contractAmountUsd: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700">
                      Anticipo pactado (%)
                    </label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="70"
                      disabled={isReadOnly}
                      value={truthForm.advancePercent}
                      onChange={(e) =>
                        setTruthForm({ ...truthForm, advancePercent: e.target.value })
                      }
                      className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm tabular-nums disabled:bg-slate-50"
                    />
                  </div>
                </div>

                {/* Alerta de Recepción Presunta Art. 81 */}
                <div className="rounded-lg border border-ec-border bg-ec-canvas p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-ec-blue-950">
                    <Clock className="h-4 w-4 text-ec-blue-800" />
                    <span>Control de Recepción Presunta (Art. 81 LOSNCP)</span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Fecha de solicitud formal de recepción del contratista
                      </label>
                      <input
                        type="date"
                        disabled={isReadOnly}
                        value={truthForm.receptionRequestedAt}
                        onChange={(e) =>
                          setTruthForm({ ...truthForm, receptionRequestedAt: e.target.value })
                        }
                        className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Plazo para observaciones / suscripción (días)
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="30"
                        disabled={isReadOnly}
                        value={truthForm.receptionLimitDays}
                        onChange={(e) =>
                          setTruthForm({ ...truthForm, receptionLimitDays: e.target.value })
                        }
                        className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  {art81Timer && (
                    <div
                      className={`rounded-md border px-3 py-2 text-xs font-medium ${
                        art81Timer.remainingDays < 0
                          ? 'border-ec-red-300 bg-ec-red-50 text-ec-red-900'
                          : art81Timer.remainingDays <= 3
                            ? 'border-amber-300 bg-amber-50 text-amber-950'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      Fecha límite Art. 81:{' '}
                      <span className="font-mono font-bold">{art81Timer.deadlineIso}</span> ·{' '}
                      {art81Timer.remainingDays < 0
                        ? `VENCIDO hace ${Math.abs(art81Timer.remainingDays)} día(s): riesgo inmediato de recepción presunta.`
                        : `Quedan ${art81Timer.remainingDays} día(s) para suscribir acta o notificar observaciones.`}
                    </div>
                  )}
                </div>

                {!isReadOnly && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingTruth}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950"
                    >
                      <Save className="h-4 w-4" />
                      <span>{savingTruth ? 'Guardando…' : 'Guardar datos contractuales'}</span>
                    </button>
                  </div>
                )}
              </form>

              {/* Columna derecha: Calculadoras contractuales + Carga FirmaEC */}
              <div className="space-y-5">
                <div className="rounded-lg border border-ec-border bg-white p-4 space-y-2.5">
                  <h4 className="text-sm font-bold text-ec-blue-950">
                    Calculadoras de Ejecución Contractual
                  </h4>
                  {(
                    [
                      { id: 'GUARANTEES', label: 'Garantías (Fiel Cumplimiento parametrizable y Anticipo)' },
                      { id: 'PENALTIES', label: 'Multas y Retrasos (Art. 71 LOSNCP)' },
                      { id: 'ECONOMIC_LIQUIDATION', label: 'Liquidación Económica + Retenciones SRI / DE 461' },
                      { id: 'MODIFICATION_CAPS', label: 'Topes de Contratos Complementarios (8%/35%/5%/2%)' },
                      { id: 'PRICE_ADJUSTMENT', label: 'Reajuste de Precios Polinómico (INEC)' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onOpenCalculator(c.id, overview.process.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-ec-border px-3 py-2 text-left text-xs font-semibold text-ec-blue-950 hover:bg-ec-blue-50"
                    >
                      <span>{c.label}</span>
                      <Calculator className="h-3.5 w-3.5 shrink-0 text-ec-blue-800" />
                    </button>
                  ))}
                </div>

                <div className="rounded-lg border border-ec-border bg-white p-4 space-y-3">
                  <h4 className="text-sm font-bold text-ec-blue-950">
                    Subir documento firmado (Validación FirmaEC)
                  </h4>
                  <select
                    disabled={isReadOnly}
                    value={uploadPhase}
                    onChange={(e) =>
                      setUploadPhase(e.target.value as typeof uploadPhase)
                    }
                    className="min-h-[36px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="PREPARATORIA">01_Preparatoria</option>
                    <option value="PRECONTRACTUAL">02_Precontractual</option>
                    <option value="CONTRACTUAL">03_Contractual</option>
                    <option value="CIERRE_EVALUACION">04_Cierre_y_Archivo</option>
                  </select>
                  <select
                    disabled={isReadOnly}
                    value={uploadDocType}
                    onChange={(e) => setUploadDocType(e.target.value)}
                    className="min-h-[36px] w-full rounded-md border border-ec-border bg-white px-2.5 py-1.5 text-xs"
                  >
                    {DOC_TYPES.map((dt) => (
                      <option key={dt.code} value={dt.code}>
                        {dt.label}
                      </option>
                    ))}
                  </select>
                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-ec-blue-300 bg-ec-blue-50/60 px-3 py-3 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50">
                    <Upload className="h-4 w-4" />
                    <span>{uploadingDoc ? 'Verificando FirmaEC…' : 'Cargar PDF / DOCX / Evidencia'}</span>
                    <input
                      type="file"
                      accept=".pdf,.docx,.xlsx,.csv,.png,.jpg"
                      disabled={isReadOnly || uploadingDoc}
                      className="hidden"
                      onChange={(e) => void handleUploadDocument(e.target.files?.[0] ?? null)}
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 4: CIERRE / ARCHIVO (Árbol SERCOP + Preservación + ZIP)      */}
          {/* ================================================================ */}
          {activeTab === 'CIERRE' && (
            <div className="space-y-5">
              <div className="flex flex-col gap-3 rounded-lg border border-ec-border bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-base font-bold text-ec-blue-950">
                    Archivo Documental Estructurado por Fases SERCOP / CGE
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Los documentos finalizados o firmados nunca se sobrescriben: si el expediente evoluciona, verás el aviso de desactualización para generar una nueva versión cuando corresponda.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={exportingZip}
                  onClick={() => void handleExportZip()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <FolderArchive className="h-4 w-4" />
                  <span>
                    {exportingZip
                      ? 'Generando paquete…'
                      : 'Descargar Expediente Completo (.zip)'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {SERCOP_FOLDERS.map((folder) => {
                  const folderDocs = docsByPhase.get(folder.phase) ?? [];
                  return (
                    <div
                      key={folder.phase}
                      className="rounded-lg border border-ec-border bg-white p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                        <div>
                          <p className="font-mono text-xs font-bold text-ec-blue-900">
                            {folder.folderName}/
                          </p>
                          <p className="text-xs text-slate-600">{folder.title}</p>
                        </div>
                        <button
                          type="button"
                          disabled={exportingZip || folderDocs.length === 0}
                          onClick={() => void handleExportZip(folder.phase)}
                          className="inline-flex items-center gap-1 rounded border border-ec-border px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3 w-3" />
                          <span>ZIP fase</span>
                        </button>
                      </div>

                      {folderDocs.length === 0 ? (
                        <p className="py-3 text-xs text-slate-500">
                          Sin documentos archivados en esta carpeta todavía.
                        </p>
                      ) : (
                        <ul className="space-y-2.5">
                          {folderDocs.map((doc) => (
                            <li
                              key={doc.id}
                              className="rounded-md border border-slate-200 bg-ec-canvas p-3 text-xs space-y-1.5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-ec-blue-950">
                                    {doc.fileName}
                                  </p>
                                  <p className="font-mono text-[11px] text-slate-500">
                                    {doc.docType} · v{doc.version} · SHA-256:{' '}
                                    {doc.sha256Hash.slice(0, 12)}…
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold ${
                                    doc.lifecycleState === 'SIGNED'
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : doc.lifecycleState === 'FINALIZED'
                                        ? 'bg-ec-blue-100 text-ec-blue-900'
                                        : 'bg-slate-200 text-slate-800'
                                  }`}
                                >
                                  {doc.lifecycleState === 'SIGNED'
                                    ? 'Firmado'
                                    : doc.lifecycleState === 'FINALIZED'
                                      ? 'Finalizado'
                                      : 'Borrador'}
                                </span>
                              </div>

                              {doc.watermarkApplied && doc.lifecycleState === 'DRAFT' && (
                                <p className="text-[11px] text-slate-600">
                                  Emitido con marca de agua: BORRADOR NO VINCULANTE / EN PREPARACIÓN.
                                </p>
                              )}

                              {doc.isOutdatedAgainstTruth && (
                                <div className="flex items-center gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                                  <span>
                                    Desactualizado frente a nueva versión del expediente (generado con v
                                    {doc.sourceOfTruthVersionAtGen})
                                  </span>
                                </div>
                              )}

                              {doc.firmaEcReportJson?.signatureDetected && (
                                <p className="text-[11px] font-medium text-emerald-800">
                                  FirmaEC verificada:{' '}
                                  {doc.firmaEcReportJson.ecuadorCaDetected || 'Certificado PKI Ecuador'}
                                </p>
                              )}

                              {!isReadOnly && (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  {doc.lifecycleState === 'DRAFT' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleChangeDocLifecycle(doc.id, 'FINALIZED')
                                      }
                                      className="rounded border border-ec-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-ec-blue-900 hover:bg-ec-blue-50"
                                    >
                                      Marcar como Finalizado
                                    </button>
                                  )}
                                  {doc.lifecycleState !== 'SIGNED' && (
                                    <button
                                      type="button"
                                      onClick={() => void handleChangeDocLifecycle(doc.id, 'SIGNED')}
                                      className="rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-50"
                                    >
                                      Confirmar Firmado (FirmaEC)
                                    </button>
                                  )}
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 5: CRONOGRAMA (Doble Reloj)                                  */}
          {/* ================================================================ */}
          {activeTab === 'CRONOGRAMA' && (
            <div className="rounded-lg border border-ec-border bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="text-base font-bold text-ec-blue-950">
                    Cronograma y Doble Reloj (SLA interno vs. Plazos Legales)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Seguimiento de hitos operativos del expediente y vencimientos normativos sin bloqueos duros.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenCalculator('SOCE_SCHEDULE', overview.process.id)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-ec-border bg-ec-canvas px-3 py-1.5 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 whitespace-nowrap shrink-0"
                >
                  <Calculator className="h-3.5 w-3.5" />
                  <span>Recalcular cronograma SOCE</span>
                </button>
              </div>

              {!scheduleDetail || scheduleDetail.tasks.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">
                  No hay tareas registradas en el cronograma de este expediente.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                        <th className="py-2 pr-3">Actividad</th>
                        <th className="py-2 pr-3">Fase / Rol</th>
                        <th className="py-2 pr-3">Meta interna (SLA)</th>
                        <th className="py-2 pr-3">Plazo legal</th>
                        <th className="py-2">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {scheduleDetail.tasks.map((task) => {
                        const nowMs = Date.now();
                        const legalOverdue =
                          task.status !== 'COMPLETED' &&
                          Boolean(task.legalDueAt && new Date(task.legalDueAt).getTime() < nowMs);
                        const internalOverdue =
                          task.status !== 'COMPLETED' &&
                          Boolean(task.slaDueAt && new Date(task.slaDueAt).getTime() < nowMs);
                        return (
                          <tr key={task.id}>
                            <td className="py-2.5 pr-3 font-medium text-ec-blue-950">
                              {task.title}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {PHASE_LABELS[task.phase] || task.phase} · {task.areaLabel}
                            </td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700">
                              {task.slaDueAt ? task.slaDueAt.slice(0, 10) : '—'}
                            </td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-700">
                              {task.legalDueAt ? task.legalDueAt.slice(0, 10) : '—'}
                            </td>
                            <td className="py-2.5">
                              <span
                                className={`font-semibold ${
                                  task.status === 'COMPLETED'
                                    ? 'text-emerald-700'
                                    : legalOverdue
                                      ? 'text-ec-red-700'
                                      : internalOverdue
                                        ? 'text-amber-700'
                                        : 'text-slate-700'
                                }`}
                              >
                                {task.status === 'COMPLETED'
                                  ? 'Cumplida'
                                  : legalOverdue
                                    ? 'Vencido (legal)'
                                    : internalOverdue
                                      ? 'Atraso interno'
                                      : 'En curso'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* TAB 6: CONTROL INTERNO / AUDITORÍA                               */}
          {/* ================================================================ */}
          {activeTab === 'AUDITORIA' && (
            <div className="space-y-6">
              {/* Fila 1: Discrepancias automáticas + Completitud */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-lg border border-ec-border bg-white p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-ec-blue-950">
                      Motor de Discrepancias Cruzadas (CGE)
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-slate-600">
                      {overview.integrity.discrepancies.length} hallazgo(s)
                    </span>
                  </div>
                  {overview.integrity.discrepancies.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                      <span>
                        Sin discrepancias entre presupuesto referencial, certificación, PAC, estudio de mercado, contrato y firmas.
                      </span>
                    </div>
                  ) : (
                    <ul className="space-y-2.5">
                      {overview.integrity.discrepancies.map((d) => (
                        <li
                          key={d.code}
                          className={`rounded-md border p-3 text-xs ${
                            d.severity === 'CGE_MATERIAL_RISK'
                              ? 'border-ec-red-200 bg-ec-red-50 text-ec-red-900'
                              : d.severity === 'FORMAL_WARNING'
                                ? 'border-amber-200 bg-amber-50 text-amber-950'
                                : 'border-slate-200 bg-slate-50 text-slate-800'
                          }`}
                        >
                          <p className="font-bold">{d.title}</p>
                          <p className="mt-0.5">{d.detail}</p>
                          <p className="mt-1 font-mono text-[10px] opacity-75">
                            Campo: {d.fieldRef} · Severidad: {d.severity}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-ec-border bg-white p-5 space-y-3">
                  <h3 className="text-sm font-bold text-ec-blue-950">
                    Checklist de Completitud Documental ({overview.process.procedureLabel})
                  </h3>
                  <ul className="divide-y divide-slate-100 text-xs">
                    {overview.integrity.completenessChecklist.map((item) => (
                      <li
                        key={item.docType}
                        className="flex items-center justify-between gap-2 py-2"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">{item.label}</p>
                          <p className="text-[11px] text-slate-500">{item.phase}</p>
                        </div>
                        <span
                          className={`font-semibold whitespace-nowrap ${
                            item.signed
                              ? 'text-emerald-700'
                              : item.present
                                ? 'text-ec-blue-800'
                                : 'text-amber-700'
                          }`}
                        >
                          {item.signed
                            ? 'Archivado y firmado'
                            : item.present
                              ? 'Archivado (sin firma)'
                              : 'Pendiente'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Fila 2: Panel de Observaciones de Control Interno */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                <form
                  onSubmit={(e) => void handleCreateObservation(e)}
                  className="space-y-3 rounded-lg border border-ec-border bg-white p-5"
                >
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-ec-blue-800" />
                    <h3 className="text-sm font-bold text-ec-blue-950">
                      Registrar observación de control
                    </h3>
                  </div>
                  <p className="text-xs text-slate-600">
                    Disponible incluso en modo solo lectura. Toda observación queda indexada con fecha, severidad y hash del documento.
                  </p>
                  <input
                    type="text"
                    required
                    placeholder="Título breve de la observación"
                    value={obsTitle}
                    onChange={(e) => setObsTitle(e.target.value)}
                    className="min-h-[38px] w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Documento de referencia (ej. TDR v1)"
                    value={obsDocRef}
                    onChange={(e) => setObsDocRef(e.target.value)}
                    className="min-h-[38px] w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={obsSeverity}
                      onChange={(e) =>
                        setObsSeverity(e.target.value as typeof obsSeverity)
                      }
                      className="min-h-[38px] rounded-md border border-ec-border bg-white px-2 py-1.5 text-xs"
                    >
                      <option value="INFO">Informativa</option>
                      <option value="FORMAL_WARNING">Advertencia formal</option>
                      <option value="CGE_MATERIAL_RISK">Riesgo material CGE</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Campo (opcional)"
                      value={obsFieldRef}
                      onChange={(e) => setObsFieldRef(e.target.value)}
                      className="min-h-[38px] rounded-md border border-ec-border px-2 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <textarea
                    rows={3}
                    required
                    placeholder="Detalle técnico y recomendación para subsanar..."
                    value={obsDetail}
                    onChange={(e) => setObsDetail(e.target.value)}
                    className="w-full rounded-md border border-ec-border px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={savingObs}
                    className="w-full rounded-md bg-ec-blue-900 px-3 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 disabled:opacity-50"
                  >
                    {savingObs ? 'Registrando…' : 'Asentar observación'}
                  </button>
                </form>

                <div className="rounded-lg border border-ec-border bg-white p-5 lg:col-span-2 space-y-3">
                  <h3 className="text-sm font-bold text-ec-blue-950">
                    Observaciones registradas ({overview.integrity.observations.length})
                  </h3>
                  {overview.integrity.observations.length === 0 ? (
                    <p className="py-4 text-xs text-slate-500">
                      No existen observaciones registradas para este expediente.
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {overview.integrity.observations.map((obs) => (
                        <li
                          key={obs.id}
                          className="rounded-md border border-slate-200 bg-ec-canvas p-3.5 text-xs space-y-1.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-bold text-ec-blue-950">{obs.title}</p>
                              <p className="text-[11px] text-slate-500">
                                Ref: {obs.documentRefLabel} · Por {obs.createdByName} ·{' '}
                                {obs.createdAt.slice(0, 10)}
                              </p>
                            </div>
                            <span
                              className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                obs.status === 'OPEN'
                                  ? obs.severity === 'CGE_MATERIAL_RISK'
                                    ? 'bg-ec-red-100 text-ec-red-900'
                                    : 'bg-amber-100 text-amber-900'
                                  : 'bg-emerald-100 text-emerald-900'
                              }`}
                            >
                              {obs.status === 'OPEN'
                                ? 'Abierta'
                                : obs.status === 'RESOLVED_IN_PHASE'
                                  ? 'Subsanada'
                                  : 'Excepción aceptada'}
                            </span>
                          </div>
                          <p className="text-slate-700">{obs.detail}</p>
                          {obs.selfControlAlertNci401 && (
                            <p className="text-[11px] font-semibold text-amber-800">
                              Condicionamiento NCI 401-01: registrada con intervención operativa previa del mismo servidor.
                            </p>
                          )}
                          {obs.authorityJustification && (
                            <p className="rounded bg-white p-2 text-[11px] text-slate-700">
                              <strong>Sustento de cierre:</strong> {obs.authorityJustification}
                            </p>
                          )}
                          {obs.status === 'OPEN' && (
                            <div className="pt-1.5">
                              {resolvingObsId === obs.id ? (
                                <div className="space-y-2">
                                  <input
                                    type="text"
                                    placeholder="Justificación o acción correctiva ejecutada..."
                                    value={resolutionJustification}
                                    onChange={(e) => setResolutionJustification(e.target.value)}
                                    className="min-h-[34px] w-full rounded border border-ec-border bg-white px-2.5 py-1 text-xs"
                                  />
                                  <div className="flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleUpdateObservationStatus(
                                          obs.id,
                                          'RESOLVED_IN_PHASE',
                                        )
                                      }
                                      className="rounded bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
                                    >
                                      Confirmar subsanada
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleUpdateObservationStatus(
                                          obs.id,
                                          'ACCEPTED_EXCEPTION',
                                        )
                                      }
                                      className="rounded border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                                    >
                                      Aceptar excepción
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setResolvingObsId(null)}
                                      className="px-2 py-1 text-[11px] text-slate-600 hover:underline"
                                    >
                                      Cancelar
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setResolvingObsId(obs.id)}
                                  className="text-[11px] font-semibold text-ec-blue-800 hover:underline"
                                >
                                  Subsanar o cerrar observación →
                                </button>
                              )}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Fila 3: Memoria de cálculos reproducibles guardados desde Calculadoras */}
              <div className="rounded-lg border border-ec-border bg-white p-5 space-y-3">
                <h3 className="text-sm font-bold text-ec-blue-950">
                  Memoria de Cálculos Vinculados al Expediente ({calcSnapshots.length})
                </h3>
                {calcSnapshots.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Cuando uses el botón «Enviar al expediente» en cualquiera de las 12 calculadoras, la memoria exacta con entradas, fórmulas y sustento normativo aparecerá aquí.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                          <th className="py-2 pr-3">Fecha</th>
                          <th className="py-2 pr-3">Calculadora</th>
                          <th className="py-2 pr-3">Resumen verificado</th>
                          <th className="py-2">Responsable</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {calcSnapshots.map((snap) => (
                          <tr key={`${snap.calculatorId}-${snap.appliedAt}`}>
                            <td className="py-2 pr-3 font-mono tabular-nums text-slate-600">
                              {snap.appliedAt.slice(0, 10)}
                            </td>
                            <td className="py-2 pr-3 font-semibold text-ec-blue-950">
                              {snap.label}
                            </td>
                            <td className="py-2 pr-3 text-slate-700">{snap.formulaSummary}</td>
                            <td className="py-2 text-slate-600">{snap.appliedByName}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Fila 4: Bitácora Forense Inmutable */}
              <div className="rounded-lg border border-ec-border bg-white p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-ec-blue-800" />
                  <h3 className="text-sm font-bold text-ec-blue-950">
                    Bitácora Forense Inmutable ({overview.forensicTrail.length} eventos)
                  </h3>
                </div>
                {overview.forensicTrail.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin eventos forenses registrados aún.</p>
                ) : (
                  <div className="max-h-80 overflow-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                          <th className="py-2 pr-3">Fecha / Hora</th>
                          <th className="py-2 pr-3">Actor / Rol</th>
                          <th className="py-2 pr-3">Acción</th>
                          <th className="py-2 pr-3">Detalle</th>
                          <th className="py-2">Hash</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {overview.forensicTrail.map((ev, idx) => (
                          <tr key={`${ev.timestamp}-${idx}`}>
                            <td className="py-2 pr-3 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap">
                              {ev.timestamp.replace('T', ' ').slice(0, 19)}
                            </td>
                            <td className="py-2 pr-3 whitespace-nowrap">
                              <span className="font-mono text-[11px] font-semibold text-ec-blue-950">
                                {ev.actor_id}
                              </span>
                              <span className="block text-[11px] text-slate-500">
                                {ev.rol_en_expediente}
                              </span>
                            </td>
                            <td className="py-2 pr-3 font-mono text-[11px] font-semibold text-slate-800">
                              {ev.accion}
                            </td>
                            <td className="py-2 pr-3 text-slate-700">{ev.detalle}</td>
                            <td className="py-2 font-mono text-[10px] text-slate-500">
                              {ev.hash_referencia_archivo
                                ? `${ev.hash_referencia_archivo.slice(0, 12)}…`
                                : '—'}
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
        </div>
      ) : null}

      {/* ================================================================ */}
      {/* MODAL: ABRIR NUEVO EXPEDIENTE                                    */}
      {/* ================================================================ */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ec-blue-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Abrir nuevo expediente"
        >
          <form
            onSubmit={(e) => void handleCreateProcess(e)}
            className="w-full max-w-lg rounded-xl border border-ec-border bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-ec-blue-950">Abrir nuevo expediente</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-500 hover:text-slate-800"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Título del proceso *
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  placeholder="Ej. Adquisición de insumos médicos para centro de salud"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Objeto / descripción técnica *
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={5}
                  placeholder="Alcance resumido del bien, servicio u obra..."
                  value={newObject}
                  onChange={(e) => setNewObject(e.target.value)}
                  className="mt-1 w-full rounded-md border border-ec-border px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Procedimiento *
                  </label>
                  <select
                    value={newProcedure}
                    onChange={(e) => setNewProcedure(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border bg-white px-2.5 py-2 text-xs"
                  >
                    {PROCEDURE_CREATE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Código CPC (5 a 9 dígitos) *
                  </label>
                  <input
                    type="text"
                    required
                    pattern="\d{5,9}"
                    placeholder="Ej. 352901091"
                    value={newCpc}
                    onChange={(e) => setNewCpc(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Presupuesto referencial sin IVA (USD) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    placeholder="Ej. 24500.00"
                    value={newBudget}
                    onChange={(e) => setNewBudget(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Código SOCE (opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. SIE-ENT-2026-004"
                    value={newSoceCode}
                    onChange={(e) => setNewSoceCode(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-md border border-ec-border px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingProcess}
                className="rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 disabled:opacity-60"
              >
                {creatingProcess ? 'Creando…' : 'Crear expediente'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================ */}
      {/* MODAL: VINCULAR CÓDIGO DE EXPEDIENTE                             */}
      {/* ================================================================ */}
      {showLinkModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ec-blue-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Vincular código de expediente"
        >
          <form
            onSubmit={(e) => void handleRedeemCode(e)}
            className="w-full max-w-md rounded-xl border border-ec-border bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-ec-blue-950">
                Vincular expediente con código
              </h3>
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="text-slate-500 hover:text-slate-800"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Ingresa el código de delegación o auditoría entregado por el administrador de tu entidad para sumar ese expediente a tu cartera con el rol asignado.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Código de acceso
              </label>
              <input
                type="text"
                required
                placeholder="Ej. C360-EXP-XXXX"
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-md border border-ec-border px-3 py-2 font-mono text-sm uppercase"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowLinkModal(false)}
                className="rounded-md border border-ec-border px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={redeemingCode || !accessCode.trim()}
                className="rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-950 disabled:opacity-60"
              >
                {redeemingCode ? 'Validando…' : 'Vincular expediente'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}k