// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { playlistId, type Song, type SongCloud } from './model';
import { loadChapters } from './youtube-api';
import { videoDetails } from './metadata';
import { changesFor, groups, planPlaylist, readPlaylist } from './playlist';
import { bindPlaylist } from '../ui/playlist';
import { bindSongEditor } from '../ui/song-editor';

const list = 'PL_example01234';
const tokens = async () => ({ idToken: 'example-user', appToken: 'example-app' });
const link = 'https://www.youtube.com/playlist?list=' + list;
const id = (n: number) => 'example' + String(n).padStart(4, '0');
const track = (n: number, title: string) => ({ id: id(n), ...videoDetails(title, '') });
const song: Song = { artist: 'Example Band', title: 'One', bpm: 105, unit: 8, beats: 7, notes: 'Keep',
  primary: 0, videos: [{ id: id(1), category: 'Cover', label: 'My favorite' }] };

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.YT;
});

it('accepts playlist permalinks and video share links with list, rejects other origins', () => {
  for (const url of [link, 'music.youtube.com/playlist?list=' + list,
    'youtu.be/' + id(1) + '?list=' + list, 'https://m.youtube.com/watch?v=' + id(2) + '&list=' + list]) {
    expect(playlistId(url)).toBe(list);
  }
  for (const url of [link + '%26', 'https://notyoutube.com/playlist?list=PLabc', 'https://youtube.com/watch?v=' + id(1)]) {
    expect(playlistId(url)).toBeNull();
  }
});

it('recognizes duplicates and combines live, lesson, cover and drumless versions without merging namesakes', () => {
  const library = new Map([['saved', song]]);
  const tracks = [
    track(1, 'Alias — Renamed'), track(2, 'Alias — Renamed (Lesson)'),
    track(3, 'EXAMPLE BAND - One (Live in 2024)'), track(4, 'Other Band — One (Drumless)'),
    track(5, 'Группа — Два (разбор)'), track(6, 'группа - Два (Official Video)'),
    track(7, 'Группа — Два (без барабанов)'), track(8, 'Группа — Два | Drum Cover'),
    track(9, 'One (Drum Lesson)'), track(8, 'Duplicate'),
  ];
  const plan = planPlaylist(tracks, library);
  const changes = changesFor(plan);
  expect(changes).toHaveLength(4);
  expect(plan.known).toBe(2);
  expect(changes[0]).toMatchObject({ existing: true, id: 'saved', song: { notes: 'Keep', bpm: 105 } });
  expect(changes[0].song.videos.map(v => v.id)).toEqual([id(2), id(3)]);
  expect(changes[1].song.artist).toBe('Other Band');
  expect(changes[2].song.primary).toBe(1);
  expect(changes[2].song.videos.map(v => v.category)).toEqual(['Lesson', 'Original', 'Drumless', 'Cover']);
  expect(changes[3].song.artist).toBe('');
  for (const change of changes) library.set(change.id, { ...change.song,
    videos: [...(library.get(change.id)?.videos ?? []), ...change.song.videos] });
  expect(changesFor(planPlaylist(tracks, library))).toHaveLength(0);
  expect(song.videos).toHaveLength(1);
});

it('follows all Data API pages and reports unavailable items and duplicates', async () => {
  const item = (n: number) => ({ id: id(n), title: 'Song ' + n, channel: 'Artist - Topic' });
  const reply = (data: unknown) => ({ ok: true, json: async () => data });
  const request = vi.fn().mockResolvedValueOnce(reply({ items: Array.from({ length: 50 }, (_, i) => item(i)), nextPageToken: 'next' }))
    .mockResolvedValueOnce(reply({ items: [item(50), item(1), null, { title: 'Deleted video' }] }));
  vi.stubGlobal('fetch', request);
  const result = await readPlaylist(list, document.body, new AbortController().signal, vi.fn(), tokens);
  expect(result.tracks).toHaveLength(51);
  expect(result.tracks[50].artist).toBe('Artist');
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url, options] of request.mock.calls) {
    expect(url).toBe('https://metronome-playlists.metronome-playlists.workers.dev/v1/playlist');
    expect(options).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
    expect(options.headers).toEqual({ 'Content-Type': 'application/json',
      Authorization: 'Bearer example-user', 'X-Firebase-AppCheck': 'example-app' });
  }
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ list, pageToken: 'next' });
  expect(result).toMatchObject({ duplicates: 1, unavailable: 2 });
});

