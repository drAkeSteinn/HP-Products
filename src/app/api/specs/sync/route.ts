import { NextResponse } from 'next/server';
import { requestGlobalSpecs, saveGlobalSpecs } from '@/lib/specs-client';
import { syncSpecImages } from '@/lib/spec-images';
import { db } from '@/lib/db';

/**
 * POST /api/specs/sync — pull the global specs database via the webhook
 * ({ type: "getspecs" }) and REPLACE the local specs tables (Spec + SpecDataset)
 * with it. No merging: every sync is a full replacement.
 *
 * After saving, the CPU/GPU images are re-analyzed: URLs are downloaded once
 * into badges-cpu / badges-gpu (dedupe by URL hash) and linked to each
 * processor/GPU row. Images are not always available yet — failures stay
 * pending and are retried on the next sync (or via /api/specs/images).
 */
export async function POST() {
  try {
    const result = await requestGlobalSpecs();

    if (result.status === 'data' && result.specs) {
      const { created, categories, datasetCount } = await saveGlobalSpecs(
        result.specs,
        result.datasets || []
      );

      // Images: download missing ones into badges-cpu / badges-gpu (budgeted)
      let imageInfo = '';
      let images: Awaited<ReturnType<typeof syncSpecImages>> | null = null;
      try {
        images = await syncSpecImages(45000);
        if (images.withUrl > 0) {
          const bits: string[] = [];
          if (images.downloaded) bits.push(`${images.downloaded} descargadas`);
          if (images.cached) bits.push(`${images.cached} en caché`);
          if (images.failed) bits.push(`${images.failed} sin poder descargar (se reintentarán)`);
          if (bits.length) imageInfo = ` Imágenes: ${bits.join(' · ')}.`;
        }
      } catch (imgError) {
        console.error('Error downloading spec images:', imgError);
      }

      await db.appConfig.upsert({
        where: { key: 'lastSpecsSyncAt' },
        update: { value: new Date().toISOString() },
        create: { key: 'lastSpecsSyncAt', value: new Date().toISOString() },
      });
      return NextResponse.json({
        success: true,
        status: 'data',
        created,
        totalCategories: categories.length,
        totalDatasets: datasetCount,
        images,
        message:
          `Specs sincronizadas: ${created} registros en ${categories.length} categorías ` +
          `(${datasetCount} datasets): ${categories.join(', ')}.${imageInfo}`,
      });
    }

    return NextResponse.json({
      success: result.ok,
      status: result.status,
      message: result.message,
    });
  } catch (error) {
    console.error('Error syncing specs:', error);
    const message = error instanceof Error ? error.message : 'Error de sincronización de specs';
    return NextResponse.json({ success: false, status: 'error', message }, { status: 500 });
  }
}
