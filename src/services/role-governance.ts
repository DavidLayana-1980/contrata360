import crypto from 'node:crypto';
import { eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { roleContextReadMatrix } from '../db/schema.ts';
import { AREA_LABELS, type EntityAreaCode } from './sod-engine.ts';

export const NON_INTERFERENCE_LEGAL_BASIS =
  'Art. 99 LOSNCP (responsabilidad individual de servidores intervinientes), Art. 40 y 45 LOCGE (responsabilidad personal e intransferible) y NCI 401-01 (segregación de funciones).';

export const LOPDP_CONSENT_LEGAL_BASIS =
  'Ley Orgánica de Protección de Datos Personales (LOPDP) Arts. 7 y 8: consentimiento libre, específico, informado, inequívoco y verificable para la consolidación institucional del expediente laboral.';

export interface ContextMatrixRuleSeed {
  readerAreaCode: EntityAreaCode;
  sourceAreaCode: EntityAreaCode;
  canRead: boolean;
  rationale: string;
}

/**
 * Matriz Nacional Base de Lectura Contextual entre Roles (Ecuador — LOSNCP / DE 193 / NCI 401-01).
 * Define qué entregas de otros roles necesita consultar cada servidor para ejercer su función
 * sin permitirle editar información ajena (No Injerencia).
 */
export const DEFAULT_CONTEXT_READ_MATRIX: ContextMatrixRuleSeed[] = [
  // Área Requirente: necesita validar disponibilidad PAC/Presupuesto, observaciones de Compras/Jurídico y recepción
  {
    readerAreaCode: 'REQUIRENTE',
    sourceAreaCode: 'PLANIFICACION_PAC',
    canRead: true,
    rationale: 'Verifica certificación PAC y alineación POA del requerimiento.',
  },
  {
    readerAreaCode: 'REQUIRENTE',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Consulta partida y disponibilidad presupuestaria aprobada.',
  },
  {
    readerAreaCode: 'REQUIRENTE',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Revisa cronograma SOCE, pliegos y observaciones precontractuales.',
  },
  {
    readerAreaCode: 'REQUIRENTE',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Consulta criterios legales sobre TDR y resoluciones.',
  },

  // Planificación / PAC
  {
    readerAreaCode: 'PLANIFICACION_PAC',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Verifica informe de necesidad, CPC Nivel 9 y presupuesto referencial para certificar PAC.',
  },
  {
    readerAreaCode: 'PLANIFICACION_PAC',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Contrasta proyección presupuestaria anual con el PAC vigente.',
  },

  // Financiero / Presupuesto
  {
    readerAreaCode: 'FINANCIERO_PRESUPUESTO',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Revisa estudio de mercado y presupuesto referencial para emitir certificación presupuestaria.',
  },
  {
    readerAreaCode: 'FINANCIERO_PRESUPUESTO',
    sourceAreaCode: 'PLANIFICACION_PAC',
    canRead: true,
    rationale: 'Valida certificación PAC previa al compromiso presupuestario.',
  },
  {
    readerAreaCode: 'FINANCIERO_PRESUPUESTO',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Consulta monto adjudicado y retención 0,4% SERCOP (DE 461) si aplica.',
  },
  {
    readerAreaCode: 'FINANCIERO_PRESUPUESTO',
    sourceAreaCode: 'COMISION_TECNICA',
    canRead: true,
    rationale: 'Participación con voz sin voto en procesos ≥ USD 500.000 (DE 193).',
  },

  // Compras Públicas (articulador preparatorio y precontractual)
  {
    readerAreaCode: 'COMPRAS_PUBLICAS',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Insumo obligatorio: informe de necesidad, TDR/ET y estudio de mercado.',
  },
  {
    readerAreaCode: 'COMPRAS_PUBLICAS',
    sourceAreaCode: 'PLANIFICACION_PAC',
    canRead: true,
    rationale: 'Verificación de certificación PAC y catálogo electrónico.',
  },
  {
    readerAreaCode: 'COMPRAS_PUBLICAS',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Verificación de certificación presupuestaria antes de publicar en SOCE.',
  },
  {
    readerAreaCode: 'COMPRAS_PUBLICAS',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Revisa resoluciones de inicio, adjudicación o declaratoria de desierto.',
  },
  {
    readerAreaCode: 'COMPRAS_PUBLICAS',
    sourceAreaCode: 'COMISION_TECNICA',
    canRead: true,
    rationale: 'Consulta actas de preguntas, convalidación y recomendación de adjudicación.',
  },
  {
    readerAreaCode: 'COMPRAS_PUBLICAS',
    sourceAreaCode: 'MAXIMA_AUTORIDAD',
    canRead: true,
    rationale: 'Consulta resoluciones firmadas para publicación oficial en SOCE.',
  },

  // Jurídico / Procuraduría
  {
    readerAreaCode: 'JURIDICO',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Revisa sustento técnico y TDR para control de legalidad.',
  },
  {
    readerAreaCode: 'JURIDICO',
    sourceAreaCode: 'PLANIFICACION_PAC',
    canRead: true,
    rationale: 'Verifica certificación PAC habilitante para resolución de inicio.',
  },
  {
    readerAreaCode: 'JURIDICO',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Verifica existencia de fondos (Art. 24 LOSNCP) antes de elaborar contrato.',
  },
  {
    readerAreaCode: 'JURIDICO',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Revisa pliegos y expediente precontractual para control de legalidad.',
  },
  {
    readerAreaCode: 'JURIDICO',
    sourceAreaCode: 'COMISION_TECNICA',
    canRead: true,
    rationale: 'Revisa informe de evaluación y recomendación previo a resolución/contrato.',
  },
  {
    readerAreaCode: 'JURIDICO',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Consulta informes de multas, prórrogas o terminación unilateral.',
  },

  // Comisión Técnica
  {
    readerAreaCode: 'COMISION_TECNICA',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Consulta TDR/ET y parámetros de calificación para evaluar ofertas.',
  },
  {
    readerAreaCode: 'COMISION_TECNICA',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Consulta pliegos publicados y preguntas de oferentes en SOCE.',
  },
  {
    readerAreaCode: 'COMISION_TECNICA',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Referencia de presupuesto referencial y criterio financiero.',
  },
  {
    readerAreaCode: 'COMISION_TECNICA',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Criterio legal en absolución de consultas e inhabilidades.',
  },

  // Máxima Autoridad / Delegado (supervisión completa de lectura)
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Lectura de sustento de necesidad previo a autorización.',
  },
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'PLANIFICACION_PAC',
    canRead: true,
    rationale: 'Verifica alineación con el PAC institucional.',
  },
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Verifica disponibilidad presupuestaria previa a resolución.',
  },
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Seguimiento del expediente precontractual.',
  },
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Revisión de dictamen jurídico y proyectos de resolución.',
  },
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'COMISION_TECNICA',
    canRead: true,
    rationale: 'Informe motivado de recomendación para adjudicar o declarar desierto.',
  },
  {
    readerAreaCode: 'MAXIMA_AUTORIDAD',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Seguimiento de ejecución contractual y alertas de incumplimiento.',
  },

  // Administrador de Contrato (necesita contexto completo precontractual + ejecución)
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Consulta TDR/ET y entregables pactados para exigir cumplimiento contractual.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Consulta pliegos, aclaraciones y oferta ganadora.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Consulta contrato suscrito, garantías y cláusulas de multas.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Consulta certificación presupuestaria y forma de pago.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'FISCALIZADOR',
    canRead: true,
    rationale: 'Consulta planillas, libro de obra e informes de fiscalización.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'TECNICO_RECEPCION',
    canRead: true,
    rationale: 'Consulta informe de verificación técnica en recepción.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'GUARDALMACEN_BODEGA',
    canRead: true,
    rationale: 'Verifica ingreso físico a bodega e inventario de bienes.',
  },
  {
    readerAreaCode: 'ADMINISTRADOR_CONTRATO',
    sourceAreaCode: 'CONTABILIDAD_TESORERIA',
    canRead: true,
    rationale: 'Confirma devengado, pagos y liquidación económica.',
  },

  // Fiscalizador de Obra
  {
    readerAreaCode: 'FISCALIZADOR',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Consulta planos, rubros y especificaciones técnicas de la obra.',
  },
  {
    readerAreaCode: 'FISCALIZADOR',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Consulta plazos contractuales y cláusulas de contratos complementarios.',
  },
  {
    readerAreaCode: 'FISCALIZADOR',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Coordina aprobación de planillas, suspensiones y órdenes de cambio.',
  },

  // Técnico No Interviniente (Recepción)
  {
    readerAreaCode: 'TECNICO_RECEPCION',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Contrasta los bienes/servicios recibidos contra los TDR/ET originales.',
  },
  {
    readerAreaCode: 'TECNICO_RECEPCION',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Verifica objeto y condiciones contractuales pactadas.',
  },
  {
    readerAreaCode: 'TECNICO_RECEPCION',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Consulta informes de ejecución y actas provisionales/parciales.',
  },
  {
    readerAreaCode: 'TECNICO_RECEPCION',
    sourceAreaCode: 'FISCALIZADOR',
    canRead: true,
    rationale: 'Consulta informe final de fiscalización de obra previo a recepción.',
  },
  {
    readerAreaCode: 'TECNICO_RECEPCION',
    sourceAreaCode: 'GUARDALMACEN_BODEGA',
    canRead: true,
    rationale: 'Verifica constancia de custodia física en bodega.',
  },

  // Guardalmacén / Bodega
  {
    readerAreaCode: 'GUARDALMACEN_BODEGA',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Valida especificaciones de bienes a custodiar.',
  },
  {
    readerAreaCode: 'GUARDALMACEN_BODEGA',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Recibe notificación formal y acta de entrega-recepción para alta de inventario.',
  },
  {
    readerAreaCode: 'GUARDALMACEN_BODEGA',
    sourceAreaCode: 'TECNICO_RECEPCION',
    canRead: true,
    rationale: 'Consulta conformidad técnica antes del ingreso definitivo a bodega.',
  },

  // Contabilidad / Tesorería
  {
    readerAreaCode: 'CONTABILIDAD_TESORERIA',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Valida partida presupuestaria y compromiso previo al pago.',
  },
  {
    readerAreaCode: 'CONTABILIDAD_TESORERIA',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Verifica contrato, garantías vigentes y forma de pago.',
  },
  {
    readerAreaCode: 'CONTABILIDAD_TESORERIA',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Verifica informe de satisfacción, multas y autorización de pago.',
  },
  {
    readerAreaCode: 'CONTABILIDAD_TESORERIA',
    sourceAreaCode: 'TECNICO_RECEPCION',
    canRead: true,
    rationale: 'Verifica acta de entrega-recepción suscrita por técnico no interviniente.',
  },
  {
    readerAreaCode: 'CONTABILIDAD_TESORERIA',
    sourceAreaCode: 'GUARDALMACEN_BODEGA',
    canRead: true,
    rationale: 'Verifica comprobante de ingreso a bodega para devengado de bienes.',
  },

  // Auditoría Interna (lectura integral de control ex-post, cero escritura operativa)
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'REQUIRENTE',
    canRead: true,
    rationale: 'Control posterior independiente (LOCGE Art. 14).',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'PLANIFICACION_PAC',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'COMPRAS_PUBLICAS',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'FINANCIERO_PRESUPUESTO',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'JURIDICO',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'COMISION_TECNICA',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'MAXIMA_AUTORIDAD',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'ADMINISTRADOR_CONTRATO',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'FISCALIZADOR',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'TECNICO_RECEPCION',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'GUARDALMACEN_BODEGA',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
  {
    readerAreaCode: 'AUDITORIA_INTERNA',
    sourceAreaCode: 'CONTABILIDAD_TESORERIA',
    canRead: true,
    rationale: 'Control posterior independiente.',
  },
];

