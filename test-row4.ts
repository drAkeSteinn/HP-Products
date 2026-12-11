import { buildProductRow, PRODUCT_ROW_HEADERS } from './src/lib/product-row';
const cases = [
  { sku: 't1', procesador: 'Intel® Core™ Ultra 5 125U, hasta 4.3 GHz, 12 núcleos', memoria: '8 GB DDR4-3200 SDRAM', almacenamiento: '512 GB PCIe® NVMe™ M.2 SSD', pantalla: '15.6" FHD 250 nits 60Hz antirreflejo', ia: 'Sí', gamer: 'No' },
  { sku: 't2', procesador: 'AMD Ryzen™ 5 7530U (hasta 4.55 GHz, 6 núcleos)', memoria: '16 GB LPDDR5-SDRAM 5500', almacenamiento: '1 TB SSD', pantalla: '14" 1920×1200 WUXGA', ia: 'No', gamer: 'Sí' },
  { sku: 't4', procesador: 'Procesador AMD Ryzen 3 7320U Serie 7000, 4 núcleos, hasta 4.1 GHz', memoria: '8 GB LPDDR5-5500 SDRAM', almacenamiento: '256 GB SSD', pantalla: '15.6" HD', ia: 'No', gamer: 'No' },
  { sku: 't5', procesador: 'Intel® Celeron® N4020 (hasta 2.8 GHz)', memoria: '4 GB DDR4 SDRAM', almacenamiento: '64 GB eMMC', pantalla: '11.6" HD', ia: 'No', gamer: 'No' },
];
for (const c of cases) {
  const row = await buildProductRow(c as unknown as Record<string, string>);
  const pick = (h: string) => row[PRODUCT_ROW_HEADERS.indexOf(h)];
  console.log(`[${c.sku}] BRAND=${pick('CPU/BRAND')} | PROC=${pick('CPU/PROCESSOR')} | SERIE=${pick('CPU/SERIE')} | GEN=${pick('CPU/GENERACIÓN')} | CORES=${pick('CPU/CORES')} | RAMTYPE=${pick('RAM/TYPE')} | STTYPE=${pick('STORAGE/TYPE')} | STCAP=${pick('STORAGE/CAPACITY')}`);
}
