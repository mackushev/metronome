type Fragment = { str: string; hasEOL?: boolean; height?: number } | { type: string };

// Music fonts often emit hundreds of glyphs before the headline in PDF stream order.
// Consider the entire page, then spend the limited search excerpt on title-like lines.
export function pageSummary(items: Fragment[], bookmark: string, limit: number) {
  const candidates = new Map<string, number>();
  let line = '', height = 0;
  function flush() {
    const value = line.replace(/[\u0000-\u001f\s]+/g, ' ').trim();
    const size = height;
    line = '';
    height = 0;
    if (!value || /copyright|all rights reserved|prepared exclusively|powered by tcpdf|@\S+\./i.test(value)) return;
    const words = value.match(/\p{L}{2,}/gu) ?? [];
    const letters = words.join('').length;
    if (!letters && !/(?:\p{L}\s+){3,}\p{L}/u.test(value)) return;
    const headline = words.length >= 2 && words.length <= 10 && value.length <= 85;
    const caps = words.filter(w => /^\p{Lu}/u.test(w)).length;
    const score = Math.min(32, size) + Math.min(1, letters / value.length) * 8 +
      (headline ? 10 : 0) + (caps >= 2 && caps >= words.length / 2 ? 10 : 0) -
      (value.length > 110 ? 12 : 0);
    candidates.set(value, Math.max(candidates.get(value) ?? -Infinity, score));
  }
  for (const item of items) {
    if (!('str' in item)) continue;
    if (item.str.trim()) {
      if (line && item.height && height && Math.abs(item.height - height) > height * 0.4) flush();
      line += (line ? ' ' : '') + item.str;
      height = Math.max(height, item.height || 0);
    }
    if (item.hasEOL) flush();
  }
  flush();

  let summary = bookmark;
  for (const [value] of [...candidates].sort((a, b) => b[1] - a[1])) {
    if (summary.length >= limit) break;
    if (!summary.includes(value)) summary += (summary ? ' ' : '') + value;
  }
  return summary.slice(0, limit);
}
