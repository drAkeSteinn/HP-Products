'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { Loader2, ZoomIn, ZoomOut, MoveHorizontal, FileWarning } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/** Fixed zoom steps (1 = fit to panel width). */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
const ZOOM_STEPS = [0.5, 0.75, 0.9, 1, 1.25, 1.5, 2, 2.5, 3];
/** Hard cap for the rendered page width so the viewer can never blow out its container. */
const TARGET_WIDTH_CAP = 1600;

export interface PdfHighlight {
  fieldId: string;
  label: string;
  text: string;
  /** Raw form value (fallback candidate when the quote doesn't match). */
  value?: string;
  color: string;
  page?: number; // 1-based; 0/undefined = search on every page
}

interface HighlightResolution {
  page: number;
  found: boolean;
  attempted: boolean;
}

interface RectMeta {
  left: number;
  top: number;
  width: number;
  height: number;
  color: string;
  label: string;
  fieldId: string;
}

interface TextItemLite {
  str: string;
  x: number; // PDF-space start X
  y: number; // PDF-space baseline Y
  w: number; // PDF-space width
  h: number; // PDF-space height (font size)
}

interface LineSeg {
  start: number;
  len: number;
  item: TextItemLite;
}

interface LineGroup {
  y: number;
  text: string;
  segs: LineSeg[];
}

/**
 * Flexible single-character pattern: tolerates accent/dash/quote variants and
 * decimal comma/point so LLM quotes match the real PDF text layer.
 */
function flexChar(ch: string): string {
  const lower = ch.toLowerCase();
  if (/\s/.test(ch)) return '\\s+';
  if ('-–—‑_'.includes(ch)) return '[-–—‑_]';
  if ("''’‘".includes(ch)) return "['’‘]";
  if ('"“”'.includes(ch)) return '["“”]';
  if (ch === '×') return '[x×]';
  switch (lower) {
    case 'a': return '[aáàâä]';
    case 'e': return '[eéèêë]';
    case 'i': return '[iíìîï]';
    case 'o': return '[oóòôö]';
    case 'u': return '[uúùûü]';
    case 'n': return '[nñ]';
    case 'c': return '[cç]';
    case '.': return '[.,]';
    default: break;
  }
  return /[.*+?^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

/** Build a case-insensitive, character-flexible regex from a needle. */
function buildRegex(needle: string, loose: boolean): RegExp | null {
  const trimmed = needle.trim();
  if (!trimmed) return null;
  const parts: string[] = [];
  for (const ch of trimmed) parts.push(flexChar(ch));
  // Loose mode tolerates arbitrary (even missing) spaces between characters,
  // e.g. "1920x1080" ↔ "1920 x 1080".
  const body = parts.join(loose ? '\\s*' : '');
  try {
    return new RegExp(body, 'gi');
  } catch {
    return null;
  }
}

/** Candidate texts for a highlight: quote → value → comma-separated parts. */
function candidateTexts(h: PdfHighlight): string[] {
  const out: string[] = [];
  const push = (s?: string | null) => {
    const t = (s ?? '').trim();
    if (t.length < 2) return;
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  push(h.text);
  push(h.value);
  for (const base of [h.text, h.value]) {
    if (!base) continue;
    for (const part of base.split(/[,;·|]+/)) push(part);
  }
  return out.slice(0, 8);
}

interface MatchSeg {
  line: LineGroup;
  start: number;
  end: number;
}

interface TextMatch {
  segs: MatchSeg[];
}

/** Match a candidate against the page lines (strict first, loose fallback).
 *  Falls back to matching across two consecutive visual lines. */
function matchLines(lines: LineGroup[], candidate: string, loose: boolean): TextMatch[] {
  const re = buildRegex(candidate, loose);
  if (!re) return [];
  const out: TextMatch[] = [];
  for (const line of lines) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line.text)) !== null) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      out.push({ segs: [{ line, start: m.index, end: m.index + m[0].length }] });
    }
  }
  if (out.length) return out;
  // Fallback: the quote spans two consecutive visual lines
  for (let i = 0; i + 1 < lines.length; i++) {
    const a = lines[i];
    const b = lines[i + 1];
    const joined = `${a.text} ${b.text}`;
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(joined)) !== null) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      const s = m.index;
      const e = m.index + m[0].length;
      const cut = a.text.length + 1;
      const segs: MatchSeg[] = [];
      if (s < cut - 1) segs.push({ line: a, start: s, end: Math.min(e, a.text.length) });
      if (e > cut) segs.push({ line: b, start: Math.max(s - cut, 0), end: e - cut });
      if (segs.length && segs.every((sg) => sg.end > sg.start)) {
        out.push({ segs });
        break;
      }
    }
  }
  return out;
}