let matrixSeededPromise: Promise<void> | null = null;

export async function ensureContextMatrixSeeded(): Promise<void> {
  if (!matrixSeededPromise) {
    matrixSeededPromise = (async () => {
      const existing = await db
        .select({ id: roleContextReadMatrix.id })
        .from(roleContextReadMatrix)
        .where(isNull(roleContextReadMatrix.organizationId))
        .limit(1);

      if (existing.length > 0) return;

      await db
        .insert(roleContextReadMatrix)
        .values(
          DEFAULT_CONTEXT_READ_MATRIX.map((rule) => ({
            organizationId: null,
            readerAreaCode: rule.readerAreaCode,
            sourceAreaCode: rule.sourceAreaCode,
            canRead: rule.canRead,
            rationale: rule.rationale,
          })),
        )
        .onConflictDoNothing();
    })().catch((err) => {
      matrixSeededPromise = null;
      throw err;
    });
  }
  return matrixSeededPromise;
}

export interface EffectiveContextMatrixRule {
  readerAreaCode: string;
  readerAreaLabel: string;
  sourceAreaCode: string;
  sourceAreaLabel: string;
  canRead: boolean;
  rationale: string;
  isOrgOverride: boolean;
}

/**
 * Resuelve la matriz efectiva de lectura contextual para una organización (overrides institucionales
 * sobre la matriz nacional base).
 */
