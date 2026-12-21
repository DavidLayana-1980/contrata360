import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Plus, Radar, ShieldAlert } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  PROCEDURE_TYPE_OPTIONS,
  type AnnualRadarReport,
} from '../types/normative.ts';
import { MODE_LABELS, type WorkspaceBootstrap } from '../types/workspace.ts';

interface RadarPanelProps {
  data: WorkspaceBootstrap;
}

export function RadarPanel({ data }: RadarPanelProps) {
  const { mode, activeOrgId } = data.activeContext;
  const effectiveOrgId = mode === 'INDIVIDUAL_SERVANT' ? null : activeOrgId;

  const [fiscalYear, setFiscalYear] = useState(new Date().getFullYear());
  const [report, setReport] = useState<AnnualRadarReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Formulario rápido para registrar compras/procesos del año fiscal
  const [title, setTitle] = useState('');
  const [cpcCode, setCpcCode] = useState('871410011');
  const [procedureType, setProcedureType] = useState<string>('INFIMA_CUANTIA');
  const [budgetUsd, setBudgetUsd] = useState('4500');
  const [supplierRuc, setSupplierRuc] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadRadar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ fiscalYear: String(fiscalYear) });
      if (effectiveOrgId) params.set('orgId', String(effectiveOrgId));

      const res = await authFetch(`/api/normative/radar?${params.toString()}`);
      const payload = (await res.json()) as AnnualRadarReport & { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cargar el radar anual.');
      setReport(payload);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error cargando radar.');
    } finally {
      setLoading(false);
    }
  }, [effectiveOrgId, fiscalYear]);

  useEffect(() => {
    void loadRadar();
  }, [loadRadar]);

  const handleLogEntry = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const parsedBudget = Number(budgetUsd);
      if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
        throw new Error('Ingresa un monto sin IVA válido.');
      }
      const res = await authFetch('/api/normative/radar/entries', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: effectiveOrgId,
          title: title.trim(),
          cpcCode: cpcCode.trim(),
          procedureType,
          budgetUsd: parsedBudget,
          fiscalYear,
          isGenProcess: procedureType === 'GIRO_ESPECIFICO_NEGOCIO',
          awardedSupplierRuc: supplierRuc.trim() || null,
          awardedSupplierName: supplierName.trim() || null,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la compra.');

      setTitle('');
      setBudgetUsd('');
      setSupplierRuc('');
      setSupplierName('');
      await loadRadar();
      setFeedback({
        type: 'ok',
        text: 'Compra registrada en PostgreSQL. Radar anti-fraccionamiento y recurrencia recalculados.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error registrando compra.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Radar anti-fraccionamiento y recurrencia (DE 193)
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Control anual acumulado por familia CPC frente al tope de Ínfima Cuantía (USD 10.000) y
            detección de identidad subjetiva servidor–proveedor en ≥ 2 procesos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="radar-year" className="text-xs font-medium text-slate-600">
            Año fiscal
          </label>
          <select
            id="radar-year"
            value={fiscalYear}
            onChange={(e) => setFiscalYear(Number(e.target.value))}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
          >
            {[2025, 2026, 2027].map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error}
        </div>
      )}

      {/* Métricas resumen */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Procesos monitoreados ({fiscalYear})</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {report?.totals.processCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Ámbito: {MODE_LABELS[mode]}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Presupuesto acumulado sin IVA</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            USD {(report?.totals.totalBudgetUsd ?? 0).toLocaleString('es-EC', { minimumFractionDigits: 2 })}
          </p>
          <p className="mt-1 text-xs text-slate-500">Todos los procedimientos</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Familias CPC en alerta</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              (report?.totals.fragmentationAlerts ?? 0) > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {report?.totals.fragmentationAlerts ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Umbral Ínfima: USD 10.000</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Alertas Recurrencia (DE 193)</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              (report?.totals.recurrenceAlerts ?? 0) > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {report?.totals.recurrenceAlerts ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Parejas servidor–RUC ≥ 2</p>
        </div>
      </section>

      {/* Formulario de registro rápido */}
      <section className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Radar className="h-4 w-4 text-slate-700" />
          <span>01. Registrar compra o proceso en el radar anual ({fiscalYear})</span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Cada registro se guarda en PostgreSQL, valida el carril GEN si aplica y recalcula en vivo
          fraccionamiento por CPC y recurrencia subjetiva DE 193.
        </p>

        {feedback && (
          <div
            className={`mt-4 rounded-lg border px-4 py-2.5 text-xs ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={(e) => void handleLogEntry(e)} className="mt-4 space-y-4">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="md:col-span-2">
              <label htmlFor="rad-title" className="block text-xs font-medium text-slate-700">
                Objeto / Descripción de la compra
              </label>
              <input
                id="rad-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Mantenimiento preventivo de vehículos institucionales (Trimestre 1)"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="rad-cpc" className="block text-xs font-medium text-slate-700">
                CPC Nivel 9 (9 dígitos)
              </label>
              <input
                id="rad-cpc"
                type="text"
                required
                maxLength={9}
                pattern="\d{9}"
                value={cpcCode}
                onChange={(e) => setCpcCode(e.target.value.replace(/\D/g, ''))}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="rad-budget" className="block text-xs font-medium text-slate-700">
                Monto sin IVA (USD)
              </label>
              <input
                id="rad-budget"
                type="number"
                step="0.01"
                min="1"
                required
                value={budgetUsd}
                onChange={(e) => setBudgetUsd(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <label htmlFor="rad-proc" className="block text-xs font-medium text-slate-700">
                Procedimiento aplicado
              </label>
              <select
                id="rad-proc"
                value={procedureType}
                onChange={(e) => setProcedureType(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {PROCEDURE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rad-ruc" className="block text-xs font-medium text-slate-700">
                RUC proveedor adjudicado (opcional · Recurrencia)
              </label>
              <input
                id="rad-ruc"
                type="text"
                maxLength={13}
                value={supplierRuc}
                onChange={(e) => setSupplierRuc(e.target.value.replace(/\D/g, ''))}
                placeholder="1790012345001"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="rad-supname" className="block text-xs font-medium text-slate-700">
                Razón social del proveedor (opcional)
              </label>
              <input
                id="rad-supname"
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Ej. Servicios Técnicos Andinos S.A."
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {submitting ? 'Registrando…' : 'Registrar compra en el radar'}
          </button>
        </form>
      </section>

      {/* Tabla 1: Acumulado anual por Familia CPC */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            02. Control anti-fraccionamiento por familia CPC (5 dígitos)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Agrupa las contrataciones del año {fiscalYear} para detectar compras recurrentes
            divididas bajo Ínfima Cuantía que superan el límite legal de USD 10.000.
          </p>
        </div>

        {loading && !report ? (
          <div className="px-6 py-8 text-xs text-slate-500">Calculando acumulados anuales…</div>
        ) : !report || report.cpcFamilies.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-500">
            Aún no hay compras registradas para el año {fiscalYear}. Registra dos compras con el
            mismo CPC en el formulario superior para ver el cálculo de fraccionamiento en vivo.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Familia CPC (5 díg.)</th>
                  <th className="px-4 py-3 text-right">Procesos / Ínfimas</th>
                  <th className="px-4 py-3 text-right">Acumulado Ínfimas</th>
                  <th className="px-4 py-3 text-right">% Tope $10k</th>
                  <th className="px-6 py-3 text-right">Estado control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {report.cpcFamilies.map((fam) => (
                  <tr key={fam.parentCode5} className="hover:bg-slate-50">
                    <td className="px-6 py-3">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {fam.parentCode5}
                      </span>
                      <span className="block font-mono text-[11px] text-slate-500">
                        CPCs: {fam.cpcCodes.join(', ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {fam.processCount} total · {fam.infimaCount} ínf.
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-sm font-medium text-slate-900 tabular-nums">
                      USD {fam.infimaTotalUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-medium text-slate-700 tabular-nums">
                      {fam.pctOfInfimaCap}%
                    </td>
                    <td className="px-6 py-3 text-right whitespace-nowrap">
                      {fam.riskLevel === 'BLOCKING_FRAGMENTATION' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Fraccionamiento detectado
                        </span>
                      ) : fam.riskLevel === 'WARNING' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Próximo al tope anual
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Sin alerta
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Tabla 2: Radar de Recurrencia DE 193 */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            03. Radar de recurrencia subjetiva (Glosario Decreto Ejecutivo N.° 193)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Detecta cuando un mismo servidor público interviene en 2 o más procedimientos adjudicados
            al mismo RUC contratista.
          </p>
        </div>

        {!report || report.recurrencePairs.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-500">
            Sin adjudicaciones con RUC registradas en {fiscalYear}. Ingresa el RUC del proveedor al
            registrar compras para activar el cruce de recurrencia.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Proveedor adjudicado (RUC)</th>
                  <th className="px-4 py-3">Servidor interviniente</th>
                  <th className="px-4 py-3 text-right">Procedimientos</th>
                  <th className="px-4 py-3 text-right">Total adjudicado</th>
                  <th className="px-6 py-3 text-right">Evaluación DE 193</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {report.recurrencePairs.map((pair) => (
                  <tr key={`${pair.supplierRuc}-${pair.servantUserId}`} className="hover:bg-slate-50">
                    <td className="px-6 py-3">
                      <span className="font-medium text-slate-900">{pair.supplierName}</span>
                      <span className="block font-mono text-xs text-slate-500 tabular-nums">
                        RUC {pair.supplierRuc}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-700">{pair.servantName}</td>
                    <td className="px-4 py-3 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {pair.procedureCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-sm text-slate-900 tabular-nums">
                      USD {pair.totalAwardedUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-6 py-3 text-right whitespace-nowrap">
                      {pair.isRecurrentAlert ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Alerta de Recurrencia (≥ 2)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Único registro
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}