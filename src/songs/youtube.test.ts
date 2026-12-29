import { bindScorePractice } from '../ui/score-practice';
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import type { SongLoop } from './model';
import { bindPlayer } from './youtube';
import { initialMix } from './backing';
import type { LoopActions } from './loops';

const mix = initialMix({ bpm: 120, beats: 3, unit: 4 });
const steps = [70, 75, 80, 85, 90, 95, 100, 105, 110];

async function setup(rates = steps.map(n => n / 100), chapters?: LoopActions['chapters']) {
  vi.useFakeTimers();
  let owner = 'user';
  const records: Record<string, Record<string, SongLoop>> = { user: {} };
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  for (const id of ['library', 'library-body', 'song-detail', 'song-media']) document.getElementById(id)!.hidden = false;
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
  const player = bindPlayer(vi.fn(), {
    chapters,
    read: () => records[owner],
    save: (id, value) => {
      if (value) records[owner][id] = value;
      else delete records[owner][id];
    },
    edit: vi.fn(),
    open: vi.fn(),
  });
  const saveBeat = vi.fn();
  await player.show('example0001', mix, saveBeat);
  expect(slider.disabled).toBe(true);
  events!.onReady();
  return { slider, output, reset, note, player, saveBeat, setPlaybackRate, playVideo, pauseVideo, seekTo,
    async open(id: string, account = 'user') {
      owner = account;
      records[owner] ??= {};
      await player.show(id, mix, saveBeat);
      events.onReady();
    },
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
  click('loop-mark');
  expect(video.playVideo).toHaveBeenCalledOnce();
  expect(button('loop-mark').textContent).toBe('End loop');
  video.state(1);
  video.position(16.8);
  click('loop-mark');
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
  click('loop-full');
  expect(button('loop-trim').hidden).toBe(true);
  expect(button('loop-mark').disabled).toBe(false);
  expect(video.pauseVideo).not.toHaveBeenCalled();
  video.position(20);
  vi.advanceTimersByTime(100);
  expect(video.seekTo).toHaveBeenCalledTimes(2);
  video.player.clear();
  expect(vi.getTimerCount()).toBe(0);
});

it('seeks to tenths, accumulates rapid steps, and bounds the requested position', async () => {
  const video = await setup();
  expect(document.querySelectorAll('#song-media input[type=range]:not([data-mix])')).toHaveLength(1);
  expect(document.querySelector('#song-media input[type=range]')).toBe(video.slider);
  video.state(2);
  step(-1);
  expect(video.seekTo).toHaveBeenLastCalledWith(0, true);
  step(1);
  step(0.1);
  step(0.1);
  expect(video.seekTo).toHaveBeenLastCalledWith(1.2, true);
  video.position(179.5);
  step(0.1);
  expect(video.seekTo).toHaveBeenLastCalledWith(179.6, true);
  step(1);
  expect(video.seekTo).toHaveBeenLastCalledWith(180, true);
  expect(video.playVideo).not.toHaveBeenCalled();
});

it('rejects reversed bounds, supports fine tuning of both ends and handles end of video', async () => {
  const video = await setup();
  video.position(7.6);
  click('loop-mark');
  video.position(6);
  click('loop-mark');
  expect(button('loop-mark').disabled).toBe(false);
  expect(button('loop-status').textContent).toContain('after A');
  video.position(180);
  click('loop-mark');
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
  expect(button('loop-full').disabled).toBe(true);
  expect(button('song-play').disabled).toBe(true);
});

it('updates duration on playback and clears unfinished loops when changing versions', async () => {
  const video = await setup();
  video.duration(0);
  video.state(5);
  click('loop-mark');
  video.duration(245.2);
  video.state(1);
  video.position(245);
  step(1);
  expect(video.seekTo).toHaveBeenLastCalledWith(245.2, true);
  await video.player.show('example0002', mix, vi.fn());
  expect(button('loop-mark').disabled).toBe(true);
  expect(button('loop-status').textContent).toBe('');
  video.player.clear();
});

