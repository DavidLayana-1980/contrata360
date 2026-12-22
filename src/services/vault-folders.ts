import path from 'node:path';

export type VaultFolderCode =
  | '01_LEGAL_CORPORATIVO'
  | '02_HABILITACION_SERCOP'
  | '03_CUMPLIMIENTO_FISCAL_LABORAL'
  | '04_FINANCIERO_PATRIMONIAL'
  | '05_EXPERIENCIA_TECNICA'
  | '06_PROCESO_ESPECIFICO';

export type VaultReusabilityScope =
  | 'REUSABLE_PERMANENT'
  | 'REUSABLE_PERIODIC'
  | 'PROCESS_SPECIFIC';

export interface VaultFolderDefinition {
  code: VaultFolderCode;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
  defaultScope: VaultReusabilityScope;
  defaultCategories: string[];
  defaultValidityDays: number | null;
}

/**
 * Taxonomía oficial de 6 carpetas reutilizables para proveedores del Estado ecuatoriano
 * (LOSNCP Oct 2025 · RGLOSNCP DE 193 · SERCOP).
 */
export const VAULT_FOLDER_DEFINITIONS: VaultFolderDefinition[] = [
  {
    code: '01_LEGAL_CORPORATIVO',
    order: 1,
    label: '01. Legal y Corporativo',
    shortLabel: 'Legal',
    description:
      'RUC, nombramiento del representante legal, estatutos, nómina de accionistas y Perfil de Integridad.',
    defaultScope: 'REUSABLE_PERMANENT',
    defaultCategories: ['RUC', 'NOMBRAMIENTO', 'PERFIL_INTEGRIDAD'],
    defaultValidityDays: null,
  },
  {
    code: '02_HABILITACION_SERCOP',
    order: 2,
    label: '02. Habilitación SERCOP / RUP',
    shortLabel: 'RUP / CPC',
    description:
      'Certificado RUP habilitado con lista de CPC Nivel 5/9 y respaldos de Valor Agregado Ecuatoriano (VAE).',
    defaultScope: 'REUSABLE_PERMANENT',
    defaultCategories: ['RUP'],
    defaultValidityDays: null,
  },
  {
    code: '03_CUMPLIMIENTO_FISCAL_LABORAL',
    order: 3,
    label: '03. Cumplimiento SRI / IESS',
    shortLabel: 'SRI / IESS',
    description:
      'Certificados de cumplimiento tributario (SRI), obligaciones patronales (IESS) y patente municipal.',
    defaultScope: 'REUSABLE_PERIODIC',
    defaultCategories: ['SRI', 'IESS'],
    defaultValidityDays: 30,
  },
  {
    code: '04_FINANCIERO_PATRIMONIAL',
    order: 4,
    label: '04. Financiero y Patrimonial',
    shortLabel: 'Financiero',
    description:
      'Estados financieros auditados, declaración del Impuesto a la Renta (Form. 101/102) e índices de solvencia.',
    defaultScope: 'REUSABLE_PERIODIC',
    defaultCategories: ['FINANCIERO'],
    defaultValidityDays: 365,
  },
  {
    code: '05_EXPERIENCIA_TECNICA',
    order: 5,
    label: '05. Experiencia, Personal y Equipo',
    shortLabel: 'Experiencia',
    description:
      'Actas entrega-recepción definitivas, facturas de respaldo, títulos SENESCYT, matrículas y hojas de vida.',
    defaultScope: 'REUSABLE_PERMANENT',
    defaultCategories: ['EXPERIENCIA', 'TECNICO'],
    defaultValidityDays: null,
  },
  {
    code: '06_PROCESO_ESPECIFICO',
    order: 6,
    label: '06. Específicos de Proceso SOCE',
    shortLabel: 'Por Proceso',
    description:
      'Documentos de un solo uso por proceso: cartas de distribuidor exclusivo, garantías, cronogramas y anexos ad-hoc.',
    defaultScope: 'PROCESS_SPECIFIC',
    defaultCategories: [],
    defaultValidityDays: 60,
  },
];

export const VALID_VAULT_FOLDER_CODES = new Set<VaultFolderCode>(
  VAULT_FOLDER_DEFINITIONS.map((f) => f.code),
);

