import JSZip from 'jszip';
import type {
  ProcessSourceOfTruth,
  ServantInstitutionProfile,
  TemplateReconciliationBucketItem,
  TemplateReconciliationSnapshot,
} from '../db/schema.ts';
import {
  buildCleanDocxBuffer,
  extractTemplateVariables,
  renderDocxFromExistingTemplate,
} from './template-antivirus.ts';

export interface DictionaryVariableDef {
  key: string;
  legacyAlias?: string;
  domain:
    | 'Parámetros del Expediente'
    | 'Identidad Institucional'
    | 'Magnitudes Económicas y Temporales'
    | 'Datos del Adjudicatario / Proveedor'
    | 'Estructura de Suscripción y Responsabilidad'
    | 'Metadatos Específicos de la Entidad';
  label: string;
  example: string;
  requiredInDocTypes: string[];
  suggestedClause?: string;
}

/**
 * Diccionario estandarizado en 6 dominios funcionales (Especificación Sección 4)
 * manteniendo compatibilidad completa con llaves heredadas.
 */
export const SIX_DOMAIN_VARIABLE_DICTIONARY: DictionaryVariableDef[] = [
  // Dominio 1: Parámetros del Expediente
  {
    key: 'expediente.codigo_proceso',
    legacyAlias: 'soce_code',
    domain: 'Parámetros del Expediente',
    label: 'Código SERCOP oficial del trámite',
    example: 'SIE-GADM-2026-004',
    requiredInDocTypes: ['PLIEGOS_INSTITUCIONALES', 'RESOLUCION_INICIO', 'CONTRATO', 'ACTA_RECEPCION'],
  },
  {
    key: 'expediente.codigo_interno',
    legacyAlias: 'process_code',
    domain: 'Parámetros del Expediente',
    label: 'Identificador administrativo interno',
    example: 'ENT-DA-2026-001',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'ESTUDIO_MERCADO', 'RESOLUCION_INICIO', 'CONTRATO', 'ACTA_RECEPCION'],
  },
  {
    key: 'expediente.objeto',
    legacyAlias: 'title',
    domain: 'Parámetros del Expediente',
    label: 'Descripción completa del objeto de contratación',
    example: 'Adquisición de equipamiento informático para áreas técnicas',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'ESTUDIO_MERCADO', 'PLIEGOS_INSTITUCIONALES', 'RESOLUCION_INICIO', 'CONTRATO', 'ACTA_RECEPCION'],
    suggestedClause: 'OBJETO DE LA CONTRATACIÓN: {{expediente.objeto}}.',
  },
  {
    key: 'expediente.tipo_proceso',
    legacyAlias: 'procedure_label',
    domain: 'Parámetros del Expediente',
    label: 'Denominación legal del procedimiento aplicado',
    example: 'Subasta Inversa Electrónica',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'RESOLUCION_INICIO', 'CONTRATO'],
    suggestedClause: 'PROCEDIMIENTO APLICADO: {{expediente.tipo_proceso}} conforme LOSNCP vigente.',
  },
  {
    key: 'expediente.codigo_cpc',
    legacyAlias: 'cpc_code',
    domain: 'Parámetros del Expediente',
    label: 'Código CPC Nivel 9',
    example: '452300011',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'ESTUDIO_MERCADO', 'PLIEGOS_INSTITUCIONALES'],
    suggestedClause: 'CLASIFICADOR CENTRAL DE PRODUCTOS (CPC Nivel 9): {{expediente.codigo_cpc}} — {{expediente.descripcion_cpc}}.',
  },
  {
    key: 'expediente.descripcion_cpc',
    legacyAlias: 'cpc_justification',
    domain: 'Parámetros del Expediente',
    label: 'Descripción técnica asociada al código CPC',
    example: 'Computadores portátiles y estaciones de trabajo',
    requiredInDocTypes: ['INFORME_NECESIDAD'],
  },

  // Dominio 2: Identidad Institucional
  {
    key: 'entidad.razon_social',
    legacyAlias: 'organization_name',
    domain: 'Identidad Institucional',
    label: 'Nombre formal completo de la entidad contratante',
    example: 'Gobierno Autónomo Descentralizado Municipal',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'RESOLUCION_INICIO', 'CONTRATO', 'ACTA_RECEPCION'],
  },
  {
    key: 'entidad.ruc',
    legacyAlias: 'organization_ruc',
    domain: 'Identidad Institucional',
    label: 'RUC institucional (13 dígitos)',
    example: '1760001550001',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'CONTRATO', 'ACTA_RECEPCION'],
  },
  {
    key: 'entidad.siglas',
    domain: 'Identidad Institucional',
    label: 'Siglas oficiales para codificación',
    example: 'GADM-DA',
    requiredInDocTypes: [],
  },
  {
    key: 'entidad.ubicacion_completa',
    domain: 'Identidad Institucional',
    label: 'Provincia, cantón, parroquia y dirección institucional',
    example: 'Pichincha, Quito, Iñaquito — Av. Amazonas N34-120',
    requiredInDocTypes: ['CONTRATO'],
  },
  {
    key: 'entidad.maxima_autoridad',
    domain: 'Identidad Institucional',
    label: 'Nombres y apellidos completos de la Máxima Autoridad',
    example: 'Abg. Carlos Eduardo Mendoza',
    requiredInDocTypes: ['RESOLUCION_INICIO', 'CONTRATO'],
    suggestedClause: 'AUTORIDAD CONTRATANTE: {{entidad.maxima_autoridad}}, {{entidad.cargo_maxima_autoridad}}.',
  },
  {
    key: 'entidad.cargo_maxima_autoridad',
    domain: 'Identidad Institucional',
    label: 'Denominación formal del cargo o delegación',
    example: 'Director Administrativo — Delegado',
    requiredInDocTypes: ['RESOLUCION_INICIO', 'CONTRATO'],
  },

  // Dominio 3: Magnitudes Económicas y Temporales
  {
    key: 'economico.presupuesto_referencial',
    legacyAlias: 'budget_usd',
    domain: 'Magnitudes Económicas y Temporales',
    label: 'Valor numérico con decimales sin IVA',
    example: 'USD 45,000.00',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'ESTUDIO_MERCADO', 'RESOLUCION_INICIO', 'CONTRATO'],
    suggestedClause: 'PRESUPUESTO REFERENCIAL (sin IVA): {{economico.presupuesto_referencial}} ({{economico.presupuesto_letras}}).',
  },
  {
    key: 'economico.presupuesto_letras',
    domain: 'Magnitudes Económicas y Temporales',
    label: 'Expresión literal en dólares de los EE.UU.',
    example: 'CUARENTA Y CINCO MIL DÓLARES DE LOS ESTADOS UNIDOS DE AMÉRICA CON 00/100',
    requiredInDocTypes: ['RESOLUCION_INICIO', 'CONTRATO'],
  },
  {
    key: 'economico.partida_presupuestaria',
    domain: 'Magnitudes Económicas y Temporales',
    label: 'Estructura programática presupuestaria de financiamiento',
    example: '53.04.07 — Equipos, Sistemas y Paquetes Informáticos',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'RESOLUCION_INICIO', 'CONTRATO'],
    suggestedClause: 'CERTIFICACIÓN PRESUPUESTARIA Y PARTIDA: {{economico.partida_presupuestaria}}.',
  },
  {
    key: 'economico.anticipo_porcentaje',
    domain: 'Magnitudes Económicas y Temporales',
    label: 'Porcentaje de anticipo pactado',
    example: '30%',
    requiredInDocTypes: ['TDR_ESPECIFICACIONES', 'CONTRATO'],
  },
  {
    key: 'temporal.plazo_dias',
    domain: 'Magnitudes Económicas y Temporales',
    label: 'Plazo de ejecución computado en días',
    example: '45',
    requiredInDocTypes: ['TDR_ESPECIFICACIONES', 'CONTRATO', 'ACTA_RECEPCION'],
    suggestedClause: 'PLAZO DE EJECUCIÓN: {{temporal.plazo_dias}} {{temporal.tipo_plazo}} contados desde la notificación de inicio.',
  },
  {
    key: 'temporal.tipo_plazo',
    domain: 'Magnitudes Económicas y Temporales',
    label: 'Calificación del cómputo (días hábiles o calendario)',
    example: 'días calendario',
    requiredInDocTypes: ['TDR_ESPECIFICACIONES', 'CONTRATO'],
  },

  // Dominio 4: Datos del Adjudicatario / Proveedor
  {
    key: 'proveedor.razon_social',
    legacyAlias: 'awarded_supplier_name',
    domain: 'Datos del Adjudicatario / Proveedor',
    label: 'Razón social del contratista adjudicado',
    example: 'Distribuidora Andes S.A.',
    requiredInDocTypes: ['CONTRATO', 'ACTA_RECEPCION'],
  },
  {
    key: 'proveedor.ruc',
    legacyAlias: 'awarded_supplier_ruc',
    domain: 'Datos del Adjudicatario / Proveedor',
    label: 'RUC o cédula del contratista adjudicado',
    example: '1790012345001',
    requiredInDocTypes: ['CONTRATO', 'ACTA_RECEPCION'],
  },
  {
    key: 'proveedor.representante_legal',
    domain: 'Datos del Adjudicatario / Proveedor',
    label: 'Compareciente / representante legal',
    example: 'Ing. Roberto Salazar',
    requiredInDocTypes: ['CONTRATO'],
  },

  // Dominio 5: Estructura de Suscripción y Responsabilidad
  {
    key: 'firmas.area_requirente',
    domain: 'Estructura de Suscripción y Responsabilidad',
    label: 'Bloque con nombre, cargo y cédula del solicitante',
    example: 'Ing. María Paredes · Área Requirente · CC 1712345678',
    requiredInDocTypes: ['INFORME_NECESIDAD', 'TDR_ESPECIFICACIONES', 'ESTUDIO_MERCADO'],
  },
  {
    key: 'firmas.delegado_comision',
    domain: 'Estructura de Suscripción y Responsabilidad',
    label: 'Identificación de Comisión Técnica o delegado',
    example: 'Comisión Técnica designada',
    requiredInDocTypes: ['PLIEGOS_INSTITUCIONALES'],
  },
  {
    key: 'firmas.administrador_contrato',
    domain: 'Estructura de Suscripción y Responsabilidad',
    label: 'Bloque formal del Administrador de Contrato',
    example: 'Ing. Juan Carlos Mora · Administrador de Contrato',
    requiredInDocTypes: ['CONTRATO', 'ACTA_RECEPCION'],
    suggestedClause: 'ADMINISTRADOR DEL CONTRATO: {{firmas.administrador_contrato}}.',
  },
];