const clips = () => [...document.querySelectorAll<HTMLButtonElement>('#loop-list button[aria-pressed]')];
const selected = () => clips().filter(row => row.getAttribute('aria-pressed') === 'true');
const visit = (index: number) => (clips()[index].previousElementSibling as HTMLButtonElement).click();
const bounds = (index: number) => clips()[index].previousElementSibling!.textContent;
const removeClip = (index: number) => {
  if (clips()[index].getAttribute('aria-pressed') !== 'true') clips()[index].click();
  click('loop-delete');
};

it('adds multiple loops with one button, switches between them and leaves playback unrestricted', async () => {
  const video = await setup();
  video.position(5);
  click('loop-mark');
  video.position(8);
  click('loop-mark');
  expect(button('loop-mark').textContent).toBe('Start loop');
  expect(selected()).toEqual([clips()[0]]);
  expect(bounds(0)).toContain('0:05.0 – 0:08.0');
  video.position(5);
  video.state(1);
  click('loop-full');
  video.position(20);
  click('loop-mark');
  expect(button('loop-full').textContent).toBe('Cancel');
  click('loop-full');
  expect(clips()).toHaveLength(1);
  expect(selected()).toHaveLength(0);
  click('loop-mark');
  video.position(22.5);
  click('loop-mark');
  expect(clips()).toHaveLength(2);
  expect(selected()).toEqual([clips()[1]]);
  expect(video.seekTo).toHaveBeenLastCalledWith(20, true);
  clips()[0].click();
  expect(selected()).toEqual([clips()[0]]);
  expect(video.seekTo).toHaveBeenLastCalledWith(5, true);
  click('loop-a-plus');
  expect(bounds(0)).toContain('0:05.1');
  expect(bounds(1)).toContain('0:20.0');
  clips()[0].click();
  expect(selected()).toHaveLength(0);
  expect(button('loop-full').getAttribute('aria-pressed')).toBe('true');
  expect(button('loop-trim').hidden).toBe(true);
  video.seekTo.mockClear();
  video.position(42);
  vi.advanceTimersByTime(900);
  expect(video.seekTo).not.toHaveBeenCalled();
  expect(video.pauseVideo).not.toHaveBeenCalled();
  video.player.clear();
});

it('keeps saved bounds per video and account but never auto-activates on reopening', async () => {
  const video = await setup();
  video.position(0);
  click('loop-mark');
  video.position(2);
  click('loop-mark');
  click('loop-b-plus');
  video.position(0);
  video.state(1);
  click('loop-mark');
  expect(selected()).toHaveLength(0);
  video.position(4);
  click('loop-mark');
  expect(clips()).toHaveLength(2);
  await video.open('example0002');
  expect(clips()).toHaveLength(0);
  await video.open('example0001', 'another-user');
  expect(clips()).toHaveLength(0);
  await video.open('example0001');
  expect(clips()).toHaveLength(2);
  expect(bounds(0)).toContain('0:02.1');
  expect(selected()).toHaveLength(0);
  removeClip(0);
  expect(selected()).toHaveLength(0);
  expect(bounds(0)).toContain('0:04.0');
  removeClip(0);
  expect(button('loop-list').hidden).toBe(true);
  expect(button('loop-full').getAttribute('aria-pressed')).toBe('true');
  await video.open('example0001');
  expect(clips()).toHaveLength(0);
  video.player.clear();
});

it('colors the slider and percentage by the confirmed direction and amount of speed change', async () => {
  const video = await setup();
  const bar = video.slider.parentElement!;
  const amount = () => bar.style.getPropertyValue('--speed-change');
  expect(bar.dataset.speed).toBe('normal');
  video.slide(85);
  expect(bar.dataset.speed).toBe('slow');
  expect(amount()).toBe('50%');
  video.confirm(0.7);
  vi.advanceTimersByTime(900);
  expect(amount()).toBe('100%');
  expect(video.output.value).toBe('70%');
  video.confirm(1.05);
  expect(bar.dataset.speed).toBe('fast');
  expect(amount()).toBe('50%');
  video.confirm(1);
  expect(bar.dataset.speed).toBe('normal');
  expect(amount()).toBe('0%');
  video.player.clear();
});

