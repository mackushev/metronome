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
let orderSnapshot: Parameters<SongCloud['watchOrder']>[1];
let orderError: Parameters<SongCloud['watchOrder']>[2];
const saveOrder = vi.fn<SongCloud['saveOrder']>(async () => {});
let rejectWatch: Parameters<SongCloud['watch']>[2];
let attempts = 0;
const checkAccess = vi.fn(async (_uid: string) => 'Auth OK · Sessions OK · Songs permission-denied');
const save = vi.fn(async (_user: string, id: string, song: Song) => {
  songs.set(id, song);
  snapshot(new Map(songs), false);
});
const updatePractice = vi.fn<SongCloud['updatePractice']>(async () => {});
const desktop = { matches: true, addEventListener: vi.fn() };
const playerEvents: ConstructorParameters<NonNullable<Window['YT']>['Player']>[1][] = [];
const destroy = vi.fn();
const pause = vi.fn();
let rate = 1;
let videoTime = 0;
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
      getCurrentTime = () => videoTime;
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
      watchScores(_uid, next) {
        next([{ id: 'my-exercises-pdf', name: 'Daily exercises', pages: 2, index: ['Warm up', 'Study'] }]);
        return () => {};
      },
      saveOrder,
      watchOrder(_uid, next, error) {
        orderSnapshot = next;
        orderError = error;
        return () => {};
      },
      updatePractice, importSongs: vi.fn(),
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
  expect(el('song-index').hidden).toBe(true);
  click('open-songs');
  await Promise.resolve();
  expect(el('song-back').hidden).toBe(false);
  expect(el('song-index').hidden).toBe(true);
  expect(el('library-body').classList.contains('has-song')).toBe(true);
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
  expect(el('song-list').querySelector('b')).toBeNull();
  el('song-list').querySelector('button')!.click();
  expect(getSettings().bpm).toBe(98);
  expect(el('song-metronome').title).toContain('130 BPM');
  const single = { ...song, title: 'Single version', primary: 0, videos: song.videos.slice(0, 1) };
  snapshot(new Map(songs).set('single', single), false);
  click('song-back');
  expect(el('song-index').hidden).toBe(false);
  expect(el('song-back').hidden).toBe(true);
  expect(el('song-detail').hidden).toBe(true);
  expect(field('song-search').value).toBe('ARTIST');
  expect(document.activeElement?.textContent).toContain(song.title);
  el('song-list').scrollTop = 100;
  document.documentElement.scrollTop = 250;
  el('song-list').querySelector<HTMLButtonElement>('[data-song-id="single"]')!.click();
  await Promise.resolve();
  expect(document.documentElement.scrollTop).toBe(0);
  expect(el('song-index').hidden).toBe(true);
  expect(document.activeElement).toBe(el('player-back'));
  expect(el('song-version').hidden).toBe(true);
  expect(versions()).toHaveLength(0);
  expect(el('song-media').hidden).toBe(false);
  expect(playerEvents.at(-1)?.videoId).toBe('example0001');
  el('song-list').scrollTop = 0;
  click('player-back');
  expect(el('song-media').hidden).toBe(true);
  expect(el('song-list').scrollTop).toBe(100);
  expect(document.documentElement.scrollTop).toBe(250);
  expect(document.activeElement?.textContent).toContain(single.title);
  el('song-list').querySelector<HTMLButtonElement>('button:not([data-song-id="single"])')!.click();
  expect(el('song-version').hidden).toBe(false);
  expect(versions()[1].getAttribute('aria-pressed')).toBe('true');
  const variants = (['Original', 'Drumless', 'Lesson'] as const).map((category, i) =>
    ({ category, label: 'Long title ' + i, id: 'example000' + i }));
  snapshot(new Map([[id, { ...song, videos: variants }]]), false);
  expect(versions().map(v => v.textContent)).toEqual(['Original', 'Drumless', 'Lesson']);
  snapshot(new Map(songs), false);
  click('open-studio');
  expect(el('song-index').hidden).toBe(true);
  expect(el('song-back').hidden).toBe(false);
  expect(el('song-editor').hidden).toBe(false);
  videos()[1].querySelector('button')!.click();
  expect(videos()[0].querySelector('input:checked')).not.toBeNull();
  videos()[0].querySelector('button')!.click();
  click('song-save');
  await vi.waitFor(() => expect([...songs.values()][0].videos).toHaveLength(0));
  await Promise.resolve();
  click('open-songs');
  expect(el('song-media').hidden).toBe(true);
  expect(el('song-index').hidden).toBe(true);
  expect(el('song-back').hidden).toBe(false);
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
  const song: Song = {
    title: 'On mobile', artist: 'Band', bpm: 90, notes: '', beats: 4, unit: 4, primary: 0,
    videos: [{ id: 'example0003', category: 'Original', label: 'Studio' }],
  };
  snapshot(new Map([['mobile', song]]), false);
  el('song-list').querySelector('button')!.click();
  expect(el('song-editor').hidden).toBe(true);
  expect(el('song-index').hidden).toBe(true);
  expect(el('song-back').hidden).toBe(false);
  expect(el('song-media').hidden).toBe(false);
  click('song-back');
  expect(el('song-index').hidden).toBe(false);
  expect(el('song-detail').hidden).toBe(true);
  expect(document.activeElement?.textContent).toContain(song.title);
  snapshot(new Map(songs), false);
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

