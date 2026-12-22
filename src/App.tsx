import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogOut } from 'lucide-react';
import {
  AuthPortalsScreen,
  type AuthSuccessContext,
} from './components/AuthPortalsScreen.tsx';
import { AuditKnowledgePanel } from './components/AuditKnowledgePanel.tsx';
import { ContractExecutionPanel } from './components/ContractExecutionPanel.tsx';
import { EntityRolesPanel } from './components/EntityRolesPanel.tsx';
import { FailureAnalyticsPanel } from './components/FailureAnalyticsPanel.tsx';
import { FederationConsentPanel } from './components/FederationConsentPanel.tsx';
import { InternalPolicySimplificationPanel } from './components/InternalPolicySimplificationPanel.tsx';
import { ModeAndOrgPanel } from './components/ModeAndOrgPanel.tsx';
import { NormativeCpcPanel } from './components/NormativeCpcPanel.tsx';
import { OnboardingPanel } from './components/OnboardingPanel.tsx';
import { PlansPanel } from './components/PlansPanel.tsx';
import { PreparatoryPlanningPanel } from './components/PreparatoryPlanningPanel.tsx';
import { PrecontractualCommissionPanel } from './components/PrecontractualCommissionPanel.tsx';
import { ProcessesPanel } from './components/ProcessesPanel.tsx';
import { RadarPanel } from './components/RadarPanel.tsx';
import { SupplierWorkspacePanel } from './components/SupplierWorkspacePanel.tsx';
import { TemplatesAntivirusPanel } from './components/TemplatesAntivirusPanel.tsx';
import { WorkspaceSidebar, type WorkspaceSection } from './components/WorkspaceSidebar.tsx';
import { appConfig } from './lib/config.ts';
import {
  auth,
  authFetch,
  getLocalSession,
  logOut,
  logOutAllDevices,
  restoreSessionFromCookie,
  subscribeLocalSession,
  type LocalClientSession,
} from './lib/firebase.ts';
import {
  MODE_LABELS,
  type OperatingMode,
  type WorkspaceBootstrap,
} from './types/workspace.ts';

