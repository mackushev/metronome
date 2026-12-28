import { detectTempo, tempoMarker, type TempoHint } from '../../shared/tempo';
import { requestMetadata, type Credentials } from './youtube-api';
import { videoUrl, type Video } from './model';

function categoryOf(text: string): Video['category'] {
  if (/\b(?:drum[ -]?less|no drums?|without drums?|drums? removed|minus drums?)\b|без (?:барабанов|ударных)/i.test(text)) return 'Drumless';
  if (/\b(?:lesson|tutorial|how to play|drum breakdown|masterclass)\b|разбор|урок/i.test(text)) return 'Lesson';
  if (/\bcover\b|кавер/i.test(text)) return 'Cover';
  return 'Original';
}

// oEmbed identifies the uploader and video, not structured song credits.
// Keep the full video title as the version label and suggest editable fields.
export function videoDetails(rawTitle: string, channel: string, hint?: TempoHint) {
  const label = rawTitle.trim().slice(0, 200);
  const category = categoryOf(label);
  const tempo = hint ?? detectTempo(rawTitle);
  const meter = /(?<![\d/])([1-9]|1[0-6])\s*\/\s*(2|4|8|16)(?![\d/])/;
  const time = label.match(meter);
  const clean = label
    .replace(/[(\[]([^()[\]]*)[)\]]/g, (whole, part: string) =>
      categoryOf(part) !== 'Original' || /\b(official|video|audio|lyrics?|remaster(?:ed)?|hd|4k)\b/i.test(part) ||
        tempoMarker.test(part) || meter.test(part) ? '' : whole)
    .replace(tempoMarker, '').replace(meter, '')
    .replace(/\s+[|•]\s+.*$/, '')
    .replace(/\s+[-–—]\s+(?:(?:drum[s]?\s*)?(?:cover|lesson|tutorial)|drumless|official (?:music )?video|разбор|кавер).*$/i, '')
    .replace(/\s+[-–—|]\s*$/, '').trim();
  const pair = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const official = channel.match(/^(.+?)(?:\s+-\s+Topic|VEVO)$/i);
  const artist = pair?.[1] ?? official?.[1] ?? '';
  return {
    label, category, channel: channel.trim().slice(0, 200),
    title: pair?.[2]?.trim() || clean || label, artist: artist.trim().slice(0, 200),
    bpm: tempo?.bpm, bpmSource: tempo?.source,
    beats: time ? Number(time[1]) : undefined,
    unit: time ? Number(time[2]) : undefined,
  };
}

// A lesson may use a slower practice tempo. Prefer the original when available.
export function suggestedTempo(versions: ReturnType<typeof videoDetails>[]) {
  const candidates = versions.filter(v => v.bpm !== undefined);
  const originals = candidates.filter(v => v.category === 'Original');
  const best = originals.length ? originals : candidates;
  return best.length && best.every(v => v.bpm === best[0].bpm) ? best[0] : undefined;
}

export async function fetchVideoDetails(id: string, signal: AbortSignal, credentials?: Credentials) {
  if (credentials) {
    try {
      const response = await requestMetadata({ video: id }, await credentials(), signal);
      if (response.ok) {
        const item = (await response.json()).items?.[0];
        if (item?.id === id && item.title?.trim()) return videoDetails(item.title, item.channel ?? '', item.tempo);
      }
    } catch {
      signal.throwIfAborted();
    }
  }
  // Single links can still use the public title if enhanced metadata is unavailable.
  const endpoint = new URL('https://www.youtube.com/oembed');
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('url', videoUrl(id));
  const result = await fetch(endpoint, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!result.ok) throw new Error('YouTube metadata unavailable');
  const data = await result.json();
  if (typeof data?.title !== 'string' || !data.title.trim()) throw new Error('Missing video title');
  return videoDetails(data.title, typeof data.author_name === 'string' ? data.author_name : '');
}
