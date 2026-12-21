import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cpcCatalog,
  normativeRules,
  normativeVersions,
  organizations,
  processes,
  processParticipants,
  users,
} from '../db/schema.ts';

export type ObjectType = 'BIENES' | 'SERVICIOS' | 'CONSULTORIA' | 'OBRA';

export type RecommendedProcedure =
  | 'CATALOGO_ELECTRONICO'
  | 'INFIMA_CUANTIA'
  | 'SUBASTA_INVERSA'
  | 'LICITACION'
  | 'CONCURSO_CONSULTORIA'
  | 'GIRO_ESPECIFICO_NEGOCIO';

export const INFIMA_FIXED_THRESHOLD_USD = 10_000;
export const VOICE_NO_VOTE_THRESHOLD_USD = 500_000;
export const SERCOP_04_RETENTION_THRESHOLD_USD = 1_000_000;
export const SERCOP_04_RETENTION_RATE = 0.004;

export const PROCEDURE_LABELS: Record<RecommendedProcedure, string> = {
  CATALOGO_ELECTRONICO: 'Catálogo Electrónico (Orden de Compra)',
  INFIMA_CUANTIA: 'Ínfima Cuantía (Tope fijo USD 10.000 sin IVA)',
  SUBASTA_INVERSA: 'Subasta Inversa Electrónica',
  LICITACION: 'Licitación (Bienes/Servicios No Normalizados u Obras)',
  CONCURSO_CONSULTORIA: 'Concurso Público de Consultoría',
  GIRO_ESPECIFICO_NEGOCIO: 'Giro Específico de Negocio (GEN)',
};

export interface GenEvaluationResult {
  applicable: boolean;
  allowed: boolean;
  organizationName: string | null;
  genEnabled: boolean;
  sercopResolution: string | null;
  reglamentoPublishedAt: string | null;
  reglamentoWithin30Days: boolean | null;
  cpcInWhitelist: boolean;
  allowedCpcsCount: number;
  blockingReasons: string[];
}

export interface FragmentationAssessment {
  fiscalYear: number;
  cpcCode: string | null;
  parentCode5: string | null;
  existingCpcCount: number;
  existingCpcTotalUsd: number;
  projectedCpcTotalUsd: number;
  existingParent5Count: number;
  existingParent5TotalUsd: number;
  projectedParent5TotalUsd: number;
  infimaThresholdUsd: number;
  riskLevel: 'NONE' | 'WARNING' | 'BLOCKING_FRAGMENTATION';
  summary: string;
  matchingProcesses: Array<{
    id: number;
    code: string;
    title: string;
    cpcCode: string;
    procedureType: string;
    budgetUsd: number;
    awardedSupplierRuc: string | null;
  }>;
}

export interface RecurrenceAssessment {
  checkedSupplierRuc: string | null;
  priorAwardCount: number;
  projectedAwardCount: number;
  hasRecurrenceAlert: boolean;
  summary: string;
  priorProcesses: Array<{
    id: number;
    code: string;
    title: string;
    fiscalYear: number;
    budgetUsd: number;
    awardedSupplierName: string | null;
  }>;
}

export interface SimulationInput {
  userId: number;
  organizationId: number | null;
  objectType: ObjectType;
  isNormalized: boolean;
  budgetUsd: number;
  cpcCode?: string | null;
  wantsGen: boolean;
  fiscalYear: number;
  proposedSupplierRuc?: string | null;
}

export async function getCurrentNormativeVersion() {
  const [current] = await db
    .select()
    .from(normativeVersions)
    .where(eq(normativeVersions.isCurrent, true))
    .orderBy(desc(normativeVersions.effectiveFrom))
    .limit(1);

  return current ?? null;
}

