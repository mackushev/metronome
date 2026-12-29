import type { bindScores } from './scores';
import { bindBackingEditor } from './backing-editor';
import { categories, parseSong, playlistId, videoUrl, youtubeId, type Song, type Video } from '../songs/model';
import { fetchVideoDetails, suggestedTempo, videoDetails } from '../songs/metadata';
import type { Credentials } from '../songs/youtube-api';

export function bindSongEditor(actions: {
  scores?: ReturnType<typeof bindScores>;
  playlist?(url: string, useVideo?: () => void): void;
  credentials?(): Credentials | undefined;
  save(song: Song): void;
  cancel(): void;
  remove(): void;
}) {
  const form = document.querySelector<HTMLFormElement>('#song-editor')!;
  const input = (id: string) => form.querySelector<HTMLInputElement>('#song-' + id)!;
  const title = input('title');
  const artist = input('artist');
  const bpm = input('bpm');
  const beats = input('beats');
  const unit = form.querySelector<HTMLSelectElement>('#song-unit')!;
  const notes = form.querySelector<HTMLTextAreaElement>('#song-memo')!;
  const videos = document.getElementById('song-videos')!;
  const template = document.querySelector<HTMLTemplateElement>('#video-template')!;
  const status = document.getElementById('editor-status')!;
  const remove = document.getElementById('song-delete')!;
  const add = document.getElementById('song-add-video')!;
  const pending = new Map<Element, AbortController>();
  const details = new WeakMap<Element, ReturnType<typeof videoDetails>>();
  const edited = new Set<EventTarget>();
  let existing = false;
  let hadScores = false;
  document.getElementById('score-link')!.onclick = () => actions.scores?.pick(title.value, artist.value);
  let dirty = false;
  let saveRequested = false;
  const audio = bindBackingEditor(markDirty, finishLookup);

  function finishLookup() {
    suggest();
    if (!pending.size && !audio.reading && saveRequested) {
      saveRequested = false;
      status.textContent = '';
      form.requestSubmit();
    }
  }

  function resetVideos() {
    saveRequested = false;
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    videos.replaceChildren();
    edited.clear();
    title.required = true;
  }

  // The first link supplies new-song defaults, even if a later request
  // finishes first. Never rewrite saved songs or fields the user touched.
  function suggest() {
    if (existing) return;
    const source = videos.querySelector('.video-row.has-video');
    const info = source && details.get(source);
    const tags = audio.defaults;
    if (!edited.has(title)) {
      title.value = info?.title || tags?.title || '';
      title.required = !source || !pending.has(source);
      title.setCustomValidity('');
    }
    if (!edited.has(artist)) artist.value = info?.artist || tags?.artist || '';
    if (!edited.has(bpm)) {
      const versions = [...videos.children].flatMap(row => details.get(row) ?? []);
      bpm.value = String(suggestedTempo(versions)?.bpm ?? tags?.bpm ?? 120);
    }
    if (!edited.has(beats)) beats.value = String(info?.beats ?? 4);
    if (!edited.has(unit)) unit.value = String(info?.unit ?? 4);
  }

  function markDirty() {
    dirty = true;
    saveRequested = false;
    status.textContent = '';
  }

  function addVideo(video?: Video, primary = false) {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const url = row.querySelector<HTMLInputElement>('.video-url')!;
    const label = row.querySelector<HTMLInputElement>('.video-label')!;
    const category = row.querySelector('select')!;
    const source = row.querySelector<HTMLElement>('.video-source')!;
    const radio = row.querySelector<HTMLInputElement>('input[type=radio]')!;
    category.append(...categories.map(name => new Option(name, name)));
    category.value = video?.category ?? 'Original';
    label.value = video?.label ?? '';
    url.value = video ? videoUrl(video.id) : '';
    row.classList.toggle('has-video', !!video);
    let lastId = video?.id ?? null;

    const playlist = row.querySelector<HTMLButtonElement>('.video-playlist')!;
    playlist.onclick = () => actions.playlist?.(url.value);
    url.addEventListener('paste', event => {
      const link = event.clipboardData?.getData('text/plain')?.trim();
      if (!link || !actions.playlist || !playlistId(link)) return;
      event.preventDefault();
      const id = youtubeId(link);
      actions.playlist(link, id ? () => {
        url.value = videoUrl(id);
        url.dispatchEvent(new Event('input', { bubbles: true }));
      } : undefined);
    });
    url.oninput = async () => {
      url.setCustomValidity('');
      const id = youtubeId(url.value);
      playlist.hidden = !playlistId(url.value);
      row.classList.toggle('has-video', !!id);
      add.hidden = !id || !!videos.querySelector('.video-row:not(.has-video)');
      if (!id && url.value.trim()) url.setCustomValidity('Paste a YouTube video link.');
      if (id === lastId) return;
      lastId = id;
      pending.get(row)?.abort();
      pending.delete(row);
      details.delete(row);
      if (!edited.has(label)) label.value = '';
      if (!edited.has(category)) category.value = 'Original';
      source.textContent = '';
      if (!id) {
        suggest();
        return;
      }
      const controller = new AbortController();
      pending.set(row, controller);
      const credentials = actions.credentials?.();
      const timeout = window.setTimeout(() => controller.abort(), credentials ? 20000 : 8000);
      source.textContent = 'Getting video details…';
      suggest();
      try {
        const info = await fetchVideoDetails(id, controller.signal, credentials);
        if (pending.get(row) !== controller) return;
        details.set(row, info);
        if (!edited.has(label)) label.value = info.label;
        if (!edited.has(category)) category.value = info.category;
        source.textContent = [info.channel && 'Channel · ' + info.channel,
          info.bpm && `${info.bpm} BPM from ${info.bpmSource}`].filter(Boolean).join(' · ');
      } catch {
        if (pending.get(row) !== controller) return;
        const fallback = videoDetails('YouTube · ' + id, '');
        details.set(row, fallback);
        if (!edited.has(label)) label.value = fallback.label;
        source.textContent = 'YouTube details unavailable. You can still save the link.';
      } finally {
        window.clearTimeout(timeout);
        if (pending.get(row) === controller) {
          pending.delete(row);
          finishLookup();
        }
      }
    };
    row.querySelector('button')!.onclick = () => {
      markDirty();
      pending.get(row)?.abort();
      pending.delete(row);
      row.remove();
      if (radio.checked) {
        const first = videos.querySelector<HTMLInputElement>('input[type=radio]');
        if (first) first.checked = true;
      }
      if (!videos.childElementCount) addVideo();
      add.hidden = !!videos.querySelector('.video-row:not(.has-video)');
      suggest();
    };
    videos.append(row);
    radio.checked = primary || (videos.childElementCount === 1 && !form.querySelector('input[name=primary]:checked'));
    add.hidden = !video;
    return url;
  }

  function open(song?: Song, first = false, owner?: string) {
    resetVideos();
    existing = !!song;
    form.hidden = false;
    document.getElementById('song-editor-heading')!.textContent = song ? 'Edit song' : first ? 'Add your first song' : 'New song';
    document.getElementById('song-intro')!.hidden = !first;
    title.value = song?.title ?? '';
    title.setCustomValidity('');
    artist.value = song?.artist ?? '';
    bpm.value = String(song?.bpm ?? 120);
    beats.value = String(song?.beats ?? 4);
    unit.value = String(song?.unit ?? 4);
    notes.value = song?.notes ?? '';
    song?.videos.forEach((v, i) => addVideo(v, i === song.primary));
    if (!videos.childElementCount) addVideo();
    audio.reset(song, owner);
    hadScores = !!song?.extensions?.scores?.length;
    actions.scores?.edit(song?.extensions?.scores, markDirty);
    status.textContent = '';
    remove.hidden = !song;
    dirty = false;
    if (!song) videos.querySelector<HTMLInputElement>('.video-url')!.focus();
  }
  form.oninput = event => {
    if (event.target) edited.add(event.target);
    markDirty();
  };
  title.oninput = () => title.setCustomValidity('');
  add.onclick = () => {
    if (saveRequested) markDirty();
    const blank = [...videos.querySelectorAll<HTMLInputElement>('.video-url')].find(url => !url.value.trim());
    (blank ?? addVideo()).focus();
  };
  document.getElementById('song-cancel')!.onclick = actions.cancel;
  remove.onclick = () => {
    if (window.confirm('Delete this song and all its links from your library?')) actions.remove();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (pending.size || audio.reading) {
      saveRequested = true;
      status.textContent = audio.reading ? 'Reading MP3 tags before saving…' : 'Saving as soon as YouTube details arrive…';
      return;
    }
    if (!title.value.trim()) {
      title.setCustomValidity('Enter a song title.');
      title.reportValidity();
      return;
    }
    const links: Video[] = [];
    let primary = 0;
    for (const row of videos.children) {
      const url = row.querySelector<HTMLInputElement>('.video-url')!;
      if (!url.value.trim()) continue;
      const id = youtubeId(url.value);
      if (!id) {
        url.setCustomValidity('Paste a YouTube video link.');
        url.reportValidity();
        return;
      }
      if (row.querySelector('input:checked')) primary = links.length;
      links.push({
        id, category: row.querySelector('select')!.value as Video['category'],
        label: row.querySelector<HTMLInputElement>('.video-label')!.value.trim(),
      });
    }
    const refs = actions.scores?.refs;
    const song = parseSong({
      ...(refs && (refs.length || hadScores) ? { extensions: { scores: refs } } : {}),
      title: title.value.trim(), artist: artist.value.trim(), notes: notes.value.trim(),
      bpm: bpm.valueAsNumber, beats: beats.valueAsNumber, unit: Number(unit.value), videos: links, primary,
    });
    if (song) actions.save(song);
    else status.textContent = 'Check the song fields and try again.';
  };
  return {
    open, prepareAudio: audio.prepare,
    close() {
      form.hidden = true;
      form.reset();
      audio.reset();
      actions.scores?.edit();
      resetVideos();
      dirty = false;
    },
    canLeave: () => !dirty || window.confirm('Discard unsaved changes?'),
    get dirty() { return dirty; },
    message(text: string) { status.textContent = text; },
  };
}
