// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioError, prepareDriveUpload, cachedPdf, downloadPdf } from './drive';
import { bindScores } from '../ui/scores';
import { bindSongEditor } from '../ui/song-editor';
import type { SongCloud, Song } from './model';
import { searchVersion, type Score } from './scores';

const cover = 'data:image/jpeg;base64,/9j/AAAA';
const book = { searchVersion, cover, id: 'score-example-id', name: 'Studies', pages: 3, index: ['Start', 'Night Paper', 'End'] };
const el = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const page = vi.fn();
const upload = vi.fn(async (_file: Blob, _name: string) => book.id);
const cache = vi.fn();
vi.mock('./drive', () => ({
  cachedPdf: vi.fn(async () => new Blob(['sample'])),
  downloadPdf: vi.fn(async () => new Blob(['remote'])),
  AudioError: class extends Error {},
  prepareDriveUpload: vi.fn(async () => upload),
  cachePdf: (...args: unknown[]) => cache(...args),
}));
vi.mock('./pdf-reader', () => ({
  indexPdf: async () => ({ pages: book.pages, index: book.index, cover }),
  pageThumbnail: async (_pdf: unknown, n: number) => n === 1 ? cover : 'data:image/jpeg;base64,/9j/AAAB',
  openPdf: async () => ({
    close: vi.fn(),
    pdf: { numPages: book.pages, getPage: async (n: number) => {
      page(n);
      return {
        getViewport: () => ({ width: 100, height: 100 }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }), cleanup: vi.fn(),
      };
    } },
  }),
}));

let catalog: Score[];
let notify: (data: Score[]) => void;
const cloud = {
  watchScores(_uid: string, next: typeof notify) {
    notify = next;
    next(catalog);
    return () => {};
  },
  saveScore: vi.fn(async (_uid, data) => notify(catalog = [data])),
  changeScore: vi.fn(async (_uid, id, patch) => notify(catalog = catalog.map(s => s.id === id ? { ...s, ...patch } : s))),
} as unknown as SongCloud;

beforeEach(() => {
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn() });
  catalog = [book];
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('backfills only the cover of an already indexed PDF from the local cache', async () => {
  catalog = [{ ...book, cover: undefined }];
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  await vi.waitFor(() => expect(el('#score-books img')?.getAttribute('src')).toBe(cover));
  expect(cloud.changeScore).toHaveBeenCalledExactlyOnceWith('alice', book.id, { cover });
  expect(downloadPdf).not.toHaveBeenCalled();
  expect(upload).not.toHaveBeenCalled();
  expect(el('#score-indexing').hidden).toBe(true);
});

it('shows covers, renders the matching and linked pages locally and clears them across accounts', async () => {
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  expect(el('#score-books img').getAttribute('src')).toBe(cover);
  expect(cachedPdf).not.toHaveBeenCalled();
  el('#score-search').value = 'night paper';
  el('#score-search').dispatchEvent(new Event('input'));
  const ref = { id: book.id, page: 2 };
  scores.song([ref]);
  scores.edit([ref]);
  const second = 'data:image/jpeg;base64,/9j/AAAB';
  await vi.waitFor(() => expect(el('#score-matches img')?.getAttribute('src')).toBe(second));
  expect(el('#song-scores img').getAttribute('src')).toBe(second);
  expect(el('#editor-scores img').getAttribute('src')).toBe(second);
  expect(cachedPdf).toHaveBeenCalledExactlyOnceWith('alice', book.id);
  expect(el('#score-books img').getAttribute('src')).toBe(cover);
  scores.connect('bob', cloud, false);
  vi.mocked(cachedPdf).mockResolvedValueOnce(undefined);
  scores.song([ref]);
  await vi.waitFor(() => expect(cachedPdf).toHaveBeenLastCalledWith('bob', book.id));
  expect(el('#song-scores img').getAttribute('src')).toBe(cover);
  expect(downloadPdf).not.toHaveBeenCalled();
  scores.connect(null, undefined, true);
  expect(document.querySelector('.score-thumbnail')).toBeNull();
});

