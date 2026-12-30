import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { identity } from './src/auth.ts';
import { handle } from './src/service.ts';
import { allowed, quotaDay } from './src/quota.ts';

const origin = 'https://app.example';
const env = { FIREBASE_PROJECT_ID: 'demo', FIREBASE_APP_ID: '1:111:web:demo',
  ALLOWED_ORIGINS: origin, YOUTUBE_API_KEY: 'test-only' };
const now = Math.floor(Date.now() / 1000);
const { publicKey, privateKey } = await generateKeyPair('RS256');
const appPair = await generateKeyPair('RS256');
const sign = (claims, key) => new SignJWT(claims)
  .setProtectedHeader({ alg: 'RS256', kid: 'test', typ: 'JWT' }).setIssuedAt(now)
  .sign(key);
const auth = { iss: 'https://securetoken.google.com/demo', aud: 'demo', auth_time: now,
  exp: now + 1200, sub: 'user1', firebase: { sign_in_provider: 'google.com' } };
const app = { iss: 'https://firebaseappcheck.googleapis.com/111', aud: ['projects/111'],
  exp: now + 1200, sub: env.FIREBASE_APP_ID };
const userToken = await sign(auth, privateKey);
const appToken = await sign(app, appPair.privateKey);
const verify = (a, b) => identity(a, b, env, async () => publicKey, async () => appPair.publicKey);

test('accepts different Google users of the registered app', async () => {
  assert.equal(await verify(userToken, appToken), 'user1');
  assert.equal(await verify(await sign({ ...auth, sub: 'user2' }, privateKey), appToken), 'user2');
});

test('rejects foreign, expired, unsigned or incorrectly signed credentials', async () => {
  for (const patch of [{ aud: 'other' }, { iss: 'other' }, { exp: now - 1 }, { auth_time: now + 60 },
    { sub: '' }, { firebase: { sign_in_provider: 'anonymous' } }]) {
    await assert.rejects(verify(await sign({ ...auth, ...patch }, privateKey), appToken));
  }
  for (const patch of [{ aud: ['projects/222'] }, { sub: '1:111:web:other' }, { iss: 'other' }, { exp: now - 1 }]) {
    await assert.rejects(verify(userToken, await sign({ ...app, ...patch }, appPair.privateKey)));
  }
  await assert.rejects(verify(userToken, await sign(app, privateKey)));
  await assert.rejects(verify('invalid', appToken));
});

const headers = { origin, authorization: 'Bearer ' + userToken,
  'X-Firebase-AppCheck': appToken, 'content-type': 'application/json' };
const request = (body = { list: 'PL_demo' }, extra = {}) => new Request('https://api.example/v1/playlist', {
  method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(body),
});

test('auth, origin and input are checked before spending quota', async () => {
  let calls = 0;
  const run = req => handle(req, env, async () => { calls++; return true; }, verify);
  assert.equal((await run(request(undefined, { origin: origin + '.invalid' }))).status, 403);
  assert.equal((await run(request(undefined, { 'X-Firebase-AppCheck': '' }))).status, 401);
  assert.equal((await run(request(undefined, { Authorization: 'Bearer invalid' }))).status, 401);
  assert.equal((await run(request({ list: 'invalid link' }))).status, 400);
  assert.equal((await run(request({ list: 'a'.repeat(5000) }))).status, 413);
  const preflight = await run(new Request('https://api.example/v1/playlist', { method: 'OPTIONS', headers: { origin } }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(calls, 0);
  assert.equal((await handle(request(), env, async () => false, verify)).status, 429);
  assert.equal((await handle(request(), { ...env, YOUTUBE_API_KEY: undefined }, async () => true, verify)).status, 503);
});

test('only forwards the playlist request and returns selected fields', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    nextPageToken: 'next', items: [{ snippet: { resourceId: { videoId: 'example0001' },
      title: 'Title', videoOwnerChannelTitle: 'Artist', description: 'hidden' } },
    { status: { privacyStatus: 'private' }, snippet: { title: 'secret' } }],
  }));
  const r = await handle(request({ list: 'PL_demo', pageToken: 'page' }), env, async (uid, first) => {
    assert.equal(uid, 'user1');
    assert.equal(first, false);
    return true;
  }, verify);
  const [url, options] = mock.mock.calls[0].arguments;
  assert.equal(url.origin, 'https://youtube.googleapis.com');
  assert.equal(options.redirect, 'manual');
  assert.equal(url.searchParams.get('pageToken'), 'page');
  assert.deepEqual(options.headers, { 'X-Goog-Api-Key': env.YOUTUBE_API_KEY });
  assert.deepEqual(await r.json(), { items: [{ title: 'Title', id: 'example0001', channel: 'Artist', chapters: [] }, null], nextPageToken: 'next' });
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
});

