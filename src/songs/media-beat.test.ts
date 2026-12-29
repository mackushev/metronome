// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { initialMix } from './backing';
import { createBeatPulse } from './media-beat';

function fixture() {
  const pulse = document.createElement('span');
  const led = document.createElement('span');
  const beat = createBeatPulse(pulse);
  const clicks: number[] = [];
  const connect = (to: unknown) => to;
  const clock = {
    currentTime: 0,
    createGain: () => ({ connect, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }),
    createOscillator: () => ({ frequency: { value: 0 }, start: (t: number) => clicks.push(t), stop() {}, connect }),
  };
  const mix = initialMix({ bpm: 120, beats: 4, unit: 4 }, { enabled: true, anchor: 0.25 });
  beat.follow(led, mix);
  function update(position: number, rate = 1, end = Infinity) {
    beat.update(mix, position, rate, end, true, clock as unknown as AudioContext);
  }
  return { led, clock, clicks, update };
}

it('recovers the current downbeat once after a long media stall', () => {
  const { led, update, clicks, clock } = fixture();
  update(0.25);
  clock.currentTime = 2.01;
  update(2.26);
  expect(led.textContent).toBe('1');
  expect(led.classList.contains('strong')).toBe(true);
  update(2.27);
  expect(clicks).toEqual([0, 2.01]);
});

it.each([0.5, 0.7, 0.95, 1, 1.1])('aligns flash and click at %sx, excluding the loop endpoint', rate => {
  const { led, update, clicks, clock } = fixture();
  for (let n = 0; n < 300; n++) {
    clock.currentTime = n * 0.02;
    const position = 0.25 + clock.currentTime * rate;
    if (position >= 2.25) break;
    update(position, rate, 2.25);
    expect(led.textContent).toBe(String(1 + Math.floor((position - 0.25) * 2 + 1e-5)));
  }
  expect(clicks).toHaveLength(4);
  clicks.forEach((time, i) => expect(time).toBeCloseTo(i * 0.5 / rate, 8));
});
