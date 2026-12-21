import JSZip from 'jszip';

export interface AntivirusFinding {
  severity: 'FAIL' | 'WARN' | 'INFO';
  code: string;
  message: string;
  citation?: string;
}

export interface AntivirusScanResult {
  status: 'PASS' | 'WARN' | 'FAIL';
  extractedVariables: string[];
  findings: AntivirusFinding[];
  extractedPreview: string;
}

export const STANDARD_TEMPLATE_VARIABLES: Array<{ key: string; label: string; example: string }> = [
  { key: 'process_code', label: 'Código interno del expediente', example: 'EXP-2026-001' },
  { key: 'soce_code', label: 'Código del proceso en el SOCE', example: 'SIE-EP-2026-004' },
  { key: 'title', label: 'Objeto / título del proceso', example: 'Adquisición de insumos médicos' },
  { key: 'object_description', label: 'Descripción detallada del objeto', example: 'Detalle técnico...' },
  { key: 'procedure_label', label: 'Procedimiento LOSNCP vigente', example: 'Subasta Inversa Electrónica' },
  { key: 'cpc_code', label: 'CPC Nivel 9', example: '352901091' },
  { key: 'cpc_justification', label: 'Justificación técnica de CPC', example: 'Corresponde al bien...' },
  { key: 'budget_usd', label: 'Presupuesto referencial (USD sin IVA)', example: 'USD 45,000.00' },
  { key: 'fiscal_year', label: 'Ejercicio fiscal', example: '2026' },
  { key: 'organization_name', label: 'Nombre de la Entidad Contratante', example: 'Empresa Pública Municipal' },
  { key: 'organization_ruc', label: 'RUC de la Entidad Contratante', example: '1768152560001' },
  { key: 'current_phase', label: 'Fase actual del expediente', example: 'PREPARATORIA' },
  { key: 'current_area', label: 'Área responsable actual', example: 'Área Requirente' },
  { key: 'awarded_supplier_name', label: 'Nombre del proveedor adjudicado', example: 'Distribuidora Andes S.A.' },
  { key: 'awarded_supplier_ruc', label: 'RUC del proveedor adjudicado', example: '1790012345001' },
  { key: 'sercop_04_retention_clause', label: 'Cláusula retención 0,4% SERCOP (DE 461)', example: 'Aplica retención 0,4%...' },
  { key: 'normative_version', label: 'Versión normativa vigente', example: 'LOSNCP-2025-10-DE461-2026' },
  { key: 'generated_date', label: 'Fecha de generación', example: '2026-12-20' },
  { key: 'iso_code', label: 'Código ISO / Gestión Documental', example: 'FOR-CP-012' },
];

export const MAX_DOCX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_UNCOMPRESSED_XML_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 120;

interface DeterministicAntivirusRule {
  code: string;
  severity: 'FAIL' | 'WARN';
  pattern: RegExp;
  message: string;
  citation: string;
}

const FORBIDDEN_PATTERN_RULES: DeterministicAntivirusRule[] = [
  {
    code: 'AV-DEROGADO-MENOR-CUANTIA',
    severity: 'FAIL',
    pattern: /\bmenor\s+cuant[ií]a\b/i,
    message:
      'La plantilla cita "Menor Cuantía", procedimiento derogado por la reforma LOSNCP de octubre 2025. Debe reemplazarse por Ínfima Cuantía (≤ USD 10.000) o Licitación (> USD 10.000).',
    citation: 'Ley Orgánica Reformatoria LOSNCP (RO 4.° Supl. N.° 140, 7-oct-2025)',
  },
  {
    code: 'AV-DEROGADO-COTIZACION',
    severity: 'FAIL',
    pattern: /\bprocedimiento\s+de\s+cotizaci[oó]n\b|\bcotizaci[oó]n\s+de\s+(bienes|servicios|obras)\b/i,
    message:
      'La plantilla hace referencia al procedimiento de "Cotización", derogado en octubre 2025. Sustitúyelo por Licitación o Subasta Inversa según normalización.',
    citation: 'Ley Orgánica Reformatoria LOSNCP (RO 4.° Supl. N.° 140, 7-oct-2025)',
  },
  {
    code: 'AV-DEROGADO-LISTA-CORTA',
    severity: 'FAIL',
    pattern: /\blista\s+corta\b|\bcontrataci[oó]n\s+directa\s+de\s+consultor[ií]a\b/i,
    message:
      'La plantilla menciona "Lista Corta" o "Contratación Directa de Consultoría", eliminados en octubre 2025. Consultoría ≤ USD 10.000 va por Ínfima Cuantía y > USD 10.000 por Concurso Público.',
    citation: 'LOSNCP Reformada (Oct 2025) y RGLOSNCP (DE 193)',
  },
  {
    code: 'AV-DEROGADO-PERTINENCIA-CGE',
    severity: 'FAIL',
    pattern: /\binforme\s+de\s+pertinencia\b.*\b(contralor[ií]a|cge)\b|\bpertinencia\s+previa\s+de\s+la\s+cge\b/i,
    message:
      'La plantilla exige "Informe de Pertinencia previa de la Contraloría (CGE)", requisito eliminado por la reforma vigente.',
    citation: 'LOSNCP Reformada (Oct 2025)',
  },
  {
    code: 'AV-OBSOLETO-FORMULA-PIE-INFIMA',
    severity: 'FAIL',
    pattern: /0[.,]0000002|coeficiente\s+0[.,]0000002|presupuesto\s+inicial\s+del\s+estado.*(?:í|i)nfima/i,
    message:
      'La plantilla conserva la fórmula derogada del 0,0000002 del PIE para calcular el tope de Ínfima Cuantía. Desde octubre 2025 el tope es fijo de USD 10.000 sin IVA.',
    citation: 'LOSNCP Art. 52.1 Reformado (Oct 2025)',
  },
];