function setup() {
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  const dialog = document.querySelector<HTMLDialogElement>('#playlist-dialog')!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const destroy = vi.fn();
  const request = vi.fn(async (url: URL) => {
    const video = url.searchParams.get('url')!;
    if (video.endsWith(id(4))) return { ok: false };
    return { ok: true, json: async () => ({ title: 'Example Band — One ' + (video.endsWith(id(2)) ? '(Drumless)' : '(Lesson)') }) };
  });
  vi.stubGlobal('fetch', request);
  window.YT = {
    Player: class {
      constructor(_mount: HTMLElement, options: ConstructorParameters<NonNullable<Window['YT']>['Player']>[1]) {
        expect(options.playerVars).toMatchObject({ list, listType: 'playlist', autoplay: 0 });
        queueMicrotask(() => options.events.onReady());
      }
      getPlaylist = () => [id(2), id(3), id(3), id(4)];
      destroy = destroy;
      playVideo = vi.fn();
      getDuration = () => 180;
      getCurrentTime = () => 0;
      seekTo = vi.fn();
      pauseVideo = vi.fn();
      getPlaybackRate = () => 1;
      getAvailablePlaybackRates = () => [1];
      setPlaybackRate = vi.fn();
    },
  };
  const cloud: SongCloud = {
    watch: vi.fn(), watchOrder: vi.fn(), saveOrder: vi.fn(), updatePractice: vi.fn(),
    importSongs: vi.fn(async () => {}), save: vi.fn(), remove: vi.fn(),
  };
  const songs = new Map([['saved', song]]);
  const importer = bindPlaylist(() => ({ uid: 'user', cloud, songs }));
  return { importer, cloud, request, destroy, songs, dialog };
}

it('offers a choice for a watch link with a playlist and leaves the song draft intact on preview', async () => {
  const { importer, cloud, request, dialog } = setup();
  const editor = bindSongEditor({ playlist: importer.open, save: vi.fn(), cancel: vi.fn(), remove: vi.fn() });
  editor.open();
  const url = document.querySelector<HTMLInputElement>('.video-url')!;
  const watch = 'https://www.youtube.com/watch?v=' + id(2);
  const mixed = watch + '&list=' + list + '&index=8';
  function paste() {
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => mixed } });
    url.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector<HTMLElement>('#playlist-choice')!.hidden).toBe(false);
  }
  paste();
  expect(request).not.toHaveBeenCalled();
  dialog.querySelector<HTMLButtonElement>('#playlist-entire')!.click();
  await vi.waitFor(() => expect(dialog.querySelectorAll('.playlist-track')).toHaveLength(2));
  expect(dialog.querySelector<HTMLInputElement>('#playlist-url')!.value).toBe(link);
  expect(url.value).toBe('');
  expect(cloud.importSongs).not.toHaveBeenCalled();
  importer.dismiss();
  paste();
  dialog.querySelector<HTMLButtonElement>('#playlist-single')!.click();
  expect(dialog.open).toBe(false);
  expect(url.value).toBe(watch);
  await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>('#song-title')!.value).toBe('One'));
  editor.close();
});

it('extracts only the list ID from watch links in the direct playlist dialog', async () => {
  const { importer, cloud, dialog } = setup();
  cloud.playlistTokens = tokens;
  const fetchPage = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ items: [] }));
  vi.stubGlobal('fetch', fetchPage);
  importer.open();
  const input = dialog.querySelector<HTMLInputElement>('#playlist-url')!;
  input.value = 'https://www.youtube.com/watch?v=' + id(2) + '&list=' + list;
  dialog.querySelector<HTMLButtonElement>('#playlist-read')!.click();
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledOnce());
  expect(JSON.parse(String(fetchPage.mock.calls[0][1].body))).toEqual({ list, pageToken: '' });
  expect(input.value).toBe(link);
  importer.dismiss();
});

it('opens a playlist pasted into Studio, previews before writing, splits and skips individual videos', async () => {
  const { importer, cloud, request, destroy, dialog } = setup();
  const editor = bindSongEditor({ playlist: importer.open, save: vi.fn(), cancel: vi.fn(), remove: vi.fn() });
  editor.open();
  const paste = new Event('paste', { cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { getData: () => link } });
  document.querySelector('.video-url')!.dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);
  expect(dialog.open).toBe(true);
  await vi.waitFor(() => expect(dialog.querySelectorAll('.playlist-track')).toHaveLength(2));
  expect(destroy).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledTimes(3);
  expect(cloud.importSongs).not.toHaveBeenCalled();
  expect(dialog.textContent).toContain('1 repeated');
  expect(dialog.textContent).toContain('1 unavailable');
  const move = (value: string) => {
    const select = dialog.querySelector('select')!;
    select.focus();
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  move('new');
  expect(dialog.querySelectorAll('#playlist-groups section')).toHaveLength(2);
  move('skip');
  dialog.querySelector<HTMLButtonElement>('#playlist-save')!.click();
  await vi.waitFor(() => expect(dialog.textContent).toContain('Imported'));
  expect(cloud.importSongs).toHaveBeenCalledWith('user', [expect.objectContaining({ id: 'saved', existing: true })]);
  importer.dismiss();
});

