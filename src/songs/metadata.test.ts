// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindSongEditor } from '../ui/song-editor';
import { videoDetails } from './metadata';

const id = 'example0001';
const url = 'https://youtu.be/' + id + '?si=ignored';
const save = vi.fn();
const request = vi.fn();
const field = (name: string) => document.querySelector<HTMLInputElement>(name)!;
const type = (selector: string, value: string) => {
  const input = field(selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const response = (title: string, author_name = 'Uploader') => ({
  ok: true, json: async () => ({ title, author_name, html: '<script>ignored</script>' }),
});
let editor: ReturnType<typeof bindSongEditor>;

beforeEach(() => {
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  vi.stubGlobal('fetch', request.mockReset());
  editor = bindSongEditor({ save: save.mockReset(), cancel: vi.fn(), remove: vi.fn() });
  editor.open();
});
afterEach(() => {
  editor.close();
  vi.unstubAllGlobals();
});

it('accepts just a URL, waits for metadata on immediate save and keeps the full version title', async () => {
  expect(document.activeElement).toBe(field('.video-url'));
  expect(field('#song-add-video').hidden).toBe(true);
  const title = 'Example Band — Sample Song (Drumless) | 105 BPM 7/8';
  request.mockResolvedValue(response(title));
  type('.video-url', url);
  field('#song-save').click();
  expect(save).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0]).toMatchObject({
    title: 'Sample Song', artist: 'Example Band', bpm: 105, beats: 7, unit: 8,
    videos: [{ id, category: 'Drumless', label: title }],
  });
  const [endpoint, options] = request.mock.calls[0];
  expect(endpoint.origin).toBe('https://www.youtube.com');
  expect(endpoint.searchParams.get('url')).toBe('https://www.youtube.com/watch?v=' + id);
  expect(options.credentials).toBe('omit');
  expect(field('.video-source').textContent).toContain('Uploader');
});

it('prevents stale results, secondary links and late responses from overwriting edits', async () => {
  let finish!: (value: ReturnType<typeof response>) => void;
  request.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(response('Band — Correct (Official Video)'))
    .mockResolvedValueOnce(response('Other — Wrong (Drum Lesson)'));
  type('.video-url', url);
  type('.video-url', 'youtu.be/example0002');
  type('#song-artist', 'My artist');
  type('#song-bpm', '86');
  type('.video-label', 'My version');
  type('.video-row select', 'Cover');
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  field('#song-add-video').click();
  type('.video-row:last-child .video-url', 'youtu.be/example0003');
  finish(response('Old — Ignore'));
  await vi.waitFor(() => expect(field('#song-title').value).toBe('Correct'));
  field('#song-save').click();
  expect(save.mock.calls[0][0]).toMatchObject({
    title: 'Correct', artist: 'My artist', bpm: 86, videos: [
      { id: 'example0002', category: 'Cover', label: 'My version' },
      { id: 'example0003', category: 'Lesson', label: 'Other — Wrong (Drum Lesson)' },
    ],
  });
});

it('keeps saved fields, accepts video links offline, and ignores a blank video row', async () => {
  type('#song-title', 'Practice');
  field('#song-save').click();
  const song = save.mock.calls[0][0];
  expect(song.videos).toEqual([]);
  editor.open(song);
  request.mockResolvedValueOnce(response('Band - Another name (Cover) 70 BPM'));
  type('.video-url', url);
  await vi.waitFor(() => expect(field('.video-row select').value).toBe('Cover'));
  expect(field('#song-title').value).toBe('Practice');
  expect(field('#song-bpm').value).toBe('120');
  editor.open();
  request.mockRejectedValueOnce(new Error('offline'));
  type('.video-url', url);
  field('#song-save').click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0].title).toContain(id);
  expect(save.mock.calls[1][0].videos[0].id).toBe(id);
});

it('aborts lookup on close and does not save into a different draft', async () => {
  request.mockResolvedValueOnce(response('Unwanted'));
  type('.video-url', url);
  field('#song-save').click();
  editor.close();
  editor.open();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  expect(field('#song-title').value).toBe('');
  expect(save).not.toHaveBeenCalled();
  type('.video-url', 'https://unrelated.example/test');
  expect(request).toHaveBeenCalledOnce();
});

it('recognizes topic channels, preserves meaningful parentheses and avoids invented tempo', () => {
  expect(videoDetails('Example (Part 2)', 'Sample - Topic')).toMatchObject({
    artist: 'Sample', title: 'Example (Part 2)', category: 'Original', bpm: undefined,
  });
  expect(videoDetails('Группа — Название (разбор на барабанах)', 'Teacher')).toMatchObject({
    title: 'Название', artist: 'Группа', category: 'Lesson',
  });
});

it.each([
  ['Tempo: 132', 132], ['BPM = 95', 95], ['#100BPM', 100], ['90 beats per minute', 90],
  ['Темп песни — 114', 114], ['Темп: 92 уд/мин', 92], ['♩ = 99,5', 100], ['135 бпм', 135],
  ['Lesson 98% · 2025 · 2:04 · 4/4', undefined], ['Tempo: 01:45', undefined],
  ['Tempo 80–120', undefined], ['90 / 120 bpm', undefined], ['501 BPM', undefined],
  ['80 BPM, then 120 BPM', undefined], ['https://example.com/140bpm', undefined],
])('recognizes explicit tempos and rejects ambiguous values in %s', (title, expected) => {
  expect(videoDetails(title, '').bpm).toBe(expected);
});

it('gets tempo from the authenticated metadata route and leaves manual BPM edits alone', async () => {
  editor.close();
  editor = bindSongEditor({ save, cancel: vi.fn(), remove: vi.fn(),
    credentials: () => async () => ({ idToken: 'test-user', appToken: 'test-app' }) });
  editor.open();
  request.mockResolvedValueOnce(Response.json({ items: [{ id, title: 'Band - One',
    tempo: { bpm: 107, source: 'description' } }] }));
  type('.video-url', url);
  await vi.waitFor(() => expect(field('#song-bpm').value).toBe('107'));
  expect(field('.video-source').textContent).toContain('107 BPM from description');
  expect(request.mock.calls[0][0]).toMatch(/\/v1\/video$/);
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ video: id });
  type('#song-bpm', '96');
  request.mockResolvedValueOnce(Response.json({ items: [{ id: 'example0002', title: 'Band - One',
    tempo: { bpm: 88, source: 'tags' } }] }));
  type('.video-url', 'youtu.be/example0002');
  await vi.waitFor(() => expect(field('.video-source').textContent).toContain('88 BPM from tags'));
  expect(field('#song-bpm').value).toBe('96');
});
