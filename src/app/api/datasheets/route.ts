import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { db } from '@/lib/db';

const DATASHEETS_DIR = join(process.cwd(), 'datasheets');

export async function GET() {
  try {
    const datasheets = await db.datasheet.findMany({
      orderBy: { createdAt: 'desc' },
      include: { product: { select: { id: true, sku: true, name: true } } },
    });
    return NextResponse.json({
      success: true,
      datasheets,
      folder: DATASHEETS_DIR,
    });
  } catch (error) {
    console.error('Error listing datasheets:', error);
    return NextResponse.json({ success: false, error: 'Error al listar fichas técnicas' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ success: false, error: 'No se envió ningún archivo' }, { status: 400 });
    }

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return NextResponse.json(
        { success: false, error: 'Solo se aceptan archivos PDF' },
        { status: 400 }
      );
    }

    await mkdir(DATASHEETS_DIR, { recursive: true });

    // Safe filename: keep original base name, add short unique suffix
    const originalName = file.name;
    const baseName = originalName.replace(/\.pdf$/i, '').replace(/[^\w\-. ()]+/g, '_').slice(0, 120);
    const uniqueName = `${baseName}_${Date.now().toString(36)}.pdf`;

    const buffer = Buffer.from(await file.arrayBuffer());
    await writeFile(join(DATASHEETS_DIR, uniqueName), buffer);

    const datasheet = await db.datasheet.create({
      data: {
        filename: uniqueName,
        originalName,
        size: buffer.length,
      },
    });

    return NextResponse.json({ success: true, datasheet });
  } catch (error) {
    console.error('Error uploading datasheet:', error);
    const message = error instanceof Error ? error.message : 'Error al subir la ficha técnica';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
