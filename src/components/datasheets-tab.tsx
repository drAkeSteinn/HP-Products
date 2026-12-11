'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { ProductFieldsForm } from '@/components/product-fields-form';
import { IdentificationFields } from '@/components/identification-fields';
import { SpecsMatcher, type SpecFieldRef } from '@/components/specs-matcher';
import { PdfViewer, type PdfHighlight } from '@/components/pdf-viewer';
import { getDefaultProductData, getFieldLabel, getMissingRequiredFields } from '@/lib/fields';
import { MATCHABLE_FIELDS } from '@/lib/spec-match';
import { fieldColor } from '@/lib/field-colors';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  RefreshCw,
  FileText,
  Sparkles,
  Save,
  CloudUpload,
  Loader2,
  FileUp,
  ScrollText,
  Trash2,
  FolderOpen,
  ClipboardList,
  ListChecks,
  Wand2,
  CircleAlert,
  FileCheck2,
} from 'lucide-react';

interface DatasheetItem {
  id: string;
  filename: string;
  originalName: string;
  size: number;
  createdAt: string;
  product: { id: string; sku: string | null; name: string | null } | null;
}

interface ExtMeta {
  page: number;
  quote: string;
}

const XPORT = '';

export function DatasheetsTab() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Datasheet list + selection
  const [datasheets, setDatasheets] = useState<DatasheetItem[]>([]);
  const [folder, setFolder] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [listLoading, setListLoading] = useState(true);

  // Form data (temporal until saved)
  const [formData, setFormData] = useState<Record<string, string>>(getDefaultProductData());
  const [filledIds, setFilledIds] = useState<Set<string>>(new Set());
  const [hasChanges, setHasChanges] = useState(false);
  const [savedProductId, setSavedProductId] = useState<string | null>(null);
  const [isPublished, setIsPublished] = useState(false);

  // Extraction metadata (page/quote per field) → PDF highlights
  const [extractMeta, setExtractMeta] = useState<Record<string, ExtMeta>>({});

  // Spec standardization: seed values + run key for the matcher panel
  const [matchSeed, setMatchSeed] = useState<Record<string, string>>({});
  const [matchSeedKey, setMatchSeedKey] = useState(0);

  // Loading states
  const [isUploading, setIsUploading] = useState(false);
  const [isResyncing, setIsResyncing] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);

  const selected = datasheets.find((d) => d.id === selectedId) || null;

  const loadDatasheets = useCallback(async () => {
    setListLoading(true);
    try {
      const data = await apiFetch<{ success: boolean; datasheets: DatasheetItem[]; folder?: string }>(
        `/api/datasheets${XPORT}`
      );
      if (data.success) {
        setDatasheets(data.datasheets || []);
        setFolder(data.folder || '');
      }
    } catch (err) {
      console.error('Error loading datasheets:', err);
    } finally {
      setListLoading(false);
    }
  }, []);

  /** Raw values of the 5 standardizable fields, used as matcher seed. */
  const buildSeed = (data: Record<string, string>): Record<string, string> =>
    Object.fromEntries(MATCHABLE_FIELDS.map((f) => [f, data[f] || '']));

  useEffect(() => {
    loadDatasheets();
  }, [loadDatasheets]);

  // When selection changes, load linked product data (if any)
  useEffect(() => {
    setExtractMeta({});
    setMatchSeed({});
    setMatchSeedKey(0);
    if (!selectedId) {
      setFormData(getDefaultProductData());
      setFilledIds(new Set());
      setSavedProductId(null);
      setIsPublished(false);
      setHasChanges(false);
      return;
    }
    const ds = datasheets.find((d) => d.id === selectedId);
    if (ds?.product) {
      loadLinkedProduct(ds.product.id);
    } else {
      setFormData(getDefaultProductData());
      setFilledIds(new Set());
      setSavedProductId(null);
      setIsPublished(false);
      setHasChanges(false);
    }
  }, [selectedId]);

  const loadLinkedProduct = async (productId: string) => {
    try {
      const data = await apiFetch<{ success: boolean; product?: { id: string; data: string; published: boolean } }>(
        `/api/products/${productId}${XPORT}`
      );
      if (data.success && data.product) {
        const productData = JSON.parse(data.product.data || '{}');
        setFormData(productData);
        setSavedProductId(data.product.id);
        setIsPublished(data.product.published);
        setFilledIds(new Set());
        setHasChanges(false);
        // Offer standardization for the values already stored
        setMatchSeed(buildSeed(productData));
        setMatchSeedKey((k) => k + 1);
      }
    } catch (err) {
      console.error('Error loading linked product:', err);
    }
  };

  const handleUpload = async (file: File) => {
    if (!file) return;
    setIsUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const data = await apiFetch<{ success: boolean; datasheet: DatasheetItem }>(
        `/api/datasheets${XPORT}`,
        { method: 'POST', body: fd }
      );
      if (!data.success) throw new Error('Error al subir');
      toast({
        title: 'Ficha técnica subida',
        description: `${file.name} — guardada en la carpeta datasheets`,
      });
      await loadDatasheets();
      setSelectedId(data.datasheet.id);
    } catch (err) {
      toast({
        title: 'Error al subir archivo',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResync = async () => {
    setIsResyncing(true);
    try {
      const data = await apiFetch<{ success: boolean; message: string }>(
        `/api/datasheets/resync${XPORT}`,
        { method: 'POST' }
      );
      if (!data.success) throw new Error('Error al sincronizar');
      toast({
        title: 'Carpeta sincronizada',
        description: data.message,
      });
      await loadDatasheets();
    } catch (err) {
      toast({
        title: 'Error al sincronizar carpeta',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsResyncing(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const data = await apiFetch<{ success: boolean; message: string }>(
        `/api/datasheets/${id}${XPORT}`,
        { method: 'DELETE' }
      );
      if (!data.success) throw new Error('Error al eliminar');
      toast({ title: 'Ficha técnica eliminada', description: data.message });
      if (selectedId === id) setSelectedId('');
      await loadDatasheets();
    } catch (err) {
      toast({
        title: 'Error al eliminar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    }
  };

  // PDF highlights built from extraction metadata (page + quote per field)
  const highlights: PdfHighlight[] = useMemo(() => {
    const out: PdfHighlight[] = [];
    for (const [fieldId, m] of Object.entries(extractMeta)) {
      const text = m.quote?.trim() || formData[fieldId]?.trim();
      if (!text) continue;
      out.push({
        fieldId,
        label: getFieldLabel(fieldId),
        text,
        value: formData[fieldId]?.trim() || undefined,
        color: fieldColor(fieldId),
        page: m.page && m.page > 0 ? m.page : undefined,
      });
    }
    return out;
  }, [extractMeta, formData]);

  const handleExtract = async () => {
    if (!selectedId) return;
    setIsExtracting(true);
    try {
      const data = await apiFetch<{
        success: boolean;
        data: Record<string, string>;
        meta?: Record<string, ExtMeta>;
        model?: string;
        error?: string;
      }>(`/api/datasheets/${selectedId}/extract${XPORT}`, { method: 'POST' });
      if (!data.success) throw new Error(data.error || 'Error en la extracción');

      // Merge extracted values into current form; track which fields were filled
      const extracted = data.data as Record<string, string>;
      const newFilled = new Set<string>();
      setFormData((prev) => {
        const next = { ...prev };
        for (const [key, value] of Object.entries(extracted)) {
          if (value && String(value).trim()) {
            next[key] = String(value);
            newFilled.add(key);
          }
        }
        return next;
      });
      setFilledIds(newFilled);
      setHasChanges(true);
      setExtractMeta(data.meta || {});

      // Hand the extracted values to the matcher panel — it searches the
      // global specs DB and auto-completes the standardized composed values.
      setMatchSeed(buildSeed(extracted));
      setMatchSeedKey((k) => k + 1);

      toast({
        title: 'Datos extraídos',
        description: `${newFilled.size} campos llenados con ${data.model || 'el modelo'}`,
      });
    } catch (err) {
      toast({
        title: 'Error al extraer datos',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsExtracting(false);
    }
  };

  /** The matcher found/selected a global DB row → write the composed value.
   *
   * IMPORTANT: the auto-match re-runs when a saved product is loaded from a
   * datasheet. If the composed value is identical to what is already stored
   * (the usual case), the form must NOT be marked dirty — otherwise the sync
   * button would be blocked right after loading. Only real value/reference
   * changes count as unsaved changes.
   */
  const formDataRef = useRef(formData);
  useEffect(() => {
    formDataRef.current = formData;
  }, [formData]);

  const handleSpecApply = useCallback(
    (fieldId: string, composed: string, ref: SpecFieldRef | null) => {
      const prev = formDataRef.current;
      let refs: Record<string, unknown> = {};
      try {
        refs = prev._specsRef ? JSON.parse(prev._specsRef) : {};
      } catch {
        refs = {};
      }
      // Refs are compared in a canonical form: the screen parts array used to
      // be persisted in network-completion order, so a plain JSON.stringify
      // comparison would flag identical data as changed on every load.
      const canonRef = (r: unknown): string => {
        if (r == null || typeof r !== 'object') return JSON.stringify(r ?? null);
        const obj = { ...(r as Record<string, unknown>) };
        if (Array.isArray(obj.parts)) {
          obj.parts = [...(obj.parts as Record<string, unknown>[])]
            .map((p) => ({ ...p }))
            .sort((a, b) => String(a.label ?? '').localeCompare(String(b.label ?? '')));
        }
        return JSON.stringify(obj);
      };
      const beforeRef = canonRef(refs[fieldId] ?? null);
      if (ref) refs[fieldId] = ref;
      else delete refs[fieldId];
      const afterRef = canonRef(refs[fieldId] ?? null);

      const valueChanged = (prev[fieldId] || '') !== composed;
      const refChanged = beforeRef !== afterRef;
      if (!valueChanged && !refChanged) return; // identical → keep the form clean

      const next = { ...prev, [fieldId]: composed, _specsRef: JSON.stringify(refs) };
      formDataRef.current = next;
      setFormData(next);
      setHasChanges(true);
    },
    []
  );

  const handleFieldChange = (id: string, value: string) => {
    setFormData((prev) => ({ ...prev, [id]: value }));
    setHasChanges(true);
  };

  /**
   * Persist the form into the local DB (create or update). Returns the saved
   * product id, or null when validation/save failed (toast already shown).
   */
  const persistProduct = async (): Promise<string | null> => {
    const sku = formData.sku?.trim();
    const nombre = formData.nombre?.trim();
    if (!sku && !nombre) {
      toast({
        title: 'Datos insuficientes',
        description: 'Se requiere al menos SKU o Nombre del producto para guardar',
        variant: 'destructive',
      });
      return null;
    }

    setIsSaving(true);
    try {
      const payload = {
        sku,
        name: nombre,
        data: formData,
        datasheetId: selectedId || undefined,
        rowId: undefined, // Row ID is filled by an external system
      };

      let data;
      if (savedProductId) {
        data = await apiFetch(`/api/products/${savedProductId}${XPORT}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        data = await apiFetch(`/api/products${XPORT}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }
      if (!data.success) throw new Error(data.error || 'Error al guardar');

      setSavedProductId(data.product.id);
      setHasChanges(false);
      await loadDatasheets();
      return data.product.id as string;
    } catch (err) {
      toast({
        title: 'Error al guardar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  /** 1) Save the equipo locally, so afterwards it can be synchronized. */
  const handleSave = async () => {
    const isNew = !savedProductId;
    const id = await persistProduct();
    if (id) {
      toast({
        title: isNew ? 'Equipo guardado' : 'Cambios guardados',
        description: 'El equipo quedó guardado. Ya puedes sincronizarlo.',
      });
    }
  };

  /**
   * 2) Synchronize the equipo with the catalog. Rules:
   *  - The equipo MUST be saved locally first (never auto-save here): an
   *    extracted-but-unsaved equipo cannot be synchronized.
   *  - EVERY field must be filled (only Color, Batería and URL de imagen are
   *    optional) — empty required fields block the sync.
   *  - The server pulls the catalog first (getdata), verifies there is no
   *    other equipo with the same Modelo + No. de parte, and only then sends
   *    it. If it already exists, nothing is uploaded.
   */
  const handleSync = async () => {
    if (!savedProductId) {
      toast({
        title: 'Guarda el equipo primero',
        description:
          'Un equipo con datos sin guardar no se puede sincronizar. Primero guárdalo y después sincronízalo.',
        variant: 'destructive',
      });
      return;
    }
    if (hasChanges) {
      toast({
        title: 'Hay cambios sin guardar',
        description: 'Guarda los cambios antes de sincronizar.',
        variant: 'destructive',
      });
      return;
    }
    if (missingRequired.length > 0) {
      toast({
        title: 'Faltan campos obligatorios',
        description: `No se puede sincronizar con campos vacíos: ${missingLabels.join(', ')}. Solo Color, Batería y URL de imagen son opcionales.`,
        variant: 'destructive',
      });
      return;
    }
    setIsPublishing(true);
    try {
      const data = await apiFetch<{
        success: boolean;
        message?: string;
        hint?: string;
        duplicate?: boolean;
        missingFields?: string[];
      }>(`/api/products/${savedProductId}/publish${XPORT}`, { method: 'POST' });
      if (!data.success) {
        toast({
          title: data.duplicate
            ? 'El equipo ya está registrado'
            : data.missingFields?.length
              ? 'Faltan campos obligatorios'
              : 'No se pudo sincronizar',
          description: `${data.message || 'Error desconocido'}${data.hint ? ` — ${data.hint}` : ''}`,
          variant: 'destructive',
        });
        return;
      }
      setIsPublished(true);
      toast({
        title: 'Equipo sincronizado',
        description: `${data.message}${data.hint ? ` — ${data.hint}` : ''}`,
      });
    } catch (err) {
      toast({
        title: 'Error al sincronizar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsPublishing(false);
    }
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const filledCount = filledIds.size;
  const nonEmptyCount = Object.entries(formData).filter(
    ([k, v]) => k !== '_specsRef' && k !== '_global' && k !== '_row' && v && String(v).trim()
  ).length;
  const standardizedCount = (() => {
    try {
      return Object.keys(JSON.parse(formData._specsRef || '{}')).length;
    } catch {
      return 0;
    }
  })();

  // Required-fields rule (user requirement): EVERY field must be filled to
  // sync to the global BD — only Color, Batería and URL de imagen are
  // optional. Empty required fields disable the Sincronizar button.
  const missingRequired = useMemo(() => getMissingRequiredFields(formData), [formData]);
  const missingIds = useMemo(() => new Set(missingRequired.map((f) => f.id)), [missingRequired]);
  const missingLabels = missingRequired.map((f) => f.label);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.1fr] gap-6 lg:h-[calc(100vh-214px)] lg:min-h-[560px]">
      {/* ─── Left column: STEP 3 (extracción con IA) + visor del PDF — estática ─── */}
      <div className="space-y-4 min-w-0 flex flex-col lg:overflow-hidden">
        {/* STEP 3 — extracción con IA (encima del visor) */}
        <div className="rounded-lg border bg-muted/30 p-4 space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-hp-blue" />
                3 · Extracción con IA
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Lee la ficha técnica (paso 2) y llena los campos de la derecha automáticamente.
                Sin ficha también puedes llenar todo manualmente.
              </p>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex shrink-0">
                  <Button
                    onClick={handleExtract}
                    disabled={!selectedId || isExtracting}
                    className="gap-2 shrink-0 h-10"
                  >
                    {isExtracting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {isExtracting ? 'Extrayendo...' : 'Extraer datos'}
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-[260px] text-xs leading-relaxed">
                {selectedId
                  ? 'Lee la ficha técnica del paso 2 y llena los campos de la derecha con IA'
                  : 'Selecciona o sube una ficha técnica en el paso 2 para poder extraer'}
              </TooltipContent>
            </Tooltip>
          </div>
          {filledCount > 0 && (
            <p className="text-xs text-green-700 font-medium">
              {filledCount} campos llenados por la IA
              {standardizedCount > 0 && ` · ${standardizedCount} estandarizados`}
            </p>
          )}
          {highlights.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Los valores encontrados se resaltan en el PDF con un color por campo.
            </p>
          )}
        </div>

        {/* PDF viewer — ocupa la altura restante de la columna estática */}
        <div className="rounded-lg border bg-muted/20 overflow-hidden flex flex-col flex-1 min-h-[300px]">
          {selected ? (
            <div className="flex flex-col flex-1 min-h-0">
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b bg-muted/40 shrink-0">
                <span className="text-sm font-medium truncate flex items-center gap-1.5">
                  <FileText className="h-4 w-4 shrink-0" />
                  {selected.originalName}
                </span>
                <Badge variant="outline" className="text-xs shrink-0">
                  {formatSize(selected.size)}
                </Badge>
              </div>
              <PdfViewer
                key={selected.id}
                src={`/api/datasheets/${selected.id}/file${XPORT}`}
                highlights={highlights}
                fill
                className="flex-1 min-h-0"
              />
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <ScrollText className="h-12 w-12 opacity-40" />
              <p className="text-sm">Selecciona o sube una ficha técnica para verla aquí</p>
            </div>
          )}
        </div>
      </div>

      {/* ─── Right column: STEP 1 (identificación) + STEP 2 (ficha PDF) + campos — único scroll ─── */}
      <div className="space-y-4 min-w-0 lg:overflow-y-auto lg:pr-2 custom-scrollbar">
        {/* STEP 1 — identification (catalog fields, alien to the extraction) */}
        <div className="rounded-lg border">
          <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/40">
            <span className="text-sm font-semibold flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-hp-blue" />
              1 · Identificación del equipo
            </span>
            <span className="text-xs text-muted-foreground hidden sm:block">
              Marca · Categoría · Familia · Temporada · Gamer
            </span>
          </div>
          <div className="p-4">
            <p className="text-xs text-muted-foreground leading-relaxed mb-4">
              Datos de catálogo — se llenan primero y son ajenos a la extracción.
              La familia se filtra según la marca y la categoría elegidas.
            </p>
            <IdentificationFields
              data={formData}
              onChange={handleFieldChange}
              disabled={isExtracting}
              missingIds={missingIds}
            />
          </div>
        </div>

        {/* STEP 2 — ficha técnica (PDF): justo debajo de "Identificación del equipo" (Gamer) */}
        <div className="rounded-lg border">
          <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/40">
            <span className="text-sm font-semibold flex items-center gap-2">
              <FileText className="h-4 w-4 text-hp-blue" />
              2 · Ficha técnica (PDF)
              <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
                opcional
              </Badge>
            </span>
            <span className="text-xs text-muted-foreground hidden sm:block">
              El paso 3 la usa, pero no es obligatoria
            </span>
          </div>
          <div className="p-4 space-y-3">
            <p className="text-xs text-muted-foreground leading-relaxed">
              Sube o selecciona la ficha técnica del equipo. <strong>No es obligatoria</strong> — si
              no tienes ficha, llena los datos manualmente en el paso 3.
            </p>
            {/* Datasheet dropdown */}
            <Select value={selectedId} onValueChange={setSelectedId} disabled={isExtracting}>
              <SelectTrigger className="w-full h-10">
                <SelectValue placeholder={listLoading ? 'Cargando...' : 'Selecciona una ficha técnica'} />
              </SelectTrigger>
              <SelectContent>
                {datasheets.length === 0 && (
                  <div className="px-3 py-2 text-sm text-muted-foreground">
                    No hay fichas técnicas todavía. Sube una ficha técnica (PDF).
                  </div>
                )}
                {datasheets.map((ds) => (
                  <SelectItem key={ds.id} value={ds.id}>
                    <span className="flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate max-w-[220px] sm:max-w-[320px]">{ds.originalName}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* This datasheet already has a saved equipo → its data was loaded */}
            {selected?.product && (
              <p className="text-xs text-green-700 flex items-start gap-1.5 px-0.5">
                <FileCheck2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                <span>
                  Esta ficha ya tiene un equipo guardado
                  {selected.product.sku ? <> — <strong>{selected.product.sku}</strong></> : null}. Sus
                  datos guardados se cargaron en el formulario.
                </span>
              </p>
            )}

            {/* Action buttons row */}
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0])}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex flex-1 basis-52 min-w-0">
                    <Button
                      variant="outline"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isUploading}
                      className="gap-2 w-full h-10"
                    >
                      {isUploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <FileUp className="h-4 w-4" />
                      )}
                      Subir ficha técnica (PDF)
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-[260px] text-xs leading-relaxed">
                  El PDF se guarda en la carpeta datasheets del proyecto y queda disponible en la lista
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex shrink-0">
                    <Button
                      variant="outline"
                      onClick={handleResync}
                      disabled={isResyncing}
                      className="gap-2 shrink-0 h-10"
                    >
                      <RefreshCw className={cn('h-4 w-4', isResyncing && 'animate-spin')} />
                      Resincronizar
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-[260px] text-xs leading-relaxed">
                  Importa a la lista los PDF nuevos de datasheets/ y uploads/
                </TooltipContent>
              </Tooltip>
              {selected && (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex shrink-0">
                          <Button
                            variant="outline"
                            className="gap-2 shrink-0 text-red-600 hover:text-red-700 hover:bg-red-50 h-10 w-10"
                            aria-label="Eliminar ficha técnica"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[240px] text-xs leading-relaxed">
                        Elimina la ficha seleccionada del proyecto
                      </TooltipContent>
                    </Tooltip>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>¿Eliminar ficha técnica?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Se eliminará <strong>{selected.originalName}</strong> de la carpeta datasheets. Los
                        productos extraídos de ella se conservan.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancelar</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => handleDelete(selected.id)}
                        className="bg-red-600 hover:bg-red-700 text-white"
                      >
                        Eliminar
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              )}
            </div>

            {/* Folder hint */}
            <div className="flex items-start gap-1.5 text-xs text-muted-foreground px-0.5">
              <FolderOpen className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span className="break-all">
                Los PDF se guardan y se leen desde la carpeta del proyecto{' '}
                <code className="font-mono">datasheets/</code>
                {folder && <> (<code className="font-mono">{folder}</code>)</>} — también puedes copiar
                PDFs ahí manualmente o en <code className="font-mono">uploads/</code> y presionar
                Resincronizar.
              </span>
            </div>
          </div>
        </div>

        {/* Component matcher — one key value resolves the whole row from the specs catalog */}
        <SpecsMatcher
          seed={matchSeed}
          seedKey={matchSeedKey}
          onApply={handleSpecApply}
          missingIds={missingIds}
          categoria={formData.tipo}
        />

        {/* Data form */}
        <div className="rounded-lg border">
          <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/40">
            <span className="text-sm font-semibold flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-hp-blue" />
              Datos del producto
            </span>
            <span className="text-xs text-muted-foreground">
              {nonEmptyCount} campos con datos
              {missingRequired.length > 0 && ` · ${missingRequired.length} obligatorios pendientes`}
              {hasChanges && ' • sin guardar'}
            </span>
          </div>
          <p className="px-4 pt-3 text-xs text-muted-foreground leading-relaxed">
            Modelo/SKU, número de parte y datos físicos. Los componentes (procesador, RAM, gráficos,
            almacenamiento y pantalla) se estandarizan en el panel <strong>Componentes del equipo</strong> de arriba.
          </p>
          <div className="p-4 pt-3">
            <ProductFieldsForm
              data={formData}
              onChange={handleFieldChange}
              disabled={isExtracting}
              highlightIds={filledIds}
              missingIds={missingIds}
            />
          </div>
        </div>

        {/* Save / Sync actions */}
        <div className="flex flex-col sm:flex-row gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex flex-1">
                <Button
                  onClick={handleSave}
                  disabled={isSaving || isExtracting || isPublishing || (!formData.sku?.trim() && !formData.nombre?.trim())}
                  className="flex-1 gap-2 h-10"
                  variant="outline"
                >
                  {isSaving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  {savedProductId ? 'Guardar cambios' : 'Guardar equipo'}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[260px] text-xs leading-relaxed">
              Guarda el equipo para poder sincronizarlo después
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex flex-1">
                <Button
                  onClick={handleSync}
                  disabled={
                    isPublishing ||
                    isSaving ||
                    isExtracting ||
                    !savedProductId ||
                    hasChanges ||
                    missingRequired.length > 0 ||
                    (!formData.sku?.trim() && !formData.nombre?.trim())
                  }
                  className={cn(
                    'flex-1 gap-2 h-10',
                    'bg-hp-blue hover:bg-hp-blue/90 text-white'
                  )}
                >
                  {isPublishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CloudUpload className="h-4 w-4" />
                  )}
                  {isPublished ? 'Sincronizar de nuevo' : 'Sincronizar'}
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-[280px] text-xs leading-relaxed">
              {missingRequired.length > 0
                ? `Faltan campos obligatorios: ${missingLabels.join(', ')}. Llénalos para habilitar la sincronización (solo Color, Batería y URL de imagen son opcionales).`
                : !savedProductId || hasChanges
                  ? 'Guarda el equipo para habilitar la sincronización — un equipo sin guardar no se puede sincronizar'
                  : 'Envía el equipo al catálogo. Si ya existe uno con el mismo Modelo y No. de parte, no se envía.'}
            </TooltipContent>
          </Tooltip>
        </div>

        {/* Gating hints: missing required fields and/or unsaved changes */}
        {missingRequired.length > 0 ? (
          <p className="text-xs text-amber-600 flex items-start gap-1.5 -mt-1">
            <CircleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
            <span>
              Faltan <strong>{missingRequired.length} campos obligatorios</strong> por llenar:{' '}
              {missingLabels.join(', ')}. Todos los campos son obligatorios para sincronizar, excepto
              Color, Batería y URL de imagen (marcados «opcional»).
            </span>
          </p>
        ) : (
          (!savedProductId || hasChanges) && (
            <p className="text-xs text-amber-600 flex items-start gap-1.5 -mt-1">
              <CircleAlert className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>
                Un equipo sin guardar no se puede sincronizar — primero usa «{savedProductId ? 'Guardar cambios' : 'Guardar equipo'}».
                Al sincronizar se verifica que no exista ya un equipo con el mismo Modelo y No. de parte; en ese caso no se envía.
              </span>
            </p>
          )
        )}

        {savedProductId && (
          <Separator />
        )}
        {savedProductId && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
            <span>Estado:</span>
            {isPublished ? (
              <Badge className="bg-green-100 text-green-700 hover:bg-green-100">Sincronizado</Badge>
            ) : (
              <Badge variant="secondary">Guardado</Badge>
            )}
            {hasChanges && isPublished && (
              <span className="text-orange-600">· cambios sin sincronizar</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
