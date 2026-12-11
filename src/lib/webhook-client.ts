import { loadConfig } from '@/lib/app-config';
import { db } from '@/lib/db';
import { getDefaultProductData } from '@/lib/fields';
import { PRODUCT_ROW_HEADERS, buildProductRow } from '@/lib/product-row';

/**
 * Webhook client for the global Make.com database.
 *
 * The webhook receives a JSON body with a "type" field:
 *  - { type: "getdata" }     → asks the global DB for all products
 *  - { type: "addproduct" }  → appends a new product row to the global sheet
 *
 * The addproduct payload carries the row multiple ways for maximum
 * compatibility:
 *  - "row": plain array of values ["A","B",...] in the sheet's column order —
 *    ready to feed Google Sheets' Add Row (values.append) directly.
 *  - "headers": the exact sheet column names, in the same order, so the
 *    scenario may map by name instead of position.
 *  - "product": the object form (sku/name/data) kept for convenience.
 *  - "sheetBody": the Google Sheets body PRE-ASSEMBLED as a JSON string —
 *    { majorDimension: "ROWS", values: [row] } — so Make can map it directly
 *    with {{1.sheetBody}} into the Sheets "Add Row" module.
 *
 * Response formats handled (the Make scenario is evolving):
 *  - { body: { range, majorDimension, values: [[headers],[row]...] } }  → current
 *    Google Sheets values.get output wrapped by the Make HTTP module
 *  - {"text": "[[...],[...]]"}  → Google Sheets rows (possibly with malformed
 *    inner JSON due to unescaped quotes in cell values)
 *  - Direct array of arrays (with or without header row)
 *  - Array of objects / {data:[...]} wrappers
 *
 * When a header row is present, columns are mapped BY HEADER NAME (see
 * HEADER_FIELD_MAP) instead of by fixed position, so the global sheet can
 * add/reorder columns without breaking the sync. Unknown headers are kept
 * in the product's "_global" raw map — nothing is lost.
 */

/**
 * Unwrap the Make.com HTTP module envelope: { body, headers, statusCode }.
 * "body" may be an object or a JSON string.
 */
export function unwrapMakeBody(value: unknown): unknown {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if ('body' in obj && obj.body != null) {
      let inner: unknown = obj.body;
      if (typeof inner === 'string') {
        try {
          inner = JSON.parse(inner);
        } catch {
          return inner;
        }
      }
      return inner;
    }
  }
  return value;
}

/**
 * Global sheet headers (as delivered by the webhook) mapped to internal
 * field names. Header matching is diacritic/case/emoji insensitive.
 *
 * Current layout (verified 2025): CPU/START-SPEED, CPU/GENERACIÓN and the
 * keyboard column were REMOVED from the global sheet; Image-Label was added
 * at the end. Kept here only as tolerant aliases in case older rows come by.
 */
const HEADER_FIELD_MAP: Record<string, string> = {
  'row id': 'rowId',
  'model/input': 'sku',
  'pc brand': 'marca',
  category: 'categoria',
  family: 'nombre',
  np: 'parte',
  temporada: 'coleccion',
  'cpu/brand': 'cpuMarca',
  'cpu/processor': 'cpuModelo',
  'cpu/serie': 'cpuNumero',
  'cpu/cores': 'cpuNucleos',
  'cpu/max-speed': 'cpuVelocidadMax',
  'cpu/ia': 'cpuIa',
  'ram/capacity': 'ramCantidad',
  'ram/type': 'ramTipo',
  'ram/frecuency': 'ramVelocidad',
  'ram/frequency': 'ramVelocidad',
  'storage/type': 'almacenamientoTipo',
  'storage/capacity': 'almacenamientoCapacidad',
  'display/type': 'pantallaAcabado',
  'display/size': 'pantallaTamano',
  'display/resolution': 'pantallaResolucion',
  'display/frecuency': 'pantallaRefresco',
  'display/frequency': 'pantallaRefresco',
  'display/brighess': 'pantallaBrillo',
  'display/brightness': 'pantallaBrillo',
  color: 'color',
  gamer: 'gamer',
  'gpu/type': 'tipoGraficos',
  'gpu/brand': 'gpuMarca',
  'gpu/family': 'gpuLinea',
  'gpu/serie': 'gpuModelo',
  'gpu/vram': 'gpuVRAM',
  'gpu/info': 'gpuCompleto',
  imagen: 'imagenUrl',
  image: 'imagenUrl',
  'capture/date': 'fechaRegistro',
  'capture/date-edit': 'fechaActualizacion',
  'capture/user': 'creadoPor',
  'capture/user-edit': 'actualizadoPor',
  bateria: 'bateria',
  'image-label': 'imagenLabel',
};

