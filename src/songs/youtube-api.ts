import { validCues as validChapters, type Cue } from '../../shared/timestamps';
import { videoId } from './model';

type Tokens = { idToken: string; appToken: string };
export type Credentials = () => Promise<Tokens>;
const endpoint = 'https://metronome-playlists.metronome-playlists.workers.dev/v1/';

export function requestMetadata(input: { video: string; comments?: boolean } | { list: string; pageToken: string } | { videos: string[] },
  { idToken, appToken }: Tokens, signal: AbortSignal) {
  signal.throwIfAborted();
  const path = 'videos' in input ? 'chapters' : 'video' in input ? (input.comments ? 'comments' : 'video') : 'playlist';
  return fetch(endpoint + path, {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken, 'X-Firebase-AppCheck': appToken },
    body: JSON.stringify(input),
  });
}

export type Chapter = Cue;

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

interface Entry { checked: number; chapters: Chapter[]; duration?: number; comments?: Chapter[] }
const lifetime = 29 * 86400000;

export function chapterLibrary(uid: string, credentials: Credentials, status: (text: string) => void) {
  const key = 'metronome.chapters.v2:' + uid;
  const records = new Map<string, Entry>();
  // A cached Firestore snapshot can open a song before its library scan starts.
  const earlyComments = new Map<string, Chapter[]>();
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
          Date.now() - entry.checked < lifetime && validChapters(entry.chapters) &&
          (entry.comments === undefined || validChapters(entry.comments)) &&
          (entry.duration === undefined || (Number.isFinite(entry.duration) && entry.duration > 0))) records.set(id, entry);
    }
  } catch { /* Continue with an in-memory cache when storage is disabled. */ }

  function store() {
    for (const [id, comments] of earlyComments) {
      const entry = records.get(id);
      if (entry) {
        entry.comments = comments;
        earlyComments.delete(id);
      }
    }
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
    const found = new Map<string, Pick<Entry, 'chapters' | 'duration'>>();
    for (const item of items) {
      if (!videos.includes(item?.id) || !validChapters(item.chapters)) throw new Error('Invalid chapter data');
      found.set(item.id, { chapters: item.chapters,
        duration: Number.isFinite(item.duration) && item.duration > 0 ? item.duration : undefined });
    }
    const checked = Date.now();
    for (const id of videos) {
      // The Data API omits inaccessible videos. Never treat a failed request as an empty result.
      if (library.has(id)) records.set(id, { ...records.get(id), checked, ...(found.get(id) ?? { chapters: [] }) });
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

  const triedDuration = new Set<string>();
  async function prepare(ids: string[], current: string, playback: AbortSignal) {
    const active = AbortSignal.any([signal, playback]);
    // Wait for this song only. Freshly imported previews lack durations.
    await Promise.all(ids.map(id => pending.get(id))).catch(() => {});
    active.throwIfAborted();
    const missing = ids.filter(id => id !== current && library.has(id) && !records.get(id)?.duration &&
      !triedDuration.has(id) && !pending.has(id)).slice(0, 50);
    if (missing.length && !failed) {
      const request = fetchBatch(missing);
      for (const id of missing) pending.set(id, request);
      try {
        await request;
        for (const id of missing) triedDuration.add(id);
      } catch { /* Missing durations must not block a comment search. */ }
      finally { for (const id of missing) pending.delete(id); }
    }
    active.throwIfAborted();
    if (!ids.includes(current) || records.get(current)?.comments || earlyComments.has(current)) return;
    const response = await requestMetadata({ video: current, comments: true }, await credentials(), active);
    if (!response.ok) throw new Error('Comments unavailable');
    const data = await response.json();
    active.throwIfAborted();
    if (data.id !== current || !validChapters(data.chapters)) throw new Error('Invalid comments');
    const entry = records.get(current);
    if (entry) {
      entry.comments = data.chapters;
      store();
    } else earlyComments.set(current, data.chapters);
  }

  function peek(id: string) {
    const entry = records.get(id);
    const comments = earlyComments.get(id);
    return comments ? { ...entry, comments } : entry;
  }

  return { sync, read, prepare, peek, stop() {
    controller.abort();
    previews.clear();
  } };
}
