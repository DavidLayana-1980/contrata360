import crypto from 'node:crypto';
import JSZip from 'jszip';
import { extractText } from 'unpdf';
import type {
  OfferAnnexDraftItem,
  OfferPliegoExtractedSpec,
  supplierOfferPackages,
} from '../db/schema.ts';
import { getGeminiClient, PLIEGO_COPILOT_MODEL } from '../lib/gemini.ts';
import { buildCleanDocxBuffer } from './template-antivirus.ts';

export const MAX_PLIEGO_PDF_BYTES = 8 * 1024 * 1024; // 8 MB

function isPdfBuffer(buffer: Buffer): boolean {
  if (buffer.byteLength < 8) return false;
  return buffer.subarray(0, 16).toString('latin1').includes('%PDF-');
}

function sanitizeZipFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_');
}

export interface PliegoCopilotExtractionResult {
  extractedSpec: OfferPliegoExtractedSpec;
  annexDrafts: OfferAnnexDraftItem[];
  sourceSha256Hash: string;
  extractionModel: string;
}

const PLIEGO_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    soceCode: {
      type: 'string',
      description: 'Código del proceso en el SOCE (ej. SIE-GADMQ-2026-014) o vacío si no aparece.',
    },
    entityName: {
      type: 'string',
      description: 'Nombre oficial de la Entidad Contratante ecuatoriana.',
    },
    processTitle: {
      type: 'string',
      description: 'Objeto de la contratación según el pliego o TDR.',
    },
    procedureType: {
      type: 'string',
      description:
        'Tipo de procedimiento LOSNCP vigente: SUBASTA_INVERSA, LICITACION, INFIMA_CUANTIA, CONCURSO_CONSULTORIA, CATALOGO_ELECTRONICO, GIRO_ESPECIFICO_NEGOCIO o REGIMEN_ESPECIAL.',
    },
    cpcCode: {
      type: 'string',
      description: 'Código CPC Nivel 5 o Nivel 9 principal (solo dígitos) o vacío si no consta.',
    },
    budgetUsd: {
      type: 'number',
      description: 'Presupuesto referencial sin IVA en USD (0 si no figura en el documento).',
    },
    deliveryDays: {
      type: 'integer',
      description: 'Plazo de ejecución/entrega en días calendario (0 si no se especifica).',
    },
    offerValidityDays: {
      type: 'integer',
      description: 'Vigencia de la oferta en días calendario (ej. 90 o 60, 0 si no consta).',
    },
    paymentTerms: {
      type: 'string',
      description: 'Forma de pago (anticipo, contra entrega, planillas, etc.).',
    },
    questionsDeadline: {
      type: 'string',
      description: 'Fecha/hora límite de preguntas si aparece en el cronograma, o vacío.',
    },
    submissionDeadline: {
      type: 'string',
      description: 'Fecha/hora límite de entrega de ofertas si aparece en el cronograma, o vacío.',
    },
    summary: {
      type: 'string',
      description: 'Resumen ejecutivo claro en español de 2-3 oraciones sobre el alcance del pliego.',
    },
    technicalRequirements: {
      type: 'array',
      items: { type: 'string' },
      description: 'Lista concreta de especificaciones técnicas / TDR obligatorios.',
    },
    experienceRequirements: {
      type: 'array',
      items: { type: 'string' },
      description: 'Requisitos de experiencia general, específica, personal técnico o equipo mínimo.',
    },
    evaluationCriteria: {
      type: 'array',
      items: { type: 'string' },
      description: 'Parámetros de evaluación cumple/no cumple o puntaje.',
    },
    requiredGuarantees: {
      type: 'array',
      items: { type: 'string' },
      description: 'Garantías exigidas (fiel cumplimiento, buen uso de anticipo, garantía técnica).',
    },
    criticalAlerts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', description: 'HIGH, MEDIUM o INFO' },
          title: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['severity', 'title', 'detail'],
      },
      description:
        'Alertas críticas normativas (direccionamiento a marcas, procedimientos derogados Oct 2025, plazos irrazonables, CPC no habilitado en RUP, retención 0,4% DE 461).',
    },
    annexDrafts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Ej. FORM-1.1, FORM-1.3, FORM-1.5, ANEXO-TEC, ANEXO-GAR' },
          title: { type: 'string', description: 'Título formal del formulario o anexo exigido' },
          mandatory: { type: 'boolean' },
          requiresFirmaEc: { type: 'boolean' },
          sourceReference: { type: 'string', description: 'Sección del pliego o norma SERCOP' },
          content: {
            type: 'string',
            description:
              'Borrador redactado en español formal ecuatoriano listo para revisión y exportación a Word/PDF. Usa [COMPLETAR: ...] para datos comerciales variables como precio unitario o nombre de contacto.',
          },
        },
        required: ['code', 'title', 'mandatory', 'requiresFirmaEc', 'sourceReference', 'content'],
      },
      description:
        'Entre 4 y 6 borradores completos de anexos de oferta (Carta de Presentación y Compromiso, Datos Generales del Oferente, Cumplimiento de Especificaciones Técnicas/TDR, Compromiso de Garantía Técnica / Plazo / VAE, Matriz de Experiencia).',
    },
  },
  required: [
    'soceCode',
    'entityName',
    'processTitle',
    'procedureType',
    'cpcCode',
    'budgetUsd',
    'summary',
    'technicalRequirements',
    'experienceRequirements',
    'evaluationCriteria',
    'requiredGuarantees',
    'criticalAlerts',
    'annexDrafts',
  ],
};

