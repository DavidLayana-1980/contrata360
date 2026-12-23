import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileSpreadsheet,
  Send,
  Upload,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import { NormativeHintPopover } from './NormativeHintPopover.tsx';
import type { ProcessListItem } from '../types/processes.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';

interface ServantCalculatorsPanelProps {
  data: WorkspaceBootstrap;
  initialCalculatorId?: CalculatorTabId;
  initialProcessId?: number | null;
}

export type CalculatorTabId =
  | 'PROCEDURE_SELECTOR'
  | 'EXPERIENCE'
  | 'BUDGET_DISPERSION'
  | 'ANTI_FRAGMENTATION'
  | 'FINANCIAL_RATIOS'
  | 'EVALUATION_MATRIX'
  | 'SOCE_SCHEDULE'
  | 'PENALTIES'
  | 'GUARANTEES'
  | 'ECONOMIC_LIQUIDATION'
  | 'MODIFICATION_CAPS'
  | 'PRICE_ADJUSTMENT';

interface CalculatorMeta {
  id: CalculatorTabId;
  group: 'PREPARATORIA' | 'PRECONTRACTUAL' | 'CONTRACTUAL';
  shortLabel: string;
  title: string;
  subtitle: string;
}

const CALCULATORS: CalculatorMeta[] = [
  {
    id: 'PROCEDURE_SELECTOR',
    group: 'PREPARATORIA',
    shortLabel: 'Selector de procedimiento',
    title: 'Selector Dinámico del Procedimiento de Contratación',
    subtitle: 'Clasificación por objeto, normalización, Catálogo, Régimen Especial/GEN y cuantía frente al PIE.',
  },
  {
    id: 'EXPERIENCE',
    group: 'PREPARATORIA',
    shortLabel: 'Experiencia general y específica',
    title: 'Calculadora de Experiencia General y Específica',
    subtitle: 'Temporalidades admisibles y porcentajes mínimos no discriminatorios SERCOP.',
  },
  {
    id: 'BUDGET_DISPERSION',
    group: 'PREPARATORIA',
    shortLabel: 'Presupuesto y dispersión',
    title: 'Presupuesto Referencial y Análisis de Dispersión',
    subtitle: 'Media, mediana, mínimo, desviación estándar y detección estadística de valores atípicos.',
  },
  {
    id: 'ANTI_FRAGMENTATION',
    group: 'PREPARATORIA',
    shortLabel: 'Anti-fraccionamiento y recurrencia',
    title: 'Analizador Anti-Fraccionamiento y Recurrencia (con CSV)',
    subtitle: 'Cruce por CPC 9 dígitos, familia 5 dígitos e histórico importado contra el tope anual.',
  },
  {
    id: 'FINANCIAL_RATIOS',
    group: 'PREPARATORIA',
    shortLabel: 'Índices financieros',
    title: 'Validador de Índices Financieros',
    subtitle: 'Solvencia, endeudamiento y capital de trabajo para personas naturales y jurídicas.',
  },
  {
    id: 'EVALUATION_MATRIX',
    group: 'PRECONTRACTUAL',
    shortLabel: 'Evaluación técnica / económica y VAE',
    title: 'Matriz Automatizada de Evaluación Técnica, Económica y VAE',
    subtitle: 'Cumple/No Cumple, ponderación Consultoría/Subasta/Licitación, VAE y preferencias MYPES/EPS.',
  },
  {
    id: 'SOCE_SCHEDULE',
    group: 'PRECONTRACTUAL',
    shortLabel: 'Plazos y cronograma SOCE',
    title: 'Calculadora de Plazos y Cronograma Oficial COMPRASPÚBLICAS',
    subtitle: 'Días hábiles con feriados nacionales y locales de Ecuador vs. días calendario.',
  },
  {
    id: 'PENALTIES',
    group: 'CONTRACTUAL',
    shortLabel: 'Multas y penalidades',
    title: 'Calculadora de Multas y Penalidades Contractuales',
    subtitle: 'Cómputo diario (mínimo 1‰ Art. 71 LOSNCP) y control del umbral 5% (Art. 94).',
  },
  {
    id: 'GUARANTEES',
    group: 'CONTRACTUAL',
    shortLabel: 'Garantías y vigencias',
    title: 'Panel Parametrizado de Garantías y Vigencias (Art. 74–76 LOSNCP)',
    subtitle: 'Regla verificable por PIE × coeficiente, garantía adicional oferta baja, anticipo 100% y alertas de renovación.',
  },
  {
    id: 'ECONOMIC_LIQUIDATION',
    group: 'CONTRACTUAL',
    shortLabel: 'Liquidación económica y anticipo',
    title: 'Liquidación Económica de Planillas y Amortización de Anticipo',
    subtitle: 'IVA 15%, retenciones SRI (IR e IVA), retención 0,4% DE 461, multas y amortización programada.',
  },
  {
    id: 'MODIFICATION_CAPS',
    group: 'CONTRACTUAL',
    shortLabel: 'Topes modificaciones',
    title: 'Topes Legales en Modificaciones Contractuales (Arts. 85–89)',
    subtitle: 'Control de complementarios (8% / 35% consultoría), cantidades de obra (5%) y órdenes de trabajo (2%).',
  },
  {
    id: 'PRICE_ADJUSTMENT',
    group: 'CONTRACTUAL',
    shortLabel: 'Reajuste de precios (INEC)',
    title: 'Calculadora de Reajuste de Precios Polinómico (Arts. 82–84)',
    subtitle: 'Validación de coeficientes polinómicos (∑p = 1.000) e índices INEC base vs. planilla.',
  },
];

