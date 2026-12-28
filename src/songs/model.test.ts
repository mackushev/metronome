import { describe, expect, it } from 'vitest';
import { grooveUrl, newPracticeId, parseSong, youtubeId, type Song } from './model';

const song: Song = { title: 'Test', artist: '', notes: '', bpm: 99, beats: 7, unit: 8, videos: [], primary: 0 };
const id = 'aB-cD_12345';

describe('song cards', () => {
  it('accepts short Groove Scribe shares on songs and loops and preserves the case of the ID', () => {
    const key = newPracticeId();
    const url = 'https://gscribe.com/share/AbCd0123xYZ9876Test';
    expect(grooveUrl(url)).toBe(url);
    expect(grooveUrl('www.gscribe.com/share/AbCd0123xYZ9876Test/?utm_source=test')).toBe(url);
    const loop = { video: id, a: 1, b: 3, groove: url };
    const card = { ...song, grooves: { [key]: url }, loops: { [key]: loop } };
    expect(parseSong(card)).toEqual(card);
    for (const bad of ['gscribe.com/share/', 'gscribe.com/other/test', 'gscribe.com/share/a/b',
      'gscribe.com.evil.example/share/test', 'https://user@gscribe.com/share/test', 'gscribe.com/share/a%2Fb']) {
      expect(grooveUrl(bad)).toBeNull();
    }
  });

  it('preserves the encoded query of direct Groove Scribe links', () => {
    const query = '?Title=Practice+one&TimeSig=4%2F4&Tempo=90';
    const groove = 'https://www.mikeslessons.com/groove/' + query;
    expect(grooveUrl('mikeslessons.com/groove' + query)).toBe(groove);
    const key = newPracticeId();
    const loop = { video: id, a: 1.1, b: 1.3, name: 'Chorus', groove };
    expect(parseSong({ ...song, grooves: { [key]: groove }, loops: { [key]: loop } })).toBeTruthy();
    for (const bad of ['javascript:alert(1)', 'https://mikeslessons.com.evil.example/groove/',
      'https://user@mikeslessons.com/groove/', 'https://mikeslessons.com/other', 'ftp://mikeslessons.com/groove/']) {
      expect(grooveUrl(bad)).toBeNull();
      expect(parseSong({ ...song, grooves: { [key]: bad } })).toBeNull();
      expect(parseSong({ ...song, loops: { [key]: { ...loop, groove: bad } } })).toBeNull();
    }
    for (const patch of [{ a: -1 }, { b: 1.2 }, { b: Infinity }, { video: 'invalid' },
      { name: 7 }, { name: 'x'.repeat(81) }]) {
      expect(parseSong({ ...song, loops: { [key]: { ...loop, ...patch } } })).toBeNull();
    }
    expect(parseSong({ ...song, loops: { 'key.with.dots': loop } })).toBeNull();
  });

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
});
