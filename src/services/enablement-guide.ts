import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  bidAnalyses,
  organizations,
  supplierEnablementTrackers,
  supplierOfferPackages,
  supplierVaultItems,
} from '../db/schema.ts';
import { computeVaultItemEffectiveStatus, extractRupEnabledCpcs } from './pliego-analyzer.ts';
import { recordAuditEvent } from './entitlements.ts';
import { resolveVaultFolderForCategory } from './vault-folders.ts';

export type EnablementStepCode =
  | 'STEP_01_RUC_SRI'
  | 'STEP_02_CUMPLIMIENTO_SRI_IESS'
  | 'STEP_03_FIRMA_ELECTRONICA'
  | 'STEP_04_REGISTRO_RUP_SERCOP'
  | 'STEP_05_PERFIL_INTEGRIDAD'
  | 'STEP_06_BOVEDA_HABILITANTE'
  | 'STEP_07_PRIMERA_OFERTA_FIRMAEC';

export interface EnablementStepDefinition {
  code: EnablementStepCode;
  order: number;
  phase: 'SRI' | 'FIRMA_EC' | 'SERCOP_RUP' | 'SOCE_OFERTA';
  title: string;
  estimatedMinutes: number;
  summary: string;
  officialPortalLabel: string;
  officialPortalUrl: string;
  commonTrapWarning: string;
  checklistActions: string[];
  internalTargetTab: 'vault' | 'copilot' | 'bids';
  internalActionLabel: string;
}

