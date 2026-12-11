/**
 * Builds the outgoing product row for the global "Equipos" sheet.
 *
 * The global webhook accepts { Type: "addproduct" } with the row as a plain
 * array of values ["A","B","etc"] — exactly the format Google Sheets
 * "Add Row" (values.append) consumes, in the sheet's column order.
 *
 * The row carries EXACTLY the same fields as the rows pulled from the global
 * database (getdata): CURRENT layout — 37 columns, same order. 🔒 Row ID is
 * sent empty (the external system assigns it) and every other column is
 * filled from the data extracted from the datasheet. Image-Label (last
 * column) is also sent empty — the receiving system manages it.
 *
 * Column values are resolved with this priority:
 *  1. `_specsRef` → the product was standardized against the global specs DB
 *     (CPUs / Ram / GPUs / Storage / Screens); the referenced spec rows
 *     provide the granular values (CPU/*, RAM/*, DISPLAY/*...).
 *  2. Regex decomposition of the composed field values (best effort).
 *
 * Values follow the sheet's own conventions (verified against real rows):
 *  CPU/CORES "Deca Core (10)" · CPU/MAX-SPEED "4.4" (bare number) ·
 *  CPU/SERIE "1235U" (line stays in CPU/PROCESSOR "Core™ i5") ·
 *  RAM/TYPE "DDR4-SDRAM" · DISPLAY/SIZE `15.6"` · DISPLAY/FRECUENCY "60Hz"
 *  · DISPLAY/BRIGHESS "250 nits" · IA/GAMER "TRUE"/"FALSE" · COLOR simple
 *  ("Plata", "Negro").
 *
 * Capture columns (CAPTURE/DATE, CAPTURE/USER...) are left empty so the
 * receiving system (Make scenario) stamps them.
 */

import { db } from '@/lib/db';
import { parseScreenComponents } from '@/lib/spec-match';

/** Exact column headers of the global Equipos sheet, in order (37 columns).
 *  Mirrors the CURRENT getdata layout: CPU/PROCESSOR before CPU/BRAND;
 *  RAM/FRECUENCY · RAM/TYPE · RAM/CAPACITY; STORAGE/CAPACITY · STORAGE/TYPE;
 *  DISPLAY/SIZE · TYPE · RESOLUTION · FRECUENCY · BRIGHESS; no
 *  CPU/START-SPEED, no CPU/GENERACIÓN, no keyboard column; Image-Label last. */
export const PRODUCT_ROW_HEADERS = [
  '🔒 Row ID',
  'MODEL/INPUT',
  'PC BRAND',
  'CATEGORY',
  'FAMILY',
  'NP',
  'TEMPORADA',
  'CPU/PROCESSOR',
  'CPU/BRAND',
  'CPU/SERIE',
  'CPU/MAX-SPEED',
  'CPU/CORES',
  'CPU/IA',
  'RAM/FRECUENCY',
  'RAM/TYPE',
  'RAM/CAPACITY',
  'STORAGE/CAPACITY',
  'STORAGE/TYPE',
  'DISPLAY/SIZE',
  'DISPLAY/TYPE',
  'DISPLAY/RESOLUTION',
  'DISPLAY/FRECUENCY',
  'DISPLAY/BRIGHESS',
  'COLOR',
  'GAMER',
  'GPU/TYPE',
  'GPU/BRAND',
  'GPU/FAMILY',
  'GPU/SERIE',
  'GPU/VRAM',
  'IMAGEN',
  'CAPTURE/DATE',
  'CAPTURE/DATE-EDIT',
  'CAPTURE/USER',
  'CAPTURE/USER-EDIT',
  'BATERIA',
  'Image-Label',
] as const;

/** Reference stored in the product `_specsRef` metadata (mirrors specs-matcher). */
interface SpecsFieldRef {
  category?: string;
  datasetKey?: string;
  specId?: string;
  primary?: string;
  composed?: string;
  parts?: { label: string; specId: string; value: string }[];
}

