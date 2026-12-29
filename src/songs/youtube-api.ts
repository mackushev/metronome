type Tokens = { idToken: string; appToken: string };
export type Credentials = () => Promise<Tokens>;
const endpoint = 'https://metronome-playlists.metronome-playlists.workers.dev/v1/';

export function requestMetadata(input: { video: string } | { list: string; pageToken: string },
  { idToken, appToken }: Tokens, signal: AbortSignal) {
  signal.throwIfAborted();
  return fetch(endpoint + ('video' in input ? 'video' : 'playlist'), {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken, 'X-Firebase-AppCheck': appToken },
    body: JSON.stringify(input),
  });
}

export interface Chapter { at: number; name: string }

// Only keep public timestamps in this tab. Reuse playlist and Studio lookups,
// including videos without chapters, without writing anything to the song.
const cache = new Map<string, Chapter[]>();
export function rememberChapters(id: string, data: unknown) {
  if (!Array.isArray(data) || !data.every((item, index) =>
    Number.isSafeInteger(item?.at) && item.at >= 0 && (!index || item.at > data[index - 1].at) &&
    typeof item.name === 'string' && item.name.length <= 80 && item.name.trim())) return;
  if (cache.size >= 500) cache.delete(cache.keys().next().value!);
  cache.set(id, data);
}

export async function loadChapters(id: string, signal: AbortSignal, credentials?: Credentials) {
  const cached = cache.get(id);
  if (cached) return cached;
  if (!credentials) return [];
  const response = await requestMetadata({ video: id }, await credentials(), signal);
  if (!response.ok) throw new Error('YouTube chapters unavailable');
  const item = (await response.json()).items?.[0];
  if (item?.id === id) rememberChapters(id, item.chapters);
  return cache.get(id) ?? [];
}