test('rejects redirects without sending the key to another endpoint', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.redirect('https://elsewhere.example'));
  const r = await handle(request(), env, async () => true, verify);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(mock.mock.calls[0].arguments[1].redirect, 'manual');
  assert.equal(r.status, 502);
  assert.deepEqual(await r.json(), { error: 'youtube-redirect' });
});

test('enforces user and global page limits and counts new imports separately', () => {
  assert.equal(allowed(10, 30, 20, true), false);
  assert.equal(allowed(10, 30, 20, false), true);
  assert.equal(allowed(10, 200, 1, false), false);
  assert.equal(allowed(9000, 0, 0, true), false);
  assert.notEqual(quotaDay(new Date('2026-07-12T06:59:00Z')), quotaDay(new Date('2026-07-12T07:00:00Z')));
});

test('extracts tempo from descriptions, falling back to tags for single videos without exposing text', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    items: [{ snippet: { resourceId: { videoId: 'example0001' }, title: 'One',
      description: '0:45 Intro\nТемп: 115 ударов в минуту\nMore text', tags: ['90bpm'] } }],
  }));
  const r = await handle(request(), env, async () => true, verify);
  assert.deepEqual(await r.json(), { items: [
    { id: 'example0001', title: 'One', chapters: [], tempo: { bpm: 115, source: 'description' } },
  ] });
  assert.match(mock.mock.calls[0].arguments[0].searchParams.get('fields'), /description/);
  const video = id => new Request('https://api.example/v1/video', {
    method: 'POST', headers, body: JSON.stringify({ video: id }),
  });
  assert.equal((await handle(video('bad'), env, async () => true, verify)).status, 400);
  assert.equal((await handle(video('example0001'), env, async () => false, verify)).status, 429);
  mock.mock.mockImplementation(async () => Response.json({ items: [{ snippet: {
    title: 'Two', description: '0:45 Intro', tags: ['drums', '112 BPM'],
  } }] }));
  const response = await handle(video('example0001'), env, async (_, first) => {
    assert.equal(first, false);
    return true;
  }, verify);
  assert.equal(mock.mock.calls[1].arguments[0].pathname, '/youtube/v3/videos');
  assert.deepEqual(await response.json(), { items: [
    { id: 'example0001', title: 'Two', chapters: [], tempo: { bpm: 112, source: 'tags' } },
  ] });
});

test('extracts ordered named chapters without forwarding surrounding description text', async t => {
  const description = [
    'My notes at 1:15 on timing', '[0:00] Intro', '00:32 — Verse', '00:32 Duplicate',
    '0:15 Out of order', 'Chorus | 1:07', '1:77 Invalid', '1:05:12 Outro', '1:06:01 https://example.com',
  ].join('\n');
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    items: [{ snippet: { title: 'Lesson', description, resourceId: { videoId: 'example0001' } } }],
  }));
  const r = await handle(request(), env, async () => true, verify);
  assert.deepEqual((await r.json()).items[0], { title: 'Lesson', id: 'example0001', chapters: [
    { at: 0, name: 'Intro' }, { at: 32, name: 'Verse' }, { at: 67, name: 'Chorus' }, { at: 3912, name: 'Outro' },
  ] });
});

