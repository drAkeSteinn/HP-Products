'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import {
  Layers,
  RefreshCw,
  Search,
  Database,
  Loader2,
  Table2,
  Clock,
  Tags,
  Download,
  Images,
} from 'lucide-react';
import { looksLikeHttpUrl, specImageUrlOf } from '@/lib/spec-image-url';

interface SpecRow {
  id: string;
  refKey: string | null;
  data: Record<string, unknown>;
}

/** Categories that may carry a locally-downloaded image (badges-cpu / badges-gpu). */
function imagenLocalOf(data: Record<string, unknown>): string | null {
  const v = data._imagenLocal;
  return typeof v === 'string' && v.trim() ? v : null;
}

function SpecImageCell({ path }: { path: string }) {
  return (
    <img
      src={`/api/specs/image?path=${encodeURIComponent(path)}`}
      alt="Imagen del componente"
      loading="lazy"
      className="h-8 w-8 object-contain rounded border bg-white"
      onError={(e) => {
        (e.target as HTMLImageElement).style.visibility = 'hidden';
      }}
    />
  );
}

interface SpecDataset {
  key: string;
  sheet: string;
  label: string;
  headers: string[];
  count: number;
  rows: SpecRow[];
}

interface SpecCategory {
  key: string;
  label: string;
  count: number;
  datasets: SpecDataset[];
}

interface SpecsResponse {
  success: boolean;
  total: number;
  lastSyncAt: string | null;
  categories: SpecCategory[];
}

function formatCell(value: unknown): string {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  const s = String(value).trim();
  return s || '—';
}

