import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../state';
import { parseSong, songClick, youtubeId, type Song } from './model';

const song: Song = { title: 'Test', artist: '', notes: '', bpm: 99, beats: 7, unit: 8, videos: [], primary: 0 };
const id = 'aB-cD_12345';

describe('song cards', () => {
  it('accepts video permalinks and discards tracking parameters', () => {
    for (const link of [
      `https://www.youtube.com/watch?list=X&v=${id}&index=2`,
      `https://m.youtube.com/watch?v=${id}`, `https://music.youtube.com/watch?v=${id}`,
      `youtu.be/${id}?si=xyz`, `youtube.com/shorts/${id}`, `youtube.com/live/${id}`,
      `https://www.youtube-nocookie.com/embed/${id}`,
    ]) expect(youtubeId(link)).toBe(id);
    for (const link of [
      'https://youtube.com/watch?v=x', 'javascript:alert(1)', `https://youtube.com.evil.example/watch?v=${id}`,
      `https://youtube.com@evil.example/watch?v=${id}`, `https://youtu.be/${id}/extra`,
    ]) expect(youtubeId(link)).toBeNull();
  });

  it('validates remote cards including videos and the primary selection', () => {
    expect(parseSong(song)).toEqual(song);
    const video = { category: 'Cover', label: '', id };
    const videos = [video, video];
    expect(parseSong({ ...song, videos, primary: 1 })).toBeTruthy();
    for (const patch of [
      { title: ' ' }, { bpm: 19 }, { bpm: 301 }, { beats: 0 }, { unit: 3 }, { primary: 1 },
      { videos, primary: 2 }, { videos: [null] }, { videos: [{ ...video, id: '<script>' }] },
      { videos: [{ ...video, category: 'invalid' }] },
    ]) expect(parseSong({ ...song, ...patch })).toBeNull();
  });

  it('isolates the song click from trainer, gaps, count, mutes and subdivisions', () => {
    const base = defaultSettings();
    base.trainer.enabled = base.gapClick.enabled = base.voiceCount = true;
    base.mutedSubs = ['0-0'];
    base.subdivision = 3;
    const click = songClick(base, song);
    expect(click).toMatchObject({
      beats: 7, bpm: 99, subdivision: 1, mutedSubs: [], voiceCount: false,
      trainer: { enabled: false }, gapClick: { enabled: false },
      beatStates: ['accent', 'normal', 'normal', 'normal', 'normal', 'normal', 'normal'],
    });
    expect(base.trainer.enabled && base.gapClick.enabled).toBe(true);
    expect(base.beats).toBe(4);
  });
});
