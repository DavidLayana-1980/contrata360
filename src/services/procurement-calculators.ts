// ============================================================================
// MOTOR CONSOLIDADO DE CALCULADORAS — CONTRATA 360 (MI PUESTO ECUADOR)
// LOSNCP (Ref. Oct 2025), RGLOSNCP (DE 193), DE 461 (Jul 2026), NCI CGE
// ============================================================================

import {
  INFIMA_FIXED_THRESHOLD_USD,
  SERCOP_04_RETENTION_RATE,
  SERCOP_04_RETENTION_THRESHOLD_USD,
  VOICE_NO_VOTE_THRESHOLD_USD,
} from './normative-engine.ts';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

// ----------------------------------------------------------------------------
// CALENDARIO DE FERIADOS NACIONALES DE ECUADOR (LEY DE FERIADOS) + LOCALES
// ----------------------------------------------------------------------------
export const ECUADOR_NATIONAL_HOLIDAYS: Record<number, Array<{ date: string; name: string }>> = {
  2025: [
    { date: '2025-01-01', name: 'Año Nuevo' },
    { date: '2025-03-03', name: 'Carnaval (Lunes)' },
    { date: '2025-03-04', name: 'Carnaval (Martes)' },
    { date: '2025-04-18', name: 'Viernes Santo' },
    { date: '2025-05-02', name: 'Día del Trabajo (trasladado)' },
    { date: '2025-05-23', name: 'Batalla de Pichincha (trasladado)' },
    { date: '2025-08-11', name: 'Primer Grito de Independencia (trasladado)' },
    { date: '2025-10-10', name: 'Independencia de Guayaquil (trasladado)' },
    { date: '2025-11-03', name: 'Independencia de Cuenca' },
    { date: '2025-11-04', name: 'Día de Difuntos (trasladado)' },
    { date: '2025-12-25', name: 'Navidad' },
  ],
  2026: [
    { date: '2026-01-01', name: 'Año Nuevo' },
    { date: '2026-02-16', name: 'Carnaval (Lunes)' },
    { date: '2026-02-17', name: 'Carnaval (Martes)' },
    { date: '2026-04-03', name: 'Viernes Santo' },
    { date: '2026-05-01', name: 'Día del Trabajo' },
    { date: '2026-05-25', name: 'Batalla de Pichincha (trasladado)' },
    { date: '2026-08-10', name: 'Primer Grito de Independencia' },
    { date: '2026-10-09', name: 'Independencia de Guayaquil' },
    { date: '2026-11-02', name: 'Día de Difuntos' },
    { date: '2026-11-03', name: 'Independencia de Cuenca' },
    { date: '2026-12-25', name: 'Navidad' },
  ],
  2027: [
    { date: '2027-01-01', name: 'Año Nuevo' },
    { date: '2027-02-08', name: 'Carnaval (Lunes)' },
    { date: '2027-02-09', name: 'Carnaval (Martes)' },
    { date: '2027-03-26', name: 'Viernes Santo' },
    { date: '2027-04-30', name: 'Día del Trabajo (trasladado)' },
    { date: '2027-05-24', name: 'Batalla de Pichincha' },
    { date: '2027-08-09', name: 'Primer Grito de Independencia (trasladado)' },
    { date: '2027-10-08', name: 'Independencia de Guayaquil (trasladado)' },
    { date: '2027-11-01', name: 'Día de Difuntos (trasladado)' },
    { date: '2027-11-03', name: 'Independencia de Cuenca' },
    { date: '2027-12-24', name: 'Navidad (trasladado)' },
  ],
};

function toIsoDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildHolidaySet(year: number, localHolidays: string[] = []): Map<string, string> {
  const map = new Map<string, string>();
  for (const yr of [year - 1, year, year + 1]) {
    for (const h of ECUADOR_NATIONAL_HOLIDAYS[yr] ?? []) {
      map.set(h.date, h.name);
    }
  }
  for (const localDate of localHolidays) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
      map.set(localDate, 'Feriado local / cantonal');
    }
  }
  return map;
}

export function addBusinessDaysEcuador(
  startIso: string,
  days: number,
  dayType: 'HABILES' | 'CALENDARIO',
  localHolidays: string[] = [],
): { endDateIso: string; skippedHolidays: Array<{ date: string; name: string }> } {
  const safeStart = /^\d{4}-\d{2}-\d{2}$/.test(startIso)
    ? startIso
    : new Date().toISOString().slice(0, 10);
  const current = new Date(`${safeStart}T12:00:00.000Z`);
  const holidayMap = buildHolidaySet(current.getUTCFullYear(), localHolidays);
  const skippedHolidays: Array<{ date: string; name: string }> = [];
  const count = Math.max(0, Math.min(3650, Math.floor(days)));

  if (dayType === 'CALENDARIO') {
    current.setUTCDate(current.getUTCDate() + count);
    // Regla general de vencimiento en día inhábil: traslada al siguiente día hábil
    while (
      current.getUTCDay() === 0 ||
      current.getUTCDay() === 6 ||
      holidayMap.has(toIsoDate(current))
    ) {
      const iso = toIsoDate(current);
      if (holidayMap.has(iso)) {
        skippedHolidays.push({ date: iso, name: holidayMap.get(iso)! });
      }
      current.setUTCDate(current.getUTCDate() + 1);
    }
    return { endDateIso: toIsoDate(current), skippedHolidays };
  }

  let added = 0;
  while (added < count) {
    current.setUTCDate(current.getUTCDate() + 1);
    const dow = current.getUTCDay();
    const iso = toIsoDate(current);
    if (dow === 0 || dow === 6) continue;
    if (holidayMap.has(iso)) {
      skippedHolidays.push({ date: iso, name: holidayMap.get(iso)! });
      continue;
    }
    added += 1;
  }

  return { endDateIso: toIsoDate(current), skippedHolidays };
}

// ----------------------------------------------------------------------------
// 1. SELECTOR DINÁMICO DE PROCEDIMIENTO (PARAMETRIZADO CON PIE VERIFICABLE)
// ----------------------------------------------------------------------------
export interface ProcedureSelectorInput {
  objectType: 'BIENES' | 'SERVICIOS' | 'OBRA' | 'CONSULTORIA';
  isNormalized: boolean;
  inCatalogoElectronico: boolean;
  hasCatalogoDesbloqueo?: boolean;
  isRegimenEspecial?: boolean;
  isEmergencia?: boolean;
  isGenAuthorized?: boolean;
  budgetUsd: number;
  pieAmountUsd?: number;
  pieFiscalYear?: number;
}

