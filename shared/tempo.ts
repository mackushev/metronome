export interface TempoHint {
  bpm: number;
  source: 'title' | 'description' | 'tags';
}

// Require an explicit tempo marker. Bare numbers can be dates, positions,
// chapter timestamps, or percentages in a slowed-down lesson.
const number = String.raw`(\d{2,3}(?:[.,]\d{1,2})?)`;
const bpm = String.raw`(?:b\.?p\.?m\.?|beats? per minute|бпм|уд(?:аров|ара)?\.?\s*(?:\/|в)\s*мин(?:уту)?\.?)`;
const prefix = String.raw`(?:b\.?p\.?m\.?|бпм|tempo(?: is)?|темп(?: песни| трека)?|♩|𝅘𝅥)`;
export const tempoMarker = new RegExp(
  String.raw`(?<![\p{L}\d.,])(?:${number}\s*[-–]?\s*${bpm}|${prefix}\s*[:=~–—-]?\s*${number}(?:\s*${bpm})?)(?![\p{L}\d%]|[.,:]\d)`, 'iu');

export function detectTempo(title: string, description = '', tags: string[] = []): TempoHint | undefined {
  for (const [source, text] of [['title', title], ['description', description], ['tags', tags.join('\n')]] as const) {
    const values = new Set<number>();
    const clean = text.replace(/https?:\/\/\S+/gi, ' ').replace(/\b(?:\d{1,2}:){1,2}\d{2}\b/g, ' ');
    for (const match of clean.matchAll(new RegExp(tempoMarker.source, 'giu'))) {
      const before = clean.slice(Math.max(0, match.index - 16), match.index);
      const after = clean.slice(match.index + match[0].length, match.index + match[0].length + 16);
      if (/\d\s*(?:[-–—/]|to|до)\s*$/i.test(before) || /^\s*(?:[-–—/]|to|до)\s*\d/i.test(after)) continue;
      const value = Number((match[1] ?? match[2]).replace(',', '.'));
      if (value >= 20 && value <= 300) values.add(Math.round(value));
    }
    if (values.size > 1) return;
    if (values.size === 1) return { bpm: [...values][0], source };
  }
}
