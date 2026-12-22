import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import {
  MODE_LABELS,
  type OperatingMode,
  type WorkspaceBootstrap,
} from '../types/workspace.ts';

interface ModeAndOrgPanelProps {
  data: WorkspaceBootstrap;
  onChangeMode: (mode: OperatingMode) => void;
  onRefresh: (override?: { mode?: OperatingMode; orgId?: number | null }) => Promise<void>;
}

interface LookupStatus {
  validChecksum: boolean;
  foundInOfficialRegistry: boolean;
  message: string;
  taxpayerKindLabel?: string;
  provinceName?: string;
  status?: string | null;
}

export function ModeAndOrgPanel({ data, onChangeMode, onRefresh }: ModeAndOrgPanelProps) {
  const { mode, activeOrgId } = data.activeContext;

  const [fullName, setFullName] = useState(data.user.fullName);
  const [cedula, setCedula] = useState(data.user.cedula ?? '');
  const [sercopCertNumber, setSercopCertNumber] = useState(data.user.sercopCertNumber ?? '');
  const [sercopCertExpiresAt, setSercopCertExpiresAt] = useState(
    data.user.sercopCertExpiresAt ? data.user.sercopCertExpiresAt.slice(0, 10) : '',
  );
  const [savingProfile, setSavingProfile] = useState(false);

  const [orgType, setOrgType] = useState<'ENTITY' | 'SUPPLIER' | 'CONSULTANT'>(
    mode === 'ENTITY_MULTIAREA' && data.entityPortalEnabled
      ? 'ENTITY'
      : mode === 'CONSULTANT_MULTI_RUC'
        ? 'CONSULTANT'
        : 'SUPPLIER',
  );
  const [orgName, setOrgName] = useState('');
  const [orgRuc, setOrgRuc] = useState('');
  const [orgRucLoading, setOrgRucLoading] = useState(false);
  const [orgRucStatus, setOrgRucStatus] = useState<LookupStatus | null>(null);
  const [entitySizeMode, setEntitySizeMode] = useState<'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3'>(
    'STRICT_CORPORATE',
  );
  const [creatingOrg, setCreatingOrg] = useState(false);

  const [clientName, setClientName] = useState('');
  const [clientRuc, setClientRuc] = useState('');
  const [clientRucLoading, setClientRucLoading] = useState(false);
  const [clientRucStatus, setClientRucStatus] = useState<LookupStatus | null>(null);
  const [creatingClient, setCreatingClient] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [revalidatingSri, setRevalidatingSri] = useState(false);

  const consultantOrg = data.memberships.find((m) => m.type === 'CONSULTANT') ?? null;
  const activeEntity = data.memberships.find(
    (m) => m.organizationId === activeOrgId && m.type === 'ENTITY',
  );
  const activeOrgSummary =
    data.memberships.find((m) => m.organizationId === activeOrgId) ??
    (() => {
      const c = data.clientRucs.find((r) => r.supplierOrgId === activeOrgId);
      return c
        ? { organizationId: c.supplierOrgId, name: c.name, ruc: c.ruc, type: 'SUPPLIER' as const }
        : null;
    })();
  const sriProfile = data.activeOrgSriProfile ?? null;

  // Configuración multi-tenant institucional (Año 2 / Entidad Pública)
  const tc = data.tenantConfig;
  const [tenantDisplayName, setTenantDisplayName] = useState(
    tc?.brandingConfigJson.displayName ?? activeEntity?.name ?? '',
  );
  const [tenantShortCode, setTenantShortCode] = useState(
    tc?.brandingConfigJson.shortCode ?? activeEntity?.ruc.slice(-4) ?? '',
  );
  const [tenantPrimaryColor, setTenantPrimaryColor] = useState(
    tc?.brandingConfigJson.primaryColor ?? '#0f172a',
  );
  const [tenantDocHeader, setTenantDocHeader] = useState(
    tc?.brandingConfigJson.documentHeaderTitle ?? activeEntity?.name ?? '',
  );
  const [tenantDocFooter, setTenantDocFooter] = useState(
    tc?.brandingConfigJson.documentFooterText ?? '',
  );
  const [tenantEnforceSercopBlock, setTenantEnforceSercopBlock] = useState(
    tc?.sodPolicyOverridesJson.enforceSercopCertBlocking ?? false,
  );
  const [tenantVoiceThreshold, setTenantVoiceThreshold] = useState(
    String(tc?.sodPolicyOverridesJson.voiceNoVoteThresholdUsd ?? 500000),
  );
  const [tenantSlaRequirente, setTenantSlaRequirente] = useState(
    String(tc?.slaConfigOverridesJson?.['REQUIRENTE'] ?? 48),
  );
  const [tenantSlaCompras, setTenantSlaCompras] = useState(
    String(tc?.slaConfigOverridesJson?.['COMPRAS_PUBLICAS'] ?? 24),
  );
  const [tenantSlaJuridico, setTenantSlaJuridico] = useState(
    String(tc?.slaConfigOverridesJson?.['JURIDICO'] ?? 24),
  );
  const [tenantSlaFinanciero, setTenantSlaFinanciero] = useState(
    String(tc?.slaConfigOverridesJson?.['FINANCIERO_PRESUPUESTO'] ?? 24),
  );
  const [tenantNormativeSummary, setTenantNormativeSummary] = useState(
    tc?.internalNormativeSummary ?? '',
  );
  const [savingTenantCfg, setSavingTenantCfg] = useState(false);

  useEffect(() => {
    if (!tc) return;
    setTenantDisplayName(tc.brandingConfigJson.displayName);
    setTenantShortCode(tc.brandingConfigJson.shortCode);
    setTenantPrimaryColor(tc.brandingConfigJson.primaryColor);
    setTenantDocHeader(tc.brandingConfigJson.documentHeaderTitle);
    setTenantDocFooter(tc.brandingConfigJson.documentFooterText);
    setTenantEnforceSercopBlock(tc.sodPolicyOverridesJson.enforceSercopCertBlocking);
    setTenantVoiceThreshold(String(tc.sodPolicyOverridesJson.voiceNoVoteThresholdUsd));
    setTenantSlaRequirente(String(tc.slaConfigOverridesJson?.['REQUIRENTE'] ?? 48));
    setTenantSlaCompras(String(tc.slaConfigOverridesJson?.['COMPRAS_PUBLICAS'] ?? 24));
    setTenantSlaJuridico(String(tc.slaConfigOverridesJson?.['JURIDICO'] ?? 24));
    setTenantSlaFinanciero(String(tc.slaConfigOverridesJson?.['FINANCIERO_PRESUPUESTO'] ?? 24));
    setTenantNormativeSummary(tc.internalNormativeSummary ?? '');
  }, [tc]);

  const lookupRuc = async (ruc: string, target: 'ORG' | 'CLIENT') => {
    const clean = ruc.replace(/\D/g, '');
    if (clean.length !== 13) return;
    if (target === 'ORG') {
      setOrgRucLoading(true);
      setOrgRucStatus(null);
    } else {
      setClientRucLoading(true);
      setClientRucStatus(null);
    }
    try {
      const res = await fetch(`/api/auth/lookup-id/${clean}`);
      const payload = (await res.json()) as LookupStatus & { legalName?: string | null };
      if (target === 'ORG') {
        setOrgRucStatus(payload);
        if (payload.legalName) setOrgName(payload.legalName);
      } else {
        setClientRucStatus(payload);
        if (payload.legalName) setClientName(payload.legalName);
      }
    } catch {
      // Permite ingreso manual si el SRI no responde
    } finally {
      if (target === 'ORG') setOrgRucLoading(false);
      else setClientRucLoading(false);
    }
  };

  useEffect(() => {
    if (orgRuc.length === 13) {
      void lookupRuc(orgRuc, 'ORG');
    } else {
      setOrgRucStatus(null);
    }
  }, [orgRuc]);

  useEffect(() => {
    if (clientRuc.length === 13) {
      void lookupRuc(clientRuc, 'CLIENT');
    } else {
      setClientRucStatus(null);
    }
  }, [clientRuc]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/workspace/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: fullName.trim() || undefined,
          cedula: cedula.replace(/\D/g, '') || undefined,
          defaultMode: mode,
          sercopCertNumber: sercopCertNumber.trim() || null,
          sercopCertExpiresAt: sercopCertExpiresAt
            ? new Date(`${sercopCertExpiresAt}T23:59:59Z`).toISOString()
            : null,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo actualizar tu perfil.');
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Perfil, cédula y Certificación SERCOP guardados.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando perfil.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingOrg(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/workspace/organizations', {
        method: 'POST',
        body: JSON.stringify({
          type: orgType,
          name: orgName.trim(),
          ruc: orgRuc.trim(),
          entitySizeMode,
        }),
      });
      const payload = (await res.json()) as { organization?: { id: number }; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la organización.');

      setOrgName('');
      setOrgRuc('');
      setOrgRucStatus(null);
      const nextMode: OperatingMode =
        orgType === 'ENTITY'
          ? 'ENTITY_MULTIAREA'
          : orgType === 'CONSULTANT'
            ? 'CONSULTANT_MULTI_RUC'
            : 'SUPPLIER';
      await onRefresh({ mode: nextMode, orgId: payload.organization?.id ?? null });
      setFeedback({ type: 'ok', text: 'Organización registrada correctamente.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error creando organización.',
      });
    } finally {
      setCreatingOrg(false);
    }
  };

  const handleCreateClientRuc = async (e: FormEvent) => {
    e.preventDefault();
    if (!consultantOrg) return;
    setCreatingClient(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/workspace/organizations', {
        method: 'POST',
        body: JSON.stringify({
          type: 'SUPPLIER',
          name: clientName.trim(),
          ruc: clientRuc.trim(),
          parentConsultantOrgId: consultantOrg.organizationId,
        }),
      });
      const payload = (await res.json()) as { organization?: { id: number }; error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo vincular el RUC cliente.');

      setClientName('');
      setClientRuc('');
      setClientRucStatus(null);
      await onRefresh({
        mode: 'CONSULTANT_MULTI_RUC',
        orgId: payload.organization?.id ?? null,
      });
      setFeedback({ type: 'ok', text: 'RUC cliente registrado con bóveda independiente.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error registrando RUC cliente.',
      });
    } finally {
      setCreatingClient(false);
    }
  };

  const handleRevalidateSri = async () => {
    if (!activeOrgId) return;
    setRevalidatingSri(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/workspace/organizations/${activeOrgId}/sri-revalidate`, {
        method: 'POST',
      });
      const payload = (await res.json()) as {
        message?: string;
        error?: string;
        foundInOfficialRegistry?: boolean;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo revalidar la ficha del SRI.');
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: payload.message || 'Ficha oficial del SRI revalidada y blindada.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error revalidando RUC en el SRI.',
      });
    } finally {
      setRevalidatingSri(false);
    }
  };

  const handleToggleSodMode = async (newMode: 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3') => {
    if (!activeEntity) return;
    setFeedback(null);
    try {
      const res = await authFetch(
        `/api/workspace/organizations/${activeEntity.organizationId}/settings`,
        {
          method: 'PATCH',
          body: JSON.stringify({ entitySizeMode: newMode }),
        },
      );
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo cambiar el modo SoD.');
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Modo de segregación de funciones (SoD) actualizado.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error actualizando modo SoD.',
      });
    }
  };

  const handleSaveTenantConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeEntity) return;
    setSavingTenantCfg(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/workspace/tenant-config/${activeEntity.organizationId}`, {
        method: 'PUT',
        body: JSON.stringify({
          brandingConfigJson: {
            displayName: tenantDisplayName.trim() || activeEntity.name,
            shortCode: tenantShortCode.trim() || activeEntity.ruc.slice(-4),
            primaryColor: /^#[0-9a-fA-F]{6}$/.test(tenantPrimaryColor)
              ? tenantPrimaryColor
              : '#0f172a',
            accentColor: tc?.brandingConfigJson.accentColor ?? '#0284c7',
            logoUrl: tc?.brandingConfigJson.logoUrl ?? null,
            documentHeaderTitle: tenantDocHeader.trim() || activeEntity.name,
            documentFooterText: tenantDocFooter.trim(),
          },
          sodPolicyOverridesJson: {
            entitySizeMode: activeEntity.entitySizeMode,
            enforceSercopCertBlocking: tenantEnforceSercopBlock,
            voiceNoVoteThresholdUsd: Number(tenantVoiceThreshold) || 500000,
            allowDelegatedAuthoritySignoff:
              tc?.sodPolicyOverridesJson.allowDelegatedAuthoritySignoff ?? true,
          },
          slaConfigOverridesJson: {
            REQUIRENTE: Math.max(4, Number(tenantSlaRequirente) || 48),
            COMPRAS_PUBLICAS: Math.max(4, Number(tenantSlaCompras) || 24),
            JURIDICO: Math.max(4, Number(tenantSlaJuridico) || 24),
            FINANCIERO_PRESUPUESTO: Math.max(4, Number(tenantSlaFinanciero) || 24),
          },
          internalNormativeSummary: tenantNormativeSummary.trim(),
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar la configuración institucional.');
      await onRefresh();
      setFeedback({
        type: 'ok',
        text: 'Configuración institucional (SLAs, reglas SoD, membretes y normativa interna) guardada.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando configuración institucional.',
      });
    } finally {
      setSavingTenantCfg(false);
    }
  };

  const allModeDescriptions: Array<{ mode: OperatingMode; title: string; summary: string }> = [
    {
      mode: 'ENTITY_MULTIAREA',
      title: 'Entidad Contratante Multi-Área',
      summary: 'Empresas Públicas, GADs y ministerios con segregación SoD, GEN y auditoría CGE.',
    },
    {
      mode: 'INDIVIDUAL_SERVANT',
      title: 'Mi Puesto Individual (Funcionario)',
      summary: 'Opera tu rol puntual (Administrador, Requirente o Compras) o procesos delegados.',
    },
    {
      mode: 'SUPPLIER',
      title: 'Proveedor / Oferente del Estado',
      summary: 'Bóveda de habilitantes, cruce de CPCs RUP y análisis directo sobre Pliegos/TDR.',
    },
    {
      mode: 'CONSULTANT_MULTI_RUC',
      title: 'Consultor Multi-RUC',
      summary: 'Administra múltiples empresas proveedoras con aislamiento estricto entre cada RUC.',
    },
  ];
  const modeDescriptions = data.entityPortalEnabled
    ? allModeDescriptions
    : allModeDescriptions.filter((m) => m.mode !== 'ENTITY_MULTIAREA');

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
          Entorno de operación e identidad institucional
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Cambia de modalidad sin perder trazabilidad, configura tu Certificación SERCOP y administra
          tus organizaciones o RUCs independientes.
        </p>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <section>
        <h3 className="text-sm font-semibold text-slate-900">01. Selecciona cómo deseas operar</h3>
        <div
          className={`mt-3 grid gap-3 sm:grid-cols-2 ${
            data.entityPortalEnabled ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
          }`}
        >
          {modeDescriptions.map((item) => {
            const active = mode === item.mode;
            return (
              <button
                key={item.mode}
                type="button"
                onClick={() => onChangeMode(item.mode)}
                className={`rounded-lg border p-4 text-left transition-colors ${
                  active
                    ? 'border-ec-blue-900 bg-ec-blue-900 text-white'
                    : 'border-ec-border bg-white text-ec-ink hover:border-ec-blue-700/60'
                }`}
              >
                <p className="text-sm font-semibold">{item.title}</p>
                <p
                  className={`mt-1.5 text-xs leading-relaxed ${
                    active ? 'text-blue-100/90' : 'text-slate-600'
                  }`}
                >
                  {item.summary}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {activeOrgSummary && (
        <section className="rounded-lg border border-ec-blue-200 bg-white">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-ec-border bg-ec-blue-50/70 px-6 py-4">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-ec-blue-950">
                <Lock className="h-4 w-4 text-ec-blue-800" />
                <span>
                  Ficha Oficial SRI Verificada (Nivel 1 — Solo lectura) · {activeOrgSummary.name}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                RUC{' '}
                <span className="font-mono font-semibold text-ec-blue-900 tabular-nums">
                  {activeOrgSummary.ruc}
                </span>
                {' · '}
                {sriProfile?.sriVerifiedAt
                  ? `Última verificación oficial: ${new Date(sriProfile.sriVerifiedAt).toLocaleString('es-EC')}`
                  : 'Pendiente de sincronización directa con SRI'}
                {sriProfile?.rupStatus ? ` · RUP: ${sriProfile.rupStatus}` : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={revalidatingSri}
              onClick={() => void handleRevalidateSri()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-ec-blue-700 disabled:opacity-50"
            >
              {revalidatingSri ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {revalidatingSri ? 'Consultando SRI…' : 'Revalidar con SRI'}
            </button>
          </div>

          {sriProfile?.sriPhantomTaxpayer && (
            <div className="border-b border-ec-red-200 bg-ec-red-50 px-6 py-3 text-xs font-semibold text-ec-red-700">
              Alerta crítica SRI: el RUC figura marcado como contribuyente fantasma o inexistente. No
              presentes ofertas en el SOCE hasta regularizar tu situación tributaria.
            </div>
          )}

          {sriProfile?.sriStatus &&
            sriProfile.sriStatus.toUpperCase() !== 'ACTIVO' &&
            !sriProfile.sriPhantomTaxpayer && (
              <div className="border-b border-amber-200 bg-amber-50 px-6 py-3 text-xs font-medium text-amber-900">
                Estado tributario detectado en SRI: <strong>{sriProfile.sriStatus}</strong>. Para
                contratar con el Estado el RUC debe constar como ACTIVO.
              </div>
            )}

          <div className="grid gap-x-6 gap-y-4 p-6 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Razón social oficial (SRI)</p>
              <p className="mt-0.5 text-sm font-medium text-ec-ink">
                {sriProfile?.sriLegalName || activeOrgSummary.name}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Nombre comercial</p>
              <p className="mt-0.5 text-sm text-slate-800">
                {sriProfile?.sriCommercialName || 'No registrado en SRI'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Estado contribuyente SRI</p>
              <p
                className={`mt-0.5 text-sm font-semibold ${
                  sriProfile?.sriStatus?.toUpperCase() === 'ACTIVO'
                    ? 'text-emerald-700'
                    : sriProfile?.sriStatus
                      ? 'text-ec-red-700'
                      : 'text-slate-500'
                }`}
              >
                {sriProfile?.sriStatus || 'Sin verificar aún'}
              </p>
            </div>
            <div className="sm:col-span-2 lg:col-span-2">
              <p className="text-[11px] font-semibold text-slate-500">
                Actividad económica principal (CIIU / SRI)
              </p>
              <p className="mt-0.5 text-sm text-slate-800">
                {sriProfile?.sriMainActivity || 'Pulsa "Revalidar con SRI" para obtener la actividad económica.'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Provincia fiscal</p>
              <p className="mt-0.5 text-sm text-slate-800">
                {sriProfile?.sriProvinceName || '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Tipo de contribuyente</p>
              <p className="mt-0.5 text-sm text-slate-800">
                {sriProfile?.sriTaxpayerType || '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Régimen tributario</p>
              <p className="mt-0.5 text-sm text-slate-800">{sriProfile?.sriRegime || '—'}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">
                Obligado contabilidad / Retención / Especial
              </p>
              <p className="mt-0.5 font-mono text-xs text-slate-800">
                Contab.:{' '}
                {sriProfile?.sriAccountingRequired === null || sriProfile === null
                  ? '—'
                  : sriProfile.sriAccountingRequired
                    ? 'SÍ'
                    : 'NO'}{' '}
                · Ag. Ret.:{' '}
                {sriProfile?.sriRetentionAgent === null || sriProfile === null
                  ? '—'
                  : sriProfile.sriRetentionAgent
                    ? 'SÍ'
                    : 'NO'}{' '}
                · Esp.:{' '}
                {sriProfile?.sriSpecialTaxpayer === null || sriProfile === null
                  ? '—'
                  : sriProfile.sriSpecialTaxpayer
                    ? 'SÍ'
                    : 'NO'}
              </p>
            </div>
            <div className="sm:col-span-2">
              <p className="text-[11px] font-semibold text-slate-500">Dirección matriz fiscal</p>
              <p className="mt-0.5 text-sm text-slate-800">
                {sriProfile?.sriMainAddress || '—'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Representante legal (SRI)</p>
              <p className="mt-0.5 text-sm text-slate-800">
                {sriProfile?.sriLegalRepName
                  ? `${sriProfile.sriLegalRepName}${sriProfile.sriLegalRepId ? ` (${sriProfile.sriLegalRepId})` : ''}`
                  : '—'}
              </p>
            </div>
          </div>

          <div className="border-t border-ec-border bg-slate-50/70 px-6 py-2.5 text-[11px] text-slate-600">
            Blindaje Nivel 1 activo: estos 13 campos provienen directamente del registro oficial del
            SRI y están bloqueados contra edición manual para evitar inconsistencias en formularios
            de oferta, anexos y facturación.
          </div>
        </section>
      )}

      {activeEntity && mode === 'ENTITY_MULTIAREA' && data.entityPortalEnabled && (
        <section className="rounded-lg border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="h-4 w-4 text-slate-700" />
                <span>Gobierno de Segregación de Funciones (SoD) — {activeEntity.name}</span>
              </div>
              <p className="mt-1 text-xs text-slate-600">
                RUC <span className="font-mono tabular-nums">{activeEntity.ruc}</span> · Carril GEN:{' '}
                <span
                  className={
                    activeEntity.genEnabled ? 'font-medium text-emerald-700' : 'text-slate-500'
                  }
                >
                  {activeEntity.genEnabled
                    ? `Habilitado (${activeEntity.genAllowedCpcs.length} CPCs)`
                    : 'Bloqueado (solo Régimen Común)'}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => void handleToggleSodMode('STRICT_CORPORATE')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeEntity.entitySizeMode === 'STRICT_CORPORATE'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Modo Estricto (EP / GAD)
              </button>
              <button
                type="button"
                onClick={() => void handleToggleSodMode('SMALL_ENTITY_LT3')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeEntity.entitySizeMode === 'SMALL_ENTITY_LT3'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Entidad Pequeña (&lt; 3 servidores)
              </button>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            En Modo Estricto el sistema bloquea roles incompatibles dentro del mismo proceso (NCI
            401-01). En Entidad Pequeña permite la excepción legal registrando el justificativo
            motivado para Contraloría.
          </p>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <UserCheck className="h-4 w-4 text-slate-700" />
            <span>02. Perfil personal y Certificación SERCOP</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Requerida por la reforma de octubre 2025 para servidores que operan fases de contratación.
          </p>

          <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="profile-name" className="block text-xs font-medium text-slate-700">
                  Nombre completo
                </label>
                <input
                  id="profile-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ej. Ing. David Layana"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="profile-cedula" className="block text-xs font-medium text-slate-700">
                  Cédula de identidad (10 dígitos)
                </label>
                <input
                  id="profile-cedula"
                  type="text"
                  maxLength={10}
                  value={cedula}
                  onChange={(e) => setCedula(e.target.value.replace(/\D/g, ''))}
                  placeholder="1710034065"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="sercop-code" className="block text-xs font-medium text-slate-700">
                  N.° Certificación SERCOP
                </label>
                <input
                  id="sercop-code"
                  type="text"
                  value={sercopCertNumber}
                  onChange={(e) => setSercopCertNumber(e.target.value)}
                  placeholder="Ej. SERCOP-OP-2026-08421"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="sercop-exp" className="block text-xs font-medium text-slate-700">
                  Vigencia certificación
                </label>
                <input
                  id="sercop-exp"
                  type="date"
                  value={sercopCertExpiresAt}
                  onChange={(e) => setSercopCertExpiresAt(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="min-h-[42px] rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ec-blue-700 disabled:opacity-50"
            >
              {savingProfile ? 'Guardando…' : 'Guardar perfil y modalidad por defecto'}
            </button>
          </form>
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Building2 className="h-4 w-4 text-slate-700" />
            <span>03. Registrar Entidad, Proveedor o Consultora</span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Ingresa el RUC de 13 dígitos para verificar y autocompletar automáticamente la razón
            social desde el SRI.
          </p>

          <form onSubmit={(e) => void handleCreateOrg(e)} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="org-type" className="block text-xs font-medium text-slate-700">
                  Tipo de organización
                </label>
                <select
                  id="org-type"
                  value={orgType}
                  onChange={(e) =>
                    setOrgType(e.target.value as 'ENTITY' | 'SUPPLIER' | 'CONSULTANT')
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  {data.entityPortalEnabled && (
                    <option value="ENTITY">Entidad Contratante (EP / GAD / Estado)</option>
                  )}
                  <option value="SUPPLIER">Proveedor / Oferente</option>
                  <option value="CONSULTANT">Consultora Multi-RUC</option>
                </select>
              </div>

              <div>
                <label htmlFor="org-ruc" className="block text-xs font-medium text-slate-700">
                  RUC (13 dígitos)
                </label>
                <div className="mt-1 flex gap-1.5">
                  <input
                    id="org-ruc"
                    type="text"
                    required
                    maxLength={13}
                    pattern="\d{13}"
                    value={orgRuc}
                    onChange={(e) => setOrgRuc(e.target.value.replace(/\D/g, ''))}
                    placeholder="1760003410001"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={orgRuc.length !== 13 || orgRucLoading}
                    onClick={() => void lookupRuc(orgRuc, 'ORG')}
                    className="inline-flex shrink-0 items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {orgRucLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {orgRucStatus && (
              <div
                className={`flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
                  !orgRucStatus.validChecksum
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : orgRucStatus.foundInOfficialRegistry
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                {!orgRucStatus.validChecksum ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                )}
                <span>{orgRucStatus.message}</span>
              </div>
            )}

            <div>
              <label htmlFor="org-name" className="block text-xs font-medium text-slate-700">
                Razón social / Nombre institucional
              </label>
              <input
                id="org-name"
                type="text"
                required
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder={
                  orgRucLoading
                    ? 'Consultando en el SRI…'
                    : 'Se autocompleta al ingresar el RUC'
                }
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            {orgType === 'ENTITY' && (
              <div>
                <label htmlFor="org-sod" className="block text-xs font-medium text-slate-700">
                  Tamaño / Rigor SoD inicial
                </label>
                <select
                  id="org-sod"
                  value={entitySizeMode}
                  onChange={(e) =>
                    setEntitySizeMode(e.target.value as 'STRICT_CORPORATE' | 'SMALL_ENTITY_LT3')
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="STRICT_CORPORATE">Estricto (EP / GAD / Ministerio)</option>
                  <option value="SMALL_ENTITY_LT3">Entidad pequeña (&lt; 3 servidores)</option>
                </select>
              </div>
            )}

            <button
              type="submit"
              disabled={creatingOrg}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ec-blue-700 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {creatingOrg ? 'Registrando…' : 'Crear organización'}
            </button>
          </form>
        </section>
      </div>

      {mode === 'CONSULTANT_MULTI_RUC' && (
        <section className="rounded-lg border border-slate-200 bg-white p-6">
          <h3 className="text-sm font-semibold text-slate-900">
            04. Cartera de Empresas Proveedoras (Consultor Multi-RUC)
          </h3>
          <p className="mt-1 text-xs text-slate-600">
            Cada RUC cliente mantiene su propio Onboarding Documental, bóveda de habilitantes y
            análisis de pliegos sin cruce de información.
          </p>

          {!consultantOrg ? (
            <p className="mt-4 text-sm text-amber-800">
              Primero registra tu organización de tipo &ldquo;Consultora Multi-RUC&rdquo; en el
              formulario superior para vincular RUCs clientes.
            </p>
          ) : (
            <div className="mt-4 grid gap-6 lg:grid-cols-2">
              <form onSubmit={(e) => void handleCreateClientRuc(e)} className="space-y-3">
                <p className="text-xs font-medium text-slate-700">
                  Agregar nuevo RUC cliente a {consultantOrg.name}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      maxLength={13}
                      pattern="\d{13}"
                      value={clientRuc}
                      onChange={(e) => setClientRuc(e.target.value.replace(/\D/g, ''))}
                      placeholder="Ej. 0992458123001"
                      className="min-h-[42px] w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-ec-ink tabular-nums focus:border-ec-blue-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={clientRuc.length !== 13 || clientRucLoading}
                      onClick={() => void lookupRuc(clientRuc, 'CLIENT')}
                      className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-md border border-ec-border bg-ec-blue-50 px-2.5 text-ec-blue-900 hover:bg-ec-blue-100 disabled:opacity-50"
                    >
                      {clientRucLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder={
                      clientRucLoading
                        ? 'Consultando en el SRI…'
                        : 'Ej. SERVICIOS TÉCNICOS DEL PACÍFICO CÍA. LTDA.'
                    }
                    className="min-h-[42px] rounded-md border border-slate-300 px-3 py-2 text-sm text-ec-ink focus:border-ec-blue-700 focus:outline-none"
                  />
                </div>
                {clientRucStatus && (
                  <p
                    className={`text-xs font-medium ${
                      clientRucStatus.validChecksum ? 'text-emerald-800' : 'text-ec-red-700'
                    }`}
                  >
                    {clientRucStatus.message}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={creatingClient}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-ec-blue-700 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingClient ? 'Vinculando…' : 'Registrar RUC independiente'}
                </button>
              </form>

              <div>
                <p className="text-xs font-medium text-slate-700">
                  RUCs vinculados ({data.clientRucs.length})
                </p>
                {data.clientRucs.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">
                    Aún no has vinculado empresas clientes.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-slate-200 border-t border-b border-slate-200">
                    {data.clientRucs.map((c) => (
                      <li
                        key={c.linkId}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                      >
                        <div>
                          <span className="font-medium text-slate-900">{c.name}</span>
                          <p className="text-[11px] text-slate-500">
                            SRI: {c.sriStatus || 'Sin verificar'} · RUP:{' '}
                            {c.rupStatus || 'Pendiente PDF'}
                          </p>
                        </div>
                        <span className="font-mono text-xs text-slate-500 tabular-nums">
                          {c.ruc}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {activeEntity && mode === 'ENTITY_MULTIAREA' && data.entityPortalEnabled && (
        <section className="rounded-lg border border-slate-200 bg-white p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Settings2 className="h-4 w-4 text-slate-700" />
            <span>05. Configuración institucional parametrizable — {activeEntity.name}</span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Adapta tiempos de respuesta por área (SLAs), umbrales de segregación, membretes de
            documentos y resumen de normativa interna propios de tu GAD, Ministerio o Empresa Pública.
          </p>

          <form onSubmit={(e) => void handleSaveTenantConfig(e)} className="mt-5 space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Nombre institucional visible
                </label>
                <input
                  type="text"
                  value={tenantDisplayName}
                  onChange={(e) => setTenantDisplayName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Sigla o código corto
                </label>
                <input
                  type="text"
                  maxLength={24}
                  value={tenantShortCode}
                  onChange={(e) => setTenantShortCode(e.target.value.toUpperCase())}
                  placeholder="Ej. EPMAPS / GAD-UIO"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm uppercase text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Color institucional (membretes)
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="color"
                    value={tenantPrimaryColor}
                    onChange={(e) => setTenantPrimaryColor(e.target.value)}
                    className="h-9 w-12 cursor-pointer rounded border border-slate-300 bg-white p-0.5"
                  />
                  <input
                    type="text"
                    value={tenantPrimaryColor}
                    onChange={(e) => setTenantPrimaryColor(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Encabezado de documentos generados
                </label>
                <input
                  type="text"
                  value={tenantDocHeader}
                  onChange={(e) => setTenantDocHeader(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Pie de página documental
                </label>
                <input
                  type="text"
                  value={tenantDocFooter}
                  onChange={(e) => setTenantDocFooter(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  SLA Área Requirente (h)
                </label>
                <input
                  type="number"
                  min={4}
                  max={720}
                  value={tenantSlaRequirente}
                  onChange={(e) => setTenantSlaRequirente(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  SLA Compras Públicas (h)
                </label>
                <input
                  type="number"
                  min={4}
                  max={720}
                  value={tenantSlaCompras}
                  onChange={(e) => setTenantSlaCompras(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  SLA Jurídico (h)
                </label>
                <input
                  type="number"
                  min={4}
                  max={720}
                  value={tenantSlaJuridico}
                  onChange={(e) => setTenantSlaJuridico(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  SLA Financiero (h)
                </label>
                <input
                  type="number"
                  min={4}
                  max={720}
                  value={tenantSlaFinanciero}
                  onChange={(e) => setTenantSlaFinanciero(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Umbral Comisión Técnica con voz sin voto (USD)
                </label>
                <input
                  type="number"
                  min={100000}
                  max={5000000}
                  step={10000}
                  value={tenantVoiceThreshold}
                  onChange={(e) => setTenantVoiceThreshold(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm tabular-nums"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={tenantEnforceSercopBlock}
                    onChange={(e) => setTenantEnforceSercopBlock(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Bloquear asignaciones si la Certificación SERCOP está vencida
                </label>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Resumen de normativa interna / manual de compras vigente
              </label>
              <textarea
                rows={2}
                value={tenantNormativeSummary}
                onChange={(e) => setTenantNormativeSummary(e.target.value)}
                placeholder="Ej. Resolución Interna N.° 014-2026: flujos internos de validación presupuestaria y delegación de firma…"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingTenantCfg || !activeEntity.isOrgAdmin}
                className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {savingTenantCfg
                  ? 'Guardando configuración…'
                  : activeEntity.isOrgAdmin
                    ? 'Guardar configuración institucional'
                    : 'Solo Administrador Central puede editar'}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Organizaciones y membresías registradas
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Modalidad actual: {MODE_LABELS[mode]}
          </p>
        </div>

        {data.memberships.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-500">
            Aún no perteneces a ninguna organización. Si operas en modo{' '}
            <strong className="font-medium text-slate-800">Mi Puesto Individual</strong>, puedes
            trabajar directamente en Expedientes y Onboarding Documental sin registrar entidad.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Organización</th>
                  <th className="px-4 py-3">RUC</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Área asignada</th>
                  <th className="px-4 py-3">Rigor SoD / GEN</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.memberships.map((m) => (
                  <tr key={m.membershipId} className="hover:bg-slate-50">
                    <td className="px-6 py-3 font-medium text-slate-900">{m.name}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                      {m.ruc}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{m.type}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {m.areaCode} · {m.isOrgAdmin ? 'Admin' : 'Operador'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {m.type === 'ENTITY'
                        ? `${
                            m.entitySizeMode === 'STRICT_CORPORATE' ? 'Estricto' : '< 3 servidores'
                          } · GEN ${m.genEnabled ? 'Activo' : 'Inactivo'}`
                        : `SRI: ${m.sriStatus || 'Pendiente'} · RUP: ${m.rupStatus || 'Sin PDF'}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}