// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { Account, PracticeCloud } from '../practice/log';
import { localDay } from '../practice/stats';

it('signs in, shows synced totals, offers guest import and restores guest view on sign-out', async () => {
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
  };
  vi.doMock('../practice/firebase', () => ({ createCloud: () => cloud }));
  const { bindPractice } = await import('./practice');
  const log = bindPractice();
  const button = document.querySelector<HTMLButtonElement>('#practice-auth')!;
  const transfer = document.querySelector<HTMLButtonElement>('#practice-import')!;
  const today = document.getElementById('practice-today')!;
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  log.record({ ...session, seconds: 30 }, null);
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