export async function evaluateGenEligibility(
  organizationId: number | null,
  cpcCode: string | null | undefined,
): Promise<GenEvaluationResult> {
  if (!organizationId) {
    return {
      applicable: false,
      allowed: false,
      organizationName: null,
      genEnabled: false,
      sercopResolution: null,
      reglamentoPublishedAt: null,
      reglamentoWithin30Days: null,
      cpcInWhitelist: false,
      allowedCpcsCount: 0,
      blockingReasons: [
        'El Giro Específico de Negocio (GEN) aplica únicamente a Empresas Públicas registradas en modalidad Entidad Multi-Área.',
      ],
    };
  }

  const [org] = await db
    .select()
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  if (!org || org.type !== 'ENTITY') {
    return {
      applicable: false,
      allowed: false,
      organizationName: org?.name ?? null,
      genEnabled: false,
      sercopResolution: null,
      reglamentoPublishedAt: null,
      reglamentoWithin30Days: null,
      cpcInWhitelist: false,
      allowedCpcsCount: 0,
      blockingReasons: [
        'La organización activa no corresponde a una Entidad Contratante habilitada para operar GEN.',
      ],
    };
  }

  const blockingReasons: string[] = [];
  if (!org.genEnabled) {
    blockingReasons.push(
      'El carril GEN está inactivo en el Onboarding Documental de esta entidad. Opera exclusivamente bajo Régimen Común.',
    );
  }
  if (!org.genSercopResolution) {
    blockingReasons.push(
      'Falta registrar el número de Resolución de autorización SERCOP para Giro Específico de Negocio.',
    );
  }
  if (!org.genReglamentoPublishedAt) {
    blockingReasons.push(
      'Falta acreditar la fecha de publicación del Reglamento Interno GEN en el Portal (término improrrogable de 30 días).',
    );
  }

  const normalizedCpc = cpcCode?.trim() || '';
  const cpcInWhitelist = normalizedCpc ? org.genAllowedCpcs.includes(normalizedCpc) : false;

  if (org.genAllowedCpcs.length === 0) {
    blockingReasons.push(
      'La lista blanca taxativa de CPC Nivel 9 aprobados por el SERCOP se encuentra vacía.',
    );
  } else if (normalizedCpc && !cpcInWhitelist) {
    blockingReasons.push(
      `El CPC ${normalizedCpc} NO consta en la lista blanca GEN de ${org.name}. Por tratarse de giro común, debe tramitarse obligatoriamente por Régimen Común.`,
    );
  }

  return {
    applicable: true,
    allowed:
      org.genEnabled &&
      Boolean(org.genSercopResolution) &&
      Boolean(org.genReglamentoPublishedAt) &&
      (!normalizedCpc || cpcInWhitelist) &&
      org.genAllowedCpcs.length > 0,
    organizationName: org.name,
    genEnabled: org.genEnabled,
    sercopResolution: org.genSercopResolution,
    reglamentoPublishedAt: org.genReglamentoPublishedAt
      ? org.genReglamentoPublishedAt.toISOString()
      : null,
    reglamentoWithin30Days: org.genReglamentoPublishedAt ? true : false,
    cpcInWhitelist,
    allowedCpcsCount: org.genAllowedCpcs.length,
    blockingReasons,
  };
}