function normalizeProcedureType(raw: string | undefined | null): string {
  const allowed = new Set([
    'SUBASTA_INVERSA',
    'LICITACION',
    'INFIMA_CUANTIA',
    'CONCURSO_CONSULTORIA',
    'CATALOGO_ELECTRONICO',
    'GIRO_ESPECIFICO_NEGOCIO',
    'REGIMEN_ESPECIAL',
  ]);
  const upper = (raw ?? '').trim().toUpperCase().replace(/\s+/g, '_');
  if (allowed.has(upper)) return upper;
  if (upper.includes('SUBASTA')) return 'SUBASTA_INVERSA';
  if (upper.includes('INFIMA')) return 'INFIMA_CUANTIA';
  if (upper.includes('CONSULT')) return 'CONCURSO_CONSULTORIA';
  if (upper.includes('CATALOGO')) return 'CATALOGO_ELECTRONICO';
  if (upper.includes('ESPECIAL')) return 'REGIMEN_ESPECIAL';
  return 'LICITACION';
}

/**
 * Extrae requisitos estructurados y genera borradores de anexos desde un Pliego PDF o texto
 * usando el SDK @google/genai (Interactions API, modelo gemini-helium, store: false).
 */
export async function extractPliegoAndGenerateOfferDrafts(params: {
  pdfBase64?: string;
  pastedText?: string;
  fileName?: string;
  supplierOrg: {
    name: string;
    ruc: string;
    sriStatus: string | null;
    sriMainActivity: string | null;
    sriLegalRepName: string | null;
    sriAddress: string | null;
  };
  rupEnabledCpcs: string[];
  validVaultCategories: string[];
}): Promise<PliegoCopilotExtractionResult> {
  let pdfBuffer: Buffer | null = null;
  let extractedLocalText = '';

  if (params.pdfBase64) {
    pdfBuffer = Buffer.from(params.pdfBase64, 'base64');
    if (pdfBuffer.byteLength === 0) {
      throw new Error('El archivo PDF del pliego está vacío.');
    }
    if (pdfBuffer.byteLength > MAX_PLIEGO_PDF_BYTES) {
      throw new Error('El PDF del pliego excede el máximo permitido de 8 MB.');
    }
    if (!isPdfBuffer(pdfBuffer)) {
      throw new Error('El archivo cargado no tiene cabecera válida de PDF (%PDF-).');
    }

    try {
      const res = await extractText(new Uint8Array(pdfBuffer), { mergePages: true });
      extractedLocalText = typeof res.text === 'string' ? res.text.trim() : '';
    } catch {
      extractedLocalText = '';
    }
  }

  const combinedText = [params.pastedText?.trim(), extractedLocalText]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 60_000);

  if (!pdfBuffer && combinedText.length < 30) {
    throw new Error(
      'Adjunta un Pliego/TDR en formato PDF o pega al menos 30 caracteres del contenido del pliego.',
    );
  }

  const sourceSha256Hash = crypto
    .createHash('sha256')
    .update(pdfBuffer ?? Buffer.from(combinedText, 'utf8'))
    .digest('hex');

  const ai = getGeminiClient();

  const supplierProfileBlock = [
    `PERFIL REAL DEL OFERENTE (USA ESTOS DATOS EN LOS BORRADORES DE ANEXOS):`,
    `- Razón Social: ${params.supplierOrg.name}`,
    `- RUC: ${params.supplierOrg.ruc}`,
    `- Estado SRI: ${params.supplierOrg.sriStatus || 'No verificado aún'}`,
    `- Actividad Económica Principal SRI: ${params.supplierOrg.sriMainActivity || '[COMPLETAR: Actividad SRI]'}`,
    `- Representante Legal: ${params.supplierOrg.sriLegalRepName || '[COMPLETAR: Nombre del Representante Legal]'}`,
    `- Dirección: ${params.supplierOrg.sriAddress || '[COMPLETAR: Ciudad y dirección tributaria]'}`,
    `- CPCs habilitados en el RUP del oferente: ${params.rupEnabledCpcs.length > 0 ? params.rupEnabledCpcs.join(', ') : 'NINGUNO REGISTRADO EN BÓVEDA'}`,
    `- Categorías vigentes en Bóveda Habilitante: ${params.validVaultCategories.length > 0 ? params.validVaultCategories.join(', ') : 'Bóveda sin respaldos vigentes'}`,
    `- Fecha de elaboración: ${new Date().toISOString().slice(0, 10)}`,
  ].join('\n');

  const systemInstruction = `Eres un especialista senior en Contratación Pública del Ecuador (LOSNCP reformada en octubre 2025, RGLOSNCP DE 193, Decreto Ejecutivo 461 de julio 2026 con retención del 0,4 % SERCOP cuando supere USD 10.000, y normativa SERCOP / SOCE).
Analiza el Pliego / TDR proporcionado y devuelve ÚNICAMENTE JSON estructurado acorde al esquema.
Reglas obligatorias:
1. Extrae los datos reales del documento sin inventar precios ni certificaciones que el proveedor no tiene.
2. Verifica si el CPC principal del pliego está cubierto por los CPCs habilitados en el RUP del oferente; si no coincide, genera una alerta criticalAlerts con severity "HIGH".
3. Si el presupuesto referencial supera USD 10.000, añade una alerta "INFO" recordando la retención del 0,4 % SERCOP (DE 461 Jul 2026) al cotizar márgenes.
4. Detecta procedimientos derogados en octubre 2025 (Menor Cuantía, Cotización, Lista Corta) o marcas exclusivas sin equivalente ("o equivalente") y repórtalos en criticalAlerts.
5. Genera entre 4 y 6 borradores completos de anexos formales en español ecuatoriano (ej. Carta de Presentación y Compromiso, Datos Generales del Oferente, Cumplimiento de Especificaciones Técnicas / TDR, Compromiso de Plazo, Garantía Técnica y VAE, Matriz de Experiencia) prellenados con la Razón Social y RUC del oferente, usando marcadores claros [COMPLETAR: ...] donde falten cifras comerciales o firmas.`;

  const inputBlocks: Array<
    | { type: 'document'; mime_type: string; data: string }
    | { type: 'text'; text: string }
  > = [];

  if (pdfBuffer) {
    inputBlocks.push({
      type: 'document',
      mime_type: 'application/pdf',
      data: pdfBuffer.toString('base64'),
    });
  }

  inputBlocks.push({
    type: 'text',
    text: [
      supplierProfileBlock,
      params.fileName ? `Nombre del archivo fuente: ${params.fileName}` : '',
      params.pastedText?.trim()
        ? `TEXTO ADICIONAL DEL PLIEGO / TDR PROPORCIONADO:\n${params.pastedText.trim().slice(0, 35_000)}`
        : 'Analiza el archivo PDF adjunto en su integridad y genera la extracción estructurada y los borradores de anexos.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const interaction = await ai.interactions.create({
    model: PLIEGO_COPILOT_MODEL,
    input: inputBlocks,
    system_instruction: systemInstruction,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: PLIEGO_EXTRACTION_SCHEMA,
    },
    store: false,
  });

  const rawJsonText = interaction.output_text?.trim();
  if (!rawJsonText) {
    throw new Error('El modelo no devolvió una respuesta estructurada del pliego. Intenta nuevamente.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJsonText) as Record<string, unknown>;
  } catch {
    throw new Error('La respuesta estructurada del pliego no pudo interpretarse como JSON válido.');
  }

  const cpcClean = String(parsed['cpcCode'] ?? '').replace(/\D/g, '').slice(0, 9);
  const budgetNum = Number(parsed['budgetUsd'] ?? 0);
  const safeBudget = Number.isFinite(budgetNum) && budgetNum > 0 ? budgetNum : 0;
  const nowIso = new Date().toISOString();

  const rawAlerts = Array.isArray(parsed['criticalAlerts']) ? parsed['criticalAlerts'] : [];
  const criticalAlerts: OfferPliegoExtractedSpec['criticalAlerts'] = rawAlerts.map((item) => {
    const obj = (item ?? {}) as Record<string, unknown>;
    const sevRaw = String(obj['severity'] ?? 'INFO').toUpperCase();
    const severity: 'HIGH' | 'MEDIUM' | 'INFO' =
      sevRaw === 'HIGH' || sevRaw === 'MEDIUM' ? sevRaw : 'INFO';
    return {
      severity,
      title: String(obj['title'] ?? 'Observación normativa'),
      detail: String(obj['detail'] ?? ''),
    };
  });

  // Verificación determinística adicional: cruce CPC contra RUP y retención DE 461
  if (cpcClean.length >= 5) {
    const cpcMatched = params.rupEnabledCpcs.some(
      (rupCpc) => rupCpc === cpcClean || cpcClean.startsWith(rupCpc) || rupCpc.startsWith(cpcClean),
    );
    const alreadyHasCpcAlert = criticalAlerts.some((a) => /cpc|rup/i.test(a.title));
    if (!cpcMatched && !alreadyHasCpcAlert) {
      criticalAlerts.unshift({
        severity: 'HIGH',
        title: `CPC ${cpcClean} no consta en tu RUP registrado en Bóveda`,
        detail:
          params.rupEnabledCpcs.length === 0
            ? 'Aún no has importado tu Certificado RUP en la Bóveda. Impórtalo en Carpeta 02 para verificar habilitación antes de ofertar.'
            : `Tus CPCs habilitados actuales (${params.rupEnabledCpcs.slice(0, 5).join(', ')}) no incluyen el código ${cpcClean}. Solicita habilitación CPC en el SOCE antes del cierre.`,
      });
    }
  }

  if (safeBudget > 10_000 && !criticalAlerts.some((a) => /0[.,]4\s*%|de\s*461/i.test(a.title + a.detail))) {
    criticalAlerts.push({
      severity: 'INFO',
      title: 'Aplica retención del 0,4 % SERCOP (Decreto Ejecutivo 461)',
      detail: `El presupuesto referencial (USD ${safeBudget.toLocaleString('en-US', { minimumFractionDigits: 2 })}) supera USD 10.000. Considera la retención del 0,4 % sobre el monto adjudicado al calcular tu oferta económica.`,
    });
  }

  const toStringList = (val: unknown): string[] =>
    Array.isArray(val) ? val.map((x) => String(x ?? '').trim()).filter(Boolean) : [];

  const extractedSpec: OfferPliegoExtractedSpec = {
    soceCode: String(parsed['soceCode'] ?? '').trim() || null,
    entityName: String(parsed['entityName'] ?? '').trim() || null,
    processTitle: String(parsed['processTitle'] ?? '').trim() || null,
    procedureType: normalizeProcedureType(String(parsed['procedureType'] ?? '')),
    cpcCode: cpcClean || null,
    budgetUsd: safeBudget > 0 ? safeBudget : null,
    deliveryDays: Number(parsed['deliveryDays']) > 0 ? Math.round(Number(parsed['deliveryDays'])) : null,
    offerValidityDays:
      Number(parsed['offerValidityDays']) > 0
        ? Math.round(Number(parsed['offerValidityDays']))
        : null,
    paymentTerms: String(parsed['paymentTerms'] ?? '').trim() || null,
    questionsDeadline: String(parsed['questionsDeadline'] ?? '').trim() || null,
    submissionDeadline: String(parsed['submissionDeadline'] ?? '').trim() || null,
    technicalRequirements: toStringList(parsed['technicalRequirements']),
    experienceRequirements: toStringList(parsed['experienceRequirements']),
    evaluationCriteria: toStringList(parsed['evaluationCriteria']),
    requiredGuarantees: toStringList(parsed['requiredGuarantees']),
    criticalAlerts,
    summary: String(parsed['summary'] ?? '').trim() || 'Extracción estructurada completada.',
  };

  const rawDrafts = Array.isArray(parsed['annexDrafts']) ? parsed['annexDrafts'] : [];
  const annexDrafts: OfferAnnexDraftItem[] = rawDrafts.map((d, idx) => {
    const obj = (d ?? {}) as Record<string, unknown>;
    return {
      id: `annex-${idx + 1}-${crypto.randomBytes(2).toString('hex')}`,
      code: String(obj['code'] ?? `ANEXO-${idx + 1}`).trim(),
      title: String(obj['title'] ?? `Anexo de Oferta ${idx + 1}`).trim(),
      mandatory: obj['mandatory'] !== false,
      requiresFirmaEc: obj['requiresFirmaEc'] !== false,
      sourceReference: String(obj['sourceReference'] ?? 'Pliego SOCE / SERCOP').trim(),
      content: String(obj['content'] ?? '').trim(),
      updatedAt: nowIso,
    };
  });

  return {
    extractedSpec,
    annexDrafts,
    sourceSha256Hash,
    extractionModel: PLIEGO_COPILOT_MODEL,
  };
}