/** Load the flexible JSON data of a spec row by id (null if missing/invalid). */
async function loadSpecData(specId?: string): Promise<Record<string, string> | null> {
  if (!specId) return null;
  try {
    const spec = await db.spec.findUnique({ where: { id: specId } });
    if (!spec) return null;
    const raw = JSON.parse(spec.data || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    // Coerce every value to string (some rows store numbers/objects)
    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v == null) {
        data[k] = '';
      } else if (typeof v === 'string') {
        data[k] = v;
      } else if (typeof v === 'object') {
        data[k] = JSON.stringify(v);
      } else {
        data[k] = String(v);
      }
    }
    return data;
  } catch {
    return null;
  }
}

function parseSpecsRef(data: Record<string, string>): Record<string, SpecsFieldRef> {
  try {
    const ref = JSON.parse(data._specsRef || '{}');
    return ref && typeof ref === 'object' && !Array.isArray(ref) ? ref : {};
  } catch {
    return {};
  }
}

/** Sí/No/true/false → the sheet's TRUE/FALSE convention ('' when unknown). */
function boolToSheet(value?: string): string {
  const s = (value ?? '').trim().toLowerCase();
  if (!s) return '';
  if (['si', 'sí', 'yes', 'true', '1', 'x'].includes(s)) return 'TRUE';
  return 'FALSE';
}

function match1(text: string | undefined, re: RegExp): string {
  if (!text) return '';
  const m = text.match(re);
  return m && m[1] ? m[1].trim() : '';
}

/** First "16 GB" / "512 GB" / "1 TB" style token. */
function capacityOf(text: string | undefined): string {
  return match1(text, /(\d+(?:[.,]\d+)?\s*(?:GB|TB|MB))\b/i);
}

const STORAGE_TYPE_MAP: Record<string, string> = {
  ssd: 'SSD',
  hdd: 'HDD',
  nvme: 'NVMe',
  emmc: 'eMMC',
};

function storageTypeOf(text: string | undefined): string {
  if (!text) return '';
  const m = text.match(/(SSD|HDD|NVMe|eMMC)/i);
  return m ? STORAGE_TYPE_MAP[m[1].toLowerCase()] ?? m[1].toUpperCase() : '';
}

const GPU_BRAND_MAP: [RegExp, string][] = [
  [/nvidia|geforce/i, 'Nvidia®'],
  [/intel/i, 'Intel®'],
  [/qualcomm/i, 'Qualcomm®'],
  [/apple|m[1-3]\s*(pro|max|ultra)?\s*(gpu)?$/i, 'Apple'],
  [/amd|radeon/i, 'AMD®'],
];

const CPU_BRAND_MAP: [RegExp, string][] = [
  [/intel|core/i, 'Intel®'],
  [/ryzen|amd/i, 'AMD®'],
  [/qualcomm|snapdragon/i, 'Qualcomm®'],
  [/mediatek/i, 'MediaTek'],
  [/apple|m[1-3]\b/i, 'Apple'],
];

function brandOf(text: string | undefined, map: [RegExp, string][]): string {
  if (!text) return '';
  for (const [re, brand] of map) {
    if (re.test(text)) return brand;
  }
  return '';
}

/** "4,0 GHz" / "hasta 4.6 GHz" → "4.0" (requires a GHz context to avoid matching "i5"). */
function speedOf(text: string | undefined): string {
  const raw = match1(text, /(\d+(?:[.,]\d+)?)\s*GHz/i);
  return raw ? raw.replace(',', '.') : '';
}

// ── Sheet conventions recovered from real global rows ─────────────────────────
// CPU/CORES    → "Deca Core (10)" · CPU/GENERACIÓN → "13va gen" / "Ultra" /
//                "Serie 7000" · CPU/SERIE → bare model ("1235U") with the line
//                kept in CPU/PROCESSOR ("Core™ i5") · RAM/TYPE → "DDR4-SDRAM".

