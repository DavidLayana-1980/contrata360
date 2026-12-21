import {
  INFIMA_FIXED_THRESHOLD_USD,
  PROCEDURE_LABELS,
  SERCOP_04_RETENTION_THRESHOLD_USD,
  type RecommendedProcedure,
} from './normative-engine.ts';

export interface VaultItemSnapshot {
  id: number;
  category: string;
  title: string;
  status: string;
  expiresAt: Date | null;
  metadataJson: Record<string, unknown>;
}

export interface BidRequirementItem {
  id: string;
  code: string;
  category: string;
  title: string;
  mandatory: boolean;
  vaultStatus: 'READY' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'CPC_MISMATCH' | 'MANUAL';
  matchedVaultTitle: string | null;
  detail: string;
  checked: boolean;
}

export interface BidEvaluationParam {
  id: string;
  criterion: string;
  method: 'CUMPLE_NO_CUMPLE' | 'PUNTAJE' | 'PUJA_ECONOMICA' | 'VERIFICACION';
  weightHint: string;
  notes: string;
}

export interface BidRiskAlert {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  code: string;
  title: string;
  detail: string;
  citation: string;
  recommendedAction: 'PREGUNTAR_SOCE' | 'AJUSTAR_OFERTA' | 'EVALUAR_NO_GO' | 'REGULARIZAR_BOVEDA';
}

export interface GeneratedSoceQuestion {
  id: string;
  topic: string;
  questionText: string;
  legalBasis: string;
}

export interface PliegoAnalysisResult {
  recommendedDecision: 'GO' | 'CLARIFY_FIRST' | 'NO_GO';
  recommendationSummary: string;
  rupCpcVerified: boolean;
  rupEnabledCpcs: string[];
  retention04Usd: number;
  requirementsMatrix: BidRequirementItem[];
  evaluationParams: BidEvaluationParam[];
  riskAlerts: BidRiskAlert[];
  generatedQuestions: GeneratedSoceQuestion[];
}

export function computeVaultItemEffectiveStatus(
  rawStatus: string,
  expiresAt: Date | null,
): 'VALID' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' | 'NOT_APPLICABLE' {
  if (rawStatus === 'MISSING' || rawStatus === 'NOT_APPLICABLE') {
    return rawStatus;
  }
  if (!expiresAt) {
    return rawStatus === 'EXPIRED' ? 'EXPIRED' : 'VALID';
  }
  const now = Date.now();
  const diffDays = Math.ceil((expiresAt.getTime() - now) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'EXPIRED';
  if (diffDays <= 30) return 'EXPIRING_SOON';
  return 'VALID';
}

export function extractRupEnabledCpcs(vaultItems: VaultItemSnapshot[]): string[] {
  const cpcs = new Set<string>();
  for (const item of vaultItems) {
    if (item.category.toUpperCase() !== 'RUP') continue;
    const raw = item.metadataJson?.['rupEnabledCpcs'];
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        const cleaned = String(entry).replace(/\D/g, '');
        if (cleaned.length >= 5) cpcs.add(cleaned);
      }
    } else if (typeof raw === 'string') {
      for (const part of raw.split(/[\s,;]+/)) {
        const cleaned = part.replace(/\D/g, '');
        if (cleaned.length >= 5) cpcs.add(cleaned);
      }
    }
  }
  return Array.from(cpcs);
}

