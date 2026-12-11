import { loadConfig } from '@/lib/app-config';
import { db } from '@/lib/db';
import { unwrapMakeBody } from '@/lib/webhook-client';

/**
 * Specs client for the global Make.com database.
 *
 * The webhook receives { type: "getspecs" } and returns the reference specs
 * database (processors, RAM, storage, screens, etc.).
 *
 * CURRENT FORMAT — Google Sheets values.batchGet wrapped by the Make HTTP module:
 * {
 *   body: {
 *     spreadsheetId: "...",
 *     valueRanges: [
 *       { range: "'Data-CPUs'!A1:F187", majorDimension: "ROWS",
 *         values: [[header1, header2...], [cell...], ...] },
 *       ...one range per sheet/column group...
 *     ]
 *   }
 * }
 *
 * Each valueRange becomes a "dataset" inside a category derived from the sheet
 * name ('Data-CPUs' → "CPUs" → label "Procesadores (CPU)"). A sheet may send
 * several ranges (e.g. Screens-Data sends one range per column group).
 *
 * Every row is stored as a flat JSON object keyed by the ORIGINAL header text,
 * so NEW fields/columns that appear later in the global DB are stored and
 * displayed automatically — no schema migration or code changes required.
 * On every sync the local tables are FULLY REPLACED by the global data.
 */

export interface WebhookSpec {
  category: string; // cleaned sheet name, e.g. "CPUs", "Ram", "Screens"
  datasetKey: string; // source range (unique per dataset)
  refKey?: string | null;
  data: Record<string, unknown>;
}

export interface WebhookDatasetMeta {
  key: string;
  category: string;
  sheet: string;
  label: string;
  headers: string[];
  position: number;
}

export interface SpecsSyncResult {
  ok: boolean;
  status: 'data' | 'accepted' | 'error';
  message: string;
  specs?: WebhookSpec[];
  datasets?: WebhookDatasetMeta[];
  categories?: string[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Category naming
// ─────────────────────────────────────────────────────────────────────────────

/** Friendly labels for known categories (fallback = cleaned sheet name). */
const CATEGORY_LABELS: Record<string, string> = {
  cpu: 'Procesadores (CPU)',
  cpus: 'Procesadores (CPU)',
  procesadores: 'Procesadores (CPU)',
  gpu: 'Gráficos (GPU)',
  gpus: 'Gráficos (GPU)',
  ram: 'Memoria RAM',
  memoria: 'Memoria RAM',
  storage: 'Almacenamiento',
  almacenamiento: 'Almacenamiento',
  screens: 'Pantallas',
  displays: 'Pantallas',
  pantallas: 'Pantallas',
};

/** 'Data-CPUs' → 'CPUs', 'Ram-Data' → 'Ram', "Screens Data" → 'Screens'. */
function cleanSheetName(sheet: string): string {
  let s = sheet.trim().replace(/^'+|'+$/g, '');
  s = s.replace(/^data[\s_-]+/i, '').replace(/[\s_-]+data$/i, '');
  return s.trim();
}

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category.toLowerCase()] || category;
}

/** "'Screens-Data'!C1:C47" → "Screens-Data". */
function sheetFromRange(range: string): string {
  const m = range.match(/^'?([^'!]+)'?!/);
  return m ? m[1].trim() : range.trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Webhook request
// ─────────────────────────────────────────────────────────────────────────────

