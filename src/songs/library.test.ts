// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeAll, expect, it, vi } from 'vitest';
import { PracticeLog, type Account } from '../practice/log';
import type { Settings } from '../state';
import type { Song, SongCloud } from './model';

const log = new PracticeLog();
vi.mock('../ui/practice', () => ({ bindPractice: () => log }));
let getSettings: () => Settings;
let running = false;
vi.mock('../audio/engine', () => ({
  MetronomeEngine: class {
    constructor(read: () => Settings) { getSettings = read; }
    get running() { return running; }
    toggle() { running = !running; }
    position() { return running ? { beatIndex: 0, subIndex: 0, fraction: 0.1 } : null; }
    currentTime() { return 1; }
  },
}));

const el = (id: string) => document.getElementById(id)!;
const field = (id: string) => el(id) as HTMLInputElement;
const click = (id: string) => el(id).click();
const videos = () => [...document.querySelectorAll<HTMLElement>('.video-row')];
const versions = () => [...el('song-version').querySelectorAll('button')];
const songs = new Map<string, Song>();
let account: (user: Account | null) => void;
let snapshot: Parameters<SongCloud['watch']>[1];
let rejectWatch: Parameters<SongCloud['watch']>[2];
let attempts = 0;
const checkAccess = vi.fn(async (_uid: string) => 'Auth OK · Sessions OK · Songs permission-denied');
const save = vi.fn(async (_user: string, id: string, song: Song) => {
  songs.set(id, song);
  snapshot(new Map(songs), false);
});
const desktop = { matches: true, addEventListener: vi.fn() };
const playerEvents: ConstructorParameters<NonNullable<Window['YT']>['Player']>[1][] = [];
const destroy = vi.fn();
const pause = vi.fn();
let rate = 1;
let paint: FrameRequestCallback;

beforeAll(async () => {
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('matchMedia', () => desktop);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { paint = cb; return 1; });
  vi.stubGlobal('confirm', () => true);
  window.YT = {
    Player: class {
      constructor(_target: HTMLElement, options: typeof playerEvents[number]) { playerEvents.push(options); }
      destroy = destroy;
      playVideo = vi.fn();
      getDuration = () => 180;
      getCurrentTime = () => 0;
      seekTo = vi.fn();
      pauseVideo = pause;
      getAvailablePlaybackRates() { return [0.75, 1, 1.25]; }
      getPlaybackRate() { return rate; }
      setPlaybackRate(value: number) { rate = value; }
    },
  };
  log.connect({
    observe(next) { account = next; },
    watch: () => () => {}, login: vi.fn(), logout: vi.fn(), save: vi.fn(), remove: vi.fn(),
    songs: {
      checkAccess,
      importSongs: vi.fn(),
      watch(_uid, next, error) {
        attempts++;
        rejectWatch = error;
        snapshot = next;
        next(new Map(songs), false);
        return () => {};
      },
      save,
      async remove(_uid, id) { songs.delete(id); snapshot(new Map(songs), false); },
    },
  });
  await import('../main');
});

