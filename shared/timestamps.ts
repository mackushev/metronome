// The same format is used in video descriptions, comments and pasted notes.
// An explicit end belongs to that demonstration, even if the next one starts later.
export interface Cue { at: number; name: string; end?: number }

const stamp = /(?<![\d:])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:[.,](\d{1,3}))?(?!\d|:\d)/g;
const clean = (s: string) => s.replace(/^[\s|:–—·\-()[\]*]+|[\s|:–—·\-()[\]*]+$/g, '');

export function timestampLine(raw: string): Cue | undefined {
  const line = raw.trim().replace(/^(?:[-*•▶]|\d+[.)])\s+/, '')
    .replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '');
  if (/https?:\/\//i.test(line)) return;
  const times = [...line.matchAll(stamp)];
  if (!times.length || times.length > 2 || times.some(t => t[1] && +t[2] >= 60)) return;
  const seconds = (m: RegExpMatchArray) =>
    Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number('0.' + (m[4] || 0));
  const [first, last] = times;
  if (last && !/^\s*(?:[-–—→]|-->|to)\s*$/i.test(line.slice(first.index! + first[0].length, last.index))) return;
  const before = clean(line.slice(0, first.index));
  const final = last ?? first;
  const after = clean(line.slice(final.index! + final[0].length));
  if (before && after) return;
  const at = seconds(first);
  const name = before || after;
  if (!last) return { at, name };
  const end = seconds(last);
  if (Math.round(end * 10) - Math.round(at * 10) >= 2) return { at, end, name };
}

export function validCues(data: unknown): data is Cue[] {
  return Array.isArray(data) && data.length <= 150 && data.every((item, index) =>
    Number.isFinite(item?.at) && item.at >= 0 && (!index || item.at > data[index - 1].at) &&
    (item.end === undefined || (Number.isFinite(item.end) && item.end > item.at)) &&
    typeof item.name === 'string' && item.name.length <= 80 && !!item.name.trim());
}
