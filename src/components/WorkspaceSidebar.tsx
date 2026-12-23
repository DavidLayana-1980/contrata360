import { useEffect } from 'react';
import {
  BarChart3,
  BookOpenCheck,
  Briefcase,
  Building2,
  Calculator,
  CalendarRange,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  FileCode2,
  FileSignature,
  FolderArchive,
  FolderOpen,
  Gavel,
  GitMerge,
  Home,
  Layers,
  LayoutDashboard,
  Radar,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Contrata360Mark } from './BrandMark.tsx';
import { appConfig } from '../lib/config.ts';
import {
  MODE_LABELS,
  type OperatingMode,
  type WorkspaceBootstrap,
} from '../types/workspace.ts';

export type WorkspaceSection =
  | 'servant_home'
  | 'servant_expedientes'
  | 'servant_calculators'
  | 'servant_templates'
  | 'servant_profile'
  | 'servant_billing'
  | 'closure'
  | 'mode'
  | 'roles'
  | 'governance'
  | 'analytics'
  | 'policies'
  | 'onboarding'
  | 'supplier'
  | 'normative'
  | 'radar'
  | 'planning'
  | 'precontractual'
  | 'processes'
  | 'contracts'
  | 'templates'
  | 'audit'
  | 'plans';

interface WorkspaceSidebarProps {
  data: WorkspaceBootstrap;
  activeSection: WorkspaceSection;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectSection: (section: WorkspaceSection) => void;
  onChangeMode: (mode: OperatingMode) => void;
  onChangeOrg: (orgId: number | null) => void;
}

