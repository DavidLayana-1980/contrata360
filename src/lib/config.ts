export const appConfig = {
  appName:
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_APP_NAME) ||
    (typeof process !== 'undefined' && process.env?.['APP_NAME']) ||
    'Contrata 360',
};