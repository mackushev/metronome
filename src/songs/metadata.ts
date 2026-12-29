import { detectTempo, tempoMarker, type TempoHint } from '../../shared/tempo';
import { rememberChapters, requestMetadata, type Credentials } from './youtube-api';
import { videoUrl, type Video } from './model';

function categoryOf(text: string): Video['category'] {
  if (/\b(?:drum[ -]?less|no drums?|without drums?|drums? removed|minus drums?)\b|без (?:барабанов|ударных)/i.test(text)) return 'Drumless';
  if (/\b(?:lesson|tutorial|how to play|drum breakdown|masterclass|lessons)\b|разбор|урок|как (?:играть|сыграть)/i.test(text)) return 'Lesson';
  if (/\bcover\b|кавер/i.test(text)) return 'Cover';
  return 'Original';
}

// These labels describe the arrangement or the lesson, not the composition.
// Keep meaningful parentheticals such as "(Part 2)" in the title.
const notation = /\b(?:drums? (?:score|notation|transcription|tabs?|sheet music)|sheet music|drum chart)\b|партия ударных|ноты для барабанов/i;

export function stripVersion(text: string) {
  const clean = text
    .replace(/\s*[(\[]([^()[\]]*)[)\]]/g, (whole, part: string) =>
      notation.test(part) || /^(?:live\b|acoustic\b|concert\b|official\b|original\b|концерт|лайв)/i.test(part) ? '' : whole)
    .replace(/\s+[-–—|]\s+(?:live\b|acoustic\b|концерт|лайв).*$/i, '')
    .replace(/\s+(?:(?:trinity|rockschool|rock & pop)\s+)?grade\s+\d+\s+(?:drums?|drum kit)\b.*$/i, '')
    .replace(/\s+(?:drums?\s+)?(?:партия ударных|ноты для барабанов|drum (?:score|chart|notation|sheet music))\s*$/i, '')
    .replace(/\s+(?:(?:drum[s]?\s*)?(?:cover|tutorial|lesson)|drumless|без барабанов|кавер|разбор)\s*$/i, '')
    .trim();
  return clean || text;
}

function credits(raw: string, channel: string) {
  // Localized YouTube titles can put the artist after the lesson marker.
  // Read that credit before removing trailing version descriptions.
  const lesson = raw.match(/^(?:как (?:играть|сыграть)|how to play)\s+(.+?)\s+[-–—|]\s+(?:урок|разбор|(?:drums?\s+)?(?:lesson|tutorial))[^|–—-]*\s+[-–—|]\s+(.+?)(?:\s+[|•]\s+.*)?$/i);
  const text = raw
    .replace(/\s+[|•]\s+.*$/, '')
    .replace(/\s+[-–—]\s+(?:(?:drum[s]?\s*)?(?:cover|lesson|tutorial)|drumless|official (?:music )?video|разбор|кавер).*$/i, '')
    .replace(/\s+[-–—|]\s*$/, '').trim();
  const cover = text.match(/^([^-–—|]+?)\s+drums? (?:cover|tutorial|lesson)\s+(?:by\s+)?([^|–—-]+)$/i);
  const quoted = text.match(/["“«]([^"”»]+)["”»]\s+by\s+(.+)$/i);
  const named = lesson ?? quoted ?? (cover && !/^(?:with|by|on|featuring|ft\.?|\/)/i.test(cover[2]) ? cover : null);
  if (named) return { title: named[1].trim(), artist: named[2].trim(), explicit: true };
  const clean = stripVersion(text)
    .replace(/^[★☆\s]+|[★☆\s]+$/g, '')
    .replace(/^(?:как (?:играть|сыграть)|how to play)\s+/i, '');
  const pair = clean.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const official = channel.match(/^(.+?)(?:\s+-\s+Topic|VEVO)$/i);
  return { title: pair?.[2]?.trim() || clean, artist: pair?.[1]?.trim() || official?.[1] || '', explicit: false };
}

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
        notation.test(part) || tempoMarker.test(part) || meter.test(part) ? '' : whole)
    .replace(tempoMarker, '').replace(meter, '')
    .replace(/\s+[★☆]\s+(?:free\s+)?(?:video\s+)?drum lesson.*$/i, '').trim();
  const credit = credits(clean || label, channel);
  return {
    label, category, channel: channel.trim().slice(0, 200),
    title: credit.title || label, artist: credit.artist.slice(0, 200), explicitCredit: credit.explicit,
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
        if (item?.id === id && item.title?.trim()) {
          rememberChapters(id, item.chapters);
          return videoDetails(item.title, item.channel ?? '', item.tempo);
        }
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
