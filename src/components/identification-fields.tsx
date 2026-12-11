'use client';

/**
 * STEP 1 — "Identificación del equipo".
 *
 * Catalog fields that are ALIEN to the datasheet extraction (they are NOT
 * asked to the LLM and NOT rendered in the "Datos del producto" form):
 * Marca · Categoría · Familia · Temporada · Gamer.
 *
 * Every dropdown is sourced from the global specs DB (/api/specs/ident-options):
 *  - Marca     → "Brands" collection (HP, Dell, Acer…)
 *  - Categoría → the 6 canonical PC categories
 *  - Familia   → "Familias" collection, FILTERED by the selected marca +
 *                categoría so the user never sees the whole 165-row list
 *  - Temporada → free text
 *  - Gamer     → Sí / No
 *
 * Without a sync the marca/familia dropdowns degrade to a manual input so the
 * step always works. Legacy values that are not in the catalog stay visible
 * (appended to the options) — nothing is silently lost.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Building2, CalendarRange, Loader2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { getSeasonOptions, getSeasonRanges, type SeasonOption } from '@/lib/seasons';
import { HintTooltip } from '@/components/hint-tooltip';
import { cn } from '@/lib/utils';

interface FamiliaOption {
  familia: string;
  marca: string;
  categoria: string;
}

interface IdentOptions {
  brands: string[];
  categorias: string[];
  familias: FamiliaOption[];
  source: string;
}

interface IdentificationFieldsProps {
  data: Record<string, string>;
  onChange: (id: string, value: string) => void;
  disabled?: boolean;
  /** Required fields (per the global-sync rule) that are still empty — highlighted amber. */
  missingIds?: Set<string>;
}

let identCache: { options: IdentOptions; at: number } | null = null;

async function loadIdentOptions(): Promise<IdentOptions> {
  if (identCache && Date.now() - identCache.at < 60_000) return identCache.options;
  try {
    const d = await apiFetch<IdentOptions & { success: boolean }>('/api/specs/ident-options');
    if (d.success) {
      identCache = { options: d, at: Date.now() };
      return d;
    }
  } catch {
    // fall through to empty options
  }
  return { brands: [], categorias: [], familias: [], source: 'fallback' };
}

/** Case-insensitive containment so legacy values always stay selectable. */
function appendCurrent(options: string[], current: string): string[] {
  const c = (current ?? '').trim();
  if (!c) return options;
  return options.some((o) => o.toLowerCase() === c.toLowerCase()) ? options : [...options, c];
}

