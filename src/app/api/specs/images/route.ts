import { NextResponse } from 'next/server';
import { syncSpecImages } from '@/lib/spec-images';

/**
 * POST /api/specs/images — re-run the CPU/GPU image downloader
 * (badges-cpu / badges-gpu). Every run analyzes the specs: cached URLs are
 * reused, missing images are retried. Images are not always available yet —
 * failures stay pending for the next run.
 */
export async function POST() {
  try {
    const result = await syncSpecImages(90000);
    const parts: string[] = [];
    if (result.downloaded) parts.push(`${result.downloaded} descargadas`);
    if (result.cached) parts.push(`${result.cached} ya existentes (asignadas)`);
    parts.push(`${result.linked} vinculadas a CPUs/GPUs`);
    if (result.failed) parts.push(`${result.failed} fallidas`);
    if (result.pending) parts.push(`${result.pending} pendientes (se reintentarán)`);

    return NextResponse.json({
      success: true,
      message: `Imágenes de specs: ${parts.join(' · ')}.`,
      ...result,
    });
  } catch (error) {
    console.error('Error syncing spec images:', error);
    const message = error instanceof Error ? error.message : 'Error al descargar imágenes de specs';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
