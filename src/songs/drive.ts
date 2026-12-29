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

const authHints: Record<string, string> = {
  'auth/popup-blocked': 'Allow pop-ups for this site and reconnect to Drive.',
  'auth/popup-closed-by-user': 'The Google window closed before Drive connected. Retry and choose your signed-in account.',
  'auth/cancelled-popup-request': 'A second sign-in interrupted the first. Retry connecting to Drive.',
  'auth/user-mismatch': 'Choose the same Google account you used to sign in to Metronome.',
  'auth/unauthorized-domain': 'This site is not authorized in Firebase Authentication.',
  'auth/web-storage-unsupported': 'Allow browser storage for this site to connect Drive.',
  'auth/network-request-failed': 'Could not reach Google. Check your connection and retry.',
  'auth/missing-access-token': 'Google did not return Drive access. Reconnect and allow file access.',
  'auth/invalid-credential': 'Google could not verify your account. Sign in again in Settings.',
};

export async function authorizeDrive(cloud: SongCloud, uid: string) {
  if (!cloud.driveToken) throw new AudioError('Google Drive is unavailable. Sign in again in Settings.');
  try {
    return await cloud.driveToken(uid);
  } catch (reason) {
    // Surface only a short error code, never the OAuth response, URL or credentials.
    const code = (reason as { code?: unknown })?.code;
    if (typeof code === 'string' && /^auth\/[a-z0-9-]{1,60}$/.test(code)) {
      throw new AudioError((authHints[code] ?? 'Google Drive could not connect. Retry sign-in.') + ' (' + code + ')');
    }
    throw new AudioError('Google Drive could not connect. Retry sign-in.');
  }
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
    if (response.status === 401) throw new AudioError('Drive access denied (401). Reconnect to Google Drive.');
    const body = await response.json().catch(() => null);
    const reason = body?.error?.errors?.[0]?.reason;
    const detail = body?.error?.details?.[0]?.reason;
    if (reason === 'accessNotConfigured' || detail === 'SERVICE_DISABLED') {
      throw new AudioError('Google Drive API is disabled for this project (403). Enable it in Google Cloud.');
    }
    if (reason === 'storageQuotaExceeded') throw new AudioError('Google Drive storage is full (403).');
    if (reason === 'insufficientPermissions' || detail === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') {
      throw new AudioError('Google Drive file access was not granted (403). Reconnect and allow file access.');
    }
    throw new AudioError('Drive access denied (403). Check file permissions and reconnect.');
  }
  if (response.status === 404) throw new AudioError('File missing or inaccessible in Google Drive.');
  throw new AudioError('Google Drive request failed (' + response.status + '). Retry or use this device only.');
}

async function metronomeFolder(token: string, cloud: SongCloud, signal: AbortSignal): Promise<string> {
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
export async function prepareDriveUpload(cloud: SongCloud, uid: string, signal: AbortSignal) {
  const token = await authorizeDrive(cloud, uid);
  signal.throwIfAborted();
  let folder: Promise<string> | undefined;
  return async (file: Blob, name: string) => {
    folder ??= metronomeFolder(token, cloud, signal);
    return uploadFile(file, name, await folder, token, cloud, signal);
  };
}

async function uploadFile(file: Blob, name: string, folder: string, token: string, cloud: SongCloud, signal: AbortSignal) {
  const type = /\.pdf$/i.test(name) ? 'application/pdf' : /\.mp3$/i.test(name) ? 'audio/mpeg' : 'audio/wav';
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

function pdfKey(uid: string, id: string) {
  if (!driveId.test(id)) throw new AudioError('Invalid PDF reference.');
  return new URL('/__metronome_pdf__/' + encodeURIComponent(uid) + '/' + id, location.origin).href;
}

export async function cachePdf(uid: string, id: string, blob: Blob) {
  try {
    const cache = await caches.open('metronome-pdf-v1');
    await cache.put(pdfKey(uid, id), new Response(blob));
  } catch { /* Drive remains available when the browser cache is full. */ }
}

export async function cachedPdf(uid: string, id: string) {
  try {
    const cache = await caches.open('metronome-pdf-v1');
    const blob = await (await cache.match(pdfKey(uid, id)))?.blob();
    if (blob?.size) return blob;
  } catch { /* Private browsing may disable Cache Storage. */ }
}

export async function downloadPdf(uid: string, id: string, cloud: SongCloud, signal: AbortSignal) {
  if (!driveId.test(id)) throw new AudioError('Invalid PDF reference.');
  const token = await authorizeDrive(cloud, uid);
  signal.throwIfAborted();
  const response = await driveRequest(new URL('/drive/v3/files/' + id + '?alt=media', host),
    token, cloud, { signal });
  const blob = await response.blob();
  if (!blob.size || !/^application\/(pdf|octet-stream)\b/i.test(blob.type)) {
    throw new AudioError('This Drive file is not a PDF.');
  }
  signal.throwIfAborted();
  await cachePdf(uid, id, blob);
  return blob;
}
