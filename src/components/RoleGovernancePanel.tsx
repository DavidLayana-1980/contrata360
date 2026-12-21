import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Eye,
  FilePlus2,
  GitBranch,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  SUBMISSION_TYPES,
  SUBROGATION_REASONS,
  type ProcessRoleGraphResponse,
  type SubrogationReasonCode,
} from '../types/governance.ts';
import { ENTITY_AREAS } from '../types/processes.ts';

interface RoleGovernancePanelProps {
  processId: number;
  onChanged?: () => Promise<void>;
}

const PORTAL_ORIGIN_LABELS: Record<string, string> = {
  ENTITY_CONSOLE: 'Consola Entidad',
  INDIVIDUAL_SELF_CLAIM: 'Funcionario por Proceso',
  DELEGATION_CODE: 'Código de Delegación',
  FEDERATION: 'Consolidación LOPDP',
};

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function RoleGovernancePanel({ processId, onChanged }: RoleGovernancePanelProps) {
  const [graph, setGraph] = useState<ProcessRoleGraphResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Entrega append-only SHA-256
  const [subAreaCode, setSubAreaCode] = useState('');
  const [subType, setSubType] = useState(SUBMISSION_TYPES[0].code);
  const [subTitle, setSubTitle] = useState('');
  const [subContent, setSubContent] = useState('');
  const [subAttachment, setSubAttachment] = useState('');
  const [savingSub, setSavingSub] = useState(false);

  // Auto-registro de rol (puente bidireccional)
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimArea, setClaimArea] = useState('COMPRAS_PUBLICAS');
  const [claimRole, setClaimRole] = useState('Analista de Compras Públicas');
  const [claiming, setClaiming] = useState(false);

  // Observación trazable no invasiva
  const [observingSubmissionId, setObservingSubmissionId] = useState<number | null>(null);
  const [obsSeverity, setObsSeverity] = useState<'INFO' | 'RECOMMENDATION' | 'LEGAL_ALERT'>(
    'RECOMMENDATION',
  );
  const [obsText, setObsText] = useState('');
  const [obsCitation, setObsCitation] = useState('');
  const [savingObs, setSavingObs] = useState(false);

  // Subrogación motivada
  const [showSubrogForm, setShowSubrogForm] = useState(false);
  const [outgoingParticipantId, setOutgoingParticipantId] = useState('');
  const [incomingUserId, setIncomingUserId] = useState('');
  const [subrogReason, setSubrogReason] = useState<SubrogationReasonCode>('VACACIONES');
  const [subrogActRef, setSubrogActRef] = useState('');
  const [subrogJust, setSubrogJust] = useState('');
  const [savingSubrog, setSavingSubrog] = useState(false);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/governance/processes/${processId}/graph`);
      const payload = (await res.json()) as ProcessRoleGraphResponse & { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cargar el grafo de roles.');
      setGraph(payload);

      if (payload.callerPermissions.myActiveAreas.length > 0 && !subAreaCode) {
        setSubAreaCode(payload.callerPermissions.myActiveAreas[0]);
      }
      const firstActiveNode = payload.nodes.find((n) => n.lifecycleStatus === 'ACTIVE');
      if (firstActiveNode && !outgoingParticipantId) {
        setOutgoingParticipantId(String(firstActiveNode.participantId));
      }
      if (payload.availableUsers.length > 0 && !incomingUserId) {
        setIncomingUserId(String(payload.availableUsers[0].userId));
      }
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando grafo de roles.',
      });
    } finally {
      setLoading(false);
    }
  }, [processId, subAreaCode, outgoingParticipantId, incomingUserId]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  const handleVerifyChain = async () => {
    setVerifying(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/processes/${processId}/verify-chain`);
      const payload = (await res.json()) as {
        verification?: { valid: boolean; checkedCount: number; brokenSubmissionIds: number[] };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo verificar la cadena.');
      const v = payload.verification;
      setFeedback({
        type: v?.valid ? 'ok' : 'err',
        text: v?.valid
          ? `Cadena criptográfica SHA-256 verificada con éxito (${v.checkedCount} entregas íntegras sin alteración).`
          : `Alerta de integridad: se detectaron inconsistencias en ${v?.brokenSubmissionIds.length ?? 0} registro(s).`,
      });
      await loadGraph();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error verificando integridad SHA-256.',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleCreateSubmission = async (e: FormEvent) => {
    e.preventDefault();
    if (!subAreaCode) return;
    setSavingSub(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/processes/${processId}/submissions`, {
        method: 'POST',
        body: JSON.stringify({
          areaCode: subAreaCode,
          submissionType: subType,
          title: subTitle.trim(),
          contentText: subContent.trim(),
          attachmentName: subAttachment.trim() || null,
        }),
      });
      const payload = (await res.json()) as {
        submission?: { versionNumber: number; chainSha256: string };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la entrega.');

      setSubTitle('');
      setSubContent('');
      setSubAttachment('');
      setFeedback({
        type: 'ok',
        text: `Entrega v${payload.submission?.versionNumber} sellada con SHA-256 (${payload.submission?.chainSha256.slice(0, 14)}…). El historial anterior permanece inalterable.`,
      });
      await loadGraph();
      await onChanged?.();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error publicando entrega.',
      });
    } finally {
      setSavingSub(false);
    }
  };

  const handleClaimRole = async (e: FormEvent) => {
    e.preventDefault();
    setClaiming(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/processes/${processId}/claim-role`, {
        method: 'POST',
        body: JSON.stringify({
          areaCode: claimArea,
          processRole: claimRole.trim(),
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo vincular tu rol.');
      setShowClaimForm(false);
      setFeedback({
        type: 'ok',
        text: 'Tu rol quedó conectado en el grafo bidireccional con lectura contextual automática.',
      });
      setSubAreaCode(claimArea);
      await loadGraph();
      await onChanged?.();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error registrando rol.',
      });
    } finally {
      setClaiming(false);
    }
  };

  const handleSubmitObservation = async (e: FormEvent) => {
    e.preventDefault();
    if (!observingSubmissionId) return;
    setSavingObs(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/processes/${processId}/observations`, {
        method: 'POST',
        body: JSON.stringify({
          targetSubmissionId: observingSubmissionId,
          severity: obsSeverity,
          observationText: obsText.trim(),
          legalCitation: obsCitation.trim() || null,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la observación.');
      setObservingSubmissionId(null);
      setObsText('');
      setObsCitation('');
      setFeedback({
        type: 'ok',
        text: 'Observación trazable registrada sin alterar el documento ni la responsabilidad del titular del rol.',
      });
      await loadGraph();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error registrando observación.',
      });
    } finally {
      setSavingObs(false);
    }
  };

  const handleExecuteSubrogation = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSubrog(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/processes/${processId}/subrogations`, {
        method: 'POST',
        body: JSON.stringify({
          outgoingParticipantId: Number(outgoingParticipantId),
          incomingUserId: Number(incomingUserId),
          reasonCode: subrogReason,
          administrativeActRef: subrogActRef.trim(),
          justification: subrogJust.trim(),
        }),
      });
      const payload = (await res.json()) as {
        subrogation?: { handoverHash: string };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo ejecutar la subrogación.');
      setShowSubrogForm(false);
      setSubrogActRef('');
      setSubrogJust('');
      setFeedback({
        type: 'ok',
        text: `Subrogación motivada ejecutada (Acta SHA-256 ${payload.subrogation?.handoverHash.slice(0, 14)}…). El historial del titular saliente quedó congelado e intacto.`,
      });
      await loadGraph();
      await onChanged?.();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error ejecutando subrogación.',
      });
    } finally {
      setSavingSubrog(false);
    }
  };

  if (loading && !graph) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">
        Cargando grafo bidireccional de roles y cadena de integridad SHA-256…
      </div>
    );
  }

  if (!graph) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        {feedback?.text || 'No se pudo cargar la gobernanza de roles.'}
      </div>
    );
  }

  const activeNodes = graph.nodes.filter((n) => n.lifecycleStatus === 'ACTIVE');

  return (
    <div className="space-y-6">
      {/* Banda jurídica de No Injerencia e Integridad SHA-256 */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
        <div className="max-w-3xl space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Lock className="h-4 w-4 text-slate-700" />
            <span>Principio de No Injerencia y Trazabilidad Inmutable (Append-Only SHA-256)</span>
          </div>
          <p className="text-xs leading-relaxed text-slate-600">{graph.nonInterferenceLegalBasis}</p>
          <p className="text-xs text-slate-600">
            Solo el <strong className="text-slate-900">titular activo</strong> de cada rol puede
            cargar nuevas versiones de su actuación. La Entidad Pública supervisa en modo lectura y
            puede emitir observaciones trazables o ejecutar una subrogación motivada sin modificar
            jamás registros previos.
          </p>
        </div>

        <div className="flex flex-col items-end gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
              graph.chainIntegrity.valid ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {graph.chainIntegrity.valid ? (
              <ShieldCheck className="h-4 w-4" />
            ) : (
              <ShieldAlert className="h-4 w-4" />
            )}
            {graph.chainIntegrity.valid
              ? `Cadena SHA-256 íntegra (${graph.chainIntegrity.checkedCount} entregas)`
              : 'Alerta de integridad detectada'}
          </span>
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerifyChain()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
            {verifying ? 'Recalculando hashes…' : 'Verificar cadena SHA-256'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* 01. GRAFO BIDIRECCIONAL DE ROLES CONECTADOS */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <GitBranch className="h-4 w-4 text-slate-700" />
              <span>01. Grafo bidireccional de roles del expediente ({graph.nodes.length})</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Tus áreas con escritura exclusiva:{' '}
              <strong className="text-slate-800">
                {graph.callerPermissions.myActiveAreas.length > 0
                  ? graph.callerPermissions.myActiveAreas.join(', ')
                  : 'Solo supervisión / lectura'}
              </strong>{' '}
              · Lectura contextual habilitada sobre {graph.callerPermissions.readableAreas.length}{' '}
              área(s).
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowClaimForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Registrar mi rol en el grafo
            </button>
            {graph.callerPermissions.canSubrogate && activeNodes.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSubrogForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                Subrogación motivada
              </button>
            )}
          </div>
        </div>

        {showClaimForm && (
          <form
            onSubmit={(e) => void handleClaimRole(e)}
            className="border-b border-slate-200 bg-slate-50 px-5 py-4"
          >
            <p className="text-xs font-semibold text-slate-900">
              Vincular tu rol operativo al grafo bidireccional (verificado contra SoD NCI 401-01)
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <select
                value={claimArea}
                onChange={(e) => setClaimArea(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {ENTITY_AREAS.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={claimRole}
                onChange={(e) => setClaimRole(e.target.value)}
                placeholder="Denominación de tu rol en el expediente"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={claiming}
                className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {claiming ? 'Verificando SoD…' : 'Conectar mi rol'}
              </button>
            </div>
          </form>
        )}

        {showSubrogForm && graph.callerPermissions.canSubrogate && (
          <form
            onSubmit={(e) => void handleExecuteSubrogation(e)}
            className="space-y-3 border-b border-slate-200 bg-amber-50/60 px-5 py-4"
          >
            <p className="text-xs font-semibold text-slate-900">
              Ejecutar Subrogación / Reemplazo Motivado de Rol (mantiene intacto el historial del
              titular saliente)
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">Rol / Titular saliente</label>
                <select
                  required
                  value={outgoingParticipantId}
                  onChange={(e) => setOutgoingParticipantId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {activeNodes.map((n) => (
                    <option key={n.participantId} value={n.participantId}>
                      {n.areaLabel} — {n.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Nuevo servidor entrante
                </label>
                <select
                  required
                  value={incomingUserId}
                  onChange={(e) => setIncomingUserId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {graph.availableUsers.map((u) => (
                    <option key={u.userId} value={u.userId}>
                      {u.fullName} ({u.email})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Causal de subrogación</label>
                <select
                  value={subrogReason}
                  onChange={(e) => setSubrogReason(e.target.value as SubrogationReasonCode)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {SUBROGATION_REASONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  N.° Acción de Personal / Memorando
                </label>
                <input
                  type="text"
                  required
                  value={subrogActRef}
                  onChange={(e) => setSubrogActRef(e.target.value)}
                  placeholder="Ej. MEM-GTH-2026-0412"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700">
                  Justificación motivada (mín. 20 caracteres, se sella con SHA-256)
                </label>
                <input
                  type="text"
                  required
                  minLength={20}
                  value={subrogJust}
                  onChange={(e) => setSubrogJust(e.target.value)}
                  placeholder="Detalla el motivo legal/administrativo de la transferencia de titularidad…"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSubrogForm(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingSubrog}
                className="rounded-md bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingSubrog ? 'Ejecutando traspaso…' : 'Confirmar subrogación motivada'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-4 py-3">Rol / Área</th>
                <th className="px-4 py-3">Responsable</th>
                <th className="px-4 py-3">Origen</th>
                <th className="px-4 py-3">Estado y Permiso</th>
                <th className="px-4 py-3 text-right">Entregas / Último SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {graph.nodes.map((node) => (
                <tr key={node.participantId} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3">
                    <p className="text-xs font-semibold text-slate-900">{node.areaLabel}</p>
                    <p className="text-xs text-slate-500">{node.processRole}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-xs font-medium text-slate-900">
                      {node.fullName}
                      {node.isCurrentUser && (
                        <span className="ml-1.5 font-mono text-[11px] text-emerald-700">(Tú)</span>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {node.email}
                      {node.cedula ? ` · CI ${node.cedula}` : ''}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {PORTAL_ORIGIN_LABELS[node.assignedFromPortal] || node.assignedFromPortal}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {node.lifecycleStatus === 'ACTIVE' ? (
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Titular activo
                        </span>
                        <p className="text-[11px] text-slate-500">
                          {node.canWrite
                            ? 'Escritura append-only habilitada'
                            : node.canReadContext
                              ? 'Lectura contextual (sin edición)'
                              : 'Fuera de tu alcance contextual'}
                        </p>
                      </div>
                    ) : (
                      <span className="text-slate-500">
                        {node.lifecycleStatus === 'SUBROGATED' ? 'Subrogado (congelado)' : node.lifecycleStatus}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                    <p className="font-medium text-slate-900">
                      {node.submissionCount} ver. {node.latestVersionNumber > 0 ? `(v${node.latestVersionNumber})` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {node.latestChainSha256 ? `${node.latestChainSha256.slice(0, 14)}…` : 'Sin entregas'}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {graph.contextEdges.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3">
            <p className="text-xs font-semibold text-slate-800">
              Conexiones activas de lectura contextual en este expediente ({graph.contextEdges.length})
            </p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600">
              {graph.contextEdges.map((edge) => (
                <span key={`${edge.readerAreaCode}-${edge.sourceAreaCode}`}>
                  <strong className="text-slate-800">{edge.readerAreaLabel}</strong> → lee{' '}
                  <span className="font-medium text-slate-700">{edge.sourceAreaLabel}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 02. ENTREGAS APPEND-ONLY VERSIONADAS + PUBLICADOR DEL TITULAR */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              02. Entregas versionadas visibles por contexto ({graph.submissions.length})
            </h3>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
              <Eye className="h-3.5 w-3.5" />
              Solo lectura en roles ajenos
            </span>
          </div>

          {graph.submissions.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
              Aún no se han cargado entregas versionadas visibles para tu rol en este expediente.
            </div>
          ) : (
            <div className="space-y-4">
              {graph.submissions.map((sub) => {
                const subObs = graph.observations.filter((o) => o.targetSubmissionId === sub.id);
                return (
                  <article key={sub.id} className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          {sub.areaLabel} · <span className="font-mono">v{sub.versionNumber}</span> ·{' '}
                          {sub.submissionType}
                        </p>
                        <h4 className="mt-1 text-sm font-semibold text-slate-900">{sub.title}</h4>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatDateTime(sub.createdAt)}
                      </span>
                    </div>

                    <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-700">
                      {sub.contentText}
                    </p>

                    {sub.attachmentName && (
                      <p className="mt-2 font-mono text-[11px] text-slate-600">
                        Anexo referenciado: {sub.attachmentName}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                      <span>
                        Autor: <strong className="text-slate-800">{sub.submittedByName}</strong>
                        {sub.submittedByCedula ? ` (CI ${sub.submittedByCedula})` : ''}
                      </span>
                      <span className="font-mono">SHA-256: {sub.chainSha256.slice(0, 18)}…</span>
                    </div>

                    {/* Observaciones trazables no invasivas */}
                    {subObs.length > 0 && (
                      <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                        {subObs.map((ob) => (
                          <div
                            key={ob.id}
                            className={`rounded-md border px-3 py-2 text-xs ${
                              ob.severity === 'LEGAL_ALERT'
                                ? 'border-red-200 bg-red-50 text-red-900'
                                : 'border-slate-200 bg-slate-50 text-slate-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold">
                                {ob.authorName} · {ob.authorRoleLabel}
                              </span>
                              <span className="font-mono text-slate-500">
                                {formatDateTime(ob.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1">{ob.observationText}</p>
                            {ob.legalCitation && (
                              <p className="mt-1 font-mono text-[11px] text-slate-600">
                                Cita: {ob.legalCitation}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setObservingSubmissionId(observingSubmissionId === sub.id ? null : sub.id)
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" />
                        {observingSubmissionId === sub.id
                          ? 'Cerrar observación'
                          : 'Agregar observación trazable (sin editar)'}
                      </button>
                    </div>

                    {observingSubmissionId === sub.id && (
                      <form
                        onSubmit={(e) => void handleSubmitObservation(e)}
                        className="mt-3 space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-3"
                      >
                        <div className="grid gap-2 sm:grid-cols-2">
                          <select
                            value={obsSeverity}
                            onChange={(e) =>
                              setObsSeverity(
                                e.target.value as 'INFO' | 'RECOMMENDATION' | 'LEGAL_ALERT',
                              )
                            }
                            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="RECOMMENDATION">Recomendación / Mejora</option>
                            <option value="INFO">Nota informativa</option>
                            <option value="LEGAL_ALERT">Alerta normativa</option>
                          </select>
                          <input
                            type="text"
                            value={obsCitation}
                            onChange={(e) => setObsCitation(e.target.value)}
                            placeholder="Cita normativa opcional (ej. DE 193 Art. 44)"
                            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <textarea
                          rows={2}
                          required
                          minLength={10}
                          value={obsText}
                          onChange={(e) => setObsText(e.target.value)}
                          placeholder="Escribe tu observación sin alterar el documento del responsable…"
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={savingObs}
                            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            {savingObs ? 'Registrando…' : 'Registrar observación'}
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Publicador Append-Only del Titular */}
        <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <FilePlus2 className="h-4 w-4 text-slate-700" />
            <span>Cargar entrega versionada de mi rol</span>
          </div>

          {graph.callerPermissions.myActiveAreas.length === 0 ? (
            <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
              <p className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Modo supervisión / no injerencia activo
              </p>
              <p className="mt-1.5 leading-relaxed">
                No figuras como titular activo de ningún rol operativo en este expediente. Por
                resguardo del Art. 99 LOSNCP y Art. 40 LOCGE, no puedes publicar entregas en nombre
                de otro servidor. Puedes dejar observaciones trazables en cualquier versión o
                registrar tu propio rol si te corresponde intervenir.
              </p>
            </div>
          ) : (
            <form onSubmit={(e) => void handleCreateSubmission(e)} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Tu rol activo (escritura exclusiva)
                </label>
                <select
                  value={subAreaCode}
                  onChange={(e) => setSubAreaCode(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {graph.callerPermissions.myActiveAreas.map((code) => {
                    const area = ENTITY_AREAS.find((a) => a.code === code);
                    return (
                      <option key={code} value={code}>
                        {area?.label || code}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Tipo de actuación</label>
                <select
                  value={subType}
                  onChange={(e) => setSubType(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {SUBMISSION_TYPES.map((st) => (
                    <option key={st.code} value={st.code}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Título del documento o actuación
                </label>
                <input
                  type="text"
                  required
                  minLength={4}
                  value={subTitle}
                  onChange={(e) => setSubTitle(e.target.value)}
                  placeholder="Ej. Certificación presupuestaria N.° CP-2026-019"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Contenido técnico / legal de la versión
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  value={subContent}
                  onChange={(e) => setSubContent(e.target.value)}
                  placeholder="Redacta el informe, criterio, verificación o acta. Cada envío genera una nueva versión encadenada SHA-256 sin sobrescribir la anterior…"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Referencia de anexo / archivo firmado (opcional)
                </label>
                <input
                  type="text"
                  value={subAttachment}
                  onChange={(e) => setSubAttachment(e.target.value)}
                  placeholder="Ej. TDR_v2_firmado.pdf"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={savingSub}
                className="w-full rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingSub ? 'Sellando con SHA-256…' : 'Publicar versión inmutable (SHA-256)'}
              </button>
            </form>
          )}
        </section>
      </div>

      {/* 03. HISTORIAL DE SUBROGACIONES MOTIVADAS */}
      {graph.subrogations.length > 0 && (
        <section className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900">
              03. Actas de Subrogación Motivada ({graph.subrogations.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-200">
            {graph.subrogations.map((sr) => (
              <div key={sr.id} className="px-5 py-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-900">
                    {sr.areaLabel}: {sr.outgoingUserName} → {sr.incomingUserName}
                  </p>
                  <span className="font-mono text-slate-500">{formatDateTime(sr.createdAt)}</span>
                </div>
                <p className="mt-1 text-slate-700">
                  <strong>{sr.reasonLabel}</strong> · Acto:{' '}
                  <span className="font-mono">{sr.administrativeActRef}</span>
                </p>
                <p className="mt-1 text-slate-600">{sr.justification}</p>
                <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                  Ejecutado por {sr.executedByName} · Sello de traspaso SHA-256:{' '}
                  {sr.handoverHash.slice(0, 20)}…
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}