export async function getEffectiveContextMatrix(
  organizationId: number | null,
): Promise<EffectiveContextMatrixRule[]> {
  await ensureContextMatrixSeeded();

  const [baseRows, orgRows] = await Promise.all([
    db
      .select()
      .from(roleContextReadMatrix)
      .where(isNull(roleContextReadMatrix.organizationId)),
    organizationId
      ? db
          .select()
          .from(roleContextReadMatrix)
          .where(eq(roleContextReadMatrix.organizationId, organizationId))
      : Promise.resolve([]),
  ]);

  const map = new Map<string, EffectiveContextMatrixRule>();

  for (const row of baseRows) {
    const key = `${row.readerAreaCode}::${row.sourceAreaCode}`;
    map.set(key, {
      readerAreaCode: row.readerAreaCode,
      readerAreaLabel: AREA_LABELS[row.readerAreaCode] || row.readerAreaCode,
      sourceAreaCode: row.sourceAreaCode,
      sourceAreaLabel: AREA_LABELS[row.sourceAreaCode] || row.sourceAreaCode,
      canRead: row.canRead,
      rationale: row.rationale,
      isOrgOverride: false,
    });
  }

  for (const row of orgRows) {
    const key = `${row.readerAreaCode}::${row.sourceAreaCode}`;
    map.set(key, {
      readerAreaCode: row.readerAreaCode,
      readerAreaLabel: AREA_LABELS[row.readerAreaCode] || row.readerAreaCode,
      sourceAreaCode: row.sourceAreaCode,
      sourceAreaLabel: AREA_LABELS[row.sourceAreaCode] || row.sourceAreaCode,
      canRead: row.canRead,
      rationale: row.rationale,
      isOrgOverride: true,
    });
  }

  return Array.from(map.values()).sort((a, b) =>
    `${a.readerAreaCode}:${a.sourceAreaCode}`.localeCompare(`${b.readerAreaCode}:${b.sourceAreaCode}`),
  );
}

