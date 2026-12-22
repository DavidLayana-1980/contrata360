import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  FileCheck,
  FileJson,
  Fingerprint,
  Plus,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import type { ProcessListItem } from '../types/processes.ts';
import type {
  AuditDossierResponse,
  AuditLogItemDto,
  KnowledgeEntryDto,
} from '../types/block5.ts';
import type { ForensicIntegrityReportDto } from '../types/contracts.ts';

interface AuditKnowledgePanelProps {
  data: WorkspaceBootstrap;
}

type AuditTab = 'cge' | 'knowledge';

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('es-EC', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AuditKnowledgePanel({ data }: AuditKnowledgePanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;

  const [tab, setTab] = useState<AuditTab>('cge');
  const [processesList, setProcessesList] = useState<ProcessListItem[]>([]);
  const [selectedProcessId, setSelectedProcessId] = useState<number | null>(null);
  const [dossier, setDossier] = useState<AuditDossierResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItemDto[]>([]);
  const [loadingDossier, setLoadingDossier] = useState(false);
  const [forensicReport, setForensicReport] = useState<ForensicIntegrityReportDto | null>(null);
  const [verifyingForensics, setVerifyingForensics] = useState(false);

  const [knowledge, setKnowledge] = useState<KnowledgeEntryDto[]>([]);
  const [knowledgeQuery, setKnowledgeQuery] = useState('');
  const [showNewKnowledge, setShowNewKnowledge] = useState(false);
  const [kCpc, setKCpc] = useState('452300011');
  const [kProc, setKProc] = useState('SUBASTA_INVERSA');
  const [kTitle, setKTitle] = useState('');
  const [kSummary, setKSummary] = useState('');
  const [kLessons, setKLessons] = useState('');
  const [savingKnowledge, setSavingKnowledge] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  const loadBaseData = useCallback(async () => {
    setBannerError(null);
    try {
      const orgQs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const [procRes, logsRes, kbRes] = await Promise.all([
        authFetch(`/api/processes${orgQs}`),
        authFetch(`/api/audit/logs${orgQs}`),
        authFetch(`/api/audit/knowledge${orgQs}`),
      ]);

      const procJson = (await procRes.json()) as { processes?: ProcessListItem[] };
      const logsJson = (await logsRes.json()) as { logs?: AuditLogItemDto[] };
      const kbJson = (await kbRes.json()) as { entries?: KnowledgeEntryDto[] };

      const procs = procJson.processes ?? [];
      setProcessesList(procs);
      setSelectedProcessId((prev) =>
        prev && procs.some((p) => p.id === prev) ? prev : (procs[0]?.id ?? null),
      );
      setAuditLogs(logsJson.logs ?? []);
      setKnowledge(kbJson.entries ?? []);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'No se pudo cargar el módulo de auditoría.');
    }
  }, [activeOrgId]);

  const loadDossier = useCallback(async (processId: number) => {
    setLoadingDossier(true);
    setBannerError(null);
    try {
      const res = await authFetch(`/api/audit/dossier/${processId}`);
      const payload = (await res.json()) as { dossier?: AuditDossierResponse; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo compilar el expediente CGE.');
      setDossier(payload.dossier ?? null);
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error cargando expediente de auditoría.');
    } finally {
      setLoadingDossier(false);
    }
  }, []);

  useEffect(() => {
    void loadBaseData();
  }, [loadBaseData]);

  useEffect(() => {
    setForensicReport(null);
    if (selectedProcessId) {
      void loadDossier(selectedProcessId);
    } else {
      setDossier(null);
    }
  }, [selectedProcessId, loadDossier]);

  const handleVerifyForensicIntegrity = async () => {
    if (!selectedProcessId) return;
    setVerifyingForensics(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/audit/verify-integrity/${selectedProcessId}`);
      const payload = (await res.json()) as {
        report?: ForensicIntegrityReportDto;
        error?: string;
      };
      if (!res.ok || !payload.report) {
        throw new Error(payload.error || 'No se pudo verificar la cadena criptográfica.');
      }
      setForensicReport(payload.report);
      setBannerSuccess(
        payload.report.overallStatus === 'VERIFIED_INTACT'
          ? 'Verificación forense CGE completada: cadena criptográfica íntegra sin alteraciones.'
          : 'Verificación forense CGE completada con observaciones a revisar.',
      );
      await loadBaseData();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error ejecutando verificador forense.');
    } finally {
      setVerifyingForensics(false);
    }
  };

  const handleSearchKnowledge = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const params = new URLSearchParams();
      if (activeOrgId) params.set('orgId', String(activeOrgId));
      if (knowledgeQuery.trim()) params.set('q', knowledgeQuery.trim());
      const res = await authFetch(`/api/audit/knowledge?${params.toString()}`);
      const payload = (await res.json()) as { entries?: KnowledgeEntryDto[] };
      setKnowledge(payload.entries ?? []);
    } catch {
      setBannerError('No se pudo filtrar el banco de referencias.');
    }
  };

  const handleCreateKnowledge = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) {
      setBannerError('Selecciona una organización activa para guardar fichas privadas de buenas prácticas.');
      return;
    }
    setSavingKnowledge(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch('/api/audit/knowledge', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          cpcCode: kCpc,
          procedureType: kProc,
          title: kTitle,
          summary: kSummary,
          lessonsLearned: kLessons,
          sourceProcessId: selectedProcessId,
          isAnonymizedVerified: true,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar la ficha.');
      setBannerSuccess('Ficha de buenas prácticas guardada en tu banco institucional.');
      setShowNewKnowledge(false);
      setKTitle('');
      setKSummary('');
      setKLessons('');
      await loadBaseData();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error guardando ficha.');
    } finally {
      setSavingKnowledge(false);
    }
  };

  const handleExportDossier = async (format: 'docx' | 'json') => {
    if (!dossier) return;
    setBannerError(null);
    try {
      const endpoint =
        format === 'docx'
          ? `/api/audit/dossier/${dossier.process.id}/export-docx`
          : `/api/audit/dossier/${dossier.process.id}/export-json`;
      const res = await authFetch(endpoint);
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'No se pudo descargar el expediente de auditoría.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        format === 'docx'
          ? `Informe_Auditoria_CGE_${dossier.process.code}.docx`
          : `Auditoria_CGE_${dossier.process.code}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBannerSuccess(
        format === 'docx'
          ? 'Informe consolidado de auditoría CGE descargado en Word (.docx).'
          : 'Paquete digital verificable descargado con sello de integridad.',
      );
      await loadBaseData();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error descargando expediente CGE.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Auditoría CGE y Banco de Buenas Prácticas
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Compila expedientes auditables con trazabilidad de segregación de funciones (NCI 401-01),
            doble reloj, devoluciones etiquetadas y repositorio de lecciones aprendidas.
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

      {/* Pestañas */}
      <div className="flex flex-wrap gap-6 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('cge')}
          className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap ${
            tab === 'cge'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <ShieldCheck className="h-4 w-4" />
          Expediente de Auditoría CGE
        </button>
        <button
          type="button"
          onClick={() => setTab('knowledge')}
          className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm font-medium transition-colors whitespace-nowrap ${
            tab === 'knowledge'
              ? 'border-slate-900 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <BookOpen className="h-4 w-4" />
          Banco de Referencias y Buenas Prácticas
          <span className="font-mono text-xs text-slate-400 tabular-nums">({knowledge.length})</span>
        </button>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: EXPEDIENTE DE AUDITORÍA CGE Y BITÁCORA INMUTABLE           */}
      {/* ================================================================= */}
      {tab === 'cge' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-[280px] flex-1">
                <label className="block text-xs font-medium text-slate-700">
                  Selecciona el expediente a auditar y exportar
                </label>
                {processesList.length > 0 ? (
                  <select
                    value={selectedProcessId ?? ''}
                    onChange={(e) => setSelectedProcessId(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {processesList.map((proc) => (
                      <option key={proc.id} value={proc.id}>
                        {proc.code} · {proc.title} (USD{' '}
                        {proc.budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })})
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="mt-2 text-xs text-slate-500">
                    Todavía no existen expedientes abiertos en este entorno. Crea uno en Expedientes
                    y SoD para generar su paquete de auditoría CGE.
                  </p>
                )}
              </div>

              {dossier && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={verifyingForensics}
                    onClick={() => void handleVerifyForensicIntegrity()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Fingerprint className="h-3.5 w-3.5" />
                    {verifyingForensics ? 'Verificando cadena…' : 'Verificar Integridad Forense CGE'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportDossier('docx')}
                    className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Exportar Informe CGE (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportDossier('json')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <FileJson className="h-3.5 w-3.5" />
                    Paquete digital sellado
                  </button>
                </div>
              )}
            </div>

            {loadingDossier && (
              <p className="mt-4 text-xs text-slate-500">Compilando expediente verificable…</p>
            )}

            {dossier && !loadingDossier && (
              <div className="mt-5 space-y-5 border-t border-slate-200 pt-5">
                <div className="grid gap-4 sm:grid-cols-4">
                  <div>
                    <p className="text-xs text-slate-500">Participantes SoD</p>
                    <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {dossier.complianceSummary.sodParticipantsCount}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Excepciones &lt;3 serv.: {dossier.complianceSummary.sodExceptionsCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Avance Doble Reloj</p>
                    <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {dossier.complianceSummary.progressPct}%
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {dossier.complianceSummary.completedTasks}/{dossier.complianceSummary.totalTasks}{' '}
                      hitos completados
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Devoluciones (Legal / Interna)</p>
                    <p className="mt-1 font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {dossier.complianceSummary.legalReturnsCount} /{' '}
                      {dossier.complianceSummary.internalPolicyReturnsCount}
                    </p>
                    <p className="text-[11px] text-amber-700">
                      Fricción interna: +{dossier.complianceSummary.internalPolicyExtraHours.toFixed(1)}h
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Documentos sellados</p>
                    <p className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                      {dossier.complianceSummary.sealedDocumentsCount}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Eventos trazados: {dossier.complianceSummary.auditEventsCount}
                    </p>
                  </div>
                </div>

                {dossier.contractExecution && (
                  <div className="grid gap-3 rounded-md border border-slate-200 bg-white p-3.5 text-xs sm:grid-cols-4">
                    <div>
                      <p className="text-slate-500">Ejecución contractual</p>
                      <p className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                        {dossier.contractExecution.executionPct.toFixed(1)}%
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Multas Art. 71 acumuladas</p>
                      <p className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                        USD {dossier.contractExecution.totalPenaltiesUsd.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Retención 0,4% DE 461</p>
                      <p className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                        USD {dossier.contractExecution.totalSercop04RetentionUsd.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">Recepción definitiva / Cierre</p>
                      <p className="mt-0.5 font-medium text-slate-900">
                        {dossier.contractExecution.hasFinalReceptionAct
                          ? 'Acta definitiva emitida'
                          : 'Pendiente de acta'}
                      </p>
                    </div>
                  </div>
                )}

                <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                  <span className="font-semibold text-slate-900">Sello integral del expediente:</span>{' '}
                  <span className="font-mono text-[11px] text-slate-600">
                    {dossier.dossierIntegrityHash}
                  </span>
                </div>

                {forensicReport && (
                  <div
                    className={`rounded-lg border p-4 space-y-3 ${
                      forensicReport.overallStatus === 'TAMPER_DETECTED'
                        ? 'border-red-300 bg-red-50/70'
                        : forensicReport.overallStatus === 'WARNINGS_FOUND'
                          ? 'border-amber-300 bg-amber-50/60'
                          : 'border-emerald-300 bg-emerald-50/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {forensicReport.overallStatus === 'VERIFIED_INTACT' ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-amber-700" />
                        )}
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-900">
                          Certificado Forense CGE —{' '}
                          {forensicReport.overallStatus === 'VERIFIED_INTACT'
                            ? 'Íntegro y verificable'
                            : forensicReport.overallStatus === 'TAMPER_DETECTED'
                              ? 'Alteración detectada'
                              : 'Íntegro con observaciones normativas'}
                        </h3>
                      </div>
                      <span className="font-mono text-[11px] text-slate-600">
                        {formatDateTime(forensicReport.verifiedAt)}
                      </span>
                    </div>

                    <div className="grid gap-3 text-xs sm:grid-cols-4">
                      <div>
                        <p className="text-slate-500">Cadena de versiones por rol</p>
                        <p className="font-mono font-semibold text-slate-900">
                          {forensicReport.roleSubmissionChain.intact ? 'ÍNTEGRA' : 'ROTA'} (
                          {forensicReport.roleSubmissionChain.totalSubmissions} envíos)
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Planillas selladas</p>
                        <p className="font-mono font-semibold text-slate-900">
                          {forensicReport.sealedArtifacts.installmentsCount} (
                          {forensicReport.sealedArtifacts.invalidInstallmentHashes.length} inválidas)
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">SoD NCI 401-01 en actas</p>
                        <p className="font-semibold text-slate-900">
                          {forensicReport.normativeControls.allReceptionActsSodVerified
                            ? 'Cumple'
                            : 'Observado'}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Retención 0,4% DE 461</p>
                        <p className="font-semibold text-slate-900">
                          {forensicReport.normativeControls.sercop04RetentionCompliant
                            ? 'Conforme'
                            : 'Revisar cálculo'}
                        </p>
                      </div>
                    </div>

                    {forensicReport.warnings.length > 0 && (
                      <ul className="list-disc pl-5 text-xs text-slate-700 space-y-0.5">
                        {forensicReport.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    )}

                    <p className="font-mono text-[11px] text-slate-600 break-all">
                      <strong>Certificado SHA-256:</strong> {forensicReport.certificateSha256}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Bitácora inmutable */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Bitácora inmutable de auditoría ({auditLogs.length} registros recientes)
              </h2>
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
                <FileCheck className="h-3.5 w-3.5" />
                Trazabilidad protegida
              </span>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-4 py-3">Fecha y hora</th>
                  <th className="px-4 py-3">Acción registrada</th>
                  <th className="px-4 py-3">Responsable / Área</th>
                  <th className="px-4 py-3">Sello de integridad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-xs text-slate-500">
                      Aún no se registran eventos de auditoría en este contexto.
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs font-semibold text-slate-900">{log.action}</p>
                        <p className="text-[11px] text-slate-500">
                          {log.entityType} #{log.entityId}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <p className="font-medium text-slate-900">
                          {log.actorName || log.actorEmail || 'Sistema'}
                        </p>
                        {log.actorAreaLabel && (
                          <p className="text-slate-500">{log.actorAreaLabel}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                        {log.payloadHash.slice(0, 18)}…
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: BANCO DE REFERENCIAS Y BUENAS PRÁCTICAS                    */}
      {/* ================================================================= */}
      {tab === 'knowledge' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <form onSubmit={(e) => void handleSearchKnowledge(e)} className="flex flex-1 gap-2 max-w-lg">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={knowledgeQuery}
                  onChange={(e) => setKnowledgeQuery(e.target.value)}
                  placeholder="Buscar por CPC, procedimiento o palabra clave…"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm"
                />
              </div>
              <button
                type="submit"
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Buscar
              </button>
            </form>

            {activeOrgId && (
              <button
                type="button"
                onClick={() => setShowNewKnowledge((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                {showNewKnowledge ? 'Cerrar formulario' : 'Registrar lección aprendida'}
              </button>
            )}
          </div>

          {showNewKnowledge && (
            <form
              onSubmit={(e) => void handleCreateKnowledge(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
            >
              <h3 className="text-sm font-semibold text-slate-900">
                Nueva ficha institucional de buenas prácticas
              </h3>
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">CPC Nivel 9</label>
                  <input
                    type="text"
                    required
                    value={kCpc}
                    onChange={(e) => setKCpc(e.target.value.replace(/\D/g, ''))}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Procedimiento</label>
                  <select
                    value={kProc}
                    onChange={(e) => setKProc(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="SUBASTA_INVERSA">Subasta Inversa Electrónica</option>
                    <option value="INFIMA_CUANTIA">Ínfima Cuantía</option>
                    <option value="LICITACION">Licitación</option>
                    <option value="CONCURSO_CONSULTORIA">Concurso de Consultoría</option>
                    <option value="GIRO_ESPECIFICO_NEGOCIO">Giro Específico de Negocio</option>
                    <option value="CATALOGO_ELECTRONICO">Catálogo Electrónico</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Título de la ficha</label>
                <input
                  type="text"
                  required
                  value={kTitle}
                  onChange={(e) => setKTitle(e.target.value)}
                  placeholder="Ej. Estructura verificada de TDR para mantenimiento vehicular preventivo"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Resumen operativo / estándar recomendado
                </label>
                <textarea
                  rows={2}
                  required
                  value={kSummary}
                  onChange={(e) => setKSummary(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Lecciones aprendidas (errores evitados y recomendaciones CGE)
                </label>
                <textarea
                  rows={2}
                  required
                  value={kLessons}
                  onChange={(e) => setKLessons(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewKnowledge(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingKnowledge}
                  className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingKnowledge ? 'Guardando…' : 'Guardar ficha'}
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {knowledge.map((entry) => (
              <article key={entry.id} className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-mono tabular-nums">
                    CPC {entry.cpcCode} · {entry.procedureLabel}
                  </span>
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                    {entry.scope === 'CURATED_COMMUNITY'
                      ? 'Buena práctica curada Contrata 360'
                      : 'Memoria institucional privada'}
                  </span>
                </div>
                <h3 className="mt-1.5 text-base font-semibold text-slate-900">{entry.title}</h3>
                <p className="mt-1 text-sm text-slate-700">{entry.summary}</p>
                {entry.lessonsLearned && (
                  <p className="mt-2 text-xs text-slate-600">
                    <strong className="text-slate-900">Lección aprendida:</strong>{' '}
                    {entry.lessonsLearned}
                  </p>
                )}
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}