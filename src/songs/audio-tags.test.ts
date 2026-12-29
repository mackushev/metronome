// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindSongEditor } from '../ui/song-editor';
import { readMp3 } from './audio-tags';
import { songCover } from './cover';
import { parseSong, type Song, type SongCloud } from './model';

const image = 'data:image/jpeg;base64,/9j/2Q==';
const track = { id: 'audio-' + 'd'.repeat(32), label: 'Original' };
const song: Song = {
  title: 'Saved', artist: 'My artist', bpm: 107, beats: 4, unit: 4, notes: '', primary: 0,
  videos: [{ id: 'example0001', category: 'Lesson', label: '' }],
};
const el = (s: string) => document.querySelector<HTMLInputElement>(s)!;

// ID3v2.4 frames only. The test does not need audio samples.
function taggedFile() {
  const bytes = (text: string) => [...new TextEncoder().encode(text)];
  const size = (n: number) => [0, 0, n >> 7, n & 127];
  const frame = (id: string, value: number[]) => [...bytes(id), ...size(value.length), 0, 0, ...value];
  const text = (id: string, value: string) => frame(id, [3, ...bytes(value)]);
  const pic = (kind: number, data: number[]) => frame('APIC', [0, ...bytes('image/jpeg'), 0, kind, 0, ...data]);
  const tags = [
    ...text('TIT2', 'Тест'), ...text('TPE1', 'Artist'), ...text('TALB', 'Album'), ...text('TBPM', '112'),
    ...pic(4, [255, 216, 255, 1, 0]), ...pic(3, [255, 216, 255, 2, 0, 0]),
  ];
  const header = [...bytes('ID3'), 4, 0, 0, ...size(tags.length)];
  return new File([new Uint8Array([...header, ...tags]), new Uint8Array(512)], 'Take 1.mp3');
}

const save = vi.fn<(song: Song) => void>();
let editor: ReturnType<typeof bindSongEditor>;
const create = vi.fn((_blob: Blob) => 'blob:art');
beforeEach(() => {
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create.mockClear();
    static revokeObjectURL = vi.fn();
  });
  vi.stubGlobal('Image', class {
    naturalWidth = 1000;
    naturalHeight = 1000;
    decode = async () => {};
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(image);
  vi.stubGlobal('caches', { open: async () => ({ put: vi.fn() }) });
  editor = bindSongEditor({ save: save.mockReset(), remove: vi.fn(), cancel: vi.fn() });
  editor.open();
});
afterEach(() => {
  editor.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function addFile() {
  const picker = el('#backing-file');
  Object.defineProperty(picker, 'files', { value: [taggedFile()], configurable: true });
  picker.dispatchEvent(new Event('change'));
  el('#backing-list input[type=checkbox]').click();
}

it('reads Unicode ID3 tags and selects the front picture ahead of the back cover', async () => {
  const result = await readMp3(taggedFile(), new AbortController().signal);
  expect(result).toEqual({ title: 'Тест', artist: 'Artist', album: 'Album', bpm: 112, cover: image });
  expect(create.mock.calls[0][0].size).toBe(6);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:art');
  expect(HTMLCanvasElement.prototype.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.8);
});

it('waits for metadata on immediate save and respects manual fields', async () => {
  addFile();
  el('#song-artist').value = 'Manual';
  el('#song-artist').dispatchEvent(new Event('input', { bubbles: true }));
  el('#song-save').click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const item = save.mock.calls[0][0];
  expect(item).toMatchObject({ title: 'Тест', artist: 'Manual', bpm: 112 });
  await editor.prepareAudio(item, 'owner', {} as SongCloud, vi.fn());
  expect(item.extensions?.audio?.[0]).toMatchObject({ cover: image, album: 'Album', label: 'Take 1' });
  expect(el('#backing-list img').getAttribute('src')).toBe(image);
  expect(songCover(parseSong(item)!)).toBe(image);
});

it('leaves saved data alone and never applies stale tags to the next song', async () => {
  editor.open(song);
  addFile();
  await vi.waitFor(() => expect(el('.backing-info').textContent).toContain('Album'));
  expect(el('#song-title').value).toBe('Saved');
  expect(el('#song-artist').value).toBe('My artist');
  expect(el('#song-bpm').value).toBe('107');
  editor.open();
  addFile();
  editor.open();
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(el('#song-title').value).toBe('');
  expect(el('#backing-list').children).toHaveLength(0);
});

it('can add a cached cover to an existing version on save without changing the song or reading Drive', async () => {
  const blob = taggedFile().slice(0, undefined, 'audio/mpeg');
  const match = vi.fn(async () => ({ blob: async () => blob }));
  vi.stubGlobal('caches', { open: async () => ({ match }) });
  const saved = { ...song, extensions: { audio: [track] } };
  editor.open(saved, false, 'owner');
  el('#song-save').click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(match).toHaveBeenCalledWith(expect.stringContaining('/owner/' + track.id));
  const item = save.mock.calls[0][0];
  await editor.prepareAudio(item, 'owner', {} as SongCloud, vi.fn());
  expect(item.extensions?.audio?.[0]).toEqual({ ...track, album: 'Album', cover: image });
  expect(item.title).toBe(song.title);
  expect(item.bpm).toBe(song.bpm);
  expect(saved.extensions.audio[0]).not.toHaveProperty('cover');
});

it('falls back to the main YouTube image and disallows arbitrary external artwork', () => {
  expect(songCover(song)).toBe('https://i.ytimg.com/vi/example0001/default.jpg');
  const next = { ...song, extensions: { audio: [{ ...track, cover: image }] } };
  expect(songCover(next)).toBe(image);
  for (const cover of ['https://unrelated.example/image', 'data:image/svg+xml,bad', image + 'A'.repeat(15000)]) {
    expect(parseSong({ ...song, extensions: { audio: [{ ...track, cover }] } })).toBeNull();
  }
});