export function calculateProcedureSelection(input: ProcedureSelectorInput) {
  const budget = round2(Math.max(0, input.budgetUsd));
  const alerts: string[] = [];
  let procedureCode = 'LICITACION';
  let procedureLabel = 'Licitación';
  let legalBasis = 'LOSNCP Reformada (RO 4.° Supl. N.° 140, Oct 2025) y RGLOSNCP (DE 193)';
  let rationale = '';

  if (input.isEmergencia) {
    procedureCode = 'REGIMEN_ESPECIAL';
    procedureLabel = 'Contratación en Situación de Emergencia';
    legalBasis = 'LOSNCP Art. 57 y Normativa Secundaria SERCOP';
    rationale =
      'Requiere Resolución motivada de declaratoria de emergencia de la Máxima Autoridad, publicación inmediata en el SOCE e informes parciales/final de superación de la emergencia.';
  } else if (input.isRegimenEspecial) {
    procedureCode = 'REGIMEN_ESPECIAL';
    procedureLabel = 'Régimen Especial';
    legalBasis = 'LOSNCP Art. 2 y RGLOSNCP';
    rationale =
      'Procede únicamente cuando se configura taxativamente una causal del Art. 2 LOSNCP con informe técnico-jurídico de procedencia.';
  } else if (input.isGenAuthorized) {
    procedureCode = 'GIRO_ESPECIFICO_NEGOCIO';
    procedureLabel = 'Giro Específico de Negocio (GEN)';
    legalBasis = 'LOSNCP Art. 2 num. 8 y Resolución SERCOP vigente';
    rationale =
      'Aplicable solo a Empresas Públicas con CPC Nivel 9 expresamente aprobado en lista blanca GEN y Reglamento Interno publicado en plazo.';
  } else if (input.inCatalogoElectronico && !input.hasCatalogoDesbloqueo) {
    procedureCode = 'CATALOGO_ELECTRONICO';
    procedureLabel = 'Catálogo Electrónico (Orden de Compra)';
    legalBasis = 'LOSNCP Arts. 44–46 y RGLOSNCP';
    rationale =
      'El bien o servicio normalizado consta en Catálogo Electrónico; es obligatorio adquirir mediante orden de compra salvo autorización expresa de desbloqueo del SERCOP.';
  } else if (budget <= INFIMA_FIXED_THRESHOLD_USD) {
    procedureCode = 'INFIMA_CUANTIA';
    procedureLabel = 'Ínfima Cuantía';
    legalBasis = 'LOSNCP Art. 52.1 Reformado (Tope fijo USD 10.000 sin IVA)';
    rationale = `Presupuesto sin IVA (USD ${budget.toFixed(2)}) dentro del tope legal vigente de USD ${INFIMA_FIXED_THRESHOLD_USD.toLocaleString('es-EC')}. Verificar control anti-fraccionamiento anual en la misma familia CPC.`;
  } else if (input.objectType === 'CONSULTORIA') {
    procedureCode = 'CONCURSO_CONSULTORIA';
    procedureLabel = 'Concurso Público de Consultoría';
    legalBasis = 'LOSNCP Reformada Oct 2025 (Lista Corta y Contratación Directa derogadas)';
    rationale = `Consultoría superior a USD ${INFIMA_FIXED_THRESHOLD_USD.toLocaleString('es-EC')} sin IVA tramita por Concurso Público.`;
  } else if (input.objectType === 'OBRA' || !input.isNormalized) {
    procedureCode = 'LICITACION';
    procedureLabel =
      input.objectType === 'OBRA' ? 'Licitación de Obras' : 'Licitación de Bienes y Servicios';
    legalBasis = 'LOSNCP Reformada Oct 2025 (Menor Cuantía y Cotización derogadas)';
    rationale = `${input.objectType === 'OBRA' ? 'Obra' : 'Bien o servicio no normalizado'} superior a USD ${INFIMA_FIXED_THRESHOLD_USD.toLocaleString('es-EC')} sin IVA tramita por Licitación.`;
  } else {
    procedureCode = 'SUBASTA_INVERSA';
    procedureLabel = 'Subasta Inversa Electrónica';
    legalBasis = 'LOSNCP Art. 47 y RGLOSNCP (DE 193)';
    rationale =
      'Bien o servicio normalizado fuera de Catálogo Electrónico (o con desbloqueo motivado) superior a USD 10.000 sin IVA.';
  }

  if (budget >= VOICE_NO_VOTE_THRESHOLD_USD) {
    alerts.push(
      `Monto ≥ USD ${VOICE_NO_VOTE_THRESHOLD_USD.toLocaleString('es-EC')}: Financiero y Jurídico integran la Comisión Técnica obligatoriamente con voz y sin voto (DE 193).`,
    );
  }
  if (budget >= SERCOP_04_RETENTION_THRESHOLD_USD) {
    alerts.push(
      `Monto ≥ USD ${SERCOP_04_RETENTION_THRESHOLD_USD.toLocaleString('es-EC')}: Aplica retención del 0,4% a favor del SERCOP por cada planilla neta sin impuestos (DE 461).`,
    );
  }
  if (input.pieAmountUsd && input.pieAmountUsd > 0) {
    const guaranteeThreshold = round2(input.pieAmountUsd * 0.000002);
    if (budget > guaranteeThreshold) {
      alerts.push(
        `Referencia PIE ${input.pieFiscalYear || ''}: supera 0,000002 × PIE (USD ${guaranteeThreshold.toLocaleString('es-EC', { minimumFractionDigits: 2 })}), verificar exigibilidad de Garantía de Fiel Cumplimiento (Art. 74 LOSNCP).`,
      );
    }
  }

  return {
    procedureCode,
    procedureLabel,
    legalBasis,
    rationale,
    alerts,
    requiresVoiceNoVote: budget >= VOICE_NO_VOTE_THRESHOLD_USD,
    requiresSercop04Retention: budget >= SERCOP_04_RETENTION_THRESHOLD_USD,
    formulaSummary: `Objeto=${input.objectType}, Normalizado=${input.isNormalized ? 'Sí' : 'No'}, Presupuesto=USD ${budget.toFixed(2)} → ${procedureLabel}`,
  };
}

