import { readChapters, commentChapters, durationSeconds } from './chapters.ts';
import { identity, type Project } from './auth.ts';
import { detectTempo } from '../../shared/tempo.ts';

export interface Config extends Project {
  ALLOWED_ORIGINS: string;
  YOUTUBE_API_KEY?: string;
}

type Reserve = (uid: string, first: boolean) => Promise<boolean>;
interface Item {
  id?: string;
  contentDetails?: { duration?: string };
  status?: { privacyStatus?: string };
  snippet?: {
    topLevelComment?: { snippet?: { textDisplay?: string } };
    title?: string; description?: string; tags?: string[]; videoOwnerChannelTitle?: string;
    channelTitle?: string; resourceId?: { videoId?: string };
  };
}

export async function handle(request: Request, env: Config, reserve: Reserve, verify = identity) {
  const url = new URL(request.url);
  const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
  const reply = (status: number, data: object) => Response.json(data, { status, headers });
  const comments = url.pathname === '/v1/comments';
  const single = comments || url.pathname === '/v1/video';
  const batch = url.pathname === '/v1/chapters';
  if (!single && !batch && url.pathname !== '/v1/playlist') return reply(404, { error: 'not-found' });
  const origin = request.headers.get('Origin');
  if (!origin || !env.ALLOWED_ORIGINS.split(',').includes(origin)) return reply(403, { error: 'origin' });
  headers.set('Access-Control-Allow-Origin', origin);
  if (request.method === 'OPTIONS') {
    headers.set('Access-Control-Allow-Methods', 'POST');
    headers.set('Access-Control-Allow-Headers', 'Authorization, X-Firebase-AppCheck, Content-Type');
    headers.set('Access-Control-Max-Age', '600');
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== 'POST') return reply(405, { error: 'method' });
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
  const app = request.headers.get('X-Firebase-AppCheck');
  if (!token || !app) return reply(401, { error: 'credentials' });
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
      Number(request.headers.get('Content-Length')) > 4096 || !request.body) return reply(400, { error: 'invalid-request' });
  let input: { list?: unknown; pageToken?: unknown; video?: unknown; videos?: unknown };
  try {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 4096) {
        void reader.cancel();
        return reply(413, { error: 'invalid-request' });
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    input = JSON.parse(text + decoder.decode());
  } catch { return reply(400, { error: 'invalid-request' }); }
  const videoId = /^[a-zA-Z0-9_-]{11}$/;
  const page = input?.pageToken ?? '';
  const videos = input?.videos;
  let id: string;
  if (batch) {
    if (!Array.isArray(videos) || !videos.length || videos.length > 50 || page !== '' ||
        !videos.every(item => typeof item === 'string' && videoId.test(item))) {
      return reply(400, { error: 'invalid-videos' });
    }
    id = [...new Set(videos)].join(',');
  } else {
    const value = single ? input?.video : input?.list;
    const pattern = single ? videoId : /^[a-zA-Z0-9_-]{2,128}$/;
    if (typeof value !== 'string' || !pattern.test(value) || (single && page !== '') ||
        typeof page !== 'string' || page.length > 2048) return reply(400, { error: 'invalid-playlist' });
    id = value;
  }
  let uid: string;
  try { uid = await verify(token, app, env); }
  catch { return reply(401, { error: 'credentials' }); }
  if (!env.YOUTUBE_API_KEY) return reply(503, { error: 'not-configured' });
  try {
    if (!await reserve(uid, !single && !batch && !page)) return reply(429, { error: 'daily-limit' });
  } catch { return reply(503, { error: 'quota-unavailable' }); }
  const upstream = new URL('https://youtube.googleapis.com/youtube/v3/' + (comments ? 'commentThreads' : single || batch ? 'videos' : 'playlistItems'));
  upstream.search = new URLSearchParams(comments ? {
    videoId: id, part: 'snippet', order: 'relevance', maxResults: '100', textFormat: 'plainText',
    fields: 'items/snippet/topLevelComment/snippet/textDisplay',
  } : batch ? {
    id, part: 'snippet,status,contentDetails', fields: 'items(id,status/privacyStatus,snippet/description,contentDetails/duration)',
  } : single ? {
    id, part: 'snippet,status',
    fields: 'items(status/privacyStatus,snippet(title,description,channelTitle,tags))',
  } : {
    playlistId: id, part: 'snippet,status', maxResults: '50',
    fields: 'nextPageToken,items(status/privacyStatus,snippet(title,description,videoOwnerChannelTitle,resourceId/videoId))',
  }).toString();
  if (page) upstream.searchParams.set('pageToken', page);
  try {
    const response = await fetch(upstream, {
      // This Workers compatibility date rejects redirect: 'error' before
      // sending the request. Never forward the key to a redirect target.
      headers: { 'X-Goog-Api-Key': env.YOUTUBE_API_KEY }, redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      if (response.status >= 300 && response.status < 400) return reply(502, { error: 'youtube-redirect' });
      if (comments && response.status === 403) {
        const info = await response.json<{ error?: { errors?: { reason: string }[] } }>();
        if (info.error?.errors?.some(e => e.reason === 'commentsDisabled')) return reply(200, { id, chapters: [] });
      }
      const status = [400, 403, 404, 429].includes(response.status) ? response.status : 502;
      return reply(status, { error: 'youtube' });
    }
    const result = await response.json<{ items: Item[]; nextPageToken?: string }>();
    if (!Array.isArray(result.items)) return reply(502, { error: 'youtube-response' });
    if (comments) {
      const texts = result.items.map(item => item.snippet?.topLevelComment?.snippet?.textDisplay ?? '');
      return reply(200, { id, chapters: commentChapters(texts) });
    }
    if (batch) {
      const requested = new Set(id.split(','));
      const items = result.items.flatMap(item =>
        item.id && requested.has(item.id) && item.status?.privacyStatus !== 'private' && item.snippet
          ? [{ id: item.id, chapters: readChapters(item.snippet.description), duration: durationSeconds(item.contentDetails?.duration) }] : []);
      return reply(200, { items });
    }
    const items = result.items.map(({ status, snippet }) => status?.privacyStatus === 'private' || !snippet?.title
      ? null : {
        title: snippet.title, id: single ? id : snippet.resourceId?.videoId,
        channel: single ? snippet.channelTitle : snippet.videoOwnerChannelTitle,
        chapters: readChapters(snippet.description),
        tempo: detectTempo(snippet.title, snippet.description, snippet.tags),
      });
    return reply(200, { items, nextPageToken: result.nextPageToken });
  } catch { return reply(502, { error: 'youtube-request' }); }
}