function findBestVaultMatch(
  vaultItems: VaultItemSnapshot[],
  categories: string[],
): { item: VaultItemSnapshot | null; effectiveStatus: 'READY' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' } {
  const upperSet = new Set(categories.map((c) => c.toUpperCase()));
  const matches = vaultItems.filter((v) => upperSet.has(v.category.toUpperCase()));
  if (matches.length === 0) {
    return { item: null, effectiveStatus: 'MISSING' };
  }

  let best = matches[0];
  let bestRank = -1;
  let bestEff: 'READY' | 'EXPIRING_SOON' | 'EXPIRED' | 'MISSING' = 'MISSING';

  for (const m of matches) {
    const eff = computeVaultItemEffectiveStatus(m.status, m.expiresAt);
    const rank = eff === 'VALID' ? 3 : eff === 'EXPIRING_SOON' ? 2 : eff === 'EXPIRED' ? 1 : 0;
    if (rank > bestRank) {
      bestRank = rank;
      best = m;
      bestEff =
        eff === 'VALID'
          ? 'READY'
          : eff === 'EXPIRING_SOON'
            ? 'EXPIRING_SOON'
            : eff === 'EXPIRED'
              ? 'EXPIRED'
              : 'MISSING';
    }
  }

  return { item: best, effectiveStatus: bestEff };
}

/**
 * Analizador determinístico de Pliegos y TDR (LOSNCP Oct 2025 / DE 193 / DE 461):
 * Transforma los documentos publicados por la entidad en una matriz de requisitos habilitantes,
 * parámetros de evaluación, alertas de direccionamiento/inconsistencias y borrador de preguntas SOCE.
 */