it('keeps the active loop when closing the position panel and dismisses it on video switches', async () => {
  const video = await setup();
  const panel = document.getElementById('song-tools')!;
  const toggle = button('song-tools-toggle');
  expect(panel.hidden).toBe(true);
  expect(panel.contains(button('song-play')) && panel.contains(button('loop-list'))).toBe(true);
  toggle.click();
  expect(panel.hidden).toBe(false);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  click('loop-mark');
  video.position(5);
  click('loop-mark');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(panel.hidden).toBe(true);
  expect(document.activeElement).toBe(toggle);
  expect(selected()).toHaveLength(1);
  toggle.click();
  click('song-tools-close');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  toggle.click();
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(panel.hidden).toBe(true);
  toggle.click();
  await video.open('example0002');
  expect(panel.hidden).toBe(true);
  video.player.clear();
});

it('uses the same vertical controls and frame for video and audio, with versions directly underneath', async () => {
  const video = await setup();
  const style = document.createElement('style');
  style.textContent = readFileSync('src/style.css', 'utf8');
  document.body.append(style);
  const el = (id: string) => document.getElementById(id)!;
  el('app').classList.add('mode-library');
  el('library-body').classList.add('has-song');
  el('song-version').hidden = false;
  const height = getComputedStyle(el('song-player')).height;
  expect(height).not.toBe('auto');
  for (const audio of [false, true]) {
    el('song-screen').classList.toggle('has-audio', audio);
    expect(getComputedStyle(video.slider).writingMode).toBe('vertical-lr');
    expect(getComputedStyle(el('song-player')).height).toBe(height);
    expect(el('song-player').nextElementSibling).toBe(el('song-version'));
    expect(getComputedStyle(el('song-version')).display).toBe('flex');
    expect(getComputedStyle(el('song-version')).position).toBe('static');
  }
  video.player.clear();
});

it('docks the controls below the picture in portrait and keeps the iframe and loop across rotations', async () => {
  const portrait = Object.assign(new EventTarget(), { matches: false });
  const matchMedia = vi.fn(() => portrait);
  vi.stubGlobal('matchMedia', matchMedia);
  const video = await setup();
  const style = document.createElement('style');
  style.textContent = readFileSync('src/style.css', 'utf8');
  document.body.append(style);
  const screen = button('song-screen');
  const mount = screen.firstChild;
  const panel = button('song-tools');
  const handle = button('song-tools-title');
  const versions = button('song-version');
  try {
    expect(matchMedia).toHaveBeenCalledWith('(max-width: 640px) and (orientation: portrait)');
    expect(video.slider.getAttribute('aria-orientation')).toBe('vertical');
    expect(document.getElementById('player-size')).toBeNull();
    click('song-tools-toggle');
    click('loop-mark');
    video.position(10);
    click('loop-mark');
    portrait.matches = true;
    portrait.dispatchEvent(new Event('change'));
    expect(getComputedStyle(button('song-player')).display).toBe('contents');
    expect(getComputedStyle(video.slider.parentElement!).display).toBe('contents');
    expect(getComputedStyle(screen).gridArea).toBe('screen');
    expect(getComputedStyle(button('player-caption')).display).toBe('block');
    expect(getComputedStyle(panel).position).toBe('static');
    expect(panel.hidden).toBe(false);
    expect(handle.tabIndex).toBe(-1);
    expect(video.slider.getAttribute('aria-orientation')).toBe('horizontal');
    expect(getComputedStyle(video.slider).writingMode).toBe('horizontal-tb');
    expect(getComputedStyle(video.slider).direction).toBe('ltr');
    expect(getComputedStyle(button('song-slower')).gridArea).toBe('slower');
    expect(getComputedStyle(button('song-faster')).gridArea).toBe('faster');
    click('song-slower');
    expect(video.setPlaybackRate).toHaveBeenLastCalledWith(0.95);
    versions.hidden = false;
    expect(getComputedStyle(button('player-caption')).display).toBe('none');
    expect(getComputedStyle(versions).gridArea).toBe('versions');
    expect(getComputedStyle(versions).overflowX).toBe('auto');
    const active = document.createElement('button');
    active.setAttribute('aria-pressed', 'true');
    versions.append(active);
    Object.defineProperties(versions, { scrollWidth: { value: 380 }, clientWidth: { value: 204 } });
    versions.getBoundingClientRect = () => new DOMRect(58, 240, 204, 44);
    active.getBoundingClientRect = () => new DOMRect(300, 240, 80, 38);
    document.documentElement.scrollTop = 42;
    video.player.revealVersion();
    expect(versions.scrollLeft).toBe(118);
    expect(document.documentElement.scrollTop).toBe(42);
    portrait.matches = false;
    portrait.dispatchEvent(new Event('change'));
    expect(getComputedStyle(panel).position).toBe('fixed');
    expect(handle.tabIndex).toBe(0);
    expect(video.slider.getAttribute('aria-orientation')).toBe('vertical');
    expect(getComputedStyle(video.slider).writingMode).toBe('vertical-lr');
    expect(screen.firstChild).toBe(mount);
    expect(selected()).toHaveLength(1);
    expect(video.pauseVideo).not.toHaveBeenCalled();
  } finally {
    document.documentElement.scrollTop = 0;
    video.player.clear();
    vi.unstubAllGlobals();
  }
});