it('navigates from guest to Studio, creates a song with two lessons, rehearses and deletes it', async () => {
  const base = getSettings();
  click('mode-songs');
  expect(location.pathname).toBe('/songs');
  expect(el('library-login').hidden).toBe(false);
  expect(el('library-body').hidden).toBe(true);
  click('song-settings');
  expect(el('settings-popup').hidden).toBe(false);
  click('settings-toggle');
  account({ uid: 'user', label: 'User', photo: null });
  click('open-studio');
  expect(location.pathname).toBe('/studio');
  expect(el('song-editor').hidden).toBe(false);
  expect(el('song-editor-heading').textContent).toBe('Add your first song');
  field('song-title').value = 'Test <b>song</b>';
  desktop.matches = false;
  desktop.addEventListener.mock.calls[0][1]();
  expect(field('song-title').value).toBe('Test <b>song</b>');
  desktop.matches = true;
  desktop.addEventListener.mock.calls[0][1]();
  field('song-artist').value = 'Test artist';
  field('song-bpm').value = '98';
  field('song-beats').value = '7';
  field('song-unit').value = '8';
  for (const n of [1, 2]) {
    click('song-add-video');
    const row = videos().at(-1)!;
    row.querySelector('select')!.value = 'Lesson';
    row.querySelector<HTMLInputElement>('.video-url')!.value = 'https://youtu.be/example000' + n;
    row.querySelector<HTMLInputElement>('.video-label')!.value = 'Part ' + n;
    row.querySelector<HTMLInputElement>('input[type=radio]')!.click();
  }
  click('song-save');
  await vi.waitFor(() => expect(el('editor-status').textContent).toBe('Saved'));
  expect(save).toHaveBeenCalledWith('user', expect.stringMatching(/^[0-9a-f]{32}$/), expect.objectContaining({
    primary: 1, bpm: 98, beats: 7, unit: 8, videos: [
      { id: 'example0001', label: 'Part 1', category: 'Lesson' },
      { id: 'example0002', label: 'Part 2', category: 'Lesson' },
    ],
  }));
  expect(el('song-list').querySelector('b')).toBeNull();
  click('open-songs');
  await Promise.resolve();
  expect(playerEvents[0].videoId).toBe('example0002');
  playerEvents[0].events.onReady();
  expect(field('song-speed').disabled).toBe(false);
  field('song-speed').value = '75';
  field('song-speed').dispatchEvent(new Event('input'));
  playerEvents[0].events.onPlaybackRateChange();
  expect(rate).toBe(0.75);
  expect(el('song-speed-value').textContent).toBe('75%');
  const [first, second] = versions();
  expect(versions().map(v => v.textContent)).toEqual(['Lesson 1', 'Lesson 2']);
  expect(first.title).toBe('Part 1');
  expect(second.getAttribute('aria-pressed')).toBe('true');
  second.click();
  expect(destroy).not.toHaveBeenCalled();
  first.click();
  expect(first.getAttribute('aria-pressed')).toBe('true');
  expect(second.getAttribute('aria-pressed')).toBe('false');
  await Promise.resolve();
  expect(destroy).toHaveBeenCalledOnce();
  expect(playerEvents[1].videoId).toBe('example0001');
  playerEvents[1].events.onReady();
  expect(document.querySelector('#song-stage, #song-click, #song-external, #song-tempo')).toBeNull();
  playerEvents[1].events.onStateChange({ data: 1 });
  expect(running).toBe(false);
  click('song-play');
  expect(pause).toHaveBeenCalledOnce();
  const [id, song] = [...songs][0];
  songs.set(id, { ...song, bpm: 130 });
  snapshot(new Map(songs), false);
  expect(el('library-status').textContent).toContain('Reopen');
  expect(getSettings().bpm).toBe(base.bpm);
  playerEvents[1].events.onError({ data: 150 });
  expect(el('song-screen').textContent).toContain('disabled');
  click('song-metronome');
  expect(location.pathname).toBe('/');
  expect(running).toBe(false);
  expect(getSettings()).toEqual({ ...base, bpm: 98 });
  click('stage-enter');
  paint(0);
  expect(document.querySelectorAll('.stage-overlay.open .stage-dot')).toHaveLength(base.beats);
  document.querySelector<HTMLButtonElement>('.stage-exit')!.click();

  click('mode-songs');
  field('song-search').value = 'missing';
  field('song-search').dispatchEvent(new Event('input'));
  expect(el('song-list').querySelector('button')).toBeNull();
  field('song-search').value = 'ARTIST';
  field('song-search').dispatchEvent(new Event('input'));
  el('song-list').querySelector('button')!.click();
  expect(getSettings().bpm).toBe(98);
  expect(el('song-metronome').title).toContain('130 BPM');
  const single = { ...song, title: 'Single version', primary: 0, videos: song.videos.slice(0, 1) };
  snapshot(new Map(songs).set('single', single), false);
  el('song-list').querySelector<HTMLButtonElement>('button[aria-current=false]')!.click();
  await Promise.resolve();
  expect(el('song-version').hidden).toBe(true);
  expect(versions()).toHaveLength(0);
  expect(el('song-media').hidden).toBe(false);
  expect(playerEvents.at(-1)?.videoId).toBe('example0001');
  el('song-list').querySelector<HTMLButtonElement>('button[aria-current=false]')!.click();
  expect(el('song-version').hidden).toBe(false);
  expect(versions()[1].getAttribute('aria-pressed')).toBe('true');
  const variants = (['Original', 'Drumless', 'Lesson'] as const).map((category, i) =>
    ({ category, label: 'Long title ' + i, id: 'example000' + i }));
  snapshot(new Map([[id, { ...song, videos: variants }]]), false);
  expect(versions().map(v => v.textContent)).toEqual(['Original', 'Drumless', 'Lesson']);
  snapshot(new Map(songs), false);
  click('open-studio');
  videos()[1].querySelector('button')!.click();
  expect(videos()[0].querySelector('input:checked')).not.toBeNull();
  videos()[0].querySelector('button')!.click();
  click('song-save');
  await vi.waitFor(() => expect([...songs.values()][0].videos).toHaveLength(0));
  await Promise.resolve();
  click('open-songs');
  expect(el('song-media').hidden).toBe(true);
  click('open-studio');
  click('song-delete');
  await vi.waitFor(() => expect(songs.size).toBe(0));
  expect(el('song-editor').hidden).toBe(true);
});