// ----------------------------------------------------------------------------
// 2. CALCULADORA DE EXPERIENCIA GENERAL Y ESPECÍFICA (SERCOP)
// ----------------------------------------------------------------------------
export interface ExperienceCalculatorInput {
  budgetUsd: number;
  generalPct?: number; // ej. 10% a 40% según cuantía SERCOP
  specificPct?: number; // ej. 5% a 20%
  minContractPctOfSpecific?: number; // ej. 5% o 10% del presupuesto referencial
  generalYearsWindow?: number; // ej. 15 años
  specificYearsWindow?: number; // ej. 5 o 10 años
}

export function calculateExperienceThresholds(input: ExperienceCalculatorInput) {
  const budget = round2(Math.max(0, input.budgetUsd));
  // Sugerencia proporcional no discriminatoria basada en escala SERCOP
  const suggestedGeneralPct =
    budget <= 50_000 ? 10 : budget <= 200_000 ? 15 : budget <= 1_000_000 ? 20 : 25;
  const suggestedSpecificPct = round2(suggestedGeneralPct / 2);

  const generalPct = input.generalPct ?? suggestedGeneralPct;
  const specificPct = input.specificPct ?? suggestedSpecificPct;
  const minContractPct = input.minContractPctOfSpecific ?? Math.min(5, specificPct);
  const generalYearsWindow = Math.max(1, Math.min(20, input.generalYearsWindow ?? 15));
  const specificYearsWindow = Math.max(1, Math.min(15, input.specificYearsWindow ?? 5));

  const generalMinUsd = round2(budget * (generalPct / 100));
  const specificMinUsd = round2(budget * (specificPct / 100));
  const minSingleContractUsd = round2(budget * (minContractPct / 100));

  const warnings: string[] = [];
  if (generalPct > 50) {
    warnings.push(
      'La experiencia general supera el 50% del presupuesto referencial: riesgo de observación SERCOP por parámetro restrictivo de participación.',
    );
  }
  if (specificPct > generalPct) {
    warnings.push(
      'La experiencia específica no debe ser mayor a la experiencia general exigida en el mismo pliego.',
    );
  }
  if (specificYearsWindow < 5) {
    warnings.push(
      'Temporalidad específica menor a 5 años puede restringir concurrencia salvo justificación técnica expresa en el TDR.',
    );
  }

  return {
    budgetUsd: budget,
    generalPct,
    specificPct,
    generalMinUsd,
    specificMinUsd,
    minSingleContractUsd,
    generalYearsWindow,
    specificYearsWindow,
    warnings,
    formulaSummary: `Exp. General ${generalPct}% (USD ${generalMinUsd.toFixed(2)}, ${generalYearsWindow} años) · Exp. Específica ${specificPct}% (USD ${specificMinUsd.toFixed(2)}, ${specificYearsWindow} años)`,
  };
}

// ----------------------------------------------------------------------------
// 3. PRESUPUESTO REFERENCIAL Y ANÁLISIS ESTADÍSTICO DE DISPERSIÓN
// ----------------------------------------------------------------------------
export interface BudgetDispersionInput {
  quotes: Array<{
    supplierName: string;
    supplierRuc?: string;
    amountUsd: number;
    quotedAt?: string;
  }>;
  outlierThresholdPct?: number; // defecto 25% sobre la mediana
  selectionMethod?: 'MEDIANA' | 'PROMEDIO' | 'MENOR_VALOR' | 'PROMEDIO_SIN_ATIPICOS';
}

export function calculateBudgetDispersion(input: BudgetDispersionInput) {
  const valid = input.quotes.filter((q) => Number.isFinite(q.amountUsd) && q.amountUsd > 0);
  const thresholdPct = input.outlierThresholdPct ?? 25;
  const method = input.selectionMethod ?? 'PROMEDIO_SIN_ATIPICOS';

  if (valid.length === 0) {
    return {
      count: 0,
      meanUsd: 0,
      medianUsd: 0,
      minUsd: 0,
      maxUsd: 0,
      stdDevUsd: 0,
      coeffVariationPct: 0,
      recommendedBudgetUsd: 0,
      evaluatedQuotes: [],
      warnings: ['Ingresa al menos 3 proformas o referencias válidas (Art. 149 RGLOSNCP).'],
      formulaSummary: 'Sin proformas válidas',
    };
  }

  const sortedVals = valid.map((q) => round2(q.amountUsd)).sort((a, b) => a - b);
  const mid = Math.floor(sortedVals.length / 2);
  const rawMedian =
    sortedVals.length % 2 === 1
      ? sortedVals[mid]!
      : round2((sortedVals[mid - 1]! + sortedVals[mid]!) / 2);

  const evaluatedQuotes = valid.map((q) => {
    const devPct = rawMedian > 0 ? round2((Math.abs(q.amountUsd - rawMedian) / rawMedian) * 100) : 0;
    const isOutlier = valid.length >= 3 && devPct > thresholdPct;
    return {
      supplierName: q.supplierName || 'Proveedor',
      supplierRuc: q.supplierRuc || '',
      amountUsd: round2(q.amountUsd),
      deviationFromMedianPct: devPct,
      isOutlier,
    };
  });

  const nonOutliers = evaluatedQuotes.filter((q) => !q.isOutlier);
  const pool = method === 'PROMEDIO_SIN_ATIPICOS' && nonOutliers.length > 0 ? nonOutliers : evaluatedQuotes;
  const vals = pool.map((q) => q.amountUsd).sort((a, b) => a - b);

  const meanUsd = round2(vals.reduce((a, b) => a + b, 0) / vals.length);
  const pMid = Math.floor(vals.length / 2);
  const medianUsd =
    vals.length % 2 === 1 ? vals[pMid]! : round2((vals[pMid - 1]! + vals[pMid]!) / 2);
  const minUsd = vals[0]!;
  const maxUsd = vals[vals.length - 1]!;
  const variance =
    vals.length > 1
      ? vals.reduce((acc, v) => acc + Math.pow(v - meanUsd, 2), 0) / (vals.length - 1)
      : 0;
  const stdDevUsd = round2(Math.sqrt(variance));
  const coeffVariationPct = meanUsd > 0 ? round2((stdDevUsd / meanUsd) * 100) : 0;

  let recommendedBudgetUsd = meanUsd;
  if (method === 'MEDIANA') recommendedBudgetUsd = medianUsd;
  else if (method === 'MENOR_VALOR') recommendedBudgetUsd = minUsd;
  else if (method === 'PROMEDIO') {
    recommendedBudgetUsd = round2(
      evaluatedQuotes.reduce((acc, q) => acc + q.amountUsd, 0) / evaluatedQuotes.length,
    );
  }

  const warnings: string[] = [];
  if (evaluatedQuotes.length < 3) {
    warnings.push(
      'Se registran menos de 3 proformas: sustentar en el Estudio de Mercado por qué no fue posible obtener al menos 3 fuentes (Art. 149 RGLOSNCP).',
    );
  }
  if (coeffVariationPct > 20) {
    warnings.push(
      `Coeficiente de variación alto (${coeffVariationPct}%): verifica homogeneidad de especificaciones técnicas y exclusión motivada de valores atípicos.`,
    );
  }

  return {
    count: evaluatedQuotes.length,
    outlierCount: evaluatedQuotes.filter((q) => q.isOutlier).length,
    meanUsd,
    medianUsd,
    minUsd,
    maxUsd,
    stdDevUsd,
    coeffVariationPct,
    selectionMethod: method,
    recommendedBudgetUsd,
    evaluatedQuotes,
    warnings,
    formulaSummary: `Método=${method} · Media=USD ${meanUsd.toFixed(2)} · Mediana=USD ${medianUsd.toFixed(2)} · Desv.Est.=USD ${stdDevUsd.toFixed(2)} (CV ${coeffVariationPct}%) → Sugerido USD ${recommendedBudgetUsd.toFixed(2)}`,
  };
}

