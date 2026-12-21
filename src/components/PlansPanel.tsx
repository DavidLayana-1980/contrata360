import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  Check,
  Coins,
  CreditCard,
  FileSpreadsheet,
  Lock,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Webhook,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { PlanRecord, WorkspaceBootstrap } from '../types/workspace.ts';
import {
  B2G_STATUS_LABELS,
  CONTINUITY_STATUS_LABELS,
  CREDIT_TX_LABELS,
  type BillingOverviewResponse,
} from '../types/billing.ts';

interface PlansPanelProps {
  data: WorkspaceBootstrap;
  onRefresh: () => Promise<void>;
}

type BillingTab = 'PLANS' | 'CREDITS' | 'CONTINUITY' | 'DUAL_BILLING';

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
  'mod.template_antivirus': 'Verificación Normativa sobre Plantillas Propias (.docx)',
  'mod.doble_reloj': 'Control Doble Reloj (Plazo Legal + SLA Interno)',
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

function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-EC', { year: 'numeric', month: 'short', day: '2-digit' });
}

function formatUsd(val: number): string {
  return `USD ${val.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PlansPanel({ data, onRefresh }: PlansPanelProps) {
  const [activeTab, setActiveTab] = useState<BillingTab>('PLANS');
  const [audienceFilter, setAudienceFilter] = useState<'ALL' | PlanRecord['audience']>('ALL');
  const [activatingCode, setActivatingCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [overview, setOverview] = useState<BillingOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

  // Estados de recarga de créditos
  const [selectedSubForTopup, setSelectedSubForTopup] = useState<number | ''>('');
  const [topupLoadingPack, setTopupLoadingPack] = useState<number | null>(null);

  // Estados de continuidad comercial
  const [reconciling, setReconciling] = useState(false);
  const [resumingPortable, setResumingPortable] = useState(false);

  // Estados de B2G (Proforma -> OC -> SRI)
  const [proformaSeats, setProformaSeats] = useState<number>(25);
  const [proformaFiscalYear, setProformaFiscalYear] = useState<number>(new Date().getFullYear());
  const [proformaNotes, setProformaNotes] = useState('');
  const [issuingProforma, setIssuingProforma] = useState(false);

  const [ocOrderId, setOcOrderId] = useState<number | null>(null);
  const [ocNumber, setOcNumber] = useState('');
  const [budgetCertNumber, setBudgetCertNumber] = useState('');
  const [soceCode, setSoceCode] = useState('');
  const [submittingOc, setSubmittingOc] = useState(false);

  const [sriOrderId, setSriOrderId] = useState<number | null>(null);
  const [bceCurRef, setBceCurRef] = useState('');
  const [markAsPaid, setMarkAsPaid] = useState(false);
  const [submittingSri, setSubmittingSri] = useState(false);

  // Estados de simulador B2C firmado HMAC-SHA256
  const [whProvider, setWhProvider] = useState<'PAYPHONE' | 'KUSHKI' | 'STRIPE' | 'PLACETOPAY'>(
    'PAYPHONE',
  );
  const [whEventType, setWhEventType] = useState<
    | 'payment.succeeded'
    | 'subscription.renewed'
    | 'credits.topup.succeeded'
    | 'payment.failed'
    | 'subscription.cancelled'
  >('credits.topup.succeeded');
  const [whSubId, setWhSubId] = useState<number | ''>('');
  const [whCredits, setWhCredits] = useState<number>(25);
  const [simulatingWh, setSimulatingWh] = useState(false);

  const activeOrgId = data.activeContext.activeOrgId;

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

  const fetchBillingOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const res = await authFetch(`/api/billing/overview${qs}`);
      if (!res.ok) return;
      const payload = (await res.json()) as BillingOverviewResponse;
      setOverview(payload);

      const activeSubs = payload.subscriptions.filter(
        (s) => s.status === 'ACTIVE' || s.status === 'TRIAL',
      );
      if (activeSubs.length > 0) {
        setSelectedSubForTopup((prev) =>
          prev && activeSubs.some((s) => s.id === prev) ? prev : activeSubs[0].id,
        );
        setWhSubId((prev) =>
          prev && payload.subscriptions.some((s) => s.id === prev) ? prev : activeSubs[0].id,
        );
      } else if (payload.subscriptions.length > 0) {
        setWhSubId((prev) =>
          prev && payload.subscriptions.some((s) => s.id === prev)
            ? prev
            : payload.subscriptions[0].id,
        );
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [activeOrgId]);

  useEffect(() => {
    void fetchBillingOverview();
  }, [fetchBillingOverview]);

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
      const payload = (await res.json()) as {
        error?: string;
        continuity?: { pausedPersonalCount: number; totalCreditOffsetUsd: number } | null;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo activar el plan.');

      await Promise.all([onRefresh(), fetchBillingOverview()]);
      const continuityMsg =
        payload.continuity && payload.continuity.pausedPersonalCount > 0
          ? ` Cero Doble Cobro aplicado a ${payload.continuity.pausedPersonalCount} funcionario(s) (crédito prorrateado ${formatUsd(payload.continuity.totalCreditOffsetUsd)}).`
          : '';
      setFeedback({
        type: 'ok',
        text: `Plan "${plan.name}" activado correctamente.${continuityMsg}`,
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

  const handleTopupCredits = async (packCredits: 10 | 25 | 50 | 100) => {
    if (!selectedSubForTopup) {
      setFeedback({
        type: 'err',
        text: 'Activa primero una suscripción para recargar créditos en tu ledger.',
      });
      return;
    }
    setTopupLoadingPack(packCredits);
    setFeedback(null);
    try {
      const res = await authFetch('/api/billing/credits/topup', {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId: selectedSubForTopup,
          packCredits,
        }),
      });
      const payload = (await res.json()) as { error?: string; balanceAfter?: number };
      if (!res.ok) throw new Error(payload.error || 'No se pudo recargar el paquete de créditos.');
      await Promise.all([onRefresh(), fetchBillingOverview()]);
      setFeedback({
        type: 'ok',
        text: `Se acreditaron +${packCredits} créditos en el ledger atómico. Saldo actual: ${payload.balanceAfter ?? 0}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error recargando créditos.',
      });
    } finally {
      setTopupLoadingPack(null);
    }
  };

  const handleReconcileContinuity = async () => {
    const targetOrgId = entityOrg?.organizationId;
    if (!targetOrgId) return;
    setReconciling(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/billing/continuity/reconcile', {
        method: 'POST',
        body: JSON.stringify({ organizationId: targetOrgId }),
      });
      const payload = (await res.json()) as {
        error?: string;
        pausedPersonalCount?: number;
        totalCreditOffsetUsd?: number;
        expansionFloorSeats?: number;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo conciliar la continuidad.');
      await Promise.all([onRefresh(), fetchBillingOverview()]);
      setFeedback({
        type: 'ok',
        text:
          (payload.pausedPersonalCount ?? 0) > 0
            ? `Cero Doble Cobro aplicado a ${payload.pausedPersonalCount} plan(es) personales (crédito prorrateado ${formatUsd(payload.totalCreditOffsetUsd ?? 0)}). Piso de expansión: ${payload.expansionFloorSeats} puestos.`
            : `Conciliación completada sin planes personales duplicados pendientes. Piso de expansión institucional protegido en ${payload.expansionFloorSeats ?? 5} puestos.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error conciliando continuidad.',
      });
    } finally {
      setReconciling(false);
    }
  };

  const handleResumePortable = async () => {
    setResumingPortable(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/billing/continuity/portability/resume', {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Reanudación manual de Personal Pro Portable con conservación de días pagados',
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        restoredCount?: number;
        restoredDaysTotal?: number;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo reanudar el plan personal.');
      await Promise.all([onRefresh(), fetchBillingOverview()]);
      setFeedback({
        type: 'ok',
        text: `Personal Pro Portable reanudado (${payload.restoredDaysTotal ?? 0} días preservados acreditados a tu período activo).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error reanudando plan personal.',
      });
    } finally {
      setResumingPortable(false);
    }
  };

  const handleIssueProforma = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetOrgId = entityOrg?.organizationId;
    if (!targetOrgId) return;
    setIssuingProforma(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/billing/b2g/proformas', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: targetOrgId,
          planCode: 'INSTITUCIONAL_MULTIAREA',
          seatCount: proformaSeats,
          fiscalYear: proformaFiscalYear,
          notes: proformaNotes.trim() || undefined,
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        order?: { proformaNumber: string; totalUsd: string };
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo emitir la proforma B2G.');
      setProformaNotes('');
      await fetchBillingOverview();
      setFeedback({
        type: 'ok',
        text: `Proforma institucional ${payload.order?.proformaNumber ?? ''} emitida con IVA 15% y huella SHA-256.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error emitiendo proforma B2G.',
      });
    } finally {
      setIssuingProforma(false);
    }
  };

  const handleSubmitOc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ocOrderId || !entityOrg?.organizationId) return;
    setSubmittingOc(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/billing/b2g/orders/${ocOrderId}/purchase-order`, {
        method: 'PATCH',
        body: JSON.stringify({
          organizationId: entityOrg.organizationId,
          purchaseOrderNumber: ocNumber.trim(),
          budgetCertNumber: budgetCertNumber.trim(),
          soceProcessCode: soceCode.trim() || null,
        }),
      });
      const payload = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la Orden de Compra.');
      setOcOrderId(null);
      setOcNumber('');
      setBudgetCertNumber('');
      setSoceCode('');
      await Promise.all([onRefresh(), fetchBillingOverview()]);
      setFeedback({
        type: 'ok',
        text: 'Orden de Compra y Certificación Presupuestaria registradas. Licencia institucional activada y Cero Doble Cobro conciliado.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error registrando Orden de Compra.',
      });
    } finally {
      setSubmittingOc(false);
    }
  };

  const handleSubmitSriInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sriOrderId || !entityOrg?.organizationId) return;
    setSubmittingSri(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/billing/b2g/orders/${sriOrderId}/sri-invoice`, {
        method: 'PATCH',
        body: JSON.stringify({
          organizationId: entityOrg.organizationId,
          bceCurReference: bceCurRef.trim() || null,
          markAsPaid,
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        order?: { sriInvoiceSequential?: string; sriAccessKey49?: string; status?: string };
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo registrar la factura SRI.');
      setSriOrderId(null);
      setBceCurRef('');
      setMarkAsPaid(false);
      await fetchBillingOverview();
      setFeedback({
        type: 'ok',
        text: `Factura Electrónica SRI ${payload.order?.sriInvoiceSequential ?? ''} registrada (Clave de Acceso 49 dígitos Módulo 11 verificada).`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error emitiendo factura electrónica SRI.',
      });
    } finally {
      setSubmittingSri(false);
    }
  };

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whSubId) {
      setFeedback({
        type: 'err',
        text: 'Activa una suscripción primero para ejecutar un evento webhook B2C firmado.',
      });
      return;
    }
    setSimulatingWh(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/billing/webhooks/simulate', {
        method: 'POST',
        body: JSON.stringify({
          provider: whProvider,
          eventType: whEventType,
          subscriptionId: whSubId,
          amountUsd: whEventType === 'credits.topup.succeeded' ? 19 : 29,
          creditsToGrant: whEventType === 'credits.topup.succeeded' ? whCredits : undefined,
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        eventId?: string;
        status?: string;
        balanceAfter?: number;
        portableRestoredCount?: number;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo procesar el evento webhook.');
      await Promise.all([onRefresh(), fetchBillingOverview()]);
      const portableNote =
        (payload.portableRestoredCount ?? 0) > 0
          ? ` Se reanudaron ${payload.portableRestoredCount} plan(es) Personal Pro Portable.`
          : '';
      setFeedback({
        type: 'ok',
        text: `Webhook ${whProvider} (${payload.eventId ?? ''}) verificado con HMAC-SHA256 y aplicado (${payload.status ?? 'PROCESSED'}).${portableNote}`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error simulando webhook B2C.',
      });
    } finally {
      setSimulatingWh(false);
    }
  };

  const entitlementEntries = Object.entries(data.resolvedEntitlements);
  const activeSubscriptionsList =
    overview?.subscriptions.filter((s) => s.status === 'ACTIVE' || s.status === 'TRIAL') ?? [];
  const hasPausedPersonalPlan =
    overview?.continuity.personalStates.some((c) => c.status === 'PAUSED_COVERED_BY_ENTITY') ??
    false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Planes, Créditos y Facturación Dual
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Control de permisos por servidor, ledger atómico de créditos, continuidad comercial sin
            doble cobro y facturación B2C / B2G Ecuador (IVA 15% y SRI).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void Promise.all([onRefresh(), fetchBillingOverview()])}
          disabled={loadingOverview}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingOverview ? 'animate-spin' : ''}`} />
          Actualizar saldos
        </button>
      </div>

      {/* Navegación interna del Bloque 9 */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        {(
          [
            { id: 'PLANS', label: 'Planes y Permisos', icon: CreditCard },
            { id: 'CREDITS', label: 'Ledger de Créditos', icon: Coins },
            { id: 'CONTINUITY', label: 'Continuidad Comercial', icon: ShieldCheck },
            { id: 'DUAL_BILLING', label: 'Facturación Dual B2C / B2G', icon: ReceiptText },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setFeedback(null);
              }}
              className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                selected
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {tab.label}
            </button>
          );
        })}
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

      {/* ================================================================= */}
      {/* TAB 1: PLANES Y PERMISOS                                          */}
      {/* ================================================================= */}
      {activeTab === 'PLANS' && (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs text-slate-500">
              Filtra planes por modalidad. Al activar un plan Institucional en una Entidad Pública,
              se aplica automáticamente Cero Doble Cobro a los funcionarios con plan personal.
            </p>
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
                      ? 'bg-white text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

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
                      {AUDIENCE_LABELS[plan.audience]} ·{' '}
                      {plan.billingCycle === 'ANNUAL' ? 'Anual' : 'Mensual'}
                    </p>
                    <h3 className="mt-1.5 text-base font-semibold text-slate-900">{plan.name}</h3>
                    <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                      USD {plan.priceUsd}
                      <span className="ml-1 font-sans text-xs font-normal text-slate-500">
                        /{plan.billingCycle === 'ANNUAL' ? 'año' : 'mes'}
                      </span>
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">
                      {plan.description}
                    </p>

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

          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-6 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Capacidades y cuotas exigidas en servidor
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Los límites de expedientes, módulos de análisis y saldo de créditos se validan en el
                servidor en cada operación.
              </p>
            </div>

            {entitlementEntries.length === 0 ? (
              <div className="flex items-center gap-2 px-6 py-8 text-sm text-slate-500">
                <Lock className="h-4 w-4 text-slate-400" />
                <span>
                  Aún no tienes módulos contratados. Activa un plan arriba para habilitar
                  suscripciones y control de cuotas.
                </span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-6 py-3">Capacidad / Cuota</th>
                      <th className="px-6 py-3 text-right">Estado / Límite</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {entitlementEntries.map(([key, val]) => (
                      <tr key={key} className="hover:bg-slate-50">
                        <td className="px-6 py-2.5 font-medium text-slate-900">
                          {FEATURE_LABELS[key] || key}
                        </td>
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
      )}

      {/* ================================================================= */}
      {/* TAB 2: LEDGER ATÓMICO DE CRÉDITOS                                 */}
      {/* ================================================================= */}
      {activeTab === 'CREDITS' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">Saldo disponible de créditos</p>
              <p className="mt-2 font-mono text-3xl font-semibold text-slate-900 tabular-nums">
                {overview?.totalCreditBalance ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Cada análisis de Pliego/TDR en planes medidos consume 1 crédito atómicamente.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Recarga directa de paquetes de créditos
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Se registra con clave de idempotencia única y saldo resultante inmutable.
                  </p>
                </div>

                <select
                  value={selectedSubForTopup}
                  onChange={(e) =>
                    setSelectedSubForTopup(e.target.value ? Number(e.target.value) : '')
                  }
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
                >
                  {activeSubscriptionsList.length === 0 ? (
                    <option value="">Sin suscripción activa</option>
                  ) : (
                    activeSubscriptionsList.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.planName} ({s.ownerType === 'USER' ? 'Personal' : 'Org'}) · Saldo:{' '}
                        {s.creditBalance}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {([10, 25, 50, 100] as const).map((pack) => (
                  <button
                    key={pack}
                    type="button"
                    disabled={!selectedSubForTopup || topupLoadingPack !== null}
                    onClick={() => void handleTopupCredits(pack)}
                    className="flex flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-900 transition-colors hover:border-slate-900 hover:bg-white disabled:opacity-50"
                  >
                    <span className="font-mono text-sm font-semibold tabular-nums">
                      {topupLoadingPack === pack ? '…' : `+${pack}`}
                    </span>
                    <span className="text-[11px] text-slate-500">créditos</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-6 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                Libro mayor de movimientos (Ledger auditable)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Historial inmutable de asignaciones de ciclo, recargas y consumos con protección
                contra saldo negativo por concurrencia.
              </p>
            </div>

            {!overview || overview.ledgerEntries.length === 0 ? (
              <div className="px-6 py-8 text-sm text-slate-500">
                Aún no existen movimientos registrados en el ledger de créditos. Activa un plan
                Proveedor / Consultor o realiza una recarga arriba.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-3 font-medium">Fecha</th>
                      <th className="px-4 py-3 font-medium">Operación</th>
                      <th className="px-4 py-3 font-medium">Detalle</th>
                      <th className="px-4 py-3 text-right font-medium">Movimiento</th>
                      <th className="px-4 py-3 text-right font-medium">Saldo posterior</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {overview.ledgerEntries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                          {formatDateShort(entry.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                          {CREDIT_TX_LABELS[entry.txType] || entry.txType}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          <div>{entry.description}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            ref: {entry.referenceType}:{entry.referenceId}
                          </div>
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-semibold whitespace-nowrap tabular-nums ${
                            entry.deltaCredits >= 0 ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {entry.deltaCredits >= 0 ? `+${entry.deltaCredits}` : entry.deltaCredits}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-medium text-slate-900 whitespace-nowrap tabular-nums">
                          {entry.balanceAfter}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: CONTINUIDAD COMERCIAL (ZERO DOUBLE CHARGE / PORTABLE / FLOOR) */}
      {/* ================================================================= */}
      {activeTab === 'CONTINUITY' && (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">
                Cero Doble Cobro (miembros cubiertos)
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {overview?.continuity.zeroDoubleChargeMembersCount ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Funcionarios con plan personal pausado automáticamente al existir licencia
                institucional.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">
                Crédito prorrateado reconocido (B2G)
              </p>
              <p className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                {formatUsd(overview?.continuity.totalCreditOffsetUsd ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Se descuenta automáticamente en las proformas institucionales de la entidad.
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <p className="text-xs font-medium text-slate-500">Piso de Expansión Institucional</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {overview?.continuity.expansionFloorSeats ?? 0} puestos ·{' '}
                {formatUsd(overview?.continuity.expansionFloorUsd ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Protege el valor institucional al absorber cuentas individuales sin penalizar a la
                entidad.
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Personal Pro Portable */}
            <section className="rounded-lg border border-slate-200 bg-white p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Personal Pro Portable (tu cuenta individual)
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Si tu entidad contrata Contrata 360, tu cobro personal se pausa sin perder tus
                    días restantes. Si cambias de institución o termina la licencia institucional,
                    puedes reanudar tu plan personal al instante.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!hasPausedPersonalPlan || resumingPortable}
                  onClick={() => void handleResumePortable()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap hover:bg-slate-800 disabled:opacity-40"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  {resumingPortable ? 'Reanudando…' : 'Reanudar Personal Pro'}
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {!overview || overview.continuity.personalStates.length === 0 ? (
                  <p className="rounded-md border border-slate-100 bg-slate-50 p-4 text-xs text-slate-500">
                    No existen transiciones de continuidad en tu cuenta personal todavía. Activa un
                    plan «Mi Puesto» y luego una licencia institucional en tu entidad para probar el
                    pausado automático sin doble cobro.
                  </p>
                ) : (
                  overview.continuity.personalStates.map((st) => (
                    <div
                      key={st.id}
                      className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {CONTINUITY_STATUS_LABELS[st.status]}
                        </span>
                        <span className="font-mono text-slate-600 tabular-nums">
                          {st.preservedRemainingDays} días preservados · Crédito{' '}
                          {formatUsd(st.creditOffsetUsd)}
                        </span>
                      </div>
                      <p className="mt-1.5 leading-relaxed text-slate-600">{st.continuityNote}</p>
                      <p className="mt-1 font-mono text-[11px] text-slate-400">
                        Última transición: {formatDateShort(st.lastTransitionAt)}
                        {st.coveringOrganizationName
                          ? ` · Entidad: ${st.coveringOrganizationName}`
                          : ''}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>

            {/* Conciliación institucional Zero Double Charge */}
            <section className="rounded-lg border border-slate-200 bg-white p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Cobertura Institucional (Entidad Pública)
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Detecta miembros activos de tu entidad con planes individuales vigentes, pausa
                    su cobro personal y calcula el crédito prorrateado.
                  </p>
                </div>
                {entityOrg && (
                  <button
                    type="button"
                    disabled={reconciling || !overview?.isOrgAdmin}
                    onClick={() => void handleReconcileContinuity()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-900 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 whitespace-nowrap hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    {reconciling ? 'Conciliando…' : 'Conciliar Entidad'}
                  </button>
                )}
              </div>

              <div className="mt-4">
                {!entityOrg ? (
                  <p className="rounded-md border border-slate-100 bg-slate-50 p-4 text-xs text-slate-500">
                    Vincula una Entidad Pública en «Entorno y Modalidad» para administrar cobertura
                    institucional y piso de expansión.
                  </p>
                ) : !overview || overview.continuity.entityCoveredMembers.length === 0 ? (
                  <p className="rounded-md border border-slate-100 bg-slate-50 p-4 text-xs text-slate-500">
                    Sin funcionarios con plan individual absorbido aún en {entityOrg.name}. Ejecuta
                    «Conciliar Entidad» tras activar el plan institucional.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-3 py-2 font-medium">Funcionario</th>
                          <th className="px-3 py-2 font-medium">Estado</th>
                          <th className="px-3 py-2 text-right font-medium">Días</th>
                          <th className="px-3 py-2 text-right font-medium">Offset USD</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {overview.continuity.entityCoveredMembers.map((m) => (
                          <tr key={m.id}>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              {m.userFullName}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {CONTINUITY_STATUS_LABELS[m.status]}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {m.preservedRemainingDays}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatUsd(m.creditOffsetUsd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: FACTURACIÓN DUAL (B2G INSTITUCIONAL SRI + B2C WEBHOOKS)    */}
      {/* ================================================================= */}
      {activeTab === 'DUAL_BILLING' && (
        <div className="space-y-8">
          {/* CARRIL B2G: PROFORMA -> OC -> FACTURA ELECTRÓNICA SRI */}
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-6 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <FileSpreadsheet className="h-4 w-4 text-slate-700" />
                    Carril B2G Institucional (Proforma · OC / Certificación · Factura Electrónica SRI)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Flujo completo para Entidades Públicas ecuatorianas: cálculo automático de IVA{' '}
                    {overview?.ivaRateEcuadorPct ?? 15}%, CPC sugerido 831410011, descuento por Cero
                    Doble Cobro y Clave de Acceso SRI de 49 dígitos (Módulo 11).
                  </p>
                </div>
                {entityOrg && (
                  <span className="font-mono text-xs text-slate-600">
                    RUC Entidad: {entityOrg.ruc}
                  </span>
                )}
              </div>
            </div>

            {!entityOrg ? (
              <div className="px-6 py-6 text-xs text-slate-500">
                Para emitir proformas B2G y registrar Órdenes de Compra o Facturas Electrónicas SRI,
                selecciona o crea una Entidad Pública en «Entorno y Modalidad».
              </div>
            ) : (
              <div className="space-y-6 p-6">
                <form
                  onSubmit={(e) => void handleIssueProforma(e)}
                  className="grid gap-4 rounded-md border border-slate-200 bg-slate-50 p-4 md:grid-cols-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Puestos institucionales
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={2000}
                      value={proformaSeats}
                      onChange={(e) => setProformaSeats(Number(e.target.value) || 25)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Ejercicio fiscal
                    </label>
                    <input
                      type="number"
                      min={2025}
                      max={2032}
                      value={proformaFiscalYear}
                      onChange={(e) =>
                        setProformaFiscalYear(Number(e.target.value) || new Date().getFullYear())
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Observación / Partida PAC (opcional)
                    </label>
                    <input
                      type="text"
                      value={proformaNotes}
                      onChange={(e) => setProformaNotes(e.target.value)}
                      placeholder="Ej. Ínfima Cuantía Licenciamiento SaaS"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={issuingProforma || !overview?.isOrgAdmin}
                      className="w-full rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white whitespace-nowrap hover:bg-slate-800 disabled:opacity-40"
                    >
                      {issuingProforma ? 'Generando proforma…' : 'Emitir Proforma B2G (IVA 15%)'}
                    </button>
                  </div>
                </form>

                {/* Formulario inline para registrar OC / Certificación Presupuestaria */}
                {ocOrderId !== null && (
                  <form
                    onSubmit={(e) => void handleSubmitOc(e)}
                    className="grid gap-3 rounded-md border border-slate-900 bg-white p-4 md:grid-cols-4"
                  >
                    <div className="md:col-span-4 flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-900">
                        Registrar Orden de Compra y Certificación Presupuestaria (Orden #{ocOrderId})
                      </p>
                      <button
                        type="button"
                        onClick={() => setOcOrderId(null)}
                        className="text-xs text-slate-500 hover:text-slate-900"
                      >
                        Cancelar
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={ocNumber}
                      onChange={(e) => setOcNumber(e.target.value)}
                      placeholder="N.° Orden de Compra (ej. OC-2026-0045)"
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      required
                      value={budgetCertNumber}
                      onChange={(e) => setBudgetCertNumber(e.target.value)}
                      placeholder="N.° Certificación Presupuestaria"
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={soceCode}
                      onChange={(e) => setSoceCode(e.target.value)}
                      placeholder="Código SOCE / NIC (opcional)"
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={submittingOc}
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {submittingOc ? 'Activando…' : 'Confirmar OC y activar licencia'}
                    </button>
                  </form>
                )}

                {/* Formulario inline para emitir Factura Electrónica SRI / CUR BCE */}
                {sriOrderId !== null && (
                  <form
                    onSubmit={(e) => void handleSubmitSriInvoice(e)}
                    className="grid gap-3 rounded-md border border-slate-900 bg-white p-4 md:grid-cols-4"
                  >
                    <div className="md:col-span-4 flex items-center justify-between">
                      <p className="text-xs font-semibold text-slate-900">
                        Emitir Factura Electrónica SRI y confirmación CUR BCE (Orden #{sriOrderId})
                      </p>
                      <button
                        type="button"
                        onClick={() => setSriOrderId(null)}
                        className="text-xs text-slate-500 hover:text-slate-900"
                      >
                        Cancelar
                      </button>
                    </div>
                    <input
                      type="text"
                      value={bceCurRef}
                      onChange={(e) => setBceCurRef(e.target.value)}
                      placeholder="Referencia CUR / Transferencia BCE (opcional)"
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs md:col-span-2"
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={markAsPaid}
                        onChange={(e) => setMarkAsPaid(e.target.checked)}
                      />
                      Confirmar pago recibido (BCE)
                    </label>
                    <button
                      type="submit"
                      disabled={submittingSri}
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      {submittingSri ? 'Emitiendo…' : 'Generar Factura SRI (49 dígitos)'}
                    </button>
                  </form>
                )}

                {/* Tabla de órdenes B2G */}
                {!overview || overview.b2gOrders.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Aún no existen proformas B2G emitidas para {entityOrg.name}.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-4 py-3 font-medium">Proforma / Canal</th>
                          <th className="px-4 py-3 font-medium">Desglose USD (IVA 15%)</th>
                          <th className="px-4 py-3 font-medium">OC / Factura SRI</th>
                          <th className="px-4 py-3 font-medium">Estado</th>
                          <th className="px-4 py-3 text-right font-medium">Siguiente paso</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {overview.b2gOrders.map((ord) => (
                          <tr key={ord.id} className="hover:bg-slate-50">
                            <td className="px-4 py-3">
                              <div className="font-mono font-semibold text-slate-900">
                                {ord.proformaNumber}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {ord.seatCount} puestos · CPC {ord.cpcSuggested} ·{' '}
                                {ord.procurementChannel}
                              </div>
                              <div className="font-mono text-[10px] text-slate-400">
                                SHA-256: {ord.proformaSha256.slice(0, 16)}…
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono tabular-nums">
                              <div>Subtotal: {formatUsd(ord.subtotalUsd)}</div>
                              {ord.continuityDiscountUsd > 0 && (
                                <div className="text-emerald-700">
                                  Desc. Cero Doble Cobro: -{formatUsd(ord.continuityDiscountUsd)}
                                </div>
                              )}
                              <div>
                                IVA {ord.ivaRatePct}%: {formatUsd(ord.ivaAmountUsd)}
                              </div>
                              <div className="font-semibold text-slate-900">
                                Total: {formatUsd(ord.totalUsd)}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {ord.purchaseOrderNumber ? (
                                <div className="space-y-0.5">
                                  <div className="font-mono text-slate-800">
                                    OC: {ord.purchaseOrderNumber}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Cert.: {ord.budgetCertNumber}
                                  </div>
                                  {ord.sriInvoiceSequential && (
                                    <div className="font-mono text-[11px] text-emerald-700">
                                      SRI: {ord.sriInvoiceSequential}
                                    </div>
                                  )}
                                  {ord.sriAccessKey49 && (
                                    <div
                                      className="font-mono text-[10px] text-slate-500"
                                      title={ord.sriAccessKey49}
                                    >
                                      Clave: {ord.sriAccessKey49.slice(0, 20)}…
                                    </div>
                                  )}
                                  {ord.bceCurReference && (
                                    <div className="font-mono text-[11px] text-slate-700">
                                      CUR BCE: {ord.bceCurReference}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">Pendiente de OC</span>
                              )}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-800">
                              {B2G_STATUS_LABELS[ord.status]}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {ord.status === 'PROFORMA_ISSUED' && overview.isOrgAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setOcOrderId(ord.id)}
                                  className="rounded-md border border-slate-900 px-2.5 py-1 text-xs font-medium text-slate-900 hover:bg-slate-900 hover:text-white"
                                >
                                  Registrar OC
                                </button>
                              )}
                              {(ord.status === 'OC_RECEIVED' ||
                                ord.status === 'SRI_INVOICE_ISSUED') &&
                                overview.isOrgAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSriOrderId(ord.id);
                                      setMarkAsPaid(ord.status === 'SRI_INVOICE_ISSUED');
                                    }}
                                    className="rounded-md border border-slate-900 px-2.5 py-1 text-xs font-medium text-slate-900 hover:bg-slate-900 hover:text-white"
                                  >
                                    {ord.status === 'OC_RECEIVED'
                                      ? 'Emitir Factura SRI'
                                      : 'Confirmar Pago CUR'}
                                  </button>
                                )}
                              {ord.status === 'PAID_CONFIRMED' && (
                                <span className="font-mono text-xs text-emerald-700">Cerrada</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* CARRIL B2C: WEBHOOKS FIRMADOS HMAC-SHA256 */}
          <section className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-6 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Webhook className="h-4 w-4 text-slate-700" />
                    Carril B2C — Webhooks Firmados (HMAC-SHA256 + Idempotencia)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Receptor server-to-server para Stripe, PayPhone, Kushki y PlaceToPay en{' '}
                    <code className="font-mono text-slate-800">
                      POST {overview?.webhookEndpointPath ?? '/api/billing/webhooks/:provider'}
                    </code>{' '}
                    con verificación criptográfica en tiempo constante.
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-600">
                  Secreto HMAC servidor:{' '}
                  {overview?.webhookSecretConfigured ? 'Configurado' : 'Modo prueba local'}
                </span>
              </div>
            </div>

            <div className="space-y-6 p-6">
              <form
                onSubmit={(e) => void handleSimulateWebhook(e)}
                className="grid gap-3 rounded-md border border-slate-200 bg-slate-50 p-4 md:grid-cols-5"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-700">Pasarela B2C</label>
                  <select
                    value={whProvider}
                    onChange={(e) =>
                      setWhProvider(
                        e.target.value as 'PAYPHONE' | 'KUSHKI' | 'STRIPE' | 'PLACETOPAY',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="PAYPHONE">PayPhone Ecuador</option>
                    <option value="KUSHKI">Kushki Ecuador</option>
                    <option value="PLACETOPAY">PlaceToPay</option>
                    <option value="STRIPE">Stripe</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Evento</label>
                  <select
                    value={whEventType}
                    onChange={(e) =>
                      setWhEventType(
                        e.target.value as
                          | 'payment.succeeded'
                          | 'subscription.renewed'
                          | 'credits.topup.succeeded'
                          | 'payment.failed'
                          | 'subscription.cancelled',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="credits.topup.succeeded">Recarga de créditos aprobada</option>
                    <option value="payment.succeeded">Pago de ciclo aprobado</option>
                    <option value="subscription.renewed">Renovación automática</option>
                    <option value="payment.failed">Cobro fallido (Mora)</option>
                    <option value="subscription.cancelled">Cancelación (+ Portable)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Suscripción</label>
                  <select
                    value={whSubId}
                    onChange={(e) => setWhSubId(e.target.value ? Number(e.target.value) : '')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {!overview || overview.subscriptions.length === 0 ? (
                      <option value="">Sin suscripción</option>
                    ) : (
                      overview.subscriptions.map((s) => (
                        <option key={s.id} value={s.id}>
                          #{s.id} {s.planCode} ({s.status})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Créditos (si aplica)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={whCredits}
                    onChange={(e) => setWhCredits(Number(e.target.value) || 25)}
                    disabled={whEventType !== 'credits.topup.succeeded'}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs disabled:bg-slate-100"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={simulatingWh || !whSubId}
                    className="w-full rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white whitespace-nowrap hover:bg-slate-800 disabled:opacity-40"
                  >
                    {simulatingWh ? 'Verificando firma…' : 'Probar webhook firmado'}
                  </button>
                </div>
              </form>

              {!overview || overview.webhookEvents.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Aún no se han recibido eventos webhook B2C en esta cuenta.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Fecha</th>
                        <th className="px-4 py-2.5 font-medium">Pasarela / Evento</th>
                        <th className="px-4 py-2.5 font-medium">ID Externo (Idempotencia)</th>
                        <th className="px-4 py-2.5 font-medium">Firma HMAC</th>
                        <th className="px-4 py-2.5 text-right font-medium">Monto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {overview.webhookEvents.map((ev) => (
                        <tr key={ev.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                            {formatDateShort(ev.processedAt)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className="font-semibold text-slate-900">{ev.provider}</span>{' '}
                            <span className="font-mono text-slate-600">{ev.eventType}</span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-600">
                            {ev.externalEventId}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={
                                ev.signatureVerified
                                  ? 'font-medium text-emerald-700'
                                  : 'font-medium text-red-700'
                              }
                            >
                              {ev.signatureVerified ? 'Verificada' : 'Inválida'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                            {formatUsd(ev.amountUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}