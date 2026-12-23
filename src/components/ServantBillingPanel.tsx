import { useCallback, useEffect, useState } from 'react';
import { Calendar, CreditCard, ExternalLink, FileSpreadsheet, ShieldCheck, Users } from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';

interface ServantBillingPanelProps {
  data: WorkspaceBootstrap;
}

interface BillingOverviewData {
  b2gOrders?: Array<{
    id: number;
    orderNumber: string;
    planCode: string;
    totalUsd: string;
    status: string;
    sriInvoiceNumber: string | null;
    createdAt: string;
  }>;
  ledgerEntries?: Array<{
    id: number;
    txType: string;
    deltaCredits: number;
    balanceAfter: number;
    description: string;
    createdAt: string;
  }>;
}

export function ServantBillingPanel({ data }: ServantBillingPanelProps) {
  const [billing, setBilling] = useState<BillingOverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadBilling = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/billing/overview');
      if (res.ok) {
        const json = (await res.json()) as BillingOverviewData;
        setBilling(json);
      }
    } catch {
      // Silencioso si aún no hay historial de facturación
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  const primarySub = data.activeSubscriptions[0] ?? null;
  const maxProcesses =
    typeof data.resolvedEntitlements['limit.maxProcesses'] === 'number'
      ? data.resolvedEntitlements['limit.maxProcesses']
      : null;

  return (
    <div className="space-y-8">
      <section className="flex flex-col gap-3 border-b border-ec-border pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">Cuenta de Servidor Público</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-ec-blue-950">
            Mi Plan y Facturación
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Consulta tu modalidad vigente, cuota de expedientes, tipología de licencia y comprobantes electrónicos emitidos.
          </p>
        </div>

        <a
          href="mailto:soporte@contrata360.ec?subject=Solicitud%20de%20ampliaci%C3%B3n%20de%20capacidad%20Contrata%20360"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-ec-border bg-white px-3.5 py-2 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 whitespace-nowrap shrink-0"
        >
          <span>Solicitar ampliación de capacidad</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </section>

      {/* Resumen de Plan y Asientos */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-ec-border bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <CreditCard className="h-4 w-4 text-ec-blue-800" />
            <span>Plan vigente</span>
          </div>
          <p className="mt-2 text-lg font-bold text-ec-blue-950">
            {primarySub ? primarySub.planName : 'Licencia Individual Activa'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {primarySub
              ? `${primarySub.ownerType === 'USER' ? 'Modalidad Servidor Individual' : 'Cobertura Institucional'} · ${primarySub.billingCycle}`
              : 'Esquema por Expediente Único o Suscripción Operador Recurrente'}
          </p>
        </div>

        <div className="rounded-lg border border-ec-border bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Calendar className="h-4 w-4 text-ec-blue-800" />
            <span>Vigencia y Cuota</span>
          </div>
          <p className="mt-2 font-mono text-lg font-bold text-ec-blue-950 tabular-nums">
            {primarySub?.currentPeriodEnd
              ? new Date(primarySub.currentPeriodEnd).toLocaleDateString('es-EC')
              : 'Vigente'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {maxProcesses
              ? `Cuota autorizada: ${maxProcesses} expedientes`
              : 'Expedientes activos según esquema contratado'}
          </p>
        </div>

        <div className="rounded-lg border border-ec-border bg-white p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Users className="h-4 w-4 text-ec-blue-800" />
            <span>Tipología de Licencia</span>
          </div>
          <p className="mt-2 text-lg font-bold text-ec-blue-950">Asiento Operativo</p>
          <p className="mt-1 text-xs text-slate-500">
            Producción documental, calculadoras vinculadas y acceso contextual por expediente (incluye modo Control Interno solo lectura).
          </p>
        </div>
      </section>

      {/* Esquemas institucionales informativos (sin venta invasiva ni demos gratuitas) */}
      <section className="rounded-lg border border-ec-border bg-white p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-ec-blue-800" />
          <h2 className="text-sm font-semibold text-ec-blue-950">
            Modalidades de licenciamiento Contrata 360
          </h2>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-md border border-ec-border bg-slate-50/50 p-4">
            <h3 className="text-xs font-semibold text-ec-blue-950">
              Servidores Públicos Individuales
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
              <li>
                <strong>Pago por Expediente Único:</strong> cobertura completa para una designación puntual hasta el cierre y exportación CGE/SERCOP.
              </li>
              <li>
                <strong>Operador Recurrente (Mensual / Anual):</strong> para analistas de Compras Públicas y Direcciones Administrativas con gestión continua.
              </li>
            </ul>
          </div>

          <div className="rounded-md border border-ec-border bg-slate-50/50 p-4">
            <h3 className="text-xs font-semibold text-ec-blue-950">
              Licenciamiento Institucional (Entidades Tipo A, B y C)
            </h3>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
              <li>
                <strong>Asientos Operativos:</strong> Áreas Requirentes, Compras Públicas, Comisiones Técnicas y Administradores de Contrato.
              </li>
              <li>
                <strong>Asientos de Supervisión (Control Interno / Auditoría):</strong> tarifa preferencial de solo lectura para verificación previa/posterior y matrices de observaciones.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* Historial de Facturación Electrónica B2G / B2C */}
      <section className="rounded-lg border border-ec-border bg-white">
        <div className="flex items-center gap-2 border-b border-ec-border px-5 py-3.5">
          <FileSpreadsheet className="h-4 w-4 text-ec-blue-800" />
          <h2 className="text-sm font-semibold text-ec-blue-950">
            Historial de Facturación Electrónica (SRI · B2C / B2G)
          </h2>
        </div>

        {loading ? (
          <div className="p-5">
            <div className="h-10 animate-pulse rounded bg-slate-100" />
          </div>
        ) : !billing?.b2gOrders || billing.b2gOrders.length === 0 ? (
          <p className="px-5 py-6 text-xs text-slate-500">
            Aún no constan comprobantes electrónicos emitidos en tu historial de cuenta. Las contrataciones institucionales (proforma / orden de compra / factura SRI) y renovaciones se gestionan desde el portal comercial oficial.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-ec-border bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-5 py-2.5">Orden / Proforma</th>
                  <th className="px-4 py-2.5">Plan</th>
                  <th className="px-4 py-2.5">Factura SRI</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5">Estado</th>
                  <th className="px-5 py-2.5 text-right">Fecha</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ec-border">
                {billing.b2gOrders.map((ord) => (
                  <tr key={ord.id}>
                    <td className="px-5 py-3 font-mono font-semibold text-slate-800">
                      {ord.orderNumber}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{ord.planCode}</td>
                    <td className="px-4 py-3 font-mono text-slate-600">
                      {ord.sriInvoiceNumber || 'Pendiente de emisión'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      USD {Number(ord.totalUsd).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{ord.status}</td>
                    <td className="px-5 py-3 text-right font-mono text-slate-500">
                      {new Date(ord.createdAt).toLocaleDateString('es-EC')}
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