it('drags the tools by their title, clamps to the window and restores the anchor with Home', async () => {
  const video = await setup();
  const panel = document.getElementById('song-tools')!;
  const handle = document.getElementById('song-tools-title')!;
  const documentWidth = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1000);
  panel.getBoundingClientRect = () => new DOMRect(parseFloat(panel.style.left) || 450,
    parseFloat(panel.style.top) || 220, 460, 200);
  const pointer = (type: string, x: number, y: number, id = 1) =>
    handle.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: id, button: 0 }));
  try {
    click('song-tools-toggle');
    pointer('pointerdown', 470, 230);
    pointer('pointermove', 150, 100, 2);
    expect(panel.style.left).toBe('');
    pointer('pointermove', 150, 100);
    expect([panel.style.left, panel.style.top]).toEqual(['130px', '90px']);
    pointer('pointermove', -50, 10000);
    expect([panel.style.left, panel.style.top]).toEqual(['8px', (window.innerHeight - 208) + 'px']);
    pointer('pointerup', -50, 10000);
    expect(panel.classList.contains('dragging')).toBe(false);
    pointer('pointermove', 600, 200);
    expect(panel.style.left).toBe('8px');
    pointer('pointerdown', 20, 600);
    pointer('pointermove', 1200, -100);
    pointer('pointercancel', 1200, -100);
    expect([panel.style.left, panel.style.top]).toEqual(['532px', '8px']);
    click('song-tools-close');
    documentWidth.mockReturnValue(700);
    click('song-tools-toggle');
    expect(panel.style.left).toBe('232px');
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(panel.style.left).toBe('216px');
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    expect(panel.classList.contains('moved')).toBe(false);
    expect([panel.style.left, panel.style.top]).toEqual(['', '']);
    expect(video.playVideo).not.toHaveBeenCalled();
    expect(video.pauseVideo).not.toHaveBeenCalled();
  } finally {
    documentWidth.mockRestore();
    video.player.clear();
  }
});

const chapters = async () => [{ at: 0, name: 'Intro' }, { at: 30, name: 'Verse' }, { at: 60, name: 'Chorus' }];