export async function requestGlobalSpecs(): Promise<SpecsSyncResult> {
  const config = await loadConfig();
  const url = config.webhookUrl?.trim();
  if (!url) {
    return { ok: false, status: 'error', message: 'No hay URL de webhook configurada' };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'getspecs' }),
      signal: AbortSignal.timeout(240000),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      return {
        ok: false,
        status: 'error',
        message: `El webhook respondió con status ${res.status}${bodyText ? `: ${bodyText.trim().slice(0, 120)}` : ''}`,
      };
    }

    const text = await res.text();

    // Make.com responses with no payload
    const trimmed = text.trim();
    if (/^accepted$/i.test(trimmed) || trimmed === '') {
      return {
        ok: true,
        status: 'accepted',
        message:
          'El webhook aceptó la solicitud pero no devolvió datos (respuesta: "Accepted"). ' +
          'Verifica que el escenario de Make para "getspecs" incluya un módulo de respuesta con los datos.',
      };
    }

    const parsed = parseSpecsResponse(text);
    if (!parsed.ok || parsed.specs.length === 0) {
      return {
        ok: true,
        status: 'accepted',
        message:
          'El webhook respondió pero no se reconoció el formato de los datos. ' +
          `Respuesta: "${trimmed.slice(0, 120)}"`,
      };
    }

    const categories = [...new Set(parsed.specs.map((s) => s.category))];
    const datasetCount = parsed.datasets.length || [...new Set(parsed.specs.map((s) => s.datasetKey))].length;
    return {
      ok: true,
      status: 'data',
      message:
        `Specs recibidas: ${parsed.specs.length} registros en ${categories.length} categorías ` +
        `(${datasetCount} datasets).`,
      specs: parsed.specs,
      datasets: parsed.datasets,
      categories,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error de conexión con el webhook';
    return { ok: false, status: 'error', message };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Response parsing
// ─────────────────────────────────────────────────────────────────────────────

export function parseSpecsResponse(
  rawText: string
): { ok: boolean; specs: WebhookSpec[]; datasets: WebhookDatasetMeta[] } {
  const trimmed = rawText.trim();
  if (!trimmed) return { ok: false, specs: [], datasets: [] };

  let value: unknown = null;
  try {
    value = JSON.parse(trimmed);
  } catch {
    // Possibly malformed JSON — lenient matrix parse as a last resort below
  }

  if (value === null) {
    const rows = lenientMatrix(trimmed);
    if (rows.length) return legacySpecsFromMatrix(rows);
    return { ok: false, specs: [], datasets: [] };
  }

  // Unwrap the Make HTTP envelope { body, headers, statusCode }
  const body = unwrapMakeBody(value);

  // CURRENT format: Google Sheets valueRanges
  const fromRanges = parseValueRanges(body);
  if (fromRanges.ok) return fromRanges;

  // Legacy shapes (array of category objects, single matrix, etc.)
  const legacy = extractSpecs(body, trimmed, 0);
  // Ensure every spec has a dataset key (grouped per category)
  for (const s of legacy) {
    if (!s.datasetKey) s.datasetKey = `legacy:${s.category}`;
  }
  return { ok: legacy.length > 0, specs: legacy, datasets: [] };
}

/**
 * CURRENT format: iterate valueRanges; each range = one dataset.
 * Row 0 of "values" is the header row (the ranges start at row 1).
 */
function parseValueRanges(
  value: unknown
): { ok: boolean; specs: WebhookSpec[]; datasets: WebhookDatasetMeta[] } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, specs: [], datasets: [] };
  }
  const obj = value as Record<string, unknown>;
  const vrs = obj.valueRanges;
  if (!Array.isArray(vrs)) return { ok: false, specs: [], datasets: [] };

  const specs: WebhookSpec[] = [];
  const datasets: WebhookDatasetMeta[] = [];
  const usedKeys = new Map<string, number>();

  for (const vr of vrs) {
    if (!vr || typeof vr !== 'object') continue;
    const range = String((vr as Record<string, unknown>).range ?? '').trim();
    const values = (vr as Record<string, unknown>).values;
    if (!Array.isArray(values) || values.length === 0) continue;

    const headerRow = (values[0] as unknown[]).map((c) => String(c ?? '').trim());
    const headers = headerRow.filter(Boolean);
    if (!headers.length) continue;

    const sheet = sheetFromRange(range);
    const category = cleanSheetName(sheet) || 'General';

    // Unique dataset key (ranges may repeat in theory)
    const seen = usedKeys.get(range) ?? 0;
    usedKeys.set(range, seen + 1);
    const datasetKey = seen === 0 ? range || `sheet:${sheet}` : `${range}#${seen}`;

    for (const row of values.slice(1)) {
      if (!Array.isArray(row)) continue;
      const data: Record<string, unknown> = {};
      let hasValue = false;
      let firstValue: unknown = null;
      headerRow.forEach((h, i) => {
        if (!h) return;
        const v = row[i];
        if (v == null || v === '') return;
        data[h] = v;
        hasValue = true;
        if (firstValue === null) firstValue = v;
      });
      if (!hasValue) continue; // skip fully empty rows
      specs.push({
        category,
        datasetKey,
        refKey: firstValue != null ? String(firstValue) : null,
        data,
      });
    }

    datasets.push({
      key: datasetKey,
      category,
      sheet,
      label: '', // computed in a second pass below
      headers,
      position: datasets.length,
    });
  }

  // Second pass: compute dataset labels now that all ranges are known.
  // Single-dataset categories → category label; multi-dataset categories →
  // header names joined (e.g. "Pulgadas Pantalla · Formato Equipo").
  const perCategory = new Map<string, number>();
  for (const d of datasets) perCategory.set(d.category, (perCategory.get(d.category) ?? 0) + 1);
  for (const d of datasets) {
    d.label =
      (perCategory.get(d.category) ?? 0) <= 1
        ? categoryLabel(d.category)
        : d.headers.join(' · ');
  }

  return { ok: specs.length > 0, specs, datasets };
}

