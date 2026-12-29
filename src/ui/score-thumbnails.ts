import { validCover } from '../songs/backing';
import { cachedPdf } from '../songs/drive';
import type { ScoreRef } from '../songs/scores';

// Only the cover syncs. Render specific search hits and linked pages from
// the local PDF, opening each book once per batch, one book at a time.
export function bindScoreThumbnails() {
  const images = new Map<string, string>();
  const pending = new Map<string, Map<number, HTMLElement[]>>();
  let session = new AbortController();
  let timer: number | undefined;
  let running = false;

  function reset() {
    session.abort();
    session = new AbortController();
    window.clearTimeout(timer);
    pending.clear();
    images.clear();
    running = false;
  }

  function paint(slot: HTMLElement, url: string) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = url;
    slot.replaceChildren(img);
  }

  async function render(owner: string, signal: AbortSignal) {
    running = true;
    for (const [id, pages] of pending) {
      pending.delete(id);
      if (![...pages.values()].some(nodes => nodes.some(n => n.isConnected))) continue;
      try {
        const file = await cachedPdf(owner, id);
        if (signal.aborted) return;
        if (!file) continue;
        const { openPdf, pageThumbnail } = await import('../songs/pdf-reader');
        const { pdf, close } = await openPdf(file, signal);
        try {
          for (const [page, nodes] of pages) {
            if (signal.aborted) return;
            if (!nodes.some(n => n.isConnected)) continue;
            const key = id + ':' + page;
            const url = images.get(key) ?? await pageThumbnail(pdf, page).catch(() => undefined);
            if (signal.aborted) return;
            if (!url) continue;
            if (images.size >= 96) images.delete(images.keys().next().value!);
            images.set(key, url);
            for (const node of nodes) if (node.isConnected) paint(node, url);
          }
        } finally { close(); }
      } catch {
        if (signal.aborted) return;
        // Keep the cover or file icon if a cached PDF cannot be opened.
      }
    }
    running = false;
  }

  function create(owner: string | null, cover?: string, ref?: ScoreRef) {
    const slot = document.createElement('span');
    slot.className = 'score-thumbnail';
    slot.setAttribute('aria-hidden', 'true');
    const cached = ref && images.get(ref.id + ':' + ref.page);
    if (cached) paint(slot, cached);
    else if (validCover(cover)) paint(slot, cover);
    if (owner && ref && !cached && (ref.page !== 1 || !slot.childElementCount)) {
      const pages = pending.get(ref.id) ?? new Map<number, HTMLElement[]>();
      const nodes = pages.get(ref.page) ?? [];
      nodes.push(slot);
      pages.set(ref.page, nodes);
      pending.set(ref.id, pages);
      if (!running) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void render(owner, session.signal), 100);
      }
    }
    return slot;
  }

  return { create, reset };
}
