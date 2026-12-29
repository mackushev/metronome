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
  for (const id of ['library', 'library-body', 'song-detail']) el('#' + id).hidden = false;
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

it('runs the shared player, aligns a loop and counts in once before repeating at half speed', async () => {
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
  await player.showBacking({ ...track, album: 'Practice album', cover }, mix, 'owner', cloud, saveMix);
  media.onloadedmetadata();
  expect(el('.track-header img').getAttribute('src')).toBe(cover);
  expect(el('.track-album').textContent).toBe('Practice album');
  expect(el('#player-size').hidden).toBe(true);
  expect(el('#chapter-gpt').hidden).toBe(true);
  expect(el('#song-speed').min).toBe('50');
  set('#song-speed', '50');
  expect(media.playbackRate).toBe(0.5);
  expect(media.preservesPitch).toBe(true);
  set('.track-wave input', '2.3');
  el('.track-set').click();
  el('[data-shift="0.01"]').click();
  el('.track-click').click();
  el('.track-flash').click();
  set('[data-mix=snap]', 'bar');
  set('[data-mix=count]', '1');
  el('#loop-mark').click();
  expect(start).toHaveBeenCalledTimes(4);
  vi.advanceTimersByTime(4030);
  expect(media.play).not.toHaveBeenCalled();
  vi.advanceTimersByTime(30);
  expect(media.play).toHaveBeenCalledOnce();
  expect(saveMix).toHaveBeenCalledWith({ ...mix, speed: 50, anchor: 2.31, enabled: true, flash: true, snap: 'bar', count: 1 });
  media.currentTime = 4.2;
  start.mockClear();
  el('#loop-mark').click();
  media.onseeking();
  expect(start).toHaveBeenCalledTimes(4);
  expect(media.paused).toBe(true);
  expect(media.currentTime).toBeCloseTo(2.31);
  const loop = save.mock.calls[0][1];
  expect(loop.video).toBe(track.id);
  expect(loop.b).toBeCloseTo(4.31);
  vi.advanceTimersByTime(4100);
  expect(media.play).toHaveBeenCalledTimes(2);
  expect(el('.track-pulse').classList.contains('lit')).toBe(true);
  media.currentTime = 4.32;
  vi.advanceTimersByTime(20);
  expect(media.currentTime).toBeCloseTo(2.31);
  expect(media.paused).toBe(false);
  set('.track-wave input', '11');
  expect(el('#loop-full').getAttribute('aria-pressed')).toBe('true');
  el('#song-faster').click();
  await player.showBacking({ ...track, id: 'audio-' + 'c'.repeat(32) }, mix, 'owner', cloud, vi.fn());
  expect(saveMix.mock.lastCall?.[0].speed).toBe(55);
  expect(media.paused).toBe(true);
  expect(release).toHaveBeenCalledWith('blob:demo');
  expect(close).toHaveBeenCalledOnce();
  expect(el('#song-screen').textContent).toContain('Audio missing');
  player.clear();
  expect(el('#song-speed').min).toBe('70');
});
