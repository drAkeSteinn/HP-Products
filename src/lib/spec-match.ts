/**
 * Spec standardization engine — compares values (extracted by the LLM or
 * typed by the user) against the specs database synced from the global DB
 * (CPUs, GPUs, Ram, Storage, Screens).
 *
 * Core idea: each category has ONE identifying "key" value. Selecting it
 * resolves every other attribute from the global DB row:
 *   - CPUs       → key = SERIE (e.g. "1340P") → modelo, marca, turbo, núcleos, IA
 *   - Ram        → key = Frecuencia (e.g. "3200") → tipo (DDR4-SDRAM...) + capacidades válidas
 *   - GPUs       → key = FAMILY + SERIE (+VRAM) → marca, tipo
 *   - Storage    → key = Capacidad + Tipo
 *   - Screens    → 5 independent datasets (pulgadas, tipo, resolución, refresco, nits)
 *
 * Pure functions — no DB access (routes inject the rows).
 */

export interface SpecRowInput {
  id: string;
  category: string;
  datasetKey: string;
  data: Record<string, unknown>;
}

export interface SpecInfoChip {
  label: string;
  value: string;
}

export interface SpecCandidate {
  specId: string;
  category: string;
  datasetKey: string;
  /** Identifying value shown prominently in the dropdown (SERIE, frecuencia, ...) */
  primary: string;
  /** Canonical composed value to write into the product field */
  composed: string;
  /** Full row contents rendered as informational chips */
  info: SpecInfoChip[];
  score: number;
  /** RAM rows: ALL capacities valid for this frequency (picker options). */
  capacityOptions?: string[];
  /** Local downloaded image (badges-cpu / badges-gpu), when the row has one. */
  imagen?: string;
}

export type MatchableFieldId = 'procesador' | 'memoria' | 'graficos' | 'almacenamiento' | 'pantalla';

export const MATCHABLE_FIELDS: MatchableFieldId[] = [
  'procesador',
  'memoria',
  'graficos',
  'almacenamiento',
  'pantalla',
];

/** Minimum search score for a candidate to be auto-applied. */
export const AUTO_APPLY_THRESHOLD = 6;

/** Normalize: lowercase, strip diacritics/™®, collapse spaces. Keeps ×, ", ., /, -, digits. */
export function normText(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[™®©℠]/g, '')
    .replace(/×/g, 'x')
    .replace(/\s+/g, ' ')
    .trim();
}

/** normText with ALL whitespace removed — for numeric+unit comparisons ("4 GB" ↔ "4gb"). */
function squash(s: unknown): string {
  return normText(s).replace(/\s+/g, '');
}

