export interface Backing {
  id: string;
  label: string;
  driveId?: string;
  cover?: string;
  album?: string;
}

export interface Mix {
  bpm: number;
  beats: number;
  unit: number;
  anchor: number;
  audio: number;
  click: number;
  enabled: boolean;
  flash: boolean;
  count: number;
  snap: 'off' | 'beat' | 'bar';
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

export function validMix(m: Mix) {
  const volume = (v: number) => Number.isInteger(v) && v >= 0 && v <= 100;
  return !!m && Number.isFinite(m.bpm) && m.bpm >= 20 && m.bpm <= 300 &&
    Number.isInteger(m.beats) && m.beats >= 1 && m.beats <= 16 && [2, 4, 8, 16].includes(m.unit) &&
    Number.isFinite(m.anchor) && m.anchor >= 0 && m.anchor <= Number.MAX_SAFE_INTEGER / 1000 &&
    volume(m.audio) && volume(m.click) && typeof m.enabled === 'boolean' && typeof m.flash === 'boolean' &&
    [0, 1, 2].includes(m.count) && ['off', 'beat', 'bar'].includes(m.snap) &&
    Number.isInteger(m.speed) && m.speed >= 50 && m.speed <= 110 && m.speed % 5 === 0;
}

export function initialMix({ bpm, beats, unit }: Pick<Mix, 'bpm' | 'beats' | 'unit'>): Mix {
  return { bpm, beats, unit, anchor: 0, audio: 85, click: 55, enabled: false, flash: false,
    count: 0, snap: 'off', speed: 100 };
}

// All positions, including saved loops, refer to unscaled seconds in the original file.
export function beatTime(m: Mix, index: number) { return m.anchor + index * 60 / m.bpm; }
export function beatAt(m: Mix, seconds: number) { return (seconds - m.anchor) * m.bpm / 60; }
export function barBeat(m: Mix, index: number) { return (index % m.beats + m.beats) % m.beats; }
export function snapTime(m: Mix, seconds: number, duration: number) {
  if (m.snap === 'off') return Math.min(duration, Math.round(seconds * 10) / 10);
  const step = m.snap === 'bar' ? m.beats : 1;
  const beat = Math.round(beatAt(m, seconds) / step) * step;
  return Math.min(duration, Math.max(0, beatTime(m, beat)));
}
