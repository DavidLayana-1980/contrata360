import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';

export interface LocalClientSession {
  token: string | null;
  user: {
    id: number;
    uid: string;
    email: string;
    cedula?: string | null;
    fullName: string;
    defaultMode: string;
  };
}

type SessionListener = (session: LocalClientSession | null) => void;

// Sesión mantenida en memoria + cookie HttpOnly gestionada exclusivamente por el servidor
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

/**
 * Restaura una sesión activa desde la cookie HttpOnly al recargar la página (F5)
 * sin almacenar tokens en localStorage ni sessionStorage.
 */
export async function restoreSessionFromCookie(): Promise<{
  authenticated: boolean;
  entityPortalEnabled?: boolean;
}> {
  try {
    const res = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-Requested-With': 'Contrata360-SPA' },
    });
    if (!res.ok) return { authenticated: false };
    const payload = (await res.json()) as {
      authenticated?: boolean;
      user?: LocalClientSession['user'] | null;
      entityPortalEnabled?: boolean;
    };
    if (payload.authenticated && payload.user) {
      setLocalSession({
        token: null,
        user: payload.user,
      });
      return {
        authenticated: true,
        entityPortalEnabled: payload.entityPortalEnabled,
      };
    }
    return { authenticated: false, entityPortalEnabled: payload.entityPortalEnabled };
  } catch {
    return { authenticated: false };
  }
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
      'El inicio de sesión con Google no está habilitado en este entorno. Utiliza tu correo y contraseña o crea una cuenta.',
    );
  }
  return signInWithPopup(resolvedAuth, resolvedProvider);
}

export async function logOut(): Promise<void> {
  try {
    const headers: Record<string, string> = { 'X-Requested-With': 'Contrata360-SPA' };
    if (currentLocalSession?.token) {
      headers['Authorization'] = `Bearer ${currentLocalSession.token}`;
    }
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers,
    });
  } catch {
    // Limpieza local garantizada incluso si falla red
  }
  setLocalSession(null);
  if (resolvedAuth && resolvedAuth.currentUser) {
    await signOut(resolvedAuth);
  }
}

export async function logOutAllDevices(): Promise<void> {
  try {
    await authFetch('/api/auth/logout-all', { method: 'POST' });
  } catch {
    // Limpieza local garantizada
  }
  setLocalSession(null);
  if (resolvedAuth && resolvedAuth.currentUser) {
    await signOut(resolvedAuth);
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let token: string | null = currentLocalSession?.token ?? null;

  if (!token && !currentLocalSession && resolvedAuth) {
    await resolvedAuth.authStateReady();
    const user = resolvedAuth.currentUser;
    if (user) {
      token = await user.getIdToken();
    }
  }

  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'Contrata360-SPA');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(input, {
    ...init,
    credentials: 'include',
    headers,
  });
}