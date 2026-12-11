import { NextResponse } from 'next/server';
import { readdir, stat, copyFile } from 'fs/promises';
import { join } from 'path';
import { statSync } from 'fs';
import { db } from '@/lib/db';

const DATASHEETS_DIR = join(process.cwd(), 'datasheets');
const UPLOADS_DIR = join(process.cwd(), 'uploads');

/**
 * Re-scan the folders and register every PDF found:
 *  - /datasheets  → the app's canonical datasheets folder
 *  - /uploads     → PDFs placed here are imported (copied) into /datasheets
 * Also unregisters DB entries whose file no longer exists.
 */
export async function POST() {
  try {
    await import('fs/promises').then((fs) => fs.mkdir(DATASHEETS_DIR, { recursive: true }));

    const files = await readdir(DATASHEETS_DIR);
    const pdfFiles = files.filter((f) => f.toLowerCase().endsWith('.pdf'));

    // ── Import PDFs from /uploads (if the folder exists) ──
    let importedFromUploads = 0;
    let uploadsDirExists = false;
    try {
      const uploadFiles = await readdir(UPLOADS_DIR);
      uploadsDirExists = true;
      for (const f of uploadFiles) {
        if (!f.toLowerCase().endsWith('.pdf')) continue;
        const src = join(UPLOADS_DIR, f);
        const st = await stat(src);
        if (!st.isFile()) continue;

        // Safe name for the datasheets folder
        const baseName = f
          .replace(/\.pdf$/i, '')
          .replace(/[^\w\-. ()]+/g, '_')
          .slice(0, 110);
        const target = `${baseName}.pdf`;

        // Copy if not already present in datasheets
        const targetPath = join(DATASHEETS_DIR, target);
        let exists = true;
        try {
          await stat(targetPath);
        } catch {
          exists = false;
        }
        if (!exists) {
          await copyFile(src, targetPath);
        }
        importedFromUploads++;
      }
    } catch {
      // uploads folder doesn't exist — fine
    }

    const allFiles = await readdir(DATASHEETS_DIR);
    const allPdfs = allFiles.filter((f) => f.toLowerCase().endsWith('.pdf'));

    const existing = await db.datasheet.findMany();
    const existingNames = new Set(existing.map((d) => d.filename));
    const diskNames = new Set(allPdfs);

    let added = 0;
    let removed = 0;

    for (const file of allPdfs) {
      if (!existingNames.has(file)) {
        const fullPath = join(DATASHEETS_DIR, file);
        let size = 0;
        try {
          size = statSync(fullPath).size;
        } catch {
          continue;
        }
        await db.datasheet.create({
          data: {
            filename: file,
            originalName: file.replace(/_\w+\.pdf$/, '.pdf'),
            size,
          },
        });
        added++;
      }
    }

    for (const ds of existing) {
      if (!diskNames.has(ds.filename)) {
        // File was deleted manually; remove DB entry (keep product data)
        await db.datasheet.delete({ where: { id: ds.id } });
        removed++;
      }
    }

    const total = await db.datasheet.count();

    const parts = [`${added} nuevas`];
    if (importedFromUploads > 0) parts.push(`${importedFromUploads} importadas desde uploads/`);
    parts.push(`${removed} eliminadas`);
    parts.push(`${total} en total`);

    return NextResponse.json({
      success: true,
      added,
      removed,
      importedFromUploads,
      uploadsDirExists,
      folder: DATASHEETS_DIR,
      total,
      message: `Sincronizado: ${parts.join(', ')}`,
    });
  } catch (error) {
    console.error('Error resyncing datasheets:', error);
    const message = error instanceof Error ? error.message : 'Error al sincronizar la carpeta';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
