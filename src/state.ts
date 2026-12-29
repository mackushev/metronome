import { isThemeName, type ThemeName } from './themes';

/** tick — the beat sounds like a regular subdivision tick */
export type BeatState = 'normal' | 'accent' | 'mute' | 'tick';
export type SoundName = 'click' | 'beep' | 'cowbell' | 'kick' | 'snare' | 'hihat' | 'ride';
/** Loudness of subdivision clicks relative to beats */
export type ClickVolume = 'soft' | 'medium' | 'equal';

/** Top-level pages. */
export type AppMode = 'metronome' | 'exercises' | 'polyrhythm' | 'songs' | 'studio' | 'scores';

/**
 * One polyrhythm voice (a limb). It fires `pulses` evenly-spaced hits across the
 * shared cycle (one bar of the base meter). Any pulse can be individually muted.
 */
export interface PolyVoice {
  /** Whether this voice sounds at all (toggled from the voices panel) */
  enabled: boolean;
  /** Number of evenly-spaced pulses across the bar */
  pulses: number;
  /** Sound timbre for this voice */
  sound: SoundName;
  /** Per-voice gain, 0..1 */
  volume: number;
  /** Indices of muted pulses */
  muted: number[];
}

/**
 * Polyrhythm: the base meter (the metronome's `beats`) defines the cycle and the
 * audible "main rhythm" ticks; on top of it up to four independent limb voices
 * each spread their own pulse count across the very same bar (e.g. 3-over-4).
 */
export interface PolyrhythmSettings {
  /** The four limb voices, fixed length POLY_VOICES */
  voices: PolyVoice[];
}

export interface TrainerStage {
  deltaSec: number;
  stepBpm: number;
  maxBpm: number | null;
}

export interface TrainerSettings {
  enabled: boolean;
  stages: TrainerStage[];
}

export interface GapClickSettings {
  enabled: boolean;
  /** Place the silent run at a random position within each cycle. */
  random: boolean;
  /** Number of audible measures in each cycle. */
  clickBars: number;
  /** Number of consecutive silent measures in each cycle. */
  gapBars: number;
}

export interface ExerciseState {
  /** Required practice collection; empty means the user has not chosen yet. */
  group: string;
  /** Currently shown item id; null until content loads / first selection. */
  currentId: string | null;
  /** Selected page filter: a set of page ids; empty = every page is active. */
  pages: string[];
  /** Selected topics; empty means all topics in the chosen group. */
  topics: string[];
  /** Auto-advance picks a random item within the filter instead of the next one. */
  random: boolean;
  /** Auto-advance interval in seconds; 0 = off. */
  autoSec: number;
}

export interface Settings {
  /** Active top-level page mode (selected by the tabs at the top) */
  mode: AppMode;
  showPolyrhythm: boolean;
  /** Complete visual theme: palette, typography, geometry and layout chrome. */
  theme: ThemeName;
  bpm: number;
  /** Number of beats per measure */
  beats: number;
  /** Clicks per beat */
  subdivision: number;
  sound: SoundName;
  /** Speak the count out loud ("one and two and…") instead of the click, where
      a standard vocalization exists for the current subdivision. */
  voiceCount: boolean;
  /** Volume 0..1 */
  volume: number;
  /** Audio onset offset relative to the visual beat, in seconds. Positive delays sound. */
  audioOffsetSec: number;
  /** Subdivision clicks vs beats loudness ratio */
  clickVolume: ClickVolume;
  /** Individually muted subdivision clicks, keys "beatIndex-subIndex" */
  mutedSubs: string[];
  /** State of each beat in the measure, length = beats */
  beatStates: BeatState[];
  trainer: TrainerSettings;
  gapClick: GapClickSettings;
  exercise: ExerciseState;
  polyrhythm: PolyrhythmSettings;
}

