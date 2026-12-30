import { validArrangement, type Arrangement } from './structure';
import { validRefs, type Score, type ScoreRef } from './scores';
import { backingId, validBacking, validBeatSettings, validMix, type Backing, type BeatSettings, type Mix } from './backing';
import { BPM_MAX, BPM_MIN } from '../state';

export const categories = ['Original', 'Lesson', 'Drumless', 'Cover', 'Other'] as const;
export interface Video {
  id: string;
  category: typeof categories[number];
  label: string;
}
export interface SongLoop {
  video: string;
  a: number;
  b: number;
  name?: string;
  groove?: string;
  link?: string;
}
export interface PracticePatch {
  arrangements?: Record<string, Arrangement | null>;
  videoBeats?: Record<string, BeatSettings>;
  mixes?: Record<string, Mix>;
  loops?: Record<string, SongLoop | null>;
  grooves?: Record<string, string | null>;
  links?: Record<string, string | null>;
}
export interface Song {
  extensions?: {
    arrangements?: Record<string, Arrangement>;
    // Old clients discard the whole song for non-Groove Scribe URLs in grooves.
    links?: Record<string, string>;
    scores?: ScoreRef[];
    audio?: Backing[];
    mainAudio?: string;
    mixes?: Record<string, Mix>;
    videoBeats?: Record<string, BeatSettings>;
  };
  title: string;
  artist: string;
  notes: string;
  bpm: number;
  beats: number;
  unit: number;
  videos: Video[];
  primary: number;
  loops?: Record<string, SongLoop>;
  grooves?: Record<string, string>;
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
  forgetDrive?(): void;
  driveConnected?(uid: string): boolean;
  driveToken?(uid: string): Promise<string>;
  watchScores?(uid: string, next: (books: Score[], fromCache?: boolean) => void, error: (reason: unknown) => void): () => void;
  saveScore?(uid: string, score: Score): Promise<void>;
  changeScore?(uid: string, id: string, patch: { name: string } | { archived: boolean } | { cover: string } |
    { index: string[]; pages: number; searchVersion: number; cover?: string }): Promise<void>;
  watchOrder(uid: string, next: (ids: string[]) => void, error: (reason: unknown) => void): () => void;
  saveOrder(uid: string, ids: string[]): Promise<void>;
  updatePractice(uid: string, id: string, patch: PracticePatch): Promise<void>;
  playlistTokens?(uid: string): Promise<{ idToken: string; appToken: string }>;
  importSongs(uid: string, changes: SongImport[]): Promise<void>;
  checkAccess?(uid: string): Promise<string>;
  watch(uid: string, next: (songs: Map<string, Song>, cached: boolean) => void,
    error: (reason: unknown) => void): () => void;
  save(uid: string, id: string, song: Song): Promise<void>;
  remove(uid: string, id: string): Promise<void>;
}

export const videoId = /^[a-zA-Z0-9_-]{11}$/;
export const practiceId = /^[0-9]{13}-[a-f0-9]{32}$/;

let lastPracticeTime = 0;
export function newPracticeId() {
  // Keep the pasted order even for links added in a single millisecond.
  lastPracticeTime = Math.max(Date.now(), lastPracticeTime + 1);
  return lastPracticeTime + '-' + songId();
}

export function grooveUrl(input: string): string | null {
  try {
    const text = input.trim();
    const url = new URL(text.includes('://') ? text : 'https://' + text);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^www\./, '');
    if (host === 'gscribe.com') {
      const share = url.pathname.match(/^\/share\/([A-Za-z0-9_-]{1,256})\/?$/);
      return share ? 'https://gscribe.com/share/' + share[1] : null;
    }
    if (host !== 'mikeslessons.com' || !/^\/groove\/?$/.test(url.pathname)) return null;
    // Keep the original query intact. Groove Scribe encodes the score in it.
    url.protocol = 'https:';
    url.hostname = 'www.mikeslessons.com';
    url.pathname = '/groove/';
    return url.href.length <= 32768 ? url.href : null;
  } catch { return null; }
}

export function practiceUrl(input: string): string | null {
  const text = input.trim();
  if (!text || text.length > 32768 || /[\r\n\t\\]/.test(text)) return null;
  const absolute = /^https?:\/\/[^/]/i.test(text);
  // Accept pasted bare domains, but don't turn arbitrary text or other schemes into links.
  if (!absolute && !/^[^\s/:?#@]+\.[^\s/:?#@]+(?::\d+)?(?:[/?#]|$)/.test(text)) return null;
  try {
    const url = new URL(absolute ? text : 'https://' + text);
    if (!url.hostname || url.username || url.password || url.href.length > 32768) return null;
    return grooveUrl(url.href) ?? url.href;
  } catch { return null; }
}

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
  for (const group of [song.loops, song.grooves, song.extensions?.links]) {
    if (group !== undefined && (!group || typeof group !== 'object' || Array.isArray(group) ||
        !Object.keys(group).every(id => practiceId.test(id)))) return null;
  }
  if (!Object.values(song.grooves ?? {}).every(url => typeof url === 'string' && grooveUrl(url))) return null;
  if (!Object.values(song.extensions?.links ?? {}).every(url => typeof url === 'string' && practiceUrl(url))) return null;
  if (!Object.values(song.loops ?? {}).every(loop => loop && typeof loop.video === 'string' &&
      (videoId.test(loop.video) || backingId.test(loop.video)) && Number.isFinite(loop.a) && loop.a >= 0 && Number.isFinite(loop.b) &&
      Math.round(loop.b * 10) - Math.round(loop.a * 10) >= 2 &&
      (loop.name === undefined || (typeof loop.name === 'string' && loop.name.length <= 80)) &&
      (loop.link === undefined || (typeof loop.link === 'string' && practiceUrl(loop.link))) &&
      (loop.groove === undefined || (typeof loop.groove === 'string' && grooveUrl(loop.groove))))) return null;
  const ext = song.extensions;
  if (ext?.arrangements !== undefined && (!ext.arrangements || typeof ext.arrangements !== 'object' ||
      Array.isArray(ext.arrangements) || !Object.entries(ext.arrangements).every(([id, value]) =>
        (videoId.test(id) || backingId.test(id)) && validArrangement(value)))) return null;
  if (ext?.scores !== undefined && !validRefs(ext.scores)) return null;
  if (ext?.audio !== undefined && (!Array.isArray(ext.audio) || !ext.audio.every(validBacking) ||
      new Set(ext.audio.map(item => item.id)).size !== ext.audio.length)) return null;
  if (ext?.mainAudio && !ext.audio?.some(item => item.id === ext.mainAudio)) return null;
  if (ext?.mixes !== undefined && (!ext.mixes || typeof ext.mixes !== 'object' || Array.isArray(ext.mixes) ||
      !Object.entries(ext.mixes).every(([id, value]) => backingId.test(id) && validMix(value)))) return null;
  if (ext?.videoBeats !== undefined && (!ext.videoBeats || typeof ext.videoBeats !== 'object' || Array.isArray(ext.videoBeats) ||
      !Object.entries(ext.videoBeats).every(([id, value]) => videoId.test(id) && validBeatSettings(value)))) return null;
  return song;
}

export function tempo(song: Song) {
  return `${song.bpm} BPM · ${song.beats}/${song.unit}`;
}