/** Find matches for the first candidate/strategy that hits. */
function findMatches(lines: LineGroup[], candidates: string[]): TextMatch[] {
  for (const loose of [false, true]) {
    for (const c of candidates) {
      const ms = matchLines(lines, c, loose);
      if (ms.length) return ms;
    }
  }
  return [];
}

/** Group text items into visual lines (PDF space, top→bottom). */
function groupLines(items: TextItemLite[]): LineGroup[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const buckets: { y: number; items: TextItemLite[] }[] = [];
  const TOL = 2.5;
  for (const it of sorted) {
    const bucket = buckets.find((B) => Math.abs(B.y - it.y) <= TOL);
    if (bucket) bucket.items.push(it);
    else buckets.push({ y: it.y, items: [it] });
  }

  const lines: LineGroup[] = [];
  for (const bucket of buckets) {
    bucket.items.sort((a, b) => a.x - b.x);
    const textParts: string[] = [];
    const segs: LineSeg[] = [];
    let prev: TextItemLite | null = null;
    for (const it of bucket.items) {
      if (prev) {
        const gap = it.x - (prev.x + prev.w);
        if (gap > Math.max(prev.h, it.h) * 0.18) textParts.push(' ');
      }
      const start = textParts.join('').length;
      textParts.push(it.str);
      segs.push({ start, len: it.str.length, item: it });
      prev = it;
    }
    lines.push({ y: bucket.y, text: textParts.join(''), segs });
  }
  return lines;
}

/** Locate the item + offset for a char index inside a line. */
function locate(line: LineGroup, charIndex: number): { item: TextItemLite; offset: number } | null {
  let best: { item: TextItemLite; offset: number } | null = null;
  for (const seg of line.segs) {
    if (charIndex >= seg.start && charIndex < seg.start + seg.len) {
      return { item: seg.item, offset: charIndex - seg.start };
    }
    if (seg.start + seg.len <= charIndex) {
      best = { item: seg.item, offset: charIndex - seg.start };
    }
  }
  return best;
}

/** Compute the display rect (viewport px) for a char range within a line. */
function rectForRange(
  line: LineGroup,
  start: number,
  end: number,
  viewport: { convertToViewportPoint: (x: number, y: number) => number[] }
): { left: number; top: number; width: number; height: number } | null {
  const s = locate(line, start);
  const e = locate(line, Math.max(start, end - 1));
  if (!s || !e) return null;

  const frac = (it: TextItemLite, offset: number) =>
    it.str.length ? offset / it.str.length : 0;
  const x1 = s.item.x + frac(s.item, s.offset) * s.item.w;
  const x2 = e.item.x + frac(e.item, Math.min(e.offset + 1, e.item.str.length)) * e.item.w;

  const h = Math.max(s.item.h, e.item.h) || 10;
  const yTop = Math.max(s.item.y, e.item.y) + h * 0.85;
  const yBot = Math.min(s.item.y, e.item.y) - h * 0.3;

  const [vx1, vy1] = viewport.convertToViewportPoint(x1, yTop);
  const [vx2, vy2] = viewport.convertToViewportPoint(x2, yBot);
  return {
    left: Math.min(vx1, vx2),
    top: Math.min(vy1, vy2),
    width: Math.abs(vx2 - vx1),
    height: Math.abs(vy2 - vy1),
  };
}

interface PageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  targetWidth: number;
  zoom: number;
  highlights: PdfHighlight[];
}

