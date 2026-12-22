import crypto from 'node:crypto';
import { and, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  alertAcknowledgements,
  contractGuarantees,
  organizations,
  pacItems,
  processParticipants,
  processes,
  processTasks,
  supplierVaultItems,
} from '../db/schema.ts';
import { getUserOrganizationsAndClients } from './entitlements.ts';
import { computeEffectiveGuaranteeStatus } from './contract-execution.ts';
import type {
  AlertSeverity,
  BilateralAlertDto,
  BilateralAlertsResponse,
  MarketComplianceStatus,
  MarketQuoteSource,
  MarketSelectionMethod,
  PacQuarter,
  PacReformType,
} from '../types/planning.ts';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const QUOTE_MAX_AGE_DAYS = 90;
const OUTLIER_DEVIATION_THRESHOLD = 0.25; // > 25% desviación sobre la mediana

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function getCurrentPacQuarter(now: Date = new Date()): PacQuarter {
  const month = now.getMonth() + 1; // 1..12
  if (month <= 4) return 'C1';
  if (month <= 8) return 'C2';
  return 'C3';
}

export function quarterOrder(q: PacQuarter): number {
  return q === 'C1' ? 1 : q === 'C2' ? 2 : 3;
}

export interface MarketQuoteInput {
  sourceType: MarketQuoteSource;
  supplierRuc: string;
  supplierName: string;
  quoteNumber: string;
  quotedAt: Date;
  unitPriceUsd: number;
  quantity: number;
  excludedFromCalculation?: boolean;
}

export interface EvaluatedMarketQuote extends MarketQuoteInput {
  subtotalUsd: number;
  isOutlier: boolean;
  outlierReason: string | null;
  excludedFromCalculation: boolean;
}

export interface MarketStudyAnalysisResult {
  quotes: EvaluatedMarketQuote[];
  computedBudgetUsd: number;
  minQuoteUsd: number;
  maxQuoteUsd: number;
  meanQuoteUsd: number;
  medianQuoteUsd: number;
  dispersionPct: number;
  outlierCount: number;
  validQuoteCount: number;
  legalComplianceStatus: MarketComplianceStatus;
  findings: string[];
  integritySha256: string;
}

function computeMedian(sortedValues: number[]): number {
  if (sortedValues.length === 0) return 0;
  const mid = Math.floor(sortedValues.length / 2);
  if (sortedValues.length % 2 === 1) {
    return sortedValues[mid]!;
  }
  return (sortedValues[mid - 1]! + sortedValues[mid]!) / 2;
}