it('prevents stale preview writes and cancels pending imports', async () => {
  const { importer, cloud, songs, dialog } = setup();
  importer.open(link);
  await vi.waitFor(() => expect(dialog.querySelectorAll('.playlist-track')).toHaveLength(2));
  songs.set('saved', { ...song, notes: 'changed' });
  dialog.querySelector<HTMLButtonElement>('#playlist-save')!.click();
  expect(dialog.textContent).toContain('library changed');
  importer.dismiss();
  importer.open(link);
  importer.dismiss();
  await Promise.resolve();
  expect(cloud.importSongs).not.toHaveBeenCalled();
  expect(dialog.open).toBe(false);
  expect(groups(planPlaylist([], songs)).size).toBe(0);
});

it('rejects an incomplete paginated response rather than offering a partial preview', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({
      items: [{ title: 'First', id: id(2) }], nextPageToken: 'more',
    }) })
    .mockResolvedValueOnce({ ok: false, status: 403 }));
  await expect(readPlaylist(list, document.body, new AbortController().signal, vi.fn(), tokens)).rejects.toThrow('403');
});

it('does not save while the library is cached, and can retry when it is synchronized', async () => {
  const { cloud, songs, dialog } = setup();
  let cached = true;
  const importer = bindPlaylist(() => ({ uid: 'user', cloud, songs, cached }));
  importer.open(link);
  await vi.waitFor(() => expect(dialog.querySelectorAll('.playlist-track')).toHaveLength(2));
  const save = dialog.querySelector<HTMLButtonElement>('#playlist-save')!;
  save.click();
  expect(cloud.importSongs).not.toHaveBeenCalled();
  expect(dialog.textContent).toContain('Wait for library sync');
  cached = false;
  save.click();
  await vi.waitFor(() => expect(dialog.textContent).toContain('Imported'));
  expect(cloud.importSongs).toHaveBeenCalledOnce();
  importer.dismiss();
});

it('does not contact the Worker or fall back to the player when App Check fails', async () => {
  const { cloud, request, dialog, importer } = setup();
  cloud.playlistTokens = vi.fn(async () => { throw new Error('Verification failed'); });
  importer.open(link);
  await vi.waitFor(() => expect(dialog.textContent).toContain('could not verify'));
  expect(cloud.playlistTokens).toHaveBeenCalledWith('user');
  expect(request).not.toHaveBeenCalled();
  expect(cloud.importSongs).not.toHaveBeenCalled();
  importer.dismiss();
});

it('cancels the Worker request when the dialog closes while waiting for credentials', async () => {
  const { cloud, request, importer } = setup();
  cloud.playlistTokens = tokens;
  importer.open(link);
  importer.dismiss();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(request).not.toHaveBeenCalled();
});

it.each([[401, 'verify'], [429, 'limit'], [503, 'unavailable']] as const)(
  'reports Worker status %i without exposing internal errors', async (status, message) => {
    const { cloud, dialog, importer } = setup();
    cloud.playlistTokens = tokens;
    vi.stubGlobal('fetch', vi.fn(async () => ({ status, ok: false })));
    importer.open(link);
    await vi.waitFor(() => expect(dialog.textContent).toContain(message));
    expect(cloud.importSongs).not.toHaveBeenCalled();
    importer.dismiss();
  });