export async function evaluateAnnualFragmentation(params: {
  userId: number;
  organizationId: number | null;
  fiscalYear: number;
  cpcCode?: string | null;
  proposedBudgetUsd: number;
}): Promise<FragmentationAssessment> {
  const cleanCpc = params.cpcCode?.trim() || null;
  const parentCode5 = cleanCpc && cleanCpc.length >= 5 ? cleanCpc.slice(0, 5) : null;

  if (!cleanCpc) {
    return {
      fiscalYear: params.fiscalYear,
      cpcCode: null,
      parentCode5: null,
      existingCpcCount: 0,
      existingCpcTotalUsd: 0,
      projectedCpcTotalUsd: params.proposedBudgetUsd,
      existingParent5Count: 0,
      existingParent5TotalUsd: 0,
      projectedParent5TotalUsd: params.proposedBudgetUsd,
      infimaThresholdUsd: INFIMA_FIXED_THRESHOLD_USD,
      riskLevel: 'NONE',
      summary: 'Ingresa un CPC Nivel 9 para cruzar el acumulado anual contra el tope de USD 10.000.',
      matchingProcesses: [],
    };
  }

  const scopeCondition = params.organizationId
    ? eq(processes.organizationId, params.organizationId)
    : eq(processes.ownerUserId, params.userId);

  const yearProcesses = await db
    .select({
      id: processes.id,
      code: processes.code,
      title: processes.title,
      cpcCode: processes.cpcCode,
      procedureType: processes.procedureType,
      budgetUsd: processes.budgetUsd,
      awardedSupplierRuc: processes.awardedSupplierRuc,
    })
    .from(processes)
    .where(and(scopeCondition, eq(processes.fiscalYear, params.fiscalYear)));

  const sameCpc = yearProcesses.filter((p) => p.cpcCode === cleanCpc);
  const sameParent5 = parentCode5
    ? yearProcesses.filter((p) => p.cpcCode.slice(0, 5) === parentCode5)
    : [];

  const existingCpcTotalUsd = sameCpc.reduce((acc, p) => acc + Number(p.budgetUsd), 0);
  const projectedCpcTotalUsd = existingCpcTotalUsd + params.proposedBudgetUsd;
  const existingParent5TotalUsd = sameParent5.reduce((acc, p) => acc + Number(p.budgetUsd), 0);
  const projectedParent5TotalUsd = existingParent5TotalUsd + params.proposedBudgetUsd;

  let riskLevel: FragmentationAssessment['riskLevel'] = 'NONE';
  let summary = `Acumulado anual proyectado en CPC ${cleanCpc}: USD ${projectedCpcTotalUsd.toFixed(2)} (dentro del margen sin alerta).`;

  if (
    params.proposedBudgetUsd <= INFIMA_FIXED_THRESHOLD_USD &&
    (projectedCpcTotalUsd > INFIMA_FIXED_THRESHOLD_USD ||
      projectedParent5TotalUsd > INFIMA_FIXED_THRESHOLD_USD)
  ) {
    riskLevel = 'BLOCKING_FRAGMENTATION';
    summary = `ALERTA DE FRACCIONAMIENTO: El acumulado anual en la familia CPC ${parentCode5} alcanzaría USD ${projectedParent5TotalUsd.toFixed(2)}, superando el tope anual de Ínfima Cuantía (USD 10.000 sin IVA). No procede dividir en varias ínfimas; debe consolidarse en procedimiento ordinario.`;
  } else if (
    params.proposedBudgetUsd <= INFIMA_FIXED_THRESHOLD_USD &&
    projectedParent5TotalUsd >= INFIMA_FIXED_THRESHOLD_USD * 0.75
  ) {
    riskLevel = 'WARNING';
    summary = `ATENCIÓN PREVENTIVA: El acumulado proyectado en familia CPC ${parentCode5} llega a USD ${projectedParent5TotalUsd.toFixed(2)} (${Math.round((projectedParent5TotalUsd / INFIMA_FIXED_THRESHOLD_USD) * 100)}% del tope anual de USD 10.000). Verifica si corresponde consolidar en PAC.`;
  }

  return {
    fiscalYear: params.fiscalYear,
    cpcCode: cleanCpc,
    parentCode5,
    existingCpcCount: sameCpc.length,
    existingCpcTotalUsd: Number(existingCpcTotalUsd.toFixed(2)),
    projectedCpcTotalUsd: Number(projectedCpcTotalUsd.toFixed(2)),
    existingParent5Count: sameParent5.length,
    existingParent5TotalUsd: Number(existingParent5TotalUsd.toFixed(2)),
    projectedParent5TotalUsd: Number(projectedParent5TotalUsd.toFixed(2)),
    infimaThresholdUsd: INFIMA_FIXED_THRESHOLD_USD,
    riskLevel,
    summary,
    matchingProcesses: sameParent5.map((p) => ({
      id: p.id,
      code: p.code,
      title: p.title,
      cpcCode: p.cpcCode,
      procedureType: p.procedureType,
      budgetUsd: Number(p.budgetUsd),
      awardedSupplierRuc: p.awardedSupplierRuc,
    })),
  };
}

