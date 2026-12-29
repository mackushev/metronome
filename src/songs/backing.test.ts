import { describe, expect, it, vi, afterEach } from 'vitest';
import { initialMix, beatAt, beatTime, barBeat, validMix } from './backing';
import { parseSong, newPracticeId, type SongCloud } from './model';
import { authorizeDrive, prepareDriveUpload, downloadAudio, downloadPdf } from './drive';

const track = { id: 'audio-' + 'a'.repeat(32), driveId: 'drive-file-demo1', label: 'Song' };
const mix = { ...initialMix({ bpm: 112.25, beats: 4, unit: 4 }), anchor: 29.8 };
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe('backing track beat grid', () => {
  it('counts beats backwards from an arbitrary downbeat without rounding fractional BPM', () => {
    expect(beatAt(mix, mix.anchor)).toBe(0);
    expect(barBeat(mix, -1)).toBe(3);
    expect(barBeat(mix, -4)).toBe(0);
    expect(beatAt(mix, beatTime(mix, -16))).toBeCloseTo(-16);
  });

  it('takes tempo and meter from the song even with an older backing mix', () => {
    const saved = { ...mix, enabled: true, speed: 80, click: 23, flash: true };
    const song = { bpm: 90, beats: 7, unit: 8 };
    expect(initialMix(song, saved)).toEqual({ ...saved, ...song });
  });

  it('validates remote settings, audio references and audio loops independently of YouTube', () => {
    const song = { title: 'Backing', artist: '', notes: '', bpm: 111, beats: 4, unit: 4, videos: [], primary: 0,
      loops: { [newPracticeId()]: { video: track.id, a: 1, b: 2 } } };
    const beat = { anchor: 3.04, click: 50, enabled: false, flash: true };
    const data = { audio: [track], mainAudio: track.id, mixes: { [track.id]: mix }, videoBeats: { example0001: beat } };
    expect(parseSong({ ...song, extensions: data })).toBeTruthy();
    for (const bad of [{ speed: 25 }, { anchor: NaN }, { audio: 101 }, { beats: 0 }]) {
      expect(validMix({ ...mix, ...bad } as typeof mix)).toBe(false);
    }
    for (const patch of [{ videoBeats: { 'field.name': beat } },
      { videoBeats: { example0001: { ...beat, anchor: -1 } } },
      { videoBeats: { example0001: { ...beat, click: 130 } } },
      { videoBeats: { example0001: { ...beat, enabled: 1 } } },
      { audio: [track, track] }, { mainAudio: 'missing' },
      { audio: [{ ...track, driveId: '../escape' }] }, { mixes: { 'field.name': mix } }]) {
      expect(parseSong({ ...song, extensions: { ...data, ...patch } })).toBeNull();
    }
  });
});

