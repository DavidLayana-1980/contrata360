import type { processPhaseEnum, procedureTypeEnum } from '../db/schema.ts';

type ProcessPhase = (typeof processPhaseEnum.enumValues)[number];
type ProcedureType = (typeof procedureTypeEnum.enumValues)[number];

export const ECUADOR_NATIONAL_HOLIDAYS = [
  '2025-01-01',
  '2025-03-03',
  '2025-03-04',
  '2025-04-18',
  '2025-05-02',
  '2025-05-23',
  '2025-08-11',
  '2025-10-10',
  '2025-11-03',
  '2025-11-04',
  '2025-12-25',
  '2026-01-01',
  '2026-02-16',
  '2026-02-17',
  '2026-04-03',
  '2026-05-01',
  '2026-05-25',
  '2026-08-10',
  '2026-10-09',
  '2026-11-02',
  '2026-11-03',
  '2026-12-25',
];

export const DEFAULT_AREA_SLA_HOURS: Record<string, number> = {
  REQUIRENTE: 24,
  PLANIFICACION_PAC: 16,
  COMPRAS_PUBLICAS: 24,
  FINANCIERO_PRESUPUESTO: 16,
  JURIDICO: 24,
  COMISION_TECNICA: 32,
  MAXIMA_AUTORIDAD: 16,
  ADMINISTRADOR_CONTRATO: 24,
  FISCALIZADOR: 24,
  TECNICO_RECEPCION: 24,
  GUARDALMACEN_BODEGA: 16,
  CONTABILIDAD_TESORERIA: 24,
  AUDITORIA_INTERNA: 24,
};

const WORK_HOURS_PER_BUSINESS_DAY = 8;