// ─────────────────────────────────────────────────────────────────────────────
// Legacy parsing (kept for compatibility with older webhook shapes)
// ─────────────────────────────────────────────────────────────────────────────

// Keys that may hold the payload in a wrapper object
const WRAPPER_KEYS = ['text', 'data', 'specs', 'results', 'items', 'records', 'payload'];

// Keys that may identify the category inside a row object.
// Only explicit category-ish names — generic keys like "tipo"/"type" are
// common DATA fields in spec tables (e.g. RAM type "DDR4") and must not
// be mistaken for the category.
const CATEGORY_KEYS = ['category', 'categoria', 'categoría', 'CATEGORY', 'Category'];

// Keys used (in priority order) to build the refKey of a row
const REFKEY_KEYS = [
  'id', 'ID', 'Id',
  'MODEL/INPUT', 'model', 'modelo', 'MODEL', 'Modelo',
  'code', 'codigo', 'código', 'sku', 'SKU',
  'name', 'nombre', 'NOMBRE', 'Name',
  'value', 'valor', 'key', 'clave',
];

function legacySpecsFromMatrix(rows: unknown[][]): {
  ok: boolean;
  specs: WebhookSpec[];
  datasets: WebhookDatasetMeta[];
} {
  const specs = arrayToSpecs(rows, '', 1);
  for (const s of specs) {
    if (!s.datasetKey) s.datasetKey = `legacy:${s.category}`;
  }
  return { ok: specs.length > 0, specs, datasets: [] };
}

function extractSpecs(value: unknown, rawFallback: string, depth: number): WebhookSpec[] {
  if (depth > 4) return [];
  if (value == null) return [];

  // String → try parse as JSON; if it fails, treat as one plain value row
  if (typeof value === 'string') {
    const s = value.trim();
    if (s.startsWith('[') || s.startsWith('{')) {
      try {
        return extractSpecs(JSON.parse(s), s, depth + 1);
      } catch {
        // malformed → lenient matrix split (same trick as products parser)
        const rows = lenientMatrix(s);
        if (rows.length) return arrayToSpecs(rows, '', depth + 1);
      }
      return [];
    }
    if (!s) return [];
    return [{ category: 'general', datasetKey: '', refKey: s, data: { value: s } }];
  }

  if (Array.isArray(value)) {
    return arrayToSpecs(value, '', depth);
  }

  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;

    // Wrapper object → unwrap known keys first
    for (const key of WRAPPER_KEYS) {
      if (obj[key] != null && Object.keys(obj).length <= 3) {
        const inner = extractSpecs(obj[key], '', depth + 1);
        if (inner.length) return inner;
      }
    }

    // Object whose values are arrays → each key is a category
    const arrayKeys = Object.keys(obj).filter((k) => Array.isArray(obj[k]));
    if (arrayKeys.length > 0) {
      const specs: WebhookSpec[] = [];
      for (const catKey of arrayKeys) {
        specs.push(...arrayToSpecs(obj[catKey] as unknown[], normalizeCategory(catKey), depth + 1));
      }
      if (specs.length) return specs;
    }

    // Plain object → treat as a single row
    const row = objectToRow(obj);
    if (row) {
      return [
        {
          category: readCategory(obj) || 'general',
          datasetKey: '',
          refKey: findRefKey(row),
          data: row,
        },
      ];
    }
  }

  return [];
}

