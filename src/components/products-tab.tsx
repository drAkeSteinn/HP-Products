'use client';

/**
 * Productos — master-detail layout.
 *
 * LEFT  · searchable, filterable list of equipos (Brand / Categoría / Familia
 *         selects + free-text search). Cards highlight the MODEL as title,
 *         the BRAND as a colored chip and the FAMILIA as a secondary chip.
 * RIGHT · spec viewer: the selected equipo's data rendered as grouped cards
 *         (Identificación, CPU, RAM, GPU, Pantalla, Almacenamiento, Físico,
 *         Otros) with an "Editar" action that swaps in the extraction-like
 *         form (IdentificationFields + SpecsMatcher + ProductFieldsForm) and
 *         a Save button.
 *
 * List contents: every LOCAL product + the GLOBAL rows that carry a Row ID
 * (the getdata sync only persists global rows with Row ID — see
 * saveGlobalProducts). Row IDs and "copia de BD global" wording are NOT
 * shown in the UI (user request).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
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
} from '@/components/ui/alert-dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useToast } from '@/hooks/use-toast';
import { IdentificationFields } from '@/components/identification-fields';
import { ProductFieldsForm } from '@/components/product-fields-form';
import { SpecsMatcher, type SpecFieldRef } from '@/components/specs-matcher';
import { HintTooltip } from '@/components/hint-tooltip';
import { MATCHABLE_FIELDS } from '@/lib/spec-match';
import { getFieldLabel } from '@/lib/fields';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { LucideIcon } from 'lucide-react';
import {
  RefreshCw,
  CloudUpload,
  Trash2,
  Package,
  Loader2,
  CheckCircle2,
  CircleDot,
  Database,
  Clock3,
  Search,
  X,
  Pencil,
  ClipboardList,
  Cpu,
  MemoryStick,
  CircuitBoard,
  Monitor,
  HardDrive,
  Palette,
  Image as ImageIcon,
  FileText,
  Save,
  FilterX,
} from 'lucide-react';

interface GlobalMatchInfo {
  id: string;
  rowId: string | null;
  sku: string | null;
  name: string | null;
  lastSyncAt: string | null;
}

type SyncState = 'global-copy' | 'synced' | 'pending-update' | 'sent' | 'local';

interface ProductItem {
  id: string;
  rowId: string | null;
  sku: string | null;
  name: string | null;
  data: string;
  published: boolean;
  publishedAt: string | null;
  lastSyncAt: string | null;
  source: string;
  createdAt: string;
  updatedAt: string;
  datasheet: { id: string; originalName: string } | null;
  globalMatch: GlobalMatchInfo | null;
  syncState: SyncState;
}

const XPORT = '';

/** Sync-state badge definition (label + classes). */
const STATE_META: Record<SyncState, { label: string; className: string }> = {
  synced: { label: 'Sincronizado al catálogo', className: 'bg-green-100 text-green-700 hover:bg-green-100' },
  'pending-update': { label: 'En catálogo · cambios sin sincronizar', className: 'bg-orange-100 text-orange-700 hover:bg-orange-100' },
  sent: { label: 'Enviado — sin confirmación del catálogo', className: 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100' },
  local: { label: 'Guardado local', className: 'bg-amber-100 text-amber-700 hover:bg-amber-100' },
  'global-copy': { label: 'Del catálogo', className: 'bg-slate-100 text-slate-700 hover:bg-slate-100' },
};

/** Groups of the spec viewer — mirrors how the extractor organizes fields. */
const VIEW_GROUPS: { title: string; icon: LucideIcon; ids: string[]; wide?: boolean }[] = [
  {
    title: 'Identificación',
    icon: ClipboardList,
    ids: ['sku', 'parte', 'marca', 'nombre', 'tipo', 'coleccion', 'gamer'],
    wide: true,
  },
  { title: 'Procesador (CPU)', icon: Cpu, ids: ['procesador'] },
  { title: 'Memoria RAM', icon: MemoryStick, ids: ['memoria'] },
  { title: 'Gráficos (GPU)', icon: CircuitBoard, ids: ['graficos'] },
  { title: 'Pantalla', icon: Monitor, ids: ['pantalla'] },
  { title: 'Almacenamiento', icon: HardDrive, ids: ['almacenamiento'] },
  { title: 'Físico', icon: Palette, ids: ['color', 'bateria'] },
];

/** Normalize for search/filter comparison: lowercase, strip diacritics. */
function normText(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function normEq(a: string, b: string): boolean {
  return normText(a) === normText(b) && normText(a).length > 0;
}

/** Unique values (case-insensitive) keeping the first casing, sorted es-MX. */
function uniqueSorted(values: string[]): string[] {
  const seen = new Map<string, string>();
  for (const v of values) {
    const key = normText(v);
    if (!key || seen.has(key)) continue;
    seen.set(key, v);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

function appendCurrent(options: string[], current: string): string[] {
  const c = (current ?? '').trim();
  if (!c) return options;
  return options.some((o) => normEq(o, c)) ? options : [...options, c];
}

function parseData(product: ProductItem | null): Record<string, string> {
  if (!product) return {};
  try {
    const data = JSON.parse(product.data || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('es-MX', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function ProductsTab() {
  const { toast } = useToast();
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isBulkSyncing, setIsBulkSyncing] = useState(false);
  const [syncingIds, setSyncingIds] = useState<Set<string>>(new Set());
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // List controls
  const [query, setQuery] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [categoriaFilter, setCategoriaFilter] = useState('');
  const [familiaFilter, setFamiliaFilter] = useState('');

  // Viewer + edit mode
  const [selectedId, setSelectedId] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [editData, setEditData] = useState<Record<string, string>>({});
  const [matchSeed, setMatchSeed] = useState<Record<string, string>>({});
  const [matchSeedKey, setMatchSeedKey] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch(`/api/products${XPORT}`);
      if (data.success) {
        setProducts(data.products || []);
      }
    } catch (err) {
      console.error('Error loading products:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // Keep a valid selection: pick the first product on load, or clear when the
  // selected one no longer exists (deleted / wiped by a global sync).
  useEffect(() => {
    if (loading) return;
    if (selectedId && products.some((p) => p.id === selectedId)) return;
    setSelectedId(products[0]?.id ?? '');
  }, [loading, products, selectedId]);

  // Leaving edit mode whenever the selection changes
  useEffect(() => {
    setIsEditing(false);
  }, [selectedId]);

  /** Pull: fetch the global DB through the webhook (getdata) and rebuild the local mirror. */
  const handlePull = async () => {
    setIsSyncing(true);
    try {
      const data = await apiFetch(`/api/sync${XPORT}`, { method: 'POST' });
      if (!data.success) throw new Error(data.message || data.error || 'Error de sincronización');

      if (data.status === 'data') {
        toast({
          title: 'Sincronización completada',
          description: data.message,
        });
      } else {
        toast({
          title: 'Webhook sin datos',
          description: data.message,
          variant: 'destructive',
        });
      }
      await loadProducts();
    } catch (err) {
      toast({
        title: 'Error de sincronización',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  /** Push one local product to the global DB. The endpoint first pulls the
   * global DB (getdata), verifies there is no duplicate (Modelo + No. de
   * parte) and only then sends addproduct — so the list is refreshed even on
   * failure (the mirror may have been updated). */
  const handleSyncOne = async (product: ProductItem) => {
    setSyncingIds((prev) => new Set(prev).add(product.id));
    try {
      const data = await apiFetch<{
        success: boolean;
        message?: string;
        hint?: string;
        duplicate?: boolean;
      }>(`/api/products/${product.id}/publish${XPORT}`, { method: 'POST' });
      await loadProducts();
      if (!data.success) {
        toast({
          title: data.duplicate ? 'El equipo ya existe en el catálogo' : 'No se pudo sincronizar',
          description: `${data.message || data.error || 'Error desconocido'}${data.hint ? ` — ${data.hint}` : ''}`,
          variant: 'destructive',
        });
        return;
      }
      toast({
        title: 'Equipo sincronizado',
        description: `${data.message}${data.hint ? ` — ${data.hint}` : ''}`,
      });
    } catch (err) {
      await loadProducts().catch(() => {});
      toast({
        title: 'Error al sincronizar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setSyncingIds((prev) => {
        const next = new Set(prev);
        next.delete(product.id);
        return next;
      });
    }
  };

  /** Push every local product not yet confirmed in the global DB. The bulk
   * endpoint pulls the global DB first (getdata) and refuses to send anything
   * when that pull fails. */
  const handleBulkSync = async () => {
    setIsBulkSyncing(true);
    try {
      const data = await apiFetch<{
        success: boolean;
        message?: string;
        hint?: string;
        error?: string;
        sent?: number;
      }>(`/api/products/sync-pending${XPORT}`, { method: 'POST' });
      await loadProducts();
      if (!data.success) {
        toast({
          title: 'No se pudo sincronizar',
          description: data.message || data.error || 'Error desconocido',
          variant: 'destructive',
        });
        return;
      }
      toast({
        title: (data.sent ?? 0) > 0 ? 'Equipos sincronizados' : 'Nada pendiente',
        description: `${data.message}${data.hint ? ` — ${data.hint}` : ''}`,
        variant: (data.sent ?? 0) > 0 ? 'default' : 'destructive',
      });
    } catch (err) {
      toast({
        title: 'Error en sincronización masiva',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsBulkSyncing(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      const data = await apiFetch(`/api/products/${deleteId}${XPORT}`, { method: 'DELETE' });
      if (!data.success) throw new Error(data.error);
      toast({ title: 'Producto eliminado' });
      if (deleteId === selectedId) setSelectedId('');
      await loadProducts();
    } catch (err) {
      toast({
        title: 'Error al eliminar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setDeleteId(null);
    }
  };

  // ── Filters + search ──
  const enriched = useMemo(
    () => products.map((p) => ({ p, data: parseData(p) })),
    [products]
  );

  const brandOptions = useMemo(
    () => uniqueSorted(enriched.map(({ data }) => data.marca || '')),
    [enriched]
  );
  const categoriaOptions = useMemo(
    () => uniqueSorted(enriched.map(({ data }) => data.tipo || '')),
    [enriched]
  );
  /** Familias narrowed by the current Brand + Categoría filters. */
  const familiaOptions = useMemo(() => {
    const pool = enriched.filter(
      ({ data }) =>
        (!brandFilter || normEq(data.marca, brandFilter)) &&
        (!categoriaFilter || normEq(data.tipo, categoriaFilter))
    );
    return appendCurrent(uniqueSorted(pool.map(({ data }) => data.nombre || '')), familiaFilter);
  }, [enriched, brandFilter, categoriaFilter, familiaFilter]);

  const visible = useMemo(() => {
    const q = normText(query);
    return enriched
      .filter(({ p, data }) => {
        if (brandFilter && !normEq(data.marca, brandFilter)) return false;
        if (categoriaFilter && !normEq(data.tipo, categoriaFilter)) return false;
        if (familiaFilter && !normEq(data.nombre, familiaFilter)) return false;
        if (!q) return true;
        const haystack = normText(
          [
            p.sku,
            p.name,
            ...Object.entries(data)
              .filter(([k]) => !k.startsWith('_'))
              .map(([, v]) => v),
          ]
            .filter(Boolean)
            .join(' ')
        );
        return haystack.includes(q);
      })
      .map(({ p }) => p);
  }, [enriched, brandFilter, categoriaFilter, familiaFilter, query]);

  const hasActiveFilters = Boolean(query || brandFilter || categoriaFilter || familiaFilter);
  const clearFilters = () => {
    setQuery('');
    setBrandFilter('');
    setCategoriaFilter('');
    setFamiliaFilter('');
  };

  // ── Derived counts ──
  const countBy = (pred: (p: ProductItem) => boolean) => products.filter(pred).length;
  const pendingPushCount = countBy((p) => p.syncState === 'local' || p.syncState === 'sent');
  const syncedCount = countBy((p) => p.syncState === 'synced' || p.syncState === 'pending-update');
  const globalCount = countBy((p) => p.syncState === 'global-copy');

  // ── Selection + edit mode ──
  const selected = products.find((p) => p.id === selectedId) || null;
  const selectedData = useMemo(() => parseData(selected), [selected]);

  const startEdit = () => {
    if (!selected) return;
    const data = parseData(selected);
    setEditData(data);
    setMatchSeed(Object.fromEntries(MATCHABLE_FIELDS.map((f) => [f, data[f] || ''])));
    setMatchSeedKey((k) => k + 1);
    setIsEditing(true);
  };

  const handleEditChange = (id: string, value: string) => {
    setEditData((prev) => ({ ...prev, [id]: value }));
  };

  /** The matcher found/selected a global DB row → write the composed value. */
  const handleSpecApply = useCallback((fieldId: string, composed: string, ref: SpecFieldRef | null) => {
    setEditData((prev) => {
      let refs: Record<string, unknown> = {};
      try {
        refs = JSON.parse(prev._specsRef || '{}') as Record<string, unknown>;
      } catch {
        refs = {};
      }
      if (ref) refs[fieldId] = ref;
      else delete refs[fieldId];
      return { ...prev, [fieldId]: composed, _specsRef: JSON.stringify(refs) };
    });
  }, []);

  const handleSaveEdit = async () => {
    if (!selected) return;
    const sku = editData.sku?.trim();
    const nombre = editData.nombre?.trim();
    if (!sku && !nombre) {
      toast({
        title: 'Datos insuficientes',
        description: 'Se requiere al menos SKU o Nombre del producto para guardar',
        variant: 'destructive',
      });
      return;
    }
    setIsSaving(true);
    try {
      const data = await apiFetch(`/api/products/${selected.id}${XPORT}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sku, name: nombre, data: editData }),
      });
      if (!data.success) throw new Error(data.error || 'Error al guardar');
      toast({ title: 'Cambios guardados', description: 'El equipo se actualizó en la base de datos local.' });
      setIsEditing(false);
      await loadProducts();
    } catch (err) {
      toast({
        title: 'Error al guardar',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const isSyncingThis = selected ? syncingIds.has(selected.id) : false;
  const selectedStateMeta = selected ? STATE_META[selected.syncState] ?? STATE_META.local : null;
  const canPushSelected = Boolean(
    selected && (selected.syncState === 'local' || selected.syncState === 'sent')
  );

  const modeloOf = (p: ProductItem, data: Record<string, string>) =>
    p.sku || data.sku || p.name || data.nombre || 'Equipo sin nombre';

  return (
    <div className="space-y-5">
      {/* Top bar: counters + pull / bulk push */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-sm flex-wrap">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              {syncedCount} sincronizados
            </span>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <CircleDot className="h-4 w-4" />
              {pendingPushCount} solo locales
            </span>
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <Database className="h-4 w-4" />
              {globalCount} del catálogo
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            {pendingPushCount > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    onClick={handleBulkSync}
                    disabled={isBulkSyncing || isSyncing}
                    variant="outline"
                    className="gap-2 w-full sm:w-auto"
                  >
                    {isBulkSyncing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CloudUpload className="h-4 w-4" />
                    )}
                    {isBulkSyncing ? 'Sincronizando...' : `Sincronizar pendientes (${pendingPushCount})`}
                  </Button>
                </TooltipTrigger>
                <TooltipContent className="max-w-[240px] text-xs">
                  Envía al catálogo todos los equipos locales que aún no están registrados
                </TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button onClick={handlePull} disabled={isSyncing || isBulkSyncing} className="gap-2 w-full sm:w-auto">
                  {isSyncing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                  {isSyncing ? 'Sincronizando...' : 'Importar del catálogo'}
                </Button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[240px] text-xs">
                Trae los equipos publicados en el catálogo
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>

      {/* Master–detail */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-5 items-start">
        {/* ─── LEFT: search + filters + list ─── */}
        <div className="rounded-lg border overflow-hidden bg-background">
          <div className="px-4 pt-4 pb-3 border-b bg-muted/40 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold flex items-center gap-2">
                <Package className="h-4 w-4 text-hp-blue" />
                Equipos
              </span>
              <Badge variant="outline" className="text-xs tabular-nums">
                {loading ? '…' : `${visible.length} de ${products.length}`}
              </Badge>
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por modelo, familia, NP, componentes…"
                aria-label="Buscar equipos"
                className="pl-9 pr-8 h-10 text-sm"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-full inline-flex items-center justify-center text-muted-foreground hover:bg-muted"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Filters: Brand · Categoría · Familia */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="group" aria-label="Filtros de equipos">
              <Select value={brandFilter} onValueChange={setBrandFilter}>
                <SelectTrigger aria-label="Filtrar por marca" className="h-10 text-sm">
                  <SelectValue placeholder="Brand" />
                </SelectTrigger>
                <SelectContent className="max-h-64 custom-scrollbar">
                  {brandOptions.length === 0 && (
                    <div className="px-3 py-2 text-xs text-muted-foreground">Sin marcas</div>
                  )}
                  {brandOptions.map((b) => (
                    <SelectItem key={b} value={b} className="text-sm">{b}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={categoriaFilter} onValueChange={setCategoriaFilter}>
                <SelectTrigger aria-label="Filtrar por categoría" className="h-10 text-sm">
                  <SelectValue placeholder="Categoría" />
                </SelectTrigger>
                <SelectContent className="max-h-64 custom-scrollbar">
                  {categoriaOptions.length === 0 && (
                    <div className="px-3 py-2 text-xs text-muted-foreground">Sin categorías</div>
                  )}
                  {categoriaOptions.map((c) => (
                    <SelectItem key={c} value={c} className="text-sm">{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={familiaFilter} onValueChange={setFamiliaFilter}>
                <SelectTrigger aria-label="Filtrar por familia" className="h-10 text-sm">
                  <SelectValue placeholder="Familia" />
                </SelectTrigger>
                <SelectContent className="max-h-64 custom-scrollbar">
                  {familiaOptions.length === 0 && (
                    <div className="px-3 py-2 text-xs text-muted-foreground">Sin familias</div>
                  )}
                  {familiaOptions.map((f) => (
                    <SelectItem key={f} value={f} className="text-sm">{f}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                <FilterX className="h-3.5 w-3.5" />
                Limpiar filtros y búsqueda
              </button>
            )}
          </div>

          {/* List */}
          <div className="lg:max-h-[620px] lg:overflow-y-auto custom-scrollbar">
            {loading ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm">Cargando equipos...</span>
              </div>
            ) : products.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground px-6 text-center">
                <Package className="h-12 w-12 opacity-40" />
                <p className="text-sm">No hay equipos guardados todavía</p>
                <p className="text-xs">
                  Extrae datos de una ficha técnica y guárdalos, o importa equipos del catálogo
                </p>
              </div>
            ) : visible.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 gap-3 text-muted-foreground px-6 text-center">
                <Package className="h-12 w-12 opacity-40" />
                <p className="text-sm">Ningún equipo coincide con la búsqueda o los filtros</p>
                {hasActiveFilters && (
                  <Button variant="outline" size="sm" onClick={clearFilters} className="gap-1.5 h-9">
                    <FilterX className="h-3.5 w-3.5" />
                    Limpiar filtros
                  </Button>
                )}
              </div>
            ) : (
              <ul className="divide-y" aria-label="Lista de equipos">
                {visible.map((product) => {
                  const data = parseData(product);
                  const stateMeta = STATE_META[product.syncState] ?? STATE_META.local;
                  const isSelected = product.id === selectedId;
                  const marca = (data.marca || '').trim();
                  const familia = (data.nombre || '').trim();
                  const categoria = (data.tipo || '').trim();
                  const temporada = (data.coleccion || '').trim();
                  return (
                    <li key={product.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(product.id)}
                        aria-pressed={isSelected}
                        className={cn(
                          'w-full text-left px-4 py-3 transition-colors outline-none',
                          'focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset',
                          'border-l-2 border-l-transparent hover:bg-muted/50',
                          isSelected && 'border-l-hp-blue bg-hp-blue/5 hover:bg-hp-blue/10'
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold truncate" title={modeloOf(product, data)}>
                              {modeloOf(product, data)}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              {marca && (
                                <Badge className="bg-hp-blue/10 text-hp-blue border border-hp-blue/30 hover:bg-hp-blue/10 text-xs font-medium">
                                  {marca}
                                </Badge>
                              )}
                              {familia && (
                                <Badge
                                  variant="outline"
                                  className="text-xs font-normal text-muted-foreground max-w-[220px]"
                                >
                                  <span className="truncate">{familia}</span>
                                </Badge>
                              )}
                              <Badge className={cn('text-xs font-normal', stateMeta.className)}>
                                {product.syncState === 'synced' && <CheckCircle2 className="h-3 w-3 mr-1" />}
                                {product.syncState === 'pending-update' && <Clock3 className="h-3 w-3 mr-1" />}
                                {product.syncState === 'global-copy' && <Database className="h-3 w-3 mr-1" />}
                                {stateMeta.label}
                              </Badge>
                            </div>
                            {(categoria || temporada) && (
                              <p className="text-xs text-muted-foreground mt-1.5 truncate">
                                {[categoria, temporada].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* ─── RIGHT: viewer / edit ─── */}
        <div className="min-w-0">
          {!selected ? (
            <div className="rounded-lg border bg-muted/20 h-[420px] flex flex-col items-center justify-center gap-3 text-muted-foreground px-6 text-center">
              <ClipboardList className="h-12 w-12 opacity-40" />
              <p className="text-sm">Selecciona un equipo de la lista para ver sus datos</p>
              <p className="text-xs">
                Los datos se muestran agrupados: identificación, procesador, memoria, gráficos y más
              </p>
            </div>
          ) : isEditing ? (
            /* ── EDIT MODE — same fields as the extractor ── */
            <div className="space-y-4">
              <div className="rounded-lg border">
                <div className="flex items-center justify-between px-4 py-3 border-b bg-muted/40 gap-2">
                  <span className="text-sm font-semibold flex items-center gap-2 min-w-0">
                    <Pencil className="h-4 w-4 text-hp-blue shrink-0" />
                    <span className="truncate">Editar: {modeloOf(selected, selectedData)}</span>
                  </span>
                  <Badge className={cn('text-xs font-normal shrink-0', STATE_META[selected.syncState]?.className)}>
                    {STATE_META[selected.syncState]?.label}
                  </Badge>
                </div>
                <div className="p-4 space-y-4">
                  {selected.source === 'global' && (
                    <p className="text-xs text-orange-700 bg-orange-50 border border-orange-200 rounded-md px-3 py-2">
                      Este equipo viene del catálogo: si lo editas aquí, los cambios se perderán la
                      próxima vez que importes el catálogo.
                    </p>
                  )}
                  <IdentificationFields
                    data={editData}
                    onChange={handleEditChange}
                    disabled={isSaving}
                  />
                </div>
              </div>

              <SpecsMatcher seed={matchSeed} seedKey={matchSeedKey} onApply={handleSpecApply} />

              <div className="rounded-lg border">
                <div className="px-4 py-3 border-b bg-muted/40">
                  <span className="text-sm font-semibold flex items-center gap-2">
                    <ClipboardList className="h-4 w-4 text-hp-blue" />
                    Datos del producto
                  </span>
                </div>
                <div className="p-4">
                  <ProductFieldsForm data={editData} onChange={handleEditChange} disabled={isSaving} />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <Button
                  variant="outline"
                  onClick={() => setIsEditing(false)}
                  disabled={isSaving}
                  className="flex-1 h-10"
                >
                  Cancelar
                </Button>
                <Button
                  onClick={handleSaveEdit}
                  disabled={isSaving || (!editData.sku?.trim() && !editData.nombre?.trim())}
                  className="flex-1 h-10 gap-2 bg-hp-blue hover:bg-hp-blue/90 text-white"
                  title="Guarda los cambios en la base de datos local"
                >
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  Guardar cambios
                </Button>
              </div>
            </div>
          ) : (
            /* ── READ-ONLY VIEWER — grouped spec cards ── */
            <div className="space-y-4">
              <div className="rounded-lg border overflow-hidden">
                <div className="px-4 py-3 border-b bg-muted/40 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold truncate">{modeloOf(selected, selectedData)}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {[
                        selectedData.nombre,
                        selectedData.tipo,
                        selectedData.coleccion,
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Sin familia/categoría registrada'}
                    </p>
                    {selected.syncState === 'sent' && (
                      <p className="text-xs text-amber-700 mt-1">
                        Enviado al catálogo — esperando confirmación
                      </p>
                    )}
                    <p className="text-[12px] text-muted-foreground mt-1">
                      Última sincronización: {formatDateTime(selected.lastSyncAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    <Badge className={cn('text-xs font-normal', selectedStateMeta?.className)}>
                      {selected.syncState === 'synced' && <CheckCircle2 className="h-3 w-3 mr-1" />}
                      {selected.syncState === 'pending-update' && <Clock3 className="h-3 w-3 mr-1" />}
                      {selected.syncState === 'global-copy' && <Database className="h-3 w-3 mr-1" />}
                      {selectedStateMeta?.label}
                    </Badge>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 gap-1.5 text-hp-blue border-hp-blue/40 hover:bg-hp-blue/5"
                          onClick={startEdit}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Editar
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-[220px] text-xs">
                        Abre los campos editables (como en el extractor) para modificar y guardar
                      </TooltipContent>
                    </Tooltip>
                    {canPushSelected && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-9 gap-1.5"
                              disabled={isSyncingThis || isBulkSyncing}
                              onClick={() => handleSyncOne(selected)}
                            >
                              {isSyncingThis ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <CloudUpload className="h-3.5 w-3.5" />
                              )}
                              Sincronizar
                            </Button>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-[220px] text-xs">
                          Envía el equipo al catálogo
                        </TooltipContent>
                      </Tooltip>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-9 w-9 text-red-500 hover:text-red-600 hover:bg-red-50"
                          aria-label="Eliminar producto"
                          onClick={() => setDeleteId(selected.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent className="text-xs">Eliminar el equipo guardado</TooltipContent>
                    </Tooltip>
                  </div>
                </div>

                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                  {VIEW_GROUPS.map((group) => {
                    const fields = group.ids
                      .map((id) => ({ id, value: (selectedData[id] || '').trim() }))
                      .filter((f) => f.value);
                    if (!fields.length) return null;
                    const Icon = group.icon;
                    return (
                      <div
                        key={group.title}
                        className={cn(
                          'rounded-lg border bg-muted/20 p-3.5',
                          group.wide && 'md:col-span-2'
                        )}
                      >
                        <div className="flex items-center gap-2 mb-2.5">
                          <Icon className="h-4 w-4 text-hp-blue" aria-hidden="true" />
                          <h4 className="text-sm font-semibold">{group.title}</h4>
                        </div>
                        <dl
                          className={cn(
                            'space-y-1.5',
                            group.wide && 'md:grid md:grid-cols-2 md:gap-x-6 md:space-y-1.5'
                          )}
                        >
                          {fields.map((f) => (
                            <div key={f.id} className="flex gap-2 text-sm min-w-0">
                              <dt className="text-muted-foreground shrink-0 min-w-[110px] max-w-[140px]">
                                {getFieldLabel(f.id)}
                              </dt>
                              <dd className="font-medium break-words min-w-0">{f.value}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    );
                  })}

                  {/* Otros: imagen + ficha técnica */}
                  {(selectedData.imagenUrl?.trim() || selected.datasheet) && (
                    <div className="rounded-lg border bg-muted/20 p-3.5 md:col-span-2">
                      <div className="flex items-center gap-2 mb-2.5">
                        <ImageIcon className="h-4 w-4 text-hp-blue" aria-hidden="true" />
                        <h4 className="text-sm font-semibold">Otros</h4>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-3">
                        {selectedData.imagenUrl?.trim() && (
                          <div className="flex items-start gap-3 min-w-0">
                            <img
                              src={selectedData.imagenUrl.trim()}
                              alt={`Imagen de ${modeloOf(selected, selectedData)}`}
                              className="h-24 w-24 rounded-md border object-cover bg-background shrink-0"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = 'none';
                              }}
                            />
                            <div className="min-w-0 text-sm">
                              <p className="text-muted-foreground text-xs mb-0.5">URL de imagen</p>
                              <p className="font-medium break-all text-xs leading-relaxed">
                                {selectedData.imagenUrl.trim()}
                              </p>
                            </div>
                          </div>
                        )}
                        {selected.datasheet && (
                          <div className="min-w-0">
                            <p className="text-muted-foreground text-xs mb-0.5">Ficha técnica</p>
                            <a
                              href={`/api/datasheets/${selected.datasheet.id}/file${XPORT}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 text-sm font-medium text-hp-blue hover:underline break-all"
                            >
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              {selected.datasheet.originalName}
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {VIEW_GROUPS.every((g) => g.ids.every((id) => !(selectedData[id] || '').trim())) && (
                    <p className="text-sm text-muted-foreground md:col-span-2">Sin datos registrados</p>
                  )}
                </div>
              </div>

              <HintTooltip
                label="Ayuda del visor"
                side="left"
                text="El botón Editar muestra los mismos campos que el extractor; desde ahí puedes corregir y guardar. Los componentes se estandarizan contra el catálogo."
              />
            </div>
          )}
        </div>
      </div>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar producto?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el producto de la base de datos local. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700">
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
