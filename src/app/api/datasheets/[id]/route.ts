import { NextRequest, NextResponse } from 'next/server';
import { unlink } from 'fs/promises';
import { join } from 'path';
import { db } from '@/lib/db';

const DATASHEETS_DIR = join(process.cwd(), 'datasheets');

/**
 * DELETE /api/datasheets/[id] — remove a datasheet:
 * 1. Detach any linked product (product data is kept)
 * 2. Delete the PDF file from /datasheets
 * 3. Delete the DB entry
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const datasheet = await db.datasheet.findUnique({ where: { id } });

    if (!datasheet) {
      return NextResponse.json({ success: false, error: 'Ficha técnica no encontrada' }, { status: 404 });
    }

    // Detach linked products (their extracted data is preserved)
    await db.product.updateMany({
      where: { datasheetId: id },
      data: { datasheetId: null },
    });

    // Remove the file (ignore if already gone)
    try {
      await unlink(join(DATASHEETS_DIR, datasheet.filename));
    } catch {
      // file may have been removed manually
    }

    await db.datasheet.delete({ where: { id } });

    const total = await db.datasheet.count();
    return NextResponse.json({
      success: true,
      total,
      message: `Ficha técnica eliminada (${total} restantes)`,
    });
  } catch (error) {
    console.error('Error deleting datasheet:', error);
    const message = error instanceof Error ? error.message : 'Error al eliminar la ficha técnica';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