/**
 * Calcula qué áreas puede leer contextualmente un servidor según sus áreas activas en el expediente.
 */
export function resolveReadableAreasForUser(params: {
  myActiveAreas: string[];
  canObserveAll: boolean;
  matrix: EffectiveContextMatrixRule[];
}): Set<string> {
  if (params.canObserveAll) {
    return new Set(Object.keys(AREA_LABELS));
  }
  const readable = new Set<string>(params.myActiveAreas);
  for (const rule of params.matrix) {
    if (rule.canRead && params.myActiveAreas.includes(rule.readerAreaCode)) {
      readable.add(rule.sourceAreaCode);
    }
  }
  return readable;
}

/**
 * Genera el sello criptográfico SHA-256 del contenido y de la cadena append-only por rol.
 */
export function computeSubmissionHashes(params: {
  processId: number;
  areaCode: string;
  versionNumber: number;
  submissionType: string;
  title: string;
  contentText: string;
  structuredDataJson: Record<string, unknown>;
  attachmentName: string | null;
  submittedByUserId: number;
  previousHash: string;
}): { contentSha256: string; chainSha256: string } {
  const canonicalContent = JSON.stringify({
    processId: params.processId,
    areaCode: params.areaCode,
    versionNumber: params.versionNumber,
    submissionType: params.submissionType,
    title: params.title,
    contentText: params.contentText,
    structuredDataJson: params.structuredDataJson,
    attachmentName: params.attachmentName,
  });

  const contentSha256 = crypto.createHash('sha256').update(canonicalContent).digest('hex');

  const chainInput = [
    params.previousHash || 'GENESIS',
    contentSha256,
    String(params.processId),
    params.areaCode,
    String(params.versionNumber),
    String(params.submittedByUserId),
  ].join('|');

  const chainSha256 = crypto.createHash('sha256').update(chainInput).digest('hex');
  return { contentSha256, chainSha256 };
}

