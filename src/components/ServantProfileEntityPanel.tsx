import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import { INDIVIDUAL_ROLES, type ServantInstitutionProfile, type WorkspaceBootstrap } from '../types/workspace.ts';

interface ServantProfileEntityPanelProps {
  data: WorkspaceBootstrap;
  onRefresh: () => Promise<void>;
}

export function ServantProfileEntityPanel({ data, onRefresh }: ServantProfileEntityPanelProps) {
  const existingProfile: ServantInstitutionProfile = data.user.institutionProfile ?? {};

  const [fullName, setFullName] = useState(data.user.fullName || '');
  const [cedula, setCedula] = useState(data.user.cedula || '');
  const [jobTitle, setJobTitle] = useState(existingProfile.jobTitle || '');
  const [defaultRoleCode, setDefaultRoleCode] = useState(
    existingProfile.defaultRoleCode || data.activeContext.activeRoleScope || 'REQUIRENTE',
  );
  const [sercopCertNumber, setSercopCertNumber] = useState(data.user.sercopCertNumber || '');
  const [sercopCertExpiresAt, setSercopCertExpiresAt] = useState(
    data.user.sercopCertExpiresAt ? data.user.sercopCertExpiresAt.slice(0, 10) : '',
  );

  // Datos maestros institucionales (Fuente Única de Verdad)
  const [entityName, setEntityName] = useState(existingProfile.entityName || '');
  const [entityRuc, setEntityRuc] = useState(existingProfile.entityRuc || '');
  const [siglas, setSiglas] = useState(existingProfile.siglas || '');
  const [ubicacionCompleta, setUbicacionCompleta] = useState(existingProfile.ubicacionCompleta || '');
  const [maximaAutoridad, setMaximaAutoridad] = useState(existingProfile.maximaAutoridad || '');
  const [cargoMaximaAutoridad, setCargoMaximaAutoridad] = useState(
    existingProfile.cargoMaximaAutoridad || '',
  );
  const [correlativoPrefix, setCorrelativoPrefix] = useState(
    existingProfile.correlativoPrefix || 'ENT-DA-2026-',
  );
  const [headerTitle, setHeaderTitle] = useState(existingProfile.headerTitle || '');
  const [footerText, setFooterText] = useState(existingProfile.footerText || '');
  const [pieFiscalYear, setPieFiscalYear] = useState<number>(
    existingProfile.pieFiscalYear || new Date().getFullYear(),
  );
  const [pieAmountUsd, setPieAmountUsd] = useState<string>(
    existingProfile.pieAmountUsd ? String(existingProfile.pieAmountUsd) : '',
  );

  // Feriados locales cantonales / provinciales
  const [localHolidays, setLocalHolidays] = useState<string[]>(existingProfile.localHolidays ?? []);
  const [newHolidayDate, setNewHolidayDate] = useState('');

  // Variables propias de la entidad (Dominio 6)
  const [customVars, setCustomVars] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(existingProfile.customEntityVariables ?? {}).map(([key, value]) => ({
      key,
      value,
    })),
  );
  const [newVarKey, setNewVarKey] = useState('');
  const [newVarValue, setNewVarValue] = useState('');

  const [lopdpAccepted, setLopdpAccepted] = useState(Boolean(existingProfile.lopdpConsentAcceptedAt));

  const [saving, setSaving] = useState(false);
  const [lookingUpRuc, setLookingUpRuc] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleLookupEntityRuc = async () => {
    const clean = entityRuc.replace(/\D/g, '');
    if (clean.length !== 13) {
      setFeedback({ type: 'err', text: 'Ingresa un RUC institucional válido de 13 dígitos.' });
      return;
    }
    setLookingUpRuc(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/workspace/lookup-id?id=${encodeURIComponent(clean)}`);
      const json = (await res.json()) as {
        lookup?: { legalName?: string; mainAddress?: string; provinceName?: string };
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'No se pudo consultar el RUC.');
      if (json.lookup?.legalName && !entityName) {
        setEntityName(json.lookup.legalName);
      }
      if (json.lookup?.mainAddress && !ubicacionCompleta) {
        setUbicacionCompleta(json.lookup.mainAddress);
      }
      setFeedback({
        type: 'ok',
        text: json.lookup?.legalName
          ? `RUC verificado: ${json.lookup.legalName}`
          : 'Estructura de RUC validada correctamente.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error consultando el RUC.',
      });
    } finally {
      setLookingUpRuc(false);
    }
  };

  const handleAddHoliday = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newHolidayDate)) return;
    if (!localHolidays.includes(newHolidayDate)) {
      setLocalHolidays([...localHolidays, newHolidayDate].sort());
    }
    setNewHolidayDate('');
  };

  const handleAddCustomVar = () => {
    const cleanKey = newVarKey
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '_');
    if (!cleanKey) return;
    setCustomVars((prev) => [
      ...prev.filter((item) => item.key !== cleanKey),
      { key: cleanKey, value: newVarValue.trim() },
    ]);
    setNewVarKey('');
    setNewVarValue('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const customEntityVariables: Record<string, string> = {};
      for (const item of customVars) {
        if (item.key.trim()) {
          customEntityVariables[item.key.trim()] = item.value;
        }
      }

      const parsedPie = pieAmountUsd.trim() ? Number(pieAmountUsd) : undefined;
      const payload = {
        fullName: fullName.trim() || undefined,
        cedula: cedula.replace(/\D/g, ''),
        sercopCertNumber: sercopCertNumber.trim() || null,
        sercopCertExpiresAt: sercopCertExpiresAt
          ? new Date(`${sercopCertExpiresAt}T23:59:59.000Z`).toISOString()
          : null,
        institutionProfile: {
          entityName: entityName.trim(),
          entityRuc: entityRuc.replace(/\D/g, ''),
          siglas: siglas.trim().toUpperCase(),
          ubicacionCompleta: ubicacionCompleta.trim(),
          maximaAutoridad: maximaAutoridad.trim(),
          cargoMaximaAutoridad: cargoMaximaAutoridad.trim(),
          correlativoPrefix: correlativoPrefix.trim(),
          jobTitle: jobTitle.trim(),
          defaultRoleCode,
          headerTitle: headerTitle.trim(),
          footerText: footerText.trim(),
          pieFiscalYear: Number.isFinite(pieFiscalYear) ? pieFiscalYear : new Date().getFullYear(),
          ...(parsedPie && Number.isFinite(parsedPie) && parsedPie > 0
            ? { pieAmountUsd: parsedPie }
            : {}),
          localHolidays,
          customEntityVariables,
          lopdpConsentAcceptedAt: lopdpAccepted
            ? existingProfile.lopdpConsentAcceptedAt || new Date().toISOString()
            : null,
        },
      };

      const res = await authFetch('/api/workspace/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'No se pudo guardar tu perfil institucional.');
      }

      await onRefresh();
      setFeedback({
        type: 'ok',
        text: 'Perfil y datos maestros institucionales guardados. Se autocompletarán en tus expedientes y plantillas.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando la configuración.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Checklist de habilitación técnica opcional (sin bloqueos duros)
  const readinessChecks = [
    {
      label: 'Identificación del servidor (Nombre y Cédula)',
      done: Boolean(fullName.trim() && cedula.replace(/\D/g, '').length === 10),
    },
    {
      label: 'Certificación de Operador del SNCP (SERCOP) registrada y vigente',
      done: Boolean(
        sercopCertNumber.trim() &&
          (!sercopCertExpiresAt || new Date(sercopCertExpiresAt).getTime() >= Date.now()),
      ),
    },
    {
      label: 'Entidad Contratante, RUC y Máxima Autoridad registrados',
      done: Boolean(entityName.trim() && entityRuc.replace(/\D/g, '').length === 13 && maximaAutoridad.trim()),
    },
    {
      label: 'Presupuesto Inicial del Estado (PIE) vigente parametrizado para garantías y umbrales',
      done: Boolean(pieAmountUsd.trim() && Number(pieAmountUsd) > 0),
    },
  ];

  const completedChecks = readinessChecks.filter((c) => c.done).length;

  return (
    <div className="space-y-8">
      <section className="border-b border-ec-border pb-6">
        <p className="text-xs font-medium text-slate-500">Configuración · Fuente Única de Verdad</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ec-blue-950">
          Mi Perfil y Entidad
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Registra una sola vez tus datos de servidor público y la identidad de tu entidad contratante. Esta información autocompleta encabezados, pies de página, bloques de firmas y correlativos en todos tus documentos.
        </p>
      </section>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Checklist técnico orientativo (NO bloqueante) */}
      <section className="rounded-lg border border-ec-border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-ec-blue-800" />
            <h2 className="text-sm font-semibold text-ec-blue-950">
              Checklist de habilitación técnica (informativo, sin bloqueos)
            </h2>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
            {completedChecks}/{readinessChecks.length} completos
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Puedes crear expedientes y generar borradores en cualquier momento; completar estos campos evita advertencias preventivas al exportar documentos finales.
        </p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {readinessChecks.map((check) => (
            <li
              key={check.label}
              className="flex items-start gap-2 rounded-md border border-ec-border bg-slate-50/60 px-3 py-2 text-xs text-slate-700"
            >
              {check.done ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              )}
              <span>{check.label}</span>
            </li>
          ))}
        </ul>
      </section>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Bloque 1: Datos del Servidor Público */}
        <section className="rounded-lg border border-ec-border bg-white p-5">
          <div className="flex items-center gap-2 border-b border-ec-border pb-3">
            <UserCheck className="h-4 w-4 text-ec-blue-800" />
            <h2 className="text-sm font-semibold text-ec-blue-950">Datos del Servidor Público</h2>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Nombre completo</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Ing. María Fernanda Paredes"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Cédula (10 dígitos)</label>
              <input
                type="text"
                maxLength={10}
                value={cedula}
                onChange={(e) => setCedula(e.target.value.replace(/\D/g, ''))}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="1712345678"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Cargo institucional</label>
              <input
                type="text"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Analista de Compras Públicas 3"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Rol habitual por defecto (cambia libremente en cada expediente)
              </label>
              <select
                value={defaultRoleCode}
                onChange={(e) => setDefaultRoleCode(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border bg-white px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
              >
                {INDIVIDUAL_ROLES.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                N.° Certificación de Operador del SNCP (SERCOP)
              </label>
              <input
                type="text"
                value={sercopCertNumber}
                onChange={(e) => setSercopCertNumber(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="SERCOP-OP-2026-004812"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Fecha de caducidad de Certificación SERCOP
              </label>
              <input
                type="date"
                value={sercopCertExpiresAt}
                onChange={(e) => setSercopCertExpiresAt(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* Bloque 2: Entidad Contratante y Nomenclatura */}
        <section className="rounded-lg border border-ec-border bg-white p-5">
          <div className="flex items-center gap-2 border-b border-ec-border pb-3">
            <Building2 className="h-4 w-4 text-ec-blue-800" />
            <h2 className="text-sm font-semibold text-ec-blue-950">
              Identidad de la Entidad Contratante (Variables {'{{entidad.*}}'})
            </h2>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">RUC institucional (13 dígitos)</label>
              <div className="mt-1 flex gap-2">
                <input
                  type="text"
                  maxLength={13}
                  value={entityRuc}
                  onChange={(e) => setEntityRuc(e.target.value.replace(/\D/g, ''))}
                  className="min-h-[40px] flex-1 rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                  placeholder="1760001550001"
                />
                <button
                  type="button"
                  onClick={() => void handleLookupEntityRuc()}
                  disabled={lookingUpRuc}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-ec-border bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>{lookingUpRuc ? 'Consultando...' : 'Verificar RUC'}</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Razón social de la entidad</label>
              <input
                type="text"
                value={entityName}
                onChange={(e) => setEntityName(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Gobierno Autónomo Descentralizado Municipal de..."
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Siglas oficiales</label>
              <input
                type="text"
                value={siglas}
                onChange={(e) => setSiglas(e.target.value.toUpperCase())}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="GADM-DA"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Prefijo de correlativo documental (ej. ENT-DA-2026-)
              </label>
              <input
                type="text"
                value={correlativoPrefix}
                onChange={(e) => setCorrelativoPrefix(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="ENT-DA-2026-"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Ubicación completa (Provincia, Cantón, Parroquia y Dirección)
              </label>
              <input
                type="text"
                value={ubicacionCompleta}
                onChange={(e) => setUbicacionCompleta(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Pichincha, Quito, Iñaquito — Av. Amazonas N34-120"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Máxima Autoridad (o Delegado)
              </label>
              <input
                type="text"
                value={maximaAutoridad}
                onChange={(e) => setMaximaAutoridad(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Abg. Carlos Eduardo Mendoza"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Cargo de la Máxima Autoridad / Delegación
              </label>
              <input
                type="text"
                value={cargoMaximaAutoridad}
                onChange={(e) => setCargoMaximaAutoridad(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Director Administrativo — Delegado Resolución N.° 014-2026"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Encabezado documental (membrete)
              </label>
              <input
                type="text"
                value={headerTitle}
                onChange={(e) => setHeaderTitle(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Dirección Administrativa · Unidad de Compras Públicas"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Pie de página documental
              </label>
              <input
                type="text"
                value={footerText}
                onChange={(e) => setFooterText(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Teléfono (02) 399-0000 · www.entidad.gob.ec"
              />
            </div>
          </div>
        </section>

        {/* Bloque 3: Parámetros Verificables (PIE y Feriados Locales) */}
        <section className="rounded-lg border border-ec-border bg-white p-5">
          <div className="flex items-center gap-2 border-b border-ec-border pb-3">
            <Calendar className="h-4 w-4 text-ec-blue-800" />
            <h2 className="text-sm font-semibold text-ec-blue-950">
              Parámetros Fiscales (PIE) y Feriados Locales para Calculadoras
            </h2>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Presupuesto Inicial del Estado (PIE vigente en USD)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={pieAmountUsd}
                onChange={(e) => setPieAmountUsd(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
                placeholder="Ej. 35536000000"
              />
              <p className="mt-1 text-xs text-slate-500">
                Se usa como base parametrizada y auditable en el cálculo de garantías (Art. 74 LOSNCP) y coeficientes sin valores ocultos.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Año fiscal del PIE</label>
              <input
                type="number"
                min={2020}
                max={2040}
                value={pieFiscalYear}
                onChange={(e) => setPieFiscalYear(Number(e.target.value))}
                className="mt-1 min-h-[40px] w-full rounded-md border border-ec-border px-3 font-mono text-sm focus:border-ec-blue-700 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-5 border-t border-ec-border pt-4">
            <label className="block text-xs font-medium text-slate-700">
              Feriados cantonales / provinciales locales (se suman automáticamente a los feriados nacionales de Ecuador)
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={newHolidayDate}
                onChange={(e) => setNewHolidayDate(e.target.value)}
                className="min-h-[38px] rounded-md border border-ec-border px-3 text-sm"
              />
              <button
                type="button"
                onClick={handleAddHoliday}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-ec-border bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Agregar feriado local</span>
              </button>
            </div>

            {localHolidays.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2 text-xs">
                {localHolidays.map((date) => (
                  <li
                    key={date}
                    className="inline-flex items-center gap-1.5 rounded border border-ec-border bg-slate-50 px-2.5 py-1 font-mono text-slate-700"
                  >
                    <span>{date}</span>
                    <button
                      type="button"
                      onClick={() => setLocalHolidays(localHolidays.filter((d) => d !== date))}
                      aria-label={`Eliminar feriado ${date}`}
                      className="text-slate-400 hover:text-red-700"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Bloque 4: Variables Propias de la Entidad (Dominio 6) y LOPDP */}
        <section className="rounded-lg border border-ec-border bg-white p-5">
          <h2 className="text-sm font-semibold text-ec-blue-950">
            Campos propios de la entidad (Dominio 6 para plantillas)
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Define variables adicionales específicas de tu institución (por ejemplo, código de unidad, dirección financiera o resolución de delegación interna).
          </p>

          <div className="mt-3 flex flex-wrap gap-2">
            <input
              type="text"
              value={newVarKey}
              onChange={(e) => setNewVarKey(e.target.value)}
              placeholder="nombre_variable (ej. unidad_financiera)"
              className="min-h-[38px] flex-1 rounded-md border border-ec-border px-3 font-mono text-xs"
            />
            <input
              type="text"
              value={newVarValue}
              onChange={(e) => setNewVarValue(e.target.value)}
              placeholder="Valor por defecto"
              className="min-h-[38px] flex-1 rounded-md border border-ec-border px-3 text-xs"
            />
            <button
              type="button"
              onClick={handleAddCustomVar}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-md border border-ec-border bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Añadir</span>
            </button>
          </div>

          {customVars.length > 0 && (
            <ul className="mt-3 divide-y divide-ec-border rounded-md border border-ec-border">
              {customVars.map((item) => (
                <li
                  key={item.key}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-ec-blue-900">
                      {`{{entidad_custom.${item.key}}}`}
                    </span>
                    <span className="mx-2 text-slate-300">/</span>
                    <span className="text-slate-700">{item.value || '(vacío)'}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCustomVars(customVars.filter((v) => v.key !== item.key))}
                    className="text-slate-400 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-5 border-t border-ec-border pt-4">
            <label className="flex items-start gap-2.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={lopdpAccepted}
                onChange={(e) => setLopdpAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-ec-blue-900"
              />
              <span>
                <strong>Protección de Datos Personales (LOPDP Ecuador):</strong> Autorizo la sincronización controlada de mis expedientes institucionales cuando mi entidad solicite consolidación formal con trazabilidad verificable.
              </span>
            </label>
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-ec-blue-900 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-ec-blue-800 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Guardando...' : 'Guardar Perfil y Entidad'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}