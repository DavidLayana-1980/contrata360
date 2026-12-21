import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';

export interface LocalClientSession {
  token: string;
  user: {
    id: number;
    uid: string;
    email: string;
    fullName: string;
    defaultMode: string;
  };
}

type SessionListener = (session: LocalClientSession | null) => void;

// Sesión local mantenida estrictamente en memoria de la aplicación (nunca en localStorage/sessionStorage)
let currentLocalSession: LocalClientSession | null = null;
const sessionListeners = new Set<SessionListener>();

export function getLocalSession(): LocalClientSession | null {
  return currentLocalSession;
}

export function setLocalSession(session: LocalClientSession | null): void {
  currentLocalSession = session;
  for (const listener of sessionListeners) {
    listener(session);
  }
}

export function subscribeLocalSession(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

// Carga opcional de firebase-applet-config.json sin romper compilación cuando el archivo no existe en local
const configModules = import.meta.glob<{ default: Partial<FirebaseOptions> }>(
  '../../firebase-applet-config.json',
  { eager: true },
);

const fileConfig: Partial<FirebaseOptions> =
  Object.values(configModules)[0]?.default ?? {};

const envConfig: Partial<FirebaseOptions> = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const mergedConfig: Partial<FirebaseOptions> = {
  apiKey: fileConfig.apiKey || envConfig.apiKey,
  authDomain: fileConfig.authDomain || envConfig.authDomain,
  projectId: fileConfig.projectId || envConfig.projectId,
  appId: fileConfig.appId || envConfig.appId,
};

function isValidFirebaseApiKey(apiKey: string | undefined): boolean {
  if (!apiKey) return false;
  const trimmed = apiKey.trim();
  if (
    trimmed.includes('your-') ||
    trimmed.includes('placeholder') ||
    trimmed.includes('XXXX')
  ) {
    return false;
  }
  return trimmed.startsWith('AIza') && trimmed.length >= 30;
}

let resolvedAuth: Auth | null = null;
let resolvedProvider: GoogleAuthProvider | null = null;

if (isValidFirebaseApiKey(mergedConfig.apiKey) && mergedConfig.projectId) {
  try {
    const app = getApps().length
      ? getApp()
      : initializeApp(mergedConfig as FirebaseOptions);
    resolvedAuth = getAuth(app);
    resolvedProvider = new GoogleAuthProvider();
  } catch (error) {
    console.warn('Google SSO deshabilitado por configuración incompleta:', error);
    resolvedAuth = null;
    resolvedProvider = null;
  }
}

export const auth: Auth | null = resolvedAuth;
export const googleAuthProvider: GoogleAuthProvider | null = resolvedProvider;
export const isGoogleSsoAvailable: boolean = Boolean(resolvedAuth && resolvedProvider);

export async function signInWithGoogle() {
  if (!resolvedAuth || !resolvedProvider) {
    throw new Error(
      'El inicio de sesión con Google no está habilitado en este entorno local. Utiliza tu correo y contraseña o crea una cuenta.',
    );
  }
  return signInWithPopup(resolvedAuth, resolvedProvider);
}

export async function logOut(): Promise<void> {
  setLocalSession(null);
  if (resolvedAuth && resolvedAuth.currentUser) {
    await signOut(resolvedAuth);
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let token: string | null = currentLocalSession?.token ?? null;

  if (!token && resolvedAuth) {
    await resolvedAuth.authStateReady();
    const user = resolvedAuth.currentUser;
    if (user) {
      token = await user.getIdToken();
    }
  }

  if (!token) {
    throw new Error('Debes iniciar sesión para continuar.');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}