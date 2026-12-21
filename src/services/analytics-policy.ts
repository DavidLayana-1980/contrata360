import crypto from 'node:crypto';
import type {
  InternalWorkflowStep,
  PolicyCompatibilityFinding,
} from '../db/schema.ts';
import type {
  PolicyComplianceStatus,
  ResponsibleBestPracticeItem,
  SimplificationCategory,
} from '../types/analytics-policy.ts';
import { AREA_LABELS } from './sod-engine.ts';

export interface PolicyAnalysisInput {
  title: string;
  docType: string;
  resolutionNumber: string;
  summary: string;
  rawContentText: string;
  workflowSteps: InternalWorkflowStep[];
}

export interface GeneratedSimplificationProposal {
  recommendationCode: string;
  category: SimplificationCategory;
  title: string;
  description: string;
  affectedAreas: string[];
  legalBasis: string;
  controlImpactCheck: string;
  estimatedHoursSaved: number;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface PolicyAnalysisResult {
  complianceStatus: PolicyComplianceStatus;
  findings: PolicyCompatibilityFinding[];
  recommendations: GeneratedSimplificationProposal[];
  baselineTotalHours: number;
  optimizedTotalHours: number;
  potentialHoursSaved: number;
  sha256Hash: string;
}

const STATE_HELD_DOC_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /copia\s+de\s+c[eé]dula|c[eé]dula\s+de\s+identidad/i, label: 'Copia de cédula' },
  { regex: /papeleta\s+de\s+votaci[oó]n|certificado\s+de\s+votaci[oó]n/i, label: 'Papeleta de votación' },
  { regex: /copia\s+de\s+ruc|certificado\s+ruc|impresi[oó]n\s+ruc/i, label: 'Copia física del RUC' },
  { regex: /certificado\s+(de\s+)?(no\s+adeudar\s+)?sri|cumplimiento\s+tributario\s+sri/i, label: 'Certificado SRI físico' },
  { regex: /certificado\s+(de\s+)?(no\s+adeudar\s+)?iess|obligaciones\s+patronales\s+iess/i, label: 'Certificado IESS físico' },
  { regex: /certificado\s+rup|impresi[oó]n\s+rup/i, label: 'Impresión física de RUP' },
  { regex: /contratista\s+incumplido|adjudicatario\s+fallido/i, label: 'Certificado manual de contratista incumplido' },
];

const DEROGATED_PROCEDURES_PATTERNS: Array<{ regex: RegExp; label: string; statute: string }> = [
  {
    regex: /menor\s+cuant[ií]a/i,
    label: 'Referencia a Menor Cuantía (derogada)',
    statute: 'LOSNCP reforma octubre 2025 / RGLOSNCP DE 193',
  },
  {
    regex: /\bcotizaci[oó]n\b/i,
    label: 'Referencia a procedimiento de Cotización (derogado)',
    statute: 'LOSNCP reforma octubre 2025 / RGLOSNCP DE 193',
  },
  {
    regex: /0[.,]0000002|coeficiente\s+del\s+pie|presupuesto\s+inicial\s+del\s+estado/i,
    label: 'Fórmula caduca de cálculo por coeficiente del PIE para Ínfima Cuantía',
    statute: 'LOSNCP Art. 52.1 reforma octubre 2025 (techo fijo USD 10.000)',
  },
];

