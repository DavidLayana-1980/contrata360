import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogIn,
  Scale,
  Search,
  ShieldCheck,
  Store,
  UserPlus,
} from 'lucide-react';
import { appConfig } from '../lib/config.ts';
import {
  isGoogleSsoAvailable,
  setLocalSession,
  signInWithGoogle,
  type LocalClientSession,
} from '../lib/firebase.ts';
import { ENTITY_AREAS } from '../types/processes.ts';
import type { OperatingMode } from '../types/workspace.ts';

export type AccessPortal = 'ENTITY_CONSOLE' | 'SERVANT_PROCESS' | 'SUPPLIER_PORTAL';

export interface AuthSuccessContext {
  defaultMode: OperatingMode;
  activeOrgId: number | null;
  redirectedProcessId: number | null;
  activeRoleScope?: string;
  grantWarning?: string | null;
}

interface IdLookupPayload {
  idNumber: string;
  idType: 'CEDULA' | 'RUC';
  validFormat: boolean;
  validChecksum: boolean;
  provinceName: string;
  taxpayerKind: 'PERSONA_NATURAL' | 'ENTIDAD_PUBLICA' | 'SOCIEDAD_PRIVADA';
  taxpayerKindLabel: string;
  foundInOfficialRegistry: boolean;
  legalName: string | null;
  commercialName: string | null;
  status: string | null;
  mainActivity: string | null;
  regime: string | null;
  phantomTaxpayer: boolean;
  mainAddress: string | null;
  legalRepresentativeName: string | null;
  message: string;
  error?: string;
}

interface AuthPortalsScreenProps {
  onAuthenticated: (ctx: AuthSuccessContext) => void;
}

interface PortalDefinition {
  id: AccessPortal;
  shortLabel: string;
  title: string;
  subtitle: string;
  icon: typeof Building2;
  highlights: string[];
  accessRule: string;
}

const PORTALS: PortalDefinition[] = [
  {
    id: 'ENTITY_CONSOLE',
    shortLabel: 'Entidades Públicas',
    title: 'Entidades Públicas',
    subtitle: 'Empresas Públicas, GADs, Ministerios e instituciones contratantes',
    icon: Building2,
    highlights: [
      'Gestión multi-área con segregación de funciones (NCI 401-01) y control de plazos por dependencia.',
      'Administración centralizada de usuarios en las 13 áreas que intervienen en cada contratación.',
      'Emisión de códigos de delegación por proceso para asignar expedientes puntuales a servidores.',
      'Gobierno de Giro Específico de Negocio (GEN), plantillas institucionales y alertas de fraccionamiento.',
    ],
    accessRule:
      'El responsable que registra la institución queda habilitado como Administrador Central para crear perfiles de área y delegar expedientes.',
  },
  {
    id: 'SERVANT_PROCESS',
    shortLabel: 'Funcionarios por Proceso',
    title: 'Funcionarios por Proceso',
    subtitle: 'Administradores de Contrato, Áreas Requirentes, Compras y Delegados',
    icon: Briefcase,
    highlights: [
      'Espacio individual para organizar tu gestión operativa desde el primer día.',
      'Acceso directo mediante código de delegación emitido por tu entidad para un expediente específico.',
      'Visibilidad exclusiva sobre tus propios procesos y los expedientes donde fuiste designado.',
      'Seguimiento de plazos legales e internos, observaciones y respaldo documental para control.',
    ],
    accessRule:
      'Ingresa con tu cuenta para gestionar tus procesos o introduce un código de delegación para abrir directamente el expediente asignado.',
  },
  {
    id: 'SUPPLIER_PORTAL',
    shortLabel: 'Oferentes y Proveedores',
    title: 'Oferentes y Proveedores',
    subtitle: 'Proveedores del Estado y consultores que gestionan múltiples RUCs',
    icon: Store,
    highlights: [
      'Validación automática de datos del RUC y estado tributario frente al SRI.',
      'Expediente documental habilitante (RUP, SRI, IESS, nombramientos y Perfil de Integridad).',
      'Cruce de códigos CPC Nivel 9 y preparación ordenada de ofertas frente a pliegos y TDR.',
      'Cartera independiente para consultores que asesoran a varias empresas proveedoras.',
    ],
    accessRule:
      'La documentación, los RUCs y la preparación de ofertas de cada proveedor permanecen estrictamente confidenciales.',
  },
];

