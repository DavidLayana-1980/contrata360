import crypto from 'node:crypto';
import JSZip from 'jszip';
import type {
  FirmaEcFileVerificationItem,
  FirmaEcVerificationReport,
} from '../db/schema.ts';

export const MAX_FIRMAEC_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB por carga (.pdf o .zip)
const MAX_ZIP_ENTRIES = 60;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 30 * 1024 * 1024; // 30 MB protección zip-bomb
const SOCE_RECOMMENDED_MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB tope habitual SOCE por archivo

const ECUADOR_ACCREDITED_CAS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Banco Central del Ecuador (BCE)', pattern: /banco\s+central\s+del\s+ecuador|ecibce|bce/i },
  { label: 'Security Data S.A.', pattern: /security\s*data/i },
  { label: 'ANF AC Ecuador', pattern: /\banf\s*(?:ac|autoridad|ecuador)/i },
  { label: 'Consejo de la Judicatura (ICERT)', pattern: /consejo\s+de\s+la\s+judicatura|icert/i },
  { label: 'Uanataca Ecuador', pattern: /uanataca/i },
  { label: 'Eclipsoft / Datil / FirmaSegura', pattern: /eclipsoft|firmasegura|datil/i },
  { label: 'MINTEL / FirmaEC', pattern: /firmaec|mintel|registro\s+civil/i },
];

function isSafeZipEntryPath(entryName: string): boolean {
  if (!entryName || entryName.includes('\0')) return false;
  if (entryName.startsWith('/') || entryName.startsWith('\\')) return false;
  if (entryName.includes('\\')) return false;
  const segments = entryName.split('/');
  if (segments.some((s) => s === '..' || s === '.')) return false;
  return true;
}

function getFileExtension(name: string): string {
  const lower = name.toLowerCase();
  const idx = lower.lastIndexOf('.');
  return idx >= 0 ? lower.slice(idx) : '';
}

function isPdfBuffer(buffer: Buffer): boolean {
  if (buffer.byteLength < 8) return false;
  return buffer.subarray(0, 16).toString('latin1').includes('%PDF-');
}

function isZipBuffer(buffer: Buffer): boolean {
  if (buffer.byteLength < 4) return false;
  return (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07)
  );
}

