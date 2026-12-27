// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PracticeLog, type Account, type PracticeCloud } from './log';
import { localDay, totals } from './stats';
import { startRecord, type PracticeRecord } from './sessions';

const day = '2026-04-04';
const session = { day, seconds: 62 };

function fakeCloud() {
  let observe!: (account: Account | null) => void;
  let snapshot!: (data: Map<string, PracticeRecord>, cached: boolean) => void;
  const cloud: PracticeCloud = {
    observe(next) { observe = next; },
    login: vi.fn(),
    logout: vi.fn(),
    watch(_, next) { snapshot = next; return vi.fn(); },
    save: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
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

  it('removes completed guest sessions without stopping a running timer', () => {
    const log = new PracticeLog();
    log.record({ day, kind: 'Lesson', seconds: 1800 });
    log.record(startRecord('Practice', 60, Date.now()));
    const activeId = log.history.active!.id;
    log.removeCompleted(activeId);
    log.removeCompleted([...log.sessions.keys()][0]);
    const restored = new PracticeLog();
    expect(restored.history.active!.id).toBe(activeId);
    expect(restored.guestCount).toBe(1);
    expect(restored.sessions.size).toBe(0);
  });

  it('replays a failed deletion with its related records only for the original account', async () => {
    const log = new PracticeLog();
    const remote = fakeCloud();
    const id = 'a'.repeat(32);
    const ext = 'b'.repeat(32);
    const stop = 'c'.repeat(32);
    const now = Date.now();
    const entries = new Map<string, PracticeRecord>([
      [id, startRecord('Practice', 60, now - 3600000)],
      [ext, { sessionId: id, addMinutes: 30 }],
      [stop, { sessionId: id, finishedAt: now }],
    ]);
    vi.mocked(remote.cloud.remove).mockRejectedValueOnce(new Error('offline'));
    log.connect(remote.cloud);
    remote.user('A');
    remote.currentListener()(entries, false);
    log.removeCompleted(id);
    expect(log.sessions.size).toBe(0);
    await Promise.resolve();
    expect(log.writeFailed).toBe(true);
    const restored = new PracticeLog();
    restored.connect(remote.cloud);
    remote.user('B');
    expect(remote.cloud.remove).toHaveBeenCalledTimes(1);
    remote.user('A');
    remote.currentListener()(entries, true);
    expect(restored.sessions.size).toBe(0);
    expect(remote.cloud.remove).toHaveBeenCalledTimes(2);
    expect(remote.cloud.remove).toHaveBeenLastCalledWith('A', [id, ext, stop]);
    await Promise.resolve();
    expect(restored.syncing).toBe(false);
    expect(restored.sessions.size).toBe(0);
  });

  it('does not drop a deletion while a new manual entry is still uploading', async () => {
    const log = new PracticeLog();
    const remote = fakeCloud();
    log.connect(remote.cloud);
    remote.user('A');
    log.record({ day, kind: 'Lesson', seconds: 1800 });
    const id = [...log.sessions.keys()][0];
    log.removeCompleted(id);
    await vi.waitFor(() => expect(remote.cloud.remove).toHaveBeenCalledWith('A', [id]));
    expect(log.sessions.size).toBe(0);
  });

  it('keeps local dates and totals for legacy records', () => {
    expect(localDay(new Date(2026, 3, 4, 0, 1))).toBe(day);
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
