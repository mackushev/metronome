import { localDay, validSession, type Session } from './stats';

export const KINDS = ['Practice', 'Rehearsal', 'Lesson', 'Performance'] as const;
export type Kind = typeof KINDS[number];
export type Extension = 30 | 60 | 120;
interface Start {
  kind: Kind;
  day: string;
  startedAt: number;
  minutes: 60 | 120;
}
type Change = { sessionId: string; addMinutes: Extension } | { sessionId: string; finishedAt: number };
export type PracticeRecord = Session | Start | Change;
export interface TimedSession {
  id: string;
  kind: Kind;
  startedAt: number;
  end: number;
  finished: boolean;
}

export function startRecord(kind: Kind, minutes: 60 | 120, startedAt: number): Start {
  return { kind, minutes, startedAt, day: localDay(new Date(startedAt)) };
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

// Reconstruct only allowed fields. Local queue metadata must never be uploaded.
export function parseRecord(value: unknown): PracticeRecord | null {
  if (validSession(value)) return { day: value.day, seconds: value.seconds };
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  if (typeof r.sessionId === 'string' && /^[a-f0-9]{32}$/.test(r.sessionId)) {
    const { sessionId, addMinutes, finishedAt } = r;
    if (timestamp(finishedAt)) return { sessionId, finishedAt };
    if (addMinutes === 30 || addMinutes === 60 || addMinutes === 120) return { sessionId, addMinutes };
  }
  const { day, kind, minutes, startedAt } = r;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    && KINDS.includes(kind as Kind) && timestamp(startedAt) && (minutes === 60 || minutes === 120)) {
    return { day, kind: kind as Kind, minutes, startedAt };
  }
  return null;
}

// Immutable operations make replays idempotent and preserve concurrent extensions.
// Expiration is derived from the deadline, so it works even with every device closed.
export function timeline(records: Map<string, PracticeRecord>, now: number) {
  const completed = new Map<string, Session>();
  const starts: [string, Start][] = [];
  const changes = new Map<string, { minutes: number; stop: number }>();
  for (const [id, record] of records) {
    if ('seconds' in record) completed.set(id, record);
    else if ('startedAt' in record) starts.push([id, record]);
    else {
      const change = changes.get(record.sessionId) ?? { minutes: 0, stop: Infinity };
      if ('addMinutes' in record) change.minutes += record.addMinutes;
      else change.stop = Math.min(change.stop, record.finishedAt);
      changes.set(record.sessionId, change);
    }
  }
  // Two devices may both start before seeing each other. Keep one window,
  // with a stable tie breaker independent of snapshot arrival order.
  starts.sort(([a, x], [b, y]) => x.startedAt - y.startedAt || a.localeCompare(b));
  let latest: TimedSession | null = null;
  for (const [id, start] of starts) {
    const { startedAt, kind, minutes, day } = start;
    if (latest && startedAt < latest.end) continue;
    const change = changes.get(id);
    const deadline = startedAt + (minutes + (change?.minutes ?? 0)) * 60000;
    const finished = change !== undefined && Number.isFinite(change.stop);
    const end = Math.max(startedAt, Math.min(deadline, change?.stop ?? Infinity));
    latest = { id, kind, startedAt, end, finished };
    if (finished || end <= now) {
      completed.set(id, { day, seconds: Math.max(1, Math.round((end - startedAt) / 1000)) });
    }
  }
  const active = latest && !latest.finished && latest.end > now ? latest : null;
  return { completed, latest, active };
}

export function timeLeft(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0');
}
