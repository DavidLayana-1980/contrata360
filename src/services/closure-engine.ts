import crypto from 'node:crypto';
import type { FoliatedDossierItem } from '../db/schema.ts';
import { addEcuadorBusinessDays } from './precontractual-engine.ts';
import type {
  ContractModificationStatus,
  ContractModificationType,
  ContractTerminationType,
  DossierIntegrityStatus,
} from '../types/closure.ts';

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
const MS_PER_DAY = 1000 * 60 * 60 * 24;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface ModificationLegalRule {
  legalCapPct: number;
  legalCitation: string;
  allowsMonetaryIncrease: boolean;
}

export const MODIFICATION_LEGAL_RULES: Record<ContractModificationType, ModificationLegalRule> = {
  CONTRATO_COMPLEMENTARIO: {
    legalCapPct: 8,
    legalCitation: 'LOSNCP Arts. 85–87 (Contrato complementario hasta el 8% del valor original del contrato)',
    allowsMonetaryIncrease: true,
  },
  DIFERENCIA_CANTIDADES: {
    legalCapPct: 5,
    legalCitation: 'LOSNCP Art. 88 (Diferencia en cantidades de obra hasta el 5% del contrato principal)',
    allowsMonetaryIncrease: true,
  },
  ORDEN_TRABAJO_COSTO_MAS_PORCENTAJE: {
    legalCapPct: 2,
    legalCitation: 'LOSNCP Art. 89 (Órdenes de trabajo modalidad costo más porcentaje hasta el 2%)',
    allowsMonetaryIncrease: true,
  },
  PRORROGA_PLAZO: {
    legalCapPct: 0,
    legalCitation: 'RGLOSNCP Art. 289 (Prórroga de plazo debidamente motivada sin incremento de monto)',
    allowsMonetaryIncrease: false,
  },
  SUSPENSION_PLAZO: {
    legalCapPct: 0,
    legalCitation: 'LOSNCP / RGLOSNCP (Suspensión de plazo por fuerza mayor o caso fortuito sin costo adicional)',
    allowsMonetaryIncrease: false,
  },
};

export const TERMINATION_LEGAL_CITATIONS: Record<ContractTerminationType, string> = {
  CUMPLIMIENTO_OBLIGACIONES:
    'LOSNCP Art. 92 numeral 1 (Cumplimiento total de las obligaciones contractuales y Acta Definitiva)',
  MUTUO_ACUERDO:
    'LOSNCP Art. 92 numeral 2 y Art. 93 (Terminación por mutuo acuerdo por circunstancias imprevistas o de interés público)',
  SENTENCIA_LAUDO:
    'LOSNCP Art. 92 numeral 3 (Sentencia o laudo ejecutoriado que declare la nulidad o resolución del contrato)',
  UNILATERAL_ENTIDAD:
    'LOSNCP Arts. 92 numeral 4, 94 y 95 (Terminación anticipada y unilateral previa notificación de 10 días término)',
};

export interface EvaluateModificationInput {
  processId: number;
  modificationNumber: string;
  modificationType: ContractModificationType;
  originalBudgetUsd: number;
  existingApprovedDeltaUsdSameType: number;
  deltaAmountUsd: number;
  deltaDays: number;
  justification: string;
  budgetCertNumber: string | null;
}

export interface EvaluatedModificationResult {
  legalCitation: string;
  legalCapPct: number;
  cumulativeDeltaUsd: number;
  cumulativePct: number;
  exceedsLegalCap: boolean;
  guaranteeReinforcementRequired: boolean;
  status: ContractModificationStatus;
  sha256Hash: string;
}

/**
 * Evalúa deterministamente el cumplimiento de topes legales acumulados (Arts. 85–89 LOSNCP)
 * y determina si se requiere ampliación de garantía de fiel cumplimiento (Art. 74 LOSNCP).
 */