export const ENABLEMENT_STEPS_CATALOG: EnablementStepDefinition[] = [
  {
    code: 'STEP_01_RUC_SRI',
    order: 1,
    phase: 'SRI',
    title: 'RUC activo y actividad económica concordante en el SRI',
    estimatedMinutes: 15,
    summary:
      'Verifica que tu RUC esté en estado ACTIVO y que tus actividades económicas declaradas ante el SRI correspondan con los bienes, servicios u obras que ofertarás al Estado.',
    officialPortalLabel: 'SRI en Línea (Consulta RUC)',
    officialPortalUrl: 'https://srienlinea.sri.gob.ec/',
    commonTrapWarning:
      'Causa #1 de abandono: inscribir el RUP con un RUC suspendido o sin la actividad económica CIIU que respalde los CPC que necesitas habilitar.',
    checklistActions: [
      'Confirma estado ACTIVO en el SRI y dirección de establecimiento actualizada.',
      'Revisa que tu actividad económica principal o secundaria cubra el objeto a ofertar.',
      'Descarga tu Certificado RUC actualizado y súbelo a la Carpeta 01 de la Bóveda.',
    ],
    internalTargetTab: 'vault',
    internalActionLabel: 'Revalidar SRI en Bóveda',
  },
  {
    code: 'STEP_02_CUMPLIMIENTO_SRI_IESS',
    order: 2,
    phase: 'SRI',
    title: 'Certificados de Cumplimiento Tributario (SRI) y Patronal (IESS) al día',
    estimatedMinutes: 10,
    summary:
      'Antes de registrarte en el RUP o presentar una oferta, debes constar sin obligaciones pendientes ni mora patronal en firme ante el SRI y el IESS.',
    officialPortalLabel: 'Portal IESS Empleadores',
    officialPortalUrl: 'https://www.iess.gob.ec/',
    commonTrapWarning:
      'Trampa frecuente: un valor mínimo en glosas o una planilla atrasada bloquea automáticamente la habilitación en el SOCE y descalifica la oferta.',
    checklistActions: [
      'Emite el Certificado de Cumplimiento Tributario en SRI en Línea (vigencia típica 30 días).',
      'Emite el Certificado de Cumplimiento de Obligaciones Patronales en el IESS (vigencia típica 30 días).',
      'Guarda ambos en la Carpeta 03 para activar el cálculo automático de vencimiento.',
    ],
    internalTargetTab: 'vault',
    internalActionLabel: 'Cargar SRI / IESS en Carpeta 03',
  },
  {
    code: 'STEP_03_FIRMA_ELECTRONICA',
    order: 3,
    phase: 'FIRMA_EC',
    title: 'Certificado de Firma Electrónica (.p12 / token) y App FirmaEC',
    estimatedMinutes: 25,
    summary:
      'En Ecuador toda oferta y formulario presentado en el SOCE debe suscribirse con firma electrónica vigente emitida por una entidad acreditada (BCE, Security Data, ANF, Consejo de la Judicatura o Uanataca) usando FirmaEC.',
    officialPortalLabel: 'Descarga Oficial FirmaEC (MINTEL)',
    officialPortalUrl: 'https://www.firmadigital.gob.ec/',
    commonTrapWarning:
      'Trampa frecuente: subir documentos firmados con imagen escaneada o volver a guardar el PDF después de firmarlo, lo que rompe el sello criptográfico y provoca rechazo inmediato.',
    checklistActions: [
      'Obtén o renueva tu archivo .p12 o token con cédula/RUC del Representante Legal.',
      'Instala la versión oficial vigente de FirmaEC en tu equipo.',
      'Prueba firmar un PDF y valídalo en nuestro Verificador Pre-SOCE FirmaEC.',
    ],
    internalTargetTab: 'copilot',
    internalActionLabel: 'Probar Verificador FirmaEC',
  },
  {
    code: 'STEP_04_REGISTRO_RUP_SERCOP',
    order: 4,
    phase: 'SERCOP_RUP',
    title: 'Registro Único de Proveedores (RUP) y selección de CPC Nivel 5/9',
    estimatedMinutes: 30,
    summary:
      'Completa el registro en el SOCE, selecciona con precisión tus códigos CPC de bienes/servicios/obras y descarga tu Certificado RUP en PDF para importarlo en Contrata 360.',
    officialPortalLabel: 'Portal SOCE / SERCOP',
    officialPortalUrl: 'https://www.compraspublicas.gob.ec/',
    commonTrapWarning:
      'Trampa frecuente: omitir un CPC Nivel 5/9 en el RUP. Si el proceso exige un CPC que no consta habilitado en tu RUP, el SOCE impide o descalifica tu participación.',
    checklistActions: [
      'Ingresa a compraspublicas.gob.ec y completa el registro de proveedor (persona natural o jurídica).',
      'Selecciona todos los CPC Nivel 5/9 concordantes con tu actividad del SRI.',
      'Descarga el Certificado RUP en PDF e impórtalo automáticamente en la Bóveda.',
    ],
    internalTargetTab: 'vault',
    internalActionLabel: 'Importar PDF RUP en Bóveda',
  },
  {
    code: 'STEP_05_PERFIL_INTEGRIDAD',
    order: 5,
    phase: 'SERCOP_RUP',
    title: 'Declaración de Perfil de Integridad y Beneficiario Final 2026',
    estimatedMinutes: 15,
    summary:
      'Con la normativa reformada (LOSNCP 2025 / RGLOSNCP DE 193), los oferentes deben mantener actualizada su declaración de integridad, inhabilidades y beneficiario final.',
    officialPortalLabel: 'Normativa SERCOP Vigente',
    officialPortalUrl: 'https://portal.compraspublicas.gob.ec/',
    commonTrapWarning:
      'Trampa frecuente: olvidar actualizar el Perfil de Integridad cada 180 días o no transparentar accionistas/beneficiario final cuando la entidad lo verifica.',
    checklistActions: [
      'Genera y firma la declaración vigente de Perfil de Integridad y no inhabilidades.',
      'Verifica que la nómina de socios/accionistas coincida con la Superintendencia de Compañías.',
      'Archiva el respaldo en la Carpeta 01 con recordatorio automático de 180 días.',
    ],
    internalTargetTab: 'vault',
    internalActionLabel: 'Registrar Perfil de Integridad',
  },
  {
    code: 'STEP_06_BOVEDA_HABILITANTE',
    order: 6,
    phase: 'SOCE_OFERTA',
    title: 'Armar Bóveda Reutilizable (Legal, Financiero y Experiencia)',
    estimatedMinutes: 20,
    summary:
      'Centraliza tus documentos permanentes y periódicos (Nombramiento, Impuesto a la Renta/Balances, Actas de Entrega-Recepción Definitivas y personal técnico) para no empezar desde cero en cada licitación.',
    officialPortalLabel: 'Superintendencia de Compañías',
    officialPortalUrl: 'https://www.supercias.gob.ec/',
    commonTrapWarning:
      'Trampa frecuente: buscar actas de experiencia o balances a último minuto antes del cierre de ofertas en el SOCE.',
    checklistActions: [
      'Carga el Nombramiento de Representante Legal en Carpeta 01 (si eres persona jurídica).',
      'Carga tu declaración de Impuesto a la Renta y Estados Financieros en Carpeta 04.',
      'Carga al menos 2 respaldos de experiencia (actas definitivas o facturas) en Carpeta 05.',
    ],
    internalTargetTab: 'vault',
    internalActionLabel: 'Completar 6 Carpetas',
  },
  {
    code: 'STEP_07_PRIMERA_OFERTA_FIRMAEC',
    order: 7,
    phase: 'SOCE_OFERTA',
    title: 'Preparar primera oferta desde Pliego PDF y verificar firma pre-SOCE',
    estimatedMinutes: 20,
    summary:
      'Sube el Pliego PDF del proceso que te interesa al Copiloto de Ofertas para extraer requisitos, generar los borradores de anexos en Word, firmarlos en PDF con FirmaEC y validar el paquete final antes de subirlo al SOCE.',
    officialPortalLabel: 'Buscador de Procesos SOCE',
    officialPortalUrl: 'https://www.compraspublicas.gob.ec/ProcesoContratacion/compras/',
    commonTrapWarning:
      'Trampa frecuente: enviar el archivo comprimido al SOCE con algún anexo sin firmar o superando los límites de tamaño por archivo.',
    checklistActions: [
      'Sube el Pliego PDF al Copiloto Pliego-a-Oferta para generar tus borradores de anexos.',
      'Completa valores económicos, exporta a PDF y firma cada documento con FirmaEC.',
      'Pasa el PDF o archivo .zip final por el Verificador FirmaEC antes de cargar al SOCE.',
    ],
    internalTargetTab: 'copilot',
    internalActionLabel: 'Ir al Copiloto Pliego-a-Oferta',
  },
];

