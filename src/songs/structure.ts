import { timestampLine, validCues, type Cue } from '../../shared/timestamps';
import type { Song } from './model';

export interface Arrangement {
  // A saved choice freezes a copy. Editing or removing another version never
  // moves this recording's boundaries. An absent choice follows suggestions.
  source?: string;
  marks?: Cue[];
  offset?: number;
  start?: number;
  end?: number;
  bypass?: boolean;
  duration?: number;
}

export function validArrangement(a: Arrangement) {
  return !!a && typeof a === 'object' && !Array.isArray(a) &&
    (a.source === undefined || (typeof a.source === 'string' && a.source.length <= 100)) &&
    (a.marks === undefined || validCues(a.marks)) &&
    (a.offset === undefined || Number.isFinite(a.offset)) &&
    (a.duration === undefined || (Number.isFinite(a.duration) && a.duration > 0)) &&
    (a.start === undefined || (Number.isFinite(a.start) && a.start >= 0)) &&
    (a.end === undefined || (Number.isFinite(a.end) && a.end >= (a.start ?? 0) + 0.2)) &&
    (a.bypass === undefined || typeof a.bypass === 'boolean');
}

export function parseMarks(text: string, duration: number) {
  if (!duration) throw new Error('Play the track once to load its duration.');
  const lines = text.split(/\r?\n/);
  const items: Cue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!/\d+:\d/.test(raw) || /https?:\/\//i.test(raw)) continue;
    const mark = timestampLine(raw);
    const prefix = 'Check line ' + (i + 1) + '. ';
    if (!mark) throw new Error(prefix + 'Use 0:32 Verse or 0:32–0:48 Verse.');
    if (!mark.name) {
      // Copying a chapter list can put the time and label on separate lines.
      const next = lines[i + 1]?.trim();
      mark.name = next && !/\d+:\d|https?:|^```/.test(next) ? next : 'Part ' + (items.length + 1);
    }
    if (mark.name.length > 80) throw new Error(prefix + 'Use a name up to 80 characters.');
    const ticks = Math.round(mark.at * 10);
    const previous = items.at(-1);
    if ((mark.end ?? 0) > duration || Math.round(duration * 10) - ticks < 2 ||
        (previous && ticks - Math.round(previous.at * 10) < 2)) {
      throw new Error(prefix + 'Keep times in order and inside the track.');
    }
    items.push(mark);
  }
  if (!items.length) throw new Error('Paste a chapter list or named time ranges.');
  if (items.length > 150) throw new Error('Use up to 150 timestamps.');
  return items;
}

export function ranges(marks: Cue[], duration: number, offset = 0) {
  const limit = duration || Infinity;
  return marks.flatMap(({ at, end, name }, i) => {
    const a = Math.max(0, at + offset);
    const b = Math.min(limit, (end ?? marks[i + 1]?.at ?? Infinity) + offset);
    return Math.round(b * 10) - Math.round(a * 10) >= 2 ? [{ a, b, name, index: i }] : [];
  });
}

// Only act on explicit cues. An instrumental intro/outro is part of the song.
export function suggestedBounds(marks: Cue[], duration: number, offset = 0) {
  const sections = ranges(marks, duration, offset);
  const first = sections[0];
  const last = sections.at(-1);
  if (!first || !last || !duration) return;
  const start = /^(?:song starts?|music starts?|start of song|начало песни|начало музыки)$/i.test(first.name)
    ? first.a : /^(?:talking|spoken intro|intro talk|welcome speech|разговор|вступительная речь)$/i.test(first.name)
      ? first.b : 0;
  const end = /^(?:end of song|song ends?|closing remarks|outro talk|конец песни|заключительное слово)$/i.test(last.name)
    ? last.a : duration;
  if ((!start && end === duration) || end - start < 0.2) return;
  return { start, end };
}

export interface Metadata { chapters?: Cue[]; comments?: Cue[]; duration?: number }
export interface Choice { label: string; marks: Cue[]; badge: string }

// Only suggest transfers within this song. Duration is a ranking signal, never
// a justification for stretching time or treating a lesson as a performance.
export function suggestions(song: Song, id: string, duration: number, read: (id: string) => Metadata) {
  const options: Choice[] = [];
  const own = read(id);
  if (own.chapters?.length) options.push({ label: 'YouTube description', marks: own.chapters, badge: 'YouTube' });
  if (own.comments?.length && (!duration || own.comments.every(m => m.at < duration && (!m.end || m.end <= duration)))) {
    options.push({ label: 'YouTube comment', marks: own.comments, badge: 'Comment' });
  }
  const sources = [...song.videos, ...(song.extensions?.audio ?? [])];
  const lesson = (s: typeof sources[number]) => 'category' in s && s.category === 'Lesson';
  const current = sources.find(s => s.id === id);
  if (!current || lesson(current) || !duration) return options;
  const main = song.extensions?.mainAudio ?? song.videos[song.primary]?.id;
  const matches = [];
  for (const [index, source] of sources.entries()) {
    if (source.id === id || lesson(source)) continue;
    const meta = read(source.id);
    const saved = song.extensions?.arrangements?.[source.id];
    const length = meta.duration || saved?.duration;
    if (!length) continue;
    const delta = Math.abs(duration - length);
    if (delta > Math.min(30, Math.max(5, duration * 0.1))) continue;
    const named = Object.values(song.loops ?? {}).filter(l => l.video === source.id && l.name)
      .sort((a, b) => a.a - b.a).map(l => ({ at: l.a, end: l.b, name: l.name! }));
    const raw = saved?.marks ?? (named.length >= 2 && validCues(named) ? named :
      meta.chapters?.length ? meta.chapters : meta.comments);
    if (!raw?.length) continue;
    const marks = ranges(raw, length, saved?.offset).map(({ a, b, name, index }) => ({
      at: a, name, ...(raw[index].end !== undefined ? { end: b } : {}),
    }));
    if (marks.length < 2 || !validCues(marks)) continue;
    const type = 'category' in source ? source.category : 'Audio';
    const time = Math.floor(length / 60) + ':' + String(Math.floor(length % 60)).padStart(2, '0');
    const label = '#' + (index + 1) + ' ' + type + ' · ' + time + (source.label ? ' · ' + source.label : '');
    matches.push({ delta, primary: source.id === main, label: label.slice(0, 100), marks, badge: 'Version' });
  }
  matches.sort((a, b) => a.delta - b.delta || Number(b.primary) - Number(a.primary));
  return [...options, ...matches];
}
