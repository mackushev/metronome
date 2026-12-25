import { CLICK_VOLUME_FACTOR, isSubMuted, type Settings, type SoundName } from '../state';
import { isGapEntryTick, isGapMeasure, randomGapStart } from '../gap-click';
import { scheduleSound, type TickKind } from './sounds';

export interface Position {
  beatIndex: number;
  subIndex: number;
  /** This tick belongs to a silent Gap Click measure. */
  gap?: boolean;
}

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

/** Pure transition to the next tick; extracted for tests */
export function advance(pos: Position, beats: number, subdivision: number): Position {
  let { beatIndex, subIndex } = pos;
  subIndex += 1;
  if (subIndex >= subdivision) {
    subIndex = 0;
    beatIndex += 1;
  }
  if (beatIndex >= beats) beatIndex = 0;
  return { beatIndex, subIndex };
}

/** Spoken beat numbers, index 0..7 → "one".."eight" (beats never exceed 8). */
export const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

/** Every syllable that may need a voice sample (used to preload the pack). */
export const VOICE_WORDS = [...NUMBER_WORDS, 'e', 'and', 'a', 'trip', 'let'];

/**
 * The spoken syllable for a grid position, or null when there is no standard
 * vocalization (subdivisions 5..8 past the beat) so the caller falls back to a
 * click. On the beat it is the number word; between beats it depends on the
 * subdivision: 2 → "and", 3 (triplet) → "trip"/"let", 4 → "e"/"and"/"a".
 */
export function countSyllable(subdivision: number, beatIndex: number, subIndex: number): string | null {
  if (subIndex === 0) return NUMBER_WORDS[beatIndex] ?? null;
  if (subdivision === 2) return subIndex === 1 ? 'and' : null;
  if (subdivision === 3) return subIndex === 1 ? 'trip' : subIndex === 2 ? 'let' : null;
  if (subdivision === 4) return ['e', 'and', 'a'][subIndex - 1] ?? null;
  return null;
}

/**
 * Shortest onset-to-onset gap (seconds) at which spoken syllables still read as
 * distinct. Below it the voice pack blurs into a drone. Tuned to the pack's
 * short syllables (bodies ~0.2–0.3 s; the samples carry extra trailing silence).
 */
export const VOICE_MIN_GAP_SEC = 0.22;

/** Gap between spoken syllables: subs 1–4 speak every tick, 5–8 only the beat. */
export function voiceOnsetGap(bpm: number, subdivision: number): number {
  return subdivision <= 4 ? 60 / bpm / subdivision : 60 / bpm;
}

/** True when the tempo/subdivision spaces the voice too tightly to stay clear. */
export function voiceTooFast(bpm: number, subdivision: number): boolean {
  return voiceOnsetGap(bpm, subdivision) < VOICE_MIN_GAP_SEC;
}

/** Convert a visual beat time into the audio onset time selected by the user. */
export function audioTimeForVisualTime(visualTime: number, offsetSec: number): number {
  return visualTime + offsetSec;
}

export function tickKind(settings: Settings, pos: Position): TickKind | 'silent' {
  if (pos.subIndex !== 0) {
    return isSubMuted(settings.mutedSubs, pos.beatIndex, pos.subIndex) ? 'silent' : 'sub';
  }
  const state = settings.beatStates[pos.beatIndex] ?? 'normal';
  if (state === 'mute') return 'silent';
  if (state === 'tick') return 'sub';
  return state === 'accent' ? 'accent' : 'normal';
}

interface ScheduledTick extends Position {
  time: number;
  intervalSec: number;
  /** When set, this is a count-in beat and the number to display (N..1). */
  countIn?: number;
}

/** A polyrhythm pulse already committed to the audio clock (for the UI read-out) */
interface PolyScheduled {
  time: number;
  stream: number;
  index: number;
  cycleStart: number;
  cycleDur: number;
}

const LOOKAHEAD_SEC = 0.12;
const TIMER_MS = 25;
/** A beat in the "tick" state plays the sub timbre at this fixed, audible level —
    it must not fade away with the ghost-note balance setting */
const TICK_BEAT_LEVEL = 0.5;

/**
 * Lookahead scheduler ("A Tale of Two Clocks"): a cheap setInterval
 * schedules clicks ahead of time against the precise AudioContext clock.
 */
