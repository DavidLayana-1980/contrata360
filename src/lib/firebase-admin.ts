import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseConfigFile {
  projectId?: string;
  apiKey?: string;
}

function loadFirebaseProjectConfig(): { projectId: string | null; hasValidApiKey: boolean } {
  const configPath = path.resolve(__dirname, '../../firebase-applet-config.json');
  let fileConfig: FirebaseConfigFile = {};

  if (fs.existsSync(configPath)) {
    try {
      const raw = fs.readFileSync(configPath, 'utf8');
      fileConfig = JSON.parse(raw) as FirebaseConfigFile;
    } catch {
      fileConfig = {};
    }
  }

  const projectId =
    fileConfig.projectId?.trim() || process.env['FIREBASE_PROJECT_ID']?.trim() || null;
  const apiKey =
    fileConfig.apiKey?.trim() || process.env['VITE_FIREBASE_API_KEY']?.trim() || '';

  const isPlaceholder =
    !apiKey ||
    apiKey.includes('your-') ||
    apiKey.includes('placeholder') ||
    apiKey.includes('XXXX');

  const hasValidApiKey = !isPlaceholder && apiKey.startsWith('AIza') && apiKey.length >= 30;
  return { projectId, hasValidApiKey };
}

const resolved = loadFirebaseProjectConfig();

let resolvedAdminAuth: Auth | null = null;
if (resolved.projectId) {
  try {
    const adminApp = getApps().length
      ? getApp()
      : initializeApp({ projectId: resolved.projectId });
    resolvedAdminAuth = getAuth(adminApp);
  } catch (error) {
    console.warn('Firebase Admin no pudo inicializarse; operando con autenticación local:', error);
    resolvedAdminAuth = null;
  }
}

export const adminAuth: Auth | null = resolvedAdminAuth;
export const isFirebaseAdminConfigured: boolean = Boolean(
  resolvedAdminAuth && resolved.hasValidApiKey,
);