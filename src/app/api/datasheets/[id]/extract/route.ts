import { NextRequest, NextResponse } from 'next/server';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { db } from '@/lib/db';
import { loadConfig } from '@/lib/app-config';
import { chatCompletion, getProviderDef } from '@/lib/llm-providers';
import { chatWithZai } from '@/lib/zai-chat';
import { FIELD_DEFS, getDefaultProductData } from '@/lib/fields';

const DATASHEETS_DIR = join(process.cwd(), 'datasheets');

/**
 * Color simple — the global sheet stores plain color names ("Plata",
 * "Negro", "Blanca"). Map common datasheet color phrases (ES/EN, compound
 * finishes like "Natural Silver Aluminum") to ONE simple Spanish color.
 */
const SIMPLE_COLORS: [RegExp, string][] = [
  [/natural\s*silver|silver|plata|plata\s*natural/i, 'Plata'],
  [/gold|dorado/i, 'Dorado'],
  [/pink|rosa|rosado/i, 'Rosa'],
  [/black|negro|negra|midnight/i, 'Negro'],
  [/white|blanco|blanca|starlight/i, 'Blanco'],
  [/graphite|gris\s*oscuro|space\s*gray|space\s*grey/i, 'Gris oscuro'],
  [/silver|gray|grey|gris/i, 'Gris'],
  [/blue|azul/i, 'Azul'],
  [/teal|turquesa|verde\s*azulado|green|verde/i, 'Verde'],
  [/red|rojo|scarlet/i, 'Rojo'],
  [/purple|morado|violet|violeta/i, 'Morado'],
  [/yellow|amarillo/i, 'Amarillo'],
  [/orange|naranja/i, 'Naranja'],
  [/brown|marr[oó]n|caf[eé]/i, 'Café'],
  [/beige|crema|cream/i, 'Crema'],
  [/transparent|transl[uú]cido|clear/i, 'Transparente'],
];

function normalizeSimpleColor(raw: string): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  // Exact short value already simple ("Plata", "plata", "NEGRO") → canonical case
  for (const [re, name] of SIMPLE_COLORS) {
    if (re.test(s)) return name;
  }
  // Unknown color — keep it but trimmed and short (first words, no finishes)
  return s.split(/[,;/]/)[0].trim().slice(0, 30);
}

/**
 * Extract per-page text from a PDF buffer using unpdf (serverless-friendly,
 * no worker files required — works in Next.js/Turbopack).
 */
async function extractPdfPages(buffer: Buffer): Promise<string[]> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { text } = await extractText(pdf, { mergePages: false });
  return Array.isArray(text) ? text : [String(text)];
}

/**
 * Normalize text for quote/page verification: lowercase, strip accents,
 * unify dash/apostrophe variants and collapse whitespace.
 */