it('syncs mixed song and loop links and opens Songsterr without resetting playback', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const dialog = el('groove-dialog') as HTMLDialogElement;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const song: Song = {
    title: 'Practice', artist: '', bpm: 90, notes: '', beats: 4, unit: 4, primary: 0,
    videos: [{ id: 'example0004', category: 'Original', label: '' }],
  };
  const sync = (pending = false) => snapshot(new Map([['practice', { ...song }]]), pending);
  sync();
  el('song-list').querySelector('button')!.click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  const count = playerEvents.length;
  click('song-tools-toggle');
  click('loop-mark');
  videoTime = 10;
  click('loop-mark');
  videoTime = 0;
  const [user, id, patch] = updatePractice.mock.calls.at(-1)!;
  expect([user, id]).toEqual(['user', 'practice']);
  const [key, loop] = Object.entries(patch.loops!)[0];
  expect(loop).toEqual({ video: 'example0004', a: 0, b: 10 });
  song.loops = { [key]: loop! };
  sync(true);
  expect(el('library-status').textContent).toBe('');
  sync();
  click('loop-b-plus');
  song.loops = { [key]: { ...loop!, b: 10.1 } };
  sync(true);
  expect(el('library-status').textContent).toBe('');
  expect(el('loop-b').textContent).toBe('0:10.1');
  sync();
  expect(el('library-status').textContent).toBe('');
  click('loop-b-minus');
  song.loops = { [key]: loop! };
  sync();
  const url = 'https://gscribe.com/share/AbCd0123xYZ9876Test';
  const direct = 'https://www.mikeslessons.com/groove/?Title=Practice&Tempo=90';
  const tab = 'https://www.songsterr.com/a/wsa/nirvana-smells-like-teen-spirit-drum-tab-s269';
  const loopLink = () => el('loop-groove') as HTMLButtonElement;
  const editLoop = () => click('loop-edit');
  editLoop();
  expect(el('loop-name-field').hidden).toBe(false);
  expect(document.activeElement).toBe(field('loop-name'));
  field('loop-name').value = '  First chorus  ';
  click('groove-save');
  const named = { ...loop!, name: 'First chorus' };
  expect(updatePractice).toHaveBeenLastCalledWith(user, id, { loops: { [key]: named } });
  song.loops = { [key]: named };
  sync();
  expect(el('loop-list').querySelector('strong')?.textContent).toBe('First chorus');
  expect(el('loop-list').textContent).toContain('0:00.0 – 0:10.0');
  loopLink().click();
  expect(dialog.open).toBe(true);
  expect(document.activeElement).toBe(field('groove-links'));
  field('groove-links').value = url;
  click('groove-save');
  expect(dialog.open).toBe(false);
  expect(updatePractice).toHaveBeenLastCalledWith(user, id, { loops: { [key]: { ...named, groove: url } } });
  song.loops = { [key]: { ...named, groove: url } };
  sync();
  editLoop();
  expect(field('groove-links').value).toBe(url);
  field('groove-links').value = [url, tab].join('\n');
  click('groove-save');
  expect(dialog.open).toBe(true);
  field('groove-links').value = tab;
  field('groove-links').dispatchEvent(new Event('input'));
  click('groove-save');
  expect(updatePractice).toHaveBeenLastCalledWith(user, id, { loops: { [key]: { ...named, link: tab } } });
  song.loops = { [key]: { ...named, link: tab } };
  sync();
  expect(loopLink().textContent).toBe('Link ↗');
  click('groove-add');
  expect(el('loop-name-field').hidden).toBe(true);
  field('groove-links').value = 'javascript:alert(1)';
  click('groove-save');
  expect(dialog.open).toBe(true);
  field('groove-links').value = [url, url, tab, direct, tab].join('\n');
  field('groove-links').dispatchEvent(new Event('input'));
  click('groove-save');
  const added = updatePractice.mock.calls.at(-1)![2].grooves!;
  expect(Object.values(added)).toEqual([url, direct]);
  const links = updatePractice.mock.calls.at(-1)![2].links!;
  expect(Object.values(links)).toEqual([tab]);
  song.grooves = added as Record<string, string>;
  song.extensions = { links: links as Record<string, string> };
  sync();
  expect(el('groove-list').textContent).toContain('Practice · 90 BPM');
  expect(el('groove-list').textContent).toContain('songsterr.com · Nirvana Smells Like Teen Spirit Drum Tab');
  expect(el('groove-list').childElementCount).toBe(3);
  expect(el('loop-trim').hidden).toBe(false);
  expect(playerEvents).toHaveLength(count);
  const popup = { opener: window, location: { replace: vi.fn() } };
  const open = vi.spyOn(window, 'open').mockReturnValueOnce(popup as unknown as Window).mockReturnValue(null);
  pause.mockClear();
  loopLink().click();
  expect(pause).toHaveBeenCalledOnce();
  expect(popup.opener).toBeNull();
  expect(popup.location.replace).toHaveBeenCalledWith(tab);
  el('groove-list').querySelector('button')!.click();
  expect(el('groove-fallback').hidden).toBe(false);
  expect(el('groove-fallback').getAttribute('href')).toBe(url);
  const tabRow = el('groove-list').children[1];
  tabRow.querySelector('button')!.click();
  expect(el('groove-fallback').getAttribute('href')).toBe(tab);
  tabRow.querySelectorAll('button')[1].click();
  expect(updatePractice).toHaveBeenLastCalledWith(user, id, { links: { [Object.keys(links)[0]]: null } });
  expect(el('loop-trim').hidden).toBe(false);
  open.mockRestore();
  editLoop();
  click('groove-unlink');
  expect(updatePractice).toHaveBeenLastCalledWith(user, id, { loops: { [key]: named } });
  editLoop();
  field('loop-name').value = '';
  click('groove-save');
  expect(updatePractice).toHaveBeenLastCalledWith(user, id, { loops: { [key]: loop } });
  expect(el('loop-list').querySelector('strong')).toBeNull();
  updatePractice.mockRejectedValueOnce({ code: 'permission-denied' });
  click('loop-b-plus');
  await vi.waitFor(() => expect(el('practice-status').textContent).toContain('permission-denied'));
  expect(el('loop-b').textContent).toBe('0:10.0');
  click('song-back');
  expect(el('groove-list').childElementCount).toBe(0);
  account(null);
});

