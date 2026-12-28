import { fetchVideoDetails, videoDetails } from './metadata';
import { songId, videoId, type Song, type SongImport, type Video } from './model';
import { playlistQueue } from './youtube';

export type Track = ReturnType<typeof videoDetails> & { id: string };
export interface Playlist {
  tracks: Track[];
  duplicates: number;
  unavailable: number;
}

type Progress = (text: string) => void;

type Credentials = () => Promise<{ idToken: string; appToken: string }>;
const endpoint = 'https://metronome-playlists.metronome-playlists.workers.dev/v1/playlist';

export async function readPlaylist(list: string, screen: HTMLElement, signal: AbortSignal, progress: Progress,
  credentials?: Credentials) {
  const result: Playlist = { tracks: [], duplicates: 0, unavailable: 0 };
  const seen = new Set<string>();
  function include(id: unknown): id is string {
    if (typeof id !== 'string' || !videoId.test(id)) {
      result.unavailable++;
      return false;
    }
    if (seen.has(id)) {
      result.duplicates++;
      return false;
    }
    seen.add(id);
    return true;
  }
  if (credentials) {
    // Only send tokens to the fixed Worker URL. Failed checks or incomplete
    // responses must never silently switch to a partial player preview.
    signal.throwIfAborted();
    const { idToken, appToken } = await credentials().catch(() => {
      throw new Error('YouTube import could not verify your session. Check your connection and sign in again.');
    });
    let pageToken = '';
    const pages = new Set<string>();
    do {
      signal.throwIfAborted();
      if (pages.has(pageToken)) throw new Error('YouTube repeated a playlist page. Please retry.');
      pages.add(pageToken);
      const response = await fetch(endpoint, {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken, 'X-Firebase-AppCheck': appToken },
        body: JSON.stringify({ list, pageToken }),
      });
      if (response.status === 401) throw new Error('YouTube import could not verify your session. Sign in again.');
      if (response.status === 429) throw new Error('YouTube import limit reached. Try again tomorrow.');
      if (response.status === 503) throw new Error('YouTube playlist import is temporarily unavailable.');
      if (!response.ok) throw new Error(`YouTube import failed (${response.status}). Check playlist access and retry.`);
      const page = await response.json();
      if (!Array.isArray(page.items) || (page.nextPageToken != null && typeof page.nextPageToken !== 'string')) {
        throw new Error('Invalid playlist response.');
      }
      for (const item of page.items) {
        if (!item?.title?.trim() || /^(private|deleted) video$/i.test(item.title)) {
          result.unavailable++;
          continue;
        }
        if (include(item.id)) result.tracks.push({ id: item.id, ...videoDetails(item.title, item.channel ?? '') });
      }
      pageToken = page.nextPageToken ?? '';
      progress(`Read ${result.tracks.length} videos…`);
    } while (pageToken);
    return result;
  }

  const ids = (await playlistQueue(list, screen, signal)).filter(include);
  const items: Track[] = [];
  let cursor = 0;
  let done = 0;
  async function worker() {
    while (cursor < ids.length) {
      signal.throwIfAborted();
      const index = cursor++;
      const id = ids[index];
      try {
        const info = await fetchVideoDetails(id, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
        items[index] = { id, ...info };
      } catch {
        signal.throwIfAborted();
        result.unavailable++;
      }
      progress(`Reading video titles · ${++done} / ${ids.length}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  result.tracks = items.filter(Boolean);
  return result;
}

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
    .replace(/[’'‘]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function cleanTitle(text: string) {
  const clean = text
    .replace(/\s*[(\[](?:live\b|acoustic\b|concert\b|official\b|original\b|концерт|лайв)[^)\]]*[)\]]/gi, '')
    .replace(/\s+[-–—|]\s+(?:live\b|acoustic\b|концерт|лайв).*$/i, '')
    .replace(/\s+(?:(?:drum[s]?\s*)?(?:cover|tutorial|lesson)|drumless|без барабанов|кавер|разбор)\s*$/i, '')
    .trim();
  return clean || text;
}

export interface Choice {
  track: Track;
  target: string; // Empty means excluded from the import.
}
export interface Plan {
  choices: Choice[];
  targets: Map<string, Song>;
  existing: Set<string>;
  known: number;
}

// Each normalized alias can resolve to multiple different songs. Only use
// unambiguous aliases, and never merge conflicting artists by title alone.
export function planPlaylist(tracks: Track[], library: Map<string, Song>): Plan {
  const targets = new Map(library);
  const existing = new Set(library.keys());
  const owners = new Map<string, string>();
  const aliases = new Map<string, Set<string>>();
  const titles = new Map<string, Set<string>>();
  const choices: Choice[] = [];
  function index(map: Map<string, Set<string>>, key: string, id: string) {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(id);
  }
  function register(id: string, entry: Pick<Song, 'title' | 'artist'>) {
    const title = normalize(cleanTitle(entry.title));
    const artist = normalize(entry.artist);
    if (!title) return;
    index(titles, title, id);
    if (artist) index(aliases, artist + '|' + title, id);
  }
  for (const [id, song] of library) {
    register(id, song);
    for (const video of song.videos) owners.set(video.id, id);
  }
  const unique = new Map<string, Track>();
  for (const track of tracks) if (!unique.has(track.id)) unique.set(track.id, track);
  const fresh = [...unique.values()].filter(track => {
    const owner = owners.get(track.id);
    if (owner) register(owner, track);
    return !owner;
  });
  const assigned = new Map<string, string>();
  // Prefer original metadata over a lesson's, regardless of playlist order.
  const rank = (v: Track) => (v.artist ? 0 : 2) + (v.category === 'Original' ? 0 : 1);
  for (const track of [...fresh].sort((a, b) => rank(a) - rank(b))) {
    const title = normalize(cleanTitle(track.title));
    const artist = normalize(track.artist);
    const matches = artist ? aliases.get(artist + '|' + title) ?? aliases.get(title + '|' + artist) : titles.get(title);
    let id = matches?.size === 1 ? [...matches][0] : undefined;
    if (!id) {
      id = songId();
      targets.set(id, newSong(track));
      register(id, track);
    }
    assigned.set(track.id, id);
  }
  for (const track of fresh) choices.push({ track, target: assigned.get(track.id)! });
  return { targets, choices, existing, known: tracks.length - fresh.length };
}

export function newSong(track: Track): Song {
  return { title: cleanTitle(track.title), artist: track.artist, notes: '', bpm: track.bpm ?? 120,
    beats: track.beats ?? 4, unit: track.unit ?? 4, videos: [], primary: 0 };
}

export function groups(plan: Plan) {
  const bySong = new Map<string, Choice[]>();
  for (const choice of plan.choices) {
    if (!bySong.has(choice.target)) bySong.set(choice.target, []);
    bySong.get(choice.target)!.push(choice);
  }
  return bySong;
}

export function changesFor(plan: Plan): SongImport[] {
  const changes: SongImport[] = [];
  for (const [id, choices] of groups(plan)) {
    if (!id) continue;
    const videos: Video[] = choices.map(({ track: { id, category, label } }) => ({ id, category, label }));
    const song = plan.targets.get(id)!;
    const primary = song.videos.length ? song.primary : Math.max(0, videos.findIndex(v => v.category === 'Original'));
    changes.push({ id, existing: plan.existing.has(id), song: { ...song, videos, primary } });
  }
  return changes;
}