function parsePdfDateString(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^D:/i, '').trim();
  const m = cleaned.match(/^(\d{4})(\d{2})(\d{2})(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return null;
  const [, y, mo, d, hh = '00', mm = '00'] = m;
  return `${y}-${mo}-${d} ${hh}:${mm}`;
}

function extractPrintableMetadataFromHexContents(hexContents: string): {
  signerHint: string | null;
  issuerHint: string | null;
  ecuadorCaDetected: string | null;
} {
  const cleanHex = hexContents.replace(/\s+/g, '');
  if (cleanHex.length < 32) {
    return { signerHint: null, issuerHint: null, ecuadorCaDetected: null };
  }
  // Limitar lectura a los primeros 64 KB del contenedor CMS/PKCS#7 para seguridad CPU
  const sliceHex = cleanHex.slice(0, 131_072);
  let cmsBuf: Buffer;
  try {
    cmsBuf = Buffer.from(sliceHex, 'hex');
  } catch {
    return { signerHint: null, issuerHint: null, ecuadorCaDetected: null };
  }

  // Extraer cadenas imprimibles ASN.1 UTF8String/PrintableString del certificado embebido
  const ascii = cmsBuf.toString('latin1').replace(/[^\x20-\x7E\xC0-\xFF]/g, ' ');
  const compact = ascii.replace(/\s{2,}/g, ' | ');

  let ecuadorCaDetected: string | null = null;
  for (const ca of ECUADOR_ACCREDITED_CAS) {
    if (ca.pattern.test(compact)) {
      ecuadorCaDetected = ca.label;
      break;
    }
  }

  // Buscar fragmentos CN / nombres de firmante o entidad certificadora
  const cnMatches = Array.from(
    compact.matchAll(/(?:CN\s*=\s*|ENTIDAD\s+DE\s+CERTIFICACION[^|]{0,40}|[A-ZÁÉÍÓÚÑ]{3,}\s+[A-ZÁÉÍÓÚÑ]{3,}(?:\s+[A-ZÁÉÍÓÚÑ]{3,}){1,3})/g),
  )
    .map((m) => m[0].trim())
    .filter((s) => s.length >= 6 && s.length <= 90 && !/^(?:SHA|RSA|PKCS|OBJECT|PDF)/i.test(s));

  const issuerHint =
    ecuadorCaDetected ??
    cnMatches.find((s) => /certific|autoridad|ecuador|data|banco|judicatura/i.test(s)) ??
    null;

  const signerHint =
    cnMatches.find(
      (s) =>
        s !== issuerHint &&
        !/certific|autoridad|subca|root|entidad\s+de\s+certificacion/i.test(s),
    ) ?? null;

  return { signerHint, issuerHint, ecuadorCaDetected };
}

/**
 * Inspecciona la estructura real de firma electrónica (PKCS#7 / CAdES / ByteRange)
 * dentro de un documento PDF firmado con FirmaEC u otra herramienta PKI acreditada.
 */
export function inspectPdfFirmaEcBuffer(
  fileName: string,
  buffer: Buffer,
): FirmaEcFileVerificationItem {
  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const extension = getFileExtension(fileName);
  const findings: string[] = [];

  if (!isPdfBuffer(buffer)) {
    return {
      fileName,
      extension,
      sizeBytes: buffer.byteLength,
      sha256Hash,
      isPdf: false,
      signatureDetected: false,
      signatureCount: 0,
      byteRangeValid: false,
      trailingBytesAfterSig: 0,
      subFilters: [],
      signerHint: null,
      issuerHint: null,
      ecuadorCaDetected: null,
      signingTimeHint: null,
      status: extension === '.pdf' ? 'TAMPERED_OR_INVALID' : 'NON_PDF_FILE',
      findings: [
        extension === '.pdf'
          ? 'El archivo tiene extensión .pdf pero carece de cabecera PDF válida (%PDF-).'
          : `Archivo no PDF (${extension || 'sin extensión'}). El SOCE requiere que los anexos firmados electrónicamente estén en formato PDF.`,
      ],
    };
  }

  const latin = buffer.toString('latin1');

  // 1. Buscar diccionarios de firma (/ByteRange [a b c d]) y /SubFilter
  const byteRangeRegex = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  const byteRanges: Array<[number, number, number, number]> = [];
  let brMatch: RegExpExecArray | null;
  while ((brMatch = byteRangeRegex.exec(latin)) !== null) {
    byteRanges.push([
      Number(brMatch[1]),
      Number(brMatch[2]),
      Number(brMatch[3]),
      Number(brMatch[4]),
    ]);
  }

  const subFilterRegex = /\/SubFilter\s*\/([A-Za-z0-9._-]+)/g;
  const subFiltersSet = new Set<string>();
  let sfMatch: RegExpExecArray | null;
  while ((sfMatch = subFilterRegex.exec(latin)) !== null) {
    if (sfMatch[1]) subFiltersSet.add(sfMatch[1]);
  }
  const subFilters = Array.from(subFiltersSet);

  const hasSigType = /\/Type\s*\/Sig\b/.test(latin) || /\/FT\s*\/Sig\b/.test(latin);
  const hasContentsHex = /\/Contents\s*<([0-9a-fA-F\s]{64,})>/.exec(latin);
  const signatureCount = Math.max(byteRanges.length, subFilters.length);
  const signatureDetected = (hasSigType || subFilters.length > 0) && byteRanges.length > 0;

  if (!signatureDetected) {
    findings.push(
      'No se detectó firma electrónica embebida (/ByteRange + /SubFilter PKCS#7/CAdES). Fírmalo en FirmaEC antes de subirlo al SOCE.',
    );
    if (buffer.byteLength > SOCE_RECOMMENDED_MAX_PDF_BYTES) {
      findings.push(
        `El archivo pesa ${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB (supera el límite recomendado de 10 MB en el SOCE).`,
      );
    }
    return {
      fileName,
      extension,
      sizeBytes: buffer.byteLength,
      sha256Hash,
      isPdf: true,
      signatureDetected: false,
      signatureCount: 0,
      byteRangeValid: false,
      trailingBytesAfterSig: 0,
      subFilters,
      signerHint: null,
      issuerHint: null,
      ecuadorCaDetected: null,
      signingTimeHint: null,
      status: 'UNSIGNED_PDF',
      findings,
    };
  }

  // 2. Validar cobertura íntegra del último ByteRange respecto al tamaño total del archivo
  let maxCoveredEnd = 0;
  let allRangesWellFormed = true;
  for (const [offset1, len1, offset2, len2] of byteRanges) {
    const end = offset2 + len2;
    if (offset1 !== 0 || len1 <= 0 || offset2 <= offset1 + len1 || len2 <= 0 || end > buffer.byteLength) {
      allRangesWellFormed = false;
    }
    if (end > maxCoveredEnd) maxCoveredEnd = end;
  }

  const trailingBytesAfterSig = Math.max(0, buffer.byteLength - maxCoveredEnd);
  const trailingSlice =
    trailingBytesAfterSig > 0
      ? buffer.subarray(maxCoveredEnd, Math.min(buffer.byteLength, maxCoveredEnd + 64)).toString('latin1')
      : '';
  const trailingIsBenignEofPadding =
    trailingBytesAfterSig === 0 ||
    (trailingBytesAfterSig <= 16 && /^[\r\n\s]*(?:%%EOF[\r\n\s]*)?$/.test(trailingSlice));
  const byteRangeValid = allRangesWellFormed && trailingIsBenignEofPadding;

  if (!allRangesWellFormed) {
    findings.push(
      'Estructura /ByteRange inconsistente: el PDF podría estar dañado o haber sido re-guardado tras la firma.',
    );
  } else if (!trailingIsBenignEofPadding) {
    findings.push(
      `Alerta de modificación posterior a la firma: existen ${trailingBytesAfterSig} bytes fuera del rango firmado (/ByteRange). Re-exporta y vuelve a firmar el PDF limpio en FirmaEC.`,
    );
  } else {
    findings.push(
      `Integridad estructural /ByteRange verificada (${signatureCount} firma${signatureCount > 1 ? 's' : ''} embebida${signatureCount > 1 ? 's' : ''}).`,
    );
  }

  // 3. Extraer metadatos del diccionario de firma (/Name, /M, /Reason) y del PKCS#7 embebido
  const nameMatch = latin.match(/\/Type\s*\/Sig[\s\S]{0,600}?\/Name\s*\(([^()]{2,120})\)/);
  const dateMatch = latin.match(/\/Type\s*\/Sig[\s\S]{0,600}?\/M\s*\((D:[^()]{8,30})\)/);
  const cmsMeta = hasContentsHex?.[1]
    ? extractPrintableMetadataFromHexContents(hasContentsHex[1])
    : { signerHint: null, issuerHint: null, ecuadorCaDetected: null };

  const signerHint = nameMatch?.[1]?.trim() || cmsMeta.signerHint;
  const signingTimeHint = parsePdfDateString(dateMatch?.[1] ?? null);
  const ecuadorCaDetected = cmsMeta.ecuadorCaDetected;
  const issuerHint = cmsMeta.issuerHint;

  const hasStandardSubFilter = subFilters.some((sf) =>
    /^(?:adbe\.pkcs7\.detached|ETSI\.CAdES\.detached|adbe\.pkcs7\.sha1|ETSI\.RFC3161)$/i.test(sf),
  );
  if (hasStandardSubFilter) {
    findings.push(`Estándar criptográfico compatible con SERCOP detectado (${subFilters.join(', ')}).`);
  } else if (subFilters.length > 0) {
    findings.push(`SubFilter no habitual (${subFilters.join(', ')}): verifica compatibilidad en FirmaEC.`);
  }

  if (ecuadorCaDetected) {
    findings.push(`Autoridad Certificadora acreditada en Ecuador detectada: ${ecuadorCaDetected}.`);
  } else {
    findings.push(
      'No se identificó el texto de una CA ecuatoriana estándar en el bloque CMS; confirma en la app oficial FirmaEC que el certificado esté vigente y no revocado.',
    );
  }

  if (buffer.byteLength > SOCE_RECOMMENDED_MAX_PDF_BYTES) {
    findings.push(
      `Tamaño de ${(buffer.byteLength / (1024 * 1024)).toFixed(2)} MB supera el límite recomendado de 10 MB por archivo en el SOCE.`,
    );
  }

  let status: FirmaEcFileVerificationItem['status'] = 'SIGNED_VALID_STRUCTURE';
  if (!byteRangeValid) {
    status = 'TAMPERED_OR_INVALID';
  } else if (
    !hasStandardSubFilter ||
    buffer.byteLength > SOCE_RECOMMENDED_MAX_PDF_BYTES ||
    !ecuadorCaDetected
  ) {
    status = 'SIGNED_WITH_WARNINGS';
  }

  return {
    fileName,
    extension,
    sizeBytes: buffer.byteLength,
    sha256Hash,
    isPdf: true,
    signatureDetected: true,
    signatureCount,
    byteRangeValid,
    trailingBytesAfterSig,
    subFilters,
    signerHint,
    issuerHint,
    ecuadorCaDetected,
    signingTimeHint,
    status,
    findings,
  };
}

/**
 * Verifica un archivo individual (.pdf) o un paquete de oferta (.zip) listo para el SOCE.
 * Incluye protección contra zip-slip, zip-bomb y límites de tamaño.
 */
export async function verifyFirmaEcUpload(params: {
  fileName: string;
  fileBase64: string;
}): Promise<FirmaEcVerificationReport> {
  const buffer = Buffer.from(params.fileBase64, 'base64');
  if (buffer.byteLength === 0) {
    throw new Error('El archivo cargado está vacío.');
  }
  if (buffer.byteLength > MAX_FIRMAEC_UPLOAD_BYTES) {
    throw new Error('El archivo excede el tamaño máximo permitido de 15 MB para verificación.');
  }

  const packageSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const lowerName = params.fileName.toLowerCase();
  const verifiedAt = new Date().toISOString();

  let packageType: 'PDF' | 'ZIP';
  const files: FirmaEcFileVerificationItem[] = [];

  if (lowerName.endsWith('.zip') || isZipBuffer(buffer)) {
    packageType = 'ZIP';
    const zip = await JSZip.loadAsync(buffer);
    const entries = Object.values(zip.files).filter((entry) => !entry.dir);

    if (entries.length === 0) {
      throw new Error('El archivo .zip no contiene documentos para verificar.');
    }
    if (entries.length > MAX_ZIP_ENTRIES) {
      throw new Error(`El paquete .zip excede el límite seguro de ${MAX_ZIP_ENTRIES} archivos.`);
    }

    let totalUncompressed = 0;
    for (const entry of entries) {
      const rawEntryName =
        (entry as unknown as { unsafeOriginalName?: string }).unsafeOriginalName || entry.name;
      // Omitir archivos ocultos de macOS (__MACOSX/.DS_Store)
      if (entry.name.startsWith('__MACOSX/') || entry.name.endsWith('.DS_Store')) {
        continue;
      }
      if (!isSafeZipEntryPath(rawEntryName) || !isSafeZipEntryPath(entry.name)) {
        throw new Error(
          `El paquete .zip contiene una ruta no segura ("${rawEntryName}") y fue rechazado por seguridad.`,
        );
      }
      const entryBuf = await entry.async('nodebuffer');
      totalUncompressed += entryBuf.byteLength;
      if (totalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
        throw new Error(
          'El tamaño descomprimido del .zip excede el límite seguro de 30 MB.',
        );
      }
      files.push(inspectPdfFirmaEcBuffer(entry.name, entryBuf));
    }

    if (files.length === 0) {
      throw new Error('El paquete .zip solo contenía archivos ocultos del sistema.');
    }
  } else if (lowerName.endsWith('.pdf') || isPdfBuffer(buffer)) {
    packageType = 'PDF';
    files.push(inspectPdfFirmaEcBuffer(params.fileName, buffer));
  } else {
    throw new Error(
      'Formato no soportado. Carga un documento firmado en formato .pdf o un paquete comprimido .zip.',
    );
  }

  const pdfFiles = files.filter((f) => f.isPdf);
  const signedPdfCount = pdfFiles.filter(
    (f) => f.status === 'SIGNED_VALID_STRUCTURE' || f.status === 'SIGNED_WITH_WARNINGS',
  ).length;
  const unsignedPdfCount = pdfFiles.filter((f) => f.status === 'UNSIGNED_PDF').length;
  const invalidOrTamperedCount = files.filter((f) => f.status === 'TAMPERED_OR_INVALID').length;
  const nonPdfCount = files.filter((f) => f.status === 'NON_PDF_FILE').length;
  const warningSignedCount = pdfFiles.filter((f) => f.status === 'SIGNED_WITH_WARNINGS').length;

  let verdict: FirmaEcVerificationReport['verdict'];
  let summary: string;

  if (pdfFiles.length === 0 || unsignedPdfCount > 0 || invalidOrTamperedCount > 0) {
    verdict = 'BLOCKED';
    if (pdfFiles.length === 0) {
      summary =
        'Bloqueado para carga en SOCE: no se encontró ningún archivo PDF dentro del paquete.';
    } else if (invalidOrTamperedCount > 0) {
      summary = `Bloqueado para carga en SOCE: ${invalidOrTamperedCount} archivo(s) presentan daños o alteraciones posteriores a la firma electrónica.`;
    } else {
      summary = `Bloqueado para carga en SOCE: ${unsignedPdfCount} de ${pdfFiles.length} PDF(s) NO tienen firma electrónica embebida.`;
    }
  } else if (warningSignedCount > 0 || nonPdfCount > 0) {
    verdict = 'WARNINGS';
    summary = `Firma electrónica detectada en los ${signedPdfCount} PDF(s), con observaciones menores (${warningSignedCount} aviso(s) de firma/tamaño${nonPdfCount > 0 ? `, ${nonPdfCount} archivo(s) no PDF` : ''}). Valida la revocación en línea en la app FirmaEC antes de subir al SOCE.`;
  } else {
    verdict = 'READY_FOR_SOCE';
    summary = `Paquete estructuralmente listo para el SOCE: ${signedPdfCount}/${pdfFiles.length} PDF(s) con firma electrónica íntegra, /ByteRange validado y CA acreditada en Ecuador.`;
  }

  return {
    packageFileName: params.fileName,
    packageType,
    packageSha256,
    totalFiles: files.length,
    pdfFilesCount: pdfFiles.length,
    signedPdfCount,
    unsignedPdfCount,
    invalidOrTamperedCount,
    verdict,
    summary,
    verifiedAt,
    files,
  };
}