/** Normalize a header cell: lowercase, strip diacritics/emoji/symbols. */
function normalizeHeaderKey(header: string): string {
  return header
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9/ _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function headerFieldKey(header: string): string | undefined {
  return HEADER_FIELD_MAP[normalizeHeaderKey(header)];
}

/**
 * Detect whether the first row of a values matrix is a header row.
 * Reliable when ≥3 cells match known global sheet headers.
 */
function detectHeaderRow(values: unknown[][]): string[] | null {
  if (!values.length || !Array.isArray(values[0])) return null;
  const first = values[0];
  const hits = first.filter((c) => {
    const key = normalizeHeaderKey(String(c ?? ''));
    return key && HEADER_FIELD_MAP[key] != null;
  }).length;
  if (hits >= 3) return first.map((c) => String(c ?? '').trim());
  return null;
}

/**
 * Convert a Google Sheets values matrix (optionally with header row)
 * into products.
 */
function matrixToProducts(values: unknown[][]): WebhookProduct[] {
  if (!values.length) return [];
  const headers = detectHeaderRow(values);
  const rows = headers ? values.slice(1) : values;
  return rows
    .filter((r) => Array.isArray(r))
    .map((r) => mapRowToProduct(r as string[], headers ?? undefined));
}

export interface WebhookProduct {
  rowId?: string;
  sku?: string;
  name?: string;
  data?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SyncResult {
  ok: boolean;
  status: 'data' | 'accepted' | 'error';
  message: string;
  products?: WebhookProduct[];
}

/**
 * Ask the global database for all products.
 */
export async function requestGlobalData(): Promise<SyncResult> {
  const config = await loadConfig();
  const url = config.webhookUrl?.trim();
  if (!url) {
    return { ok: false, status: 'error', message: 'No hay URL de webhook configurada' };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'getdata' }),
      signal: AbortSignal.timeout(120000),
    });

    if (!res.ok) {
      return {
        ok: false,
        status: 'error',
        message: `El webhook respondió con status ${res.status}`,
      };
    }

    const text = await res.text();
    const parsed = parseWebhookResponse(text);

    if (!parsed.ok) {
      return {
        ok: true,
        status: 'accepted',
        message: `El webhook aceptó la solicitud pero no devolvió datos reconocibles (respuesta: "${text.trim().slice(0, 100)}"). Verifica que el escenario de Make incluya un módulo de respuesta.`,
      };
    }

    return {
      ok: true,
      status: 'data',
      message: `Datos recibidos correctamente (${parsed.products.length} productos)`,
      products: parsed.products,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error de conexión con el webhook';
    return { ok: false, status: 'error', message };
  }
}

/**
 * Send a product to the global database (type: addproduct).
 *
 * The payload carries the SAME fields as the rows returned by the global
 * database (getdata): PRODUCT_ROW_HEADERS (the sheet's exact column names)
 * and a row array in that same order, with 🔒 Row ID empty (assigned by the
 * external system) and every other column filled from the extracted
 * datasheet data. The row is built with the exact column order of the global
 * sheet, resolving granular values (CPU/*, RAM/*, DISPLAY/*...) from the
 * product's _specsRef standardization metadata when available (see
 * product-row.ts).
 *
 * Additionally, "sheetBody" carries the Google Sheets request body already
 * assembled and serialized as a JSON string so the Make scenario can map it
 * directly into the Sheets "Add Row" module via {{1.sheetBody}}:
 *   sheetBody = JSON.stringify({ majorDimension: "ROWS", values: [row] })
 */
