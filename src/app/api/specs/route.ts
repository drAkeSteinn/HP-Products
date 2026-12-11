import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { categoryLabel } from '@/lib/specs-client';

interface DatasetOut {
  key: string;
  sheet: string;
  label: string;
  headers: string[];
  count: number;
  rows: { id: string; refKey: string | null; data: Record<string, unknown> }[];
}

interface CategoryOut {
  key: string;
  label: string;
  count: number;
  datasets: DatasetOut[];
}

/**
 * GET /api/specs — return all locally-synced specs grouped by category and
 * dataset (sheet range). Columns come from the dataset's authoritative header
 * list, MERGED with any extra keys found in the row JSON — so new fields that
 * appear later in the global DB show up automatically without code changes.
 */
export async function GET() {
  try {
    const specs = await db.spec.findMany({
      orderBy: [{ category: 'asc' }, { datasetKey: 'asc' }, { position: 'asc' }],
    });
    const datasetsMeta = await db.specDataset.findMany({ orderBy: { position: 'asc' } });

    const catMap = new Map<string, CategoryOut>();
    const dsMap = new Map<string, DatasetOut>();

    const getOrCreateCategory = (key: string): CategoryOut => {
      let cat = catMap.get(key);
      if (!cat) {
        cat = { key, label: categoryLabel(key), count: 0, datasets: [] };
        catMap.set(key, cat);
      }
      return cat;
    };

    // Authoritative datasets from the last sync (webhook order)
    for (const meta of datasetsMeta) {
      let headers: string[] = [];
      try {
        headers = JSON.parse(meta.headers || '[]');
      } catch {
        headers = [];
      }
      const ds: DatasetOut = {
        key: meta.key,
        sheet: meta.sheet,
        label: meta.label,
        headers: [...headers],
        count: 0,
        rows: [],
      };
      dsMap.set(meta.key, ds);
      getOrCreateCategory(meta.category).datasets.push(ds);
    }

    for (const spec of specs) {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(spec.data || '{}');
      } catch {
        data = {};
      }

      const cat = getOrCreateCategory(spec.category);
      let ds = dsMap.get(spec.datasetKey);
      if (!ds) {
        // Row without dataset meta — create a dataset on the fly (robustness)
        ds = {
          key: spec.datasetKey,
          sheet: '',
          label: spec.datasetKey || cat.label,
          headers: [],
          count: 0,
          rows: [],
        };
        dsMap.set(spec.datasetKey, ds);
        cat.datasets.push(ds);
      }

      // Dynamic columns: merge keys found in the row (new fields appear here).
      // Internal keys (_imagenLocal, ...) stay out of the table headers.
      for (const key of Object.keys(data)) {
        if (key.startsWith('_')) continue;
        if (!ds.headers.includes(key)) ds.headers.push(key);
      }

      ds.count++;
      cat.count++;
      ds.rows.push({ id: spec.id, refKey: spec.refKey, data });
    }

    const categories = [...catMap.values()];
    const lastSyncAt = await db.appConfig.findUnique({ where: { key: 'lastSpecsSyncAt' } });

    return NextResponse.json({
      success: true,
      total: specs.length,
      lastSyncAt: lastSyncAt?.value || null,
      categories,
    });
  } catch (error) {
    console.error('Error listing specs:', error);
    return NextResponse.json({ success: false, error: 'Error al listar specs' }, { status: 500 });
  }
}
