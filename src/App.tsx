import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  Building2,
  Calculator,
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  FileCode2,
  FolderOpen,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  UserCircle2,
} from 'lucide-react';
import {
  AuthPortalsScreen,
  type AuthSuccessContext,
} from './components/AuthPortalsScreen.tsx';
import { AuditKnowledgePanel } from './components/AuditKnowledgePanel.tsx';
import { ContractExecutionPanel } from './components/ContractExecutionPanel.tsx';
import { EntityRolesPanel } from './components/EntityRolesPanel.tsx';
import { ExecutiveClosurePanel } from './components/ExecutiveClosurePanel.tsx';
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
import { ServantBillingPanel } from './components/ServantBillingPanel.tsx';
import {
  ServantCalculatorsPanel,
  type CalculatorTabId,
} from './components/ServantCalculatorsPanel.tsx';
import { ServantDashboardPanel } from './components/ServantDashboardPanel.tsx';
import {
  ServantExpedientesPanel,
  type ExpedienteTabId,
} from './components/ServantExpedientesPanel.tsx';
import { ServantProfileEntityPanel } from './components/ServantProfileEntityPanel.tsx';
import { ServantTemplatesPanel } from './components/ServantTemplatesPanel.tsx';
import { SupplierWorkspacePanel } from './components/SupplierWorkspacePanel.tsx';
import { TemplatesAntivirusPanel } from './components/TemplatesAntivirusPanel.tsx';
import { NotificationCenterBell } from './components/NotificationCenterBell.tsx';
import { WorkspaceSidebar, type WorkspaceSection } from './components/WorkspaceSidebar.tsx';
import { appConfig } from './lib/config.ts';
import {
  authFetch,
  getLocalSession,
  logOut,
  logOutAllDevices,
  restoreSessionFromCookie,
  subscribeLocalSession,
  type LocalClientSession,
} from './lib/session-client.ts';
import {
  MODE_LABELS,
  type OperatingMode,
  type WorkspaceBootstrap,
} from './types/workspace.ts';

const SERVANT_SECTIONS = new Set<WorkspaceSection>([
  'servant_home',
  'servant_expedientes',
  'servant_calculators',
  'servant_templates',
  'servant_profile',
  'servant_billing',
]);