export async function publishProduct(
  product: { rowId?: string | null; sku?: string | null; name?: string | null; data: Record<string, string> }
): Promise<{ ok: boolean; message: string; row?: string[]; fields?: Record<string, string> }> {
  const config = await loadConfig();
  const url = config.webhookUrl?.trim();
  if (!url) {
    return { ok: false, message: 'No hay URL de webhook configurada' };
  }

  try {
    const row = await buildProductRow(product.data);
    // headers[i] ↔ row[i] — same fields as the global DB rows (Row ID empty).
    const fields: Record<string, string> = {};
    PRODUCT_ROW_HEADERS.forEach((h, i) => {
      fields[h] = row[i] ?? '';
    });
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'addproduct',
        Type: 'addproduct',
        row,
        headers: PRODUCT_ROW_HEADERS,
        fields,
        product: {
          rowId: product.rowId || undefined,
          sku: product.sku || undefined,
          name: product.name || undefined,
          data: product.data,
        },
        // Google Sheets body pre-assembled as a JSON string — Make maps it
        // directly with {{1.sheetBody}} into the Sheets "Add Row" module.
        sheetBody: JSON.stringify({
          majorDimension: 'ROWS',
          values: [row],
        }),
      }),
      signal: AbortSignal.timeout(120000),
    });

    if (!res.ok) {
      return { ok: false, message: `El webhook respondió con status ${res.status}`, row, fields };
    }

    const text = await res.text();
    return {
      ok: true,
      message: `Equipo enviado (Type: addproduct). Respuesta: "${text.trim().slice(0, 150)}"`,
      row,
      fields,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error de conexión con el webhook';
    return { ok: false, message };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Response parsing
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parse the webhook response body into a product list.
 * Handles every format the Make scenario may currently or eventually return.
 */
export function parseWebhookResponse(rawText: string): { ok: boolean; products: WebhookProduct[] } {
  const trimmed = rawText.trim();

  // 1) Try direct JSON parse of the whole body
  let value: unknown = null;
  try {
    value = JSON.parse(trimmed);
  } catch {
    // fall through — try unwrapping {"text": "..."} manually
  }

  // 2) Unwrap the Make HTTP envelope { body, headers, statusCode }
  if (value != null) {
    value = unwrapMakeBody(value);
  }

  // 3) If body is an object, look for known data keys
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;

    // Current format: Google Sheets values.get output → { values: [[...]] }
    if (Array.isArray(obj.values) && obj.values.length > 0 && Array.isArray(obj.values[0])) {
      const products = matrixToProducts(obj.values as unknown[][]);
      if (products.length) return { ok: true, products };
    }

    for (const key of ['text', 'data', 'products', 'results', 'items', 'records']) {
      if (obj[key] != null) {
        const inner = obj[key];
        // String content → try to parse it (possibly malformed JSON)
        if (typeof inner === 'string') {
          const rows = lenientParseRows(inner);
          if (rows.length) return { ok: true, products: rows.map((r) => mapRowToProduct(r)) };
        } else {
          const rows = extractRows(inner);
          if (rows) return { ok: true, products: rows.map((r) => mapRowToProduct(r)) };
        }
      }
    }
    return { ok: false, products: [] };
  }

  // 4) Body itself is an array
  if (Array.isArray(value)) {
    return { ok: true, products: value.map((r) => mapRowToProduct(r)) };
  }

  // 5) Body is a plain string containing (possibly malformed) JSON rows
  const rows = lenientParseRows(trimmed);
  if (rows.length) return { ok: true, products: rows.map((r) => mapRowToProduct(r)) };

  return { ok: false, products: [] };
}

function extractRows(inner: unknown): WebhookProduct[] | null {
  if (Array.isArray(inner)) return inner as WebhookProduct[];
  if (inner && typeof inner === 'object') {
    const obj = inner as Record<string, unknown>;
    for (const key of ['data', 'products', 'results', 'items', 'records']) {
      if (Array.isArray(obj[key])) return obj[key] as WebhookProduct[];
    }
  }
  return null;
}

/**
 * Lenient parser for the Google Sheets row payload.
 * The Make webhook sometimes emits JSON with unescaped quotes inside cell
 * values (e.g. "Core(TM) i5"."1235U"), which breaks JSON.parse.
 * Strategy: structural delimiters are "],[" for rows and "," for cells —
 * cell values in the sheet never contain those exact sequences.
 */
