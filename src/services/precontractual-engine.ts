import crypto from 'node:crypto';
import type {
  ConvalidationErrorClass,
  ConvalidationStatus,
  PrecontractualBidStatus,
  PrecontractualRecommendation,
} from '../types/precontractual.ts';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Art. 72 RGLOSNCP: Las aclaraciones no pueden modificar el objeto de la contratación
 * ni el presupuesto referencial publicado en el pliego.
 */
export function detectObjectModificationRisk(answerText: string): {
  warning: boolean;
  matchedTerms: string[];
} {
  const normalized = answerText.toLowerCase();
  const riskPatterns: Array<{ label: string; regex: RegExp }> = [
    { label: 'cambio de objeto contractual', regex: /se\s+(cambia|modifica|reemplaza)\s+el\s+objeto/i },
    { label: 'modificación del presupuesto referencial', regex: /(incrementa|reduce|modifica|cambia)\s+el\s+presupuesto\s+referencial/i },
    { label: 'marca o modelo exclusivo', regex: /(marca\s+exclusiva|únicamente\s+marca|solo\s+se\s+aceptar[áa]\s+marca)/i },
    { label: 'eliminación de requisito obligatorio', regex: /se\s+elimina\s+el\s+requisito\s+m[ií]nimo/i },
  ];

  const matchedTerms = riskPatterns
    .filter((p) => p.regex.test(normalized))
    .map((p) => p.label);

  return {
    warning: matchedTerms.length > 0,
    matchedTerms,
  };
}

/**
 * Art. 79 RGLOSNCP: Clasificador determinista de errores de forma (convalidables)
 * frente a errores de fondo / insubsanables (no convalidables).
 */
export function classifyConvalidationDefect(defectText: string): {
  suggestedClass: ConvalidationErrorClass;
  rationale: string;
} {
  const text = defectText.toLowerCase();
  const substantivePatterns: Array<{ regex: RegExp; reason: string }> = [
    {
      regex: /(oferta\s+econ[oó]mica|valor\s+ofertado|precio\s+unitario|presupuesto\s+referencial)/i,
      reason:
        'Alterar o corregir el monto de la oferta económica constituye error de fondo no convalidable (Art. 79 RGLOSNCP).',
    },
    {
      regex: /(falsedad|adulterad|documento\s+falso|inhabilitado|contratista\s+incumplido|adjudicatario\s+fallido)/i,
      reason:
        'Inhabilidad legal o presunta falsedad documental es causal de rechazo directo (no convalidable).',
    },
    {
      regex: /(sin\s+firma\s+electr[oó]nica\s+en\s+la\s+oferta|falta\s+formulario\s+de\s+oferta|no\s+present[oó]\s+oferta)/i,
      reason:
        'La ausencia del formulario principal de oferta o su firma electrónica válida impide la convalidación.',
    },
    {
      regex: /(no\s+consta\s+el\s+cpc|sin\s+rup\s+habilitado|plazo\s+superior\s+al\s+pliego)/i,
      reason:
        'No estar habilitado en el RUP/CPC o exceder el plazo esencial del pliego no es subsanable.',
    },
  ];

  for (const rule of substantivePatterns) {
    if (rule.regex.test(text)) {
      return {
        suggestedClass: 'ERROR_FONDO_NO_CONVALIDABLE',
        rationale: rule.reason,
      };
    }
  }

  return {
    suggestedClass: 'ERROR_FORMA_CONVALIDABLE',
    rationale:
      'Error de forma susceptible de convalidación en término de 2 a 5 días hábiles sin modificar el contenido esencial ni el precio ofertado (Art. 79 RGLOSNCP).',
  };
}

/**
 * Suma días hábiles (lunes a viernes) conforme términos del SOCE / RGLOSNCP Art. 79.
 */
export function addEcuadorBusinessDays(startDate: Date, businessDays: number): Date {
  const days = Math.max(1, Math.min(15, Math.floor(businessDays)));
  const result = new Date(startDate.getTime());
  let added = 0;
  while (added < days) {
    result.setDate(result.getDate() + 1);
    const dayOfWeek = result.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      added += 1;
    }
  }
  return result;
}

export function computeEffectiveConvalidationStatus(
  storedStatus: ConvalidationStatus,
  dueAt: Date,
  now: Date = new Date(),
): { effectiveStatus: ConvalidationStatus; daysRemaining: number } {
  const daysRemaining = Math.ceil((dueAt.getTime() - now.getTime()) / MS_PER_DAY);
  if (storedStatus === 'REQUESTED' && dueAt.getTime() < now.getTime()) {
    return { effectiveStatus: 'EXPIRED', daysRemaining };
  }
  return { effectiveStatus: storedStatus, daysRemaining };
}

