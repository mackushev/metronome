export interface Session {
  day: string;
  seconds: number;
}

export function localDay(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function completedSession(day: string, start: number | null, end: number | null): Session | null {
  if (start === null || end === null || end <= start) return null;
  return { day, seconds: Math.max(1, Math.round(end - start)) };
}

export function validSession(value: unknown): value is Session {
  const s = value as Session | null;
  return typeof s?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.day)
    && Number.isSafeInteger(s.seconds) && s.seconds > 0;
}

export function totals(sessions: Iterable<Session>, day: string) {
  const today = { count: 0, seconds: 0 };
  const all = { count: 0, seconds: 0 };
  for (const session of sessions) {
    all.count++;
    all.seconds += session.seconds;
    if (session.day === day) {
      today.count++;
      today.seconds += session.seconds;
    }
  }
  return { today, all };
}

export function duration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (hours) return `${hours}h ${minutes}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