export function analyzePliegoAndTdr(params: {
  soceCode: string;
  entityName: string;
  processTitle: string;
  procedureType: string;
  cpcCode: string;
  budgetUsd: number;
  rawText: string;
  vaultItems: VaultItemSnapshot[];
}): PliegoAnalysisResult {
  const { soceCode, entityName, processTitle, procedureType, cpcCode, budgetUsd, rawText, vaultItems } =
    params;

  const text = rawText.trim();
  const normalizedCpc = cpcCode.replace(/\D/g, '');
  const cpcPrefix5 = normalizedCpc.slice(0, 5);
  const rupEnabledCpcs = extractRupEnabledCpcs(vaultItems);

  const rupMatch = findBestVaultMatch(vaultItems, ['RUP']);
  const rucMatch = findBestVaultMatch(vaultItems, ['RUC']);
  const sriMatch = findBestVaultMatch(vaultItems, ['SRI']);
  const iessMatch = findBestVaultMatch(vaultItems, ['IESS']);
  const integrityMatch = findBestVaultMatch(vaultItems, ['PERFIL_INTEGRIDAD']);
  const repMatch = findBestVaultMatch(vaultItems, ['NOMBRAMIENTO']);
  const expMatch = findBestVaultMatch(vaultItems, ['EXPERIENCIA']);
  const finMatch = findBestVaultMatch(vaultItems, ['FINANCIERO']);
  const techMatch = findBestVaultMatch(vaultItems, ['TECNICO']);

  const hasRupCpcMatch =
    rupEnabledCpcs.length > 0 &&
    rupEnabledCpcs.some(
      (enabled) =>
        enabled === normalizedCpc ||
        (enabled.length === 5 && enabled === cpcPrefix5) ||
        normalizedCpc.startsWith(enabled),
    );

  const rupStatus: BidRequirementItem['vaultStatus'] =
    rupMatch.effectiveStatus === 'MISSING'
      ? 'MISSING'
      : rupMatch.effectiveStatus === 'EXPIRED'
        ? 'EXPIRED'
        : rupEnabledCpcs.length > 0 && !hasRupCpcMatch
          ? 'CPC_MISMATCH'
          : rupMatch.effectiveStatus;

  const requirementsMatrix: BidRequirementItem[] = [
    {
      id: 'req-rup-cpc',
      code: 'HAB-01',
      category: 'RUP',
      title: `RUP habilitado en SERCOP para el CPC ${normalizedCpc}`,
      mandatory: true,
      vaultStatus: rupStatus,
      matchedVaultTitle: rupMatch.item?.title ?? null,
      detail:
        rupStatus === 'CPC_MISMATCH'
          ? `Tu RUP registra ${rupEnabledCpcs.length} CPC(s) habilitados, pero NO incluye el CPC ${normalizedCpc} (ni su familia ${cpcPrefix5}). Debes habilitarlo en el SOCE antes de ofertar.`
          : rupStatus === 'READY'
            ? rupEnabledCpcs.length > 0
              ? `CPC ${normalizedCpc} verificado en tu RUP registrado en bóveda.`
              : 'RUP vigente en bóveda. Registra tus CPCs habilitados para validación automática.'
            : 'Carga tu certificado RUP vigente con la lista de CPCs habilitados en tu Bóveda.',
      checked: rupStatus === 'READY' && (rupEnabledCpcs.length === 0 || hasRupCpcMatch),
    },
    {
      id: 'req-ruc-sri',
      code: 'HAB-02',
      category: 'RUC / SRI',
      title: 'RUC activo y Certificado de Cumplimiento Tributario (SRI)',
      mandatory: true,
      vaultStatus:
        sriMatch.effectiveStatus === 'READY' && rucMatch.effectiveStatus === 'READY'
          ? 'READY'
          : sriMatch.effectiveStatus === 'EXPIRED' || rucMatch.effectiveStatus === 'EXPIRED'
            ? 'EXPIRED'
            : sriMatch.effectiveStatus === 'EXPIRING_SOON' || rucMatch.effectiveStatus === 'EXPIRING_SOON'
              ? 'EXPIRING_SOON'
              : 'MISSING',
      matchedVaultTitle: sriMatch.item?.title ?? rucMatch.item?.title ?? null,
      detail: 'Verificar actividad económica concordante con el objeto y cero obligaciones en mora ante el SRI.',
      checked: sriMatch.effectiveStatus === 'READY' && rucMatch.effectiveStatus === 'READY',
    },
    {
      id: 'req-iess',
      code: 'HAB-03',
      category: 'IESS',
      title: 'Certificado de Cumplimiento de Obligaciones Patronales (IESS)',
      mandatory: true,
      vaultStatus: iessMatch.effectiveStatus,
      matchedVaultTitle: iessMatch.item?.title ?? null,
      detail: 'No mantener glosas ni mora patronal al momento de presentar la oferta y suscribir el contrato.',
      checked: iessMatch.effectiveStatus === 'READY',
    },
    {
      id: 'req-integridad',
      code: 'HAB-04',
      category: 'PERFIL_INTEGRIDAD',
      title: 'Perfil de Integridad y Declaración de Beneficiario Final (2026)',
      mandatory: true,
      vaultStatus: integrityMatch.effectiveStatus,
      matchedVaultTitle: integrityMatch.item?.title ?? null,
      detail: 'Exigencia habilitante obligatoria actualizada bajo normativa SERCOP vigente 2026.',
      checked: integrityMatch.effectiveStatus === 'READY',
    },
    {
      id: 'req-nombramiento',
      code: 'HAB-05',
      category: 'NOMBRAMIENTO',
      title: 'Nombramiento vigente / Representación Legal y Cédula',
      mandatory: procedureType !== 'INFIMA_CUANTIA',
      vaultStatus: repMatch.effectiveStatus,
      matchedVaultTitle: repMatch.item?.title ?? null,
      detail: 'Indispensable para firma electrónica de formularios de oferta y suscripción contractual.',
      checked: repMatch.effectiveStatus === 'READY',
    },
  ];

  // Requisitos detectados dinámicamente en el texto del Pliego / TDR
  if (/experiencia\s+(general|espec[ií]fica)|actas?\s+de\s+entrega|certificados?\s+de\s+experiencia/i.test(text)) {
    requirementsMatrix.push({
      id: 'req-experiencia',
      code: 'HAB-06',
      category: 'EXPERIENCIA',
      title: 'Certificados de Experiencia General y/o Específica (Actas o Facturas)',
      mandatory: true,
      vaultStatus: expMatch.effectiveStatus,
      matchedVaultTitle: expMatch.item?.title ?? null,
      detail: 'Detectado en el TDR/Pliego: respaldar con actas entrega-recepción definitivas o facturas con retención.',
      checked: expMatch.effectiveStatus === 'READY',
    });
  }

  if (/patrimonio|estados?\s+financieros|impuesto\s+a\s+la\s+renta|[ií]ndice\s+de\s+solvencia|endeudamiento/i.test(text)) {
    requirementsMatrix.push({
      id: 'req-financiero',
      code: 'HAB-07',
      category: 'FINANCIERO',
      title: 'Estados Financieros, Patrimonio e Índices de Solvencia / Endeudamiento',
      mandatory: true,
      vaultStatus: finMatch.effectiveStatus,
      matchedVaultTitle: finMatch.item?.title ?? null,
      detail: 'Detectado en el pliego: validar declaración de Impuesto a la Renta del último ejercicio fiscal.',
      checked: finMatch.effectiveStatus === 'READY',
    });
  }

  if (/personal\s+t[eé]cnico|equipo\s+m[ií]nimo|t[ií]tulo\s+senescyt|hoja\s+de\s+vida|certificado\s+t[eé]cnico/i.test(text)) {
    requirementsMatrix.push({
      id: 'req-personal-tecnico',
      code: 'HAB-08',
      category: 'TECNICO',
      title: 'Personal Técnico Mínimo, Títulos SENESCYT y/o Equipo Mínimo',
      mandatory: true,
      vaultStatus: techMatch.effectiveStatus,
      matchedVaultTitle: techMatch.item?.title ?? null,
      detail: 'Detectado en TDR: reunir compromisos de participación, registros SENESCYT y matrículas/facturas de equipo.',
      checked: techMatch.effectiveStatus === 'READY',
    });
  }

  if (/garant[ií]a\s+t[eé]cnica|fiel\s+cumplimiento|buen\s+uso\s+de\s+anticipo|p[oó]liza/i.test(text) || budgetUsd > INFIMA_FIXED_THRESHOLD_USD) {
    requirementsMatrix.push({
      id: 'req-garantias',
      code: 'HAB-09',
      category: 'GARANTIAS',
      title: 'Carta de Garantía Técnica y Previsión de Garantías Contractuales (Art. 74-76 LOSNCP)',
      mandatory: true,
      vaultStatus: 'MANUAL',
      matchedVaultTitle: null,
      detail: 'Verificar vigencia de garantía técnica solicitada y costo financiero de pólizas de fiel cumplimiento o anticipo.',
      checked: false,
    });
  }

  if (/\bvae\b|valor\s+agregado\s+ecuatoriano|producci[oó]n\s+nacional/i.test(text)) {
    requirementsMatrix.push({
      id: 'req-vae',
      code: 'HAB-10',
      category: 'VAE',
      title: 'Declaración y respaldo de Valor Agregado Ecuatoriano (VAE)',
      mandatory: true,
      vaultStatus: 'MANUAL',
      matchedVaultTitle: null,
      detail: 'Confirmar umbral mínimo VAE del CPC en el SOCE y documentación de sustento si declaras producción nacional.',
      checked: false,
    });
  }

  const retention04Usd =
    budgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD ? Number((budgetUsd * 0.004).toFixed(2)) : 0;

  if (retention04Usd > 0) {
    requirementsMatrix.push({
      id: 'req-de461',
      code: 'HAB-11',
      category: 'FINANCIERO',
      title: `Previsión financiera de Retención 0,4% SERCOP — DE 461 (USD ${retention04Usd.toLocaleString('es-EC', { minimumFractionDigits: 2 })})`,
      mandatory: true,
      vaultStatus: 'MANUAL',
      matchedVaultTitle: null,
      detail: 'Por igualar o superar USD 1.000.000, la entidad retendrá 0,4% neto sin IVA en cada planilla/factura. Incorpóralo en tu estructura de costos.',
      checked: false,
    });
  }

  // ============================================================================
  // PARÁMETROS DE EVALUACIÓN DETECTADOS
  // ============================================================================
  const evaluationParams: BidEvaluationParam[] = [
    {
      id: 'eval-integridad',
      criterion: 'Integridad de la oferta y requisitos mínimos (Formularios USHAY / SOCE)',
      method: 'CUMPLE_NO_CUMPLE',
      weightHint: 'Habilitante',
      notes: 'Cualquier omisión no convalidable descalifica automáticamente en fase de calificación.',
    },
    {
      id: 'eval-specs',
      criterion: 'Cumplimiento de Especificaciones Técnicas / Términos de Referencia',
      method: 'CUMPLE_NO_CUMPLE',
      weightHint: 'Habilitante',
      notes: 'Responder punto por punto al cuadro comparativo del TDR sin desviaciones no aclaradas.',
    },
  ];

  if (procedureType === 'SUBASTA_INVERSA') {
    evaluationParams.push({
      id: 'eval-sie-puja',
      criterion: 'Oferta económica inicial y puja / negociación electrónica',
      method: 'PUJA_ECONOMICA',
      weightHint: 'Menor precio (Puja ≥ 1% variación)',
      notes: 'Definir precio piso rentable antes de la puja; si queda un solo oferente calificado procede negociación (≥ 5% de rebaja).',
    });
  } else if (procedureType === 'LICITACION' || procedureType === 'CONCURSO_CONSULTORIA') {
    evaluationParams.push({
      id: 'eval-puntaje-tec',
      criterion: 'Evaluación técnica por puntaje (Experiencia, Personal Técnico, Metodología)',
      method: 'PUNTAJE',
      weightHint: /puntaje|puntos|ponderaci[oó]n/i.test(text)
        ? 'Detectado en pliego (revisar tabla de puntajes)'
        : 'Por puntaje mínimo habilitante',
      notes: 'Verificar puntaje mínimo requerido en el pliego para pasar a apertura de oferta económica.',
    });
    evaluationParams.push({
      id: 'eval-economica',
      criterion: 'Evaluación económica y coherencia de APU / cronograma valorado',
      method: 'PUNTAJE',
      weightHint: 'Mejor costo / relación calidad-precio',
      notes: 'Evitar errores aritméticos en rubros y precios unitarios.',
    });
  } else if (procedureType === 'INFIMA_CUANTIA') {
    evaluationParams.push({
      id: 'eval-infima-proforma',
      criterion: 'Mejor relación costo-beneficio entre proformas recibidas',
      method: 'VERIFICACION',
      weightHint: 'Proforma directa ≤ USD 10.000',
      notes: 'Asegurar vigencia de proforma, plazo de entrega claro, CPC exacto y desglose sin IVA.',
    });
  }

  // ============================================================================
  // RADAR DE ALERTAS DE DIRECCIONAMIENTO, INCONSISTENCIAS Y RIESGOS NORMATIVOS
  // ============================================================================
  const riskAlerts: BidRiskAlert[] = [];
  const generatedQuestions: GeneratedSoceQuestion[] = [];

  // 1. Incompatibilidad de CPC en RUP
  if (rupStatus === 'CPC_MISMATCH') {
    riskAlerts.push({
      id: 'alert-cpc-mismatch',
      severity: 'HIGH',
      code: 'RUP-CPC-NO-HABILITADO',
      title: `Tu RUP no tiene habilitado el CPC ${normalizedCpc}`,
      detail: `Los CPCs registrados en tu bóveda (${rupEnabledCpcs.join(', ')}) no coinciden con el CPC ${normalizedCpc} publicado por ${entityName}. El SOCE impedirá subir la oferta o la entidad descalificará al oferente.`,
      citation: 'RGLOSNCP (DE 193) — Habilitación RUP por CPC',
      recommendedAction: 'REGULARIZAR_BOVEDA',
    });
  }

  // 2. Direccionamiento por marca / modelo específico sin "o equivalente"
  const mentionsBrandWord =
    /\b(marca\s+[a-z0-9áéíóúñ-]+|exclusivamente\s+marca|modelo\s+exacto|[uú]nicamente\s+de\s+la\s+marca|carta\s+de\s+distribuidor\s+exclusivo|autorizaci[oó]n\s+del\s+fabricante)\b/i.test(
      text,
    );
  const mentionsEquivalent = /\bo\s+equivalente\b|\bsimilar\s+o\s+superior\b/i.test(text);
  if (mentionsBrandWord && !mentionsEquivalent) {
    riskAlerts.push({
      id: 'alert-direccionamiento-marca',
      severity: 'HIGH',
      code: 'TDR-DIRECCIONAMIENTO-MARCA',
      title: 'Posible direccionamiento por marca, modelo o carta exclusiva del fabricante',
      detail:
        'El texto del TDR/Pliego menciona una marca específica, modelo exacto o carta de distribuidor exclusivo sin admitir la cláusula "o equivalente". Esto restringe la concurrencia.',
      citation: 'LOSNCP Art. 4 (Principio de Concurrencia e Igualdad) y RGLOSNCP (DE 193)',
      recommendedAction: 'PREGUNTAR_SOCE',
    });
    generatedQuestions.push({
      id: 'q-direccionamiento',
      topic: 'Eliminación de direccionamiento / admisión de bienes equivalentes',
      questionText: `En atención al principio de concurrencia e igualdad previsto en el Art. 4 de la LOSNCP, solicitamos a la Entidad Contratante confirmar si se aceptarán bienes/componentes de otras marcas que cumplan o superen objetivamente las especificaciones técnicas mínimas requeridas ("o equivalente"), sin requerir carta de distribuidor exclusivo.`,
      legalBasis: 'LOSNCP Art. 4 y RGLOSNCP (DE 193)',
    });
  }

  // 3. Procedimientos o fórmulas derogadas por reforma Oct 2025 en el pliego de la entidad
  if (
    /\bmenor\s+cuant[ií]a\b|\bprocedimiento\s+de\s+cotizaci[oó]n\b|\blista\s+corta\b|0[.,]0000002|\binforme\s+de\s+pertinencia\b.*\b(cge|contralor[ií]a)\b/i.test(
      text,
    )
  ) {
    riskAlerts.push({
      id: 'alert-normativa-derogada',
      severity: 'HIGH',
      code: 'TDR-NORMATIVA-DEROGADA-2025',
      title: 'El TDR/Pliego cita procedimientos o fórmulas derogadas (Reforma Oct 2025)',
      detail:
        'Se detectaron referencias obsoletas (Menor Cuantía, Cotización, Lista Corta, fórmula 0,0000002 del PIE o Informe de Pertinencia CGE). Esto expone el proceso a declaratoria de cancelación o desierto.',
      citation: 'Ley Orgánica Reformatoria LOSNCP (RO 4.° Supl. N.° 140, 7-oct-2025)',
      recommendedAction: 'PREGUNTAR_SOCE',
    });
    generatedQuestions.push({
      id: 'q-norma-derogada',
      topic: 'Aclaración de marco legal vigente (LOSNCP Reformada Oct 2025)',
      questionText: `Hemos advertido que el documento referencial menciona figuras modificadas o derogadas por la Ley Orgánica Reformatoria a la LOSNCP de octubre de 2025. Solicitamos confirmar la aplicación íntegra de la normativa vigente y si el pliego será aclarado mediante acta de preguntas y respuestas.`,
      legalBasis: 'Ley Orgánica Reformatoria LOSNCP (Oct 2025) y DE 193',
    });
  }

  // 4. Desalineación presupuesto vs Ínfima Cuantía ($10k)
  if (procedureType === 'INFIMA_CUANTIA' && budgetUsd > INFIMA_FIXED_THRESHOLD_USD) {
    riskAlerts.push({
      id: 'alert-infima-tope',
      severity: 'HIGH',
      code: 'TDR-INFIMA-SUPERA-10K',
      title: 'Inconsistencia crítica: Ínfima Cuantía supera el tope legal de USD 10.000',
      detail: `El presupuesto ingresado (USD ${budgetUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })}) excede el techo fijo de USD 10.000 sin IVA vigente desde octubre 2025.`,
      citation: 'LOSNCP Art. 52.1 Reformado (Oct 2025)',
      recommendedAction: 'EVALUAR_NO_GO',
    });
  }

  // 5. Plazo de entrega agresivo o contradictorio
  if (
    budgetUsd >= 20_000 &&
    /\b(entrega\s+inmediata|24\s*horas|48\s*horas|en\s+[123]\s+d[ií]as\s*(calendario|t[eé]rmino)?)\b/i.test(
      text,
    )
  ) {
    riskAlerts.push({
      id: 'alert-plazo-irreal',
      severity: 'MEDIUM',
      code: 'TDR-PLAZO-ENTREGA-RESTRICTIVO',
      title: 'Plazo de entrega potencialmente restrictivo para la cuantía del proceso',
      detail:
        'El TDR solicita entrega inmediata o en 1 a 3 días pese a superar USD 20.000. Suele indicar stock preexistente de un proveedor puntual o riesgo alto de multas.',
      citation: 'LOSNCP Art. 4 y RGLOSNCP — Proporcionalidad de plazos',
      recommendedAction: 'PREGUNTAR_SOCE',
    });
    generatedQuestions.push({
      id: 'q-plazo-entrega',
      topic: 'Ampliación o aclaración de cómputo del plazo de entrega',
      questionText: `Considerando el volumen y las especificaciones del objeto (${processTitle}), solicitamos confirmar si el plazo de entrega se computa a partir del día siguiente de la suscripción del contrato o entrega del anticipo, y si la Entidad considera viable ajustar el plazo para garantizar competencia real sin comprometer calidad.`,
      legalBasis: 'Principio de Concurrencia y Proporcionalidad — RGLOSNCP (DE 193)',
    });
  }

  // 6. Exigencia de muestras físicas costosas o certificaciones ISO restrictivas
  if (/\biso\s*9001|\biso\s*27001|\biso\s*14001|muestra\s+f[ií]sica\s+obligatoria/i.test(text)) {
    riskAlerts.push({
      id: 'alert-iso-muestras',
      severity: 'MEDIUM',
      code: 'TDR-CERTIFICACIONES-MUESTRAS',
      title: 'Exigencia de normas ISO o muestras físicas en fase precontractual',
      detail:
        'Verificar si la norma ISO o entrega de muestra física es proporcional al objeto o constituye una barrera innecesaria susceptible de aclaración en el SOCE.',
      citation: 'Normativa Secundaria SERCOP — Prohibición de requisitos desproporcionados',
      recommendedAction: 'PREGUNTAR_SOCE',
    });
    generatedQuestions.push({
      id: 'q-iso-muestras',
      topic: 'Aclaración sobre certificaciones ISO / entrega de muestras',
      questionText: `Solicitamos confirmar si la certificación o muestra física referida en el TDR puede acreditarse mediante ficha técnica oficial del fabricante o declaración de cumplimiento, en cumplimiento de las reglas de no restricción de competencia del SERCOP.`,
      legalBasis: 'LOSNCP Art. 4 y Normativa Secundaria SERCOP',
    });
  }

  // 7. Retención 0,4% SERCOP (DE 461) en procesos >= USD 1.000.000
  if (retention04Usd > 0) {
    const mentionsRetention = /0[.,]4\s*%|decreto\s+ejecutivo\s*(n\.?°?\s*)?461/i.test(text);
    riskAlerts.push({
      id: 'alert-de461-retencion',
      severity: mentionsRetention ? 'INFO' : 'MEDIUM',
      code: 'DE461-RETENCION-04-IMPACTO',
      title: `Impacto financiero obligatorio DE 461: Retención 0,4% SERCOP (USD ${retention04Usd.toLocaleString('es-EC', { minimumFractionDigits: 2 })})`,
      detail: mentionsRetention
        ? 'El proceso iguala o supera USD 1.000.000. Contempla la retención del 0,4% neto sin IVA en tu flujo de caja y margen económico.'
        : 'El pliego no menciona expresamente el Decreto Ejecutivo 461, pero por igualar o superar USD 1.000.000 la retención del 0,4% a favor del SERCOP aplica por mandato normativo.',
      citation: 'Decreto Ejecutivo N.° 461 (RO 337, 30-jul-2026)',
      recommendedAction: 'AJUSTAR_OFERTA',
    });
    if (!mentionsRetention) {
      generatedQuestions.push({
        id: 'q-de461',
        topic: 'Aplicación de retención del 0,4% SERCOP (Decreto Ejecutivo 461)',
        questionText: `Dado que el presupuesto referencial del proceso ${soceCode} alcanza o supera USD 1.000.000, solicitamos confirmar la forma de aplicación de la retención del 0,4% establecida en el Decreto Ejecutivo N.° 461 sobre planillas o facturas netas.`,
        legalBasis: 'Decreto Ejecutivo N.° 461 (RO 337, 30-jul-2026)',
      });
    }
  }

  // 8. Documentos faltantes o vencidos en Bóveda del Proveedor
  const expiredOrMissingMandatory = requirementsMatrix.filter(
    (r) => r.mandatory && (r.vaultStatus === 'EXPIRED' || r.vaultStatus === 'MISSING'),
  );
  if (expiredOrMissingMandatory.length > 0) {
    riskAlerts.push({
      id: 'alert-boveda-incompleta',
      severity: 'MEDIUM',
      code: 'BOVEDA-HABILITANTES-PENDIENTES',
      title: `${expiredOrMissingMandatory.length} requisito(s) habilitante(s) faltante(s) o vencido(s) en tu Bóveda`,
      detail: `Documentos por regularizar antes de presentar oferta: ${expiredOrMissingMandatory.map((x) => x.category).join(', ')}.`,
      citation: 'Verificación previa de oferta — Contrata 360',
      recommendedAction: 'REGULARIZAR_BOVEDA',
    });
  }

  // Si no hubo preguntas automáticas de riesgo, sugiere una pregunta estándar de verificación de forma de pago/plazo
  if (generatedQuestions.length === 0) {
    generatedQuestions.push({
      id: 'q-estandar-forma-pago',
      topic: 'Confirmación de documentos habilitantes y forma de pago',
      questionText: `Solicitamos confirmar la lista definitiva de anexos técnicos requeridos en el formulario de oferta del proceso ${soceCode} (${PROCEDURE_LABELS[procedureType as RecommendedProcedure] || procedureType}) y el cronograma de recepción y pagos.`,
      legalBasis: 'RGLOSNCP (DE 193) — Etapa de Preguntas, Respuestas y Aclaraciones',
    });
  }

  // Decisión sugerida objetiva
  const hasHardBlocker =
    rupStatus === 'CPC_MISMATCH' ||
    riskAlerts.some((a) => a.code === 'TDR-INFIMA-SUPERA-10K');
  const hasHighRisk = riskAlerts.some((a) => a.severity === 'HIGH');

  const recommendedDecision: PliegoAnalysisResult['recommendedDecision'] = hasHardBlocker
    ? 'NO_GO'
    : hasHighRisk || generatedQuestions.length > 1
      ? 'CLARIFY_FIRST'
      : 'GO';

  const recommendationSummary =
    recommendedDecision === 'NO_GO'
      ? 'No ofertar hasta resolver bloqueantes críticos (CPC no habilitado en tu RUP o inconsistencia legal grave del procedimiento).'
      : recommendedDecision === 'CLARIFY_FIRST'
        ? 'Presentar primero las preguntas y aclaraciones en el SOCE antes de comprometer recursos en la oferta.'
        : 'Escenario favorable para ofertar. Completa los respaldos pendientes en tu Bóveda y verifica tu margen económico.';

  return {
    recommendedDecision,
    recommendationSummary,
    rupCpcVerified: rupStatus === 'READY' && (rupEnabledCpcs.length === 0 || hasRupCpcMatch),
    rupEnabledCpcs,
    retention04Usd,
    requirementsMatrix,
    evaluationParams,
    riskAlerts,
    generatedQuestions,
  };
}