test('reads existing video chapters in authenticated batches without returning raw descriptions', async t => {
  const batch = videos => new Request('https://api.example/v1/chapters', {
    method: 'POST', headers, body: JSON.stringify({ videos }),
  });
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    items: [
      { id: 'example0002', snippet: { description: 'No timestamps' } },
      { id: 'example0001', snippet: { description: '0:00 Intro\n0:24 Verse\nPrivate notes' } },
      { id: 'example0003', status: { privacyStatus: 'private' }, snippet: {} },
      { id: 'example0004', snippet: {} },
    ],
  }));
  const reserve = t.mock.fn(async () => true);
  for (const invalid of [[], ['bad'], ['example0001', null], Array(51).fill('example0001')]) {
    assert.equal((await handle(batch(invalid), env, reserve, verify)).status, 400);
  }
  assert.equal(reserve.mock.callCount(), 0);
  const ids = ['example0001', 'example0002', 'example0003'];
  assert.equal((await handle(batch(ids), env, async () => false, verify)).status, 429);
  assert.equal(mock.mock.callCount(), 0);
  const r = await handle(batch([...ids, ids[0]]), env, reserve, verify);
  assert.deepEqual(reserve.mock.calls[0].arguments, ['user1', false]);
  assert.equal(mock.mock.callCount(), 1);
  const url = mock.mock.calls[0].arguments[0];
  assert.equal(url.pathname, '/youtube/v3/videos');
  assert.equal(url.searchParams.get('id'), ids.join(','));
  assert.deepEqual(await r.json(), { items: [
    { id: ids[1], chapters: [] },
    { id: ids[0], chapters: [{ at: 0, name: 'Intro' }, { at: 24, name: 'Verse' }] },
  ] });
});

test('accepts chapter icons, ranges, compact labels and hour marks', async () => {
  const { readChapters } = await import('./src/chapters.ts');
  assert.deepEqual(readChapters('🔥 00:00 Intro\n0:24–0:58 Verse\n00:58Chorus\n1:08:59 Финал'), [
    { at: 0, name: 'Intro' }, { at: 24, name: 'Verse' }, { at: 58, name: 'Chorus' }, { at: 4139, name: 'Финал' },
  ]);
  assert.deepEqual(readChapters('Watch at 2:30 for details\n00:99 Invalid\n1:72:20 Invalid\n1:20 https://example.org'), []);
});

test('looks up top-level timestamps with the existing quota and forwards only the best coherent list', async t => {
  const post = (video, extra = {}) => new Request('https://api.example/v1/comments', {
    method: 'POST', headers, body: JSON.stringify({ video, ...extra }),
  });
  const items = ['1:10 Great!', '0:43\n1:40\n2:50', '0:01 A\n0:12 B\n0:24 C',
    '#1 - 1:32 - 1:48\n#2 - 3:17 - 3:31\nOther private details']
    .map(textDisplay => ({ snippet: { topLevelComment: { snippet: { authorDisplayName: 'hidden', textDisplay } } } }));
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  const id = 'example0001';
  const reserve = t.mock.fn(async () => true);
  assert.equal((await handle(post('bad'), env, reserve, verify)).status, 400);
  assert.equal((await handle(post(id, { pageToken: 'x' }), env, reserve, verify)).status, 400);
  assert.equal((await handle(post(id), env, async () => false, verify)).status, 429);
  assert.equal(mock.mock.callCount(), 0);
  const response = await handle(post(id), env, reserve, verify);
  assert.deepEqual(reserve.mock.calls[0].arguments, ['user1', false]);
  const [url] = mock.mock.calls[0].arguments;
  assert.equal(url.pathname, '/youtube/v3/commentThreads');
  assert.equal(url.searchParams.get('videoId'), id);
  assert.equal(url.searchParams.get('textFormat'), 'plainText');
  assert.equal(url.searchParams.get('order'), 'relevance');
  assert.equal(url.searchParams.get('maxResults'), '100');
  assert.deepEqual(await response.json(), { id, chapters: [
    { at: 92, end: 108, name: '#1' }, { at: 197, end: 211, name: '#2' },
  ] });
  mock.mock.mockImplementation(async () => Response.json({ error: { errors: [{ reason: 'commentsDisabled' }] } }, { status: 403 }));
  assert.deepEqual(await (await handle(post(id), env, reserve, verify)).json(), { id, chapters: [] });
  mock.mock.mockImplementation(async () => Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }));
  assert.equal((await handle(post(id), env, reserve, verify)).status, 403);
});

test('parses durations and labels on either side of timestamps without merging comments', async () => {
  const { durationSeconds, commentChapters } = await import('./src/chapters.ts');
  assert.equal(durationSeconds('PT4M20S'), 260);
  assert.equal(durationSeconds('PT1H2M3S'), 3723);
  assert.equal(durationSeconds('P1DT2S'), 86402);
  assert.equal(durationSeconds('P0D'), undefined);
  assert.deepEqual(commentChapters(['0:01 A', '0:14 B', '1:08 C']), []);
  assert.deepEqual(commentChapters(['1) Kit 0:04\n4:18 - Click\n8:30 - No click']),
    [{ at: 4, name: 'Kit' }, { at: 258, name: 'Click' }, { at: 510, name: 'No click' }]);
});
