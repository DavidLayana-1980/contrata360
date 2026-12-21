export function parseBooleanFlag(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw === null) return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '') return defaultValue;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return defaultValue;
}

const viteEnv =
  typeof import.meta !== 'undefined'
    ? ((import.meta as { env?: Record<string, string | undefined> }).env ?? {})
    : {};

const nodeEnv = typeof process !== 'undefined' ? (process.env ?? {}) : {};

/**
 * En servidor: controla el Portal 01 (Entidades Públicas) con ENABLE_ENTITY_PORTAL.
 * Por defecto permanece encendido en local/desarrollo y oculto si se define false en producción Año 1.
 */
export function isEntityPortalEnabledServer(): boolean {
  const defaultVal = nodeEnv['NODE_ENV'] !== 'production';
  return parseBooleanFlag(nodeEnv['ENABLE_ENTITY_PORTAL'], defaultVal);
}

/**
 * En cliente (Vite): lee VITE_ENABLE_ENTITY_PORTAL como valor inicial antes de sincronizar con /api/auth/config.
 */
export function isEntityPortalEnabledClient(): boolean {
  const defaultVal = viteEnv['MODE'] !== 'production';
  return parseBooleanFlag(viteEnv['VITE_ENABLE_ENTITY_PORTAL'], defaultVal);
}

const rawAppName = (viteEnv['VITE_APP_NAME'] || nodeEnv['APP_NAME'] || '').trim();

export const appConfig = {
  appName:
    rawAppName && !rawAppName.toLowerCase().includes('normapublica')
      ? rawAppName
      : 'Contrata 360',
  entityPortalEnabledDefault: isEntityPortalEnabledClient(),
};