import type { PracticeLog } from '../practice/log';
import type { AppMode } from '../state';
import { songId, tempo, type Song } from '../songs/model';
import { bindPlayer } from '../songs/youtube';
import { bindPlaylist } from './playlist';
import { bindSongEditor } from './song-editor';

const retryDelays = [5000, 15000, 45000];

function errorCode(reason: unknown) {
  const code = (reason as { code?: unknown })?.code;
  return typeof code === 'string' && /^[a-z-]+$/.test(code) ? code : 'unknown';
}

function libraryError(code: string) {
  switch (code) {
    case 'permission-denied':
      return 'Firestore denied access to your songs (permission-denied). Check the published rules for users/{uid}/songs/{songId}.';
    case 'unauthenticated':
      return 'Google session expired (unauthenticated). Sign in again in Settings.';
    case 'unavailable':
    case 'deadline-exceeded':
      return `Cannot reach Firestore (${code}). Check your connection.`;
    default:
      return `Could not load your songs (${code}).`;
  }
}

export function isLibrary(mode: AppMode) {
  return mode === 'songs' || mode === 'studio';
}

export function bindSongs(log: PracticeLog, actions: {
  navigate(mode: AppMode): void;
  stop(): void;
  click(): void;
  stage(): void;
  videoStarted(): void;
}) {
  const el = (id: string) => document.getElementById(id)!;
  const root = el('library');
  const body = el('library-body');
  const status = el('library-status');
  const detail = el('song-detail');
  const prompt = el('song-prompt');
  const search = document.querySelector<HTMLInputElement>('#song-search')!;
  const version = document.querySelector<HTMLSelectElement>('#song-version')!;
  const pulse = el('song-pulse');
  const desktop = window.matchMedia?.('(min-width: 760px) and (hover: hover) and (pointer: fine)');
  const player = bindPlayer(actions.videoStarted);
  const playlist = bindPlaylist(() => editing && uid && log.songs && !failure && loaded && !writing
    ? { uid, songs, cloud: log.songs, cached } : null);
  const editor = bindSongEditor({
    playlist: playlist.open,
    credentials() {
      const owner = uid;
      const tokens = log.songs?.playlistTokens;
      return owner && tokens ? () => tokens(owner) : undefined;
    },
    save: song => void write(song),
    remove: () => void write(null),
    cancel: () => select(null),
  });
  let mode: AppMode = 'metronome';
  let uid: string | null = null;
  let unsubscribe: (() => void) | undefined;
  let songs = new Map<string, Song>();
  let selected: string | null = null;
  let current: Song | undefined;
  let creating = false;
  let loaded = false;
  let cached = false;
  let failure = '';
  let access = '';
  let retryTimer: number | undefined;
  let writing = false;
  let generation = 0;
  let listenerId = 0;
  let clicking = false;
  let changed = false;
  let editing = false;
  let activeBeat: number | null = null;

  function renderList() {
    const query = search.value.trim().toLowerCase();
    const list = el('song-list');
    list.replaceChildren();
    const matches = [...songs.entries()]
      .filter(([, song]) => (song.title + ' ' + song.artist).toLowerCase().includes(query))
      .sort(([, a], [, b]) => a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist));
    for (const [id, song] of matches) {
      const row = document.createElement('button');
      row.setAttribute('aria-current', String(id === selected));
      const title = document.createElement('strong');
      title.textContent = song.title;
      const subtitle = document.createElement('span');
      subtitle.textContent = [song.artist, tempo(song)].filter(Boolean).join(' · ');
      row.append(title, subtitle);
      row.onclick = () => {
        if ((id !== selected || changed) && editor.canLeave()) select(id);
      };
      list.append(row);
    }
    if (!matches.length && loaded) {
      list.textContent = songs.size ? 'No songs match your search.' : 'Your library is empty.';
    }
    el('song-index').hidden = editing && creating && !songs.size;
    prompt.hidden = !!current || creating;
    prompt.textContent = songs.size ? (editing ? 'Select a song to edit or create a new one.' : 'Select a song to play.')
      : editing ? 'Choose + New song to get started.' : 'Add songs in Studio on your computer.';
  }

  function select(id: string | null, create = false) {
    actions.stop();
    player.clear();
    editor.close();
    changed = false;
    selected = id;
    current = id ? songs.get(id) : undefined;
    creating = create;
    detail.hidden = !current || editing;
    body.classList.toggle('has-song', !detail.hidden);
    el('song-name').textContent = current?.title ?? '';
    el('song-by').textContent = current?.artist ?? '';
    el('song-notes').textContent = current?.notes ?? '';
    el('song-tempo').textContent = current ? tempo(current) : '';
    version.replaceChildren();
    pulse.replaceChildren();
    activeBeat = null;
    renderList();
    renderStatus();
    if (editing) {
      if (current || creating) editor.open(current, !songs.size);
      return;
    }
    if (!current) return;
    for (let i = 0; i < current.beats; i++) pulse.append(document.createElement('span'));
    el('song-media').hidden = !current.videos.length;
    const { videos, primary } = current;
    videos.forEach((v, i) => {
      const label = v.label || 'Video ' + (i + 1);
      version.add(new Option(`${i === primary ? '★ ' : ''}${v.category} · ${label}`, String(i)));
    });
    if (videos.length) {
      version.selectedIndex = primary;
      void player.show(videos[primary].id);
    }
  }

  function renderStatus() {
    el('song-retry').hidden = !failure;
    el('song-retry').textContent = retryTimer ? 'Retry now' : 'Retry';
    status.textContent = !uid ? '' : failure ? libraryError(failure) + (retryTimer ? ' Retrying automatically…' : '') + (access ? ' ' + access : '')
      : writing ? 'Waiting for sync…' : !loaded ? 'Loading songs…'
      : changed ? 'Song changed on another device. Reopen it to get the latest version.'
      : cached ? 'Cached library · Waiting for sync…' : '';
    el('open-songs').textContent = current ? 'Practice this song →' : 'Back to Songs';
    el('import-playlist').hidden = !editing || !uid || !!failure || !loaded || writing;
    el('song-new').hidden = !editing || !!failure || !loaded;
    for (const id of ['song-save', 'song-delete']) {
      (el(id) as HTMLButtonElement).disabled = !!failure || writing;
    }
    body.hidden = !uid || !loaded;
    el('library-login').hidden = !!uid;
  }

  async function write(song: Song | null) {
    if (!editing || !uid || !log.songs || writing || failure) return;
    const id = selected ?? songId();
    const token = generation;
    writing = true;
    body.inert = true;
    renderStatus();
    try {
      if (song) await log.songs.save(uid, id, song);
      else await log.songs.remove(uid, id);
      if (token !== generation) return;
      if (song) songs.set(id, song);
      else songs.delete(id);
      search.value = '';
      select(song ? id : null);
      if (song) editor.message('Saved');
    } catch (reason) {
      if (token === generation) editor.message(`Change not saved (${errorCode(reason)}). Check the song and retry.`);
    } finally {
      if (token === generation) {
        writing = false;
        body.inert = false;
        renderStatus();
      }
    }
  }

  function connect() {
    playlist.dismiss();
    generation++;
    uid = isLibrary(mode) ? log.owner : null;
    songs = new Map();
    loaded = cached = writing = false;
    failure = access = '';
    body.inert = false;
    search.value = '';
    select(null);
    listen();
  }

  // A failed Firestore listener is terminal. Reattach without clearing an
  // open editor or interrupting playback. Never carry retries across users.
  function listen(attempt = 0) {
    window.clearTimeout(retryTimer);
    retryTimer = undefined;
    unsubscribe?.();
    const token = ++listenerId;
    if (!uid || !log.songs) return;
    unsubscribe = log.songs.watch(uid, (data, fromCache) => {
      if (token !== listenerId) return;
      if (failure && fromCache) return;
      const firstLoad = !loaded || !!failure || cached;
      failure = access = '';
      if (!fromCache) attempt = 0;
      songs = data;
      cached = fromCache;
      loaded = true;
      if (firstLoad && editing && !fromCache && !songs.size && !creating && !selected && !writing) {
        return select(null, true);
      }
      const next = selected && songs.get(selected);
      if (selected && !writing && JSON.stringify(next) !== JSON.stringify(current)) {
        // Keep the live click at the original tempo until the performer reopens the song.
        if (clicking || changed) changed = true;
        else if (editor.dirty) editor.message('Changed on another device. Cancel to reload or save to overwrite.');
        else return select(next ? selected : null);
      }
      renderStatus();
      renderList();
    }, reason => {
      if (token !== listenerId) return;
      failure = errorCode(reason);
      if (!attempt && failure === 'permission-denied' && uid && log.songs?.checkAccess) {
        const active = generation;
        access = 'Checking access…';
        void log.songs.checkAccess(uid).catch(() => 'Could not refresh sign-in.').then(result => {
          if (active !== generation || failure !== 'permission-denied') return;
          access = result;
          renderStatus();
        });
      }
      if (attempt < retryDelays.length && ['permission-denied', 'unavailable', 'deadline-exceeded'].includes(failure)) {
        retryTimer = window.setTimeout(() => listen(attempt + 1), retryDelays[attempt]);
      }
      renderStatus();
    });
  }

  function show(next: AppMode) {
    const wasOpen = isLibrary(mode);
    if (wasOpen) playlist.dismiss();
    mode = next;
    editing = mode === 'studio' && (desktop?.matches ?? true);
    root.hidden = !isLibrary(mode);
    if (!wasOpen && root.hidden) return;
    el('library-heading').textContent = editing ? 'Studio' : 'Songs';
    el('open-studio').hidden = editing || desktop?.matches === false;
    el('open-songs').hidden = !editing;
    if (root.hidden || !wasOpen || writing) connect();
    else select(selected, editing && loaded && !cached && !failure && !songs.size);
  }

  log.subscribe(() => {
    if (isLibrary(mode) && uid !== log.owner) connect();
  });
  desktop?.addEventListener('change', () => {
    // A window resize must not reset a draft or interrupt playback.
    if (isLibrary(mode) && !editing) el('open-studio').hidden = !desktop.matches;
  });
  el('import-playlist').onclick = () => playlist.open();
  el('open-studio').onclick = () => {
    if (mode === 'studio') show(mode);
    else actions.navigate('studio');
  };
  el('open-songs').onclick = () => actions.navigate('songs');
  el('song-settings').onclick = () => el('settings-toggle').click();
  el('song-retry').onclick = () => {
    listen();
    renderStatus();
  };
  el('song-new').onclick = () => { if (editor.canLeave()) select(null, true); };
  search.oninput = renderList;
  el('song-back').onclick = () => select(null);
  el('song-click').onclick = actions.click;
  el('song-stage').onclick = actions.stage;
  version.onchange = () => {
    const video = current?.videos[version.selectedIndex];
    if (video) void player.show(video.id);
  };
  window.addEventListener('pagehide', player.pause);

  return {
    show,
    canLeave: () => writing || editor.canLeave(),
    get song() { return editing ? undefined : current; },
    playing(playing: boolean) {
      clicking = playing;
      if (playing) player.pause();
      el('song-click').textContent = playing ? 'Stop click' : 'Start click';
    },
    tick(beat: number | null) {
      if (beat === activeBeat) return;
      if (activeBeat !== null) pulse.children[activeBeat]?.classList.remove('lit');
      activeBeat = beat;
      if (beat !== null) pulse.children[beat]?.classList.add('lit');
    },
  };
}