// ----------------------------------------------------------------------------
// 5. VALIDADOR DE ÍNDICES FINANCIEROS
// ----------------------------------------------------------------------------
export interface FinancialRatiosInput {
  personType: 'NATURAL' | 'JURIDICA';
  currentAssetsUsd: number;
  currentLiabilitiesUsd: number;
  totalLiabilitiesUsd: number;
  equityUsd: number;
  budgetUsd: number;
  minSolvencyThreshold?: number; // defecto 1.00
  maxIndebtednessThreshold?: number; // defecto 1.50
}

export function calculateFinancialRatios(input: FinancialRatiosInput) {
  const minSolvency = input.minSolvencyThreshold ?? 1.0;
  const maxIndebtedness = input.maxIndebtednessThreshold ?? 1.5;

  const solvency =
    input.currentLiabilitiesUsd > 0
      ? round4(input.currentAssetsUsd / input.currentLiabilitiesUsd)
      : input.currentAssetsUsd > 0
        ? 999
        : 0;
  const indebtedness =
    input.equityUsd > 0 ? round4(input.totalLiabilitiesUsd / input.equityUsd) : 999;

  const workingCapitalUsd = round2(input.currentAssetsUsd - input.currentLiabilitiesUsd);
  const solvencyOk = solvency >= minSolvency;
  const indebtednessOk = indebtedness <= maxIndebtedness;
  const legalPatrimonyNote =
    input.personType === 'JURIDICA' && input.budgetUsd > 0
      ? 'Verificar regla de patrimonio mínimo para personas jurídicas según tabla progresiva SERCOP (Art. 65.1 RGLOSNCP / normativa secundaria vigente).'
      : 'Persona natural: verificar solvencia y endeudamiento según formulario de declaración de Impuesto a la Renta.';

  return {
    solvency,
    indebtedness,
    workingCapitalUsd,
    minSolvencyThreshold: minSolvency,
    maxIndebtednessThreshold: maxIndebtedness,
    solvencyOk,
    indebtednessOk,
    overallCompliant: solvencyOk && indebtednessOk,
    note: legalPatrimonyNote,
    formulaSummary: `Solvencia=${solvency} (≥${minSolvency}) · Endeudamiento=${indebtedness} (≤${maxIndebtedness}) · Capital trabajo=USD ${workingCapitalUsd.toFixed(2)}`,
  };
}

// ----------------------------------------------------------------------------
// 6. MATRIZ DE EVALUACIÓN TÉCNICA / ECONÓMICA + VAE Y PREFERENCIAS MYPES/EPS
// ----------------------------------------------------------------------------
export interface EvaluationMatrixInput {
  procedureType: 'SUBASTA_INVERSA' | 'LICITACION' | 'CONCURSO_CONSULTORIA';
  budgetUsd: number;
  technicalWeightPct?: number; // Consultoría: 80% a 90%
  economicWeightPct?: number; // Consultoría: 10% a 20%
  vaeThresholdPct?: number; // Umbral VAE del CPC
  bids: Array<{
    bidderName: string;
    bidderRuc?: string;
    cumpleTecnico: boolean;
    technicalScore?: number; // 0..100
    economicOfferUsd: number;
    declaredVaePct?: number;
    isMypeOrEps?: boolean;
    isLocalLocality?: boolean;
  }>;
}

export function calculateEvaluationMatrix(input: EvaluationMatrixInput) {
  const techWeight = input.procedureType === 'CONCURSO_CONSULTORIA' ? (input.technicalWeightPct ?? 80) : 0;
  const econWeight = input.procedureType === 'CONCURSO_CONSULTORIA' ? (input.economicWeightPct ?? 20) : 100;
  const vaeThreshold = input.vaeThresholdPct ?? 40;

  const validForEcon = input.bids.filter(
    (b) => b.cumpleTecnico && b.economicOfferUsd > 0 && b.economicOfferUsd <= input.budgetUsd,
  );
  const lowestOffer =
    validForEcon.length > 0 ? Math.min(...validForEcon.map((b) => b.economicOfferUsd)) : 0;

  const ranked = input.bids.map((b) => {
    const exceedsBudget = b.economicOfferUsd > input.budgetUsd;
    const isNationalVae = (b.declaredVaePct ?? 0) >= vaeThreshold;
    const economicScoreRaw =
      !exceedsBudget && b.economicOfferUsd > 0 && lowestOffer > 0
        ? round2((lowestOffer / b.economicOfferUsd) * 100)
        : 0;
    const technicalScoreRaw = round2(Math.max(0, Math.min(100, b.technicalScore ?? (b.cumpleTecnico ? 100 : 0))));

    // Margen de preferencia referencial MYPES / EPS / Territorialidad / VAE (solo para licitación/criterio puntaje)
    let preferenceBonusPts = 0;
    if (input.procedureType === 'LICITACION') {
      if (isNationalVae) preferenceBonusPts += 10;
      if (b.isMypeOrEps) preferenceBonusPts += 5;
      if (b.isLocalLocality) preferenceBonusPts += 5;
    }

    const weightedScore =
      !b.cumpleTecnico || exceedsBudget
        ? 0
        : input.procedureType === 'CONCURSO_CONSULTORIA'
          ? round2((technicalScoreRaw * techWeight) / 100 + (economicScoreRaw * econWeight) / 100)
          : round2(economicScoreRaw + preferenceBonusPts);

    const status = !b.cumpleTecnico
      ? 'DESCALIFICADO_TECNICO'
      : exceedsBudget
        ? 'DESCALIFICADO_SUPERA_PRESUPUESTO'
        : 'HABILITADO';

    return {
      bidderName: b.bidderName,
      bidderRuc: b.bidderRuc || '',
      cumpleTecnico: b.cumpleTecnico,
      exceedsBudget,
      economicOfferUsd: round2(b.economicOfferUsd),
      declaredVaePct: b.declaredVaePct ?? 0,
      isNationalVae,
      technicalScoreRaw,
      economicScoreRaw,
      preferenceBonusPts,
      weightedScore,
      status,
    };
  });

  ranked.sort((a, b) => b.weightedScore - a.weightedScore);

  return {
    procedureType: input.procedureType,
    technicalWeightPct: techWeight,
    economicWeightPct: econWeight,
    vaeThresholdPct: vaeThreshold,
    lowestValidOfferUsd: round2(lowestOffer),
    rankedBids: ranked,
    recommendedBidder: ranked.find((r) => r.status === 'HABILITADO') ?? null,
    formulaSummary: `${input.procedureType} · Mejor oferta habilitada: USD ${round2(lowestOffer).toFixed(2)} · Umbral VAE ${vaeThreshold}%`,
  };
}

