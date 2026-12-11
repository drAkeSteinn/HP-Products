import { NextResponse } from 'next/server';
import { requestGlobalData, saveGlobalProducts } from '@/lib/webhook-client';

/**
 * Sync with the global database:
 * 1. Send { type: "getdata" } to the webhook
 * 2. If the webhook returns product data, update the local DB
 * 3. If it only "Accepted" the request (async), inform the user clearly
 */
export async function POST() {
  try {
    const result = await requestGlobalData();

    if (result.status === 'data' && result.products) {
      const { created } = await saveGlobalProducts(result.products);
      return NextResponse.json({
        success: true,
        status: 'data',
        created,
        updated: 0,
        total: result.products.length,
        message: `Catálogo importado: ${created} equipos actualizados desde el catálogo.`,
      });
    }

    return NextResponse.json({
      success: result.ok,
      status: result.status,
      message: result.message,
    });
  } catch (error) {
    console.error('Error syncing with global DB:', error);
    const message = error instanceof Error ? error.message : 'Error de sincronización';
    return NextResponse.json({ success: false, status: 'error', message }, { status: 500 });
  }
}
