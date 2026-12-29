export interface Backing {
  id: string;
  label: string;
  driveId?: string;
  cover?: string;
  album?: string;
}

export interface BeatSettings {
  anchor: number;
  click: number;
  enabled: boolean;
  flash: boolean;
}

export interface Mix extends BeatSettings {
  bpm: number;
  beats: number;
  unit: number;
  audio: number;
  speed: number;
}

export const backingId = /^audio-[a-f0-9]{32}$/;
export const driveId = /^[a-zA-Z0-9_-]{10,256}$/;

export function validCover(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 12288 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function validBacking(item: Backing) {
  return !!item && typeof item.id === 'string' && backingId.test(item.id) &&
    typeof item.label === 'string' && !!item.label.trim() && item.label.length <= 200 &&
    (item.album === undefined || (typeof item.album === 'string' && item.album.length <= 200)) &&
    (item.cover === undefined || validCover(item.cover)) &&
    (item.driveId === undefined || (typeof item.driveId === 'string' && driveId.test(item.driveId)));
}

const volume = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;

export function validBeatSettings(m: BeatSettings) {
  return !!m && Number.isFinite(m.anchor) && m.anchor >= 0 && m.anchor <= Number.MAX_SAFE_INTEGER / 1000 &&
    volume(m.click) && typeof m.enabled === 'boolean' && typeof m.flash === 'boolean';
}

export function validMix(m: Mix) {
  return validBeatSettings(m) && Number.isFinite(m.bpm) && m.bpm >= 20 && m.bpm <= 300 &&
    Number.isInteger(m.beats) && m.beats >= 1 && m.beats <= 16 && [2, 4, 8, 16].includes(m.unit) &&
    volume(m.audio) && Number.isInteger(m.speed) && m.speed >= 50 && m.speed <= 110 && m.speed % 5 === 0;
}

// Older mixes include a tempo and meter. The song is always authoritative.
export function initialMix({ bpm, beats, unit }: Pick<Mix, 'bpm' | 'beats' | 'unit'>, saved?: Partial<Mix>): Mix {
  return { bpm, beats, unit, anchor: saved?.anchor ?? 0, audio: saved?.audio ?? 85, click: saved?.click ?? 55,
    enabled: saved?.enabled ?? false, flash: saved?.flash ?? false, speed: saved?.speed ?? 100 };
}

// All positions, including saved loops, refer to unscaled seconds in the original file.
export function beatTime(m: Mix, index: number) { return m.anchor + index * 60 / m.bpm; }
export function beatAt(m: Mix, seconds: number) { return (seconds - m.anchor) * m.bpm / 60; }
export function barBeat(m: Mix, index: number) { return (index % m.beats + m.beats) % m.beats; }
