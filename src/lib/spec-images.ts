/**
 * Spec image downloader — CPUs / GPUs ("badges").
 *
 * The global specs DB (type: "getspecs") adds product images as URLs in the
 * processor and GPU datasets. Each URL must be downloaded ONCE into a local
 * folder (same style as the datasheets folder):
 *   - CPUs  → ./badges-cpu
 *   - GPUs  → ./badges-gpu
 * and linked to every CPU/GPU row that points at it (same URL → one file,
 * many rows).
 *
 * Strategy (simple + efficient):
 *   - File name = sha1(url) + real extension → the same URL is downloaded
 *     only once; a repeated URL is simply ASSIGNED to the row.
 *   - Magic-byte validation prevents saving HTML error pages as images.
 *   - Google Drive share links are converted to direct-download form
 *     (two candidate forms are tried in order).
 *   - Downloads run in a small concurrency pool with a global time budget,
 *     so a sync never hangs; failed URLs stay pending and are retried on
 *     the next sync, the batch button or the per-row button.
 *
 * The local relative path is stored inside the row's flexible JSON as
 * `_imagenLocal` ("badges-cpu/<sha1>.jpg") and served by
 * /api/specs/image?path=... .
 */

import { createHash } from 'crypto';
import { existsSync } from 'fs';
import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import { join, extname, resolve, sep } from 'path';
import { db } from '@/lib/db';
import { specImageUrlOf } from '@/lib/spec-image-url';

export const SPEC_IMAGE_DIRS = {
  cpu: 'badges-cpu',
  gpu: 'badges-gpu',
} as const;

/** Legacy folder names (renamed automatically by migrateSpecImageDirs). */
const LEGACY_DIRS: Record<string, string> = {
  'batchs-cpu': SPEC_IMAGE_DIRS.cpu,
  'batchs-gpus': SPEC_IMAGE_DIRS.gpu,
};

const ROOT = process.cwd();

/** Folder for a spec category — only CPUs and GPUs carry images for now. */
function dirForCategory(category: string): string | null {
  const c = category.toLowerCase();
  if (/cpu|procesador|processor/.test(c)) return SPEC_IMAGE_DIRS.cpu;
  if (/gpu|graf|video/.test(c)) return SPEC_IMAGE_DIRS.gpu;
  return null;
}

/** Create both image folders (idempotent) so they always exist. */
async function ensureDirs(): Promise<void> {
  await Promise.all([
    mkdir(join(ROOT, SPEC_IMAGE_DIRS.cpu), { recursive: true }),
    mkdir(join(ROOT, SPEC_IMAGE_DIRS.gpu), { recursive: true }),
  ]);
}

let migrated = false;

/**
 * One-time migration: rename the legacy folders (batchs-cpu / batchs-gpus)
 * to badges-cpu / badges-gpu and remap the stored `_imagenLocal` paths.
 * Cheap no-op after the first run.
 */
export async function migrateSpecImageDirs(): Promise<void> {
  if (migrated) return;
  migrated = true;
  try {
    await ensureDirs();
    for (const [oldDir, newDir] of Object.entries(LEGACY_DIRS)) {
      const oldAbs = join(ROOT, oldDir);
      const newAbs = join(ROOT, newDir);
      if (existsSync(oldAbs) && !existsSync(newAbs)) {
        await rename(oldAbs, newAbs);
      }
    }
    // Remap stored paths (only rows mentioning a legacy folder)
    const rows = await db.spec.findMany({
      where: { data: { contains: 'batchs-' } },
      select: { id: true, data: true },
    });
    for (const row of rows) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(row.data || '{}');
      } catch {
        continue;
      }
      const v = data._imagenLocal;
      if (typeof v !== 'string' || !LEGACY_DIRS[v.split('/')[0]]) continue;
      const dir = v.split('/')[0];
      data._imagenLocal = `${LEGACY_DIRS[dir]}/${v.split('/')[1] ?? ''}`;
      await db.spec.update({ where: { id: row.id }, data: { data: JSON.stringify(data) } });
    }
  } catch (error) {
    console.error('Error migrating spec image dirs:', error);
  }
}

/**
 * Convert image-hosting URLs into directly-downloadable candidates (in
 * order of preference). Google Drive share links only serve HTML viewer
 * pages — they must be converted to the direct-download form.
 */