export function WorkspaceSidebar({
  data,
  activeSection,
  mobileOpen,
  onCloseMobile,
  onSelectSection,
  onChangeMode,
  onChangeOrg,
}: WorkspaceSidebarProps) {
  const { mode, activeOrgId } = data.activeContext;

  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const handleSelect = (section: WorkspaceSection) => {
    onSelectSection(section);
    onCloseMobile();
  };

  // ============================================================================
  // MENÚ LATERAL EXCLUSIVO Y LIMPIO PARA "MI PUESTO" (INDIVIDUAL_SERVANT)
  // Sin selector de otros módulos ni ruido comercial
  // ============================================================================
  if (mode === 'INDIVIDUAL_SERVANT') {
    const servantNav: Array<{
      id: WorkspaceSection;
      label: string;
      icon: typeof Home;
    }> = [
      { id: 'servant_home', label: 'Inicio / Mis Procesos', icon: Home },
      { id: 'servant_expedientes', label: 'Expedientes', icon: FolderOpen },
      { id: 'servant_calculators', label: 'Calculadoras', icon: Calculator },
      { id: 'servant_templates', label: 'Formatos y Plantillas', icon: FileCode2 },
    ];

    const entitySubtitle =
      data.user.institutionProfile?.siglas ||
      data.user.institutionProfile?.entityName ||
      'Mi Puesto · Funcionario Público';

    const servantSidebarContent = (
      <div className="flex h-full flex-col bg-ec-blue-950 text-white">
        <div className="ec-tricolor-strip shrink-0" aria-hidden="true" />

        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Contrata360Mark className="h-8 w-8 shrink-0" />
            <div className="min-w-0">
              <span className="block truncate text-base font-bold tracking-tight text-white whitespace-nowrap">
                {appConfig.appName}
              </span>
              <span className="block truncate text-[11px] font-medium text-blue-200/80">
                {entitySubtitle}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Cerrar menú de navegación"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav
          className="flex-1 space-y-1.5 overflow-y-auto px-3 py-5"
          aria-label="Navegación principal Mi Puesto"
        >
          {servantNav.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-md px-3.5 py-2.5 text-left text-sm transition-colors ${
                  isActive
                    ? 'bg-ec-blue-700 font-semibold text-white'
                    : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-ec-gold-500' : 'text-blue-200/75'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 px-3 py-4">
          <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-blue-200/60">
            Configuración
          </p>
          <button
            type="button"
            onClick={() => handleSelect('servant_profile')}
            className={`flex min-h-[42px] w-full items-center gap-3 rounded-md px-3.5 py-2 text-left text-sm transition-colors ${
              activeSection === 'servant_profile'
                ? 'bg-ec-blue-700 font-semibold text-white'
                : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Settings
              className={`h-4 w-4 shrink-0 ${
                activeSection === 'servant_profile' ? 'text-ec-gold-500' : 'text-blue-200/75'
              }`}
            />
            <span className="truncate">Mi Perfil y Entidad</span>
          </button>
        </div>
      </div>
    );

    return (
      <>
        <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col">
          {servantSidebarContent}
        </aside>

        {mobileOpen && (
          <div
            className="fixed inset-0 z-50 flex lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Menú de navegación"
          >
            <div
              className="fixed inset-0 bg-ec-blue-950/60 backdrop-blur-[1px] transition-opacity"
              onClick={onCloseMobile}
              aria-hidden="true"
            />
            <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col shadow-2xl">
              {servantSidebarContent}
            </div>
          </div>
        )}
      </>
    );
  }

  const selectableOrgs =
    mode === 'ENTITY_MULTIAREA'
      ? data.memberships
          .filter((m) => m.type === 'ENTITY')
          .map((m) => ({ id: m.organizationId, name: m.name, ruc: m.ruc }))
      : mode === 'SUPPLIER'
        ? data.memberships
            .filter((m) => m.type === 'SUPPLIER')
            .map((m) => ({ id: m.organizationId, name: m.name, ruc: m.ruc }))
        : mode === 'CONSULTANT_MULTI_RUC'
          ? data.clientRucs.map((c) => ({ id: c.supplierOrgId, name: c.name, ruc: c.ruc }))
          : [];

  const uniqueOrgs = Array.from(new Map(selectableOrgs.map((o) => [o.id, o])).values());
  const enabledModulesCount = Object.entries(data.resolvedEntitlements).filter(
    ([k, v]) => k.startsWith('mod.') && v === true,
  ).length;

  const isSupplierOrConsultant = mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC';

  const navItems: Array<{
    id: WorkspaceSection;
    label: string;
    icon: typeof Building2;
    meta: string;
  }> = [
    ...(isSupplierOrConsultant
      ? [
          {
            id: 'supplier' as const,
            label: 'Pliegos y Bóveda',
            icon: ClipboardCheck,
            meta: 'Oferente',
          },
        ]
      : []),
    {
      id: 'closure',
      label: 'Dashboard 360° y CGE',
      icon: LayoutDashboard,
      meta: '360°/CGE',
    },
    {
      id: 'mode',
      label: 'Entorno y Modalidad',
      icon: Building2,
      meta: mode === 'CONSULTANT_MULTI_RUC' ? 'Multi-RUC' : MODE_LABELS[mode].split(' ')[0],
    },
    ...(data.entityPortalEnabled && mode === 'ENTITY_MULTIAREA'
      ? [
          {
            id: 'roles' as const,
            label: 'Consola de Roles',
            icon: Users,
            meta: '13 áreas',
          },
        ]
      : []),
    {
      id: 'onboarding',
      label: 'Onboarding Documental',
      icon: FileCheck2,
      meta: `${data.onboarding.summary.requiredReady}/${data.onboarding.summary.requiredTotal}`,
    },
    {
      id: 'normative',
      label: 'Motor Normativo y CPC',
      icon: ShieldCheck,
      meta: '2025/26',
    },
    {
      id: 'radar',
      label: 'Radar Compras y DE 193',
      icon: Radar,
      meta: '$10k',
    },
    {
      id: 'planning',
      label: isSupplierOrConsultant ? 'Alertas y Mercado' : 'PAC, Mercado y Alertas',
      icon: CalendarRange,
      meta: 'Art. 22/149',
    },
    {
      id: 'precontractual',
      label: isSupplierOrConsultant ? 'Aclaraciones y Art. 79' : 'Comisión y Calificación',
      icon: Gavel,
      meta: 'Art. 72/79',
    },
    {
      id: 'processes',
      label: 'Expedientes y SoD',
      icon: Briefcase,
      meta: 'Doble reloj',
    },
    {
      id: 'contracts',
      label: 'Ejecución Contractual',
      icon: FileSignature,
      meta: 'DE 461',
    },
    ...(mode === 'ENTITY_MULTIAREA'
      ? [
          {
            id: 'governance' as const,
            label: 'Gobierno y LOPDP',
            icon: GitMerge,
            meta: 'SHA-256',
          },
        ]
      : []),
    ...(data.entityPortalEnabled && mode === 'ENTITY_MULTIAREA'
      ? [
          {
            id: 'analytics' as const,
            label: 'Analítica de Fallos',
            icon: BarChart3,
            meta: 'Art. 33/34',
          },
          {
            id: 'policies' as const,
            label: 'Normativa Interna',
            icon: BookOpenCheck,
            meta: 'LOOETA',
          },
        ]
      : []),
    {
      id: 'templates',
      label: 'Plantillas y Antivirus',
      icon: FileCode2,
      meta: '.docx',
    },
    {
      id: 'audit',
      label: 'Auditoría CGE y Banco',
      icon: FolderArchive,
      meta: 'CGE',
    },
    {
      id: 'plans',
      label: 'Planes y Permisos',
      icon: CreditCard,
      meta: `${enabledModulesCount} mód.`,
    },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-ec-blue-950 text-white">
      <div className="ec-tricolor-strip shrink-0" aria-hidden="true" />

      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <Contrata360Mark className="h-8 w-8 shrink-0" />
          <span className="truncate text-base font-bold tracking-tight text-white whitespace-nowrap">
            {appConfig.appName}
          </span>
        </div>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Cerrar menú de navegación"
          className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="border-b border-white/10 px-4 py-4 space-y-3">
        <div>
          <label
            htmlFor="sidebar-mode-select"
            className="block text-xs font-medium text-blue-200/90"
          >
            Modalidad de operación
          </label>
          <select
            id="sidebar-mode-select"
            value={mode}
            onChange={(e) => onChangeMode(e.target.value as OperatingMode)}
            className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-ec-blue-900 px-3 py-2 text-sm font-medium text-white focus:border-ec-gold-500 focus:outline-none"
          >
            {data.entityPortalEnabled && (
              <option value="ENTITY_MULTIAREA">Entidad Multi-Área</option>
            )}
            <option value="INDIVIDUAL_SERVANT">Mi Puesto Individual</option>
            <option value="SUPPLIER">Proveedor / Oferente</option>
            <option value="CONSULTANT_MULTI_RUC">Consultor Multi-RUC</option>
          </select>
        </div>

        <div>
          <label
            htmlFor="sidebar-org-select"
              className="block text-xs font-medium text-blue-200/90"
            >
              {mode === 'CONSULTANT_MULTI_RUC'
                ? 'RUC cliente activo (aislado)'
                : mode === 'ENTITY_MULTIAREA'
                  ? 'Entidad contratante activa'
                  : 'Empresa proveedora activa'}
            </label>
            {uniqueOrgs.length > 0 ? (
              <select
                id="sidebar-org-select"
                value={activeOrgId ?? ''}
                onChange={(e) => onChangeOrg(e.target.value ? Number(e.target.value) : null)}
                className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-ec-blue-900 px-3 py-2 text-xs font-medium text-white focus:border-ec-gold-500 focus:outline-none"
              >
                {uniqueOrgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} · {org.ruc}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={() => handleSelect('mode')}
                className="mt-1.5 w-full rounded-md border border-ec-gold-500/50 bg-ec-gold-500/15 px-3 py-2 text-left text-xs font-medium text-ec-gold-200 hover:bg-ec-gold-500/25"
              >
                Sin RUC activo. Registrar en Entorno →
              </button>
            )}
        </div>
      </div>

      <nav
        className="flex-1 space-y-1 overflow-y-auto px-3 py-4"
        aria-label="Navegación principal"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                isActive
                  ? 'bg-ec-blue-700 font-semibold text-white'
                  : 'text-blue-100/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate whitespace-nowrap">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-ec-gold-500' : 'text-blue-200/75'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              <span
                className={`shrink-0 font-mono text-[11px] tabular-nums ${
                  isActive ? 'text-ec-gold-200' : 'text-blue-200/60'
                }`}
              >
                {item.meta}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/10 px-4 py-4">
        <div className="flex items-center gap-2 text-xs font-medium text-blue-200">
          <Layers className="h-3.5 w-3.5 text-ec-gold-500" />
          <span>Suscripciones activas</span>
        </div>
        {data.activeSubscriptions.length === 0 ? (
          <p className="mt-1.5 text-xs text-blue-200/70">
            Sin plan activado. Selecciona un plan en Planes y Permisos.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {data.activeSubscriptions.map((sub) => (
              <li key={sub.subscriptionId} className="text-xs text-blue-100/85">
                <span className="font-medium text-white">{sub.planName}</span>
                <span className="block font-mono text-[11px] text-blue-200/70 tabular-nums">
                  {sub.ownerType === 'USER' ? 'Personal' : 'Organizacional'} · USD {sub.priceUsd}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Sidebar fijo en escritorio (lg+) */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col">
        {sidebarContent}
      </aside>

      {/* Drawer deslizable en teléfonos y tabletas (< lg) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menú de navegación"
        >
          <div
            className="fixed inset-0 bg-ec-blue-950/60 backdrop-blur-[1px] transition-opacity"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}