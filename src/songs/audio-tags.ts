import { BPM_MAX, BPM_MIN } from '../state';
import { validCover } from './backing';

export interface AudioTags {
  title?: string;
  artist?: string;
  album?: string;
  bpm?: number;
  cover?: string;
}

function clean(value?: string) {
  return value?.replace(/\s+/g, ' ').trim().slice(0, 200);
}

// Only a small re-encoded raster thumbnail leaves the editor. Never use a
// URL or an image MIME type supplied by a tag as an image source.
async function thumbnail(bytes: Uint8Array) {
  const type = bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg'
    : bytes[0] === 137 && bytes[1] === 80 ? 'image/png'
    : bytes[0] === 71 && bytes[1] === 73 ? 'image/gif'
    : bytes[0] === 82 && bytes[1] === 73 ? 'image/webp' : '';
  if (!type || bytes.length > 12 * 1024 * 1024) return;
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d');
    if (!g) return;
    const scale = Math.min(1, 144 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.6, 0.4]) {
      const result = canvas.toDataURL('image/jpeg', quality);
      if (validCover(result)) return result;
    }
  } finally { URL.revokeObjectURL(url); }
}

export async function readMp3(file: Blob, signal: AbortSignal): Promise<AudioTags> {
  const tags: AudioTags = {};
  try {
    const { parseBlob, getArtist, getCover } = await import('music-metadata');
    signal.throwIfAborted();
    const data = await parseBlob(file.slice(0, file.size, 'audio/mpeg'), {
      signal, maxMemoryAllocation: 16 * 1024 * 1024, maxMetadataEntries: 2048,
    });
    tags.title = clean(data.common.title);
    tags.artist = clean(getArtist(data.common)) || clean(data.common.albumArtist);
    tags.album = clean(data.common.album);
    const bpm = data.common.bpm;
    if (bpm !== undefined && bpm >= BPM_MIN && bpm <= BPM_MAX) tags.bpm = Math.round(bpm);
    const picture = getCover(data);
    if (picture && !signal.aborted) tags.cover = await thumbnail(picture.data);
  } catch { /* Missing tags and damaged artwork must not block adding an audio file. */ }
  return tags;
}