function tokenize(value: string): string[] {
  const out: string[] = [];
  for (const raw of normText(value).split(/\s+/)) {
    const cleaned = raw.replace(/^[^a-z0-9×."'-]+|[^a-z0-9×."'-]+$/gi, '');
    if (!cleaned) continue;
    out.push(cleaned);
    // Split hyphenated/slash tokens ("i5-1334u" → "i5" + "1334u") because the
    // global sheets store those parts in separate columns
    if (/[-/;,]/.test(cleaned)) {
      for (const p of cleaned.split(/[-/;,]+/)) {
        const t = p.trim();
        if (t && (t.length >= 2 || /\d/.test(t))) out.push(t);
      }
    }
  }
  return [...new Set(out)];
}

// ─── Category field accessors ────────────────────────────────────────────────

function rowVal(row: Record<string, unknown>, patterns: RegExp[]): string {
  for (const key of Object.keys(row)) {
    const nk = normText(key);
    for (const p of patterns) {
      if (p.test(nk)) return String(row[key] ?? '').trim();
    }
  }
  return '';
}

function rowValExact(row: Record<string, unknown>, names: string[]): string {
  for (const name of names) {
    for (const key of Object.keys(row)) {
      if (normText(key) === name) return String(row[key] ?? '').trim();
    }
  }
  return '';
}

export function cpuFields(row: Record<string, unknown>) {
  return {
    brand: rowValExact(row, ['brand']),
    modelo: rowValExact(row, ['modelo']),
    serie: rowValExact(row, ['serie']),
    turbo: rowVal(row, [/frecuencia/, /turbo/, /velocidad/, /speed/]),
    cores: rowVal(row, [/^cores$/, /^nucleos$/]),
    ia: rowVal(row, [/^ia$/]),
  };
}

export function ramFields(row: Record<string, unknown>) {
  return {
    frecuencia: rowVal(row, [/frecuencia/, /frequency/]),
    tipo: rowVal(row, [/^tipo$/, /^type$/]),
    capacidades: rowVal(row, [/capacidad/, /capacity/]),
  };
}

/** Split the RAM row's comma list of valid capacities ("2 GB,4 GB,8 GB"). */
function ramCapacityOptions(raw: string): string[] {
  return String(raw ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

export function gpuFields(row: Record<string, unknown>) {
  return {
    tipo: rowVal(row, [/gpu\/tipo/, /^tipo$/, /^type$/]),
    brand: rowVal(row, [/gpu\/brand/, /brand/, /marca/]),
    family: rowVal(row, [/gpu\/family/, /family/, /familia/, /linea/]),
    serie: rowVal(row, [/gpu\/serie/, /^serie$/, /serie$/, /model/]),
    vram: rowVal(row, [/vram/, /memoria dedicada/]),
  };
}

export function storageFields(row: Record<string, unknown>) {
  return {
    capacidad: rowVal(row, [/capacidad/, /capacity/, /size/]),
    tipo: rowVal(row, [/^tipo$/, /^type$/]),
  };
}

/** Filter out noise values (empty, N/A, 🔒 Row IDs, ...) */
function chip(label: string, value: string): SpecInfoChip | null {
  const v = value.trim();
  if (!v || /^n\/?\/?a$/i.test(v) || /^row id$/i.test(label)) return null;
  return { label: label.charAt(0).toUpperCase() + label.slice(1), value: v };
}

// ─── Composition (aligned with the global product sync format) ───────────────

const CORE_WORDS: Record<number, string> = {
  2: 'Dual Core', 3: 'Tri Core', 4: 'Quad Core', 5: 'Penta Core', 6: 'Hexa Core',
  7: 'Hepta Core', 8: 'Octa Core', 9: 'Nona Core', 10: 'Deca Core',
  12: 'Dodeca Core', 14: 'Tetradeca Core', 16: 'Hexadeca Core', 18: 'Octadeca Core',
  20: 'Icosa Core', 24: 'Tetracosa Core', 32: 'Dotriaconta Core', 64: 'Hexacontatetra Core',
};

function coresLabel(raw: string): string | null {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${CORE_WORDS[n] || `${n} Core`} (${n}) núcleos`;
}

/** Pick the entry of a comma list that appears in the query (else the first). */
function pickFromList(list: string, query: string): string {
  const entries = String(list ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (entries.length <= 1) return entries[0] || '';
  const nq = normText(query);
  const nsq = squash(query);
  // 1. Full entry matches ("DDR3L-SDRAM" ⊆ query)
  for (const e of entries) {
    if (nq.includes(normText(e)) || nsq.includes(squash(e))) return e;
  }
  // 2. Base token before "-" matches (datasheets say "DDR4", rows say
  //    "DDR4-SDRAM" — same trick for "DDR3L")
  for (const e of entries) {
    const base = normText(e).split('-')[0];
    if (base && base.length >= 3 && (nq.includes(base) || nsq.includes(squash(base)))) return e;
  }
  return entries[0] || '';
}

export function composeCpu(row: Record<string, unknown>): string {
  const f = cpuFields(row);
  // Identity part joined with spaces (matches the global sync format:
  // "Intel® Core™ i5 1340P"), attributes appended with " · ".
  const identity = [f.brand, f.modelo, f.serie].filter(Boolean).join(' ');
  const attrs: string[] = [];
  const cores = coresLabel(f.cores);
  if (cores) attrs.push(cores);
  if (f.turbo) attrs.push(f.turbo);
  if (/^true$/i.test(f.ia)) attrs.push('IA');
  return [identity, ...attrs].filter(Boolean).join(' · ');
}

/**
 * Compose RAM value: capacity comes from the extraction/user (row lists all
 * valid ones). When the type was picked explicitly in the cascade, it wins;
 * otherwise it is resolved from the row against the query.
 */
export function composeRam(row: Record<string, unknown>, capacity: string, query = '', selectedTipo = ''): string {
  const f = ramFields(row);
  const tipo = explicitTypeFromList(f.tipo, selectedTipo) || pickFromList(f.tipo, query || capacity);
  const freq = f.frecuencia ? `${f.frecuencia}` : '';
  return [capacity.trim(), tipo, freq].filter(Boolean).join(' ');
}

export function composeGpu(row: Record<string, unknown>): string {
  const f = gpuFields(row);
  // When the serie already contains the family ("Iris® XE Graphics" ⊇
  // "Graphics"), drop the family to avoid "Intel® Graphics Iris® XE Graphics".
  let family = f.family;
  if (family && f.serie && normText(f.serie).includes(normText(family))) family = '';
  if (family && f.serie && normText(family) === normText(f.serie)) family = '';
  const parts = [f.brand, family, f.serie].filter(Boolean);
  if (f.vram) parts.push(f.vram);
  return parts.join(' ');
}

export function composeStorage(row: Record<string, unknown>, query = '', selectedTipo = ''): string {
  const f = storageFields(row);
  const tipo = explicitTypeFromList(f.tipo, selectedTipo) || pickFromList(f.tipo, query);
  return [f.capacidad, tipo].filter(Boolean).join(' ');
}

/**
 * Return `selectedTipo` only when it is one of the row's comma-separated type
 * entries (normalized comparison) — else "" so the caller can fall back.
 */
function explicitTypeFromList(list: string, selectedTipo: string): string {
  const sel = normText(selectedTipo);
  if (!sel) return '';
  const entries = String(list ?? '').split(',').map((t) => normText(t.trim()));
  return entries.includes(sel) ? selectedTipo.trim() : '';
}

// ─── Cascade options (RAM tipo → frecuencia → capacidad, Storage tipo → capacidad, GPU tipo) ───

/** Split a comma-separated type list into clean entries. */
function splitTypes(raw: string): string[] {
  return String(raw ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t && !/^n\/?a$/i.test(t));
}

/** "DDR4-SDRAM" → "DDR4" (display only; the stored value keeps the full type). */
export function friendlyRamType(t: string): string {
  return String(t ?? '').replace(/-\s*SDRAM$/i, '').trim();
}

/** Numeric size of a capacity label ("512 GB" → 512, "1 TB" → 1024). */
function capacitySize(v: string): number {
  const m = normText(v).match(/([\d.]+)\s*(tb|gb)/);
  if (!m) return 0;
  return Number(m[1]) * (m[2] === 'tb' ? 1024 : 1);
}

/** Sort "512 GB", "1 TB", "128 GB" by real size. */
export function sortCapacities(values: string[]): string[] {
  return [...values].sort((a, b) => capacitySize(a) - capacitySize(b));
}

/** Distinct RAM types across all Ram rows, sorted alphabetically. */
export function ramTypeOptions(rows: SpecRowInput[]): string[] {
  const set = new Set<string>();
  for (const row of rows) {
    if (!FIELD_CATEGORY.memoria.test(row.category)) continue;
    for (const t of splitTypes(ramFields(row.data).tipo)) set.add(t);
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'es'));
}

/**
 * Frequency rows of the Ram sheet — optionally restricted to one type.
 * Empty `tipo` returns ALL rows (used by the auto-match to locate a
 * frequency regardless of the extracted type hint).
 */
export function ramFrequencyOptions(
  rows: SpecRowInput[],
  tipo = ''
): { frecuencia: string; rowId: string; datasetKey: string; capacidades: string[] }[] {
  const nt = normText(tipo);
  const out: { frecuencia: string; rowId: string; datasetKey: string; capacidades: string[] }[] = [];
  for (const row of rows) {
    if (!FIELD_CATEGORY.memoria.test(row.category)) continue;
    const f = ramFields(row.data);
    if (nt && !splitTypes(f.tipo).some((t) => normText(t) === nt)) continue;
    const freq = String(f.frecuencia ?? '').trim();
    if (!freq || /^n\/?a$/i.test(freq)) continue;
    out.push({
      frecuencia: freq,
      rowId: row.id,
      datasetKey: row.datasetKey,
      capacidades: ramCapacityOptions(f.capacidades),
    });
  }
  return out.sort((a, b) => Number(a.frecuencia) - Number(b.frecuencia));
}

/** Distinct Storage types across all Storage rows, sorted alphabetically. */
export function storageTypeOptions(rows: SpecRowInput[]): string[] {
  const set = new Set<string>();
  for (const row of rows) {
    if (!FIELD_CATEGORY.almacenamiento.test(row.category)) continue;
    for (const t of splitTypes(storageFields(row.data).tipo)) set.add(t);
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'es'));
}

/** Capacities available for a Storage type (rows whose Tipo list contains it). */
export function storageCapacityOptions(rows: SpecRowInput[], tipo: string): string[] {
  const nt = normText(tipo);
  const set = new Set<string>();
  for (const row of rows) {
    if (!FIELD_CATEGORY.almacenamiento.test(row.category)) continue;
    const f = storageFields(row.data);
    if (nt && !splitTypes(f.tipo).some((t) => normText(t) === nt)) continue;
    const cap = String(f.capacidad ?? '').trim();
    if (cap && !/^n\/?a$/i.test(cap)) set.add(cap);
  }
  return sortCapacities([...set]);
}

/**
 * Map a loose type hint ("DDR4", "LPDDR4X", "SSD") to a full option of the
 * list ("DDR4-SDRAM"…). Exact base match wins; ambiguous prefixes return "".
 */
export function matchTypeOption(options: string[], hint: string): string {
  const nh = normText(hint);
  if (!nh) return '';
  const baseOf = (t: string) => normText(t).split('-')[0];
  const exact = options.find((t) => normText(t) === nh || baseOf(t) === nh);
  if (exact) return exact;
  const partial = options.filter((t) => {
    const b = baseOf(t);
    return b.startsWith(nh) || nh.startsWith(b);
  });
  return partial.length === 1 ? partial[0] : '';
}

/** GPU/TIPO of a raw row → "DEDICADOS" | "INTEGRADOS" | "". */
export function gpuTipoOf(row: SpecRowInput): string {
  const nt = normText(gpuFields(row.data).tipo);
  if (/dedicad/.test(nt)) return 'DEDICADOS';
  if (/integrad/.test(nt)) return 'INTEGRADOS';
  return '';
}

export function composeGpuLabel(row: Record<string, unknown>): string {
  const f = gpuFields(row);
  const base = [f.family, f.serie].filter(Boolean).join(' ');
  return f.vram ? `${base} · ${f.vram}` : base;
}

// ─── Screen components ───────────────────────────────────────────────────────

export type ScreenComponentId = 'tamano' | 'resolucion' | 'refresco' | 'nits' | 'tipo';

export const SCREEN_COMPONENTS: { id: ScreenComponentId; label: string; datasetPattern: RegExp }[] = [
  { id: 'tamano', label: 'Pulgadas', datasetPattern: /pulgadas/i },
  { id: 'resolucion', label: 'Resolución', datasetPattern: /resoluc/i },
  { id: 'refresco', label: 'Refresco', datasetPattern: /refresco/i },
  { id: 'nits', label: 'Brillo', datasetPattern: /nits/i },
  { id: 'tipo', label: 'Tipo de panel', datasetPattern: /tipo de pantalla/i },
];

export interface ScreenComponents {
  tamano?: string;
  resolucion?: string;
  refresco?: string;
  nits?: string;
  tipo?: string;
}

/** Assemble the composed "pantalla" value from validated components. */
export function composePantalla(c: ScreenComponents): string {
  const tamano = c.tamano
    ? `${String(c.tamano).replace(/["”]+$/g, '').trim()}"`
    : '';
  return [tamano, c.resolucion, c.refresco, c.nits, c.tipo]
    .map((v) => (v || '').trim())
    .filter((v) => v && !/^n\/a$/i.test(v))
    .join(' · ');
}

/**
 * Split a composed/extracted pantalla value into its components so each one
 * can be validated against its dataset (e.g. "15.6" · 1920×1080 FHD · 60Hz ·
 * 250 nits · IPS").
 */
export function parseScreenComponents(value: string): ScreenComponents {
  const out: ScreenComponents = {};
  if (!value?.trim()) return out;

  const text = value;
  const ntext = normText(text);

  // Resolution: 1920x1080 (+ optional name like FHD)
  const resMatch = text.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})(\s*[a-z0-9+]+)?/i);
  if (resMatch) {
    const name = resMatch[3] ? ` ${resMatch[3].trim().toUpperCase()}` : '';
    out.resolucion = `${resMatch[1]}×${resMatch[2]}${name}`;
  }

  // Refresh: 60Hz / 120 Hz
  const hz = ntext.match(/(\d{2,3})\s*hz\b/);
  if (hz) out.refresco = `${hz[1]}Hz`;

  // Nits: 250 nits / 250-nits / plain "300" near "nits"
  const nits = ntext.match(/(\d{3,4})\s*nits?/) || ntext.match(/(\d{3,4})\s*cd/);
  if (nits) out.nits = `${nits[1]} nits`;

  // Size: 15.6" / 15.6 pulgadas / 14" — first decimal-ish number below 40
  const sizeMatch = text.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:pulgadas|["””])/i)
    || text.match(/\b(\d{1,2}[.,]\d{1,2})\b/);
  if (sizeMatch) {
    const n = parseFloat(sizeMatch[1].replace(',', '.'));
    if (Number.isFinite(n) && n > 3 && n < 45) out.tamano = `${n}`;
  }

  // Panel type keywords (order matters: matches the dataset style
  // "Antirreflejo/Mate OLED Multitáctil")
  const tipoMap: [RegExp, string][] = [
    [/brightview/i, 'BrightView'],
    [/antirreflejo|anti-?glare|mate/i, 'Antirreflejo/Mate'],
    [/oled/i, 'OLED'],
    [/\bips\b/i, 'IPS'],
    [/\bva\b/i, 'VA'],
    [/\btn\b/i, 'TN'],
    [/wled/i, 'WLED'],
    [/lcd/i, 'LCD'],
    [/t[áa]ctil|touch/i, 'Multitáctil'],
  ];
  const tipoParts: string[] = [];
  for (const [re, label] of tipoMap) {
    if (re.test(ntext) && !tipoParts.includes(label)) tipoParts.push(label);
  }
  if (tipoParts.length) {
    const order = ['Antirreflejo/Mate', 'BrightView', 'OLED', 'IPS', 'VA', 'TN', 'WLED', 'LCD', 'Multitáctil'];
    out.tipo = order.filter((t) => tipoParts.includes(t)).join(' ');
  }

  return out;
}

// ─── Search ──────────────────────────────────────────────────────────────────

const FIELD_CATEGORY: Record<MatchableFieldId, RegExp> = {
  procesador: /cpu|procesador|processor/i,
  memoria: /ram|memoria|memory/i,
  almacenamiento: /storage|almacenamiento|disco|drive/i,
  graficos: /gpu|graf|video/i,
  pantalla: /screen|pantalla|display|monitor/i,
};

export function categoryForField(fieldId: string): RegExp | null {
  return FIELD_CATEGORY[fieldId as MatchableFieldId] ?? null;
}

/** Resolve the product field ("procesador") or raw sheet name ("CPUs") to the field id. */
export function fieldForCategoryInput(input: string): MatchableFieldId | null {
  const n = normText(input);
  if (/^(cpu|procesador|processor)/.test(n)) return 'procesador';
  if (/^(ram|memoria|memory)/.test(n)) return 'memoria';
  if (/^(gpu|graf|video)/.test(n)) return 'graficos';
  if (/^(storage|almacenamiento|disco|drive)/.test(n)) return 'almacenamiento';
  if (/^(screen|pantalla|display|monitor)/.test(n)) return 'pantalla';
  return null;
}

function screenDatasetOf(datasetKey: string, datasetLabel: string): ScreenComponentId | null {
  const comp = SCREEN_COMPONENTS.find((c) => c.datasetPattern.test(datasetLabel));
  if (comp) return comp.id;
  // Fallback by range columns: A+B = tamaño, C = tipo, D = resolución, E = refresco, F = nits
  const col = datasetKey.match(/!([A-Z]+)\d/);
  if (col) {
    const map: Record<string, ScreenComponentId> = { A: 'tamano', C: 'tipo', D: 'resolucion', E: 'refresco', F: 'nits' };
    return map[col[1]] ?? null;
  }
  return null;
}

interface ScoredRow {
  row: SpecRowInput;
  score: number;
  primary: string;
  composed: string;
  info: SpecInfoChip[];
}

/**
 * The dataset's own value column ("Pulgadas Pantalla", "Resoluciones"…).
 * Never reads "Formato Equipo" — that column is platform metadata, not a
 * screen value, so N/A rows don't surface it as a candidate.
 */
function screenValueKeyOf(row: SpecRowInput): string {
  const d = row.data;
  const keys = Object.keys(d).filter((k) => !/row id/i.test(k) && normText(k) !== 'formato equipo');
  const comp = screenDatasetOf(row.datasetKey, Object.keys(d).join(' '));
  const compDef = SCREEN_COMPONENTS.find((c) => c.id === comp);
  if (compDef) {
    const own = keys.find((k) => compDef.datasetPattern.test(k));
    if (own) return own;
  }
  return (
    keys.find((k) => {
      const v = String(d[k] ?? '').trim();
      return v && !/^n\/a$/i.test(v);
    }) || ''
  );
}

function scoreRow(fieldId: MatchableFieldId, row: SpecRowInput, query: string): ScoredRow | null {
  const tokens = tokenize(query);
  if (!tokens.length) return null;
  const d = row.data;
  let score = 0;

  if (fieldId === 'procesador') {
    const f = cpuFields(d);
    const ns = squash(f.serie);
    for (const t of tokens) {
      const st = squash(t);
      if (ns && ns === st) score += 12;
      else if (ns && ns.includes(st) && st.length >= 3) score += 10;
      else if (normText(f.modelo).includes(normText(t))) score += 4;
      else if (normText(f.brand).includes(normText(t))) score += 2;
    }
    if (score <= 0) return null;
    return {
      row,
      score,
      primary: [f.serie, f.modelo].filter(Boolean).join(' — ') || '(sin serie)',
      composed: composeCpu(d),
      info: [
        chip('marca', f.brand),
        chip('modelo', f.modelo),
        chip('serie', f.serie),
        chip('turbo', f.turbo),
        chip('núcleos', f.cores ? `${f.cores}` : ''),
        chip('IA', /^true$/i.test(f.ia) ? 'Sí' : /^false$/i.test(f.ia) ? 'No' : ''),
      ].filter(Boolean) as SpecInfoChip[],
    };
  }

  if (fieldId === 'memoria') {
    const f = ramFields(d);
    const nfreq = squash(f.frecuencia);
    for (const t of tokens) {
      const st = squash(t);
      if (nfreq && nfreq === st) score += 12;
      else if (nfreq && nfreq.startsWith(st) && st.length >= 3) score += 6;
      if (/^(ddr|lpddr|sdram)/.test(st) && normText(f.tipo).includes(normText(t))) score += 4;
      if (/^\d+\s*(gb|tb)$/.test(st) && squash(f.capacidades).includes(st)) score += 1;
    }
    if (score <= 0) return null;
    // Info card shows ONLY the found values: frequency + the type picked for
    // this query (the row's full capacity list is NEVER dumped here — the
    // selected capacity appears in the card and in the picker below).
    return {
      row,
      score,
      primary: f.frecuencia ? `${f.frecuencia} MHz` : '(sin frecuencia)',
      // Capacity is intentionally excluded: it is chosen by the user/extracted
      // value (the row lists ALL valid capacities) and prepended client-side.
      composed: composeRam(d, '', query),
      capacityOptions: ramCapacityOptions(f.capacidades),
      info: [
        chip('frecuencia', f.frecuencia ? `${f.frecuencia} MHz` : ''),
        chip('tipo', pickFromList(f.tipo, query)),
      ].filter(Boolean) as SpecInfoChip[],
    };
  }

  if (fieldId === 'graficos') {
    const f = gpuFields(d);
    const nserie = squash(f.serie);
    for (const t of tokens) {
      const st = squash(t);
      if (nserie && nserie === st) score += 11;
      else if (nserie && nserie.includes(st) && st.length >= 3) score += 9;
      else if (normText(f.family).includes(normText(t)) && t.length >= 2) score += 5;
      else if (squash(f.vram).includes(st) && /\d/.test(st)) score += 3;
      else if (normText(f.brand).includes(normText(t))) score += 2;
      else if (normText(f.tipo).includes(normText(t))) score += 1;
    }
    if (score <= 0) return null;
    return {
      row,
      score,
      primary: composeGpuLabel(d) || '(sin serie)',
      composed: composeGpu(d),
      info: [
        chip('tipo', f.tipo),
        chip('marca', f.brand),
        chip('familia', f.family),
        chip('serie', f.serie),
        chip('VRAM', f.vram),
      ].filter(Boolean) as SpecInfoChip[],
    };
  }

  if (fieldId === 'almacenamiento') {
    const f = storageFields(d);
    const capNums = (f.capacidad.match(/\d+(\.\d+)?/g) || []).map((n) => squash(n));
    for (const t of tokens) {
      const st = squash(t);
      if (!st) continue;
      // Numeric tokens must match a capacity number EXACTLY ("1" must not
      // hit "120") — units are compared separately.
      if (/^\d+(\.\d+)?$/.test(st)) {
        if (capNums.includes(st)) score += 10;
        continue;
      }
      if (/^(tb|gb)$/.test(st)) {
        if (normText(f.capacidad).includes(st)) score += 3;
        continue;
      }
      if (st.length >= 2 && normText(f.tipo).includes(st)) score += 7;
    }
    if (score <= 0) return null;
    return {
      row,
      score,
      primary: [f.capacidad, pickFromList(f.tipo, query)].filter(Boolean).join(' ') || '(fila vacía)',
      composed: composeStorage(d, query),
      info: [
        chip('capacidad', f.capacidad),
        chip('tipo', f.tipo),
      ].filter(Boolean) as SpecInfoChip[],
    };
  }

  // pantalla — row belongs to one component dataset
  const valueKey = screenValueKeyOf(row);
  const value = valueKey ? String(d[valueKey] ?? '').trim() : '';
  if (!value || /^n\/a$/i.test(value)) return null;

  for (const t of tokens) {
    const st = squash(t);
    if (!st || st.length < 2) continue;
    // Exact dataset value ranks above partial containment ("60hz" vs "160hz")
    if (squash(value) === st) score += 10;
    else if (squash(value).includes(st)) score += 8;
  }
  if (score <= 0) return null;
  return {
    row,
    score,
    primary: value,
    composed: value,
    info: Object.keys(d)
      .filter((k) => !/row id/i.test(k))
      .map((k) => chip(k, String(d[k] ?? '')))
      .filter(Boolean) as SpecInfoChip[],
  };
}

export interface SearchResult {
  fieldId: MatchableFieldId;
  query: string;
  /** Optional sub-component for pantalla datasets */
  screenComponent?: ScreenComponentId;
  results: SpecCandidate[];
}

/** Local image path stored inside a spec row's flexible JSON. */
function imagenOf(data: Record<string, unknown>): string | undefined {
  const v = data._imagenLocal;
  return typeof v === 'string' && v.trim() ? v : undefined;
}

/**
 * Search the spec rows of a category for candidates matching `query`.
 * Optionally restrict screen datasets to one component (tamano, resolucion...).
 */
export function searchSpecs(
  fieldId: MatchableFieldId,
  query: string,
  rows: SpecRowInput[],
  options: { screenComponent?: ScreenComponentId; limit?: number } = {}
): SearchResult {
  const catRe = FIELD_CATEGORY[fieldId];
  const limit = options.limit ?? 14;
  if (!catRe || !query?.trim()) {
    return { fieldId, query, screenComponent: options.screenComponent, results: [] };
  }

  let pool = rows.filter((r) => catRe.test(r.category));
  if (fieldId === 'pantalla' && options.screenComponent) {
    pool = pool.filter((r) => screenDatasetOf(r.datasetKey, Object.keys(r.data).join(' ')) === options.screenComponent);
  }

  const scored: SpecCandidate[] = [];
  for (const row of pool) {
    const s = scoreRow(fieldId, row, query);
    if (s && s.score > 0) {
      scored.push({
        specId: row.id,
        category: row.category,
        datasetKey: row.datasetKey,
        primary: s.primary,
        composed: s.composed,
        info: s.info,
        score: s.score,
        capacityOptions: s.capacityOptions,
        imagen: imagenOf(row.data),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Prefer exact-key matches first, then deduplicate by composed value
  const seen = new Set<string>();
  const unique: SpecCandidate[] = [];
  for (const c of scored) {
    const key = `${normText(c.primary)}|${normText(c.composed)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
    if (unique.length >= limit) break;
  }

  return { fieldId, query, screenComponent: options.screenComponent, results: unique };
}

// ─── Browse mode — ALL available options of a category/dataset ──────────────

/**
 * Build the full list of available spec values for a field (browse mode).
 * Used when NOTHING was extracted from the datasheet: the dropdown must still
 * offer every value available in the specs DB (e.g. screen refresh rates).
 * Rows are NOT scored — they come in sheet order, deduplicated.
 */
export function browseOptions(
  fieldId: MatchableFieldId,
  rows: SpecRowInput[],
  options: { screenComponent?: ScreenComponentId; limit?: number } = {}
): SpecCandidate[] {
  const catRe = FIELD_CATEGORY[fieldId];
  const limit = options.limit ?? 200;
  if (!catRe) return [];

  let pool = rows.filter((r) => catRe.test(r.category));
  if (fieldId === 'pantalla' && options.screenComponent) {
    pool = pool.filter(
      (r) => screenDatasetOf(r.datasetKey, Object.keys(r.data).join(' ')) === options.screenComponent
    );
  }

  const seen = new Set<string>();
  const out: SpecCandidate[] = [];

  for (const row of pool) {
    const d = row.data;
    let cand: Pick<SpecCandidate, 'primary' | 'composed' | 'info'> | null = null;

    if (fieldId === 'procesador') {
      const f = cpuFields(d);
      if (!f.serie && !f.modelo) continue; // empty row
      const primary = [f.serie, f.modelo].filter(Boolean).join(' — ') || '(sin serie)';
      cand = {
        primary,
        composed: composeCpu(d),
        info: [
          chip('marca', f.brand),
          chip('modelo', f.modelo),
          chip('serie', f.serie),
          chip('turbo', f.turbo),
          chip('núcleos', f.cores ? `${f.cores}` : ''),
          chip('IA', /^true$/i.test(f.ia) ? 'Sí' : /^false$/i.test(f.ia) ? 'No' : ''),
        ].filter(Boolean) as SpecInfoChip[],
      };
    } else if (fieldId === 'memoria') {
      const f = ramFields(d);
      if (!f.frecuencia) continue;
      cand = {
        primary: `${f.frecuencia} MHz`,
        composed: composeRam(d, '', ''),
        capacityOptions: ramCapacityOptions(f.capacidades),
        info: [chip('frecuencia', `${f.frecuencia} MHz`), chip('tipo', pickFromList(f.tipo, ''))].filter(
          Boolean
        ) as SpecInfoChip[],
      };
    } else if (fieldId === 'graficos') {
      const f = gpuFields(d);
      const primary = composeGpuLabel(d);
      if (!primary) continue;
      cand = {
        primary,
        composed: composeGpu(d),
        info: [
          chip('tipo', f.tipo),
          chip('marca', f.brand),
          chip('familia', f.family),
          chip('serie', f.serie),
          chip('VRAM', f.vram),
        ].filter(Boolean) as SpecInfoChip[],
      };
    } else if (fieldId === 'almacenamiento') {
      const f = storageFields(d);
      const primary = [f.capacidad, pickFromList(f.tipo, '')].filter(Boolean).join(' ');
      if (!primary) continue;
      cand = {
        primary,
        composed: composeStorage(d, ''),
        info: [chip('capacidad', f.capacidad), chip('tipo', f.tipo)].filter(
          Boolean
        ) as SpecInfoChip[],
      };
    } else {
      // pantalla — the dataset's single value IS the option
      const valueKey = screenValueKeyOf(row);
      const value = valueKey ? String(d[valueKey] ?? '').trim() : '';
      if (!value || /^n\/a$/i.test(value)) continue;
      cand = {
        primary: value,
        composed: value,
        info: Object.keys(d)
          .filter((k) => !/row id/i.test(k))
          .map((k) => chip(k, String(d[k] ?? '')))
          .filter(Boolean) as SpecInfoChip[],
      };
    }

    if (!cand) continue;
    const key = `${normText(cand.primary)}|${normText(cand.composed)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      specId: row.id,
      category: row.category,
      datasetKey: row.datasetKey,
      ...cand,
      score: 0,
      imagen: imagenOf(row.data),
    });
    if (out.length >= limit) break;
  }

  return out;
}

/**
 * Parse a memoria value ("8 GB DDR4-3200", "16GB 3200 MHz", "16 GB DDR4 3200")
 * into capacity + frequency + memory-type hint. The type is only a hint —
 * the canonical type comes from the global RAM row of the matched frequency.
 */
export function parseMemoriaKey(value: string): {
  capacidad: string;
  frecuencia: string;
  tipo: string;
} {
  const capMatch = value.match(/\d+\s?(GB|TB)/i);
  // Search the frequency OUTSIDE the capacity ("128 GB" must not read as
  // 128 MHz): the remainder after the capacity token is scanned first.
  const rest = capMatch
    ? value.slice((capMatch.index ?? 0) + capMatch[0].length)
    : value;
  const ntext = normText(rest);
  const withUnit = ntext.match(/\b(\d{3,5})\s?(?:mhz|mts|mt)\b/);
  const freqMatch = withUnit || ntext.match(/\b(\d{3,5})\b/);
  let frecuencia = freqMatch ? freqMatch[1] : '';
  if (frecuencia) {
    const n = parseInt(frecuencia, 10);
    // Plausible DDR/LPDDR clock range (MHz)
    if (!Number.isFinite(n) || n < 200 || n > 10000) frecuencia = '';
  }
  const tipoMatch = value.match(/\b(lpddr\d+|ddr\d+|sdram|dram)\b/i);
  return {
    capacidad: capMatch ? capMatch[0].toUpperCase().replace(/\s+/g, ' ') : '',
    frecuencia,
    tipo: tipoMatch ? tipoMatch[1].toUpperCase() : '',
  };
}