it('combines YouTube chapters and personal loops, with separate jump and repeat controls', async () => {
  const video = await setup(undefined, chapters);
  expect(clips()).toHaveLength(3);
  expect(bounds(2)).toContain('1:00.0 – 3:00.0');
  visit(1);
  expect(video.seekTo).toHaveBeenLastCalledWith(30, true);
  expect(video.playVideo).toHaveBeenCalledOnce();
  expect(selected()).toHaveLength(0);
  video.position(35);
  click('loop-mark');
  video.position(40);
  click('loop-mark');
  expect(clips().map(b => b.parentElement!.dataset.source)).toEqual(['youtube', 'youtube', 'personal', 'youtube']);
  expect(selected()).toEqual([clips()[2]]);
  expect(button('nav-marks').childElementCount).toBe(4);
  expect(button('nav-range').style.left).toBe(100 * 35 / 180 + '%');
  expect(button('loop-delete').hidden).toBe(false);
  visit(1);
  expect(selected()).toHaveLength(0);
  video.position(30);
  video.state(1);
  video.position(37);
  vi.advanceTimersByTime(100);
  expect(clips()[2].parentElement!.getAttribute('aria-current')).toBe('time');
  expect(button('cue-next').textContent).toBe('→ Verse');
  video.position(41);
  vi.advanceTimersByTime(100);
  expect(clips()[1].parentElement!.getAttribute('aria-current')).toBe('time');
  clips()[1].click();
  expect(button('loop-delete').hidden).toBe(true);
  expect(button('cue-now').textContent).toBe('↻ Verse');
  expect(button('cue-next').textContent).toBe('');
  click('loop-b-minus');
  expect(clips()).toHaveLength(5);
  expect(bounds(1)).toContain('0:30.0 – 1:00.0');
  expect(bounds(2)).toContain('0:30.0 – 0:59.9');
  expect(selected()).toEqual([clips()[2]]);
  await video.open('example0002');
  expect(clips()).toHaveLength(3);
  await video.open('example0001');
  expect(clips()).toHaveLength(5);
  expect(selected()).toHaveLength(0);
  video.player.clear();
});

it('tracks the playhead, corrects the countdown for speed and lets the user pause following', async () => {
  const video = await setup(undefined, chapters);
  video.position(24);
  video.state(1);
  expect(button('cue-now').textContent).toBe('Intro');
  expect(button('cue-next').textContent).toBe('→ Verse');
  expect(button('cue-time').textContent).toBe('6s');
  video.confirm(0.75);
  expect(button('cue-time').textContent).toBe('8s');
  click('song-tools-toggle');
  button('loop-list').dispatchEvent(new WheelEvent('wheel'));
  expect(button('nav-follow').hidden).toBe(false);
  video.position(90);
  vi.advanceTimersByTime(100);
  expect(button('nav-head').style.left).toBe('50%');
  expect(button('cue-now').textContent).toBe('Chorus');
  expect(button('nav-follow').hidden).toBe(false);
  click('nav-follow');
  expect(button('nav-follow').hidden).toBe(true);
  video.player.clear();
  expect(button('song-cue').hidden).toBe(true);
});

it('ignores late chapter responses after a version switch and preserves manual playback on failure', async () => {
  let finish!: (value: Awaited<ReturnType<typeof chapters>>) => void;
  let first!: AbortSignal;
  const video = await setup(undefined, (id, signal) => {
    if (id !== 'example0001') return Promise.reject(new Error('offline'));
    first = signal;
    return new Promise(resolve => { finish = resolve; });
  });
  await video.open('example0002');
  expect(first.aborted).toBe(true);
  finish(await chapters());
  await Promise.resolve();
  expect(button('nav-message').textContent).toContain('Could not load');
  expect(clips()).toHaveLength(0);
  click('loop-mark');
  video.position(5);
  click('loop-mark');
  expect(selected()).toHaveLength(1);
  video.player.clear();
});