/**
 * Construye un paquete .zip descargable con todos los borradores de anexos en formato Word (.docx)
 * listos para revisión comercial, exportación a PDF y firma electrónica en FirmaEC.
 */
export async function buildOfferAnnexesZipBuffer(params: {
  offerPackage: typeof supplierOfferPackages.$inferSelect;
  supplierOrg: { name: string; ruc: string };
}): Promise<Buffer> {
  const { offerPackage, supplierOrg } = params;
  const zip = new JSZip();

  const drafts = offerPackage.annexDraftsJson ?? [];
  const instructions = [
    `CONTRATA 360 — PAQUETE DE BORRADORES DE ANEXOS DE OFERTA SOCE`,
    `===============================================================`,
    `Proceso SOCE: ${offerPackage.soceCode}`,
    `Entidad Contratante: ${offerPackage.entityName}`,
    `Objeto: ${offerPackage.processTitle}`,
    `CPC: ${offerPackage.cpcCode || 'Por confirmar'} · Presupuesto Ref.: USD ${Number(offerPackage.budgetUsd).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    `Oferente: ${supplierOrg.name} (RUC: ${supplierOrg.ruc})`,
    `Generado: ${new Date().toISOString().slice(0, 10)}`,
    ``,
    `PASOS OBLIGATORIOS ANTES DE SUBIR AL PORTAL SOCE:`,
    `1. Abre cada archivo .docx de esta carpeta y reemplaza todos los campos marcados como [COMPLETAR: ...].`,
    `2. Revisa que los valores económicos, plazos y marcas cumplan 100% el Pliego y Actas de Aclaraciones.`,
    `3. Exporta cada documento finalizado a formato PDF (.pdf) sin superar 10 MB por archivo.`,
    `4. Firma cada PDF individualmente en la aplicación oficial FirmaEC con el certificado .p12/token del Representante Legal (NO vuelvas a editar o guardar el PDF después de firmarlo).`,
    `5. Comprime los PDFs firmados en un .zip y súbelo al "Verificador FirmaEC" de Contrata 360 para confirmar integridad criptográfica antes de enviarlo al SOCE.`,
    ``,
    `ANEXOS INCLUIDOS (${drafts.length}):`,
    ...drafts.map(
      (d, idx) =>
        `  ${String(idx + 1).padStart(2, '0')}. [${d.code}] ${d.title} (${d.mandatory ? 'Obligatorio' : 'Complementario'}${d.requiresFirmaEc ? ' · Requiere FirmaEC' : ''})`,
    ),
  ].join('\n');

  zip.file('00_INSTRUCCIONES_FIRMAEC_SOCE.txt', instructions);

  for (let i = 0; i < drafts.length; i += 1) {
    const draft = drafts[i];
    const headerBlock = [
      `PROCESO SOCE: ${offerPackage.soceCode}`,
      `ENTIDAD CONTRATANTE: ${offerPackage.entityName}`,
      `OFERENTE: ${supplierOrg.name} · RUC: ${supplierOrg.ruc}`,
      `REFERENCIA: ${draft.code} — ${draft.sourceReference}`,
      '',
      draft.content,
    ].join('\n');

    const docxBuf = await buildCleanDocxBuffer({
      title: `${draft.code} — ${draft.title}`,
      isoCode: `CONTRATA360-${sanitizeZipFileName(draft.code)}`,
      bodyText: headerBlock,
      values: {
        soce_code: offerPackage.soceCode,
        organization_name: supplierOrg.name,
        organization_ruc: supplierOrg.ruc,
      },
    });

    const prefix = String(i + 1).padStart(2, '0');
    const safeFile = sanitizeZipFileName(`${prefix}_${draft.code}_${draft.title.slice(0, 40)}.docx`);
    zip.file(safeFile, docxBuf);
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}