export async function evaluateRecurrenceForSupplier(params: {
  userId: number;
  organizationId: number | null;
  proposedSupplierRuc?: string | null;
}): Promise<RecurrenceAssessment> {
  const cleanRuc = params.proposedSupplierRuc?.trim() || null;
  if (!cleanRuc) {
    return {
      checkedSupplierRuc: null,
      priorAwardCount: 0,
      projectedAwardCount: 0,
      hasRecurrenceAlert: false,
      summary: 'Ingresa opcionalmente un RUC de proveedor para evaluar recurrencia subjetiva (Glosario DE 193).',
      priorProcesses: [],
    };
  }

  const scopeCondition = params.organizationId
    ? eq(processes.organizationId, params.organizationId)
    : eq(processes.ownerUserId, params.userId);

  const priorRows = await db
    .select({
      id: processes.id,
      code: processes.code,
      title: processes.title,
      fiscalYear: processes.fiscalYear,
      budgetUsd: processes.budgetUsd,
      awardedSupplierName: processes.awardedSupplierName,
    })
    .from(processes)
    .where(and(scopeCondition, eq(processes.awardedSupplierRuc, cleanRuc)))
    .orderBy(desc(processes.createdAt));

  const priorAwardCount = priorRows.length;
  const projectedAwardCount = priorAwardCount + 1;
  const hasRecurrenceAlert = projectedAwardCount >= 2;

  return {
    checkedSupplierRuc: cleanRuc,
    priorAwardCount,
    projectedAwardCount,
    hasRecurrenceAlert,
    summary: hasRecurrenceAlert
      ? `ALERTA DE RECURRENCIA (DE 193): El RUC ${cleanRuc} ya registra ${priorAwardCount} adjudicación(es) previa(s) en este entorno. Con este nuevo proceso alcanzaría ${projectedAwardCount} procedimientos, activando revisión obligatoria de identidad subjetiva de servidores intervinientes.`
      : `Sin recurrencia previa detectada para el RUC ${cleanRuc} en este entorno.`,
    priorProcesses: priorRows.map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      fiscalYear: r.fiscalYear,
      budgetUsd: Number(r.budgetUsd),
      awardedSupplierName: r.awardedSupplierName,
    })),
  };
}