it('keeps browser loops until the song write succeeds and deduplicates previously synced bounds', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const video = 'example0005';
  const key = 'metronome.loops.v1:user:' + video;
  const removeItem = vi.fn();
  const storage = globalThis.localStorage;
  vi.stubGlobal('localStorage', {
    getItem: (id: string) => id === key ? JSON.stringify([{ a: 1, b: 3 }, { a: 4, b: 8 }]) : null,
    setItem: vi.fn(), removeItem,
  });
  try {
    const song: Song = {
      title: 'Local', artist: '', bpm: 90, notes: '', beats: 4, unit: 4, primary: 0,
      videos: [{ id: video, category: 'Original', label: '' }],
      loops: { first: { video, a: 1, b: 3 } },
    };
    snapshot(new Map([['local', song]]), false);
    updatePractice.mockRejectedValueOnce({ code: 'permission-denied' });
    el('song-list').querySelector('button')!.click();
    await vi.waitFor(() => expect(el('practice-status').textContent).toContain('permission-denied'));
    expect(removeItem).not.toHaveBeenCalled();
    click('song-back');
    el('song-list').querySelector('button')!.click();
    await vi.waitFor(() => expect(removeItem).toHaveBeenCalledWith(key));
    expect(Object.values(updatePractice.mock.calls.at(-1)![2].loops!)).toEqual([{ video, a: 4, b: 8 }]);
  } finally {
    vi.stubGlobal('localStorage', storage);
    account(null);
  }
});

