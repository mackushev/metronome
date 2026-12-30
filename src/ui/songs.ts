import { suggestions } from '../songs/structure';
import { bindScores } from './scores';
import { initialMix, type Backing } from '../songs/backing';
import { coverImage, mainBacking, songCover } from '../songs/cover';
import { AudioError } from '../songs/drive';
import type { PracticeLog } from '../practice/log';
import type { AppMode } from '../state';
import { newPracticeId, songId, tempo, type Song, type PracticePatch, type SongLoop } from '../songs/model';
import { bindGrooves } from './grooves';
import { chapterLibrary, loadChapters } from '../songs/youtube-api';
import { bindPlayer } from '../songs/youtube';
import { bindPlaylist } from './playlist';
import { bindSongEditor } from './song-editor';
import { bindSongOrder } from './song-order';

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
  return mode === 'songs' || mode === 'studio' || mode === 'scores';
}

export function bindSongs(log: PracticeLog, actions: {
  navigate(mode: AppMode): void;
  metronome(bpm: number): void;
  videoStarted(): void;
}) {
  const el = (id: string) => document.getElementById(id)!;
  const root = el('library');
  const body = el('library-body');
  const status = el('library-status');
  const detail = el('song-detail');
  const back = el('song-back') as HTMLButtonElement;
  const songIndex = el('song-index');
  const list = el('song-list');
  const order = bindSongOrder(list, renderList);
  const page = document.scrollingElement ?? document.documentElement;
  const prompt = el('song-prompt');
  const search = document.querySelector<HTMLInputElement>('#song-search')!;
  const media = el('song-media');
  const versions = el('song-version');
  const desktop = window.matchMedia?.('(min-width: 760px) and (hover: hover) and (pointer: fine)');
  const practiceStatus = el('practice-status');
  const grooves = bindGrooves(patch => void savePractice(patch), () => player.pause());
  let chapters: ReturnType<typeof chapterLibrary> | undefined;
  const chapterStatus = el('chapter-status');
  const lengths = new Map<string, number>();
  const player = bindPlayer(actions.videoStarted, {
    structure: {
      read: id => current?.extensions?.arrangements?.[id],
      save: (id, value) => savePractice({ arrangements: { [id]: value } }),
      async prepare(id, signal) {
        if (current && chapters) await chapters.prepare(current.videos.map(v => v.id), id, signal);
      },
      choices(id, duration) {
        if (duration) lengths.set(id, duration);
        if (!current) return [];
        return suggestions(current, id, duration, key => {
          const info = chapters?.peek(key);
          return { ...info, duration: lengths.get(key) || info?.duration };
        });
      },
    },
    chapters: (id, signal) => chapters?.read(id, signal) ?? loadChapters(id, signal, credentials()),
    read: () => current?.loops ?? {},
    saveMany: loops => savePractice({ loops }),
    save: (id, value) => void savePractice({ loops: { [id]: value } }),
    edit: grooves.edit,
    open: grooves.open,
  });
  const playlist = bindPlaylist(() => editing && uid && log.songs && !failure && loaded && !writing
    ? { uid, songs, cloud: log.songs, cached } : null);
  const scores = bindScores(() => current && !editing ? {
    song: current, track: playingSource ? player.score : undefined, onPlay: actions.videoStarted,
  } : undefined);
  const editor = bindSongEditor({
    scores,
    playlist: playlist.open,
    credentials,
    save: song => void write(song),
    remove: () => void write(null),
    cancel: returnToList,
  });
  let mode: AppMode = 'metronome';
  let uid: string | null = null;
  let unsubscribe: (() => void) | undefined;
  let songs = new Map<string, Song>();
  let selected: string | null = null;
  let current: Song | undefined;
  let playingSource: string | undefined;
  let creating = false;
  let loaded = false;
  let cached = false;
  let failure = '';
  let access = '';
  let retryTimer: number | undefined;
  let writing = false;
  let generation = 0;
  let listenerId = 0;
  let changed = false;
  let editing = false;
  const migrating = new Set<string>();
  let listPosition: { top: number; pageTop: number } | undefined;

  function credentials() {
    const owner = uid;
    const tokens = log.songs?.playlistTokens;
    return owner && tokens ? () => tokens(owner) : undefined;
  }

  async function savePractice(patch: PracticePatch) {
    if (!selected || !uid || !log.songs || editing) return false;
    const id = selected;
    const token = generation;
    practiceStatus.textContent = '';
    try {
      await log.songs.updatePractice(uid, id, patch);
      return true;
    } catch (reason) {
      if (token === generation && selected === id) {
        player.syncLoops();
        practiceStatus.textContent = 'Practice changes not saved (' + errorCode(reason) + ').';
      }
      return false;
    }
  }

  // Import loops from the browser-only version once, after a confirmed write.
  function migrateLoops(song: Song) {
    for (const id of new Set(song.videos.map(video => video.id))) {
      const key = `metronome.loops.v1:${uid}:${id}`;
      if (migrating.has(key)) continue;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const entries = JSON.parse(raw);
        if (!Array.isArray(entries)) continue;
        const loops: Record<string, SongLoop> = {};
        for (const item of entries) {
          if (!Number.isFinite(item?.a) || !Number.isFinite(item.b) || item.a < 0 ||
              Math.round(item.b * 10) - Math.round(item.a * 10) < 2) continue;
          const { a, b } = item;
          if (Object.values(song.loops ?? {}).some(loop => loop.video === id && loop.a === a && loop.b === b)) continue;
          loops[newPracticeId()] = { video: id, a, b };
        }
        if (!Object.keys(loops).length) {
          if (!cached) localStorage.removeItem(key);
          continue;
        }
        migrating.add(key);
        void savePractice({ loops }).then(saved => {
          if (saved && localStorage.getItem(key) === raw) localStorage.removeItem(key);
        }).catch(() => {}).finally(() => migrating.delete(key));
      } catch { /* Local storage may be unavailable. */ }
    }
  }

  function renderList() {
    prompt.hidden = songIndex.hidden || songs.size > 0;
    if (songIndex.hidden) return;
    const query = search.value.trim().toLowerCase();
    const focus = (document.activeElement as HTMLElement | null)?.dataset.moveSong;
    const top = list.scrollTop;
    const { matches, append } = order.arrange(songs, query);
    list.replaceChildren();
    for (const [index, [id, song]] of matches.entries()) {
      const row = document.createElement('button');
      row.dataset.songId = id;
      row.setAttribute('aria-current', String(id === selected));
      const title = document.createElement('strong');
      title.textContent = song.title;
      const subtitle = document.createElement('span');
      subtitle.textContent = [song.artist, mainBacking(song)?.album, tempo(song)].filter(Boolean).join(' · ');
      const cover = songCover(song);
      if (cover) row.append(coverImage(cover));
      row.append(title, subtitle);
      row.onclick = () => {
        if ((id === selected && !changed) || !editor.canLeave()) return;
        select(id);
      };
      append(row, index);
      if (id === focus) list.lastElementChild?.querySelector<HTMLElement>('.song-grip')?.focus({ preventScroll: true });
    }
    list.scrollTop = top;
    if (!matches.length && loaded) {
      list.textContent = songs.size ? 'No songs match your search.' : 'Your library is empty.';
    }
    prompt.textContent = editing ? 'Choose + New song to get started.' : 'Add songs in Studio on your computer.';
  }

  function returnToList() {
    const id = selected;
    select(null);
    const row = [...list.querySelectorAll('button')].find(item => item.dataset.songId === id);
    (row ?? search).focus({ preventScroll: true });
    list.scrollTop = listPosition?.top ?? 0;
    page.scrollTop = listPosition?.pageTop ?? 0;
  }

  function select(id: string | null, create = false) {
    const opening = editing ? el('song-editor').hidden : detail.hidden;
    scores.dismiss();
    player.clear();
    playingSource = undefined;
    grooves.clear();
    practiceStatus.textContent = '';
    editor.close();
    changed = false;
    selected = id;
    current = id ? songs.get(id) : undefined;
    creating = create;
    scores.song(editing ? [] : current?.extensions?.scores);
    const inSong = !!current || creating;
    if (!songIndex.hidden && inSong) listPosition = { top: list.scrollTop, pageTop: page.scrollTop };
    songIndex.hidden = inSong;
    detail.hidden = !current || editing;
    body.classList.toggle('has-song', !detail.hidden);
    back.hidden = !inSong;
    el('library-heading').hidden = inSong;
    el('song-name').textContent = current?.title ?? '';
    el('player-caption').textContent = current?.title ?? '';
    el('song-by').textContent = current?.artist ?? '';
    el('song-notes').textContent = current?.notes ?? '';
    el('song-metronome').title = current ? 'Open metronome at ' + current.bpm + ' BPM' : '';
    const sources = current && !editing ? [...current.videos, ...(current.extensions?.audio ?? [])] : [];
    media.hidden = !sources.length;
    versions.hidden = sources.length < 2;
    versions.replaceChildren();
    renderList();
    renderStatus();
    if (editing) {
      if (!inSong) return;
      editor.open(current, !songs.size, uid ?? undefined);
      if (opening) {
        page.scrollTop = 0;
        if (current) back.focus({ preventScroll: true });
      }
      return;
    }
    if (!current) return;
    grooves.render(current.grooves, current.extensions?.links);
    migrateLoops(current);
    if (opening) {
      page.scrollTop = 0;
      (media.hidden ? back : el('player-back')).focus({ preventScroll: true });
    }
    if (!sources.length) return;
    const { videos, primary, extensions } = current;
    const main = sources.findIndex(item => item.id === extensions?.mainAudio);
    let active = main < 0 ? primary : main;
    if (!versions.hidden) {
      const seen = new Map<string, number>();
      sources.forEach((source, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        if ('category' in source) {
          const { category } = source;
          const n = (seen.get(category) ?? 0) + 1;
          seen.set(category, n);
          button.textContent = videos.filter(v => v.category === category).length > 1 ? category + ' ' + n : category;
        } else button.textContent = '♫ ' + source.label;
        button.title = source.label;
        button.setAttribute('aria-pressed', String(index === active));
        button.onclick = () => {
          if (index === active) return;
          versions.children[active].setAttribute('aria-pressed', 'false');
          button.setAttribute('aria-pressed', 'true');
          active = index;
          openSource(source);
        };
        versions.append(button);
      });
    }
    openSource(sources[active]);
  }

  function openSource(source: Song['videos'][number] | Backing) {
    player.revealVersion();
    if (!uid || !current || !selected || !log.songs) return;
    const owner = uid;
    const song = selected;
    const cloud = log.songs;
    const id = playingSource = source.id;
    function save(patch: PracticePatch) {
      if (log.owner !== owner) return;
      void cloud.updatePractice(owner, song, patch).catch(() => {
        if (uid === owner && selected === song) practiceStatus.textContent = 'Playback settings not saved. Check Firestore access.';
      });
    }
    if ('category' in source) {
      const mix = initialMix(current, current.extensions?.videoBeats?.[id]);
      void player.show(id, mix, value => save({ videoBeats: { [id]: value } }));
    } else {
      const mix = initialMix(current, current.extensions?.mixes?.[id]);
      void player.showBacking(source, mix, owner, cloud, value => save({ mixes: { [id]: value } }), songCover(current, source));
    }
  }

  function renderStatus() {
    back.disabled = writing;
    el('song-retry').hidden = !failure;
    el('song-retry').textContent = retryTimer ? 'Retry now' : 'Retry';
    status.textContent = !uid ? '' : failure ? libraryError(failure) + (retryTimer ? ' Retrying automatically…' : '') + (access ? ' ' + access : '')
      : writing ? 'Waiting for sync…' : !loaded ? 'Loading songs…'
      : changed ? 'Song changed on another device. Reopen it to get the latest version.'
      : cached && detail.hidden ? 'Cached library · Waiting for sync…' : '';
    el('open-songs').textContent = current ? 'Practice this song →' : 'Back to Songs';
    el('library-bar').hidden = mode === 'scores' && !!uid;
    el('open-scores').hidden = !editing || !uid || writing;
    el('import-playlist').hidden = !editing || !uid || !!failure || !loaded || writing;
    el('song-new').hidden = !editing || !!failure || !loaded;
    for (const id of ['song-save', 'song-delete']) {
      (el(id) as HTMLButtonElement).disabled = !!failure || writing;
    }
    body.hidden = !uid || !loaded || mode === 'scores';
    if (mode === 'scores') status.textContent = '';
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
      if (song) {
        const owner = uid;
        await editor.prepareAudio(song, owner, log.songs, text => { status.textContent = text; });
        if (token !== generation) return;
        await log.songs.save(owner, id, song);
      }
      else await log.songs.remove(uid, id);
      if (token !== generation) return;
      if (song) {
        const previous = songs.get(id);
        const merged = { ...previous, ...song };
        if (song.extensions) merged.extensions = { ...previous?.extensions, ...song.extensions };
        songs.set(id, merged);
        select(id);
        editor.message('Saved');
      } else {
        songs.delete(id);
        returnToList();
      }
    } catch (reason) {
      if (token === generation) editor.message(reason instanceof AudioError ? reason.message
        : song?.extensions && errorCode(reason) === 'permission-denied'
          ? 'Firestore denied song metadata. Check the published rules for song extensions.'
          : `Change not saved (${errorCode(reason)}). Check the song and retry.`);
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
    chapters?.stop();
    lengths.clear();
    chapterStatus.textContent = '';
    const auth = mode === 'scores' ? undefined : credentials();
    chapters = uid && auth ? chapterLibrary(uid, auth, text => { chapterStatus.textContent = text; }) : undefined;
    songs = new Map();
    loaded = cached = writing = false;
    failure = access = '';
    body.inert = false;
    listPosition = undefined;
    search.value = '';
    scores.connect(uid, log.songs, mode === 'scores');
    order.connect(mode === 'scores' ? null : uid, log.songs);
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
    if (!uid || !log.songs || mode === 'scores') return;
    unsubscribe = log.songs.watch(uid, (data, fromCache) => {
      if (token !== listenerId) return;
      if (failure && fromCache) return;
      const firstLoad = !loaded || !!failure || cached;
      failure = access = '';
      if (!fromCache) attempt = 0;
      if (!fromCache && chapters) {
        void chapters.sync([...data.values()].flatMap(song => song.videos.map(video => video.id)));
      }
      songs = data;
      cached = fromCache;
      loaded = true;
      if (firstLoad && editing && !fromCache && !songs.size && !creating && !selected && !writing) {
        return select(null, true);
      }
      const next = selected && songs.get(selected);
      // Apply practice-only snapshots without reloading the iframe or editor.
      if (next && current && !writing) {
        const old = current;
        current = { ...old, loops: next.loops, grooves: next.grooves };
        if (old.extensions || next.extensions) current.extensions = {
          ...old.extensions, arrangements: next.extensions?.arrangements,
          ...(!editing ? { scores: next.extensions?.scores } : {}), links: next.extensions?.links, mixes: next.extensions?.mixes, videoBeats: next.extensions?.videoBeats,
        };
        if (!editing && JSON.stringify(old.extensions?.scores) !== JSON.stringify(next.extensions?.scores)) {
          scores.song(next.extensions?.scores);
        }
        if (playingSource) {
          const id = playingSource;
          const settings = (song: Song) => song.extensions?.mixes?.[id] ?? song.extensions?.videoBeats?.[id];
          if (JSON.stringify(settings(old)) !== JSON.stringify(settings(next))) {
            player.applyMix(initialMix(current, settings(next)));
          }
        }
        if (!editing && (JSON.stringify(next.loops) !== JSON.stringify(old.loops) ||
            JSON.stringify(next.extensions?.arrangements) !== JSON.stringify(old.extensions?.arrangements))) player.syncLoops();
        if (!editing && (JSON.stringify(next.grooves) !== JSON.stringify(old.grooves) ||
            JSON.stringify(next.extensions?.links) !== JSON.stringify(old.extensions?.links))) {
          grooves.render(next.grooves, next.extensions?.links);
        }
      }
      if (selected && !writing && (!next || !current || !sameMetadata(next, current))) {
        // Keep the active playback position and loop during remote edits.
        if (player.active || changed) changed = true;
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
    const switchShelf = mode === 'scores' || next === 'scores';
    if (wasOpen) playlist.dismiss();
    mode = next;
    editing = mode === 'studio' && (desktop?.matches ?? true);
    root.hidden = !isLibrary(mode);
    if (!wasOpen && root.hidden) return;
    el('library-heading').textContent = editing ? 'Studio' : mode === 'scores' ? 'Sheet music' : 'Songs';
    el('library-login-text').textContent = mode === 'scores'
      ? 'Sign in with Google in Settings to upload and read PDFs from your private sheet music library.'
      : 'Sign in with Google to open your songs and sheet music on all your devices.';
    el('open-studio').hidden = editing || mode === 'scores' || desktop?.matches === false;
    el('open-songs').hidden = !editing;
    if (root.hidden || !wasOpen || writing || switchShelf) connect();
    else select(selected, editing && loaded && !cached && !failure && !songs.size);
  }

  log.subscribe(() => {
    if (isLibrary(mode) && uid !== log.owner) connect();
  });
  desktop?.addEventListener('change', () => {
    // A window resize must not reset a draft or interrupt playback.
    if (isLibrary(mode) && mode !== 'scores' && !editing) el('open-studio').hidden = !desktop.matches;
  });
  el('open-scores').onclick = scores.manage;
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
  back.onclick = () => { if (!writing && editor.canLeave()) returnToList(); };

  el('song-metronome').onclick = () => {
    if (current && !editing) actions.metronome(current.bpm);
  };
  window.addEventListener('pagehide', player.pause);

  return {
    show,
    canLeave: () => (!scores.busy || window.confirm('Stop the PDF upload and leave?')) && (writing || editor.canLeave()),
    toggleVideo: player.toggle,
  };
}

function sameMetadata(a: Song, b: Song) {
  return a.title === b.title && a.artist === b.artist && a.notes === b.notes &&
    a.beats === b.beats && a.unit === b.unit && a.bpm === b.bpm && a.primary === b.primary &&
    JSON.stringify(a.extensions?.scores) === JSON.stringify(b.extensions?.scores) &&
    a.extensions?.mainAudio === b.extensions?.mainAudio &&
    a.extensions?.audio?.length === b.extensions?.audio?.length &&
    (a.extensions?.audio ?? []).every((track, i) => {
      const other = b.extensions?.audio?.[i];
      return other?.id === track.id && other.label === track.label && other.driveId === track.driveId &&
        other.cover === track.cover && other.album === track.album;
    }) &&
    a.videos.length === b.videos.length && a.videos.every((video, i) =>
      video.id === b.videos[i].id && video.category === b.videos[i].category && video.label === b.videos[i].label);
}
