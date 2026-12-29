import { pageSummary } from './score-index';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { maxPages, pageLimit } from './scores';
import { validCover } from './backing';

const browser = typeof window !== 'undefined';
if (browser) GlobalWorkerOptions.workerSrc = workerUrl;

export async function openPdf(file: Blob, signal: AbortSignal) {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const root = !browser ? 'node_modules/pdfjs-dist/' : new URL(import.meta.env.DEV ? '/node_modules/pdfjs-dist/' :
    import.meta.env.BASE_URL + 'pdfjs/', location.origin).href;
  const task = getDocument({ data,
    wasmUrl: root + 'wasm/', standardFontDataUrl: root + 'standard_fonts/', cMapUrl: root + 'cmaps/',
  });
  const close = () => {
    signal.removeEventListener('abort', close);
    void task.destroy().catch(() => {});
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    const pdf = await task.promise;
    signal.throwIfAborted();
    return { pdf, close };
  } catch (error) {
    close();
    throw error;
  }
}

// A small JPEG fits the same 12 KiB metadata budget as backing artwork.
export async function pageThumbnail(pdf: PDFDocumentProxy, number: number) {
  const page = await pdf.getPage(number);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 176 / Math.max(base.width, base.height) });
    const factory = pdf.canvasFactory as { create(w: number, h: number): { canvas: HTMLCanvasElement } };
    const { canvas } = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvas, viewport }).promise;
      for (const quality of [0.8, 0.55, 0.3]) {
        const url = canvas.toDataURL('image/jpeg', quality);
        if (validCover(url)) return url;
      }
    } finally { canvas.width = canvas.height = 0; }
  } finally { page.cleanup(); }
}

function clean(s: string) {
  return s.replace(/[\u0000-\u001f\s]+/g, ' ').trim();
}

async function bookmarks(pdf: PDFDocumentProxy, index: string[], limit: number, signal: AbortSignal) {
  const nodes = [...(await pdf.getOutline().catch(() => null) ?? [])].reverse();
  while (nodes.length) {
    signal.throwIfAborted();
    const node = nodes.pop()!;
    nodes.push(...node.items.slice().reverse());
    if (!node.dest) continue;
    try {
      const dest = typeof node.dest === 'string' ? await pdf.getDestination(node.dest) : node.dest;
      const ref = dest?.[0];
      if (ref == null) continue;
      const i = typeof ref === 'number' ? ref : await pdf.getPageIndex(ref);
      if (i >= 0 && i < index.length) index[i] = clean(index[i] + ' ' + node.title).slice(0, limit);
    } catch { /* A broken bookmark shouldn't hide the rest of the book. */ }
  }
}

export async function indexPdf(file: Blob, signal: AbortSignal, progress: (page: number, pages: number) => void,
  skip?: (pages: number) => boolean) {
  const { pdf, close } = await openPdf(file, signal);
  try {
    const pages = pdf.numPages;
    if (pages > maxPages) throw new RangeError('PDF exceeds ' + maxPages + ' pages.');
    if (skip?.(pages)) return null;
    const limit = pageLimit(pages);
    const index = Array<string>(pages).fill('');
    await bookmarks(pdf, index, limit, signal);
    for (let i = 0; i < pages; i++) {
      signal.throwIfAborted();
      progress(i + 1, pages);
      const page = await pdf.getPage(i + 1).catch(() => null);
      if (!page) continue;
      try {
        const { items } = await page.getTextContent();
        index[i] = pageSummary(items, index[i], limit);
      } catch { /* Scans and pages with missing fonts still work by number. */ }
      finally { page.cleanup(); }
    }
    signal.throwIfAborted();
    // A broken cover must not block importing an otherwise readable book.
    const cover = await pageThumbnail(pdf, 1).catch(() => undefined);
    signal.throwIfAborted();
    return { pages, index, ...(cover ? { cover } : {}) };
  } finally { close(); }
}
