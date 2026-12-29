import { polyEventsForCycle } from './audio/poly-clock';
import { describe, expect, it } from 'vitest';
import {
  advance,
  audioTimeForVisualTime,
  countSyllable,
  MetronomeEngine,
  tickKind,
  voiceTooFast,
} from './audio/engine';
import {
  cycleBeatState,
  defaultBeatStates,
  defaultSettings,
  snapAudioOffset,
  resizeBeatStates,
  toggleSubMute,
  togglePolyMute,
  type Settings,
} from './state';
import { trainerStatus, trainerTargetBpm } from './trainer';
import { gapClickPhase, isGapEntryTick, isGapMeasure, randomGapStart } from './gap-click';
import { normalizeDeltaDeg } from './ui/circle';

describe('countSyllable: spoken counting', () => {
  it('speaks the beat number on every downbeat', () => {
    expect(countSyllable(1, 0, 0)).toBe('one');
    expect(countSyllable(4, 3, 0)).toBe('four');
    expect(countSyllable(2, 7, 0)).toBe('eight');
  });

  it('eighths add "and"', () => {
    expect(countSyllable(2, 0, 1)).toBe('and');
  });

  it('triplets say "trip"/"let"', () => {
    expect(countSyllable(3, 0, 1)).toBe('trip');
    expect(countSyllable(3, 0, 2)).toBe('let');
  });

  it('sixteenths say "e"/"and"/"a"', () => {
    expect(countSyllable(4, 0, 1)).toBe('e');
    expect(countSyllable(4, 0, 2)).toBe('and');
    expect(countSyllable(4, 0, 3)).toBe('a');
  });

  it('has no syllable for subdivisions without a standard vocalization', () => {
    expect(countSyllable(5, 0, 1)).toBeNull();
    expect(countSyllable(6, 0, 3)).toBeNull();
    expect(countSyllable(8, 0, 5)).toBeNull();
  });
});

describe('voiceTooFast: mush warning', () => {
  it('is calm at moderate tempos', () => {
    expect(voiceTooFast(120, 1)).toBe(false); // quarters at 120
    expect(voiceTooFast(90, 2)).toBe(false); // eighths at 90
  });

  it('warns once syllables crowd together', () => {
    expect(voiceTooFast(200, 4)).toBe(true); // sixteenths at 200 — a blur
    expect(voiceTooFast(180, 2)).toBe(true); // eighths at 180
    expect(voiceTooFast(300, 1)).toBe(true); // quarters at max tempo
  });

  it('past subdivision 4 only the beat is spoken, so it stays clearer', () => {
    // 8 subdivisions at 120: if every tick spoke it would blur, but only the
    // beat (0.5 s apart) is voiced, so no warning.
    expect(voiceTooFast(120, 8)).toBe(false);
  });
});

describe('advance: tick grid', () => {
  it('walks subdivisions within a beat', () => {
    expect(advance({ beatIndex: 0, subIndex: 0 }, 4, 3)).toEqual({ beatIndex: 0, subIndex: 1 });
    expect(advance({ beatIndex: 0, subIndex: 2 }, 4, 3)).toEqual({ beatIndex: 1, subIndex: 0 });
  });

  it('wraps the measure back to the first beat', () => {
    expect(advance({ beatIndex: 3, subIndex: 1 }, 4, 2)).toEqual({ beatIndex: 0, subIndex: 0 });
  });

  it('steps beat by beat when there are no subdivisions', () => {
    expect(advance({ beatIndex: 0, subIndex: 0 }, 2, 1)).toEqual({ beatIndex: 1, subIndex: 0 });
    expect(advance({ beatIndex: 1, subIndex: 0 }, 2, 1)).toEqual({ beatIndex: 0, subIndex: 0 });
  });
});

describe('audio offset calibration', () => {
  it('snaps tiny offsets back to zero', () => {
    expect(snapAudioOffset(0.02)).toBe(0);
    expect(snapAudioOffset(-0.02)).toBe(0);
  });

  it('keeps useful offsets on the centisecond grid and clamps the range', () => {
    expect(snapAudioOffset(-0.31)).toBe(-0.31);
    expect(snapAudioOffset(0.48)).toBe(0.48);
    expect(snapAudioOffset(-2)).toBe(-0.6);
    expect(snapAudioOffset(2)).toBe(0.6);
  });

  it('converts visual time to the scheduled audio time', () => {
    expect(audioTimeForVisualTime(10, -0.25)).toBe(9.75);
    expect(audioTimeForVisualTime(10, 0.25)).toBe(10.25);
  });
});

