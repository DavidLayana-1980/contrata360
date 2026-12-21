import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { ENTITY_AREAS } from '../types/processes.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';

interface EntityRolesPanelProps {
  data: WorkspaceBootstrap;
}

interface EntityMemberRow {
  membershipId: number;
  userId: number;
  fullName: string;
  email: string;
  sercopCertNumber: string | null;
  hasLocalPassword: boolean;
  areaCode: string;
  areaLabel: string;
  jobTitle: string;
  isOrgAdmin: boolean;
  isActive: boolean;
  createdAt: string;
}

interface EntityProcessOption {
  id: number;
  code: string;
  title: string;
  currentPhase: string;
  currentAreaCode: string;
  budgetUsd: number;
}

interface ProcessGrantRow {
  id: number;
  processId: number;
  processCode: string;
  processTitle: string;
  accessCode: string;
  areaCode: string;
  areaLabel: string;
  processRole: string;
  invitedEmail: string | null;
  redeemedByUserId: number | null;
  redeemedAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
}

interface EntityRolesPayload {
  organization: {
    id: number;
    name: string;
    ruc: string;
    entitySizeMode: string;
  };
  currentUserIsOrgAdmin: boolean;
  members: EntityMemberRow[];
  processes: EntityProcessOption[];
  grants: ProcessGrantRow[];
}

