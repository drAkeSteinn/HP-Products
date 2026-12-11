import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { matchProducts } from '@/lib/product-match';
import { publishProduct, requestGlobalData, saveGlobalProducts } from '@/lib/webhook-client';
import { getMissingRequiredFields } from '@/lib/fields';

/**
 * Bulk-sync every local product that is not yet confirmed in the global DB
 * (state "local" or "sent"). Each product is sent through the webhook with
 * Type: addproduct using the row-array format.
 *
 * The global DB is pulled FIRST (Type: getdata) so the "pending" state is
 * computed against fresh data — without fresh data nothing is sent, to avoid
 * duplicates. Products already matched in the global DB (synced /
 * pending-update) are NOT re-sent: addproduct appends rows, and updating an
 * existing row will use a dedicated type in the future.
 */
export async function POST(_request: NextRequest) {
  try {
    // ── Paso 1 · getdata: refresh the global mirror before deciding what is pending
    const sync = await requestGlobalData();
    if (sync.status !== 'data' || !sync.products) {
      return NextResponse.json({
        success: false,
        message: `No se pudo consultar el catálogo: ${sync.message} No se enviaron equipos para evitar duplicados.`,
      });
    }
    await saveGlobalProducts(sync.products);

    // IMPORTANT: the list must include BOTH sources — matchProducts needs the
    // global mirror to detect which locals already exist in the global DB.
    // Querying only locals would mark everything as pending and re-send
    // equipos that are already there (duplicates).
    const products = await db.product.findMany({ orderBy: { updatedAt: 'desc' } });
    const syncInfo = matchProducts(products);
    const pending = products.filter((p) => {
      if (p.source !== 'local') return false;
      const state = syncInfo[p.id]?.syncState;
      return state === 'local' || state === 'sent';
    });

    if (pending.length === 0) {
      return NextResponse.json({
        success: true,
        sent: 0,
        failed: 0,
        total: 0,
        message: 'No hay equipos pendientes de sincronizar: todos los locales ya están en el catálogo (o esperan confirmación)',
      });
    }

    let sent = 0;
    const failed: { sku: string | null; name: string | null; error: string }[] = [];

    for (const product of pending) {
      let data: Record<string, string> = {};
      try {
        data = JSON.parse(product.data || '{}');
      } catch {
        data = {};
      }

      // User rule: a product with empty required fields is NEVER sent to the
      // global DB — only Color, Batería and URL de imagen may stay empty.
      const missing = getMissingRequiredFields(data);
      if (missing.length > 0) {
        failed.push({
          sku: product.sku,
          name: product.name,
          error: `Campos obligatorios sin llenar (${missing.length}): ${missing
            .map((f) => f.label)
            .join(', ')}`,
        });
        continue;
      }

      const result = await publishProduct({
        rowId: product.rowId || undefined,
        sku: product.sku || undefined,
        name: product.name || undefined,
        data,
      });

      if (result.ok) {
        await db.product.update({
          where: { id: product.id },
          data: { published: true, publishedAt: product.publishedAt ?? new Date(), lastSyncAt: new Date() },
        });
        sent++;
      } else {
        failed.push({ sku: product.sku, name: product.name, error: result.message });
      }
    }

    return NextResponse.json({
      success: failed.length === 0,
      sent,
      failed: failed.length,
      total: pending.length,
      failedItems: failed,
      message: `Catálogo actualizado primero. Sincronización masiva completada: ${sent} de ${pending.length} equipos enviados${
        failed.length
          ? `. ${failed.length} sin enviar por campos obligatorios vacíos o errores.`
          : ''
      }`,
      hint: 'En unos minutos puedes importar el catálogo de nuevo para confirmar los altas.',
    });
  } catch (error) {
    console.error('Error in bulk sync:', error);
    const message = error instanceof Error ? error.message : 'Error en la sincronización masiva';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