function formatDateTime(iso: string | null): string {
  if (!iso) return 'nunca';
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

export function SpecsTab() {
  const { toast } = useToast();
  const [categories, setCategories] = useState<SpecCategory[]>([]);
  const [total, setTotal] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [activeCat, setActiveCat] = useState<string>('');
  const [activeDataset, setActiveDataset] = useState<string>('');
  const [search, setSearch] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [isDownloadingImages, setIsDownloadingImages] = useState(false);

  const loadSpecs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<SpecsResponse>('/api/specs');
      if (data.success) {
        const cats = data.categories || [];
        setCategories(cats);
        setTotal(data.total || 0);
        setLastSyncAt(data.lastSyncAt || null);
        // Keep current selection if it still exists, otherwise pick first
        setActiveCat((prevCat) => {
          const names = cats.map((c) => c.key);
          const cat = prevCat && names.includes(prevCat) ? prevCat : names[0] || '';
          const current = cats.find((c) => c.key === cat);
          setActiveDataset((prevDs) => {
            const keys = (current?.datasets || []).map((d) => d.key);
            return prevDs && keys.includes(prevDs) ? prevDs : keys[0] || '';
          });
          return cat;
        });
      }
    } catch (err) {
      console.error('Error loading specs:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSpecs();
  }, [loadSpecs]);

  const handleSync = async () => {
    setIsSyncing(true);
    try {
      const data = await apiFetch<{ success: boolean; status: string; message: string; created?: number }>(
        '/api/specs/sync',
        { method: 'POST' }
      );

      if (data.success && data.status === 'data') {
        toast({
          title: 'Specs sincronizadas',
          description: data.message,
        });
      } else if (data.status === 'accepted') {
        toast({
          title: 'Webhook sin datos',
          description: data.message,
          variant: 'destructive',
        });
      } else {
        throw new Error(data.message || 'Error de sincronización');
      }
      await loadSpecs();
    } catch (err) {
      toast({
        title: 'Error al sincronizar specs',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const current = categories.find((c) => c.key === activeCat) || null;
  const currentDataset =
    current?.datasets.find((d) => d.key === activeDataset) || current?.datasets[0] || null;
  const hasMultipleDatasets = (current?.datasets.length ?? 0) > 1;

  // For CPU/GPU datasets the Img thumbnail column represents the image-URL
  // column — raw URL columns are hidden (image-named headers, url/link
  // headers, or any column whose values are http(s) URLs) to avoid
  // duplicating what the thumbnail/button already shows.
  const IMAGE_URL_HEADER_RE = /(imagen|image|foto|thumbnail|miniatura|img|url|link|enlace)/i;
  const visibleHeaders = useMemo(() => {
    const headers = currentDataset?.headers ?? [];
    if (!/^cpu|gpu/i.test(activeCat) || !currentDataset) return headers;
    return headers.filter(
      (h) =>
        !IMAGE_URL_HEADER_RE.test(h) &&
        !currentDataset.rows.some((row) => looksLikeHttpUrl(row.data[h]))
    );
  }, [currentDataset, activeCat]);

  // Batch download tool is offered when the visible CPU/GPU dataset has at
  // least one row with an image URL.
  const showImageTools =
    /^cpu|gpu/i.test(activeCat) &&
    (currentDataset?.rows.some((row) => specImageUrlOf(row.data)) ?? false);

  // Filter rows by search text (any column)
  const filteredRows = useMemo(() => {
    if (!currentDataset) return [];
    const q = search.trim().toLowerCase();
    if (!q) return currentDataset.rows;
    return currentDataset.rows.filter((row) =>
      Object.values(row.data).some((v) => String(v ?? '').toLowerCase().includes(q))
    );
  }, [currentDataset, search]);

  // Unique values for single-column datasets (chip cloud view)
  const chipValues = useMemo(() => {
    if (!currentDataset || visibleHeaders.length !== 1) return [];
    const col = visibleHeaders[0];
    const seen = new Set<string>();
    for (const row of filteredRows) {
      const v = formatCell(row.data[col]);
      if (v !== '—') seen.add(v);
    }
    return [...seen];
  }, [currentDataset, filteredRows, visibleHeaders]);

  /** Download (or reuse) the image for one row — "Descargar imagen" button. */
  const handleDownloadImage = async (specId: string) => {
    setDownloadingId(specId);
    try {
      const data = await apiFetch<{ success: boolean; message: string }>('/api/specs/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ specId }),
      });
      toast({ title: 'Imagen lista', description: data.message });
      await loadSpecs();
    } catch (err) {
      toast({
        title: 'No se pudo descargar la imagen',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  /** Batch download for the whole CPU/GPU dataset (retries pending URLs). */
  const handleDownloadAllImages = async () => {
    setIsDownloadingImages(true);
    try {
      const data = await apiFetch<{ success: boolean; message: string }>('/api/specs/images', {
        method: 'POST',
      });
      toast({ title: 'Descarga de imágenes', description: data.message });
      await loadSpecs();
    } catch (err) {
      toast({
        title: 'Error al descargar imágenes',
        description: err instanceof Error ? err.message : 'Error desconocido',
        variant: 'destructive',
      });
    } finally {
      setIsDownloadingImages(false);
    }
  };

  const selectCategory = (key: string) => {
    setActiveCat(key);
    const cat = categories.find((c) => c.key === key);
    setActiveDataset(cat?.datasets[0]?.key || '');
    setSearch('');
  };

  return (
    <div className="space-y-4">
      {/* Header controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Database className="h-4 w-4" />
            {total} registros en {categories.length} categorías
          </span>
          <span className="flex items-center gap-1.5">
            <Clock className="h-4 w-4" />
            Última sincronización: {formatDateTime(lastSyncAt)}
          </span>
        </div>
        <Button
          onClick={handleSync}
          disabled={isSyncing}
          className="gap-2 shrink-0"
          title="Descarga el catálogo de referencia y reemplaza las specs locales"
        >
          {isSyncing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className={cn('h-4 w-4', isSyncing && 'animate-spin')} />
          )}
          {isSyncing ? 'Sincronizando...' : 'Sincronizar specs'}
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground gap-2">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-sm">Cargando specs...</span>
        </div>
      ) : categories.length === 0 ? (
        <div className="rounded-lg border bg-muted/20 h-[420px] flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Layers className="h-12 w-12 opacity-40" />
          <p className="text-sm text-center max-w-md">
            No hay specs en la base de datos local. Presiona{' '}
            <strong className="text-foreground">Sincronizar specs</strong> para descargarlas del
            catálogo de referencia.
          </p>
        </div>
      ) : (
        <>
          {/* Category chips */}
          <div className="flex flex-wrap gap-2">
            {categories.map((cat) => (
              <button
                key={cat.key}
                onClick={() => selectCategory(cat.key)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                  activeCat === cat.key
                    ? 'bg-hp-blue text-white border-hp-blue'
                    : 'bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <Table2 className="h-3.5 w-3.5" />
                {cat.label}
                <Badge
                  variant="outline"
                  className={cn(
                    'ml-0.5 h-4 px-1 text-[10px]',
                    activeCat === cat.key && 'border-white/40 text-white'
                  )}
                >
                  {cat.count}
                </Badge>
              </button>
            ))}
          </div>

          {/* Dataset chips (when the category has several datasets) */}
          {current && hasMultipleDatasets && (
            <div className="flex flex-wrap gap-2">
              {current.datasets.map((ds) => (
                <button
                  key={ds.key}
                  onClick={() => {
                    setActiveDataset(ds.key);
                    setSearch('');
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                    currentDataset?.key === ds.key
                      ? 'bg-muted text-foreground border-foreground/30 font-medium'
                      : 'bg-background text-muted-foreground hover:bg-muted'
                  )}
                >
                  <Tags className="h-3 w-3" />
                  {ds.label}
                  <span className="text-[10px] text-muted-foreground">{ds.count}</span>
                </button>
              ))}
            </div>
          )}

          {/* Content: table (multi-column) or chips (single-column) */}
          {currentDataset && (
            <div className="rounded-lg border overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 border-b bg-muted/40">
                <span className="text-sm font-medium flex items-center gap-1.5 min-w-0">
                  <Table2 className="h-4 w-4 text-hp-blue shrink-0" />
                  <span className="truncate">{currentDataset.label}</span>
                  <span className="text-xs text-muted-foreground font-normal shrink-0">
                    · {visibleHeaders.length}{' '}
                    {visibleHeaders.length === 1 ? 'columna' : 'columnas'} ·{' '}
                    {filteredRows.length} de {currentDataset.rows.length} filas
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  {showImageTools && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 text-xs shrink-0"
                      onClick={handleDownloadAllImages}
                      disabled={isDownloadingImages}
                      title="Descarga las imágenes faltantes del catálogo (las URLs ya descargadas solo se asignan)"
                    >
                      {isDownloadingImages ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Images className="h-3.5 w-3.5" />
                      )}
                      Descargar imágenes
                    </Button>
                  )}
                  <div className="relative w-full max-w-[220px]">
                    <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar..."
                      className="h-8 pl-7 text-xs"
                    />
                  </div>
                </div>
              </div>

              {visibleHeaders.length === 1 ? (
                // Single-column dataset → chip cloud
                <div className="p-4 max-h-[520px] overflow-y-auto custom-scrollbar">
                  {chipValues.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">
                      Sin resultados para &quot;{search}&quot;
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {chipValues.map((v) => (
                        <span
                          key={v}
                          title={v}
                          className="inline-block max-w-full truncate rounded-md border bg-muted/40 px-2 py-1 text-xs"
                        >
                          {v}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                // Multi-column dataset → dynamic table
                <div className="max-h-[520px] overflow-auto custom-scrollbar">
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 z-10">
                      <tr>
                        {/^cpu|gpu/i.test(activeCat) && (
                          <th className="whitespace-nowrap text-left font-semibold px-3 py-2 bg-muted border-b text-foreground/80 w-10">
                            Img
                          </th>
                        )}
                        {visibleHeaders.map((col) => (
                          <th
                            key={col}
                            className="whitespace-nowrap text-left font-semibold px-3 py-2 bg-muted border-b text-foreground/80"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={Math.max(visibleHeaders.length + (/^cpu|gpu/i.test(activeCat) ? 1 : 0), 1)}
                            className="px-3 py-8 text-center text-muted-foreground"
                          >
                            Sin resultados para &quot;{search}&quot;
                          </td>
                        </tr>
                      ) : (
                        filteredRows.map((row) => {
                          const img = imagenLocalOf(row.data);
                          const url = specImageUrlOf(row.data);
                          return (
                            <tr key={row.id} className="hover:bg-muted/40 border-b last:border-b-0">
                              {/^cpu|gpu/i.test(activeCat) && (
                                <td className="px-3 py-1 align-middle">
                                  {img ? (
                                    <SpecImageCell path={img} />
                                  ) : url ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="h-7 gap-1.5 px-2 text-xs whitespace-nowrap"
                                      disabled={downloadingId === row.id}
                                      onClick={() => handleDownloadImage(row.id)}
                                      title="Descarga la imagen desde la URL del catálogo; si ya fue descargada antes, se asigna la existente"
                                    >
                                      {downloadingId === row.id ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Download className="h-3 w-3" />
                                      )}
                                      Descargar imagen
                                    </Button>
                                  ) : (
                                    <span className="text-muted-foreground/40">—</span>
                                  )}
                                </td>
                              )}
                              {visibleHeaders.map((col) => (
                                <td
                                  key={col}
                                  className="px-3 py-1.5 align-top max-w-[280px] truncate"
                                  title={formatCell(row.data[col])}
                                >
                                  {formatCell(row.data[col])}
                                </td>
                              ))}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
