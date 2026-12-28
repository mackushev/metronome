import { BPM_MAX, BPM_MIN, type Settings } from '../state';

export const categories = ['Original', 'Lesson', 'Drumless', 'Cover', 'Other'] as const;
export interface Video {
  id: string;
  category: typeof categories[number];
  label: string;
}
export interface Song {
  title: string;
  artist: string;
  notes: string;
  bpm: number;
  beats: number;
  unit: number;
  videos: Video[];
  primary: number;
}

export interface SongImport {
  id: string;
  song: Song;
  existing: boolean;
}

export function songId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface SongCloud {
  playlistTokens?(uid: string): Promise<{ idToken: string; appToken: string }>;
  importSongs(uid: string, changes: SongImport[]): Promise<void>;
  checkAccess?(uid: string): Promise<string>;
  watch(uid: string, next: (songs: Map<string, Song>, cached: boolean) => void,
    error: (reason: unknown) => void): () => void;
  save(uid: string, id: string, song: Song): Promise<void>;
  remove(uid: string, id: string): Promise<void>;
}

export const videoId = /^[a-zA-Z0-9_-]{11}$/;

function youtubeUrl(input: string) {
  try {
    const value = input.trim();
    const url = new URL(value.includes('://') ? value : 'https://' + value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^www\./, '');
    if (!['youtu.be', 'm.youtube.com', 'music.youtube.com', 'youtube.com', 'youtube-nocookie.com'].includes(host)) return null;
    return { host, path: url.pathname.replace(/\/$/, ''), params: url.searchParams };
  } catch {
    return null;
  }
}

export function youtubeId(input: string): string | null {
  const url = youtubeUrl(input);
  if (!url) return null;
  const { host, path, params } = url;
  const id = host === 'youtu.be' ? path.slice(1) : path === '/watch' ? params.get('v')
    : path.match(/^\/(?:shorts|embed|live)\/([^/]+)$/)?.[1];
  return id && videoId.test(id) ? id : null;
}

export function playlistId(input: string): string | null {
  const url = youtubeUrl(input);
  if (!url || (!['/playlist', '/embed/videoseries'].includes(url.path) && !youtubeId(input))) return null;
  const id = url.params.get('list');
  return id && /^[a-zA-Z0-9_-]{2,128}$/.test(id) ? id : null;
}

export function videoUrl(id: string) {
  return 'https://www.youtube.com/watch?v=' + id;
}

// Firestore rules validate the document envelope. Validate every array item
// here as well, including snapshots restored from the local cache.
export function parseSong(raw: unknown): Song | null {
  const song = raw as Song;
  if (!song || typeof song.title !== 'string' || !song.title.trim() || song.title.length > 200 ||
      typeof song.artist !== 'string' || song.artist.length > 200 ||
      typeof song.notes !== 'string' || song.notes.length > 10000 ||
      !Number.isInteger(song.bpm) || song.bpm < BPM_MIN || song.bpm > BPM_MAX ||
      !Number.isInteger(song.beats) || song.beats < 1 || song.beats > 16 ||
      ![2, 4, 8, 16].includes(song.unit) || !Array.isArray(song.videos) ||
      !Number.isInteger(song.primary) || song.primary < 0 || song.primary >= Math.max(1, song.videos.length) ||
      !song.videos.every(v => v && typeof v.id === 'string' && videoId.test(v.id) &&
        categories.includes(v.category) && typeof v.label === 'string' && v.label.length <= 200)) return null;
  return song;
}

export function songClick(base: Settings, song: Song): Settings {
  return {
    ...base, bpm: song.bpm, beats: song.beats, subdivision: 1, mutedSubs: [], voiceCount: false,
    beatStates: Array.from({ length: song.beats }, (_, i) => i ? 'normal' : 'accent'),
    gapClick: { ...base.gapClick, enabled: false },
    trainer: { ...base.trainer, enabled: false },
  };
}

export function tempo(song: Song) {
  return `${song.bpm} BPM · ${song.beats}/${song.unit}`;
}