it('shows chapters before the duration loads and resumes following on reopen', async () => {
  const video = await setup(undefined, chapters);
  video.duration(0);
  video.state(5);
  expect(clips()).toHaveLength(3);
  expect(clips()[0].disabled).toBe(false);
  expect(clips()[2].disabled).toBe(true);
  expect(bounds(2)).toContain('1:00.0 – End');
  video.duration(48);
  video.state(1);
  expect(clips()).toHaveLength(2);
  expect(bounds(1)).toContain('0:30.0 – 0:48.0');
  click('song-tools-toggle');
  button('loop-list').dispatchEvent(new WheelEvent('wheel'));
  click('song-tools-toggle');
  click('song-tools-toggle');
  expect(button('nav-follow').hidden).toBe(true);
  video.player.clear();
});

it('aligns the video click and visible flash with the confirmed speed, and stops on buffering and teardown', async () => {
  const starts: { at: number; tone: number }[] = [];
  const close = vi.fn();
  const connect = (to: unknown) => to;
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return performance.now() / 1000; }
    close = close;
    createGain() { return { connect, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
    createOscillator() {
      const frequency = { value: 0 };
      return { frequency, connect, stop: vi.fn(), start: (at: number) => starts.push({ at, tone: frequency.value }) };
    }
  });
  const video = await setup();
  try {
    const control = (selector: string) => document.querySelector<HTMLElement>('#video-beat ' + selector)!;
    video.position(3.2);
    click('song-tools-toggle');
    control('.track-set').click();
    control('[data-shift="0.01"]').click();
    expect(control('.track-offset').textContent).toBe('3.210 s');
    control('.track-click').click();
    control('.track-flash').click();
    click('song-tools-close');
    expect(starts).toHaveLength(0);
    video.confirm(0.75);
    video.position(3.21);
    video.state(1);
    expect(starts.map(s => s.tone)).toEqual([1550]);
    expect(button('song-tools-toggle').classList.contains('lit')).toBe(true);
    expect(control('.track-pulse').textContent).toBe('1');
    // 120 BPM at 75% has a 2/3 s period in real time.
    for (let i = 1; i <= 33; i++) {
      video.position(3.21 + 0.015 * i);
      vi.advanceTimersByTime(20);
    }
    expect(starts.map(s => s.tone)).toEqual([1550, 975]);
    expect(starts[1].at - starts[0].at).toBeCloseTo(2 / 3, 3);
    expect(video.saveBeat).toHaveBeenCalledWith({ anchor: 3.21, flash: true, click: 55, enabled: true });
    video.state(3);
    video.position(4.71);
    vi.advanceTimersByTime(1000);
    expect(starts).toHaveLength(2);
    expect(button('song-tools-toggle').classList.contains('lit')).toBe(false);
    video.state(1);
    expect(starts.at(-1)?.tone).toBe(1550);
    expect(control('.track-pulse').textContent).toBe('1');
    video.state(2);
    expect(button('song-tools-toggle').classList.contains('lit')).toBe(false);
    await video.open('example0002');
    expect(close).toHaveBeenCalledOnce();
    expect(control('.track-click').getAttribute('aria-pressed')).toBe('false');
    expect(control('.track-offset').textContent).toBe('0.000 s');
  } finally {
    video.player.clear();
    vi.unstubAllGlobals();
  }
  expect(vi.getTimerCount()).toBe(0);
});

it('aligns to pending step seeks, clamps the anchor and flashes without enabling sound', async () => {
  const video = await setup();
  const panel = button('video-beat');
  const set = panel.querySelector<HTMLButtonElement>('.track-set')!;
  const offset = panel.querySelector('.track-offset')!;
  panel.querySelector<HTMLButtonElement>('[data-shift="-0.01"]')!.click();
  expect(offset.textContent).toBe('0.000 s');
  step(1);
  step(0.1);
  set.click();
  expect(offset.textContent).toBe('1.100 s');
  video.position(1.1);
  panel.querySelector<HTMLButtonElement>('.track-flash')!.click();
  video.state(1);
  expect(button('song-tools-toggle').classList.contains('lit')).toBe(true);
  video.state(2);
  video.player.clear();
  expect(video.saveBeat).toHaveBeenCalledWith({ anchor: 1.1, click: 55, enabled: false, flash: true });
  expect(panel.hidden).toBe(true);
});