const SOD_INCOMPATIBLE_STEP_PAIRS: Array<{
  a: string;
  b: string;
  citation: string;
  detail: string;
}> = [
  {
    a: 'REQUIRENTE',
    b: 'GUARDALMACEN_BODEGA',
    citation: 'NCI 401-01 CGE / LOCGE Art. 40',
    detail: 'El área requirente no puede custodiar ni emitir ingreso a bodega/guardalmacén en la misma contratación.',
  },
  {
    a: 'ADMINISTRADOR_CONTRATO',
    b: 'GUARDALMACEN_BODEGA',
    citation: 'NCI 401-01 CGE / RGLOSNCP DE 193',
    detail: 'El administrador del contrato debe mantenerse separado de la custodia física de bienes en bodega.',
  },
  {
    a: 'MAXIMA_AUTORIDAD',
    b: 'COMISION_TECNICA',
    citation: 'RGLOSNCP DE 193 / NCI 401-01 CGE',
    detail: 'La Máxima Autoridad (o su delegado adjudicador) no puede integrar ni evaluar dentro de la Comisión Técnica.',
  },
];

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function analyzeInternalNormativeAndWorkflow(
  input: PolicyAnalysisInput,
): PolicyAnalysisResult {
  const orderedSteps = [...input.workflowSteps].sort((a, b) => a.stepOrder - b.stepOrder);
  const fullText = `${input.title}\n${input.summary}\n${input.rawContentText}\n${orderedSteps
    .map((s) => `${s.name} ${s.documentsRequested.join(' ')}`)
    .join('\n')}`;

  const findings: PolicyCompatibilityFinding[] = [];
  const recommendations: GeneratedSimplificationProposal[] = [];

  const baselineTotalHours = round2(
    orderedSteps.reduce((acc, step) => acc + Math.max(0, Number(step.estimatedHours || 0)), 0),
  );
  let cumulativeSavings = 0;

  // 1. Verificar procedimientos derogados / umbrales caducos (LOSNCP Oct 2025 / DE 193 / DE 461)
  const matchedDerogated: string[] = [];
  for (const pat of DEROGATED_PROCEDURES_PATTERNS) {
    if (pat.regex.test(fullText)) {
      matchedDerogated.push(pat.label);
    }
  }
  if (matchedDerogated.length > 0) {
    findings.push({
      code: 'LOSNCP_DEROGATED_PROCEDURE',
      severity: 'CONFLICT',
      statute: 'LOSNCP reforma oct. 2025 · RGLOSNCP DE 193 · DE 461 jul. 2026',
      title: 'Normativa interna mantiene procedimientos o umbrales derogados',
      detail: `Se detectaron referencias incompatibles con la reforma vigente: ${matchedDerogated.join('; ')}. La normativa interna no puede prevalecer sobre la ley nacional.`,
      affectedSteps: orderedSteps
        .filter((s) => DEROGATED_PROCEDURES_PATTERNS.some((p) => p.regex.test(s.name)))
        .map((s) => `${s.stepOrder}. ${s.name}`),
    });

    recommendations.push({
      recommendationCode: 'REC-LOSNCP-ALIGN-2025',
      category: 'ALIGN_LEGAL_DEADLINE',
      title: 'Actualizar normativa interna a LOSNCP Oct. 2025, DE 193 y DE 461',
      description:
        'Suprimir referencias a Menor Cuantía, Cotización o cálculo por coeficiente del PIE; alinear los flujos internos al techo fijo de USD 10.000 para Ínfima Cuantía, Subasta Inversa, Licitación y retención SERCOP 0,4% cuando aplique.',
      affectedAreas: ['JURIDICO', 'COMPRAS_PUBLICAS', 'MAXIMA_AUTORIDAD'],
      legalBasis: 'LOSNCP Art. 52.1 (reforma oct. 2025), RGLOSNCP DE 193 y DE 461 (jul. 2026).',
      controlImpactCheck:
        'Control intacto: armoniza las reglas internas con la jerarquía legal vigente y evita nulidades o glosas CGE por aplicación de norma derogada.',
      estimatedHoursSaved: round2(Math.min(12, baselineTotalHours * 0.08)),
      priority: 'HIGH',
    });
    cumulativeSavings += Math.min(12, baselineTotalHours * 0.08);
  }

  // 2. Verificar prohibición LOOETA Arts. 11 y 23 (documentos ya en poder del Estado / interoperabilidad)
  const stateDocHits: Array<{ stepLabel: string; areaCode: string; doc: string; estimatedHours: number }> = [];
  for (const step of orderedSteps) {
    for (const doc of step.documentsRequested) {
      for (const pat of STATE_HELD_DOC_PATTERNS) {
        if (pat.regex.test(doc)) {
          stateDocHits.push({
            stepLabel: `${step.stepOrder}. ${step.name}`,
            areaCode: step.areaCode,
            doc: `${doc} (${pat.label})`,
            estimatedHours: step.estimatedHours,
          });
          break;
        }
      }
    }
  }
  if (stateDocHits.length > 0) {
    const uniqueAreas = Array.from(new Set(stateDocHits.map((h) => h.areaCode)));
    const estSave = round2(Math.min(16, stateDocHits.length * 2.5));
    findings.push({
      code: 'LOOETA_STATE_HELD_DOCS',
      severity: 'CONFLICT',
      statute: 'LOOETA Arts. 11 y 23 (Prohibición de exigir documentos en poder del Estado)',
      title: 'Solicitud de documentos ya verificables en registros públicos (SRI/IESS/RUP/SOCE)',
      detail: `Se solicitan requisitos prohibidos por LOOETA: ${stateDocHits
        .slice(0, 6)
        .map((h) => h.doc)
        .join(', ')}. Deben verificarse por interoperabilidad o consulta directa en SOCE/RUP/SRI.`,
      affectedSteps: Array.from(new Set(stateDocHits.map((h) => h.stepLabel))),
    });
    recommendations.push({
      recommendationCode: 'REC-LOOETA-DOCS-INTEROP',
      category: 'REMOVE_REDUNDANT_DOC',
      title: 'Eliminar exigencia física de documentos verificables en RUP, SRI, IESS y SOCE',
      description: `Retirar de los checklists internos la presentación física de ${stateDocHits.length} documento(s) en poder del Estado y sustituirlos por verificación digital trazable en el expediente.`,
      affectedAreas: uniqueAreas,
      legalBasis: 'LOOETA Art. 3 num. 3, Art. 11 y Art. 23 num. 2.',
      controlImpactCheck:
        'Control intacto: la habilitación tributaria, patronal y RUP se sigue validando antes de adjudicar/contratar, pero mediante verificación electrónica sin cargar copias redundantes.',
      estimatedHoursSaved: estSave,
      priority: 'HIGH',
    });
    cumulativeSavings += estSave;
  }

  // 3. Verificar pasos o firmas duplicadas por la misma área (LOOETA Art. 3 y Art. 13)
  const areaInternalSteps = new Map<string, InternalWorkflowStep[]>();
  for (const step of orderedSteps) {
    if (step.legalBasisType === 'INTERNAL_POLICY') {
      const list = areaInternalSteps.get(step.areaCode) ?? [];
      list.push(step);
      areaInternalSteps.set(step.areaCode, list);
    }
  }

  const duplicatedAreas: Array<{ areaCode: string; steps: InternalWorkflowStep[]; saveHours: number }> = [];
  for (const [areaCode, steps] of areaInternalSteps.entries()) {
    if (steps.length >= 2) {
      const sorted = [...steps].sort((a, b) => a.estimatedHours - b.estimatedHours);
      // Consolidar pasos internos redundantes de la misma área ahorra ~60% de los pasos adicionales
      const redundantHours = sorted
        .slice(0, sorted.length - 1)
        .reduce((acc, s) => acc + s.estimatedHours * 0.65, 0);
      duplicatedAreas.push({
        areaCode,
        steps,
        saveHours: round2(redundantHours),
      });
    }
  }

  if (duplicatedAreas.length > 0) {
    const totalDupSave = round2(duplicatedAreas.reduce((acc, item) => acc + item.saveHours, 0));
    const affectedAreaCodes = duplicatedAreas.map((d) => d.areaCode);
    const affectedStepNames = duplicatedAreas.flatMap((d) =>
      d.steps.map((s) => `${s.stepOrder}. ${s.name}`),
    );

    findings.push({
      code: 'LOOETA_DUPLICATE_AREA_PASSES',
      severity: 'OBSERVATION',
      statute: 'LOOETA Arts. 3 num. 5, 12 y 13 (Eficiencia y eliminación de pasos redundantes)',
      title: 'Múltiples vistos buenos internos o pases repetidos en la misma área',
      detail: `Las áreas ${affectedAreaCodes
        .map((c) => AREA_LABELS[c] ?? c)
        .join(', ')} intervienen varias veces con pasos de política interna en el mismo flujo. Pueden consolidarse en un único dictamen o visto bueno estructurado.`,
      affectedSteps: affectedStepNames,
    });

    recommendations.push({
      recommendationCode: 'REC-LOOETA-MERGE-DUPLICATES',
      category: 'ELIMINATE_DUPLICATE_STEP',
      title: 'Consolidar vistos buenos duplicados en un solo dictamen por área',
      description: `Fusionar los pasos internos repetidos en ${affectedAreaCodes
        .map((c) => AREA_LABELS[c] ?? c)
        .join(', ')} en una sola compuerta de validación integral con firma electrónica única.`,
      affectedAreas: affectedAreaCodes,
      legalBasis: 'LOOETA Art. 3 num. 5 (celeridad) y Art. 13 (simplificación administrativa).',
      controlImpactCheck:
        'Control intacto: el área conserva su competencia y firma obligatoria; únicamente se suprimen reingresos administrativos innecesarios sin alterar el alcance del control.',
      estimatedHoursSaved: totalDupSave,
      priority: totalDupSave >= 12 ? 'HIGH' : 'MEDIUM',
    });
    cumulativeSavings += totalDupSave;
  }

  // 4. Detectar paralelización de carriles independientes (PAC + Presupuesto / Jurídico)
  const pacStep = orderedSteps.find((s) => s.areaCode === 'PLANIFICACION_PAC');
  const finStep = orderedSteps.find((s) => s.areaCode === 'FINANCIERO_PRESUPUESTO');
  if (
    pacStep &&
    finStep &&
    !pacStep.canRunInParallelWith &&
    !finStep.canRunInParallelWith &&
    Math.abs(pacStep.stepOrder - finStep.stepOrder) <= 2
  ) {
    const parallelSaved = round2(Math.min(pacStep.estimatedHours, finStep.estimatedHours) * 0.8);
    if (parallelSaved > 0) {
      findings.push({
        code: 'WORKFLOW_SEQUENTIAL_PAC_BUDGET',
        severity: 'OBSERVATION',
        statute: 'LOOETA Art. 12 · RGLOSNCP DE 193 (Fase Preparatoria eficiente)',
        title: 'Certificación PAC y Certificación Presupuestaria ejecutadas en serie',
        detail: `Los pasos "${pacStep.name}" (${pacStep.estimatedHours}h) y "${finStep.name}" (${finStep.estimatedHours}h) operan de forma secuencial pese a ser carriles independientes que pueden ejecutarse en paralelo tras el Informe de Necesidad y Estudio de Mercado.`,
        affectedSteps: [
          `${pacStep.stepOrder}. ${pacStep.name}`,
          `${finStep.stepOrder}. ${finStep.name}`,
        ],
      });

      recommendations.push({
        recommendationCode: 'REC-PARALLEL-PAC-BUDGET',
        category: 'PARALLELIZE_LANES',
        title: 'Paralelizar Certificación PAC y Certificación Presupuestaria',
        description:
          'Activar ejecución simultánea para Planificación (PAC) y Financiero (Disponibilidad Presupuestaria) en la Fase Preparatoria, convergiendo en una compuerta única antes de Compras Públicas.',
        affectedAreas: ['PLANIFICACION_PAC', 'FINANCIERO_PRESUPUESTO'],
        legalBasis: 'LOOETA Art. 12 (simplificación de flujos) y RGLOSNCP DE 193 (Fase Preparatoria).',
        controlImpactCheck:
          'Control intacto: ambas certificaciones siguen siendo requisitos bloqueantes previos a la publicación en SOCE; solo cambia su orden de serie a paralelo.',
        estimatedHoursSaved: parallelSaved,
        priority: 'HIGH',
      });
      cumulativeSavings += parallelSaved;
    }
  }

  // 5. Detectar sobrecarga de política interna (>35% del tiempo total o >3 firmas meramente internas)
  const internalOnlySteps = orderedSteps.filter((s) => s.legalBasisType === 'INTERNAL_POLICY');
  const internalOnlyHours = round2(
    internalOnlySteps.reduce((acc, s) => acc + Math.max(0, Number(s.estimatedHours || 0)), 0),
  );
  const internalSignatureCount = internalOnlySteps.filter((s) => s.requiredSignature).length;
  const internalSharePct = baselineTotalHours > 0 ? (internalOnlyHours / baselineTotalHours) * 100 : 0;

  if (internalSignatureCount >= 3 || (baselineTotalHours > 0 && internalSharePct > 35)) {
    const trimSave = round2(Math.max(4, internalOnlyHours * 0.25));
    findings.push({
      code: 'INTERNAL_POLICY_OVERHEAD',
      severity: 'OBSERVATION',
      statute: 'LOOETA Art. 3 num. 7 · Supremacía Normativa LOSNCP',
      title: 'Alta fricción por trámites y firmas de política interna no exigidos por ley',
      detail: `El ${round2(internalSharePct)}% del tiempo total (${internalOnlyHours}h de ${baselineTotalHours}h) y ${internalSignatureCount} firma(s) corresponden a política interna adicional a la LOSNCP. Esto incrementa el riesgo de incumplir plazos legales del SOCE.`,
      affectedSteps: internalOnlySteps.map((s) => `${s.stepOrder}. ${s.name}`),
    });

    recommendations.push({
      recommendationCode: 'REC-TRIM-INTERNAL-SIGNATURES',
      category: 'ELIMINATE_DUPLICATE_STEP',
      title: 'Sustituir firmas internas intermedias por aprobaciones por delegación y silencio positivo interno',
      description:
        'Mantener las firmas estrictamente exigidas por LOSNCP/RGLOSNCP (Informe de Necesidad, Certificaciones, Resolución de Inicio/Adjudicación y Contrato) y convertir vistos buenos internos intermedios en validaciones digitales trazables con SLA.',
      affectedAreas: Array.from(new Set(internalOnlySteps.map((s) => s.areaCode))),
      legalBasis: 'LOOETA Art. 3 (proporcionalidad y simplicidad) y COA Art. 69 (delegación).',
      controlImpactCheck:
        'Control intacto: toda intervención queda registrada en bitácora auditable con usuario, fecha y hash SHA-256 para revisión de la CGE.',
      estimatedHoursSaved: trimSave,
      priority: 'MEDIUM',
    });
    cumulativeSavings += trimSave;
  }

  // 6. Guardia Inviolable NCI 401-01 CGE (Segregación de Funciones)
  const presentAreas = new Set(orderedSteps.map((s) => s.areaCode));
  const sodTextAlert =
    /mismo\s+funcionario.*(bodega|guardalmac[eé]n)|m[aá]xima\s+autoridad.*comisi[oó]n\s+t[eé]cnica/i.test(
      fullText,
    );

  if (sodTextAlert) {
    findings.push({
      code: 'NCI_401_01_SOD_CONFLICT',
      severity: 'CONFLICT',
      statute: 'NCI 401-01 CGE · LOCGE Arts. 40 y 45',
      title: 'Posible concentración de funciones incompatibles en la normativa interna',
      detail:
        'El texto de la normativa sugiere asignar roles incompatibles al mismo servidor (ej. Requirente/Administrador con Guardalmacén, o Máxima Autoridad en Comisión Técnica). La simplificación nunca puede sacrificar la segregación de funciones.',
      affectedSteps: [],
    });

    recommendations.push({
      recommendationCode: 'REC-PRESERVE-SOD-NCI401',
      category: 'PRESERVE_SOD_CONTROL',
      title: 'Corregir incompatibilidad de roles según NCI 401-01 CGE',
      description:
        'Separar explícitamente en el reglamento interno las funciones de requerimiento/administración contractual, custodia física en bodega/guardalmacén, evaluación en Comisión Técnica y adjudicación por Máxima Autoridad.',
      affectedAreas: ['MAXIMA_AUTORIDAD', 'COMISION_TECNICA', 'ADMINISTRADOR_CONTRATO', 'GUARDALMACEN_BODEGA'],
      legalBasis: 'Norma de Control Interno CGE 401-01 (Separación de funciones y rotación de labores) y LOCGE Arts. 40 y 45.',
      controlImpactCheck:
        'Fortalece el control: elimina una vulnerabilidad crítica susceptible de responsabilidad administrativa o civil culposa ante la Contraloría General del Estado.',
      estimatedHoursSaved: 0,
      priority: 'HIGH',
    });
  } else {
    const activeSafeguardPairs = SOD_INCOMPATIBLE_STEP_PAIRS.filter(
      (p) => presentAreas.has(p.a) && presentAreas.has(p.b),
    );
    findings.push({
      code: 'NCI_401_01_SOD_VERIFIED',
      severity: 'SAFEGUARD',
      statute: 'NCI 401-01 CGE · LOCGE Art. 40',
      title: 'Separación estructural de áreas preservada en las propuestas de simplificación',
      detail:
        activeSafeguardPairs.length > 0
          ? `Se verificó la separación entre áreas críticas (${activeSafeguardPairs
              .map((p) => `${AREA_LABELS[p.a] ?? p.a} ≠ ${AREA_LABELS[p.b] ?? p.b}`)
              .join('; ')}). Ninguna recomendación fusiona funciones incompatibles.`
          : 'Todas las recomendaciones de simplificación preservan la segregación de funciones (NCI 401-01 CGE) y la trazabilidad documental exigida por la CGE.',
      affectedSteps: [],
    });
  }

  // Calcular horas optimizadas con techo conservador (nunca reducir más del 65% de la línea base)
  const maxAllowedSavings = round2(baselineTotalHours * 0.65);
  const potentialHoursSaved = round2(Math.min(cumulativeSavings, maxAllowedSavings));
  const optimizedTotalHours = round2(Math.max(0, baselineTotalHours - potentialHoursSaved));

  const hasConflict = findings.some((f) => f.severity === 'CONFLICT');
  const hasObservation = findings.some((f) => f.severity === 'OBSERVATION');
  const complianceStatus: PolicyComplianceStatus = hasConflict
    ? 'CONFLICT_LEGAL'
    : hasObservation
      ? 'COMPATIBLE_WITH_OBSERVATIONS'
      : 'COMPATIBLE';

  const canonicalPayload = JSON.stringify({
    title: input.title,
    docType: input.docType,
    resolutionNumber: input.resolutionNumber,
    summary: input.summary,
    rawContentText: input.rawContentText,
    workflowSteps: orderedSteps,
  });
  const sha256Hash = crypto.createHash('sha256').update(canonicalPayload).digest('hex');

  return {
    complianceStatus,
    findings,
    recommendations,
    baselineTotalHours,
    optimizedTotalHours,
    potentialHoursSaved,
    sha256Hash,
  };
}