export const BPM_MIN = 20;
export const BPM_MAX = 300;
// Symmetric calibration range; the UI presents the inverse as highlight timing.
export const AUDIO_OFFSET_MIN = -0.6;
export const AUDIO_OFFSET_MAX = 0.6;
export const AUDIO_OFFSET_STEP = 0.01;
export const AUDIO_OFFSET_SNAP_SEC = 0.03;
export const BEATS_MIN = 1;
export const BEATS_MAX = 8;
export const SUBDIVISIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
/** Number of polyrhythm limb voices. */
export const POLY_VOICES = 4;
/** Each voice fires 1..POLY_PULSES_MAX evenly-spaced pulses across the bar. */
export const POLY_PULSES_MIN = 1;
export const POLY_PULSES_MAX = 9;
export const SOUNDS: { name: SoundName; label: string }[] = [
  { name: 'click', label: 'Click' },
  { name: 'beep', label: 'Beep' },
  { name: 'cowbell', label: 'Cowbell' },
  { name: 'ride', label: 'Ride' },
  { name: 'snare', label: 'Snare' },
  { name: 'hihat', label: 'Hi-hat' },
  { name: 'kick', label: 'Kick' },
];

/** Display label + ring color for each polyrhythm voice (index 0..POLY_VOICES-1). */
export const VOICE_META: { label: string; color: string }[] = [
  { label: 'Voice 1', color: 'var(--voice-0)' },
  { label: 'Voice 2', color: 'var(--voice-1)' },
  { label: 'Voice 3', color: 'var(--voice-2)' },
  { label: 'Voice 4', color: 'var(--voice-3)' },
];

/** Gain multiplier for subdivision clicks per balance position */
export const CLICK_VOLUME_FACTOR: Record<ClickVolume, number> = {
  soft: 0.18,
  medium: 0.6,
  equal: 1,
};

export function clampBpm(value: number): number {
  return Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(value)));
}

export function defaultBeatStates(beats: number): BeatState[] {
  return Array.from({ length: beats }, (_, i) => (i === 0 ? 'accent' : 'normal'));
}

/** When the number of beats changes, keep already configured accents/mutes */
export function resizeBeatStates(prev: BeatState[], beats: number): BeatState[] {
  return Array.from({ length: beats }, (_, i) => prev[i] ?? 'normal');
}

export function subKey(beatIndex: number, subIndex: number): string {
  return `${beatIndex}-${subIndex}`;
}

export function isSubMuted(mutedSubs: string[], beatIndex: number, subIndex: number): boolean {
  return mutedSubs.includes(subKey(beatIndex, subIndex));
}

export function toggleSubMute(mutedSubs: string[], beatIndex: number, subIndex: number): string[] {
  const key = subKey(beatIndex, subIndex);
  return mutedSubs.includes(key) ? mutedSubs.filter((k) => k !== key) : [...mutedSubs, key];
}

/** Toggle a numeric index in a muted-pulse list (used by the polyrhythm rings) */
export function togglePolyMute(muted: number[], index: number): number[] {
  return muted.includes(index) ? muted.filter((i) => i !== index) : [...muted, index];
}

export function cycleBeatState(state: BeatState): BeatState {
  switch (state) {
    case 'normal':
      return 'accent';
    case 'accent':
      return 'tick';
    case 'tick':
      return 'mute';
    case 'mute':
      return 'normal';
  }
}

/** Default drum-kit layout for the four limb voices. */
export function defaultVoices(): PolyVoice[] {
  return [
    { enabled: true, pulses: 3, sound: 'ride', volume: 0.8, muted: [] },
    { enabled: true, pulses: 4, sound: 'snare', volume: 0.8, muted: [] },
    { enabled: true, pulses: 3, sound: 'hihat', volume: 0.8, muted: [] },
    { enabled: true, pulses: 2, sound: 'kick', volume: 0.8, muted: [] },
  ];
}

export const DEFAULT_STAGE: TrainerStage = { deltaSec: 30, stepBpm: 5, maxBpm: null };
export const GAP_BARS_MIN = 1;
export const GAP_BARS_MAX = 16;

export function defaultSettings(): Settings {
  return {
    mode: 'metronome',
    showPolyrhythm: false,
    theme: 'classic',
    bpm: 120,
    beats: 4,
    subdivision: 1,
    sound: 'click',
    voiceCount: false,
    volume: 0.8,
    audioOffsetSec: 0,
    clickVolume: 'soft',
    mutedSubs: [],
    beatStates: defaultBeatStates(4),
    trainer: { enabled: false, stages: [{ ...DEFAULT_STAGE }] },
    gapClick: { enabled: false, random: false, clickBars: 1, gapBars: 1 },
    exercise: { group: '', currentId: null, pages: [], topics: [], random: false, autoSec: 0 },
    polyrhythm: { voices: defaultVoices() },
  };
}