// ----------------------------------------------------------------------------
// 7. CRONOGRAMA OFICIAL SOCE (DÍAS HÁBILES CON FERIADOS ECUADOR VS CALENDARIO)
// ----------------------------------------------------------------------------
export interface SoceScheduleInput {
  procedureType: string;
  publicationDateIso: string;
  questionsDays?: number;
  answersDays?: number;
  bidsSubmissionDays?: number;
  convalidationRequestDays?: number;
  convalidationResponseDays?: number; // 2 a 5 días hábiles Art. 79 RGLOSNCP
  qualificationDays?: number;
  awardDays?: number;
  localHolidays?: string[];
}

export function calculateSoceSchedule(input: SoceScheduleInput) {
  const localHolidays = input.localHolidays ?? [];
  const isLicitacionOrConsultoria =
    input.procedureType === 'LICITACION' || input.procedureType === 'CONCURSO_CONSULTORIA';

  const dQuestions = input.questionsDays ?? (isLicitacionOrConsultoria ? 3 : 2);
  const dAnswers = input.answersDays ?? (isLicitacionOrConsultoria ? 3 : 2);
  const dBids = input.bidsSubmissionDays ?? (isLicitacionOrConsultoria ? 10 : 5);
  const dConvReq = input.convalidationRequestDays ?? 2;
  const dConvResp = Math.max(2, Math.min(5, input.convalidationResponseDays ?? 3));
  const dQual = input.qualificationDays ?? 3;
  const dAward = input.awardDays ?? 2;

  const milestones: Array<{
    code: string;
    label: string;
    daysAdded: number;
    dayType: 'HABILES' | 'CALENDARIO';
    dateIso: string;
    soceCutoffTime: string;
    skippedHolidays: Array<{ date: string; name: string }>;
  }> = [];

  let cursor = input.publicationDateIso;
  const pushStep = (
    code: string,
    label: string,
    daysAdded: number,
    dayType: 'HABILES' | 'CALENDARIO',
    cutoff = '16:00',
  ) => {
    const res = addBusinessDaysEcuador(cursor, daysAdded, dayType, localHolidays);
    cursor = res.endDateIso;
    milestones.push({
      code,
      label,
      daysAdded,
      dayType,
      dateIso: res.endDateIso,
      soceCutoffTime: cutoff,
      skippedHolidays: res.skippedHolidays,
    });
  };

  milestones.push({
    code: 'PUBLICACION',
    label: 'Publicación en el Portal COMPRASPÚBLICAS',
    daysAdded: 0,
    dayType: 'HABILES',
    dateIso: input.publicationDateIso,
    soceCutoffTime: '17:00',
    skippedHolidays: [],
  });

  pushStep('PREGUNTAS', 'Fecha límite de preguntas', dQuestions, 'HABILES', '16:00');
  pushStep('RESPUESTAS', 'Fecha límite de respuestas y aclaraciones (Art. 72)', dAnswers, 'HABILES', '17:00');
  pushStep('ENTREGA_OFERTAS', 'Fecha límite de entrega de ofertas', dBids, 'HABILES', '15:00');
  pushStep('SOLICITUD_CONVALIDACION', 'Fecha límite para solicitar convalidación', dConvReq, 'HABILES', '17:00');
  pushStep('RESPUESTA_CONVALIDACION', 'Fecha límite de respuesta convalidación (Art. 79: 2–5 días)', dConvResp, 'HABILES', '16:00');
  pushStep('CALIFICACION', 'Fecha límite de calificación de participantes', dQual, 'HABILES', '17:00');
  pushStep('ADJUDICACION', 'Fecha estimada de adjudicación', dAward, 'HABILES', '17:00');

  return {
    procedureType: input.procedureType,
    publicationDateIso: input.publicationDateIso,
    estimatedAwardDateIso: cursor,
    milestones,
    formulaSummary: `Publicación ${input.publicationDateIso} → Adjudicación estimada ${cursor} (días hábiles con feriados nacionales y ${localHolidays.length} local(es))`,
  };
}

// ----------------------------------------------------------------------------
// 8. MULTAS Y PENALIDADES CONTRACTUALES (ART. 71 Y ART. 94 LOSNCP)
// ----------------------------------------------------------------------------
export interface PenaltiesCalculatorInput {
  contractTotalUsd: number;
  delayedObligationUsd: number;
  dailyPenaltyPerMil: number; // mínimo legal 1 por mil diario (Art. 71)
  dueDateIso: string;
  actualDeliveryIso: string;
  priorAccumulatedPenaltiesUsd?: number;
}

