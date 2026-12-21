import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  CheckCircle2,
  Eye,
  GitMerge,
  Lock,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  ContextMatrixRuleItem,
  DiscoverableIndividualProcess,
  FederationRequestItem,
} from '../types/governance.ts';
import { ENTITY_AREAS } from '../types/processes.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';

interface FederationConsentPanelProps {
  data: WorkspaceBootstrap;
  onRefreshWorkspace: () => Promise<void>;
}

type GovernanceTab = 'consent_inbox' | 'entity_discover' | 'context_matrix';

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function FederationConsentPanel({
  data,
  onRefreshWorkspace,
}: FederationConsentPanelProps) {
  const { mode, activeOrgId } = data.activeContext;
  const activeEntity = data.memberships.find(
    (m) => m.organizationId === activeOrgId && m.type === 'ENTITY',
  );
  const canUseEntityFederation =
    data.entityPortalEnabled && mode === 'ENTITY_MULTIAREA' && Boolean(activeEntity?.isOrgAdmin);

  const [tab, setTab] = useState<GovernanceTab>(
    canUseEntityFederation ? 'entity_discover' : 'consent_inbox',
  );
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Bandeja LOPDP (Funcionario)
  const [myRequests, setMyRequests] = useState<FederationRequestItem[]>([]);
  const [lopdpLegalBasis, setLopdpLegalBasis] = useState('');
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [consentChecks, setConsentChecks] = useState<Record<number, boolean>>({});
  const [decisionNotes, setDecisionNotes] = useState<Record<number, string>>({});
  const [respondingId, setRespondingId] = useState<number | null>(null);

  // Descubrimiento Entidad Pública
  const [discoverable, setDiscoverable] = useState<DiscoverableIndividualProcess[]>([]);
  const [sentRequests, setSentRequests] = useState<FederationRequestItem[]>([]);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [requestingProcId, setRequestingProcId] = useState<number | null>(null);
  const [reqActRef, setReqActRef] = useState('');
  const [reqMessage, setReqMessage] = useState('');
  const [sendingReq, setSendingReq] = useState(false);

  // Matriz de lectura contextual
  const [matrixRules, setMatrixRules] = useState<ContextMatrixRuleItem[]>([]);
  const [matrixFilterArea, setMatrixFilterArea] = useState<string>('ALL');
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [editReader, setEditReader] = useState('ADMINISTRADOR_CONTRATO');
  const [editSource, setEditSource] = useState('REQUIRENTE');
  const [editCanRead, setEditCanRead] = useState(true);
  const [editRationale, setEditRationale] = useState('');
  const [savingMatrix, setSavingMatrix] = useState(false);

  const loadInbox = useCallback(async () => {
    setLoadingInbox(true);
    try {
      const res = await authFetch('/api/governance/federation/my-requests');
      const payload = (await res.json()) as {
        requests?: FederationRequestItem[];
        lopdpLegalBasis?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cargar tu bandeja LOPDP.');
      setMyRequests(payload.requests ?? []);
      if (payload.lopdpLegalBasis) setLopdpLegalBasis(payload.lopdpLegalBasis);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando solicitudes LOPDP.',
      });
    } finally {
      setLoadingInbox(false);
    }
  }, []);

  const loadDiscover = useCallback(async () => {
    if (!activeEntity || !canUseEntityFederation) return;
    setLoadingDiscover(true);
    try {
      const res = await authFetch(
        `/api/governance/federation/discover/${activeEntity.organizationId}`,
      );
      const payload = (await res.json()) as {
        discoverable?: DiscoverableIndividualProcess[];
        sentRequests?: FederationRequestItem[];
        lopdpLegalBasis?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo consultar expedientes por RUC.');
      setDiscoverable(payload.discoverable ?? []);
      setSentRequests(payload.sentRequests ?? []);
      if (payload.lopdpLegalBasis) setLopdpLegalBasis(payload.lopdpLegalBasis);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error descubriendo expedientes.',
      });
    } finally {
      setLoadingDiscover(false);
    }
  }, [activeEntity, canUseEntityFederation]);

  const loadMatrix = useCallback(async () => {
    setLoadingMatrix(true);
    try {
      const qs = activeEntity ? `?orgId=${activeEntity.organizationId}` : '';
      const res = await authFetch(`/api/governance/context-matrix${qs}`);
      const payload = (await res.json()) as {
        rules?: ContextMatrixRuleItem[];
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cargar la matriz contextual.');
      setMatrixRules(payload.rules ?? []);
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando matriz contextual.',
      });
    } finally {
      setLoadingMatrix(false);
    }
  }, [activeEntity]);

  useEffect(() => {
    void loadInbox();
    void loadMatrix();
    if (canUseEntityFederation) {
      void loadDiscover();
    }
  }, [loadInbox, loadMatrix, loadDiscover, canUseEntityFederation]);

  const handleRespondConsent = async (requestId: number, decision: 'APPROVE' | 'REJECT') => {
    setRespondingId(requestId);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/federation/requests/${requestId}/respond`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          decisionNote: decisionNotes[requestId] || undefined,
          confirmLopdpConsent: decision === 'APPROVE' ? Boolean(consentChecks[requestId]) : true,
        }),
      });
      const payload = (await res.json()) as {
        message?: string;
        consentReceiptHash?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar tu decisión LOPDP.');
      setFeedback({
        type: 'ok',
        text: `${payload.message ?? 'Decisión registrada.'} Recibo SHA-256: ${payload.consentReceiptHash?.slice(0, 18)}…`,
      });
      await loadInbox();
      await onRefreshWorkspace();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error respondiendo solicitud LOPDP.',
      });
    } finally {
      setRespondingId(null);
    }
  };

  const handleSendFederationRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEntity || !requestingProcId) return;
    setSendingReq(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/governance/federation/requests', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeEntity.organizationId,
          processId: requestingProcId,
          administrativeActRef: reqActRef.trim(),
          requestMessage: reqMessage.trim(),
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo enviar la solicitud.');
      setRequestingProcId(null);
      setReqActRef('');
      setReqMessage('');
      setFeedback({
        type: 'ok',
        text: 'Solicitud de consolidación enviada al funcionario. El expediente solo se vinculará cuando otorgue su consentimiento expreso LOPDP.',
      });
      await loadDiscover();
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error enviando solicitud.',
      });
    } finally {
      setSendingReq(false);
    }
  };

  const handleSaveMatrixRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEntity) return;
    setSavingMatrix(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/governance/context-matrix/${activeEntity.organizationId}`, {
        method: 'PUT',
        body: JSON.stringify({
          readerAreaCode: editReader,
          sourceAreaCode: editSource,
          canRead: editCanRead,
          rationale: editRationale.trim(),
        }),
      });
      const payload = (await res.json()) as {
        rules?: ContextMatrixRuleItem[];
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar la regla contextual.');
      if (payload.rules) setMatrixRules(payload.rules);
      setEditRationale('');
      setFeedback({
        type: 'ok',
        text: 'Matriz de lectura contextual personalizada para tu entidad.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error actualizando matriz contextual.',
      });
    } finally {
      setSavingMatrix(false);
    }
  };

  const pendingCount = myRequests.filter((r) => r.status === 'PENDING_CONSENT').length;
  const filteredMatrix =
    matrixFilterArea === 'ALL'
      ? matrixRules
      : matrixRules.filter((r) => r.readerAreaCode === matrixFilterArea);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Gobernanza de Roles, Lectura Contextual y Consolidación LOPDP
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Puente bidireccional entre Funcionarios por Proceso y Entidades Públicas con
            consentimiento informado LOPDP, no injerencia y matriz contextual de lectura.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab('consent_inbox')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              tab === 'consent_inbox'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Bandeja LOPDP ({pendingCount} pend.)
          </button>
          {canUseEntityFederation && (
            <button
              type="button"
              onClick={() => setTab('entity_discover')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                tab === 'entity_discover'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Consolidar por RUC ({discoverable.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('context_matrix')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              tab === 'context_matrix'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Matriz de Lectura Contextual
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: BANDEJA DE CONSENTIMIENTO LOPDP DEL FUNCIONARIO */}
      {tab === 'consent_inbox' && (
        <section className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
            <p className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Lock className="h-4 w-4 text-slate-700" />
              Protección de tu trabajo individual y tus datos personales (LOPDP)
            </p>
            <p className="mt-1 leading-relaxed">
              {lopdpLegalBasis ||
                'Ninguna entidad pública puede apropiarse automáticamente de expedientes que creaste de forma individual. Tus borradores personales nunca son visibles. Para expedientes de gestión institucional con RUC de tu entidad, tú decides explícitamente si autorizas la consolidación conservando tu autoría y sellos SHA-256.'}
            </p>
          </div>

          {loadingInbox ? (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-xs text-slate-500">
              Consultando solicitudes de consolidación…
            </div>
          ) : myRequests.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No tienes solicitudes de consolidación institucional pendientes. Cuando tu entidad
              adquiera Contrata 360 y solicite vincular un expediente de gestión institucional con su
              RUC, aparecerá aquí para tu autorización expresa.
            </div>
          ) : (
            <div className="space-y-4">
              {myRequests.map((req) => (
                <article key={req.id} className="rounded-lg border border-slate-200 bg-white p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs text-slate-500">
                        {req.processCode}
                        {req.soceCode ? ` · SOCE ${req.soceCode}` : ''} · RUC {req.entityRuc}
                      </p>
                      <h3 className="mt-1 text-base font-semibold text-slate-900">
                        {req.processTitle}
                      </h3>
                      <p className="mt-1 text-xs text-slate-600">
                        Solicitado por <strong className="text-slate-900">{req.organizationName}</strong>{' '}
                        ({req.requestedByName}) · Acto:{' '}
                        <span className="font-mono">{req.administrativeActRef}</span>
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        req.status === 'APPROVED_CONSOLIDATED'
                          ? 'text-emerald-700'
                          : req.status === 'REJECTED'
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {req.status === 'PENDING_CONSENT'
                        ? 'Pendiente de tu consentimiento'
                        : req.status === 'APPROVED_CONSOLIDATED'
                          ? 'Consolidado con consentimiento'
                          : 'Rechazado'}
                    </span>
                  </div>

                  <p className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                    {req.requestMessage}
                  </p>

                  {req.status === 'PENDING_CONSENT' ? (
                    <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                      <label className="flex items-start gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(consentChecks[req.id])}
                          onChange={(e) =>
                            setConsentChecks((prev) => ({ ...prev, [req.id]: e.target.checked }))
                          }
                          className="mt-0.5 h-4 w-4 rounded border-slate-300"
                        />
                        <span>
                          Otorgo mi consentimiento libre, específico e informado (LOPDP Arts. 7 y 8)
                          para consolidar este expediente institucional bajo la entidad{' '}
                          <strong>{req.organizationName}</strong>, preservando mi autoría histórica,
                          mis sellos SHA-256 y el principio de no injerencia.
                        </span>
                      </label>

                      <input
                        type="text"
                        value={decisionNotes[req.id] ?? ''}
                        onChange={(e) =>
                          setDecisionNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="Nota opcional para la constancia de consentimiento…"
                        className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                      />

                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          disabled={respondingId === req.id}
                          onClick={() => void handleRespondConsent(req.id, 'REJECT')}
                          className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Rechazar solicitud
                        </button>
                        <button
                          type="button"
                          disabled={respondingId === req.id || !consentChecks[req.id]}
                          onClick={() => void handleRespondConsent(req.id, 'APPROVE')}
                          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {respondingId === req.id
                            ? 'Consolidando…'
                            : 'Autorizar consolidación (LOPDP)'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                      <span>Respondido: {formatShortDate(req.respondedAt)}</span>
                      {req.consentReceiptHash && (
                        <span className="font-mono">
                          Recibo LOPDP SHA-256: {req.consentReceiptHash.slice(0, 20)}…
                        </span>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 2: DESCUBRIMIENTO Y SOLICITUD DE CONSOLIDACIÓN (ENTIDAD PÚBLICA) */}
      {tab === 'entity_discover' && canUseEntityFederation && activeEntity && (
        <section className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Building2 className="h-4 w-4 text-slate-700" />
              <span>
                Expedientes individuales detectados con RUC {activeEntity.ruc} ({discoverable.length})
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Solo se muestran metadatos mínimos de expedientes marcados como{' '}
              <strong>Gestión institucional oficial</strong>. Los borradores personales nunca se
              exponen. El contenido completo solo se integra cuando el servidor aprueba tu solicitud
              bajo la LOPDP.
            </p>

            {loadingDiscover ? (
              <p className="mt-4 text-xs text-slate-500">Buscando expedientes por RUC…</p>
            ) : discoverable.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">
                No existen expedientes individuales pendientes de consolidar para el RUC{' '}
                <span className="font-mono">{activeEntity.ruc}</span>.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200">
                {discoverable.map((item) => (
                  <div key={item.processId} className="py-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-mono text-xs text-slate-500">
                          {item.code}
                          {item.soceCode ? ` · ${item.soceCode}` : ''} · CPC {item.cpcCode} · USD{' '}
                          {item.budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                        </p>
                        <p className="mt-1 text-sm font-semibold text-slate-900">{item.title}</p>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Titular: {item.ownerName} ({item.ownerEmailMasked}) · Áreas:{' '}
                          {item.participantAreas.join(', ') || 'Requirente'} · {item.submissionCount}{' '}
                          entrega(s) SHA-256
                        </p>
                      </div>

                      {item.existingRequestStatus === 'PENDING_CONSENT' ? (
                        <span className="text-xs font-medium text-amber-700">
                          Solicitud LOPDP enviada (en espera)
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setRequestingProcId(
                              requestingProcId === item.processId ? null : item.processId,
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          <GitMerge className="h-3.5 w-3.5" />
                          Solicitar consolidación LOPDP
                        </button>
                      )}
                    </div>

                    {requestingProcId === item.processId && (
                      <form
                        onSubmit={(e) => void handleSendFederationRequest(e)}
                        className="mt-3 space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4"
                      >
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Resolución o Memorando de solicitud
                            </label>
                            <input
                              type="text"
                              required
                              minLength={4}
                              value={reqActRef}
                              onChange={(e) => setReqActRef(e.target.value)}
                              placeholder="Ej. MEM-DCP-2026-0084"
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Motivo y alcance de integración
                            </label>
                            <input
                              type="text"
                              required
                              minLength={15}
                              value={reqMessage}
                              onChange={(e) => setReqMessage(e.target.value)}
                              placeholder="Solicitamos consolidar este expediente institucional al repositorio oficial de la entidad…"
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setRequestingProcId(null)}
                            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            disabled={sendingReq}
                            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            <Send className="h-3.5 w-3.5" />
                            {sendingReq ? 'Enviando…' : 'Enviar solicitud al funcionario'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {sentRequests.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Historial de solicitudes emitidas ({sentRequests.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">Expediente</th>
                      <th className="px-4 py-2.5">Titular</th>
                      <th className="px-4 py-2.5">Acto</th>
                      <th className="px-4 py-2.5">Estado</th>
                      <th className="px-4 py-2.5">Recibo LOPDP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {sentRequests.map((sr) => (
                      <tr key={sr.id}>
                        <td className="px-4 py-2.5">
                          <p className="font-mono font-medium text-slate-900">{sr.processCode}</p>
                          <p className="text-slate-600">{sr.processTitle}</p>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{sr.targetUserName}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">
                          {sr.administrativeActRef}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{sr.status}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {sr.consentReceiptHash ? `${sr.consentReceiptHash.slice(0, 16)}…` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: MATRIZ DE LECTURA CONTEXTUAL */}
      {tab === 'context_matrix' && (
        <section className="space-y-6">
          {canUseEntityFederation && activeEntity && (
            <form
              onSubmit={(e) => void handleSaveMatrixRule(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-slate-700" />
                <span>Personalizar lectura contextual para {activeEntity.name}</span>
              </div>
              <p className="text-xs text-slate-600">
                Define qué áreas pueden consultar entregas de otras áreas para ejercer su función sin
                habilitar edición cruzada. Auditoría Interna siempre conserva lectura posterior (LOCGE
                Art. 14).
              </p>
              <div className="grid gap-3 md:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Área lectora</label>
                  <select
                    value={editReader}
                    onChange={(e) => setEditReader(e.target.value)}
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
                  <label className="block text-xs font-medium text-slate-700">
                    Área fuente a leer
                  </label>
                  <select
                    value={editSource}
                    onChange={(e) => setEditSource(e.target.value)}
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
                  <label className="block text-xs font-medium text-slate-700">Permiso</label>
                  <select
                    value={editCanRead ? 'ALLOW' : 'DENY'}
                    onChange={(e) => setEditCanRead(e.target.value === 'ALLOW')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs"
                  >
                    <option value="ALLOW">Permitir lectura contextual</option>
                    <option value="DENY">Restringir lectura</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Justificación operativa
                  </label>
                  <input
                    type="text"
                    required
                    minLength={5}
                    value={editRationale}
                    onChange={(e) => setEditRationale(e.target.value)}
                    placeholder="Motivo funcional de la regla…"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingMatrix}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingMatrix ? 'Guardando…' : 'Guardar regla institucional'}
                </button>
              </div>
            </form>
          )}

          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Eye className="h-4 w-4 text-slate-700" />
                <span>Matriz efectiva de lectura contextual ({filteredMatrix.length} reglas)</span>
              </div>
              <select
                value={matrixFilterArea}
                onChange={(e) => setMatrixFilterArea(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="ALL">Todas las áreas lectoras</option>
                {ENTITY_AREAS.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            {loadingMatrix ? (
              <div className="p-6 text-xs text-slate-500">Cargando matriz contextual…</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-2.5">Área lectora</th>
                      <th className="px-4 py-2.5">Puede consultar entregas de</th>
                      <th className="px-4 py-2.5">Acceso</th>
                      <th className="px-4 py-2.5">Fundamento operativo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredMatrix.map((rule) => (
                      <tr key={`${rule.readerAreaCode}-${rule.sourceAreaCode}`}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {rule.readerAreaLabel}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-800">
                          {rule.sourceAreaLabel}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={
                              rule.canRead
                                ? 'font-semibold text-emerald-700'
                                : 'font-semibold text-red-700'
                            }
                          >
                            {rule.canRead ? 'Lectura contextual' : 'Restringido'}
                          </span>
                          {rule.isOrgOverride && (
                            <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                              (Custom)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{rule.rationale}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}