import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { publishProduct, requestGlobalData, saveGlobalProducts } from '@/lib/webhook-client';
import { findGlobalDuplicate } from '@/lib/product-match';
import { getMissingRequiredFields } from '@/lib/fields';

/**
 * Synchronize a local product with the global database.
 *
 * Flow (user rule — never upload without verifying first):
 *  0. Required-fields validation: EVERY field must be filled before the
 *     equipo can be sent — only Color, Batería and URL de imagen are
 *     optional. If anything required is empty, nothing runs (no getdata,
 *     no addproduct).
 *  1. Pull the global DB NOW (Type: getdata) and refresh the local mirror —
 *     the duplicate check must run against fresh data, not a stale copy.
 *     If getdata fails, nothing is sent.
 *  2. Verify the equipo is not already in the global DB. Identifying keys:
 *     Modelo (sku) + No. de parte (parte). If it already exists → BLOCK,
 *     addproduct is never sent again (it only appends new rows).
 *  3. Send the product (Type: addproduct → row ready for Google Sheets Add Row).
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const product = await db.product.findUnique({ where: { id } });

    if (!product) {
      return NextResponse.json({ success: false, error: 'Producto no encontrado' }, { status: 404 });
    }

    if (product.source === 'global') {
      return NextResponse.json({
        success: false,
        message: 'Este equipo proviene del catálogo y no puede volver a sincronizarse.',
      });
    }

    // ── Paso 0 · validación de campos obligatorios ─────────────────────────
    // Fail fast: with empty required fields there is nothing to check or send.
    let data: Record<string, string> = {};
    try {
      data = JSON.parse(product.data || '{}') as Record<string, string>;
    } catch {
      data = {};
    }
    const missing = getMissingRequiredFields(data);
    if (missing.length > 0) {
      return NextResponse.json({
        success: false,
        missingFields: missing.map((f) => f.label),
        message: `El equipo tiene ${missing.length} campos obligatorios sin llenar: ${missing
          .map((f) => f.label)
          .join(', ')}. Llénalos antes de sincronizar — solo Color, Batería y URL de imagen son opcionales.`,
      });
    }

    // ── Paso 1 · getdata: sincronizar la BD global y esperar los datos ──────
    const sync = await requestGlobalData();
    if (sync.status !== 'data' || !sync.products) {
      // Without fresh data the duplicate check can't be trusted → do NOT send.
      return NextResponse.json({
        success: false,
        message: `No se pudo consultar el catálogo: ${sync.message} El equipo NO fue enviado para evitar duplicados.`,
      });
    }
    await saveGlobalProducts(sync.products);

    // ── Paso 2 · verificación de duplicados (Modelo + No. de parte) ────────
    const globals = await db.product.findMany({ where: { source: 'global' } });
    const duplicate = findGlobalDuplicate({ sku: product.sku, parte: data.parte }, globals);

    if (duplicate) {
      const detalle = [
        duplicate.sku ? `Modelo: ${duplicate.sku}` : null,
        duplicate.parte ? `No. de parte en el catálogo: ${duplicate.parte}` : null,
        data.parte?.trim() ? `No. de parte local: ${data.parte.trim()}` : null,
        duplicate.rowId ? `Row ID: ${duplicate.rowId}` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      const motivo =
        duplicate.matchedBy === 'modelo+parte'
          ? 'mismo Modelo y mismo No. de parte'
          : duplicate.matchedBy === 'modelo-parte-distinta'
            ? 'mismo Modelo (el No. de parte guardado es distinto — revisa si tu NP tenía un error de captura)'
            : duplicate.matchedBy === 'modelo'
              ? 'mismo Modelo'
              : 'mismo No. de parte';
      return NextResponse.json({
        success: false,
        duplicate: true,
        matched: duplicate,
        message: `El equipo ya existe en el catálogo — no se envió para evitar duplicados. Coincidencia por ${motivo}${detalle ? ` (${detalle})` : ''}.`,
      });
    }

    // ── Paso 3 · enviar el equipo (Type: addproduct) ────────────────────────
    const result = await publishProduct({
      rowId: product.rowId || undefined,
      sku: product.sku || undefined,
      name: product.name || undefined,
      data,
    });

    if (result.ok) {
      await db.product.update({
        where: { id },
        data: { published: true, publishedAt: product.publishedAt ?? new Date(), lastSyncAt: new Date() },
      });
    }

    return NextResponse.json({
      success: result.ok,
      message: result.ok
        ? `Catálogo verificado: no existe otro equipo con el mismo Modelo y No. de parte. Equipo enviado.`
        : result.message,
      row: result.row,
      fields: result.fields,
      // The catalog row only becomes visible after the next import
      hint: result.ok
        ? 'En unos minutos puedes importar el catálogo de nuevo para confirmar el alta del equipo.'
        : undefined,
    });
  } catch (error) {
    console.error('Error publishing product:', error);
    const message = error instanceof Error ? error.message : 'Error al sincronizar el producto';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