it('never loads an external image URL from the score catalog', async () => {
  catalog = [{ ...book, cover: 'https://example.com/image.jpg' }];
  vi.mocked(cachedPdf).mockResolvedValueOnce(undefined);
  bindScores().connect('alice', cloud, true);
  await vi.waitFor(() => expect(el('#score-indexing button')).toBeTruthy());
  expect(el('#score-books img')).toBeNull();
  expect(downloadPdf).not.toHaveBeenCalled();
});

it('uploads to the library without a song and can archive and restore the book', async () => {
  catalog = [];
  const library = bindScores();
  library.connect('alice', cloud, false);
  library.manage();
  const file = new File(['sample'], 'Studies.pdf');
  Object.defineProperty(el('#score-files'), 'files', { value: [file] });
  el('#score-files').dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(library.busy).toBe(false));
  expect(upload).toHaveBeenCalledWith(file, 'Studies.pdf');
  expect(cloud.saveScore).toHaveBeenCalledWith('alice', book);
  expect(cache).toHaveBeenCalledWith('alice', book.id, file);
  expect(library.refs).toEqual([]);
  el('#score-books button:last-child').click();
  expect(el('#score-books').textContent).not.toContain('Studies');
  el('#score-archive').click();
  expect(el('#score-books').textContent).toContain('Studies');
  el('#score-books button:last-child').click();
  expect(catalog[0].archived).toBe(false);
});

it('preserves the manual page choice while searching within the same shelf', () => {
  const scores = bindScores();
  scores.connect('alice', cloud, false);
  scores.pick('Studies');
  el('#score-books input').value = '3';
  el('#score-search').value = 'night';
  el('#score-search').dispatchEvent(new Event('input'));
  expect(el('#score-books input').value).toBe('3');
  expect(el('#score-matches').textContent).toContain('p. 2');
  scores.connect(null, undefined, false);
});

it('links a suggested page, retains audio on save and unlinks without removing the PDF', async () => {
  const scores = bindScores();
  scores.connect('alice', cloud, false);
  const save = vi.fn<(song: Song) => void>();
  const editor = bindSongEditor({ scores, save, cancel: vi.fn(), remove: vi.fn() });
  const track = { id: 'audio-' + 'b'.repeat(32), driveId: 'drive-audio-001', label: 'Backing' };
  editor.open({ title: 'Night Paper', artist: '', bpm: 105, beats: 4, unit: 4, notes: '', videos: [], primary: 0,
    extensions: { audio: [track], mainAudio: track.id } });
  el('#score-link').click();
  expect(el('#score-matches').textContent).toContain('p. 2');
  el('#score-books input').value = '4';
  el('#score-books button:last-child').click();
  expect(editor.dirty).toBe(false);
  el('#score-matches button:last-child').click();
  expect(editor.dirty).toBe(true);
  el('#song-save').click();
  const saved = save.mock.calls[0][0];
  await editor.prepareAudio(saved, 'alice', cloud, vi.fn());
  expect(saved.extensions).toEqual({ audio: [track], mainAudio: track.id, scores: [{ id: book.id, page: 2 }] });
  editor.open(saved);
  el('#editor-scores button:last-child').click();
  el('#song-save').click();
  expect(save.mock.calls[1][0].extensions?.scores).toEqual([]);
  expect(catalog).toEqual([book]);
});