export function IdentificationFields({ data, onChange, disabled, missingIds }: IdentificationFieldsProps) {
  const missing = (id: string) => missingIds?.has(id) ?? false;
  const [options, setOptions] = useState<IdentOptions>({
    brands: [],
    categorias: [],
    familias: [],
    source: 'fallback',
  });
  const [loading, setLoading] = useState(true);
  const loadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadIdentOptions().then((o) => {
      if (cancelled) return;
      loadedRef.current = true;
      setOptions(o);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const marca = (data.marca || '').trim();
  const categoria = (data.tipo || '').trim();
  const familia = (data.nombre || '').trim();
  const coleccion = (data.coleccion || '').trim();

  /** Season options for the 3-year rolling window (recomputed each mount). */
  const seasonOptions = useMemo<SeasonOption[]>(() => getSeasonOptions(), []);

  /** Season dropdown options; keeps a legacy stored value selectable. */
  const temporadaOptions = useMemo(() => {
    const c = coleccion;
    if (!c) return seasonOptions;
    return seasonOptions.some((o) => o.value.toLowerCase() === c.toLowerCase())
      ? seasonOptions
      : [
          ...seasonOptions,
          { value: c, season: 'SPRING' as const, year: 0, rangeLabel: 'Valor guardado (fuera de la ventana actual)' },
        ];
  }, [seasonOptions, coleccion]);

  /** Familias filtered by the selected marca AND categoría. */
  const familiaOptions = useMemo(() => {
    const filtered = options.familias.filter(
      (f) => (!marca || f.marca.toLowerCase() === marca.toLowerCase()) &&
             (!categoria || f.categoria.toLowerCase() === categoria.toLowerCase())
    );
    // Same familia name can exist under different marcas — the dropdown value
    // is the name itself, so dedupe to keep React keys (and the list) unique.
    const seen = new Set<string>();
    const values: string[] = [];
    for (const f of filtered) {
      const k = f.familia.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      values.push(f.familia);
    }
    return appendCurrent(values, familia);
  }, [options.familias, marca, categoria, familia]);

  const marcaOptions = useMemo(
    () => appendCurrent(options.brands, marca),
    [options.brands, marca]
  );
  const categoriaOptions = useMemo(
    () => appendCurrent(options.categorias, categoria),
    [options.categorias, categoria]
  );

  const fieldCls = 'text-sm h-10 w-full';

  const handleMarca = (v: string) => {
    // Familia belongs to the marca — clear it if it no longer fits the filter
    if (familia) {
      const stillValid = options.familias.some(
        (f) => f.familia.toLowerCase() === familia.toLowerCase() &&
               f.marca.toLowerCase() === v.toLowerCase()
      );
      if (!stillValid) onChange('nombre', '');
    }
    onChange('marca', v);
  };

  const handleCategoria = (v: string) => {
    if (familia) {
      const stillValid = options.familias.some(
        (f) => f.familia.toLowerCase() === familia.toLowerCase() &&
               f.categoria.toLowerCase() === v.toLowerCase()
      );
      if (!stillValid) onChange('nombre', '');
    }
    onChange('tipo', v);
  };

  return (
    <div className="space-y-4">
      {/* Marca */}
      <div className="space-y-1.5">
        <Label htmlFor="ident-marca" className={cn('text-sm font-medium text-foreground', missing('marca') && 'text-amber-600')}>
          Marca (PC Brand)
          <span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
          <HintTooltip
            text="Se elige del catálogo de marcas (HP, Dell, Acer…). Sincroniza specs para cargar la lista completa."
            label="Ayuda de Marca"
          />
          {options.source === 'db' && options.brands.length > 0 && (
            <span className="ml-0.5 text-xs font-normal text-muted-foreground">
              · {options.brands.length} disponibles
            </span>
          )}
        </Label>
        {loading ? (
          <div className="flex items-center gap-2 h-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando marcas…
          </div>
        ) : options.brands.length > 0 ? (
          <Select value={marca} onValueChange={handleMarca} disabled={disabled}>
            <SelectTrigger id="ident-marca" className={cn(fieldCls, missing('marca') && 'border-amber-400')}>
              <SelectValue placeholder="Selecciona la marca" />
            </SelectTrigger>
            <SelectContent className="max-h-64 custom-scrollbar">
              {marcaOptions.map((b) => (
                <SelectItem key={b} value={b} className="text-sm">
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="h-3 w-3 text-muted-foreground" />
                    {b}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id="ident-marca"
            value={marca}
            onChange={(e) => onChange('marca', e.target.value)}
            disabled={disabled}
            className={cn(fieldCls, missing('marca') && 'border-amber-400')}
            placeholder="HP, Dell, Lenovo… (sincroniza specs para el catálogo)"
          />
        )}
      </div>

      {/* Categoría */}
      <div className="space-y-1.5">
        <Label htmlFor="ident-categoria" className={cn('text-sm font-medium text-foreground', missing('tipo') && 'text-amber-600')}>
          Categoría
          <span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
          <HintTooltip
            text="Las 6 categorías fijas de PC: Notebooks, Notebooks Convertibles, Desktops, LT Gaming, DT Gaming y Consola."
            label="Ayuda de Categoría"
          />
        </Label>
        {categoriaOptions.length > 0 ? (
          <Select value={categoria} onValueChange={handleCategoria} disabled={disabled}>
            <SelectTrigger id="ident-categoria" className={cn(fieldCls, missing('tipo') && 'border-amber-400')}>
              <SelectValue placeholder="Selecciona la categoría" />
            </SelectTrigger>
            <SelectContent className="max-h-64 custom-scrollbar">
              {categoriaOptions.map((c) => (
                <SelectItem key={c} value={c} className="text-sm">
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id="ident-categoria"
            value={categoria}
            onChange={(e) => onChange('tipo', e.target.value)}
            disabled={disabled}
            className={cn(fieldCls, missing('tipo') && 'border-amber-400')}
            placeholder="Notebooks, Desktops, LT Gaming…"
          />
        )}
      </div>

      {/* Familia — filtered by marca + categoría */}
      <div className="space-y-1.5">
        <Label htmlFor="ident-familia" className={cn('text-sm font-medium text-foreground', missing('nombre') && 'text-amber-600')}>
          Familia
          <span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
          <HintTooltip
            text="La lista se filtra automáticamente por la marca y la categoría elegidas; sin catálogo disponible se escribe libre."
            label="Ayuda de Familia"
          />
          <span className="ml-0.5 text-xs font-normal text-muted-foreground">
            {options.familias.length > 0
              ? `· ${familiaOptions.length} opciones${marca ? ` de ${marca}` : ''}${categoria ? ` · ${categoria}` : ''}`
              : '· texto libre'}
          </span>
        </Label>
        {loading ? (
          <div className="flex items-center gap-2 h-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando familias…
          </div>
        ) : options.familias.length > 0 ? (
          <Select
            value={familia}
            onValueChange={(v) => onChange('nombre', v)}
            disabled={disabled}
          >
            <SelectTrigger id="ident-familia" className={cn(fieldCls, missing('nombre') && 'border-amber-400')}>
              <SelectValue
                placeholder={
                  marca || categoria
                    ? 'Familias filtradas por marca y categoría'
                    : 'Selecciona marca y categoría para filtrar'
                }
              />
            </SelectTrigger>
            <SelectContent className="max-h-64 custom-scrollbar">
              {familiaOptions.map((f) => (
                <SelectItem key={f} value={f} className="text-sm">
                  {f}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id="ident-familia"
            value={familia}
            onChange={(e) => onChange('nombre', e.target.value)}
            disabled={disabled}
            className={cn(fieldCls, missing('nombre') && 'border-amber-400')}
            placeholder="ej: HP Laptop, HP Omen Desktop…"
          />
        )}
      </div>

      {/* Temporada — dynamic 3-year rolling window (SPRING / BTS / XMAS) */}
      <div className="space-y-1.5">
        <Label htmlFor="ident-coleccion" className={cn('text-sm font-medium text-foreground', missing('coleccion') && 'text-amber-600')}>
          Temporada
          <span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
          <HintTooltip
            text="Ventana dinámica de 3 años: SPRING (1 ene–30 abr), BTS (1 may–30 sep) y XMAS (1 oct–31 dic)."
            label="Ayuda de Temporada"
          />
          <span className="ml-0.5 text-xs font-normal text-muted-foreground">
            · SPRING · BTS · XMAS ({seasonOptions[0]?.year}–{seasonOptions[seasonOptions.length - 1]?.year})
          </span>
        </Label>
        <Select
          value={coleccion}
          onValueChange={(v) => onChange('coleccion', v)}
          disabled={disabled}
        >
          <SelectTrigger id="ident-coleccion" className={cn(fieldCls, missing('coleccion') && 'border-amber-400')}>
            <SelectValue placeholder="Selecciona la temporada" />
          </SelectTrigger>
          <SelectContent className="max-h-80 custom-scrollbar">
            {temporadaOptions.map((opt) => (
              <SelectItem key={opt.value} value={opt.value} className="text-sm py-2">
                <span className="flex flex-col items-start gap-0.5 py-0.5">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <CalendarRange className="h-3 w-3 text-muted-foreground" />
                    {opt.value}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {opt.rangeLabel}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {getSeasonRanges()}
        </p>
      </div>

      {/* Gamer */}
      <div className="space-y-1.5">
        <Label htmlFor="ident-gamer" className={cn('text-sm font-medium text-foreground', missing('gamer') && 'text-amber-600')}>
          Gamer
          <span className="ml-0.5 text-red-500" aria-hidden="true">*</span>
          <HintTooltip
            text="Define si el equipo es gaming (Sí / No). Es un dato de catálogo: no se extrae de la ficha técnica."
            label="Ayuda de Gamer"
          />
        </Label>
        <Select value={data.gamer || ''} onValueChange={(v) => onChange('gamer', v)} disabled={disabled}>
          <SelectTrigger id="ident-gamer" className={cn('text-sm h-10 w-full sm:max-w-[180px]', missing('gamer') && 'border-amber-400')}>
            <SelectValue placeholder="Sí / No" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="Sí" className="text-sm">Sí</SelectItem>
            <SelectItem value="No" className="text-sm">No</SelectItem>
          </SelectContent>
        </Select>
      </div>

    </div>
  );
}
