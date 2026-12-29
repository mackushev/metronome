import { afterEach, expect, it, vi } from 'vitest';
import { defaultSettings, loadSettings, Store } from './state';
import { trainerTargetBpm } from './trainer';

afterEach(() => vi.unstubAllGlobals());

it('keeps damaged settings out of timing and audio calculations', () => {
  const values = [null, true, 'Infinity', -9, 0, 3.5, 'broken', 'constructor', {}, [], [99], 1e100];
  for (const [i, value] of values.entries()) {
    const raw = JSON.stringify({
      beats: value, subdivision: value, bpm: value, clickVolume: value,
      trainer: { enabled: true, stages: [{ deltaSec: value, stepBpm: value, maxBpm: value }] },
      exercise: { autoSec: value },
    });
    vi.stubGlobal('localStorage', { getItem: () => raw });
    const settings = loadSettings();
    const [stage] = settings.trainer.stages;
    expect(settings.beatStates.length, 'case ' + i).toBe(settings.beats);
    expect(['soft', 'medium', 'equal']).toContain(settings.clickVolume);
    expect(Number.isInteger(stage.deltaSec)).toBe(true);
    expect(stage.deltaSec).toBeGreaterThanOrEqual(2);
    expect(stage.deltaSec).toBeLessThanOrEqual(600);
    expect(stage.stepBpm).toBeLessThanOrEqual(60);
    expect(settings.exercise.autoSec).toBeLessThanOrEqual(600);
    expect(stage.maxBpm === null || Number.isFinite(stage.maxBpm)).toBe(true);
    expect(Number.isFinite(trainerTargetBpm(settings.bpm, 180, settings.trainer))).toBe(true);
  }
});

it('preserves the single-stage trainer legacy format across a save and reload', () => {
  let raw = JSON.stringify({ trainer: { enabled: true, deltaSec: 8, stepBpm: 3, maxBpm: 138 } });
  vi.stubGlobal('localStorage', { getItem: () => raw, setItem: (_: string, value: string) => { raw = value; } });
  const store = new Store(loadSettings());
  store.update({ bpm: 132 });
  expect(loadSettings().trainer).toEqual({ enabled: true, stages: [{ deltaSec: 8, stepBpm: 3, maxBpm: 138 }] });
});

it('does not refresh unrelated controls during a tempo ramp', () => {
  const store = new Store(defaultSettings());
  const render = vi.fn();
  const off = store.observe(['volume', 'audioOffsetSec'], render);
  for (let bpm = 120; bpm < 200; bpm++) store.update({ bpm });
  expect(render).toHaveBeenCalledOnce();
  store.update({ volume: 0.3 });
  expect(render).toHaveBeenCalledTimes(2);
  off();
  store.update({ audioOffsetSec: 0.1 });
  expect(render).toHaveBeenCalledTimes(2);
});