it('reorders songs by dragging and keyboard, preserving filtered slots and focus', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const library = new Map<string, Song>();
  for (const id of ['c', 'a', 'b']) {
    library.set(id, { title: id, artist: id === 'b' ? 'Other' : 'Band', bpm: 90,
      notes: '', beats: 4, unit: 4, primary: 0, videos: [] });
  }
  snapshot(new Map(library), false);
  const list = el('song-list');
  const ids = () => [...list.querySelectorAll('button')].map(btn => btn.dataset.songId);
  const grip = (index: number) => list.querySelectorAll<HTMLElement>('.song-grip')[index];
  const move = (index: number, key: string) => grip(index).dispatchEvent(new KeyboardEvent('keydown', { key }));
  expect(ids()).toEqual(['a', 'b', 'c']);
  list.getBoundingClientRect = () => new DOMRect(0, 100, 500, 210);
  [...list.children].forEach((row, i) => row.getBoundingClientRect = () => new DOMRect(0, 100 + 70 * i, 500, 62));
  const pointer = (type: string, y: number) => grip(0).dispatchEvent(new PointerEvent(type, {
    bubbles: true, clientY: y, pointerId: 1, pointerType: 'touch', button: 0,
  }));
  pointer('pointerdown', 130);
  pointer('pointermove', 270);
  expect(list.lastElementChild?.getAttribute('data-drop')).toBe('after');
  pointer('pointercancel', 270);
  expect(saveOrder).not.toHaveBeenCalled();
  pointer('pointerdown', 130);
  pointer('pointermove', 270);
  pointer('pointerup', 270);
  expect(ids()).toEqual(['b', 'c', 'a']);
  expect(saveOrder).toHaveBeenLastCalledWith('user', ['b', 'c', 'a']);
  expect(el('song-detail').hidden).toBe(true);
  expect(document.activeElement).toBe(grip(2));
  orderSnapshot(['a', 'b', 'c']);
  field('song-search').value = 'Band';
  field('song-search').dispatchEvent(new Event('input'));
  expect(ids()).toEqual(['a', 'c']);
  move(1, 'ArrowUp');
  expect(ids()).toEqual(['c', 'a']);
  expect(saveOrder).toHaveBeenLastCalledWith('user', ['c', 'b', 'a']);
  field('song-search').value = '';
  field('song-search').dispatchEvent(new Event('input'));
  const added = new Map(library).set('new', { ...library.get('a')!, title: '000' });
  snapshot(added, false);
  expect(ids()).toEqual(['c', 'b', 'a', 'new']);
  added.delete('b');
  snapshot(added, false);
  expect(ids()).toEqual(['c', 'a', 'new']);
  click('open-studio');
  expect(el('song-index').hidden).toBe(false);
  expect(el('song-editor').hidden).toBe(true);
  move(0, 'End');
  expect(ids()).toEqual(['a', 'new', 'c']);
  await Promise.resolve();
  orderError({ code: 'permission-denied' });
  move(2, 'Home');
  expect(el('song-order-status').textContent).toContain('browser only');
  expect(ids()).toEqual(['c', 'a', 'new']);
  const stale = orderSnapshot;
  account({ uid: 'another', label: 'Another', photo: null });
  expect(el('song-editor-heading').textContent).toBe('Add your first song');
  snapshot(added, false);
  stale(['c', 'a', 'new']);
  click('song-back');
  expect(ids()).toEqual(['new', 'a', 'c']);
  expect(el('song-order-status').textContent).toBe('');
  account(null);
});

