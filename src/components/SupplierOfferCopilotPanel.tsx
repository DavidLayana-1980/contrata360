import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  FileUp,
  Loader2,
  PackageCheck,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  FirmaEcFileVerificationDto,
  FirmaEcVerificationReportDto,
  OfferAnnexDraftDto,
  SupplierOfferPackageDto,
} from '../types/block5.ts';

interface SupplierOfferCopilotPanelProps {
  organizationId: number;
  organizationName: string;
}

const MAX_PLIEGO_PDF_BYTES = 8 * 1024 * 1024;
const MAX_FIRMAEC_UPLOAD_BYTES = 15 * 1024 * 1024;

const SAMPLE_PLIEGO_COPILOT_TEXT = `PLIEGO DE SUBASTA INVERSA ELECTRÓNICA — SOCE
CÓDIGO DEL PROCESO: SIE-HOSP-2026-014
ENTIDAD CONTRATANTE: Hospital General Docente de Quito
OBJETO DE CONTRATACIÓN: Adquisición de insumos médicos desechables y kits de bioseguridad hospitalaria para el periodo 2026.
CÓDIGO CPC NIVEL 9: 352901091
PRESUPUESTO REFERENCIAL (SIN IVA): USD 128,450.00
PLAZO DE EJECUCIÓN: 30 días calendario a partir de la suscripción del contrato.
VIGENCIA DE LA OFERTA: 90 días calendario.
FORMA DE PAGO: 50% de anticipo previa entrega de garantía de buen uso del anticipo y 50% contra entrega total y acta de entrega-recepción definitiva.
CRONOGRAMA: Fecha límite de preguntas: 2026-08-12 16:00. Fecha límite de entrega de ofertas: 2026-08-19 15:00.
REQUISITOS TÉCNICOS MÍNIMOS: Registro sanitario ARCSA vigente por ítem, certificado de buenas prácticas de almacenamiento (BPA), fichas técnicas en español y muestras a requerimiento de la comisión técnica.
EXPERIENCIA MÍNIMA: Experiencia general de al menos USD 25,000 en los últimos 5 años y experiencia específica de USD 12,845 en provisión de insumos hospitalarios respaldada con actas de entrega-recepción definitivas o facturas.
GARANTÍAS: Garantía de fiel cumplimiento del 5%, garantía de buen uso del anticipo del 100% del valor del anticipo y garantía técnica de 12 meses contra defectos de fabricación.`;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return 'Por confirmar';
  return new Intl.NumberFormat('es-EC', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(val);
}

function formatPackageStatus(status: SupplierOfferPackageDto['status']) {
  if (status === 'FIRMAEC_VERIFIED') {
    return <span className="font-semibold text-emerald-700">FirmaEC verificada</span>;
  }
  if (status === 'ANNEXES_READY') {
    return <span className="font-semibold text-ec-blue-700">Anexos listos</span>;
  }
  return <span className="font-medium text-slate-500">Borrador</span>;
}

function renderFirmaEcFileStatus(status: FirmaEcFileVerificationDto['status']) {
  switch (status) {
    case 'SIGNED_VALID_STRUCTURE':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Firma válida
        </span>
      );
    case 'SIGNED_WITH_WARNINGS':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
          <AlertTriangle className="h-3.5 w-3.5" />
          Firmado con alertas
        </span>
      );
    case 'UNSIGNED_PDF':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-ec-red-700">
          <AlertOctagon className="h-3.5 w-3.5" />
          PDF sin firma
        </span>
      );
    case 'TAMPERED_OR_INVALID':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-ec-red-700">
          <ShieldAlert className="h-3.5 w-3.5" />
          Firma alterada / inválida
        </span>
      );
    default:
      return <span className="text-xs font-medium text-slate-500">Archivo no PDF</span>;
  }
}

