import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { FIELD_DEFS } from '@/lib/fields';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const product = await db.product.findUnique({
      where: { id },
      include: { datasheet: { select: { id: true, originalName: true } } },
    });
    if (!product) {
      return NextResponse.json({ success: false, error: 'Producto no encontrado' }, { status: 404 });
    }
    return NextResponse.json({ success: true, product });
  } catch (error) {
    console.error('Error getting product:', error);
    return NextResponse.json({ success: false, error: 'Error al obtener el producto' }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { sku, name, data, rowId, datasheetId } = body as {
      sku?: string;
      name?: string;
      data?: Record<string, unknown>;
      rowId?: string;
      datasheetId?: string;
    };

    const existing = await db.product.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Producto no encontrado' }, { status: 404 });
    }

    // Datasheet association (which ficha técnica the equipo was extracted
    // from). Only applied when the payload explicitly carries the key —
    // otherwise the existing link is preserved. One datasheet ↔ one product.
    let effectiveDatasheetId = existing.datasheetId;
    if (datasheetId !== undefined) {
      const wanted = datasheetId?.trim() || null;
      if (wanted) {
        const taken = await db.product.findFirst({
          where: { datasheetId: wanted, NOT: { id } },
          select: { sku: true, name: true },
        });
        if (taken) {
          return NextResponse.json(
            {
              success: false,
              error: `La ficha técnica ya está asociada al equipo ${taken.sku || taken.name || 'existente'}. Selecciónala en Fichas técnicas para editarlo.`,
            },
            { status: 409 }
          );
        }
      }
      effectiveDatasheetId = wanted;
    }

    // Merge with existing data
    const currentData = JSON.parse(existing.data || '{}') as Record<string, string>;
    const normalized: Record<string, string> = { ...currentData };
    for (const field of FIELD_DEFS) {
      if (data && field.id in data) {
        const value = data[field.id];
        normalized[field.id] = value == null ? '' : String(value);
      }
    }

    // Preserve/update standardization metadata (global specs DB references)
    if (data && typeof data._specsRef === 'string') {
      if (data._specsRef.trim()) normalized._specsRef = data._specsRef;
      else delete normalized._specsRef;
    }

    const product = await db.product.update({
      where: { id },
      data: {
        sku: sku?.trim() || normalized.sku || null,
        name: name?.trim() || normalized.nombre || null,
        rowId: rowId !== undefined ? rowId.trim() || null : existing.rowId,
        datasheetId: effectiveDatasheetId,
        data: JSON.stringify(normalized),
      },
    });

    return NextResponse.json({ success: true, product });
  } catch (error) {
    console.error('Error updating product:', error);
    const message = error instanceof Error ? error.message : 'Error al actualizar el producto';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    await db.product.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting product:', error);
    return NextResponse.json({ success: false, error: 'Error al eliminar el producto' }, { status: 500 });
  }
}