/**
 * Extrae variables con soporte para notación con punto ({{expediente.objeto}})
 * y formato heredado ({{process_code}}).
 */
export function extractNamespacedVariables(plainText: string): string[] {
  const regex = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
  const found = new Set<string>(extractTemplateVariables(plainText));
  let match: RegExpExecArray | null = regex.exec(plainText);
  while (match !== null) {
    found.add(match[1]!);
    match = regex.exec(plainText);
  }
  return Array.from(found);
}

/**
 * Motor de Conciliación Semántica en Tres Cubetas:
 * 1. Conciliados Obligatorios (autollenos desde Fuente Única de Verdad)
 * 2. Faltantes Obligatorios (alerta preventiva CGE + sugerencia formal)
 * 3. Propios de la Institución (mapeo libre)
 */
export function reconcileTemplateIntoThreeBuckets(params: {
  plainText: string;
  docType: string;
  customMappings?: Record<string, string>;
  hasComplexStructure?: boolean;
}): TemplateReconciliationSnapshot {
  const detected = extractNamespacedVariables(params.plainText);
  const detectedLower = new Set(detected.map((v) => v.toLowerCase()));
  const upperDocType = params.docType.toUpperCase();

  const knownByKey = new Map<string, DictionaryVariableDef>();
  for (const def of SIX_DOMAIN_VARIABLE_DICTIONARY) {
    knownByKey.set(def.key.toLowerCase(), def);
    if (def.legacyAlias) {
      knownByKey.set(def.legacyAlias.toLowerCase(), def);
    }
  }

  const conciledRequired: TemplateReconciliationBucketItem[] = [];
  const missingRequired: TemplateReconciliationBucketItem[] = [];
  const entityCustom: TemplateReconciliationBucketItem[] = [];

  for (const def of SIX_DOMAIN_VARIABLE_DICTIONARY) {
    const isDetected =
      detectedLower.has(def.key.toLowerCase()) ||
      (def.legacyAlias ? detectedLower.has(def.legacyAlias.toLowerCase()) : false);
    const isRequired = def.requiredInDocTypes.includes(upperDocType);

    if (isDetected) {
      conciledRequired.push({
        variable: `{{${def.key}}}`,
        domain: def.domain,
        label: def.label,
        mappedSource: def.key,
      });
    } else if (isRequired) {
      missingRequired.push({
        variable: `{{${def.key}}}`,
        domain: def.domain,
        label: def.label,
        suggestedClause:
          def.suggestedClause || `Incluir la variable {{${def.key}}} (${def.label}).`,
      });
    }
  }

  // Cubeta 3: Variables no estándar propias de la entidad
  for (const rawVar of detected) {
    if (!knownByKey.has(rawVar.toLowerCase())) {
      entityCustom.push({
        variable: `{{${rawVar}}}`,
        domain: 'Metadatos Específicos de la Entidad',
        label: rawVar.replace(/[._]/g, ' '),
        mappedSource: params.customMappings?.[rawVar] || '',
      });
    }
  }

  return {
    conciledRequired,
    missingRequired,
    entityCustom,
    renderMode: params.hasComplexStructure
      ? 'ASSISTED_STRUCTURED_DRAFT'
      : 'DIRECT_XML_INJECTION',
    structuralNote: params.hasComplexStructure
      ? 'Se detectaron tablas anidadas o marcos complejos: se recomienda el modo Borrador Estructurado Asistido con descarga limpia en Word.'
      : 'Estructura OOXML limpia: apta para inyección directa preservando membretes y estilos originales.',
    customMappings: params.customMappings ?? {},
    reconciledAt: new Date().toISOString(),
  };
}