export class MetronomeEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private timer: number | null = null;
  private nextTime = 0;
  private pos: Position = { beatIndex: 0, subIndex: 0 };
  private scheduled: ScheduledTick[] = [];

  // Gap Click is evaluated once per measure, so toggling/changing it cannot
  // cut a bar in half. A newly enabled cycle always begins at measure 0.
  private gapMeasureIndex = 0;
  private gapMeasureMuted = false;
  private gapEntryMeasure = false;
  private gapWasEnabled = false;
  private gapRandomStart: number | undefined;
  private gapRandomEndedCycle = false;

  // Count-in: whole beats still to play before real measure 0 begins, and the
  // total we started with (so we can derive the swept beat index for the UI).
  private countInRemaining = 0;
  private countInTotal = 0;

  // Voice-count sample pack: decoded syllable buffers, loaded lazily the first
  // time voice counting is used. Until ready, the scheduler falls back to clicks.
  private voiceBuffers = new Map<string, AudioBuffer>();
  private voiceLoading = false;
  private voiceLoaded = false;
  private voiceFailed = false;

  // Polyrhythm scheduling state
  private polyEvents: PolyEvent[] = [];
  private polyCursor = 0;
  private polyCycleStart = Number.NaN;
  private polyScheduled: PolyScheduled[] = [];
  private polyKey = '';

  /** Called when each beat is scheduled (used by the speed trainer) */
  onBeatScheduled: ((audioTime: number, beatIndex: number) => void) | null = null;

  /** First scheduled working beat, in audio-clock seconds, for either scheduler. */
  practiceStart: number | null = null;

  /** Called when audio cannot work: no Web Audio support or playback blocked */
  onAudioIssue: ((issue: 'unsupported' | 'blocked') => void) | null = null;

  private readonly getSettings: () => Settings;

  constructor(getSettings: () => Settings) {
    this.getSettings = getSettings;
  }

  get running(): boolean {
    return this.timer !== null;
  }

  /** Precise audio clock; null before the first start */
  currentTime(): number | null {
    return this.ctx ? this.ctx.currentTime : null;
  }

  /** True when the context exists and is actually producing audio */
  audioRunning(): boolean {
    return this.running && this.ctx !== null && this.ctx.state === 'running';
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      // Older iOS Safari only exposes the webkit-prefixed constructor
      const w = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const Ctor = w.AudioContext ?? w.webkitAudioContext;
      if (!Ctor) {
        this.onAudioIssue?.('unsupported');
        return null;
      }
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.getSettings().volume;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  start(): void {
    if (this.running) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.practiceStart = null;
    this.pos = { beatIndex: 0, subIndex: 0 };
    this.scheduled = [];
    this.gapMeasureIndex = 0;
    this.gapMeasureMuted = false;
    this.gapEntryMeasure = false;
    this.gapWasEnabled = false;
    this.gapRandomStart = undefined;
    this.gapRandomEndedCycle = false;
    // A one-bar count-in precedes real playback in the modes where it helps you
    // get ready: exercises, and the metronome while the speed trainer is on.
    // Plain metronome and polyrhythm start immediately.
    const s0 = this.getSettings();
    const wantsCountIn = s0.mode === 'exercises' || (s0.mode === 'metronome' && s0.trainer.enabled);
    this.countInTotal = wantsCountIn ? s0.beats : 0;
    this.countInRemaining = this.countInTotal;
    this.polyScheduled = [];
    this.polyCursor = 0;
    this.polyCycleStart = Number.NaN;
    this.polyKey = '';
    // The context clock may stand still until resume() completes — wait for it,
    // otherwise a burst of catch-up clicks piles up
    this.nextTime = Number.POSITIVE_INFINITY;
    this.timer = window.setInterval(() => this.schedule(), TIMER_MS);
    void ctx
      .resume()
      .then(() => {
        if (!this.running) return;
        const offset = this.getSettings().audioOffsetSec;
        // For an early audio offset, keep the first sound in the future while
        // preserving the requested lead over the first visual beat.
        this.nextTime = this.ctx!.currentTime + 0.08 - Math.min(0, offset);
        this.schedule();
      })
      .catch(() => this.onAudioIssue?.('blocked'));
    // Watchdog: autoplay policies may keep the context suspended without rejecting
    window.setTimeout(() => {
      if (this.running && this.ctx && this.ctx.state !== 'running') {
        this.onAudioIssue?.('blocked');
      }
    }, 1500);
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.scheduled = [];
  }

  toggle(): void {
    this.running ? this.stop() : this.start();
  }

  /** One-off click outside the main loop (for sound/volume/balance preview).
      Pass `sound` to preview a specific timbre (e.g. a polyrhythm voice). */
  preview(kind: TickKind = 'normal', sound?: SoundName): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    void ctx.resume().catch(() => {});
    const s = this.getSettings();
    this.master!.gain.value = s.volume;
    scheduleSound(ctx, this.master!, sound ?? s.sound, kind, ctx.currentTime + 0.02, CLICK_VOLUME_FACTOR[s.clickVolume]);
  }

  /** Load and decode the voice-count pack once; safe to call every schedule. */
  private ensureVoiceLoaded(): void {
    if (this.voiceLoaded || this.voiceLoading || this.voiceFailed || !this.ctx) return;
    this.voiceLoading = true;
    const base = (import.meta.env.BASE_URL || '/').replace(/\/$/, '');
    void Promise.all(
      VOICE_WORDS.map(async (word) => {
        const res = await fetch(`${base}/voice/en/${word}.wav`);
        const buf = await this.ctx!.decodeAudioData(await res.arrayBuffer());
        this.voiceBuffers.set(word, buf);
      }),
    )
      .then(() => {
        this.voiceLoaded = true;
      })
      .catch(() => {
        // Missing/undecodable pack — keep clicking, never retry-storm.
        this.voiceBuffers.clear();
        this.voiceLoaded = false;
        this.voiceFailed = true;
      })
      .finally(() => {
        this.voiceLoading = false;
      });
  }

  /** Fire a decoded voice syllable on the precise clock, like a scheduled click. */
  private playVoice(buffer: AudioBuffer, time: number, gain: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.master!);
    src.start(time);
  }

  /**
   * Current position for the UI: which tick is sounding and the fraction
   * of the way to the next one. Returns null when stopped or not yet started.
   */
  position(): (Position & { fraction: number; countIn?: number }) | null {
    if (!this.ctx || !this.running) return null;
    const now = this.ctx.currentTime;
    let current: ScheduledTick | null = null;
    for (const tick of this.scheduled) {
      if (tick.time <= now) current = tick;
      else break;
    }
    if (!current) return null;
    const fraction = Math.min(1, (now - current.time) / current.intervalSec);
    return {
      beatIndex: current.beatIndex,
      subIndex: current.subIndex,
      fraction,
      countIn: current.countIn,
      gap: current.gap,
    };
  }

  /**
   * Polyrhythm read-out for the UI: the sweeping-needle phase (0..1 around the
   * circle) plus the most recently sounded pulse index in each rhythm.
   * Returns null when stopped or before the first cycle is scheduled.
   */
  polyPosition(): PolyReadout | null {
    if (!this.ctx || !this.running) return null;
    const now = this.ctx.currentTime;
    let phase = 0;
    let current: PolyScheduled | null = null;
    let base = -1;
    const voiceSettings = this.getSettings().polyrhythm.voices;
    const voices = voiceSettings.map(() => -1);
    for (const ev of this.polyScheduled) {
      if (ev.time <= now) {
        current = ev;
        if (ev.stream === BASE_STREAM) base = ev.index;
        // Disabled voices stay dark (they make no sound, so no highlight)
        else if (ev.stream < voices.length && voiceSettings[ev.stream]?.enabled) {
          voices[ev.stream] = ev.index;
        }
      } else break;
    }
    if (current && current.cycleDur > 0) {
      phase = ((now - current.cycleStart) / current.cycleDur) % 1;
      if (phase < 0) phase += 1;
    }
    return { phase, base, voices };
  }

  private schedule(): void {
    if (!this.running) return;
    if (this.getSettings().mode === 'polyrhythm') {
      this.schedulePoly();
      return;
    }
    const ctx = this.ctx!;
    while (
      this.nextTime < ctx.currentTime + LOOKAHEAD_SEC ||
      audioTimeForVisualTime(this.nextTime, this.getSettings().audioOffsetSec) <
        ctx.currentTime + LOOKAHEAD_SEC
    ) {
      const s = this.getSettings();

      // Count-in phase: one accent click per beat, no subdivisions, and none of
      // the measure-start callbacks (trainer / exercise auto-advance stay put
      // until real playback begins).
      if (this.countInRemaining > 0) {
        const beatInterval = 60 / this.getSettings().bpm;
        const idx = (this.countInTotal - this.countInRemaining) % s.beats;
        this.master!.gain.value = s.volume;
        scheduleSound(
          ctx,
          this.master!,
          s.sound,
          'accent',
          audioTimeForVisualTime(this.nextTime, s.audioOffsetSec),
          TICK_BEAT_LEVEL,
        );
        this.scheduled.push({
          beatIndex: idx,
          subIndex: 0,
          time: this.nextTime,
          intervalSec: beatInterval,
          countIn: this.countInRemaining,
        });
        this.countInRemaining -= 1;
        this.nextTime += beatInterval;
        continue;
      }

      // Settings may change on the fly — keep the position within the grid
      if (this.pos.beatIndex >= s.beats) this.pos = { beatIndex: 0, subIndex: 0 };
      if (this.pos.subIndex >= s.subdivision) this.pos = { ...this.pos, subIndex: 0 };

      if (this.pos.subIndex === 0) {
        if (this.pos.beatIndex === 0) {
          if (s.mode !== 'polyrhythm' && s.gapClick.enabled) {
            const previousMeasureWasGap = this.gapMeasureMuted;
            if (!this.gapWasEnabled) {
              this.gapMeasureIndex = 0;
              this.gapRandomStart = undefined;
              this.gapRandomEndedCycle = false;
            }
            const cycleBars = s.gapClick.clickBars + s.gapClick.gapBars;
            if (s.gapClick.random && this.gapMeasureIndex % cycleBars === 0) {
              // Keep separate random gaps from merging across a cycle boundary:
              // every silent run must remain exactly `gapBars` measures long.
              this.gapRandomStart = randomGapStart(
                s.gapClick,
                Math.random,
                this.gapRandomEndedCycle ? 1 : 0,
              );
              this.gapRandomEndedCycle = this.gapRandomStart === s.gapClick.clickBars;
            }
            this.gapMeasureMuted = isGapMeasure(
              this.gapMeasureIndex,
              s.gapClick,
              s.gapClick.random ? this.gapRandomStart : undefined,
            );
            this.gapEntryMeasure = this.gapMeasureMuted && !previousMeasureWasGap;
            this.gapWasEnabled = true;
          } else {
            this.gapMeasureMuted = false;
            this.gapEntryMeasure = false;
            this.gapWasEnabled = false;
            this.gapRandomStart = undefined;
            this.gapRandomEndedCycle = false;
          }
        }
        this.practiceStart ??= this.nextTime;
        this.onBeatScheduled?.(this.nextTime, this.pos.beatIndex);
      }
      // The trainer may have just changed the BPM — read the interval after the callback
      const interval = 60 / this.getSettings().bpm / s.subdivision;
      const kind = tickKind(this.getSettings(), this.pos);
      this.master!.gain.value = s.volume;
      if (s.voiceCount) this.ensureVoiceLoaded();
      const gapEntryTick = isGapEntryTick(
        this.gapMeasureMuted,
        this.gapEntryMeasure,
        this.pos.beatIndex,
        this.pos.subIndex,
      );
      if (kind !== 'silent' && (!this.gapMeasureMuted || gapEntryTick)) {
        // Speak the count where a syllable exists and the pack is ready;
        // otherwise (or on subdivisions 5..8) fall back to the click.
        const word = s.voiceCount ? countSyllable(s.subdivision, this.pos.beatIndex, this.pos.subIndex) : null;
        const voice = word ? this.voiceBuffers.get(word) : undefined;
        if (voice) {
          const gain = kind === 'accent' ? 1 : this.pos.subIndex === 0 ? 0.9 : 0.72;
          this.playVoice(voice, audioTimeForVisualTime(this.nextTime, s.audioOffsetSec), gain);
        } else {
          const subLevel =
            this.pos.subIndex === 0 ? TICK_BEAT_LEVEL : CLICK_VOLUME_FACTOR[s.clickVolume];
          scheduleSound(
            ctx,
            this.master!,
            s.sound,
            kind,
            audioTimeForVisualTime(this.nextTime, s.audioOffsetSec),
            subLevel,
          );
        }
      }

      this.scheduled.push({
        ...this.pos,
        time: this.nextTime,
        intervalSec: interval,
        gap: this.gapMeasureMuted,
      });
      this.pos = advance(this.pos, s.beats, s.subdivision);
      if (this.pos.beatIndex === 0 && this.pos.subIndex === 0 && this.gapWasEnabled) {
        this.gapMeasureIndex += 1;
      }
      this.nextTime += interval;
    }
    // Trim ticks that have already sounded so the queue does not grow
    const cutoff = ctx.currentTime - 1;
    while (this.scheduled.length > 1 && this.scheduled[0].time < cutoff) {
      this.scheduled.shift();
    }
  }

  /**
   * Polyrhythm loop. The base meter defines one cycle: `beats × subdivision`
   * ticks across one bar at the current BPM, sounding exactly like the metronome
   * (beats, accents, ghost subdivision ticks, per-tick mutes). On top of it each
   * limb voice spreads its own pulse count across the very same bar, with its own
   * sound and volume; a voice can be disabled, muted per pulse, or accented on 1.
   */
  private schedulePoly(): void {
    const ctx = this.ctx!;
    while (
      this.nextTime < ctx.currentTime + LOOKAHEAD_SEC ||
      audioTimeForVisualTime(this.nextTime, this.getSettings().audioOffsetSec) <
        ctx.currentTime + LOOKAHEAD_SEC
    ) {
      const s = this.getSettings();
      const beats = s.beats;
      const sub = s.subdivision;
      const baseTicks = beats * sub;
      const voices = s.polyrhythm.voices;
      const cycleDur = (60 / s.bpm) * beats;
      const key = `${beats}:${sub}:${voices.map((v) => v.pulses).join(',')}`;

      // (Re)start a cycle when its events are exhausted or the counts changed
      if (this.polyCursor >= this.polyEvents.length || key !== this.polyKey) {
        if (key !== this.polyKey || Number.isNaN(this.polyCycleStart)) {
          this.polyEvents = polyEventsForCycle(baseTicks, voices.map((v) => v.pulses));
          this.polyKey = key;
          this.polyCycleStart = this.nextTime;
        } else {
          // Advance to the next cycle, preserving phase continuity
          this.polyCycleStart += cycleDur;
        }
        this.polyCursor = 0;
      }

      const ev = this.polyEvents[this.polyCursor];
      const time = this.polyCycleStart + ev.offset * cycleDur;
      // The very first scheduling pass may produce a stale start time
      if (time < this.nextTime - 1e-6) {
        this.polyCursor += 1;
        continue;
      }

      this.master!.gain.value = s.volume;
      if (ev.stream === BASE_STREAM) {
        // The base meter: identical to the metronome (beats + ghost subdivisions)
        const pos = { beatIndex: Math.floor(ev.index / sub), subIndex: ev.index % sub };
        const kind = tickKind(s, pos);
        if (kind !== 'silent') {
          const level = pos.subIndex === 0 ? TICK_BEAT_LEVEL : CLICK_VOLUME_FACTOR[s.clickVolume];
          scheduleSound(
            ctx,
            this.master!,
            s.sound,
            kind,
            audioTimeForVisualTime(time, s.audioOffsetSec),
            level,
          );
        }
      } else {
        const voice = voices[ev.stream];
        if (voice && voice.enabled && !voice.muted.includes(ev.index)) {
          const kind: TickKind = ev.index === 0 ? 'accent' : 'normal';
          scheduleSound(
            ctx,
            this.master!,
            voice.sound,
            kind,
            audioTimeForVisualTime(time, s.audioOffsetSec),
            0.45,
            voice.volume,
          );
        }
      }

      this.practiceStart ??= time;
      this.polyScheduled.push({
        time,
        stream: ev.stream,
        index: ev.index,
        cycleStart: this.polyCycleStart,
        cycleDur,
      });
      this.polyCursor += 1;
      // Peek at the next event: if it fires at the same instant (coincident
      // pulse, e.g. both rhythms sharing the downbeat), keep nextTime unchanged
      // so the while-loop processes it without skipping.
      const peek = this.polyCursor < this.polyEvents.length ? this.polyEvents[this.polyCursor] : null;
      if (!peek || peek.offset !== ev.offset) {
        this.nextTime = time + 1e-4;
      }
    }
    // Trim pulses that already sounded so the queue does not grow
    const cutoff = ctx.currentTime - 1;
    while (this.polyScheduled.length > 1 && this.polyScheduled[0].time < cutoff) {
      this.polyScheduled.shift();
    }
  }
}
