import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  cpcCatalog,
  normativeRules,
  normativeVersions,
  onboardingRequirements,
  plans,
} from './schema.ts';

let catalogSeedPromise: Promise<void> | null = null;

export async function runCatalogSeed(force = false): Promise<void> {
  if (!force) {
    const [{ value: planCount }] = await db.select({ value: count() }).from(plans);
    const [{ value: reqCount }] = await db.select({ value: count() }).from(onboardingRequirements);
    if (planCount >= 6 && reqCount >= 11) {
      return;
    }
  }

  // 1. Versión normativa vigente (Reforma LOSNCP Oct 2025 + DE 193 + DE 461 Jul 2026)
  const [version] = await db
    .insert(normativeVersions)
    .values({
      code: 'LOSNCP-2025-10-DE461-2026',
      title: 'LOSNCP Reformada (Oct 2025) + RGLOSNCP (DE 193 y DE 461 Jul 2026)',
      effectiveFrom: new Date('2026-07-30T00:00:00Z'),
      summary:
        'Marco vigente post-reforma: Ínfima fija USD 10.000 (incluye consultoría), eliminación de Menor Cuantía y Cotización, Perfil de Integridad, retención 0,4% >= USD 1M y Consultas Preliminares al Mercado.',
      isCurrent: true,
    })
    .onConflictDoUpdate({
      target: normativeVersions.code,
      set: { isCurrent: true },
    })
    .returning();

  // 2. Reglas normativas literales base
  const baseRules: Array<Omit<typeof normativeRules.$inferInsert, 'normativeVersionId'>> = [
    {
      ruleCode: 'INFIMA-UMBRAL-10K',
      phase: 'PREPARATORIA',
      procedureType: 'INFIMA_CUANTIA',
      level: 'LEGAL',
      citation: 'LOSNCP Art. 50 (Ref. RO 140, 07-oct-2025) y RGLOSNCP (DE 193)',
      literalText:
        'La ínfima cuantía aplica para bienes, servicios (incluidos de consultoría) y obras cuyo valor sea igual o inferior a USD 10.000 sin IVA y que no consten en el Catálogo Electrónico.',
      whatProceeds:
        'Contrataciones puntuales ≤ USD 10.000 sin IVA, incluida consultoría menor, siempre que no exista fraccionamiento anual.',
      whatDoesNotProceed:
        'Dividir compras recurrentes para evadir Subasta Inversa o Concurso Público, ni usar fórmula histórica del PIE.',
      isBlocking: true,
    },
    {
      ruleCode: 'SOD-SEPARACION-NCI',
      phase: 'CONTRACTUAL',
      procedureType: null,
      level: 'LEGAL',
      citation: 'Normas de Control Interno CGE (Acuerdo 004-CG-2023) NCI 401-01 y RGLOSNCP (DE 193)',
      literalText:
        'Las funciones de autorización, ejecución, registro y custodia deben recaer en servidores distintos. En recepción interviene obligatoriamente el Administrador del Contrato y un técnico que no haya intervenido en la ejecución (más Guardalmacén en bienes).',
      whatProceeds:
        'Designar servidores independientes por rol en cada expediente; en entidades con menos de 3 servidores, documentar excepción motivada.',
      whatDoesNotProceed:
        'Acumular Administrador de Contrato y Guardalmacén, o asignar como Técnico de Recepción a quien ejecutó o fiscalizó el contrato.',
      isBlocking: true,
    },
    {
      ruleCode: 'GEN-LISTA-BLANCA-CPC',
      phase: 'PREPARATORIA',
      procedureType: 'GIRO_ESPECIFICO_NEGOCIO',
      level: 'LEGAL',
      citation: 'LOSNCP Art. 2 num. 8 y RGLOSNCP (DE 193 / DE 461)',
      literalText:
        'El Giro Específico del Negocio aplica únicamente a empresas públicas en riesgo de competencia, sobre los códigos CPC Nivel 9 autorizados por el SERCOP y con Reglamento Interno remitido al Portal en el término improrrogable de 30 días.',
      whatProceeds:
        'Contratar vía GEN exclusivamente los CPC Nivel 9 incluidos en la resolución SERCOP vigente y publicar todas las fases.',
      whatDoesNotProceed:
        'Tramitar bienes o servicios de giro común (limpieza, papelería, mobiliario) bajo GEN o sin reglamento interno publicado.',
      isBlocking: true,
    },
    {
      ruleCode: 'DE461-RETENCION-04',
      phase: 'CONTRACTUAL',
      procedureType: null,
      level: 'LEGAL',
      citation: 'Decreto Ejecutivo N.° 461 (RO 337, 30-jul-2026)',
      literalText:
        'En contratos u órdenes de compra iguales o superiores a USD 1.000.000,00, la entidad contratante debe retener el 0,4% del valor neto de cada factura o planilla sin incluir impuestos a favor del SERCOP.',
      whatProceeds:
        'Incorporar y calcular automáticamente la retención del 0,4% en cada planilla/factura de contratos ≥ USD 1.000.000.',
      whatDoesNotProceed:
        'Omitir o retrasar la transferencia de esta contribución, lo que genera responsabilidad administrativa, civil o penal.',
      isBlocking: true,
    },
    {
      ruleCode: 'PAGOS-MORA-ENTIDAD',
      phase: 'CONTRACTUAL',
      procedureType: null,
      level: 'LEGAL',
      citation: 'RGLOSNCP (Decreto Ejecutivo N.° 193, oct-2025)',
      literalText:
        'El Administrador del Contrato es responsable de tramitar y dar seguimiento al pago en los plazos estipulados. Si la entidad incumple los tiempos de pago, no podrá exigir al contratista el cumplimiento de sus obligaciones hasta regularizarse.',
      whatProceeds:
        'Controlar el plazo contractual de trámite de pago desde el ingreso del entregable y activar alertas preventivas a Financiero/Tesorería.',
      whatDoesNotProceed:
        'Imponer multas o exigir entregas mientras la entidad mantiene pagos vencidos injustificadamente.',
      isBlocking: true,
    },
  ];

  for (const rule of baseRules) {
    await db
      .insert(normativeRules)
      .values({ ...rule, normativeVersionId: version.id })
      .onConflictDoNothing();
  }

  // 3. Planes modulares (Bottom-Up "Mi Puesto", Institucional, Proveedor, Consultor Multi-RUC)
  const basePlans: Array<typeof plans.$inferInsert> = [
    {
      code: 'MI_PUESTO_ADMIN',
      name: 'Mi Puesto — Administrador de Contrato',
      description: 'Para funcionarios que administran contratos y necesitan control legal, multas y pagos.',
      audience: 'PUBLIC_SERVANT',
      billingCycle: 'MONTHLY',
      priceUsd: '19.00',
      entitlementsJson: {
        'mod.admin_contrato': true,
        'mod.doble_reloj': true,
        'mod.normativa_literal': true,
        'mod.plantillas_base': true,
        'limit.max_processes': 25,
      },
    },
    {
      code: 'MI_PUESTO_REQUIRENTE',
      name: 'Mi Puesto — Área Requirente',
      description: 'Para analistas requirentes: asistente CPC, TDR, Informe de Necesidad y Estudio de Mercado.',
      audience: 'PUBLIC_SERVANT',
      billingCycle: 'MONTHLY',
      priceUsd: '19.00',
      entitlementsJson: {
        'mod.requirente': true,
        'mod.cpc_asistente': true,
        'mod.normativa_literal': true,
        'mod.plantillas_base': true,
        'limit.max_processes': 25,
      },
    },
    {
      code: 'MI_PUESTO_COMPRAS',
      name: 'Mi Puesto — Compras Públicas',
      description: 'Para operadores de compras: validación de expedientes, pliegos, CPC y anti-fraccionamiento.',
      audience: 'PUBLIC_SERVANT',
      billingCycle: 'MONTHLY',
      priceUsd: '24.00',
      entitlementsJson: {
        'mod.compras': true,
        'mod.cpc_asistente': true,
        'mod.template_antivirus': true,
        'mod.normativa_literal': true,
        'limit.max_processes': 50,
      },
    },
    {
      code: 'INSTITUCIONAL_MULTIAREA',
      name: 'Institucional Multi-Área (EP / GAD / Entidades)',
      description:
        'Licencia organizacional completa (contratable anual o vía Ínfima): SoD, GEN, Antivirus y Auditoría CGE.',
      audience: 'ENTITY',
      billingCycle: 'ANNUAL',
      priceUsd: '2400.00',
      entitlementsJson: {
        'mod.requirente': true,
        'mod.compras': true,
        'mod.admin_contrato': true,
        'mod.sod_multiarea': true,
        'mod.gen_governance': true,
        'mod.template_antivirus': true,
        'mod.doble_reloj': true,
        'mod.auditoria_cge': true,
        'limit.max_users': 100,
        'limit.max_processes': 1000,
      },
    },
    {
      code: 'PROVEEDOR_PRO',
      name: 'Proveedor / Oferente Pro',
      description:
        'Para oferentes del Estado: Bóveda de habilitantes, análisis de Pliegos/TDR y cruce de CPCs RUP.',
      audience: 'SUPPLIER',
      billingCycle: 'MONTHLY',
      priceUsd: '29.00',
      entitlementsJson: {
        'mod.supplier_vault': true,
        'mod.supplier_bid_analyzer': true,
        'mod.normativa_literal': true,
        'limit.max_rucs': 1,
        'limit.monthly_bid_credits': 20,
      },
    },
    {
      code: 'CONSULTOR_MULTI_RUC',
      name: 'Consultor Multi-RUC',
      description: 'Para consultores que asesoran a varias empresas proveedoras con aislamiento total por RUC.',
      audience: 'CONSULTANT_MULTI_RUC',
      billingCycle: 'MONTHLY',
      priceUsd: '89.00',
      entitlementsJson: {
        'mod.supplier_vault': true,
        'mod.supplier_bid_analyzer': true,
        'mod.multi_ruc_isolation': true,
        'mod.normativa_literal': true,
        'limit.max_rucs': 15,
        'limit.monthly_bid_credits': 100,
      },
    },
  ];

  for (const plan of basePlans) {
    await db
      .insert(plans)
      .values(plan)
      .onConflictDoUpdate({
        target: plans.code,
        set: {
          name: plan.name,
          description: plan.description,
          priceUsd: plan.priceUsd,
          entitlementsJson: plan.entitlementsJson,
        },
      });
  }

  // 4. Matriz completa de Onboarding Documental (Obligatorio vs Opcional por modo y rol)
  const onboardingMatrix: Array<typeof onboardingRequirements.$inferInsert> = [
    // ENTIDAD MULTI-ÁREA
    {
      code: 'ENT_GEN_RESOLUCION_CPCS',
      targetMode: 'ENTITY_MULTIAREA',
      roleScope: null,
      title: 'Resolución SERCOP GEN + Lista CPC Nivel 9 + Reglamento Interno',
      description:
        'Solo para Empresas Públicas con Giro Específico. Incluye verificación de publicación del reglamento dentro de los 30 días.',
      severity: 'REQUIRED_BLOCKING',
      unlockedCapabilities: ['carril.giro_especifico_negocio'],
      warningWhenMissing:
        'El carril de Giro Específico de Negocio (GEN) permanece bloqueado; la entidad opera exclusivamente bajo Régimen Común.',
    },
    {
      code: 'ENT_ESTATUTO_DELEGACIONES',
      targetMode: 'ENTITY_MULTIAREA',
      roleScope: 'JURIDICO',
      title: 'Estatuto Orgánico y Resoluciones de Delegación de Firma',
      description: 'Define qué áreas suscriben resoluciones, inicios y contratos según cuantía.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['validacion.delegaciones_firma'],
      warningWhenMissing:
        'Sin resoluciones de delegación cargadas, toda autorización se asignará por defecto a la Máxima Autoridad.',
    },
    {
      code: 'ENT_POLITICAS_INTERNAS',
      targetMode: 'ENTITY_MULTIAREA',
      roleScope: 'JURIDICO',
      title: 'Políticas y Reglamentos Internos de Contratación',
      description: 'Permite etiquetar requisitos internos (Política Interna) separándolos de la LOSNCP.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['flujo.politicas_internas_etiquetadas'],
      warningWhenMissing:
        'Sin políticas internas registradas, toda devolución deberá sustentarse únicamente en artículos de la LOSNCP o Reglamento.',
    },
    {
      code: 'ENT_PAC_VIGENTE',
      targetMode: 'ENTITY_MULTIAREA',
      roleScope: 'PLANIFICACION_PAC',
      title: 'Plan Anual de Contratación (PAC) Vigente',
      description: 'Base del ejercicio fiscal para validar existencia de partida/CPC antes de iniciar.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['validacion.cruce_pac'],
      warningWhenMissing:
        'Sin PAC cargado, la verificación de inclusión en PAC queda bajo confirmación manual del área de Planificación.',
    },
    {
      code: 'ENT_PLANTILLAS_ISO',
      targetMode: 'ENTITY_MULTIAREA',
      roleScope: 'COMPRAS_PUBLICAS',
      title: 'Plantillas Institucionales (.docx / .xlsx) con códigos ISO',
      description: 'Formatos propios de la entidad que pasarán por el Antivirus Normativo antes de generar documentos.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['docs.exportacion_membrete_propio'],
      warningWhenMissing:
        'Se generarán documentos con las plantillas base actualizadas a 2025/2026 hasta cargar tus formatos con membrete institucional.',
    },
    {
      code: 'ENT_CERTIFICACIONES_SERCOP',
      targetMode: 'ENTITY_MULTIAREA',
      roleScope: 'COMPRAS_PUBLICAS',
      title: 'Registro de Certificaciones SERCOP de Operadores',
      description: 'Controla la vigencia de la certificación obligatoria del personal asignado a expedientes.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['sod.alerta_certificacion_sercop'],
      warningWhenMissing:
        'Sin certificaciones registradas, el motor SoD no podrá advertir si un operador tiene su certificación SERCOP caducada.',
    },

    // MODO INDIVIDUAL "MI PUESTO" — ADMINISTRADOR DE CONTRATO
    {
      code: 'IND_ADMIN_CONTRATO_DESIGNACION',
      targetMode: 'INDIVIDUAL_SERVANT',
      roleScope: 'ADMINISTRADOR_CONTRATO',
      title: 'Contrato / Orden de Compra y Oficio de Designación',
      description: 'Monto, plazo, forma de pago, garantías y fecha de notificación de designación.',
      severity: 'REQUIRED_BLOCKING',
      unlockedCapabilities: ['calculo.plazos_multas', 'calculo.retencion_04'],
      warningWhenMissing:
        'Obligatorio para calcular vencimientos, garantías, multas correctivas y retención del 0,4% (contratos >= USD 1M).',
    },
    {
      code: 'IND_ADMIN_CERT_SERCOP_MANUAL',
      targetMode: 'INDIVIDUAL_SERVANT',
      roleScope: 'ADMINISTRADOR_CONTRATO',
      title: 'Certificación SERCOP propia y Manual de Pagos (opcional)',
      description: 'Aporta alertas sobre tus plazos internos institucionales de pago y vigencia de certificación.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['alertas.sla_pagos_entidad', 'alertas.certificacion_sercop'],
      warningWhenMissing:
        'Operando únicamente bajo plazos contractuales y LOSNCP/DE 193; no se aplican SLAs internos de tu entidad mientras no se carguen.',
    },

    // MODO INDIVIDUAL "MI PUESTO" — ÁREA REQUIRENTE
    {
      code: 'IND_REQ_BASE_NECESIDAD',
      targetMode: 'INDIVIDUAL_SERVANT',
      roleScope: 'REQUIRENTE',
      title: 'Ficha de Unidad Requirente y Presupuesto Estimado Base',
      description: 'Identificación de tu área requirente y unidad de gasto para estructurar TDR e Informes.',
      severity: 'REQUIRED_BLOCKING',
      unlockedCapabilities: ['docs.informe_necesidad_tdr'],
      warningWhenMissing:
        'Necesario para prellenar encabezados, firmas de elaboración y cálculo de umbral de procedimiento.',
    },
    {
      code: 'IND_REQ_PAC_HISTORICO',
      targetMode: 'INDIVIDUAL_SERVANT',
      roleScope: 'REQUIRENTE',
      title: 'Extracto PAC de tu área / Plantilla ISO propia (opcional)',
      description: 'Mejora el cruce contra el PAC y permite exportar con tu formato interno.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['radar.acumulado_pac_area'],
      warningWhenMissing:
        'El radar anti-fraccionamiento contabilizará solo los procesos registrados en tu puesto, no el acumulado total de la entidad.',
    },

    // MODO INDIVIDUAL "MI PUESTO" — COMPRAS PÚBLICAS
    {
      code: 'IND_COMPRAS_CERT_SERCOP',
      targetMode: 'INDIVIDUAL_SERVANT',
      roleScope: 'COMPRAS_PUBLICAS',
      title: 'Certificación SERCOP de Operador SNCP',
      description: 'Número y fecha de vigencia de tu acreditación obligatoria como operador.',
      severity: 'REQUIRED_BLOCKING',
      unlockedCapabilities: ['operacion.compras_publicas'],
      warningWhenMissing:
        'Requerida por la reforma 2025 para validar tu actuación como operador del Sistema Nacional de Contratación Pública.',
    },
    {
      code: 'IND_COMPRAS_PLANTILLAS_POLITICAS',
      targetMode: 'INDIVIDUAL_SERVANT',
      roleScope: 'COMPRAS_PUBLICAS',
      title: 'Plantillas de Pliegos / Resoluciones y Manual Interno (opcional)',
      description: 'Habilita el Antivirus Normativo sobre tus formatos propios de la unidad de compras.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['docs.antivirus_plantillas_propias'],
      warningWhenMissing:
        'Operando con modelos base actualizados a 2025/2026 sin verificación de códigos ISO locales.',
    },

    // PROVEEDOR / OFERENTE (Y CADA RUC EN CONSULTOR MULTI-RUC)
    {
      code: 'SUP_RUP_CPCS',
      targetMode: 'SUPPLIER',
      roleScope: null,
      title: 'RUP Habilitado y Listado de CPCs Registrados',
      description: 'Listado de códigos CPC Nivel 9 habilitados en tu RUP para cruce automático contra Pliegos y TDR.',
      severity: 'REQUIRED_BLOCKING',
      unlockedCapabilities: ['analisis.cruce_cpc_rup', 'oferta.armado_paquete'],
      warningWhenMissing:
        'Bloquea el cruce automático de habilitación por CPC en la Mesa de Análisis de Pliegos y TDR.',
    },
    {
      code: 'SUP_RUC_PERFIL_INTEGRIDAD',
      targetMode: 'SUPPLIER',
      roleScope: null,
      title: 'RUC Vigente y Formulario de Perfil de Integridad (SERCOP 2026)',
      description: 'Habilitante transversal obligatorio exigido en los modelos vigentes de oferta.',
      severity: 'REQUIRED_BLOCKING',
      unlockedCapabilities: ['oferta.cierre_habilitante'],
      warningWhenMissing:
        'No podrás cerrar el paquete de oferta listo para SOCE sin RUC y Perfil de Integridad vigentes.',
    },
    {
      code: 'SUP_SRI_IESS',
      targetMode: 'SUPPLIER',
      roleScope: null,
      title: 'Certificados de Cumplimiento Tributario (SRI) y Patronal (IESS)',
      description: 'Documentos con vigencia corta; generan alertas automáticas antes de caducar.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['alertas.caducidad_sri_iess'],
      warningWhenMissing:
        'Puedes analizar pliegos, pero la oferta mostrará alerta de verificación pendiente de SRI e IESS.',
    },
    {
      code: 'SUP_NOMBRAMIENTO_EXPERIENCIA',
      targetMode: 'SUPPLIER',
      roleScope: null,
      title: 'Nombramiento / Representación Legal, Estados Financieros y Actas de Experiencia',
      description: 'Respaldos técnicos y financieros reutilizables para validar requisitos mínimos del TDR.',
      severity: 'OPTIONAL_ADVISORY',
      unlockedCapabilities: ['boveda.cruce_automatico_tdr'],
      warningWhenMissing:
        'Cuando un TDR exija experiencia específica o patrimonio mínimo, el checklist lo marcará como respaldo pendiente.',
    },
  ];

  for (const req of onboardingMatrix) {
    await db
      .insert(onboardingRequirements)
      .values(req)
      .onConflictDoUpdate({
        target: onboardingRequirements.code,
        set: {
          targetMode: req.targetMode,
          roleScope: req.roleScope,
          title: req.title,
          description: req.description,
          severity: req.severity,
          unlockedCapabilities: req.unlockedCapabilities,
          warningWhenMissing: req.warningWhenMissing,
        },
      });
  }

  // 5. Catálogo CPC Nivel 9 inicial
  const starterCpcs: Array<typeof cpcCatalog.$inferInsert> = [
    {
      code: '321292011',
      parentCode5: '32129',
      description: 'Papel bond tamaño A4 de 75 gramos (suministros de oficina)',
      isCatalogoElectronico: true,
      isRestricted: false,
      requiresDesbloqueoFlow: true,
      isNormalized: true,
      isConsultoria: false,
    },
    {
      code: '452210011',
      parentCode5: '45221',
      description: 'Computadores portátiles y estaciones de trabajo de uso corporativo',
      isCatalogoElectronico: true,
      isRestricted: true,
      requiresDesbloqueoFlow: true,
      isNormalized: true,
      isConsultoria: false,
    },
    {
      code: '871410011',
      parentCode5: '87141',
      description: 'Servicios de mantenimiento preventivo y correctivo de vehículos institucionales',
      isCatalogoElectronico: false,
      isRestricted: false,
      requiresDesbloqueoFlow: false,
      isNormalized: true,
      isConsultoria: false,
    },
    {
      code: '831410011',
      parentCode5: '83141',
      description: 'Servicios de consultoría en tecnologías de información y desarrollo de software',
      isCatalogoElectronico: false,
      isRestricted: false,
      requiresDesbloqueoFlow: false,
      isNormalized: false,
      isConsultoria: true,
    },
    {
      code: '853300011',
      parentCode5: '85330',
      description: 'Servicios generales de limpieza y mantenimiento de instalaciones públicas',
      isCatalogoElectronico: true,
      isRestricted: false,
      requiresDesbloqueoFlow: true,
      isNormalized: true,
      isConsultoria: false,
    },
    {
      code: '842200011',
      parentCode5: '84220',
      description: 'Servicios de conectividad, enlace de datos y telecomunicaciones empresariales',
      isCatalogoElectronico: false,
      isRestricted: false,
      requiresDesbloqueoFlow: false,
      isNormalized: true,
      isConsultoria: false,
    },
  ];

  for (const cpc of starterCpcs) {
    await db
      .insert(cpcCatalog)
      .values(cpc)
      .onConflictDoUpdate({
        target: cpcCatalog.code,
        set: {
          description: cpc.description,
          isCatalogoElectronico: cpc.isCatalogoElectronico,
          isRestricted: cpc.isRestricted,
          requiresDesbloqueoFlow: cpc.requiresDesbloqueoFlow,
        },
      });
  }
}

export async function ensureCatalogSeeded(): Promise<void> {
  if (!catalogSeedPromise) {
    catalogSeedPromise = runCatalogSeed(false).catch((err) => {
      catalogSeedPromise = null;
      throw err;
    });
  }
  return catalogSeedPromise;
}