function parsePolyrhythm(raw: unknown, fallback: PolyrhythmSettings): PolyrhythmSettings {
  const p = raw as Record<string, unknown> | undefined;
  const rawVoices = p?.voices;
  if (!Array.isArray(rawVoices)) return fallback;
  const validSound = (v: unknown, def: SoundName): SoundName =>
    SOUNDS.some((s) => s.name === v) ? (v as SoundName) : def;
  const voices = fallback.voices.map((def, i) => {
    const v = rawVoices[i] as Record<string, unknown> | undefined;
    if (!v) return { ...def };
    const n = Number(v.pulses);
    const pulses = Number.isFinite(n)
      ? Math.min(POLY_PULSES_MAX, Math.max(POLY_PULSES_MIN, Math.round(n)))
      : def.pulses;
    const vol = Number(v.volume);
    return {
      enabled: typeof v.enabled === 'boolean' ? v.enabled : def.enabled,
      pulses,
      sound: validSound(v.sound, def.sound),
      volume: Number.isFinite(vol) ? Math.min(1, Math.max(0, vol)) : def.volume,
      muted: Array.isArray(v.muted)
        ? v.muted.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x >= 0 && x < pulses)
        : [],
    };
  });
  return { voices };
}

function boundedInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

function parseExercise(raw: unknown, fallback: ExerciseState): ExerciseState {
  const e = raw as Record<string, unknown> | undefined;
  if (!e) return fallback;
  // Migrate the legacy single-page filter (`page: string`) to the page set.
  const pages = Array.isArray(e.pages)
    ? e.pages.filter((p): p is string => typeof p === 'string')
    : typeof e.page === 'string' && e.page
      ? [e.page]
      : fallback.pages;
  return {
    group: typeof e.group === 'string' ? e.group : '',
    currentId: typeof e.currentId === 'string' ? e.currentId : null,
    pages,
    topics: Array.isArray(e.topics)
      ? [...new Set(e.topics.filter((topic): topic is string => typeof topic === 'string' && topic.length > 0))]
      : typeof e.topic === 'string' && e.topic ? [e.topic] : fallback.topics,
    random: typeof e.random === 'boolean' ? e.random : fallback.random,
    autoSec: typeof e.autoSec === 'number' && e.autoSec > 0 ? boundedInt(e.autoSec, 2, 600, 0) : fallback.autoSec,
  };
}

const STORAGE_KEY = 'metronome-settings-v1';

function parseTrainerStage(raw: unknown): TrainerStage {
  const s = raw as Record<string, unknown>;
  const cap = boundedInt(s?.maxBpm, BPM_MIN, BPM_MAX, NaN);
  return {
    deltaSec: boundedInt(s?.deltaSec, 2, 600, DEFAULT_STAGE.deltaSec),
    stepBpm: boundedInt(s?.stepBpm, 1, 60, DEFAULT_STAGE.stepBpm),
    maxBpm: Number.isFinite(cap) ? cap : null,
  };
}

function parseTrainer(raw: unknown): TrainerSettings {
  const trainer = raw as Partial<TrainerSettings> | undefined;
  // A pre-stage trainer stored its only stage directly on the trainer object.
  const stages = Array.isArray(trainer?.stages) && trainer.stages.length ? trainer.stages : [trainer];
  return { enabled: trainer?.enabled === true, stages: stages.map(parseTrainerStage) };
}

function parseGapClick(raw: unknown, fallback: GapClickSettings): GapClickSettings {
  const gap = raw as Record<string, unknown> | undefined;
  if (!gap) return fallback;
  return {
    enabled: typeof gap.enabled === 'boolean' ? gap.enabled : fallback.enabled,
    random: typeof gap.random === 'boolean' ? gap.random : fallback.random,
    clickBars: boundedInt(gap.clickBars, GAP_BARS_MIN, GAP_BARS_MAX, fallback.clickBars),
    gapBars: boundedInt(gap.gapBars, GAP_BARS_MIN, GAP_BARS_MAX, fallback.gapBars),
  };
}