const SECTION_LABELS: Record<WorkspaceSection, string> = {
  mode: 'Entorno y Modalidad',
  roles: 'Consola Central de Roles y Delegación',
  governance: 'Gobernanza de Roles, Lectura Contextual y Consolidación LOPDP',
  analytics: 'Seguimiento, Analítica de Fallos y Mejores Prácticas',
  policies: 'Normativa Interna y Simplificación de Trámites (LOOETA)',
  supplier: 'Mesa de Pliegos, TDR y Bóveda del Oferente',
  onboarding: 'Onboarding Documental',
  normative: 'Motor Normativo, CPC Nivel 9 y GEN',
  radar: 'Radar Anti-Fraccionamiento y Recurrencia DE 193',
  planning: 'Planificación PAC (Art. 22), Estudio de Mercado (Art. 149) y Alertas',
  precontractual: 'Comisión Técnica, Aclaraciones (Art. 72), Convalidación (Art. 79) y Calificación',
  processes: 'Expedientes Multi-Área, SoD y Doble Reloj',
  contracts: 'Ejecución Contractual Bilateral, Garantías y DE 461',
  templates: 'Plantillas Institucionales (.docx) y Antivirus Normativo',
  audit: 'Auditoría CGE y Banco de Buenas Prácticas',
  plans: 'Planes y Permisos',
};

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [localSession, setLocalSessionState] = useState<LocalClientSession | null>(() =>
    getLocalSession(),
  );
  const [cookieChecked, setCookieChecked] = useState(() => Boolean(getLocalSession()));
  const [firebaseChecked, setFirebaseChecked] = useState(() => !auth);
  const authReady = cookieChecked && firebaseChecked;

  const [workspace, setWorkspace] = useState<WorkspaceBootstrap | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('onboarding');
  const [selectedMode, setSelectedMode] = useState<OperatingMode | undefined>(undefined);
  const [selectedOrgId, setSelectedOrgId] = useState<number | null | undefined>(undefined);
  const [selectedRole, setSelectedRole] = useState<string>('ADMINISTRADOR_CONTRATO');
  const [pendingProcessId, setPendingProcessId] = useState<number | null>(null);

  const isAuthenticated = Boolean(localSession || firebaseUser);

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

  // Suscripción a sesión local en memoria
  useEffect(() => {
    const unsub = subscribeLocalSession((session) => {
      setLocalSessionState(session);
      if (!session && !firebaseUser) {
        setWorkspace(null);
        setSelectedMode(undefined);
        setSelectedOrgId(undefined);
        setPendingProcessId(null);
      }
    });
    return unsub;
  }, [firebaseUser]);

  // Restaura sesión desde cookie HttpOnly al recargar la página
  useEffect(() => {
    if (getLocalSession()) {
      setCookieChecked(true);
      return;
    }
    let active = true;
    void restoreSessionFromCookie().finally(() => {
      if (active) setCookieChecked(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Suscripción opcional a Firebase Auth (solo cuando Firebase tiene configuración válida)
  useEffect(() => {
    if (!auth) {
      setFirebaseChecked(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseChecked(true);
      if (!user && !getLocalSession()) {
        setWorkspace(null);
        setSelectedMode(undefined);
        setSelectedOrgId(undefined);
      }
    });
    return () => unsub();
  }, []);

  // Carga automática cuando existe sesión restaurada (cookie HttpOnly o Google SSO)
  useEffect(() => {
    if (authReady && isAuthenticated && !workspace && !loadingWorkspace) {
      void fetchWorkspace();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, isAuthenticated]);

  const handlePortalAuthenticated = (ctx: AuthSuccessContext) => {
    setSelectedMode(ctx.defaultMode);
    setSelectedOrgId(ctx.activeOrgId);
    if (ctx.activeRoleScope) {
      setSelectedRole(ctx.activeRoleScope);
    }
    setNoticeMessage(ctx.grantWarning ?? null);

    if (ctx.redirectedProcessId) {
      setPendingProcessId(ctx.redirectedProcessId);
      setActiveSection('processes');
    } else if (ctx.defaultMode === 'ENTITY_MULTIAREA') {
      setActiveSection('roles');
    } else if (ctx.defaultMode === 'INDIVIDUAL_SERVANT') {
      setActiveSection('processes');
    } else if (ctx.defaultMode === 'SUPPLIER' || ctx.defaultMode === 'CONSULTANT_MULTI_RUC') {
      setActiveSection('supplier');
    } else {
      setActiveSection('onboarding');
    }

    void fetchWorkspace({
      mode: ctx.defaultMode,
      orgId: ctx.activeOrgId,
      role: ctx.activeRoleScope,
    });
  };

  const handleChangeMode = (nextMode: OperatingMode) => {
    setSelectedMode(nextMode);
    setSelectedOrgId(null);
    if (
      (activeSection === 'roles' || activeSection === 'analytics' || activeSection === 'policies') &&
      nextMode !== 'ENTITY_MULTIAREA'
    ) {
      setActiveSection('mode');
    }
    if (
      activeSection === 'supplier' &&
      nextMode !== 'SUPPLIER' &&
      nextMode !== 'CONSULTANT_MULTI_RUC'
    ) {
      setActiveSection('mode');
    }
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

  if (!isAuthenticated) {
    return <AuthPortalsScreen onAuthenticated={handlePortalAuthenticated} />;
  }

  const displayName =
    localSession?.user.fullName ||
    localSession?.user.email ||
    firebaseUser?.displayName ||
    firebaseUser?.email ||
    'Usuario';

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

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden text-xs text-slate-600 sm:inline whitespace-nowrap">
              {displayName}
            </span>
            {localSession && (
              <button
                type="button"
                onClick={() => void logOutAllDevices()}
                title="Cerrar sesión en todos tus dispositivos"
                className="hidden rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 md:inline-flex whitespace-nowrap shrink-0"
              >
                Cerrar todas
              </button>
            )}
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
          {noticeMessage && (
            <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {noticeMessage}
            </div>
          )}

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
              {activeSection === 'roles' && workspace.entityPortalEnabled && (
                <EntityRolesPanel data={workspace} />
              )}
              {activeSection === 'governance' && (
                <FederationConsentPanel
                  data={workspace}
                  onRefreshWorkspace={() => fetchWorkspace()}
                />
              )}
              {activeSection === 'analytics' && workspace.entityPortalEnabled && (
                <FailureAnalyticsPanel data={workspace} />
              )}
              {activeSection === 'policies' && workspace.entityPortalEnabled && (
                <InternalPolicySimplificationPanel data={workspace} />
              )}
              {activeSection === 'supplier' && <SupplierWorkspacePanel data={workspace} />}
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
              {activeSection === 'planning' && (
                <PreparatoryPlanningPanel
                  data={workspace}
                  onNavigateSection={setActiveSection}
                />
              )}
              {activeSection === 'precontractual' && (
                <PrecontractualCommissionPanel data={workspace} />
              )}
              {activeSection === 'processes' && (
                <ProcessesPanel
                  data={workspace}
                  initialProcessId={pendingProcessId}
                  onClearInitialProcess={() => setPendingProcessId(null)}
                />
              )}
              {activeSection === 'contracts' && <ContractExecutionPanel data={workspace} />}
              {activeSection === 'templates' && <TemplatesAntivirusPanel data={workspace} />}
              {activeSection === 'audit' && <AuditKnowledgePanel data={workspace} />}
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