export async function detectDocxComplexStructure(buffer: Buffer): Promise<boolean> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const docXml = await zip.file('word/document.xml')?.async('string');
    if (!docXml) return false;
    const textBoxCount = (docXml.match(/<w:txbxContent/g) ?? []).length;
    const nestedTableHint = (docXml.match(/<w:tbl>/g) ?? []).length >= 8;
    return textBoxCount > 4 || nestedTableHint;
  } catch {
    return false;
  }
}

export function numberToSpanishDollars(amount: number): string {
  const safe = Math.max(0, Number.isFinite(amount) ? amount : 0);
  const intPart = Math.floor(safe);
  const cents = Math.round((safe - intPart) * 100);
  const formattedInt = intPart.toLocaleString('es-EC');
  const centsStr = String(cents).padStart(2, '0');
  return `${formattedInt} DÓLARES DE LOS ESTADOS UNIDOS DE AMÉRICA CON ${centsStr}/100`;
}

/**
 * Construye el mapa completo de reemplazo de variables (6 dominios + aliases heredados)
 * desde la Fuente Única de Verdad del Expediente y el Perfil Institucional.
 */
export function buildFullTemplateValuesMap(params: {
  process: {
    code: string;
    soceCode: string | null;
    title: string;
    objectDescription: string;
    procedureLabel: string;
    cpcCode: string;
    cpcJustification: string;
    budgetUsd: number;
    fiscalYear: number;
    currentPhase: string;
    currentAreaLabel: string;
    awardedSupplierName: string | null;
    awardedSupplierRuc: string | null;
    requiresSercop04Retention: boolean;
    entityName: string | null;
    entityRuc: string | null;
    sourceOfTruth: ProcessSourceOfTruth;
  };
  profile: ServantInstitutionProfile;
  userFullName: string;
  userCedula: string | null;
  normativeVersionCode: string;
  isoCode?: string | null;
}): Record<string, string> {
  const { process: p, profile } = params;
  const truth = p.sourceOfTruth ?? {};
  const budgetFormatted = `USD ${Number(p.budgetUsd).toLocaleString('es-EC', { minimumFractionDigits: 2 })}`;
  const budgetLetters = numberToSpanishDollars(Number(p.budgetUsd));
  const entityName = p.entityName || profile.entityName || 'Entidad Contratante';
  const entityRuc = p.entityRuc || profile.entityRuc || 'Por registrar';
  const dayTypeLabel = truth.executionDayType === 'HABILES' ? 'días hábiles' : 'días calendario';
  const retentionClause = p.requiresSercop04Retention
    ? 'Con aplicación obligatoria de retención del 0,4% a favor del SERCOP por cada planilla neta sin impuestos (DE 461).'
    : 'No aplica retención del 0,4% SERCOP por ser inferior a USD 1.000.000.';

  const values: Record<string, string> = {
    // 6 Dominios oficiales
    'expediente.codigo_proceso': p.soceCode || 'Pendiente de publicación en SOCE',
    'expediente.codigo_interno': p.code,
    'expediente.objeto': p.title,
    'expediente.tipo_proceso': p.procedureLabel,
    'expediente.codigo_cpc': p.cpcCode,
    'expediente.descripcion_cpc': p.cpcJustification || p.cpcCode,

    'entidad.razon_social': entityName,
    'entidad.ruc': entityRuc,
    'entidad.siglas': profile.siglas || 'ENT',
    'entidad.ubicacion_completa': profile.ubicacionCompleta || 'Ecuador',
    'entidad.maxima_autoridad': profile.maximaAutoridad || 'Máxima Autoridad / Delegado',
    'entidad.cargo_maxima_autoridad': profile.cargoMaximaAutoridad || 'Autoridad Contratante',

    'economico.presupuesto_referencial': budgetFormatted,
    'economico.presupuesto_letras': budgetLetters,
    'economico.partida_presupuestaria': truth.budgetPartida || 'Por asignar certificación presupuestaria',
    'economico.anticipo_porcentaje':
      truth.advancePct !== undefined && truth.advancePct !== null ? `${truth.advancePct}%` : '0%',

    'temporal.plazo_dias':
      truth.executionDays !== undefined && truth.executionDays !== null
        ? String(truth.executionDays)
        : 'Por definir',
    'temporal.tipo_plazo': dayTypeLabel,

    'proveedor.razon_social': p.awardedSupplierName || 'Por adjudicar',
    'proveedor.ruc': p.awardedSupplierRuc || 'Por adjudicar',
    'proveedor.representante_legal': truth.supplierLegalRep || 'Por registrar',

    'firmas.area_requirente': `${truth.requestingUnitLead || params.userFullName} · ${truth.requestingUnitName || 'Área Requirente'}${truth.requestingUnitLeadCedula || params.userCedula ? ` · CC ${truth.requestingUnitLeadCedula || params.userCedula}` : ''}`,
    'firmas.delegado_comision': truth.commissionLead || 'Comisión Técnica / Delegado',
    'firmas.administrador_contrato': `${truth.contractAdminName || params.userFullName}${truth.contractAdminCedula ? ` · CC ${truth.contractAdminCedula}` : ''}`,

    // Compatibilidad con llaves heredadas
    process_code: p.code,
    soce_code: p.soceCode || 'Pendiente SOCE',
    title: p.title,
    object_description: p.objectDescription,
    procedure_label: p.procedureLabel,
    cpc_code: p.cpcCode,
    cpc_justification: p.cpcJustification || 'Por completar',
    budget_usd: budgetFormatted,
    fiscal_year: String(p.fiscalYear),
    organization_name: entityName,
    organization_ruc: entityRuc,
    current_phase: p.currentPhase,
    current_area: p.currentAreaLabel,
    awarded_supplier_name: p.awardedSupplierName || 'Por adjudicar',
    awarded_supplier_ruc: p.awardedSupplierRuc || 'Por adjudicar',
    sercop_04_retention_clause: retentionClause,
    normative_version: params.normativeVersionCode,
    generated_date: new Date().toISOString().slice(0, 10),
    iso_code: params.isoCode || 'SIN-CODIGO',
  };

  // Dominio 6: Metadatos específicos de la entidad y del expediente
  for (const [k, v] of Object.entries(profile.customEntityVariables ?? {})) {
    values[`entidad_custom.${k}`] = v;
    values[k] = v;
  }
  for (const [k, v] of Object.entries(truth.customMetadata ?? {})) {
    values[`entidad_custom.${k}`] = v;
    values[k] = v;
  }

  return values;
}

