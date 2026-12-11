import { NextRequest, NextResponse } from 'next/server';
import { readSpecImage, downloadSpecImageForSpec } from '@/lib/spec-images';

/**
 * GET /api/specs/image?path=badges-cpu/<sha1>.jpg
 * Serves the locally-downloaded CPU/GPU images (badges-cpu / badges-gpu
 * folders). Path is validated — only files directly inside those folders.
 */
export async function GET(request: NextRequest) {
  const path = request.nextUrl.searchParams.get('path') || '';
  if (!path) {
    return NextResponse.json({ success: false, error: 'Falta el parámetro path' }, { status: 400 });
  }

  const img = await readSpecImage(path);
  if (!img) {
    return NextResponse.json({ success: false, error: 'Imagen no disponible' }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(img.buffer), {
    headers: {
      'Content-Type': img.contentType,
      'Cache-Control': 'public, max-age=86400, immutable',
    },
  });
}

/**
 * POST /api/specs/image — download (or reuse) the image for ONE spec row.
 * Body: { specId: "<Spec.id>" }.
 *
 * Same URL already downloaded before → the existing file is simply assigned
 * to this row (status "cached"); a new URL is downloaded into badges-cpu /
 * badges-gpu and linked (status "downloaded").
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as { specId?: unknown };
    const specId = typeof body?.specId === 'string' ? body.specId.trim() : '';
    if (!specId) {
      return NextResponse.json({ success: false, error: 'Falta el parámetro specId' }, { status: 400 });
    }

    const result = await downloadSpecImageForSpec(specId);
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.message }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      status: result.status,
      path: result.path,
      message:
        result.status === 'downloaded'
          ? `Imagen descargada y asignada (${result.path}).`
          : `La imagen ya estaba descargada; se asignó a este registro (${result.path}).`,
    });
  } catch (error) {
    console.error('Error downloading spec image:', error);
    const message = error instanceof Error ? error.message : 'Error al descargar la imagen';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