export function EntityRolesPanel({ data }: EntityRolesPanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;

  const [rolesData, setRolesData] = useState<EntityRolesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'members' | 'grants'>('members');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [memberCedula, setMemberCedula] = useState('');
  const [memberCedulaLoading, setMemberCedulaLoading] = useState(false);
  const [memberCedulaNote, setMemberCedulaNote] = useState<string | null>(null);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberArea, setMemberArea] = useState('REQUIRENTE');
  const [memberJobTitle, setMemberJobTitle] = useState('');
  const [memberSercopCert, setMemberSercopCert] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [memberIsAdmin, setMemberIsAdmin] = useState(false);
  const [savingMember, setSavingMember] = useState(false);

  const [grantProcessId, setGrantProcessId] = useState('');
  const [grantArea, setGrantArea] = useState('ADMINISTRADOR_CONTRATO');
  const [grantRole, setGrantRole] = useState('Administrador del Contrato');
  const [grantEmail, setGrantEmail] = useState('');
  const [grantDays, setGrantDays] = useState('15');
  const [savingGrant, setSavingGrant] = useState(false);

  const loadRoles = useCallback(async () => {
    if (!activeOrgId) {
      setLoading(false);
      setRolesData(null);
      return;
    }
    setLoading(true);
    setBannerError(null);
    try {
      const res = await authFetch(`/api/auth/entity-roles/${activeOrgId}`);
      const payload = (await res.json()) as EntityRolesPayload & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudo cargar la consola de roles.');
      }
      setRolesData(payload);
      if (!grantProcessId && payload.processes.length > 0) {
        setGrantProcessId(String(payload.processes[0].id));
      }
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error al consultar roles.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId, grantProcessId]);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const handleLookupMemberCedula = async (rawCedula: string) => {
    const clean = rawCedula.replace(/\D/g, '');
    if (clean.length !== 10) return;
    setMemberCedulaLoading(true);
    setMemberCedulaNote(null);
    try {
      const res = await fetch(`/api/auth/lookup-id/${clean}`);
      const payload = (await res.json()) as {
        legalName?: string | null;
        message?: string;
      };
      if (payload.legalName) {
        setMemberName(payload.legalName);
      }
      if (payload.message) {
        setMemberCedulaNote(payload.message);
      }
    } catch {
      // Permite ingreso manual si el servicio no responde
    } finally {
      setMemberCedulaLoading(false);
    }
  };

  useEffect(() => {
    if (memberCedula.length === 10) {
      void handleLookupMemberCedula(memberCedula);
    } else {
      setMemberCedulaNote(null);
    }
  }, [memberCedula]);

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId) return;
    setSavingMember(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await authFetch(`/api/auth/entity-roles/${activeOrgId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          fullName: memberName,
          email: memberEmail,
          areaCode: memberArea,
          jobTitle: memberJobTitle || undefined,
          sercopCertNumber: memberSercopCert || undefined,
          initialPassword: memberPassword.trim() ? memberPassword : undefined,
          isOrgAdmin: memberIsAdmin,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar el funcionario.');

      setBannerSuccess(
        memberPassword.trim()
          ? `Funcionario ${memberName} registrado con acceso habilitado.`
          : `Funcionario ${memberName} asignado al área. Podrá crear su contraseña al registrarse con su correo institucional.`,
      );
      setMemberCedula('');
      setMemberCedulaNote(null);
      setMemberName('');
      setMemberEmail('');
      setMemberJobTitle('');
      setMemberSercopCert('');
      setMemberPassword('');
      setMemberIsAdmin(false);
      await loadRoles();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error registrando funcionario.');
    } finally {
      setSavingMember(false);
    }
  };

  const handleUpdateMember = async (
    membershipId: number,
    patch: { areaCode?: string; isOrgAdmin?: boolean; isActive?: boolean },
  ) => {
    if (!activeOrgId) return;
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await authFetch(`/api/auth/entity-roles/${activeOrgId}/members/${membershipId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar el rol.');
      setBannerSuccess('Permisos del funcionario actualizados y registrados en la bitácora.');
      await loadRoles();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error actualizando permisos.');
    }
  };

  const handleCreateGrant = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !grantProcessId) return;
    setSavingGrant(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const res = await authFetch(`/api/auth/entity-roles/${activeOrgId}/process-grants`, {
        method: 'POST',
        body: JSON.stringify({
          processId: Number(grantProcessId),
          areaCode: grantArea,
          processRole: grantRole,
          invitedEmail: grantEmail.trim() || undefined,
          expiresInDays: Number(grantDays) || 15,
        }),
      });
      const payload = (await res.json()) as {
        grant?: { accessCode: string };
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo emitir el código.');

      setBannerSuccess(
        `Código de delegación emitido: ${payload.grant?.accessCode}. Compártelo con el funcionario asignado para que acceda a este expediente.`,
      );
      setGrantEmail('');
      await loadRoles();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error emitiendo código.');
    } finally {
      setSavingGrant(false);
    }
  };

  const handleRevokeGrant = async (grantId: number) => {
    if (!activeOrgId) return;
    setBannerError(null);
    try {
      const res = await authFetch(
        `/api/auth/entity-roles/${activeOrgId}/process-grants/${grantId}/revoke`,
        { method: 'PATCH' },
      );
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo revocar el código.');
      setBannerSuccess('Código de delegación revocado.');
      await loadRoles();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Error revocando código.');
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      setBannerSuccess(`Código disponible para copiar: ${code}`);
    }
  };

  if (data.activeContext.mode !== 'ENTITY_MULTIAREA' || !activeOrgId) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-bold text-slate-900">Consola Central de Roles</h1>
        <p className="mt-2 text-sm text-slate-600">
          Esta consola está disponible únicamente cuando operas en modalidad{' '}
          <strong className="font-semibold text-slate-900">Entidad Multi-Área</strong> con una
          entidad pública seleccionada.
        </p>
      </div>
    );
  }

  if (loading && !rolesData) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
        <div className="h-44 w-full animate-pulse rounded-lg bg-slate-200" />
      </div>
    );
  }

  const activeMembersCount = rolesData?.members.filter((m) => m.isActive).length ?? 0;
  const adminsCount = rolesData?.members.filter((m) => m.isActive && m.isOrgAdmin).length ?? 0;
  const activeGrantsCount =
    rolesData?.grants.filter((g) => g.isActive && !g.redeemedAt).length ?? 0;
  const redeemedGrantsCount = rolesData?.grants.filter((g) => Boolean(g.redeemedAt)).length ?? 0;

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-5">
        <p className="font-mono text-xs text-slate-500">
          ADMINISTRACIÓN INSTITUCIONAL · RUC {rolesData?.organization.ruc}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
          Consola Central de Roles y Delegación por Proceso
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Asigna funcionarios permanentes a las 13 áreas internas de{' '}
          <strong className="font-medium text-slate-900">{rolesData?.organization.name}</strong> o
          emite códigos acotados por expediente para delegaciones puntuales.
        </p>
      </div>

      <div className="grid gap-4 border-b border-slate-200 pb-5 sm:grid-cols-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Funcionarios activos</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {activeMembersCount}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Administradores centrales</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {adminsCount}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Códigos por proceso disponibles</p>
          <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {activeGrantsCount}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-slate-500">Delegaciones activas</p>
          <p className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
            {redeemedGrantsCount}
          </p>
        </div>
      </div>

      {bannerError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {bannerError}
        </div>
      )}
      {bannerSuccess && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {bannerSuccess}
        </div>
      )}

      <div className="flex gap-6 border-b border-slate-200 text-sm">
        <button
          type="button"
          onClick={() => setActiveTab('members')}
          className={`inline-flex items-center gap-2 pb-2.5 font-medium transition-colors ${
            activeTab === 'members'
              ? 'border-b-2 border-slate-900 text-slate-900'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <Users className="h-4 w-4" />
          Funcionarios y Roles ({rolesData?.members.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('grants')}
          className={`inline-flex items-center gap-2 pb-2.5 font-medium transition-colors ${
            activeTab === 'grants'
              ? 'border-b-2 border-slate-900 text-slate-900'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <KeyRound className="h-4 w-4" />
          Códigos de Delegación por Proceso ({rolesData?.grants.length ?? 0})
        </button>
      </div>

      {activeTab === 'members' && (
        <div className="space-y-6">
          {rolesData?.currentUserIsOrgAdmin && (
            <form
              onSubmit={(e) => void handleAddMember(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-slate-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Crear o asignar funcionario a un área interna
                </h2>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Cédula (opcional · autocompleta nombre)
                  </label>
                  <div className="mt-1 flex gap-1.5">
                    <input
                      type="text"
                      maxLength={10}
                      value={memberCedula}
                      onChange={(e) => setMemberCedula(e.target.value.replace(/\D/g, ''))}
                      placeholder="10 dígitos"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={memberCedula.length !== 10 || memberCedulaLoading}
                      onClick={() => void handleLookupMemberCedula(memberCedula)}
                      className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {memberCedulaLoading ? (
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
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder={
                      memberCedulaLoading ? 'Verificando identidad…' : 'Ej. Ing. Carlos Mendoza'
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Correo institucional
                  </label>
                  <input
                    type="email"
                    required
                    value={memberEmail}
                    onChange={(e) => setMemberEmail(e.target.value)}
                    placeholder="cmendoza@entidad.gob.ec"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {memberCedulaNote && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{memberCedulaNote}</span>
                </p>
              )}

              <div className="grid gap-4 md:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Área asignada (13 áreas públicas)
                  </label>
                  <select
                    value={memberArea}
                    onChange={(e) => setMemberArea(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {ENTITY_AREAS.map((area) => (
                      <option key={area.code} value={area.code}>
                        {area.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Cargo / Denominación
                  </label>
                  <input
                    type="text"
                    value={memberJobTitle}
                    onChange={(e) => setMemberJobTitle(e.target.value)}
                    placeholder="Ej. Analista de Presupuesto"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Certificación SERCOP
                  </label>
                  <input
                    type="text"
                    value={memberSercopCert}
                    onChange={(e) => setMemberSercopCert(e.target.value)}
                    placeholder="Opcional"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Contraseña inicial (mín. 8 car.)
                  </label>
                  <input
                    type="password"
                    minLength={8}
                    value={memberPassword}
                    onChange={(e) => setMemberPassword(e.target.value)}
                    placeholder="Opcional"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={memberIsAdmin}
                    onChange={(e) => setMemberIsAdmin(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Otorgar permisos de Administrador Central de la entidad
                </label>

                <button
                  type="submit"
                  disabled={savingMember}
                  className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  <UserCheck className="h-4 w-4" />
                  {savingMember ? 'Guardando…' : 'Registrar y asignar rol'}
                </button>
              </div>
            </form>
          )}

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-4 py-3">Funcionario</th>
                  <th className="px-4 py-3">Área interna</th>
                  <th className="px-4 py-3">Acceso</th>
                  <th className="px-4 py-3">Nivel</th>
                  <th className="px-4 py-3">Estado</th>
                  {rolesData?.currentUserIsOrgAdmin && <th className="px-4 py-3">Acciones</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rolesData?.members.map((m) => (
                  <tr key={m.membershipId} className="align-top">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{m.fullName || m.email}</p>
                      <p className="text-xs text-slate-500">{m.email}</p>
                      {m.jobTitle && <p className="mt-0.5 text-xs text-slate-600">{m.jobTitle}</p>}
                    </td>
                    <td className="px-4 py-3">
                      {rolesData.currentUserIsOrgAdmin ? (
                        <select
                          value={m.areaCode}
                          onChange={(e) =>
                            void handleUpdateMember(m.membershipId, { areaCode: e.target.value })
                          }
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          {ENTITY_AREAS.map((area) => (
                            <option key={area.code} value={area.code}>
                              {area.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs font-medium text-slate-800">{m.areaLabel}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {m.hasLocalPassword ? (
                        <span className="font-medium text-emerald-700">Habilitado</span>
                      ) : (
                        <span className="text-amber-700">Pendiente de activar</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {m.isOrgAdmin ? (
                        <span className="inline-flex items-center gap-1 font-medium text-slate-900">
                          <ShieldCheck className="h-3.5 w-3.5 text-slate-700" />
                          Admin Central
                        </span>
                      ) : (
                        <span className="text-slate-600">Operativo</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {m.isActive ? (
                        <span className="font-medium text-emerald-700">Activo</span>
                      ) : (
                        <span className="text-slate-400">Suspendido</span>
                      )}
                    </td>
                    {rolesData.currentUserIsOrgAdmin && (
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateMember(m.membershipId, {
                                isOrgAdmin: !m.isOrgAdmin,
                              })
                            }
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {m.isOrgAdmin ? 'Quitar Admin' : 'Hacer Admin'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateMember(m.membershipId, { isActive: !m.isActive })
                            }
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            {m.isActive ? 'Suspender' : 'Reactivar'}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'grants' && (
        <div className="space-y-6">
          {rolesData?.currentUserIsOrgAdmin && (
            <form
              onSubmit={(e) => void handleCreateGrant(e)}
              className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
            >
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-slate-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Emitir código de delegación para un expediente específico
                </h2>
              </div>
              <p className="text-xs text-slate-600">
                El funcionario que ingrese este código accederá únicamente a este expediente con el
                rol asignado, verificando automáticamente la Segregación de Funciones (NCI 401-01).
              </p>

              {rolesData.processes.length === 0 ? (
                <p className="text-sm text-amber-800">
                  Aún no existen expedientes abiertos en esta entidad. Abre primero un expediente en{' '}
                  <strong>Expedientes y SoD</strong> para emitir códigos de delegación.
                </p>
              ) : (
                <>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Expediente destino
                      </label>
                      <select
                        required
                        value={grantProcessId}
                        onChange={(e) => setGrantProcessId(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {rolesData.processes.map((proc) => (
                          <option key={proc.id} value={proc.id}>
                            {proc.code} — {proc.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Área / Carril de actuación
                      </label>
                      <select
                        value={grantArea}
                        onChange={(e) => setGrantArea(e.target.value)}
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

                  <div className="grid gap-4 md:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Rol dentro del expediente
                      </label>
                      <input
                        type="text"
                        required
                        value={grantRole}
                        onChange={(e) => setGrantRole(e.target.value)}
                        placeholder="Ej. Administrador del Contrato"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Restringir a correo (opcional)
                      </label>
                      <input
                        type="email"
                        value={grantEmail}
                        onChange={(e) => setGrantEmail(e.target.value)}
                        placeholder="delegado@entidad.gob.ec"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Vigencia del código (días)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={180}
                        value={grantDays}
                        onChange={(e) => setGrantDays(e.target.value)}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end border-t border-slate-100 pt-3">
                    <button
                      type="submit"
                      disabled={savingGrant}
                      className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                    >
                      <KeyRound className="h-4 w-4" />
                      {savingGrant ? 'Generando código…' : 'Generar código'}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <tr>
                  <th className="px-4 py-3">Código</th>
                  <th className="px-4 py-3">Expediente</th>
                  <th className="px-4 py-3">Área y rol</th>
                  <th className="px-4 py-3">Restringido a</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rolesData?.grants.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                      Aún no se han emitido códigos de delegación por proceso.
                    </td>
                  </tr>
                ) : (
                  rolesData?.grants.map((g) => {
                    const isExpired =
                      g.expiresAt !== null && new Date(g.expiresAt).getTime() < Date.now();
                    const statusText = g.redeemedAt
                      ? 'Canjeado'
                      : !g.isActive
                        ? 'Revocado'
                        : isExpired
                          ? 'Expirado'
                          : 'Disponible';

                    return (
                      <tr key={g.id} className="align-top">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                          {g.accessCode}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-mono text-xs text-slate-600">{g.processCode}</p>
                          <p className="text-xs font-medium text-slate-900">{g.processTitle}</p>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <p className="font-medium text-slate-900">{g.areaLabel}</p>
                          <p className="text-slate-600">{g.processRole}</p>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          {g.invitedEmail || 'Cualquier funcionario con el código'}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={
                              statusText === 'Disponible'
                                ? 'font-medium text-emerald-700'
                                : statusText === 'Canjeado'
                                  ? 'font-medium text-slate-900'
                                  : 'text-slate-400'
                            }
                          >
                            {statusText}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-2">
                            {statusText === 'Disponible' && (
                              <button
                                type="button"
                                onClick={() => void handleCopyCode(g.accessCode)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {copiedCode === g.accessCode ? (
                                  <>
                                    <Check className="h-3 w-3 text-emerald-700" />
                                    Copiado
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3" />
                                    Copiar
                                  </>
                                )}
                              </button>
                            )}
                            {rolesData.currentUserIsOrgAdmin &&
                              g.isActive &&
                              !g.redeemedAt && (
                                <button
                                  type="button"
                                  onClick={() => void handleRevokeGrant(g.id)}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                                >
                                  <Ban className="h-3 w-3" />
                                  Revocar
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}