it('turns pages, resumes independent practice and opens songs at their pinned page', async () => {
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  expect(el('#score-screen #score-management').hidden).toBe(false);
  el('#score-books button').click();
  await vi.waitFor(() => expect(el('#score-paper canvas')).toBeTruthy());
  expect(el('#score-prev').disabled).toBe(true);
  el('#score-next').click();
  await vi.waitFor(() => expect(page).toHaveBeenLastCalledWith(2));
  el('#score-page').value = '3';
  el('#score-page').dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(localStorage.setItem).toHaveBeenLastCalledWith('metronome.score:alice:' + book.id, '3'));
  expect(el('#score-next').disabled).toBe(true);
  el('#score-exit').click();
  vi.mocked(localStorage.getItem).mockReturnValue('3');
  scores.connect('alice', cloud, true);
  el('#score-books button').click();
  await vi.waitFor(() => expect(el('#score-page').value).toBe('3'));
  scores.connect('alice', cloud, false);
  scores.song([{ id: book.id, page: 2 }]);
  el('#song-scores button').click();
  await vi.waitFor(() => expect(page).toHaveBeenLastCalledWith(2));
  scores.connect(null, undefined, true);
  expect(el('#score-viewer').hasAttribute('open')).toBe(false);
  expect(el('#score-paper canvas')).toBeNull();
  expect(el('#score-books').textContent).not.toContain(book.name);
});

it('waits for a direct Drive click on the PDF screen and retries a closed popup without reselecting files', async () => {
  catalog = [];
  const scores = bindScores();
  scores.connect('alice', { ...cloud, driveConnected: () => false }, true);
  expect(el('#score-screen #score-drop').hidden).toBe(false);
  const file = new File(['sample'], 'Studies.pdf');
  const event = new Event('drop', { cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files: [file] } });
  el('#score-shelf').dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(el('#score-selection').textContent).toBe('Studies.pdf');
  expect(prepareDriveUpload).not.toHaveBeenCalled();
  vi.mocked(prepareDriveUpload).mockRejectedValueOnce(new AudioError('auth/popup-closed-by-user'));
  el('#score-connect').click();
  expect(prepareDriveUpload).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(scores.busy).toBe(false));
  expect(el('#score-progress').textContent).toContain('auth/popup-closed-by-user');
  expect(el('#score-connect').textContent).toContain('Retry');
  expect(upload).not.toHaveBeenCalled();
  el('#score-connect').click();
  await vi.waitFor(() => expect(scores.busy).toBe(false));
  expect(upload).toHaveBeenCalledExactlyOnceWith(file, 'Studies.pdf');
  expect(cloud.saveScore).toHaveBeenCalledExactlyOnceWith('alice', book);
  expect(el('#score-pending').hidden).toBe(true);
  expect(el('#score-books').textContent).toContain('Studies');
});

it('clears selected PDF files on account changes', () => {
  const scores = bindScores();
  const storage = { ...cloud, driveConnected: () => false };
  scores.connect('alice', storage, true);
  const file = new File(['sample'], 'Private.pdf');
  Object.defineProperty(el('#score-files'), 'files', { value: [file] });
  el('#score-files').dispatchEvent(new Event('change'));
  expect(el('#score-pending').hidden).toBe(false);
  scores.connect('bob', storage, true);
  expect(el('#score-selection').textContent).toBe('');
  expect(el('#score-pending').hidden).toBe(true);
  el('#score-connect').click();
  expect(prepareDriveUpload).not.toHaveBeenCalled();
});