function stripXmlTagsAndDecode(xml: string): string {
  const withBreaks = xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '');

  return withBreaks
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function extractTextFromDocxBuffer(buffer: Buffer): Promise<string> {
  if (buffer.byteLength > MAX_DOCX_UPLOAD_BYTES) {
    throw new Error('El archivo .docx supera el límite máximo permitido de 3 MB.');
  }

  const zip = await JSZip.loadAsync(buffer);
  const entryNames = Object.keys(zip.files);
  if (entryNames.length > MAX_ZIP_ENTRIES) {
    throw new Error('El archivo .docx excede el número seguro de componentes internos.');
  }

  const targetXmlPaths = entryNames.filter(
    (name) =>
      name === 'word/document.xml' ||
      /^word\/header\d+\.xml$/.test(name) ||
      /^word\/footer\d+\.xml$/.test(name),
  );

  if (!targetXmlPaths.includes('word/document.xml')) {
    throw new Error('El archivo cargado no es un documento Word (.docx) válido.');
  }

  let totalUncompressed = 0;
  const textParts: string[] = [];

  for (const xmlPath of targetXmlPaths) {
    const file = zip.file(xmlPath);
    if (!file) continue;
    const content = await file.async('string');
    totalUncompressed += Buffer.byteLength(content, 'utf8');
    if (totalUncompressed > MAX_UNCOMPRESSED_XML_BYTES) {
      throw new Error('El documento descomprimido excede el umbral seguro de procesamiento.');
    }
    textParts.push(stripXmlTagsAndDecode(content));
  }

  return textParts.join('\n\n').trim();
}

export function extractTemplateVariables(plainText: string): string[] {
  const regex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  const found = new Set<string>();
  let match: RegExpExecArray | null = regex.exec(plainText);
  while (match !== null) {
    found.add(match[1]);
    match = regex.exec(plainText);
  }
  return Array.from(found);
}

export function runNormativeAntivirus(params: {
  plainText: string;
  docType: string;
}): AntivirusScanResult {
  const { plainText, docType } = params;
  const extractedVariables = extractTemplateVariables(plainText);
  const findings: AntivirusFinding[] = [];

  for (const rule of FORBIDDEN_PATTERN_RULES) {
    if (rule.pattern.test(plainText)) {
      findings.push({
        severity: rule.severity,
        code: rule.code,
        message: rule.message,
        citation: rule.citation,
      });
    }
  }

  const upperDocType = docType.toUpperCase();
  const isPliegoOrTdrOrRes =
    upperDocType.includes('TDR') ||
    upperDocType.includes('PLIEGO') ||
    upperDocType.includes('RESOLUCION') ||
    upperDocType.includes('INFORME_NECESIDAD');

  if (isPliegoOrTdrOrRes && !/perfil\s+de\s+integridad/i.test(plainText)) {
    findings.push({
      severity: 'WARN',
      code: 'AV-WARN-PERFIL-INTEGRIDAD-2026',
      message:
        'No se detectó referencia al "Perfil de Integridad" vigente para 2026. Considera incorporarlo en el pliego/TDR para alinear la exigencia habilitante.',
      citation: 'Normativa SERCOP 2026 — Perfil de Integridad',
    });
  }

  if (
    (upperDocType.includes('CONTRATO') ||
      upperDocType.includes('PLIEGO') ||
      upperDocType.includes('TDR')) &&
    !/0[.,]4\s*%|retenci[oó]n.*sercop|sercop_04_retention_clause/i.test(plainText)
  ) {
    findings.push({
      severity: 'WARN',
      code: 'AV-WARN-RETENCION-04-DE461',
      message:
        'La plantilla no incluye la cláusula de retención del 0,4% a favor del SERCOP (obligatoria si se utiliza en contratos ≥ USD 1.000.000). Puedes insertar la variable {{sercop_04_retention_clause}}.',
      citation: 'Decreto Ejecutivo N.° 461 (RO 337, 30-jul-2026)',
    });
  }

  if (isPliegoOrTdrOrRes && !/cpc\s*(nivel\s*9)?|cpc_code/i.test(plainText)) {
    findings.push({
      severity: 'WARN',
      code: 'AV-WARN-CPC-NIVEL9',
      message:
        'No se identificó campo de código CPC Nivel 9 ni variable {{cpc_code}} para justificación obligatoria en fase preparatoria.',
      citation: 'RGLOSNCP (DE 193) — Clasificador Central de Productos Nivel 9',
    });
  }

  if (extractedVariables.length === 0) {
    findings.push({
      severity: 'INFO',
      code: 'AV-INFO-SIN-VARIABLES',
      message:
        'La plantilla no contiene variables dinámicas {{variable}}. Puedes usar llaves como {{process_code}}, {{title}}, {{cpc_code}} y {{budget_usd}} para llenado automático.',
    });
  }

  const hasFail = findings.some((f) => f.severity === 'FAIL');
  const hasWarn = findings.some((f) => f.severity === 'WARN');
  const status: 'PASS' | 'WARN' | 'FAIL' = hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS';

  return {
    status,
    extractedVariables,
    findings,
    extractedPreview: plainText.slice(0, 800),
  };
}

