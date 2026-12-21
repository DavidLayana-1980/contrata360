export type EcuadorIdType = 'CEDULA' | 'RUC';
export type EcuadorTaxpayerKind = 'PERSONA_NATURAL' | 'ENTIDAD_PUBLICA' | 'SOCIEDAD_PRIVADA';

export interface EcuadorIdLookupResult {
  idNumber: string;
  idType: EcuadorIdType;
  validFormat: boolean;
  validChecksum: boolean;
  provinceCode: string;
  provinceName: string;
  taxpayerKind: EcuadorTaxpayerKind;
  taxpayerKindLabel: string;
  foundInOfficialRegistry: boolean;
  source: 'SRI_EN_LINEA' | 'VALIDACION_LOCAL';
  legalName: string | null;
  commercialName: string | null;
  status: string | null;
  mainActivity: string | null;
  taxpayerType: string | null;
  regime: string | null;
  accountingRequired: boolean | null;
  retentionAgent: boolean | null;
  specialTaxpayer: boolean | null;
  phantomTaxpayer: boolean;
  mainAddress: string | null;
  legalRepresentativeName: string | null;
  legalRepresentativeId: string | null;
  message: string;
}

const ECUADOR_PROVINCES: Record<string, string> = {
  '01': 'Azuay',
  '02': 'Bolívar',
  '03': 'Cañar',
  '04': 'Carchi',
  '05': 'Cotopaxi',
  '06': 'Chimborazo',
  '07': 'El Oro',
  '08': 'Esmeraldas',
  '09': 'Guayas',
  '10': 'Imbabura',
  '11': 'Loja',
  '12': 'Los Ríos',
  '13': 'Manabí',
  '14': 'Morona Santiago',
  '15': 'Napo',
  '16': 'Pastaza',
  '17': 'Pichincha',
  '18': 'Tungurahua',
  '19': 'Zamora Chinchipe',
  '20': 'Galápagos',
  '21': 'Sucumbíos',
  '22': 'Orellana',
  '23': 'Santo Domingo de los Tsáchilas',
  '24': 'Santa Elena',
  '30': 'Ecuatorianos en el Exterior',
};

const SRI_BASE = 'https://srienlinea.sri.gob.ec/sri-catastro-sujeto-servicio-internet/rest';
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_SIZE = 500;

const lookupCache = new Map<string, { expiresAt: number; data: EcuadorIdLookupResult }>();

function getCached(key: string): EcuadorIdLookupResult | null {
  const entry = lookupCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    lookupCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key: string, data: EcuadorIdLookupResult): void {
  if (lookupCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = lookupCache.keys().next().value;
    if (oldestKey) lookupCache.delete(oldestKey);
  }
  lookupCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

function validateModulo10(digits: number[]): boolean {
  const coefficients = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let product = digits[i] * coefficients[i];
    if (product >= 10) product -= 9;
    sum += product;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === digits[9];
}

function validateModulo11Public(digits: number[]): boolean {
  const coefficients = [3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    sum += digits[i] * coefficients[i];
  }
  const remainder = sum % 11;
  const checkDigit = remainder === 0 ? 0 : 11 - remainder;
  return checkDigit === digits[8];
}

function validateModulo11Private(digits: number[]): boolean {
  const coefficients = [4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += digits[i] * coefficients[i];
  }
  const remainder = sum % 11;
  const checkDigit = remainder === 0 ? 0 : 11 - remainder;
  return checkDigit === digits[9];
}

export function inspectEcuadorIdStructure(raw: string): {
  cleaned: string;
  idType: EcuadorIdType | null;
  validFormat: boolean;
  validChecksum: boolean;
  provinceCode: string;
  provinceName: string;
  taxpayerKind: EcuadorTaxpayerKind;
  taxpayerKindLabel: string;
} {
  const cleaned = raw.replace(/\D/g, '');
  if (cleaned.length !== 10 && cleaned.length !== 13) {
    return {
      cleaned,
      idType: null,
      validFormat: false,
      validChecksum: false,
      provinceCode: '',
      provinceName: '',
      taxpayerKind: 'PERSONA_NATURAL',
      taxpayerKindLabel: 'Identificación incompleta',
    };
  }

  const provinceCode = cleaned.slice(0, 2);
  const provinceName = ECUADOR_PROVINCES[provinceCode] ?? '';
  const digits = cleaned.split('').map((c) => Number(c));
  const thirdDigit = digits[2];

  if (cleaned.length === 10) {
    const validProvince = Boolean(provinceName);
    const validThird = thirdDigit >= 0 && thirdDigit <= 5;
    const validChecksum = validProvince && validThird && validateModulo10(digits);
    return {
      cleaned,
      idType: 'CEDULA',
      validFormat: true,
      validChecksum,
      provinceCode,
      provinceName: provinceName || 'Provincia no reconocida',
      taxpayerKind: 'PERSONA_NATURAL',
      taxpayerKindLabel: 'Persona Natural (Cédula)',
    };
  }

  // RUC de 13 dígitos
  const branch = cleaned.slice(10, 13);
  const branchValid = branch !== '000';
  const validProvince = Boolean(provinceName);

  if (thirdDigit === 6) {
    const publicBranchValid = cleaned.slice(9, 13) !== '0000';
    const validChecksum =
      validProvince &&
      publicBranchValid &&
      (validateModulo11Public(digits) || validateModulo10(digits));
    return {
      cleaned,
      idType: 'RUC',
      validFormat: true,
      validChecksum,
      provinceCode,
      provinceName: provinceName || 'Provincia no reconocida',
      taxpayerKind: 'ENTIDAD_PUBLICA',
      taxpayerKindLabel: 'Entidad del Sector Público',
    };
  }

  if (thirdDigit === 9) {
    const validChecksum = validProvince && branchValid && validateModulo11Private(digits);
    return {
      cleaned,
      idType: 'RUC',
      validFormat: true,
      validChecksum,
      provinceCode,
      provinceName: provinceName || 'Provincia no reconocida',
      taxpayerKind: 'SOCIEDAD_PRIVADA',
      taxpayerKindLabel: 'Sociedad Privada / Jurídica',
    };
  }

  const validNatural = thirdDigit >= 0 && thirdDigit <= 5;
  const validChecksum = validProvince && validNatural && branchValid && validateModulo10(digits);
  return {
    cleaned,
    idType: 'RUC',
    validFormat: true,
    validChecksum,
    provinceCode,
    provinceName: provinceName || 'Provincia no reconocida',
    taxpayerKind: 'PERSONA_NATURAL',
    taxpayerKindLabel: 'Persona Natural con RUC',
  };
}

const SRI_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://srienlinea.sri.gob.ec/',
};