function formatYmdUtcMinus5(date: Date): string {
  const ecMs = date.getTime() - 5 * 60 * 60 * 1000;
  const ec = new Date(ecMs);
  const y = ec.getUTCFullYear();
  const m = String(ec.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ec.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isWeekendOrHoliday(date: Date, holidaySet: Set<string>): boolean {
  const ecMs = date.getTime() - 5 * 60 * 60 * 1000;
  const ec = new Date(ecMs);
  const day = ec.getUTCDay();
  if (day === 0 || day === 6) return true;
  return holidaySet.has(formatYmdUtcMinus5(date));
}

export function buildHolidaySet(customHolidays?: string[] | null): Set<string> {
  const set = new Set<string>(ECUADOR_NATIONAL_HOLIDAYS);
  if (Array.isArray(customHolidays)) {
    for (const h of customHolidays) {
      const clean = h.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
        set.add(clean);
      }
    }
  }
  return set;
}

export function addBusinessHours(
  startDate: Date,
  businessHours: number,
  customHolidays?: string[] | null,
): Date {
  const safeHours = Math.max(1, Math.round(businessHours));
  const holidaySet = buildHolidaySet(customHolidays);
  const fullBusinessDays = Math.floor(safeHours / WORK_HOURS_PER_BUSINESS_DAY);
  const remainingHours = safeHours % WORK_HOURS_PER_BUSINESS_DAY;

  const cursor = new Date(startDate.getTime());

  let daysAdded = 0;
  while (daysAdded < fullBusinessDays) {
    cursor.setTime(cursor.getTime() + 24 * 60 * 60 * 1000);
    if (!isWeekendOrHoliday(cursor, holidaySet)) {
      daysAdded += 1;
    }
  }

  if (remainingHours > 0) {
    cursor.setTime(cursor.getTime() + remainingHours * 60 * 60 * 1000);
    while (isWeekendOrHoliday(cursor, holidaySet)) {
      cursor.setTime(cursor.getTime() + 24 * 60 * 60 * 1000);
    }
  }

  return cursor;
}

export function addCalendarDays(startDate: Date, days: number): Date {
  return new Date(startDate.getTime() + days * 24 * 60 * 60 * 1000);
}

export interface TaskSeedSpec {
  phase: ProcessPhase;
  areaCode:
    | 'REQUIRENTE'
    | 'PLANIFICACION_PAC'
    | 'COMPRAS_PUBLICAS'
    | 'FINANCIERO_PRESUPUESTO'
    | 'JURIDICO'
    | 'COMISION_TECNICA'
    | 'MAXIMA_AUTORIDAD'
    | 'ADMINISTRADOR_CONTRATO'
    | 'TECNICO_RECEPCION'
    | 'GUARDALMACEN_BODEGA'
    | 'CONTABILIDAD_TESORERIA';
  title: string;
  parallelGroup: string | null;
  sequenceOrder: number;
  legalDaysOffset: number;
  status: 'PENDING' | 'IN_PROGRESS';
  enteredAt: Date | null;
  slaDueAt: Date | null;
  legalDueAt: Date;
}

export function buildInitialProcessTasks(params: {
  procedureType: ProcedureType;
  slaConfig?: Record<string, number> | null;
  holidayCalendar?: string[] | null;
  now?: Date;
}): TaskSeedSpec[] {
  const now = params.now ?? new Date();
  const slaMap = { ...DEFAULT_AREA_SLA_HOURS, ...(params.slaConfig ?? {}) };
  const holidays = params.holidayCalendar ?? [];

  const getSla = (area: string) => slaMap[area] ?? 24;

  const isInfima = params.procedureType === 'INFIMA_CUANTIA';
  const isCatalogo = params.procedureType === 'CATALOGO_ELECTRONICO';

  const blueprint: Array<{
    phase: ProcessPhase;
    areaCode: TaskSeedSpec['areaCode'];
    title: string;
    parallelGroup: string | null;
    legalDaysOffset: number;
  }> = isInfima
    ? [
        {
          phase: 'PREPARATORIA',
          areaCode: 'REQUIRENTE',
          title: 'Informe de Necesidad, Especificaciones/TDR y justificación de CPC Nivel 9',
          parallelGroup: null,
          legalDaysOffset: 3,
        },
        {
          phase: 'PREPARATORIA',
          areaCode: 'COMPRAS_PUBLICAS',
          title: 'Verificación de Catálogo Electrónico y publicación de Necesidad de Ínfima en SOCE',
          parallelGroup: 'PREP_CERTIFICACIONES',
          legalDaysOffset: 5,
        },
        {
          phase: 'PREPARATORIA',
          areaCode: 'FINANCIERO_PRESUPUESTO',
          title: 'Certificación de disponibilidad presupuestaria y verificación anti-fraccionamiento ($10k)',
          parallelGroup: 'PREP_CERTIFICACIONES',
          legalDaysOffset: 5,
        },
        {
          phase: 'PRECONTRACTUAL',
          areaCode: 'REQUIRENTE',
          title: 'Recepción de proformas, cuadro comparativo y recomendación de adjudicación',
          parallelGroup: null,
          legalDaysOffset: 8,
        },
        {
          phase: 'CONTRACTUAL',
          areaCode: 'MAXIMA_AUTORIDAD',
          title: 'Emisión y suscripción de Orden de Compra / Servicio de Ínfima Cuantía',
          parallelGroup: null,
          legalDaysOffset: 10,
        },
        {
          phase: 'CIERRE_EVALUACION',
          areaCode: 'GUARDALMACEN_BODEGA',
          title: 'Acta de entrega-recepción definitiva e ingreso a bodega (SoD separado del Administrador)',
          parallelGroup: 'CIERRE_RECEPCION',
          legalDaysOffset: 20,
        },
        {
          phase: 'CIERRE_EVALUACION',
          areaCode: 'CONTABILIDAD_TESORERIA',
          title: 'Control previo, devengado y pago contra factura y publicación de cierre en SOCE',
          parallelGroup: null,
          legalDaysOffset: 25,
        },
      ]
    : isCatalogo
      ? [
          {
            phase: 'PREPARATORIA',
            areaCode: 'REQUIRENTE',
            title: 'Informe de Necesidad y verificación de ficha técnica en Catálogo Electrónico',
            parallelGroup: null,
            legalDaysOffset: 2,
          },
          {
            phase: 'PREPARATORIA',
            areaCode: 'PLANIFICACION_PAC',
            title: 'Certificación PAC vigente',
            parallelGroup: 'PREP_CERTIFICACIONES',
            legalDaysOffset: 4,
          },
          {
            phase: 'PREPARATORIA',
            areaCode: 'FINANCIERO_PRESUPUESTO',
            title: 'Certificación Presupuestaria',
            parallelGroup: 'PREP_CERTIFICACIONES',
            legalDaysOffset: 4,
          },
          {
            phase: 'CONTRACTUAL',
            areaCode: 'COMPRAS_PUBLICAS',
            title: 'Generación y formalización de Orden de Compra en Catálogo Electrónico SOCE',
            parallelGroup: null,
            legalDaysOffset: 6,
          },
          {
            phase: 'CIERRE_EVALUACION',
            areaCode: 'ADMINISTRADOR_CONTRATO',
            title: 'Seguimiento de entrega y Acta Entrega-Recepción con Técnico No Interviniente',
            parallelGroup: null,
            legalDaysOffset: 15,
          },
          {
            phase: 'CIERRE_EVALUACION',
            areaCode: 'CONTABILIDAD_TESORERIA',
            title: 'Liquidación, retención 0,4% (si aplica ≥ $1M) y pago final',
            parallelGroup: null,
            legalDaysOffset: 20,
          },
        ]
      : [
          {
            phase: 'PREPARATORIA',
            areaCode: 'REQUIRENTE',
            title: 'Informe de Necesidad, TDR/ETT, Estudio de Mercado y justificación de CPC Nivel 9',
            parallelGroup: null,
            legalDaysOffset: 5,
          },
          {
            phase: 'PREPARATORIA',
            areaCode: 'PLANIFICACION_PAC',
            title: 'Certificación de constancia en el Plan Anual de Contratación (PAC)',
            parallelGroup: 'PREP_CERTIFICACIONES',
            legalDaysOffset: 7,
          },
          {
            phase: 'PREPARATORIA',
            areaCode: 'FINANCIERO_PRESUPUESTO',
            title: 'Certificación de Disponibilidad Presupuestaria y validación de techo',
            parallelGroup: 'PREP_CERTIFICACIONES',
            legalDaysOffset: 7,
          },
          {
            phase: 'PREPARATORIA',
            areaCode: 'COMPRAS_PUBLICAS',
            title: 'Revisión de Pliegos, verificación Catálogo/GEN y control Antivirus Normativo 2025/2026',
            parallelGroup: null,
            legalDaysOffset: 10,
          },
          {
            phase: 'PREPARATORIA',
            areaCode: 'JURIDICO',
            title: 'Revisión legal y proyecto de Resolución de Inicio y aprobación de Pliegos',
            parallelGroup: null,
            legalDaysOffset: 12,
          },
          {
            phase: 'PRECONTRACTUAL',
            areaCode: 'MAXIMA_AUTORIDAD',
            title: 'Firma de Resolución de Inicio, designación de Comisión Técnica y publicación SOCE',
            parallelGroup: null,
            legalDaysOffset: 14,
          },
          {
            phase: 'PRECONTRACTUAL',
            areaCode: 'COMISION_TECNICA',
            title: 'Preguntas/aclaraciones, convalidación, calificación (voz sin voto Fin/Jur ≥ $500k) e informe',
            parallelGroup: null,
            legalDaysOffset: 26,
          },
          {
            phase: 'CONTRACTUAL',
            areaCode: 'JURIDICO',
            title: 'Elaboración de contrato, verificación de garantías y cláusula retención 0,4% (si ≥ $1M)',
            parallelGroup: null,
            legalDaysOffset: 34,
          },
          {
            phase: 'CONTRACTUAL',
            areaCode: 'ADMINISTRADOR_CONTRATO',
            title: 'Control de ejecución, multas, informes de conformidad y registro en SOCE',
            parallelGroup: null,
            legalDaysOffset: 60,
          },
          {
            phase: 'CIERRE_EVALUACION',
            areaCode: 'TECNICO_RECEPCION',
            title: 'Verificación independiente y Acta de Recepción (Técnico No Interviniente + Guardalmacén)',
            parallelGroup: 'CIERRE_RECEPCION',
            legalDaysOffset: 70,
          },
          {
            phase: 'CIERRE_EVALUACION',
            areaCode: 'CONTABILIDAD_TESORERIA',
            title: 'Liquidación económica final, retención 0,4% SERCOP (si ≥ $1M), pago y archivo CGE',
            parallelGroup: null,
            legalDaysOffset: 78,
          },
        ];

  return blueprint.map((item, idx) => {
    const isFirst = idx === 0;
    const slaDue = isFirst ? addBusinessHours(now, getSla(item.areaCode), holidays) : null;
    return {
      phase: item.phase,
      areaCode: item.areaCode,
      title: item.title,
      parallelGroup: item.parallelGroup,
      sequenceOrder: idx + 1,
      legalDaysOffset: item.legalDaysOffset,
      status: isFirst ? 'IN_PROGRESS' : 'PENDING',
      enteredAt: isFirst ? now : null,
      slaDueAt: slaDue,
      legalDueAt: addCalendarDays(now, item.legalDaysOffset),
    };
  });
}

export interface ClockHealthMetrics {
  overallStatus: 'ON_TRACK' | 'SLA_AT_RISK' | 'SLA_BREACHED' | 'LEGAL_BREACHED';
  activeTaskCount: number;
  completedTaskCount: number;
  totalTaskCount: number;
  progressPct: number;
  breachedSlaTasks: number;
  breachedLegalTasks: number;
  bottleneckArea: string | null;
  nextSlaDueAt: string | null;
  nextLegalDueAt: string | null;
}

export function computeProcessDualClockSummary(
  tasks: Array<{
    areaCode: string;
    status: string;
    slaDueAt: Date | null;
    legalDueAt: Date | null;
  }>,
  now = new Date(),
): ClockHealthMetrics {
  const totalTaskCount = tasks.length;
  const completedTaskCount = tasks.filter((t) => t.status === 'COMPLETED').length;
  const activeTasks = tasks.filter((t) => t.status === 'IN_PROGRESS' || t.status === 'RETURNED');

  let breachedSlaTasks = 0;
  let breachedLegalTasks = 0;
  let atRiskSla = false;
  let bottleneckArea: string | null = null;
  let earliestSla: Date | null = null;
  let earliestLegal: Date | null = null;

  const nowMs = now.getTime();
  const sixHoursMs = 6 * 60 * 60 * 1000;

  for (const t of activeTasks) {
    if (t.slaDueAt) {
      if (!earliestSla || t.slaDueAt < earliestSla) earliestSla = t.slaDueAt;
      if (t.slaDueAt.getTime() < nowMs) {
        breachedSlaTasks += 1;
        if (!bottleneckArea) bottleneckArea = t.areaCode;
      } else if (t.slaDueAt.getTime() - nowMs <= sixHoursMs) {
        atRiskSla = true;
        if (!bottleneckArea) bottleneckArea = t.areaCode;
      }
    }
    if (t.legalDueAt) {
      if (!earliestLegal || t.legalDueAt < earliestLegal) earliestLegal = t.legalDueAt;
      if (t.legalDueAt.getTime() < nowMs) {
        breachedLegalTasks += 1;
        if (!bottleneckArea) bottleneckArea = t.areaCode;
      }
    }
  }

  if (!bottleneckArea && activeTasks.length > 0) {
    bottleneckArea = activeTasks[0].areaCode;
  }

  let overallStatus: ClockHealthMetrics['overallStatus'] = 'ON_TRACK';
  if (breachedLegalTasks > 0) {
    overallStatus = 'LEGAL_BREACHED';
  } else if (breachedSlaTasks > 0) {
    overallStatus = 'SLA_BREACHED';
  } else if (atRiskSla) {
    overallStatus = 'SLA_AT_RISK';
  }

  return {
    overallStatus,
    activeTaskCount: activeTasks.length,
    completedTaskCount,
    totalTaskCount,
    progressPct: totalTaskCount > 0 ? Math.round((completedTaskCount / totalTaskCount) * 100) : 0,
    breachedSlaTasks,
    breachedLegalTasks,
    bottleneckArea,
    nextSlaDueAt: earliestSla ? earliestSla.toISOString() : null,
    nextLegalDueAt: earliestLegal ? earliestLegal.toISOString() : null,
  };
}