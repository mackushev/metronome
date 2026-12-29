// Named timestamps can precede or follow the title. A time range contributes
// its start, as chapter ends are calculated from the next chapter or duration.
export function readChapters(description = '') {
  const chapters: { at: number; name: string }[] = [];
  const clean = (s: string) => s.replace(/^[\s|:–—·\-()[\]]+|[\s|:–—·\-()[\]]+$/g, '');
  for (const raw of description.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:[-*•▶]|\d+[.)])\s+/, '');
    if (/https?:\/\//i.test(line)) continue;
    const time = line.match(/(?<![\d:])(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?!\d|:\d)/);
    if (!time || (time[1] && +time[2] >= 60)) continue;
    const at = Number(time[1] || 0) * 3600 + Number(time[2]) * 60 + Number(time[3]);
    const before = clean(line.slice(0, time.index).replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, ''));
    const suffix = line.slice(time.index! + time[0].length);
    const after = clean(suffix.replace(/^\s*[-–—]\s*(?:\d{1,2}:)?\d{1,3}:[0-5]\d/, ''));
    if (!!before === !!after || at <= (chapters.at(-1)?.at ?? -1)) continue;
    const name = before || after;
    if (/\d+:\d\d/.test(name)) continue;
    chapters.push({ at, name: name.slice(0, 80) });
  }
  return chapters.length >= 2 ? chapters : [];
}