export function calculateContractPenalties(input: PenaltiesCalculatorInput) {
  const due = new Date(`${input.dueDateIso}T00:00:00.000Z`);
  const delivered = new Date(`${input.actualDeliveryIso}T00:00:00.000Z`);
  const delayDays = Math.max(
    0,
    Math.ceil((delivered.getTime() - due.getTime()) / (1000 * 60 * 60 * 24)),
  );
  const effectivePerMil = Math.max(1, round2(input.dailyPenaltyPerMil || 1));
  const penaltyUsd =
    delayDays > 0
      ? round2(Math.max(0, input.delayedObligationUsd) * (effectivePerMil / 1000) * delayDays)
      : 0;
  const totalAccumulatedUsd = round2(Math.max(0, input.priorAccumulatedPenaltiesUsd ?? 0) + penaltyUsd);
  const pctOfContract =
    input.contractTotalUsd > 0 ? round2((totalAccumulatedUsd / input.contractTotalUsd) * 100) : 0;
  const exceedsUnilateralThreshold = pctOfContract >= 5;

  return {
    delayDays,
    dailyPenaltyPerMil: effectivePerMil,
    penaltyUsd,
    totalAccumulatedUsd,
    pctOfContract,
    exceedsUnilateralThreshold,
    legalAlert: exceedsUnilateralThreshold
      ? 'ALERTA ART. 94 LOSNCP: Las multas acumuladas alcanzan o superan el 5% del valor total del contrato, habilitando la terminación anticipada y unilateral.'
      : null,
    formulaSummary: `${delayDays} días × ${effectivePerMil}‰ sobre USD ${round2(input.delayedObligationUsd).toFixed(2)} = USD ${penaltyUsd.toFixed(2)} (acumulado ${pctOfContract}% del contrato)`,
  };
}

// ----------------------------------------------------------------------------
// 9. GARANTÍAS Y VIGENCIAS — REGLA PARAMETRIZADA Y VERIFICABLE (SIN HARDCODEOS)
// ----------------------------------------------------------------------------
export interface GuaranteesCalculatorInput {
  contractAmountUsd: number;
  referenceBudgetUsd?: number;
  /** Presupuesto Inicial del Estado vigente (parametrizable por el usuario o entidad) */
  pieAmountUsd: number;
  pieFiscalYear: number;
  /** Coeficiente legal aplicable sobre el PIE (por defecto 0.000002 conforme Art. 74 LOSNCP) */
  pieCoefficient?: number;
  /** Porcentaje base de Garantía de Fiel Cumplimiento (por defecto 5%) */
  fielCumplimientoRatePct?: number;
  /** Umbral de rebaja respecto al presupuesto referencial para exigir garantía adicional (por defecto 10%) */
  lowBidTriggerPct?: number;
  /** Tasa adicional cuando la oferta adjudicada está por debajo del umbral (por defecto 5% adicional o diferencia) */
  lowBidAdditionalMode?: 'DIFFERENCE_TO_REFERENCE' | 'EXTRA_5_PCT';
  exemptReason?: 'NONE' | 'INFIMA_CUANTIA' | 'COMPRA_INMUEBLE' | 'CONTRATO_MENOR_UMBRAL' | 'OTRA_EXCEPCION_LEGAL';
  advancePct?: number;
  contractEndDateIso?: string;
  renewalLeadDays?: number; // NCI 408-17: mínimo 15 días antes de vencimiento
  technicalGuaranteeMonths?: number;
}

export function calculateGuaranteesParameterized(input: GuaranteesCalculatorInput) {
  const contractAmount = round2(Math.max(0, input.contractAmountUsd));
  const pieAmount = Math.max(0, input.pieAmountUsd);
  const pieCoefficient = input.pieCoefficient && input.pieCoefficient > 0 ? input.pieCoefficient : 0.000002;
  const fielRatePct = input.fielCumplimientoRatePct && input.fielCumplimientoRatePct > 0 ? input.fielCumplimientoRatePct : 5;
  const lowBidTriggerPct = input.lowBidTriggerPct && input.lowBidTriggerPct > 0 ? input.lowBidTriggerPct : 10;
  const renewalLeadDays = Math.max(15, Math.floor(input.renewalLeadDays ?? 15));

  const legalThresholdUsd = round2(pieAmount * pieCoefficient);
  const exemptReason = input.exemptReason ?? 'NONE';
  const hasExplicitExemption = exemptReason !== 'NONE';
  const exceedsThreshold = pieAmount > 0 ? contractAmount > legalThresholdUsd : true;
  const requiresFielCumplimiento = !hasExplicitExemption && exceedsThreshold;

  const fielBaseUsd = requiresFielCumplimiento ? round2(contractAmount * (fielRatePct / 100)) : 0;

  // Verificación de garantía adicional por oferta económica significativamente baja
  const refBudget = round2(Math.max(0, input.referenceBudgetUsd ?? 0));
  const discountVsRefPct =
    refBudget > 0 && contractAmount < refBudget
      ? round2(((refBudget - contractAmount) / refBudget) * 100)
      : 0;
  const triggersLowBidGuarantee =
    requiresFielCumplimiento && refBudget > 0 && discountVsRefPct >= lowBidTriggerPct;

  let lowBidAdditionalUsd = 0;
  let lowBidFormulaExplanation = 'No aplica (sin rebaja igual o superior al umbral parametrizado).';
  if (triggersLowBidGuarantee) {
    if (input.lowBidAdditionalMode === 'EXTRA_5_PCT') {
      lowBidAdditionalUsd = round2(contractAmount * 0.05);
      lowBidFormulaExplanation = `Oferta inferior en ${discountVsRefPct}% (≥ ${lowBidTriggerPct}%) al presupuesto referencial: garantía adicional del 5% = USD ${lowBidAdditionalUsd.toFixed(2)}.`;
    } else {
      // Regla Art. 74 LOSNCP: diferencia entre presupuesto referencial y valor adjudicado (o parámetro equivalente)
      lowBidAdditionalUsd = round2(Math.max(0, refBudget - contractAmount) * 0.05);
      lowBidFormulaExplanation = `Oferta inferior en ${discountVsRefPct}% (≥ ${lowBidTriggerPct}%) al presupuesto referencial (USD ${refBudget.toFixed(2)}): adicional verificable = 5% de la diferencia = USD ${lowBidAdditionalUsd.toFixed(2)}.`;
    }
  }

  const totalFielCumplimientoUsd = round2(fielBaseUsd + lowBidAdditionalUsd);
  const advancePct = Math.max(0, Math.min(70, input.advancePct ?? 0));
  const advanceGuaranteeUsd = round2(contractAmount * (advancePct / 100));

  let renewalAlertDateIso: string | null = null;
  if (input.contractEndDateIso && /^\d{4}-\d{2}-\d{2}$/.test(input.contractEndDateIso)) {
    const endDt = new Date(`${input.contractEndDateIso}T12:00:00.000Z`);
    endDt.setUTCDate(endDt.getUTCDate() - renewalLeadDays);
    renewalAlertDateIso = toIsoDate(endDt);
  }

  const verifiableRuleBreakdown = {
    normativeReference: 'LOSNCP Art. 74 (Garantía de Fiel Cumplimiento), Art. 75 (Buen Uso del Anticipo), Art. 76 (Garantía Técnica) y NCI 408-17',
    pieFiscalYear: input.pieFiscalYear,
    pieAmountUsd: pieAmount,
    pieCoefficient,
    computedThresholdFormula: `USD ${pieAmount.toLocaleString('es-EC', { minimumFractionDigits: 2 })} × ${pieCoefficient} = USD ${legalThresholdUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}`,
    thresholdUsd: legalThresholdUsd,
    exemptReason,
    fielRatePct,
    lowBidTriggerPct,
    discountVsRefPct,
    lowBidFormulaExplanation,
    renewalLeadDays,
  };

  return {
    requiresFielCumplimiento,
    fielBaseUsd,
    triggersLowBidGuarantee,
    lowBidAdditionalUsd,
    totalFielCumplimientoUsd,
    advancePct,
    advanceGuaranteeUsd,
    technicalGuaranteeMonths: Math.max(0, Math.floor(input.technicalGuaranteeMonths ?? 0)),
    renewalAlertDateIso,
    verifiableRuleBreakdown,
    formulaSummary: `Umbral Art. 74 = PIE ${input.pieFiscalYear} (USD ${pieAmount.toLocaleString('es-EC')}) × ${pieCoefficient} = USD ${legalThresholdUsd.toFixed(2)} · Fiel Cumplimiento (${fielRatePct}%): USD ${totalFielCumplimientoUsd.toFixed(2)} · Anticipo (100%): USD ${advanceGuaranteeUsd.toFixed(2)}`,
  };
}

