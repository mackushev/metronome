import { bindScorePractice } from '../ui/score-practice';
// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindSongEditor } from '../ui/song-editor';
import { initialMix } from './backing';
import { parseSong, type Song, type SongCloud } from './model';
import { bindPlayer } from './youtube';

const el = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const set = (selector: string, value: string) => {
  const field = el(selector);
  field.value = value;
  field.dispatchEvent(new Event(field.type === 'range' ? 'input' : 'change', { bubbles: true }));
};
const track = { id: 'audio-' + 'b'.repeat(32), label: 'Practice' };
const mix = initialMix({ bpm: 120, beats: 4, unit: 4 });
const cloud = { driveToken: vi.fn() } as unknown as SongCloud;
const put = vi.fn();
const match = vi.fn();
beforeEach(() => {
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  for (const id of ['library', 'library-body', 'song-detail', 'song-media']) el('#' + id).hidden = false;
  put.mockReset(); match.mockReset();  vi.stubGlobal('caches', { open: async () => ({ put, match }) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('creates an audio-only song, keeps bytes in the account cache and allows unlinking', async () => {
  const save = vi.fn<(song: Song) => void>();
  const editor = bindSongEditor({ save, remove: vi.fn(), cancel: vi.fn() });
  editor.open();
  const picker = el('#backing-file');
  Object.defineProperty(picker, 'files', { value: [
    new File(['bytes'], 'Practice.mp3'), new File(['bytes'], 'Take 2.wav'), new File([], 'empty.wav'),
  ] });
  picker.dispatchEvent(new Event('change'));
  expect(el('#backing-note').textContent).toContain('non-empty');
  expect(el('#song-title').value).toBe('Practice');
  for (const box of document.querySelectorAll<HTMLInputElement>('#backing-list input[type=checkbox]')) {
    expect(box.checked).toBe(true);
    box.click();
  }
  el('#backing-list div:last-child input[type=radio]').click();
  el('#song-save').click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const song = save.mock.calls[0][0];
  await editor.prepareAudio(song, 'owner', cloud, vi.fn());
  expect(cloud.driveToken).not.toHaveBeenCalled();
  expect(put).toHaveBeenCalledTimes(2);
  expect(put.mock.calls[0][0]).toContain('/owner/audio-');
  const audio = song.extensions!.audio!;
  expect(audio.map(t => t.label)).toEqual(['Practice', 'Take 2']);
  expect(song.extensions).toEqual({ audio, mainAudio: audio[1].id });
  expect(JSON.stringify(song)).not.toContain('bytes');
  expect(parseSong(song)).toBeTruthy();
  editor.open(song);
  expect(el('#backing-list div:last-child input[type=radio]').checked).toBe(true);
  el('#backing-list div:last-child button').click();
  el('#song-save').click();
  const edited = save.mock.calls[1][0];
  await editor.prepareAudio(edited, 'owner', cloud, vi.fn());
  expect(edited.extensions?.audio).toEqual([audio[0]]);
  expect(parseSong(edited)).toBeTruthy();
  editor.close();
});

it.each([false, true])('plays and loops a backing with legacy settings (portrait phone: %s)', async portrait => {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: portrait }));
  const style = document.createElement('style');
  style.textContent = readFileSync('src/style.css', 'utf8');
  document.body.append(style);
  vi.useFakeTimers();
  const start = vi.fn();
  const close = vi.fn();
  const release = vi.fn();
  const media = {
    paused: true, readyState: 4, duration: 180, currentTime: 0, playbackRate: 1, preservesPitch: false,
    onloadedmetadata: () => {}, onseeking: () => {},
    play: vi.fn(async () => { media.paused = false; }),
    pause: () => { media.paused = true; }, removeAttribute: vi.fn(), load: vi.fn(),
  };
  vi.stubGlobal('Audio', class { constructor() { return media; } });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:demo';
    static revokeObjectURL = release;
  });
  const connect = (to: unknown) => to;
  vi.stubGlobal('AudioContext', class {
    get currentTime() { return performance.now() / 1000; }
    resume() {}
    close = close;
    createMediaElementSource() { return { connect }; }
    createGain() { return { connect, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
    createOscillator() { return { connect, frequency: {}, start, stop: vi.fn() }; }
  });
  match.mockResolvedValueOnce({ blob: async () => new Blob(['bytes']) });
  const saveMix = vi.fn(), save = vi.fn();
  const player = bindPlayer(vi.fn(), { read: () => ({}), save, edit: vi.fn(), open: vi.fn(), saveMany: vi.fn() });
  const cover = 'data:image/jpeg;base64,/9j/2Q==';
  const oldMix = { ...mix, snap: 'bar', count: 1 };
  await player.showBacking({ ...track, label: 'Long title '.repeat(16), album: 'Practice album', cover }, oldMix, 'owner', cloud, saveMix);
  media.onloadedmetadata();
  expect(el('.track-header img').getAttribute('src')).toBe(cover);
  expect(el('.track-album').textContent).toBe('Practice album');
  expect(el('#player-back').hidden).toBe(false);
  expect(el('#song-speed').getAttribute('aria-orientation')).toBe(portrait ? 'horizontal' : 'vertical');
  if (portrait) {
    const screen = getComputedStyle(el('#song-screen'));
    expect(screen.gridArea).toBe('screen');
    expect(screen.overflow).toBe('visible');
    expect(screen.minHeight).toBe('var(--frame-height)');
    expect(getComputedStyle(el('.track-title')).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(el('.track-transport')).display).toBe('grid');
    expect(getComputedStyle(el('.track-anchor')).display).toBe('grid');
    expect(getComputedStyle(el('.track-wave')).height).toBe('auto');
    el('#song-tools-toggle').click();
    expect(getComputedStyle(el('#song-tools')).position).toBe('static');
    el('#song-tools-close').click();
  }
  expect(el('#chapter-gpt').hidden).toBe(true);
  expect(el('#video-beat').hidden).toBe(true);
  expect(document.querySelector('[data-mix=bpm], [data-mix=beats], [data-mix=unit]')).toBeNull();
  expect(el('#song-speed').min).toBe('50');
  set('#song-speed', '50');
  expect(media.playbackRate).toBe(0.5);
  expect(media.preservesPitch).toBe(true);
  set('.track-wave input', '2.3');
  el('.track-set').click();
  el('[data-shift="0.01"]').click();
  el('.track-click').click();
  el('.track-flash').click();
  expect(document.querySelector('[data-mix=snap], [data-mix=count]')).toBeNull();
  el('#loop-mark').click();
  expect(media.play).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(400);
  expect(saveMix).toHaveBeenCalledWith(expect.objectContaining({ speed: 50, anchor: 2.31, enabled: true, flash: true }));
  media.currentTime = 4.2;
  el('#loop-mark').click();
  media.onseeking();
  expect(media.paused).toBe(false);
  expect(media.currentTime).toBeCloseTo(2.3);
  expect(save.mock.calls[0][1]).toMatchObject({ video: track.id, a: 2.3, b: 4.2 });
  media.currentTime = 2.32;
  vi.advanceTimersByTime(20);
  expect(el('.track-pulse').classList.contains('lit')).toBe(true);
  media.currentTime = 4.21;
  vi.advanceTimersByTime(20);
  expect(media.currentTime).toBeCloseTo(2.3);
  expect(media.play).toHaveBeenCalledOnce();
  expect(media.paused).toBe(false);
  set('.track-wave input', '11');
  expect(el('#loop-full').getAttribute('aria-pressed')).toBe('true');
  const panel = bindScorePractice();
  panel.open({ song: mix, track: player.score, onPlay: vi.fn() });
  expect(el('#score-play').getAttribute('aria-label')).toBe('Pause track');
  expect(el('#score-tempo').textContent).toBe('50%');
  expect(el('#score-down').disabled).toBe(true);
  expect(el('#score-timeline').hidden).toBe(false);
  expect(el('#score-elapsed').textContent).toBe('0:11');
  expect(el('#score-duration').textContent).toBe('3:00');
  expect(el('#score-click').getAttribute('aria-pressed')).toBe('true');
  el('#score-up').click();
  expect(media.playbackRate).toBe(0.55);
  expect(el('#score-tempo').textContent).toBe('55%');
  el('#score-click').click();
  expect(el('#score-click').getAttribute('aria-pressed')).toBe('false');
  el('#score-play').click();
  expect(media.paused).toBe(true);
  set('#score-seek', '62.5');
  el('#score-seek').dispatchEvent(new Event('change'));
  expect(media.currentTime).toBe(62.5);
  expect(el('#score-elapsed').textContent).toBe('1:02');
  expect(media.paused).toBe(true);
  el('#score-play').click();
  expect(media.paused).toBe(false);
  panel.close();
  expect(media.paused).toBe(false);
  expect(el('.track-click').getAttribute('aria-pressed')).toBe('true');
  await player.showBacking({ ...track, id: 'audio-' + 'c'.repeat(32) }, mix, 'owner', cloud, vi.fn());
  expect(saveMix.mock.lastCall?.[0].speed).toBe(55);
  expect(media.paused).toBe(true);
  expect(release).toHaveBeenCalledWith('blob:demo');
  expect(close).toHaveBeenCalledOnce();
  expect(el('#song-screen').textContent).toContain('Audio missing');
  player.clear();
  expect(el('#song-speed').min).toBe('70');
});
