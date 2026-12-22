import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  EnablementStepCode,
  EnablementStepStateDto,
  SupplierEnablementGuideDto,
} from '../types/block5.ts';

interface SupplierEnablementGuidePanelProps {
  organizationId: number;
  onNavigateTab: (targetTab: 'vault' | 'copilot' | 'bids') => void;
}

const PHASE_LABELS: Record<EnablementStepStateDto['phase'], string> = {
  SRI: 'Fase 1 · SRI e IESS',
  FIRMA_EC: 'Fase 2 · Firma Electrónica',
  SERCOP_RUP: 'Fase 3 · Registro RUP / SERCOP',
  SOCE_OFERTA: 'Fase 4 · Bóveda y Primera Oferta',
};

export function SupplierEnablementGuidePanel({
  organizationId,
  onNavigateTab,
}: SupplierEnablementGuidePanelProps) {
  const [guide, setGuide] = useState<SupplierEnablementGuideDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [savingStep, setSavingStep] = useState<EnablementStepCode | null>(null);
  const [savingTargetDate, setSavingTargetDate] = useState(false);

  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [targetDateInput, setTargetDateInput] = useState('');

  const loadGuide = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/supplier/enablement-guide?orgId=${organizationId}`);
      const payload = (await res.json()) as {
        guide?: SupplierEnablementGuideDto;
        error?: string;
      };
      if (!res.ok || !payload.guide) {
        throw new Error(payload.error || 'No se pudo cargar la guía de habilitación SRI/RUP.');
      }
      setGuide(payload.guide);
      setTargetDateInput(payload.guide.targetFirstBidDate ?? '');
      const notesMap: Record<string, string> = {};
      for (const s of payload.guide.steps) {
        notesMap[s.code] = s.notes || '';
      }
      setDraftNotes(notesMap);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'No se pudo cargar la guía de habilitación SRI/RUP.',
      );
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void loadGuide();
  }, [loadGuide]);

  const handleToggleStep = async (step: EnablementStepStateDto) => {
    setSavingStep(step.code);
    setError(null);
    setSuccessMsg(null);
    try {
      const nextCompleted = !step.manualCompleted;
      const res = await authFetch('/api/supplier/enablement-guide/step', {
        method: 'PUT',
        body: JSON.stringify({
          organizationId,
          stepCode: step.code,
          completed: nextCompleted,
        }),
      });
      const payload = (await res.json()) as {
        guide?: SupplierEnablementGuideDto;
        error?: string;
      };
      if (!res.ok || !payload.guide) {
        throw new Error(payload.error || 'No se pudo actualizar el estado del paso.');
      }
      setGuide(payload.guide);
      setSuccessMsg(
        nextCompleted
          ? `Paso ${step.order} marcado como completado.`
          : `Se retiró la marca manual del paso ${step.order}.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error actualizando el paso.');
    } finally {
      setSavingStep(null);
    }
  };

  const handleSaveNotes = async (step: EnablementStepStateDto) => {
    setSavingStep(step.code);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/supplier/enablement-guide/step', {
        method: 'PUT',
        body: JSON.stringify({
          organizationId,
          stepCode: step.code,
          notes: (draftNotes[step.code] ?? '').trim(),
        }),
      });
      const payload = (await res.json()) as {
        guide?: SupplierEnablementGuideDto;
        error?: string;
      };
      if (!res.ok || !payload.guide) {
        throw new Error(payload.error || 'No se pudieron guardar las notas del paso.');
      }
      setGuide(payload.guide);
      setSuccessMsg(`Notas del paso ${step.order} guardadas.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error guardando notas.');
    } finally {
      setSavingStep(null);
    }
  };

  const handleSaveTargetDate = async () => {
    if (!guide) return;
    setSavingTargetDate(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const firstStep = guide.steps[0]?.code ?? 'STEP_01_RUC_SRI';
      const res = await authFetch('/api/supplier/enablement-guide/step', {
        method: 'PUT',
        body: JSON.stringify({
          organizationId,
          stepCode: firstStep,
          targetFirstBidDate: targetDateInput || null,
        }),
      });
      const payload = (await res.json()) as {
        guide?: SupplierEnablementGuideDto;
        error?: string;
      };
      if (!res.ok || !payload.guide) {
        throw new Error(payload.error || 'No se pudo guardar la fecha objetivo.');
      }
      setGuide(payload.guide);
      setSuccessMsg(
        targetDateInput
          ? `Fecha objetivo para tu primera oferta fijada en ${targetDateInput}.`
          : 'Fecha objetivo limpiada.',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error guardando fecha objetivo.');
    } finally {
      setSavingTargetDate(false);
    }
  };

  if (loading && !guide) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-ec-border bg-white p-8 text-sm text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-ec-blue-900" />
        Evaluando tu estado real en SRI, Bóveda Habilitante, RUP y FirmaEC…
      </div>
    );
  }

  if (!guide) {
    return (
      <div className="rounded-lg border border-ec-red-200 bg-ec-red-50 p-6 text-sm text-ec-red-700">
        {error || 'No se pudo cargar la guía de habilitación.'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Cabecera y resumen de progreso */}
      <div className="rounded-lg border border-ec-border bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wide text-ec-blue-700">
              Ruta de Habilitación Guiada · Proveedores Ecuador
            </p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-ec-blue-950">
              Guía “Cero Abandono”: SRI · IESS · FirmaEC · RUP · SOCE
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Hoja de ruta paso a paso para{' '}
              <span className="font-semibold text-slate-900">{guide.organizationName}</span> (RUC{' '}
              <span className="font-mono">{guide.organizationRuc}</span>). Los pasos se detectan
              automáticamente cuando validas tu RUC en el SRI, importas tu RUP, llenas tu Bóveda o
              verificas tu FirmaEC.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5">
              <Calendar className="h-4 w-4 text-slate-500" />
              <label htmlFor="target-first-bid-date" className="text-xs font-medium text-slate-600">
                Meta 1.ª oferta:
              </label>
              <input
                id="target-first-bid-date"
                type="date"
                value={targetDateInput}
                onChange={(e) => setTargetDateInput(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-800 focus:border-ec-blue-900 focus:outline-none"
              />
              <button
                type="button"
                disabled={savingTargetDate}
                onClick={() => void handleSaveTargetDate()}
                className="inline-flex items-center gap-1 rounded bg-ec-blue-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50"
              >
                {savingTargetDate ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Save className="h-3 w-3" />
                )}
                Guardar
              </button>
            </div>

            <button
              type="button"
              onClick={() => void loadGuide()}
              disabled={loading}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Re-evaluar
            </button>
          </div>
        </div>

        {/* Franja de KPIs de progreso */}
        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-ec-border pt-5 sm:grid-cols-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Avance de habilitación</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-ec-blue-950 tabular-nums">
                {guide.progressPct}%
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {guide.completedCount} de {guide.totalSteps} pasos
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-sm bg-slate-100">
              <div
                className={`h-full transition-all duration-300 ${
                  guide.progressPct === 100 ? 'bg-emerald-600' : 'bg-ec-blue-900'
                }`}
                style={{ width: `${guide.progressPct}%` }}
              />
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500">Tiempo estimado restante</p>
            <p className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold text-ec-blue-950 tabular-nums">
              <Clock className="h-5 w-5 text-ec-gold-600" />
              {guide.remainingEstimatedMinutes === 0
                ? '0 min'
                : `${guide.remainingEstimatedMinutes} min`}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {guide.remainingEstimatedMinutes === 0
                ? 'Empresa completamente habilitada para ofertar en el SOCE.'
                : 'Estimación práctica ejecutando los trámites en orden.'}
            </p>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500">Siguiente acción recomendada</p>
            {guide.nextRecommendedStepTitle ? (
              <p className="mt-1 text-sm font-semibold text-ec-blue-900">
                {guide.nextRecommendedStepTitle}
              </p>
            ) : (
              <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
                <ShieldCheck className="h-4 w-4" />
                Todos los requisitos habilitantes están cubiertos
              </p>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-ec-red-200 bg-ec-red-50 px-4 py-3 text-sm text-ec-red-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* Listado de los 7 pasos */}
      <div className="space-y-4">
        {guide.steps.map((step) => {
          const isNext = guide.nextRecommendedStepCode === step.code;
          const isBusy = savingStep === step.code;
          const currentNote = draftNotes[step.code] ?? '';
          const noteDirty = currentNote.trim() !== (step.notes || '').trim();

          return (
            <div
              key={step.code}
              className={`rounded-lg border bg-white p-5 transition-colors ${
                step.completed
                  ? 'border-emerald-200'
                  : isNext
                    ? 'border-ec-blue-700'
                    : 'border-ec-border'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleStep(step)}
                    title={
                      step.manualCompleted
                        ? 'Quitar marca manual de completado'
                        : 'Marcar paso como completado manualmente'
                    }
                    className="mt-0.5 shrink-0 text-slate-400 transition-colors hover:text-ec-blue-900 disabled:opacity-50"
                  >
                    {isBusy ? (
                      <Loader2 className="h-5 w-5 animate-spin text-ec-blue-900" />
                    ) : step.completed ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    ) : (
                      <Circle className="h-5 w-5 text-slate-300" />
                    )}
                  </button>

                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono font-semibold text-ec-blue-900">
                        Paso {step.order}/7
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-medium text-slate-600">{PHASE_LABELS[step.phase]}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        ~{step.estimatedMinutes} min
                      </span>
                      {isNext && !step.completed && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-ec-blue-700">
                            Siguiente paso sugerido
                          </span>
                        </>
                      )}
                      {step.autoCompleted && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-emerald-700">
                            Verificado automáticamente
                          </span>
                        </>
                      )}
                    </div>

                    <h3 className="mt-1 text-base font-bold text-slate-900">{step.title}</h3>
                    <p className="mt-1 text-sm text-slate-600">{step.summary}</p>

                    {step.autoReason && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        Evidencia detectada: {step.autoReason}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={step.officialPortalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {step.officialPortalLabel}
                    <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
                  </a>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(step.internalTargetTab)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-ec-blue-700 whitespace-nowrap"
                  >
                    {step.internalActionLabel}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Acciones clave + Trampa frecuente */}
              <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Lista práctica de ejecución
                  </p>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                    {step.checklistActions.map((action, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="mt-0.5 font-mono text-[11px] font-semibold text-ec-blue-700">
                          {idx + 1}.
                        </span>
                        <span>{action}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="lg:col-span-5">
                  <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div>
                        <p className="text-xs font-semibold text-amber-900">
                          Evita el abandono / rechazo
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-amber-800">
                          {step.commonTrapWarning}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Notas del proveedor para este paso */}
                  <div className="mt-3">
                    <label
                      htmlFor={`note-${step.code}`}
                      className="block text-[11px] font-medium text-slate-500"
                    >
                      Bitácora personal del trámite (N.º ticket, fecha renovación, responsable)
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        id={`note-${step.code}`}
                        type="text"
                        maxLength={600}
                        value={currentNote}
                        onChange={(e) =>
                          setDraftNotes((prev) => ({ ...prev, [step.code]: e.target.value }))
                        }
                        placeholder="Ej. Certificado .p12 renovado en BCE, vence en 12/2027…"
                        className="min-h-[34px] flex-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs text-slate-900 focus:border-ec-blue-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !noteDirty}
                        onClick={() => void handleSaveNotes(step)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Guardar nota
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}