export function analyzeMarketStudyQuotes(params: {
  studyCode: string;
  cpcCode: string;
  selectionMethod: MarketSelectionMethod;
  quotes: MarketQuoteInput[];
  now?: Date;
}): MarketStudyAnalysisResult {
  const now = params.now ?? new Date();
  const findings: string[] = [];

  const withSubtotals = params.quotes.map((q) => {
    const subtotalUsd = round2(Math.max(0, q.unitPriceUsd) * Math.max(0.01, q.quantity));
    const ageDays = Math.floor((now.getTime() - q.quotedAt.getTime()) / MS_PER_DAY);
    return {
      ...q,
      subtotalUsd,
      ageDays,
    };
  });

  const allTotalsSorted = withSubtotals.map((q) => q.subtotalUsd).sort((a, b) => a - b);
  const rawMedian = round2(computeMedian(allTotalsSorted));

  const evaluatedQuotes: EvaluatedMarketQuote[] = withSubtotals.map((q) => {
    let isOutlier = false;
    let outlierReason: string | null = null;
    let excluded = Boolean(q.excludedFromCalculation);

    if (q.ageDays > QUOTE_MAX_AGE_DAYS) {
      isOutlier = true;
      outlierReason = `Proforma con antigüedad de ${q.ageDays} días (> ${QUOTE_MAX_AGE_DAYS} días recomendados SERCOP).`;
    } else if (withSubtotals.length >= 3 && rawMedian > 0) {
      const deviation = Math.abs(q.subtotalUsd - rawMedian) / rawMedian;
      if (deviation > OUTLIER_DEVIATION_THRESHOLD) {
        isOutlier = true;
        const pct = round2(deviation * 100);
        outlierReason = `Desviación del ${pct}% respecto a la mediana de mercado (umbral 25%).`;
      }
    }

    if (params.selectionMethod === 'PROMEDIO_SIN_ATIPICOS' && isOutlier) {
      excluded = true;
    }

    return {
      sourceType: q.sourceType,
      supplierRuc: q.supplierRuc,
      supplierName: q.supplierName,
      quoteNumber: q.quoteNumber,
      quotedAt: q.quotedAt,
      unitPriceUsd: round2(q.unitPriceUsd),
      quantity: round2(q.quantity),
      subtotalUsd: q.subtotalUsd,
      isOutlier,
      outlierReason,
      excludedFromCalculation: excluded,
    };
  });

  const outlierCount = evaluatedQuotes.filter((q) => q.isOutlier).length;
  const activePool = evaluatedQuotes.filter((q) => !q.excludedFromCalculation);
  const effectivePool = activePool.length > 0 ? activePool : evaluatedQuotes;

  const totals = effectivePool.map((q) => q.subtotalUsd).sort((a, b) => a - b);
  const minQuoteUsd = totals.length > 0 ? round2(totals[0]!) : 0;
  const maxQuoteUsd = totals.length > 0 ? round2(totals[totals.length - 1]!) : 0;
  const meanQuoteUsd =
    totals.length > 0 ? round2(totals.reduce((acc, v) => acc + v, 0) / totals.length) : 0;
  const medianQuoteUsd = round2(computeMedian(totals));
  const dispersionPct =
    medianQuoteUsd > 0 ? round2(((maxQuoteUsd - minQuoteUsd) / medianQuoteUsd) * 100) : 0;

  let computedBudgetUsd = meanQuoteUsd;
  if (params.selectionMethod === 'MEDIANA') {
    computedBudgetUsd = medianQuoteUsd;
  } else if (params.selectionMethod === 'MENOR_VALOR') {
    computedBudgetUsd = minQuoteUsd;
  } else if (params.selectionMethod === 'PROMEDIO') {
    const rawMean =
      evaluatedQuotes.length > 0
        ? round2(
            evaluatedQuotes.reduce((acc, q) => acc + q.subtotalUsd, 0) / evaluatedQuotes.length,
          )
        : 0;
    computedBudgetUsd = rawMean;
  } else {
    // PROMEDIO_SIN_ATIPICOS
    computedBudgetUsd = meanQuoteUsd;
  }

  let legalComplianceStatus: MarketComplianceStatus = 'CONFORME_ART149';
  if (effectivePool.length < 3) {
    legalComplianceStatus = 'OBSERVADO_MIN_PROFORMAS';
    findings.push(
      `Se registran ${effectivePool.length} fuentes válidas; el Art. 149 RGLOSNCP exige sustentar al menos 3 proformas o fuentes de mercado para solidez ante CGE.`,
    );
  }
  if (dispersionPct > 30) {
    if (legalComplianceStatus === 'CONFORME_ART149') {
      legalComplianceStatus = 'ALERTA_DISPERSION';
    }
    findings.push(
      `Dispersión de precios del ${dispersionPct.toFixed(1)}% (> 30%). Documenta justificación técnica del método ${params.selectionMethod}.`,
    );
  }
  if (outlierCount > 0) {
    findings.push(
      `Se identificaron ${outlierCount} cotización(es) atípica(s) o desactualizada(s) automáticamente.`,
    );
  }

  const integritySha256 = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        studyCode: params.studyCode,
        cpcCode: params.cpcCode,
        selectionMethod: params.selectionMethod,
        computedBudgetUsd: computedBudgetUsd.toFixed(2),
        dispersionPct: dispersionPct.toFixed(2),
        quotes: evaluatedQuotes.map((q) => ({
          supplierRuc: q.supplierRuc,
          quoteNumber: q.quoteNumber,
          subtotalUsd: q.subtotalUsd.toFixed(2),
          excluded: q.excludedFromCalculation,
        })),
      }),
    )
    .digest('hex');

  return {
    quotes: evaluatedQuotes,
    computedBudgetUsd,
    minQuoteUsd,
    maxQuoteUsd,
    meanQuoteUsd,
    medianQuoteUsd,
    dispersionPct,
    outlierCount,
    validQuoteCount: effectivePool.length,
    legalComplianceStatus,
    findings,
    integritySha256,
  };
}

