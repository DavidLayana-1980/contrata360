import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  INTERNAL_POLICY_DOC_TYPE_LABELS,
  type InternalNormativeDocDto,
  type InternalPoliciesResponse,
  type InternalPolicyDocType,
  type SimplificationStatus,
  type WorkflowStepDto,
} from '../types/analytics-policy.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';

interface InternalPolicySimplificationPanelProps {
  data: WorkspaceBootstrap;
}

const ENTITY_AREA_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'REQUIRENTE', label: 'Área Requirente' },
  { code: 'PLANIFICACION_PAC', label: 'Planificación / PAC' },
  { code: 'COMPRAS_PUBLICAS', label: 'Compras Públicas' },
  { code: 'FINANCIERO_PRESUPUESTO', label: 'Financiero / Presupuesto' },
  { code: 'JURIDICO', label: 'Asesoría Jurídica' },
  { code: 'COMISION_TECNICA', label: 'Comisión Técnica' },
  { code: 'MAXIMA_AUTORIDAD', label: 'Máxima Autoridad / Delegado' },
  { code: 'ADMINISTRADOR_CONTRATO', label: 'Administrador del Contrato' },
  { code: 'GUARDALMACEN_BODEGA', label: 'Guardalmacén / Bodega' },
  { code: 'CONTABILIDAD_TESORERIA', label: 'Contabilidad / Tesorería' },
  { code: 'AUDITORIA_INTERNA', label: 'Auditoría Interna' },
];

const AREA_LABEL_MAP = Object.fromEntries(ENTITY_AREA_OPTIONS.map((a) => [a.code, a.label]));

interface EditableStepRow {
  name: string;
  areaCode: string;
  estimatedHours: string;
  requiredSignature: boolean;
  legalBasisType: 'LEGAL' | 'INTERNAL_POLICY';
  documentsText: string;
}

const DEFAULT_STEPS: EditableStepRow[] = [
  {
    name: 'Elaboración de Informe de Necesidad, TDR y Estudio de Mercado',
    areaCode: 'REQUIRENTE',
    estimatedHours: '16',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Informe de Necesidad, TDR / Especificaciones Técnicas, Estudio de Mercado',
  },
  {
    name: 'Certificación PAC',
    areaCode: 'PLANIFICACION_PAC',
    estimatedHours: '12',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Certificación PAC vigente',
  },
  {
    name: 'Certificación Presupuestaria',
    areaCode: 'FINANCIERO_PRESUPUESTO',
    estimatedHours: '12',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Certificación de Disponibilidad Presupuestaria',
  },
];

const SAMPLE_GAD_STEPS: EditableStepRow[] = [
  {
    name: 'Informe de Necesidad, TDR y Estudio de Mercado',
    areaCode: 'REQUIRENTE',
    estimatedHours: '16',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Informe de Necesidad, TDR, Estudio de Mercado',
  },
  {
    name: 'Visto bueno previo de Coordinación Administrativa (interno)',
    areaCode: 'COMPRAS_PUBLICAS',
    estimatedHours: '8',
    requiredSignature: true,
    legalBasisType: 'INTERNAL_POLICY',
    documentsText: 'Memorando de sumilla previa, Copia de RUC, Certificado SRI físico',
  },
  {
    name: 'Certificación PAC (secuencial)',
    areaCode: 'PLANIFICACION_PAC',
    estimatedHours: '12',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Certificación PAC',
  },
  {
    name: 'Certificación Presupuestaria (secuencial tras PAC)',
    areaCode: 'FINANCIERO_PRESUPUESTO',
    estimatedHours: '14',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Certificación Presupuestaria',
  },
  {
    name: 'Segunda revisión documental interna de Compras Públicas',
    areaCode: 'COMPRAS_PUBLICAS',
    estimatedHours: '10',
    requiredSignature: true,
    legalBasisType: 'INTERNAL_POLICY',
    documentsText: 'Copia de cédula del proveedor, Certificado IESS físico, Impresión RUP',
  },
  {
    name: 'Visto bueno interno de Asesoría Jurídica previo a pliegos',
    areaCode: 'JURIDICO',
    estimatedHours: '12',
    requiredSignature: true,
    legalBasisType: 'INTERNAL_POLICY',
    documentsText: 'Memorando de validación jurídica previa',
  },
  {
    name: 'Resolución de Inicio y Aprobación de Pliegos',
    areaCode: 'MAXIMA_AUTORIDAD',
    estimatedHours: '8',
    requiredSignature: true,
    legalBasisType: 'LEGAL',
    documentsText: 'Resolución de Inicio, Pliegos SOCE',
  },
];

