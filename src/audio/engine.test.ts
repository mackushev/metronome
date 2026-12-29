import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, type Settings } from '../state';
import { MetronomeEngine } from './engine';
import { scheduleSound } from './sounds';

vi.mock('./sounds', () => ({ scheduleSound: vi.fn() }));

// The device clock advances independently of the JS scheduler. A stalled
// tab can miss timer callbacks even while audio keeps playing.
let now: number;
let settings: Settings;
let engine: MetronomeEngine;
const resume = vi.fn<() => Promise<void>>();
const calls = () => vi.mocked(scheduleSound).mock.calls;
const times = () => calls().map(c => c[4]);
const at = (time: number) => {
  now = time;
  vi.advanceTimersByTime(25);
};
const start = async () => {
  engine.start();
  await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  now = 0;
  settings = defaultSettings();
  resume.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return now; }
    state = 'running';
    resume = resume;
    createGain() { return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }; }
  });
  engine = new MetronomeEngine(() => settings);
});

afterEach(() => {
  engine.stop();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('device time and playback lifecycle', () => {
  it('silences queued audio at stop without reconnecting it on restart', async () => {
    settings.audioOffsetSec = 0.6;
    await start();
    expect(times()[0]).toBeCloseTo(0.68);
    const first = calls()[0][1] as GainNode;
    engine.stop();
    expect(first.disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    await start();
    expect(calls()[1][1]).not.toBe(first);
  });

  it('ignores a late resume from an earlier playback session', async () => {
    let resolve!: () => void;
    resume.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
    await start();
    engine.stop();
    await start();
    now = 0.01;
    resolve();
    await Promise.resolve();
    expect(times()).toEqual([0.08]);
  });

  it('returns to stopped state on blocked audio and allows a retry', async () => {
    engine.onAudioIssue = vi.fn();
    resume.mockRejectedValueOnce(new Error('blocked'));
    await start();
    await Promise.resolve();
    expect(engine.onAudioIssue).toHaveBeenCalledExactlyOnceWith('blocked');
    expect(engine.running).toBe(false);
    await start();
    expect(times()).toEqual([0.08]);
  });

  it('keeps the active slow beat until its successor sounds', async () => {
    settings.bpm = 20;
    await start();
    at(3);
    expect(engine.position()).toMatchObject({ beatIndex: 0 });
    at(3.09);
    expect(engine.position()?.beatIndex).toBe(1);
  });

  it.each(['metronome', 'polyrhythm'] as const)('skips overdue audio after a stall in %s, keeping the grid', async mode => {
    settings.mode = mode;
    settings.subdivision = 4;
    await start();
    vi.mocked(scheduleSound).mockClear();
    at(2.53);
    expect(times().length).toBeGreaterThan(0);
    expect(Math.min(...times())).toBeCloseTo(2.58);
    expect(Math.max(...times())).toBeLessThan(2.65);
    at(2.59);
    expect(engine.position()).toMatchObject({ beatIndex: 1, subIndex: 0 });
  });

  it('keeps Stage and sparse voices on the last sounded pulse during slow polyrhythms', async () => {
    settings.mode = 'polyrhythm';
    settings.bpm = 20;
    settings.polyrhythm.voices[0].pulses = 1;
    await start();
    expect(Math.max(...times())).toBeLessThan(0.12);
    for (let i = 1; i <= 126; i++) at(i / 20);
    expect(engine.position()).toMatchObject({ beatIndex: 2, subIndex: 0 });
    const readout = engine.polyPosition()!;
    expect(readout.base).toBe(2);
    expect(readout.voices[0]).toBe(0);
    expect(readout.phase).toBeCloseTo((6.3 - 0.08) / 12);
  });
});

describe('tempo, phase and lookahead', () => {
  it('keeps scheduled onsets on the analytical grid under jitter (seed 0x5eeda11)', async () => {
    let seed = 0x5eeda11;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let n = 0; n < 72; n++) {
      settings = defaultSettings();
      settings.mode = n % 2 ? 'polyrhythm' : 'metronome';
      settings.bpm = [20, 97, 137, 300][n % 4] + (n % 4 === 1 ? Math.floor(random() * 110) : 0);
      settings.beats = 1 + Math.floor(random() * 8);
      settings.subdivision = 1 + n % 8;
      settings.audioOffsetSec = [-0.6, 0, 0.6][n % 3];
      settings.polyrhythm.voices.forEach(v => { v.pulses = 1 + Math.floor(random() * 9); });
      const first = 0.08 + Math.max(0, settings.audioOffsetSec);
      const end = first + 6.12345;
      const expected: number[] = [];
      const bar = 60 / settings.bpm * settings.beats;
      const pulses = [settings.beats * settings.subdivision];
      if (settings.mode === 'polyrhythm') pulses.push(...settings.polyrhythm.voices.map(v => v.pulses));
      for (const count of pulses) {
        for (let i = 0; first + i * bar / count < end; i++) expected.push(first + i * bar / count);
      }
      expected.sort((a, b) => a - b);
      now = 0;
      vi.mocked(scheduleSound).mockClear();
      await start();
      while (now < end) at(now + 0.01 + random() * 0.09);
      const observed = times().filter(t => t < end);
      expect(observed.length, 'case ' + n).toBe(expected.length);
      expect(Math.max(...observed.map((t, i) => Math.abs(t - expected[i])))).toBeLessThan(1e-8);
      engine.stop();
    }
  });

  it('does not count the exercise count-in as a played bar and keeps exact gap boundaries', async () => {
    settings.mode = 'exercises';
    settings.beats = 2;
    settings.subdivision = 2;
    settings.gapClick = { enabled: true, random: false, clickBars: 1, gapBars: 2 };
    const beats: number[] = [];
    engine.onBeatScheduled = t => beats.push(t);
    await start();
    for (let i = 1; i < 42; i++) {
      at(0.1 * i);
      const pos = engine.position()!;
      if (now < 1.08) {
        expect(pos.countIn).toBe(now < 0.58 ? 2 : 1);
        expect(pos.measureStart).toBeUndefined();
      } else {
        expect(pos.measureStart).toBeCloseTo(0.08 + Math.floor(now - 0.08));
        expect(pos.gap).toBe(now >= 2.08 && now < 4.08);
      }
    }
    expect(beats.map(t => t.toFixed(2))).toEqual(['1.08', '1.58', '2.08', '2.58', '3.08', '3.58', '4.08']);
    expect(times().map(t => t.toFixed(2))).toEqual(['0.08', '0.58', '1.08', '1.33', '1.58', '1.83', '2.08', '4.08']);
  });

  it('applies a live tempo change at the next unscheduled pulse without jumping in the cycle', async () => {
    settings.mode = 'polyrhythm';
    settings.polyrhythm.voices.forEach(v => v.pulses = 4);
    await start();
    at(0.3);
    settings.bpm = 60;
    for (let n = 4; n < 43; n++) at(n / 10);
    expect(calls().filter(c => c[2] === 'click').map(c => c[4].toFixed(2)))
      .toEqual(['0.08', '0.58', '1.58', '2.58', '3.58']);
    expect(engine.polyPosition()!.phase).toBeCloseTo((4.2 - 3.58) / 4);
  });

  it('bounds work after sleep even during a count-in', async () => {
    settings.mode = 'exercises';
    settings.bpm = 300;
    settings.subdivision = 8;
    engine.onBeatScheduled = vi.fn();
    await start();
    at(3600.01);
    expect(calls().length).toBeLessThan(8);
    expect(vi.mocked(engine.onBeatScheduled).mock.calls.length).toBeLessThanOrEqual(5);
    expect(times().slice(1).every(t => t >= now)).toBe(true);
  });
});

it('retains future audio when a positive offset exceeds an entire bar during sleep', async () => {
  settings.bpm = 300;
  settings.beats = 1;
  settings.audioOffsetSec = 0.6;
  await start();
  vi.mocked(scheduleSound).mockClear();
  at(61.01);
  const ahead = times();
  expect(ahead[0]).toBeCloseTo(61.08);
  expect(ahead.every(time => time >= now)).toBe(true);
});

it('restores the correct gap phase when a tab wakes up after the count-in', async () => {
  settings.mode = 'exercises';
  settings.beats = 2;
  settings.gapClick = { enabled: true, random: false, clickBars: 1, gapBars: 1 };
  await start();
  at(12.1);
  expect(engine.position()).toMatchObject({ gap: true, beatIndex: 0 });
  at(13.1);
  expect(engine.position()).toMatchObject({ gap: false, beatIndex: 0 });
});
