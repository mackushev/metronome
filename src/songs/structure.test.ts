// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { parseMarks, ranges, suggestedBounds, suggestions, type Arrangement } from './structure';
import { parseSong, type Song } from './model';
import { bindTransport } from './transport';

const id = 'example0001';
const other = 'example0002';
const lesson = 'example0003';
const audio = 'audio-' + 'b'.repeat(32);
const marks = [{ at: 0, name: 'Intro' }, { at: 12, name: 'Verse' }];
const song: Song = {
  title: 'Practice', artist: '', bpm: 120, beats: 4, unit: 4, notes: '', primary: 0,
  videos: [{ id, category: 'Original', label: '' }, { id: other, category: 'Drumless', label: '' },
    { id: lesson, category: 'Lesson', label: '' }], extensions: { audio: [{ id: audio, label: 'Backing' }] },
};

it('accepts noisy descriptions, reversed labels, hour marks, fractions and separate start / end pairs', () => {
  const text = 'Tracklist\n[00:04] Intro\n1) With click 1:33,5\n#2 - 3:17 - 3:31\n5:03\nEnding\n1:02:03.234 Final';
  expect(ranges(parseMarks(text, 3800), 3800).map(({ a, b, name }) => [a,b,name])).toEqual([
    [4,93.5,'Intro'], [93.5,197,'With click'], [197,211,'#2'], [303,3723.234,'Ending'], [3723.234,3800,'Final'],
  ]);
  expect(parseMarks('00:00:04,100 --> 00:00:08,300\nVerse', 10)[0]).toEqual({ at: 4.1, end: 8.3, name: 'Verse' });
  expect(parseMarks('0:04 - 0:10\n0:12–0:25', 31)[1]).toEqual({ at: 12, end: 25, name: 'Part 2' });
});

it.each(['0:32 Intro\n0:15 Oops', '0:30–0:10 Back', '0:30-1:11 Outro', '0:80 Oops', '0:05 A\n0:05 B'])(
  'rejects invalid pasted boundaries %s', text => expect(() => parseMarks(text, 65)).toThrow());

it('ranks by proximity, excludes lessons in both directions and keeps local sources first', () => {
  const read = (key: string) => ({ duration: key === id ? 262 : 260, chapters: key === audio ? [] : marks });
  expect(suggestions(song, audio, 260, read).map(c => c.label)).toEqual([
    expect.stringContaining('Drumless'), expect.stringContaining('Original'),
  ]);
  expect(suggestions(song, lesson, 260, read).map(c => c.badge)).toEqual(['YouTube']);
  expect(suggestions(song, audio, 770, read)).toHaveLength(0);
  expect(suggestions(song, id, 260, key => ({ ...read(key), comments: key === id ? marks : [] })).map(c => c.badge))
    .toEqual(['YouTube', 'Comment', 'Version']);
});

it('does not move the donor and validates stored settings', () => {
  const donor = { ...song, extensions: { arrangements: { [id]: { duration: 260, offset: 2, marks } } } };
  expect(parseSong(donor)).toBeTruthy();
  expect(suggestions(donor, other, 262, () => ({}))[0].marks.map(m => m.at)).toEqual([2,14]);
  expect(marks[0].at).toBe(0);
  for (const bad of [{ start: 15, end: 9 }, { offset: Infinity }, { marks: [...marks].reverse() }]) {
    expect(parseSong({ ...song, extensions: { arrangements: { [id]: bad } } })).toBeNull();
  }
});

const el = (name: string) => document.getElementById(name) as HTMLButtonElement;
const click = (name: string) => el(name).click();
function mount() {
  vi.useFakeTimers();
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  const saved = new Map<string, Arrangement>();
  const save = vi.fn(async (key: string, value: Arrangement | null) => {
    if (value) saved.set(key, value);
    return true;
  });
  const transport = bindTransport({
    read: () => ({}), save: vi.fn(), edit: vi.fn(), open: vi.fn(), saveMany: async () => true,
    structure: { read: key => saved.get(key), save, prepare: async () => {},
      choices: () => [{ label: 'Original', marks, badge: 'Version' }] },
  }, vi.fn());
  let now = 0;
  const player = { playVideo: vi.fn(), pauseVideo: vi.fn(), getDuration: () => 180, getCurrentTime: () => now,
    seekTo: vi.fn((value: number) => { now = value; }) };
  transport.attach(player, id);
  return { player, transport, saved, save, at: (t: number) => { now = t; } };
}
afterEach(() => vi.useRealTimers());

it('previews shifts, aligns a known section and saves only the current recording', async () => {
  const { transport, saved, at } = mount();
  document.querySelector<HTMLButtonElement>('[data-offset="1"]')!.click();
  expect(el('loop-list').textContent).toContain('0:13.0');
  click('structure-undo');
  expect(el('loop-list').textContent).toContain('0:12.0');
  el('structure-part').value = '1';
  at(16.2);
  click('structure-here');
  click('structure-save');
  await Promise.resolve();
  expect(saved.get(id)).toMatchObject({ marks, offset: 4.2, duration: 180 });
  expect(saved.size).toBe(1);
  transport.attach();
  expect(el('loop-list').hidden).toBe(true);
});

it('limits full playback, leaves a manual loop usable, and allows bypassing the trim', () => {
  const { player, transport, at } = mount();
  at(10); click('structure-start');
  at(50); click('structure-end');
  at(0); transport.toggle();
  expect(player.seekTo).toHaveBeenLastCalledWith(10, true);
  transport.state(1);
  at(50); vi.advanceTimersByTime(60);
  expect(player.pauseVideo).toHaveBeenCalledOnce();
  expect(player.seekTo).toHaveBeenLastCalledWith(10, true);
  transport.state(2);
  at(60); click('loop-mark');
  at(65); click('loop-mark');
  transport.state(1);
  at(66); vi.advanceTimersByTime(60);
  expect(player.seekTo).toHaveBeenLastCalledWith(60, true);
  click('loop-full'); click('structure-skip');
  at(80); vi.advanceTimersByTime(60);
  expect(player.pauseVideo).toHaveBeenCalledOnce();
});

it('allows pasting a replacement structure without changing personal loops', async () => {
  const { saved } = mount();
  (el('chapter-paste') as unknown as HTMLDetailsElement).open = true;
  const lines = document.querySelector<HTMLTextAreaElement>('#chapter-lines')!;
  lines.value = '1:32–1:48 Demo\n2:00 Ending';
  lines.dispatchEvent(new Event('input'));
  click('chapter-use');
  expect(el('loop-list').textContent).toContain('1:48.0');
  expect(saved.size).toBe(0);
  click('structure-save');
  await Promise.resolve();
  expect(saved.get(id)?.marks?.[0]).toEqual({ at: 92, end: 108, name: 'Demo' });
});

it('only suggests trimming explicit non-musical edges and respects chapter shifts', () => {
  expect(suggestedBounds([{ at: 0, name: 'Intro' }, { at: 50, name: 'Outro' }], 60)).toBeUndefined();
  expect(suggestedBounds([{ at: 0, name: 'Spoken intro' }, { at: 7, name: 'Intro' },
    { at: 50, name: 'Closing remarks' }], 60, 2)).toEqual({ start: 9, end: 52 });
});
