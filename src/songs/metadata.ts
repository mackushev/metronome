import { BPM_MAX, BPM_MIN } from '../state';
import { videoUrl, type Video } from './model';

function categoryOf(text: string): Video['category'] {
  if (/\b(?:drum[ -]?less|no drums?|without drums?|drums? removed|minus drums?)\b|без (?:барабанов|ударных)/i.test(text)) return 'Drumless';
  if (/\b(?:lesson|tutorial|how to play|drum breakdown|masterclass)\b|разбор|урок/i.test(text)) return 'Lesson';
  if (/\bcover\b|кавер/i.test(text)) return 'Cover';
  return 'Original';
}

// oEmbed identifies the uploader and video, not structured song credits.
// Keep the full video title as the version label and suggest editable fields.
export function videoDetails(rawTitle: string, channel: string) {
  const label = rawTitle.trim().slice(0, 200);
  const category = categoryOf(label);
  const tempo = /\b(\d{2,3})\s*bpm\b|\bbpm\s*[:=]?\s*(\d{2,3})\b/i;
  const meter = /(?<![\d/])([1-9]|1[0-6])\s*\/\s*(2|4|8|16)(?![\d/])/;
  const speed = label.match(tempo);
  const bpm = Number(speed?.[1] ?? speed?.[2]);
  const time = label.match(meter);
  const clean = label
    .replace(/[(\[]([^()[\]]*)[)\]]/g, (whole, part: string) =>
      categoryOf(part) !== 'Original' || /\b(official|video|audio|lyrics?|remaster(?:ed)?|hd|4k)\b/i.test(part) ||
        tempo.test(part) || meter.test(part) ? '' : whole)
    .replace(tempo, '').replace(meter, '')
    .replace(/\s+[|•]\s+.*$/, '')
    .replace(/\s+[-–—]\s+(?:(?:drum[s]?\s*)?(?:cover|lesson|tutorial)|drumless|official (?:music )?video|разбор|кавер).*$/i, '')
    .replace(/\s+[-–—|]\s*$/, '').trim();
  const pair = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const official = channel.match(/^(.+?)(?:\s+-\s+Topic|VEVO)$/i);
  const artist = pair?.[1] ?? official?.[1] ?? '';
  return {
    label, category, channel: channel.trim().slice(0, 200),
    title: pair?.[2]?.trim() || clean || label, artist: artist.trim().slice(0, 200),
    bpm: bpm >= BPM_MIN && bpm <= BPM_MAX ? bpm : undefined,
    beats: time ? Number(time[1]) : undefined,
    unit: time ? Number(time[2]) : undefined,
  };
}

export async function fetchVideoDetails(id: string, signal: AbortSignal) {
  const endpoint = new URL('https://www.youtube.com/oembed');
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('url', videoUrl(id));
  const result = await fetch(endpoint, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!result.ok) throw new Error('YouTube metadata unavailable');
  const data = await result.json();
  if (typeof data?.title !== 'string' || !data.title.trim()) throw new Error('Missing video title');
  return videoDetails(data.title, typeof data.author_name === 'string' ? data.author_name : '');
}