export function SupplierOfferCopilotPanel({
  organizationId,
  organizationName,
}: SupplierOfferCopilotPanelProps) {
  const [packages, setPackages] = useState<SupplierOfferPackageDto[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState(true);
  const [selectedPackageId, setSelectedPackageId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Formulario Copiloto Pliego PDF-a-Oferta
  const [pliegoFileName, setPliegoFileName] = useState('');
  const [pliegoPdfBase64, setPliegoPdfBase64] = useState<string | undefined>(undefined);
  const [pliegoPastedText, setPliegoPastedText] = useState('');
  const [extracting, setExtracting] = useState(false);

  // Editor de borradores de anexos del paquete seleccionado
  const [editedDrafts, setEditedDrafts] = useState<OfferAnnexDraftDto[]>([]);
  const [activeAnnexId, setActiveAnnexId] = useState<string | null>(null);
  const [savingDrafts, setSavingDrafts] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);

  // Verificador Pre-SOCE FirmaEC
  const [firmaFileName, setFirmaFileName] = useState('');
  const [firmaFileBase64, setFirmaFileBase64] = useState<string | undefined>(undefined);
  const [linkToSelectedPkg, setLinkToSelectedPkg] = useState(true);
  const [verifyingFirma, setVerifyingFirma] = useState(false);
  const [standaloneReport, setStandaloneReport] = useState<FirmaEcVerificationReportDto | null>(
    null,
  );

  const selectedPackage = packages.find((p) => p.id === selectedPackageId) ?? packages[0] ?? null;

  const loadPackages = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/supplier/offer-copilot/packages?orgId=${organizationId}`);
      const payload = (await res.json()) as {
        geminiConfigured?: boolean;
        packages?: SupplierOfferPackageDto[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(payload.error || 'No se pudieron cargar los paquetes de oferta.');
      }
      setGeminiConfigured(payload.geminiConfigured ?? true);
      const list = payload.packages ?? [];
      setPackages(list);
      setSelectedPackageId((prev) =>
        prev && list.some((p) => p.id === prev) ? prev : (list[0]?.id ?? null),
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error cargando paquetes del copiloto.');
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void loadPackages();
  }, [loadPackages]);

  useEffect(() => {
    if (selectedPackage) {
      setEditedDrafts(selectedPackage.annexDrafts);
      setActiveAnnexId(selectedPackage.annexDrafts[0]?.id ?? null);
    } else {
      setEditedDrafts([]);
      setActiveAnnexId(null);
    }
  }, [selectedPackage?.id, selectedPackage?.updatedAt]);

  const handlePliegoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('El Copiloto acepta archivos Pliego en formato .pdf (o texto pegado abajo).');
      return;
    }
    if (file.size > MAX_PLIEGO_PDF_BYTES) {
      setError('El Pliego PDF supera el máximo permitido de 8 MB.');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setPliegoFileName(file.name);
      setPliegoPdfBase64(base64);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el Pliego PDF.');
    }
  };

  const handleExtractPliego = async (e: FormEvent) => {
    e.preventDefault();
    if (!pliegoPdfBase64 && pliegoPastedText.trim().length < 30) {
      setError('Adjunta un Pliego en PDF o pega al menos 30 caracteres del pliego/TDR.');
      return;
    }
    setExtracting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/supplier/offer-copilot/extract-pliego', {
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          fileName: pliegoFileName || undefined,
          pdfBase64: pliegoPdfBase64,
          pastedText: pliegoPastedText.trim() || undefined,
        }),
      });
      const payload = (await res.json()) as {
        package?: SupplierOfferPackageDto;
        error?: string;
      };
      if (!res.ok || !payload.package) {
        throw new Error(payload.error || 'No se pudo procesar el pliego con el Copiloto.');
      }
      const created = payload.package;
      setPackages((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setSelectedPackageId(created.id);
      setPliegoFileName('');
      setPliegoPdfBase64(undefined);
      setPliegoPastedText('');
      setSuccessMsg(
        `Pliego ${created.soceCode} analizado: se extrajeron especificaciones y se redactaron ${created.annexDrafts.length} borradores de anexos prellenados.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error ejecutando el Copiloto de Ofertas.');
    } finally {
      setExtracting(false);
    }
  };

  const handleUpdateAnnexContent = (annexId: string, content: string) => {
    setEditedDrafts((prev) => prev.map((d) => (d.id === annexId ? { ...d, content } : d)));
  };

  const handleSaveAnnexDrafts = async () => {
    if (!selectedPackage || editedDrafts.length === 0) return;
    setSavingDrafts(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/supplier/offer-copilot/packages/${selectedPackage.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          annexDrafts: editedDrafts.map((d) => ({
            id: d.id,
            code: d.code,
            title: d.title,
            mandatory: d.mandatory,
            requiresFirmaEc: d.requiresFirmaEc,
            sourceReference: d.sourceReference,
            content: d.content,
          })),
        }),
      });
      const payload = (await res.json()) as {
        package?: SupplierOfferPackageDto;
        error?: string;
      };
      if (!res.ok || !payload.package) {
        throw new Error(payload.error || 'No se pudieron guardar los borradores.');
      }
      setPackages((prev) =>
        prev.map((p) => (p.id === payload.package!.id ? payload.package! : p)),
      );
      setSuccessMsg('Cambios en los borradores de anexos guardados correctamente.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error guardando los borradores.');
    } finally {
      setSavingDrafts(false);
    }
  };

  const handleExportZip = async () => {
    if (!selectedPackage) return;
    setExportingZip(true);
    setError(null);
    try {
      const res = await authFetch(
        `/api/supplier/offer-copilot/packages/${selectedPackage.id}/export-zip`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errPayload.error || 'No se pudo generar el archivo .zip de anexos.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Borradores_Anexos_${selectedPackage.soceCode.replace(/[^A-Za-z0-9._-]/g, '_')}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setSuccessMsg(
        'Paquete Word (.zip) descargado. Revisa valores económicos, exporta a PDF y firma cada archivo con FirmaEC.',
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error exportando el paquete .zip.');
    } finally {
      setExportingZip(false);
    }
  };

  const handleFirmaFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.pdf') && !lower.endsWith('.zip')) {
      setError('El Verificador Pre-SOCE FirmaEC acepta únicamente archivos .pdf o .zip.');
      return;
    }
    if (file.size > MAX_FIRMAEC_UPLOAD_BYTES) {
      setError('El archivo para verificación FirmaEC supera el máximo permitido de 15 MB.');
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      setFirmaFileName(file.name);
      setFirmaFileBase64(base64);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo firmado.');
    }
  };

  const handleVerifyFirmaEc = async (e: FormEvent) => {
    e.preventDefault();
    if (!firmaFileBase64 || !firmaFileName) {
      setError('Selecciona primero un archivo .pdf o .zip firmado con FirmaEC.');
      return;
    }
    setVerifyingFirma(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const targetPkgId = linkToSelectedPkg && selectedPackage ? selectedPackage.id : null;
      const res = await authFetch('/api/supplier/offer-copilot/verify-firmaec', {
        method: 'POST',
        body: JSON.stringify({
          organizationId,
          packageId: targetPkgId,
          fileName: firmaFileName,
          fileBase64: firmaFileBase64,
        }),
      });
      const payload = (await res.json()) as {
        report?: FirmaEcVerificationReportDto;
        package?: SupplierOfferPackageDto | null;
        error?: string;
      };
      if (!res.ok || !payload.report) {
        throw new Error(payload.error || 'No se pudo completar la verificación FirmaEC.');
      }

      setStandaloneReport(payload.report);
      if (payload.package) {
        setPackages((prev) =>
          prev.map((p) => (p.id === payload.package!.id ? payload.package! : p)),
        );
      }
      setSuccessMsg(
        `Verificación FirmaEC completada para ${payload.report.packageFileName}: ${
          payload.report.verdict === 'READY_FOR_SOCE'
            ? 'LISTO PARA SOCE'
            : payload.report.verdict === 'WARNINGS'
              ? 'CON OBSERVACIONES'
              : 'BLOQUEADO — CORREGIR ANTES DE SUBIR AL SOCE'
        }.`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error verificando firma electrónica.');
    } finally {
      setVerifyingFirma(false);
    }
  };

  const activeDraft =
    editedDrafts.find((d) => d.id === activeAnnexId) ?? editedDrafts[0] ?? null;

  const activeFirmaReport: FirmaEcVerificationReportDto | null =
    standaloneReport ?? selectedPackage?.firmaEcVerification ?? null;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-ec-red-200 bg-ec-red-50 px-4 py-3 text-sm text-ec-red-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* ================================================================= */}
      {/* SECCIÓN 1: COPILOTO PLIEGO PDF-A-OFERTA                           */}
      {/* ================================================================= */}
      <form
        onSubmit={(e) => void handleExtractPliego(e)}
        className="rounded-lg border border-ec-border bg-white p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wide text-ec-blue-700">
              Copiloto Pliego PDF-a-Oferta · {organizationName}
            </p>
            <h2 className="mt-1 text-lg font-bold tracking-tight text-ec-blue-950">
              Extraer requisitos del Pliego SOCE y redactar borradores de anexos
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Carga el Pliego PDF del proceso (máx. 8 MB) o pega el texto del TDR. El sistema cruza
              tu RUC, SRI y CPCs del RUP para redactar los formularios editables listos para exportar
              en Word (.zip) y firmar con FirmaEC.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setPliegoPastedText(SAMPLE_PLIEGO_COPILOT_TEXT);
              setPliegoFileName('');
              setPliegoPdfBase64(undefined);
              setError(null);
            }}
            className="min-h-[36px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Cargar pliego de prueba
          </button>
        </div>

        {!geminiConfigured && (
          <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
            El motor de extracción inteligente aún no tiene configurada la credencial del servidor
            (GEMINI_API_KEY en el entorno). Configúrala en los secretos del proyecto para habilitar
            la extracción automática; mientras tanto el Verificador FirmaEC funciona de forma local e
            inmediata.
          </div>
        )}

        <div className="mt-5 grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label className="block text-xs font-semibold text-slate-700">
              Archivo Pliego SOCE (.pdf, máx. 8 MB)
            </label>
            <div className="mt-1.5 rounded-md border border-dashed border-slate-300 bg-slate-50/70 p-4">
              <input
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => void handlePliegoFileChange(e)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs font-medium file:text-slate-700 hover:file:bg-slate-50"
              />
              {pliegoFileName ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                  <FileUp className="h-3.5 w-3.5" />
                  PDF listo: {pliegoFileName}
                </p>
              ) : (
                <p className="mt-2 text-xs text-slate-500">
                  Admite pliegos oficiales descargados del portal compraspublicas.gob.ec.
                </p>
              )}
            </div>
          </div>

          <div className="lg:col-span-7">
            <label className="block text-xs font-semibold text-slate-700">
              O pega el texto del Pliego / TDR (opcional si ya adjuntaste PDF)
            </label>
            <textarea
              rows={4}
              value={pliegoPastedText}
              onChange={(e) => setPliegoPastedText(e.target.value)}
              placeholder="Pega aquí las condiciones particulares, cronograma, presupuesto, CPC y requisitos habilitantes del pliego…"
              className="mt-1.5 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-ec-blue-900 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-xs text-slate-500">
            Incluye cruce automático contra tus CPCs habilitados en RUP y validación de tasa DE 461
            (0,4% sobre presupuesto ≥ USD 500.000).
          </p>
          <button
            type="submit"
            disabled={extracting || (!pliegoPdfBase64 && pliegoPastedText.trim().length < 30)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-ec-blue-700 disabled:opacity-50 whitespace-nowrap"
          >
            {extracting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Analizando Pliego y redactando anexos…
              </>
            ) : (
              <>
                <FileText className="h-4 w-4" />
                Analizar Pliego y generar borradores
              </>
            )}
          </button>
        </div>
      </form>

      {/* ================================================================= */}
      {/* SECCIÓN 2: PAQUETES GENERADOS + EDITOR DE ANEXOS + EXPORT ZIP     */}
      {/* ================================================================= */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Lista lateral de paquetes */}
        <div className="rounded-lg border border-ec-border bg-white p-4 lg:col-span-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-bold text-ec-blue-950">Paquetes de Oferta</h3>
              <p className="text-xs text-slate-500">
                <span className="font-mono tabular-nums">{packages.length}</span> generados para esta
                empresa
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadPackages()}
              disabled={loading}
              title="Recargar paquetes"
              className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-ec-blue-900"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {loading && packages.length === 0 ? (
            <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Cargando paquetes…
            </div>
          ) : packages.length === 0 ? (
            <p className="py-8 text-xs leading-relaxed text-slate-500">
              Aún no has generado paquetes de oferta. Carga un Pliego PDF arriba o usa el pliego de
              prueba para generar tu primer juego de anexos editables.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {packages.map((pkg) => {
                const isSelected = selectedPackage?.id === pkg.id;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => {
                      setSelectedPackageId(pkg.id);
                      setStandaloneReport(null);
                    }}
                    className={`w-full rounded-md border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-ec-blue-900 bg-ec-blue-50/50'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-ec-blue-950">{pkg.soceCode}</span>
                      {formatPackageStatus(pkg.status)}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs font-medium text-slate-800">
                      {pkg.processTitle}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      <span className="font-mono tabular-nums">{formatUsd(pkg.budgetUsd)}</span>
                      {pkg.cpcCode && (
                        <>
                          <span>·</span>
                          <span className="font-mono">CPC {pkg.cpcCode}</span>
                        </>
                      )}
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {pkg.annexDrafts.length} anexos
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Detalle del paquete seleccionado */}
        <div className="space-y-6 lg:col-span-8">
          {!selectedPackage ? (
            <div className="rounded-lg border border-ec-border bg-white p-8 text-sm text-slate-600">
              Selecciona un paquete de la lista o analiza un nuevo Pliego PDF para revisar los
              requisitos extraídos y editar tus anexos de oferta.
            </div>
          ) : (
            <>
              {/* Resumen estructurado extraído del pliego */}
              <div className="rounded-lg border border-ec-border bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span className="font-mono font-bold text-ec-blue-900">
                        {selectedPackage.soceCode}
                      </span>
                      <span>·</span>
                      <span>{selectedPackage.procedureType}</span>
                      <span>·</span>
                      {formatPackageStatus(selectedPackage.status)}
                    </div>
                    <h3 className="mt-1 text-base font-bold text-ec-blue-950">
                      {selectedPackage.processTitle}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">{selectedPackage.entityName}</p>
                  </div>

                  <button
                    type="button"
                    disabled={exportingZip}
                    onClick={() => void handleExportZip()}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-md bg-ec-blue-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {exportingZip ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    Descargar paquete Word (.zip)
                  </button>
                </div>

                {/* Cuadrícula de parámetros clave */}
                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Presupuesto ref.</p>
                    <p className="mt-0.5 font-mono text-sm font-bold text-ec-blue-950 tabular-nums">
                      {formatUsd(selectedPackage.extractedSpec.budgetUsd ?? selectedPackage.budgetUsd)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">CPC principal</p>
                    <p className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                      {selectedPackage.cpcCode || 'No detectado'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Plazo / Vigencia</p>
                    <p className="mt-0.5 font-mono text-xs font-semibold text-slate-800 tabular-nums">
                      {selectedPackage.extractedSpec.deliveryDays
                        ? `${selectedPackage.extractedSpec.deliveryDays} días`
                        : 'Ver pliego'}{' '}
                      ·{' '}
                      {selectedPackage.extractedSpec.offerValidityDays
                        ? `Oferta ${selectedPackage.extractedSpec.offerValidityDays} d`
                        : 'Vigencia std.'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500">Entrega ofertas</p>
                    <p className="mt-0.5 font-mono text-xs font-semibold text-slate-800">
                      {selectedPackage.extractedSpec.submissionDeadline || 'Verificar en SOCE'}
                    </p>
                  </div>
                </div>

                {selectedPackage.extractedSpec.summary && (
                  <p className="mt-4 text-xs leading-relaxed text-slate-700">
                    {selectedPackage.extractedSpec.summary}
                  </p>
                )}

                {/* Alertas críticas (RUP / CPC / DE 461 / Pliego) */}
                {selectedPackage.extractedSpec.criticalAlerts.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Alertas críticas detectadas
                    </p>
                    {selectedPackage.extractedSpec.criticalAlerts.map((alert, idx) => (
                      <div
                        key={idx}
                        className={`rounded-md border px-3 py-2 text-xs ${
                          alert.severity === 'HIGH'
                            ? 'border-ec-red-200 bg-ec-red-50 text-ec-red-700'
                            : alert.severity === 'MEDIUM'
                              ? 'border-amber-200 bg-amber-50 text-amber-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                        }`}
                      >
                        <span className="font-semibold">{alert.title}:</span> {alert.detail}
                      </div>
                    ))}
                  </div>
                )}

                {/* Requisitos resumidos en 2 columnas */}
                <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 md:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-700">
                      Requisitos técnicos y experiencia
                    </p>
                    <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                      {[
                        ...selectedPackage.extractedSpec.technicalRequirements.slice(0, 4),
                        ...selectedPackage.extractedSpec.experienceRequirements.slice(0, 3),
                      ].map((item, idx) => (
                        <li key={idx}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-700">
                      Garantías, forma de pago y evaluación
                    </p>
                    <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                      {selectedPackage.extractedSpec.paymentTerms && (
                        <li>• Pago: {selectedPackage.extractedSpec.paymentTerms}</li>
                      )}
                      {selectedPackage.extractedSpec.requiredGuarantees.slice(0, 3).map((g, idx) => (
                        <li key={`g-${idx}`}>• Garantía: {g}</li>
                      ))}
                      {selectedPackage.extractedSpec.evaluationCriteria.slice(0, 3).map((c, idx) => (
                        <li key={`c-${idx}`}>• Evaluación: {c}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Editor de borradores de anexos */}
              <div className="rounded-lg border border-ec-border bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h4 className="text-sm font-bold text-ec-blue-950">
                      Borradores de Anexos de la Oferta ({editedDrafts.length})
                    </h4>
                    <p className="text-xs text-slate-500">
                      Revisa y completa los campos económicos o técnicos antes de exportar a Word y
                      firmar con FirmaEC.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingDrafts || editedDrafts.length === 0}
                    onClick={() => void handleSaveAnnexDrafts()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-ec-blue-900 bg-white px-3 py-1.5 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    {savingDrafts ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Guardar borradores
                  </button>
                </div>

                {/* Pestañas horizontales de anexos */}
                <div className="mt-3 flex flex-wrap gap-2 border-b border-slate-100 pb-3">
                  {editedDrafts.map((draft) => {
                    const isActive = activeDraft?.id === draft.id;
                    return (
                      <button
                        key={draft.id}
                        type="button"
                        onClick={() => setActiveAnnexId(draft.id)}
                        className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'border-ec-blue-900 bg-ec-blue-900 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {draft.code} · {draft.title.slice(0, 28)}
                        {draft.title.length > 28 ? '…' : ''}
                      </button>
                    );
                  })}
                </div>

                {activeDraft && (
                  <div className="mt-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900">
                        {activeDraft.code} — {activeDraft.title}
                      </span>
                      <span className="text-slate-500">
                        {activeDraft.mandatory ? 'Obligatorio' : 'Opcional'} ·{' '}
                        {activeDraft.requiresFirmaEc
                          ? 'Requiere firma electrónica FirmaEC'
                          : 'Respaldo informativo'}{' '}
                        · Ref. {activeDraft.sourceReference}
                      </span>
                    </div>
                    <textarea
                      rows={12}
                      value={activeDraft.content}
                      onChange={(e) => handleUpdateAnnexContent(activeDraft.id, e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-slate-50/40 p-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-ec-blue-900 focus:bg-white focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ================================================================= */}
      {/* SECCIÓN 3: VERIFICADOR PRE-SOCE DE FIRMA ELECTRÓNICA FIRMAEC      */}
      {/* ================================================================= */}
      <div className="rounded-lg border border-ec-border bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wide text-ec-blue-700">
              Control Pre-Envío SOCE · Inspección Estructural y Criptográfica
            </p>
            <h3 className="mt-1 text-lg font-bold tracking-tight text-ec-blue-950">
              Verificador Pre-SOCE de Firma Electrónica (FirmaEC · .pdf y .zip)
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              Sube un documento PDF firmado o el paquete comprimido (.zip, máx. 15 MB) que vas a
              subir al SOCE. Verificamos presencia de sello digital, integridad de{' '}
              <span className="font-mono">/ByteRange</span> (detecta alteraciones post-firma),
              entidad certificadora acreditada en Ecuador y cumplimiento del tope de 10 MB por archivo.
            </p>
          </div>
          <FileCheck2 className="h-8 w-8 text-ec-blue-900 shrink-0" />
        </div>

        <form
          onSubmit={(e) => void handleVerifyFirmaEc(e)}
          className="mt-4 flex flex-wrap items-end gap-4 border-t border-slate-100 pt-4"
        >
          <div className="min-w-[260px] flex-1">
            <label className="block text-xs font-semibold text-slate-700">
              Archivo firmado (.pdf o .zip, máx. 15 MB)
            </label>
            <input
              type="file"
              accept=".pdf,.zip,application/pdf,application/zip"
              onChange={(e) => void handleFirmaFileChange(e)}
              className="mt-1.5 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs font-medium file:text-slate-700 hover:file:bg-slate-50"
            />
            {firmaFileName && (
              <p className="mt-1 text-xs font-medium text-ec-blue-900">
                Archivo listo para auditar: {firmaFileName}
              </p>
            )}
          </div>

          {selectedPackage && (
            <label className="flex items-center gap-2 pb-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={linkToSelectedPkg}
                onChange={(e) => setLinkToSelectedPkg(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-ec-blue-900"
              />
              Vincular resultado al paquete{' '}
              <span className="font-mono font-semibold">{selectedPackage.soceCode}</span>
            </label>
          )}

          <button
            type="submit"
            disabled={verifyingFirma || !firmaFileBase64}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-ec-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-ec-blue-700 disabled:opacity-50 whitespace-nowrap"
          >
            {verifyingFirma ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Inspeccionando firmas…
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" />
                Verificar firma Pre-SOCE
              </>
            )}
          </button>
        </form>

        {/* Reporte de verificación FirmaEC */}
        {activeFirmaReport && (
          <div className="mt-6 space-y-4 border-t border-ec-border pt-5">
            <div
              className={`rounded-lg border p-4 ${
                activeFirmaReport.verdict === 'READY_FOR_SOCE'
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : activeFirmaReport.verdict === 'WARNINGS'
                    ? 'border-amber-200 bg-amber-50/70'
                    : 'border-ec-red-200 bg-ec-red-50/80'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {activeFirmaReport.verdict === 'READY_FOR_SOCE' ? (
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                  ) : activeFirmaReport.verdict === 'WARNINGS' ? (
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-ec-red-700" />
                  )}
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-900">
                      Dictamen Pre-SOCE:{' '}
                      {activeFirmaReport.verdict === 'READY_FOR_SOCE'
                        ? 'LISTO PARA SUBIR AL SOCE'
                        : activeFirmaReport.verdict === 'WARNINGS'
                          ? 'FIRMADO CON OBSERVACIONES'
                          : 'BLOQUEADO — CORREGIR ANTES DE ENVIAR'}
                    </p>
                    <p className="mt-1 text-xs text-slate-700">{activeFirmaReport.summary}</p>
                    <p className="mt-1 font-mono text-[11px] text-slate-500">
                      Archivo: {activeFirmaReport.packageFileName} · Tipo:{' '}
                      {activeFirmaReport.packageType} · SHA-256:{' '}
                      {activeFirmaReport.packageSha256.slice(0, 16)}…
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
                  <div className="text-right">
                    <p className="text-[10px] uppercase text-slate-500">PDF firmados</p>
                    <p className="text-base font-bold text-emerald-700">
                      {activeFirmaReport.signedPdfCount}/{activeFirmaReport.pdfFilesCount}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase text-slate-500">Sin firma / Alterados</p>
                    <p
                      className={`text-base font-bold ${
                        activeFirmaReport.unsignedPdfCount +
                          activeFirmaReport.invalidOrTamperedCount >
                        0
                          ? 'text-ec-red-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {activeFirmaReport.unsignedPdfCount +
                        activeFirmaReport.invalidOrTamperedCount}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Tabla detallada por archivo */}
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Archivo</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Tamaño</th>
                    <th className="px-3 py-2">CA Ecuador / Integridad</th>
                    <th className="px-3 py-2">Hallazgos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeFirmaReport.files.map((file, idx) => (
                    <tr key={`${file.fileName}-${idx}`} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2.5">
                        <p className="font-medium text-slate-900">{file.fileName}</p>
                        <p className="font-mono text-[10px] text-slate-400">
                          SHA-256 {file.sha256Hash.slice(0, 12)}…
                        </p>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {renderFirmaEcFileStatus(file.status)}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {formatBytes(file.sizeBytes)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        <p className="font-medium">
                          {file.ecuadorCaDetected ||
                            (file.signatureDetected ? 'CA externa / no listada' : '—')}
                        </p>
                        {file.isPdf && file.signatureDetected && (
                          <p className="font-mono text-[10px] text-slate-500">
                            Firmas: {file.signatureCount} · ByteRange:{' '}
                            {file.byteRangeValid ? 'OK' : 'ALTERADO'}
                            {file.signingTimeHint ? ` · ${file.signingTimeHint}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">
                        <ul className="space-y-0.5">
                          {file.findings.map((finding, fIdx) => (
                            <li key={fIdx}>• {finding}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <PackageCheck className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              Nota técnica: esta auditoría verifica la estructura PDF/PKCS#7, integridad de bytes y
              autoridad certificadora embebida. Recuerda confirmar también la vigencia de tu
              certificado .p12 en el aplicativo oficial FirmaEC del MINTEL.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}