export interface EnablementStepStateDto extends EnablementStepDefinition {
  autoCompleted: boolean;
  autoReason: string | null;
  manualCompleted: boolean;
  completed: boolean;
  notes: string;
}

export interface SupplierEnablementGuideDto {
  organizationId: number;
  organizationName: string;
  organizationRuc: string;
  completedCount: number;
  totalSteps: number;
  progressPct: number;
  remainingEstimatedMinutes: number;
  nextRecommendedStepCode: EnablementStepCode | null;
  nextRecommendedStepTitle: string | null;
  targetFirstBidDate: string | null;
  steps: EnablementStepStateDto[];
  updatedAt: string | null;
}

export async function getSupplierEnablementGuide(
  organizationId: number,
): Promise<SupplierEnablementGuideDto> {
  const [[org], [tracker], vaultItems, bids, offerPackages] = await Promise.all([
    db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
    db
      .select()
      .from(supplierEnablementTrackers)
      .where(eq(supplierEnablementTrackers.supplierOrgId, organizationId))
      .limit(1),
    db
      .select()
      .from(supplierVaultItems)
      .where(eq(supplierVaultItems.supplierOrgId, organizationId)),
    db
      .select({ id: bidAnalyses.id })
      .from(bidAnalyses)
      .where(eq(bidAnalyses.supplierOrgId, organizationId))
      .limit(1),
    db
      .select({ id: supplierOfferPackages.id, status: supplierOfferPackages.status })
      .from(supplierOfferPackages)
      .where(eq(supplierOfferPackages.supplierOrgId, organizationId)),
  ]);

  if (!org) {
    throw new Error('Organización proveedora no encontrada.');
  }

  const manualSet = new Set<string>(tracker?.completedStepCodesJson ?? []);
  const notesMap = tracker?.stepNotesJson ?? {};

  const validItems = vaultItems.filter(
    (item) => computeVaultItemEffectiveStatus(item.status, item.expiresAt) === 'VALID',
  );
  const validCategories = new Set(validItems.map((i) => i.category));
  const validFolders = new Set(
    validItems.map((i) => resolveVaultFolderForCategory(i.category, i.folderCode)),
  );
  const rupCpcs = extractRupEnabledCpcs(vaultItems);
  const hasSriActive = (org.sriStatus ?? '').toUpperCase() === 'ACTIVO';
  const hasVerifiedPackage = offerPackages.some((p) => p.status === 'FIRMAEC_VERIFIED');
  const hasAnyOfferOrBid = offerPackages.length > 0 || bids.length > 0;

  const autoEvaluators: Record<
    EnablementStepCode,
    { done: boolean; reason: string | null }
  > = {
    STEP_01_RUC_SRI: {
      done: hasSriActive || validCategories.has('RUC'),
      reason: hasSriActive
        ? `Detectado automáticamente: RUC ${org.ruc} ACTIVO en SRI.`
        : validCategories.has('RUC')
          ? 'Detectado automáticamente: respaldo RUC vigente en Bóveda.'
          : null,
    },
    STEP_02_CUMPLIMIENTO_SRI_IESS: {
      done: validCategories.has('SRI') && validCategories.has('IESS'),
      reason:
        validCategories.has('SRI') && validCategories.has('IESS')
          ? 'Detectado automáticamente: certificados SRI e IESS vigentes en Carpeta 03.'
          : null,
    },
    STEP_03_FIRMA_ELECTRONICA: {
      done: hasVerifiedPackage,
      reason: hasVerifiedPackage
        ? 'Detectado automáticamente: ya validaste un documento firmado en el Verificador FirmaEC.'
        : null,
    },
    STEP_04_REGISTRO_RUP_SERCOP: {
      done: validCategories.has('RUP') && rupCpcs.length > 0,
      reason:
        validCategories.has('RUP') && rupCpcs.length > 0
          ? `Detectado automáticamente: Certificado RUP vigente con ${rupCpcs.length} código(s) CPC habilitado(s).`
          : null,
    },
    STEP_05_PERFIL_INTEGRIDAD: {
      done: validCategories.has('PERFIL_INTEGRIDAD'),
      reason: validCategories.has('PERFIL_INTEGRIDAD')
        ? 'Detectado automáticamente: Perfil de Integridad vigente en Bóveda.'
        : null,
    },
    STEP_06_BOVEDA_HABILITANTE: {
      done: validFolders.size >= 3,
      reason:
        validFolders.size >= 3
          ? `Detectado automáticamente: ${validFolders.size} carpetas de Bóveda con respaldos vigentes.`
          : null,
    },
    STEP_07_PRIMERA_OFERTA_FIRMAEC: {
      done: hasVerifiedPackage || hasAnyOfferOrBid,
      reason: hasVerifiedPackage
        ? 'Detectado automáticamente: paquete de oferta verificado con FirmaEC.'
        : hasAnyOfferOrBid
          ? 'Detectado automáticamente: ya analizaste tu primer pliego/oferta en Contrata 360.'
          : null,
    },
  };

  const steps: EnablementStepStateDto[] = ENABLEMENT_STEPS_CATALOG.map((def) => {
    const auto = autoEvaluators[def.code];
    const manualCompleted = manualSet.has(def.code);
    const completed = auto.done || manualCompleted;
    return {
      ...def,
      autoCompleted: auto.done,
      autoReason: auto.reason,
      manualCompleted,
      completed,
      notes: notesMap[def.code] ?? '',
    };
  });

  const completedCount = steps.filter((s) => s.completed).length;
  const totalSteps = steps.length;
  const progressPct = Math.round((completedCount / totalSteps) * 100);
  const remainingEstimatedMinutes = steps
    .filter((s) => !s.completed)
    .reduce((acc, s) => acc + s.estimatedMinutes, 0);
  const nextStep = steps.find((s) => !s.completed) ?? null;

  return {
    organizationId: org.id,
    organizationName: org.name,
    organizationRuc: org.ruc,
    completedCount,
    totalSteps,
    progressPct,
    remainingEstimatedMinutes,
    nextRecommendedStepCode: nextStep?.code ?? null,
    nextRecommendedStepTitle: nextStep?.title ?? null,
    targetFirstBidDate: tracker?.targetFirstBidDate
      ? tracker.targetFirstBidDate.toISOString()
      : null,
    steps,
    updatedAt: tracker?.updatedAt ? tracker.updatedAt.toISOString() : null,
  };
}

