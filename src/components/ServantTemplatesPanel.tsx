import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookMarked,
  CheckCircle2,
  Copy,
  FileCode2,
  Layers,
  Save,
  Upload,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import { DOC_TYPES } from '../types/processes.ts';

interface BucketItem {
  variable: string;
  domain: string;
  label: string;
  suggestedClause?: string;
  mappedSource?: string;
}

interface TemplateRecord {
  id: number;
  docType: string;
  name: string;
  isoCode: string | null;
  templateVersion: number;
  isOfficialSercopInalterable: boolean;
  mappedVariables: string[];
  reconciliation: {
    conciledRequired?: BucketItem[];
    missingRequired?: BucketItem[];
    entityCustom?: BucketItem[];
    renderMode?: 'DIRECT_XML_INJECTION' | 'ASSISTED_STRUCTURED_DRAFT';
    structuralNote?: string;
    customMappings?: Record<string, string>;
  };
  updatedAt: string;
}

interface DictionaryItem {
  key: string;
  domain: string;
  label: string;
  example: string;
}

export function ServantTemplatesPanel() {
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [dictionary, setDictionary] = useState<DictionaryItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [savingMap, setSavingMap] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dictSearch, setDictSearch] = useState('');

  // Formulario de carga / nueva versión congelada
  const [docType, setDocType] = useState('INFORME_NECESIDAD');
  const [name, setName] = useState('');
  const [isoCode, setIsoCode] = useState('');
  const [replaceTemplateId, setReplaceTemplateId] = useState<number | null>(null);
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);

  // Mapeos editables de Cubeta 3
  const [customMappingsDraft, setCustomMappingsDraft] = useState<Record<string, string>>({});

  const loadTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/servant/templates');
      const json = (await res.json()) as {
        templates?: TemplateRecord[];
        dictionary?: DictionaryItem[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'No se pudieron cargar los formatos.');
      const list = json.templates ?? [];
      setTemplates(list);
      setDictionary(json.dictionary ?? []);
      if (list.length > 0 && !selectedId) {
        setSelectedId(list[0]!.id);
      }
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error cargando plantillas.',
      });
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedId) ?? templates[0] ?? null,
    [templates, selectedId],
  );

  useEffect(() => {
    if (!selectedTemplate) return;
    setCustomMappingsDraft(selectedTemplate.reconciliation?.customMappings ?? {});
  }, [selectedTemplate]);

  const handleFileChange = (file: File | null) => {
    if (!file) return;
    setFileName(file.name);
    if (!name) {
      setName(file.name.replace(/\.docx$/i, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] || '' : dataUrl;
      setFileBase64(b64);
    };
    reader.readAsDataURL(file);
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!fileBase64 || !name.trim()) {
      setFeedback({ type: 'err', text: 'Selecciona un archivo .docx e indica el nombre del formato.' });
      return;
    }
    setUploading(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/servant/templates/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docType,
          name: name.trim(),
          isoCode: isoCode.trim() || undefined,
          fileBase64,
          replaceTemplateId: replaceTemplateId ?? undefined,
        }),
      });
      const json = (await res.json()) as {
        template?: TemplateRecord;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || 'No se pudo cargar el formato.');

      setName('');
      setIsoCode('');
      setFileBase64(null);
      setFileName(null);
      setReplaceTemplateId(null);
      await loadTemplates();
      if (json.template?.id) setSelectedId(json.template.id);
      setFeedback({
        type: 'ok',
        text: `Formato "${json.template?.name}" cargado (v${json.template?.templateVersion ?? 1}) y conciliado en 3 cubetas. Los expedientes ya iniciados conservan su versión congelada.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error subiendo formato.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSaveCustomMappings = async () => {
    if (!selectedTemplate) return;
    setSavingMap(true);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/servant/templates/${selectedTemplate.id}/mappings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customMappings: customMappingsDraft }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || 'No se pudo guardar el mapeo.');
      await loadTemplates();
      setFeedback({ type: 'ok', text: 'Mapeo libre de campos institucionales guardado.' });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Error guardando mapeos.',
      });
    } finally {
      setSavingMap(false);
    }
  };

  const copyVariable = (variableText: string) => {
    void navigator.clipboard?.writeText(variableText);
    setCopiedKey(variableText);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const filteredDictionary = useMemo(() => {
    const q = dictSearch.trim().toLowerCase();
    if (!q) return dictionary;
    return dictionary.filter(
      (d) =>
        d.key.toLowerCase().includes(q) ||
        d.label.toLowerCase().includes(q) ||
        d.domain.toLowerCase().includes(q),
    );
  }, [dictionary, dictSearch]);

  const bucket1 = selectedTemplate?.reconciliation?.conciledRequired ?? [];
  const bucket2 = selectedTemplate?.reconciliation?.missingRequired ?? [];
  const bucket3 = selectedTemplate?.reconciliation?.entityCustom ?? [];

  return (
    <div className="space-y-8">
      <section className="border-b border-ec-border pb-5">
        <p className="text-xs font-medium text-slate-500">
          Biblioteca Documental · Conciliación Semántica en Tres Cubetas
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-ec-blue-950">
          Formatos y Plantillas
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Sube los formatos institucionales en Word (.docx) de tu entidad. El motor clasifica las variables en tres cubetas, congela la versión por expediente y respeta membretes originales.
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

      {/* Formulario de carga y versionado */}
      <form
        onSubmit={handleUpload}
        className="rounded-lg border border-ec-border bg-white p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-ec-blue-800" />
            <h2 className="text-sm font-semibold text-ec-blue-950">
              Cargar formato institucional (.docx) o publicar nueva versión
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Versionado congelado: actualizar un formato nunca altera expedientes ya convocados
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">Tipo de documento</label>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
              className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 text-xs"
            >
              {DOC_TYPES.map((dt) => (
                <option key={dt.code} value={dt.code}>
                  {dt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Nombre del formato</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. TDR Institucional Servicios 2026"
              className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Código ISO / Gestión Documental</label>
            <input
              type="text"
              value={isoCode}
              onChange={(e) => setIsoCode(e.target.value)}
              placeholder="Ej. FOR-CP-012"
              className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border px-3 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Nueva versión de (opcional)</label>
            <select
              value={replaceTemplateId ?? ''}
              onChange={(e) => setReplaceTemplateId(e.target.value ? Number(e.target.value) : null)}
              className="mt-1 min-h-[38px] w-full rounded-md border border-ec-border bg-white px-2.5 text-xs"
            >
              <option value="">Formato nuevo (v1)</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} (actual v{t.templateVersion})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-ec-blue-300 bg-ec-blue-50/40 px-4 py-2 text-xs font-semibold text-ec-blue-900 hover:bg-ec-blue-50">
            <FileCode2 className="h-4 w-4" />
            <span>{fileName ? `Archivo listo: ${fileName}` : 'Seleccionar archivo Word (.docx)'}</span>
            <input
              type="file"
              accept=".docx"
              className="hidden"
              onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
            />
          </label>

          <button
            type="submit"
            disabled={uploading || !fileBase64}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-md bg-ec-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-ec-blue-800 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{uploading ? 'Conciliando...' : 'Cargar y conciliar variables'}</span>
          </button>
        </div>
      </form>

      {/* Catálogo + Visor de 3 Cubetas Semánticas */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-ec-border bg-white lg:col-span-4">
          <div className="border-b border-ec-border px-4 py-3">
            <h2 className="text-sm font-semibold text-ec-blue-950">Catálogo disponible</h2>
          </div>
          {loading ? (
            <div className="p-4 space-y-2">
              <div className="h-12 animate-pulse rounded bg-slate-100" />
              <div className="h-12 animate-pulse rounded bg-slate-100" />
            </div>
          ) : templates.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">Sin formatos registrados todavía.</p>
          ) : (
            <ul className="divide-y divide-ec-border">
              {templates.map((tpl) => (
                <li key={tpl.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(tpl.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      selectedTemplate?.id === tpl.id
                        ? 'bg-ec-blue-50 text-ec-blue-950'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-mono font-semibold">v{tpl.templateVersion}</span>
                      <span>{tpl.docType}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs font-semibold text-slate-900">{tpl.name}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {tpl.reconciliation?.conciledRequired?.length ?? 0} conciliados ·{' '}
                      {tpl.reconciliation?.missingRequired?.length ?? 0} faltantes ·{' '}
                      {tpl.reconciliation?.entityCustom?.length ?? 0} propios
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 3 Cubetas Semánticas */}
        <div className="space-y-4 lg:col-span-8">
          {selectedTemplate && (
            <div className="rounded-lg border border-ec-border bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-ec-border pb-3">
                <div>
                  <h3 className="text-sm font-bold text-ec-blue-950">
                    {selectedTemplate.name} (Versión {selectedTemplate.templateVersion})
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Modo de renderizado:{' '}
                    <strong>
                      {selectedTemplate.reconciliation?.renderMode === 'ASSISTED_STRUCTURED_DRAFT'
                        ? 'Borrador Estructurado Asistido'
                        : 'Inyección Directa OOXML (.docx)'}
                    </strong>
                    {selectedTemplate.reconciliation?.structuralNote
                      ? ` · ${selectedTemplate.reconciliation.structuralNote}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                {/* Cubeta 1 */}
                <div className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    <span>1. Obligatorios Conciliados ({bucket1.length})</span>
                  </div>
                  <p className="mt-1 text-[11px] text-emerald-800">
                    Se autocompletan desde la Fuente Única de Verdad.
                  </p>
                  <ul className="mt-2.5 space-y-1.5 text-xs">
                    {bucket1.length === 0 ? (
                      <li className="text-slate-500">Ninguno detectado todavía.</li>
                    ) : (
                      bucket1.map((b) => (
                        <li key={b.variable} className="rounded bg-white px-2 py-1.5 border border-emerald-100">
                          <span className="block font-mono text-[11px] font-semibold text-ec-blue-900">
                            {b.variable}
                          </span>
                          <span className="text-[11px] text-slate-600">{b.label}</span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>

                {/* Cubeta 2 */}
                <div className="rounded-md border border-amber-200 bg-amber-50/40 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-700" />
                    <span>2. Obligatorios Faltantes ({bucket2.length})</span>
                  </div>
                  <p className="mt-1 text-[11px] text-amber-800">
                    Alerta preventiva CGE: sugerencias para incorporar al formato.
                  </p>
                  <ul className="mt-2.5 space-y-1.5 text-xs">
                    {bucket2.length === 0 ? (
                      <li className="text-emerald-800 font-medium">Sin omisiones obligatorias.</li>
                    ) : (
                      bucket2.map((b) => (
                        <li key={b.variable} className="rounded bg-white px-2 py-1.5 border border-amber-100">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-[11px] font-semibold text-amber-900">
                              {b.variable}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyVariable(b.suggestedClause || b.variable)}
                              className="text-[11px] text-ec-blue-800 hover:underline"
                            >
                              Copiar
                            </button>
                          </div>
                          <span className="block text-[11px] text-slate-600">
                            {b.suggestedClause || b.label}
                          </span>
                        </li>
                      ))
                    )}
                  </ul>
                </div>

                {/* Cubeta 3 */}
                <div className="rounded-md border border-ec-border bg-slate-50/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ec-blue-950">
                    <Layers className="h-4 w-4 text-ec-blue-800" />
                    <span>3. Propios Institución ({bucket3.length})</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">
                    Mapeo libre para variables específicas de tu entidad.
                  </p>
                  <ul className="mt-2.5 space-y-2 text-xs">
                    {bucket3.length === 0 ? (
                      <li className="text-slate-500">Sin variables personalizadas detectadas.</li>
                    ) : (
                      bucket3.map((b) => {
                        const clean = b.variable.replace(/^\{\{|\}\}$/g, '').trim();
                        return (
                          <li key={b.variable} className="rounded bg-white p-2 border border-ec-border">
                            <span className="block font-mono text-[11px] font-semibold text-slate-800">
                              {b.variable}
                            </span>
                            <input
                              type="text"
                              value={customMappingsDraft[clean] ?? b.mappedSource ?? ''}
                              onChange={(e) =>
                                setCustomMappingsDraft((prev) => ({
                                  ...prev,
                                  [clean]: e.target.value,
                                }))
                              }
                              placeholder="Valor o campo origen..."
                              className="mt-1 w-full rounded border border-ec-border px-2 py-1 text-[11px]"
                            />
                          </li>
                        );
                      })
                    )}
                  </ul>
                  {bucket3.length > 0 && (
                    <button
                      type="button"
                      disabled={savingMap}
                      onClick={() => void handleSaveCustomMappings()}
                      className="mt-3 inline-flex items-center gap-1 rounded bg-ec-blue-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-ec-blue-800"
                    >
                      <Save className="h-3 w-3" />
                      <span>{savingMap ? 'Guardando...' : 'Guardar mapeos'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Diccionario Estandarizado de Variables en 6 Dominios */}
          <div className="rounded-lg border border-ec-border bg-white p-5">
            <div className="flex flex-col gap-2 border-b border-ec-border pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <BookMarked className="h-4 w-4 text-ec-blue-800" />
                <h3 className="text-sm font-semibold text-ec-blue-950">
                  Diccionario de Variables del Sistema (6 Dominios)
                </h3>
              </div>
              <input
                type="search"
                value={dictSearch}
                onChange={(e) => setDictSearch(e.target.value)}
                placeholder="Filtrar variable o dominio..."
                className="min-h-[34px] rounded-md border border-ec-border px-3 text-xs sm:w-64"
              />
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {filteredDictionary.map((item) => {
                const token = `{{${item.key}}}`;
                return (
                  <div
                    key={item.key}
                    className="flex items-start justify-between gap-2 rounded border border-ec-border bg-slate-50/40 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="block font-mono text-[11px] font-semibold text-ec-blue-900 truncate">
                        {token}
                      </span>
                      <span className="block text-[11px] text-slate-700">{item.label}</span>
                      <span className="block text-[10px] text-slate-500">{item.domain}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyVariable(token)}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-ec-border bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedKey === token ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}