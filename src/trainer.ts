import { BPM_MAX, clampBpm, type TrainerSettings } from './state';

type Ramp = Pick<TrainerSettings, 'stages'>;

// Accumulating subdivision intervals can put an exact step a few nanoseconds
// before its boundary. Resolve all displays and the beat against the same step.
function stageAt(startBpm: number, elapsedSec: number, { stages }: Ramp) {
  let bpm = startBpm;
  let elapsed = Math.max(0, elapsedSec);
  for (const stage of stages) {
    const { deltaSec, stepBpm, maxBpm } = stage;
    const cap = maxBpm ?? BPM_MAX;
    if (deltaSec <= 0 || stepBpm <= 0) break;
    const steps = Math.floor((elapsed + 1e-7) / deltaSec);
    const needed = Math.max(0, Math.ceil((cap - bpm) / stepBpm));
    if (steps < needed) {
      const target = bpm + steps * stepBpm;
      const progress = Math.max(0, elapsed / deltaSec - steps);
      return {
        target: clampBpm(target),
        progress,
        seconds: (1 - progress) * deltaSec,
        step: Math.min(stepBpm, cap - target),
      };
    }
    elapsed -= needed * deltaSec;
    bpm = Math.max(bpm, cap);
    if (maxBpm === null || bpm >= BPM_MAX) break;
  }
  return { target: clampBpm(bpm), progress: 1, seconds: 0, step: 0 };
}

export function trainerTargetBpm(startBpm: number, elapsedSec: number, ramp: Ramp): number {
  return stageAt(startBpm, elapsedSec, ramp).target;
}

/** One calculation per frame for the progress ring and Stage caption. */
export function trainerStatus(startBpm: number, elapsedSec: number, ramp: Ramp, bpm: number) {
  const { progress, seconds, step } = stageAt(startBpm, elapsedSec, ramp);
  return {
    progress,
    text: step ? `${bpm} BPM · +${step} in ${Math.ceil(seconds)}s` : `${bpm} BPM · target reached`,
  };
}
