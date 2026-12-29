import type { Settings } from '../state';

/**
 * One pulse in a polyrhythm cycle. `stream` is -1 for the base meter (the
 * metronome beats) or 0..n-1 for a limb voice. `offset` is its position 0..1
 * around the cycle.
 */
export interface PolyEvent {
  stream: number;
  index: number;
  offset: number;
}

/** The base meter stream id (the audible "main rhythm" ticks). */
export const BASE_STREAM = -1;

/**
 * All pulses of one polyrhythm cycle, sorted by their position around the cycle.
 * The base meter fires `baseTicks` evenly spaced ticks (beats × subdivision);
 * each voice fires its own pulse count in the very same span. The shared downbeat
 * (offset 0) yields one event per stream; the base meter sorts first so the
 * downbeat reads as a beat.
 */
export function polyEventsForCycle(baseTicks: number, voicePulses: number[]): PolyEvent[] {
  const events: PolyEvent[] = [];
  for (let i = 0; i < baseTicks; i++)
    events.push({ stream: BASE_STREAM, index: i, offset: i / baseTicks });
  voicePulses.forEach((pulses, v) => {
    for (let j = 0; j < pulses; j++) events.push({ stream: v, index: j, offset: j / pulses });
  });
  // Sort by time; on a tie order by stream so the base meter (-1) comes first.
  events.sort((x, y) => x.offset - y.offset || x.stream - y.stream);
  return events;
}

/** UI read-out for the polyrhythm circle: needle phase and the last fired pulses. */
export interface PolyReadout {
  /** 0..1 position around the circle for the sweeping needle */
  phase: number;
  /** Index of the most recently sounded base-meter tick, or -1 */
  base: number;
  /** Index of the most recently sounded pulse in each voice, or -1 */
  voices: number[];
}

interface QueuedPulse extends PolyEvent {
  time: number;
  cycleSec: number;
}

/** Advance by the distance to the next pulse. Equal offsets share an exact
 * time, and tempo changes only scale the remaining part of a measure. */
export class PolyClock {
  private events: PolyEvent[] = [];
  private cursor = 0;
  private beats = 0;
  private subdivision = 0;
  private pulses: number[] = [];
  private pending: QueuedPulse[] = [];
  private last?: QueuedPulse;
  private base = -1;
  private voices: number[] = [];

  next(time: number, s: Settings) {
    const { beats, subdivision, polyrhythm: { voices } } = s;
    if (this.beats !== beats || this.subdivision !== subdivision ||
        this.pulses.length !== voices.length || voices.some((v, i) => v.pulses !== this.pulses[i])) {
      this.beats = beats;
      this.subdivision = subdivision;
      this.pulses = voices.map(v => v.pulses);
      this.events = polyEventsForCycle(beats * subdivision, this.pulses);
      this.cursor = 0;
    }
    const cycleSec = 60 / s.bpm * beats;
    const event = this.events[this.cursor++];
    const nextOffset = this.events[this.cursor]?.offset ?? 1;
    if (this.cursor === this.events.length) this.cursor = 0;
    this.pending.push({ ...event, time, cycleSec });
    return { event, nextTime: time + (nextOffset - event.offset) * cycleSec };
  }

  // Keep the last pulse of each stream, even for sparse voices at 20 BPM.
  // Discard consumed events whether or not a frame was painted.
  consume(now: number) {
    while (this.pending.length && this.pending[0].time <= now) {
      const pulse = this.last = this.pending.shift()!;
      if (pulse.stream === BASE_STREAM) this.base = pulse.index;
      else this.voices[pulse.stream] = pulse.index;
    }
  }

  position(now: number, s: Settings): PolyReadout | null {
    this.consume(now);
    if (!this.last) return null;
    const { offset, time, cycleSec } = this.last;
    return {
      phase: (offset + (now - time) / cycleSec) % 1,
      base: this.base,
      voices: s.polyrhythm.voices.map((v, i) => v.enabled ? this.voices[i] ?? -1 : -1),
    };
  }
}
