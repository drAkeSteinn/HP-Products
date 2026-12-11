/**
 * GET /api/specs/ident-options — identification dropdowns of the extractor's
 * step 1 ("Identificación del equipo"), all sourced from the global specs DB:
 *
 *  - brands     → the "Brands" collection (Brands-Data: BRANDS + BRAND TYPE),
 *                 deduplicated case-insensitively (the sheet has duplicates).
 *  - categorias → the 6 canonical PC categories the user defined
 *                 (Notebooks, Notebooks Convertibles, Desktops, LT Gaming,
 *                 DT Gaming, Consola) — fixed list, printer families excluded.
 *  - familias   → the "Familias" collection (Familias-Data: Familia · Marca ·
 *                 Categoria) WITH their marca/categoria so the UI can filter
 *                 the familia dropdown by the selected brand + category.
 *
 * No hard-coded brand fallback: without a sync the UI falls back to a manual
 * input, so the dropdown never shows wrong catalog values.
 */
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

/** The 6 PC categories allowed for CATEGORIA (user-defined fixed list). */
const CANONICAL_CATEGORIAS = [
  'Notebooks',
  'Notebooks Convertibles',
  'Desktops',
  'LT Gaming',
  'DT Gaming',
  'Consola',
];

export interface FamiliaOption {
  familia: string;
  marca: string;
  categoria: string;
}

function parseJson(raw: string | null): Record<string, unknown> {
  try {
    const p = JSON.parse(raw || '{}');
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch {
    return {};
  }
}

const NOISE_RE = /^n\/?\/?a$|^na$|^-+$/i;

export async function GET() {
  try {
    const datasets = await db.specDataset.findMany({ orderBy: [{ position: 'asc' }] });

    // Brands dataset: category named like "Brands" (from the Brands-Data sheet)
    const dsBrands = datasets.find((d) => /brand/i.test(d.category));
    // Familias dataset: category named like "Familias" (Familias-Data sheet)
    const dsFamilias = datasets.find((d) => /familia/i.test(d.category));

    // ── Brands ────────────────────────────────────────────────────────────────
    const brandSeen = new Set<string>();
    const brands: { brand: string; type: string }[] = [];
    if (dsBrands) {
      const rows = await db.spec.findMany({
        where: { category: dsBrands.category, datasetKey: dsBrands.key },
        orderBy: [{ position: 'asc' }],
      });
      for (const row of rows) {
        const data = parseJson(row.data);
        const keys = Object.keys(data);
        const brandKey = keys.find((k) => /brand/i.test(k) && !/type/i.test(k));
        const typeKey = keys.find((k) => /type|tipo/i.test(k));
        const brand = String(data[brandKey ?? ''] ?? '').trim();
        if (!brand || NOISE_RE.test(brand)) continue;
        const dedupeKey = brand.toLowerCase();
        if (brandSeen.has(dedupeKey)) continue; // the sheet repeats HP etc.
        brandSeen.add(dedupeKey);
        brands.push({ brand, type: String(data[typeKey ?? ''] ?? '').trim() });
      }
    }

    // ── Familias (with marca + categoria for filtering) ────────────────────────
    const familias: FamiliaOption[] = [];
    const familiaSeen = new Set<string>();
    if (dsFamilias) {
      const rows = await db.spec.findMany({
        where: { category: dsFamilias.category, datasetKey: dsFamilias.key },
        orderBy: [{ position: 'asc' }],
      });
      for (const row of rows) {
        const data = parseJson(row.data);
        const keys = Object.keys(data);
        const familiaKey = keys.find((k) => /^familia/i.test(k)) ?? keys[0];
        const marcaKey = keys.find((k) => /marca|brand/i.test(k));
        const catKey = keys.find((k) => /categor/i.test(k));
        const familia = String(data[familiaKey ?? ''] ?? '').trim();
        if (!familia || NOISE_RE.test(familia)) continue;
        const dedupeKey = `${familia.toLowerCase()}\u0000${String(data[marcaKey ?? ''] ?? '')}`;
        if (familiaSeen.has(dedupeKey)) continue;
        familiaSeen.add(dedupeKey);
        familias.push({
          familia,
          marca: String(data[marcaKey ?? ''] ?? '').trim(),
          categoria: String(data[catKey ?? ''] ?? '').trim(),
        });
      }
    }

    return NextResponse.json({
      success: true,
      source: brands.length || familias.length ? 'db' : 'fallback',
      brands: brands.map((b) => b.brand),
      brandTypes: brands,
      categorias: CANONICAL_CATEGORIAS,
      familias,
    });
  } catch (error) {
    console.error('Error loading ident options:', error);
    return NextResponse.json({
      success: true,
      source: 'fallback',
      brands: [] as string[],
      brandTypes: [] as { brand: string; type: string }[],
      categorias: CANONICAL_CATEGORIAS,
      familias: [] as FamiliaOption[],
    });
  }
}
