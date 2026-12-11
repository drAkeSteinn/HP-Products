/**
 * Product field definitions — mirror EXACTLY the columns required by the
 * global "Equipos" webhook (MODEL/INPUT, PC BRAND, CATEGORY, FAMILY, NP,
 * TEMPORADA, CPU/*, CPU/IA, RAM/*, STORAGE/*, DISPLAY/*, COLOR, GAMER, GPU/*,
 * IMAGEN, BATERIA).
 *
 * Fields not present in the global sheet (puertos, cámara, teclado, audio,
 * software, unidades adicionales, SO, dimensiones, etc.) were removed so the
 * form matches 1:1 what gets published.
 *
 * CATALOG fields (extractable: false) are ALIEN to the datasheet extraction:
 * Marca, Familia (nombre), Categoría (tipo), Temporada (coleccion) and Gamer
 * are chosen by the user in the extractor's STEP 1 "Identificación del equipo"
 * with dropdowns fed by the global BD (Brands / Familias) — the LLM is never
 * asked for them.
 *
 * IA has NO field: it is derived from the processor (CPU/IA of the global CPU
 * row the equipo is standardized against) — showing it twice would invite
 * contradictions. buildProductRow() falls back to the CPU spec's IA value.
 */
export interface FieldDef {
  id: string;
  label: string;
  hint?: string;
  group: string;
  multiline?: boolean;
  /** Special render mode: "families" = dropdown fed by the synced specs families; "yesno" = Sí/No dropdown. */
  options?: 'families' | 'yesno';
  /** Render as a numeric input (e.g. batería = horas, dato manual). */
  numeric?: boolean;
  /** false = NOT extracted from the datasheet by the LLM (manual datum). */
  extractable?: boolean;
  /** true = NOT required to sync to the global BD (user rule: only Color,
   *  Batería and URL de imagen are optional; everything else must be filled). */
  optional?: boolean;
}

export const FIELD_GROUPS = ['Identificación', 'Rendimiento', 'Pantalla y gráficos', 'Almacenamiento', 'Físico', 'Otros'] as const;

export const FIELD_DEFS: FieldDef[] = [
  // Identificación ── MODEL/INPUT · PC BRAND · FAMILY · CATEGORY · NP · TEMPORADA
  { id: 'sku', label: 'Modelo / SKU', hint: 'Modelo del equipo, ej: 14-hy0030la, 9X0Y1AA', group: 'Identificación' },
  {
    id: 'marca',
    label: 'Marca (PC Brand)',
    hint: 'Marca del equipo — se elige del catálogo: HP, Dell, Lenovo…',
    group: 'Identificación',
    extractable: false,
  },
  {
    id: 'nombre',
    label: 'Familia (Family)',
    hint: 'Familia del catálogo (filtrada por marca y categoría)',
    group: 'Identificación',
    extractable: false,
  },
  {
    id: 'tipo',
    label: 'Categoría',
    hint: 'Notebooks, Notebooks Convertibles, Desktops, LT Gaming, DT Gaming, Consola',
    group: 'Identificación',
    extractable: false,
  },
  { id: 'parte', label: 'Número de parte', hint: 'Part number, ej: A49TYLA', group: 'Identificación' },
  {
    id: 'coleccion',
    label: 'Temporada',
    hint: 'ej: SPRING 2024, BTS 2024',
    group: 'Identificación',
    extractable: false,
  },

  // Rendimiento ── CPU/* · RAM/* · GPU/* (IA derives from the CPU spec — no field)
  {
    id: 'procesador',
    label: 'Procesador',
    hint: 'SOLO la serie (ej: 1340P). Marca, modelo, núcleos y velocidad se completan en automático',
    group: 'Rendimiento',
  },
  {
    id: 'memoria',
    label: 'Memoria RAM',
    hint: 'Capacidad + tipo + frecuencia (ej: "16 GB DDR4 3200"). Se estandariza en el panel Componentes del equipo',
    group: 'Rendimiento',
  },
  {
    id: 'graficos',
    label: 'Gráficos',
    hint: 'Serie del gráfico + VRAM (ej: "RTX 3050 4 GB"). Marca, familia y tipo se completan en automático',
    group: 'Rendimiento',
  },
  {
    id: 'gamer',
    label: 'Gamer',
    hint: 'Equipo gaming (GAMER) — se define en el paso 1, no se extrae',
    group: 'Rendimiento',
    options: 'yesno',
    extractable: false,
  },

  // Pantalla y gráficos ── DISPLAY/TYPE · SIZE · RESOLUTION · FRECUENCY · BRIGHESS
  {
    id: 'pantalla',
    label: 'Pantalla',
    hint: 'Tipo de pantalla, pulgadas, resolución, refresco (Hz) y brillo (nits)',
    group: 'Pantalla y gráficos',
  },

  // Almacenamiento ── STORAGE/TYPE · STORAGE/CAPACITY
  {
    id: 'almacenamiento',
    label: 'Almacenamiento',
    hint: 'Tipo + capacidad (ej: "512 GB SSD")',
    group: 'Almacenamiento',
  },

  // Físico ── COLOR · BATERIA (both OPTIONAL for the global sync)
  {
    id: 'color',
    label: 'Color',
    hint: 'Color simple: plata, dorado, rosa, negro, gris…',
    group: 'Físico',
    optional: true,
  },
  {
    id: 'bateria',
    label: 'Batería (horas)',
    hint: 'Horas que dura el equipo encendido. Dato variable — se captura manualmente, NO se extrae de la ficha.',
    group: 'Físico',
    numeric: true,
    extractable: false,
    optional: true,
  },

  // Otros ── IMAGEN (optional for the global sync)
  {
    id: 'imagenUrl',
    label: 'URL de imagen',
    hint: 'URL de la imagen del producto',
    group: 'Otros',
    optional: true,
  },
];

export const FIELD_IDS = FIELD_DEFS.map((f) => f.id);

/**
 * Fields that do NOT block the sync to the global BD (user rule):
 * URL de imagen, Batería and Color. Every other field must be filled
 * before the equipo can be synchronized (addproduct).
 */
export const OPTIONAL_FIELD_IDS = FIELD_DEFS.filter((f) => f.optional).map((f) => f.id);

/** Every field that MUST be filled before syncing to the global BD. */
export const REQUIRED_FIELD_IDS = FIELD_DEFS.filter((f) => !f.optional).map((f) => f.id);

/**
 * Required fields that are still EMPTY (after trim) in the given data —
 * they block the synchronization with the global database.
 */
export function getMissingRequiredFields(data: Record<string, string> | null | undefined): FieldDef[] {
  if (!data) return FIELD_DEFS.filter((f) => !f.optional);
  return FIELD_DEFS.filter((f) => !f.optional && !(data[f.id] ?? '').trim());
}

export function getDefaultProductData(): Record<string, string> {
  const data: Record<string, string> = {};
  for (const f of FIELD_DEFS) {
    data[f.id] = '';
  }
  return data;
}

export function getFieldLabel(id: string): string {
  return FIELD_DEFS.find((f) => f.id === id)?.label || id;
}