/** Latin prefixes used by the global sheet for CPU/CORES. */
const CORES_PREFIX: Record<string, string> = {
  '1': 'Single',
  '2': 'Dual',
  '3': 'Tri',
  '4': 'Quad',
  '5': 'Penta',
  '6': 'Hexa',
  '7': 'Hepta',
  '8': 'Octa',
  '9': 'Nona',
  '10': 'Deca',
  '11': 'Undeca',
  '12': 'Dodeca',
  '14': 'Tetradeca',
  '16': 'Hexadeca',
  '18': 'Octadeca',
  '20': 'Icosa',
  '24': 'Tetraicosa',
};

/** Normalize any cores source into the sheet's "Deca Core (10)" style. */
function coresToSheet(raw: string): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  if (/core\s*\(/i.test(s)) return s.replace(/\s+/g, ' '); // already sheet-style
  const n = s.match(/\d+/)?.[0];
  if (!n) return s;
  const prefix = CORES_PREFIX[n];
  return prefix ? `${prefix} Core (${n})` : n;
}

/** Pull an existing "Deca Core (10 núcleos...)" mention → "Deca Core (10)". */
function coresTokenOf(text: string): string {
  const m = text.match(/([A-Za-z]+\s+Core\s*\(\s*\d+)/);
  return m ? `${m[1].replace(/\s+/g, ' ').trim()})` : '';
}

/** Bare "10 núcleos" mention → sheet style via coresToSheet. */
function coresFromNucleos(text: string): string {
  const m = text.match(/\((\d+)\s*n[uú]cleos/i) || text.match(/(\d+)\s*n[uú]cleos/i);
  return m ? coresToSheet(m[1]) : '';
}

/** RAM type in the sheet's style: "DDR4-SDRAM", "LPDDR5-SDRAM". */
function ramTypeOf(text: string | undefined): string {
  if (!text) return '';
  const sdram = text.match(/((?:LP)?DDR\d+X?)\s*(?:-\s*\d{3,5})?\s*SDRAM/i);
  if (sdram) return `${sdram[1].toUpperCase()}-SDRAM`;
  const plain = text.match(/((?:LP)?DDR\d+X?(?:-SDRAM)?)/i);
  return plain ? plain[1].toUpperCase() : '';
}

/** Normalize a bare number into the sheet's unit style ("60" → "60Hz"). */
function withUnit(value: string, unit: string): string {
  const v = (value ?? '').trim();
  if (!v || /^n\/a$/i.test(v)) return '';
  return /^\d+(?:[.,]\d+)?$/.test(v) ? `${v}${unit}` : v;
}

/** Screen size normalized to the sheet style: `15.6"` */
function withInch(value: string): string {
  const v = (value ?? '').trim().replace(/["”]+$/g, '').trim();
  if (!v || /^n\/a$/i.test(v)) return '';
  return `${v}"`;
}

/** Screen part id (specs-matcher) → key holding the value inside the spec row. */
const SCREEN_VALUE_KEY: Record<string, string> = {
  tamano: 'Pulgadas Pantalla',
  tipo: 'Tipo de Pantalla',
  resolucion: 'Resoluciones',
  refresco: 'Refresco de pantalla',
  nits: 'Nits de pantalla',
};

/** Pull the dataset's main value from a Screens spec row (skip metadata keys). */
function screenValueOf(sd: Record<string, string>, key: string): string {
  const direct = sd[key];
  if (direct && !/^n\/a$/i.test(direct.trim())) return direct.trim();
  for (const [k, v] of Object.entries(sd)) {
    if (k === key || /formato equipo|row id/i.test(k)) continue;
    const s = String(v ?? '').trim();
    if (s && !/^n\/a$/i.test(s)) return s;
  }
  return '';
}

/**
 * Build the 37-column row array for the "addproduct" webhook.
 * `data` is the product's stored JSON (16 standard fields + _specsRef).
 */
export async function buildProductRow(data: Record<string, string>): Promise<string[]> {
  const refs = parseSpecsRef(data);
  const values: Record<string, string> = {};

  // ── Identification ─────────────────────────────────────────────────────────
  values['🔒 Row ID'] = ''; // assigned by the external system
  values['MODEL/INPUT'] = (data.sku ?? '').trim();
  values['PC BRAND'] = (data.marca ?? '').trim();
  values['CATEGORY'] = (data.tipo ?? '').trim();
  values['FAMILY'] = (data.nombre ?? '').trim();
  values['NP'] = (data.parte ?? '').trim();
  values['TEMPORADA'] = (data.coleccion ?? '').trim();

  // ── CPU ────────────────────────────────────────────────────────────────────
  const cpuSpec = await loadSpecData(refs.procesador?.specId);
  let cpuBrand = '';
  let cpuProcessor = '';
  let cpuSerie = '';
  let cpuCores = '';
  let cpuMaxSpeed = '';

  const procesadorText = (data.procesador ?? '').trim();

  if (cpuSpec) {
    cpuBrand = (cpuSpec.BRAND ?? '').trim();
    cpuProcessor = (cpuSpec.MODELO ?? '').trim();
    cpuSerie = (cpuSpec.SERIE ?? '').trim();
    cpuCores = coresToSheet((cpuSpec.CORES ?? '').trim());
    cpuMaxSpeed = speedOf(cpuSpec['FRECUENCIA TURBO']);
  } else if (procesadorText) {
    // Identity part of the composed value: "Intel® Core™ i5 1235U · ... "
    const identity = procesadorText
      // Drop speed/cores parenthetical chunks first: "(hasta 4.6 GHz, 6 núcleos)"
      .replace(/\s*\([^)]*(?:GHz|n[uú]cleos|subprocesos|caché|turbo)[^)]*\)/gi, '')
      .split('·')[0]
      .split(',')[0]
      .replace(/^procesador\s*:?\s*/i, '') // leading "Procesador ..." label
      .replace(/\bserie\s+\d{3,5}\b/gi, '') // "Serie 7000" — not a sheet column
      .trim()
      .replace(/\s*\([^)]*\)\s*$/, '') // any remaining trailing "(...)"
      .trim();
    cpuBrand = brandOf(identity, CPU_BRAND_MAP);
    // Sheet convention: CPU/SERIE is the bare model ("1235U", "N4020") and
    // CPU/PROCESSOR keeps the line ("Core™ i5").
    const serieM = identity.match(/([A-Za-z]?\d{3,5}[A-Za-z]{0,3})\s*$/);
    cpuSerie = serieM ? serieM[1].trim() : '';
    let rest = serieM ? identity.slice(0, serieM.index).trim() : identity;
    if (cpuBrand) rest = rest.replace(new RegExp(cpuBrand.replace('®', '®?'), 'i'), ' ').trim();
    rest = rest.replace(/[-–—\s]+$/, '').trim();
    cpuProcessor = rest || identity;
    cpuMaxSpeed = speedOf(procesadorText);
    cpuCores = coresTokenOf(procesadorText) || coresFromNucleos(procesadorText);
  }
  values['CPU/PROCESSOR'] = cpuProcessor;
  values['CPU/BRAND'] = cpuBrand;
  values['CPU/SERIE'] = cpuSerie;
  // Sheet convention: bare number without unit ("4.4")
  values['CPU/MAX-SPEED'] = cpuMaxSpeed;
  values['CPU/CORES'] = cpuCores;
  values['CPU/IA'] = boolToSheet(data.ia) || boolToSheet(cpuSpec?.IA ?? '');

  // ── RAM ────────────────────────────────────────────────────────────────────
  const ramSpec = await loadSpecData(refs.memoria?.specId);
  values['RAM/CAPACITY'] = capacityOf(data.memoria);
  values['RAM/TYPE'] = (ramSpec?.Tipo ?? '').trim() || ramTypeOf(data.memoria);
  values['RAM/FRECUENCY'] =
    (ramSpec?.Frecuencia ?? '').trim() ||
    match1(data.memoria, /(\d{3,5})\s*(?:mhz|mt\/s)/i) ||
    match1(data.memoria, /DDR\d+-(\d{3,5})/i) ||
    match1(data.memoria, /(\d{3,5})\s*$/);

  // ── Storage ────────────────────────────────────────────────────────────────
  const storageSpec = await loadSpecData(refs.almacenamiento?.specId);
  values['STORAGE/TYPE'] = (storageSpec?.Tipo ?? '').trim() || storageTypeOf(data.almacenamiento);
  values['STORAGE/CAPACITY'] =
    (storageSpec?.Capacidad ?? '').trim() || capacityOf(data.almacenamiento);

  // ── Display ────────────────────────────────────────────────────────────────
  const screenParts = refs.pantalla?.parts ?? [];
  const comps = parseScreenComponents(data.pantalla ?? '');
  const loadPart = async (id: string): Promise<string> => {
    const part = screenParts.find((p) => p.label === id && p.specId);
    const sd = await loadSpecData(part?.specId);
    if (sd) return screenValueOf(sd, SCREEN_VALUE_KEY[id] ?? '');
    return (comps as Record<string, string | undefined>)[id] ?? '';
  };

  values['DISPLAY/TYPE'] = await loadPart('tipo');
  values['DISPLAY/SIZE'] = withInch(await loadPart('tamano'));
  values['DISPLAY/RESOLUTION'] = await loadPart('resolucion');
  values['DISPLAY/FRECUENCY'] = withUnit(await loadPart('refresco'), 'Hz');
  values['DISPLAY/BRIGHESS'] = withUnit(await loadPart('nits'), ' nits');

  // ── Physical + flags ───────────────────────────────────────────────────────
  values['COLOR'] = (data.color ?? '').trim();
  values['GAMER'] = boolToSheet(data.gamer);

  // ── GPU ────────────────────────────────────────────────────────────────────
  const gpuSpec = await loadSpecData(refs.graficos?.specId);
  const graficos = data.graficos ?? '';
  values['GPU/TYPE'] =
    (gpuSpec?.['GPU/TIPO'] ?? '').trim() ||
    (/dedicad/i.test(graficos) ? 'DEDICADOS' : /integrad/i.test(graficos) ? 'INTEGRADOS' : '');
  values['GPU/BRAND'] = (gpuSpec?.['GPU/BRAND'] ?? '').trim() || brandOf(graficos, GPU_BRAND_MAP);
  values['GPU/FAMILY'] = (gpuSpec?.['GPU/FAMILY'] ?? '').trim();
  values['GPU/SERIE'] = (gpuSpec?.['GPU/SERIE'] ?? '').trim();
  values['GPU/VRAM'] = (gpuSpec?.VRAM ?? '').trim() || capacityOf(match1(graficos, /(\d+(?:[.,]\d+)?\s*(?:GB|TB)\s*)$/i));

  // ── Image + capture + battery ──────────────────────────────────────────────
  values['IMAGEN'] = (data.imagenUrl ?? '').trim();
  values['CAPTURE/DATE'] = ''; // stamped by the receiving system
  values['CAPTURE/DATE-EDIT'] = '';
  values['CAPTURE/USER'] = '';
  values['CAPTURE/USER-EDIT'] = '';
  // Numeric hours the equipo stays powered on — manual datum (NOT extracted).
  values['BATERIA'] = (data.bateria ?? '').trim();
  values['Image-Label'] = ''; // managed by the receiving system

  return PRODUCT_ROW_HEADERS.map((h) => values[h] ?? '');
}