it('previews personal timestamps and appends only new ranges to the selected video in one write', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const video = 'example0099';
  const loop = { video, a: 0, b: 10, name: 'Keep my name' };
  const song: Song = {
    title: 'Lesson', artist: '', bpm: 90, notes: '', beats: 4, unit: 4, primary: 0,
    videos: [{ id: video, category: 'Lesson', label: '' }],
    loops: { saved: loop },
  };
  snapshot(new Map([['lesson', song]]), false);
  el('song-list').querySelector('button')!.click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  click('song-tools-toggle');
  const panel = el('chapter-paste') as HTMLDetailsElement;
  const lines = el('chapter-lines') as HTMLTextAreaElement;
  const add = el('chapter-add') as HTMLButtonElement;
  panel.open = true;
  const paste = (text: string) => {
    lines.value = text;
    lines.dispatchEvent(new Event('input'));
  };
  updatePractice.mockClear();
  paste('0:40 Verse\n0:20 Intro');
  expect(add.disabled).toBe(true);
  paste('0:00 Intro\n3:40 Past end');
  expect(add.disabled).toBe(true);
  paste('0:00 Intro\n0:10 Verse\n1:07.5 Chorus');
  expect(add.disabled).toBe(false);
  expect(el('chapter-preview').textContent).toContain('2');
  add.click();
  expect(updatePractice).toHaveBeenCalledOnce();
  const [owner, id, patch] = updatePractice.mock.calls[0];
  expect([owner, id]).toEqual(['user', 'lesson']);
  expect(Object.values(patch.loops!)).toEqual([
    { video, a: 10, b: 67.5, name: 'Verse' }, { video, a: 67.5, b: 180, name: 'Chorus' },
  ]);
  await vi.waitFor(() => expect(panel.open).toBe(false));
  expect(lines.value).toBe('');
  click('song-back');
  account(null);
});

it('opens a ChatGPT prompt for just the selected video and handles clipboard restrictions', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const song: Song = {
    title: 'Private song', artist: '', bpm: 90, notes: 'Private notes', beats: 4, unit: 4, primary: 0,
    videos: [
      { id: 'example0001', category: 'Original', label: 'Private title' },
      { id: 'example0002', category: 'Lesson', label: '' },
    ],
  };
  snapshot(new Map([['lesson', song]]), false);
  el('song-list').querySelector('button')!.click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  click('song-tools-toggle');
  const link = el('chapter-gpt') as HTMLAnchorElement;
  const panel = el('chapter-paste') as HTMLDetailsElement;
  const url = new URL(link.href);
  expect(url.origin).toBe('https://chatgpt.com');
  expect(link.rel).toContain('noreferrer');
  expect(link.target).toBe('_blank');
  const query = url.searchParams.get('q')!;
  expect(query).toContain('https://www.youtube.com/watch?v=example0001');
  expect(query).toContain('MM:SS');
  expect(query).not.toMatch(/Private|example0002/);
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  link.click();
  expect(panel.open).toBe(true);
  const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Denied'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    click('chapter-copy');
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(query);
    expect(el('chapter-copy').textContent).toBe('Copied');
    versions()[1].click();
    expect(link.hasAttribute('href')).toBe(false);
    await Promise.resolve();
    playerEvents.at(-1)!.events.onReady();
    expect(link.href).toContain('example0002');
    expect(link.href).not.toContain('example0001');
    click('song-tools-toggle');
    panel.open = true;
    click('chapter-copy');
    await Promise.resolve();
    expect(el('chapter-prompt').hidden).toBe(false);
    expect(field('chapter-prompt').value).toBe(new URL(link.href).searchParams.get('q'));
    const input = field('chapter-lines');
    input.value = '```text\n0:00 Intro\n0:24 Verse\n```';
    input.dispatchEvent(new Event('input'));
    expect(el('chapter-preview').textContent).toBe('New sections · 2');
  } finally {
    Reflect.deleteProperty(navigator, 'clipboard');
    click('song-back');
    account(null);
  }
  expect(link.hasAttribute('href')).toBe(false);
});