export async function runProcedureSimulation(input: SimulationInput) {
  const currentVersion = await getCurrentNormativeVersion();
  const cleanCpc = input.cpcCode?.trim() || null;

  const [cpcRecord] = cleanCpc
    ? await db.select().from(cpcCatalog).where(eq(cpcCatalog.code, cleanCpc)).limit(1)
    : [];

  const effectiveObjectType: ObjectType = cpcRecord?.isConsultoria
    ? 'CONSULTORIA'
    : input.objectType;
  const effectiveNormalized = cpcRecord ? cpcRecord.isNormalized : input.isNormalized;

  const [genEval, fragmentation, recurrence] = await Promise.all([
    evaluateGenEligibility(input.organizationId, cleanCpc),
    evaluateAnnualFragmentation({
      userId: input.userId,
      organizationId: input.organizationId,
      fiscalYear: input.fiscalYear,
      cpcCode: cleanCpc,
      proposedBudgetUsd: input.budgetUsd,
    }),
    evaluateRecurrenceForSupplier({
      userId: input.userId,
      organizationId: input.organizationId,
      proposedSupplierRuc: input.proposedSupplierRuc,
    }),
  ]);

  const complianceAlerts: Array<{
    severity: 'BLOCKING' | 'WARNING' | 'INFO';
    code: string;
    title: string;
    detail: string;
    citation: string;
  }> = [];

  // Determinar procedimiento ordinario base (> USD 10.000 o cuando falla Ínfima)
  const ordinaryFallback: RecommendedProcedure =
    effectiveObjectType === 'CONSULTORIA'
      ? 'CONCURSO_CONSULTORIA'
      : effectiveObjectType === 'OBRA' || !effectiveNormalized
        ? 'LICITACION'
        : 'SUBASTA_INVERSA';

  let recommendedProcedure: RecommendedProcedure = ordinaryFallback;
  let rationale = '';

  if (cpcRecord?.isCatalogoElectronico && !input.wantsGen) {
    recommendedProcedure = 'CATALOGO_ELECTRONICO';
    rationale = `El CPC Nivel 9 ${cpcRecord.code} consta en Catálogo Electrónico. La adquisición debe ejecutarse mediante orden de compra en Catálogo; para usar otro procedimiento se requiere desbloqueo motivado ante el SERCOP.`;
    complianceAlerts.push({
      severity: 'BLOCKING',
      code: 'CPC_IN_CATALOGO',
      title: 'CPC disponible en Catálogo Electrónico',
      detail: cpcRecord.requiresDesbloqueoFlow
        ? 'No puedes omitir el Catálogo Electrónico para tramitar Ínfima o Subasta Inversa sin agotar el flujo de desbloqueo.'
        : 'Prioriza la generación de orden de compra por Catálogo Electrónico.',
      citation: 'LOSNCP Art. 44-46 y RGLOSNCP (DE 193)',
    });
  } else if (input.wantsGen) {
    if (genEval.allowed) {
      recommendedProcedure = 'GIRO_ESPECIFICO_NEGOCIO';
      rationale = `El CPC ${cleanCpc || '(sin especificar)'} se encuentra habilitado en la lista blanca GEN de ${genEval.organizationName} bajo Resolución ${genEval.sercopResolution} y Reglamento Interno publicado.`;
    } else {
      recommendedProcedure =
        input.budgetUsd <= INFIMA_FIXED_THRESHOLD_USD &&
        fragmentation.riskLevel !== 'BLOCKING_FRAGMENTATION' &&
        !cpcRecord?.isCatalogoElectronico
          ? 'INFIMA_CUANTIA'
          : cpcRecord?.isCatalogoElectronico
            ? 'CATALOGO_ELECTRONICO'
            : ordinaryFallback;
      rationale = `El carril de Giro Específico de Negocio (GEN) quedó BLOQUEADO para esta operación. Se re-enruta obligatoriamente a Régimen Común (${PROCEDURE_LABELS[recommendedProcedure]}).`;
      complianceAlerts.push({
        severity: 'BLOCKING',
        code: 'GEN_BLOCKED',
        title: 'Carril GEN bloqueado — Redirigido a Régimen Común',
        detail: genEval.blockingReasons.join(' '),
        citation: 'LOSNCP Art. 2 num. 8 y RGLOSNCP (DE 193 / DE 461)',
      });
    }
  } else if (input.budgetUsd <= INFIMA_FIXED_THRESHOLD_USD) {
    if (fragmentation.riskLevel === 'BLOCKING_FRAGMENTATION') {
      recommendedProcedure = ordinaryFallback;
      rationale = `Aunque el monto individual (USD ${input.budgetUsd.toFixed(2)}) no supera USD 10.000, el acumulado anual en la familia CPC ${fragmentation.parentCode5} alcanza USD ${fragmentation.projectedParent5TotalUsd.toFixed(2)}. Para evitar glosa por fraccionamiento, debe escalarse a ${PROCEDURE_LABELS[ordinaryFallback]}.`;
    } else {
      recommendedProcedure = 'INFIMA_CUANTIA';
      rationale =
        effectiveObjectType === 'CONSULTORIA'
          ? `Con la reforma de octubre 2025, la Ínfima Cuantía tiene tope fijo de USD 10.000 sin IVA e incluye consultoría menor. El presupuesto ingresado (USD ${input.budgetUsd.toFixed(2)}) cumple el umbral y no presenta fraccionamiento.`
          : `El monto (USD ${input.budgetUsd.toFixed(2)} sin IVA) se ubica dentro del tope fijo de USD 10.000 de Ínfima Cuantía y el CPC no figura en Catálogo Electrónico.`;
    }
  } else {
    recommendedProcedure = ordinaryFallback;
    if (ordinaryFallback === 'CONCURSO_CONSULTORIA') {
      rationale = `Consultoría con presupuesto superior a USD 10.000 sin IVA: corresponde Concurso Público de Consultoría (Lista Corta y Contratación Directa fueron derogados en octubre 2025).`;
    } else if (ordinaryFallback === 'SUBASTA_INVERSA') {
      rationale = `Bien o servicio normalizado fuera de Catálogo Electrónico con cuantía superior a USD 10.000 sin IVA: corresponde Subasta Inversa Electrónica.`;
    } else {
      rationale = `${effectiveObjectType === 'OBRA' ? 'Obra' : 'Bien/servicio no normalizado'} con presupuesto superior a USD 10.000 sin IVA: corresponde Licitación (Menor Cuantía y Cotización fueron derogados en octubre 2025).`;
    }
  }

  if (cpcRecord?.isRestricted) {
    complianceAlerts.push({
      severity: 'WARNING',
      code: 'CPC_RESTRICTED',
      title: 'CPC restringido — Control reforzado SERCOP',
      detail: `El CPC ${cpcRecord.code} requiere verificación de autorización o condiciones especiales del SERCOP antes de publicar en el SOCE.`,
      citation: 'Normativa Secundaria SERCOP Vigente',
    });
  }

  if (fragmentation.riskLevel === 'BLOCKING_FRAGMENTATION') {
    complianceAlerts.push({
      severity: 'BLOCKING',
      code: 'ANTI_FRAGMENTATION_EXCEEDED',
      title: 'Riesgo crítico de fraccionamiento anual',
      detail: fragmentation.summary,
      citation: 'LOSNCP Art. 50 y Normas de Control Interno CGE',
    });
  } else if (fragmentation.riskLevel === 'WARNING') {
    complianceAlerts.push({
      severity: 'WARNING',
      code: 'ANTI_FRAGMENTATION_WARNING',
      title: 'Acumulado anual próximo al tope de Ínfima Cuantía',
      detail: fragmentation.summary,
      citation: 'LOSNCP Art. 50 (Ref. Oct 2025)',
    });
  }

  if (recurrence.hasRecurrenceAlert) {
    complianceAlerts.push({
      severity: 'WARNING',
      code: 'DE193_RECURRENCE',
      title: 'Alerta de Recurrencia Subjetiva (DE 193)',
      detail: recurrence.summary,
      citation: 'RGLOSNCP Glosario — Recurrencia (DE 193)',
    });
  }

  const requiresFinanceLegalVoiceNoVote = input.budgetUsd >= VOICE_NO_VOTE_THRESHOLD_USD;
  if (requiresFinanceLegalVoiceNoVote) {
    complianceAlerts.push({
      severity: 'INFO',
      code: 'COMMISSION_VOICE_NO_VOTE',
      title: 'Comisión Técnica con Financiero y Jurídico (voz sin voto)',
      detail:
        'Al igualar o superar USD 500.000, los delegados Financiero y Jurídico deben integrar obligatoriamente la Comisión Técnica con voz y sin voto.',
      citation: 'RGLOSNCP (Decreto Ejecutivo N.° 193)',
    });
  }

  const requiresSercop04Retention = input.budgetUsd >= SERCOP_04_RETENTION_THRESHOLD_USD;
  const sercop04RetentionUsd = requiresSercop04Retention
    ? Number((input.budgetUsd * SERCOP_04_RETENTION_RATE).toFixed(2))
    : 0;

  if (requiresSercop04Retention) {
    complianceAlerts.push({
      severity: 'WARNING',
      code: 'DE461_RETENTION_04',
      title: `Retención obligatoria 0,4% SERCOP (USD ${sercop04RetentionUsd.toLocaleString('es-EC', { minimumFractionDigits: 2 })})`,
      detail:
        'Todo contrato u orden de compra ≥ USD 1.000.000 obliga a retener el 0,4% del valor neto de cada planilla o factura sin impuestos a favor del SERCOP.',
      citation: 'Decreto Ejecutivo N.° 461 (RO 337, 30-jul-2026)',
    });
  }

  const preliminaryMarketConsultationRecommended =
    input.budgetUsd >= 100_000 || !effectiveNormalized || effectiveObjectType === 'OBRA';
  if (preliminaryMarketConsultationRecommended) {
    complianceAlerts.push({
      severity: 'INFO',
      code: 'DE461_MARKET_CONSULTATION',
      title: 'Consulta Preliminar al Mercado recomendada',
      detail:
        'Por cuantía o complejidad técnica, considera documentar una Consulta Preliminar al Mercado (Art. 62.1 DE 461) antes de aprobar los TDR definitivos.',
      citation: 'Decreto Ejecutivo N.° 461 Art. 62.1',
    });
  }

  // Obtener reglas literales aplicables desde PostgreSQL
  const rulesQuery = currentVersion
    ? await db
        .select()
        .from(normativeRules)
        .where(
          and(
            eq(normativeRules.normativeVersionId, currentVersion.id),
            or(
              eq(normativeRules.procedureType, recommendedProcedure),
              eq(normativeRules.ruleCode, 'PROCEDIMIENTOS-DEROGADOS-2025'),
              ...(requiresSercop04Retention
                ? [eq(normativeRules.ruleCode, 'DE461-RETENCION-04')]
                : []),
              ...(requiresFinanceLegalVoiceNoVote
                ? [eq(normativeRules.ruleCode, 'SOD-SEPARACION-NCI')]
                : []),
              ...(preliminaryMarketConsultationRecommended
                ? [eq(normativeRules.ruleCode, 'DE461-CONSULTA-PRELIMINAR-MERCADO')]
                : []),
              ...(recurrence.hasRecurrenceAlert
                ? [eq(normativeRules.ruleCode, 'DE193-RECURRENCIA-SUBJETIVA')]
                : []),
            ),
          ),
        )
    : [];

  return {
    normativeVersion: currentVersion
      ? { code: currentVersion.code, title: currentVersion.title }
      : null,
    recommendedProcedure,
    recommendedProcedureLabel: PROCEDURE_LABELS[recommendedProcedure],
    rationale,
    cpcInfo: cpcRecord ?? null,
    genEvaluation: genEval,
    fragmentation,
    recurrence,
    triggers: {
      requiresFinanceLegalVoiceNoVote,
      requiresSercop04Retention,
      sercop04RetentionUsd,
      preliminaryMarketConsultationRecommended,
    },
    complianceAlerts,
    applicableRules: rulesQuery,
  };
}

