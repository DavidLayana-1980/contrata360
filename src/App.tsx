import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Building2,
  CheckCircle2,
  FileCheck2,
  LogIn,
  LogOut,
  Scale,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { appConfig } from './lib/config.ts';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';

interface UserProfileResponse {
  appName: string;
  profile: {
    user: {
      id: number;
      uid: string;
      email: string;
      fullName: string;
      defaultMode: string;
    };
    subscriptions: Array<{
      id: number;
      planCode: string;
      planName: string;
      status: string;
    }>;
  } | null;
}

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileData, setProfileData] = useState<UserProfileResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfileData(null);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!firebaseUser) return;
    let active = true;
    setLoadingProfile(true);
    setErrorMessage(null);

    authFetch('/api/me')
      .then(async (res) => {
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(payload.error || 'No se pudo cargar tu sesión.');
        }
        return (await res.json()) as UserProfileResponse;
      })
      .then((data) => {
        if (active) setProfileData(data);
      })
      .catch((err: unknown) => {
        if (active) {
          setErrorMessage(err instanceof Error ? err.message : 'Error de autenticación.');
        }
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });

    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const handleSignIn = async () => {
    setErrorMessage(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : 'No se pudo completar el inicio de sesión.',
      );
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Scale className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                {appConfig.appName}
              </h1>
              <p className="text-xs text-slate-500">
                Contratación Pública Ecuador · LOSNCP 2025 / DE 193 / DE 461
              </p>
            </div>
          </div>

          <div>
            {!authReady ? (
              <span className="text-sm text-slate-500">Verificando sesión…</span>
            ) : firebaseUser ? (
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-sm font-medium text-slate-900">
                    {firebaseUser.displayName || firebaseUser.email}
                  </p>
                  <p className="text-xs text-slate-500">{firebaseUser.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void logOut()}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  <LogOut className="h-4 w-4" />
                  Salir
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                <LogIn className="h-4 w-4" />
                Ingresar con Google
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12">
        <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <p className="text-xs font-semibold tracking-wider text-emerald-700 uppercase">
            Bloque 1 · Base Fundacional Activa
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">
            Entorno bilateral de contratación pública con rigor normativo
          </h2>
          <p className="mt-3 max-w-3xl text-base leading-relaxed text-slate-600">
            Base de datos relacional estructurada para entidades multi-área, modo individual
            &ldquo;Mi Puesto&rdquo;, proveedores y consultores Multi-RUC, con segregación de
            funciones (SoD), gobierno de Giro Específico de Negocio (GEN) y auditoría inmutable.
          </p>

          {errorMessage && (
            <div className="mt-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {errorMessage}
            </div>
          )}

          {firebaseUser && (
            <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-emerald-900">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                {loadingProfile
                  ? 'Sincronizando cuenta institucional…'
                  : `Cuenta sincronizada: ${profileData?.profile?.user.email ?? firebaseUser.email}`}
              </div>
              <p className="mt-1 text-xs text-emerald-800">
                Listo para habilitar el Bloque 2 (Selector de Modalidad, Planes/Entitlements y
                Onboarding Documental).
              </p>
            </div>
          )}

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
              <Building2 className="h-5 w-5 text-slate-800" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                Entidad Multi-Área y Mi Puesto
              </h3>
              <p className="mt-1 text-sm text-slate-600">
                Segregación SoD (Modo Estricto y &lt; 3 servidores), Doble Reloj, GEN y supremacía
                normativa Legal vs. Política Interna.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
              <FileCheck2 className="h-5 w-5 text-slate-800" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                Proveedor y Consultor Multi-RUC
              </h3>
              <p className="mt-1 text-sm text-slate-600">
                Mesa de análisis sobre Pliegos/TDR, cruce automático de CPCs del RUP, bóveda de
                habilitantes y detector de direccionamiento.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5">
              <ShieldCheck className="h-5 w-5 text-slate-800" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900">
                Onboarding Inteligente y Auditoría CGE
              </h3>
              <p className="mt-1 text-sm text-slate-600">
                Diferenciación estricta entre requisitos bloqueantes y opcionales por rol, más
                bitácora inmutable con hash SHA-256.
              </p>
            </div>
          </div>

          {!firebaseUser && authReady && (
            <div className="mt-8 flex items-center gap-3 border-t border-slate-100 pt-6">
              <UserCheck className="h-5 w-5 text-slate-500" />
              <p className="text-sm text-slate-600">
                Inicia sesión arriba para verificar la sincronización real de tu usuario en
                PostgreSQL.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}