export function resolveVaultFolderForCategory(
  category: string,
  explicitFolderCode?: string | null,
): VaultFolderCode {
  if (explicitFolderCode && VALID_VAULT_FOLDER_CODES.has(explicitFolderCode as VaultFolderCode)) {
    return explicitFolderCode as VaultFolderCode;
  }
  const cat = category.toUpperCase();
  if (cat === 'RUP') return '02_HABILITACION_SERCOP';
  if (cat === 'SRI' || cat === 'IESS') return '03_CUMPLIMIENTO_FISCAL_LABORAL';
  if (cat === 'FINANCIERO') return '04_FINANCIERO_PATRIMONIAL';
  if (cat === 'EXPERIENCIA' || cat === 'TECNICO') return '05_EXPERIENCIA_TECNICA';
  if (cat === 'RUC' || cat === 'NOMBRAMIENTO' || cat === 'PERFIL_INTEGRIDAD') {
    return '01_LEGAL_CORPORATIVO';
  }
  return '06_PROCESO_ESPECIFICO';
}

export function resolveReusabilityScope(
  folderCode: VaultFolderCode,
  explicitScope?: string | null,
): VaultReusabilityScope {
  if (
    explicitScope === 'REUSABLE_PERMANENT' ||
    explicitScope === 'REUSABLE_PERIODIC' ||
    explicitScope === 'PROCESS_SPECIFIC'
  ) {
    return explicitScope;
  }
  const def = VAULT_FOLDER_DEFINITIONS.find((f) => f.code === folderCode);
  return def?.defaultScope ?? 'REUSABLE_PERMANENT';
}

export function resolveDefaultValidityDays(
  category: string,
  folderCode: VaultFolderCode,
  explicitValidityDays?: number | null,
): number | null {
  if (
    typeof explicitValidityDays === 'number' &&
    Number.isInteger(explicitValidityDays) &&
    explicitValidityDays > 0 &&
    explicitValidityDays <= 3650
  ) {
    return explicitValidityDays;
  }
  const cat = category.toUpperCase();
  if (cat === 'SRI' || cat === 'IESS') return 30;
  if (cat === 'PERFIL_INTEGRIDAD') return 180;
  if (cat === 'FINANCIERO') return 365;
  const def = VAULT_FOLDER_DEFINITIONS.find((f) => f.code === folderCode);
  return def?.defaultValidityDays ?? null;
}

/**
 * Calcula automáticamente la fecha de caducidad cuando el usuario ingresa la fecha de emisión
 * y no especificó vencimiento explícito pero la categoría tiene vigencia periódica (ej. SRI/IESS 30d).
 */
export function computeAutoExpiresAt(params: {
  category: string;
  folderCode: VaultFolderCode;
  issuedAt: Date | null;
  explicitExpiresAt: Date | null;
  validityDays?: number | null;
}): { expiresAt: Date | null; effectiveValidityDays: number | null; autoCalculated: boolean } {
  const effectiveValidityDays = resolveDefaultValidityDays(
    params.category,
    params.folderCode,
    params.validityDays,
  );

  if (params.explicitExpiresAt && !Number.isNaN(params.explicitExpiresAt.getTime())) {
    return {
      expiresAt: params.explicitExpiresAt,
      effectiveValidityDays,
      autoCalculated: false,
    };
  }

  if (params.issuedAt && !Number.isNaN(params.issuedAt.getTime()) && effectiveValidityDays) {
    const computed = new Date(params.issuedAt.getTime());
    computed.setUTCDate(computed.getUTCDate() + effectiveValidityDays);
    return {
      expiresAt: computed,
      effectiveValidityDays,
      autoCalculated: true,
    };
  }

  return {
    expiresAt: null,
    effectiveValidityDays,
    autoCalculated: false,
  };
}

export function computeDaysRemaining(expiresAt: Date | null, now = new Date()): number | null {
  if (!expiresAt || Number.isNaN(expiresAt.getTime())) return null;
  const diffMs = expiresAt.getTime() - now.getTime();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

const SAFE_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.zip': 'application/zip',
  '.p7m': 'application/pkcs7-mime',
};

/**
 * Resuelve un Content-Type seguro para descargas autenticadas (nunca text/html ni svg inline).
 */
export function resolveSafeDownloadMimeType(
  fileName: string | null | undefined,
  storedMime?: string | null,
): string {
  const ext = fileName ? path.extname(fileName).toLowerCase() : '';
  if (ext && SAFE_MIME_BY_EXT[ext]) {
    return SAFE_MIME_BY_EXT[ext];
  }
  if (storedMime && Object.values(SAFE_MIME_BY_EXT).includes(storedMime.toLowerCase())) {
    return storedMime.toLowerCase();
  }
  return 'application/octet-stream';
}