function arrayToSpecs(arr: unknown[], defaultCategory: string, depth: number): WebhookSpec[] {
  if (!arr.length) return [];

  // Case A: array of objects
  if (arr.every((it) => it && typeof it === 'object' && !Array.isArray(it))) {
    const specs: WebhookSpec[] = [];
    arr.forEach((it) => {
      const obj = it as Record<string, unknown>;
      const row = objectToRow(obj);
      if (!row) return;
      specs.push({
        category: readCategory(obj) || defaultCategory || 'general',
        datasetKey: '',
        refKey: findRefKey(row),
        data: row,
      });
    });
    return specs;
  }

  // Case B: array of arrays → matrix (first row = headers) or nested blocks
  if (arr.every((it) => Array.isArray(it))) {
    // Nested blocks: [["catname", [...]]] or [[[rows]],[[rows]]]
    const blocks: WebhookSpec[] = [];
    for (const block of arr as unknown[][]) {
      if (block.length === 2 && typeof block[0] === 'string' && Array.isArray(block[1])) {
        blocks.push(...arrayToSpecs(block[1], normalizeCategory(block[0]), depth + 1));
      } else if (block.every((x) => Array.isArray(x))) {
        blocks.push(...arrayToSpecs(block, defaultCategory, depth + 1));
      }
    }
    if (blocks.length) return blocks;

    // Plain matrix with header row
    const matrix = arr as unknown[][];
    const header = matrix[0]?.map((c) => String(c ?? '').trim());
    const looksLikeHeader = header?.length > 0 && header.every((h) => h && isNaN(Number(h)));
    if (looksLikeHeader) {
      const specs: WebhookSpec[] = [];
      for (const row of matrix.slice(1)) {
        const obj: Record<string, unknown> = {};
        header.forEach((h, i) => {
          obj[h] = row[i] ?? '';
        });
        const flat = objectToRow(obj);
        if (flat) {
          specs.push({
            category: readCategory(flat) || defaultCategory || 'general',
            datasetKey: '',
            refKey: findRefKey(flat),
            data: flat,
          });
        }
      }
      if (specs.length) return specs;
    }
    // No usable header — rows of raw values
    return matrix.flatMap((row) => arrayToSpecs(row, defaultCategory, depth + 1));
  }

  // Case C: mixed / scalar entries
  return arr
    .filter((it) => it != null && (typeof it !== 'object' || Array.isArray(it)))
    .map((it) => ({
      category: defaultCategory || 'general',
      datasetKey: '',
      refKey: String(it),
      data: { value: it },
    }));
}

/** Convert an object into a flat row: nested objects/arrays → JSON strings. */
function objectToRow(obj: Record<string, unknown>): Record<string, unknown> | null {
  const row: Record<string, unknown> = {};
  let hasValue = false;
  for (const [k, v] of Object.entries(obj)) {
    if (v == null || v === '') continue;
    hasValue = true;
    if (typeof v === 'object') {
      row[k] = JSON.stringify(v);
    } else {
      row[k] = v;
    }
  }
  return hasValue ? row : null;
}

function readCategory(obj: Record<string, unknown>): string | null {
  for (const key of CATEGORY_KEYS) {
    const v = obj[key];
    if (v != null && typeof v === 'string' && v.trim()) return normalizeCategory(v);
    if (v != null && typeof v !== 'object') {
      const s = String(v).trim();
      if (s) return normalizeCategory(s);
    }
  }
  return null;
}

