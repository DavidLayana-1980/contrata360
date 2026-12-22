import { extractText } from 'unpdf';

export const MAX_RUP_PDF_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ParsedRupCertificate {
  rucDetected: string | null;
  rupStatus: 'HABILITADO' | 'NO_HABILITADO' | 'PENDIENTE_VERIFICACION';
  rupNumber: string | null;
  issuedAt: string | null; // YYYY-MM-DD
  enabledCpcs: string[];
  rawTextLength: number;
  rawPreview: string;
  parserSource: 'PDF_SERCOP' | 'TEXT_PASTE';
  warnings: string[];
}

const SPANISH_MONTHS: Record<string, string> = {
  enero: '01',
  febrero: '02',
  marzo: '03',
  abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  setiembre: '09',
  octubre: '10',
  noviembre: '11',
  diciembre: '12',
};

function isPdfBuffer(buffer: Buffer): boolean {
  if (buffer.byteLength < 8) return false;
  const header = buffer.subarray(0, 16).toString('latin1');
  return header.includes('%PDF-');
}

function fallbackExtractTextFromPdfBuffer(buffer: Buffer): string {
  const latin = buffer.toString('latin1');
  const matches = latin.match(/\(([^()\\]{3,160})\)/g) ?? [];
  return matches
    .map((chunk) => chunk.slice(1, -1))
    .filter((s) => /[a-zA-Z0-9]/.test(s))
    .join(' ');
}

function parseIssueDate(text: string): string | null {
  // 1. Buscar fecha cerca de "emisión", "emitido", "generado", "fecha"
  const contextRegex =
    /(?:fecha\s+de\s+emisi[oó]n|emitido(?:\s+el)?|fecha\s+generaci[oó]n|fecha\s+de\s+impresi[oó]n|fecha)[^\n]{0,45}?(\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4}|\d{1,2}\s+de\s+[a-zñ]+\s+de\s+\d{4})/i;
  const ctxMatch = text.match(contextRegex);
  const candidate = ctxMatch?.[1] ?? text.match(/\b(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})\b/)?.[1];
  if (!candidate) return null;

  const iso = candidate.match(/^(\d{4})[-/](\d{2})[-/](\d{2})$/);
  if (iso) {
    const [, y, m, d] = iso;
    if (Number(y) >= 2008 && Number(y) <= 2035 && Number(m) <= 12 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }

  const dmy = candidate.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    if (Number(y) >= 2008 && Number(y) <= 2035 && Number(m) <= 12 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }

  const spanish = candidate.match(/^(\d{1,2})\s+de\s+([a-zñ]+)\s+de\s+(\d{4})$/i);
  if (spanish) {
    const day = spanish[1].padStart(2, '0');
    const month = SPANISH_MONTHS[spanish[2].toLowerCase()];
    const year = spanish[3];
    if (month && Number(year) >= 2008 && Number(year) <= 2035) {
      return `${year}-${month}-${day}`;
    }
  }

  return null;
}

function detectRuc(text: string): string | null {
  const labeled = text.match(
    /(?:r\.?\s*u\.?\s*c\.?|registro\s+[uú]nico\s+de\s+contribuyentes|identificaci[oó]n)[^\d]{0,25}(\d{13})\b/i,
  );
  if (labeled?.[1]) return labeled[1];
  const any13 = text.match(/\b((?:0[1-9]|1[0-9]|2[0-4]|30)\d{8}00[1-9])\b/);
  return any13?.[1] ?? null;
}

function detectRupStatus(text: string): 'HABILITADO' | 'NO_HABILITADO' | 'PENDIENTE_VERIFICACION' {
  if (
    /\b(?:no\s+habilitado|inhabilitado|suspendido|incumplido|estado\s*[:\-]?\s*inactivo)\b/i.test(
      text,
    )
  ) {
    return 'NO_HABILITADO';
  }
  if (
    /\b(?:estado\s*(?:del\s+proveedor|rup)?\s*[:\-]?\s*habilitado|proveedor\s+habilitado|se\s+encuentra\s+habilitado|habilitado\s+en\s+el\s+rup)\b/i.test(
      text,
    ) ||
    /\bHABILITADO\b/.test(text)
  ) {
    return 'HABILITADO';
  }
  return 'PENDIENTE_VERIFICACION';
}

function detectRupNumber(text: string): string | null {
  const match = text.match(
    /(?:certificado\s*(?:n\.?°?|no\.?|nro\.?)|c[oó]digo\s+de\s+verificaci[oó]n|n[uú]mero\s+de\s+registro\s+rup)\s*[:\-]?\s*([A-Z0-9-]{6,32})/i,
  );
  return match?.[1]?.trim() ?? null;
}