export function evaluateContractModification(
  input: EvaluateModificationInput,
): EvaluatedModificationResult {
  const rule = MODIFICATION_LEGAL_RULES[input.modificationType];
  const baseBudget = Math.max(0.01, input.originalBudgetUsd);
  const deltaUsd = round2(Math.max(0, input.deltaAmountUsd));
  const cumulativeDeltaUsd = round2(Math.max(0, input.existingApprovedDeltaUsdSameType) + deltaUsd);
  const cumulativePct = round2((cumulativeDeltaUsd / baseBudget) * 100);

  const exceedsLegalCap = rule.allowsMonetaryIncrease
    ? cumulativePct > rule.legalCapPct + 0.001
    : deltaUsd > 0;

  // Art. 74 LOSNCP: si incrementa el monto contractual (o extiende plazo significativamente), reforzar garantía
  const guaranteeReinforcementRequired = deltaUsd > 0 || input.deltaDays >= 15;

  const status: ContractModificationStatus = exceedsLegalCap ? 'REJECTED_OVER_CAP' : 'DRAFT';

  const sha256Hash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        processId: input.processId,
        modificationNumber: input.modificationNumber,
        modificationType: input.modificationType,
        originalBudgetUsd: baseBudget.toFixed(2),
        deltaAmountUsd: deltaUsd.toFixed(2),
        cumulativePct: cumulativePct.toFixed(2),
        legalCapPct: rule.legalCapPct.toFixed(2),
        exceedsLegalCap,
        deltaDays: input.deltaDays,
        budgetCertNumber: input.budgetCertNumber,
        justification: input.justification,
      }),
    )
    .digest('hex');

  return {
    legalCitation: rule.legalCitation,
    legalCapPct: rule.legalCapPct,
    cumulativeDeltaUsd,
    cumulativePct,
    exceedsLegalCap,
    guaranteeReinforcementRequired,
    status,
    sha256Hash,
  };
}

/**
 * Art. 95 LOSNCP: Notificación previa obligatoria de 10 días término (hábiles) al contratista
 * antes de expedir la resolución de terminación anticipada y unilateral.
 */
export function computeUnilateralNoticeDueAt(issuedAt: Date): Date {
  return addEcuadorBusinessDays(issuedAt, 10);
}

export function computeNoticeDaysRemaining(dueAt: Date | null, now: Date = new Date()): number | null {
  if (!dueAt) return null;
  return Math.ceil((dueAt.getTime() - now.getTime()) / MS_PER_DAY);
}

export function computeTerminationSha256(params: {
  processId: number;
  terminationNumber: string;
  terminationType: ContractTerminationType;
  causalSummary: string;
  priorNoticeIssuedAtIso: string | null;
  priorNoticeDueAtIso: string | null;
  contractorDefenseText: string | null;
  economicLiquidationSummary: string;
  pendingBalanceUsd: number;
  penaltiesAppliedUsd: number;
  executeGuarantees: boolean;
  notifySercopIncumplido: boolean;
  resolutionNumber: string | null;
  status: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        ...params,
        pendingBalanceUsd: round2(params.pendingBalanceUsd).toFixed(2),
        penaltiesAppliedUsd: round2(params.penaltiesAppliedUsd).toFixed(2),
      }),
    )
    .digest('hex');
}

export interface DossierArtifactInput {
  phase: FoliatedDossierItem['phase'];
  sourceType: string;
  documentCode: string;
  title: string;
  recordedAt: Date;
  sha256Hash: string | null | undefined;
  areaCode?: string;
  versionNumber?: number;
  previousHash?: string | null;
}

export interface BuiltFoliatedDossier {
  items: FoliatedDossierItem[];
  totalFolios: number;
  verifiedHashesCount: number;
  brokenChainCount: number;
  integrityStatus: DossierIntegrityStatus;
  rootMerkleSha256: string;
}

const PHASE_ORDER: Record<FoliatedDossierItem['phase'], number> = {
  PREPARATORIA: 1,
  PRECONTRACTUAL: 2,
  GOBERNANZA_SOD: 3,
  CONTRACTUAL: 4,
  CIERRE_CGE: 5,
};

function computeMerkleRoot(hashes: string[]): string {
  if (hashes.length === 0) {
    return crypto.createHash('sha256').update('EMPTY_EXPEDIENTE_CGE').digest('hex');
  }

  let level = hashes.map((h) =>
    SHA256_HEX_REGEX.test(h) ? h.toLowerCase() : crypto.createHash('sha256').update(h).digest('hex'),
  );

  while (level.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i]!;
      const right = level[i + 1] ?? left;
      nextLevel.push(
        crypto
          .createHash('sha256')
          .update(`${left}:${right}`)
          .digest('hex'),
      );
    }
    level = nextLevel;
  }

  return level[0]!;
}

/**
 * Construye el Expediente Electrónico Único Foliado CGE (LOCGE Arts. 40 y 45, NCI 401-01):
 * - Ordena cronológicamente por fase (Preparatoria -> Precontractual -> Gobernanza -> Contractual -> Cierre).
 * - Verifica validez criptográfica de hashes SHA-256 (64 caracteres hex) en cada pieza.
 * - Verifica continuidad encadenada (`previousHash === prev.chainSha256`) en las entregas de gobernanza por área.
 * - Calcula la raíz Merkle SHA-256 del expediente completo.
 */