it('retries a stalled Drive window without uploading twice if the old attempt succeeds late', async () => {
  vi.useFakeTimers();
  try {
    catalog = [];
    const scores = bindScores();
    scores.connect('alice', { ...cloud, driveConnected: () => false }, true);
    const file = new File(['sample'], 'Studies.pdf');
    Object.defineProperty(el('#score-files'), 'files', { value: [file] });
    el('#score-files').dispatchEvent(new Event('change'));
    let finish!: (value: typeof upload) => void;
    const first = new Promise<typeof upload>(resolve => { finish = resolve; });
    vi.mocked(prepareDriveUpload).mockReturnValueOnce(first);
    el('#score-connect').click();
    await vi.advanceTimersByTimeAsync(12000);
    expect(el('#score-pending').hidden).toBe(false);
    expect(el('#score-connect').textContent).toContain('Retry');
    el('#score-connect').click();
    finish(upload);
    await vi.waitFor(() => expect(scores.busy).toBe(false));
    expect(upload).toHaveBeenCalledOnce();
    expect(cloud.saveScore).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

function choosePdfs(...names: string[]) {
  const files = names.map(name => new File(['sample'], name, { type: 'application/pdf' }));
  Object.defineProperty(el('#score-files'), 'files', { value: files, configurable: true });
  el('#score-files').dispatchEvent(new Event('change'));
}

it('skips repeated names with the same page count, including archived PDFs', async () => {
  catalog = [book, { ...book, id: 'archived-example', name: 'Warmups', archived: true }];
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  choosePdfs('STUDIES.PDF', 'warmups.pdf');
  await vi.waitFor(() => expect(scores.busy).toBe(false));
  expect(upload).not.toHaveBeenCalled();
  expect(cloud.saveScore).not.toHaveBeenCalled();
  expect(el('#score-progress').textContent).toContain('Studies · Already in your library');
  expect(el('#score-progress').textContent).toContain('Warmups · Already in Archive');
});

it('permits a different page count and catches repeats in the same selection before the catalog updates', async () => {
  catalog = [{ ...book, pages: 2, index: book.index.slice(0, 2) }];
  const scores = bindScores();
  const saveScore = vi.fn(async () => {});
  scores.connect('alice', { ...cloud, saveScore }, true);
  choosePdfs('Studies.pdf', 'studies.PDF', 'Variations.pdf');
  await vi.waitFor(() => expect(scores.busy).toBe(false));
  expect(upload.mock.calls.map(call => call[1])).toEqual(['Studies.pdf', 'Variations.pdf']);
  expect(saveScore).toHaveBeenCalledTimes(2);
});

it('shows existing copies once in the library and search, preserving access through Manage and song links', async () => {
  const copy = { ...book, id: 'other-score-id' };
  catalog = [book, copy];
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  expect(el('#score-books').childElementCount).toBe(1);
  el('#score-search').value = 'Night Paper';
  el('#score-search').dispatchEvent(new Event('input'));
  expect(el('#score-matches').querySelectorAll('button')).toHaveLength(1);
  el('#score-manage').click();
  expect(el('#score-books').childElementCount).toBe(2);
  expect(el('#score-books').textContent).toContain('Duplicate');
  scores.connect('alice', cloud, false);
  scores.song([{ id: copy.id, page: 2 }]);
  expect(el('#song-scores').textContent).toContain('Studies');
  el('#song-scores button').click();
  await vi.waitFor(() => expect(page).toHaveBeenLastCalledWith(2));
  expect(cloud.changeScore).not.toHaveBeenCalled();
});

function wideViewer() {
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
  });
  const scores = bindScores();
  const paper = el('#score-paper');
  function size(width: number, height: number) {
    Object.defineProperties(paper, {
      clientWidth: { configurable: true, value: width },
      clientHeight: { configurable: true, value: height },
    });
    resize();
  }
  size(1200, 750);
  const pages = () => [...paper.querySelectorAll('canvas')].map(c => c.getAttribute('aria-label'));
  return { scores, size, pages };
}

it('turns two pages on wide screens, handles the odd last page and preserves the start page on rotation', async () => {
  const { scores, size, pages } = wideViewer();
  scores.connect('alice', cloud, true);
  el('#score-books button').click();
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1', 'Page 2']));
  expect(el('#score-count').textContent).toBe('– 2 / 3');
  expect(el('#score-use-right').hidden).toBe(true);
  el('#score-next').click();
  await vi.waitFor(() => expect(pages()).toEqual(['Page 3']));
  expect(el('#score-next').disabled).toBe(true);
  el('#score-viewer').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1', 'Page 2']));
  el('#score-page').value = '2';
  el('#score-page').dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(pages()).toEqual(['Page 2', 'Page 3']));
  expect(el('#score-next').disabled).toBe(true);
  size(820, 1120);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 2']));
  expect(el('#score-next').disabled).toBe(false);
  size(1120, 820);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 2', 'Page 3']));
  size(650, 400);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 2']));
  el('#score-next').click();
  await vi.waitFor(() => expect(pages()).toEqual(['Page 3']));
});