export function snapAudioOffset(value: number): number {
  if (!Number.isFinite(value) || Math.abs(value) < AUDIO_OFFSET_SNAP_SEC) return 0;
  const snapped = Number((Math.round(value / AUDIO_OFFSET_STEP) * AUDIO_OFFSET_STEP).toFixed(2));
  return Math.min(AUDIO_OFFSET_MAX, Math.max(AUDIO_OFFSET_MIN, snapped));
}

function parseAudioOffset(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? snapAudioOffset(n) : fallback;
}

export function loadSettings(): Settings {
  const fallback = defaultSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const beats = boundedInt(parsed.beats, BEATS_MIN, BEATS_MAX, fallback.beats);
    const states = Array.isArray(parsed.beatStates) ? (parsed.beatStates as BeatState[]) : [];

    const exercise = parseExercise(parsed.exercise, fallback.exercise);
    // Derive the mode: prefer an explicit field, else fall back to the legacy
    // exercise.enabled flag from before polyrhythm existed.
    // Library pages have dedicated URLs. The bare root opens a metronome mode.
    const validModes: AppMode[] = ['metronome', 'exercises', 'polyrhythm'];
    const legacyExerciseOn = Boolean(
      (parsed.exercise as { enabled?: unknown } | undefined)?.enabled,
    );
    const mode: AppMode = validModes.includes(parsed.mode as AppMode)
      ? (parsed.mode as AppMode)
      : legacyExerciseOn
        ? 'exercises'
        : 'metronome';

    return {
      mode,
      showPolyrhythm: typeof parsed.showPolyrhythm === 'boolean' ? parsed.showPolyrhythm : fallback.showPolyrhythm,
      theme: isThemeName(parsed.theme) ? parsed.theme : fallback.theme,
      bpm: clampBpm(Number(parsed.bpm) || fallback.bpm),
      beats,
      subdivision: (SUBDIVISIONS as readonly number[]).includes(Number(parsed.subdivision))
        ? Number(parsed.subdivision)
        : fallback.subdivision,
      sound: SOUNDS.some((s) => s.name === parsed.sound) ? (parsed.sound as SoundName) : fallback.sound,
      voiceCount: typeof parsed.voiceCount === 'boolean' ? parsed.voiceCount : fallback.voiceCount,
      volume:
        typeof parsed.volume === 'number' ? Math.min(1, Math.max(0, parsed.volume)) : fallback.volume,
      audioOffsetSec: parseAudioOffset(parsed.audioOffsetSec, fallback.audioOffsetSec),
      clickVolume:
        typeof parsed.clickVolume === 'string' && Object.hasOwn(CLICK_VOLUME_FACTOR, parsed.clickVolume)
          ? parsed.clickVolume
          : fallback.clickVolume,
      mutedSubs: Array.isArray(parsed.mutedSubs)
        ? parsed.mutedSubs.filter((k): k is string => typeof k === 'string' && /^\d+-\d+$/.test(k))
        : [],
      beatStates: resizeBeatStates(
        states.map((s) => (s === 'accent' || s === 'mute' || s === 'tick' ? s : 'normal')),
        beats,
      ),
      trainer: parseTrainer(parsed.trainer),
      gapClick: parseGapClick(parsed.gapClick, fallback.gapClick),
      exercise,
      polyrhythm: parsePolyrhythm(parsed.polyrhythm, fallback.polyrhythm),
    };
  } catch {
    return fallback;
  }
}

export type Listener = (settings: Settings) => void;

export class Store {
  private listeners = new Set<Listener>();

  private settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  get(): Settings {
    return this.settings;
  }

  update(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    this.persist();
    for (const fn of this.listeners) fn(this.settings);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Render once, then only when a subscribed settings slice changes. */
  observe(keys: readonly (keyof Settings)[], render: Listener): () => void {
    let previous = this.get();
    render(previous);
    return this.subscribe(next => {
      if (!keys.some(key => previous[key] !== next[key])) return;
      previous = next;
      render(next);
    });
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // private browsing mode — keep working without persistence
    }
  }
}
