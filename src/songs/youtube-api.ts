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