it('opens the main backing without loading YouTube and releases the video when switching back', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const audio = [
    { id: 'audio-' + 'a'.repeat(32), label: 'Local' },
    { id: 'audio-' + 'b'.repeat(32), label: 'Drumless', driveId: 'drive-file-001',
      album: 'Rehearsals', cover: 'data:image/jpeg;base64,/9j/2Q==' },
  ];
  snapshot(new Map([['mix', {
    title: 'Practice', artist: '', notes: '', bpm: 120, beats: 4, unit: 4, primary: 0,
    videos: [{ id: 'example0001', label: 'Video', category: 'Lesson' }],
    extensions: { audio, mainAudio: audio[1].id },
  }]]), false);
  const loaded = playerEvents.length;
  expect(el('song-list').querySelector('img')?.getAttribute('src')).toBe(audio[1].cover);
  expect(el('song-list').textContent).toContain('Rehearsals');
  el('song-list').querySelector('button')!.click();
  await vi.waitFor(() => expect(el('song-screen').textContent).toContain('Load from Google Drive'));
  expect(versions().map(v => v.textContent)).toEqual(['Lesson', '♫ Local', '♫ Drumless']);
  expect(versions()[2].getAttribute('aria-pressed')).toBe('true');
  expect(playerEvents).toHaveLength(loaded);
  const frame = el('song-player');
  const speed = field('song-speed');
  expect(el('library').firstElementChild).toBe(el('song-media'));
  expect(frame.nextElementSibling).toBe(el('song-version'));
  document.documentElement.scrollTop = 90;
  versions()[0].focus();
  versions()[0].click();
  await Promise.resolve();
  expect(playerEvents).toHaveLength(loaded + 1);
  playerEvents.at(-1)!.events.onReady();
  expect(document.documentElement.scrollTop).toBe(90);
  expect(document.activeElement).toBe(versions()[0]);
  expect(el('song-player')).toBe(frame);
  expect(field('song-speed')).toBe(speed);
  expect(field('song-speed').min).toBe('70');
  destroy.mockClear();
  versions()[1].focus();
  versions()[1].click();
  await vi.waitFor(() => expect(el('song-screen').textContent).toContain('Audio missing'));
  expect(document.documentElement.scrollTop).toBe(90);
  expect(document.activeElement).toBe(versions()[1]);
  expect(frame.nextElementSibling).toBe(el('song-version'));
  expect(destroy).toHaveBeenCalledOnce();
  expect(field('song-speed').min).toBe('50');
  click('song-back');
  account(null);
});

it('syncs beat settings by YouTube version without reloading the current player', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const song: Song = { title: 'Versions', artist: '', notes: '', bpm: 90, beats: 7, unit: 8, primary: 0,
    videos: [{ id: 'example0001', label: 'One', category: 'Original' },
      { id: 'example0002', label: 'Two', category: 'Lesson' }] };
  const sync = () => snapshot(new Map([['demo', { ...song }]]), false);
  sync();
  el('song-list').querySelector('button')!.click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  const count = playerEvents.length;
  const panel = el('video-beat');
  const offset = () => panel.querySelector('.track-offset')!.textContent;
  const settings = { anchor: 5.2, enabled: false, flash: true, click: 20 };
  song.extensions = { videoBeats: { example0001: settings } };
  sync();
  expect(playerEvents).toHaveLength(count);
  expect(offset()).toBe('5.200 s');
  expect(panel.querySelector('.track-flash')!.getAttribute('aria-pressed')).toBe('true');
  panel.querySelector<HTMLButtonElement>('[data-shift="-0.01"]')!.click();
  versions()[1].click();
  expect(updatePractice).toHaveBeenLastCalledWith('user', 'demo', {
    videoBeats: { example0001: { ...settings, anchor: 5.19 } },
  });
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  expect(offset()).toBe('0.000 s');
  expect(panel.querySelector('.track-flash')!.getAttribute('aria-pressed')).toBe('false');
  click('song-back');
  account(null);
});

it('opens standalone sheet music on a phone without loading songs, then clears the shelf on sign-out', () => {
  click('mode-metronome');
  desktop.matches = false;
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const before = attempts;
  click('mode-scores');
  expect(el('mode-scores').classList.contains('selected')).toBe(true);
  expect(el('mode-songs').classList.contains('selected')).toBe(false);
  expect(el('score-upload').hidden).toBe(false);
  expect(el('score-management').hidden).toBe(false);
  expect(location.pathname).toBe('/scores');
  expect(el('score-screen').hidden).toBe(false);
  expect(el('score-screen').textContent).toContain('Daily exercises');
  expect(el('library-body').hidden).toBe(true);
  expect(el('open-studio').hidden).toBe(true);
  expect(attempts).toBe(before);
  account(null);
  expect(el('score-screen').hidden).toBe(true);
  expect(el('library-login').hidden).toBe(false);
  expect(el('score-screen').textContent).not.toContain('Daily exercises');
  click('mode-songs');
  expect(location.pathname).toBe('/songs');
  desktop.matches = true;
});

