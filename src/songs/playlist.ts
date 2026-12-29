import { fetchVideoDetails, stripVersion, suggestedTempo, videoDetails } from './metadata';
import { songId, videoId, type Song, type SongImport, type Video } from './model';
import { playlistQueue } from './youtube';
import { rememberChapters, requestMetadata, type Credentials } from './youtube-api';

export type Track = ReturnType<typeof videoDetails> & { id: string };
export interface Playlist {
  tracks: Track[];
  duplicates: number;
  unavailable: number;
}

type Progress = (text: string) => void;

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
    const tokens = await credentials().catch(() => {
      throw new Error('YouTube import could not verify your session. Check your connection and sign in again.');
    });
    let pageToken = '';
    const pages = new Set<string>();
    do {
      signal.throwIfAborted();
      if (pages.has(pageToken)) throw new Error('YouTube repeated a playlist page. Please retry.');
      pages.add(pageToken);
      const response = await requestMetadata({ list, pageToken }, tokens, signal);
      if (response.status === 401) throw new Error('YouTube import could not verify your session. Sign in again.');
      if (response.status === 429) throw new Error('YouTube import limit reached. Try again tomorrow.');
      if (response.status === 502) throw new Error('YouTube did not return the playlist. Try Preview again in a moment.');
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
        if (include(item.id)) {
          rememberChapters(item.id, item.chapters);
          result.tracks.push({ id: item.id, ...videoDetails(item.title, item.channel ?? '', item.tempo) });
        }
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

export interface Choice {
  track: Track;
  target: string; // Empty means excluded from the import.
}
export interface Plan {
  choices: Choice[];
  targets: Map<string, Song>;
  existing: Set<string>;
  excluded: Set<string>;
  known: number;
}

// Each normalized alias can resolve to multiple different songs. Only use
// unambiguous aliases, and never merge conflicting artists by title alone.
export function planPlaylist(tracks: Track[], library: Map<string, Song>): Plan {
  const targets = new Map(library);
  const existing = new Set(library.keys());
  const owners = new Map<string, string>();
  const savedCredits = new Map<string, Set<string>>();
  const aliases = new Map<string, Set<string>>();
  const titles = new Map<string, Set<string>>();
  const artists = new Map<string, Set<string>>();
  const choices: Choice[] = [];
  function index(map: Map<string, Set<string>>, key: string, id: string) {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(id);
  }
  function register(id: string, entry: Pick<Song, 'title' | 'artist'>) {
    const title = normalize(stripVersion(entry.title));
    const artist = normalize(stripVersion(entry.artist));
    if (!title) return;
    index(titles, title, id);
    if (artist) {
      index(aliases, artist + '|' + title, id);
      index(artists, id, artist);
    }
  }
  for (const [id, song] of library) {
    register(id, song);
    if (song.artist) index(savedCredits, normalize(stripVersion(song.artist)) + '|' + normalize(stripVersion(song.title)), id);
    if (!song.artist) register(id, videoDetails(song.title, ''));
    for (const video of song.videos) {
      owners.set(video.id, id);
      // Older imports may have copied lesson instructions into the title.
      // Re-read the version label without rewriting the saved card.
      if (video.label) {
        const credit = videoDetails(video.label, '');
        if (credit.artist) register(id, credit);
      }
    }
  }
  const unique = new Map<string, Track>();
  for (const track of tracks) if (!unique.has(track.id)) unique.set(track.id, track);
  const fresh = [...unique.values()].filter(track => {
    const owner = owners.get(track.id);
    if (owner) register(owner, track);
    return !owner;
  });
  const assigned = new Map<string, string>();
  // A saved card with no artist may match a credited version. Refuse that
  // fallback if the same playlist credits the title to different artists.
  const credits = new Map<string, Set<string>>();
  for (const track of fresh) {
    if (!track.artist) continue;
    const title = normalize(stripVersion(track.title));
    const artist = normalize(track.artist);
    index(credits, title, artist);
    if (!track.explicitCredit) index(credits, artist, title);
  }

  const pairs = new Map<string, string>();
  function match(title: string, artist: string) {
    const direct = artist + '|' + title;
    const reverse = title + '|' + artist;
    const assigned = pairs.get(direct) ?? pairs.get(reverse);
    if (assigned) return assigned;
    const exact = savedCredits.get(direct) ?? savedCredits.get(reverse) ?? aliases.get(direct) ?? aliases.get(reverse);
    if (exact) return exact.size === 1 ? [...exact][0] : undefined;
    const ids = titles.get(title);
    if (ids?.size !== 1) return;
    const [id] = ids;
    if (!artist) return id;
    const knownArtists = artists.get(id);
    if (!knownArtists) return credits.get(title)?.size === 1 ? id : undefined;
    // Allow initials only for a unique title and a full multi-word name.
    const initials = (name: string) => name.split(' ').map(word => word[0]).join('');
    for (const known of knownArtists) {
      if ((artist.length >= 3 && initials(known) === artist) ||
          (known.length >= 3 && initials(artist) === known)) return id;
    }
  }
  // Establish artist/title pairs before matching anonymous versions.
  // An explicit credit is stronger evidence than the order of a dash pair.
  const rank = (v: Track) => !v.artist ? 4 : v.category === 'Original' ? 0
    : v.explicitCredit ? 1 : v.category === 'Cover' ? 3 : 2;
  for (const track of [...fresh].sort((a, b) => rank(a) - rank(b))) {
    const title = normalize(stripVersion(track.title));
    const artist = normalize(track.artist);
    let id = match(title, artist);
    // A cover may read "Song - Artist" and the saved song may have no artist.
    // Require a distinctive multi-word title and a single possible credit.
    if (!id && !track.explicitCredit && artist.split(' ').length >= 3 && !titles.has(title)) {
      const candidates = titles.get(artist);
      if (candidates?.size === 1 && credits.get(artist)?.size === 1) {
        const [candidate] = candidates;
        if (!artists.has(candidate)) id = candidate;
      }
    }
    if (!id) {
      id = songId();
      targets.set(id, newSong(track));
    }
    if (artist) pairs.set(artist + '|' + title, id);
    register(id, track);
    assigned.set(track.id, id);
  }
  for (const track of fresh) choices.push({ track, target: assigned.get(track.id)! });
  return { targets, choices, existing, excluded: new Set(), known: tracks.length - fresh.length };
}

export function newSong(track: Track): Song {
  return { title: stripVersion(track.title), artist: track.artist, notes: '', bpm: track.bpm ?? 120,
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

export function groupTempo(choices: Choice[]) {
  return suggestedTempo(choices.map(c => c.track));
}

export function changesFor(plan: Plan): SongImport[] {
  const changes: SongImport[] = [];
  for (const [id, choices] of groups(plan)) {
    if (!id || plan.excluded.has(id)) continue;
    const videos: Video[] = choices.map(({ track: { id, category, label } }) => ({ id, category, label }));
    const song = plan.targets.get(id)!;
    const primary = song.videos.length ? song.primary : Math.max(0, videos.findIndex(v => v.category === 'Original'));
    const existing = plan.existing.has(id);
    const bpm = existing ? song.bpm : groupTempo(choices)?.bpm ?? 120;
    changes.push({ id, existing, song: { ...song, bpm, videos, primary } });
  }
  return changes;
}
