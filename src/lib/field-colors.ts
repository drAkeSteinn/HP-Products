/**
 * Per-field highlight colors used by the PDF viewer and the extraction UI.
 * Each field gets a distinct color so users can see where every extracted
 * value came from inside the datasheet PDF.
 */

const FIELD_COLORS: Record<string, string> = {
  sku: '#ec4899', // rosa
  nombre: '#f97316', // naranja
  marca: '#ef4444', // rojo
  tipo: '#0d9488', // teal oscuro
  parte: '#6366f1', // índigo
  coleccion: '#eab308', // amarillo
  procesador: '#f59e0b', // ámbar
  memoria: '#22c55e', // verde
  graficos: '#06b6d4', // cian
  pantalla: '#8b5cf6', // violeta
  almacenamiento: '#f43f5e', // rosa rojo
  gamer: '#d946ef', // fucsia
  bateria: '#84cc16', // lima
  color: '#65a30d', // verde oliva
  imagenUrl: '#525252', // gris
};

// Fallback palette for unknown fields (cycled by hash of the field id)
const FALLBACK = [
  '#f59e0b', '#22c55e', '#06b6d4', '#8b5cf6', '#f43f5e',
  '#ec4899', '#f97316', '#84cc16', '#14b8a6', '#eab308',
];

export function fieldColor(fieldId: string): string {
  if (FIELD_COLORS[fieldId]) return FIELD_COLORS[fieldId];
  let hash = 0;
  for (let i = 0; i < fieldId.length; i++) {
    hash = (hash * 31 + fieldId.charCodeAt(i)) >>> 0;
  }
  return FALLBACK[hash % FALLBACK.length];
}