async function fetchSriJson<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: SRI_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

interface SriPersonaResponse {
  identificacion?: string;
  nombreCompleto?: string;
  tipoPersona?: string;
}

interface SriConsolidadoItem {
  numeroRuc?: string;
  razonSocial?: string;
  estadoContribuyenteRuc?: string;
  actividadEconomicaPrincipal?: string;
  tipoContribuyente?: string;
  regimen?: string;
  obligadoLlevarContabilidad?: string;
  agenteRetencion?: string;
  contribuyenteEspecial?: string;
  contribuyenteFantasma?: string;
  representantesLegales?: Array<{
    identificacion?: string;
    nombre?: string;
  }>;
}

interface SriEstablecimientoItem {
  nombreFantasiaComercial?: string | null;
  direccionCompleta?: string | null;
  estado?: string | null;
  matriz?: string | null;
}

function toBooleanFlag(val: string | undefined): boolean | null {
  if (!val) return null;
  const norm = val.trim().toUpperCase();
  if (norm === 'SI' || norm === 'SÍ') return true;
  if (norm === 'NO') return false;
  return null;
}

/**
 * Consulta oficial en línea contra el catastro del SRI (Ecuador) para RUC (13 dígitos)
 * y cédula de identidad (10 dígitos), combinada con validación matemática ecuatoriana.
 */