export async function buildAnnualRadarReport(params: {
  userId: number;
  organizationId: number | null;
  fiscalYear: number;
}) {
  const scopeCondition = params.organizationId
    ? eq(processes.organizationId, params.organizationId)
    : eq(processes.ownerUserId, params.userId);

  const rows = await db
    .select({
      id: processes.id,
      code: processes.code,
      title: processes.title,
      cpcCode: processes.cpcCode,
      procedureType: processes.procedureType,
      budgetUsd: processes.budgetUsd,
      fiscalYear: processes.fiscalYear,
      isGenProcess: processes.isGenProcess,
      awardedSupplierRuc: processes.awardedSupplierRuc,
      awardedSupplierName: processes.awardedSupplierName,
      ownerUserId: processes.ownerUserId,
      createdAt: processes.createdAt,
    })
    .from(processes)
    .where(and(scopeCondition, eq(processes.fiscalYear, params.fiscalYear)))
    .orderBy(desc(processes.createdAt));

  // Agrupación por familia CPC (5 dígitos) para detectar fraccionamiento de Ínfima Cuantía
  const familyMap = new Map<
    string,
    {
      parentCode5: string;
      cpcCodes: Set<string>;
      processCount: number;
      infimaCount: number;
      totalUsd: number;
      infimaTotalUsd: number;
      processes: Array<{
        id: number;
        code: string;
        title: string;
        cpcCode: string;
        procedureType: string;
        budgetUsd: number;
      }>;
    }
  >();

  for (const row of rows) {
    const parent5 = row.cpcCode.slice(0, 5);
    const amount = Number(row.budgetUsd);
    const existing = familyMap.get(parent5) ?? {
      parentCode5: parent5,
      cpcCodes: new Set<string>(),
      processCount: 0,
      infimaCount: 0,
      totalUsd: 0,
      infimaTotalUsd: 0,
      processes: [],
    };
    existing.cpcCodes.add(row.cpcCode);
    existing.processCount += 1;
    existing.totalUsd += amount;
    if (row.procedureType === 'INFIMA_CUANTIA') {
      existing.infimaCount += 1;
      existing.infimaTotalUsd += amount;
    }
    existing.processes.push({
      id: row.id,
      code: row.code,
      title: row.title,
      cpcCode: row.cpcCode,
      procedureType: row.procedureType,
      budgetUsd: amount,
    });
    familyMap.set(parent5, existing);
  }

  const cpcFamilies = Array.from(familyMap.values())
    .map((f) => {
      const pctOfInfimaCap = Number(((f.infimaTotalUsd / INFIMA_FIXED_THRESHOLD_USD) * 100).toFixed(1));
      const riskLevel: 'NONE' | 'WARNING' | 'BLOCKING_FRAGMENTATION' =
        f.infimaCount >= 2 && f.infimaTotalUsd > INFIMA_FIXED_THRESHOLD_USD
          ? 'BLOCKING_FRAGMENTATION'
          : f.infimaTotalUsd >= INFIMA_FIXED_THRESHOLD_USD * 0.75 || f.infimaCount >= 3
            ? 'WARNING'
            : 'NONE';
      return {
        parentCode5: f.parentCode5,
        cpcCodes: Array.from(f.cpcCodes),
        processCount: f.processCount,
        infimaCount: f.infimaCount,
        totalUsd: Number(f.totalUsd.toFixed(2)),
        infimaTotalUsd: Number(f.infimaTotalUsd.toFixed(2)),
        pctOfInfimaCap,
        riskLevel,
        processes: f.processes,
      };
    })
    .sort((a, b) => b.totalUsd - a.totalUsd);

  // Radar de Recurrencia (DE 193): identidad subjetiva servidor interviniente <-> RUC contratista >= 2
  const processIds = rows.map((r) => r.id);
  const participantRows =
    processIds.length > 0
      ? await db
          .select({
            processId: processParticipants.processId,
            userId: processParticipants.userId,
            fullName: users.fullName,
            email: users.email,
            areaCode: processParticipants.areaCode,
          })
          .from(processParticipants)
          .innerJoin(users, eq(processParticipants.userId, users.id))
          .where(inArray(processParticipants.processId, processIds))
      : [];

  const ownerIds = Array.from(
    new Set(rows.map((r) => r.ownerUserId).filter((id): id is number => id !== null)),
  );
  const ownerUsers =
    ownerIds.length > 0
      ? await db
          .select({ id: users.id, fullName: users.fullName, email: users.email })
          .from(users)
          .where(inArray(users.id, ownerIds))
      : [];
  const ownerMap = new Map(ownerUsers.map((u) => [u.id, u.fullName || u.email]));

  const participantsByProc = new Map<number, Array<{ userId: number; name: string }>>();
  for (const p of participantRows) {
    const arr = participantsByProc.get(p.processId) ?? [];
    arr.push({ userId: p.userId, name: p.fullName || p.email });
    participantsByProc.set(p.processId, arr);
  }

  const pairMap = new Map<
    string,
    {
      supplierRuc: string;
      supplierName: string;
      servantUserId: number;
      servantName: string;
      processCodes: Set<string>;
      totalAwardedUsd: number;
    }
  >();

  for (const row of rows) {
    if (!row.awardedSupplierRuc) continue;
    const actors = participantsByProc.get(row.id) ?? [];
    if (actors.length === 0 && row.ownerUserId) {
      actors.push({
        userId: row.ownerUserId,
        name: ownerMap.get(row.ownerUserId) || `Servidor #${row.ownerUserId}`,
      });
    }

    for (const actor of actors) {
      const key = `${row.awardedSupplierRuc}::${actor.userId}`;
      const existing = pairMap.get(key) ?? {
        supplierRuc: row.awardedSupplierRuc,
        supplierName: row.awardedSupplierName || 'Proveedor registrado',
        servantUserId: actor.userId,
        servantName: actor.name,
        processCodes: new Set<string>(),
        totalAwardedUsd: 0,
      };
      if (!existing.processCodes.has(row.code)) {
        existing.processCodes.add(row.code);
        existing.totalAwardedUsd += Number(row.budgetUsd);
      }
      pairMap.set(key, existing);
    }
  }

  const recurrencePairs = Array.from(pairMap.values())
    .map((p) => ({
      supplierRuc: p.supplierRuc,
      supplierName: p.supplierName,
      servantUserId: p.servantUserId,
      servantName: p.servantName,
      procedureCount: p.processCodes.size,
      processCodes: Array.from(p.processCodes),
      totalAwardedUsd: Number(p.totalAwardedUsd.toFixed(2)),
      isRecurrentAlert: p.processCodes.size >= 2,
    }))
    .sort((a, b) => b.procedureCount - a.procedureCount || b.totalAwardedUsd - a.totalAwardedUsd);

  return {
    fiscalYear: params.fiscalYear,
    totals: {
      processCount: rows.length,
      totalBudgetUsd: Number(rows.reduce((acc, r) => acc + Number(r.budgetUsd), 0).toFixed(2)),
      fragmentationAlerts: cpcFamilies.filter((f) => f.riskLevel !== 'NONE').length,
      recurrenceAlerts: recurrencePairs.filter((p) => p.isRecurrentAlert).length,
    },
    cpcFamilies,
    recurrencePairs,
    recentEntries: rows.slice(0, 20).map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      cpcCode: r.cpcCode,
      procedureType: r.procedureType,
      budgetUsd: Number(r.budgetUsd),
      isGenProcess: r.isGenProcess,
      awardedSupplierRuc: r.awardedSupplierRuc,
      awardedSupplierName: r.awardedSupplierName,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}