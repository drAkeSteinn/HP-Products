import { buildProductRow, PRODUCT_ROW_HEADERS } from './src/lib/product-row';
const cases = [
  { sku: 't1', procesador: 'Intel® Core™ Ultra 5 125U, hasta 4.3 GHz, 12 núcleos', memoria: '8 GB DDR4-3200 SDRAM', almacenamiento: '512 GB PCIe® NVMe™ M.2 SSD', pantalla: '15.6" FHD 250 nits 60Hz antirreflejo', ia: 'Sí', gamer: 'No' },
  { sku: 't2', procesador: 'AMD Ryzen™ 5 7530U (hasta 4.55 GHz, 6 núcleos)', memoria: '16 GB LPDDR5-SDRAM 5500', almacenamiento: '1 TB SSD', pantalla: '14" 1920×1200 WUXGA', ia: 'No', gamer: 'Sí' },
  { sku: 't3', procesador: 'Intel® Core™ i5-1334U, 13.ª generación, hasta 4.6 GHz con tecnología Intel® Turbo Boost, Deca Core (10 núcleos, 12 subprocesos), 12 MB de caché', memoria: '8 GB DDR4-3200 SDRAM (1 x 8 GB), hasta 16 GB expandible', almacenamiento: '512 GB PCIe® NVMe™ M.2 SSD', pantalla: '14" HD (1366 x 768), panel VA, 250 nits, 60 Hz, antirreflejo', ia: 'No', gamer: 'No' },
  { sku: 't4', procesador: 'Procesador AMD Ryzen 3 7320U Serie 7000, 4 núcleos, hasta 4.1 GHz', memoria: '8 GB LPDDR5-5500 SDRAM', almacenamiento: '256 GB SSD', pantalla: '15.6" HD', ia: 'No', gamer: 'No' },
];
for (const c of cases) {
  const row = await buildProductRow(c as unknown as Record<string, string>);
  const pick = (h: string) => row[PRODUCT_ROW_HEADERS.indexOf(h)];
  console.log(`[${c.sku}] SERIE=${pick('CPU/SERIE')} | PROC=${pick('CPU/PROCESSOR')} | BRAND=${pick('CPU/BRAND')} | GEN=${pick('CPU/GENERACIÓN')} | CORES=${pick('CPU/CORES')} | MAX=${pick('CPU/MAX-SPEED')} | RAMTYPE=${pick('RAM/TYPE')} | STTYPE=${pick('STORAGE/TYPE')} | IA=${pick('CPU/IA')} | GAMER=${pick('GAMER')} | SIZE=${pick('DISPLAY/SIZE')} | ROWID="${pick('🔒 Row ID')}"`);
}
