import { playlistId, songId, videoUrl, type Song, type SongCloud } from '../songs/model';
import { changesFor, groups, groupTempo, newSong, planPlaylist, readPlaylist, type Choice, type Plan } from '../songs/playlist';

interface Source {
  uid: string;
  cached?: boolean;
  cloud: SongCloud;
  songs: Map<string, Song>;
}

function caption(song: Song) {
  return [song.artist, song.title].filter(Boolean).join(' — ');
}

function quantity(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's');
}

function signature(songs: Map<string, Song>) {
  return JSON.stringify([...songs]);
}

export function bindPlaylist(source: () => Source | null) {
  const dialog = document.querySelector<HTMLDialogElement>('#playlist-dialog')!;
  const field = dialog.querySelector<HTMLInputElement>('#playlist-url')!;
  const form = dialog.querySelector('form')!;
  const heading = dialog.querySelector<HTMLElement>('#playlist-heading')!;
  const choice = dialog.querySelector<HTMLElement>('#playlist-choice')!;
  const entire = dialog.querySelector<HTMLButtonElement>('#playlist-entire')!;
  const single = dialog.querySelector<HTMLButtonElement>('#playlist-single')!;
  const read = dialog.querySelector<HTMLButtonElement>('#playlist-read')!;
  const close = dialog.querySelector<HTMLButtonElement>('#playlist-close')!;
  const screen = dialog.querySelector<HTMLElement>('#playlist-screen')!;
  const status = dialog.querySelector<HTMLElement>('#playlist-status')!;
  const preview = dialog.querySelector<HTMLElement>('#playlist-groups')!;
  const actions = dialog.querySelector<HTMLElement>('#playlist-actions')!;
  const summary = dialog.querySelector<HTMLElement>('#playlist-summary')!;
  const save = dialog.querySelector<HTMLButtonElement>('#playlist-save')!;
  let pending: AbortController | undefined;
  let plan: Plan | undefined;
  let revision = '';
  let owner = '';
  let writing = false;

  function reset() {
    choice.hidden = true;
    form.hidden = false;
    single.onclick = null;
    heading.textContent = 'Import YouTube playlist';
    pending?.abort();
    pending = undefined;
    plan = undefined;
    revision = '';
    owner = '';
    preview.replaceChildren();
    screen.replaceChildren();
    screen.hidden = actions.hidden = true;
    read.disabled = false;
    status.textContent = '';
  }

  function setWriting(busy: boolean) {
    writing = busy;
    close.disabled = field.disabled = read.disabled = save.disabled = preview.inert = busy;
  }

  function dismiss() {
    reset();
    field.value = '';
    setWriting(false);
    if (dialog.open) dialog.close();
  }

  function row(data: Plan, item: Choice, count: number) {
    const line = document.createElement('div');
    line.className = 'playlist-track';
    const link = document.createElement('a');
    link.href = videoUrl(item.track.id);
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = item.track.category + ' · ' + item.track.label;
    const target = document.createElement('select');
    target.setAttribute('aria-label', 'Destination for ' + item.track.label);
    target.add(new Option(item.target ? 'Move to…' : 'Restore to…', 'stay'));
    // Populate only the opened menu. Large playlists otherwise need a
    // quadratic number of DOM nodes just to show the initial preview.
    function options() {
      if (target.length > 1) return;
      if (item.target) target.add(new Option('Skip video', 'skip'));
      if (!item.target || count > 1 || data.existing.has(item.target)) target.add(new Option('Separate song', 'new'));
      const used = new Set(data.choices.map(c => c.target));
      for (const [id, song] of data.targets) {
        const exists = data.existing.has(id);
        if (id !== item.target && !data.excluded.has(id) && (exists || used.has(id))) {
          target.add(new Option((exists ? 'Library · ' : 'New · ') + caption(song), id));
        }
      }
    }
    target.onfocus = target.onpointerdown = options;
    target.onblur = () => { target.length = 1; };
    target.onchange = () => {
      if (target.value === 'stay') return;
      if (target.value === 'new') {
        item.target = songId();
        data.targets.set(item.target, newSong(item.track));
      } else item.target = target.value === 'skip' ? '' : target.value;
      render(data);
    };
    line.append(link, target);
    return line;
  }

  function render(data: Plan) {
    const grouped = groups(data);
    const skipped = grouped.get('') ?? [];
    grouped.delete('');
    const content = document.createDocumentFragment();
    if (skipped.length) grouped.set('', skipped);
    function summarize() {
      let total = 0, updated = 0, created = 0;
      for (const [id, items] of grouped) {
        if (!id || data.excluded.has(id)) continue;
        total += items.length;
        if (data.existing.has(id)) updated++;
        else created++;
      }
      summary.textContent = `${quantity(total, 'video')} · ${quantity(created, 'new song')} · ${updated} updated`;
      save.disabled = !total;
    }
    for (const [id, items] of grouped) {
      const group = document.createElement('section');
      const header = document.createElement('div');
      header.className = 'playlist-song';
      const name = document.createElement('strong');
      const existing = data.existing.has(id);
      name.textContent = id ? caption(data.targets.get(id)!) : 'Skipped videos';
      const badge = document.createElement('small');
      badge.textContent = (id ? existing ? 'In library · ' : 'New song · ' : '') + quantity(items.length, 'video');
      if (id) {
        const hint = groupTempo(items);
        const bpm = existing ? data.targets.get(id)!.bpm : hint?.bpm ?? 120;
        const source = existing ? 'saved' : hint?.bpmSource ?? 'default';
        badge.textContent += ` · ${bpm} BPM (${source})`;
      }
      const info = document.createElement('div');
      info.append(name, badge);
      header.append(info);
      const tracks = document.createElement('div');
      for (const item of items) tracks.append(row(data, item, items.length));
      if (id) {
        const include = document.createElement('input');
        include.type = 'checkbox';
        include.checked = !data.excluded.has(id);
        include.setAttribute('aria-label', 'Import ' + name.textContent);
        function update() {
          group.classList.toggle('is-skipped', !include.checked);
          tracks.inert = !include.checked;
        }
        include.onchange = () => {
          if (include.checked) data.excluded.delete(id);
          else data.excluded.add(id);
          update();
          summarize();
        };
        update();
        header.prepend(include);
      }
      group.append(header, tracks);
      content.append(group);
    }
    preview.replaceChildren(content);
    actions.hidden = !data.choices.length;
    summarize();
  }

  async function load() {
    const id = playlistId(field.value);
    reset();
    if (!id) {
      status.textContent = 'Paste a YouTube link containing list=…';
      return;
    }
    field.value = 'https://www.youtube.com/playlist?list=' + id;
    const controller = new AbortController();
    pending = controller;
    const start = source();
    if (!start) return;
    const tokens = start.cloud.playlistTokens;
    status.textContent = 'Opening playlist…';
    read.disabled = true;
    try {
      const result = await readPlaylist(id, screen, controller.signal, text => {
        if (!controller.signal.aborted) status.textContent = text;
      }, tokens && (() => tokens(start.uid)));
      const current = source();
      if (controller.signal.aborted) return;
      if (!current || current.uid !== start.uid) throw new Error('Library unavailable');
      owner = current.uid;
      revision = signature(current.songs);
      plan = planPlaylist(result.tracks, current.songs);
      const note = plan.choices.length ? 'Review the groups before importing.' : 'No new videos to import.';
      const counts = [result.duplicates && `${result.duplicates} repeated`, plan.known && `${plan.known} already saved`,
        result.unavailable && `${result.unavailable} unavailable`].filter(Boolean);
      const total = result.tracks.length + result.unavailable + result.duplicates;
      const origin = tokens ? 'Playlist' : 'YouTube player';
      status.textContent = [note, `${origin} returned ${total}`, ...counts].join(' · ');
      render(plan);
    } catch (reason) {
      if (!controller.signal.aborted) {
        status.textContent = reason instanceof Error && reason.message.startsWith('YouTube') ? reason.message :
          'Could not load the playlist. Check the link, visibility and connection, then retry.';
      }
    } finally {
      if (!controller.signal.aborted) {
        screen.replaceChildren();
        screen.hidden = true;
        read.disabled = false;
      }
    }
  }

  save.onclick = async () => {
    const current = source();
    if (!plan || writing) return;
    if (!current || current.uid !== owner || current.cached) {
      status.textContent = 'Wait for library sync before importing, then try again.';
      return;
    }
    if (signature(current.songs) !== revision) {
      status.textContent = 'Your library changed. Preview the playlist again before importing.';
      save.disabled = true;
      return;
    }
    const changes = changesFor(plan);
    if (!changes.length) return;
    const controller = pending!;
    setWriting(true);
    let completed = 0;
    try {
      for (let i = 0; i < changes.length; i += 100) {
        if (controller.signal.aborted) return;
        if (source()?.uid !== current.uid) throw new Error('Library unavailable');
        const batch = changes.slice(i, i + 100);
        status.textContent = `Saving songs · ${completed} / ${changes.length}`;
        await current.cloud.importSongs(current.uid, batch);
        completed += batch.length;
      }
      if (controller.signal.aborted) return;
      const count = changes.reduce((n, change) => n + change.song.videos.length, 0);
      reset();
      status.textContent = `Imported ${quantity(count, 'video')} into ${quantity(completed, 'song')}.`;
      field.value = '';
    } catch {
      if (controller.signal.aborted) return;
      reset();
      status.textContent = `Saved ${completed} of ${changes.length} songs. Check your connection and preview again to resume.`;
    } finally {
      if (dialog.open) setWriting(false);
    }
  };
  form.onsubmit = event => { event.preventDefault(); if (!writing) void load(); };
  entire.onclick = () => { void load(); field.focus(); };
  field.oninput = () => { if (!writing) reset(); };
  close.onclick = dismiss;
  dialog.oncancel = event => { event.preventDefault(); if (!writing) dismiss(); };
  return {
    dismiss,
    open(url = '', useVideo?: () => void) {
      if (!source() || writing) return;
      reset();
      field.value = url;
      if (useVideo) {
        heading.textContent = 'Video or playlist?';
        choice.hidden = false;
        form.hidden = true;
        single.onclick = () => { dismiss(); useVideo(); };
        dialog.showModal();
        entire.focus();
        return;
      }
      dialog.showModal();
      field.focus();
      if (url) void load();
    },
  };
}
