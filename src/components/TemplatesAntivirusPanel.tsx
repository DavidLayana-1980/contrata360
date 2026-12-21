import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FileUp,
  Info,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { WorkspaceBootstrap } from '../types/workspace.ts';
import {
  DOC_TYPES,
  type AntivirusFinding,
  type DocumentTemplateItem,
  type StandardTemplateVariable,
} from '../types/processes.ts';

interface TemplatesAntivirusPanelProps {
  data: WorkspaceBootstrap;
}

interface ScanPreviewResult {
  status: 'PASS' | 'WARN' | 'FAIL';
  extractedVariables: string[];
  findings: AntivirusFinding[];
  extractedPreview: string;
}

function renderAntivirusStatus(status: 'PASS' | 'WARN' | 'FAIL') {
  if (status === 'FAIL') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <AlertOctagon className="h-3.5 w-3.5" />
        BLOQUEADA (Derogada 2025/26)
      </span>
    );
  }
  if (status === 'WARN') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <AlertTriangle className="h-3.5 w-3.5" />
        ADVERTENCIA (Revisar)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
      <CheckCircle2 className="h-3.5 w-3.5" />
      APROBADA (Conforme)
    </span>
  );
}

export function TemplatesAntivirusPanel({ data }: TemplatesAntivirusPanelProps) {
  const activeOrgId = data.activeContext.activeOrgId;

  const [templates, setTemplates] = useState<DocumentTemplateItem[]>([]);
  const [standardVars, setStandardVars] = useState<StandardTemplateVariable[]>([]);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [docType, setDocType] = useState('INFORME_NECESIDAD');
  const [isoCode, setIsoCode] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [rawText, setRawText] = useState('');

  const [previewScan, setPreviewScan] = useState<ScanPreviewResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = activeOrgId ? `?orgId=${activeOrgId}` : '';
      const res = await authFetch(`/api/processes/templates${qs}`);
      const payload = (await res.json()) as {
        templates?: DocumentTemplateItem[];
        standardVariables?: StandardTemplateVariable[];
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudieron cargar las plantillas.');
      setTemplates(payload.templates ?? []);
      setStandardVars(payload.standardVariables ?? []);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando plantillas.');
    } finally {
      setLoading(false);
    }
  }, [activeOrgId]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setErrorMsg(null);
    setPreviewScan(null);
    if (!file) {
      setFileName(null);
      setFileBase64(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.docx')) {
      setErrorMsg('Solo se admiten archivos Microsoft Word (.docx).');
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setErrorMsg('El archivo .docx excede el límite máximo de 3 MB.');
      return;
    }

    setFileName(file.name);
    if (!name) {
      setName(file.name.replace(/\.docx$/i, ''));
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64Part = result.includes(',') ? result.split(',')[1] : result;
      setFileBase64(base64Part);
    };
    reader.readAsDataURL(file);
  };

  const handleRunPreviewScan = async () => {
    setScanning(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch('/api/processes/templates/scan-preview', {
        method: 'POST',
        body: JSON.stringify({
          docType,
          fileBase64: fileBase64 || undefined,
          rawText: !fileBase64 ? rawText : undefined,
        }),
      });
      const payload = (await res.json()) as { scan?: ScanPreviewResult; error?: string };
      if (!res.ok) throw new Error(payload.error || 'Error ejecutando el Antivirus Normativo.');
      setPreviewScan(payload.scan ?? null);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo analizar la plantilla.');
    } finally {
      setScanning(false);
    }
  };

  const handleSaveTemplate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await authFetch('/api/processes/templates', {
        method: 'POST',
        body: JSON.stringify({
          organizationId: activeOrgId,
          docType,
          name,
          isoCode: isoCode || null,
          fileName: fileName || undefined,
          fileBase64: fileBase64 || undefined,
          rawText: !fileBase64 ? rawText : undefined,
        }),
      });
      const payload = (await res.json()) as {
        template?: DocumentTemplateItem;
        scan?: ScanPreviewResult;
        error?: string;
      };
      if (!res.ok) throw new Error(payload.error || 'No se pudo guardar la plantilla.');

      setPreviewScan(payload.scan ?? null);
      setSuccessMsg(
        `Plantilla "${payload.template?.name}" registrada con resultado Antivirus: ${payload.template?.antivirusStatus}.`,
      );
      setName('');
      setIsoCode('');
      setFileName(null);
      setFileBase64(null);
      setRawText('');
      await loadTemplates();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Error guardando plantilla.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Plantillas Institucionales (.docx) y Antivirus Normativo
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Conserva tus formatos institucionales con membrete y código ISO. El Antivirus Normativo
          detecta automáticamente procedimientos derogados (Menor Cuantía, Cotización, Lista Corta,
          fórmula PIE) y mapea tus variables <code className="font-mono">{'{{variable}}'}</code>.
        </p>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <form
          onSubmit={(e) => void handleSaveTemplate(e)}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7"
        >
          <div className="flex items-center gap-2">
            <FileUp className="h-4 w-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Cargar o analizar plantilla institucional
            </h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Nombre de la plantilla
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Informe de Necesidad EP-Agua"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Tipo de documento</label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {DOC_TYPES.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Código ISO / Gestión Documental (opcional)
              </label>
              <input
                type="text"
                value={isoCode}
                onChange={(e) => setIsoCode(e.target.value)}
                placeholder="FOR-CP-012-v3"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">
                Archivo Word institucional (.docx, máx. 3 MB)
              </label>
              <input
                type="file"
                accept=".docx"
                onChange={handleFileChange}
                className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-800 hover:file:bg-slate-100"
              />
              {fileName && (
                <p className="mt-1 font-mono text-[11px] text-emerald-700">
                  Cargado: {fileName}
                </p>
              )}
            </div>
          </div>

          {!fileBase64 && (
            <div>
              <label className="block text-xs font-medium text-slate-700">
                O pega aquí el texto de tu formato para probar el Antivirus Normativo
              </label>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Ej. INFORME DE NECESIDAD · Expediente {{process_code}} · CPC {{cpc_code}} · Presupuesto {{budget_usd}}…"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={scanning || (!fileBase64 && !rawText.trim())}
              onClick={() => void handleRunPreviewScan()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
            >
              <ShieldAlert className="h-4 w-4" />
              {scanning ? 'Analizando…' : 'Ejecutar Antivirus (Vista previa)'}
            </button>
            <button
              type="submit"
              disabled={saving || !activeOrgId || (!fileBase64 && !rawText.trim())}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" />
              {saving ? 'Guardando…' : 'Guardar plantilla en entidad'}
            </button>
          </div>

          {!activeOrgId && (
            <p className="text-xs text-amber-700">
              Para guardar plantillas propias, selecciona una Entidad Contratante en el menú
              izquierdo (puedes probar el Antivirus en vista previa en cualquier momento).
            </p>
          )}
        </form>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900">
            Dictamen del Antivirus Normativo
          </h2>
          {!previewScan ? (
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              Sube un archivo <code className="font-mono">.docx</code> o pega texto y pulsa{' '}
              <strong>Ejecutar Antivirus</strong> para detectar en segundos cláusulas derogadas
              (Menor Cuantía, Cotización, Lista Corta, pertinencia previa CGE, fórmula 0,0000002 del
              PIE) y verificar variables dinámicas.
            </p>
          ) : (
            <div className="mt-3 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                {renderAntivirusStatus(previewScan.status)}
                <p className="mt-1 font-mono text-xs text-slate-500">
                  Variables detectadas ({previewScan.extractedVariables.length}):{' '}
                  {previewScan.extractedVariables.length > 0
                    ? previewScan.extractedVariables.map((v) => `{{${v}}}`).join(', ')
                    : 'Ninguna'}
                </p>
              </div>

              {previewScan.findings.length === 0 ? (
                <p className="text-xs text-emerald-700">
                  Sin hallazgos críticos ni advertencias contra la LOSNCP 2025/2026 y DE 461.
                </p>
              ) : (
                <ul className="space-y-3">
                  {previewScan.findings.map((f, idx) => (
                    <li key={`${f.code}-${idx}`} className="text-xs">
                      <p
                        className={`flex items-center gap-1.5 font-semibold ${
                          f.severity === 'FAIL'
                            ? 'text-red-700'
                            : f.severity === 'WARN'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {f.severity === 'FAIL' ? (
                          <AlertOctagon className="h-3.5 w-3.5 shrink-0" />
                        ) : f.severity === 'WARN' ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <Info className="h-3.5 w-3.5 shrink-0" />
                        )}
                        {f.code}
                      </p>
                      <p className="mt-0.5 text-slate-700">{f.message}</p>
                      {f.citation && (
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500">{f.citation}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          Biblioteca de plantillas disponibles (Base oficial + Institucionales)
        </h2>
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-4 py-3">Plantilla</th>
                <th className="px-4 py-3">Origen / ISO</th>
                <th className="px-4 py-3">Antivirus Normativo</th>
                <th className="px-4 py-3">Variables mapeadas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-slate-500">
                    Cargando plantillas…
                  </td>
                </tr>
              ) : (
                templates.map((tpl) => (
                  <tr key={tpl.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{tpl.name}</p>
                      <p className="text-xs text-slate-500">{tpl.docType}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {tpl.organizationId ? 'Institucional' : 'Base del sistema'}
                      {tpl.isoCode ? ` · ${tpl.isoCode}` : ''}
                    </td>
                    <td className="px-4 py-3">
                      {renderAntivirusStatus(tpl.antivirusStatus)}
                      {tpl.antivirusFindings.length > 0 && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          {tpl.antivirusFindings.length} hallazgo(s):{' '}
                          {tpl.antivirusFindings[0].code}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                      {tpl.mappedVariables.length > 0
                        ? tpl.mappedVariables.slice(0, 6).map((v) => `{{${v}}}`).join(', ') +
                          (tpl.mappedVariables.length > 6
                            ? ` (+${tpl.mappedVariables.length - 6})`
                            : '')
                        : 'Sin variables dinámicas'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <FileCode2 className="h-4 w-4 text-slate-700" />
          <h2 className="text-sm font-semibold text-slate-900">
            Diccionario de variables para tus formatos Word (.docx)
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Inserta cualquiera de estas etiquetas en tu formato institucional Word. Al generar el
          documento desde un expediente, se reemplazarán conservando tu membrete y estilos.
        </p>
        <div className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {standardVars.map((v) => (
            <div key={v.key} className="border-b border-slate-100 pb-2 text-xs">
              <code className="font-mono font-semibold text-slate-900">{`{{${v.key}}}`}</code>
              <p className="text-slate-600">{v.label}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}