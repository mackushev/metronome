import { expect, it } from 'vitest';
import { parseRecord, startRecord, timeline, type PracticeRecord } from './sessions';

const now = new Date(2026, 0, 1, 14).getTime();
const a = 'a'.repeat(32);
const b = 'b'.repeat(32);

it('converges on one session for simultaneous starts and unordered changes', () => {
  const events: [string, PracticeRecord][] = [
    [a, startRecord('Practice', 60, now)],
    [b, startRecord('Lesson', 120, now)],
    ['extension1', { sessionId: a, addMinutes: 30 }],
    ['extension2', { sessionId: a, addMinutes: 60 }],
  ];
  for (const order of [events, [...events].reverse()]) {
    const records = new Map(order);
    expect(timeline(records, now).active?.id).toBe(a);
    expect(timeline(records, now).active?.end).toBe(now + 150 * 60000);
    expect(timeline(records, now + 200 * 60000).completed.size).toBe(1);
  }
});

it('keeps early finishes final and preserves historical playback totals', () => {
  const records = new Map<string, PracticeRecord>([
    ['legacy', { day: '2026-01-01', seconds: 45 }],
    [a, startRecord('Practice', 60, now)],
    ['stop', { sessionId: a, finishedAt: now + 30000 }],
    ['late stop', { sessionId: a, finishedAt: now + 60000 }],
    ['stale extension', { sessionId: a, addMinutes: 120 }],
    [b, startRecord('Rehearsal', 120, now + 31000)],
  ]);
  const { active, completed } = timeline(records, now + 60000);
  expect(active?.id).toBe(b);
  expect(completed.size).toBe(2);
  expect(completed.get(a)?.seconds).toBe(30);
  expect(completed.get('legacy')?.seconds).toBe(45);
});

it('validates record types and omits unrelated local fields', () => {
  const start = startRecord('Lesson', 60, now);
  expect(parseRecord({ ...start, owner: 'A', bpm: 180 })).toEqual(start);
  expect(parseRecord({ ...start, kind: 'other' })).toBeNull();
  expect(parseRecord({ ...start, minutes: 90 })).toBeNull();
  expect(parseRecord({ sessionId: a, addMinutes: 5 })).toBeNull();
  expect(parseRecord({ sessionId: b, finishedAt: -1 })).toBeNull();
});

it('keeps manual entries separate from the live timer and groups duplicate starts for removal', () => {
  const records = new Map<string, PracticeRecord>([
    [a, startRecord('Practice', 60, now)],
    [b, startRecord('Lesson', 60, now + 1000)],
    ['ext', { sessionId: a, addMinutes: 30 }],
    ['stop', { sessionId: b, finishedAt: now + 30000 }],
    ['manual', { kind: 'Rehearsal', day: '2026-01-01', seconds: 5400 }],
  ]);
  const history = timeline(records, now + 50000);
  expect(history.active?.id).toBe(a);
  expect([...history.completed.keys()]).toEqual(['manual']);
  expect(history.related.get(a)).toEqual(['ext', b, 'stop']);
});