const SECTION_LABELS: Record<WorkspaceSection, string> = {
  servant_home: 'Inicio / Mis Procesos',
  servant_expedientes: 'Expedientes',
  servant_calculators: 'Calculadoras de Contratación Pública',
  servant_templates: 'Formatos y Plantillas',
  servant_profile: 'Mi Perfil y Entidad',
  servant_billing: 'Mi Plan y Facturación',
  closure: 'Dashboard Ejecutivo 360°, Expediente Foliado CGE y Cierre',
  mode: 'Entorno, Perfil y Modalidad',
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
  const [localSession, setLocalSessionState] = useState<LocalClientSession | null>(() =>
    getLocalSession(),
  );
  const [authReady, setAuthReady] = useState(() => Boolean(getLocalSession()));

  const [workspace, setWorkspace] = useState<WorkspaceBootstrap | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('onboarding');
  const [selectedMode, setSelectedMode] = useState<OperatingMode | undefined>(undefined);
  const [selectedOrgId, setSelectedOrgId] = useState<number | null | undefined>(undefined);
  const [selectedRole, setSelectedRole] = useState<string>('ADMINISTRADOR_CONTRATO');
  const [pendingProcessId, setPendingProcessId] = useState<number | null>(null);
  const [pendingExpedienteTab, setPendingExpedienteTab] = useState<ExpedienteTabId | null>(null);
  const [pendingExpedienteModal, setPendingExpedienteModal] = useState<
    'CREATE' | 'LINK_CODE' | null
  >(null);
  const [pendingCalculator, setPendingCalculator] = useState<{
    calcId: CalculatorTabId;
    processId: number | null;
  } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  const isAuthenticated = Boolean(localSession);

  useEffect(() => {
    if (!userMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [userMenuOpen]);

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

        // Si el usuario está en Mi Puesto (INDIVIDUAL_SERVANT), garantizar aterrizaje limpio en sus vistas
        if (payload.activeContext.mode === 'INDIVIDUAL_SERVANT') {
          setActiveSection((prev) => (SERVANT_SECTIONS.has(prev) ? prev : 'servant_home'));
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
      if (!session) {
        setWorkspace(null);
        setSelectedMode(undefined);
        setSelectedOrgId(undefined);
        setPendingProcessId(null);
        setUserMenuOpen(false);
      }
    });
    return unsub;
  }, []);

  // Restaura sesión desde cookie HttpOnly al recargar la página
  useEffect(() => {
    if (getLocalSession()) {
      setAuthReady(true);
      return;
    }
    let active = true;
    void restoreSessionFromCookie().finally(() => {
      if (active) setAuthReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Carga automática cuando existe sesión restaurada desde cookie HttpOnly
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

    if (ctx.defaultMode === 'INDIVIDUAL_SERVANT') {
      if (ctx.redirectedProcessId) {
        setPendingProcessId(ctx.redirectedProcessId);
        setActiveSection('servant_expedientes');
      } else {
        setActiveSection('servant_home');
      }
    } else if (ctx.redirectedProcessId) {
      setPendingProcessId(ctx.redirectedProcessId);
      setActiveSection('processes');
    } else if (ctx.defaultMode === 'ENTITY_MULTIAREA') {
      setActiveSection('roles');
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
    if (nextMode === 'INDIVIDUAL_SERVANT') {
      setActiveSection('servant_home');
    } else if (SERVANT_SECTIONS.has(activeSection)) {
      setActiveSection(
        nextMode === 'ENTITY_MULTIAREA'
          ? 'roles'
          : nextMode === 'SUPPLIER' || nextMode === 'CONSULTANT_MULTI_RUC'
            ? 'supplier'
            : 'mode',
      );
    } else {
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
      <div className="flex min-h-screen flex-col bg-ec-canvas">
        <div className="ec-tricolor-strip" aria-hidden="true" />
        <div className="flex flex-1 items-center justify-center text-sm text-slate-600">
          Verificando sesión…
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AuthPortalsScreen onAuthenticated={handlePortalAuthenticated} />;
  }

  const displayName =
    localSession?.user.fullName ||
    localSession?.user.email ||
    'Usuario';

  const activeMode = workspace?.activeContext.mode;
  const isIndividualServant = activeMode === 'INDIVIDUAL_SERVANT';
  const isSupplierMode = activeMode === 'SUPPLIER' || activeMode === 'CONSULTANT_MULTI_RUC';

  const mobileQuickNav: Array<{
    id: WorkspaceSection;
    label: string;
    icon: typeof ClipboardCheck;
  }> = isIndividualServant
    ? [
        { id: 'servant_home', label: 'Inicio', icon: Home },
        { id: 'servant_expedientes', label: 'Expedientes', icon: FolderOpen },
        { id: 'servant_calculators', label: 'Calculadoras', icon: Calculator },
        { id: 'servant_templates', label: 'Formatos', icon: FileCode2 },
      ]
    : isSupplierMode
      ? [
          { id: 'supplier', label: 'Pliegos', icon: ClipboardCheck },
          { id: 'onboarding', label: 'Documentos', icon: FileCheck2 },
          { id: 'mode', label: 'RUCs', icon: Building2 },
          { id: 'closure', label: 'Resumen', icon: LayoutDashboard },
        ]
      : [
          { id: 'closure', label: 'Resumen', icon: LayoutDashboard },
          { id: 'processes', label: 'Expedientes', icon: Briefcase },
          { id: 'onboarding', label: 'Documentos', icon: FileCheck2 },
          { id: 'mode', label: 'Entorno', icon: Building2 },
        ];

  return (
    <div className="flex min-h-screen flex-col bg-ec-canvas text-ec-ink lg:flex-row">
      {workspace && (
        <WorkspaceSidebar
          data={workspace}
          activeSection={activeSection}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onSelectSection={setActiveSection}
          onChangeMode={handleChangeMode}
          onChangeOrg={handleChangeOrg}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="ec-tricolor-strip lg:hidden" aria-hidden="true" />
        <header className="flex items-center justify-between gap-3 border-b border-ec-border bg-white px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {workspace && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menú de navegación"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-ec-border bg-ec-blue-50 text-ec-blue-900 hover:bg-ec-blue-100 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
            )}
            <div className="min-w-0 truncate text-sm text-slate-600">
              <span className="hidden sm:inline">
                {isIndividualServant
                  ? 'Mi Puesto'
                  : workspace
                    ? MODE_LABELS[workspace.activeContext.mode]
                    : appConfig.appName}
              </span>
              <span className="mx-2 hidden text-slate-300 sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-ec-blue-950">
                {SECTION_LABELS[activeSection]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <NotificationCenterBell organizationId={selectedOrgId ?? null} />

            {isIndividualServant ? (
              <div className="relative" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-ec-border bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-950 hover:bg-ec-blue-50 whitespace-nowrap shrink-0"
                >
                  <UserCircle2 className="h-4 w-4 text-ec-blue-800" />
                  <span className="hidden max-w-[160px] truncate sm:inline">{displayName}</span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 z-40 mt-2 w-60 rounded-lg border border-ec-border bg-white py-1.5 shadow-lg"
                  >
                    <div className="border-b border-slate-100 px-3.5 py-2">
                      <p className="truncate text-xs font-bold text-ec-blue-950">{displayName}</p>
                      <p className="truncate text-[11px] text-slate-500">
                        {localSession?.user.email}
                      </p>
                    </div>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveSection('servant_billing');
                        setUserMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-ec-blue-50 hover:text-ec-blue-950"
                    >
                      <CreditCard className="h-3.5 w-3.5 text-ec-blue-800" />
                      <span>Mi Plan y Facturación</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveSection('servant_profile');
                        setUserMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-ec-blue-50 hover:text-ec-blue-950"
                    >
                      <Settings className="h-3.5 w-3.5 text-ec-blue-800" />
                      <span>Mi Perfil y Entidad</span>
                    </button>

                    <div className="my-1 border-t border-slate-100" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void logOutAllDevices();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <LogOut className="h-3.5 w-3.5 text-slate-500" />
                      <span>Cerrar todas las sesiones</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setUserMenuOpen(false);
                        void logOut();
                      }}
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-semibold text-ec-red-700 hover:bg-ec-red-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Salir</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <span className="hidden text-xs font-medium text-slate-600 sm:inline whitespace-nowrap">
                  {displayName}
                </span>
                {localSession && (
                  <button
                    type="button"
                    onClick={() => void logOutAllDevices()}
                    title="Cerrar sesión en todos tus dispositivos"
                    className="hidden min-h-[38px] items-center rounded-md border border-ec-border bg-ec-canvas px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-ec-blue-50 hover:text-ec-blue-900 md:inline-flex whitespace-nowrap shrink-0"
                  >
                    Cerrar todas
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void logOut()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-ec-border bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Salir</span>
                </button>
              </>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-20 sm:px-6 lg:px-8 lg:py-8 lg:pb-8">
          {noticeMessage && (
            <div className="mb-6 rounded-lg border border-ec-gold-200 bg-ec-gold-50 px-4 py-3 text-sm text-ec-gold-700">
              {noticeMessage}
            </div>
          )}

          {errorMessage && (
            <div className="mb-6 rounded-lg border border-ec-red-200 bg-ec-red-50 px-4 py-3 text-sm text-ec-red-700">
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
              {/* VISTAS DEDICADAS DE "MI PUESTO" (INDIVIDUAL_SERVANT) */}
              {activeSection === 'servant_home' && (
                <ServantDashboardPanel
                  data={workspace}
                  onOpenProcess={(processId, tab) => {
                    setPendingProcessId(processId);
                    setPendingExpedienteTab((tab as ExpedienteTabId) ?? null);
                    setActiveSection('servant_expedientes');
                  }}
                  onCreateNewProcess={() => {
                    setPendingExpedienteModal('CREATE');
                    setActiveSection('servant_expedientes');
                  }}
                  onLinkAccessCode={() => {
                    setPendingExpedienteModal('LINK_CODE');
                    setActiveSection('servant_expedientes');
                  }}
                  onGoToSection={(sec) => {
                    if (sec === 'processes') setActiveSection('servant_expedientes');
                    if (sec === 'calculators') setActiveSection('servant_calculators');
                    if (sec === 'templates') setActiveSection('servant_templates');
                    if (sec === 'profile') setActiveSection('servant_profile');
                  }}
                />
              )}
              {activeSection === 'servant_expedientes' && (
                <ServantExpedientesPanel
                  data={workspace}
                  initialProcessId={pendingProcessId}
                  initialTab={pendingExpedienteTab}
                  initialModal={pendingExpedienteModal}
                  onClearInitialIntent={() => {
                    setPendingProcessId(null);
                    setPendingExpedienteTab(null);
                    setPendingExpedienteModal(null);
                  }}
                  onOpenCalculator={(calcId, processId) => {
                    setPendingCalculator({ calcId, processId });
                    setActiveSection('servant_calculators');
                  }}
                />
              )}
              {activeSection === 'servant_calculators' && (
                <ServantCalculatorsPanel
                  data={workspace}
                  initialCalculatorId={pendingCalculator?.calcId}
                  initialProcessId={pendingCalculator?.processId ?? null}
                />
              )}
              {activeSection === 'servant_templates' && <ServantTemplatesPanel />}
              {activeSection === 'servant_profile' && (
                <ServantProfileEntityPanel
                  data={workspace}
                  onRefresh={() => fetchWorkspace()}
                />
              )}
              {activeSection === 'servant_billing' && <ServantBillingPanel data={workspace} />}

              {/* VISTAS EXISTENTES DE LOS OTROS 3 MÓDULOS (INTACTAS) */}
              {activeSection === 'closure' && (
                <ExecutiveClosurePanel
                  data={workspace}
                  onNavigateSection={setActiveSection}
                />
              )}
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

        {/* Barra táctil inferior compacta solo para teléfonos y tabletas (< lg) */}
        {workspace && (
          <nav
            aria-label="Accesos rápidos móviles"
            className="fixed inset-x-0 bottom-0 z-30 grid h-14 grid-cols-4 border-t border-ec-border bg-white lg:hidden"
          >
            {mobileQuickNav.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors ${
                    isActive
                      ? 'bg-ec-blue-50 font-semibold text-ec-blue-900'
                      : 'text-slate-600 hover:text-ec-blue-900'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 ${isActive ? 'text-ec-blue-900' : 'text-slate-500'}`}
                  />
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </div>
  );
}