// ----------------------------------------------------------------------------
// 10. LIQUIDACIÓN ECONÓMICA Y AMORTIZACIÓN DE ANTICIPO (IVA, SRI, DE 461)
// ----------------------------------------------------------------------------
export interface EconomicLiquidationInput {
  contractBudgetUsd: number;
  installmentNetUsd: number;
  ivaRatePct?: number; // 15% Ecuador
  incomeTaxRetentionPct?: number; // ej. 1.75%, 2%, 2.75%, 8%, 10% SRI
  ivaRetentionPct?: number; // ej. 30%, 70%, 100% Sector Público SRI
  advancePct?: number;
  remainingAdvanceBalanceUsd?: number;
  penaltyUsd?: number;
  applyDe461Retention?: boolean;
}

export function calculateEconomicLiquidation(input: EconomicLiquidationInput) {
  const net = round2(Math.max(0, input.installmentNetUsd));
  const ivaRate = input.ivaRatePct ?? 15;
  const ivaUsd = round2(net * (ivaRate / 100));

  const irRate = Math.max(0, Math.min(35, input.incomeTaxRetentionPct ?? 2.75));
  const irRetentionUsd = round2(net * (irRate / 100));

  const ivaRetRate = Math.max(0, Math.min(100, input.ivaRetentionPct ?? 30));
  const ivaRetentionUsd = round2(ivaUsd * (ivaRetRate / 100));

  const appliesDe461 =
    input.applyDe461Retention ?? input.contractBudgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD;
  const sercop04RetentionUsd = appliesDe461 ? round2(net * SERCOP_04_RETENTION_RATE) : 0;

  const advancePct = Math.max(0, Math.min(70, input.advancePct ?? 0));
  const rawAdvanceAmort = round2(net * (advancePct / 100));
  const advanceAmortizationUsd =
    input.remainingAdvanceBalanceUsd !== undefined
      ? round2(Math.min(rawAdvanceAmort, Math.max(0, input.remainingAdvanceBalanceUsd)))
      : rawAdvanceAmort;

  const penaltyUsd = round2(Math.max(0, input.penaltyUsd ?? 0));
  const grossInvoiceUsd = round2(net + ivaUsd);
  const totalDeductionsUsd = round2(
    irRetentionUsd + ivaRetentionUsd + sercop04RetentionUsd + advanceAmortizationUsd + penaltyUsd,
  );
  const netPayableUsd = round2(Math.max(0, grossInvoiceUsd - totalDeductionsUsd));
  const newRemainingAdvanceUsd =
    input.remainingAdvanceBalanceUsd !== undefined
      ? round2(Math.max(0, input.remainingAdvanceBalanceUsd - advanceAmortizationUsd))
      : 0;

  return {
    netAmountUsd: net,
    ivaRatePct: ivaRate,
    ivaAmountUsd: ivaUsd,
    grossInvoiceUsd,
    irRatePct: irRate,
    irRetentionUsd,
    ivaRetRatePct: ivaRetRate,
    ivaRetentionUsd,
    appliesDe461,
    sercop04RetentionUsd,
    advanceAmortizationUsd,
    newRemainingAdvanceUsd,
    penaltyUsd,
    totalDeductionsUsd,
    netPayableUsd,
    formulaSummary: `Bruto USD ${grossInvoiceUsd.toFixed(2)} - Ret.IR (${irRate}%) USD ${irRetentionUsd.toFixed(2)} - Ret.IVA (${ivaRetRate}%) USD ${ivaRetentionUsd.toFixed(2)} - DE461 USD ${sercop04RetentionUsd.toFixed(2)} - Anticipo USD ${advanceAmortizationUsd.toFixed(2)} - Multa USD ${penaltyUsd.toFixed(2)} = Líquido USD ${netPayableUsd.toFixed(2)}`,
  };
}

// ----------------------------------------------------------------------------
// 11. TOPES LEGALES DE MODIFICACIONES CONTRACTUALES (ARTS. 85–89 LOSNCP)
// ----------------------------------------------------------------------------
export interface ModificationCapsInput {
  contractType: 'OBRA' | 'BIENES_SERVICIOS' | 'CONSULTORIA';
  originalContractUsd: number;
  complementaryAccumulatedUsd: number;
  proposedComplementaryUsd: number;
  quantityDiffAccumulatedUsd: number;
  proposedQuantityDiffUsd: number;
  workOrdersAccumulatedUsd: number;
  proposedWorkOrdersUsd: number;
  hasBudgetCertification: boolean;
}