export function computePacCertificationHash(params: {
  pacItemId: number;
  pacCode: string;
  fiscalYear: number;
  budgetLineCode: string;
  cpcCode: string;
  plannedBudgetUsd: number;
  certificationNumber: string;
  certifiedAtIso: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        pacItemId: params.pacItemId,
        pacCode: params.pacCode,
        fiscalYear: params.fiscalYear,
        budgetLineCode: params.budgetLineCode,
        cpcCode: params.cpcCode,
        plannedBudgetUsd: params.plannedBudgetUsd.toFixed(2),
        certificationNumber: params.certificationNumber,
        certifiedAtIso: params.certifiedAtIso,
      }),
    )
    .digest('hex');
}

export function computePacReformHash(params: {
  pacItemId: number;
  reformResolutionNumber: string;
  reformType: PacReformType;
  previousBudgetUsd: number;
  newBudgetUsd: number;
  previousQuarter: PacQuarter;
  newQuarter: PacQuarter;
  justification: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        pacItemId: params.pacItemId,
        reformResolutionNumber: params.reformResolutionNumber,
        reformType: params.reformType,
        previousBudgetUsd: params.previousBudgetUsd.toFixed(2),
        newBudgetUsd: params.newBudgetUsd.toFixed(2),
        previousQuarter: params.previousQuarter,
        newQuarter: params.newQuarter,
        justification: params.justification,
      }),
    )
    .digest('hex');
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Neutraliza CSV formula injection (=, +, -, @, tab, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export async function buildUnifiedBilateralAlerts(params: {
  userId: number;
  activeOrgId: number | null;
  now?: Date;
}): Promise<BilateralAlertsResponse> {
  const now = params.now ?? new Date();
  const alerts: Omit<BilateralAlertDto, 'acknowledged' | 'acknowledgedAt' | 'acknowledgeNote'>[] = [];

  // Determinar las organizaciones y RUCs accesibles por el usuario
  const { memberships, clientRucs } = await getUserOrganizationsAndClients(params.userId);
  const allAccessibleOrgIds = Array.from(
    new Set([
      ...memberships.map((m) => m.organizationId),
      ...clientRucs.map((c) => c.supplierOrgId),
    ]),
  );

  const scopedOrgIds =
    params.activeOrgId && allAccessibleOrgIds.includes(params.activeOrgId)
      ? [params.activeOrgId]
      : allAccessibleOrgIds;

  const supplierOrgs =
    scopedOrgIds.length > 0
      ? await db
          .select({ id: organizations.id, ruc: organizations.ruc, name: organizations.name })
          .from(organizations)
          .where(and(inArray(organizations.id, scopedOrgIds), eq(organizations.type, 'SUPPLIER')))
      : [];
  const supplierRucs = supplierOrgs.map((o) => o.ruc).filter(Boolean);

  // Procesos visibles para este usuario / contexto
  const participantRows = await db
    .select({ processId: processParticipants.processId })
    .from(processParticipants)
    .where(eq(processParticipants.userId, params.userId));
  const participantProcessIds = participantRows.map((p) => p.processId);

  const procConditions = [eq(processes.ownerUserId, params.userId)];
  if (scopedOrgIds.length > 0) {
    procConditions.push(inArray(processes.organizationId, scopedOrgIds));
  }
  if (participantProcessIds.length > 0) {
    procConditions.push(inArray(processes.id, participantProcessIds));
  }
  if (supplierRucs.length > 0) {
    procConditions.push(inArray(processes.awardedSupplierRuc, supplierRucs));
  }

  const accessibleProcesses = await db
    .select({
      id: processes.id,
      code: processes.code,
      title: processes.title,
      status: processes.status,
      organizationId: processes.organizationId,
    })
    .from(processes)
    .where(or(...procConditions))
    .orderBy(desc(processes.updatedAt))
    .limit(80);

  const processMap = new Map(accessibleProcesses.map((p) => [p.id, p]));
  const processIds = accessibleProcesses.map((p) => p.id);

  // 1. ALERTAS DE GARANTÍAS CONTRACTUALES (LOSNCP Arts. 73-76)
  if (processIds.length > 0) {
    const guaranteeRows = await db
      .select()
      .from(contractGuarantees)
      .where(
        and(
          inArray(contractGuarantees.processId, processIds),
          ne(contractGuarantees.status, 'RELEASED'),
          ne(contractGuarantees.status, 'EXECUTED'),
        ),
      );

    for (const g of guaranteeRows) {
      const { effectiveStatus, daysUntilExpiry } = computeEffectiveGuaranteeStatus(
        g.status,
        g.expiresAt,
        g.renewalAlertDays,
      );
      if (effectiveStatus === 'EXPIRED' || effectiveStatus === 'EXPIRING_SOON') {
        const proc = processMap.get(g.processId);
        const severity: AlertSeverity = effectiveStatus === 'EXPIRED' ? 'CRITICA' : 'ALTA';
        alerts.push({
          alertKey: `guarantee:${g.id}`,
          domain: 'GARANTIA_CONTRACTUAL',
          severity,
          title:
            effectiveStatus === 'EXPIRED'
              ? `Garantía vencida (${g.policyNumber})`
              : `Garantía próxima a vencer en ${daysUntilExpiry} días (${g.policyNumber})`,
          detail: `Emisor: ${g.issuerName} · Monto USD ${Number(g.amountUsd).toFixed(2)}. Renueva antes del vencimiento para evitar ejecución o glosa CGE.`,
          dueAt: g.expiresAt.toISOString(),
          daysRemaining: daysUntilExpiry,
          legalReference: 'LOSNCP Arts. 73–76 · Custodia Tesorería',
          targetSection: 'contracts',
          entityLabel: proc ? `${proc.code} · ${proc.title}` : `Expediente #${g.processId}`,
        });
      }
    }

    // 2. ALERTAS DEL DOBLE RELOJ (TAREAS PENDIENTES O VENCIDAS)
    const taskRows = await db
      .select()
      .from(processTasks)
      .where(
        and(
          inArray(processTasks.processId, processIds),
          inArray(processTasks.status, ['PENDING', 'IN_PROGRESS', 'RETURNED', 'BLOCKED']),
        ),
      )
      .limit(120);

    for (const t of taskRows) {
      const dueDate = t.legalDueAt ?? t.slaDueAt;
      if (!dueDate) continue;
      const diffHours = (dueDate.getTime() - now.getTime()) / (1000 * 60 * 60);
      const diffDays = Math.ceil(diffHours / 24);
      if (diffHours <= 48) {
        const proc = processMap.get(t.processId);
        const isOverdue = diffHours < 0;
        alerts.push({
          alertKey: `task:${t.id}`,
          domain: 'DOBLE_RELOJ_PROCESO',
          severity: isOverdue ? 'CRITICA' : 'ALTA',
          title: isOverdue
            ? `Hito vencido en Doble Reloj: ${t.title}`
            : `Hito vence en menos de 48h: ${t.title}`,
          detail: `Área responsable: ${t.areaCode} · Estado actual: ${t.status}.`,
          dueAt: dueDate.toISOString(),
          daysRemaining: diffDays,
          legalReference: 'Doble Reloj Legal vs. SLA Interno',
          targetSection: 'processes',
          entityLabel: proc ? `${proc.code} · ${proc.title}` : `Expediente #${t.processId}`,
        });
      }
    }
  }

  // 3. ALERTAS DE BÓVEDA DOCUMENTAL DEL PROVEEDOR (RUP, SRI, IESS, PATENTE)
  if (supplierOrgs.length > 0) {
    const supplierOrgMap = new Map(supplierOrgs.map((o) => [o.id, o]));
    const vaultRows = await db
      .select()
      .from(supplierVaultItems)
      .where(inArray(supplierVaultItems.supplierOrgId, supplierOrgs.map((o) => o.id)));

    for (const item of vaultRows) {
      if (!item.expiresAt) continue;
      const diffDays = Math.ceil((item.expiresAt.getTime() - now.getTime()) / MS_PER_DAY);
      if (diffDays <= 20) {
        const org = supplierOrgMap.get(item.supplierOrgId);
        alerts.push({
          alertKey: `vault:${item.id}`,
          domain: 'BOVEDA_PROVEEDOR',
          severity: diffDays < 0 ? 'CRITICA' : 'ALTA',
          title:
            diffDays < 0
              ? `Documento habilitante vencido: ${item.title}`
              : `Documento habilitante vence en ${diffDays} días: ${item.title}`,
          detail: `Categoría ${item.category}. Actualiza en Bóveda del Oferente antes de presentar ofertas en SOCE.`,
          dueAt: item.expiresAt.toISOString(),
          daysRemaining: diffDays,
          legalReference: 'Habilitación RUP / SRI / IESS',
          targetSection: 'supplier',
          entityLabel: org ? `${org.name} · ${org.ruc}` : 'Bóveda Proveedor',
        });
      }
    }
  }

  // 4. ALERTAS DE SUB-EJECUCIÓN DEL PAC (CUATRIMESTRE EN CURSO O PASADO)
  const currentYear = now.getFullYear();
  const currentQuarter = getCurrentPacQuarter(now);
  const currentQOrder = quarterOrder(currentQuarter);

  const pacConditions = [eq(pacItems.ownerUserId, params.userId)];
  if (scopedOrgIds.length > 0) {
    pacConditions.push(inArray(pacItems.organizationId, scopedOrgIds));
  }

  const plannedPacRows = await db
    .select()
    .from(pacItems)
    .where(
      and(
        or(...pacConditions),
        eq(pacItems.fiscalYear, currentYear),
        eq(pacItems.status, 'PLANNED'),
      ),
    )
    .limit(60);

  for (const item of plannedPacRows) {
    const itemOrder = quarterOrder(item.quarter);
    if (itemOrder <= currentQOrder) {
      const isPastQuarter = itemOrder < currentQOrder;
      alerts.push({
        alertKey: `pac:${item.id}`,
        domain: 'EJECUCION_PAC',
        severity: isPastQuarter ? 'ALTA' : 'PREVENTIVA',
        title: isPastQuarter
          ? `Partida PAC atrasada (${item.quarter}): ${item.pacCode}`
          : `Partida PAC del cuatrimestre actual (${item.quarter}) sin certificar: ${item.pacCode}`,
        detail: `${item.description} · Presupuesto USD ${Number(item.plannedBudgetUsd).toFixed(2)} (CPC ${item.cpcCode}). Emite Certificación PAC o registra Reforma Motivada.`,
        dueAt: null,
        daysRemaining: null,
        legalReference: 'LOSNCP Art. 22 · RGLOSNCP Art. 43 (PAC)',
        targetSection: 'planning',
        entityLabel: `PAC ${item.fiscalYear} · Partida ${item.budgetLineCode}`,
      });
    }
  }

  // Cruzar con acuses de lectura persistentes del usuario
  const ackRows =
    alerts.length > 0
      ? await db
          .select()
          .from(alertAcknowledgements)
          .where(
            and(
              eq(alertAcknowledgements.userId, params.userId),
              inArray(
                alertAcknowledgements.alertKey,
                alerts.map((a) => a.alertKey),
              ),
            ),
          )
      : [];

  const ackMap = new Map(ackRows.map((a) => [a.alertKey, a]));

  const severityWeight: Record<AlertSeverity, number> = {
    CRITICA: 0,
    ALTA: 1,
    PREVENTIVA: 2,
  };

  const merged: BilateralAlertDto[] = alerts
    .map((a) => {
      const ack = ackMap.get(a.alertKey);
      return {
        ...a,
        acknowledged: Boolean(ack),
        acknowledgedAt: ack ? ack.acknowledgedAt.toISOString() : null,
        acknowledgeNote: ack ? ack.note : null,
      };
    })
    .sort((a, b) => {
      if (a.acknowledged !== b.acknowledged) return a.acknowledged ? 1 : -1;
      if (severityWeight[a.severity] !== severityWeight[b.severity]) {
        return severityWeight[a.severity] - severityWeight[b.severity];
      }
      return (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999);
    });

  return {
    generatedAt: now.toISOString(),
    summary: {
      total: merged.length,
      critical: merged.filter((a) => a.severity === 'CRITICA').length,
      high: merged.filter((a) => a.severity === 'ALTA').length,
      preventive: merged.filter((a) => a.severity === 'PREVENTIVA').length,
      unacknowledged: merged.filter((a) => !a.acknowledged).length,
    },
    alerts: merged,
  };
}