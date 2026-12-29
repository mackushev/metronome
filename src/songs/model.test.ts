import { describe, expect, it } from 'vitest';
import { grooveUrl, newPracticeId, practiceUrl, parseSong, youtubeId, type Song } from './model';

const song: Song = { title: 'Test', artist: '', notes: '', bpm: 99, beats: 7, unit: 8, videos: [], primary: 0 };
const id = 'aB-cD_12345';

describe('song cards', () => {
  it('accepts web resources on songs and loops without losing URL parameters or fragments', () => {
    const key = newPracticeId();
    const tab = 'https://www.songsterr.com/a/wsa/nirvana-smells-like-teen-spirit-drum-tab-s269';
    const lesson = 'https://example.org/part?src=https%3A%2F%2Fexample.com&n=2#chorus';
    expect(practiceUrl(tab)).toBe(tab);
    expect(practiceUrl(' www.songsterr.com/a/wsa/nirvana-smells-like-teen-spirit-drum-tab-s269 ')).toBe(tab);
    expect(practiceUrl('http://example.org:8080/a#B')).toBe('http://example.org:8080/a#B');
    expect(practiceUrl(lesson)).toBe(lesson);
    expect(practiceUrl('www.gscribe.com/share/Test12/?utm_source=test')).toBe('https://gscribe.com/share/Test12');
    const card = { ...song, extensions: { links: { [key]: tab } },
      loops: { [key]: { video: id, a: 2, b: 5, link: lesson } } };
    expect(parseSong(card)).toEqual(card);
    expect(parseSong({ ...song, extensions: { links: { 'key.with.dots': tab } } })).toBeNull();
    for (const bad of ['', '/relative', 'not a link', 'mailto:a@b.com', 'javascript:alert(1)',
      'data:text/html,test', 'blob:https://example.org/a', 'ftp://example.org', 'https://user:pw@example.org',
      'https://', 'https://example.org/\nother', 'https://example.org/' + 'a'.repeat(32768)]) {
      expect(practiceUrl(bad)).toBeNull();
      expect(parseSong({ ...song, extensions: { links: { [key]: bad } } })).toBeNull();
      expect(parseSong({ ...song, loops: { [key]: { video: id, a: 2, b: 5, link: bad } } })).toBeNull();
    }
  });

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