function PageCanvas({ pdf, pageNumber, targetWidth, zoom, highlights }: PageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [items, setItems] = useState<TextItemLite[]>([]);
  const [viewport, setViewport] = useState<{
    convertToViewportPoint: (x: number, y: number) => number[];
  } | null>(null);

  // Load + render the page
  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      try {
        const page: PDFPageProxy = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = Math.max(0.3, (targetWidth / base.width) * zoom);
        const pageViewport = page.getViewport({ scale });
        setViewport(pageViewport as unknown as {
          convertToViewportPoint: (x: number, y: number) => number[];
        });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(pageViewport.width * dpr);
        canvas.height = Math.floor(pageViewport.height * dpr);
        canvas.style.width = `${Math.floor(pageViewport.width)}px`;
        canvas.style.height = `${Math.floor(pageViewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const task = page.render({
          canvasContext: ctx,
          viewport: pageViewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTask = task as unknown as { cancel: () => void; promise: Promise<void> };
        await task.promise;
        if (cancelled) return;

        // Text content in PDF user space (for highlight matching)
        const tc = await page.getTextContent();
        if (cancelled) return;
        const parsed: TextItemLite[] = [];
        for (const raw of tc.items) {
          if (!('str' in raw) || !raw.str) continue;
          const t = raw.transform || [1, 0, 0, 1, 0, 0];
          parsed.push({
            str: raw.str,
            x: t[4],
            y: t[5],
            w: raw.width || 0,
            h: raw.height || Math.abs(t[3]) || 10,
          });
        }
        setItems(parsed);
        setDims({ w: pageViewport.width, h: pageViewport.height });
        setStatus('ready');
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) {
          setStatus('error');
        }
      }
    })();
    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdf, pageNumber, targetWidth, zoom]);

  // Highlight rectangles derived (not an effect): recomputed when the page
  // text, dimensions or highlights change.
  const rects = useMemo<RectMeta[]>(() => {
    if (status !== 'ready' || !dims || !viewport) return [];
    const out: RectMeta[] = [];
    const lines = groupLines(items);
    for (const hl of highlights) {
      for (const match of findMatches(lines, candidateTexts(hl))) {
        for (const seg of match.segs) {
          const r = rectForRange(seg.line, seg.start, seg.end, viewport);
          if (r) {
            out.push({ ...r, color: hl.color, label: hl.label, fieldId: hl.fieldId });
          }
        }
      }
    }
    return out;
  }, [status, dims, items, viewport, highlights]);

  return (
    <div className="flex flex-col items-center">
      <div className="relative shadow-md border bg-white" style={{ width: dims?.w || targetWidth }}>
        {status === 'loading' && (
          <div
            className="flex items-center justify-center text-muted-foreground bg-muted/30"
            style={{ width: dims?.w || targetWidth, height: dims?.h || 700 }}
          >
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        )}
        {status === 'error' && (
          <div
            className="flex flex-col items-center justify-center gap-2 text-muted-foreground bg-muted/30"
            style={{ width: targetWidth, height: 400 }}
          >
            <FileWarning className="h-6 w-6" />
            <span className="text-xs">No se pudo renderizar la página {pageNumber}</span>
          </div>
        )}
        <canvas ref={canvasRef} className={cn('block', status !== 'ready' && 'hidden')} />
        {status === 'ready' && dims && (
          <div className="absolute inset-0 pointer-events-none">
            {rects.map((r, i) => (
              <div
                key={`${r.fieldId}-${i}`}
                title={`${r.label}: ${r.fieldId}`}
                className="absolute rounded-[2px] border"
                style={{
                  left: `${r.left}px`,
                  top: `${r.top}px`,
                  width: `${r.width}px`,
                  height: `${r.height}px`,
                  backgroundColor: r.color,
                  opacity: 0.32,
                  borderColor: r.color,
                  borderWidth: 1,
                }}
              />
            ))}
          </div>
        )}
      </div>
      <span className="text-xs text-muted-foreground py-1.5">
        Página {pageNumber}
      </span>
    </div>
  );
}

interface PdfViewerProps {
  src: string;
  highlights?: PdfHighlight[];
  className?: string;
  /** Fill the parent flex column (static left panel) instead of the fixed clamp height. */
  fill?: boolean;
}

export function PdfViewer({ src, highlights = [], className, fill = false }: PdfViewerProps) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(1);
  const containerRef = useRef<HTMLDivElement>(null);
  const [targetWidth, setTargetWidth] = useState(680);

  // Resolution: the page where each highlight text actually appears
  const [resolutions, setResolutions] = useState<Record<string, HighlightResolution>>({});
  const pageLinesRef = useRef<LineGroup[][] | null>(null);
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;

  const zoomIn = () =>
    setZoom((z) => ZOOM_STEPS.find((s) => s > z + 0.01) ?? ZOOM_MAX);
  const zoomOut = () =>
    setZoom((z) => [...ZOOM_STEPS].reverse().find((s) => s < z - 0.01) ?? ZOOM_MIN);

  // Load the document
  useEffect(() => {
    let cancelled = false;
    let doc: PDFDocumentProxy | null = null;
    setLoading(true);
    setError('');
    setPdf(null);
    setNumPages(0);
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        doc = await pdfjs.getDocument({ url: src }).promise;
        if (cancelled) {
          doc.destroy();
          return;
        }
        setPdf(doc);
        setNumPages(doc.numPages);
      } catch (err) {
        if (!cancelled) {
          console.error('Error loading PDF:', err);
          setError('No se pudo cargar el PDF. Intenta de nuevo o sube el archivo otra vez.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      if (doc) doc.destroy();
    };
  }, [src]);

  // Track the PANEL width (content-independent, never the scroll content) to fit
  // the page width. Clamped so the viewer can never grow unbounded (zoom
  // feedback loop protection: the panel width must not depend on the rendered
  // canvas size, which is why min-w-0 is applied here and on the grid columns).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const next = Math.max(
          280,
          Math.min(TARGET_WIDTH_CAP, Math.floor(entry.contentRect.width) - 24)
        );
        setTargetWidth((prev) => (Math.abs(prev - next) < 2 ? prev : next));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Filter highlights per page. Resolved pages are authoritative; while the
  // resolver is still running fall back to the reported page hint.
  const pageHighlights = (pageNo: number): PdfHighlight[] =>
    highlights.filter((h) => {
      if (!h.text?.trim()) return false;
      const res = resolutions[h.fieldId];
      if (res) return res.found && res.page === pageNo;
      return !h.page || h.page === pageNo;
    });

  const hasHighlights = highlights.some((h) => h.text?.trim());
  const legendItems = highlights.filter((h) => h.text?.trim());
  const legendFound = legendItems.filter((h) => resolutions[h.fieldId]?.found).length;

  // Resolve each highlight to the page where its text actually appears.
  // Keyed by a content hash so form re-renders don't re-trigger the scan.
  const hlKey = useMemo(
    () => highlights.map((h) => `${h.fieldId}|${h.page ?? 0}|${h.text}|${h.value ?? ''}`).join('§'),
    [highlights]
  );
  useEffect(() => {
    const current = highlightsRef.current;
    setResolutions({});
    pageLinesRef.current = null;
    if (!pdf) return;
    let cancelled = false;
    (async () => {
      try {
        const all: LineGroup[][] = [];
        const pageCount = Math.min(pdf.numPages, 50);
        for (let p = 1; p <= pageCount; p++) {
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          const parsed: TextItemLite[] = [];
          for (const raw of tc.items) {
            if (!('str' in raw) || !raw.str) continue;
            const t = raw.transform || [1, 0, 0, 1, 0, 0];
            parsed.push({
              str: raw.str,
              x: t[4],
              y: t[5],
              w: raw.width || 0,
              h: raw.height || Math.abs(t[3]) || 10,
            });
          }
          all.push(groupLines(parsed));
          if (cancelled) return;
        }
        pageLinesRef.current = all;

        const next: Record<string, HighlightResolution> = {};
        for (const hl of current) {
          if (!hl.text?.trim()) continue;
          const candidates = candidateTexts(hl);
          if (!candidates.length) {
            next[hl.fieldId] = { page: 0, found: false, attempted: false };
            continue;
          }
          let page = 0;
          if (hl.page && hl.page <= all.length && findMatches(all[hl.page - 1], candidates).length) {
            page = hl.page;
          } else {
            for (let p = 1; p <= all.length; p++) {
              if (findMatches(all[p - 1], candidates).length) {
                page = p;
                break;
              }
            }
          }
          next[hl.fieldId] = { page, found: page > 0, attempted: true };
        }
        if (!cancelled) setResolutions(next);
      } catch {
        if (!cancelled) setResolutions({});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdf, hlKey]);

  return (
    <div ref={containerRef} className={cn('flex flex-col w-full min-w-0', className)}>
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b bg-muted/40 shrink-0">
        <span className="text-sm text-muted-foreground truncate">
          {loading ? 'Cargando PDF...' : error ? 'Error' : `${numPages} página${numPages === 1 ? '' : 's'}`}
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <button
                  onClick={zoomOut}
                  className="h-8 w-8 grid place-items-center rounded hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="Reducir zoom"
                  disabled={loading || !!error || zoom <= ZOOM_MIN}
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
              </span>
            </TooltipTrigger>
            <TooltipContent className="text-xs">Alejar</TooltipContent>
          </Tooltip>
          <span
            className="text-xs text-muted-foreground w-11 text-center tabular-nums"
            title="100% = ajustado al ancho del panel"
          >
            {Math.round(zoom * 100)}%
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <button
                  onClick={zoomIn}
                  className="h-8 w-8 grid place-items-center rounded hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="Aumentar zoom"
                  disabled={loading || !!error || zoom >= ZOOM_MAX}
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
              </span>
            </TooltipTrigger>
            <TooltipContent className="text-xs">Acercar</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <button
                  onClick={() => setZoom(1)}
                  className="h-8 w-8 grid place-items-center rounded hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:pointer-events-none"
                  aria-label="Ajustar al ancho del panel"
                  disabled={loading || !!error || zoom === 1}
                >
                  <MoveHorizontal className="h-4 w-4" />
                </button>
              </span>
            </TooltipTrigger>
            <TooltipContent className="text-xs">Ajustar (100%)</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Content — scrolls in BOTH axes inside the panel; zoomed pages never
          push the layout wider than this box. In fill mode the panel adapts
          to the remaining height of its flex column. */}
      <div
        className={cn(
          'w-full overflow-auto custom-scrollbar bg-muted/20 relative',
          fill ? 'flex-1 min-h-[320px]' : 'h-[clamp(340px,calc(100vh-240px),560px)]'
        )}
      >
        {error ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-muted-foreground px-6">
            <FileWarning className="h-10 w-10 opacity-40" />
            <p className="text-sm text-center">{error}</p>
          </div>
        ) : loading ? (
          <div className="h-full flex items-center justify-center text-muted-foreground gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="text-sm">Cargando PDF...</span>
          </div>
        ) : pdf ? (
          <div className="flex flex-col items-center py-3 px-3 gap-2 min-w-max">
            {Array.from({ length: numPages }, (_, i) => (
              <PageCanvas
                key={i}
                pdf={pdf}
                pageNumber={i + 1}
                targetWidth={targetWidth}
                zoom={zoom}
                highlights={pageHighlights(i + 1)}
              />
            ))}
          </div>
        ) : null}
      </div>

      {/* Highlight legend — which extracted data was located in the PDF */}
      {hasHighlights && !loading && !error && (
        <div className="px-3 py-2 border-t bg-muted/30 shrink-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Datos usados para el llenado
            </span>
            {legendItems.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {legendFound}/{legendItems.length} ubicados en el PDF
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {legendItems.map((h) => {
              const res = resolutions[h.fieldId];
              const located = res?.found;
              return (
                <span
                  key={h.fieldId}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
                    located
                      ? 'text-foreground/80'
                      : 'opacity-60 border-dashed text-muted-foreground'
                  )}
                  title={
                    located
                      ? `Cita: "${h.text}"`
                      : res?.attempted
                        ? `No se encontró "${h.text}" en el PDF; el valor se extrajo igualmente`
                        : 'Sin cita de texto para ubicar en el PDF'
                  }
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: h.color }}
                  />
                  {h.label}
                  {res?.found ? ` · p.${res.page}` : res ? (res.attempted ? ' · no ubicado' : ' · sin cita') : ''}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
