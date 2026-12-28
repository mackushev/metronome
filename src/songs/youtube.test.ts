// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { bindPlayer } from './youtube';

const steps = [70, 75, 80, 85, 90, 95, 100, 105, 110];

async function setup(rates = steps.map(n => n / 100)) {
  vi.useFakeTimers();
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  const slider = document.querySelector<HTMLInputElement>('#song-speed')!;
  const output = document.querySelector<HTMLOutputElement>('#song-speed-value')!;
  const reset = document.querySelector<HTMLButtonElement>('#song-speed-reset')!;
  const note = document.querySelector('#song-speed-note')!;
  type Options = ConstructorParameters<NonNullable<Window['YT']>['Player']>[1];
  let events: Options['events'];
  let rate = 1;
  const setPlaybackRate = vi.fn();
  window.YT = {
    Player: class {
      constructor(_mount: HTMLElement, options: Options) { events = options.events; }
      destroy = vi.fn();
      pauseVideo = vi.fn();
      getPlaybackRate = () => rate;
      getAvailablePlaybackRates = () => rates;
      setPlaybackRate = setPlaybackRate;
    },
  };
  const player = bindPlayer(vi.fn());
  await player.show('example0001');
  expect(slider.disabled).toBe(true);
  events!.onReady();
  return { slider, output, reset, note, player, setPlaybackRate,
    slide(percent: number) {
      slider.value = String(percent);
      slider.dispatchEvent(new Event('input'));
    },
    confirm(value: number) {
      rate = value;
      events.onPlaybackRateChange();
    },
  };
}

afterEach(() => {
  delete window.YT;
  vi.useRealTimers();
});

it('requests every 5% step and resets to normal speed', async () => {
  const { slider, reset, output, slide, confirm, setPlaybackRate } = await setup();
  expect(slider).toMatchObject({ type: 'range', min: '70', max: '110', step: '5', value: '100', disabled: false });
  for (const percent of steps) {
    slide(percent);
    expect(setPlaybackRate).toHaveBeenLastCalledWith(percent / 100);
    confirm(percent / 100);
    expect(slider.getAttribute('aria-valuetext')).toBe(percent + '%');
    expect(output.value).toBe(percent + '%');
  }
  reset.click();
  expect(setPlaybackRate).toHaveBeenLastCalledWith(1);
  confirm(1);
  expect(slider.value).toBe('100');
  expect(reset.disabled).toBe(true);
});

it('shows actual playback after rounding, silent rejection and a change inside YouTube', async () => {
  const { slider, output, note, slide, confirm, setPlaybackRate } = await setup([0.75, 1, 1.25]);
  slide(70);
  expect(setPlaybackRate).toHaveBeenCalledWith(0.7);
  confirm(0.75);
  vi.advanceTimersByTime(900);
  expect(slider.value).toBe('75');
  expect(note.textContent).toContain('70%');
  slide(80);
  vi.advanceTimersByTime(900);
  expect(output.value).toBe('75%');
  expect(note.textContent).toContain('80%');
  confirm(1);
  expect(note.textContent).toBe('');
  expect(slider.value).toBe('100');
});

it('ignores stale confirmations while dragging and cancels pending updates on close', async () => {
  const { slider, output, note, player, slide, confirm } = await setup();
  slide(75);
  slide(90);
  confirm(0.75);
  expect(slider.value).toBe('90');
  confirm(0.9);
  expect(note.textContent).toBe('');
  slide(95);
  player.clear();
  vi.advanceTimersByTime(1000);
  expect(slider.disabled).toBe(true);
  expect(output.value).toBe('100%');
  expect(note.textContent).toBe('');
});

it('disables the control for fixed-speed videos', async () => {
  const { slider, reset, note } = await setup([1]);
  expect(slider.disabled && reset.disabled).toBe(true);
  expect(note.textContent).toContain('unavailable');
});