function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract structured product data from a datasheet PDF using the configured LLM.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const datasheet = await db.datasheet.findUnique({ where: { id } });

    if (!datasheet) {
      return NextResponse.json({ success: false, error: 'Ficha técnica no encontrada' }, { status: 404 });
    }

    const config = await loadConfig();
    if (config.llmProvider !== 'zai' && !config.llmModel) {
      return NextResponse.json(
        { success: false, error: 'No hay modelo LLM configurado. Ve a Configuración.' },
        { status: 400 }
      );
    }

    const providerDef = getProviderDef(config.llmProvider);
    const baseUrl = config.llmBaseUrl?.trim() || providerDef?.baseUrl || '';

    // Read PDF and extract text per page (used for verification below)
    const buffer = await readFile(join(DATASHEETS_DIR, datasheet.filename));
    const pageTexts = await extractPdfPages(buffer);
    const pdfText = pageTexts.join('\n');

    if (!pdfText.trim()) {
      return NextResponse.json(
        { success: false, error: 'No se pudo extraer texto del PDF (posible PDF escaneado sin capa de texto)' },
        { status: 400 }
      );
    }

    // Trim excessive text — keep the most relevant ~60k chars
    const trimmedText = pdfText.length > 60000 ? pdfText.slice(0, 60000) : pdfText;

    // Build field list for the prompt. For the 5 standardizable fields we only
    // ask for the KEY identifier — brand/model/cores/type/etc. are resolved
    // from the global specs DB by the app, which lightens the LLM search.
    // Fields flagged extractable:false (the STEP-1 catalog fields — marca,
    // familia, categoría, temporada, gamer — plus batería) are NOT asked to
    // the LLM: they are chosen by the user from the global BD dropdowns.
    const keyOverrides: Record<string, string> = {
      procesador:
        'SOLO la serie del procesador (la numeración, ej: "1340P", "7430U", "N4020"). NO extraigas marca, modelo, núcleos, velocidad ni generación: esos campos se llenan en automático desde la BD global usando la serie.',
      memoria:
        'Capacidad + tipo + frecuencia de RAM (ej: "16 GB DDR4 3200 MHz", "8 GB LPDDR5 4800"). Con la frecuencia la app valida el tipo y las capacidades válidas desde su BD global. Si un dato no aparece, omítelo.',
      graficos:
        'SOLO la serie del gráfico y su capacidad/VRAM (ej: "RTX 3050 4 GB", "Iris Xe Graphics", "Radeon 610M"). NO extraigas marca ni familia ni tipo (dedicado/integrado): se llenan en automático desde la BD global.',
      almacenamiento:
        'Tipo + capacidad de almacenamiento (ej: "512 GB SSD", "1 TB HDD", "128 GB eMMC").',
      pantalla:
        'Componentes de la pantalla separados por comas: tipo de pantalla, tamaño en pulgadas, resolución, tasa de refresco en Hz y brillo en nits (ej: "IPS antirreflejo, 15.6 pulgadas, 1920x1080 FHD, 60Hz, 250 nits"). Si un componente no aparece, omítelo.',
      color:
        'SOLO el color simple del equipo (ej: "plata", "dorado", "rosa", "negro", "gris", "azul", "blanco"). NO extraigas acabados, materiales ni descripciones largas (ej. NO "natural silver aluminum").',
    };

    const fieldLines = FIELD_DEFS.filter((f) => f.extractable !== false)
      .map(
        (f) =>
          `- "${f.id}": ${f.label}${keyOverrides[f.id] ? ` — ${keyOverrides[f.id]}` : f.hint ? ` (${f.hint})` : ''}`
      )
      .join('\n');

    const systemPrompt = `Eres un asistente experto en leer fichas técnicas (datasheets) de productos HP y extraer especificaciones técnicas de forma precisa.

Recibirás el texto completo de una ficha técnica y deberás devolver ÚNICAMENTE un objeto JSON válido.

Campos clave (prioridad de búsqueda):
- "sku" = Modelo del equipo, "parte" = Número de parte.
- "procesador" = SOLO la serie del procesador; los demás datos del procesador (marca, modelo, núcleos, velocidad, IA) se llenan en automático desde la base de datos global de specs.
- "memoria" = capacidad + tipo + frecuencia de RAM; el tipo se valida en automático con la frecuencia.
- "graficos" = SOLO serie del gráfico + VRAM; marca, familia y tipo se llenan en automático desde la BD global.
- "pantalla" = tipo de pantalla, pulgadas, resolución, tasa de refresco y brillo (nits).
- "almacenamiento" = tipo + capacidad.

NOTA: marca, familia, categoría, temporada y gamer NO se extraen — el usuario los define manualmente desde los catálogos de la BD global.

Reglas:
1. Devuelve SOLO el JSON, sin explicaciones ni markdown.
2. Si un dato no aparece en el documento, devuelve { "value": "" }.
3. Copia los valores tal cual aparecen en el documento, sin inventar datos.
4. Combina fragmentos de la misma especificación en un valor legible.
5. Para cada campo incluye también:
   - "page": número de página del PDF donde encontraste el valor (entero, si lo puedes determinar; si no, 0).
   - "quote": fragmento EXACTO del texto del documento del cual extrajiste el valor (máximo 120 caracteres, debe ser texto CONTIGUO tal cual aparece, preferentemente dentro de una misma línea o celda de tabla; no inventes ni parafrasees). Si no puedes citarlo, cadena vacía.

Formato de salida:
{
  "campos": {
    "<fieldId>": { "value": "valor encontrado", "page": 2, "quote": "texto exacto" },
    ...
  }
}`;

    const userPrompt = `Extrae los siguientes campos de esta ficha técnica de HP:

${fieldLines}

Texto de la ficha técnica:
"""
${trimmedText}
"""

Devuelve el JSON con todos los campos solicitados.`;

    // Route to the appropriate provider client
    const content =
      config.llmProvider === 'zai'
        ? await chatWithZai([
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ])
        : await chatCompletion(
            {
              provider: config.llmProvider as never,
              baseUrl,
              apiKey: config.llmApiKey,
              model: config.llmModel || 'gpt-4o-mini',
            },
            [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            { temperature: 0.1, jsonMode: true, maxTokens: 4096 }
          );

    // Parse the JSON response (strip markdown fences if present)
    let jsonText = content.trim();
    const fenceMatch = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenceMatch) jsonText = fenceMatch[1].trim();

    const parsed = JSON.parse(jsonText) as Record<string, unknown>;

    // The model may return { campos: {...} } or a flat { fieldId: ... }
    const source =
      parsed && typeof parsed === 'object' &&
      parsed['campos'] && typeof parsed['campos'] === 'object'
        ? (parsed['campos'] as Record<string, unknown>)
        : parsed;

    // Normalize into our field structure + capture page/quote metadata
    const data: Record<string, string> = getDefaultProductData();
    const meta: Record<string, { page: number; quote: string }> = {};
    for (const field of FIELD_DEFS) {
      if (field.extractable === false) {
        data[field.id] = ''; // manual datum (batería) — never extracted
        continue;
      }
      const raw = source[field.id];
      let value: string;
      if (raw != null && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        value = obj.value == null ? '' : String(obj.value);
        const page = Number(obj.page) || 0;
        const quote = String(obj.quote ?? '').trim();
        if (value.trim() && (page > 0 || quote)) {
          meta[field.id] = { page, quote };
        }
      } else {
        value = raw == null ? '' : String(raw);
      }
      // Sí/No fields (ia, gamer): normalize any boolean-ish answer
      if (field.options === 'yesno') {
        const v = value.trim().toLowerCase();
        if (/^(si|sí|true|verdadero|yes)$/.test(v)) value = 'Sí';
        else if (/^(no|false|falso)$/.test(v)) value = 'No';
        else value = value.trim() ? 'No' : '';
      }
      data[field.id] = value;
    }

    // Color simple ("Natural Silver Aluminum" → "Plata")
    data.color = normalizeSimpleColor(data.color);

    // Try to infer sku / nombre from parsed values or filename
    if (!data.sku && typeof source.sku === 'string') data.sku = source.sku;
    if (!data.nombre && typeof source.nombre === 'string') data.nombre = source.nombre;

    // Verify quotes/pages against the REAL PDF text and repair mismatches.
    // The LLM often reports approximate pages or paraphrased quotes; locating
    // each value server-side makes the PDF highlights reliable.
    const pageNorm = pageTexts.map(normalizeForMatch);
    for (const field of FIELD_DEFS) {
      const value = (data[field.id] || '').trim();
      if (!value) continue;
      const reported = meta[field.id];
      const quote = (reported?.quote || '').trim();
      const isYesNo = field.options === 'yesno';

      // Candidate probes (most specific first): quote → value → value parts
      const probes: string[] = [];
      const addProbe = (s: string) => {
        const n = normalizeForMatch(s);
        if (n.length >= 3 && !probes.includes(n)) probes.push(n);
      };
      if (!isYesNo) {
        if (quote) addProbe(quote);
        addProbe(value);
        for (const part of value.split(/[,;·|]+/)) addProbe(part);
      } else if (quote) {
        addProbe(quote);
      }

      let page = 0;
      for (const probe of probes) {
        const idx = pageNorm.findIndex((pt) => pt.includes(probe));
        if (idx >= 0) {
          page = idx + 1;
          break;
        }
      }

      if (page) {
        const pageText = pageNorm[page - 1];
        const quoteOk =
          !!quote &&
          normalizeForMatch(quote).length >= 3 &&
          pageText.includes(normalizeForMatch(quote));
        const valueOk =
          !isYesNo &&
          normalizeForMatch(value).length >= 3 &&
          pageText.includes(normalizeForMatch(value));
        // Prefer the verified quote; fall back to the raw value (a real
        // document substring) so the client can highlight it.
        meta[field.id] = { page, quote: quoteOk ? quote : valueOk ? value : quote };
      } else if (reported) {
        // Keep what the LLM reported; the client matcher will still run a
        // flexible search and can mark the field as "no ubicado".
        meta[field.id] = { page: reported.page, quote };
      }
    }

    return NextResponse.json({
      success: true,
      data,
      meta,
      provider: config.llmProvider,
      model: config.llmModel || 'glm-4.6',
      textLength: trimmedText.length,
    });
  } catch (error) {
    console.error('Error extracting datasheet data:', error);
    const message = error instanceof Error ? error.message : 'Error al extraer los datos';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
