/**
 * GET /api/specs/families — product families/categories available for the
 * "Categoría" dropdown of a product.
 *
 * The families are synced from the global Specs webhook (the "Formato Equipo"
 * column of Screens-Data, or any future "Familias" sheet). Every dataset whose
 * headers look like a family/category column is scanned: cell values are
 * comma-split lists (e.g. "Desktops,DT Gaming,Notebooks,LT Gaming,Consola,
 * Notebooks Convertibles"), so each entry becomes one family.
 *
 * If nothing is synced yet, the canonical fallback list is returned so the
 * dropdown always works.
 */
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

/** Canonical order shown first in the dropdown. */
const CANONICAL_FAMILIES = [
  'Notebooks',
  'Notebooks Convertibles',
  'Desktops',
  'LT Gaming',
  'DT Gaming',
  'Consola',
];

/** Headers that carry product families / category values. */
const FAMILY_HEADER_RE = /formato\s*equipo|familia|categor[ií]a|category/i;

const NOISE_RE = /^n\/?\/?a$|^na$|^-+$|^\?+$/i;

export async function GET() {
  try {
    const datasets = await db.specDataset.findMany({
      orderBy: [{ position: 'asc' }],
    });

    const found = new Set<string>();

    for (const ds of datasets) {
      let headers: string[] = [];
      try {
        headers = JSON.parse(ds.headers || '[]');
      } catch {
        headers = [];
      }

      // Find the family-like column(s) of this dataset
      const familyHeaders = headers.filter((h) => FAMILY_HEADER_RE.test(h));
      if (!familyHeaders.length) continue;

      const rows = await db.spec.findMany({
        where: { category: ds.category, datasetKey: ds.key },
        orderBy: [{ position: 'asc' }],
      });

      for (const row of rows) {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(row.data || '{}');
        } catch {
          continue;
        }
        for (const fh of familyHeaders) {
          const raw = data[fh];
          if (raw == null) continue;
          for (const part of String(raw).split(',')) {
            const v = part.trim();
            if (!v || NOISE_RE.test(v)) continue;
            found.add(v);
          }
        }
      }
    }

    // Canonical order first, then any extra families found in the DB
    const all = [...found];
    const extras = all
      .filter((f) => !CANONICAL_FAMILIES.some((c) => c.toLowerCase() === f.toLowerCase()))
      .sort((a, b) => a.localeCompare(b, 'es'));
    const canonical = CANONICAL_FAMILIES.filter((c) => all.some((f) => f.toLowerCase() === c.toLowerCase()));

    const families = canonical.length || extras.length ? [...canonical, ...extras] : CANONICAL_FAMILIES;

    return NextResponse.json({
      success: true,
      families,
      source: canonical.length || extras.length ? 'db' : 'fallback',
    });
  } catch (error) {
    console.error('Error loading families:', error);
    // Never break the dropdown — fallback list
    return NextResponse.json({ success: true, families: CANONICAL_FAMILIES, source: 'fallback' });
  }
}
