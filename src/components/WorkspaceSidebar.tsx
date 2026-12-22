import {
  BarChart3,
  BookOpenCheck,
  Briefcase,
  Building2,
  CalendarRange,
  ClipboardCheck,
  CreditCard,
  FileCheck2,
  FileCode2,
  FileSignature,
  FolderArchive,
  Gavel,
  GitMerge,
  Layers,
  Radar,
  Scale,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { appConfig } from '../lib/config.ts';
import {
  MODE_LABELS,
  type OperatingMode,
  type WorkspaceBootstrap,
} from '../types/workspace.ts';

export type WorkspaceSection =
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
  onSelectSection: (section: WorkspaceSection) => void;
  onChangeMode: (mode: OperatingMode) => void;
  onChangeOrg: (orgId: number | null) => void;
}

export function WorkspaceSidebar({
  data,
  activeSection,
  onSelectSection,
  onChangeMode,
  onChangeOrg,
}: WorkspaceSidebarProps) {
  const { mode, activeOrgId } = data.activeContext;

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

  const navItems: Array<{
    id: WorkspaceSection;
    label: string;
    icon: typeof Building2;
    meta: string;
  }> = [
    {
      id: 'mode',
      label: 'Entorno y Modalidad',
      icon: Building2,
      meta: MODE_LABELS[mode],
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
    ...(mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC'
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
      id: 'onboarding',
      label: 'Onboarding Documental',
      icon: FileCheck2,
      meta: `${data.onboarding.summary.requiredReady}/${data.onboarding.summary.requiredTotal} oblig.`,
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
      label:
        mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC'
          ? 'Alertas y Mercado'
          : 'PAC, Mercado y Alertas',
      icon: CalendarRange,
      meta: 'Art. 22/149',
    },
    {
      id: 'precontractual',
      label:
        mode === 'SUPPLIER' || mode === 'CONSULTANT_MULTI_RUC'
          ? 'Aclaraciones y Art. 79'
          : 'Comisión y Calificación',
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
    ...(mode === 'ENTITY_MULTIAREA' || mode === 'INDIVIDUAL_SERVANT'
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
      meta: `${enabledModulesCount} módulos`,
    },
  ];

  return (
    <aside className="flex w-full flex-col border-b border-slate-200 bg-white lg:min-h-screen lg:w-64 lg:shrink-0 lg:border-r lg:border-b-0">
      <div className="flex items-center gap-2.5 border-b border-slate-200 px-5 py-4">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-900 text-white">
          <Scale className="h-4 w-4" />
        </div>
        <span className="truncate text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          {appConfig.appName}
        </span>
      </div>

      <div className="border-b border-slate-200 px-4 py-4">
        <label
          htmlFor="sidebar-mode-select"
          className="block text-xs font-medium text-slate-500"
        >
          Modalidad de operación
        </label>
        <select
          id="sidebar-mode-select"
          value={mode}
          onChange={(e) => onChangeMode(e.target.value as OperatingMode)}
          className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
        >
          {data.entityPortalEnabled && (
            <option value="ENTITY_MULTIAREA">Entidad Multi-Área</option>
          )}
          <option value="INDIVIDUAL_SERVANT">Mi Puesto Individual</option>
          <option value="SUPPLIER">Proveedor / Oferente</option>
          <option value="CONSULTANT_MULTI_RUC">Consultor Multi-RUC</option>
        </select>

        {mode !== 'INDIVIDUAL_SERVANT' && (
          <div className="mt-3">
            <label
              htmlFor="sidebar-org-select"
              className="block text-xs font-medium text-slate-500"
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
                className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {uniqueOrgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} · {org.ruc}
                  </option>
                ))}
              </select>
            ) : (
              <p className="mt-1.5 text-xs text-amber-700">
                Sin registro activo. Crea uno en Entorno y Modalidad.
              </p>
            )}
          </div>
        )}
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Navegación principal">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2.5 text-left text-sm transition-colors ${
                isActive
                  ? 'bg-slate-900 font-medium text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate whitespace-nowrap">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              <span
                className={`shrink-0 font-mono text-[11px] tabular-nums ${
                  isActive ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {item.meta}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 px-4 py-4">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
          <Layers className="h-3.5 w-3.5 text-slate-500" />
          <span>Suscripciones activas</span>
        </div>
        {data.activeSubscriptions.length === 0 ? (
          <p className="mt-1.5 text-xs text-slate-500">
            Sin plan activado. Selecciona un plan modular en Planes y Permisos.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {data.activeSubscriptions.map((sub) => (
              <li key={sub.subscriptionId} className="text-xs text-slate-600">
                <span className="font-medium text-slate-900">{sub.planName}</span>
                <span className="block font-mono text-[11px] text-slate-500 tabular-nums">
                  {sub.ownerType === 'USER' ? 'Personal' : 'Organizacional'} · USD {sub.priceUsd}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}