/**
 * Inyecta variables (incluyendo notación con puntos) y, si es borrador,
 * estampa encabezado/sello visible "BORRADOR NO VINCULANTE / EN PREPARACIÓN" en el .docx.
 */
export async function renderDocxWithDraftWatermark(params: {
  templateBuffer: Buffer | null;
  title: string;
  isoCode?: string | null;
  fallbackBodyText: string;
  values: Record<string, string>;
  isDraft: boolean;
}): Promise<Buffer> {
  const watermarkText = 'BORRADOR NO VINCULANTE / EN PREPARACIÓN — CONTRATA 360';

  if (!params.templateBuffer) {
    const bodyWithWatermark = params.isDraft
      ? `[${watermarkText}]\n\n${params.fallbackBodyText}\n\n---\n${watermarkText}`
      : params.fallbackBodyText;
    // Reemplazar llaves con punto antes de buildCleanDocxBuffer
    const resolvedBody = bodyWithWatermark.replace(
      /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
      (_m, key: string) =>
        Object.prototype.hasOwnProperty.call(params.values, key) ? params.values[key]! : `{{${key}}}`,
    );
    return buildCleanDocxBuffer({
      title: params.isDraft ? `[BORRADOR] ${params.title}` : params.title,
      isoCode: params.isoCode,
      bodyText: resolvedBody,
      values: params.values,
    });
  }

  // Reemplazo con soporte para claves con punto + legacy
  const zip = await JSZip.loadAsync(params.templateBuffer);
  const xmlTargets = Object.keys(zip.files).filter(
    (name) =>
      name === 'word/document.xml' ||
      /^word\/header\d+\.xml$/.test(name) ||
      /^word\/footer\d+\.xml$/.test(name),
  );

  const escapeXml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  for (const xmlPath of xmlTargets) {
    const file = zip.file(xmlPath);
    if (!file) continue;
    let xml = await file.async('string');
    xml = xml.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) =>
      Object.prototype.hasOwnProperty.call(params.values, key)
        ? escapeXml(params.values[key]!)
        : `{{${key}}}`,
    );

    if (params.isDraft && xmlPath === 'word/document.xml') {
      const bannerXml = `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="B45309"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${escapeXml(
        watermarkText,
      )}</w:t></w:r></w:p>`;
      xml = xml.replace(/<w:body>/, `<w:body>${bannerXml}`);
    }
    zip.file(xmlPath, xml);
  }

  // Aplicar también normalización de runs fragmentados de renderDocxFromExistingTemplate
  const interim = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return renderDocxFromExistingTemplate(interim, params.values);
}