it('links the right page of a spread and starts the song on that exact page', async () => {
  const { scores, pages } = wideViewer();
  scores.connect('alice', cloud, false);
  scores.edit([], vi.fn());
  scores.pick('Studies');
  el('#score-books button').click();
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1', 'Page 2']));
  expect(el('#score-use-right').hidden).toBe(false);
  expect(el('#score-use-right').textContent).toBe('Link p. 2');
  el('#score-use-right').click();
  expect(scores.refs).toEqual([{ id: book.id, page: 2 }]);
  scores.song(scores.refs);
  el('#song-scores button').click();
  await vi.waitFor(() => expect(pages()).toEqual(['Page 2', 'Page 3']));
  expect(el('#score-use-right').hidden).toBe(true);
});

it('refreshes old cached search data without changing the Drive ID, book name or archive state', async () => {
  catalog = [{ ...book, searchVersion: undefined, index: ['Old excerpt', '', ''] }];
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  await vi.waitFor(() => expect(cloud.changeScore).toHaveBeenCalledExactlyOnceWith(
    'alice', book.id, { searchVersion, pages: book.pages, index: book.index, cover },
  ));
  expect(el('#score-indexing').hidden).toBe(true);
  expect(catalog[0]).toEqual(book);
  expect(upload).not.toHaveBeenCalled();
  expect(cloud.saveScore).not.toHaveBeenCalled();
  el('#score-search').value = 'night paper';
  el('#score-search').dispatchEvent(new Event('input'));
  expect(el('#score-matches').textContent).toContain('p. 2');
});

