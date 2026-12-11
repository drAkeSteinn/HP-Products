import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

/**
 * GET /api/specs/cascade — raw rows used by the cascading pickers of the
 * "Componentes" panel:
 *
 *  - RAM:        Tipo → Frecuencia → Capacidad (each row = one frequency with
 *                its type list and the capacities valid for it)
 *  - Storage:    Tipo → Capacidad
 *  - GPUs:       Dedicada/Integrada → model list (row carries GPU/TIPO)
 *
 * The rows are returned RAW ({ id, datasetKey, data }); the cascade logic
 * lives in src/lib/spec-match.ts (pure functions, computed client-side).
 */
export async function GET() {
  try {
    const specs = await db.spec.findMany({
      where: { category: { in: ['Ram', 'Storage', 'GPUs'] } },
      orderBy: [{ category: 'asc' }, { datasetKey: 'asc' }, { position: 'asc' }],
    });

    const ram: { id: string; category: string; datasetKey: string; data: Record<string, unknown> }[] = [];
    const storage: { id: string; category: string; datasetKey: string; data: Record<string, unknown> }[] = [];
    const gpus: { id: string; category: string; datasetKey: string; data: Record<string, unknown> }[] = [];

    for (const s of specs) {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(s.data || '{}');
      } catch {
        data = {};
      }
      const row = { id: s.id, category: s.category, datasetKey: s.datasetKey, data };
      const c = s.category.toLowerCase();
      if (c === 'ram') ram.push(row);
      else if (c.includes('storage')) storage.push(row);
      else if (c.includes('gpu') || c.includes('graf')) gpus.push(row);
    }

    return NextResponse.json({ success: true, ram, storage, gpus });
  } catch (error) {
    console.error('Error loading cascade specs:', error);
    return NextResponse.json(
      { success: false, error: 'Error al cargar las opciones de componentes' },
      { status: 500 }
    );
  }
}
