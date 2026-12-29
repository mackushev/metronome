import { describe, expect, it, vi, afterEach } from 'vitest';
import { initialMix, beatAt, beatTime, barBeat, snapTime, validMix } from './backing';
import { parseSong, newPracticeId, type SongCloud } from './model';
import { uploadAudio, downloadAudio } from './drive';

const track = { id: 'audio-' + 'a'.repeat(32), driveId: 'drive-file-demo1', label: 'Song' };
const mix = { ...initialMix({ bpm: 112.25, beats: 4, unit: 4 }), anchor: 29.8 };
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe('backing track beat grid', () => {
  it('counts beats backwards from an arbitrary downbeat and snaps without rounding fractional BPM', () => {
    expect(beatAt(mix, mix.anchor)).toBe(0);
    expect(barBeat(mix, -1)).toBe(3);
    expect(barBeat(mix, -4)).toBe(0);
    expect(beatAt(mix, beatTime(mix, -16))).toBeCloseTo(-16);
    expect(snapTime({ ...mix, snap: 'bar' }, beatTime(mix, -5), 45)).toBeCloseTo(beatTime(mix, -4));
    expect(snapTime({ ...mix, snap: 'beat' }, beatTime(mix, 7) + 0.1, 45)).toBeCloseTo(beatTime(mix, 7));
    expect(snapTime({ ...mix, snap: 'bar' }, 45, 45)).toBeLessThanOrEqual(45);
    expect(snapTime({ ...mix, snap: 'beat', speed: 50 }, mix.anchor + 0.04, 45)).toBe(mix.anchor);
    expect(snapTime(mix, 4.12, 45)).toBe(4.1);
  });

  it('validates remote settings, audio references and audio loops independently of YouTube', () => {
    const song = { title: 'Backing', artist: '', notes: '', bpm: 111, beats: 4, unit: 4, videos: [], primary: 0,
      loops: { [newPracticeId()]: { video: track.id, a: 1, b: 2 } } };
    const data = { audio: [track], mainAudio: track.id, mixes: { [track.id]: mix } };
    expect(parseSong({ ...song, extensions: data })).toBeTruthy();
    for (const bad of [{ speed: 25 }, { anchor: NaN }, { audio: 101 }, { snap: 'near' }, { beats: 0 }]) {
      expect(validMix({ ...mix, ...bad } as typeof mix)).toBe(false);
    }
    for (const patch of [{ audio: [track, track] }, { mainAudio: 'missing' },
      { audio: [{ ...track, driveId: '../escape' }] }, { mixes: { 'field.name': mix } }]) {
      expect(parseSong({ ...song, extensions: { ...data, ...patch } })).toBeNull();
    }
  });
});

describe('private Drive audio', () => {
  const blob = new Blob([new Uint8Array(32)], { type: 'audio/mpeg' });
  const cloud = { driveToken: vi.fn(async () => 'test-only'), forgetDrive: vi.fn() } as unknown as SongCloud;
  it('uploads bytes to the verified Drive URL and downloads only on user authorization', async () => {
    const location = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=test';
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { headers: { Location: location } }))
      .mockResolvedValueOnce(Response.json({ id: track.driveId })).mockResolvedValueOnce(new Response(blob));
    vi.stubGlobal('fetch', request);
    expect(await uploadAudio(blob, 'Song.mp3', 'test-only', cloud, signal)).toBe(track.driveId);
    expect(request.mock.calls[0][0].searchParams.get('uploadType')).toBe('resumable');
    expect(request.mock.calls[1][0].href).toBe(location);
    expect(request.mock.calls[1][1]).toMatchObject({ method: 'PUT', redirect: 'error', body: blob });
    expect((await downloadAudio('account', track, cloud, signal)).size).toBe(blob.size);
    expect(request.mock.calls[2][0].href).toBe('https://www.googleapis.com/drive/v3/files/' + track.driveId + '?alt=media');
    expect(cloud.driveToken).toHaveBeenCalledWith('account');
  });

  it('rejects unexpected upload destinations before transferring bytes, and forgets stale grants', async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { headers: { Location: 'https://example.org/' } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', request);
    await expect(uploadAudio(blob, 'Song.mp3', 'test-only', cloud, signal)).rejects.toThrow('Invalid Drive');
    expect(request).toHaveBeenCalledOnce();
    await expect(downloadAudio('account', track, cloud, signal)).rejects.toThrow('Drive access denied');
    expect(cloud.forgetDrive).toHaveBeenCalledOnce();
  });
});
