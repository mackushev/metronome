import type { ScorePractice } from './score-practice';
import { AudioError, cachePdf, cachedPdf, downloadPdf, prepareDriveUpload } from '../songs/drive';
import type { SongCloud } from '../songs/model';
import { findPages, scoreKey, searchVersion, type Score, type ScoreRef } from '../songs/scores';
import { bindScoreViewer, lastPage } from './score-viewer';
import { bindScoreThumbnails } from './score-thumbnails';
import { validCover } from '../songs/backing';

function button(text: string, click: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.onclick = click;
  return b;
}

function preview(thumb: HTMLElement, title: string, detail: string, click: () => void) {
  const open = button('', click);
  open.className = 'score-open';
  const copy = document.createElement('span');
  copy.textContent = title;
  const caption = document.createElement('small');
  caption.textContent = detail;
  copy.append(caption);
  open.append(thumb, copy);
  return open;
}

function row(thumb: HTMLElement, title: string, detail: string, click: () => void) {
  const wrap = document.createElement('div');
  wrap.className = 'score-row';
  wrap.append(preview(thumb, title, detail, click));
  return wrap;
}

export function bindScores(practice?: () => ScorePractice | undefined) {
  const el = (id: string) => document.getElementById('score-' + id)!;
  const dialog = el('dialog') as HTMLDialogElement;
  const shelf = el('shelf');
  const screen = el('screen');
  const search = el('search') as HTMLInputElement;
  const files = el('files') as HTMLInputElement;
  const progress = el('progress');
  const status = el('status');
  const indexing = el('indexing');
  const thumbs = bindScoreThumbnails();
  const viewer = bindScoreViewer(render, id => {
    thumbs.reset();
    chips(true);
    chips(false);
    render();
    checked.delete(id);
    void refreshIndex();
  });
  const checked = new Set<string>();
  let refreshing: AbortController | undefined;
  const upload = el('upload') as HTMLButtonElement;
  const drop = el('drop') as HTMLButtonElement;
  const pending = el('pending');
  const connectDrive = el('connect') as HTMLButtonElement;
  let queued: File[] = [];
  let organizing = false;
  let catalog: Score[] = [];
  let synced = false;
  let uid: string | null;
  let cloud: SongCloud | undefined;
  let stop: (() => void) | undefined;
  let generation = 0;
  let batch: AbortController | undefined;
  let archived = false;
  let picking: ((ref: ScoreRef) => void) | undefined;
  let artist = '';
  let draft: ScoreRef[] = [];
  let linked: ScoreRef[] = [];
  let changed: (() => void) | undefined;

  function view(ref: ScoreRef, pick?: (r: ScoreRef) => void, resume = false, fromSong = false) {
    if (!uid || !cloud) return;
    const name = catalog.find(book => book.id === ref.id)?.name ?? 'Sheet music';
    viewer.open(uid, cloud, ref, name, pick, resume, fromSong ? practice?.() : undefined);
  }

  function chips(edit: boolean) {
    const target = document.getElementById(edit ? 'editor-scores' : 'song-scores')!;
    const refs = edit ? draft : linked;
    target.hidden = !refs.length;
    target.replaceChildren();
    for (const ref of refs) {
      const book = catalog.find(book => book.id === ref.id);
      const wrap = document.createElement('div');
      wrap.className = 'score-chip';
      wrap.append(preview(thumbs.create(uid, book?.cover, ref), book?.name ?? 'Sheet music',
        'PDF · p. ' + ref.page, () => view(ref, edit ? r => replace(ref, r) : undefined, false, !edit)));
      if (edit) wrap.append(button('Unlink', () => replace(ref)));
      target.append(wrap);
    }
  }

  function replace(old?: ScoreRef, next?: ScoreRef) {
    const refs = draft.filter(r => r !== old);
    if (next && !refs.some(r => r.id === next.id && r.page === next.page)) refs.push(next);
    if (JSON.stringify(refs) === JSON.stringify(draft)) return;
    draft = refs;
    changed?.();
    chips(true);
  }

  async function change(book: Score, patch: { name: string } | { archived: boolean }) {
    if (!uid || !cloud?.changeScore) return;
    const token = generation;
    try {
      await cloud.changeScore(uid, book.id, patch);
    } catch {
      if (token === generation) status.textContent = 'Could not update this PDF. Check your connection.';
    }
  }

  function renderMatches(books: Score[]) {
    const matches = el('matches');
    matches.replaceChildren();
    const query = search.value.trim();
    matches.hidden = !query || !books.length;
    if (query && books.length) {
      const hits = findPages(books, query, artist);
      const heading = document.createElement('strong');
      heading.textContent = hits.length ? 'Matching pages · ' + hits.length : 'No matches. Choose a PDF below.';
      matches.append(heading);
      let offset = 0;
      function more() {
        for (const hit of hits.slice(offset, offset + 8)) {
          const ref = { id: hit.id, page: hit.page };
          const book = catalog.find(b => b.id === ref.id);
          const item = row(thumbs.create(uid, book?.cover, ref), hit.name + ' · p. ' + hit.page,
            hit.excerpt || 'File name', () => view(ref, picking, !screen.hidden));
          if (picking) item.append(button('Link page', () => picking?.(ref)));
          matches.append(item);
        }
        offset += 8;
        if (hits.length > offset) {
          const b = button('More matches', () => { b.remove(); more(); });
          matches.append(b);
        }
      }
      more();
    }
  }

  function render() {
    const managing = !picking && (screen.hidden || organizing);
    // Keep every Drive ID available to existing song links and to Manage.
    const seen = new Set<string>();
    const copies = new Set<string>();
    const books = catalog.filter(book => {
      if (!!book.archived !== archived) return false;
      const key = scoreKey(book);
      if (seen.has(key)) {
        copies.add(book.id);
        return managing;
      }
      seen.add(key);
      return true;
    });
    const empty = !books.length && !status.textContent;
    el('screen-title').hidden = screen.hidden;
    el('manage').hidden = screen.hidden || !catalog.length;
    el('manage').textContent = organizing ? 'Done' : 'Manage';
    el('archive').hidden = !managing || !catalog.length;
    el('archive').textContent = archived ? 'Back to library' : 'Archive';
    upload.hidden = archived;
    upload.disabled = !!batch || !synced;
    drop.disabled = upload.disabled;
    drop.hidden = archived || !empty || !!queued.length || !!batch;
    el('info').textContent = archived ? 'Archived PDFs stay in Drive and still open from linked songs.'
      : picking ? 'Choose a page below or open a PDF to preview it. Save the song to keep your links.'
      : managing ? 'Rename and archive here. Your files stay in Google Drive → Metronome.'
      : 'PDFs are saved to Google Drive → Metronome. Page search and song links sync across devices.';
    el('all').hidden = empty;
    search.hidden = empty;
    el('all').textContent = archived ? 'Archived PDFs' : 'All PDFs';
    const searchable = books.filter(book => !copies.has(book.id));
    search.oninput = () => { artist = ''; renderMatches(searchable); };
    renderMatches(searchable);
    const list = el('books');
    list.replaceChildren();
    for (const book of books) {
      const { id, pages, name } = book;
      const page = !screen.hidden && uid ? Math.min(lastPage(uid, id), pages) : 1;
      const detail = pages + (pages === 1 ? ' page' : ' pages') + (page > 1 ? ' · Resume p. ' + page : '') +
        (book.index.some(Boolean) ? '' : ' · No searchable text') +
        (copies.has(book.id) ? ' · Duplicate' : '');
      const item = row(thumbs.create(uid, book.cover), name, detail, () => view({ id, page }, picking, !screen.hidden));
      if (picking) {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = input.value = '1';
        input.max = String(pages);
        input.required = true;
        input.setAttribute('aria-label', 'Page in ' + name);
        const link = button('Link page', () => {
          if (input.reportValidity()) picking?.({ id, page: input.valueAsNumber });
        });
        input.onkeydown = e => { if (e.key === 'Enter') link.click(); };
        item.append(input, link);
      } else if (managing) {
        const refresh = button('Update', () => void refreshIndex(true, book));
        refresh.className = 'score-update';
        refresh.title = 'Reload from Google Drive and update previews and search';
        refresh.disabled = !!refreshing || !synced;
        item.append(refresh, button('Rename', () => {
          const value = window.prompt('Name in this library', name)?.trim();
          if (value && value !== name) void change(book, { name: value.slice(0, 240) });
        }), button(archived ? 'Restore' : 'Archive', () => void change(book, { archived: !archived })));
      }
      list.append(item);
    }
    if (empty && archived) list.textContent = 'Archive is empty.';
  }

  // Upgrade old search excerpts from the local cache without prompting for Drive.
  // Never overwrite names, archive status, page links or the PDF itself.
  async function refreshIndex(useDrive = false, selected?: Score) {
    if (!uid || !synced || refreshing || !cloud?.changeScore || (screen.hidden && !dialog.open)) return;
    const owner = uid, storage = cloud, update = cloud.changeScore;
    const outdated = (book: Score) => !book.archived && ((book.searchVersion ?? 1) < searchVersion || !validCover(book.cover));
    const pendingBooks = selected ? [selected] : catalog.filter(outdated);
    if (!pendingBooks.length) {
      if (!useDrive && !indexing.hasAttribute('data-result')) indexing.hidden = true;
      return;
    }
    const controller = refreshing = new AbortController();
    const { signal } = controller;
    shelf.querySelectorAll<HTMLButtonElement>('.score-update').forEach(b => { b.disabled = true; });
    let error = '';
    try {
      for (const book of pendingBooks) {
        if (checked.has(book.id) && !useDrive) continue;
        checked.add(book.id);
        try {
          indexing.hidden = false;
          indexing.textContent = 'Updating search · ' + book.name;
          const file = useDrive ? await downloadPdf(owner, book.id, storage, signal) : await cachedPdf(owner, book.id);
          signal.throwIfAborted();
          if (!file) continue;
          const { indexPdf, openPdf, pageThumbnail } = await import('../songs/pdf-reader');
          if (!useDrive && (book.searchVersion ?? 1) >= searchVersion) {
            const { pdf, close } = await openPdf(file, signal);
            try {
              const cover = await pageThumbnail(pdf, 1);
              signal.throwIfAborted();
              if (cover) await update(owner, book.id, { cover });
            } finally { close(); }
            continue;
          }
          const data = await indexPdf(file, signal, (p, n) => {
            indexing.textContent = 'Updating search · ' + book.name + ' · ' + p + ' / ' + n;
          });
          signal.throwIfAborted();
          if (!data || (!useDrive && data.pages !== book.pages) ||
              (!data.index.some(Boolean) && book.index.some(Boolean))) {
            throw new Error('Cannot refresh search');
          }
          if (useDrive) thumbs.reset();
          await update(owner, book.id, { ...data, searchVersion });
          signal.throwIfAborted();
        } catch (reason) {
          if (signal.aborted) return;
          error = reason instanceof AudioError ? reason.message : 'Could not refresh search for ' + book.name + '.';
          if (reason instanceof AudioError) break;
        }
      }
    } finally {
      if (refreshing === controller) {
        refreshing = undefined;
        indexing.replaceChildren();
        const remaining = catalog.filter(outdated).length;
        const result = error || (useDrive ? 'Search updated' + (selected ? ' · ' + selected.name : '') : '');
        indexing.toggleAttribute('data-result', !!result);
        indexing.hidden = !remaining && !result;
        indexing.textContent = result;
        if (remaining) {
          indexing.append(result ? ' ' : 'Some PDFs need a preview or search update. ',
            button('Update from Drive (' + remaining + ')', () => void refreshIndex(true)));
        }
        shelf.querySelectorAll<HTMLButtonElement>('.score-update').forEach(b => { b.disabled = !synced; });
        if (catalog.some(book => outdated(book) && !checked.has(book.id))) void refreshIndex();
      }
    }
  }

  function watch() {
    if (!uid || !cloud?.watchScores || stop) return;
    const token = generation;
    status.textContent = 'Loading sheet music…';
    stop = cloud.watchScores(uid, (books, fromCache) => {
      if (token !== generation) return;
      synced = !fromCache;
      status.textContent = synced ? '' : 'Waiting for library sync before uploading…';
      catalog = books.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      chips(false);
      chips(true);
      render();
      void refreshIndex();
    }, () => {
      if (token !== generation) return;
      stop = undefined;
      synced = false;
      status.textContent = 'Could not load sheet music. ';
      status.append(button('Retry', watch));
      render();
    });
  }

  function dismiss() {
    viewer.close();
    if (dialog.open) dialog.close();
    picking = undefined;
    organizing = false;
    artist = '';
    archived = false;
    search.value = '';
  }
  function show(title?: string, by = '') {
    dismiss();
    if (title !== undefined) {
      artist = by;
      search.value = title.trim() || by;
      picking = ref => { replace(undefined, ref); dismiss(); };
    }
    el('heading').textContent = picking ? 'Link a page' : 'Manage sheet music';
    dialog.append(shelf);
    watch();
    render();
    dialog.showModal();
    void refreshIndex();
  }
  el('close').onclick = dismiss;
  dialog.oncancel = () => { picking = undefined; };
  el('archive').onclick = () => { archived = !archived; search.value = ''; render(); };
  el('manage').onclick = () => {
    organizing = !organizing;
    archived = false;
    render();
  };
  upload.onclick = drop.onclick = () => files.click();

  function queue(selected: File[], retry = false) {
    queued = selected;
    pending.hidden = !selected.length;
    el('selection').textContent = selected.map(file => file.name).join(', ');
    connectDrive.textContent = retry ? 'Retry upload' : 'Connect Google Drive & upload';
    if (selected.length || batch) drop.hidden = true;
  }

  function choose(selected: File[]) {
    if (batch || !uid || !synced || !selected.length) return;
    if (selected.some(file => !file.size || !/\.pdf$/i.test(file.name))) {
      progress.textContent = 'Choose non-empty PDF files only.';
      return;
    }
    queue(selected);
    if (cloud?.driveConnected?.(uid) === false) {
      progress.textContent = 'Choose the Google account you use for Metronome and allow file access.';
    } else {
      void sendFiles();
    }
  }

  files.onchange = () => {
    choose(Array.from(files.files ?? []));
    files.value = '';
  };
  shelf.ondragover = event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    if (!batch && !archived) shelf.classList.add('drag-over');
  };
  shelf.ondragleave = event => {
    if (!shelf.contains(event.relatedTarget as Node | null)) shelf.classList.remove('drag-over');
  };
  shelf.ondrop = event => {
    event.preventDefault();
    shelf.classList.remove('drag-over');
    if (!archived) choose(Array.from(event.dataTransfer?.files ?? []));
  };
  // A retry is only offered while waiting for Google, before any file transfer.
  function stopWaiting() {
    if (pending.hidden) return;
    batch?.abort();
    batch = undefined;
    upload.disabled = false;
  }
  el('cancel').onclick = () => {
    stopWaiting();
    queue([]);
    progress.textContent = '';
    render();
  };
  connectDrive.onclick = () => {
    stopWaiting();
    void sendFiles();
  };

  async function sendFiles() {
    if (!queued.length || batch || !uid || !cloud?.saveScore) return;
    const selected = queued;
    const owner = uid, storage = cloud, save = cloud.saveScore;
    batch = new AbortController();
    const { signal } = batch;
    upload.disabled = true;
    queue([]);
    progress.textContent = 'Connecting to Google Drive…';
    const stalled = window.setTimeout(() => {
      if (signal.aborted) return;
      progress.textContent = 'Still waiting for Google. If the window is blank or closed, retry to reopen it.';
      queue(selected, true);
    }, 12000);
    const messages: string[] = [];
    const added = new Map<string, Score>();
    const retry: File[] = [];
    let saved = 0;
    try {
      const send = await prepareDriveUpload(storage, owner, signal);
      window.clearTimeout(stalled);
      signal.throwIfAborted();
      queue([]);
      progress.textContent = 'Opening PDF reader…';
      const { indexPdf } = await import('../songs/pdf-reader');
      for (const file of selected) {
        signal.throwIfAborted();
        const name = file.name.replace(/\.pdf$/i, '').trim().slice(0, 240) || 'Sheet music';
        let id = '';
        try {
          const duplicate = (pages: number) => {
            const key = scoreKey({ name, pages });
            const match = added.get(key) ?? catalog.find(book => scoreKey(book) === key);
            if (!match) return false;
            messages.push(match.name + (match.archived ? ' · Already in Archive.' : ' · Already in your library.'));
            return true;
          };
          const data = await indexPdf(file, signal, (p, n) => {
            progress.textContent = name + ' · Reading page ' + p + ' / ' + n;
          }, duplicate);
          signal.throwIfAborted();
          // Another device may have finished uploading during indexing.
          if (!data || duplicate(data.pages)) continue;
          progress.textContent = name + ' · Uploading to Drive…';
          id = await send(file, file.name);
          signal.throwIfAborted();
          progress.textContent = name + ' · Saving to your library…';
          const book = { id, name, ...data, searchVersion };
          added.set(scoreKey(book), book);
          await save(owner, book);
          await cachePdf(owner, id, file);
          saved++;
        } catch (reason) {
          if (signal.aborted) return;
          if (!id && reason instanceof AudioError) retry.push(file);
          messages.push(name + ' · ' + (id ? 'Saved to Drive but catalog sync failed.'
            : reason instanceof AudioError || reason instanceof RangeError ? reason.message
            : 'Could not read the file. Choose an unlocked PDF.'));
        }
      }
      if (!signal.aborted) progress.textContent = ['Added ' + saved + ' of ' + selected.length + ' PDFs.', ...messages].join(' ');
    } catch (reason) {
      if (!signal.aborted) {
        retry.push(...selected);
        progress.textContent = reason instanceof AudioError ? reason.message : 'PDF upload unavailable. Retry.';
      }
    } finally {
      window.clearTimeout(stalled);
      if (!signal.aborted) {
        upload.disabled = false;
        batch = undefined;
        queue(retry, true);
        render();
      }
    }
  }

  return {
    connect(owner: string | null, service: SongCloud | undefined, standalone: boolean) {
      generation++;
      thumbs.reset();
      refreshing?.abort();
      refreshing = undefined;
      checked.clear();
      indexing.replaceChildren();
      indexing.removeAttribute('data-result');
      indexing.hidden = true;
      stop?.();
      stop = undefined;
      dismiss();
      batch?.abort();
      batch = undefined;
      upload.disabled = false;
      queue([]);
      shelf.classList.remove('drag-over');
      catalog = [];
      synced = false;
      draft = [];
      linked = [];
      chips(true);
      chips(false);
      uid = owner;
      cloud = service;
      progress.textContent = status.textContent = '';
      screen.hidden = !standalone || !owner;
      (standalone ? screen : dialog).append(shelf);
      render();
      if (standalone) watch();
    },
    manage: () => show(),
    pick: show,
    get busy() { return !!batch; },
    song(refs: ScoreRef[] = []) {
      linked = refs;
      if (linked.length) watch();
      chips(false);
    },
    edit(refs: ScoreRef[] = [], dirty?: () => void) {
      draft = [...refs];
      changed = dirty;
      if (draft.length) watch();
      chips(true);
    },
    get refs() { return draft; },
    dismiss,
  };
}
