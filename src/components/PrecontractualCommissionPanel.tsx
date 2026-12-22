import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  FileCheck2,
  Gavel,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  BID_STATUS_LABELS,
  CONVALIDATION_CLASS_LABELS,
  CONVALIDATION_STATUS_LABELS,
  QA_CATEGORY_LABELS,
  QA_STATUS_LABELS,
  RECOMMENDATION_LABELS,
  type PrecontractualBidDto,
  type PrecontractualOverviewResponse,
  type PrecontractualRecommendation,
  type QaCategory,
} from '../types/precontractual.ts';

interface PrecontractualCommissionPanelProps {
  data: WorkspaceBootstrap;
}

type PrecontractualTab = 'qa' | 'bids' | 'acts';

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

export function PrecontractualCommissionPanel({ data }: PrecontractualCommissionPanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;
  const mode = data.activeContext.mode;
  const isSupplierSide = mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC';

  const [tab, setTab] = useState<PrecontractualTab>('qa');
  const [selectedProcessId, setSelectedProcessId] = useState<number | null>(null);
  const [overview, setOverview] = useState<PrecontractualOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Preguntas y Aclaraciones (Art. 72)
  const [showNewQuestion, setShowNewQuestion] = useState(false);
  const [qaCategory, setQaCategory] = useState<QaCategory>('TECNICA');
  const [qaText, setQaText] = useState('');
  const [qaIsOficio, setQaIsOficio] = useState(false);
  const [qaOficioAnswer, setQaOficioAnswer] = useState('');
  const [savingQa, setSavingQa] = useState(false);
  const [answerDrafts, setAnswerDrafts] = useState<Record<number, string>>({});
  const [answeringId, setAnsweringId] = useState<number | null>(null);

  // Registro y Evaluación de Ofertas
  const [showNewBid, setShowNewBid] = useState(false);
  const [bidRuc, setBidRuc] = useState('');
  const [bidName, setBidName] = useState('');
  const [bidCode, setBidCode] = useState('OF-001');
  const [bidOfferUsd, setBidOfferUsd] = useState('');
  const [bidVaePct, setBidVaePct] = useState('40');
  const [savingBid, setSavingBid] = useState(false);

  const [evalTarget, setEvalTarget] = useState<PrecontractualBidDto | null>(null);
  const [evalIntegrity, setEvalIntegrity] = useState(true);
  const [evalTech, setEvalTech] = useState(true);
  const [evalExp, setEvalExp] = useState(true);
  const [evalFin, setEvalFin] = useState(true);
  const [evalVae, setEvalVae] = useState(true);
  const [evalTechScore, setEvalTechScore] = useState('55');
  const [evalEconScore, setEvalEconScore] = useState('28');
  const [evalVaeScore, setEvalVaeScore] = useState('8');
  const [evalNotes, setEvalNotes] = useState('');
  const [savingEval, setSavingEval] = useState(false);

  // Convalidación Art. 79
  const [convTargetBid, setConvTargetBid] = useState<PrecontractualBidDto | null>(null);
  const [convDefect, setConvDefect] = useState('');
  const [convEvidence, setConvEvidence] = useState('');
  const [convDays, setConvDays] = useState('2');
  const [savingConv, setSavingConv] = useState(false);

  const [supplierRespText, setSupplierRespText] = useState<Record<number, string>>({});
  const [supplierRespRef, setSupplierRespRef] = useState<Record<number, string>>({});
  const [respondingConvId, setRespondingConvId] = useState<number | null>(null);

  const [decisionNotes, setDecisionNotes] = useState<Record<number, string>>({});
  const [decidingConvId, setDecidingConvId] = useState<number | null>(null);

  // Acta de Calificación y Recomendación (Arts. 32-33)
  const [showNewAct, setShowNewAct] = useState(false);
  const [actNumber, setActNumber] = useState(`ACTA-CT-${new Date().getFullYear()}-001`);
  const [chairName, setChairName] = useState(data.user.fullName || '');
  const [membersCsv, setMembersCsv] = useState(
    'Delegado Área Requirente, Profesional Afín al Objeto, Secretario de Comisión',
  );
  const [recommendation, setRecommendation] = useState<PrecontractualRecommendation>('ADJUDICAR');
  const [recommendedBidId, setRecommendedBidId] = useState<string>('');
  const [legalMotivation, setLegalMotivation] = useState(
    'Una vez verificados los parámetros de integridad, especificaciones técnicas, experiencia mínima, solvencia y VAE conforme los pliegos publicados en el SOCE y la LOSNCP, la Comisión Técnica recomienda a la Máxima Autoridad proceder conforme lo resuelto.',
  );
  const [savingAct, setSavingAct] = useState(false);

  const loadOverview = useCallback(
    async (procIdOverride?: number | null) => {
      setLoading(true);
      setBannerError(null);
      try {
        const qs = new URLSearchParams();
        if (activeOrgId) qs.set('orgId', String(activeOrgId));
        const targetProc = procIdOverride !== undefined ? procIdOverride : selectedProcessId;
        if (targetProc) qs.set('processId', String(targetProc));

        const res = await authFetch(`/api/precontractual/overview?${qs.toString()}`);
        const json = (await res.json()) as PrecontractualOverviewResponse & { error?: string };
        if (!res.ok) {
          throw new Error(json.error || 'No se pudo cargar la fase precontractual.');
        }
        setOverview(json);
        if (json.selectedProcess && json.selectedProcess.id !== selectedProcessId) {
          setSelectedProcessId(json.selectedProcess.id);
        }
      } catch (err: unknown) {
        setBannerError(
          err instanceof Error ? err.message : 'Error cargando Fase Precontractual.',
        );
      } finally {
        setLoading(false);
      }
    },
    [activeOrgId, selectedProcessId],
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const activeProc = overview?.selectedProcess ?? null;
  const canManage = Boolean(activeProc?.canManageCommission && !isSupplierSide);

  const handleCreateQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProc) return;
    setSavingQa(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/precontractual/processes/${activeProc.id}/questions`, {
        method: 'POST',
        body: JSON.stringify({
          category: qaCategory,
          questionText: qaText,
          isOficio: canManage ? qaIsOficio : false,
          answerText: canManage && qaIsOficio ? qaOficioAnswer : undefined,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        objectModificationWarning?: { warning: boolean; matchedTerms: string[] };
      };
      if (!res.ok) throw new Error(json.error || 'No se pudo registrar la consulta.');

      if (json.objectModificationWarning?.warning) {
        setBannerSuccess(
          'Aclaración registrada con ALERTA Art. 72: revisa que no modifique el objeto contractual ni el presupuesto referencial.',
        );
      } else {
        setBannerSuccess('Pregunta / aclaración registrada y sellada con SHA-256.');
      }
      setShowNewQuestion(false);
      setQaText('');
      setQaOficioAnswer('');
      setQaIsOficio(false);
      await loadOverview(activeProc.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando pregunta.');
    } finally {
      setSavingQa(false);
    }
  };

  const handleAnswerQuestion = async (questionId: number) => {
    const answerText = answerDrafts[questionId]?.trim() ?? '';
    if (answerText.length < 10) {
      setBannerError('Ingresa una respuesta técnica de al menos 10 caracteres.');
      return;
    }
    setAnsweringId(questionId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/precontractual/questions/${questionId}/answer`, {
        method: 'PATCH',
        body: JSON.stringify({ answerText }),
      });
      const json = (await res.json()) as {
        error?: string;
        objectModificationWarning?: { warning: boolean };
      };
      if (!res.ok) throw new Error(json.error || 'No se pudo guardar la respuesta.');
      setBannerSuccess(
        json.objectModificationWarning?.warning
          ? 'Respuesta guardada con ALERTA Art. 72 (posible alteración de objeto/presupuesto).'
          : 'Respuesta oficial sellada con SHA-256 en el acta de aclaraciones.',
      );
      await loadOverview(activeProc?.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error respondiendo pregunta.');
    } finally {
      setAnsweringId(null);
    }
  };

  const handleDownloadQaDocx = async () => {
    if (!activeProc) return;
    setBannerError(null);
    try {
      const res = await authFetch(`/api/precontractual/processes/${activeProc.id}/qa-docx`);
      if (!res.ok) throw new Error('No se pudo generar el Acta de Preguntas y Aclaraciones.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Acta_Preguntas_Aclaraciones_${activeProc.code}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando acta .docx.');
    }
  };

  const handleCreateBid = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProc) return;
    setSavingBid(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/precontractual/processes/${activeProc.id}/bids`, {
        method: 'POST',
        body: JSON.stringify({
          supplierRuc: bidRuc,
          supplierName: bidName,
          bidCode,
          economicOfferUsd: Number(bidOfferUsd),
          vaeDeclaredPct: Number(bidVaePct) || 0,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo registrar la oferta.');
      setBannerSuccess(`Oferta ${bidCode.toUpperCase()} registrada en el expediente.`);
      setShowNewBid(false);
      setBidRuc('');
      setBidName('');
      setBidOfferUsd('');
      await loadOverview(activeProc.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando oferta.');
    } finally {
      setSavingBid(false);
    }
  };

  const openEvaluationForm = (bid: PrecontractualBidDto) => {
    setEvalTarget(bid);
    setEvalIntegrity(bid.meetsIntegrity);
    setEvalTech(bid.meetsTechnical);
    setEvalExp(bid.meetsExperience);
    setEvalFin(bid.meetsFinancial);
    setEvalVae(bid.meetsVaeThreshold);
    setEvalTechScore(String(bid.technicalScore || 55));
    setEvalEconScore(String(bid.economicScore || 28));
    setEvalVaeScore(String(bid.vaeBonusScore || 8));
    setEvalNotes(bid.evaluationNotes || '');
  };

  const handleEvaluateBid = async (e: FormEvent) => {
    e.preventDefault();
    if (!evalTarget) return;
    setSavingEval(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/precontractual/bids/${evalTarget.id}/evaluate`, {
        method: 'PATCH',
        body: JSON.stringify({
          meetsIntegrity: evalIntegrity,
          meetsTechnical: evalTech,
          meetsExperience: evalExp,
          meetsFinancial: evalFin,
          meetsVaeThreshold: evalVae,
          technicalScore: Number(evalTechScore) || 0,
          economicScore: Number(evalEconScore) || 0,
          vaeBonusScore: Number(evalVaeScore) || 0,
          evaluationNotes: evalNotes,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo calificar la oferta.');
      setBannerSuccess(`Calificación de ${evalTarget.bidCode} sellada con SHA-256.`);
      setEvalTarget(null);
      await loadOverview(activeProc?.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error guardando calificación.');
    } finally {
      setSavingEval(false);
    }
  };

  const handleRequestConvalidation = async (e: FormEvent) => {
    e.preventDefault();
    if (!convTargetBid) return;
    setSavingConv(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(
        `/api/precontractual/bids/${convTargetBid.id}/convalidations`,
        {
          method: 'POST',
          body: JSON.stringify({
            defectDescription: convDefect,
            requiredEvidence: convEvidence,
            businessDaysGranted: Number(convDays) || 2,
          }),
        },
      );
      const json = (await res.json()) as {
        error?: string;
        classification?: { suggestedClass: string; rationale: string };
      };
      if (!res.ok) throw new Error(json.error || 'No se pudo emitir la convalidación.');
      setBannerSuccess(
        json.classification?.suggestedClass === 'ERROR_FONDO_NO_CONVALIDABLE'
          ? `Detectado ERROR DE FONDO (no convalidable): ${json.classification.rationale}`
          : 'Solicitud de convalidación Art. 79 emitida y notificada con plazo legal.',
      );
      setConvTargetBid(null);
      setConvDefect('');
      setConvEvidence('');
      await loadOverview(activeProc?.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error emitiendo convalidación.');
    } finally {
      setSavingConv(false);
    }
  };

  const handleRespondConvalidation = async (convId: number) => {
    const responseText = supplierRespText[convId]?.trim() ?? '';
    const evidenceRef = supplierRespRef[convId]?.trim() ?? '';
    if (responseText.length < 10 || evidenceRef.length < 3) {
      setBannerError('Ingresa el descargo técnico y el código/nombre del anexo de respaldo.');
      return;
    }
    setRespondingConvId(convId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/precontractual/convalidations/${convId}/respond`, {
        method: 'POST',
        body: JSON.stringify({
          supplierResponseText: responseText,
          supplierEvidenceRef: evidenceRef,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo enviar la respuesta.');
      setBannerSuccess('Respuesta de convalidación registrada y sellada con SHA-256.');
      await loadOverview(activeProc?.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error respondiendo convalidación.');
    } finally {
      setRespondingConvId(null);
    }
  };

  const handleDecideConvalidation = async (
    convId: number,
    decision: 'ACCEPTED' | 'REJECTED_UNCORRECTED',
  ) => {
    const note =
      decisionNotes[convId]?.trim() ||
      (decision === 'ACCEPTED'
        ? 'Documentación subsanada dentro del término legal Art. 79 sin alterar el contenido esencial.'
        : 'Error no subsanado dentro del término otorgado por la Comisión Técnica.');
    setDecidingConvId(convId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/precontractual/convalidations/${convId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, commissionDecisionNote: note }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo resolver la convalidación.');
      setBannerSuccess(
        decision === 'ACCEPTED'
          ? 'Convalidación aceptada; oferta habilitada para calificación.'
          : 'Convalidación rechazada; oferta inhabilitada con trazabilidad.',
      );
      await loadOverview(activeProc?.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error resolviendo convalidación.');
    } finally {
      setDecidingConvId(null);
    }
  };

  const handleIssueAct = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeProc) return;
    setSavingAct(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const members = membersCsv
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length >= 3);
      const res = await authFetch(
        `/api/precontractual/processes/${activeProc.id}/qualification-act`,
        {
          method: 'POST',
          body: JSON.stringify({
            actNumber,
            commissionChairName: chairName,
            commissionMembers: members.length > 0 ? members : ['Secretario de Comisión Técnica'],
            recommendation,
            recommendedBidId:
              recommendation === 'ADJUDICAR' && recommendedBidId
                ? Number(recommendedBidId)
                : null,
            legalMotivation,
          }),
        },
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo emitir el Acta de Calificación.');
      setBannerSuccess(
        `Acta ${actNumber.toUpperCase()} emitida y sellada criptográficamente (SHA-256). Ya puedes descargar el .docx.`,
      );
      setShowNewAct(false);
      await loadOverview(activeProc.id);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error emitiendo Acta.');
    } finally {
      setSavingAct(false);
    }
  };

  const handleDownloadActDocx = async (actId: number, num: string) => {
    setBannerError(null);
    try {
      const res = await authFetch(`/api/precontractual/qualification-acts/${actId}/docx`);
      if (!res.ok) throw new Error('No se pudo descargar el Acta de Calificación.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Acta_Calificacion_${num}.docx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando Word.');
    }
  };

  const qualifiedBids = (overview?.bids ?? []).filter(
    (b) => b.status === 'QUALIFIED' || b.status === 'RECOMMENDED_AWARD',
  );

  return (
    <div className="space-y-6">
      {/* Cabecera */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {isSupplierSide
              ? 'Fase Precontractual: Aclaraciones y Convalidación (Art. 72 / 79)'
              : 'Comisión Técnica: Preguntas, Convalidación (Art. 79) y Calificación'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {isSupplierSide
              ? 'Formula consultas en etapa de preguntas, responde convalidaciones de errores de forma en plazo legal y descarga las actas públicas selladas.'
              : 'Gestiona la Comisión Técnica (Art. 18 RGLOSNCP): responde aclaraciones sin alterar el objeto (Art. 72), tramita convalidaciones de 2 a 5 días hábiles (Art. 79) y emite Actas de Calificación (.docx).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {overview && overview.processes.length > 0 && (
            <select
              aria-label="Seleccionar expediente precontractual"
              value={selectedProcessId ?? ''}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setSelectedProcessId(nextId);
                void loadOverview(nextId);
              }}
              className="max-w-xs rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900"
            >
              {overview.processes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {p.title.slice(0, 44)}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void loadOverview()}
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

      {loading && !overview ? (
        <div className="space-y-3">
          <div className="h-24 animate-pulse rounded-lg bg-slate-200" />
          <div className="h-52 animate-pulse rounded-lg bg-slate-200" />
        </div>
      ) : !activeProc ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center space-y-1.5">
          <Gavel className="mx-auto h-6 w-6 text-slate-400" />
          <p className="text-sm font-semibold text-slate-900">
            No existen expedientes disponibles en Fase Precontractual
          </p>
          <p className="text-xs text-slate-500">
            Crea un expediente en Expedientes y SoD (o recibe una invitación/participación como
            oferente) para gestionar preguntas, convalidaciones y calificación.
          </p>
        </div>
      ) : (
        <>
          {/* Resumen del Expediente + KPIs */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <p className="text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-900">{activeProc.code}</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span>{activeProc.procedureLabel}</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="font-mono">CPC {activeProc.cpcCode}</span>
                </p>
                <h2 className="mt-1 text-base font-semibold text-slate-900">{activeProc.title}</h2>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-slate-500">Presupuesto Referencial</p>
                <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  {formatUsd(activeProc.budgetUsd)}
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <p className="text-xs text-slate-500">Preguntas y Aclaraciones</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {overview!.summary.questionsTotal}
                </p>
                <p className="text-xs text-slate-500">
                  {overview!.summary.questionsPending} pendientes
                  {overview!.summary.questionsWithObjectWarning > 0
                    ? ` · ${overview!.summary.questionsWithObjectWarning} alerta Art. 72`
                    : ''}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Ofertas Recibidas / Habilitadas</p>
                <p className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                  {overview!.summary.bidsQualified} / {overview!.summary.bidsReceived}
                </p>
                <p className="text-xs text-slate-500">
                  {overview!.summary.bidsDisqualified} inhabilitada(s)
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Convalidaciones Art. 79</p>
                <p className="mt-1 font-mono text-lg font-bold text-amber-700 tabular-nums">
                  {overview!.summary.convalidationsOpen}
                </p>
                <p className="text-xs text-slate-500">Abiertas (2 a 5 días hábiles)</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Actas de Calificación</p>
                <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                  {overview!.summary.actsIssued}
                </p>
                <p className="text-xs text-slate-500">Selladas SHA-256</p>
              </div>
            </div>
          </div>

          {/* Pestañas */}
          <div className="flex flex-wrap gap-6 border-b border-slate-200">
            <button
              type="button"
              onClick={() => setTab('qa')}
              className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'qa'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <MessageSquare className="h-4 w-4" />
              Preguntas y Aclaraciones (Art. 72)
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                ({overview!.summary.questionsTotal})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('bids')}
              className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'bids'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <ClipboardList className="h-4 w-4" />
              Ofertas, Convalidación (Art. 79) y Calificación
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                ({overview!.summary.bidsReceived})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab('acts')}
              className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'acts'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Gavel className="h-4 w-4" />
              Acta de Calificación y Recomendación (Arts. 32–33)
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                ({overview!.summary.actsIssued})
              </span>
            </button>
          </div>

          {/* =============================================================== */}
          {/* TAB 1: PREGUNTAS, RESPUESTAS Y ACLARACIONES (ART. 72)           */}
          {/* =============================================================== */}
          {tab === 'qa' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600">
                  Toda aclaración queda sellada con SHA-256. El motor alerta automáticamente si una
                  respuesta intenta modificar el objeto contractual o el presupuesto referencial.
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleDownloadQaDocx()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Acta Aclaraciones (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewQuestion((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {showNewQuestion ? 'Cerrar' : 'Nueva pregunta / aclaración'}
                  </button>
                </div>
              </div>

              {showNewQuestion && (
                <form
                  onSubmit={(e) => void handleCreateQuestion(e)}
                  className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Categoría</label>
                      <select
                        value={qaCategory}
                        onChange={(e) => setQaCategory(e.target.value as QaCategory)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {(Object.keys(QA_CATEGORY_LABELS) as QaCategory[]).map((k) => (
                          <option key={k} value={k}>
                            {QA_CATEGORY_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                    {canManage && (
                      <label className="flex items-center gap-2 self-end pb-2 text-xs font-medium text-slate-700">
                        <input
                          type="checkbox"
                          checked={qaIsOficio}
                          onChange={(e) => setQaIsOficio(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300"
                        />
                        Emitir como aclaración de oficio de la Comisión Técnica
                      </label>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      {qaIsOficio ? 'Tema / numeral del pliego a aclarar' : 'Texto de la pregunta'}
                    </label>
                    <textarea
                      rows={2}
                      required
                      minLength={10}
                      value={qaText}
                      onChange={(e) => setQaText(e.target.value)}
                      placeholder="Formula con precisión el numeral del pliego o especificación técnica…"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  {canManage && qaIsOficio && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Texto de la aclaración oficial (Art. 72 RGLOSNCP)
                      </label>
                      <textarea
                        rows={2}
                        required
                        minLength={10}
                        value={qaOficioAnswer}
                        onChange={(e) => setQaOficioAnswer(e.target.value)}
                        placeholder="Redacta la aclaración oficial sin modificar el objeto ni el presupuesto referencial…"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewQuestion(false)}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingQa}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingQa ? 'Sellando…' : 'Registrar en acta'}
                    </button>
                  </div>
                </form>
              )}

              {overview!.questions.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                  Sin preguntas ni aclaraciones registradas en este expediente.
                </div>
              ) : (
                <div className="space-y-3">
                  {overview!.questions.map((q) => (
                    <article
                      key={q.id}
                      className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            Pregunta #{q.questionNumber}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{QA_CATEGORY_LABELS[q.category as QaCategory] ?? q.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{q.askedByLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              q.status === 'PENDING'
                                ? 'font-medium text-amber-700'
                                : 'font-medium text-emerald-700'
                                }
                          >
                            {QA_STATUS_LABELS[q.status]}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-400">
                          SHA-256: {q.sha256Hash.slice(0, 14)}…
                        </span>
                      </div>

                      <p className="text-sm font-medium text-slate-900">{q.questionText}</p>

                      {q.answerText ? (
                        <div className="rounded-md bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
                          <p className="font-semibold text-slate-900">
                            Respuesta Comisión Técnica ({formatDate(q.answeredAt)}):
                          </p>
                          <p>{q.answerText}</p>
                          {q.modifiesObjectWarning && (
                            <p className="inline-flex items-center gap-1 font-medium text-amber-800 pt-1">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Alerta Art. 72 RGLOSNCP: el texto contiene términos que podrían
                              alterar el objeto o presupuesto referencial.
                            </p>
                          )}
                        </div>
                      ) : canManage ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            value={answerDrafts[q.id] ?? ''}
                            onChange={(e) =>
                              setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                            }
                            placeholder="Redacta la respuesta oficial de la Comisión Técnica…"
                            className="min-w-[260px] flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={answeringId === q.id}
                            onClick={() => void handleAnswerQuestion(q.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Send className="h-3 w-3" />
                            {answeringId === q.id ? 'Guardando…' : 'Responder'}
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">
                          Esperando respuesta oficial de la Comisión Técnica.
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: OFERTAS, CONVALIDACIÓN ART. 79 Y CALIFICACIÓN            */}
          {/* =============================================================== */}
          {tab === 'bids' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600">
                  Evalúa Cumple / No Cumple, asigna puntaje técnico-económico-VAE (sobre 100) y
                  gestiona convalidaciones de errores de forma (2 a 5 días hábiles, Art. 79).
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewBid((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {showNewBid ? 'Cerrar formulario' : 'Registrar oferta recibida'}
                </button>
              </div>

              {showNewBid && (
                <form
                  onSubmit={(e) => void handleCreateBid(e)}
                  className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Registro de oferta presentada en SOCE
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Código</label>
                      <input
                        type="text"
                        required
                        value={bidCode}
                        onChange={(e) => setBidCode(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        RUC Oferente
                      </label>
                      <input
                        type="text"
                        required
                        value={bidRuc}
                        onChange={(e) => setBidRuc(e.target.value.replace(/\D/g, ''))}
                        placeholder="1790012345001"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Razón Social / Oferente
                      </label>
                      <input
                        type="text"
                        required
                        value={bidName}
                        onChange={(e) => setBidName(e.target.value)}
                        placeholder="Consorcio Tecnológico Andino S.A."
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Oferta (USD)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        required
                        value={bidOfferUsd}
                        onChange={(e) => setBidOfferUsd(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="w-40">
                      <label className="block text-xs font-medium text-slate-700">
                        VAE declarado (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        value={bidVaePct}
                        onChange={(e) => setBidVaePct(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setShowNewBid(false)}
                        className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={savingBid}
                        className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        {savingBid ? 'Guardando…' : 'Registrar oferta'}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {/* Tabla de ofertas */}
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Oferta / Oferente</th>
                      <th className="px-4 py-3 text-right">Oferta USD / VAE</th>
                      <th className="px-4 py-3 text-right">Puntaje (/100)</th>
                      <th className="px-4 py-3">Estado</th>
                      {canManage && <th className="px-4 py-3">Acciones Comisión</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {overview!.bids.length === 0 ? (
                      <tr>
                        <td
                          colSpan={canManage ? 5 : 4}
                          className="px-4 py-10 text-center text-xs text-slate-500"
                        >
                          No se han registrado ofertas recibidas todavía en este expediente.
                        </td>
                      </tr>
                    ) : (
                      overview!.bids.map((bid) => (
                        <tr key={bid.id} className="align-top hover:bg-slate-50/50">
                          <td className="px-4 py-3">
                            <p className="text-xs font-semibold text-slate-900">
                              <span className="font-mono">{bid.bidCode}</span> · {bid.supplierName}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              RUC {bid.supplierRuc} · SHA-256: {bid.integritySha256.slice(0, 12)}…
                            </p>
                            {bid.disqualificationReason && (
                              <p className="mt-1 text-[11px] text-red-700">
                                Causal: {bid.disqualificationReason}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <p className="font-semibold text-slate-900">
                              {formatUsd(bid.economicOfferUsd)}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              VAE {bid.vaeDeclaredPct.toFixed(1)}%
                            </p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                            <p className="font-bold text-slate-900">
                              {bid.totalScore.toFixed(2)} / 100
                            </p>
                            <p className="text-[11px] text-slate-500">
                              T:{bid.technicalScore} · E:{bid.economicScore} · V:{bid.vaeBonusScore}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap">
                            <span
                              className={
                                bid.status === 'DISQUALIFIED'
                                  ? 'font-medium text-red-700'
                                  : bid.status === 'QUALIFIED' ||
                                      bid.status === 'RECOMMENDED_AWARD'
                                    ? 'font-medium text-emerald-700'
                                    : bid.status === 'IN_CONVALIDATION'
                                      ? 'font-medium text-amber-700'
                                      : 'font-medium text-slate-700'
                              }
                            >
                              {BID_STATUS_LABELS[bid.status]}
                            </span>
                          </td>
                          {canManage && (
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEvaluationForm(bid)}
                                  className="rounded bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                                >
                                  Calificar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConvTargetBid(bid)}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  Convalidar Art. 79
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Formulario de Evaluación Cumple / No Cumple + Puntaje */}
              {evalTarget && canManage && (
                <form
                  onSubmit={(e) => void handleEvaluateBid(e)}
                  className="space-y-4 rounded-lg border border-slate-300 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Matriz Cumple / No Cumple y Calificación: {evalTarget.bidCode} —{' '}
                    {evalTarget.supplierName}
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-5 text-xs">
                    {[
                      ['Integridad oferta', evalIntegrity, setEvalIntegrity],
                      ['Especif. Técnicas', evalTech, setEvalTech],
                      ['Experiencia mínima', evalExp, setEvalExp],
                      ['Índices financieros', evalFin, setEvalFin],
                      ['Umbral VAE', evalVae, setEvalVae],
                    ].map(([label, val, setter]) => (
                      <label
                        key={label as string}
                        className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 font-medium text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={val as boolean}
                          onChange={(e) =>
                            (setter as (v: boolean) => void)(e.target.checked)
                          }
                          className="h-4 w-4 rounded border-slate-300"
                        />
                        {label as string}
                      </label>
                    ))}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Puntaje Técnico (máx. 60)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="60"
                        value={evalTechScore}
                        onChange={(e) => setEvalTechScore(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Puntaje Económico (máx. 30)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="30"
                        value={evalEconScore}
                        onChange={(e) => setEvalEconScore(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Bonificación VAE (máx. 10)
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        max="10"
                        value={evalVaeScore}
                        onChange={(e) => setEvalVaeScore(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Observaciones técnicas de evaluación
                    </label>
                    <input
                      type="text"
                      value={evalNotes}
                      onChange={(e) => setEvalNotes(e.target.value)}
                      placeholder="Verificación de anexos, experiencia general/específica y parámetros del pliego…"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEvalTarget(null)}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingEval}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingEval ? 'Guardando…' : 'Guardar y sellar calificación'}
                    </button>
                  </div>
                </form>
              )}

              {/* Formulario de Solicitud de Convalidación Art. 79 */}
              {convTargetBid && canManage && (
                <form
                  onSubmit={(e) => void handleRequestConvalidation(e)}
                  className="space-y-4 rounded-lg border border-slate-300 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Solicitar Convalidación de Errores (Art. 79 RGLOSNCP): {convTargetBid.bidCode}{' '}
                    — {convTargetBid.supplierName}
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700">
                        Descripción del error detectado
                      </label>
                      <input
                        type="text"
                        required
                        minLength={10}
                        value={convDefect}
                        onChange={(e) => setConvDefect(e.target.value)}
                        placeholder="Ej. Certificado de experiencia en folio 18 ilegible; se requiere copia legible sin alterar monto"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Término legal (2–5 días hábiles)
                      </label>
                      <select
                        value={convDays}
                        onChange={(e) => setConvDays(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="2">2 días hábiles (mínimo Art. 79)</option>
                        <option value="3">3 días hábiles</option>
                        <option value="4">4 días hábiles</option>
                        <option value="5">5 días hábiles (máximo Art. 79)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Evidencia o documento de respaldo requerido al oferente
                    </label>
                    <input
                      type="text"
                      required
                      minLength={6}
                      value={convEvidence}
                      onChange={(e) => setConvEvidence(e.target.value)}
                      placeholder="Ej. Copia legible del acta entrega-recepción definitiva o certificado firmado electrónicamente"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConvTargetBid(null)}
                      className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={savingConv}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingConv ? 'Emitiendo…' : 'Emitir solicitud Art. 79'}
                    </button>
                  </div>
                </form>
              )}

              {/* Lista de Convalidaciones Art. 79 */}
              {overview!.convalidations.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Convalidaciones de Errores Art. 79 ({overview!.convalidations.length})
                  </h3>
                  {overview!.convalidations.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {c.convalidationNumber}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-medium text-slate-800">
                            {c.bidCode} ({c.supplierName})
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span
                            className={
                              c.errorClass === 'ERROR_FONDO_NO_CONVALIDABLE'
                                ? 'font-medium text-red-700'
                                : 'font-medium text-slate-700'
                            }
                          >
                            {CONVALIDATION_CLASS_LABELS[c.errorClass]}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {CONVALIDATION_STATUS_LABELS[c.effectiveStatus]} · Vence:{' '}
                          {formatDate(c.dueAt)}
                        </span>
                      </div>

                      <p className="text-slate-800">
                        <span className="font-medium">Observación:</span> {c.defectDescription}
                      </p>
                      <p className="text-slate-600">
                        <span className="font-medium">Respaldo solicitado:</span>{' '}
                        {c.requiredEvidence}
                      </p>

                      {c.supplierResponseText && (
                        <div className="rounded bg-slate-50 px-3 py-2 text-slate-700">
                          <p className="font-medium text-slate-900">
                            Descargo del oferente ({formatDate(c.respondedAt)}) · Anexo:{' '}
                            <span className="font-mono">{c.supplierEvidenceRef}</span>
                          </p>
                          <p className="mt-0.5">{c.supplierResponseText}</p>
                        </div>
                      )}

                      {c.commissionDecisionNote && (
                        <p className="inline-flex items-center gap-1.5 text-slate-700">
                          {c.effectiveStatus === 'ACCEPTED' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          ) : (
                            <ShieldAlert className="h-3.5 w-3.5 text-red-700" />
                          )}
                          Decisión Comisión: {c.commissionDecisionNote}
                        </p>
                      )}

                      {/* Respuesta del oferente */}
                      {c.canSupplierRespond &&
                        (c.effectiveStatus === 'REQUESTED' ||
                          c.effectiveStatus === 'RESPONDED') && (
                          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                            <input
                              type="text"
                              value={supplierRespText[c.id] ?? ''}
                              onChange={(e) =>
                                setSupplierRespText((prev) => ({
                                  ...prev,
                                  [c.id]: e.target.value,
                                }))
                              }
                              placeholder="Descargo técnico de convalidación del oferente…"
                              className="min-w-[220px] flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                            <input
                              type="text"
                              value={supplierRespRef[c.id] ?? ''}
                              onChange={(e) =>
                                setSupplierRespRef((prev) => ({
                                  ...prev,
                                  [c.id]: e.target.value,
                                }))
                              }
                              placeholder="Ref. anexo (ej. ANEXO-CONV-01.pdf)"
                              className="w-56 rounded border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                            />
                            <button
                              type="button"
                              disabled={respondingConvId === c.id}
                              onClick={() => void handleRespondConvalidation(c.id)}
                              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                            >
                              {respondingConvId === c.id ? 'Enviando…' : 'Registrar descargo'}
                            </button>
                          </div>
                        )}

                      {/* Decisión Comisión Técnica */}
                      {canManage &&
                        (c.effectiveStatus === 'REQUESTED' ||
                          c.effectiveStatus === 'RESPONDED' ||
                          c.effectiveStatus === 'EXPIRED') && (
                          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2.5">
                            <input
                              type="text"
                              value={decisionNotes[c.id] ?? ''}
                              onChange={(e) =>
                                setDecisionNotes((prev) => ({ ...prev, [c.id]: e.target.value }))
                              }
                              placeholder="Motivación de la Comisión Técnica sobre la subsanación…"
                              className="min-w-[220px] flex-1 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                            <button
                              type="button"
                              disabled={decidingConvId === c.id}
                              onClick={() => void handleDecideConvalidation(c.id, 'ACCEPTED')}
                              className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
                            >
                              Aceptar convalidación
                            </button>
                            <button
                              type="button"
                              disabled={decidingConvId === c.id}
                              onClick={() =>
                                void handleDecideConvalidation(c.id, 'REJECTED_UNCORRECTED')
                              }
                              className="rounded border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                            >
                              Rechazar / Inhabilitar
                            </button>
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: ACTA DE CALIFICACIÓN Y RECOMENDACIÓN (ARTS. 32–33)       */}
          {/* =============================================================== */}
          {tab === 'acts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-600">
                  Emite el Acta de Calificación y Recomendación expresa para la Máxima Autoridad
                  (Adjudicación Art. 32, Desierto Art. 33 o Cancelación Art. 34) con sello SHA-256.
                </p>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setShowNewAct((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <FileCheck2 className="h-3.5 w-3.5" />
                    {showNewAct ? 'Cerrar formulario' : 'Emitir Acta de Calificación'}
                  </button>
                )}
              </div>

              {showNewAct && canManage && (
                <form
                  onSubmit={(e) => void handleIssueAct(e)}
                  className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Nueva Acta de Calificación y Recomendación (Art. 18 RGLOSNCP)
                  </h3>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Número de Acta
                      </label>
                      <input
                        type="text"
                        required
                        value={actNumber}
                        onChange={(e) => setActNumber(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Presidente de Comisión Técnica
                      </label>
                      <input
                        type="text"
                        required
                        value={chairName}
                        onChange={(e) => setChairName(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Recomendación legal
                      </label>
                      <select
                        value={recommendation}
                        onChange={(e) =>
                          setRecommendation(e.target.value as PrecontractualRecommendation)
                        }
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {(
                          Object.keys(RECOMMENDATION_LABELS) as PrecontractualRecommendation[]
                        ).map((k) => (
                          <option key={k} value={k}>
                            {RECOMMENDATION_LABELS[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Miembros de Comisión (separados por coma)
                      </label>
                      <input
                        type="text"
                        required
                        value={membersCsv}
                        onChange={(e) => setMembersCsv(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    {recommendation === 'ADJUDICAR' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Oferta habilitada recomendada
                        </label>
                        <select
                          required
                          value={recommendedBidId}
                          onChange={(e) => setRecommendedBidId(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="">Selecciona oferta habilitada…</option>
                          {qualifiedBids.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.bidCode} · {b.supplierName} ({formatUsd(b.economicOfferUsd)} ·{' '}
                              {b.totalScore.toFixed(1)}/100)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Motivación técnica y jurídica
                    </label>
                    <textarea
                      rows={3}
                      required
                      minLength={20}
                      value={legalMotivation}
                      onChange={(e) => setLegalMotivation(e.target.value)}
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
                      disabled={savingAct}
                      className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingAct ? 'Sellando acta…' : 'Emitir y sellar Acta (.docx)'}
                    </button>
                  </div>
                </form>
              )}

              {overview!.acts.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                  Aún no se han emitido Actas de Calificación y Recomendación para este expediente.
                </div>
              ) : (
                <div className="space-y-3">
                  {overview!.acts.map((act) => (
                    <article
                      key={act.id}
                      className="rounded-lg border border-slate-200 bg-white p-5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs text-slate-500">
                            <span className="font-mono font-semibold text-slate-900">
                              {act.actNumber}
                            </span>
                            <span className="mx-2 text-slate-300">·</span>
                            <span>Presidente: {act.commissionChairName}</span>
                            <span className="mx-2 text-slate-300">·</span>
                            <span>{formatDate(act.issuedAt)}</span>
                          </p>
                          <h3 className="mt-1 text-sm font-semibold text-slate-900">
                            {RECOMMENDATION_LABELS[act.recommendation]}
                          </h3>
                          {act.recommendedSupplierName && (
                            <p className="mt-1 text-xs font-medium text-emerald-700">
                              Adjudicatario recomendado: {act.recommendedSupplierName} (RUC{' '}
                              <span className="font-mono">{act.recommendedSupplierRuc}</span>) ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatUsd(act.recommendedAmountUsd ?? 0)}
                              </span>
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDownloadActDocx(act.id, act.actNumber)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Word (.docx)
                        </button>
                      </div>
                      <p className="text-xs text-slate-600">{act.legalMotivation}</p>
                      <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                        Ofertas: {act.totalBidsQualified}/{act.totalBidsReceived} habilitadas ·
                        SHA-256: {act.sha256Hash.slice(0, 20)}…
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}