function lenientParseRows(text: string): string[][] {
  const clean = text.trim();
  if (!clean.startsWith('[')) return [];

  // Try strict parse first
  try {
    const parsed = JSON.parse(clean);
    if (Array.isArray(parsed)) return normalizeRowMatrix(parsed);
  } catch {
    // malformed — use tolerant splitting
  }

  // Tolerant split: rows separated by "],[" (with optional spaces)
  let body = clean;
  if (body.startsWith('[')) body = body.slice(1);
  if (body.endsWith(']')) body = body.slice(0, -1);

  const rowStrings = body.split(/\]\s*,\s*\[/);
  const rows: string[][] = [];
  for (const rowStr of rowStrings) {
    const row = splitRowCells(rowStr);
    if (row.length) rows.push(row);
  }
  return rows;
}

/** Split one row string into cell values. */
function splitRowCells(rowStr: string): string[] {
  let s = rowStr.trim();
  if (s.startsWith('[')) s = s.slice(1);
  if (s.endsWith(']')) s = s.slice(0, -1);

  // Structural cell separator: "," (quote-comma-quote).
  // Cell content never contains that exact sequence in this dataset.
  const rawCells = s.split('","');
  return rawCells.map(unquoteCell);
}

function unquoteCell(s: string): string {
  let out = s.trim();
  if (out.startsWith('"')) out = out.slice(1);
  if (out.endsWith('"')) out = out.slice(0, -1);
  // Unescape common sequences
  out = out.replace(/\\"/g, '"').replace(/\\n/g, '\n');
  // Clean artifacts like 'Core™ i5"."1235U' → 'Core™ i5.1235U'
  out = out.replace(/"+\./g, '.');
  out = out.replace(/\."/g, '.');
  return out.trim();
}

function normalizeRowMatrix(parsed: unknown[]): string[][] {
  return parsed.map((row) => {
    if (Array.isArray(row)) return row.map((c) => (c == null ? '' : String(c)));
    if (row && typeof row === 'object') return Object.values(row as Record<string, unknown>).map((c) => (c == null ? '' : String(c)));
    return [String(row)];
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Row → product mapping
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Global sheet column layout (0-based positions) as returned by the webhook.
 * Current layout (verified against real rows): 37 columns — CPU/PROCESSOR
 * comes before CPU/BRAND; RAM (FRECUENCY, TYPE, CAPACITY), STORAGE
 * (CAPACITY, TYPE) and DISPLAY (SIZE first) follow the sheet order;
 * CPU/START-SPEED, CPU/GENERACIÓN and the keyboard column no longer exist;
 * Image-Label was added as the last column. Adjust here if it changes again.
 */
const COL = {
  ROW_ID: 0,
  SKU: 1,
  MARCA: 2,
  CATEGORIA: 3,
  NOMBRE: 4,
  PARTE: 5,
  COLECCION: 6,
  CPU_MODELO: 7,
  CPU_MARCA: 8,
  CPU_NUMERO: 9,
  CPU_VEL_MAX: 10,
  CPU_NUCLEOS: 11,
  CPU_IA: 12,
  RAM_VEL: 13,
  RAM_TIPO: 14,
  RAM_CANTIDAD: 15,
  ALM_CAPACIDAD: 16,
  ALM_TIPO: 17,
  PANT_TAMANO: 18,
  PANT_ACABADO: 19,
  PANT_RESOLUCION: 20,
  PANT_REFRESCO: 21,
  PANT_BRILLO: 22,
  COLOR: 23,
  GAMER: 24,
  TIPO_GRAFICOS: 25,
  GPU_MARCA: 26,
  GPU_LINEA: 27,
  GPU_MODELO: 28,
  GPU_VRAM: 29,
  IMAGEN_URL: 30,
  FECHA_REGISTRO: 31,
  FECHA_ACTUALIZACION: 32,
  CREADO_POR: 33,
  ACTUALIZADO_POR: 34,
  BATERIA: 35,
  IMAGEN_LABEL: 36,
} as const;

const GLOBAL_FIELD_NAMES: Record<number, string> = {
  [COL.ROW_ID]: 'rowId',
  [COL.SKU]: 'sku',
  [COL.MARCA]: 'marca',
  [COL.CATEGORIA]: 'categoria',
  [COL.NOMBRE]: 'nombre',
  [COL.PARTE]: 'parte',
  [COL.COLECCION]: 'coleccion',
  [COL.CPU_MODELO]: 'cpuModelo',
  [COL.CPU_MARCA]: 'cpuMarca',
  [COL.CPU_NUMERO]: 'cpuNumero',
  [COL.CPU_VEL_MAX]: 'cpuVelocidadMax',
  [COL.CPU_NUCLEOS]: 'cpuNucleos',
  [COL.CPU_IA]: 'cpuIa',
  [COL.RAM_VEL]: 'ramVelocidad',
  [COL.RAM_TIPO]: 'ramTipo',
  [COL.RAM_CANTIDAD]: 'ramCantidad',
  [COL.ALM_CAPACIDAD]: 'almacenamientoCapacidad',
  [COL.ALM_TIPO]: 'almacenamientoTipo',
  [COL.PANT_TAMANO]: 'pantallaTamano',
  [COL.PANT_ACABADO]: 'pantallaAcabado',
  [COL.PANT_RESOLUCION]: 'pantallaResolucion',
  [COL.PANT_REFRESCO]: 'pantallaRefresco',
  [COL.PANT_BRILLO]: 'pantallaBrillo',
  [COL.COLOR]: 'color',
  [COL.GAMER]: 'gamer',
  [COL.TIPO_GRAFICOS]: 'tipoGraficos',
  [COL.GPU_MARCA]: 'gpuMarca',
  [COL.GPU_LINEA]: 'gpuLinea',
  [COL.GPU_MODELO]: 'gpuModelo',
  [COL.GPU_VRAM]: 'gpuVRAM',
  [COL.IMAGEN_URL]: 'imagenUrl',
  [COL.FECHA_REGISTRO]: 'fechaRegistro',
  [COL.FECHA_ACTUALIZACION]: 'fechaActualizacion',
  [COL.CREADO_POR]: 'creadoPor',
  [COL.ACTUALIZADO_POR]: 'actualizadoPor',
  [COL.BATERIA]: 'bateria',
  [COL.IMAGEN_LABEL]: 'imagenLabel',
};

function boolToEs(value: string, yes: string, no: string): string {
  const v = value.trim().toUpperCase();
  if (v === 'TRUE' || v === 'VERDADERO' || v === 'SI' || v === 'SÍ') return yes;
  if (v === 'FALSE' || v === 'FALSO' || v === 'NO') return no;
  return value;
}

/**
 * Map a sheet row into a WebhookProduct:
 * standard fields for the UI + "_global" raw map (nothing is lost).
 *
 * - With headers (current format): columns are mapped by header name, so the
 *   global sheet may add/reorder columns freely. Unknown headers are kept in
 *   "_global" with their original text.
 * - Without headers (legacy format): falls back to the fixed COL positions.
 */
export function mapRowToProduct(row: string[] | WebhookProduct, headers?: string[]): WebhookProduct {
  // Already an object → pass through
  if (!Array.isArray(row)) return row;

  const named: Record<string, string> = {};
  const globalRaw: Record<string, string> = {};

  if (headers && headers.length > 0) {
    // Header-based mapping (current format)
    headers.forEach((h, i) => {
      const raw = row[i] == null ? '' : String(row[i]);
      const original = String(h ?? '').trim() || `columna ${i + 1}`;
      globalRaw[original] = raw;
      const fk = headerFieldKey(original);
      if (fk) named[fk] = raw.trim();
    });
  } else {
    // Legacy positional mapping (no headers)
    for (const [idxStr, name] of Object.entries(GLOBAL_FIELD_NAMES)) {
      const idx = Number(idxStr);
      if (row[idx] != null) {
        named[name] = String(row[idx]).trim();
        globalRaw[name] = String(row[idx]);
      }
    }
  }
  globalRaw['_row'] = JSON.stringify(row);

  const g = (k: string): string => (named[k] ?? '').trim();

  // Clean SKU (strip " [emoji]" suffixes used in the sheet)
  const cleanSku = g('sku').replace(/\s*\[[^\]]*\]\s*$/i, '').trim();

  // Compose standard fields
  // Sheet order: CPU/PROCESSOR ("Core™ i5"), CPU/BRAND ("Intel®"), CPU/SERIE
  // ("1235U"). CPU/MAX-SPEED arrives as a bare number ("4.4") → add GHz.
  const cpuParts = [g('cpuMarca'), g('cpuModelo'), g('cpuNumero')].filter(Boolean);
  let procesador = cpuParts.join(' ');
  if (g('cpuNucleos')) procesador += ` · ${g('cpuNucleos')}`;
  if (g('cpuVelocidadMax')) {
    const max = g('cpuVelocidadMax');
    procesador += ` · ${/\d/.test(max) && !/ghz/i.test(max) ? `${max} GHz` : max}`;
  }

  const memoria = [g('ramCantidad'), g('ramTipo'), g('ramVelocidad')].filter(Boolean).join(' ');

  const almacenamiento = [g('almacenamientoCapacidad'), g('almacenamientoTipo')].filter(Boolean).join(' ');

  const pantallasParts = [
    g('pantallaTamano') && !/^n\/a$/i.test(g('pantallaTamano')) ? `${g('pantallaTamano')}"` : '',
    g('pantallaResolucion'),
    g('pantallaRefresco'),
    g('pantallaBrillo'),
    g('pantallaAcabado'),
  ].filter((v) => v && !/^n\/a$/i.test(v));
  const pantalla = pantallasParts.join(' · ');

  const graficos = g('gpuCompleto') ||
    [g('gpuMarca'), g('gpuLinea'), g('gpuModelo')].filter(Boolean).join(' ');

  const data: Record<string, string> = {
    ...getDefaultProductData(),
    sku: cleanSku,
    marca: g('marca'),
    nombre: g('nombre'),
    tipo: g('categoria'),
    procesador,
    memoria,
    graficos,
    pantalla,
    ia: boolToEs(g('cpuIa'), 'Sí', 'No'),
    gamer: boolToEs(g('gamer'), 'Sí', 'No'),
    almacenamiento,
    color: g('color'),
    imagenUrl: g('imagenUrl'),
    parte: g('parte'),
    coleccion: g('coleccion'),
    bateria: g('bateria'),
    _global: JSON.stringify(globalRaw),
  };

  return {
    rowId: g('rowId') || undefined,
    sku: cleanSku || undefined,
    name: g('nombre') || cleanSku || undefined,
    data,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Local DB persistence
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Save products returned by the global webhook into the local DB.
 * Global-sourced products are rebuilt from scratch on each sync so the
 * local mirror always reflects the global database exactly.
 */
export async function saveGlobalProducts(products: WebhookProduct[]): Promise<{ created: number; updated: number }> {
  const now = new Date();

  // Remove previous global mirror (local products are untouched)
  await db.product.deleteMany({ where: { source: 'global' } });

  let created = 0;

  for (const wp of products) {
    const raw = wp.data && typeof wp.data === 'object' ? wp.data : wp;

    // Normalize data: keep known fields + arbitrary extras
    const dataRecord: Record<string, string> = { ...getDefaultProductData() };
    for (const [key, value] of Object.entries(raw)) {
      if (value == null) continue;
      dataRecord[key] = typeof value === 'string' ? value : JSON.stringify(value);
    }

    const sku = (wp.sku ?? raw.sku ?? '').toString().trim() || null;
    const name = (wp.name ?? raw.nombre ?? raw.name ?? '').toString().trim() || null;
    const rowId = (wp.rowId ?? raw.rowId ?? '').toString().trim() || null;

    // Skip rows that have no identifying information at all
    if (!sku && !name && !rowId) {
      continue;
    }

    // The product LIST only shows global rows that carry a Row ID — rows
    // without one can't be traced back to the global sheet and would pollute
    // the list (user requirement).
    if (!rowId) {
      continue;
    }

    await db.product.create({
      data: {
        sku,
        name,
        rowId,
        data: JSON.stringify(dataRecord),
        source: 'global',
        published: true,
        lastSyncAt: now,
      },
    });
    created++;
  }

  return { created, updated: 0 };
}