it('skips and restores a whole group in one click and never writes excluded songs', async () => {
  const { importer, cloud, songs, dialog } = setup();
  cloud.playlistTokens = tokens;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    items: [
      { id: id(2), title: 'Example Band — One (Drumless)' },
      { id: id(3), title: 'Example Band — One (Lesson)' },
      { id: id(4), title: 'Example Band — Two' },
    ],
  })));
  importer.open(link);
  await vi.waitFor(() => expect(dialog.querySelectorAll('.playlist-song input[type=checkbox]')).toHaveLength(2));
  const [existing, fresh] = dialog.querySelectorAll<HTMLInputElement>('.playlist-song input[type=checkbox]');
  const save = dialog.querySelector<HTMLButtonElement>('#playlist-save')!;
  const summary = dialog.querySelector('#playlist-summary')!;
  expect(summary.textContent).toBe('3 videos · 1 new song · 1 updated');
  existing.click();
  expect(existing.checked).toBe(false);
  expect(fresh.checked).toBe(true);
  expect(dialog.querySelectorAll('.is-skipped .playlist-track')).toHaveLength(2);
  expect(summary.textContent).toBe('1 video · 1 new song · 0 updated');
  fresh.click();
  expect(save.disabled).toBe(true);
  save.click();
  expect(cloud.importSongs).not.toHaveBeenCalled();
  existing.click();
  expect(summary.textContent).toBe('2 videos · 0 new songs · 1 updated');
  expect(save.disabled).toBe(false);
  existing.click();
  fresh.click();
  save.click();
  await vi.waitFor(() => expect(dialog.textContent).toContain('Imported'));
  expect(cloud.importSongs).toHaveBeenCalledWith('user', [
    expect.objectContaining({ existing: false, song: expect.objectContaining({ title: 'Two' }) }),
  ]);
  expect(songs.get('saved')).toEqual(song);
  importer.dismiss();
});

it('takes the tempo from a grouped version and recalculates it when the group changes', () => {
  const versions = [track(2, 'Band — One'), track(3, 'Band — One (Drumless) | 103 BPM')];
  const plan = planPlaylist(versions, new Map());
  expect(changesFor(plan)[0].song.bpm).toBe(103);
  plan.choices[1].target = '';
  expect(changesFor(plan)[0].song.bpm).toBe(120);
  const original = track(4, 'Band — One | 130 BPM');
  const lesson = track(5, 'Band — One (Lesson) | 80 BPM');
  expect(changesFor(planPlaylist([lesson, original], new Map()))[0].song.bpm).toBe(130);
  const other = track(6, 'Example Band — One | 150 BPM');
  expect(changesFor(planPlaylist([other], new Map([['saved', song]])))[0].song.bpm).toBe(105);
});

it('matches scores, grade labels, reversed credits, lesson prefixes and covers without a dash', () => {
  const versions = [
    track(1, 'Band Name - Long Song Title (Drum Score)'),
    track(2, 'LONG SONG TITLE - Band Name - DRUM COVER // Teacher //'),
    track(3, 'Band Name - Long Song Title (Drumless Score)'),
    track(4, 'Long Song Title Trinity Grade 6 Drums'),
    track(5, 'Second Song - OTHER BAND  Drum Cover'),
    track(6, 'Как играть Second Song — Урок игры на барабанах — Other Band'),
    track(7, 'Another Example Band - Third Song (drumless)'),
    track(8, 'Third Song Drum Cover Another Example Band'),
  ];
  for (const ordered of [versions, [...versions].reverse()]) {
    const changes = changesFor(planPlaylist(ordered, new Map()));
    expect(changes).toHaveLength(3);
    const groups = changes.map(({ song }) => [song.artist, song.title, song.videos.length]);
    expect(groups).toContainEqual(['Band Name', 'Long Song Title', 4]);
    expect(groups).toContainEqual(['Other Band', 'Second Song', 2]);
    expect(groups).toContainEqual(['Another Example Band', 'Third Song', 2]);
  }
});

it('attaches versions to a saved card by its title, old video credit, or artist initials', () => {
  for (const saved of [
    { ...song, title: 'The Track', artist: '' },
    { ...song, title: 'The Track', artist: 'AEB' },
    { ...song, title: 'The Track (Drum Score)', artist: 'Another Example Band' },
    { ...song, title: 'Personal name', artist: '', videos: [
      { ...song.videos[0], label: 'Как играть The Track — Урок игры на барабанах — Another Example Band' },
    ] },
  ]) {
    const changes = changesFor(planPlaylist([
      track(2, 'The Track Drum Cover Another Example Band'), track(3, 'Another Example Band - The Track (Drumless)'),
    ], new Map([['saved', saved]])));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ existing: true, id: 'saved', song: { bpm: 105, notes: 'Keep', title: saved.title } });
    expect(changes[0].song.videos.map(v => v.id)).toEqual([id(2), id(3)]);
  }
});

