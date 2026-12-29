import { bindScorePractice, type ScorePractice } from './score-practice';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { AudioError, cachedPdf, downloadPdf } from '../songs/drive';
import type { SongCloud } from '../songs/model';
import type { ScoreRef } from '../songs/scores';

export function lastPage(uid: string, id: string) {
  try {
    const page = Number(localStorage.getItem('metronome.score:' + uid + ':' + id));
    if (Number.isSafeInteger(page) && page > 0) return page;
  } catch { /* Optional local reading position. */ }
  return 1;
}

export function bindScoreViewer(onResumeChange: () => void, onDownload: (id: string) => void) {
  const practice = bindScorePractice();
  const button = (id: string) => document.querySelector<HTMLButtonElement>('#score-' + id)!;
  const dialog = document.querySelector<HTMLDialogElement>('#score-viewer')!;
  const paper = document.getElementById('score-paper')!;
  const message = document.getElementById('score-message')!;
  const field = document.querySelector<HTMLInputElement>('#score-page')!;
  const count = document.getElementById('score-count')!;
  const prev = button('prev'), next = button('next'), fit = button('fit'), use = button('use');
  const useRight = button('use-right');
  const fetchButton = button('fetch');
  let session: AbortController | undefined;
  let pdf: PDFDocumentProxy | undefined;
  const renders = new Set<RenderTask>();
  let step = 1;
  let revision = 0;
  let number = 1;
  let wide = false;
  let remember: ((n: number) => void) | undefined;

  function cancelRenders() {
    revision++;
    for (const task of renders) task.cancel();
    renders.clear();
  }

  function clear() {
    practice.close();
    tap = undefined;
    cancelRenders();
    session?.abort();
    session = undefined;
    pdf = undefined;
    const wasReading = !!remember;
    remember = undefined;
    if (wasReading) onResumeChange();
    use.onclick = useRight.onclick = fetchButton.onclick = null;
    useRight.hidden = true;
    paper.replaceChildren();
    document.getElementById('score-title')!.textContent = '';
  }
  function close() {
    clear();
    if (dialog.open) dialog.close();
  }
  dialog.oncancel = clear;
  button('exit').onclick = close;

  async function show(n: number) {
    if (!pdf) return;
    cancelRenders();
    const token = revision;
    const doc = pdf;
    number = Math.max(1, Math.min(doc.numPages, Number.isInteger(n) ? n : number));
    const width = Math.max(1, paper.clientWidth);
    const height = Math.max(1, paper.clientHeight);
    step = width >= 760 && width > height && doc.numPages > 1 ? 2 : 1;
    const spread = step === 2 && number < doc.numPages;
    const pages = spread ? [number, number + 1] : [number];
    const gap = parseFloat(getComputedStyle(paper).columnGap) || 0;
    const slot = spread ? (width - gap) / 2 : width;
    field.value = String(number);
    count.textContent = (spread ? '– ' + (number + 1) + ' ' : '') + '/ ' + doc.numPages;
    prev.disabled = number === 1;
    next.disabled = number + step > doc.numPages;
    prev.setAttribute('aria-label', step === 2 ? 'Previous spread' : 'Previous page');
    next.setAttribute('aria-label', step === 2 ? 'Next spread' : 'Next page');
    fit.textContent = wide ? 'Fit page' : 'Fit width';
    use.textContent = spread ? 'Link p. ' + number : 'Link page';
    useRight.hidden = use.hidden || !spread;
    useRight.textContent = 'Link p. ' + (number + 1);
    use.disabled = useRight.disabled = true;
    message.textContent = spread ? 'Loading pages…' : 'Loading page…';
    paper.replaceChildren();
    try {
      const canvases = await Promise.all(pages.map(async pageNumber => {
        const page = await doc.getPage(pageNumber);
        if (token !== revision) return;
        const base = page.getViewport({ scale: 1 });
        const scale = wide ? slot / base.width : Math.min(slot / base.width, height / base.height);
        const view = page.getViewport({ scale });
        // Share the viewer's pixel budget between both sheets on high-DPI tablets.
        const ratio = Math.min(window.devicePixelRatio || 1, 3,
          Math.sqrt(8000000 / (pages.length * view.width * view.height)),
          8192 / Math.max(view.width, view.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(view.width * ratio);
        canvas.height = Math.ceil(view.height * ratio);
        canvas.style.width = view.width + 'px';
        canvas.style.height = view.height + 'px';
        canvas.setAttribute('aria-label', 'Page ' + pageNumber);
        const task = page.render({ canvas, viewport: page.getViewport({ scale: scale * ratio }) });
        renders.add(task);
        try { await task.promise; } finally {
          renders.delete(task);
          page.cleanup();
        }
        return canvas;
      }));
      if (token !== revision) return;
      message.textContent = '';
      paper.replaceChildren(...canvases.filter((canvas): canvas is HTMLCanvasElement => !!canvas));
      paper.scrollTop = 0;
      use.disabled = useRight.disabled = false;
      remember?.(number);
    } catch {
      if (token !== revision) return;
      cancelRenders();
      message.textContent = 'Cannot display this page. Try another page.';
    }
  }

  function turn(forward: boolean) {
    if (!(forward ? next : prev).disabled) void show(number + (forward ? step : -step));
  }
  // Leave native scrolling and pinch zoom alone. Only a short, single-pointer
  // press within the reading area can turn the page.
  let tap: { id: number; x: number; y: number; time: number; revision: number } | undefined;
  paper.onpointerdown = e => {
    tap = e.isPrimary && e.button === 0 && !e.ctrlKey && !e.metaKey
      ? { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, revision } : undefined;
  };
  paper.onpointermove = e => {
    if (tap && (e.pointerId !== tap.id || Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10)) tap = undefined;
  };
  paper.onpointercancel = paper.onpointerleave = () => { tap = undefined; };
  paper.onpointerup = e => {
    const start = tap;
    tap = undefined;
    if (!start || start.id !== e.pointerId || start.revision !== revision || e.timeStamp - start.time > 500 ||
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;
    const x = e.clientX - paper.getBoundingClientRect().left;
    if (x >= 0 && x < paper.clientWidth) turn(x >= paper.clientWidth / 2);
  };
  prev.onclick = () => turn(false);
  next.onclick = () => turn(true);
  field.onchange = () => void show(field.valueAsNumber);
  field.onkeydown = e => { if (e.key === 'Enter') field.blur(); };
  fit.onclick = () => { wide = !wide; void show(number); };
  dialog.onkeydown = e => {
    if (e.target === field || e.altKey || e.ctrlKey || e.metaKey) return;
    if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(e.key)) {
      e.preventDefault();
      turn(e.key === 'ArrowRight' || e.key === 'PageDown');
    }
  };
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => { if (dialog.open && pdf) void show(number); }).observe(paper, { box: 'border-box' });
  }

  function open(uid: string, cloud: SongCloud, ref: ScoreRef, name: string,
    onPick?: (ref: ScoreRef) => void, resume = false, config?: ScorePractice) {
    clear();
    session = new AbortController();
    const { signal } = session;
    document.getElementById('score-title')!.textContent = name;
    field.value = count.textContent = '';
    use.hidden = !onPick;
    use.disabled = field.disabled = prev.disabled = next.disabled = fit.disabled = true;
    wide = false;
    fit.textContent = 'Fit width';
    use.textContent = 'Link page';
    use.onclick = () => { close(); onPick?.({ id: ref.id, page: number }); };
    useRight.onclick = () => { close(); onPick?.({ id: ref.id, page: number + 1 }); };
    if (resume) remember = n => {
      try { localStorage.setItem('metronome.score:' + uid + ':' + ref.id, String(n)); } catch { /* optional */ }
    };
    dialog.showModal();
    if (config) practice.open(config);
    async function load(drive: boolean) {
      fetchButton.hidden = true;
      message.textContent = 'Opening PDF…';
      try {
        const file = await (drive ? downloadPdf(uid, ref.id, cloud, signal) : cachedPdf(uid, ref.id));
        if (signal.aborted) return;
        if (!file) {
          message.textContent = 'Load this PDF on this device to read it offline.';
          fetchButton.hidden = false;
          return;
        }
        if (drive) onDownload(ref.id);
        const { openPdf } = await import('../songs/pdf-reader');
        const result = await openPdf(file, signal);
        if (signal.aborted) return;
        pdf = result.pdf;
        field.max = String(pdf.numPages);
        field.disabled = fit.disabled = false;
        void show(ref.page);
      } catch (reason) {
        if (signal.aborted) return;
        message.textContent = reason instanceof AudioError ? reason.message : 'Could not open PDF. Try loading it again.';
        fetchButton.hidden = false;
      }
    }
    fetchButton.onclick = () => void load(true);
    void load(false);
  }
  return { open, close };
}
