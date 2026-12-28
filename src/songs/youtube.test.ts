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
  let time = 0;
  let duration = 180;
  const playVideo = vi.fn();
  const pauseVideo = vi.fn();
  const seekTo = vi.fn();
  const setPlaybackRate = vi.fn();
  window.YT = {
    Player: class {
      constructor(_mount: HTMLElement, options: Options) { events = options.events; }
      destroy = vi.fn();
      pauseVideo = pauseVideo;
      playVideo = playVideo;
      seekTo = seekTo;
      getDuration = () => duration;
      getCurrentTime = () => time;
      getPlaybackRate = () => rate;
      getAvailablePlaybackRates = () => rates;
      setPlaybackRate = setPlaybackRate;
    },
  };
  const player = bindPlayer(vi.fn());
  await player.show('example0001');
  expect(slider.disabled).toBe(true);
  events!.onReady();
  return { slider, output, reset, note, player, setPlaybackRate, playVideo, pauseVideo, seekTo,
    position(seconds: number) { time = seconds; },
    duration(seconds: number) { duration = seconds; },
    state(data: number) { events.onStateChange({ data }); },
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

const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
const click = (id: string) => button(id).click();
const step = (amount: number) => document.querySelector<HTMLButtonElement>(`[data-seek="${amount}"]`)!.click();

it('steps speed by 5% on either side of the slider and honors limits', async () => {
  const { setPlaybackRate, confirm } = await setup();
  click('song-slower');
  expect(setPlaybackRate).toHaveBeenLastCalledWith(0.95);
  click('song-faster');
  click('song-faster');
  expect(setPlaybackRate).toHaveBeenLastCalledWith(1.05);
  click('song-faster');
  confirm(1.1);
  expect(button('song-faster').disabled).toBe(true);
  confirm(0.7);
  expect(button('song-slower').disabled).toBe(true);
});

it('captures A and B, repeats at B, pauses and resets without stopping playback', async () => {
  const video = await setup();
  video.position(12.4);
  click('loop-start');
  expect(video.playVideo).toHaveBeenCalledOnce();
  expect(button('loop-start').disabled).toBe(true);
  video.state(1);
  video.position(16.8);
  click('loop-stop');
  expect(video.seekTo).toHaveBeenCalledWith(12.4, true);
  expect(button('loop-trim').hidden).toBe(false);
  expect(button('loop-b').textContent).toBe('0:16.8');
  video.position(12.4);
  vi.advanceTimersByTime(100);
  video.position(16.81);
  vi.advanceTimersByTime(200);
  expect(video.seekTo).toHaveBeenCalledTimes(2);
  video.state(2);
  vi.advanceTimersByTime(900);
  expect(video.seekTo).toHaveBeenCalledTimes(2);
  video.position(13);
  video.state(1);
  click('loop-reset');
  expect(button('loop-trim').hidden).toBe(true);
  expect(button('loop-start').disabled).toBe(false);
  expect(video.pauseVideo).not.toHaveBeenCalled();
  video.position(20);
  vi.advanceTimersByTime(100);
  expect(video.seekTo).toHaveBeenCalledTimes(2);
  video.player.clear();
  expect(vi.getTimerCount()).toBe(0);
});

it('seeks to tenths, accumulates rapid steps, and bounds the requested position', async () => {
  const video = await setup();
  const seek = document.getElementById('song-seek') as HTMLInputElement;
  video.state(2);
  step(-1);
  expect(video.seekTo).toHaveBeenLastCalledWith(0, true);
  step(1);
  step(0.1);
  step(0.1);
  expect(video.seekTo).toHaveBeenLastCalledWith(1.2, true);
  seek.value = '179.6';
  seek.dispatchEvent(new Event('input'));
  expect(button('song-time').textContent).toBe('2:59.6');
  seek.dispatchEvent(new Event('change'));
  expect(video.seekTo).toHaveBeenLastCalledWith(179.6, true);
  step(1);
  expect(video.seekTo).toHaveBeenLastCalledWith(180, true);
  expect(video.playVideo).not.toHaveBeenCalled();
});

it('rejects reversed bounds, supports fine tuning of both ends and handles end of video', async () => {
  const video = await setup();
  video.position(7.6);
  click('loop-start');
  video.position(6);
  click('loop-stop');
  expect(button('loop-stop').disabled).toBe(false);
  expect(button('loop-status').textContent).toContain('after A');
  video.position(180);
  click('loop-stop');
  expect(button('loop-b-plus').disabled).toBe(true);
  video.state(0);
  expect(video.seekTo).toHaveBeenLastCalledWith(7.6, true);
  expect(video.playVideo).toHaveBeenCalledTimes(3);
  click('loop-a-plus');
  click('loop-b-minus');
  expect(video.seekTo).toHaveBeenLastCalledWith(7.7, true);
  expect(button('loop-a').textContent).toBe('0:07.7');
  expect(button('loop-b').textContent).toBe('2:59.9');
  video.player.clear();
  expect(button('loop-reset').disabled).toBe(true);
  expect(button('song-play').disabled).toBe(true);
});

it('updates duration on playback and clears unfinished loops when changing versions', async () => {
  const video = await setup();
  video.duration(0);
  video.state(5);
  expect(button('song-seek').disabled).toBe(true);
  click('loop-start');
  video.duration(245.2);
  video.state(1);
  expect(button('song-duration').textContent).toBe('4:05.2');
  await video.player.show('example0002');
  expect(button('loop-stop').disabled).toBe(true);
  expect(button('loop-status').textContent).toBe('');
  video.player.clear();
});