export interface SubmissionChainRecord {
  id: number;
  processId: number;
  areaCode: string;
  versionNumber: number;
  submissionType: string;
  title: string;
  contentText: string;
  structuredDataJson: Record<string, unknown>;
  attachmentName: string | null;
  submittedByUserId: number;
  previousHash: string;
  contentSha256: string;
  chainSha256: string;
}

export interface ChainVerificationSummary {
  valid: boolean;
  checkedCount: number;
  brokenSubmissionIds: number[];
  verifiedAt: string;
}

/**
 * Recalcula todos los hashes SHA-256 de las entregas ordenadas cronológicamente por área
 * para demostrar integridad probatoria ante Contraloría General del Estado (CGE).
 */
export function verifySubmissionChain(records: SubmissionChainRecord[]): ChainVerificationSummary {
  const byArea = new Map<string, SubmissionChainRecord[]>();
  for (const r of records) {
    const arr = byArea.get(r.areaCode) ?? [];
    arr.push(r);
    byArea.set(r.areaCode, arr);
  }

  const brokenSubmissionIds: number[] = [];

  for (const [, areaList] of byArea) {
    const ordered = [...areaList].sort((a, b) => a.versionNumber - b.versionNumber);
    let expectedPreviousHash = 'GENESIS';

    for (const item of ordered) {
      const recomputed = computeSubmissionHashes({
        processId: item.processId,
        areaCode: item.areaCode,
        versionNumber: item.versionNumber,
        submissionType: item.submissionType,
        title: item.title,
        contentText: item.contentText,
        structuredDataJson: item.structuredDataJson ?? {},
        attachmentName: item.attachmentName ?? null,
        submittedByUserId: item.submittedByUserId,
        previousHash: expectedPreviousHash,
      });

      if (
        item.previousHash !== expectedPreviousHash ||
        item.contentSha256 !== recomputed.contentSha256 ||
        item.chainSha256 !== recomputed.chainSha256
      ) {
        brokenSubmissionIds.push(item.id);
      }
      expectedPreviousHash = item.chainSha256;
    }
  }

  return {
    valid: brokenSubmissionIds.length === 0,
    checkedCount: records.length,
    brokenSubmissionIds,
    verifiedAt: new Date().toISOString(),
  };
}

export function computeHandoverHash(payload: {
  processId: number;
  areaCode: string;
  outgoingUserId: number;
  incomingUserId: number;
  reasonCode: string;
  administrativeActRef: string;
  justification: string;
  executedByUserId: number;
  executedAtIso: string;
}): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function computeLopdpConsentHash(payload: {
  requestId: number;
  processId: number;
  organizationId: number;
  targetUserId: number;
  decision: 'APPROVE' | 'REJECT';
  consentTextVersion: string;
  decidedAtIso: string;
  ipAddress: string;
}): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export const SUBROGATION_REASON_LABELS: Record<string, string> = {
  VACACIONES: 'Vacaciones reglamentarias',
  LICENCIA_MEDICA: 'Licencia médica / calamidad doméstica',
  DESVINCULACION: 'Desvinculación o cese de funciones',
  EXCUSA_CONFLICTO_INTERES: 'Excusa motivada por conflicto de interés',
  ROTACION_ADMINISTRATIVA: 'Rotación o cambio administrativo',
  DELEGACION_MOTIVADA: 'Delegación motivada de autoridad',
};