it('shows playback time in scores, previews a seek and releases the timeline on close', async () => {
  const video = await setup();
  const panel = bindScorePractice();
  const slider = document.querySelector<HTMLInputElement>('#score-seek')!;
  try {
    video.duration(0);
    video.state(1);
    panel.open({ song: mix, track: video.player.score, onPlay: vi.fn() });
    expect(button('score-timeline').hidden).toBe(true);
    video.duration(253);
    video.position(61.5);
    vi.advanceTimersByTime(250);
    expect(button('score-timeline').hidden).toBe(false);
    expect(button('score-elapsed').textContent).toBe('1:01');
    expect(button('score-duration').textContent).toBe('4:13');
    expect(slider.valueAsNumber).toBe(61.5);
    slider.value = '92.5';
    slider.dispatchEvent(new Event('input'));
    video.position(62);
    vi.advanceTimersByTime(250);
    expect(slider.valueAsNumber).toBe(92.5);
    expect(button('score-elapsed').textContent).toBe('1:32');
    expect(video.seekTo).not.toHaveBeenCalled();
    slider.dispatchEvent(new Event('change'));
    expect(video.seekTo).toHaveBeenCalledExactlyOnceWith(92.5, true);
    video.position(94);
    vi.advanceTimersByTime(250);
    expect(slider.valueAsNumber).toBe(94);
    panel.close();
    video.position(95);
    vi.advanceTimersByTime(250);
    expect(slider.valueAsNumber).toBe(94);
  } finally {
    panel.close();
    video.player.clear();
  }
});

it('controls the current video and synchronizes a temporary score click without changing saved beats', async () => {
  const start = vi.fn();
  const connect = (to: unknown) => to;
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return performance.now() / 1000; }
    close = vi.fn();
    createGain() { return { connect, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
    createOscillator() { return { frequency: { value: 0 }, connect, stop: vi.fn(), start }; }
  });
  const video = await setup();
  const panel = bindScorePractice();
  const tempo = document.getElementById('score-tempo')!;
  try {
    panel.open({ song: mix, track: video.player.score, onPlay: vi.fn() });
    click('score-play');
    expect(video.playVideo).toHaveBeenCalledOnce();
    video.state(1);
    expect(button('score-play').getAttribute('aria-label')).toBe('Pause track');
    expect(start).not.toHaveBeenCalled();
    click('score-click');
    expect(start).toHaveBeenCalledOnce();
    expect(button('score-beat').classList.contains('lit')).toBe(true);
    click('score-down');
    expect(video.setPlaybackRate).toHaveBeenLastCalledWith(0.95);
    video.confirm(0.95);
    expect(tempo.textContent).toBe('95%');
    expect(video.slider.value).toBe('95');
    click('score-play');
    expect(video.pauseVideo).toHaveBeenCalledOnce();
    video.state(2);
    expect(button('score-beat').classList.contains('lit')).toBe(false);
    expect(tempo.textContent).toBe('95%');
    click('score-click');
    expect(start).toHaveBeenCalledTimes(2);
    click('score-down');
    expect(tempo.textContent).toBe('90%');
    click('score-play');
    expect(video.setPlaybackRate).toHaveBeenLastCalledWith(0.9);
    video.state(1);
    expect(button('score-click').getAttribute('aria-pressed')).toBe('true');
    panel.close();
    expect(button('score-practice').hidden).toBe(true);
    expect(video.saveBeat).not.toHaveBeenCalled();
    expect(video.pauseVideo).toHaveBeenCalledOnce();
  } finally {
    panel.close();
    video.player.clear();
    vi.unstubAllGlobals();
  }
  expect(vi.getTimerCount()).toBe(0);
});