export async function updateSupplierEnablementStep(params: {
  organizationId: number;
  userId: number;
  stepCode: EnablementStepCode;
  completed?: boolean;
  notes?: string;
  targetFirstBidDate?: string | null;
}): Promise<SupplierEnablementGuideDto> {
  const [existing] = await db
    .select()
    .from(supplierEnablementTrackers)
    .where(eq(supplierEnablementTrackers.supplierOrgId, params.organizationId))
    .limit(1);

  const nextCompleted = new Set<string>(existing?.completedStepCodesJson ?? []);
  if (params.completed === true) {
    nextCompleted.add(params.stepCode);
  } else if (params.completed === false) {
    nextCompleted.delete(params.stepCode);
  }

  const nextNotes: Record<string, string> = { ...(existing?.stepNotesJson ?? {}) };
  if (params.notes !== undefined) {
    const trimmed = params.notes.trim();
    if (trimmed) {
      nextNotes[params.stepCode] = trimmed;
    } else {
      delete nextNotes[params.stepCode];
    }
  }

  let nextTargetDate = existing?.targetFirstBidDate ?? null;
  if (params.targetFirstBidDate !== undefined) {
    if (!params.targetFirstBidDate) {
      nextTargetDate = null;
    } else {
      const parsed = new Date(params.targetFirstBidDate);
      if (!Number.isNaN(parsed.getTime())) {
        nextTargetDate = parsed;
      }
    }
  }

  const now = new Date();
  if (existing) {
    await db
      .update(supplierEnablementTrackers)
      .set({
        completedStepCodesJson: Array.from(nextCompleted),
        stepNotesJson: nextNotes,
        targetFirstBidDate: nextTargetDate,
        updatedByUserId: params.userId,
        updatedAt: now,
      })
      .where(eq(supplierEnablementTrackers.id, existing.id));
  } else {
    await db.insert(supplierEnablementTrackers).values({
      supplierOrgId: params.organizationId,
      completedStepCodesJson: Array.from(nextCompleted),
      stepNotesJson: nextNotes,
      targetFirstBidDate: nextTargetDate,
      updatedByUserId: params.userId,
      createdAt: now,
      updatedAt: now,
    });
  }

  await recordAuditEvent({
    organizationId: params.organizationId,
    actorUserId: params.userId,
    actorAreaCode: 'PROVEEDOR_OFERTAS',
    action: 'SUPPLIER_ENABLEMENT_STEP_UPDATED',
    entityType: 'supplier_enablement_tracker',
    entityId: String(params.organizationId),
    details: {
      stepCode: params.stepCode,
      completed: params.completed ?? null,
      hasNote: Boolean(nextNotes[params.stepCode]),
    },
  });

  return getSupplierEnablementGuide(params.organizationId);
}