it('opens a separate Studio editor and returns to the filtered list after save or cancel', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const song: Song = {
    title: 'Practice', artist: 'Band', bpm: 90, notes: '', beats: 4, unit: 4, primary: 0, videos: [],
  };
  snapshot(new Map([['edit', song]]), false);
  click('open-studio');
  expect(el('song-back').hidden).toBe(true);
  expect(el('song-index').hidden).toBe(false);
  expect(el('song-editor').hidden).toBe(true);
  field('song-search').value = 'Band';
  field('song-search').dispatchEvent(new Event('input'));
  const list = el('song-list');
  list.scrollTop = 90;
  document.documentElement.scrollTop = 160;
  list.querySelector('button')!.click();
  expect(document.documentElement.scrollTop).toBe(0);
  expect(el('song-index').hidden).toBe(true);
  expect(el('song-editor').hidden).toBe(false);
  expect(el('song-back').hidden).toBe(false);
  field('song-title').value = 'New title';
  field('song-title').dispatchEvent(new Event('input', { bubbles: true }));
  const discard = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
  click('song-back');
  expect(discard).toHaveBeenCalledOnce();
  discard.mockRestore();
  expect(field('song-title').value).toBe('New title');
  click('song-save');
  expect(field('song-back').disabled).toBe(true);
  await vi.waitFor(() => expect(el('editor-status').textContent).toBe('Saved'));
  expect(el('song-index').hidden).toBe(true);
  list.scrollTop = 0;
  click('song-back');
  expect(el('song-editor').hidden).toBe(true);
  expect(el('song-index').hidden).toBe(false);
  expect(field('song-search').value).toBe('Band');
  expect(document.activeElement?.textContent).toContain('New title');
  expect(list.scrollTop).toBe(90);
  expect(document.documentElement.scrollTop).toBe(160);
  click('song-new');
  expect(el('song-index').hidden).toBe(true);
  expect(el('song-editor').hidden).toBe(false);
  click('song-cancel');
  expect(el('song-index').hidden).toBe(false);
  expect(el('song-editor').hidden).toBe(true);
  expect(field('song-search').value).toBe('Band');
  account(null);
  songs.delete('edit');
});

it('borrows from a nearby recording, saves an independent offset and never borrows from a lesson', async () => {
  click('mode-metronome');
  account({ uid: 'user', label: 'User', photo: null });
  click('mode-songs');
  const marks = [{ at: 0, name: 'Intro' }, { at: 10, name: 'Verse' }];
  const song: Song = {
    title: 'Nearby takes', artist: '', notes: '', bpm: 105, beats: 4, unit: 4, primary: 1,
    videos: [
      { id: 'example0031', category: 'Original', label: 'Full band' },
      { id: 'example0032', category: 'Drumless', label: 'No drums' },
      { id: 'example0033', category: 'Lesson', label: 'Class' },
    ],
    extensions: { arrangements: {
      example0031: { marks, duration: 178 },
      example0033: { marks: [{ at: 0, name: 'Talk' }, { at: 20, name: 'Explanation' }], duration: 180 },
    } },
  };
  const show = () => snapshot(new Map([['nearby', song]]), false);
  show();
  el('song-list').querySelector('button')!.click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  click('song-tools-toggle');
  expect(el('structure-summary').textContent).toContain('Full band');
  expect(el('structure-source').textContent).not.toContain('Class');
  expect(el('loop-list').textContent).toContain('0:10.0');
  updatePractice.mockClear();
  el('structure-shift').querySelector<HTMLButtonElement>('[data-offset="1"]')!.click();
  click('structure-save');
  await vi.waitFor(() => expect(el('structure-hint').textContent).toContain('Saved'));
  expect(updatePractice).toHaveBeenCalledOnce();
  const [owner, key, patch] = updatePractice.mock.calls[0];
  expect([owner, key]).toEqual(['user', 'nearby']);
  expect(patch.arrangements?.example0032).toMatchObject({ marks, offset: 1, duration: 180 });
  song.extensions!.arrangements!.example0032 = patch.arrangements!.example0032!;
  show();
  versions()[0].click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  expect(el('loop-list').textContent).toContain('0:10.0');
  versions()[1].click();
  await Promise.resolve();
  playerEvents.at(-1)!.events.onReady();
  expect(el('loop-list').textContent).toContain('0:11.0');
  click('song-back');
  account(null);
});
