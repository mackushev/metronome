import { CLICK_VOLUME_FACTOR, isSubMuted, type Settings, type SoundName } from '../state';
import { GapCycle } from '../gap-click';
import { BASE_STREAM, PolyClock, type PolyReadout } from './poly-clock';
import { scheduleSound, type TickKind } from './sounds';

export interface Position {
  beatIndex: number;
  subIndex: number;
  /** This tick belongs to a silent Gap Click measure. */
  gap?: boolean;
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
  measureStart?: number;
  /** When set, this is a count-in beat and the number to display (N..1). */
  countIn?: number;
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
  private measureStart = 0;
  private pos: Position = { beatIndex: 0, subIndex: 0 };
  private scheduled: ScheduledTick[] = [];

  private gap = new GapCycle();
  private poly = new PolyClock();
  private watchdog: number | undefined;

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

  /** Called when each beat is scheduled (used by the speed trainer) */
  onBeatScheduled: ((audioTime: number, beatIndex: number) => void) | null = null;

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
      try {
        this.ctx = new Ctor();
      } catch {
        this.onAudioIssue?.('unsupported');
        return null;
      }
    }
    if (!this.master) {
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
    this.pos = { beatIndex: 0, subIndex: 0 };
    this.scheduled = [];
    this.gap = new GapCycle();
    this.poly = new PolyClock();
    // A one-bar count-in precedes real playback in the modes where it helps you
    // get ready: exercises, and the metronome while the speed trainer is on.
    // Plain metronome and polyrhythm start immediately.
    const s0 = this.getSettings();
    const wantsCountIn = s0.mode === 'exercises' || (s0.mode === 'metronome' && s0.trainer.enabled);
    this.countInTotal = wantsCountIn ? s0.beats : 0;
    this.countInRemaining = this.countInTotal;
    // Each run owns a distinct output. A late resume or timeout from an
    // earlier run must never start, mute or report failure for a new one.
    const output = this.master;
    const blocked = () => {
      if (this.master !== output) return;
      this.stop();
      this.onAudioIssue?.('blocked');
    };
    this.nextTime = Infinity;
    this.timer = window.setInterval(() => this.schedule(), TIMER_MS);
    this.watchdog = window.setTimeout(() => {
      if (ctx.state !== 'running') blocked();
    }, 1500);
    void ctx.resume().then(() => {
      if (this.master !== output) return;
      window.clearTimeout(this.watchdog);
      const offset = this.getSettings().audioOffsetSec;
      this.nextTime = ctx.currentTime + 0.08 - Math.min(0, offset);
      this.schedule();
    }, blocked);
  }

  stop(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    window.clearTimeout(this.watchdog);
    this.timer = null;
    // Already scheduled voices and clicks can start after stop(). Isolate
    // them from both the speakers and the next playback session.
    this.master?.disconnect();
    this.master = null;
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
  position(): (Position & { fraction: number; countIn?: number; measureStart?: number }) | null {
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
      measureStart: current.measureStart,
      gap: current.gap,
    };
  }

  polyPosition(): PolyReadout | null {
    if (!this.ctx || !this.running) return null;
    return this.poly.position(this.ctx.currentTime, this.getSettings());
  }

  private schedule(): void {
    if (!this.running || !Number.isFinite(this.nextTime)) return;
    const now = this.ctx!.currentTime;
    const settings = this.getSettings();
    const poly = settings.mode === 'polyrhythm';
    // A past visual marker may still own a future sound on a calibrated device.
    const expiredBefore = now - Math.max(0, settings.audioOffsetSec);
    this.master!.gain.value = settings.volume;
    if (this.countInRemaining > 0) {
      const end = this.nextTime + this.countInRemaining * 60 / settings.bpm;
      if (end < expiredBefore) {
        this.nextTime = end;
        this.countInRemaining = 0;
      }
    }
    // Bound catch-up after sleep to one bar. Skip whole bars algebraically,
    // keeping the current grid phase without replaying expired callbacks.
    const barSec = 60 / settings.bpm * settings.beats;
    const missed = Math.floor((expiredBefore - this.nextTime) / barSec);
    if (missed > 0 && !this.countInRemaining) {
      this.nextTime += missed * barSec;
      this.measureStart += missed * barSec;
      if (!poly) this.gap.skip(missed, settings.gapClick);
    }
    const horizon = now + LOOKAHEAD_SEC - Math.min(0, settings.audioOffsetSec);
    while (this.nextTime < horizon) {
      const s = this.getSettings();
      const onset = audioTimeForVisualTime(this.nextTime, s.audioOffsetSec);
      // Web Audio would play every past start immediately, as one loud burst.
      const audible = onset >= now;
      if (poly) this.schedulePulse(s, onset, audible);
      else this.scheduleTick(s, onset, audible);
    }
    if (poly) this.poly.consume(now);
    // Always retain the current tick until its successor has actually begun.
    while (this.scheduled.length > 1 && this.scheduled[1].time <= now) this.scheduled.shift();
  }

  private scheduleTick(s: Settings, onset: number, audible: boolean) {
    if (this.countInRemaining > 0) {
      const intervalSec = 60 / s.bpm;
      const beatIndex = (this.countInTotal - this.countInRemaining) % s.beats;
      if (audible) scheduleSound(this.ctx!, this.master!, s.sound, 'accent', onset, TICK_BEAT_LEVEL);
      this.scheduled.push({
        beatIndex, subIndex: 0, time: this.nextTime, intervalSec, countIn: this.countInRemaining--,
      });
      this.nextTime += intervalSec;
      return;
    }

    if (this.pos.beatIndex >= s.beats) this.pos = { beatIndex: 0, subIndex: 0 };
    if (this.pos.subIndex >= s.subdivision) this.pos = { ...this.pos, subIndex: 0 };
    const { beatIndex, subIndex } = this.pos;
    if (subIndex === 0) {
      if (beatIndex === 0) {
        this.measureStart = this.nextTime;
        this.gap.begin(s.gapClick);
      }
      this.onBeatScheduled?.(this.nextTime, beatIndex);
      // The trainer can change the tempo on this very beat.
      s = this.getSettings();
    }
    const intervalSec = 60 / s.bpm / s.subdivision;
    if (s.voiceCount) this.ensureVoiceLoaded();
    if (audible && this.gap.allows(beatIndex, subIndex)) this.soundTick(s, this.pos, onset, s.voiceCount);
    this.scheduled.push({ ...this.pos, time: this.nextTime, intervalSec, measureStart: this.measureStart, gap: this.gap.silent });
    this.pos = advance(this.pos, s.beats, s.subdivision);
    this.nextTime += intervalSec;
  }

  private soundTick(s: Settings, pos: Position, onset: number, speak: boolean) {
    const kind = tickKind(s, pos);
    if (kind === 'silent') return;
    const word = speak ? countSyllable(s.subdivision, pos.beatIndex, pos.subIndex) : null;
    const voice = word && this.voiceBuffers.get(word);
    if (voice) {
      this.playVoice(voice, onset, kind === 'accent' ? 1 : pos.subIndex === 0 ? 0.9 : 0.72);
    } else {
      const level = pos.subIndex === 0 ? TICK_BEAT_LEVEL : CLICK_VOLUME_FACTOR[s.clickVolume];
      scheduleSound(this.ctx!, this.master!, s.sound, kind, onset, level);
    }
  }

  private schedulePulse(s: Settings, onset: number, audible: boolean) {
    const { event, nextTime } = this.poly.next(this.nextTime, s);
    const { stream, index } = event;
    if (stream === BASE_STREAM) {
      if (index === 0) this.measureStart = this.nextTime;
      const pos = { beatIndex: Math.floor(index / s.subdivision), subIndex: index % s.subdivision };
      if (audible) this.soundTick(s, pos, onset, false);
      this.scheduled.push({ ...pos, time: this.nextTime, measureStart: this.measureStart,
        intervalSec: 60 / s.bpm / s.subdivision });
    } else {
      const voice = s.polyrhythm.voices[stream];
      if (audible && voice.enabled && !voice.muted.includes(index)) {
        const kind: TickKind = index === 0 ? 'accent' : 'normal';
        scheduleSound(this.ctx!, this.master!, voice.sound, kind, onset, 0.45, voice.volume);
      }
    }
    this.nextTime = nextTime;
  }
}