export function downloadCandidates(url: string): string[] {
  try {
    const u = new URL(url);
    if (/drive\.google\.com$/i.test(u.hostname) || /docs\.google\.com$/i.test(u.hostname)) {
      // /file/d/<ID>/view... · /open?id=<ID> · uc?id=<ID>
      const fileMatch = u.pathname.match(/\/file\/d\/([\w-]{20,})/);
      const id = fileMatch?.[1] ?? u.searchParams.get('id');
      if (id) {
        return [
          // Preferred: direct user-content endpoint (works for all sizes)
          `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
          // Fallback: classic uc endpoint
          `https://drive.google.com/uc?export=download&id=${id}`,
        ];
      }
    }
    return [url];
  } catch {
    return [url];
  }
}

const ALLOWED_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'];

/**
 * Validate the payload is an actual image via magic bytes — prevents saving
 * HTML error pages / Drive viewer pages as unusable .jpg files.
 */
function looksLikeImage(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  const hex = buf.subarray(0, 12).toString('hex').toLowerCase();
  const ascii = buf.subarray(0, 12).toString('latin1');
  if (hex.startsWith('ffd8ff')) return true; // JPEG
  if (hex.startsWith('89504e47')) return true; // PNG
  if (ascii.startsWith('GIF8')) return true; // GIF
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return true; // WEBP
  if (ascii.slice(4, 8) === 'ftyp') return true; // AVIF/HEIC/MP4-family
  return false;
}

function extensionFor(url: string, contentType?: string): string {
  const byUrl = extname(new URL(url).pathname).toLowerCase();
  if (ALLOWED_EXT.includes(byUrl)) return byUrl;
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('png')) return '.png';
  if (ct.includes('webp')) return '.webp';
  if (ct.includes('gif')) return '.gif';
  if (ct.includes('avif')) return '.avif';
  return '.jpg';
}

/** Local absolute path of a spec image (validated). */
function localPath(dir: string, filename: string): string {
  return join(ROOT, dir, filename);
}

/**
 * If the URL was already downloaded, return the existing local file name.
 * The file name is sha1(url) + extension; the extension may have been
 * refined from the content-type on the original download, so every allowed
 * extension is tried.
 */
function cachedFileFor(url: string, dir: string): string | null {
  const hash = createHash('sha1').update(url).digest('hex');
  for (const ext of ALLOWED_EXT) {
    const filename = `${hash}${ext}`;
    if (existsSync(localPath(dir, filename))) return filename;
  }
  return null;
}

/**
 * Download one image to its local folder.
 * Already-cached URLs (same URL downloaded before) are NOT re-downloaded.
 */