export interface EvaluateBidParams {
  processId: number;
  processBudgetUsd: number;
  supplierRuc: string;
  bidCode: string;
  economicOfferUsd: number;
  vaeDeclaredPct: number;
  meetsIntegrity: boolean;
  meetsTechnical: boolean;
  meetsExperience: boolean;
  meetsFinancial: boolean;
  meetsVaeThreshold: boolean;
  technicalScore: number; // 0..60
  economicScore: number; // 0..30
  vaeBonusScore: number; // 0..10
  hasOpenConvalidation: boolean;
  explicitDisqualificationReason?: string | null;
}

export interface EvaluatedBidResult {
  technicalScore: number;
  economicScore: number;
  vaeBonusScore: number;
  totalScore: number;
  status: PrecontractualBidStatus;
  disqualificationReason: string | null;
  integritySha256: string;
}

export function evaluatePrecontractualBid(params: EvaluateBidParams): EvaluatedBidResult {
  const failedChecks: string[] = [];

  if (params.economicOfferUsd > params.processBudgetUsd) {
    failedChecks.push(
      `Oferta económica (USD ${params.economicOfferUsd.toFixed(2)}) supera el presupuesto referencial (USD ${params.processBudgetUsd.toFixed(2)}).`,
    );
  }
  if (!params.meetsIntegrity) failedChecks.push('No cumple integridad de la oferta.');
  if (!params.meetsTechnical) failedChecks.push('No cumple especificaciones técnicas / TDR.');
  if (!params.meetsExperience) failedChecks.push('No acredita experiencia mínima requerida.');
  if (!params.meetsFinancial) failedChecks.push('No cumple índices financieros / patrimonio.');
  if (!params.meetsVaeThreshold) failedChecks.push('No alcanza umbral mínimo de VAE.');

  const tech = round2(Math.max(0, Math.min(60, params.technicalScore)));
  const econ = round2(Math.max(0, Math.min(30, params.economicScore)));
  const vae = round2(Math.max(0, Math.min(10, params.vaeBonusScore)));
  const totalScore = round2(Math.min(100, tech + econ + vae));

  let status: PrecontractualBidStatus = 'QUALIFIED';
  let disqualificationReason: string | null = null;

  if (failedChecks.length > 0) {
    status = 'DISQUALIFIED';
    disqualificationReason =
      params.explicitDisqualificationReason?.trim() || failedChecks.join(' ');
  } else if (params.hasOpenConvalidation) {
    status = 'IN_CONVALIDATION';
  }

  const integritySha256 = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        processId: params.processId,
        supplierRuc: params.supplierRuc,
        bidCode: params.bidCode,
        economicOfferUsd: params.economicOfferUsd.toFixed(2),
        vaeDeclaredPct: params.vaeDeclaredPct.toFixed(2),
        checks: {
          meetsIntegrity: params.meetsIntegrity,
          meetsTechnical: params.meetsTechnical,
          meetsExperience: params.meetsExperience,
          meetsFinancial: params.meetsFinancial,
          meetsVaeThreshold: params.meetsVaeThreshold,
        },
        scores: { tech, econ, vae, totalScore },
        status,
      }),
    )
    .digest('hex');

  return {
    technicalScore: tech,
    economicScore: econ,
    vaeBonusScore: vae,
    totalScore,
    status,
    disqualificationReason,
    integritySha256,
  };
}

export function computeQuestionSha256(params: {
  processId: number;
  questionNumber: number;
  category: string;
  questionText: string;
  answerText: string | null;
  status: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(params))
    .digest('hex');
}

export function computeConvalidationSha256(params: {
  processId: number;
  bidId: number;
  convalidationNumber: string;
  errorClass: ConvalidationErrorClass;
  defectDescription: string;
  requiredEvidence: string;
  dueAtIso: string;
  status: ConvalidationStatus;
  supplierResponseText: string | null;
  commissionDecisionNote: string | null;
}): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(params))
    .digest('hex');
}

export function computeQualificationActSha256(params: {
  processId: number;
  actNumber: string;
  commissionChairName: string;
  commissionMembers: string[];
  recommendation: PrecontractualRecommendation;
  recommendedSupplierRuc: string | null;
  recommendedAmountUsd: number | null;
  totalBidsReceived: number;
  totalBidsQualified: number;
  legalMotivation: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        ...params,
        recommendedAmountUsd:
          params.recommendedAmountUsd !== null ? params.recommendedAmountUsd.toFixed(2) : null,
      }),
    )
    .digest('hex');
}