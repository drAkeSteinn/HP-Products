'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import { fieldColor } from '@/lib/field-colors';
import { HintTooltip } from '@/components/hint-tooltip';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  AUTO_APPLY_THRESHOLD,
  SCREEN_COMPONENTS,
  browseOptions,
  composePantalla,
  friendlyRamType,
  gpuTipoOf,
  matchTypeOption,
  normText,
  parseMemoriaKey,
  parseScreenComponents,
  ramFields,
  ramFrequencyOptions,
  ramTypeOptions,
  searchSpecs,
  sortCapacities,
  storageCapacityOptions,
  storageFields,
  storageTypeOptions,
  type MatchableFieldId,
  type ScreenComponentId,
  type ScreenComponents,
  type SpecCandidate,
  type SpecInfoChip,
  type SpecRowInput,
} from '@/lib/spec-match';
import {
  Boxes,
  Check,
  CheckCircle2,
  ChevronsUpDown,
  Loader2,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';

/** Reference stored in the product `_specsRef` metadata when a value is standardized. */
export interface SpecFieldRef {
  category: string;
  datasetKey?: string;
  specId?: string;
  primary?: string;
  composed?: string;
  parts?: { label: string; specId: string; value: string }[];
}

type CatStatus = 'idle' | 'matched' | 'manual' | 'review' | 'none';

/** Raw spec row as delivered by /api/specs/cascade. */
interface RawRow {
  id: string;
  category: string;
  datasetKey: string;
  data: Record<string, unknown>;
}

interface CpuState {
  query: string;
  results: SpecCandidate[];
  selected: SpecCandidate | null;
  loading: boolean;
  status: CatStatus;
}

/** RAM cascade: Tipo → Frecuencia → Capacidad. */
interface RamState {
  tipo: string;
  frecuencia: string;
  capacidad: string;
  status: CatStatus;
}

/** Storage cascade: Tipo → Capacidad. */
interface StorageState {
  tipo: string;
  capacidad: string;
  status: CatStatus;
}

/** GPU cascade: Dedicada/Integrada → modelo. */
interface GpuState {
  tipo: string;
  query: string;
  selected: SpecCandidate | null;
  status: CatStatus;
}

interface ScreenCompState {
  query: string;
  results: SpecCandidate[];
  selected: SpecCandidate | null;
  loading: boolean;
}

const CPU_META = {
  label: 'Procesador — serie',
  placeholder: 'Ej: 1340P, i5, Ryzen 5…',
  hint: 'Escribe solo la serie (ej: 1340P). Marca, modelo, núcleos y velocidad se completan en automático.',
};

function initCpu(): CpuState {
  return { query: '', results: [], selected: null, loading: false, status: 'idle' };
}
function initRam(): RamState {
  return { tipo: '', frecuencia: '', capacidad: '', status: 'idle' };
}
function initStorage(): StorageState {
  return { tipo: '', capacidad: '', status: 'idle' };
}
function initGpu(): GpuState {
  return { tipo: '', query: '', selected: null, status: 'idle' };
}
function initScreenComps(): Record<ScreenComponentId, ScreenCompState> {
  const empty: ScreenCompState = { query: '', results: [], selected: null, loading: false };
  return { tamano: { ...empty }, resolucion: { ...empty }, refresco: { ...empty }, nits: { ...empty }, tipo: { ...empty } };
}

/** Module-level debounce (avoids refs entirely). */
const searchTimers = new Map<string, ReturnType<typeof setTimeout>>();
function debouncedSearch(key: string, fn: () => Promise<void>, ms = 280) {
  const prev = searchTimers.get(key);
  if (prev) clearTimeout(prev);
  searchTimers.set(key, setTimeout(fn, ms));
}

interface SpecsMatcherProps {
  /** Extracted/current raw values per field — used as the auto-match input. */
  seed: Record<string, string>;
  /** Bump to re-run the auto-match against the specs DB. */
  seedKey: number;
  /** Called whenever a standardized value should replace the field value. */
  onApply: (fieldId: MatchableFieldId, composed: string, ref: SpecFieldRef | null) => void;
  /** Required fields (per the sync rule) that are still empty — highlighted amber. */
  missingIds?: Set<string>;
  /** Equipment platform (Categoría del paso 1) — filters the screen datasets (pulgadas, resolución…). */
  categoria?: string;
}

export function SpecsMatcher({ seed, seedKey, onApply, missingIds, categoria }: SpecsMatcherProps) {
  const missing = (id: string) => missingIds?.has(id) ?? false;

  // ─── Raw rows for the cascades (RAM · Storage · GPUs) ──────────────────────
  const [raw, setRaw] = useState<{ ram: RawRow[]; storage: RawRow[]; gpus: RawRow[] }>({
    ram: [],
    storage: [],
    gpus: [],
  });
  const [rawLoading, setRawLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ success: boolean; ram: RawRow[]; storage: RawRow[]; gpus: RawRow[] }>(
      '/api/specs/cascade'
    )
      .then((d) => {
        if (cancelled) return;
        setRaw({ ram: d.ram || [], storage: d.storage || [], gpus: d.gpus || [] });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRawLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ─── Cascade states ────────────────────────────────────────────────────────
  const [cpu, setCpu] = useState<CpuState>(initCpu);
  const [ram, setRam] = useState<RamState>(initRam);
  const [storage, setStorage] = useState<StorageState>(initStorage);
  const [gpu, setGpu] = useState<GpuState>(initGpu);
  const [screenComps, setScreenComps] = useState<Record<ScreenComponentId, ScreenCompState>>(initScreenComps);
  const [screenVals, setScreenVals] = useState<ScreenComponents>({});
  const [screenStatus, setScreenStatus] = useState<CatStatus>('idle');

  // ─── Derived cascade options ───────────────────────────────────────────────
  const ramTipos = useMemo(() => ramTypeOptions(raw.ram), [raw.ram]);
  const ramFreqs = useMemo(() => ramFrequencyOptions(raw.ram, ram.tipo), [raw.ram, ram.tipo]);
  const ramCaps = useMemo(() => {
    const row = ramFreqs.find((f) => f.frecuencia === ram.frecuencia);
    return row ? sortCapacities(row.capacidades) : [];
  }, [ramFreqs, ram.frecuencia]);

  const storageTipos = useMemo(() => storageTypeOptions(raw.storage), [raw.storage]);
  const storageCaps = useMemo(
    () => storageCapacityOptions(raw.storage, storage.tipo),
    [raw.storage, storage.tipo]
  );

  const gpuTipoById = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of raw.gpus) m.set(r.id, gpuTipoOf(r));
    return m;
  }, [raw.gpus]);

  /** GPU options for the combobox — client-side search over the raw rows. */
  const gpuList = useMemo(() => {
    const base = gpu.query.trim()
      ? searchSpecs('graficos', gpu.query, raw.gpus, { limit: 100 }).results
      : browseOptions('graficos', raw.gpus, { limit: 200 });
    const filtered = gpu.tipo ? base.filter((c) => gpuTipoById.get(c.specId) === gpu.tipo) : base;
    return filtered.slice(0, 14);
  }, [gpu.query, gpu.tipo, raw.gpus, gpuTipoById]);

  // ─── Search against the specs DB (procesador + pantalla) ───────────────────
  const runSearch = useCallback(
    async (
      fieldId: MatchableFieldId,
      q: string,
      screen?: ScreenComponentId,
      categoriaParam?: string
    ): Promise<SpecCandidate[]> => {
      // Empty query → BROWSE mode: all available values of the category/dataset.
      const params = new URLSearchParams({ category: fieldId });
      if (q?.trim()) {
        params.set('q', q);
        params.set('limit', '14');
      } else {
        params.set('browse', '1');
        params.set('limit', '200');
      }
      if (screen) params.set('screen', screen);
      if (screen === 'tamano' && categoriaParam) params.set('categoria', categoriaParam);
      try {
        const data = await apiFetch<{ success: boolean; results: SpecCandidate[] }>(
          `/api/specs/search?${params.toString()}`
        );
        return data.results || [];
      } catch {
        return [];
      }
    },
    []
  );

  // ─── Auto-match helpers ────────────────────────────────────────────────────

  const applyRefFor = useCallback(
    (cand: SpecCandidate): SpecFieldRef => ({
      category: cand.category,
      datasetKey: cand.datasetKey,
      specId: cand.specId,
      primary: cand.primary,
      composed: cand.composed,
    }),
    []
  );

  /** Write the standardized RAM value (only called with the 3 parts resolved). */
  const applyRamValues = useCallback(
    (tipo: string, frecuencia: string, capacidad: string) => {
      const row = ramFrequencyOptions(raw.ram).find((f) => f.frecuencia === frecuencia);
      const composed = [capacidad, tipo, frecuencia].filter(Boolean).join(' ');
      const ref: SpecFieldRef | null = row
        ? {
            category: 'Ram',
            datasetKey: row.datasetKey,
            specId: row.rowId,
            primary: `${frecuencia} MHz`,
            composed,
          }
        : null;
      onApply('memoria', composed, ref);
    },
    [raw.ram, onApply]
  );

  /** Write the standardized Storage value (tipo + capacidad resolved). */
  const applyStorageValues = useCallback(
    (cap: string, tipo: string) => {
      const row = raw.storage.find((r) => {
        const f = storageFields(r.data);
        return (
          normText(f.capacidad) === normText(cap) &&
          String(f.tipo ?? '')
            .split(',')
            .map((t) => normText(t.trim()))
            .includes(normText(tipo))
        );
      });
      const composed = [cap, tipo].filter(Boolean).join(' ');
      const ref: SpecFieldRef | null = row
        ? { category: row.category, datasetKey: row.datasetKey, specId: row.id, primary: composed, composed }
        : null;
      onApply('almacenamiento', composed, ref);
    },
    [raw.storage, onApply]
  );

  const autoMatchCpu = useCallback(
    async (value: string) => {
      if (!value?.trim()) {
        // Nothing extracted → preload the available options for the dropdown.
        const options = await runSearch('procesador', '');
        setCpu({ query: '', results: options, selected: null, loading: false, status: 'idle' });
        return;
      }
      setCpu((prev) => ({ ...prev, loading: true, query: value }));
      const results = await runSearch('procesador', value);
      const top = results[0];
      if (top && top.score >= AUTO_APPLY_THRESHOLD) {
        setCpu({ query: top.primary, results, selected: top, loading: false, status: 'matched' });
        onApply('procesador', top.composed, applyRefFor(top));
      } else if (results.length) {
        setCpu({ query: top.primary, results, selected: top, loading: false, status: 'review' });
        onApply('procesador', top.composed, applyRefFor(top));
      } else {
        setCpu({ query: value, results: [], selected: null, loading: false, status: 'none' });
      }
    },
    [runSearch, onApply, applyRefFor]
  );

  /** RAM auto-match: the frequency locates the row; type/capacity come with it. */
  const autoMatchRam = useCallback(
    (value: string) => {
      if (!value?.trim()) {
        setRam(initRam());
        return;
      }
      const { capacidad, frecuencia, tipo } = parseMemoriaKey(value);
      const allFreqs = ramFrequencyOptions(raw.ram);
      const freqRow = frecuencia ? allFreqs.find((f) => f.frecuencia === frecuencia) : undefined;
      if (freqRow) {
        const rowData = raw.ram.find((r) => r.id === freqRow.rowId);
        const rowTipos = rowData
          ? String(ramFields(rowData.data).tipo ?? '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean)
          : [];
        const chosenTipo =
          (tipo && rowTipos.find((t) => normText(t) === normText(tipo))) ||
          matchTypeOption(rowTipos, tipo) ||
          rowTipos[0] ||
          '';
        const cap =
          capacidad && freqRow.capacidades.some((c) => normText(c) === normText(capacidad))
            ? capacidad
            : '';
        setRam({
          tipo: chosenTipo,
          frecuencia: freqRow.frecuencia,
          capacidad: cap,
          status: chosenTipo && cap ? 'matched' : 'review',
        });
        if (chosenTipo && cap) applyRamValues(chosenTipo, freqRow.frecuencia, cap);
        return;
      }
      if (tipo) {
        const tipoOpt = matchTypeOption(ramTipos, tipo);
        if (tipoOpt) {
          setRam({ tipo: tipoOpt, frecuencia: '', capacidad: '', status: 'review' });
          return;
        }
      }
      setRam({ tipo: '', frecuencia: '', capacidad: '', status: 'none' });
    },
    [raw.ram, ramTipos, applyRamValues]
  );

  /** Storage auto-match: "512 GB SSD" → tipo + capacidad. */
  const autoMatchStorage = useCallback(
    (value: string) => {
      if (!value?.trim()) {
        setStorage(initStorage());
        return;
      }
      const capMatch = value.match(/\d+\s?(GB|TB)/i);
      const cap = capMatch ? capMatch[0].toUpperCase().replace(/\s+/g, ' ').trim() : '';
      const rest = capMatch ? value.slice((capMatch.index ?? 0) + capMatch[0].length) : value;
      const hintMatch = normText(rest).match(/\b(emmc|ssd|hdd|hibrido|hybrid)\b/);
      const tipoOpt = hintMatch ? matchTypeOption(storageTipos, hintMatch[1]) : '';

      if (tipoOpt && cap) {
        const rowsOk = raw.storage.some((r) => {
          const f = storageFields(r.data);
          return (
            normText(f.capacidad) === normText(cap) &&
            String(f.tipo ?? '')
              .split(',')
              .map((t) => normText(t.trim()))
              .includes(normText(tipoOpt))
          );
        });
        if (rowsOk) {
          setStorage({ tipo: tipoOpt, capacidad: cap, status: 'matched' });
          applyStorageValues(cap, tipoOpt);
        } else {
          setStorage({ tipo: tipoOpt, capacidad: '', status: 'review' });
        }
        return;
      }
      if (tipoOpt) {
        setStorage({ tipo: tipoOpt, capacidad: '', status: 'review' });
        return;
      }
      if (cap) {
        const rowsOk = raw.storage.filter(
          (r) => normText(storageFields(r.data).capacidad) === normText(cap)
        );
        const tipos = [
          ...new Set(
            rowsOk.flatMap((r) =>
              String(storageFields(r.data).tipo ?? '')
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
            )
          ),
        ];
        if (tipos.length === 1) {
          setStorage({ tipo: tipos[0], capacidad: cap, status: 'matched' });
          applyStorageValues(cap, tipos[0]);
          return;
        }
        setStorage({ tipo: '', capacidad: '', status: 'review' });
        return;
      }
      setStorage({ tipo: '', capacidad: '', status: 'none' });
    },
    [raw.storage, storageTipos, applyStorageValues]
  );

  /** GPU auto-match: search the rows, then derive dedicada/integrada from the hit. */
  const autoMatchGpu = useCallback(
    (value: string) => {
      if (!value?.trim()) {
        setGpu(initGpu());
        return;
      }
      const results = searchSpecs('graficos', value, raw.gpus, { limit: 20 }).results;
      const top = results[0];
      if (top) {
        const row = raw.gpus.find((r) => r.id === top.specId);
        setGpu({
          tipo: row ? gpuTipoOf(row) : '',
          query: top.primary,
          selected: top,
          status: top.score >= AUTO_APPLY_THRESHOLD ? 'matched' : 'review',
        });
        onApply('graficos', top.composed, applyRefFor(top));
      } else {
        setGpu({ tipo: '', query: '', selected: null, status: 'none' });
      }
    },
    [raw.gpus, onApply, applyRefFor]
  );

  const applyScreen = useCallback(
    (vals: ScreenComponents, parts: SpecFieldRef['parts']) => {
      const composed = composePantalla(vals);
      const ref: SpecFieldRef | null = parts?.length ? { category: 'Screens', parts } : null;
      onApply('pantalla', composed, ref);
    },
    [onApply]
  );

  const autoMatchScreen = useCallback(
    async (value: string) => {
      if (!value?.trim()) {
        setScreenStatus('idle');
        setScreenVals({});
        setScreenComps(initScreenComps());
        return;
      }
      const parsed = parseScreenComponents(value);
      setScreenComps(initScreenComps());
      setScreenVals({ ...parsed });
      setScreenStatus('loading');

      const parts: NonNullable<SpecFieldRef['parts']> = [];
      const finalVals: ScreenComponents = { ...parsed };
      let anyMatch = false;
      let anyCandidate = false;

      const comps = SCREEN_COMPONENTS.map((c) => c.id);
      await Promise.all(
        comps.map(async (compId) => {
          const rawVal = parsed[compId];
          if (!rawVal) {
            // Component not found in the datasheet → preload the available
            // options (e.g. ALL screen refresh rates) so the user can pick one.
            const options = await runSearch('pantalla', '', compId, categoria);
            setScreenComps((prev) => ({
              ...prev,
              [compId]: { query: '', results: options, selected: null, loading: false },
            }));
            return;
          }
          const results = await runSearch('pantalla', rawVal, compId, categoria);
          const top = results[0];
          if (top && top.score >= AUTO_APPLY_THRESHOLD) {
            anyMatch = true;
            finalVals[compId] = top.composed;
            parts.push({ label: compId, specId: top.specId, value: top.composed });
            setScreenComps((prev) => ({
              ...prev,
              [compId]: { query: rawVal, results, selected: top, loading: false },
            }));
          } else {
            if (results.length) anyCandidate = true;
            if (top) {
              // Partial similarity on this component → preselect it (amber review).
              finalVals[compId] = top.composed;
              parts.push({ label: compId, specId: top.specId, value: top.composed });
            } else {
              parts.push({ label: compId, specId: '', value: rawVal });
            }
            setScreenComps((prev) => ({
              ...prev,
              [compId]: { query: rawVal, results, selected: top ?? null, loading: false },
            }));
          }
        })
      );

      setScreenVals(finalVals);
      setScreenStatus(anyMatch ? 'matched' : anyCandidate ? 'review' : 'none');
      if (parts.length) {
        // Canonical order (SCREEN_COMPONENTS) — the searches run in parallel,
        // so without sorting the parts array would be in network-completion
        // order, which changes between runs and breaks ref comparisons.
        const order = new Map(SCREEN_COMPONENTS.map((c, i) => [c.id as string, i]));
        parts.sort((a, b) => (order.get(a.label) ?? 99) - (order.get(b.label) ?? 99));
        applyScreen(finalVals, parts);
      }
    },
    [applyScreen, runSearch, onApply, categoria]
  );

  // Re-run auto-match when the seed changes (extraction / product load) and
  // once the cascade rows are available.
  useEffect(() => {
    if (!seedKey || rawLoading) return;
    let cancelled = false;
    const s = seed;
    const run = async () => {
      if (cancelled) return;
      await Promise.all([
        autoMatchCpu(s.procesador || ''),
        Promise.resolve(autoMatchRam(s.memoria || '')),
        Promise.resolve(autoMatchStorage(s.almacenamiento || '')),
        Promise.resolve(autoMatchGpu(s.graficos || '')),
        autoMatchScreen(s.pantalla || ''),
      ]);
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [seedKey, rawLoading, seed, autoMatchCpu, autoMatchRam, autoMatchStorage, autoMatchGpu, autoMatchScreen]);

  // ─── Screen sizes filtered by the platform (Categoría del paso 1) ─────────
  const screenCompsRef = useRef(screenComps);
  useEffect(() => {
    screenCompsRef.current = screenComps;
  }, [screenComps]);
  const screenValsRef = useRef(screenVals);
  useEffect(() => {
    screenValsRef.current = screenVals;
  }, [screenVals]);

  useEffect(() => {
    let cancelled = false;
    runSearch('pantalla', screenCompsRef.current.tamano.query || '', 'tamano', categoria || '').then(
      (results) => {
        if (cancelled) return;
        const cur = screenValsRef.current.tamano;
        const stillValid = cur
          ? results.some(
              (r) => normText(r.composed) === normText(cur) || normText(r.primary) === normText(cur)
            )
          : true;
        setScreenComps((prev) => ({
          ...prev,
          tamano: { ...prev.tamano, results, loading: false, selected: stillValid ? prev.tamano.selected : null },
        }));
        if (cur && !stillValid) {
          const nextVals = { ...screenValsRef.current };
          delete nextVals.tamano;
          setScreenVals(nextVals);
          const parts = SCREEN_COMPONENTS.filter((c) => nextVals[c.id]).map((c) => ({
            label: c.id,
            specId: screenCompsRef.current[c.id]?.selected?.specId || '',
            value: nextVals[c.id] as string,
          }));
          applyScreen(nextVals, parts);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [categoria, runSearch, applyScreen]);

  // ─── Manual pick handlers ──────────────────────────────────────────────────

  const pickCpu = (cand: SpecCandidate) => {
    setCpu((prev) => ({ ...prev, selected: cand, status: 'manual', query: cand.primary }));
    onApply('procesador', cand.composed, applyRefFor(cand));
  };

  const handleRamTipo = (t: string) => {
    const stillValid =
      ram.frecuencia && ramFrequencyOptions(raw.ram, t).some((f) => f.frecuencia === ram.frecuencia);
    if (stillValid && ram.capacidad) {
      setRam({ tipo: t, frecuencia: ram.frecuencia, capacidad: ram.capacidad, status: 'manual' });
      applyRamValues(t, ram.frecuencia, ram.capacidad);
    } else {
      setRam({ tipo: t, frecuencia: '', capacidad: '', status: 'idle' });
      onApply('memoria', seed.memoria || '', null);
    }
  };

  const handleRamFreq = (f: string) => {
    const row = ramFreqs.find((x) => x.frecuencia === f);
    const keepCap =
      !!row && !!ram.capacidad && row.capacidades.some((c) => normText(c) === normText(ram.capacidad));
    if (keepCap && ram.tipo) {
      setRam({ ...ram, frecuencia: f, capacidad: ram.capacidad, status: 'manual' });
      applyRamValues(ram.tipo, f, ram.capacidad);
    } else {
      setRam({ ...ram, frecuencia: f, capacidad: '', status: 'idle' });
      onApply('memoria', seed.memoria || '', null);
    }
  };

  const handleRamCap = (c: string) => {
    setRam({ ...ram, capacidad: c, status: 'manual' });
    applyRamValues(ram.tipo, ram.frecuencia, c);
  };

  const handleStorageTipo = (t: string) => {
    const keep =
      storage.capacidad &&
      storageCapacityOptions(raw.storage, t).some((c) => normText(c) === normText(storage.capacidad));
    if (keep) {
      setStorage({ tipo: t, capacidad: storage.capacidad, status: 'manual' });
      applyStorageValues(storage.capacidad, t);
    } else {
      setStorage({ tipo: t, capacidad: '', status: 'idle' });
      onApply('almacenamiento', seed.almacenamiento || '', null);
    }
  };

  const handleStorageCap = (c: string) => {
    setStorage({ ...storage, capacidad: c, status: 'manual' });
    applyStorageValues(c, storage.tipo);
  };

  const handleGpuTipo = (t: string) => {
    setGpu({ tipo: t, query: '', selected: null, status: 'idle' });
    onApply('graficos', seed.graficos || '', null);
  };

  const pickGpu = (cand: SpecCandidate) => {
    setGpu((prev) => ({ ...prev, selected: cand, query: cand.primary, status: 'manual' }));
    onApply('graficos', cand.composed, applyRefFor(cand));
  };

  const clearField = (fieldId: MatchableFieldId) => {
    if (fieldId === 'procesador') {
      setCpu(initCpu());
      onApply('procesador', seed.procesador || '', null);
      return;
    }
    if (fieldId === 'memoria') {
      setRam(initRam());
      onApply('memoria', seed.memoria || '', null);
      return;
    }
    if (fieldId === 'almacenamiento') {
      setStorage(initStorage());
      onApply('almacenamiento', seed.almacenamiento || '', null);
      return;
    }
    if (fieldId === 'graficos') {
      setGpu(initGpu());
      onApply('graficos', seed.graficos || '', null);
      return;
    }
    // pantalla
    setScreenStatus('idle');
    setScreenVals({});
    setScreenComps(initScreenComps());
    onApply('pantalla', seed.pantalla || '', null);
  };

  const pickScreenComp = (compId: ScreenComponentId, cand: SpecCandidate) => {
    setScreenComps((prev) => ({
      ...prev,
      [compId]: { ...prev[compId], selected: cand },
    }));
    const nextVals: ScreenComponents = { ...screenVals, [compId]: cand.composed };
    setScreenVals(nextVals);
    setScreenStatus('manual');
    const parts: NonNullable<SpecFieldRef['parts']> = SCREEN_COMPONENTS.filter(
      (c) => nextVals[c.id]
    ).map((c) => ({
      label: c.id,
      specId: c.id === compId ? cand.specId : screenComps[c.id].selected?.specId || '',
      value: nextVals[c.id] as string,
    }));
    applyScreen(nextVals, parts);
  };

  // ─── Render helpers ────────────────────────────────────────────────────────

  const statusBadge = (status: CatStatus, loading: boolean) => {
    if (loading) {
      return (
        <Badge variant="outline" className="text-xs gap-1 text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Cargando…
        </Badge>
      );
    }
    switch (status) {
      case 'matched':
        return (
          <Badge className="bg-green-100 text-green-800 hover:bg-green-100 text-xs gap-1 border-transparent">
            <Check className="h-3 w-3" /> Auto
          </Badge>
        );
      case 'manual':
        return (
          <Badge className="bg-teal-100 text-teal-800 hover:bg-teal-100 text-xs gap-1 border-transparent">
            <Check className="h-3 w-3" /> Estandarizado
          </Badge>
        );
      case 'review':
        return (
          <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 text-xs gap-1 border-transparent">
            <TriangleAlert className="h-3 w-3" /> Parcial — revisar
          </Badge>
        );
      case 'none':
        return (
          <Badge variant="outline" className="text-xs gap-1 text-amber-700 border-amber-300 bg-amber-50">
            <TriangleAlert className="h-3 w-3" /> No encontrado
          </Badge>
        );
      default:
        return null;
    }
  };

  const infoCard = (chips: SpecInfoChip[], composed: string, imagen?: string, imagenAlt?: string) => (
    <div className="rounded-md border bg-muted/30 p-2.5 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5" /> Datos estandarizados
        </div>
        {imagen && (
          <img
            src={`/api/specs/image?path=${encodeURIComponent(imagen)}`}
            alt={`Imagen de ${imagenAlt || 'el componente'}`}
            className="h-14 w-14 object-contain rounded-md border bg-white shrink-0"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = 'none';
            }}
          />
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {chips.map((ic) => (
          <div key={ic.label} className="flex items-baseline justify-between gap-2 text-xs min-w-0">
            <span className="text-muted-foreground shrink-0">{ic.label}:</span>
            <span className="font-medium truncate" title={ic.value}>
              {ic.value}
            </span>
          </div>
        ))}
      </div>
      <div className="pt-1 border-t text-xs">
        <span className="text-muted-foreground">Se guardará: </span>
        <span className="font-semibold text-foreground">{composed}</span>
      </div>
    </div>
  );

  const clearBtn = (fieldId: MatchableFieldId, visible: boolean) =>
    visible ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label="Quitar estandarización"
            onClick={() => clearField(fieldId)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="max-w-[240px] text-xs">
          Quitar la estandarización y volver al valor extraído de la ficha
        </TooltipContent>
      </Tooltip>
    ) : null;

  /** Cascading dropdown — options computed locally from the synced rows. */
  const cascadeSelect = (
    label: string,
    value: string,
    placeholder: string,
    options: { value: string; label: string }[],
    onPick: (v: string) => void,
    disabled?: boolean,
    highlight?: boolean
  ) => (
    <div className="space-y-1 min-w-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onPick} disabled={disabled}>
        <SelectTrigger
          className={cn(
            'h-10 text-sm w-full justify-between',
            value && 'border-green-400 bg-green-50/50 dark:bg-green-950/20',
            !value && highlight && 'border-amber-400'
          )}
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className="max-h-56 custom-scrollbar">
          {options.length === 0 && (
            <div className="px-3 py-2 text-xs text-muted-foreground">Sin opciones</div>
          )}
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="text-sm">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  const cpuCombobox = () => (
    <Popover
      modal
      onOpenChange={(open) => {
        // Opening with no query and no results → load ALL available options
        if (open && !cpu.query && !cpu.results.length && !cpu.loading) {
          setCpu((prev) => ({ ...prev, loading: true }));
          runSearch('procesador', '').then((results) =>
            setCpu((prev) => ({ ...prev, results, loading: false }))
          );
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-label="Buscar procesador"
          className={cn(
            'w-full justify-between h-10 font-normal text-sm',
            cpu.selected && 'border-green-400 bg-green-50/50 dark:bg-green-950/20',
            !cpu.selected && missing('procesador') && 'border-amber-400'
          )}
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search className="h-3.5 w-3.5 shrink-0 opacity-50" />
            <span className={cn('truncate', !cpu.selected && 'text-muted-foreground')}>
              {cpu.selected ? cpu.selected.primary : cpu.query ? cpu.query : CPU_META.placeholder}
            </span>
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={CPU_META.placeholder}
            value={cpu.query}
            onValueChange={(v) => {
              setCpu((prev) => ({ ...prev, query: v, loading: true }));
              debouncedSearch('cat-procesador', async () => {
                const results = await runSearch('procesador', v);
                setCpu((prev) => ({ ...prev, results, loading: false }));
              });
            }}
          />
          <CommandList className="max-h-60 custom-scrollbar">
            <CommandEmpty>
              {cpu.loading ? (
                <span className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" /> Buscando…
                </span>
              ) : (
                <span className="py-3 text-xs text-muted-foreground">Sin resultados</span>
              )}
            </CommandEmpty>
            <CommandGroup>
              {cpu.results.map((c) => (
                <CommandItem key={c.specId} value={c.specId} onSelect={() => pickCpu(c)}>
                  <Check
                    className={cn(
                      'mr-1 h-3.5 w-3.5 shrink-0',
                      cpu.selected?.specId === c.specId ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-medium truncate">{c.primary}</span>
                    <span className="text-xs text-muted-foreground truncate">{c.composed}</span>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );

  const gpuCombobox = () => (
    <div className="space-y-1 min-w-0">
      <span className="text-xs text-muted-foreground">Modelo</span>
      <Popover modal>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-label="Buscar gráfico"
            disabled={!gpu.tipo}
            className={cn(
              'w-full justify-between h-10 font-normal text-sm',
              gpu.selected && 'border-green-400 bg-green-50/50 dark:bg-green-950/20',
              !gpu.selected && missing('graficos') && 'border-amber-400'
            )}
          >
            <span className="flex items-center gap-1.5 truncate">
              <Search className="h-3.5 w-3.5 shrink-0 opacity-50" />
              <span className={cn('truncate', !gpu.selected && 'text-muted-foreground')}>
                {gpu.selected
                  ? gpu.selected.primary
                  : gpu.query
                    ? gpu.query
                    : gpu.tipo
                      ? 'Busca el modelo…'
                      : 'Elige el tipo primero'}
              </span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Ej: RTX 3050, Iris Xe…"
              value={gpu.query}
              onValueChange={(v) => setGpu((prev) => ({ ...prev, query: v }))}
            />
            <CommandList className="max-h-60 custom-scrollbar">
              <CommandEmpty>
                <span className="py-3 text-xs text-muted-foreground">Sin resultados</span>
              </CommandEmpty>
              <CommandGroup>
                {gpuList.map((c) => (
                  <CommandItem key={c.specId} value={c.specId} onSelect={() => pickGpu(c)}>
                    <Check
                      className={cn(
                        'mr-1 h-3.5 w-3.5 shrink-0',
                        gpu.selected?.specId === c.specId ? 'opacity-100' : 'opacity-0'
                      )}
                    />
                    <div className="flex flex-col min-w-0">
                      <span className="text-sm font-medium truncate">{c.primary}</span>
                      <span className="text-xs text-muted-foreground truncate">{c.composed}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );

  const screenCompCombobox = (compId: ScreenComponentId, label: string, placeholder: string) => {
    const st = screenComps[compId];
    const patchComp = (patch: Partial<ScreenCompState>) =>
      setScreenComps((prev) => ({ ...prev, [compId]: { ...prev[compId], ...patch } }));
    return (
      <div key={compId} className="space-y-1">
        <span className="text-xs text-muted-foreground">{label}</span>
        <Popover
          modal
          onOpenChange={(open) => {
            // Opening empty → load ALL available values of this dataset
            if (open && !st.query && !st.results.length && !st.loading) {
              patchComp({ loading: true });
              runSearch('pantalla', '', compId, categoria).then((results) =>
                patchComp({ results, loading: false })
              );
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              role="combobox"
              aria-label={`Buscar ${label}`}
              className={cn(
                'w-full justify-between h-10 font-normal text-sm px-3',
                st.selected && 'border-green-400 bg-green-50/50 dark:bg-green-950/20',
                !st.selected && !screenVals[compId] && missing('pantalla') && 'border-amber-400'
              )}
            >
              <span className="truncate">
                {st.selected
                  ? st.selected.primary
                  : screenVals[compId]
                    ? String(screenVals[compId])
                    : placeholder}
              </span>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-48 p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder={placeholder}
                value={st.query}
                onValueChange={(v) => {
                  patchComp({ query: v, loading: true });
                  debouncedSearch(`screen-${compId}`, async () => {
                    const results = await runSearch('pantalla', v, compId, categoria);
                    patchComp({ results, loading: false });
                  });
                }}
              />
              <CommandList className="max-h-52 custom-scrollbar">
                <CommandEmpty>{st.loading ? 'Buscando…' : 'Sin resultados'}</CommandEmpty>
                <CommandGroup>
                  {st.results.map((c) => (
                    <CommandItem key={c.specId} value={c.specId} onSelect={() => pickScreenComp(compId, c)}>
                      <Check
                        className={cn(
                          'mr-1 h-3.5 w-3.5 shrink-0',
                          st.selected?.specId === c.specId ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                      <span className="text-xs truncate">{c.primary}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
    );
  };

  const sectionHeader = (
    fieldId: MatchableFieldId,
    label: string,
    hint: string,
    badge: React.ReactNode,
    clearVisible: boolean
  ) => (
    <div className="flex items-center gap-2 flex-wrap">
      <span
        className="w-2.5 h-2.5 rounded-full shrink-0"
        style={{ backgroundColor: fieldColor(fieldId) }}
      />
      <span className={cn('text-sm font-semibold', missing(fieldId) && 'text-amber-600')}>{label}</span>
      <span className="text-red-500" aria-hidden="true">*</span>
      <HintTooltip text={hint} label={`Ayuda de ${label}`} />
      {badge}
      <span className="ml-auto">{clearBtn(fieldId, clearVisible)}</span>
    </div>
  );

  const reviewNote = (text: React.ReactNode) => (
    <p className="text-xs leading-relaxed text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
      {text}
    </p>
  );

  const noneNote = (text: React.ReactNode) => (
    <div className="text-xs leading-relaxed text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 flex gap-1.5">
      <TriangleAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
      <span>{text}</span>
    </div>
  );

  // ─── Composed values (only complete cascades produce a value) ──────────────
  const ramComposed =
    ram.tipo && ram.frecuencia && ram.capacidad
      ? `${ram.capacidad} ${ram.tipo} ${ram.frecuencia}`
      : '';
  const storageComposed = storage.tipo && storage.capacidad ? `${storage.capacidad} ${storage.tipo}` : '';

  return (
    <div className="rounded-lg border">
      <div className="flex items-center justify-between px-4 py-2.5 border-b bg-muted/40">
        <span className="text-sm font-semibold flex items-center gap-1.5">
          <Boxes className="h-4 w-4 text-hp-blue" />
          Componentes del equipo
          <HintTooltip
            text="Cada componente se estandariza automáticamente con el catálogo de specs: verde = coincidencia exacta, amarillo = parcial (revisar), gris = no encontrado y se conserva el valor extraído."
            label="Ayuda de Componentes"
          />
        </span>
        <span className="text-xs text-muted-foreground hidden sm:block">
          Estandarizados en automático al extraer
        </span>
      </div>
      <div className="p-4 space-y-5">
        {/* Legend — how each state is signaled */}
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground border-b pb-2.5">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-green-500 shrink-0" /> Coincidencia exacta (auto)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" /> Parcial — revisa las selecciones
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" /> No encontrado — se conserva el valor
            extraído
          </span>
        </div>

        {/* Procesador — search by serie */}
        <div className="space-y-2">
          {sectionHeader(
            'procesador',
            CPU_META.label,
            CPU_META.hint,
            statusBadge(cpu.status, cpu.loading),
            !!cpu.selected
          )}
          {cpuCombobox()}
          {cpu.status === 'review' &&
            reviewNote(
              <>
                Coincidencia <strong>parcial</strong> — se preseleccionó la más parecida. Ábrela para elegir otra o
                quítala si ninguna corresponde.
              </>
            )}
          {cpu.status === 'none' &&
            noneNote(
              <>
                <strong>No se encontró.</strong> Limpia el buscador para ver todas las opciones disponibles y elegir
                una, o conserva el dato extraído tal cual{cpu.query ? `: "${cpu.query}"` : ''}.
              </>
            )}
          {cpu.selected &&
            infoCard(cpu.selected.info, cpu.selected.composed, cpu.selected.imagen, cpu.selected.primary)}
        </div>

        {/* Memoria RAM — Tipo → Frecuencia → Capacidad */}
        <div className="space-y-2">
          {sectionHeader(
            'memoria',
            'Memoria RAM',
            'Primero elige el tipo de memoria (DDR4, LPDDR5…), después la frecuencia y por último la capacidad. Las opciones se filtran entre sí según el catálogo.',
            statusBadge(ram.status, rawLoading),
            !!(ram.tipo || ram.frecuencia || ram.capacidad)
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {cascadeSelect(
              'Tipo de RAM',
              ram.tipo,
              rawLoading ? 'Cargando…' : ramTipos.length ? 'Ej: DDR4' : 'Sincroniza specs',
              ramTipos.map((t) => ({ value: t, label: friendlyRamType(t) })),
              handleRamTipo,
              rawLoading || ramTipos.length === 0,
              missing('memoria')
            )}
            {cascadeSelect(
              'Frecuencia',
              ram.frecuencia,
              ram.tipo ? 'Ej: 3200 MHz' : 'Elige el tipo primero',
              ramFreqs.map((f) => ({ value: f.frecuencia, label: `${f.frecuencia} MHz` })),
              handleRamFreq,
              !ram.tipo,
              missing('memoria')
            )}
            {cascadeSelect(
              'Capacidad',
              ram.capacidad,
              ram.frecuencia ? 'Ej: 16 GB' : 'Elige la frecuencia primero',
              ramCaps.map((c) => ({ value: c, label: c })),
              handleRamCap,
              !ram.frecuencia,
              missing('memoria')
            )}
          </div>
          {ram.status === 'review' &&
            reviewNote(
              <>
                Coincidencia <strong>parcial</strong> — la memoria extraída no está completa en el catálogo. Completa
                los filtros que faltan; se conservó el valor extraído mientras tanto.
              </>
            )}
          {ram.status === 'none' &&
            noneNote(
              <>
                <strong>No se encontró.</strong> Se conserva el valor extraído
                {seed.memoria ? `: "${seed.memoria}"` : ''}. También puedes armarla manualmente con los tres filtros.
              </>
            )}
          {ramComposed &&
            infoCard(
              [
                { label: 'Capacidad', value: ram.capacidad },
                { label: 'Frecuencia', value: `${ram.frecuencia} MHz` },
                { label: 'Tipo', value: ram.tipo },
              ],
              ramComposed
            )}
        </div>

        {/* Gráficos — Dedicada/Integrada → modelo */}
        <div className="space-y-2">
          {sectionHeader(
            'graficos',
            'Gráficos',
            'Primero elige si el gráfico es dedicado o integrado; después busca el modelo. La lista se filtra según el tipo.',
            statusBadge(gpu.status, rawLoading),
            !!(gpu.tipo || gpu.selected)
          )}
          <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-2">
            {cascadeSelect(
              'Tipo de gráficos',
              gpu.tipo,
              'Dedicada o integrada',
              [
                { value: 'DEDICADOS', label: 'Dedicada' },
                { value: 'INTEGRADOS', label: 'Integrada' },
              ],
              handleGpuTipo,
              rawLoading,
              missing('graficos')
            )}
            {gpuCombobox()}
          </div>
          {gpu.status === 'review' &&
            reviewNote(
              <>
                Coincidencia <strong>parcial</strong> — se preseleccionó la más parecida. Ábrela para elegir otra o
                quítala si ninguna corresponde.
              </>
            )}
          {gpu.status === 'none' &&
            noneNote(
              <>
                <strong>No se encontró.</strong> Se conserva el valor extraído
                {seed.graficos ? `: "${seed.graficos}"` : ''}. También puedes elegir el tipo y buscar el modelo.
              </>
            )}
          {gpu.selected && infoCard(gpu.selected.info, gpu.selected.composed, gpu.selected.imagen, gpu.selected.primary)}
        </div>

        {/* Almacenamiento — Tipo → Capacidad */}
        <div className="space-y-2">
          {sectionHeader(
            'almacenamiento',
            'Almacenamiento',
            'Primero elige el tipo de almacenamiento (SSD, HDD, eMMC…) y después la capacidad disponible para ese tipo.',
            statusBadge(storage.status, rawLoading),
            !!(storage.tipo || storage.capacidad)
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {cascadeSelect(
              'Tipo de almacenamiento',
              storage.tipo,
              rawLoading ? 'Cargando…' : storageTipos.length ? 'Ej: SSD' : 'Sincroniza specs',
              storageTipos.map((t) => ({ value: t, label: t })),
              handleStorageTipo,
              rawLoading || storageTipos.length === 0,
              missing('almacenamiento')
            )}
            {cascadeSelect(
              'Capacidad',
              storage.capacidad,
              storage.tipo ? 'Ej: 512 GB' : 'Elige el tipo primero',
              storageCaps.map((c) => ({ value: c, label: c })),
              handleStorageCap,
              !storage.tipo,
              missing('almacenamiento')
            )}
          </div>
          {storage.status === 'review' &&
            reviewNote(
              <>
                Coincidencia <strong>parcial</strong> — el almacenamiento extraído no está completo en el catálogo.
                Completa los filtros que faltan; se conservó el valor extraído mientras tanto.
              </>
            )}
          {storage.status === 'none' &&
            noneNote(
              <>
                <strong>No se encontró.</strong> Se conserva el valor extraído
                {seed.almacenamiento ? `: "${seed.almacenamiento}"` : ''}. También puedes elegir el tipo y la
                capacidad manualmente.
              </>
            )}
          {storageComposed &&
            infoCard(
              [
                { label: 'Capacidad', value: storage.capacidad },
                { label: 'Tipo', value: storage.tipo },
              ],
              storageComposed
            )}
        </div>

        {/* Pantalla — 5 component datasets (valores filtrados por plataforma) */}
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: fieldColor('pantalla') }}
            />
            <span className={cn('text-sm font-semibold', missing('pantalla') && 'text-amber-600')}>
              Pantalla — componentes
            </span>
            <span className="text-red-500" aria-hidden="true">*</span>
            <HintTooltip
              text="Arma la pantalla pieza por pieza: pulgadas, resolución, refresco, brillo y tipo de panel. Los valores se filtran según la Categoría (formato de equipo) elegida en el paso 1 — por ejemplo, si eliges Consola solo aparecen pulgadas y resoluciones de consola."
              label="Ayuda de Pantalla"
            />
            {statusBadge(screenStatus, screenStatus === 'loading')}
            <span className="ml-auto">{clearBtn('pantalla', Object.keys(screenVals).length > 0)}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {screenCompCombobox('tamano', 'Pulgadas', '15.6…')}
            {screenCompCombobox('resolucion', 'Resolución', '1920×1080…')}
            {screenCompCombobox('refresco', 'Refresco', '60Hz…')}
            {screenCompCombobox('nits', 'Brillo', '250 nits…')}
            {screenCompCombobox('tipo', 'Tipo panel', 'IPS…')}
          </div>
          {!categoria && (
            <p className="text-xs text-muted-foreground">
              Tip: elige la <strong>Categoría</strong> en el paso 1 para que las opciones de pantalla (pulgadas,
              resolución…) se filtren por tipo de equipo (laptop, desktop, consola…).
            </p>
          )}
          {screenStatus === 'review' &&
            reviewNote(
              <>
                Algunos componentes coinciden solo <strong>parcialmente</strong> — revisa las selecciones
                preseleccionadas.
              </>
            )}
          {screenStatus === 'none' &&
            noneNote(
              <>
                <strong>No se encontró.</strong> Limpia el buscador de cualquier componente para ver todas las
                opciones disponibles y elegir una (ej. el refresco de pantalla).
              </>
            )}
          {Object.values(screenVals).some(Boolean) && (
            <div className="pt-1 border-t text-xs">
              <span className="text-muted-foreground">Se guardará: </span>
              <span className="font-semibold text-foreground">{composePantalla(screenVals)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