function normalizeCategory(raw: string): string {
  const clean = raw.trim().replace(/[_-]+/g, ' ');
  if (!clean) return 'general';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function findRefKey(row: Record<string, unknown>): string | null {
  for (const key of REFKEY_KEYS) {
    const exact = row[key];
    if (exact != null && String(exact).trim()) return String(exact).trim();
  }
  // Case-insensitive second pass
  const lowerMap = new Map(Object.keys(row).map((k) => [k.toLowerCase(), k]));
  for (const key of REFKEY_KEYS) {
    const hit = lowerMap.get(key.toLowerCase());
    if (hit && row[hit] != null && String(row[hit]).trim()) return String(row[hit]).trim();
  }
  // Fall back to the first non-empty value
  for (const v of Object.values(row)) {
    if (v != null && String(v).trim()) return String(v).trim();
  }
  return null;
}

/**
 * Lenient split of a malformed JSON matrix — same approach as the products
 * parser: rows are delimited by "],[" and cells by '",'.
 */
function lenientMatrix(text: string): unknown[][] {
  const clean = text.trim();
  if (!clean.startsWith('[')) return [];
  let body = clean.slice(1);
  if (body.endsWith(']')) body = body.slice(0, -1);

  const rowStrings = body.split(/\]\s*,\s*\[/);
  const rows: unknown[][] = [];
  for (const rowStr of rowStrings) {
    let s = rowStr.trim();
    if (s.startsWith('[')) s = s.slice(1);
    if (s.endsWith(']')) s = s.slice(0, -1);
    const cells = s.split('","').map((c) => {
      let out = c.trim();
      if (out.startsWith('"')) out = out.slice(1);
      if (out.endsWith('"')) out = out.slice(0, -1);
      return out.replace(/\\"/g, '"').trim();
    });
    if (cells.length) rows.push(cells);
  }
  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// Local DB persistence — FULL REPLACEMENT on every sync
// ─────────────────────────────────────────────────────────────────────────────

export async function saveGlobalSpecs(
  specs: WebhookSpec[],
  datasets: WebhookDatasetMeta[] = []
): Promise<{ created: number; categories: string[]; datasetCount: number }> {
  // Merge provided dataset meta with any dataset found only in the specs
  // (legacy parse paths don't emit meta).
  const metaByKey = new Map<string, WebhookDatasetMeta>();
  for (const d of datasets) metaByKey.set(d.key, d);

  // Discover column order for datasets without meta
  const discovered = new Map<string, { category: string; datasetKey: string; columns: string[] }>();
  for (const s of specs) {
    const mapKey = `${s.category}\u0000${s.datasetKey}`;
    const entry = discovered.get(mapKey);
    if (entry) {
      for (const k of Object.keys(s.data)) {
        if (!entry.columns.includes(k)) entry.columns.push(k);
      }
    } else {
      discovered.set(mapKey, {
        category: s.category,
        datasetKey: s.datasetKey,
        columns: Object.keys(s.data ?? {}),
      });
    }
  }
  for (const entry of discovered.values()) {
    if (!metaByKey.has(entry.datasetKey)) {
      metaByKey.set(entry.datasetKey, {
        key: entry.datasetKey,
        category: entry.category,
        sheet: '',
        label: entry.datasetKey.startsWith('legacy:')
          ? categoryLabel(entry.category)
          : entry.datasetKey,
        headers: entry.columns,
        position: metaByKey.size,
      });
    }
  }

  // Row position counters per dataset
  const counters = new Map<string, number>();

  await db.$transaction(async (tx) => {
    // Full replacement: wipe specs + datasets
    await tx.spec.deleteMany({});
    await tx.specDataset.deleteMany({});

    // Dataset metadata (authoritative header order)
    const metaList = [...metaByKey.values()].sort((a, b) => a.position - b.position);
    for (let i = 0; i < metaList.length; i++) {
      const meta = metaList[i];
      await tx.specDataset.create({
        data: {
          key: meta.key,
          category: meta.category,
          sheet: meta.sheet,
          label: meta.label,
          headers: JSON.stringify(meta.headers),
          recordCount: specs.filter((s) => s.datasetKey === meta.key).length,
          position: i,
        },
      });
    }

    // Records
    const CHUNK = 200;
    for (let i = 0; i < specs.length; i += CHUNK) {
      await tx.spec.createMany({
        data: specs.slice(i, i + CHUNK).map((s) => {
          const ckey = `${s.category}\u0000${s.datasetKey}`;
          const pos = counters.get(ckey) ?? 0;
          counters.set(ckey, pos + 1);
          return {
            category: s.category,
            datasetKey: s.datasetKey,
            refKey: s.refKey || null,
            position: pos,
            data: JSON.stringify(s.data ?? {}),
          };
        }),
      });
    }
  });

  const categories = [...new Set(specs.map((s) => s.category))];
  return { created: specs.length, categories, datasetCount: metaByKey.size };
}