export function InternalPolicySimplificationPanel({
  data,
}: InternalPolicySimplificationPanelProps) {
  const orgId = data.activeContext.activeOrgId;
  const [payload, setPayload] = useState<InternalPoliciesResponse | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Formulario de normativa interna
  const [title, setTitle] = useState('');
  const [docType, setDocType] = useState<InternalPolicyDocType>('INSTRUCTIVO_COMPRAS');
  const [resolutionNumber, setResolutionNumber] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [summary, setSummary] = useState('');
  const [rawContentText, setRawContentText] = useState('');
  const [steps, setSteps] = useState<EditableStepRow[]>(DEFAULT_STEPS);

  // Estado para decidir recomendaciones
  const [decidingRecId, setDecidingRecId] = useState<number | null>(null);
  const [decisionNoteById, setDecisionNoteById] = useState<Record<number, string>>({});

  const loadPolicies = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/analytics-policy/policies/${orgId}`);
      const json = (await res.json()) as InternalPoliciesResponse & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo cargar la normativa interna.');
      }
      setPayload(json);
      if (json.documents.length > 0) {
        setSelectedDocId((prev) =>
          prev && json.documents.some((d) => d.id === prev) ? prev : json.documents[0].id,
        );
      } else {
        setSelectedDocId(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al cargar normativa interna.');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    void loadPolicies();
  }, [loadPolicies]);

  const loadRealisticSample = () => {
    setTitle('Instructivo Interno de Compras Públicas y Flujo de Aprobaciones 2026');
    setDocType('INSTRUCTIVO_COMPRAS');
    setResolutionNumber('RES-ADM-2026-019');
    setEffectiveDate('2026-01-15');
    setSummary(
      'Regula el circuito preparatorio y precontractual para adquisiciones institucionales de bienes, servicios y consultoría.',
    );
    setRawContentText(
      'Art. 4.- Para procedimientos de Menor Cuantía y Cotización, así como Ínfima Cuantía calculada con el coeficiente 0.0000002 del PIE, se exigirá copia de cédula, certificado SRI y certificado IESS previo a la publicación. Art. 9.- Compras Públicas emitirá dos vistos buenos internos antes y después de Planificación y Financiero.',
    );
    setSteps(SAMPLE_GAD_STEPS);
  };

  const addStep = () => {
    setSteps((prev) => [
      ...prev,
      {
        name: '',
        areaCode: 'COMPRAS_PUBLICAS',
        estimatedHours: '8',
        requiredSignature: false,
        legalBasisType: 'INTERNAL_POLICY',
        documentsText: '',
      },
    ]);
  };

  const updateStep = (index: number, patch: Partial<EditableStepRow>) => {
    setSteps((prev) => prev.map((s, idx) => (idx === index ? { ...s, ...patch } : s)));
  };

  const removeStep = (index: number) => {
    setSteps((prev) => (prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev));
  };

  const handleAnalyzeAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const workflowSteps: WorkflowStepDto[] = steps.map((s, idx) => ({
        stepOrder: idx + 1,
        name: s.name.trim(),
        areaCode: s.areaCode,
        estimatedHours: Math.max(0.5, Number(s.estimatedHours || 1)),
        requiredSignature: s.requiredSignature,
        legalBasisType: s.legalBasisType,
        documentsRequested: s.documentsText
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean),
      }));

      const res = await authFetch(`/api/analytics-policy/policies/${orgId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim(),
          docType,
          resolutionNumber: resolutionNumber.trim(),
          effectiveDate: effectiveDate || null,
          summary: summary.trim(),
          rawContentText: rawContentText.trim(),
          workflowSteps,
        }),
      });
      const json = (await res.json()) as {
        document?: { id: number };
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo analizar y guardar la normativa interna.');
      }
      setNotice(
        'Normativa interna analizada frente a LOSNCP 2025, DE 193, DE 461, LOOETA y NCI 401-01 CGE.',
      );
      setShowCreateForm(false);
      setTitle('');
      setResolutionNumber('');
      setEffectiveDate('');
      setSummary('');
      setRawContentText('');
      setSteps(DEFAULT_STEPS);
      await loadPolicies();
      if (json.document?.id) {
        setSelectedDocId(json.document.id);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al registrar normativa interna.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (recId: number, status: SimplificationStatus) => {
    if (!orgId) return;
    const note = (decisionNoteById[recId] ?? '').trim();
    if (note.length < 5) {
      setError(
        'Ingresa una nota justificativa (mínimo 5 caracteres) antes de cambiar el estado de la recomendación.',
      );
      return;
    }
    setDecidingRecId(recId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(
        `/api/analytics-policy/policies/${orgId}/recommendations/${recId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, decisionNote: note }),
        },
      );
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo actualizar la recomendación.');
      }
      setNotice('Decisión sobre recomendación de simplificación registrada en auditoría CGE.');
      await loadPolicies();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al actualizar recomendación.');
    } finally {
      setDecidingRecId(null);
    }
  };

  if (!orgId) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Selecciona una entidad contratante activa en la barra lateral para gestionar su normativa
        interna y simplificación de trámites LOOETA.
      </div>
    );
  }

  const activeDoc: InternalNormativeDocDto | null =
    payload?.documents.find((d) => d.id === selectedDocId) ?? payload?.documents[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            Normativa Interna y Simplificación de Trámites (LOSNCP · DE 193 · DE 461 · LOOETA)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Valida reglamentos, instructivos y flujos de aprobación internos frente a la normativa
            nacional vigente y propone simplificaciones medibles sin debilitar el control NCI 401-01
            CGE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadPolicies()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>

          {payload?.canManagePolicies && (
            <button
              type="button"
              onClick={() => setShowCreateForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              {showCreateForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {showCreateForm ? 'Cerrar editor' : 'Analizar normativa interna'}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {payload && !payload.featureEnabled && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          El módulo de Normativa Interna está desactivado en la configuración de esta entidad.
        </div>
      )}

      {/* Formulario de carga y análisis de normativa interna */}
      {showCreateForm && (
        <form
          onSubmit={handleAnalyzeAndSave}
          className="rounded-lg border border-slate-300 bg-white p-5 space-y-5"
        >
          <div className="flex flex-col gap-3 border-b border-slate-200 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Registrar normativa interna y matriz de pasos del flujo
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                El motor verifica compatibilidad con LOSNCP Oct. 2025, DE 193, DE 461, LOOETA Arts.
                3/11/12/13/23 y segregación NCI 401-01 CGE.
              </p>
            </div>
            <button
              type="button"
              onClick={loadRealisticSample}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Cargar ejemplo GAD / EP
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Título del reglamento, instructivo o flujo
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Instructivo Interno de Contratación Pública 2026"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Tipo de documento</label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as InternalPolicyDocType)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {(Object.keys(INTERNAL_POLICY_DOC_TYPE_LABELS) as InternalPolicyDocType[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {INTERNAL_POLICY_DOC_TYPE_LABELS[key]}
                    </option>
                  ),
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Nro. de resolución / acto
              </label>
              <input
                type="text"
                value={resolutionNumber}
                onChange={(e) => setResolutionNumber(e.target.value)}
                placeholder="RES-ADM-2026-019"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Fecha de vigencia</label>
              <input
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Resumen ejecutivo</label>
              <input
                type="text"
                required
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Alcance operativo de esta normativa interna"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Extracto normativo / artículos clave (para auditoría de compatibilidad LOSNCP y
              LOOETA)
            </label>
            <textarea
              rows={3}
              value={rawContentText}
              onChange={(e) => setRawContentText(e.target.value)}
              placeholder="Pega aquí los artículos relevantes sobre umbrales, firmas, requisitos documentales o delegaciones."
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Pasos del flujo interno ({steps.length})
              </h3>
              <button
                type="button"
                onClick={addStep}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3 w-3" />
                Agregar paso
              </button>
            </div>

            <div className="space-y-2.5">
              {steps.map((step, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-2.5 rounded-md border border-slate-200 bg-slate-50 p-3 md:grid-cols-12"
                >
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-500">
                      Paso #{idx + 1}
                    </label>
                    <input
                      type="text"
                      required
                      value={step.name}
                      onChange={(e) => updateStep(idx, { name: e.target.value })}
                      placeholder="Nombre de la actividad"
                      className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-500">Área</label>
                    <select
                      value={step.areaCode}
                      onChange={(e) => updateStep(idx, { areaCode: e.target.value })}
                      className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    >
                      {ENTITY_AREA_OPTIONS.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-500">Origen</label>
                    <select
                      value={step.legalBasisType}
                      onChange={(e) =>
                        updateStep(idx, {
                          legalBasisType: e.target.value as 'LEGAL' | 'INTERNAL_POLICY',
                        })
                      }
                      className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    >
                      <option value="LEGAL">Exigido por Ley</option>
                      <option value="INTERNAL_POLICY">Política Interna</option>
                    </select>
                  </div>
                  <div className="md:col-span-1">
                    <label className="block text-[11px] font-medium text-slate-500">Horas</label>
                    <input
                      type="number"
                      min="0.5"
                      step="0.5"
                      value={step.estimatedHours}
                      onChange={(e) => updateStep(idx, { estimatedHours: e.target.value })}
                      className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-500">
                      Documentos solicitados (coma)
                    </label>
                    <input
                      type="text"
                      value={step.documentsText}
                      onChange={(e) => updateStep(idx, { documentsText: e.target.value })}
                      placeholder="Ej. TDR, Copia de RUC"
                      className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="flex items-end justify-between gap-2 md:col-span-1">
                    <label
                      className="inline-flex items-center gap-1 text-[11px] text-slate-700"
                      title="Requiere firma"
                    >
                      <input
                        type="checkbox"
                        checked={step.requiredSignature}
                        onChange={(e) => updateStep(idx, { requiredSignature: e.target.checked })}
                      />
                      Firma
                    </label>
                    <button
                      type="button"
                      onClick={() => removeStep(idx)}
                      disabled={steps.length <= 1}
                      aria-label="Eliminar paso"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-red-700 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end border-t border-slate-200 pt-3">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {submitting ? 'Analizando…' : 'Ejecutar análisis LOSNCP / LOOETA y guardar'}
            </button>
          </div>
        </form>
      )}

      {loading && !payload ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-200" />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-lg bg-slate-200" />
        </div>
      ) : payload ? (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Normativas analizadas</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {payload.summary.totalDocuments}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {payload.summary.compatibleDocuments} compatibles ·{' '}
                {payload.summary.observationsDetected} con mejoras
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Conflictos legales vigentes</div>
              <div
                className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                  payload.summary.conflictsDetected > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {payload.summary.conflictsDetected}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Verificación frente a LOSNCP 2025, DE 193, DE 461 y LOOETA
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                Tiempo base vs. simplificado
              </div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {payload.summary.totalBaselineHours.toFixed(0)}h →{' '}
                {payload.summary.totalOptimizedHours.toFixed(0)}h
              </div>
              <div className="mt-1 text-xs text-emerald-700 font-mono tabular-nums">
                Ahorro potencial: {payload.summary.totalPotentialHoursSaved.toFixed(1)}h por ciclo
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Simplificación aplicada</div>
              <div className="mt-1.5 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                {payload.summary.appliedHoursSaved.toFixed(1)}h
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {payload.summary.appliedRecommendations} aplicadas ·{' '}
                {payload.summary.pendingRecommendations} pendientes
              </div>
            </div>
          </div>

          {payload.documents.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
              <FileText className="mx-auto h-7 w-7 text-slate-400" />
              <h2 className="mt-3 text-sm font-semibold text-slate-900">
                Aún no se ha registrado normativa interna en esta entidad
              </h2>
              <p className="mx-auto mt-1 max-w-lg text-xs text-slate-600">
                Carga tu reglamento interno, instructivo de compras o flujo de aprobaciones para
                detectar incompatibilidades con la LOSNCP 2025 / DE 193 / DE 461 / LOOETA y obtener
                propuestas de simplificación que preserven el control NCI 401-01 CGE.
              </p>
              {payload.canManagePolicies && (
                <button
                  type="button"
                  onClick={() => {
                    loadRealisticSample();
                    setShowCreateForm(true);
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Probar con ejemplo realista GAD / EP
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Lista de documentos */}
              <div className="lg:col-span-4 space-y-2">
                {payload.documents.map((doc) => {
                  const isSelected = activeDoc?.id === doc.id;
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => setSelectedDocId(doc.id)}
                      className={`w-full rounded-lg border p-4 text-left transition-colors ${
                        isSelected
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-semibold leading-snug">{doc.title}</div>
                      <div
                        className={`mt-1 text-[11px] ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {doc.docTypeLabel}
                        {doc.resolutionNumber ? ` · ${doc.resolutionNumber}` : ''}
                      </div>
                      <div className="mt-2 flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span
                          className={
                            isSelected
                              ? 'text-slate-200'
                              : doc.complianceStatus === 'CONFLICT_LEGAL'
                                ? 'font-medium text-red-700'
                                : doc.complianceStatus === 'COMPATIBLE_WITH_OBSERVATIONS'
                                  ? 'font-medium text-amber-700'
                                  : 'font-medium text-emerald-700'
                          }
                        >
                          {doc.complianceLabel}
                        </span>
                        <span>-{doc.potentialHoursSaved.toFixed(1)}h</span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Detalle de documento activo */}
              {activeDoc && (
                <div className="lg:col-span-8 space-y-6">
                  <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {activeDoc.title}
                        </h2>
                        <p className="mt-1 text-xs text-slate-600">{activeDoc.summary}</p>
                        <div className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums">
                          {activeDoc.docTypeLabel}
                          {activeDoc.resolutionNumber ? ` · ${activeDoc.resolutionNumber}` : ''} ·
                          Cargado por {activeDoc.uploadedByName} · SHA-256{' '}
                          {activeDoc.sha256Hash.slice(0, 12)}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xs text-slate-500">Ciclo actual → optimizado</div>
                        <div className="text-lg font-semibold text-slate-900">
                          {activeDoc.baselineTotalHours.toFixed(1)}h →{' '}
                          {activeDoc.optimizedTotalHours.toFixed(1)}h
                        </div>
                        <div className="text-xs font-medium text-emerald-700">
                          Ahorro potencial: {activeDoc.potentialHoursSaved.toFixed(1)}h
                        </div>
                      </div>
                    </div>

                    {/* Hallazgos de compatibilidad legal */}
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Dictamen de compatibilidad normativa ({activeDoc.findings.length})
                      </h3>
                      {activeDoc.findings.map((finding, idx) => (
                        <div
                          key={`${finding.code}-${idx}`}
                          className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs"
                        >
                          <div className="flex items-start gap-2.5">
                            {finding.severity === 'CONFLICT' ? (
                              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                            ) : finding.severity === 'SAFEGUARD' ? (
                              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                            ) : (
                              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                            )}
                            <div className="space-y-1">
                              <div className="font-semibold text-slate-900">{finding.title}</div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {finding.statute}
                              </div>
                              <p className="text-slate-700">{finding.detail}</p>
                              {finding.affectedSteps.length > 0 && (
                                <p className="text-[11px] text-slate-500">
                                  Pasos involucrados: {finding.affectedSteps.join(' · ')}
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Flujo registrado */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Secuencia declarada ({activeDoc.workflowSteps.length} pasos)
                      </h3>
                      <div className="overflow-x-auto rounded-md border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                            <tr>
                              <th className="px-3 py-2 font-medium">#</th>
                              <th className="px-3 py-2 font-medium">Actividad</th>
                              <th className="px-3 py-2 font-medium">Área</th>
                              <th className="px-3 py-2 font-medium">Origen</th>
                              <th className="px-3 py-2 text-right font-medium">Horas</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {activeDoc.workflowSteps.map((st) => (
                              <tr key={st.stepOrder}>
                                <td className="px-3 py-2 font-mono text-slate-500 tabular-nums">
                                  {st.stepOrder}
                                </td>
                                <td className="px-3 py-2 text-slate-900">
                                  {st.name}
                                  {st.documentsRequested.length > 0 && (
                                    <div className="text-[11px] text-slate-500">
                                      Docs: {st.documentsRequested.join(', ')}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-slate-700">
                                  {AREA_LABEL_MAP[st.areaCode] ?? st.areaCode}
                                </td>
                                <td className="px-3 py-2">
                                  <span
                                    className={
                                      st.legalBasisType === 'LEGAL'
                                        ? 'text-slate-700'
                                        : 'font-medium text-amber-700'
                                    }
                                  >
                                    {st.legalBasisType === 'LEGAL' ? 'Ley' : 'Política interna'}
                                  </span>
                                  {st.requiredSignature ? ' · Firma' : ''}
                                </td>
                                <td className="px-3 py-2 text-right font-mono text-slate-800 tabular-nums">
                                  {Number(st.estimatedHours).toFixed(1)}h
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </section>

                  {/* Recomendaciones de simplificación accionables */}
                  <section className="rounded-lg border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 px-5 py-3.5">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Recomendaciones de simplificación sin pérdida de control (
                        {activeDoc.recommendations.length})
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Cada propuesta incluye base legal LOOETA / LOSNCP y verificación explícita de
                        integridad de control NCI 401-01 CGE.
                      </p>
                    </div>

                    <div className="divide-y divide-slate-200">
                      {activeDoc.recommendations.length === 0 ? (
                        <p className="p-5 text-xs text-slate-500">
                          Este flujo interno no presenta pasos redundantes ni conflictos con la
                          LOOETA.
                        </p>
                      ) : (
                        activeDoc.recommendations.map((rec) => (
                          <div key={rec.id} className="p-5 space-y-3 text-xs">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <div className="font-mono text-[11px] text-slate-500">
                                  {rec.recommendationCode} · {rec.categoryLabel} · Prioridad{' '}
                                  {rec.priority === 'HIGH'
                                    ? 'Alta'
                                    : rec.priority === 'MEDIUM'
                                      ? 'Media'
                                      : 'Baja'}
                                </div>
                                <h4 className="mt-0.5 text-sm font-semibold text-slate-900">
                                  {rec.title}
                                </h4>
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0">
                                <div className="font-semibold text-emerald-700">
                                  -{rec.estimatedHoursSaved.toFixed(1)}h / proceso
                                </div>
                                <div
                                  className={
                                    rec.status === 'APPLIED'
                                      ? 'text-emerald-700'
                                      : rec.status === 'ACCEPTED'
                                        ? 'text-sky-700'
                                        : rec.status === 'DISMISSED'
                                          ? 'text-slate-500'
                                          : 'text-amber-700'
                                  }
                                >
                                  {rec.statusLabel}
                                </div>
                              </div>
                            </div>

                            <p className="text-slate-700">{rec.description}</p>

                            <div className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 md:grid-cols-2">
                              <div>
                                <span className="font-semibold text-slate-800">Base legal: </span>
                                <span className="text-slate-600">{rec.legalBasis}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-emerald-800">
                                  Garantía de control CGE:{' '}
                                </span>
                                <span className="text-slate-700">{rec.controlImpactCheck}</span>
                              </div>
                            </div>

                            {rec.decisionNote && (
                              <div className="text-[11px] text-slate-600">
                                Última decisión ({rec.decidedByName ?? 'Autoridad'}):{' '}
                                <span className="font-medium text-slate-900">
                                  {rec.decisionNote}
                                </span>
                              </div>
                            )}

                            {payload.canDecideRecommendations && (
                              <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
                                <input
                                  type="text"
                                  value={decisionNoteById[rec.id] ?? ''}
                                  onChange={(e) =>
                                    setDecisionNoteById((prev) => ({
                                      ...prev,
                                      [rec.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Justificación de aprobación, aplicación o descarte…"
                                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                                />
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={decidingRecId === rec.id}
                                    onClick={() => void handleDecision(rec.id, 'ACCEPTED')}
                                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap disabled:opacity-50"
                                  >
                                    Aceptar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={decidingRecId === rec.id}
                                    onClick={() => void handleDecision(rec.id, 'APPLIED')}
                                    className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
                                  >
                                    Marcar aplicada
                                  </button>
                                  <button
                                    type="button"
                                    disabled={decidingRecId === rec.id}
                                    onClick={() => void handleDecision(rec.id, 'DISMISSED')}
                                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap disabled:opacity-50"
                                  >
                                    Descartar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </section>
                </div>
              )}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}