describe('private Drive audio', () => {
  const blob = new Blob([new Uint8Array(32)], { type: 'audio/mpeg' });
  const cloud = { driveToken: vi.fn(async () => 'test-only'), forgetDrive: vi.fn() } as unknown as SongCloud;
  const folderId = 'private-folder-id';
  const location = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test';
  const session = () => new Response(null, { headers: { Location: location } });
  const privateFolder = () => Response.json({ files: [{ id: folderId, shared: false }] });

  it('keeps PDFs in the same private folder as audio and downloads the PDF by ID', async () => {
    const pdf = new Blob(['sample'], { type: 'application/pdf' });
    const request = vi.fn().mockResolvedValueOnce(privateFolder()).mockResolvedValueOnce(session())
      .mockResolvedValueOnce(Response.json({ id: 'pdf-file-001' })).mockResolvedValueOnce(new Response(pdf));
    vi.stubGlobal('fetch', request);
    const upload = await prepareDriveUpload(cloud, 'account', signal);
    const id = await upload(pdf, 'Etudes.PDF');
    expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({ mimeType: 'application/pdf', parents: [folderId] });
    expect(request.mock.calls[2][1].headers.get('Content-Type')).toBe('application/pdf');
    expect(await (await downloadPdf('account', id, cloud, signal)).text()).toBe('sample');
    expect(request.mock.calls[3][0].pathname).toBe('/drive/v3/files/pdf-file-001');
  });

  it('creates one private folder for a batch and never uploads to the root', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ files: [{ id: 'shared-folder-id', shared: true }] }))
      .mockResolvedValueOnce(Response.json({ id: folderId }))
      .mockResolvedValueOnce(session()).mockResolvedValueOnce(Response.json({ id: track.driveId }))
      .mockResolvedValueOnce(session()).mockResolvedValueOnce(Response.json({ id: 'second-file-id' }));
    vi.stubGlobal('fetch', request);
    const upload = await prepareDriveUpload(cloud, 'account', signal);
    expect(await upload(blob, 'Song.mp3')).toBe(track.driveId);
    expect(await upload(blob, 'Second.wav')).toBe('second-file-id');
    expect(request).toHaveBeenCalledTimes(6);
    const query = request.mock.calls[0][0].searchParams.get('q');
    expect(query).toContain('trashed = false');
    expect(query).toContain("'me' in owners");
    expect(query).toContain("appProperties has { key='purpose' and value='metronome-audio' }");
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
      name: 'Metronome', mimeType: 'application/vnd.google-apps.folder', appProperties: { purpose: 'metronome-audio' },
    });
    for (const index of [2, 4]) {
      expect(request.mock.calls[index][0].searchParams.get('uploadType')).toBe('resumable');
      expect(JSON.parse(request.mock.calls[index][1].body).parents).toEqual([folderId]);
      expect(request.mock.calls[index + 1][0].href).toBe(location);
      expect(request.mock.calls[index + 1][1]).toMatchObject({ method: 'PUT', redirect: 'error', body: blob });
    }
  });

  it('reuses a private folder across saves and downloads existing files directly by ID', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'next' }))
      .mockResolvedValueOnce(privateFolder())
      .mockResolvedValueOnce(session()).mockResolvedValueOnce(Response.json({ id: track.driveId }))
      .mockResolvedValueOnce(new Response(blob));
    vi.stubGlobal('fetch', request);
    const upload = await prepareDriveUpload(cloud, 'account', signal);
    expect(await upload(blob, 'Song.mp3')).toBe(track.driveId);
    expect(request.mock.calls[1][0].searchParams.get('pageToken')).toBe('next');
    expect(JSON.parse(request.mock.calls[2][1].body).parents).toEqual([folderId]);
    expect((await downloadAudio('account', track, cloud, signal)).size).toBe(blob.size);
    expect(request.mock.calls[4][0].href).toBe('https://www.googleapis.com/drive/v3/files/' + track.driveId + '?alt=media');
    expect(cloud.driveToken).toHaveBeenCalledWith('account');
  });

  it('stops without transferring bytes if folder creation fails', async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ files: [] }))
      .mockResolvedValueOnce(Response.json({ id: '../invalid' }));
    vi.stubGlobal('fetch', request);
    const upload = await prepareDriveUpload(cloud, 'account', signal);
    await expect(upload(blob, 'Song.mp3')).rejects.toThrow('Missing Drive folder ID');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('rejects unexpected upload destinations before transferring bytes, and forgets stale grants', async () => {
    const request = vi.fn().mockResolvedValueOnce(privateFolder())
      .mockResolvedValueOnce(new Response(null, { headers: { Location: 'https://example.org/' } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', request);
    const upload = await prepareDriveUpload(cloud, 'account', signal);
    await expect(upload(blob, 'Song.mp3')).rejects.toThrow('Invalid Drive');
    expect(request).toHaveBeenCalledTimes(2);
    await expect(downloadAudio('account', track, cloud, signal)).rejects.toThrow('Drive access denied');
    expect(cloud.forgetDrive).toHaveBeenCalledOnce();
  });
});

it('reports the Drive auth failure without forwarding OAuth details', async () => {
  const cloud = { driveToken: vi.fn() } as unknown as SongCloud;
  for (const code of ['auth/user-mismatch', 'auth/popup-closed-by-user', 'auth/popup-blocked', 'auth/network-request-failed']) {
    vi.mocked(cloud.driveToken!).mockRejectedValueOnce({ code, message: 'private credentials' });
    const error = await authorizeDrive(cloud, 'account').catch(e => e);
    expect(error.message).toContain(code);
    expect(error.message).not.toContain('private credentials');
  }
  vi.mocked(cloud.driveToken!).mockRejectedValueOnce({ code: 'auth/secret?token=private' });
  await expect(authorizeDrive(cloud, 'account')).rejects.toThrow('Google Drive could not connect. Retry sign-in.');
});

it('distinguishes a disabled Drive API from Google sign-in failure', async () => {
  const cloud = { driveToken: vi.fn(async () => 'test-only'), forgetDrive: vi.fn() } as unknown as SongCloud;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({
    error: { errors: [{ reason: 'accessNotConfigured' }] },
  }, { status: 403 })));
  await expect(downloadPdf('account', 'pdf-example-123', cloud, signal)).rejects.toThrow('Drive API is disabled');
});