function pointer(type: string, x: number, y = 40, primary = true) {
  const event = new MouseEvent('pointer' + type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperties(event, { pointerId: { value: primary ? 1 : 2 }, isPrimary: { value: primary } });
  el('#score-paper canvas').dispatchEvent(event);
}

it('turns the spread on side taps and ignores drags, cancelled touches and multi-touch', async () => {
  const { scores, size, pages } = wideViewer();
  scores.connect('alice', cloud, true);
  el('#score-books button').click();
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1', 'Page 2']));
  pointer('down', 910);
  pointer('move', 910, 180);
  pointer('up', 910);
  pointer('down', 910);
  pointer('cancel', 910);
  pointer('up', 910);
  pointer('down', 910);
  pointer('down', 820, 40, false);
  pointer('up', 910);
  expect(el('#score-page').value).toBe('1');
  pointer('down', 910);
  pointer('up', 910);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 3']));
  pointer('down', 190);
  pointer('up', 190);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1', 'Page 2']));
  size(450, 820);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1']));
  pointer('down', 390);
  pointer('up', 390);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 2']));
  pointer('down', 90);
  pointer('up', 90);
  await vi.waitFor(() => expect(pages()).toEqual(['Page 1']));
});

it('offers a manual Drive update for current PDFs and archived PDFs, keeping each entry intact', async () => {
  const archived = { ...book, id: 'archive-file-id', name: 'Archive copy', archived: true };
  catalog = [book, archived];
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  el('#score-manage').click();
  for (const entry of [book, archived]) {
    expect(el('#score-books .score-update').disabled).toBe(false);
    el('#score-books .score-update').click();
    expect(downloadPdf).toHaveBeenLastCalledWith('alice', entry.id, cloud, expect.any(AbortSignal));
    await vi.waitFor(() => expect(el('#score-indexing').textContent).toBe('Search updated · ' + entry.name));
    expect(cloud.changeScore).toHaveBeenLastCalledWith('alice', entry.id, {
      searchVersion, pages: book.pages, index: book.index, cover,
    });
    expect(catalog).toContainEqual(entry);
    el('#score-archive').click();
  }
  expect(upload).not.toHaveBeenCalled();
});

it('requests an explicit Drive click when an older PDF is missing locally, and keeps Update available after failure', async () => {
  catalog = [{ ...book, searchVersion: 1 }];
  vi.mocked(cachedPdf).mockResolvedValueOnce(undefined);
  const scores = bindScores();
  scores.connect('alice', cloud, true);
  await vi.waitFor(() => expect(el('#score-indexing button')).toBeTruthy());
  expect(downloadPdf).not.toHaveBeenCalled();
  vi.mocked(downloadPdf).mockRejectedValueOnce(new AudioError('Drive unavailable'));
  el('#score-indexing button').click();
  await vi.waitFor(() => expect(el('#score-indexing').textContent).toContain('Drive unavailable'));
  expect(cloud.changeScore).not.toHaveBeenCalled();
  el('#score-manage').click();
  el('#score-books .score-update').click();
  await vi.waitFor(() => expect(catalog[0].searchVersion).toBe(searchVersion));
});

it('offers a movable standalone metronome only from song links, keeps meter across page turns and stops on close', async () => {
  const play = vi.fn(), close = vi.fn(), start = vi.fn();
  const connect = (to: unknown) => to;
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return performance.now() / 1000; }
    close = close;
    createGain() { return { connect, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
    createOscillator() { return { frequency: { value: 0 }, connect, stop: vi.fn(), start }; }
  });
  const scores = bindScores(() => ({ song: { bpm: 120, beats: 3, unit: 4 }, onPlay: play }));
  scores.connect('alice', cloud, true);
  el('#score-books button').click();
  expect(el('#score-practice').hidden).toBe(true);
  el('#score-exit').click();
  scores.connect('alice', cloud, false);
  scores.edit([{ id: book.id, page: 1 }], vi.fn());
  el('#editor-scores button').click();
  expect(el('#score-practice').hidden).toBe(true);
  el('#score-exit').click();
  scores.song([{ id: book.id, page: 1 }]);
  el('#song-scores button').click();
  await vi.waitFor(() => expect(el('#score-paper canvas')).toBeTruthy());
  expect(el('#score-practice').hidden).toBe(false);
  expect(el('#score-play').hidden).toBe(true);
  expect(document.querySelector('#score-controls input')).toBeNull();
  expect(el('#score-timeline').hidden).toBe(true);
  expect(el('#score-tempo').textContent).toBe('100%');
  vi.useFakeTimers();
  el('#score-click').click();
  expect(play).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(el('#score-beat').classList.contains('lit')).toBe(true);
  expect(el('#score-beat').classList.contains('strong')).toBe(true);
  el('#score-next').click();
  expect(el('#score-page').value).toBe('2');
  vi.advanceTimersByTime(500);
  expect(el('#score-beat').classList.contains('strong')).toBe(false);
  vi.advanceTimersByTime(500);
  expect(el('#score-beat').textContent).toBe('3');
  vi.advanceTimersByTime(500);
  expect(el('#score-beat').textContent).toBe('1');
  expect(start).toHaveBeenCalledTimes(4);
  for (let i = 0; i < 4; i++) el('#score-down').click();
  expect(el('#score-tempo').textContent).toBe('80%');
  vi.advanceTimersByTime(500);
  expect(start).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(150);
  expect(start).toHaveBeenCalledTimes(5);
  expect(el('#score-beat').textContent).toBe('2');
  el('#score-up').click();
  expect(el('#score-tempo').textContent).toBe('85%');
  const grip = el('#score-grip');
  grip.dispatchEvent(new MouseEvent('pointerdown', { clientX: 10, clientY: 10 }));
  grip.dispatchEvent(new MouseEvent('pointermove', { clientX: 140, clientY: 210 }));
  expect(el('#score-practice').style.left).toBe('130px');
  expect(el('#score-practice').style.top).toBe('200px');
  expect(el('#score-page').value).toBe('2');
  el('#score-exit').click();
  expect(close).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(3000);
  expect(start).toHaveBeenCalledTimes(5);
});
