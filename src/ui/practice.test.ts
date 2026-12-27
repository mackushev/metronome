// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { Account, PracticeCloud } from '../practice/log';
import { localDay } from '../practice/stats';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock('../practice/firebase');
  vi.resetModules();
});

async function setup() {
  // Keep the practice log isolated even when Node exposes persistent Web Storage.
  vi.stubGlobal('localStorage', Object.create({
    getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
    setItem(this: Record<string, string>, key: string, value: string) { this[key] = value; },
    removeItem(this: Record<string, string>, key: string) { delete this[key]; },
  }));
  const html = readFileSync('index.html', 'utf8');
  document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
  for (const key of ['API_KEY', 'PROJECT_ID', 'APP_ID', 'AUTH_DOMAIN']) {
    vi.stubEnv('VITE_FIREBASE_' + key, 'demo');
  }
  let notify!: (user: Account | null) => void;
  const session = { day: localDay(), seconds: 45 };
  const cloud: PracticeCloud = {
    observe(next) { notify = next; next(null); },
    async login() { notify({ uid: 'user', label: 'Test account', photo: null }); },
    async logout() { notify(null); },
    watch(_, next) {
      next(new Map([['another-device', session]]), false);
      return vi.fn();
    },
    save: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  };
  vi.doMock('../practice/firebase', () => ({ createCloud: () => cloud }));
  const { bindPractice } = await import('./practice');
  const log = bindPractice();
  const button = document.querySelector<HTMLButtonElement>('#practice-auth')!;
  const transfer = document.querySelector<HTMLButtonElement>('#practice-import')!;
  const today = document.getElementById('practice-today')!;
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  return { log, cloud, button, transfer, today, status: document.getElementById('practice-status')! };
}

it('signs in, shows synced totals, offers guest import and restores guest view on sign-out', async () => {
  const { log, cloud, button, transfer, today } = await setup();
  log.record({ day: localDay(), seconds: 30 }, null);
  expect(today.textContent).toBe('30s');
  button.click();
  await Promise.resolve();
  expect(button.textContent).toBe('Sign out');
  expect(today.textContent).toBe('45s');
  expect(transfer.hidden).toBe(false);
  transfer.click();
  await Promise.resolve();
  expect(today.textContent).toBe('1m 15s');
  expect(transfer.hidden).toBe(true);
  expect(cloud.save).toHaveBeenCalledTimes(1);
  button.click();
  await Promise.resolve();
  expect(today.textContent).toBe('0s');
  expect(button.textContent).toBe('Sign in with Google');
});

it('allows a manual retry without letting the old popup settle the new request', async () => {
  const { cloud, button, status } = await setup();
  vi.useFakeTimers();
  const reject: Array<(reason: unknown) => void> = [];
  const login = vi.spyOn(cloud, 'login')
    .mockImplementation(() => new Promise((_, fail) => reject.push(fail)));
  button.click();
  expect(button.disabled).toBe(true);
  vi.advanceTimersByTime(12000);
  expect(button.textContent).toBe('Retry sign-in');
  expect(login).toHaveBeenCalledTimes(1);
  button.click();
  reject[0]({ code: 'auth/cancelled-popup-request' });
  await Promise.resolve();
  expect(login).toHaveBeenCalledTimes(2);
  expect(button.disabled).toBe(true);
  expect(status.textContent).toContain('Waiting for Google');
  reject[1]({ code: 'auth/internal-error', message: 'private details' });
  await Promise.resolve();
  expect(button.disabled).toBe(false);
  expect(status.textContent).toContain('auth/internal-error');
  expect(status.textContent).not.toContain('private details');
  vi.advanceTimersByTime(12000);
  expect(button.textContent).toBe('Sign in with Google');
});

it('adds a completed session, confirms deletion and recalculates both totals', async () => {
  const { log, today } = await setup();
  const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click();
  const list = document.getElementById('history-list')!;
  const date = document.querySelector<HTMLInputElement>('#history-date')!;
  const kind = document.querySelector<HTMLSelectElement>('#history-kind')!;
  click('#history-add');
  expect(date.value).toBe(localDay());
  expect(kind.value).toBe('');
  kind.value = 'Lesson';
  click('#history-more');
  click('#history-save');
  expect(list.hidden).toBe(false);
  expect(list.textContent).toContain('Lesson · 1h 30m');
  expect(today.textContent).toBe('1h 30m');
  click('#history-add');
  expect(kind.value).toBe('');
  kind.value = 'Rehearsal';
  date.value = '2020-02-29';
  click('#history-less');
  click('#history-save');
  expect(list.lastElementChild!.textContent).toContain('2020-02-29');
  expect(today.textContent).toBe('1h 30m');
  expect(document.getElementById('practice-all')!.textContent).toBe('2h 0m');
  click('#history-list li button');
  expect(log.sessions.size).toBe(2);
  click('#history-list li button:last-child');
  expect(log.sessions.size).toBe(2);
  click('#history-list li button');
  click('.history-confirm');
  expect(list.children).toHaveLength(1);
  expect(today.textContent).toBe('0s');
  expect(document.getElementById('practice-all')!.textContent).toBe('30m 0s');
});

it('cancels manual additions and rejects future dates', async () => {
  const { log } = await setup();
  document.getElementById('history-add')!.click();
  document.querySelector<HTMLInputElement>('#history-date')!.value = '2999-01-01';
  document.querySelector<HTMLSelectElement>('#history-kind')!.value = 'Lesson';
  document.getElementById('history-save')!.click();
  expect(log.sessions.size).toBe(0);
  document.getElementById('history-cancel')!.click();
  expect(document.getElementById('history-form')!.hidden).toBe(true);
  expect(log.sessions.size).toBe(0);
});