export function ServantCalculatorsPanel({
  data,
  initialCalculatorId = 'PROCEDURE_SELECTOR',
  initialProcessId = null,
}: ServantCalculatorsPanelProps) {
  const [activeCalc, setActiveCalc] = useState<CalculatorTabId>(initialCalculatorId);
  const [processes, setProcesses] = useState<ProcessListItem[]>([]);
  const [selectedProcessId, setSelectedProcessId] = useState<number | null>(initialProcessId);
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const profilePieUsd = data.user.institutionProfile?.pieAmountUsd || 35_536_000_000;
  const profilePieYear = data.user.institutionProfile?.pieFiscalYear || new Date().getFullYear();

  // Estados de formularios por calculadora
  const [procForm, setProcForm] = useState({
    objectType: 'BIENES' as 'BIENES' | 'SERVICIOS' | 'OBRA' | 'CONSULTORIA',
    isNormalized: true,
    inCatalogoElectronico: false,
    hasCatalogoDesbloqueo: false,
    isRegimenEspecial: false,
    isEmergencia: false,
    isGenAuthorized: false,
    budgetUsd: 25000,
    pieAmountUsd: profilePieUsd,
    pieFiscalYear: profilePieYear,
  });

  const [expForm, setExpForm] = useState({
    budgetUsd: 80000,
    generalPct: 15,
    specificPct: 7.5,
    minContractPctOfSpecific: 5,
    generalYearsWindow: 15,
    specificYearsWindow: 5,
  });

  const [dispQuotes, setDispQuotes] = useState([
    { supplierName: 'Proforma 1', supplierRuc: '', amountUsd: 42000 },
    { supplierName: 'Proforma 2', supplierRuc: '', amountUsd: 44500 },
    { supplierName: 'Proforma 3', supplierRuc: '', amountUsd: 45800 },
  ]);
  const [dispMethod, setDispMethod] = useState<
    'PROMEDIO_SIN_ATIPICOS' | 'MEDIANA' | 'PROMEDIO' | 'MENOR_VALOR'
  >('PROMEDIO_SIN_ATIPICOS');
  const [dispOutlierPct, setDispOutlierPct] = useState(25);

  const [antiFragForm, setAntiFragForm] = useState({
    fiscalYear: new Date().getFullYear(),
    proposedCpcCode: '452300011',
    proposedBudgetUsd: 4500,
    proposedSupplierRuc: '',
    csvText: '',
  });

  const [finForm, setFinForm] = useState({
    personType: 'JURIDICA' as 'NATURAL' | 'JURIDICA',
    currentAssetsUsd: 120000,
    currentLiabilitiesUsd: 65000,
    totalLiabilitiesUsd: 90000,
    equityUsd: 110000,
    budgetUsd: 80000,
    minSolvencyThreshold: 1.0,
    maxIndebtednessThreshold: 1.5,
  });

  const [evalForm, setEvalForm] = useState({
    procedureType: 'CONCURSO_CONSULTORIA' as 'SUBASTA_INVERSA' | 'LICITACION' | 'CONCURSO_CONSULTORIA',
    budgetUsd: 60000,
    technicalWeightPct: 80,
    economicWeightPct: 20,
    vaeThresholdPct: 40,
    bids: [
      { bidderName: 'Oferente A', bidderRuc: '', cumpleTecnico: true, technicalScore: 92, economicOfferUsd: 56000, declaredVaePct: 65, isMypeOrEps: true, isLocalLocality: true },
      { bidderName: 'Oferente B', bidderRuc: '', cumpleTecnico: true, technicalScore: 86, economicOfferUsd: 52500, declaredVaePct: 30, isMypeOrEps: false, isLocalLocality: false },
    ],
  });

  const [soceForm, setSoceForm] = useState({
    procedureType: 'SUBASTA_INVERSA',
    publicationDateIso: new Date().toISOString().slice(0, 10),
    questionsDays: 2,
    answersDays: 2,
    bidsSubmissionDays: 5,
    convalidationRequestDays: 2,
    convalidationResponseDays: 3,
    qualificationDays: 3,
    awardDays: 2,
  });

  const [penForm, setPenForm] = useState({
    contractTotalUsd: 50000,
    delayedObligationUsd: 18000,
    dailyPenaltyPerMil: 1,
    dueDateIso: new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
    actualDeliveryIso: new Date().toISOString().slice(0, 10),
    priorAccumulatedPenaltiesUsd: 0,
  });

  // Garantía de Fiel Cumplimiento: 100% parametrizada y verificable (sin umbrales ocultos)
  const [guarForm, setGuarForm] = useState({
    contractAmountUsd: 120000,
    referenceBudgetUsd: 135000,
    pieAmountUsd: profilePieUsd,
    pieFiscalYear: profilePieYear,
    pieCoefficient: 0.000002,
    fielCumplimientoRatePct: 5,
    lowBidTriggerPct: 10,
    lowBidAdditionalMode: 'DIFFERENCE_TO_REFERENCE' as 'DIFFERENCE_TO_REFERENCE' | 'EXTRA_5_PCT',
    exemptReason: 'NONE' as
      | 'NONE'
      | 'INFIMA_CUANTIA'
      | 'COMPRA_INMUEBLE'
      | 'CONTRATO_MENOR_UMBRAL'
      | 'OTRA_EXCEPCION_LEGAL',
    advancePct: 30,
    contractEndDateIso: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
    renewalLeadDays: 15,
    technicalGuaranteeMonths: 12,
  });

  const [liqForm, setLiqForm] = useState({
    contractBudgetUsd: 120000,
    installmentNetUsd: 40000,
    ivaRatePct: 15,
    incomeTaxRetentionPct: 2.75,
    ivaRetentionPct: 30,
    advancePct: 30,
    remainingAdvanceBalanceUsd: 36000,
    penaltyUsd: 0,
  });

  const [modForm, setModForm] = useState({
    contractType: 'OBRA' as 'OBRA' | 'BIENES_SERVICIOS' | 'CONSULTORIA',
    originalContractUsd: 250000,
    complementaryAccumulatedUsd: 0,
    proposedComplementaryUsd: 15000,
    quantityDiffAccumulatedUsd: 0,
    proposedQuantityDiffUsd: 8000,
    workOrdersAccumulatedUsd: 0,
    proposedWorkOrdersUsd: 2500,
    hasBudgetCertification: true,
  });

  const [priceAdjForm, setPriceAdjForm] = useState({
    installmentNetUsd: 45000,
    waivedByContractor: false,
    terms: [
      { symbol: 'p1', label: 'Mano de obra (C1)', coefficient: 0.35, baseIndexB0: 100, currentIndexB1: 104.5 },
      { symbol: 'p2', label: 'Materiales principales (C2)', coefficient: 0.45, baseIndexB0: 100, currentIndexB1: 106.2 },
      { symbol: 'p3', label: 'Equipo y maquinaria (C3)', coefficient: 0.1, baseIndexB0: 100, currentIndexB1: 102.0 },
      { symbol: 'px', label: 'Término fijo / indirectos (x)', coefficient: 0.1, baseIndexB0: 100, currentIndexB1: 100 },
    ],
  });

  const loadProcesses = useCallback(async () => {
    try {
      const res = await authFetch('/api/processes?mode=INDIVIDUAL_SERVANT');
      if (res.ok) {
        const json = (await res.json()) as { processes?: ProcessListItem[] };
        setProcesses(json.processes ?? []);
      }
    } catch {
      // Silencioso
    }
  }, []);

  useEffect(() => {
    void loadProcesses();
  }, [loadProcesses]);

  // Al cambiar de expediente vinculado, prellenar presupuestos relevantes
  const handleSelectProcess = (procId: number | null) => {
    setSelectedProcessId(procId);
    const proc = processes.find((p) => p.id === procId);
    if (!proc) return;
    const b = Number(proc.budgetUsd) || 0;
    setProcForm((prev) => ({ ...prev, budgetUsd: b }));
    setExpForm((prev) => ({ ...prev, budgetUsd: b }));
    setGuarForm((prev) => ({ ...prev, contractAmountUsd: b, referenceBudgetUsd: b }));
    setLiqForm((prev) => ({ ...prev, contractBudgetUsd: b }));
    setModForm((prev) => ({ ...prev, originalContractUsd: b }));
    setPenForm((prev) => ({ ...prev, contractTotalUsd: b }));
    setAntiFragForm((prev) => ({ ...prev, proposedCpcCode: proc.cpcCode, proposedBudgetUsd: b }));
  };

  const parseCsvRows = (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const rows: Array<{
      code?: string;
      title?: string;
      cpcCode: string;
      budgetUsd: number;
      supplierRuc?: string;
    }> = [];
    for (const line of lines) {
      const cols = line.split(/[;,\t]/).map((c) => c.trim());
      if (cols.length < 2) continue;
      // Soporta formato: CPC, Monto[, RUC, Código, Objeto] o Código, Objeto, CPC, Monto, RUC
      const cpcCandidate = cols.find((c) => /^\d{5,9}$/.test(c));
      const numCandidate = cols.find((c) => /^\d+(?:[.,]\d{1,2})?$/.test(c) && c !== cpcCandidate);
      if (!cpcCandidate || !numCandidate) continue;
      const rucCandidate = cols.find((c) => /^\d{13}$/.test(c));
      rows.push({
        cpcCode: cpcCandidate,
        budgetUsd: Number(numCandidate.replace(',', '.')),
        supplierRuc: rucCandidate,
        code: cols[0] !== cpcCandidate ? cols[0] : undefined,
        title: cols[1] && cols[1] !== numCandidate && cols[1] !== cpcCandidate ? cols[1] : undefined,
      });
    }
    return rows;
  };

  const getCurrentPayload = (): Record<string, unknown> => {
    switch (activeCalc) {
      case 'PROCEDURE_SELECTOR':
        return procForm;
      case 'EXPERIENCE':
        return expForm;
      case 'BUDGET_DISPERSION':
        return {
          quotes: dispQuotes,
          selectionMethod: dispMethod,
          outlierThresholdPct: dispOutlierPct,
        };
      case 'FINANCIAL_RATIOS':
        return finForm;
      case 'EVALUATION_MATRIX':
        return evalForm;
      case 'SOCE_SCHEDULE':
        return soceForm;
      case 'PENALTIES':
        return penForm;
      case 'GUARANTEES':
        return guarForm;
      case 'ECONOMIC_LIQUIDATION':
        return liqForm;
      case 'MODIFICATION_CAPS':
        return modForm;
      case 'PRICE_ADJUSTMENT':
        return priceAdjForm;
      case 'ANTI_FRAGMENTATION':
        return {
          fiscalYear: antiFragForm.fiscalYear,
          proposedCpcCode: antiFragForm.proposedCpcCode,
          proposedBudgetUsd: antiFragForm.proposedBudgetUsd,
          proposedSupplierRuc: antiFragForm.proposedSupplierRuc || undefined,
          importedRows: parseCsvRows(antiFragForm.csvText),
        };
    }
  };

  const handleCalculate = async () => {
    setRunning(true);
    setStatusMessage(null);
    setResult(null);
    try {
      const endpoint =
        activeCalc === 'ANTI_FRAGMENTATION'
          ? '/api/servant/calculators/anti-fragmentation-csv'
          : '/api/servant/calculators/run';
      const body =
        activeCalc === 'ANTI_FRAGMENTATION'
          ? getCurrentPayload()
          : { calculatorId: activeCalc, payload: getCurrentPayload() };

      const res = await authFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        result?: Record<string, unknown>;
        error?: string;
      } & Record<string, unknown>;
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo completar el cálculo.');
      }
      setResult(activeCalc === 'ANTI_FRAGMENTATION' ? json : (json.result ?? json));
    } catch (err: unknown) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error ejecutando el cálculo.',
      });
    } finally {
      setRunning(false);
    }
  };

  const handleSendToProcess = async () => {
    if (!selectedProcessId || !result) return;
    setApplying(true);
    setStatusMessage(null);
    try {
      const meta = CALCULATORS.find((c) => c.id === activeCalc)!;
      const syncBudgetUsd =
        activeCalc === 'BUDGET_DISPERSION' && typeof result['recommendedBudgetUsd'] === 'number'
          ? (result['recommendedBudgetUsd'] as number)
          : undefined;
      const syncAdvancePct =
        activeCalc === 'GUARANTEES' && typeof result['advancePct'] === 'number'
          ? (result['advancePct'] as number)
          : undefined;

      const res = await authFetch(`/api/servant/calculators/apply/${selectedProcessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          calculatorId: activeCalc,
          label: meta.title,
          inputs: getCurrentPayload(),
          outputs: result,
          formulaSummary:
            (typeof result['formulaSummary'] === 'string' && result['formulaSummary']) ||
            (typeof result['summary'] === 'string' && result['summary']) ||
            meta.title,
          syncBudgetUsd,
          syncAdvancePct,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo guardar el cálculo en el expediente.');
      }
      const targetProc = processes.find((p) => p.id === selectedProcessId);
      setStatusMessage({
        type: 'ok',
        text: `Resultado y supuestos guardados en el expediente ${targetProc?.code ?? `#${selectedProcessId}`} (auditables por Control Interno).`,
      });
    } catch (err: unknown) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error vinculando el cálculo.',
      });
    } finally {
      setApplying(false);
    }
  };

  const activeMeta = CALCULATORS.find((c) => c.id === activeCalc)!;

  return (
    <div className="space-y-6">
      {/* Encabezado y selector de modalidad Standalone / Vinculada */}
      <section className="flex flex-col gap-4 border-b border-ec-border pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Centro Consolidado de Utilitarios · Standalone o Vinculado
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ec-blue-950">
            Calculadoras de Contratación Pública
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Ejecuta simulaciones independientes o envía el resultado directamente a la Fuente Única de Verdad de un expediente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ec-border bg-white p-2.5">
          <label htmlFor="calc-target-process" className="text-xs font-medium text-slate-600 whitespace-nowrap">
            Destino:
          </label>
          <select
            id="calc-target-process"
            value={selectedProcessId ?? ''}
            onChange={(e) => handleSelectProcess(e.target.value ? Number(e.target.value) : null)}
            className="min-h-[36px] max-w-[260px] rounded border border-ec-border bg-slate-50 px-2.5 text-xs font-medium text-slate-800"
          >
            <option value="">Modo libre (sin vincular)</option>
            {processes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.title.slice(0, 38)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selectedProcessId || !result || applying}
            onClick={() => void handleSendToProcess()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded bg-ec-blue-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-ec-blue-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{applying ? 'Enviando...' : 'Enviar al expediente'}</span>
          </button>
        </div>
      </section>

      {statusMessage && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            statusMessage.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Menú lateral de calculadoras agrupadas por fase */}
        <aside className="space-y-4 lg:col-span-4 xl:col-span-3">
          {(
            [
              { key: 'PREPARATORIA', title: 'Fase Preparatoria' },
              { key: 'PRECONTRACTUAL', title: 'Comisión Técnica y Plazos' },
              { key: 'CONTRACTUAL', title: 'Ejecución y Cierre' },
            ] as const
          ).map((grp) => (
            <div key={grp.key} className="rounded-lg border border-ec-border bg-white p-3">
              <p className="px-2 pb-2 text-xs font-semibold text-slate-500">{grp.title}</p>
              <div className="space-y-1">
                {CALCULATORS.filter((c) => c.group === grp.key).map((calc) => (
                  <button
                    key={calc.id}
                    type="button"
                    onClick={() => {
                      setActiveCalc(calc.id);
                      setResult(null);
                      setStatusMessage(null);
                    }}
                    className={`flex w-full items-center rounded-md px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      activeCalc === calc.id
                        ? 'bg-ec-blue-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="truncate">{calc.shortLabel}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </aside>

        {/* Área activa de calculadora + resultados */}
        <div className="space-y-6 lg:col-span-8 xl:col-span-9">
          <div className="rounded-lg border border-ec-border bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-ec-border pb-4">
              <div>
                <h2 className="text-base font-bold text-ec-blue-950">{activeMeta.title}</h2>
                <p className="mt-0.5 text-xs text-slate-600">{activeMeta.subtitle}</p>
              </div>
              {activeCalc === 'GUARANTEES' && (
                <NormativeHintPopover
                  title="Garantías Contractuales Parametrizadas"
                  citation="LOSNCP Arts. 74–76 · NCI 408-17"
                  summary="El umbral de exigibilidad de Garantía de Fiel Cumplimiento se calcula multiplicando el Presupuesto Inicial del Estado (PIE) vigente por el coeficiente legal aplicable (0,000002 por defecto), verificando además la garantía adicional cuando la oferta económica resulte inferior en ≥10% al presupuesto referencial."
                  cgeRiskTip="Verifica y renueva pólizas con al menos 15 días de anticipación antes de su caducidad (NCI 408-17)."
                />
              )}
              {activeCalc === 'MODIFICATION_CAPS' && (
                <NormativeHintPopover
                  title="Topes de Modificaciones Contractuales"
                  citation="LOSNCP Arts. 85–89 y Art. 24"
                  summary="Complementarios hasta 8% en obras/servicios o 35% en consultoría; diferencia de cantidades hasta 5% y órdenes de trabajo costo más porcentaje hasta 2% en obras. Todo incremento exige certificación presupuestaria previa y ampliación proporcional de garantías."
                />
              )}
            </div>

            {/* Formulario dinámico de cada calculadora */}
            <div className="mt-5 space-y-4">
              {activeCalc === 'PROCEDURE_SELECTOR' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Naturaleza</label>
                    <select
                      value={procForm.objectType}
                      onChange={(e) =>
                        setProcForm({ ...procForm, objectType: e.target.value as typeof procForm.objectType })
                      }
                      className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-3 text-sm"
                    >
                      <option value="BIENES">Bienes</option>
                      <option value="SERVICIOS">Servicios</option>
                      <option value="OBRA">Obra</option>
                      <option value="CONSULTORIA">Consultoría</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Presupuesto referencial sin IVA (USD)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={procForm.budgetUsd}
                      onChange={(e) => setProcForm({ ...procForm, budgetUsd: Number(e.target.value) })}
                      className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">PIE vigente parametrizado (USD)</label>
                    <input
                      type="number"
                      value={procForm.pieAmountUsd}
                      onChange={(e) => setProcForm({ ...procForm, pieAmountUsd: Number(e.target.value) })}
                      className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Año fiscal del PIE</label>
                    <input
                      type="number"
                      value={procForm.pieFiscalYear}
                      onChange={(e) => setProcForm({ ...procForm, pieFiscalYear: Number(e.target.value) })}
                      className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2 grid gap-2 sm:grid-cols-3 text-xs text-slate-700">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={procForm.isNormalized} onChange={(e) => setProcForm({ ...procForm, isNormalized: e.target.checked })} />
                      Bien/Servicio normalizado
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={procForm.inCatalogoElectronico} onChange={(e) => setProcForm({ ...procForm, inCatalogoElectronico: e.target.checked })} />
                      Consta en Catálogo Electrónico
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={procForm.hasCatalogoDesbloqueo} onChange={(e) => setProcForm({ ...procForm, hasCatalogoDesbloqueo: e.target.checked })} />
                      Tiene desbloqueo SERCOP
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={procForm.isRegimenEspecial} onChange={(e) => setProcForm({ ...procForm, isRegimenEspecial: e.target.checked })} />
                      Causal Régimen Especial (Art. 2)
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={procForm.isEmergencia} onChange={(e) => setProcForm({ ...procForm, isEmergencia: e.target.checked })} />
                      Declaratoria de Emergencia (Art. 57)
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={procForm.isGenAuthorized} onChange={(e) => setProcForm({ ...procForm, isGenAuthorized: e.target.checked })} />
                      GEN autorizado (EP)
                    </label>
                  </div>
                </div>
              )}

              {activeCalc === 'EXPERIENCE' && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Presupuesto referencial (USD)</label>
                    <input type="number" value={expForm.budgetUsd} onChange={(e) => setExpForm({ ...expForm, budgetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Exp. General (%)</label>
                    <input type="number" step="0.5" value={expForm.generalPct} onChange={(e) => setExpForm({ ...expForm, generalPct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Exp. Específica (%)</label>
                    <input type="number" step="0.5" value={expForm.specificPct} onChange={(e) => setExpForm({ ...expForm, specificPct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Monto mín. por contrato (%)</label>
                    <input type="number" step="0.5" value={expForm.minContractPctOfSpecific} onChange={(e) => setExpForm({ ...expForm, minContractPctOfSpecific: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Temporalidad General (años)</label>
                    <input type="number" value={expForm.generalYearsWindow} onChange={(e) => setExpForm({ ...expForm, generalYearsWindow: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Temporalidad Específica (años)</label>
                    <input type="number" value={expForm.specificYearsWindow} onChange={(e) => setExpForm({ ...expForm, specificYearsWindow: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                </div>
              )}

              {activeCalc === 'BUDGET_DISPERSION' && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Método de determinación</label>
                      <select value={dispMethod} onChange={(e) => setDispMethod(e.target.value as typeof dispMethod)} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-3 text-sm">
                        <option value="PROMEDIO_SIN_ATIPICOS">Promedio excluyendo atípicos</option>
                        <option value="MEDIANA">Mediana muestral</option>
                        <option value="PROMEDIO">Media aritmética simple</option>
                        <option value="MENOR_VALOR">Menor valor</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Umbral de valor atípico sobre mediana (%)</label>
                      <input type="number" value={dispOutlierPct} onChange={(e) => setDispOutlierPct(Number(e.target.value))} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                  </div>
                  {dispQuotes.map((q, idx) => (
                    <div key={idx} className="grid gap-2 sm:grid-cols-3">
                      <input
                        type="text"
                        value={q.supplierName}
                        onChange={(e) =>
                          setDispQuotes(dispQuotes.map((item, i) => (i === idx ? { ...item, supplierName: e.target.value } : item)))
                        }
                        placeholder="Proveedor / Fuente"
                        className="min-h-[36px] rounded-md border border-ec-border px-3 text-xs"
                      />
                      <input
                        type="text"
                        value={q.supplierRuc}
                        onChange={(e) =>
                          setDispQuotes(dispQuotes.map((item, i) => (i === idx ? { ...item, supplierRuc: e.target.value } : item)))
                        }
                        placeholder="RUC (opcional)"
                        className="min-h-[36px] rounded-md border border-ec-border px-3 font-mono text-xs"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={q.amountUsd}
                        onChange={(e) =>
                          setDispQuotes(dispQuotes.map((item, i) => (i === idx ? { ...item, amountUsd: Number(e.target.value) } : item)))
                        }
                        placeholder="Valor USD sin IVA"
                        className="min-h-[36px] rounded-md border border-ec-border px-3 font-mono text-xs"
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setDispQuotes([
                        ...dispQuotes,
                        { supplierName: `Proforma ${dispQuotes.length + 1}`, supplierRuc: '', amountUsd: 0 },
                      ])
                    }
                    className="text-xs font-semibold text-ec-blue-800 hover:underline"
                  >
                    + Añadir otra proforma / referencia histórica
                  </button>
                </div>
              )}

              {activeCalc === 'ANTI_FRAGMENTATION' && (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Año fiscal</label>
                      <input type="number" value={antiFragForm.fiscalYear} onChange={(e) => setAntiFragForm({ ...antiFragForm, fiscalYear: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">CPC Nivel 9 propuesto</label>
                      <input type="text" value={antiFragForm.proposedCpcCode} onChange={(e) => setAntiFragForm({ ...antiFragForm, proposedCpcCode: e.target.value.replace(/\D/g, '') })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Monto propuesto (USD)</label>
                      <input type="number" step="0.01" value={antiFragForm.proposedBudgetUsd} onChange={(e) => setAntiFragForm({ ...antiFragForm, proposedBudgetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">RUC proveedor (opcional)</label>
                      <input type="text" maxLength={13} value={antiFragForm.proposedSupplierRuc} onChange={(e) => setAntiFragForm({ ...antiFragForm, proposedSupplierRuc: e.target.value.replace(/\D/g, '') })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-slate-700">
                        Importar compras históricas del ejercicio (pegar CSV o subir archivo .csv/.tsv: CPC, Monto, RUC opcional)
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-ec-blue-800 hover:underline">
                        <Upload className="h-3.5 w-3.5" />
                        <span>Cargar archivo CSV</span>
                        <input
                          type="file"
                          accept=".csv,.tsv,.txt"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const reader = new FileReader();
                            reader.onload = () =>
                              setAntiFragForm((prev) => ({ ...prev, csvText: String(reader.result || '') }));
                            reader.readAsText(f);
                          }}
                        />
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      value={antiFragForm.csvText}
                      onChange={(e) => setAntiFragForm({ ...antiFragForm, csvText: e.target.value })}
                      placeholder={'Ejemplo:\n452300011, 3800.00, 1790012345001\n452300012, 2900.00, 1790012345001'}
                      className="mt-1 w-full rounded-md border border-ec-border p-2.5 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              {activeCalc === 'FINANCIAL_RATIOS' && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Tipo de oferente</label>
                    <select value={finForm.personType} onChange={(e) => setFinForm({ ...finForm, personType: e.target.value as 'NATURAL' | 'JURIDICA' })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-3 text-sm">
                      <option value="JURIDICA">Persona Jurídica</option>
                      <option value="NATURAL">Persona Natural</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Activo Corriente (USD)</label>
                    <input type="number" value={finForm.currentAssetsUsd} onChange={(e) => setFinForm({ ...finForm, currentAssetsUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Pasivo Corriente (USD)</label>
                    <input type="number" value={finForm.currentLiabilitiesUsd} onChange={(e) => setFinForm({ ...finForm, currentLiabilitiesUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Pasivo Total (USD)</label>
                    <input type="number" value={finForm.totalLiabilitiesUsd} onChange={(e) => setFinForm({ ...finForm, totalLiabilitiesUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Patrimonio (USD)</label>
                    <input type="number" value={finForm.equityUsd} onChange={(e) => setFinForm({ ...finForm, equityUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Umbral Solvencia / Endeudamiento</label>
                    <div className="mt-1 flex gap-2">
                      <input type="number" step="0.1" value={finForm.minSolvencyThreshold} onChange={(e) => setFinForm({ ...finForm, minSolvencyThreshold: Number(e.target.value) })} className="min-h-[38px] w-1/2 rounded-md border border-ec-border px-2 font-mono text-xs" />
                      <input type="number" step="0.1" value={finForm.maxIndebtednessThreshold} onChange={(e) => setFinForm({ ...finForm, maxIndebtednessThreshold: Number(e.target.value) })} className="min-h-[38px] w-1/2 rounded-md border border-ec-border px-2 font-mono text-xs" />
                    </div>
                  </div>
                </div>
              )}

              {activeCalc === 'EVALUATION_MATRIX' && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Procedimiento</label>
                      <select value={evalForm.procedureType} onChange={(e) => setEvalForm({ ...evalForm, procedureType: e.target.value as typeof evalForm.procedureType })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2 text-xs">
                        <option value="CONCURSO_CONSULTORIA">Concurso Consultoría</option>
                        <option value="LICITACION">Licitación</option>
                        <option value="SUBASTA_INVERSA">Subasta Inversa</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Presupuesto (USD)</label>
                      <input type="number" value={evalForm.budgetUsd} onChange={(e) => setEvalForm({ ...evalForm, budgetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2 font-mono text-xs" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Peso Técnico / Econ. (%)</label>
                      <div className="mt-1 flex gap-1.5">
                        <input type="number" value={evalForm.technicalWeightPct} onChange={(e) => setEvalForm({ ...evalForm, technicalWeightPct: Number(e.target.value), economicWeightPct: 100 - Number(e.target.value) })} className="min-h-[38px] w-1/2 rounded-md border border-ec-border px-2 font-mono text-xs" />
                        <input type="number" value={evalForm.economicWeightPct} readOnly className="min-h-[38px] w-1/2 rounded-md border border-ec-border bg-slate-50 px-2 font-mono text-xs" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Umbral VAE (%)</label>
                      <input type="number" value={evalForm.vaeThresholdPct} onChange={(e) => setEvalForm({ ...evalForm, vaeThresholdPct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2 font-mono text-xs" />
                    </div>
                  </div>
                  {evalForm.bids.map((b, idx) => (
                    <div key={idx} className="grid gap-2 rounded-md border border-ec-border bg-slate-50/50 p-2.5 sm:grid-cols-6 items-center text-xs">
                      <input type="text" value={b.bidderName} onChange={(e) => setEvalForm({ ...evalForm, bids: evalForm.bids.map((x, i) => (i === idx ? { ...x, bidderName: e.target.value } : x)) })} className="rounded border border-ec-border bg-white px-2 py-1.5" placeholder="Oferente" />
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={b.cumpleTecnico} onChange={(e) => setEvalForm({ ...evalForm, bids: evalForm.bids.map((x, i) => (i === idx ? { ...x, cumpleTecnico: e.target.checked } : x)) })} />
                        Cumple
                      </label>
                      <input type="number" value={b.technicalScore} onChange={(e) => setEvalForm({ ...evalForm, bids: evalForm.bids.map((x, i) => (i === idx ? { ...x, technicalScore: Number(e.target.value) } : x)) })} className="rounded border border-ec-border bg-white px-2 py-1.5 font-mono" placeholder="Pt. Téc." />
                      <input type="number" value={b.economicOfferUsd} onChange={(e) => setEvalForm({ ...evalForm, bids: evalForm.bids.map((x, i) => (i === idx ? { ...x, economicOfferUsd: Number(e.target.value) } : x)) })} className="rounded border border-ec-border bg-white px-2 py-1.5 font-mono" placeholder="Oferta USD" />
                      <input type="number" value={b.declaredVaePct} onChange={(e) => setEvalForm({ ...evalForm, bids: evalForm.bids.map((x, i) => (i === idx ? { ...x, declaredVaePct: Number(e.target.value) } : x)) })} className="rounded border border-ec-border bg-white px-2 py-1.5 font-mono" placeholder="VAE %" />
                      <label className="flex items-center gap-1">
                        <input type="checkbox" checked={b.isMypeOrEps} onChange={(e) => setEvalForm({ ...evalForm, bids: evalForm.bids.map((x, i) => (i === idx ? { ...x, isMypeOrEps: e.target.checked } : x)) })} />
                        MYPE/EPS
                      </label>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setEvalForm({
                        ...evalForm,
                        bids: [
                          ...evalForm.bids,
                          { bidderName: `Oferente ${evalForm.bids.length + 1}`, bidderRuc: '', cumpleTecnico: true, technicalScore: 80, economicOfferUsd: 55000, declaredVaePct: 40, isMypeOrEps: false, isLocalLocality: false },
                        ],
                      })
                    }
                    className="text-xs font-semibold text-ec-blue-800 hover:underline"
                  >
                    + Añadir oferente
                  </button>
                </div>
              )}

              {activeCalc === 'SOCE_SCHEDULE' && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Procedimiento</label>
                    <select value={soceForm.procedureType} onChange={(e) => setSoceForm({ ...soceForm, procedureType: e.target.value })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-3 text-sm">
                      <option value="SUBASTA_INVERSA">Subasta Inversa</option>
                      <option value="LICITACION">Licitación</option>
                      <option value="CONCURSO_CONSULTORIA">Concurso Público de Consultoría</option>
                      <option value="REGIMEN_ESPECIAL">Régimen Especial</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Fecha de publicación</label>
                    <input type="date" value={soceForm.publicationDateIso} onChange={(e) => setSoceForm({ ...soceForm, publicationDateIso: e.target.value })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Entrega de ofertas (días hábiles)</label>
                    <input type="number" min={1} max={45} value={soceForm.bidsSubmissionDays} onChange={(e) => setSoceForm({ ...soceForm, bidsSubmissionDays: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Preguntas (días hábiles)</label>
                    <input type="number" min={1} max={10} value={soceForm.questionsDays} onChange={(e) => setSoceForm({ ...soceForm, questionsDays: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Respuestas Art. 72 (días hábiles)</label>
                    <input type="number" min={1} max={10} value={soceForm.answersDays} onChange={(e) => setSoceForm({ ...soceForm, answersDays: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Convalidación Art. 79 (2–5 días hábiles)</label>
                    <input type="number" min={2} max={5} value={soceForm.convalidationResponseDays} onChange={(e) => setSoceForm({ ...soceForm, convalidationResponseDays: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                </div>
              )}

              {activeCalc === 'PENALTIES' && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Monto total contrato (USD)</label>
                    <input type="number" value={penForm.contractTotalUsd} onChange={(e) => setPenForm({ ...penForm, contractTotalUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Obligación en mora (USD)</label>
                    <input type="number" value={penForm.delayedObligationUsd} onChange={(e) => setPenForm({ ...penForm, delayedObligationUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Tasa multa diaria (‰, mín. 1‰)</label>
                    <input type="number" step="0.5" min={1} value={penForm.dailyPenaltyPerMil} onChange={(e) => setPenForm({ ...penForm, dailyPenaltyPerMil: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Fecha contractual de entrega</label>
                    <input type="date" value={penForm.dueDateIso} onChange={(e) => setPenForm({ ...penForm, dueDateIso: e.target.value })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Fecha real de entrega</label>
                    <input type="date" value={penForm.actualDeliveryIso} onChange={(e) => setPenForm({ ...penForm, actualDeliveryIso: e.target.value })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Multas previas acumuladas (USD)</label>
                    <input type="number" value={penForm.priorAccumulatedPenaltiesUsd} onChange={(e) => setPenForm({ ...penForm, priorAccumulatedPenaltiesUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                </div>
              )}

              {activeCalc === 'GUARANTEES' && (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Valor del contrato / adjudicado (USD)</label>
                      <input type="number" step="0.01" value={guarForm.contractAmountUsd} onChange={(e) => setGuarForm({ ...guarForm, contractAmountUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Presupuesto referencial (para validar oferta baja)</label>
                      <input type="number" step="0.01" value={guarForm.referenceBudgetUsd} onChange={(e) => setGuarForm({ ...guarForm, referenceBudgetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Excepción legal Art. 74</label>
                      <select value={guarForm.exemptReason} onChange={(e) => setGuarForm({ ...guarForm, exemptReason: e.target.value as typeof guarForm.exemptReason })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 text-xs">
                        <option value="NONE">Ninguna (evaluar por umbral PIE)</option>
                        <option value="INFIMA_CUANTIA">Ínfima Cuantía (exento)</option>
                        <option value="COMPRA_INMUEBLE">Compra de inmueble (exento)</option>
                        <option value="CONTRATO_MENOR_UMBRAL">Contrato menor al umbral vigente</option>
                        <option value="OTRA_EXCEPCION_LEGAL">Otra excepción motivada</option>
                      </select>
                    </div>
                  </div>

                  {/* Parámetros explícitos y auditables del PIE y tasas (cero hardcodeos opacos) */}
                  <div className="rounded-md border border-ec-border bg-slate-50/70 p-3.5">
                    <p className="text-xs font-semibold text-ec-blue-950">
                      Parámetros verificables de la regla (editables y registrados en el cálculo)
                    </p>
                    <div className="mt-3 grid gap-3 sm:grid-cols-4">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">PIE vigente (USD)</label>
                        <input type="number" value={guarForm.pieAmountUsd} onChange={(e) => setGuarForm({ ...guarForm, pieAmountUsd: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Año PIE</label>
                        <input type="number" value={guarForm.pieFiscalYear} onChange={(e) => setGuarForm({ ...guarForm, pieFiscalYear: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Coeficiente PIE</label>
                        <input type="number" step="0.0000001" value={guarForm.pieCoefficient} onChange={(e) => setGuarForm({ ...guarForm, pieCoefficient: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Tasa Fiel Cumplimiento (%)</label>
                        <input type="number" step="0.5" value={guarForm.fielCumplimientoRatePct} onChange={(e) => setGuarForm({ ...guarForm, fielCumplimientoRatePct: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Umbral oferta baja (%)</label>
                        <input type="number" value={guarForm.lowBidTriggerPct} onChange={(e) => setGuarForm({ ...guarForm, lowBidTriggerPct: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Anticipo (%)</label>
                        <input type="number" min={0} max={70} value={guarForm.advancePct} onChange={(e) => setGuarForm({ ...guarForm, advancePct: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Vencimiento póliza</label>
                        <input type="date" value={guarForm.contractEndDateIso} onChange={(e) => setGuarForm({ ...guarForm, contractEndDateIso: e.target.value })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 text-xs" />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600">Garantía Técnica (meses)</label>
                        <input type="number" min={0} value={guarForm.technicalGuaranteeMonths} onChange={(e) => setGuarForm({ ...guarForm, technicalGuaranteeMonths: Number(e.target.value) })} className="mt-1 min-h-[36px] w-full rounded border border-ec-border bg-white px-2 font-mono text-xs" />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeCalc === 'ECONOMIC_LIQUIDATION' && (
                <div className="grid gap-4 sm:grid-cols-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Monto total contrato (USD)</label>
                    <input type="number" value={liqForm.contractBudgetUsd} onChange={(e) => setLiqForm({ ...liqForm, contractBudgetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Planilla neta sin IVA (USD)</label>
                    <input type="number" value={liqForm.installmentNetUsd} onChange={(e) => setLiqForm({ ...liqForm, installmentNetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">IVA (%)</label>
                    <input type="number" value={liqForm.ivaRatePct} onChange={(e) => setLiqForm({ ...liqForm, ivaRatePct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Ret. Fuente IR SRI (%)</label>
                    <input type="number" step="0.25" value={liqForm.incomeTaxRetentionPct} onChange={(e) => setLiqForm({ ...liqForm, incomeTaxRetentionPct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Ret. IVA Sector Público (%)</label>
                    <input type="number" value={liqForm.ivaRetentionPct} onChange={(e) => setLiqForm({ ...liqForm, ivaRetentionPct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Anticipo contratado (%)</label>
                    <input type="number" value={liqForm.advancePct} onChange={(e) => setLiqForm({ ...liqForm, advancePct: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Saldo anticipo por amortizar</label>
                    <input type="number" value={liqForm.remainingAdvanceBalanceUsd} onChange={(e) => setLiqForm({ ...liqForm, remainingAdvanceBalanceUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Multa aplicada (USD)</label>
                    <input type="number" value={liqForm.penaltyUsd} onChange={(e) => setLiqForm({ ...liqForm, penaltyUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-2.5 font-mono text-sm" />
                  </div>
                </div>
              )}

              {activeCalc === 'MODIFICATION_CAPS' && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Tipo de contrato</label>
                    <select value={modForm.contractType} onChange={(e) => setModForm({ ...modForm, contractType: e.target.value as typeof modForm.contractType })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-3 text-sm">
                      <option value="OBRA">Obra (8% / 5% / 2%)</option>
                      <option value="BIENES_SERVICIOS">Bienes y Servicios (8%)</option>
                      <option value="CONSULTORIA">Consultoría (hasta 35%)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Monto contrato principal (USD)</label>
                    <input type="number" value={modForm.originalContractUsd} onChange={(e) => setModForm({ ...modForm, originalContractUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Complementario propuesto (USD)</label>
                    <input type="number" value={modForm.proposedComplementaryUsd} onChange={(e) => setModForm({ ...modForm, proposedComplementaryUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Diferencia cantidades (USD)</label>
                    <input type="number" value={modForm.proposedQuantityDiffUsd} onChange={(e) => setModForm({ ...modForm, proposedQuantityDiffUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Órdenes de trabajo 2% (USD)</label>
                    <input type="number" value={modForm.proposedWorkOrdersUsd} onChange={(e) => setModForm({ ...modForm, proposedWorkOrdersUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input type="checkbox" checked={modForm.hasBudgetCertification} onChange={(e) => setModForm({ ...modForm, hasBudgetCertification: e.target.checked })} />
                      Cuenta con Certificación Presupuestaria previa
                    </label>
                  </div>
                </div>
              )}

              {activeCalc === 'PRICE_ADJUSTMENT' && (
                <div className="space-y-3">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Valor neto planilla a reajustar (USD)</label>
                      <input type="number" value={priceAdjForm.installmentNetUsd} onChange={(e) => setPriceAdjForm({ ...priceAdjForm, installmentNetUsd: Number(e.target.value) })} className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-sm" />
                    </div>
                    <div className="flex items-end pb-2">
                      <label className="flex items-center gap-2 text-xs text-slate-700">
                        <input type="checkbox" checked={priceAdjForm.waivedByContractor} onChange={(e) => setPriceAdjForm({ ...priceAdjForm, waivedByContractor: e.target.checked })} />
                        Existe renuncia expresa al reajuste de precios
                      </label>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {priceAdjForm.terms.map((t, idx) => (
                      <div key={t.symbol} className="grid gap-2 sm:grid-cols-4 text-xs">
                        <input type="text" value={t.label} onChange={(e) => setPriceAdjForm({ ...priceAdjForm, terms: priceAdjForm.terms.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)) })} className="rounded border border-ec-border px-2.5 py-1.5" />
                        <input type="number" step="0.01" value={t.coefficient} onChange={(e) => setPriceAdjForm({ ...priceAdjForm, terms: priceAdjForm.terms.map((x, i) => (i === idx ? { ...x, coefficient: Number(e.target.value) } : x)) })} className="rounded border border-ec-border px-2.5 py-1.5 font-mono" placeholder="Coef. p" />
                        <input type="number" step="0.01" value={t.baseIndexB0} onChange={(e) => setPriceAdjForm({ ...priceAdjForm, terms: priceAdjForm.terms.map((x, i) => (i === idx ? { ...x, baseIndexB0: Number(e.target.value) } : x)) })} className="rounded border border-ec-border px-2.5 py-1.5 font-mono" placeholder="Índice B0" />
                        <input type="number" step="0.01" value={t.currentIndexB1} onChange={(e) => setPriceAdjForm({ ...priceAdjForm, terms: priceAdjForm.terms.map((x, i) => (i === idx ? { ...x, currentIndexB1: Number(e.target.value) } : x)) })} className="rounded border border-ec-border px-2.5 py-1.5 font-mono" placeholder="Índice B1" />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void handleCalculate()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-800 disabled:opacity-60"
                >
                  <Calculator className="h-4 w-4" />
                  <span>{running ? 'Calculando...' : 'Calcular resultado'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Tarjeta de Resultados Verificables */}
          {result && (
            <div className="rounded-lg border border-ec-border bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ec-border pb-3">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-ec-blue-800" />
                  <h3 className="text-sm font-semibold text-ec-blue-950">Resultado verificable</h3>
                </div>
                {typeof result['formulaSummary'] === 'string' && (
                  <span className="font-mono text-xs text-slate-600">{result['formulaSummary']}</span>
                )}
              </div>

              {/* Renderizado especializado para Garantías parametrizadas */}
              {activeCalc === 'GUARANTEES' && Boolean(result['verifiableRuleBreakdown']) && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-md border border-ec-border bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Fiel Cumplimiento total</p>
                      <p className="mt-1 font-mono text-lg font-bold text-ec-blue-950 tabular-nums">
                        USD {Number(result['totalFielCumplimientoUsd'] ?? 0).toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        {result['requiresFielCumplimiento'] ? 'Exigible según parámetro PIE' : 'No exigible / Exento'}
                      </p>
                    </div>
                    <div className="rounded-md border border-ec-border bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Buen Uso de Anticipo (100%)</p>
                      <p className="mt-1 font-mono text-lg font-bold text-ec-blue-950 tabular-nums">
                        USD {Number(result['advanceGuaranteeUsd'] ?? 0).toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        Anticipo: {String(result['advancePct'] ?? 0)}%
                      </p>
                    </div>
                    <div className="rounded-md border border-ec-border bg-slate-50 p-3">
                      <p className="text-xs text-slate-500">Alerta renovación (NCI 408-17)</p>
                      <p className="mt-1 font-mono text-lg font-bold text-amber-800 tabular-nums">
                        {String(result['renewalAlertDateIso'] ?? 'Definir fecha')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-600">
                        Garantía técnica: {String(result['technicalGuaranteeMonths'] ?? 0)} meses
                      </p>
                    </div>
                  </div>
                  <div className="rounded-md border border-ec-border bg-white p-3 text-xs text-slate-700 space-y-1">
                    <p>
                      <strong>Fórmula de umbral verificada:</strong>{' '}
                      <span className="font-mono">
                        {String((result['verifiableRuleBreakdown'] as Record<string, unknown>)['computedThresholdFormula'])}
                      </span>
                    </p>
                    <p>
                      <strong>Evaluación oferta económica baja:</strong>{' '}
                      {String((result['verifiableRuleBreakdown'] as Record<string, unknown>)['lowBidFormulaExplanation'])}
                    </p>
                    <p className="text-slate-500">
                      {String((result['verifiableRuleBreakdown'] as Record<string, unknown>)['normativeReference'])}
                    </p>
                  </div>
                </div>
              )}

              {/* Renderizado especializado para Cronograma SOCE */}
              {activeCalc === 'SOCE_SCHEDULE' && Array.isArray(result['milestones']) && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-ec-border bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2">Hito SOCE</th>
                        <th className="px-3 py-2">Cómputo</th>
                        <th className="px-3 py-2">Fecha</th>
                        <th className="px-3 py-2">Hora corte</th>
                        <th className="px-3 py-2">Feriados saltados</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ec-border">
                      {(result['milestones'] as Array<{
                        code: string;
                        label: string;
                        daysAdded: number;
                        dayType: string;
                        dateIso: string;
                        soceCutoffTime: string;
                        skippedHolidays: Array<{ date: string; name: string }>;
                      }>).map((m) => (
                        <tr key={m.code}>
                          <td className="px-3 py-2 font-medium text-slate-800">{m.label}</td>
                          <td className="px-3 py-2 font-mono text-slate-600">
                            +{m.daysAdded} {m.dayType.toLowerCase()}
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-ec-blue-950">{m.dateIso}</td>
                          <td className="px-3 py-2 font-mono text-slate-600">{m.soceCutoffTime}</td>
                          <td className="px-3 py-2 text-slate-500">
                            {m.skippedHolidays.length > 0
                              ? m.skippedHolidays.map((h) => `${h.date} (${h.name})`).join(', ')
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Resumen genérico estructurado para todas las calculadoras */}
              {activeCalc !== 'GUARANTEES' && activeCalc !== 'SOCE_SCHEDULE' && (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(result)
                      .filter(([, val]) => typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')
                      .slice(0, 12)
                      .map(([k, val]) => (
                        <div key={k} className="rounded-md border border-ec-border bg-slate-50/60 p-3">
                          <p className="text-[11px] font-medium text-slate-500">{k}</p>
                          <p className="mt-0.5 font-mono text-xs font-semibold text-ec-blue-950 break-words">
                            {typeof val === 'boolean' ? (val ? 'Sí' : 'No') : String(val)}
                          </p>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* Alertas / Advertencias */}
              {Array.isArray(result['warnings']) && (result['warnings'] as string[]).length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                  {(result['warnings'] as string[]).map((w, i) => (
                    <p key={i} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <span>{w}</span>
                    </p>
                  ))}
                </div>
              )}
              {Array.isArray(result['violations']) && (result['violations'] as string[]).length > 0 && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900 space-y-1">
                  {(result['violations'] as string[]).map((v, i) => (
                    <p key={i} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700" />
                      <span>{v}</span>
                    </p>
                  ))}
                </div>
              )}
              {typeof result['legalAlert'] === 'string' && result['legalAlert'] && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                  {result['legalAlert']}
                </div>
              )}
              {Array.isArray(result['alerts']) && (result['alerts'] as string[]).length > 0 && (
                <div className="rounded-md border border-ec-blue-200 bg-ec-blue-50/60 p-3 text-xs text-ec-blue-950 space-y-1">
                  {(result['alerts'] as string[]).map((a, i) => (
                    <p key={i} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ec-blue-700" />
                      <span>{a}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
