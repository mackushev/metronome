import { timestampLine, type Cue } from '../../shared/timestamps.ts';

export function readChapters(description = '') {
  const chapters: Cue[] = [];
  for (const raw of description.split(/\r?\n/)) {
    const cue = timestampLine(raw);
    if (!cue || cue.at <= (chapters.at(-1)?.at ?? -1) || (!cue.name && !cue.end)) continue;
    chapters.push({ ...cue, name: cue.name.slice(0, 80) || 'Part ' + (chapters.length + 1) });
    if (chapters.length === 150) break;
  }
  // An adjacent boundary already carries the same information.
  for (const [i, cue] of chapters.entries()) {
    if (cue.end === chapters[i + 1]?.at) delete cue.end;
  }
  return chapters.length >= 2 ? chapters : [];
}

// Never combine unrelated comments into an apparently coherent timeline.
export function commentChapters(comments: string[]) {
  let best: Cue[] = [];
  let score = 0;
  for (const text of comments) {
    const parts = readChapters(text);
    const ranges = parts.filter(c => c.end !== undefined).length;
    if (parts.length < 3 && !ranges) continue;
    const value = parts.length + 2 * ranges + Number(parts[0].at <= 10);
    if (value > score) {
      best = parts;
      score = value;
    }
  }
  return best;
}

export function durationSeconds(value = '') {
  const match = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value);
  if (!match) return;
  const [, days = '0', hours = '0', minutes = '0', seconds = '0'] = match;
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) || undefined;
}