function extractCpcsFromRupText(text: string, detectedRuc: string | null): string[] {
  const cpcs = new Set<string>();
  const rucPrefix = detectedRuc ?? '';

  // 1. Preferir sección de códigos CPC si existe en el PDF del SERCOP
  const cpcSectionIdx = text.search(
    /(?:c[oó]digos?\s+cpc|clasificador\s+central\s+de\s+productos|productos\s+habilitados|cpc\s+habilitados|actividad(?:es)?\s+cpc)/i,
  );
  const primarySlice = cpcSectionIdx >= 0 ? text.slice(cpcSectionIdx) : text;

  // 2. Buscar códigos explícitamente etiquetados "CPC 452300011" o "CPC: 83141"
  const labeledRegex = /\bcpc(?:\s+nivel\s*[59])?\s*[:#\-]?\s*(\d{5,9})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = labeledRegex.exec(text)) !== null) {
    const code = m[1];
    if (code && (!rucPrefix || !rucPrefix.startsWith(code))) {
      cpcs.add(code);
    }
  }

  // 3. Buscar códigos de 9 dígitos (CPC Nivel 9) o 5 dígitos (CPC Nivel 5) en la sección de productos
  const nineDigitRegex = /\b(\d{9})\b/g;
  while ((m = nineDigitRegex.exec(primarySlice)) !== null) {
    const code = m[1];
    // Excluir números telefónicos 09xxxxxxx o prefijos de RUC
    if (code.startsWith('09') || code.startsWith('02') || code.startsWith('04')) continue;
    if (rucPrefix && rucPrefix.includes(code)) continue;
    cpcs.add(code);
  }

  // 4. Códigos CPC Nivel 5 (5 dígitos) en líneas que parecen fila de tabla (número + descripción textual)
  const fiveDigitRowRegex = /(?:^|\n|\s)(\d{5})(?=\s+[-–:]?\s*[A-Za-zÁÉÍÓÚÑáéíóúñ]{3,})/g;
  while ((m = fiveDigitRowRegex.exec(primarySlice)) !== null) {
    const code = m[1];
    // Evitar códigos postales/años
    if (/^(?:19\d{3}|20\d{3}|00000)$/.test(code)) continue;
    if (rucPrefix && rucPrefix.startsWith(code)) continue;
    cpcs.add(code);
  }

  return Array.from(cpcs).slice(0, 150);
}

export async function parseRupCertificateInput(params: {
  pdfBase64?: string;
  pastedText?: string;
  expectedOrgRuc?: string | null;
}): Promise<ParsedRupCertificate> {
  let rawText = '';
  let parserSource: 'PDF_SERCOP' | 'TEXT_PASTE' = 'TEXT_PASTE';
  const warnings: string[] = [];

  if (params.pdfBase64) {
    parserSource = 'PDF_SERCOP';
    const buffer = Buffer.from(params.pdfBase64, 'base64');
    if (buffer.byteLength === 0) {
      throw new Error('El archivo PDF del Certificado RUP está vacío.');
    }
    if (buffer.byteLength > MAX_RUP_PDF_BYTES) {
      throw new Error('El Certificado RUP en PDF supera el tamaño máximo de 5 MB.');
    }
    if (!isPdfBuffer(buffer)) {
      throw new Error('El archivo cargado no tiene cabecera válida de documento PDF (%PDF).');
    }

    try {
      const extracted = await extractText(new Uint8Array(buffer), { mergePages: true });
      rawText = typeof extracted.text === 'string' ? extracted.text : '';
    } catch {
      rawText = '';
    }

    if (rawText.trim().length < 20) {
      const fallback = fallbackExtractTextFromPdfBuffer(buffer);
      if (fallback.trim().length > rawText.trim().length) {
        rawText = fallback;
      }
    }

    if (rawText.trim().length < 15) {
      warnings.push(
        'El PDF parece ser una imagen escaneada sin capa de texto. Puedes pegar el listado de CPCs desde el portal SOCE o ingresar los códigos manualmente.',
      );
    }
  }

  if (params.pastedText && params.pastedText.trim().length > 0) {
    rawText = [rawText, params.pastedText.trim()].filter(Boolean).join('\n');
  }

  const normalizedText = rawText.replace(/\r/g, '\n').replace(/[ \t]+/g, ' ').trim();
  const rucDetected = detectRuc(normalizedText);
  const rupStatus = detectRupStatus(normalizedText);
  const rupNumber = detectRupNumber(normalizedText);
  const issuedAt = parseIssueDate(normalizedText);
  const enabledCpcs = extractCpcsFromRupText(normalizedText, rucDetected);

  if (
    params.expectedOrgRuc &&
    rucDetected &&
    rucDetected !== params.expectedOrgRuc.replace(/\D/g, '')
  ) {
    warnings.push(
      `Alerta Multi-RUC: el PDF contiene el RUC ${rucDetected}, que NO coincide con la empresa activa (${params.expectedOrgRuc}). Verifica que hayas seleccionado el RUC correcto antes de importar.`,
    );
  }

  if (enabledCpcs.length === 0) {
    warnings.push(
      'No se detectaron códigos CPC de 5 o 9 dígitos automáticamente. Verifica el contenido del certificado o complétalos en el campo de CPCs habilitados.',
    );
  }

  return {
    rucDetected,
    rupStatus,
    rupNumber,
    issuedAt,
    enabledCpcs,
    rawTextLength: normalizedText.length,
    rawPreview: normalizedText.slice(0, 320),
    parserSource,
    warnings,
  };
}