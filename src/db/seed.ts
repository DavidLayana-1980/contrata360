import * as dotenv from 'dotenv';
import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  cpcCatalog,
  normativeRules,
  normativeVersions,
  onboardingRequirements,
  plans,
} from './schema.ts';

dotenv.config();

async function seed() {
  console.log('Iniciando carga inicial (seed) de NormaPublica EC...');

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

  const baseRules = [
    {
      ruleCode: 'INFIMA-UMBRAL-10K',
      phase: 'PREPARATORIA' as const,
      procedureType: 'INFIMA_CUANTIA' as const,
      level: 'LEGAL' as const,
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
      phase: 'CONTRACTUAL' as const,
      procedureType: null,
      level: 'LEGAL' as const,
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
      phase: 'PREPARATORIA' as const,
      procedureType: 'GIRO_ESPECIFICO_NEGOCIO' as const,
      level: 'LEGAL' as const,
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
      phase: 'CONTRACTUAL' as const,
      procedureType: null,
      level: 'LEGAL' as const,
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
      phase: 'CONTRACTUAL' as const,
      procedureType: null,
      level: 'LEGAL' as const,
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

  const basePlans: Array<typeof plans.$inferInsert> = [
    {
      code: 'MI_PUESTO_ADMIN',
      name: 'Mi Puesto — Administrador de Contrato',
      description: 'Licencia individual para funcionarios que administran contratos públicos.',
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
      description: 'Asistente de CPC, Informe de Necesidad, TDR, Estudio de Mercado y alertas.',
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
      code: 'INSTITUCIONAL_MULTIAREA',
      name: 'Institucional Multi-Área (EP / GAD / Entidades)',
      description:
        'Flujo completo con segregación SoD, Gobierno GEN, Antivirus Normativo y Auditoría CGE.',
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
        'Bóveda de habilitantes, Mesa de Análisis de Pliegos/TDR, cruce de CPCs RUP y seguimiento.',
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
      description: 'Gestión aislada de múltiples empresas proveedoras desde una sola consola.',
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

  const onboardingMatrix = [
    {
      code: 'ENT_GEN_RESOLUCION_CPCS',
      targetMode: 'ENTITY_MULTIAREA' as const,
      roleScope: null,
      title: 'Resolución SERCOP GEN + Lista CPC Nivel 9 + Reglamento Interno',
      description:
        'Autorización vigente del SERCOP y constancia de publicación del reglamento GEN dentro de los 30 días.',
      severity: 'REQUIRED_BLOCKING' as const,
      unlockedCapabilities: ['carril.giro_especifico_negocio'],
      warningWhenMissing:
        'El carril de Giro Específico de Negocio (GEN) permanece bloqueado; la entidad operará solo bajo Régimen Común.',
    },
    {
      code: 'ENT_PAC_VIGENTE',
      targetMode: 'ENTITY_MULTIAREA' as const,
      roleScope: 'PLANIFICACION_PAC' as const,
      title: 'Plan Anual de Contratación (PAC) Vigente',
      description: 'Archivo o matriz PAC del ejercicio fiscal para validar existencia en planificación.',
      severity: 'OPTIONAL_ADVISORY' as const,
      unlockedCapabilities: ['validacion.cruce_pac'],
      warningWhenMissing:
        'Sin PAC cargado, la verificación de inclusión en PAC deberá validarse manualmente en cada proceso.',
    },
    {
      code: 'ENT_POLITICAS_INTERNAS',
      targetMode: 'ENTITY_MULTIAREA' as const,
      roleScope: 'JURIDICO' as const,
      title: 'Estatuto Orgánico, Delegaciones y Políticas Internas',
      description: 'Respaldo para etiquetar requisitos internos (Política Interna 🟨) sin confundirlos con la ley.',
      severity: 'OPTIONAL_ADVISORY' as const,
      unlockedCapabilities: ['flujo.politicas_internas_etiquetadas'],
      warningWhenMissing:
        'Sin políticas internas cargadas, toda devolución deberá fundamentarse exclusivamente en normativa LOSNCP/Reglamento.',
    },
    {
      code: 'ENT_PLANTILLAS_ISO',
      targetMode: 'ENTITY_MULTIAREA' as const,
      roleScope: 'COMPRAS_PUBLICAS' as const,
      title: 'Plantillas Institucionales (.docx / .xlsx)',
      description: 'Formatos propios con membrete y código ISO para pasar por el Antivirus Normativo.',
      severity: 'OPTIONAL_ADVISORY' as const,
      unlockedCapabilities: ['docs.exportacion_membrete_propio'],
      warningWhenMissing:
        'Se utilizarán plantillas base estándar actualizadas a la reforma 2025/2026 hasta cargar formatos institucionales.',
    },
    {
      code: 'IND_ADMIN_CONTRATO_DESIGNACION',
      targetMode: 'INDIVIDUAL_SERVANT' as const,
      roleScope: 'ADMINISTRADOR_CONTRATO' as const,
      title: 'Contrato / Orden de Compra y Oficio de Designación',
      description: 'Datos esenciales (monto, plazo, forma de pago, garantías y fecha de inicio de administración).',
      severity: 'REQUIRED_BLOCKING' as const,
      unlockedCapabilities: ['calculo.plazos_multas', 'calculo.retencion_04'],
      warningWhenMissing:
        'Obligatorio para calcular plazos contractuales, alertas de garantías, multas y retención del 0,4%.',
    },
    {
      code: 'IND_ADMIN_CERT_SERCOP_MANUAL',
      targetMode: 'INDIVIDUAL_SERVANT' as const,
      roleScope: 'ADMINISTRADOR_CONTRATO' as const,
      title: 'Certificación SERCOP propia y Manual de Pagos (opcional)',
      description: 'Mejora alertas de vigencia personal y tiempos internos de pago de tu entidad.',
      severity: 'OPTIONAL_ADVISORY' as const,
      unlockedCapabilities: ['alertas.sla_pagos_entidad', 'alertas.certificacion_sercop'],
      warningWhenMissing:
        'Operando únicamente bajo plazos contractuales y LOSNCP/DE 193; sin validaciones de política interna de tu entidad.',
    },
    {
      code: 'SUP_RUP_CPCS',
      targetMode: 'SUPPLIER' as const,
      roleScope: null,
      title: 'RUP Habilitado y Listado de CPCs Registrados',
      description: 'Indispensable para cruzar automáticamente si tu RUC puede ofertar en el CPC del TDR.',
      severity: 'REQUIRED_BLOCKING' as const,
      unlockedCapabilities: ['analisis.cruce_cpc_rup', 'oferta.armado_paquete'],
      warningWhenMissing:
        'Bloquea la validación automática de habilitación por CPC al analizar pliegos y TDR.',
    },
    {
      code: 'SUP_RUC_PERFIL_INTEGRIDAD',
      targetMode: 'SUPPLIER' as const,
      roleScope: null,
      title: 'RUC Vigente y Formulario de Perfil de Integridad',
      description: 'Requisitos habilitantes transversales exigidos en los modelos vigentes SERCOP 2026.',
      severity: 'REQUIRED_BLOCKING' as const,
      unlockedCapabilities: ['oferta.cierre_habilitante'],
      warningWhenMissing:
        'No podrás cerrar un paquete de oferta listo para SOCE sin RUC y Perfil de Integridad vigentes.',
    },
    {
      code: 'SUP_SRI_IESS_EXPERIENCIA',
      targetMode: 'SUPPLIER' as const,
      roleScope: null,
      title: 'Certificados SRI, IESS, Nombramiento y Actas de Experiencia',
      description: 'Documentos con caducidad periódica y respaldos técnicos reutilizables en ofertas.',
      severity: 'OPTIONAL_ADVISORY' as const,
      unlockedCapabilities: ['boveda.cruce_automatico_tdr', 'alertas.caducidad_habilitantes'],
      warningWhenMissing:
        'Puedes analizar pliegos, pero la Mesa de Análisis marcará en rojo los respaldos exigidos que falten en tu bóveda.',
    },
  ];

  for (const req of onboardingMatrix) {
    await db
      .insert(onboardingRequirements)
      .values(req)
      .onConflictDoUpdate({
        target: onboardingRequirements.code,
        set: {
          title: req.title,
          description: req.description,
          severity: req.severity,
          unlockedCapabilities: req.unlockedCapabilities,
          warningWhenMissing: req.warningWhenMissing,
        },
      });
  }

  const starterCpcs = [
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

  const totalRules = await db
    .select()
    .from(normativeRules)
    .where(eq(normativeRules.normativeVersionId, version.id));

  console.log(
    `Seed completado: versión ${version.code}, ${totalRules.length} reglas normativas, ${basePlans.length} planes, ${onboardingMatrix.length} requisitos de onboarding y ${starterCpcs.length} CPCs base.`,
  );
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Error ejecutando seed:', err);
    process.exit(1);
  });