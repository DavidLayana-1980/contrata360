import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  CheckCircle2,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  LEVEL_LABELS,
  PHASE_LABELS,
  type CpcCatalogItem,
  type NormativeRuleItem,
  type NormativeVersionSummary,
  type ObjectType,
  type SimulationResponse,
} from '../types/normative.ts';

interface NormativeCpcPanelProps {
  data: WorkspaceBootstrap;
  onRefreshWorkspace: () => Promise<void>;
}

type NormativeTab = 'simulator' | 'cpc' | 'gen';

export function NormativeCpcPanel({ data, onRefreshWorkspace }: NormativeCpcPanelProps) {
  const { mode, activeOrgId } = data.activeContext;
  const activeEntity = data.memberships.find(
    (m) => m.organizationId === activeOrgId && m.type === 'ENTITY',
  );

  const [activeTab, setActiveTab] = useState<NormativeTab>('simulator');

  // --- Estado: Reglas literales ---
  const [normVersion, setNormVersion] = useState<NormativeVersionSummary | null>(null);
  const [rules, setRules] = useState<NormativeRuleItem[]>([]);
  const [ruleSearch, setRuleSearch] = useState('');
  const [rulePhase, setRulePhase] = useState<string>('ALL');
  const [loadingRules, setLoadingRules] = useState(false);

  // --- Estado: Simulador determinista ---
  const [objectType, setObjectType] = useState<ObjectType>('BIENES');
  const [isNormalized, setIsNormalized] = useState(true);
  const [budgetUsd, setBudgetUsd] = useState('9500');
  const [simCpcCode, setSimCpcCode] = useState('871410011');
  const [wantsGen, setWantsGen] = useState(false);
  const [fiscalYear, setFiscalYear] = useState(String(new Date().getFullYear()));
  const [proposedSupplierRuc, setProposedSupplierRuc] = useState('');
  const [simulating, setSimulating] = useState(false);
  const [simulation, setSimulation] = useState<SimulationResponse | null>(null);
  const [simError, setSimError] = useState<string | null>(null);

  // --- Estado: Asistente CPC Nivel 9 ---
  const [cpcSearch, setCpcSearch] = useState('');
  const [cpcFilter, setCpcFilter] = useState<'ALL' | 'CATALOGO' | 'RESTRICTED' | 'CONSULTORIA' | 'GEN_ALLOWED'>('ALL');
  const [cpcs, setCpcs] = useState<CpcCatalogItem[]>([]);
  const [loadingCpcs, setLoadingCpcs] = useState(false);

  const [newCpcCode, setNewCpcCode] = useState('');
  const [newCpcDesc, setNewCpcDesc] = useState('');
  const [newCpcCat, setNewCpcCat] = useState(false);
  const [newCpcRestr, setNewCpcRestr] = useState(false);
  const [newCpcNorm, setNewCpcNorm] = useState(true);
  const [newCpcCons, setNewCpcCons] = useState(false);
  const [savingCpc, setSavingCpc] = useState(false);
  const [cpcFeedback, setCpcFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // --- Estado: Gobierno GEN ---
  const [genEnabled, setGenEnabled] = useState(activeEntity?.genEnabled ?? false);
  const [genResolution, setGenResolution] = useState(activeEntity?.genSercopResolution ?? '');
  const [genReglamentoDate, setGenReglamentoDate] = useState(
    activeEntity?.genReglamentoPublishedAt ? activeEntity.genReglamentoPublishedAt.slice(0, 10) : '',
  );
  const [genWhitelist, setGenWhitelist] = useState<string[]>(activeEntity?.genAllowedCpcs ?? []);
  const [genAddCpc, setGenAddCpc] = useState('');
  const [genTestCpc, setGenTestCpc] = useState('842200011');
  const [genTestResult, setGenTestResult] = useState<{
    allowed: boolean;
    reasons: string[];
  } | null>(null);
  const [savingGen, setSavingGen] = useState(false);
  const [genFeedback, setGenFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Sincronizar estado GEN si cambia la entidad activa
  useEffect(() => {
    setGenEnabled(activeEntity?.genEnabled ?? false);
    setGenResolution(activeEntity?.genSercopResolution ?? '');
    setGenReglamentoDate(
      activeEntity?.genReglamentoPublishedAt ? activeEntity.genReglamentoPublishedAt.slice(0, 10) : '',
    );
    setGenWhitelist(activeEntity?.genAllowedCpcs ?? []);
    setGenTestResult(null);
  }, [activeEntity]);

  const loadRules = useCallback(async () => {
    setLoadingRules(true);
    try {
      const params = new URLSearchParams();
      if (rulePhase !== 'ALL') params.set('phase', rulePhase);
      if (ruleSearch.trim()) params.set('q', ruleSearch.trim());
      const res = await authFetch(`/api/normative/rules?${params.toString()}`);
      const payload = (await res.json()) as {
        version: NormativeVersionSummary | null;
        rules: NormativeRuleItem[];
      };
      if (res.ok) {
        setNormVersion(payload.version);
        setRules(payload.rules || []);
      }
    } finally {
      setLoadingRules(false);
    }
  }, [rulePhase, ruleSearch]);

  const loadCpcs = useCallback(async () => {
    setLoadingCpcs(true);
    try {
      const params = new URLSearchParams();
      if (cpcSearch.trim()) params.set('q', cpcSearch.trim());
      if (cpcFilter !== 'ALL') params.set('filter', cpcFilter);
      if (activeOrgId && mode === 'ENTITY_MULTIAREA') {
        params.set('orgId', String(activeOrgId));
      }
      const res = await authFetch(`/api/normative/cpcs?${params.toString()}`);
      const payload = (await res.json()) as { cpcs: CpcCatalogItem[] };
      if (res.ok) {
        setCpcs(payload.cpcs || []);
      }
    } finally {
      setLoadingCpcs(false);
    }
  }, [cpcSearch, cpcFilter, activeOrgId, mode]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  useEffect(() => {
    void loadCpcs();
  }, [loadCpcs]);

  const handleRunSimulation = async (e: FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    setSimError(null);
    try {
      const parsedBudget = Number(budgetUsd);
      if (!Number.isFinite(parsedBudget) || parsedBudget <= 0) {
        throw new Error('Ingresa un presupuesto referencial sin IVA mayor a USD 0.');
      }
      const res = await authFetch('/api/normative/simulate', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: mode === 'INDIVIDUAL_SERVANT' ? null : activeOrgId,
          objectType,
          isNormalized: objectType === 'CONSULTORIA' || objectType === 'OBRA' ? false : isNormalized,
          budgetUsd: parsedBudget,
          cpcCode: simCpcCode.trim() || null,
          wantsGen,
          fiscalYear: Number(fiscalYear) || new Date().getFullYear(),
          proposedSupplierRuc: proposedSupplierRuc.trim() || null,
        }),
      });
      const payload = (await res.json()) as SimulationResponse & { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo ejecutar la simulación.');
      setSimulation(payload);
    } catch (err: unknown) {
      setSimError(err instanceof Error ? err.message : 'Error ejecutando el simulador.');
    } finally {
      setSimulating(false);
    }
  };

  const handleCreateCpc = async (e: FormEvent) => {
    e.preventDefault();
    setSavingCpc(true);
    setCpcFeedback(null);
    try {
      const res = await authFetch('/api/normative/cpcs', {
        method: 'POST',
        body: JSON.stringify({
          code: newCpcCode.trim(),
          description: newCpcDesc.trim(),
          isCatalogoElectronico: newCpcCat,
          isRestricted: newCpcRestr,
          requiresDesbloqueoFlow: newCpcCat,
          isNormalized: newCpcCons ? false : newCpcNorm,
          isConsultoria: newCpcCons,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar el código CPC.');
      setNewCpcCode('');
      setNewCpcDesc('');
      setNewCpcCat(false);
      setNewCpcRestr(false);
      setNewCpcNorm(true);
      setNewCpcCons(false);
      await loadCpcs();
      setCpcFeedback({ type: 'ok', text: 'Código CPC Nivel 9 registrado y verificado correctamente.' });
    } catch (err: unknown) {
      setCpcFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando CPC.',
      });
    } finally {
      setSavingCpc(false);
    }
  };

  const handleUseCpcInSimulator = (cpc: CpcCatalogItem) => {
    setSimCpcCode(cpc.code);
    if (cpc.isConsultoria) {
      setObjectType('CONSULTORIA');
      setIsNormalized(false);
    } else if (cpc.code.startsWith('53') || cpc.code.startsWith('54')) {
      setObjectType('OBRA');
      setIsNormalized(false);
    } else {
      setObjectType(cpc.code.startsWith('8') ? 'SERVICIOS' : 'BIENES');
      setIsNormalized(cpc.isNormalized);
    }
    setActiveTab('simulator');
  };

  const handleAddCpcToGenWhitelist = () => {
    const clean = genAddCpc.replace(/\D/g, '');
    if (clean.length !== 9) {
      setGenFeedback({ type: 'err', text: 'Cada código CPC GEN debe tener exactamente 9 dígitos.' });
      return;
    }
    if (!genWhitelist.includes(clean)) {
      setGenWhitelist((prev) => [...prev, clean]);
    }
    setGenAddCpc('');
    setGenFeedback(null);
  };

  const handleSaveGenGovernance = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEntity) return;
    setSavingGen(true);
    setGenFeedback(null);
    try {
      const res = await authFetch('/api/normative/gen-whitelist', {
        method: 'PUT',
        body: JSON.stringify({
          organizationId: activeEntity.organizationId,
          genEnabled,
          genSercopResolution: genResolution.trim() || null,
          genReglamentoPublishedAt: genReglamentoDate
            ? new Date(`${genReglamentoDate}T00:00:00Z`).toISOString()
            : null,
          genAllowedCpcs: genWhitelist,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar el gobierno GEN.');
      await onRefreshWorkspace();
      await loadCpcs();
      setGenFeedback({
        type: 'ok',
        text: 'Resolución SERCOP, regla de 30 días y lista blanca CPC Nivel 9 actualizadas correctamente.',
      });
    } catch (err: unknown) {
      setGenFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error actualizando GEN.',
      });
    } finally {
      setSavingGen(false);
    }
  };

  const handleTestGenCpc = async () => {
    if (!activeEntity) return;
    setGenFeedback(null);
    try {
      const params = new URLSearchParams({
        orgId: String(activeEntity.organizationId),
        cpcCode: genTestCpc.trim(),
      });
      const res = await authFetch(`/api/normative/gen-status?${params.toString()}`);
      const payload = (await res.json()) as {
        evaluation?: { allowed: boolean; blockingReasons: string[] };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo validar el CPC contra GEN.');
      setGenTestResult({
        allowed: Boolean(payload.evaluation?.allowed),
        reasons: payload.evaluation?.blockingReasons ?? [],
      });
    } catch (err: unknown) {
      setGenFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error validando CPC GEN.',
      });
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Motor normativo literal, CPC Nivel 9 y gobierno GEN
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {normVersion
              ? `${normVersion.title} · Vigente desde ${normVersion.effectiveFrom?.slice(0, 10) ?? '2026-07-30'}`
              : 'Referente legal determinista LOSNCP Oct 2025 · DE 193 · DE 461 Jul 2026'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              ['simulator', 'Simulador y Reglas'],
              ['cpc', 'Asistente CPC Nivel 9'],
              ['gen', 'Gobierno GEN'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: SIMULADOR DETERMINISTA + REPOSITORIO DE REGLAS LITERALES       */}
      {/* ===================================================================== */}
      {activeTab === 'simulator' && (
        <div className="space-y-8">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Formulario del Simulador */}
            <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Calculator className="h-4 w-4 text-slate-700" />
                <span>01. Simulador de procedimiento y umbrales</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Aplica automáticamente la reforma LOSNCP Oct 2025 (Ínfima fija USD 10.000 incl.
                consultoría), DE 193 y retención 0,4% del DE 461.
              </p>

              <form onSubmit={(e) => void handleRunSimulation(e)} className="mt-4 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="sim-object" className="block text-xs font-medium text-slate-700">
                      Objeto de contratación
                    </label>
                    <select
                      id="sim-object"
                      value={objectType}
                      onChange={(e) => {
                        const next = e.target.value as ObjectType;
                        setObjectType(next);
                        if (next === 'CONSULTORIA' || next === 'OBRA') {
                          setIsNormalized(false);
                        }
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                    >
                      <option value="BIENES">Bienes</option>
                      <option value="SERVICIOS">Servicios</option>
                      <option value="CONSULTORIA">Consultoría</option>
                      <option value="OBRA">Obra</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="sim-budget" className="block text-xs font-medium text-slate-700">
                      Presupuesto sin IVA (USD)
                    </label>
                    <input
                      id="sim-budget"
                      type="number"
                      step="0.01"
                      min="1"
                      required
                      value={budgetUsd}
                      onChange={(e) => setBudgetUsd(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="sim-cpc" className="block text-xs font-medium text-slate-700">
                      CPC Nivel 9 (9 dígitos)
                    </label>
                    <input
                      id="sim-cpc"
                      type="text"
                      maxLength={9}
                      value={simCpcCode}
                      onChange={(e) => setSimCpcCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="Ej. 871410011"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="sim-year" className="block text-xs font-medium text-slate-700">
                      Año fiscal (control anual)
                    </label>
                    <input
                      id="sim-year"
                      type="number"
                      min={2024}
                      max={2035}
                      value={fiscalYear}
                      onChange={(e) => setFiscalYear(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="sim-ruc" className="block text-xs font-medium text-slate-700">
                    RUC de proveedor tentativo (opcional · verifica Recurrencia DE 193)
                  </label>
                  <input
                    id="sim-ruc"
                    type="text"
                    maxLength={13}
                    value={proposedSupplierRuc}
                    onChange={(e) => setProposedSupplierRuc(e.target.value.replace(/\D/g, ''))}
                    placeholder="1790012345001"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="space-y-2 border-t border-slate-100 pt-3">
                  {(objectType === 'BIENES' || objectType === 'SERVICIOS') && (
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={isNormalized}
                        onChange={(e) => setIsNormalized(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-slate-900"
                      />
                      <span>Bien o servicio normalizado (especificaciones homologables)</span>
                    </label>
                  )}

                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={wantsGen}
                      onChange={(e) => setWantsGen(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-slate-900"
                    />
                    <span>Solicitar carril Giro Específico de Negocio (GEN — solo Empresas Públicas)</span>
                  </label>
                </div>

                {simError && (
                  <p className="text-xs font-medium text-red-700">{simError}</p>
                )}

                <button
                  type="submit"
                  disabled={simulating}
                  className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {simulating ? 'Evaluando normativa…' : 'Evaluar procedimiento y alertas'}
                </button>
              </form>
            </section>

            {/* Resultado del Simulador */}
            <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  02. Dictamen determinista del motor normativo
                </h3>
                {simulation?.normativeVersion && (
                  <span className="font-mono text-[11px] text-slate-500">
                    {simulation.normativeVersion.code}
                  </span>
                )}
              </div>

              {!simulation ? (
                <div className="mt-6 border-t border-slate-100 pt-6 text-sm text-slate-500">
                  Completa el presupuesto, objeto y CPC Nivel 9 para determinar el procedimiento
                  vigente, cruzar el acumulado anual anti-fraccionamiento y verificar obligaciones
                  del DE 193 y DE 461.
                </div>
              ) : (
                <div className="mt-4 space-y-5">
                  <div className="border-t border-slate-200 pt-4">
                    <p className="text-xs font-medium text-slate-500">Procedimiento determinado</p>
                    <p className="mt-1 text-xl font-semibold text-slate-900">
                      {simulation.recommendedProcedureLabel}
                    </p>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                      {simulation.rationale}
                    </p>
                  </div>

                  {/* Métricas clave tabulares */}
                  <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-3">
                    <div>
                      <p className="text-xs text-slate-500">Acumulado familia CPC</p>
                      <p className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                        USD {simulation.fragmentation.projectedParent5TotalUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Tope Ínfima: USD 10.000,00
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Retención 0,4% SERCOP</p>
                      <p className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                        {simulation.triggers.requiresSercop04Retention
                          ? `USD ${simulation.triggers.sercop04RetentionUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}`
                          : 'No aplica (< $1M)'}
                      </p>
                      <p className="text-[11px] text-slate-500">DE 461 (Jul 2026)</p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Comisión Técnica</p>
                      <p className="mt-1 text-sm font-semibold text-slate-900">
                        {simulation.triggers.requiresFinanceLegalVoiceNoVote
                          ? 'Voz sin voto obligatoria'
                          : 'Conformación estándar'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {simulation.triggers.requiresFinanceLegalVoiceNoVote
                          ? 'Financiero + Jurídico (≥ $500k)'
                          : 'Umbral < USD 500.000'}
                      </p>
                    </div>
                  </div>

                  {/* Alertas de cumplimiento */}
                  {simulation.complianceAlerts.length > 0 && (
                    <div className="border-t border-slate-200 pt-4">
                      <p className="text-xs font-semibold text-slate-900">
                        Alertas y verificaciones activadas ({simulation.complianceAlerts.length})
                      </p>
                      <ul className="mt-2.5 divide-y divide-slate-200">
                        {simulation.complianceAlerts.map((alert) => (
                          <li key={alert.code} className="py-2.5 text-xs">
                            <div className="flex items-start gap-2">
                              {alert.severity === 'BLOCKING' ? (
                                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                              ) : alert.severity === 'WARNING' ? (
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                              ) : (
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" />
                              )}
                              <div>
                                <p
                                  className={`font-semibold ${
                                    alert.severity === 'BLOCKING'
                                      ? 'text-red-800'
                                      : alert.severity === 'WARNING'
                                        ? 'text-amber-800'
                                        : 'text-slate-900'
                                  }`}
                                >
                                  {alert.title}
                                </p>
                                <p className="mt-0.5 leading-relaxed text-slate-600">{alert.detail}</p>
                                <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                                  Base legal: {alert.citation}
                                </p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* Repositorio de Reglas Literales */}
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <BookOpen className="h-4 w-4 text-slate-700" />
                  <span>03. Referente normativo literal (LOSNCP / DE 193 / DE 461 / NCI)</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  Cita exacta, texto literal, qué procede y qué NO procede por fase del proceso.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={ruleSearch}
                    onChange={(e) => setRuleSearch(e.target.value)}
                    placeholder="Buscar artículo, ínfima, GEN…"
                    className="rounded-md border border-slate-300 py-1.5 pr-3 pl-8 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <select
                  value={rulePhase}
                  onChange={(e) => setRulePhase(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="ALL">Todas las fases</option>
                  <option value="PREPARATORIA">Preparatoria</option>
                  <option value="PRECONTRACTUAL">Precontractual</option>
                  <option value="CONTRACTUAL">Contractual</option>
                </select>
              </div>
            </div>

            {loadingRules ? (
              <div className="p-6 text-xs text-slate-500">Cargando reglas normativas…</div>
            ) : rules.length === 0 ? (
              <div className="p-6 text-sm text-slate-500">
                No se encontraron reglas con los filtros aplicados.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {rules.map((rule) => (
                  <article key={rule.id} className="px-6 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500">
                        <span className="font-mono font-semibold text-slate-800">{rule.ruleCode}</span>
                        {' · '}
                        <span
                          className={
                            rule.level === 'LEGAL'
                              ? 'font-semibold text-red-700'
                              : rule.level === 'INTERNAL_POLICY'
                                ? 'font-semibold text-amber-700'
                                : 'text-emerald-700'
                          }
                        >
                          {LEVEL_LABELS[rule.level]}
                        </span>
                        {rule.phase ? ` · ${PHASE_LABELS[rule.phase] || rule.phase}` : ''}
                      </p>
                      <span className="font-mono text-[11px] text-slate-500">{rule.citation}</span>
                    </div>

                    <p className="mt-2 text-sm leading-relaxed text-slate-900">{rule.literalText}</p>

                    <div className="mt-3 grid gap-3 text-xs md:grid-cols-2">
                      <div>
                        <span className="font-semibold text-emerald-800">Qué procede: </span>
                        <span className="text-slate-700">{rule.whatProceeds}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-red-800">Qué NO procede: </span>
                        <span className="text-slate-700">{rule.whatDoesNotProceed}</span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: ASISTENTE CPC NIVEL 9                                          */}
      {/* ===================================================================== */}
      {activeTab === 'cpc' && (
        <div className="space-y-6">
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div className="relative w-full max-w-sm">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={cpcSearch}
                  onChange={(e) => setCpcSearch(e.target.value)}
                  placeholder="Buscar por CPC Nivel 9, familia 5 dígitos o descripción…"
                  className="w-full rounded-md border border-slate-300 py-2 pr-3 pl-9 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(
                  [
                    ['ALL', 'Todos'],
                    ['CATALOGO', 'Catálogo Elec.'],
                    ['RESTRICTED', 'Restringidos'],
                    ['CONSULTORIA', 'Consultoría'],
                    ...(activeEntity ? ([['GEN_ALLOWED', 'Lista Blanca GEN']] as const) : []),
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setCpcFilter(val)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      cpcFilter === val
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {loadingCpcs ? (
              <div className="px-6 py-8 text-xs text-slate-500">Consultando catálogo CPC…</div>
            ) : cpcs.length === 0 ? (
              <div className="px-6 py-8 text-sm text-slate-500">
                No se encontraron códigos CPC con ese criterio. Puedes registrar un CPC oficial en
                el formulario inferior.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-6 py-3">CPC Nivel 9</th>
                      <th className="px-4 py-3">Descripción del bien / servicio / obra</th>
                      <th className="px-4 py-3">Condición normativa</th>
                      <th className="px-6 py-3 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {cpcs.map((cpc) => (
                      <tr key={cpc.id} className="hover:bg-slate-50">
                        <td className="px-6 py-3 align-top whitespace-nowrap">
                          <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                            {cpc.code}
                          </span>
                          <span className="block font-mono text-[11px] text-slate-500 tabular-nums">
                            Familia {cpc.parentCode5}
                          </span>
                        </td>
                        <td className="px-4 py-3 align-top text-sm text-slate-800">
                          {cpc.description}
                        </td>
                        <td className="px-4 py-3 align-top text-xs">
                          <div className="space-y-1">
                            <p className="text-slate-600">
                              {cpc.isConsultoria
                                ? 'Consultoría'
                                : cpc.isNormalized
                                  ? 'Normalizado'
                                  : 'No normalizado'}
                              {cpc.isCatalogoElectronico
                                ? ' · En Catálogo Electrónico (requiere orden o desbloqueo)'
                                : ' · Fuera de Catálogo'}
                            </p>
                            {cpc.isRestricted && (
                              <p className="font-medium text-amber-700">
                                Restringido SERCOP (control reforzado)
                              </p>
                            )}
                            {cpc.inActiveOrgGenWhitelist && (
                              <p className="font-medium text-emerald-700">
                                Autorizado en lista blanca GEN de {activeEntity?.name}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3 text-right align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleUseCpcInSimulator(cpc)}
                            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
                          >
                            Simular
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Registrar CPC adicional */}
          <section className="rounded-lg border border-slate-200 bg-white p-6">
            <h3 className="text-sm font-semibold text-slate-900">
              Agregar o actualizar código CPC Nivel 9 del clasificador SERCOP
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Amplía el catálogo local con cualquier código CPC oficial de 9 dígitos que utilice tu
              entidad o tu RUP.
            </p>

            {cpcFeedback && (
              <div
                className={`mt-4 rounded-lg border px-4 py-2.5 text-xs ${
                  cpcFeedback.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                {cpcFeedback.text}
              </div>
            )}

            <form onSubmit={(e) => void handleCreateCpc(e)} className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="new-cpc-code" className="block text-xs font-medium text-slate-700">
                    Código CPC (9 dígitos)
                  </label>
                  <input
                    id="new-cpc-code"
                    type="text"
                    required
                    maxLength={9}
                    pattern="\d{9}"
                    value={newCpcCode}
                    onChange={(e) => setNewCpcCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="452210099"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="new-cpc-desc" className="block text-xs font-medium text-slate-700">
                    Descripción oficial del CPC
                  </label>
                  <input
                    id="new-cpc-desc"
                    type="text"
                    required
                    value={newCpcDesc}
                    onChange={(e) => setNewCpcDesc(e.target.value)}
                    placeholder="Ej. Equipos de medición hidrológica y telemetría industrial"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-5 text-xs text-slate-700">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newCpcCat}
                    onChange={(e) => setNewCpcCat(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>En Catálogo Electrónico</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newCpcRestr}
                    onChange={(e) => setNewCpcRestr(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>CPC Restringido SERCOP</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newCpcNorm}
                    disabled={newCpcCons}
                    onChange={(e) => setNewCpcNorm(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Normalizado</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newCpcCons}
                    onChange={(e) => {
                      setNewCpcCons(e.target.checked);
                      if (e.target.checked) setNewCpcNorm(false);
                    }}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <span>Es Consultoría</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={savingCpc}
                className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                {savingCpc ? 'Guardando…' : 'Guardar CPC Nivel 9'}
              </button>
            </form>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: GOBIERNO DE GIRO ESPECÍFICO DE NEGOCIO (GEN)                   */}
      {/* ===================================================================== */}
      {activeTab === 'gen' && (
        <div className="space-y-6">
          {!activeEntity ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              El Gobierno de Giro Específico de Negocio (GEN) aplica exclusivamente a Empresas
              Públicas registradas en modalidad <strong>Entidad Multi-Área</strong>. Selecciona o
              crea tu Entidad en <strong>Entorno y Modalidad</strong>.
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-12">
              <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <ShieldCheck className="h-4 w-4 text-slate-700" />
                    <span>Lista blanca GEN y regla de 30 días — {activeEntity.name}</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold ${
                      activeEntity.genEnabled ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {activeEntity.genEnabled ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Carril GEN activo
                      </>
                    ) : (
                      <>
                        <Lock className="h-3.5 w-3.5" />
                        Solo Régimen Común
                      </>
                    )}
                  </span>
                </div>

                <p className="mt-1 text-xs text-slate-500">
                  LOSNCP Art. 2 num. 8 y DE 193: solo los CPC Nivel 9 aprobados por el SERCOP pueden
                  ejecutarse por GEN. Los bienes/servicios de giro común quedan bloqueados
                  automáticamente hacia Régimen Común.
                </p>

                {genFeedback && (
                  <div
                    className={`mt-4 rounded-lg border px-4 py-2.5 text-xs ${
                      genFeedback.type === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    {genFeedback.text}
                  </div>
                )}

                <form onSubmit={(e) => void handleSaveGenGovernance(e)} className="mt-5 space-y-4">
                  <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
                    <input
                      type="checkbox"
                      checked={genEnabled}
                      onChange={(e) => setGenEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <span>Habilitar carril de Giro Específico de Negocio para esta Empresa Pública</span>
                  </label>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="gov-gen-res" className="block text-xs font-medium text-slate-700">
                        Resolución de autorización SERCOP
                      </label>
                      <input
                        id="gov-gen-res"
                        type="text"
                        value={genResolution}
                        onChange={(e) => setGenResolution(e.target.value)}
                        placeholder="Ej. RE-SERCOP-2025-GEN-0041"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                      />
                    </div>
                    <div>
                      <label htmlFor="gov-gen-pub" className="block text-xs font-medium text-slate-700">
                        Publicación Reglamento Interno (plazo 30 días)
                      </label>
                      <input
                        id="gov-gen-pub"
                        type="date"
                        value={genReglamentoDate}
                        onChange={(e) => setGenReglamentoDate(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                      />
                    </div>
                  </div>

                  {/* Gestor de lista blanca CPC Nivel 9 */}
                  <div className="border-t border-slate-200 pt-4">
                    <p className="text-xs font-medium text-slate-700">
                      Lista blanca taxativa de CPC Nivel 9 autorizados ({genWhitelist.length})
                    </p>
                    <div className="mt-2 flex gap-2">
                      <input
                        type="text"
                        maxLength={9}
                        value={genAddCpc}
                        onChange={(e) => setGenAddCpc(e.target.value.replace(/\D/g, ''))}
                        placeholder="Agregar CPC de 9 dígitos (ej. 842200011)"
                        className="flex-1 rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={handleAddCpcToGenWhitelist}
                        className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                      >
                        Agregar CPC
                      </button>
                    </div>

                    {genWhitelist.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">
                        Sin CPCs registrados. Mientras la lista blanca esté vacía, el carril GEN
                        permanece bloqueado.
                      </p>
                    ) : (
                      <ul className="mt-3 divide-y divide-slate-200 border-t border-b border-slate-200">
                        {genWhitelist.map((code) => (
                          <li
                            key={code}
                            className="flex items-center justify-between py-2 text-sm"
                          >
                            <span className="font-mono font-medium text-slate-900 tabular-nums">
                              {code}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setGenWhitelist((prev) => prev.filter((c) => c !== code))
                              }
                              aria-label={`Quitar CPC ${code}`}
                              className="inline-flex items-center gap-1 text-xs text-red-700 hover:text-red-900"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Quitar
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={savingGen}
                    className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {savingGen ? 'Guardando…' : 'Guardar gobierno GEN'}
                  </button>
                </form>
              </section>

              {/* Probador en vivo GEN vs Régimen Común */}
              <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Verificador inmediato: ¿Procede GEN o Régimen Común?
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Ingresa cualquier CPC Nivel 9 para validar en el servidor si la entidad puede
                  tramitarlo por GEN o si se bloquea por giro común.
                </p>

                <div className="mt-4 flex gap-2">
                  <input
                    type="text"
                    maxLength={9}
                    value={genTestCpc}
                    onChange={(e) => setGenTestCpc(e.target.value.replace(/\D/g, ''))}
                    placeholder="Ej. 853300011"
                    className="flex-1 rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => void handleTestGenCpc()}
                    className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    Validar CPC
                  </button>
                </div>

                {genTestResult && (
                  <div
                    className={`mt-4 rounded-lg border p-4 text-xs ${
                      genTestResult.allowed
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    <p className="font-semibold">
                      {genTestResult.allowed
                        ? `AUTORIZADO EN GEN: El CPC ${genTestCpc} consta en la lista blanca vigente.`
                        : `BLOQUEADO PARA GEN: El CPC ${genTestCpc} debe tramitarse por Régimen Común.`}
                    </p>
                    {genTestResult.reasons.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-4">
                        {genTestResult.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}