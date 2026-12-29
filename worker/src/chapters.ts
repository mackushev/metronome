// Accept timestamp lists in either order ("0:10 Verse" or "Verse – 0:10").
// Ignore isolated mentions of a time in prose and never return the description.
export function readChapters(description = '') {
  const chapters: { at: number; name: string }[] = [];
  for (const raw of description.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:[-*•▶]|\d+[.)])\s+/, '');
    const time = line.match(/\b(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\b/);
    if (!time || (time[1] && +time[2] >= 60)) continue;
    const at = Number(time[1] || 0) * 3600 + Number(time[2]) * 60 + Number(time[3]);
    const clean = (s: string) => s.replace(/^[\s|:–—·\-()[\]]+|[\s|:–—·\-()[\]]+$/g, '');
    const before = clean(line.slice(0, time.index));
    const after = clean(line.slice(time.index! + time[0].length));
    if (!!before === !!after || at <= (chapters.at(-1)?.at ?? -1)) continue;
    const name = before || after;
    if (/https?:\/\/|\d+:\d\d/.test(name)) continue;
    chapters.push({ at, name: name.slice(0, 80) });
  }
  return chapters.length >= 2 ? chapters : [];
}
