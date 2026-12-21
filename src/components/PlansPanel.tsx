import { useState } from 'react';
import { Check, CreditCard, Lock } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { PlanRecord, WorkspaceBootstrap } from '../types/workspace.ts';

interface PlansPanelProps {
  data: WorkspaceBootstrap;
  onRefresh: () => Promise<void>;
}

const AUDIENCE_LABELS: Record<PlanRecord['audience'], string> = {
  PUBLIC_SERVANT: 'Mi Puesto (Funcionario Individual)',
  ENTITY: 'Institucional Multi-Área (Entidad Pública)',
  SUPPLIER: 'Proveedor / Oferente',
  CONSULTANT_MULTI_RUC: 'Consultor Multi-RUC',
};

const FEATURE_LABELS: Record<string, string> = {
  'mod.admin_contrato': 'Módulo Administrador de Contrato',
  'mod.requirente': 'Módulo Área Requirente (TDR / Estudio de Mercado)',
  'mod.compras': 'Módulo Compras Públicas',
  'mod.cpc_asistente': 'Asistente CPC Nivel 9 + Radar Anti-Fraccionamiento',
  'mod.sod_multiarea': 'Motor de Segregación de Funciones (SoD Multi-Área)',
  'mod.gen_governance': 'Gobierno de Giro Específico de Negocio (GEN)',
  'mod.template_antivirus': 'Antivirus Normativo sobre Plantillas Propias (.docx)',
  'mod.doble_reloj': 'Motor Doble Reloj (Plazo Legal + SLA Interno)',
  'mod.normativa_literal': 'Referente Normativo Literal (LOSNCP / DE 193 / DE 461)',
  'mod.plantillas_base': 'Plantillas base actualizadas a 2025/2026',
  'mod.auditoria_cge': 'Exportación Expediente Auditoría CGE',
  'mod.supplier_vault': 'Bóveda de Habilitantes del Proveedor',
  'mod.supplier_bid_analyzer': 'Mesa de Análisis sobre Pliegos y TDR',
  'mod.multi_ruc_isolation': 'Aislamiento estricto Multi-RUC',
  'limit.max_processes': 'Límite de expedientes activos',
  'limit.max_users': 'Límite de usuarios por entidad',
  'limit.max_rucs': 'Límite de RUCs gestionados',
  'limit.monthly_bid_credits': 'Créditos mensuales de análisis de oferta',
};

