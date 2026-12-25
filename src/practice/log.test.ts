// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PracticeLog, type Account, type PracticeCloud } from './log';
import { completedSession, localDay, totals, type Session } from './stats';

const day = '2026-04-04';
const session = { day, seconds: 62 };

function fakeCloud() {
  let observe!: (account: Account | null) => void;
  let snapshot!: (data: Map<string, Session>, cached: boolean) => void;
  const cloud: PracticeCloud = {
    observe(next) { observe = next; },
    login: vi.fn(),
    logout: vi.fn(),
    watch(_, next) { snapshot = next; return vi.fn(); },
    save: vi.fn(async () => {}),
  };
  return {
    cloud,
    user(uid: string | null) { observe(uid ? { uid, label: uid, photo: null } : null); },
    currentListener: () => snapshot,
  };
}

describe('practice log', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', Object.create({
      getItem(this: Record<string, string>, key: string) { return this[key] ?? null; },
      setItem(this: Record<string, string>, key: string, value: string) { this[key] = value; },
      removeItem(this: Record<string, string>, key: string) { delete this[key]; },
    }));
  });

  it('uses the local date and excludes incomplete starts', () => {
    expect(localDay(new Date(2026, 3, 4, 0, 1))).toBe(day);
    expect(completedSession(day, null, 2)).toBeNull();
    expect(completedSession(day, 2.1, 2)).toBeNull();
    expect(completedSession(day, 2, 64)).toEqual(session);
    expect(totals([session, { day: '2026-04-03', seconds: 10 }], day)).toEqual({
      today: { seconds: 62, count: 1 }, all: { seconds: 72, count: 2 },
    });
  });

  it('keeps guest sessions across reloads and imports only after confirmation', async () => {
    new PracticeLog().record(session, null);
    const log = new PracticeLog();
    expect(log.sessions.size).toBe(1);
    const remote = fakeCloud();
    log.connect(remote.cloud);
    remote.user('A');
    expect(log.sessions.size).toBe(0);
    expect(log.guestCount).toBe(1);
    expect(remote.cloud.save).not.toHaveBeenCalled();
    log.importGuests();
    expect(log.guestCount).toBe(0);
    expect(remote.cloud.save).toHaveBeenCalledExactlyOnceWith('A', expect.any(String), session);
    const id = [...log.sessions.keys()][0];
    remote.currentListener()(new Map([[id, session], ['other-device', session]]), false);
    expect(log.sessions.size).toBe(2);
    await Promise.resolve();
    expect(log.sessions.size).toBe(2);
    expect(new PracticeLog().guestCount).toBe(0);
  });

  it('isolates accounts during playback, late snapshots and pending uploads', async () => {
    const log = new PracticeLog();
    const remote = fakeCloud();
    log.connect(remote.cloud);
    remote.user('A');
    const old = remote.currentListener();
    log.record(session, log.owner);
    remote.user('B');
    old(new Map([['old', session]]), false);
    await Promise.resolve();
    log.record(session, 'A');
    expect(log.sessions.size).toBe(0);
    expect(remote.cloud.save).toHaveBeenCalledTimes(1);
    remote.user(null);
    expect(log.sessions.size).toBe(0);
    remote.user('A');
    expect(remote.cloud.save).toHaveBeenCalledTimes(2);
  });

  it('replays an offline write under its original ID, with no settings in the payload', async () => {
    const log = new PracticeLog();
    const remote = fakeCloud();
    vi.mocked(remote.cloud.save).mockRejectedValueOnce(new Error('offline'));
    log.connect(remote.cloud);
    remote.user('A');
    const withSettings = { ...session, bpm: 120, theme: 'acid' };
    log.record(withSettings, log.owner);
    const id = [...log.sessions.keys()][0];
    await Promise.resolve();
    expect(log.writeFailed).toBe(true);
    const restored = new PracticeLog();
    restored.connect(remote.cloud);
    remote.user('A');
    expect(vi.mocked(remote.cloud.save).mock.calls).toEqual([
      ['A', id, session], ['A', id, session],
    ]);
    expect(restored.sessions.size).toBe(1);
  });
});
