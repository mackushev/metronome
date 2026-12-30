// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chapterLibrary, rememberChapters } from './youtube-api';

const id = (n: number) => 'example' + String(n).padStart(4, '0');
const sample = [{ at: 0, name: 'Intro' }, { at: 45, name: 'Verse' }];
const auth = async () => ({ idToken: 'test-user', appToken: 'test-app' });
const status = vi.fn();
const create = (user = 'user1') => chapterLibrary(user, auth, status);
const signal = new AbortController().signal;
const request = vi.fn(async (_url: string, options: RequestInit) => {
  const { videos } = JSON.parse(String(options.body)) as { videos: string[] };
  return Response.json({ items: videos.map(video => ({ id: video, chapters: video === id(0) ? sample : [] })) });
});
const batches = () => request.mock.calls.map(([, options]) => JSON.parse(String(options.body)).videos);

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    setItem: (key: string, value: string) => store.set(key, value),
    getItem: (key: string) => store.get(key) ?? null,
  });
  vi.stubGlobal('fetch', request);
  request.mockClear();
  status.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('checks existing videos once per browser and user, including empty results and repeated IDs', async () => {
  const ids = Array.from({ length: 53 }, (_, i) => id(i));
  const library = create();
  await library.sync([...ids, 'invalid', id(2)]);
  expect(batches()).toEqual([ids.slice(0, 50), ids.slice(50)]);
  expect(request.mock.calls[0][0]).toMatch(/\/v1\/chapters$/);
  await library.sync(ids.toReversed());
  library.stop();
  const reopened = create();
  await reopened.sync(ids);
  expect(await reopened.read(id(0), signal)).toEqual(sample);
  expect(await reopened.read(id(1), signal)).toEqual([]);
  expect(request).toHaveBeenCalledTimes(2);
  rememberChapters(id(54), sample);
  await reopened.sync([...ids, id(54), id(55)]);
  expect(batches().at(-1)).toEqual([id(55)]);
  expect(await reopened.read(id(54), signal)).toEqual(sample);
  reopened.stop();
  await create('user2').sync([id(0)]);
  expect(batches().at(-1)).toEqual([id(0)]);
});

it('shares the current batch with playback and resumes after the last successful batch', async () => {
  const ids = Array.from({ length: 51 }, (_, n) => id(n));
  const library = create();
  request.mockResolvedValueOnce(Response.json({ items: [{ id: id(0), chapters: sample }] }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const checking = library.sync(ids);
  expect(await library.read(id(0), signal)).toEqual(sample);
  await checking;
  expect(status.mock.calls.at(-1)?.[0]).toContain('paused');
  library.stop();
  await create().sync(ids);
  expect(batches()).toEqual([ids.slice(0, 50), [id(50)], [id(50)]]);
});

it('does not store an interrupted scan or expired data as a permanent result', async () => {
  vi.useFakeTimers();
  const library = create();
  const result = library.sync([id(0)]);
  library.stop();
  await result;
  expect(request).not.toHaveBeenCalled();
  await create().sync([id(0)]);
  vi.setSystemTime(Date.now() + 30 * 86400000);
  await create().sync([id(0)]);
  expect(request).toHaveBeenCalledTimes(2);
});

it('keeps loading individual videos while the previous Worker is still live', async () => {
  const library = create();
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: id(1), chapters: sample }] }));
  const batch = library.sync([id(1)]);
  expect(await library.read(id(1), signal)).toEqual(sample);
  await batch;
  expect(request.mock.calls[1][0]).toMatch(/\/v1\/video$/);
  expect(await library.read(id(1), signal)).toEqual(sample);
  expect(request).toHaveBeenCalledTimes(2);
  library.stop();
});

it('checks comments on playback, keeps descriptions and explicit ranges and caches empty results per owner', async () => {
  const ids = [id(0), id(1)];
  const comments = [{ at: 12, end: 16, name: 'Solo' }, { at: 19, end: 23, name: 'Ending' }];
  request.mockResolvedValueOnce(Response.json({ items: [
    { id: ids[0], duration: 180, chapters: sample }, { id: ids[1], duration: 181, chapters: [] },
  ] })).mockResolvedValueOnce(Response.json({ id: ids[0], chapters: comments }))
    .mockResolvedValueOnce(Response.json({ id: ids[1], chapters: [] }));
  const library = create();
  await library.sync(ids);
  expect(request).toHaveBeenCalledTimes(1);
  await library.prepare(ids, ids[0], signal);
  expect(request.mock.calls[1][0]).toMatch(/\/comments$/);
  expect(library.peek(ids[0])).toMatchObject({ duration: 180, chapters: sample, comments });
  await library.prepare(ids, ids[1], signal);
  library.stop();
  const next = create();
  await next.sync(ids);
  await next.prepare(ids, ids[0], signal);
  await next.prepare(ids, ids[1], signal);
  await next.prepare(ids, 'audio-only', signal);
  expect(request).toHaveBeenCalledTimes(3);
  expect(create('someone-else').peek(ids[0])).toBeUndefined();
});

it('does not discard the description or cache a failed comment lookup', async () => {
  const key = id(0);
  const library = create();
  await library.sync([key]);
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ id: key, chapters: [] }));
  await expect(library.prepare([key], key, signal)).rejects.toThrow();
  expect(await library.read(key, signal)).toEqual(sample);
  await library.prepare([key], key, signal);
  expect(request).toHaveBeenCalledTimes(3);
});

it('retains comments loaded from a cached song before the library snapshot arrives', async () => {
  const key = id(1);
  request.mockResolvedValueOnce(Response.json({ id: key, chapters: sample }));
  const library = create();
  await library.prepare([key], key, signal);
  expect(library.peek(key)?.comments).toEqual(sample);
  await library.sync([key]);
  expect(create().peek(key)?.comments).toEqual(sample);
});
