import { backingId, driveId, type Backing } from './backing';
import type { SongCloud } from './model';

const host = 'https://www.googleapis.com';
const uploadPath = '/upload/drive/v3/files';
const folderType = 'application/vnd.google-apps.folder';
const folderTag = 'metronome-audio';
const cacheName = 'metronome-audio-v1';

export class AudioError extends Error {}

function key(uid: string, track: Backing) {
  if (!backingId.test(track.id)) throw new AudioError('Invalid audio reference.');
  return new URL('/__metronome_audio__/' + encodeURIComponent(uid) + '/' + track.id, location.origin).href;
}

export async function cachedAudio(uid: string, track: Backing): Promise<Blob | undefined> {
  try {
    const cache = await caches.open(cacheName);
    const blob = await (await cache.match(key(uid, track)))?.blob();
    if (blob?.size) return blob;
  } catch { /* A Drive copy can still be streamed in private browsing. */ }
}

export async function cacheAudio(uid: string, track: Backing, blob: Blob) {
  try {
    const cache = await caches.open(cacheName);
    await cache.put(key(uid, track), new Response(blob));
    return true;
  } catch { return false; }
}

export async function authorizeDrive(cloud: SongCloud, uid: string) {
  try {
    if (cloud.driveToken) return await cloud.driveToken(uid);
  } catch { /* Firebase errors can contain credential details. */ }
  throw new AudioError('Connect Google Drive with the same Google account. Allow the popup and try again.');
}

async function driveRequest(url: URL, token: string, cloud: SongCloud, options: RequestInit) {
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + token);
  const response = await fetch(url, {
    ...options, headers, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  }).catch(() => { throw new AudioError('Google Drive unavailable. Check your connection and retry.'); });
  if (response.ok) return response;
  if (response.status === 401 || response.status === 403) {
    cloud.forgetDrive?.();
    throw new AudioError('Drive access denied. Check Drive API and file permissions, then reconnect.');
  }
  if (response.status === 404) throw new AudioError('Audio file missing or inaccessible in Google Drive.');
  throw new AudioError('Google Drive request failed (' + response.status + '). Retry or use this device only.');
}

async function audioFolder(token: string, cloud: SongCloud, signal: AbortSignal): Promise<string> {
  // Match our private marker across devices and renames, never a folder by name alone.
  const search = new URL('/drive/v3/files', host);
  search.searchParams.set('q', `trashed = false and 'me' in owners and mimeType = '${folderType}'` +
    ` and appProperties has { key='purpose' and value='${folderTag}' }`);
  search.searchParams.set('fields', 'nextPageToken,files(id,shared)');
  search.searchParams.set('spaces', 'drive');
  search.searchParams.set('orderBy', 'createdTime');
  while (true) {
    const page = await (await driveRequest(search, token, cloud, { signal })).json();
    if (!Array.isArray(page?.files)) throw new AudioError('Could not locate the Metronome folder.');
    for (const folder of page.files) {
      if (folder?.shared === false && typeof folder.id === 'string' && driveId.test(folder.id)) return folder.id;
    }
    if (!page.nextPageToken) break;
    search.searchParams.set('pageToken', page.nextPageToken);
  }
  const response = await driveRequest(new URL('/drive/v3/files?fields=id', host), token, cloud, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Metronome', mimeType: folderType, appProperties: { purpose: folderTag } }),
  });
  const folder = await response.json();
  if (typeof folder?.id !== 'string' || !driveId.test(folder.id)) throw new AudioError('Missing Drive folder ID.');
  return folder.id;
}

// Scope the folder lookup to one save, including songs with several new tracks.
export async function prepareAudioUpload(cloud: SongCloud, uid: string, signal: AbortSignal) {
  const token = await authorizeDrive(cloud, uid);
  signal.throwIfAborted();
  let folder: Promise<string> | undefined;
  return async (file: Blob, name: string) => {
    folder ??= audioFolder(token, cloud, signal);
    return uploadAudio(file, name, await folder, token, cloud, signal);
  };
}

async function uploadAudio(file: Blob, name: string, folder: string, token: string, cloud: SongCloud, signal: AbortSignal) {
  const type = /\.mp3$/i.test(name) ? 'audio/mpeg' : 'audio/wav';
  const start = await driveRequest(new URL(uploadPath + '?uploadType=resumable&fields=id', host), token, cloud, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': type,
      'X-Upload-Content-Length': String(file.size) },
    body: JSON.stringify({ name: 'Metronome — ' + name, mimeType: type, parents: [folder] }),
  });
  const session = new URL(start.headers.get('Location') || 'about:blank');
  if (session.origin !== host || session.pathname !== uploadPath || session.username || session.password) {
    throw new AudioError('Invalid Drive upload session. Retry the upload.');
  }
  const done = await driveRequest(session, token, cloud, {
    method: 'PUT', signal, body: file, headers: { 'Content-Type': type },
  });
  const result = await done.json();
  if (typeof result?.id !== 'string' || !driveId.test(result.id)) throw new AudioError('Missing Drive file ID.');
  return result.id as string;
}

export async function downloadAudio(uid: string, track: Backing, cloud: SongCloud, signal: AbortSignal) {
  if (!track.driveId || !driveId.test(track.driveId)) throw new AudioError('Open this track on the original device.');
  const token = await authorizeDrive(cloud, uid);
  signal.throwIfAborted();
  const response = await driveRequest(new URL('/drive/v3/files/' + track.driveId + '?alt=media', host),
    token, cloud, { signal });
  const blob = await response.blob();
  if (!blob.size || !/^(audio\/|application\/octet-stream)/i.test(blob.type)) {
    throw new AudioError('This Drive file is not an audio file.');
  }
  signal.throwIfAborted();
  await cacheAudio(uid, track, blob);
  return blob;
}