async function ensureDownloaded(
  url: string,
  dir: string
): Promise<{ file: string; status: 'downloaded' | 'cached' } | { file: ''; status: 'failed' }> {
  const cached = cachedFileFor(url, dir);
  if (cached) return { file: cached, status: 'cached' };

  const hash = createHash('sha1').update(url).digest('hex');
  try {
    for (const candidate of downloadCandidates(url)) {
      const res = await fetch(candidate, {
        signal: AbortSignal.timeout(25000),
        headers: {
          // Some hosts reject the default fetch User-Agent
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        },
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 256 || !looksLikeImage(buf)) continue; // not a real image → try next candidate
      const filename = `${hash}${extensionFor(candidate, res.headers.get('content-type') ?? undefined)}`;
      await mkdir(join(ROOT, dir), { recursive: true });
      await writeFile(localPath(dir, filename), buf);
      return { file: filename, status: 'downloaded' };
    }
    return { file: '', status: 'failed' };
  } catch {
    return { file: '', status: 'failed' };
  }
}

export interface SpecImagesResult {
  scanned: number;
  withUrl: number;
  downloaded: number;
  cached: number;
  linked: number;
  failed: number;
  pending: number;
  dirs: string[];
}

/**
 * Re-analyze ALL synced CPU/GPU spec rows and download/link their images.
 * Safe to run on every sync — cached URLs are skipped, failures stay
 * "pending" for the next run. Budgeted so a sync never hangs forever.
 */
export async function syncSpecImages(budgetMs = 60000): Promise<SpecImagesResult> {
  const result: SpecImagesResult = {
    scanned: 0,
    withUrl: 0,
    downloaded: 0,
    cached: 0,
    linked: 0,
    failed: 0,
    pending: 0,
    dirs: [],
  };
  const started = Date.now();

  await migrateSpecImageDirs();
  await ensureDirs();

  const specs = await db.spec.findMany({
    orderBy: [{ category: 'asc' }, { position: 'asc' }],
    select: { id: true, category: true, data: true },
  });

  // Collect jobs: unique URL per folder + the spec rows that point at it
  interface Job {
    url: string;
    dir: string;
    specIds: { id: string; data: Record<string, unknown> }[];
  }
  const jobs = new Map<string, Job>();

  for (const spec of specs) {
    result.scanned++;
    const dir = dirForCategory(spec.category);
    if (!dir) continue;
    let data: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(spec.data || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
    } catch {
      continue;
    }

    const url = specImageUrlOf(data);
    const currentLocal = typeof data._imagenLocal === 'string' ? data._imagenLocal : '';

    if (!url) {
      // URL disappeared (column removed / emptied) → drop the stale local link
      if (currentLocal) {
        delete data._imagenLocal;
        await db.spec.update({ where: { id: spec.id }, data: { data: JSON.stringify(data) } });
      }
      continue;
    }

    result.withUrl++;
    const key = `${dir}::${url}`;
    let job = jobs.get(key);
    if (!job) {
      job = { url, dir, specIds: [] };
      jobs.set(key, job);
    }
    job.specIds.push({ id: spec.id, data });
  }

  // Download with a small concurrency pool + global time budget;
  // over-budget URLs stay pending for the next run.
  const jobList = [...jobs.values()];
  let cursor = 0;

  const worker = async () => {
    while (cursor < jobList.length && Date.now() - started <= budgetMs) {
      const job = jobList[cursor++];
      const dl = await ensureDownloaded(job.url, job.dir);
      if (dl.status === 'failed') {
        result.failed++;
        result.pending += job.specIds.length;
        continue;
      }
      if (dl.status === 'downloaded') result.downloaded++;
      else result.cached++;
      if (!result.dirs.includes(job.dir)) result.dirs.push(job.dir);

      const rel = `${job.dir}/${dl.file}`;
      for (const row of job.specIds) {
        if (row.data._imagenLocal === rel) continue; // already linked
        row.data._imagenLocal = rel;
        await db.spec.update({ where: { id: row.id }, data: { data: JSON.stringify(row.data) } });
        result.linked++;
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);

  for (let i = cursor; i < jobList.length; i++) {
    result.pending += jobList[i].specIds.length;
  }

  return result;
}

export type SpecImageDownloadResult =
  | { ok: true; status: 'downloaded' | 'cached'; path: string; url: string }
  | { ok: false; message: string };

/**
 * Download (or reuse) the image for ONE spec row — the per-row
 * "Descargar imagen" button. Same URL already downloaded → the existing
 * file is simply assigned to this row ("cached").
 */
export async function downloadSpecImageForSpec(specId: string): Promise<SpecImageDownloadResult> {
  await migrateSpecImageDirs();
  await ensureDirs();

  const spec = await db.spec.findUnique({ where: { id: specId } });
  if (!spec) return { ok: false, message: 'El registro de specs no existe' };

  const dir = dirForCategory(spec.category);
  if (!dir) return { ok: false, message: 'Esta categoría no usa imágenes' };

  let data: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(spec.data || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
  } catch {
    return { ok: false, message: 'El registro de specs no tiene datos válidos' };
  }

  const url = specImageUrlOf(data);
  if (!url) return { ok: false, message: 'La fila no tiene URL de imagen' };

  const dl = await ensureDownloaded(url, dir);
  if (dl.status === 'failed') {
    return { ok: false, message: 'No se pudo descargar la imagen desde la URL (se reintenta en la próxima sincronización)' };
  }

  const rel = `${dir}/${dl.file}`;
  if (data._imagenLocal !== rel) {
    data._imagenLocal = rel;
    await db.spec.update({ where: { id: spec.id }, data: { data: JSON.stringify(data) } });
  }
  return { ok: true, status: dl.status, path: rel, url };
}

/** Read a spec image file (validated path) for serving. */
export async function readSpecImage(
  relPath: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const safe = safeSpecImagePath(relPath);
  if (!safe) return null;
  try {
    const buffer = await readFile(safe.abs);
    const ext = extname(safe.file).toLowerCase();
    const types: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.avif': 'image/avif',
    };
    return { buffer, contentType: types[ext] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

/**
 * Validate a relative spec-image path (anti traversal):
 * must be "<badges-cpu|badges-gpu>/<file>" directly inside the folder.
 */
export function safeSpecImagePath(relPath: string): { dir: string; file: string; abs: string } | null {
  const clean = (relPath ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/');
  if (parts.length !== 2) return null;
  const [dir, file] = parts;
  if (dir !== SPEC_IMAGE_DIRS.cpu && dir !== SPEC_IMAGE_DIRS.gpu) return null;
  if (!file || file.includes('/') || file.startsWith('.')) return null;
  const abs = resolve(join(ROOT, dir, file));
  // Defense in depth: must stay inside the folder
  if (!abs.startsWith(resolve(join(ROOT, dir)) + sep)) return null;
  return { dir, file, abs };
}