export function PlansPanel({ data, onRefresh }: PlansPanelProps) {
  const [audienceFilter, setAudienceFilter] = useState<'ALL' | PlanRecord['audience']>('ALL');
  const [activatingCode, setActivatingCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activePlanCodes = new Set(data.activeSubscriptions.map((s) => s.planCode));
  const consultantOrg = data.memberships.find((m) => m.type === 'CONSULTANT') ?? null;
  const entityOrg =
    data.memberships.find(
      (m) => m.organizationId === data.activeContext.activeOrgId && m.type === 'ENTITY',
    ) ??
    data.memberships.find((m) => m.type === 'ENTITY') ??
    null;
  const supplierOrg =
    data.memberships.find(
      (m) => m.organizationId === data.activeContext.activeOrgId && m.type === 'SUPPLIER',
    ) ??
    data.memberships.find((m) => m.type === 'SUPPLIER') ??
    null;

  const filteredPlans =
    audienceFilter === 'ALL'
      ? data.plans
      : data.plans.filter((p) => p.audience === audienceFilter);

  const handleActivatePlan = async (plan: PlanRecord) => {
    setActivatingCode(plan.code);
    setFeedback(null);
    try {
      const ownerType = plan.audience === 'PUBLIC_SERVANT' ? 'USER' : 'ORGANIZATION';
      let organizationId: number | undefined;
      if (plan.audience === 'ENTITY') organizationId = entityOrg?.organizationId;
      if (plan.audience === 'SUPPLIER') organizationId = supplierOrg?.organizationId;
      if (plan.audience === 'CONSULTANT_MULTI_RUC') organizationId = consultantOrg?.organizationId;

      if (ownerType === 'ORGANIZATION' && !organizationId) {
        throw new Error(
          `Primero registra una organización de tipo ${AUDIENCE_LABELS[plan.audience]} en Entorno y Modalidad.`,
        );
      }

      const res = await authFetch('/api/workspace/subscriptions/activate', {
        method: 'POST',
        body: JSON.stringify({
          planCode: plan.code,
          ownerType,
          organizationId,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo activar el plan.');

      await onRefresh();
      setFeedback({
        type: 'ok',
        text: `Plan "${plan.name}" activado y permisos (entitlements) sincronizados en PostgreSQL.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error activando plan.',
      });
    } finally {
      setActivatingCode(null);
    }
  };

  const entitlementEntries = Object.entries(data.resolvedEntitlements);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Planes modulares y control de permisos
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Modelo Bottom-Up para funcionarios individuales (&ldquo;Mi Puesto&rdquo;), licencia
            institucional multi-área y cuentas de Proveedores o Consultores Multi-RUC.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              ['ALL', 'Todos'],
              ['PUBLIC_SERVANT', 'Mi Puesto'],
              ['ENTITY', 'Institucional'],
              ['SUPPLIER', 'Proveedor'],
              ['CONSULTANT_MULTI_RUC', 'Multi-RUC'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setAudienceFilter(val)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                audienceFilter === val
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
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

      {/* Catálogo de planes */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filteredPlans.map((plan) => {
          const isCurrent = activePlanCodes.has(plan.code);
          return (
            <div
              key={plan.id}
              className={`flex flex-col justify-between rounded-lg border bg-white p-6 ${
                isCurrent ? 'border-slate-900' : 'border-slate-200'
              }`}
            >
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {AUDIENCE_LABELS[plan.audience]} · {plan.billingCycle === 'ANNUAL' ? 'Anual' : 'Mensual'}
                </p>
                <h3 className="mt-1.5 text-base font-semibold text-slate-900">{plan.name}</h3>
                <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  USD {plan.priceUsd}
                  <span className="ml-1 font-sans text-xs font-normal text-slate-500">
                    /{plan.billingCycle === 'ANNUAL' ? 'año' : 'mes'}
                  </span>
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">{plan.description}</p>

                <ul className="mt-4 space-y-1.5 border-t border-slate-100 pt-4 text-xs text-slate-700">
                  {Object.entries(plan.entitlementsJson).map(([k, v]) => (
                    <li key={k} className="flex items-start justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{FEATURE_LABELS[k] || k}</span>
                      </span>
                      {typeof v === 'number' && (
                        <span className="font-mono font-medium text-slate-900 tabular-nums">
                          {v}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 pt-4">
                <button
                  type="button"
                  disabled={isCurrent || activatingCode === plan.code}
                  onClick={() => void handleActivatePlan(plan)}
                  className={`flex w-full items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors ${
                    isCurrent
                      ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50'
                  }`}
                >
                  <CreditCard className="h-4 w-4" />
                  {isCurrent
                    ? 'Plan activo'
                    : activatingCode === plan.code
                      ? 'Activando…'
                      : 'Activar este plan'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tabla de Entitlements resueltos */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Permisos efectivos resueltos en tu sesión (Entitlements)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Combinación en tiempo real de tus suscripciones personales y de la organización activa.
          </p>
        </div>

        {entitlementEntries.length === 0 ? (
          <div className="flex items-center gap-2 px-6 py-8 text-sm text-slate-500">
            <Lock className="h-4 w-4 text-slate-400" />
            <span>
              No tienes módulos activos todavía. Activa uno de los planes superiores para desbloquear
              capacidades operativas.
            </span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Capacidad / Cuota</th>
                  <th className="px-4 py-3">Clave técnica</th>
                  <th className="px-6 py-3 text-right">Estado / Límite</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {entitlementEntries.map(([key, val]) => (
                  <tr key={key} className="hover:bg-slate-50">
                    <td className="px-6 py-2.5 font-medium text-slate-900">
                      {FEATURE_LABELS[key] || key}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{key}</td>
                    <td className="px-6 py-2.5 text-right font-mono text-xs font-medium tabular-nums">
                      {typeof val === 'boolean' ? (
                        <span className={val ? 'text-emerald-700' : 'text-slate-400'}>
                          {val ? 'Habilitado' : 'Inactivo'}
                        </span>
                      ) : (
                        <span className="text-slate-900">{val}</span>
                      )}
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