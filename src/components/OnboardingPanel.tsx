import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileUp,
  Lock,
  ShieldAlert,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  INDIVIDUAL_ROLES,
  MODE_LABELS,
  type ComputedDocStatus,
  type OnboardingItem,
  type WorkspaceBootstrap,
} from '../types/workspace.ts';

interface OnboardingPanelProps {
  data: WorkspaceBootstrap;
  onChangeIndividualRole: (roleCode: string) => void;
  onRefresh: () => Promise<void>;
}

const STATUS_META: Record<
  ComputedDocStatus,
  { label: string; textClass: string; Icon: typeof CheckCircle2 }
> = {
  VALID: { label: 'Vigente', textClass: 'text-emerald-700', Icon: CheckCircle2 },
  EXPIRING_SOON: { label: 'Por vencer (≤ 30 días)', textClass: 'text-amber-700', Icon: Clock },
  EXPIRED: { label: 'Vencido', textClass: 'text-red-700', Icon: ShieldAlert },
  MISSING: { label: 'Faltante', textClass: 'text-red-700', Icon: AlertTriangle },
  NOT_APPLICABLE: { label: 'No aplica', textClass: 'text-slate-500', Icon: CheckCircle2 },
};

export function OnboardingPanel({
  data,
  onChangeIndividualRole,
  onRefresh,
}: OnboardingPanelProps) {
  const { mode, activeOrgId, activeRoleScope } = data.activeContext;
  const { items, capabilityGates, advisoryWarnings, summary } = data.onboarding;

  const [editingItem, setEditingItem] = useState<OnboardingItem | null>(null);
  const [docStatus, setDocStatus] = useState<'VALID' | 'MISSING' | 'NOT_APPLICABLE'>('VALID');
  const [issuedAt, setIssuedAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileBase64, setFileBase64] = useState<string | null>(null);

  // Campos estructurados contextuales según el documento
  const [genResolution, setGenResolution] = useState('');
  const [genReglamentoDate, setGenReglamentoDate] = useState('');
  const [cpcListText, setCpcListText] = useState('');
  const [contractAmount, setContractAmount] = useState('');
  const [contractDays, setContractDays] = useState('');

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isOrgMode = mode !== 'INDIVIDUAL_SERVANT';
  const missingOrgSelection = isOrgMode && !activeOrgId;

  const requiredItems = items.filter((i) => i.severity === 'REQUIRED_BLOCKING');
  const optionalItems = items.filter((i) => i.severity === 'OPTIONAL_ADVISORY');

  const openEditor = (item: OnboardingItem) => {
    setEditingItem(item);
    setDocStatus(item.status === 'NOT_APPLICABLE' ? 'NOT_APPLICABLE' : 'VALID');
    setIssuedAt(item.issuedAt ? item.issuedAt.slice(0, 10) : '');
    setExpiresAt(item.expiresAt ? item.expiresAt.slice(0, 10) : '');
    setFileName(item.fileName);
    setFileBase64(null);

    const meta = item.metadataJson || {};
    setGenResolution(typeof meta['genSercopResolution'] === 'string' ? meta['genSercopResolution'] : '');
    setGenReglamentoDate(
      typeof meta['genReglamentoPublishedAt'] === 'string'
        ? meta['genReglamentoPublishedAt'].slice(0, 10)
        : '',
    );
    const cpcs = Array.isArray(meta['genAllowedCpcs'])
      ? meta['genAllowedCpcs']
      : Array.isArray(meta['rupEnabledCpcs'])
        ? meta['rupEnabledCpcs']
        : [];
    setCpcListText(cpcs.join(', '));
    setContractAmount(meta['contractAmountUsd'] ? String(meta['contractAmountUsd']) : '');
    setContractDays(meta['contractTermDays'] ? String(meta['contractTermDays']) : '');
    setFeedback(null);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'El archivo no debe superar los 2 MB en esta etapa.' });
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64Part = result.includes(',') ? result.split(',')[1] : result;
      setFileBase64(base64Part || null);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveDoc = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;

    setSaving(true);
    setFeedback(null);
    try {
      const metadataJson: Record<string, unknown> = { ...editingItem.metadataJson };

      if (editingItem.code === 'ENT_GEN_RESOLUCION_CPCS') {
        const parsedCpcs = cpcListText
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter((s) => /^\d{5,9}$/.test(s));
        metadataJson['genSercopResolution'] = genResolution.trim();
        metadataJson['genReglamentoPublishedAt'] = genReglamentoDate
          ? new Date(`${genReglamentoDate}T00:00:00Z`).toISOString()
          : null;
        metadataJson['genAllowedCpcs'] = parsedCpcs;
      }

      if (editingItem.code === 'SUP_RUP_CPCS') {
        const parsedCpcs = cpcListText
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter((s) => /^\d{5,9}$/.test(s));
        metadataJson['rupEnabledCpcs'] = parsedCpcs;
      }

      if (editingItem.code === 'IND_ADMIN_CONTRATO_DESIGNACION') {
        if (contractAmount) metadataJson['contractAmountUsd'] = Number(contractAmount);
        if (contractDays) metadataJson['contractTermDays'] = Number(contractDays);
      }

      const res = await authFetch(`/api/workspace/onboarding/${editingItem.requirementId}`, {
        method: 'PUT',
        body: JSON.stringify({
          ownerType: isOrgMode ? 'ORGANIZATION' : 'USER',
          organizationId: isOrgMode ? activeOrgId : undefined,
          status: docStatus,
          fileName,
          fileBase64,
          issuedAt: issuedAt ? new Date(`${issuedAt}T00:00:00Z`).toISOString() : null,
          expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59Z`).toISOString() : null,
          metadataJson,
        }),
      });

      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar el respaldo documental.');

      setEditingItem(null);
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Documento de onboarding actualizado y registrado en auditoría.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando documento.',
      });
    } finally {
      setSaving(false);
    }
  };

  const renderRequirementRow = (item: OnboardingItem) => {
    const meta = STATUS_META[item.status];
    const StatusIcon = meta.Icon;
    return (
      <tr key={item.requirementId} className="hover:bg-slate-50">
        <td className="px-6 py-4 align-top">
          <p className="font-medium text-slate-900">{item.title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{item.description}</p>
          {item.fileName && (
            <p className="mt-1.5 font-mono text-[11px] text-slate-500">
              Archivo: {item.fileName}
              {item.sha256Hash ? ` · SHA-256 ${item.sha256Hash.slice(0, 12)}…` : ''}
            </p>
          )}
          {Boolean(item.metadataJson?.['syncedFromVault']) && (
            <p className="mt-1 text-[11px] font-medium text-ec-blue-800">
              Sincronizado automáticamente desde tu Bóveda Habilitante y RUP.
            </p>
          )}
          {(item.status === 'MISSING' || item.status === 'EXPIRED') && (
            <p
              className={`mt-1.5 text-xs ${
                item.severity === 'REQUIRED_BLOCKING' ? 'text-red-700' : 'text-amber-700'
              }`}
            >
              {item.warningWhenMissing}
            </p>
          )}
        </td>
        <td className="px-4 py-4 align-top whitespace-nowrap">
          <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.textClass}`}>
            <StatusIcon className="h-3.5 w-3.5 shrink-0" />
            <span>{meta.label}</span>
          </span>
          {item.expiresAt && (
            <span className="mt-1 block font-mono text-[11px] text-slate-500 tabular-nums">
              Vence: {item.expiresAt.slice(0, 10)}
            </span>
          )}
        </td>
        <td className="px-6 py-4 text-right align-top whitespace-nowrap">
          <button
            type="button"
            disabled={missingOrgSelection}
            onClick={() => openEditor(item)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40"
          >
            {item.documentId ? 'Actualizar' : 'Registrar'}
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Onboarding documental obligatorio y complementario
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Modalidad: <span className="font-medium text-slate-900">{MODE_LABELS[mode]}</span> ·
            Obligatorios listos:{' '}
            <span className="font-mono font-medium text-slate-900 tabular-nums">
              {summary.requiredReady}/{summary.requiredTotal}
            </span>{' '}
            · Complementarios:{' '}
            <span className="font-mono font-medium text-slate-900 tabular-nums">
              {summary.optionalReady}/{summary.optionalTotal}
            </span>
          </p>
          {(mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC') && (
            <p className="mt-1 text-xs font-medium text-ec-blue-800">
              Sincronización bidireccional activa: cualquier documento o Certificado RUP (PDF) que
              cargues aquí o en la Bóveda Habilitante se refleja automáticamente en ambos módulos sin
              duplicar archivos.
            </p>
          )}
        </div>

        {mode === 'INDIVIDUAL_SERVANT' && (
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {INDIVIDUAL_ROLES.map((r) => (
              <button
                key={r.code}
                type="button"
                onClick={() => onChangeIndividualRole(r.code)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeRoleScope === r.code
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {missingOrgSelection && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Para cargar documentos en modalidad <strong>{MODE_LABELS[mode]}</strong>, primero crea o
          selecciona una organización / RUC en <strong>Entorno y Modalidad</strong>.
        </div>
      )}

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

      {/* Capacidades habilitadas vs bloqueadas */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Estado de capacidades operativas según tu documentación
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Los documentos opcionales faltantes nunca te impiden trabajar, pero informan con claridad
            qué validación institucional adicional permanece en modo advertencia.
          </p>
        </div>

        <div className="divide-y divide-slate-200">
          {capabilityGates.map((gate) => (
            <div
              key={gate.capability}
              className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 text-sm"
            >
              <div>
                <p className="font-medium text-slate-900">{gate.label}</p>
                <p className="text-xs text-slate-600">{gate.reason}</p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
                  gate.status === 'READY'
                    ? 'text-emerald-700'
                    : gate.status === 'BLOCKED'
                      ? 'text-red-700'
                      : 'text-amber-700'
                }`}
              >
                {gate.status === 'READY' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : gate.status === 'BLOCKED' ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                <span>
                  {gate.status === 'READY'
                    ? 'Habilitada'
                    : gate.status === 'BLOCKED'
                      ? 'Bloqueada (obligatorio faltante)'
                      : 'Operativa con advertencia'}
                </span>
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Tabla 1: Obligatorios / Bloqueantes */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            01. Documentos obligatorios / bloqueantes para tu rol
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Indispensables para habilitar las funciones críticas sin errores legales ni de cálculo.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-6 py-3">Documento y función dependiente</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-6 py-3 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {requiredItems.map(renderRequirementRow)}
            </tbody>
          </table>
        </div>
      </section>

      {/* Tabla 2: Opcionales / Complementarios */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            02. Documentos opcionales / complementarios
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Mejoran la precisión de alertas, membretes ISO y políticas internas; su ausencia nunca
            bloquea tu trabajo diario.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-6 py-3">Documento complementario y precisión afectada</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-6 py-3 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {optionalItems.map(renderRequirementRow)}
            </tbody>
          </table>
        </div>
      </section>

      {advisoryWarnings.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs font-semibold text-amber-900">
            Advertencias operativas activas por documentos opcionales pendientes ({advisoryWarnings.length})
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-900">
            {advisoryWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Modal para registrar o actualizar documento */}
      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {editingItem.severity === 'REQUIRED_BLOCKING'
                    ? 'Documento obligatorio / bloqueante'
                    : 'Documento opcional / complementario'}
                </p>
                <h3 className="mt-1 text-base font-semibold text-slate-900">{editingItem.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                aria-label="Cerrar ventana"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDoc(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="doc-status" className="block text-xs font-medium text-slate-700">
                  Estado documental
                </label>
                <select
                  id="doc-status"
                  value={docStatus}
                  onChange={(e) =>
                    setDocStatus(e.target.value as 'VALID' | 'MISSING' | 'NOT_APPLICABLE')
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="VALID">Cargado / Vigente</option>
                  <option value="MISSING">Pendiente / Faltante</option>
                  {(editingItem.severity === 'OPTIONAL_ADVISORY' ||
                    editingItem.code === 'ENT_GEN_RESOLUCION_CPCS') && (
                    <option value="NOT_APPLICABLE">No aplica a mi entidad / caso</option>
                  )}
                </select>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="doc-issued" className="block text-xs font-medium text-slate-700">
                    Fecha de emisión
                  </label>
                  <input
                    id="doc-issued"
                    type="date"
                    value={issuedAt}
                    onChange={(e) => setIssuedAt(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="doc-expires" className="block text-xs font-medium text-slate-700">
                    Fecha de caducidad (opcional)
                  </label>
                  <input
                    id="doc-expires"
                    type="date"
                    value={expiresAt}
                    onChange={(e) => setExpiresAt(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              {/* Campos específicos para GEN */}
              {editingItem.code === 'ENT_GEN_RESOLUCION_CPCS' && docStatus === 'VALID' && (
                <div className="space-y-3 border-t border-slate-200 pt-4">
                  <div>
                    <label htmlFor="gen-res" className="block text-xs font-medium text-slate-700">
                      N.° Resolución de autorización SERCOP (GEN)
                    </label>
                    <input
                      id="gen-res"
                      type="text"
                      required
                      value={genResolution}
                      onChange={(e) => setGenResolution(e.target.value)}
                      placeholder="Ej. RE-SERCOP-2025-GEN-0041"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="gen-pub" className="block text-xs font-medium text-slate-700">
                      Fecha de publicación del Reglamento Interno GEN (regla 30 días)
                    </label>
                    <input
                      id="gen-pub"
                      type="date"
                      required
                      value={genReglamentoDate}
                      onChange={(e) => setGenReglamentoDate(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="gen-cpcs" className="block text-xs font-medium text-slate-700">
                      Lista blanca taxativa de CPCs Nivel 9 aprobados (separados por coma)
                    </label>
                    <textarea
                      id="gen-cpcs"
                      rows={2}
                      required
                      value={cpcListText}
                      onChange={(e) => setCpcListText(e.target.value)}
                      placeholder="842200011, 871410011"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                    />
                  </div>
                </div>
              )}

              {/* Campos específicos para RUP del Proveedor */}
              {editingItem.code === 'SUP_RUP_CPCS' && docStatus === 'VALID' && (
                <div className="border-t border-slate-200 pt-4">
                  <label htmlFor="rup-cpcs" className="block text-xs font-medium text-slate-700">
                    CPCs Nivel 9 habilitados en tu RUP (separados por coma)
                  </label>
                  <textarea
                    id="rup-cpcs"
                    rows={2}
                    required
                    value={cpcListText}
                    onChange={(e) => setCpcListText(e.target.value)}
                    placeholder="831410011, 871410011, 842200011"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
              )}

              {/* Campos específicos para Mi Puesto Admin de Contrato */}
              {editingItem.code === 'IND_ADMIN_CONTRATO_DESIGNACION' && docStatus === 'VALID' && (
                <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ctr-amt" className="block text-xs font-medium text-slate-700">
                      Monto contrato sin IVA (USD)
                    </label>
                    <input
                      id="ctr-amt"
                      type="number"
                      step="0.01"
                      min="1"
                      value={contractAmount}
                      onChange={(e) => setContractAmount(e.target.value)}
                      placeholder="Ej. 125000.00"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="ctr-days" className="block text-xs font-medium text-slate-700">
                      Plazo contractual (días)
                    </label>
                    <input
                      id="ctr-days"
                      type="number"
                      min="1"
                      value={contractDays}
                      onChange={(e) => setContractDays(e.target.value)}
                      placeholder="Ej. 90"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Carga opcional de respaldo digital (hash SHA-256 en servidor) */}
              <div className="border-t border-slate-200 pt-4">
                <label htmlFor="doc-file" className="block text-xs font-medium text-slate-700">
                  Adjuntar archivo de respaldo (PDF / DOCX / XLSX · máx. 2 MB)
                </label>
                <div className="mt-1.5 flex items-center gap-3">
                  <label
                    htmlFor="doc-file"
                    className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    <span>Seleccionar archivo</span>
                  </label>
                  <input
                    id="doc-file"
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <span className="truncate text-xs text-slate-600">
                    {fileName || 'Ningún archivo seleccionado'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving ? 'Guardando…' : 'Guardar respaldo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}