/**
 * Shared (client + server) helpers to locate the image URL inside a spec row.
 *
 * The global specs DB adds product images as URLs in the processor (CPU) and
 * GPU datasets. The column name may vary ("IMAGEN", "Image", "URL", "Badge"...),
 * so detection works in three passes:
 *   1. A column whose HEADER mentions an image (imagen/image/foto/badge/...)
 *      whose value is a URL.
 *   2. A column whose header mentions url/link/enlace with a URL value.
 *   3. Any value that is an http(s) URL (CPU/GPU reference sheets only carry
 *      the badge image as URL).
 *
 * Pure functions — no Node APIs — so both the API routes and the client
 * components can import this module.
 */

/** Header names that clearly point at an image column. */
const IMAGE_HEADER_RE = /(imagen|image|foto|thumbnail|miniatura|img|badge|logo)/i;

/** Header names that usually point at the image URL column. */
const URL_HEADER_RE = /(url|link|enlace)/i;

/** Whether a value is an http(s) URL (trimmed, no spaces). */
export function looksLikeHttpUrl(value: unknown): boolean {
  const s = String(value ?? '').trim();
  return /^https?:\/\/\S+$/i.test(s);
}

/**
 * Extract the image URL from a spec row (flexible JSON keyed by original
 * headers). Returns null when the row has no image URL.
 */
export function specImageUrlOf(data: Record<string, unknown>): string | null {
  if (!data || typeof data !== 'object') return null;
  const entries = Object.entries(data).filter(([k]) => !k.startsWith('_'));

  for (const [k, v] of entries) {
    if (IMAGE_HEADER_RE.test(k) && looksLikeHttpUrl(v)) return String(v).trim();
  }
  for (const [k, v] of entries) {
    if (URL_HEADER_RE.test(k) && looksLikeHttpUrl(v)) return String(v).trim();
  }
  for (const [, v] of entries) {
    if (looksLikeHttpUrl(v)) return String(v).trim();
  }
  return null;
}