export async function lookupEcuadorIdentification(rawId: string): Promise<EcuadorIdLookupResult> {
  const structure = inspectEcuadorIdStructure(rawId);

  if (!structure.validFormat || !structure.idType) {
    return {
      idNumber: structure.cleaned,
      idType: structure.cleaned.length > 10 ? 'RUC' : 'CEDULA',
      validFormat: false,
      validChecksum: false,
      provinceCode: '',
      provinceName: '',
      taxpayerKind: 'PERSONA_NATURAL',
      taxpayerKindLabel: 'Identificación inválida',
      foundInOfficialRegistry: false,
      source: 'VALIDACION_LOCAL',
      legalName: null,
      commercialName: null,
      status: null,
      mainActivity: null,
      taxpayerType: null,
      regime: null,
      accountingRequired: null,
      retentionAgent: null,
      specialTaxpayer: null,
      phantomTaxpayer: false,
      mainAddress: null,
      legalRepresentativeName: null,
      legalRepresentativeId: null,
      message: 'Ingresa una cédula de 10 dígitos o un RUC de 13 dígitos.',
    };
  }

  const cached = getCached(structure.cleaned);
  if (cached) return cached;

  const baseResult: EcuadorIdLookupResult = {
    idNumber: structure.cleaned,
    idType: structure.idType,
    validFormat: true,
    validChecksum: structure.validChecksum,
    provinceCode: structure.provinceCode,
    provinceName: structure.provinceName,
    taxpayerKind: structure.taxpayerKind,
    taxpayerKindLabel: structure.taxpayerKindLabel,
    foundInOfficialRegistry: false,
    source: 'VALIDACION_LOCAL',
    legalName: null,
    commercialName: null,
    status: null,
    mainActivity: null,
    taxpayerType: null,
    regime: null,
    accountingRequired: null,
    retentionAgent: null,
    specialTaxpayer: null,
    phantomTaxpayer: false,
    mainAddress: null,
    legalRepresentativeName: null,
    legalRepresentativeId: null,
    message: structure.validChecksum
      ? `${structure.taxpayerKindLabel} · ${structure.provinceName}.`
      : 'El número ingresado no supera la verificación oficial de dígito verificador.',
  };

  if (structure.idType === 'CEDULA') {
    const params = new URLSearchParams({
      numeroIdentificacion: structure.cleaned,
      tipoIdentificacion: 'C',
    });
    const persona = await fetchSriJson<SriPersonaResponse>(
      `${SRI_BASE}/Persona/obtenerPorTipoIdentificacion?${params.toString()}`,
    );

    if (persona?.nombreCompleto) {
      const enriched: EcuadorIdLookupResult = {
        ...baseResult,
        validChecksum: true,
        foundInOfficialRegistry: true,
        source: 'SRI_EN_LINEA',
        legalName: persona.nombreCompleto.trim(),
        taxpayerType: persona.tipoPersona === 'NAT' ? 'Persona Natural' : persona.tipoPersona ?? null,
        message: `Cédula verificada en línea (${structure.provinceName}).`,
      };
      setCached(structure.cleaned, enriched);
      return enriched;
    }

    const fallback: EcuadorIdLookupResult = {
      ...baseResult,
      message: structure.validChecksum
        ? `Cédula con formato válido (${structure.provinceName}). Si el servicio público no respondió, completa tu nombre manualmente.`
        : 'La cédula no coincide con el algoritmo oficial ecuatoriano. Revisa los dígitos ingresados.',
    };
    return fallback;
  }

  // Consulta para RUC de 13 dígitos: Consolidado + Persona + Establecimiento en paralelo
  const rucParams = new URLSearchParams({ ruc: structure.cleaned });
  const personaParams = new URLSearchParams({
    numeroIdentificacion: structure.cleaned,
    tipoIdentificacion: 'R',
  });
  const estabParams = new URLSearchParams({ numeroRuc: structure.cleaned });

  const [consolidado, persona, establecimientos] = await Promise.all([
    fetchSriJson<SriConsolidadoItem[]>(
      `${SRI_BASE}/ConsolidadoContribuyente/obtenerPorNumerosRuc?${rucParams.toString()}`,
    ),
    fetchSriJson<SriPersonaResponse>(
      `${SRI_BASE}/Persona/obtenerPorTipoIdentificacion?${personaParams.toString()}`,
    ),
    fetchSriJson<SriEstablecimientoItem[]>(
      `${SRI_BASE}/Establecimiento/consultarPorNumeroRuc?${estabParams.toString()}`,
    ),
  ]);

  const item = Array.isArray(consolidado) && consolidado.length > 0 ? consolidado[0] : null;
  const matriz =
    Array.isArray(establecimientos) && establecimientos.length > 0
      ? establecimientos.find((e) => e.matriz === 'SI') ?? establecimientos[0]
      : null;
  const firstRep =
    item?.representantesLegales && item.representantesLegales.length > 0
      ? item.representantesLegales[0]
      : null;

  const resolvedName = item?.razonSocial?.trim() || persona?.nombreCompleto?.trim() || null;

  if (resolvedName) {
    const status = item?.estadoContribuyenteRuc?.trim() || null;
    const phantom = item?.contribuyenteFantasma?.trim().toUpperCase() === 'SI';

    const enriched: EcuadorIdLookupResult = {
      ...baseResult,
      validChecksum: true,
      foundInOfficialRegistry: true,
      source: 'SRI_EN_LINEA',
      legalName: resolvedName,
      commercialName: matriz?.nombreFantasiaComercial?.trim() || null,
      status,
      mainActivity: item?.actividadEconomicaPrincipal?.trim() || null,
      taxpayerType: item?.tipoContribuyente?.trim() || structure.taxpayerKindLabel,
      regime: item?.regimen?.trim() || null,
      accountingRequired: toBooleanFlag(item?.obligadoLlevarContabilidad),
      retentionAgent: toBooleanFlag(item?.agenteRetencion),
      specialTaxpayer: toBooleanFlag(item?.contribuyenteEspecial),
      phantomTaxpayer: phantom,
      mainAddress: matriz?.direccionCompleta?.trim() || null,
      legalRepresentativeName: firstRep?.nombre?.trim() || null,
      legalRepresentativeId: firstRep?.identificacion?.trim() || null,
      message: phantom
        ? 'Atención: este RUC registra alerta de contribuyente fantasma en el SRI.'
        : `RUC verificado en el SRI${status ? ` · Estado: ${status}` : ''}.`,
    };
    setCached(structure.cleaned, enriched);
    return enriched;
  }

  return {
    ...baseResult,
    message: structure.validChecksum
      ? `RUC con estructura válida (${structure.taxpayerKindLabel} · ${structure.provinceName}). No se obtuvo respuesta del SRI en este momento; puedes escribir la razón social manualmente.`
      : 'El RUC ingresado no supera la verificación oficial ecuatoriana. Revisa los 13 dígitos.',
  };
}