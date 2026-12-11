import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { FIELD_DEFS } from '@/lib/fields';
import { matchProducts } from '@/lib/product-match';

export async function GET() {
  try {
    const products = await db.product.findMany({
      orderBy: { updatedAt: 'desc' },
      include: { datasheet: { select: { id: true, originalName: true } } },
    });

    // Compare local products against the global-DB mirror to flag each one as
    // local-only / sent / synced / pending-update / global-copy.
    const syncInfo = matchProducts(products);

    return NextResponse.json({
      success: true,
      products: products.map((p) => ({
        ...p,
        globalMatch: syncInfo[p.id]?.match ?? null,
        syncState: syncInfo[p.id]?.syncState ?? (p.source === 'global' ? 'global-copy' : 'local'),
      })),
    });
  } catch (error) {
    console.error('Error listing products:', error);
    return NextResponse.json({ success: false, error: 'Error al listar productos' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { sku, name, data, datasheetId, rowId } = body as {
      sku?: string;
      name?: string;
      data?: Record<string, unknown>;
      datasheetId?: string;
      rowId?: string;
    };

    // The datasheet can only be linked to ONE product — reject a clear conflict
    if (datasheetId?.trim()) {
      const taken = await db.product.findFirst({
        where: { datasheetId: datasheetId.trim() },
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

    // Normalize data to known fields only
    const normalized: Record<string, string> = {};
    for (const field of FIELD_DEFS) {
      const value = data?.[field.id];
      normalized[field.id] = value == null ? '' : String(value);
    }

    // Preserve standardization metadata (references to the global specs DB)
    if (data && typeof data._specsRef === 'string' && data._specsRef.trim()) {
      normalized._specsRef = data._specsRef;
    }

    const effectiveSku = sku?.trim() || normalized.sku || '';
    const effectiveName = name?.trim() || normalized.nombre || '';

    if (!effectiveSku && !effectiveName) {
      return NextResponse.json(
        { success: false, error: 'Se requiere al menos SKU o nombre del producto' },
        { status: 400 }
      );
    }

    const product = await db.product.create({
      data: {
        sku: effectiveSku || null,
        name: effectiveName || null,
        rowId: rowId?.trim() || null,
        data: JSON.stringify(normalized),
        datasheetId: datasheetId || null,
        source: 'local',
      },
    });

    return NextResponse.json({ success: true, product });
  } catch (error) {
    console.error('Error creating product:', error);
    const message = error instanceof Error ? error.message : 'Error al guardar el producto';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
