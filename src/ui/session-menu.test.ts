// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PracticeLog } from '../practice/log';
import { bindSessionMenu } from './session-menu';

const minute = 60_000;
const start = new Date(2026, 0, 1, 23, 45).getTime();
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!;
const open = () => button('#session-toggle').click();
const panel = () => document.getElementById('session-panel')!;
const remaining = () => document.getElementById('session-time')!.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  vi.stubGlobal('localStorage', Object.create({
    getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
    setItem(this: Record<string, string>, key: string, value: string) { this[key] = value; },
    removeItem(this: Record<string, string>, key: string) { delete this[key]; },
  }));
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('starts any type directly without playback and finishes at the actual elapsed time', () => {
  const log = new PracticeLog();
  const menu = bindSessionMenu(log);
  open();
  expect(panel().querySelectorAll('#session-options button')).toHaveLength(8);
  button('[aria-label="Rehearsal, 2h"]').click();
  expect(remaining()).toBe('2:00');
  expect(panel().hidden).toBe(true);
  vi.advanceTimersByTime(75 * minute);
  menu.onPlay();
  expect(panel().hidden).toBe(true);
  expect(remaining()).toBe('0:45');
  open();
  expect(document.getElementById('session-title')!.textContent).toBe('Rehearsal');
  button('#session-finish').click();
  expect(log.history.active).toBeNull();
  expect([...log.sessions.values()]).toEqual([{ day: '2026-01-01', kind: 'Rehearsal', startedAt: start, seconds: 4500 }]);
  expect(new PracticeLog().sessions.size).toBe(1);
});

it('starts at the first Play when confirmed, and extends the same session at expiry', () => {
  const log = new PracticeLog();
  const menu = bindSessionMenu(log);
  menu.onPlay();
  vi.advanceTimersByTime(2 * minute);
  menu.onPlay();
  button('[aria-label="Lesson, 1h"]').click();
  expect(remaining()).toBe('0:58');
  const id = log.history.active!.id;
  vi.advanceTimersByTime(58 * minute);
  expect(panel().hidden).toBe(false);
  expect(document.getElementById('session-summary')!.textContent).toBe('Session complete');
  expect(log.sessions.size).toBe(1);
  button('[data-add="30"]').click();
  expect(log.history.active!.id).toBe(id);
  expect(remaining()).toBe('0:30');
  open();
  button('[data-add="60"]').click();
  open();
  button('[data-add="120"]').click();
  expect(remaining()).toBe('3:30');
  vi.advanceTimersByTime(210 * minute);
  button('#session-finish').click();
  expect([...log.sessions.values()]).toEqual([{ day: '2026-01-01', kind: 'Lesson', startedAt: start, seconds: 270 * 60 }]);
});

it('expires the suggestion without registering or repeating it', () => {
  const log = new PracticeLog();
  const menu = bindSessionMenu(log);
  menu.onPlay();
  vi.advanceTimersByTime(3 * minute - 1);
  expect(panel().hidden).toBe(false);
  vi.advanceTimersByTime(1);
  expect(panel().hidden).toBe(true);
  menu.onPlay();
  expect(panel().hidden).toBe(true);
  expect(log.history.latest).toBeNull();
  open();
  button('[aria-label="Performance, 1h"]').click();
  expect(log.history.active?.startedAt).toBe(start + 3 * minute);
});

it('restores a running session and counts a closed-app timeout without another prompt', () => {
  const log = new PracticeLog();
  bindSessionMenu(log);
  open();
  button('[aria-label="Practice, 1h"]').click();
  vi.setSystemTime(start + 20 * minute);
  expect(new PracticeLog().history.active?.end).toBe(start + 60 * minute);
  vi.setSystemTime(start + 180 * minute);
  const restored = new PracticeLog();
  expect(restored.history.active).toBeNull();
  expect([...restored.sessions.values()]).toEqual([{ day: '2026-01-01', kind: 'Practice', startedAt: start, seconds: 3600 }]);
});
