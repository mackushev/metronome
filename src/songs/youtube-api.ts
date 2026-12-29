import { videoId } from './model';

type Tokens = { idToken: string; appToken: string };
export type Credentials = () => Promise<Tokens>;
const endpoint = 'https://metronome-playlists.metronome-playlists.workers.dev/v1/';

export function requestMetadata(input: { video: string } | { list: string; pageToken: string } | { videos: string[] },
  { idToken, appToken }: Tokens, signal: AbortSignal) {
  signal.throwIfAborted();
  const path = 'videos' in input ? 'chapters' : 'video' in input ? 'video' : 'playlist';
  return fetch(endpoint + path, {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken, 'X-Firebase-AppCheck': appToken },
    body: JSON.stringify(input),
  });
}

export interface Chapter { at: number; name: string }

function validChapters(data: unknown): data is Chapter[] {
  return Array.isArray(data) && data.every((item, index) =>
    Number.isSafeInteger(item?.at) && item.at >= 0 && (!index || item.at > data[index - 1].at) &&
    typeof item.name === 'string' && item.name.length <= 80 && !!item.name.trim());
}

// Studio previews are transient. Only videos in the saved library enter persistent storage.
const previews = new Map<string, Chapter[]>();
export function rememberChapters(id: string, data: unknown) {
  if (!videoId.test(id) || !validChapters(data)) return;
  if (previews.size >= 500) previews.delete(previews.keys().next().value!);
  previews.set(id, data);
}

export async function loadChapters(id: string, signal: AbortSignal, credentials?: Credentials) {
  const cached = previews.get(id);
  if (cached) return cached;
  if (!credentials) return [];
  const response = await requestMetadata({ video: id }, await credentials(), signal);
  if (!response.ok) throw new Error('YouTube chapters unavailable');
  const item = (await response.json()).items?.[0];
  signal.throwIfAborted();
  if (item?.id === id) rememberChapters(id, item.chapters);
  return previews.get(id) ?? [];
}

interface Entry { checked: number; chapters: Chapter[] }
const lifetime = 29 * 86400000;

export function chapterLibrary(uid: string, credentials: Credentials, status: (text: string) => void) {
  const key = 'metronome.chapters.v1:' + uid;
  const records = new Map<string, Entry>();
  const pending = new Map<string, Promise<void>>();
  const controller = new AbortController();
  const { signal } = controller;
  let library = new Set<string>();
  let initialized = false;
  let running = false;
  let failed = false;
  const missingRoute = new Error('Batch lookup unavailable');

  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, Entry>;
    for (const [id, entry] of Object.entries(raw)) {
      if (videoId.test(id) && Number.isFinite(entry?.checked) && entry.checked <= Date.now() &&
          Date.now() - entry.checked < lifetime && validChapters(entry.chapters)) records.set(id, entry);
    }
  } catch { /* Continue with an in-memory cache when storage is disabled. */ }

  function store() {
    try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(records))); }
    catch { /* Tab-only cache. */ }
  }

  async function fetchBatch(videos: string[]) {
    const response = await requestMetadata({ videos }, await credentials(), signal);
    if (response.status === 404) throw missingRoute;
    if (!response.ok) throw new Error('Chapter lookup failed');
    const { items } = await response.json();
    signal.throwIfAborted();
    if (!Array.isArray(items)) throw new Error('Invalid chapter response');
    const found = new Map<string, Chapter[]>();
    for (const item of items) {
      if (!videos.includes(item?.id) || !validChapters(item.chapters)) throw new Error('Invalid chapter data');
      found.set(item.id, item.chapters);
    }
    const checked = Date.now();
    for (const id of videos) {
      // The Data API omits inaccessible videos. Never treat a failed request as an empty result.
      if (library.has(id)) records.set(id, { checked, chapters: found.get(id) ?? [] });
    }
    store();
  }

  async function scan() {
    if (running || failed || signal.aborted) return;
    running = true;
    try {
      while (!signal.aborted) {
        const batch = [...library].filter(id => !records.has(id)).slice(0, 50);
        if (!batch.length) break;
        status('Checking YouTube chapters…');
        const request = fetchBatch(batch);
        for (const id of batch) pending.set(id, request);
        try { await request; }
        finally { for (const id of batch) pending.delete(id); }
      }
      if (!signal.aborted) status('');
    } catch {
      failed = true;
      if (!signal.aborted) status('Chapter check paused. Reopen Songs to retry.');
    } finally { running = false; }
  }

  function sync(ids: string[]) {
    const updated = new Set(ids.filter(id => videoId.test(id)));
    if (initialized && updated.size === library.size && [...updated].every(id => library.has(id))) return;
    initialized = true;
    library = updated;
    for (const id of records.keys()) if (!library.has(id)) records.delete(id);
    for (const id of library) {
      const chapters = previews.get(id);
      if (chapters) {
        records.set(id, { chapters, checked: Date.now() });
        previews.delete(id);
      }
    }
    store();
    return scan();
  }

  async function read(id: string, playback: AbortSignal) {
    // Switching videos cancels playback requests, never the rest of the library scan.
    try { await pending.get(id); }
    catch (error) {
      // The site and Worker may be deployed separately. Keep the existing single-video route working.
      if (error !== missingRoute) throw error;
    }
    playback.throwIfAborted();
    signal.throwIfAborted();
    const entry = records.get(id);
    if (entry) return entry.chapters;
    const result = await loadChapters(id, AbortSignal.any([signal, playback]), credentials);
    if (library.has(id) && previews.has(id)) {
      records.set(id, { checked: Date.now(), chapters: result });
      previews.delete(id);
      store();
    }
    return result;
  }

  return { sync, read, stop() {
    controller.abort();
    previews.clear();
  } };
}