export function calculateModificationCaps(input: ModificationCapsInput) {
  const base = Math.max(0.01, input.originalContractUsd);
  const complementaryCapPct = input.contractType === 'CONSULTORIA' ? 35 : 8;
  const quantityDiffCapPct = input.contractType === 'OBRA' ? 5 : 0;
  const workOrdersCapPct = input.contractType === 'OBRA' ? 2 : 0;

  const compTotalUsd = round2(input.complementaryAccumulatedUsd + input.proposedComplementaryUsd);
  const compPct = round2((compTotalUsd / base) * 100);

  const qtyTotalUsd = round2(input.quantityDiffAccumulatedUsd + input.proposedQuantityDiffUsd);
  const qtyPct = round2((qtyTotalUsd / base) * 100);

  const woTotalUsd = round2(input.workOrdersAccumulatedUsd + input.proposedWorkOrdersUsd);
  const woPct = round2((woTotalUsd / base) * 100);

  const combinedTotalUsd = round2(compTotalUsd + qtyTotalUsd + woTotalUsd);
  const combinedPct = round2((combinedTotalUsd / base) * 100);
  const combinedCapPct =
    input.contractType === 'CONSULTORIA' ? 35 : input.contractType === 'OBRA' ? 15 : 8;

  const violations: string[] = [];
  if (compPct > complementaryCapPct + 0.001) {
    violations.push(
      `Contrato complementario alcanza ${compPct}% y excede el tope legal de ${complementaryCapPct}% para ${input.contractType} (LOSNCP Arts. 85–87).`,
    );
  }
  if (input.contractType === 'OBRA' && qtyPct > quantityDiffCapPct + 0.001) {
    violations.push(
      `Diferencia en cantidades de obra alcanza ${qtyPct}% y excede el tope del ${quantityDiffCapPct}% sin contrato complementario (LOSNCP Art. 88).`,
    );
  }
  if (input.contractType === 'OBRA' && woPct > workOrdersCapPct + 0.001) {
    violations.push(
      `Órdenes de trabajo (costo más porcentaje) alcanzan ${woPct}% y exceden el tope del ${workOrdersCapPct}% (LOSNCP Art. 89).`,
    );
  }
  if (combinedPct > combinedCapPct + 0.001) {
    violations.push(
      `El acumulado combinado de modificaciones (${combinedPct}%) supera el límite conjunto de ${combinedCapPct}%.`,
    );
  }
  if (!input.hasBudgetCertification && combinedTotalUsd > 0) {
    violations.push(
      'Falta Certificación Presupuestaria previa obligatoria antes de suscribir modificaciones que incrementen el valor contractual (Art. 24 LOSNCP).',
    );
  }

  return {
    contractType: input.contractType,
    originalContractUsd: round2(input.originalContractUsd),
    complementary: { totalUsd: compTotalUsd, pct: compPct, capPct: complementaryCapPct, exceeds: compPct > complementaryCapPct + 0.001 },
    quantityDiff: { totalUsd: qtyTotalUsd, pct: qtyPct, capPct: quantityDiffCapPct, exceeds: qtyPct > quantityDiffCapPct + 0.001 },
    workOrders: { totalUsd: woTotalUsd, pct: woPct, capPct: workOrdersCapPct, exceeds: woPct > workOrdersCapPct + 0.001 },
    combined: { totalUsd: combinedTotalUsd, pct: combinedPct, capPct: combinedCapPct, exceeds: combinedPct > combinedCapPct + 0.001 },
    requiresGuaranteeReinforcement:
      input.proposedComplementaryUsd + input.proposedQuantityDiffUsd + input.proposedWorkOrdersUsd > 0,
    isCompliant: violations.length === 0,
    violations,
    formulaSummary: `${input.contractType}: Comp. ${compPct}%/${complementaryCapPct}% · Cant. ${qtyPct}%/${quantityDiffCapPct}% · Ord.Trab. ${woPct}%/${workOrdersCapPct}% · Total ${combinedPct}%/${combinedCapPct}%`,
  };
}

// ----------------------------------------------------------------------------
// 12. REAJUSTE DE PRECIOS POLINÓMICO (ARTS. 82–84 LOSNCP — ÍNDICES INEC)
// ----------------------------------------------------------------------------
export interface PriceAdjustmentInput {
  installmentNetUsd: number;
  waivedByContractor?: boolean;
  terms: Array<{
    symbol: string;
    label: string;
    coefficient: number; // p1..pn (deben sumar 1.000)
    baseIndexB0: number; // índice INEC mes oferta / base
    currentIndexB1: number; // índice INEC mes planilla
  }>;
}

export function calculatePolynomialPriceAdjustment(input: PriceAdjustmentInput) {
  const sumCoeff = round4(input.terms.reduce((acc, t) => acc + (Number(t.coefficient) || 0), 0));
  const coeffValid = Math.abs(sumCoeff - 1) <= 0.005;

  const evaluatedTerms = input.terms.map((t) => {
    const ratio = t.baseIndexB0 > 0 ? round4(t.currentIndexB1 / t.baseIndexB0) : 1;
    const weighted = round4(t.coefficient * ratio);
    return { ...t, ratio, weighted };
  });

  const factorPrP0 = round4(evaluatedTerms.reduce((acc, t) => acc + t.weighted, 0));
  const adjustmentPct = round2((factorPrP0 - 1) * 100);
  const adjustmentUsd = input.waivedByContractor
    ? 0
    : round2(input.installmentNetUsd * (factorPrP0 - 1));
  const adjustedTotalUsd = round2(input.installmentNetUsd + adjustmentUsd);

  const warnings: string[] = [];
  if (!coeffValid) {
    warnings.push(
      `La suma de coeficientes polinómicos es ${sumCoeff} y debe ser exactamente 1.000 (RGLOSNCP Reajuste de Precios).`,
    );
  }
  if (input.waivedByContractor) {
    warnings.push(
      'Consta renuncia expresa del contratista al reajuste de precios: el valor liquidado por reajuste se fija en USD 0.00.',
    );
  }

  return {
    sumCoeff,
    coeffValid,
    factorPrP0,
    adjustmentPct,
    adjustmentUsd,
    adjustedTotalUsd,
    evaluatedTerms,
    warnings,
    formulaSummary: `Pr/P0 = ${factorPrP0} (${adjustmentPct >= 0 ? '+' : ''}${adjustmentPct}%) sobre USD ${round2(input.installmentNetUsd).toFixed(2)} → Reajuste USD ${adjustmentUsd.toFixed(2)}`,
  };
}