import { songId, type Song, type SongCloud } from '../songs/model';
import type { Backing } from '../songs/backing';
import { readMp3, type AudioTags } from '../songs/audio-tags';
import { coverImage } from '../songs/cover';
import { AudioError, cacheAudio, cachedAudio, prepareDriveUpload } from '../songs/drive';

interface Draft {
  track: Backing;
  row: HTMLElement;
  label: HTMLInputElement;
  main: HTMLInputElement;
  drive: HTMLInputElement;
  file?: File;
  tags?: AudioTags;
  reading?: boolean;
}

export function bindBackingEditor(dirty: () => void, suggest: () => void) {
  const list = document.getElementById('backing-list')!;
  const drop = document.getElementById('backing-drop')!;
  const picker = document.getElementById('backing-file') as HTMLInputElement;
  const note = document.getElementById('backing-note')!;
  let drafts: Draft[] = [];
  let hadAudio = false;
  let controller = new AbortController();

  function append(track: Backing, file?: File, selected = false, owner?: string) {
    const row = document.createElement('div');
    const label = document.createElement('input');
    label.type = 'text';
    label.required = true;
    label.maxLength = 200;
    label.value = track.label;
    label.setAttribute('aria-label', 'Audio version name');
    function option(type: string, text: string) {
      const field = document.createElement('label');
      const control = document.createElement('input');
      control.type = type;
      field.append(control, text);
      row.append(field);
      return control;
    }
    row.append(label);
    const drive = option('checkbox', 'Drive');
    drive.checked = !!file || !!track.driveId;
    drive.disabled = !!track.driveId;
    const main = option('radio', 'Main');
    main.name = 'primary';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '✕';
    remove.title = 'Unlink audio. Keep the file in Drive.';
    remove.setAttribute('aria-label', 'Remove audio version');
    remove.onclick = () => {
      drafts = drafts.filter(item => item.row !== row);
      row.remove();
      dirty();
      suggest();
    };
    row.append(remove);
    list.append(row);
    main.checked = selected;
    const item: Draft = { row, label, main, drive, track: { ...track }, file };
    drafts.push(item);
    const description = document.createElement('small');
    description.className = 'backing-info';
    row.append(description);
    function preview() {
      if (item.track.cover) row.prepend(coverImage(item.track.cover));
      description.textContent = [item.tags?.artist, item.tags?.title, item.track.album,
        item.tags?.bpm && item.tags.bpm + ' BPM'].filter(Boolean).join(' · ');
    }
    // Older versions have no artwork metadata. Inspect an existing local
    // copy on edit without initiating a Drive download or an automatic save.
    const cached = !file && owner && !track.cover && !track.album;
    if (!cached && !file?.name.match(/\.mp3$/i)) return preview();
    item.reading = true;
    description.textContent = 'Reading MP3 tags…';
    const { signal } = controller;
    async function read(): Promise<AudioTags> {
      if (file) return readMp3(file, signal);
      const blob = owner && await cachedAudio(owner, track);
      if (blob && blob.type.includes('mpeg') && !signal.aborted) return readMp3(blob, signal);
      return {};
    }
    void read().then(tags => {
      if (signal.aborted || !drafts.includes(item)) return;
      item.reading = false;
      item.tags = tags;
      if (tags.cover) item.track.cover = tags.cover;
      if (tags.album) item.track.album = tags.album;
      preview();
      suggest();
    });
  }

  function add(files: FileList | null) {
    if (!files?.length) return;
    note.textContent = '';
    for (const file of files) {
      if (!file.size || !/\.(mp3|wav)$/i.test(file.name)) {
        note.textContent = 'Choose a non-empty MP3 or WAV file.';
        continue;
      }
      const name = file.name.replace(/\.(mp3|wav)$/i, '').trim().slice(0, 200) || 'Backing';
      const first = !drafts.length && !document.querySelector('#song-videos .has-video');
      append({ id: 'audio-' + songId(), label: name }, file, first);
      dirty();
    }
    suggest();
  }
  document.getElementById('backing-add')!.onclick = () => picker.click();
  picker.onchange = () => { add(picker.files); picker.value = ''; };
  drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = event => {
    event.preventDefault();
    drop.classList.remove('over');
    add(event.dataTransfer?.files ?? null);
  };

  function reset(song?: Song, owner?: string) {
    controller.abort();
    controller = new AbortController();
    list.replaceChildren();
    drafts = [];
    note.textContent = '';
    hadAudio = !!song?.extensions?.audio?.length;
    for (const track of song?.extensions?.audio ?? []) append(track, undefined, track.id === song?.extensions?.mainAudio, owner);
  }

  async function prepare(song: Song, uid: string, cloud: SongCloud, progress: (text: string) => void) {
    if (!drafts.length && !hadAudio) return;
    const { signal } = controller;
    const items = drafts;
    const needsDrive = items.some(d => !d.track.driveId && d.drive.checked);
    const upload = needsDrive ? await prepareDriveUpload(cloud, uid, signal) : undefined;
    signal.throwIfAborted();
    for (const item of items) {
      const { track, file, drive, label } = item;
      track.label = label.value.trim() || track.label;
      if (track.driveId) continue;
      if (drive.checked && upload) {
        const blob = file ?? await cachedAudio(uid, track);
        if (!blob) throw new AudioError('Upload from the device where this audio was added.');
        progress('Uploading ' + track.label + ' to Google Drive…');
        const name = file?.name ?? track.label + (blob.type.includes('mpeg') ? '.mp3' : '.wav');
        track.driveId = await upload(blob, name);
        drive.disabled = true;
      }
      if (file) {
        const type = /\.mp3$/i.test(file.name) ? 'audio/mpeg' : 'audio/wav';
        const stored = await cacheAudio(uid, track, file.slice(0, file.size, type));
        if (!stored && !track.driveId) throw new AudioError('Browser storage unavailable. Free space or use Drive.');
      }
      signal.throwIfAborted();
    }
    song.extensions = { ...song.extensions, audio: items.map(d => ({ ...d.track })), mainAudio: items.find(d => d.main.checked)?.track.id ?? '' };
  }
  return {
    prepare, reset,
    get reading() { return drafts.some(item => item.reading); },
    get defaults() {
      const item = drafts[0];
      return item && { ...item.tags, title: item.tags?.title || item.track.label };
    },
  };
}