export function AuthPortalsScreen({ onAuthenticated }: AuthPortalsScreenProps) {
  const [entityPortalEnabled, setEntityPortalEnabled] = useState<boolean>(
    appConfig.entityPortalEnabledDefault,
  );
  const [selectedPortal, setSelectedPortal] = useState<AccessPortal>(
    appConfig.entityPortalEnabledDefault ? 'ENTITY_CONSOLE' : 'SERVANT_PROCESS',
  );
  const [authTab, setAuthTab] = useState<'login' | 'register'>('register');
  const [serverGoogleConfigured, setServerGoogleConfigured] = useState(false);

  // Datos de usuario
  const [cedula, setCedula] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [cedulaLookupLoading, setCedulaLookupLoading] = useState(false);
  const [cedulaLookup, setCedulaLookup] = useState<IdLookupPayload | null>(null);

  // Datos Entidad Pública
  const [entityRuc, setEntityRuc] = useState('');
  const [entityName, setEntityName] = useState('');
  const [entitySizeMode, setEntitySizeMode] = useState<'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3'>(
    'STRICT_CORPORATE',
  );
  const [entityAdminArea, setEntityAdminArea] = useState('COMPRAS_PUBLICAS');
  const [entityRucLoading, setEntityRucLoading] = useState(false);
  const [entityRucLookup, setEntityRucLookup] = useState<IdLookupPayload | null>(null);

  // Datos Funcionario por Proceso
  const [individualRole, setIndividualRole] = useState('ADMINISTRADOR_CONTRATO');
  const [sercopCertNumber, setSercopCertNumber] = useState('');
  const [processAccessCode, setProcessAccessCode] = useState('');

  // Datos Oferente / Proveedor
  const [supplierKind, setSupplierKind] = useState<'SUPPLIER' | 'CONSULTANT'>('SUPPLIER');
  const [supplierRuc, setSupplierRuc] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierRucLoading, setSupplierRucLoading] = useState(false);
  const [supplierRucLookup, setSupplierRucLookup] = useState<IdLookupPayload | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/config', { credentials: 'include' })
      .then((res) => res.json())
      .then((data: { googleSsoConfigured?: boolean; entityPortalEnabled?: boolean }) => {
        if (!active) return;
        if (typeof data.googleSsoConfigured === 'boolean') {
          setServerGoogleConfigured(data.googleSsoConfigured);
        }
        if (typeof data.entityPortalEnabled === 'boolean') {
          setEntityPortalEnabled(data.entityPortalEnabled);
          if (!data.entityPortalEnabled) {
            setSelectedPortal((prev) => (prev === 'ENTITY_CONSOLE' ? 'SERVANT_PROCESS' : prev));
          }
        }
      })
      .catch(() => {
        if (active) setServerGoogleConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const verifyIdentification = async (
    idNumber: string,
    target: 'CEDULA' | 'ENTITY_RUC' | 'SUPPLIER_RUC',
  ) => {
    const clean = idNumber.replace(/\D/g, '');
    if (target === 'CEDULA' && clean.length !== 10) return;
    if (target !== 'CEDULA' && clean.length !== 13) return;

    if (target === 'CEDULA') {
      setCedulaLookupLoading(true);
      setCedulaLookup(null);
    } else if (target === 'ENTITY_RUC') {
      setEntityRucLoading(true);
      setEntityRucLookup(null);
    } else {
      setSupplierRucLoading(true);
      setSupplierRucLookup(null);
    }

    try {
      const res = await fetch(`/api/auth/lookup-id/${clean}`);
      const payload = (await res.json()) as IdLookupPayload;

      if (target === 'CEDULA') {
        setCedulaLookup(payload);
        if (payload.legalName) {
          setFullName(payload.legalName);
        }
      } else if (target === 'ENTITY_RUC') {
        setEntityRucLookup(payload);
        if (payload.legalName) {
          setEntityName(payload.legalName);
        }
      } else {
        setSupplierRucLookup(payload);
        if (payload.legalName) {
          setSupplierName(payload.legalName);
        }
        if (payload.legalRepresentativeName && !fullName.trim()) {
          setFullName(payload.legalRepresentativeName);
        }
      }
    } catch {
      // Si falla la red, el usuario siempre puede completar manualmente
    } finally {
      if (target === 'CEDULA') setCedulaLookupLoading(false);
      else if (target === 'ENTITY_RUC') setEntityRucLoading(false);
      else setSupplierRucLoading(false);
    }
  };

  // Disparo automático al completar 10 dígitos de cédula
  useEffect(() => {
    if (authTab !== 'register') return;
    if (cedula.length === 10) {
      void verifyIdentification(cedula, 'CEDULA');
    } else {
      setCedulaLookup(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cedula, authTab]);

  // Disparo automático al completar 13 dígitos de RUC de Entidad Pública
  useEffect(() => {
    if (authTab !== 'register' || selectedPortal !== 'ENTITY_CONSOLE') return;
    if (entityRuc.length === 13) {
      void verifyIdentification(entityRuc, 'ENTITY_RUC');
    } else {
      setEntityRucLookup(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityRuc, authTab, selectedPortal]);

  // Disparo automático al completar 13 dígitos de RUC de Oferente / Proveedor
  useEffect(() => {
    if (authTab !== 'register' || selectedPortal !== 'SUPPLIER_PORTAL') return;
    if (supplierRuc.length === 13) {
      void verifyIdentification(supplierRuc, 'SUPPLIER_RUC');
    } else {
      setSupplierRucLookup(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierRuc, authTab, selectedPortal]);

  const visiblePortals = entityPortalEnabled
    ? PORTALS
    : PORTALS.filter((p) => p.id !== 'ENTITY_CONSOLE');
  const activePortalDef =
    visiblePortals.find((p) => p.id === selectedPortal) ?? visiblePortals[0];
  const showGoogleButton = isGoogleSsoAvailable && serverGoogleConfigured;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    try {
      if (authTab === 'register' && cedula.replace(/\D/g, '').length !== 10) {
        throw new Error('Ingresa tu número de cédula de identidad ecuatoriana (10 dígitos).');
      }

      const endpoint = authTab === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body: Record<string, unknown> =
        authTab === 'register'
          ? {
              portal: selectedPortal,
              cedula: cedula.replace(/\D/g, ''),
              email,
              password,
              fullName,
              ...(selectedPortal === 'ENTITY_CONSOLE'
                ? {
                    orgName: entityName,
                    ruc: entityRuc,
                    entitySizeMode,
                    areaCode: entityAdminArea,
                  }
                : {}),
              ...(selectedPortal === 'SERVANT_PROCESS'
                ? {
                    individualRole,
                    sercopCertNumber: sercopCertNumber || undefined,
                    processAccessCode: processAccessCode || undefined,
                  }
                : {}),
              ...(selectedPortal === 'SUPPLIER_PORTAL'
                ? {
                    supplierKind,
                    orgName: supplierName,
                    ruc: supplierRuc,
                  }
                : {}),
            }
          : {
              email,
              password,
              portal: selectedPortal,
              ...(selectedPortal === 'SERVANT_PROCESS' && processAccessCode.trim()
                ? { processAccessCode: processAccessCode.trim() }
                : {}),
            };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'Contrata360-SPA',
        },
        body: JSON.stringify(body),
      });

      const payload = (await res.json()) as {
        error?: string;
        token?: string;
        user?: LocalClientSession['user'];
        defaultMode?: OperatingMode;
        activeOrgId?: number | null;
        redirectedProcessId?: number | null;
        activeRoleScope?: string;
        grantWarning?: string | null;
      };

      if (!res.ok || !payload.token || !payload.user) {
        throw new Error(payload.error || 'No se pudo completar el acceso.');
      }

      setLocalSession({
        token: payload.token,
        user: payload.user,
      });

      onAuthenticated({
        defaultMode: payload.defaultMode ?? 'ENTITY_MULTIAREA',
        activeOrgId: payload.activeOrgId ?? null,
        redirectedProcessId: payload.redirectedProcessId ?? null,
        activeRoleScope: payload.activeRoleScope,
        grantWarning: payload.grantWarning ?? null,
      });
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'No se pudo validar tu acceso.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderRucLookupFeedback = (
    lookup: IdLookupPayload | null,
    expectedPublicEntity: boolean,
  ) => {
    if (!lookup) return null;

    if (!lookup.validChecksum) {
      return (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{lookup.message}</span>
        </div>
      );
    }

    if (lookup.phantomTaxpayer) {
      return (
        <div className="mt-2 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{lookup.message}</span>
        </div>
      );
    }

    const mismatchSector = expectedPublicEntity && lookup.taxpayerKind !== 'ENTIDAD_PUBLICA';

    return (
      <div
        className={`mt-2 space-y-1 rounded-md border px-3 py-2.5 text-xs ${
          mismatchSector
            ? 'border-amber-200 bg-amber-50 text-amber-900'
            : lookup.foundInOfficialRegistry
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-slate-200 bg-slate-50 text-slate-700'
        }`}
      >
        <div className="flex items-center gap-1.5 font-medium">
          {mismatchSector ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
          )}
          <span>{lookup.message}</span>
        </div>
        {lookup.foundInOfficialRegistry && (
          <div className="space-y-0.5 pl-5 text-[11px] opacity-90">
            <p>
              {lookup.taxpayerKindLabel} · {lookup.provinceName}
              {lookup.regime ? ` · Régimen ${lookup.regime}` : ''}
            </p>
            {lookup.mainActivity && <p className="line-clamp-2">Actividad: {lookup.mainActivity}</p>}
            {lookup.mainAddress && <p className="line-clamp-1">Matriz: {lookup.mainAddress}</p>}
            {lookup.legalRepresentativeName && (
              <p>Representante legal: {lookup.legalRepresentativeName}</p>
            )}
          </div>
        )}
        {mismatchSector && (
          <p className="pl-5 text-[11px] font-medium">
            Nota: este RUC corresponde a {lookup.taxpayerKindLabel}. Si eres proveedor del Estado,
            utiliza el acceso de Oferentes y Proveedores.
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-6 py-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 text-white">
              <Scale className="h-4 w-4" />
            </div>
            <span className="text-lg font-bold tracking-tight text-slate-900">
              {appConfig.appName}
            </span>
          </div>

          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            {visiblePortals.map((portal) => (
              <button
                key={portal.id}
                type="button"
                onClick={() => {
                  setSelectedPortal(portal.id);
                  setErrorMessage(null);
                }}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  selectedPortal === portal.id
                    ? 'font-semibold text-slate-900'
                    : 'hover:text-slate-900'
                }`}
              >
                {portal.shortLabel}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAuthTab('login');
                setErrorMessage(null);
              }}
              className={`rounded-md px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                authTab === 'login'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('register');
                setErrorMessage(null);
              }}
              className={`rounded-md px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                authTab === 'register'
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              Crear cuenta
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="max-w-3xl">
          <p className="font-mono text-xs uppercase tracking-wider text-slate-500">
            Contratación Pública Ecuador · LOSNCP · DE 193 · DE 461
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
            Elige cómo ingresar a {appConfig.appName}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Control normativo, coordinación entre áreas y gestión de ofertas en una sola plataforma
            diseñada para entidades públicas, funcionarios y proveedores del Estado.
          </p>
        </div>

        {/* Selector de accesos comerciales */}
        <section
          aria-label="Tipos de acceso"
          className={`mt-8 grid gap-4 ${entityPortalEnabled ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}
        >
          {visiblePortals.map((portal) => {
            const Icon = portal.icon;
            const isSelected = selectedPortal === portal.id;
            return (
              <button
                key={portal.id}
                type="button"
                onClick={() => {
                  setSelectedPortal(portal.id);
                  setErrorMessage(null);
                }}
                className={`flex flex-col justify-between rounded-lg border p-5 text-left transition-colors ${
                  isSelected
                    ? 'border-slate-900 bg-white ring-1 ring-slate-900'
                    : 'border-slate-200 bg-white hover:border-slate-400'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Icon
                      className={`h-5 w-5 ${isSelected ? 'text-slate-900' : 'text-slate-400'}`}
                    />
                  </div>
                  <h2 className="mt-3 text-base font-semibold text-slate-900">{portal.title}</h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{portal.subtitle}</p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-medium">
                  <span className={isSelected ? 'text-slate-900' : 'text-slate-500'}>
                    {isSelected ? 'Seleccionado' : 'Seleccionar'}
                  </span>
                  <ArrowRight
                    className={`h-3.5 w-3.5 ${isSelected ? 'text-slate-900' : 'text-slate-400'}`}
                  />
                </div>
              </button>
            );
          })}
        </section>

        {/* Formulario + información comercial */}
        <section className="mt-8 grid gap-8 lg:grid-cols-12">
          <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
            <div className="border-b border-slate-200 pb-4">
              <p className="text-xs font-medium text-slate-500">
                {authTab === 'register' ? 'Registro de cuenta' : 'Acceso a tu cuenta'}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-900">
                {activePortalDef.title}
              </h2>
            </div>

            <div className="mt-4 flex gap-6 border-b border-slate-200 text-sm">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center gap-1.5 pb-2.5 font-medium transition-colors ${
                  authTab === 'login'
                    ? 'border-b-2 border-slate-900 text-slate-900'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LogIn className="h-4 w-4" />
                Iniciar sesión
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('register');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center gap-1.5 pb-2.5 font-medium transition-colors ${
                  authTab === 'register'
                    ? 'border-b-2 border-slate-900 text-slate-900'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <UserPlus className="h-4 w-4" />
                Crear cuenta
              </button>
            </div>

            {errorMessage && (
              <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                {errorMessage}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              {/* Registro Entidad Pública: RUC primero para autocompletar */}
              {authTab === 'register' && selectedPortal === 'ENTITY_CONSOLE' && (
                <div className="space-y-4 border-b border-slate-200 pb-5">
                  <p className="text-xs font-semibold text-slate-800">
                    Datos de la Entidad Contratante
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        RUC institucional (13 dígitos)
                      </label>
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="text"
                          required
                          pattern="\d{13}"
                          maxLength={13}
                          value={entityRuc}
                          onChange={(e) => setEntityRuc(e.target.value.replace(/\D/g, ''))}
                          placeholder="1760003410001"
                          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={entityRuc.length !== 13 || entityRucLoading}
                          onClick={() => void verifyIdentification(entityRuc, 'ENTITY_RUC')}
                          title="Verificar RUC en el SRI"
                          className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {entityRucLoading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Search className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Nombre oficial de la entidad
                      </label>
                      <input
                        type="text"
                        required
                        value={entityName}
                        onChange={(e) => setEntityName(e.target.value)}
                        placeholder={
                          entityRucLoading
                            ? 'Consultando en el SRI…'
                            : 'Se completa automáticamente con el RUC'
                        }
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {renderRucLookupFeedback(entityRucLookup, true)}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Estructura de segregación (NCI 401-01)
                      </label>
                      <select
                        value={entitySizeMode}
                        onChange={(e) =>
                          setEntitySizeMode(
                            e.target.value as 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3',
                          )
                        }
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="STRICT_CORPORATE">
                          Corporativa / Estricto (3+ servidores)
                        </option>
                        <option value="SMALL_ENTITY_LT3">
                          Entidad Pequeña (&lt; 3 servidores, excepción justificada)
                        </option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Área del Administrador Central
                      </label>
                      <select
                        value={entityAdminArea}
                        onChange={(e) => setEntityAdminArea(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {ENTITY_AREAS.map((area) => (
                          <option key={area.code} value={area.code}>
                            {area.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Registro Proveedor / Oferente: RUC primero para autocompletar */}
              {authTab === 'register' && selectedPortal === 'SUPPLIER_PORTAL' && (
                <div className="space-y-4 border-b border-slate-200 pb-5">
                  <p className="text-xs font-semibold text-slate-800">
                    Datos del Proveedor u Oferente
                  </p>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Tipo de cuenta
                    </label>
                    <select
                      value={supplierKind}
                      onChange={(e) =>
                        setSupplierKind(e.target.value as 'SUPPLIER' | 'CONSULTANT')
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="SUPPLIER">Proveedor / Oferente directo (RUC propio)</option>
                      <option value="CONSULTANT">
                        Consultor Multi-RUC (gestiona varios proveedores)
                      </option>
                    </select>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        RUC del proveedor (13 dígitos)
                      </label>
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="text"
                          required
                          pattern="\d{13}"
                          maxLength={13}
                          value={supplierRuc}
                          onChange={(e) => setSupplierRuc(e.target.value.replace(/\D/g, ''))}
                          placeholder="0990004196001"
                          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={supplierRuc.length !== 13 || supplierRucLoading}
                          onClick={() => void verifyIdentification(supplierRuc, 'SUPPLIER_RUC')}
                          title="Verificar RUC en el SRI"
                          className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {supplierRucLoading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Search className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Razón social o nombre comercial
                      </label>
                      <input
                        type="text"
                        required
                        value={supplierName}
                        onChange={(e) => setSupplierName(e.target.value)}
                        placeholder={
                          supplierRucLoading
                            ? 'Consultando en el SRI…'
                            : 'Se completa automáticamente con el RUC'
                        }
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>
                  {renderRucLookupFeedback(supplierRucLookup, false)}
                </div>
              )}

              {/* Cédula + Nombre completo en registro */}
              {authTab === 'register' && (
                <div className="space-y-3">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Cédula de identidad (obligatoria · 10 dígitos)
                      </label>
                      <div className="mt-1 flex gap-1.5">
                        <input
                          type="text"
                          required
                          pattern="\d{10}"
                          maxLength={10}
                          value={cedula}
                          onChange={(e) => setCedula(e.target.value.replace(/\D/g, ''))}
                          placeholder="1710034065"
                          className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums focus:border-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={cedula.length !== 10 || cedulaLookupLoading}
                          onClick={() => void verifyIdentification(cedula, 'CEDULA')}
                          title="Verificar cédula"
                          className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          {cedulaLookupLoading ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Search className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Nombre completo
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={
                          cedulaLookupLoading
                            ? 'Verificando identidad…'
                            : 'Ej. María Fernanda Paredes'
                        }
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {cedulaLookup && (
                    <div
                      className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
                        !cedulaLookup.validChecksum
                          ? 'border-red-200 bg-red-50 text-red-800'
                          : cedulaLookup.foundInOfficialRegistry
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {!cedulaLookup.validChecksum ? (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      )}
                      <span>{cedulaLookup.message}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Correo electrónico
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nombre@organizacion.ec"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Contraseña {authTab === 'register' ? '(mínimo 8 caracteres)' : ''}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={authTab === 'register' ? 8 : 1}
                    autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              {/* Campos específicos Funcionarios por Proceso */}
              {selectedPortal === 'SERVANT_PROCESS' && (
                <div className="space-y-4 border-t border-slate-200 pt-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <KeyRound className="h-3.5 w-3.5 text-slate-600" />
                    <span>Puesto individual o acceso por delegación</span>
                  </div>
                  {authTab === 'register' && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Rol operativo principal
                        </label>
                        <select
                          value={individualRole}
                          onChange={(e) => setIndividualRole(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="ADMINISTRADOR_CONTRATO">Administrador de Contrato</option>
                          <option value="REQUIRENTE">Área Requirente / Técnico</option>
                          <option value="COMPRAS_PUBLICAS">Especialista de Compras Públicas</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Certificación SERCOP (opcional)
                        </label>
                        <input
                          type="text"
                          value={sercopCertNumber}
                          onChange={(e) => setSercopCertNumber(e.target.value)}
                          placeholder="Ej. SERCOP-CERT-2026-0142"
                          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                        />
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Código de delegación de proceso (opcional)
                    </label>
                    <input
                      type="text"
                      value={processAccessCode}
                      onChange={(e) => setProcessAccessCode(e.target.value.toUpperCase())}
                      placeholder="Ej. PRC-A4F2-91C0"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm uppercase tracking-wide"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      Si tu entidad te entregó un código de proceso, ingrésalo aquí para abrir
                      directamente el expediente asignado.
                    </p>
                  </div>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {authTab === 'register' ? (
                    <>
                      <UserPlus className="h-4 w-4" />
                      {submitting ? 'Creando cuenta…' : 'Crear cuenta e ingresar'}
                    </>
                  ) : (
                    <>
                      <LogIn className="h-4 w-4" />
                      {submitting ? 'Verificando acceso…' : 'Ingresar a mi cuenta'}
                    </>
                  )}
                </button>
              </div>
            </form>

            {showGoogleButton && (
              <div className="mt-5 border-t border-slate-200 pt-5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleGoogleSignIn()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  Continuar con Google
                </button>
              </div>
            )}
          </div>

          <aside className="space-y-6 lg:col-span-5">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <ShieldCheck className="h-4 w-4 text-slate-700" />
                <span>Qué incluye este acceso</span>
              </div>
              <h3 className="mt-2 text-base font-semibold text-slate-900">
                {activePortalDef.title}
              </h3>
              <ul className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                {activePortalDef.highlights.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-sm text-slate-700">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-slate-200 pt-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Control de acceso y privacidad
              </p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {activePortalDef.accessRule}
              </p>
            </div>

            <div className="border-t border-slate-200 pt-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Verificación oficial automática
              </p>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                Al digitar un número de cédula o RUC ecuatoriano, {appConfig.appName} valida su
                estructura y consulta los datos públicos del SRI para agilizar el registro y reducir
                errores de digitación.
              </p>
            </div>
          </aside>
        </section>
      </main>
    </div>
  );
}