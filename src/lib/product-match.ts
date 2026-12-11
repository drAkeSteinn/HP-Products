/**
 * Compares local products against the global-DB mirror (products with
 * source = "global", synced via getdata) to determine each product's
 * synchronization state.
 *
 * Matching keys, in priority order:
 *   1. rowId          (external system's row identifier)
 *   2. sku            (normalized: lowercase, no diacritics/symbols)
 *   3. NP / parte     (normalized part number)
 *   4. family + brand ("nombre|marca")
 */

import type { Product } from '@prisma/client';

export interface GlobalMatchInfo {
  id: string;
  rowId: string | null;
  sku: string | null;
  name: string | null;
  lastSyncAt: string | null;
}

export type SyncState =
  | 'global-copy' // mirror row fetched from the global DB
  | 'synced' // local product matched in the global DB and up to date
  | 'pending-update' // matched in global, but edited locally after the last push
  | 'sent' // pushed via addproduct, not yet confirmed in the global DB
  | 'local'; // never pushed

/** Normalize a key: lowercase, strip diacritics + all non-alphanumerics. */
function normKey(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function parseData(product: Product): Record<string, string> {
  try {
    const data = JSON.parse(product.data || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

export interface ProductSyncInfo {
  match: GlobalMatchInfo | null;
  syncState: SyncState;
}

export interface GlobalDuplicateInfo {
  id: string;
  rowId: string | null;
  sku: string | null;
  name: string | null;
  parte: string | null;
  matchedBy: 'modelo+parte' | 'modelo' | 'modelo-parte-distinta' | 'parte';
}

/**
 * Duplicate check before addproduct (user rule): the identifying keys are the
 * Modelo (sku) and the No. de parte (parte).
 *
 *  - Same Modelo (+ same or missing No. de parte) → duplicate.
 *  - Same Modelo but DIFFERENT non-empty No. de parte → ALSO duplicate
 *    (matchedBy "modelo-parte-distinta"): the Modelo is already in the global
 *    DB and addproduct only appends rows, so sending it would create a
 *    repeated Modelo. The report tells the user the stored NP so they can
 *    judge whether the local NP was a typo.
 *  - If the local equipo has no Modelo at all, an exact No. de parte match
 *    decides on its own.
 */
export function findGlobalDuplicate(
  local: { sku?: string | null; parte?: string | null },
  products: Product[]
): GlobalDuplicateInfo | null {
  const localSku = normKey(local.sku);
  const localParte = normKey(local.parte);
  if (!localSku && !localParte) return null;

  for (const p of products) {
    if (p.source !== 'global') continue;
    const data = parseData(p);
    const gSku = normKey(p.sku);
    const gParte = normKey(data.parte);

    if (localSku && gSku && localSku === gSku) {
      const matchedBy: GlobalDuplicateInfo['matchedBy'] =
        localParte && gParte && localParte !== gParte
          ? 'modelo-parte-distinta'
          : localParte && gParte
            ? 'modelo+parte'
            : 'modelo';
      return {
        id: p.id,
        rowId: p.rowId,
        sku: p.sku,
        name: p.name,
        parte: data.parte || null,
        matchedBy,
      };
    }

    if (!localSku && localParte && gParte && localParte === gParte) {
      return {
        id: p.id,
        rowId: p.rowId,
        sku: p.sku,
        name: p.name,
        parte: data.parte || null,
        matchedBy: 'parte',
      };
    }
  }
  return null;
}

/**
 * Compute the sync state of every product (locals vs the global mirror).
 * Returns a map keyed by product id.
 */
export function matchProducts(products: Product[]): Record<string, ProductSyncInfo> {
  const parsed = products.map((p) => ({ p, data: parseData(p) }));
  const globals = parsed.filter((x) => x.p.source === 'global');
  const result: Record<string, ProductSyncInfo> = {};

  for (const { p, data } of parsed) {
    if (p.source === 'global') {
      result[p.id] = { match: null, syncState: 'global-copy' };
      continue;
    }

    const skuKey = normKey(p.sku);
    const parteKey = normKey(data.parte);
    const nmKey = normKey(`${data.nombre}|${data.marca}`);

    const find = (pred: (g: (typeof globals)[number]) => boolean): Product | null =>
      globals.find(pred)?.p ?? null;

    const match =
      (p.rowId ? find((g) => !!g.p.rowId && g.p.rowId === p.rowId) : null) ??
      (skuKey ? find((g) => normKey(g.p.sku) === skuKey) : null) ??
      (parteKey ? find((g) => normKey(g.data.parte) === parteKey) : null) ??
      (nmKey ? find((g) => normKey(`${g.data.nombre}|${g.data.marca}`) === nmKey) : null);

    let syncState: SyncState;
    if (match) {
      // Dirty when the local copy was edited after the global mirror was pulled
      // (or after our own push, mirrored back through lastSyncAt).
      // `find()` returns the global Product itself, not a wrapper.
      const refMs = (match.lastSyncAt ?? match.updatedAt)?.getTime() ?? 0;
      const updMs = p.updatedAt.getTime();
      syncState = updMs > refMs + 1500 ? 'pending-update' : 'synced';
    } else if (p.published) {
      syncState = 'sent';
    } else {
      syncState = 'local';
    }

    result[p.id] = {
      match: match
        ? {
            id: match.id,
            rowId: match.rowId,
            sku: match.sku,
            name: match.name,
            lastSyncAt: match.lastSyncAt?.toISOString() ?? null,
          }
        : null,
      syncState,
    };
  }

  return result;
}