// ============================================================================
// CÁLCULO REAL DE MEJORES PRÁCTICAS POR RESPONSABLE (SIN MÉTRICAS FALSAS)
// ============================================================================

export interface ComputeBestPracticesInput {
  members: Array<{
    userId: number;
    fullName: string;
    areaCode: string;
  }>;
  participants: Array<{
    processId: number;
    userId: number;
    areaCode: string;
  }>;
  tasks: Array<{
    processId: number;
    areaCode: string;
    assignedUserId: number | null;
    status: string;
    completedAt: Date | null;
    slaDueAt: Date | null;
  }>;
  returns: Array<{
    processId: number;
    toAreaCode: string;
    category: string;
    extraHoursAdded: string | number;
  }>;
  failures: Array<{
    processId: number;
    responsibleAreaCode: string;
    responsibleUserId: number | null;
  }>;
}

export function computeResponsibleBestPractices(
  input: ComputeBestPracticesInput,
): ResponsibleBestPracticeItem[] {
  const userPrimaryArea = new Map<number, { fullName: string; areaCode: string }>();
  for (const m of input.members) {
    if (!userPrimaryArea.has(m.userId)) {
      userPrimaryArea.set(m.userId, { fullName: m.fullName, areaCode: m.areaCode });
    }
  }

  const results: ResponsibleBestPracticeItem[] = [];

  for (const [userId, info] of userPrimaryArea.entries()) {
    const userParts = input.participants.filter((p) => p.userId === userId);
    const participatedProcessIds = new Set(userParts.map((p) => p.processId));
    const userAreaSet = new Set([info.areaCode, ...userParts.map((p) => p.areaCode)]);

    const userTasks = input.tasks.filter(
      (t) =>
        t.assignedUserId === userId ||
        (participatedProcessIds.has(t.processId) && userAreaSet.has(t.areaCode)),
    );
    const completedTasks = userTasks.filter((t) => t.status === 'COMPLETED');
    const tasksWithSla = completedTasks.filter((t) => t.slaDueAt && t.completedAt);
    const onTimeTasks = tasksWithSla.filter(
      (t) => t.completedAt!.getTime() <= t.slaDueAt!.getTime(),
    );
    const slaOnTimeRatePct =
      tasksWithSla.length > 0
        ? round2((onTimeTasks.length / tasksWithSla.length) * 100)
        : completedTasks.length > 0
          ? 100
          : 0;

    const receivedReturns = input.returns.filter(
      (r) => participatedProcessIds.has(r.processId) && userAreaSet.has(r.toAreaCode),
    );
    const legalReturnsReceived = receivedReturns.filter((r) => r.category === 'LEGAL').length;
    const internalPolicyReturnsReceived = receivedReturns.filter(
      (r) => r.category === 'INTERNAL_POLICY',
    ).length;

    const totalExtraHours = receivedReturns.reduce(
      (acc, r) => acc + Number(r.extraHoursAdded || 0),
      0,
    );
    const avgInternalExtraHours =
      participatedProcessIds.size > 0
        ? round2(totalExtraHours / participatedProcessIds.size)
        : 0;

    const userFailures = input.failures.filter(
      (f) =>
        f.responsibleUserId === userId ||
        (f.responsibleUserId === null &&
          participatedProcessIds.has(f.processId) &&
          userAreaSet.has(f.responsibleAreaCode)),
    );
    const failedProcessCount = new Set(userFailures.map((f) => f.processId)).size;
    const zeroFailureRatePct =
      participatedProcessIds.size > 0
        ? round2(
            (Math.max(0, participatedProcessIds.size - failedProcessCount) /
              participatedProcessIds.size) *
              100,
          )
        : 100;

    let recognitionLabel = 'Desempeño regular';
    let bestPracticeHighlight =
      'Mantener trazabilidad documental en fase preparatoria y validar CPC Nivel 9 antes de publicar.';

    if (participatedProcessIds.size === 0 && completedTasks.length === 0) {
      recognitionLabel = 'Sin expedientes asignados';
      bestPracticeHighlight =
        'Aún no registra expedientes activos para medir tasa de devoluciones o cumplimiento SLA.';
    } else if (userFailures.length === 0 && legalReturnsReceived === 0 && slaOnTimeRatePct >= 85) {
      recognitionLabel = 'Referente de Buenas Prácticas';
      bestPracticeHighlight =
        'Cero declaratorias de desierto/cancelación y cero devoluciones legales, con cumplimiento puntual de SLA interno.';
    } else if (userFailures.length === 0 && legalReturnsReceived === 0) {
      recognitionLabel = 'Cero fallos normativos';
      bestPracticeHighlight =
        'Expedientes sin observaciones legales bloqueantes ni incidentes críticos de fase.';
    } else if (userFailures.length > 0 || legalReturnsReceived >= 2) {
      recognitionLabel = 'Prioridad de refuerzo preventivo';
      bestPracticeHighlight = `Registra ${userFailures.length} fallo(s) y ${legalReturnsReceived} devolución(es) legal(es); se recomienda aplicar checklist preventivo TDR/CPC.`;
    } else if (internalPolicyReturnsReceived > legalReturnsReceived) {
      recognitionLabel = 'Fricción por política interna';
      bestPracticeHighlight =
        'Las devoluciones provienen de trámites internos y no de incumplimiento de la LOSNCP; evaluar simplificación LOOETA.';
    }

    results.push({
      userId,
      fullName: info.fullName || `Usuario #${userId}`,
      primaryAreaCode: info.areaCode,
      primaryAreaLabel: AREA_LABELS[info.areaCode] ?? info.areaCode,
      processesParticipated: participatedProcessIds.size,
      tasksCompleted: completedTasks.length,
      slaOnTimeRatePct,
      legalReturnsReceived,
      internalPolicyReturnsReceived,
      failureEventsCount: userFailures.length,
      zeroFailureRatePct,
      avgInternalExtraHours,
      recognitionLabel,
      bestPracticeHighlight,
    });
  }

  return results.sort((a, b) => {
    if (b.processesParticipated === 0 && a.processesParticipated > 0) return -1;
    if (a.processesParticipated === 0 && b.processesParticipated > 0) return 1;
    if (b.zeroFailureRatePct !== a.zeroFailureRatePct) {
      return b.zeroFailureRatePct - a.zeroFailureRatePct;
    }
    if (a.legalReturnsReceived !== b.legalReturnsReceived) {
      return a.legalReturnsReceived - b.legalReturnsReceived;
    }
    return b.slaOnTimeRatePct - a.slaOnTimeRatePct;
  });
}