describe('Gap Click measure cycle', () => {
  it('starts with audible bars, then repeats silent bars', () => {
    const settings = { clickBars: 2, gapBars: 1 };
    expect([0, 1, 2, 3, 4, 5].map((bar) => gapClickPhase(bar, settings))).toEqual([
      'click',
      'click',
      'gap',
      'click',
      'click',
      'gap',
    ]);
  });

  it('supports a gap longer than the audible section', () => {
    const settings = { clickBars: 1, gapBars: 3 };
    expect([0, 1, 2, 3, 4].map((bar) => isGapMeasure(bar, settings))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it('places one complete gap at a random position inside each cycle', () => {
    const settings = { clickBars: 3, gapBars: 2 };
    const start = randomGapStart(settings, () => 0.5);
    expect(start).toBe(2);
    expect([0, 1, 2, 3, 4].map((bar) => isGapMeasure(bar, settings, start))).toEqual([
      false,
      false,
      true,
      true,
      false,
    ]);
  });

  it('allows a random gap at either edge of the cycle', () => {
    const settings = { clickBars: 2, gapBars: 1 };
    expect(randomGapStart(settings, () => 0)).toBe(0);
    expect(randomGapStart(settings, () => 1)).toBe(2);
  });

  it('can require an audible bar after a gap that ended at a cycle boundary', () => {
    const settings = { clickBars: 2, gapBars: 1 };
    expect(randomGapStart(settings, () => 0, 1)).toBe(1);
  });

  it('lets only the first beat that begins a gap sound', () => {
    expect(isGapEntryTick(true, true, 0, 0)).toBe(true);
    expect(isGapEntryTick(true, true, 0, 1)).toBe(false);
    expect(isGapEntryTick(true, true, 1, 0)).toBe(false);
    expect(isGapEntryTick(true, false, 0, 0)).toBe(false);
    expect(isGapEntryTick(false, true, 0, 0)).toBe(false);
  });

  it('passes the gap marker through the engine position read-out for the UI', () => {
    const engine = new MetronomeEngine(defaultSettings);
    Object.assign(engine as unknown as Record<string, unknown>, {
      ctx: { currentTime: 10.25 },
      timer: 1,
      scheduled: [
        { beatIndex: 0, subIndex: 0, time: 10, intervalSec: 0.5, gap: true },
      ],
    });

    expect(engine.position()).toMatchObject({
      beatIndex: 0,
      subIndex: 0,
      fraction: 0.5,
      gap: true,
    });
  });
});

describe('tickKind: accents and mutes', () => {
  const settings: Settings = {
    ...defaultSettings(),
    beats: 4,
    subdivision: 2,
    beatStates: ['accent', 'mute', 'normal', 'tick'],
  };

  it('first beat is accented', () => {
    expect(tickKind(settings, { beatIndex: 0, subIndex: 0 })).toBe('accent');
  });

  it('a muted beat is silent but its subdivisions sound', () => {
    expect(tickKind(settings, { beatIndex: 1, subIndex: 0 })).toBe('silent');
    expect(tickKind(settings, { beatIndex: 1, subIndex: 1 })).toBe('sub');
  });

  it('normal beat and subdivision', () => {
    expect(tickKind(settings, { beatIndex: 2, subIndex: 0 })).toBe('normal');
    expect(tickKind(settings, { beatIndex: 0, subIndex: 1 })).toBe('sub');
  });

  it('a tick beat sounds like a regular subdivision tick', () => {
    expect(tickKind(settings, { beatIndex: 3, subIndex: 0 })).toBe('sub');
  });

  it('a muted subdivision is silent individually; beats are unaffected', () => {
    const muted: Settings = { ...settings, mutedSubs: ['0-1'] };
    expect(tickKind(muted, { beatIndex: 0, subIndex: 1 })).toBe('silent');
    expect(tickKind(muted, { beatIndex: 1, subIndex: 1 })).toBe('sub');
    expect(tickKind(muted, { beatIndex: 0, subIndex: 0 })).toBe('accent');
    expect(tickKind(muted, { beatIndex: 3, subIndex: 0 })).toBe('sub');
  });
});

describe('beat states', () => {
  it('the first beat is accented by default', () => {
    expect(defaultBeatStates(3)).toEqual(['accent', 'normal', 'normal']);
  });

  it('cycle: normal → accent → tick → mute → normal', () => {
    expect(cycleBeatState('normal')).toBe('accent');
    expect(cycleBeatState('accent')).toBe('tick');
    expect(cycleBeatState('tick')).toBe('mute');
    expect(cycleBeatState('mute')).toBe('normal');
  });

  it('resize keeps configured beats and appends normal ones', () => {
    expect(resizeBeatStates(['accent', 'mute'], 4)).toEqual(['accent', 'mute', 'normal', 'normal']);
    expect(resizeBeatStates(['accent', 'mute', 'normal'], 2)).toEqual(['accent', 'mute']);
  });
});

describe('toggleSubMute', () => {
  it('toggles a single subdivision key on and off', () => {
    expect(toggleSubMute([], 1, 2)).toEqual(['1-2']);
    expect(toggleSubMute(['1-2', '0-1'], 1, 2)).toEqual(['0-1']);
  });
});

describe('normalizeDeltaDeg: tempo dial', () => {
  it('small steps pass through unchanged', () => {
    expect(normalizeDeltaDeg(5)).toBe(5);
    expect(normalizeDeltaDeg(-12)).toBe(-12);
  });

  it('crossing the atan2 seam causes no full-turn jump', () => {
    // the finger moved clockwise across the seam: 175° → -175° is a +10° step
    expect(normalizeDeltaDeg(-175 - 175)).toBe(10);
    // counterclockwise: -170° → 170° is a -20° step
    expect(normalizeDeltaDeg(170 - -170)).toBe(-20);
  });
});

describe('speed trainer', () => {
  const p = { stages: [{ deltaSec: 10, stepBpm: 5, maxBpm: 130 }] };

  it('the tempo does not grow before the first interval', () => {
    expect(trainerTargetBpm(100, 0, p)).toBe(100);
    expect(trainerTargetBpm(100, 9.9, p)).toBe(100);
  });

  it('grows in steps of deltaSec', () => {
    expect(trainerTargetBpm(100, 10, p)).toBe(105);
    expect(trainerTargetBpm(100, 25, p)).toBe(110);
    expect(trainerTargetBpm(100, 40, p)).toBe(120);
  });

  it('stops at maxBpm', () => {
    expect(trainerTargetBpm(100, 100, p)).toBe(130);
    expect(trainerStatus(100, 60, p, 130).text).toContain('target reached');
    expect(trainerStatus(100, 50, p, 125).text).toContain('+5');
  });

  it('without maxBpm it is capped by the global limit of 300', () => {
    const infinite = { stages: [{ deltaSec: 10, stepBpm: 5, maxBpm: null }] };
    expect(trainerTargetBpm(290, 1000, infinite)).toBe(300);
  });

  it('maxBpm below the starting tempo does not lower the tempo', () => {
    expect(trainerTargetBpm(150, 50, p)).toBe(150);
    expect(trainerStatus(150, 0, p, 150).text).toContain('target reached');
  });

  it('resolves the stage once for the ring, the countdown and the final partial step', () => {
    expect(trainerStatus(100, 3, p, 100).progress).toBeCloseTo(0.3);
    expect(trainerStatus(100, 13, p, 105).progress).toBeCloseTo(0.3);
    expect(trainerStatus(100, 3, p, 100).text).toBe('100 BPM · +5 in 7s');
    expect(trainerStatus(128, 0, p, 128).text).toBe('128 BPM · +2 in 10s');
    expect(trainerTargetBpm(100, 10 - 1e-12, p)).toBe(105);
    expect(trainerStatus(300, 0, { stages: [{ ...p.stages[0], maxBpm: null }] }, 300).progress).toBe(1);
  });

  it('two-stage: advances to stage 2 after stage 1 completes', () => {
    const two = {
      stages: [
        { deltaSec: 10, stepBpm: 5, maxBpm: 130 }, // 6 steps × 10s = 60s to complete
        { deltaSec: 15, stepBpm: 10, maxBpm: 200 },
      ],
    };
    // Still in stage 1
    expect(trainerTargetBpm(100, 55, two)).toBe(125);
    // Stage 1 just completed (elapsed=60), stage 2 begins
    expect(trainerTargetBpm(100, 60, two)).toBe(130);
    // 15s into stage 2 → +10 BPM
    expect(trainerTargetBpm(100, 75, two)).toBe(140);
    expect(trainerStatus(100, 165, two, 200).text).toContain('target reached');
    expect(trainerStatus(100, 90, two, 150).text).toContain('+10 in 15s');
  });
});

describe('polyrhythm: cycle events', () => {
  it('a 3-beat base with one 2-pulse voice yields five events sorted by position', () => {
    const events = polyEventsForCycle(3, [2]);
    expect(events).toHaveLength(5);
    // Base meter (-1) and the voice (0) both fire at offset 0; base reads first
    expect(events[0]).toEqual({ stream: -1, index: 0, offset: 0 });
    expect(events[1]).toEqual({ stream: 0, index: 0, offset: 0 });
    const offsets = events.map((e) => e.offset);
    expect(offsets).toEqual([...offsets].sort((x, y) => x - y));
  });

  it('base and each voice contribute exactly their own pulse count', () => {
    const events = polyEventsForCycle(4, [3]);
    expect(events.filter((e) => e.stream === -1)).toHaveLength(4);
    expect(events.filter((e) => e.stream === 0)).toHaveLength(3);
    // Base ticks are evenly spaced across the bar
    expect(events.filter((e) => e.stream === -1).map((e) => e.offset)).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it('handles several voices, sorting base first on coincident offsets', () => {
    // base 4, voice0 2 — the voice pulses at 0 and 0.5 coincide with base ticks
    const events = polyEventsForCycle(4, [2, 3]);
    expect(events.filter((e) => e.stream === 0)).toHaveLength(2);
    expect(events.filter((e) => e.stream === 1)).toHaveLength(3);
    const atZero = events.filter((e) => e.offset === 0);
    expect(atZero.map((e) => e.stream)).toEqual([-1, 0, 1]);
  });
});

describe('togglePolyMute', () => {
  it('toggles a single pulse index on and off', () => {
    expect(togglePolyMute([], 2)).toEqual([2]);
    expect(togglePolyMute([2], 2)).toEqual([]);
    expect(togglePolyMute([0, 2], 1)).toEqual([0, 2, 1]);
  });
});