export function buildFoliatedDossierManifest(
  artifacts: DossierArtifactInput[],
): BuiltFoliatedDossier {
  // Verificar encadenamiento SHA-256 de entregas de gobernanza agrupadas por área
  const governanceByArea = new Map<string, DossierArtifactInput[]>();
  for (const a of artifacts) {
    if (a.sourceType === 'ENTREGA_ROL_SHA256' && a.areaCode) {
      const list = governanceByArea.get(a.areaCode) ?? [];
      list.push(a);
      governanceByArea.set(a.areaCode, list);
    }
  }

  const chainCheckMap = new Map<DossierArtifactInput, { ok: boolean; note: string }>();
  for (const [areaCode, list] of governanceByArea.entries()) {
    const sorted = [...list].sort((a, b) => (a.versionNumber ?? 0) - (b.versionNumber ?? 0));
    let expectedPrev = 'GENESIS';
    for (const item of sorted) {
      const hashValid = Boolean(item.sha256Hash && SHA256_HEX_REGEX.test(item.sha256Hash));
      const actualPrev = item.previousHash ?? '';
      const linkValid = actualPrev === expectedPrev;
      if (hashValid && linkValid) {
        chainCheckMap.set(item, {
          ok: true,
          note: `Cadena SHA-256 íntegra (${areaCode} v${item.versionNumber ?? 1})`,
        });
      } else {
        chainCheckMap.set(item, {
          ok: false,
          note: !hashValid
            ? `Hash SHA-256 inválido en entrega ${areaCode} v${item.versionNumber ?? 1}`
            : `Ruptura de enlace previo en ${areaCode} v${item.versionNumber ?? 1} (esperado ${expectedPrev.slice(0, 10)}…, hallado ${actualPrev.slice(0, 10)}…)`,
        });
      }
      if (item.sha256Hash) {
        expectedPrev = item.sha256Hash;
      }
    }
  }

  const ordered = [...artifacts].sort((a, b) => {
    const phaseDiff = PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase];
    if (phaseDiff !== 0) return phaseDiff;
    return a.recordedAt.getTime() - b.recordedAt.getTime();
  });

  let verifiedHashesCount = 0;
  let brokenChainCount = 0;

  const items: FoliatedDossierItem[] = ordered.map((art, index) => {
    const rawHash = (art.sha256Hash ?? '').trim();
    const isValidHex = SHA256_HEX_REGEX.test(rawHash);
    const govCheck = chainCheckMap.get(art);

    let chainVerified = isValidHex;
    let verificationNote = isValidHex
      ? 'Sello SHA-256 verificado (64 hex)'
      : 'Documento sin hash SHA-256 criptográfico válido';

    if (govCheck) {
      chainVerified = govCheck.ok;
      verificationNote = govCheck.note;
    }

    if (chainVerified) {
      verifiedHashesCount += 1;
    } else {
      brokenChainCount += 1;
    }

    const effectiveHash = isValidHex
      ? rawHash.toLowerCase()
      : crypto
          .createHash('sha256')
          .update(`${art.phase}:${art.documentCode}:${art.title}:${art.recordedAt.toISOString()}`)
          .digest('hex');

    return {
      folioNumber: index + 1,
      phase: art.phase,
      sourceType: art.sourceType,
      documentCode: art.documentCode,
      title: art.title,
      recordedAt: art.recordedAt.toISOString(),
      sha256Hash: effectiveHash,
      chainVerified,
      verificationNote,
    };
  });

  const rootMerkleSha256 = computeMerkleRoot(
    items.map((item) =>
      crypto
        .createHash('sha256')
        .update(`${item.folioNumber}|${item.phase}|${item.documentCode}|${item.sha256Hash}`)
        .digest('hex'),
    ),
  );

  let integrityStatus: DossierIntegrityStatus = 'VERIFIED_INTACT';
  if (brokenChainCount > 0) {
    integrityStatus = 'TAMPER_DETECTED';
  } else if (items.length < 2) {
    integrityStatus = 'WARNING_INCOMPLETE';
  }

  return {
    items,
    totalFolios: items.length,
    verifiedHashesCount,
    brokenChainCount,
    integrityStatus,
    rootMerkleSha256,
  };
}