it('keeps unsaved input after a failed write and clears it on account changes', async () => {
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  click('open-studio');
  click('song-new');
  field('song-title').value = 'Private';
  save.mockRejectedValueOnce(new Error('permission-denied'));
  click('song-save');
  await vi.waitFor(() => expect(el('editor-status').textContent).toContain('not saved'));
  expect(field('song-title').value).toBe('Private');
  const stale = snapshot;
  account(null);
  stale(new Map([['old', save.mock.calls.at(-1)![2]]]), false);
  expect(field('song-title').value).toBe('');
  expect(el('song-list').textContent).not.toContain('Private');
  expect(el('library-body').hidden).toBe(true);
});

it('keeps direct Studio navigation read-only on a phone', () => {
  desktop.matches = false;
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  window.dispatchEvent(new PopStateEvent('popstate', { state: { mode: 'studio' } }));
  expect(el('library-heading').textContent).toBe('Songs');
  expect(el('open-studio').hidden && el('song-new').hidden && el('song-editor').hidden).toBe(true);
});

it('recovers after a rules change and cancels pending retries on sign-out', async () => {
  vi.useFakeTimers();
  try {
    desktop.matches = true;
    click('mode-metronome');
    account({ uid: 'user', label: 'User', photo: null });
    click('mode-songs');
    click('open-studio');
    click('song-new');
    field('song-title').value = 'Draft';
    field('song-title').dispatchEvent(new Event('input'));
    const before = attempts;
    rejectWatch({ code: 'permission-denied' });
    expect(el('library-status').textContent).toContain('permission-denied');
    expect(field('song-save').disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAccess).toHaveBeenCalledWith('user');
    expect(el('library-status').textContent).toContain('Sessions OK · Songs permission-denied');
    vi.advanceTimersByTime(5000);
    expect(attempts).toBe(before + 1);
    expect(el('library-status').textContent).not.toContain('permission-denied');
    expect(el('song-retry').hidden).toBe(true);
    expect(field('song-save').disabled).toBe(false);
    expect(field('song-title').value).toBe('Draft');
    rejectWatch({ code: 'unavailable' });
    expect(el('library-status').textContent).toContain('unavailable');
    account(null);
    vi.advanceTimersByTime(65000);
    expect(attempts).toBe(before + 1);
    expect(el('library-body').hidden).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