it('does not infer an artist when two artists share a title in the same import', () => {
  const library = new Map([['saved', { ...song, title: 'One', artist: '' }]]);
  const changes = changesFor(planPlaylist([track(2, 'Other Band - One'), track(3, 'Example Band - One')], library));
  expect(changes).toHaveLength(2);
  expect(changes.every(c => !c.existing)).toBe(true);
});

it('matches a reversed cover credit to a saved title with or without the artist', () => {
  const title = 'Love Rears Its Ugly Head';
  const cover = track(2, "LOVE REARS IT'S UGLY HEAD - Living Colour - Drum Cover // Teacher //");
  const score = track(3, 'Living Colour - Love Rears Its Ugly Head (Drum Score)');
  const exam = track(4, 'Love Rears Its Ugly Head Trinity Grade 6 Drums');
  for (const artist of ['Living Colour', '']) {
    const saved = { ...song, title, artist };
    const library = new Map([['saved', saved]]);
    for (const versions of [[cover], [cover, score, exam], [exam, score, cover]]) {
      const changes = changesFor(planPlaylist(versions, library));
      expect(changes).toHaveLength(1);
      expect(changes[0]).toMatchObject({ existing: true, id: 'saved', song: { artist, title, notes: 'Keep', bpm: 105 } });
      expect(changes[0].song.videos).toHaveLength(versions.length);
    }
    expect(saved.videos).toHaveLength(1);
  }
  const old = { ...song, title: 'Living Colour', artist: "LOVE REARS IT'S UGLY HEAD", videos: [
    { ...song.videos[0], id: cover.id, label: cover.label },
  ] };
  const existing = new Map([['reversed', old]]);
  const changes = changesFor(planPlaylist([cover, exam, score], existing));
  expect(changes).toHaveLength(1);
  expect(changes[0].id).toBe('reversed');
  expect(changes[0].song.videos).toHaveLength(2);
  existing.set('correct', { ...song, title, artist: 'Living Colour' });
  const corrected = changesFor(planPlaylist([cover, score], existing));
  expect(corrected.map(c => c.id)).toEqual(['correct']);
});

it.each([
  'How to play Smells Like Teen Spirit - Drum Lesson - Nirvana',
  'Как играть Smells Like Teen Spirit — Урок игры на барабанах — Nirvana',
  'How to play Smells Like Teen Spirit | Drum Tutorial | Nirvana',
])('keeps the performer after the lesson marker in %s', label => {
  const cover = track(1, 'Smells Like Teen Spirit - NIRVANA  Drum Cover');
  const lesson = track(2, label);
  const title = 'Smells Like Teen Spirit';
  expect(lesson).toMatchObject({ title, artist: 'Nirvana', category: 'Lesson', label });
  for (const versions of [[cover, lesson], [lesson, cover]]) {
    const changes = changesFor(planPlaylist(versions, new Map()));
    expect(changes).toHaveLength(1);
    expect(changes[0].song).toMatchObject({ title, artist: 'Nirvana' });
    expect(changes[0].song.videos.map(v => v.id)).toEqual(versions.map(v => v.id));
    const [old, fresh] = versions;
    const saved = { ...song, title: old === cover ? 'NIRVANA' : title, artist: old === cover ? title : '',
      videos: [{ id: old.id, category: old.category, label: old.label }] };
    for (const input of [versions, [fresh]]) {
      const additions = changesFor(planPlaylist(input, new Map([['saved', saved]])));
      expect(additions).toHaveLength(1);
      expect(additions[0]).toMatchObject({ existing: true, id: 'saved', song: { videos: [{ id: fresh.id }] } });
    }
  }
});

it('reuses chapter metadata from imports and looks up old videos once per tab', async () => {
  const chapters = [{ at: 0, name: 'Intro' }, { at: 20, name: 'Verse' }];
  const item = (n: number) => ({ id: id(n), title: 'Song ' + n, chapters });
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [item(101), { ...item(102), chapters: [] }] }))
    .mockResolvedValueOnce(Response.json({ items: [item(103)] }));
  vi.stubGlobal('fetch', request);
  const signal = new AbortController().signal;
  await readPlaylist(list, document.body, signal, vi.fn(), tokens);
  expect(await loadChapters(id(101), signal, tokens)).toEqual(chapters);
  expect(await loadChapters(id(102), signal, tokens)).toEqual([]);
  expect(request).toHaveBeenCalledOnce();
  expect(await loadChapters(id(103), signal, tokens)).toEqual(chapters);
  expect(await loadChapters(id(103), signal, tokens)).toEqual(chapters);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][0]).toMatch(/\/v1\/video$/);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ video: id(103) });
});
