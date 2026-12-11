import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { db } from '@/lib/db';

const DATASHEETS_DIR = join(process.cwd(), 'datasheets');

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const datasheet = await db.datasheet.findUnique({ where: { id } });

    if (!datasheet) {
      return NextResponse.json({ success: false, error: 'Ficha técnica no encontrada' }, { status: 404 });
    }

    const buffer = await readFile(join(DATASHEETS_DIR, datasheet.filename));

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${encodeURIComponent(datasheet.originalName)}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Error serving datasheet file:', error);
    return NextResponse.json({ success: false, error: 'Archivo no disponible' }, { status: 500 });
  }
}
