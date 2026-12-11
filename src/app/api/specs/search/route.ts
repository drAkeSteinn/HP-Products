import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  browseOptions,
  searchSpecs,
  fieldForCategoryInput,
  normText,
  type MatchableFieldId,
  type ScreenComponentId,
  type SpecRowInput,
} from '@/lib/spec-match';

/**
 * GET /api/specs/search — search the specs DB synced from the global sheet.
 *
 * Query params:
 *  - category: product field id ("procesador") or raw sheet name ("CPUs")
 *  - q:        search text ("1340P", "i5", "3200", "RTX 3050 4GB", "512 GB SSD", "1920x1080")
 *  - screen:   optional screen sub-dataset for pantalla (tamano|resolucion|refresco|nits|tipo)
 *  - categoria: equipment platform (Notebooks, Desktops, Consola…) — for the
 *              screen datasets (sizes, resolutions, refresh rates…), only
 *              values whose "Formato Equipo" includes the platform are
 *              offered. Datasets that do not carry the "Formato Equipo"
 *              column yet are returned unfiltered, so the filter switches on
 *              automatically as soon as the global sheet adds the column.
 *  - limit:    max candidates (default 14)
 *  - browse:   "1" → return ALL available values of the category/dataset
 *              (used when nothing was extracted: pick from the available ones)
 *
 * Response: { success, fieldId, query, results: SpecCandidate[] }
 * Each candidate: { specId, primary, composed, info: [{label, value}], score, ... }
 */
const VALID_SCREEN: ScreenComponentId[] = ['tamano', 'resolucion', 'refresco', 'nits', 'tipo'];

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const categoryParam = searchParams.get('category') || '';
    const q = searchParams.get('q') || '';
    const limit = Math.min(Number(searchParams.get('limit')) || 14, 250);
    const screenParam = (searchParams.get('screen') || '') as ScreenComponentId;
    // Browse mode: explicit browse=1 OR empty query → offer everything available
    const browse = searchParams.get('browse') === '1' || !q.trim();

    const fieldId: MatchableFieldId | null = fieldForCategoryInput(categoryParam);
    if (!fieldId) {
      return NextResponse.json(
        { success: false, error: `Categoría no reconocida: ${categoryParam}` },
        { status: 400 }
      );
    }

    const screen =
      fieldId === 'pantalla' && VALID_SCREEN.includes(screenParam) ? screenParam : undefined;

    const specs = await db.spec.findMany({
      orderBy: [{ category: 'asc' }, { datasetKey: 'asc' }, { position: 'asc' }],
    });

    let rows: SpecRowInput[] = specs.map((s) => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(s.data || '{}');
      } catch {
        data = {};
      }
      return { id: s.id, category: s.category, datasetKey: s.datasetKey, data };
    });

    // Screen values are platform-specific: rows may list the valid "Formato
    // Equipo" (Notebooks, Desktops, Consola…). When the user picked the
    // equipment category in step 1, only the values valid for that platform
    // are offered. Rows/datasets WITHOUT the "Formato Equipo" column are
    // kept as-is (no platform restriction known yet) — the filtering
    // switches on automatically as soon as the column appears in the data.
    const categoria = searchParams.get('categoria') || '';
    if (fieldId === 'pantalla' && screen && categoria.trim()) {
      const nc = normText(categoria);
      const formatoOf = (r: SpecRowInput): string => {
        const entry = Object.entries(r.data).find(([k]) => normText(k) === 'formato equipo');
        return entry ? String(entry[1] ?? '').trim() : '';
      };
      if (rows.some((r) => formatoOf(r))) {
        rows = rows.filter((r) => {
          const val = formatoOf(r);
          if (!val || /^n\/a$/i.test(val)) return true; // no platform info → universal
          return val
            .split(',')
            .some((e) => normText(e) === nc);
        });
      }
    }

    const result = browse
      ? (() => {
          const results = browseOptions(fieldId, rows, { screenComponent: screen, limit });
          return { fieldId, query: q, screenComponent: screen, results };
        })()
      : searchSpecs(fieldId, q, rows, { screenComponent: screen, limit });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('Error searching specs:', error);
    return NextResponse.json({ success: false, error: 'Error al buscar en la BD de specs' }, { status: 500 });
  }
}