function replacePlaceholdersInWordXml(xml: string, values: Record<string, string>): string {
  let updated = xml.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      return escapeXml(values[key]);
    }
    return `{{${key}}}`;
  });

  updated = updated.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (paragraphXml) => {
    const plain = stripXmlTagsAndDecode(paragraphXml);
    if (!plain.includes('{{') || !plain.includes('}}')) {
      return paragraphXml;
    }

    let needsParagraphRebuild = false;
    const replacedPlain = plain.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
      if (Object.prototype.hasOwnProperty.call(values, key)) {
        needsParagraphRebuild = true;
        return values[key];
      }
      return `{{${key}}}`;
    });

    if (!needsParagraphRebuild) return paragraphXml;

    const pPrMatch = paragraphXml.match(/<w:pPr>[\s\S]*?<\/w:pPr>/);
    const rPrMatch = paragraphXml.match(/<w:rPr>[\s\S]*?<\/w:rPr>/);
    const pPr = pPrMatch ? pPrMatch[0] : '';
    const rPr = rPrMatch ? rPrMatch[0] : '';
    return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(replacedPlain)}</w:t></w:r></w:p>`;
  });

  return updated;
}

export async function renderDocxFromExistingTemplate(
  templateBuffer: Buffer,
  values: Record<string, string>,
): Promise<Buffer> {
  const zip = await JSZip.loadAsync(templateBuffer);
  const entryNames = Object.keys(zip.files);

  const xmlTargets = entryNames.filter(
    (name) =>
      name === 'word/document.xml' ||
      /^word\/header\d+\.xml$/.test(name) ||
      /^word\/footer\d+\.xml$/.test(name),
  );

  for (const xmlPath of xmlTargets) {
    const file = zip.file(xmlPath);
    if (!file) continue;
    const xml = await file.async('string');
    const replaced = replacePlaceholdersInWordXml(xml, values);
    zip.file(xmlPath, replaced);
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function buildCleanDocxBuffer(params: {
  title: string;
  isoCode?: string | null;
  bodyText: string;
  values: Record<string, string>;
}): Promise<Buffer> {
  const renderedBody = params.bodyText.replace(
    /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,
    (_m, key: string) => valuesOrFallback(params.values, key),
  );

  const lines = renderedBody.split(/\r?\n/);
  const paragraphsXml = [
    `<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">${escapeXml(
      params.title,
    )}</w:t></w:r></w:p>`,
    params.isoCode
      ? `<w:p><w:r><w:rPr><w:color w:val="555555"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">Código Gestión Documental / ISO: ${escapeXml(
          params.isoCode,
        )} · Versión Normativa: ${escapeXml(params.values['normative_version'] || 'LOSNCP 2025/2026')}</w:t></w:r></w:p>`
      : '',
    '<w:p><w:r><w:t xml:space="preserve"></w:t></w:r></w:p>',
    ...lines.map(
      (line) =>
        `<w:p><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${escapeXml(
          line,
        )}</w:t></w:r></w:p>`,
    ),
  ].join('');

  const openXmlHost = ['http:/', 'schemas.openxmlformats.org'].join('/');
  const nsMain = `${openXmlHost}/wordprocessingml/2006/main`;
  const nsTypes = `${openXmlHost}/package/2006/content-types`;
  const nsRels = `${openXmlHost}/package/2006/relationships`;
  const relDocType = `${openXmlHost}/officeDocument/2006/relationships/officeDocument`;

  const documentXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<w:document xmlns:w="${nsMain}">`,
    `  <w:body>${paragraphsXml}`,
    '    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>',
    '  </w:body>',
    '</w:document>',
  ].join('\n');

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<Types xmlns="${nsTypes}">`,
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '  <Default Extension="xml" ContentType="application/xml"/>',
    '  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>',
    '</Types>',
  ].join('\n');

  const relsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<Relationships xmlns="${nsRels}">`,
    `  <Relationship Id="rId1" Type="${relDocType}" Target="word/document.xml"/>`,
    '</Relationships>',
  ].join('\n');

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/document.xml', documentXml);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function valuesOrFallback(values: Record<string, string>, key: string): string {
  return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : `{{${key}}}`;
}