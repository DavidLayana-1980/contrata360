import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogIn, LogOut, Scale } from 'lucide-react';
import { ModeAndOrgPanel } from './components/ModeAndOrgPanel.tsx';
import { NormativeCpcPanel } from './components/NormativeCpcPanel.tsx';
import { OnboardingPanel } from './components/OnboardingPanel.tsx';
import { PlansPanel } from './components/PlansPanel.tsx';
import { ProcessesPanel } from './components/ProcessesPanel.tsx';
import { RadarPanel } from './components/RadarPanel.tsx';
import { TemplatesAntivirusPanel } from './components/TemplatesAntivirusPanel.tsx';
import { WorkspaceSidebar, type WorkspaceSection } from './components/WorkspaceSidebar.tsx';
import { appConfig } from './lib/config.ts';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import {
  MODE_LABELS,
  type OperatingMode,
  type WorkspaceBootstrap,
} from './types/workspace.ts';

const SECTION_LABELS: Record<WorkspaceSection, string> = {
  mode: 'Entorno y Modalidad',
  onboarding: 'Onboarding Documental',
  normative: 'Motor Normativo, CPC Nivel 9 y GEN',
  radar: 'Radar Anti-Fraccionamiento y Recurrencia DE 193',
  processes: 'Expedientes Multi-Área, SoD y Doble Reloj',
  templates: 'Plantillas Institucionales (.docx) y Antivirus Normativo',
  plans: 'Planes y Permisos',
};

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [workspace, setWorkspace] = useState<WorkspaceBootstrap | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('onboarding');
  const [selectedMode, setSelectedMode] = useState<OperatingMode | undefined>(undefined);
  const [selectedOrgId, setSelectedOrgId] = useState<number | null | undefined>(undefined);
  const [selectedRole, setSelectedRole] = useState<string>('ADMINISTRADOR_CONTRATO');

  const fetchWorkspace = useCallback(
    async (override?: { mode?: OperatingMode; orgId?: number | null; role?: string }) => {
      setLoadingWorkspace(true);
      setErrorMessage(null);
      try {
        const modeToUse = override?.mode ?? selectedMode;
        const orgToUse = override?.orgId !== undefined ? override.orgId : selectedOrgId;
        const roleToUse = override?.role ?? selectedRole;

        const params = new URLSearchParams();
        if (modeToUse) params.set('mode', modeToUse);
        if (orgToUse !== undefined && orgToUse !== null) params.set('orgId', String(orgToUse));
        if (roleToUse) params.set('role', roleToUse);

        const qs = params.toString();
        const res = await authFetch(`/api/workspace/bootstrap${qs ? `?${qs}` : ''}`);
        const payload = (await res.json()) as WorkspaceBootstrap & { error?: string };
        if (!res.ok) {
          throw new Error(payload.error || 'No se pudo cargar tu espacio de trabajo.');
        }

        setWorkspace(payload);
        setSelectedMode(payload.activeContext.mode);
        setSelectedOrgId(payload.activeContext.activeOrgId);
        if (payload.activeContext.activeRoleScope) {
          setSelectedRole(payload.activeContext.activeRoleScope);
        }
      } catch (err: unknown) {
        setErrorMessage(err instanceof Error ? err.message : 'Error cargando el entorno.');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [selectedMode, selectedOrgId, selectedRole],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setWorkspace(null);
        setSelectedMode(undefined);
        setSelectedOrgId(undefined);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (firebaseUser) {
      void fetchWorkspace();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firebaseUser]);

  const handleSignIn = async () => {
    setErrorMessage(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    }
  };

  const handleChangeMode = (nextMode: OperatingMode) => {
    setSelectedMode(nextMode);
    setSelectedOrgId(null);
    void fetchWorkspace({ mode: nextMode, orgId: null });
  };

  const handleChangeOrg = (nextOrgId: number | null) => {
    setSelectedOrgId(nextOrgId);
    void fetchWorkspace({ orgId: nextOrgId });
  };

  const handleChangeIndividualRole = (nextRole: string) => {
    setSelectedRole(nextRole);
    void fetchWorkspace({ mode: 'INDIVIDUAL_SERVANT', role: nextRole });
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Verificando sesión…
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
            <span className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              <Scale className="h-5 w-5" />
              {appConfig.appName}
            </span>

            <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
              <a href="#modalidades" className="hover:text-slate-900 whitespace-nowrap shrink-0">
                Modalidades
              </a>
              <a href="#onboarding" className="hover:text-slate-900 whitespace-nowrap shrink-0">
                Onboarding
              </a>
              <a href="#normativa" className="hover:text-slate-900 whitespace-nowrap shrink-0">
                Normativa 2025/2026
              </a>
            </nav>

            <button
              type="button"
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <LogIn className="h-4 w-4" />
              Ingresar con Google
            </button>
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-6 py-16">
          <div className="max-w-3xl">
            <p className="text-sm font-medium text-slate-500">
              Contratación Pública Ecuador · LOSNCP Reformada (Oct 2025) · DE 193 · DE 461 (Jul 2026)
            </p>
            <h1 className="mt-3 text-4xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              Gobernanza bilateral y control normativo literal de principio a fin
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-600">
              Entorno operativo para Empresas Públicas, GADs, funcionarios individuales (&ldquo;Mi
              Puesto&rdquo;), proveedores y consultores Multi-RUC. Separa obligaciones legales de
              políticas internas, gobierna el Giro Específico de Negocio y mantiene trazabilidad
              auditable.
            </p>
            <div className="mt-8">
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
              >
                <LogIn className="h-4 w-4" />
                Acceder a tu espacio de trabajo
              </button>
            </div>
          </div>

          {errorMessage && (
            <div className="mt-6 max-w-2xl rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {errorMessage}
            </div>
          )}

          <section
            id="modalidades"
            className="mt-16 grid gap-6 border-t border-slate-200 pt-10 md:grid-cols-3"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                01. Entidad Multi-Área y Mi Puesto
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Bandejas independientes con segregación de funciones (NCI 401-01) para entidades
                grandes o modo individual para Administradores de Contrato y Áreas Requirentes.
              </p>
            </div>
            <div id="onboarding">
              <h2 className="text-sm font-semibold text-slate-900">
                02. Onboarding Obligatorio vs. Opcional
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Cada rol conoce qué documentos bloquean una función legal y cuáles son opcionales con
                advertencia transparente, sin frenar el trabajo operativo.
              </p>
            </div>
            <div id="normativa">
              <h2 className="text-sm font-semibold text-slate-900">
                03. Proveedor y Consultor Multi-RUC
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Bóvedas aisladas por RUC, cruce automático de CPCs habilitados en RUP contra Pliegos
                y TDR, y alertas preventivas de caducidad documental.
              </p>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 lg:flex-row">
      {workspace && (
        <WorkspaceSidebar
          data={workspace}
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          onChangeMode={handleChangeMode}
          onChangeOrg={handleChangeOrg}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3.5">
          <div className="truncate text-sm text-slate-600">
            <span>{workspace ? MODE_LABELS[workspace.activeContext.mode] : appConfig.appName}</span>
            <span className="mx-2 text-slate-300" aria-hidden="true">
              /
            </span>
            <span className="font-medium text-slate-900">{SECTION_LABELS[activeSection]}</span>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden text-xs text-slate-600 sm:inline whitespace-nowrap">
              {firebaseUser.displayName || firebaseUser.email}
            </span>
            <button
              type="button"
              onClick={() => void logOut()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
          {errorMessage && (
            <div className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {errorMessage}
            </div>
          )}

          {loadingWorkspace && !workspace ? (
            <div className="space-y-4">
              <div className="h-8 w-72 animate-pulse rounded bg-slate-200" />
              <div className="h-40 w-full animate-pulse rounded-lg bg-slate-200" />
              <div className="h-56 w-full animate-pulse rounded-lg bg-slate-200" />
            </div>
          ) : workspace ? (
            <>
              {activeSection === 'mode' && (
                <ModeAndOrgPanel
                  data={workspace}
                  onChangeMode={handleChangeMode}
                  onRefresh={fetchWorkspace}
                />
              )}
              {activeSection === 'onboarding' && (
                <OnboardingPanel
                  data={workspace}
                  onChangeIndividualRole={handleChangeIndividualRole}
                  onRefresh={() => fetchWorkspace()}
                />
              )}
              {activeSection === 'normative' && (
                <NormativeCpcPanel
                  data={workspace}
                  onRefreshWorkspace={() => fetchWorkspace()}
                />
              )}
              {activeSection === 'radar' && <RadarPanel data={workspace} />}
              {activeSection === 'processes' && <ProcessesPanel data={workspace} />}
              {activeSection === 'templates' && <TemplatesAntivirusPanel data={workspace} />}
              {activeSection === 'plans' && (
                <PlansPanel data={workspace} onRefresh={() => fetchWorkspace()} />
              )}
            </>
          ) : null}
        </main>
      </div>
    </div>
  );
}