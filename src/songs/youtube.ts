import { mountBacking, type AudioPlayer } from './backing-player';
import { AudioError, cachedAudio, downloadAudio } from './drive';
import { bindVideoBeat } from './video-beat';
import type { Backing, BeatSettings, Mix } from './backing';
import type { SongCloud } from './model';
import type { LoopActions } from './loops';
import { bindPlayerLayout } from './player-layout';
import { bindTransport, type VideoTransport } from './transport';

interface Player extends VideoTransport {
  getPlaylist?(): string[];
  cuePlaylist?(options: { listType: 'playlist'; list: string }): void;
  destroy(): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
}
interface Api {
  Player: new (target: HTMLElement, options: {
    videoId?: string;
    playerVars: { origin: string; playsinline: number; listType?: 'playlist'; list?: string; autoplay?: 0 };
    events: {
      onReady(): void;
      onPlaybackRateChange(): void;
      onStateChange(event: { data: number }): void;
      onError(event: { data: number }): void;
    };
  }) => Player;
}
declare global {
  interface Window {
    YT?: Api;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let loading: Promise<Api> | undefined;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  return loading ??= new Promise<Api>((resolve, reject) => {
    const script = document.createElement('script');
    const timer = window.setTimeout(failed, 15000);
    function failed() {
      window.clearTimeout(timer);
      script.remove();
      loading = undefined;
      reject(new Error('YouTube unavailable'));
    }
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = failed;
    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timer);
      if (window.YT?.Player) resolve(window.YT);
      else failed();
    };
    document.head.append(script);
  });
}

export function bindPlayer(onPlay: () => void, actions: LoopActions) {
  const screen = document.getElementById('song-screen')!;
  const speed = document.querySelector<HTMLInputElement>('#song-speed')!;
  const value = document.querySelector<HTMLOutputElement>('#song-speed-value')!;
  const reset = document.querySelector<HTMLButtonElement>('#song-speed-reset')!;
  const note = document.getElementById('song-speed-note')!;
  const slower = document.querySelector<HTMLButtonElement>('#song-slower')!;
  const faster = document.querySelector<HTMLButtonElement>('#song-faster')!;
  const transport = bindTransport(actions, () => videoBeat.reset());
  const videoBeat = bindVideoBeat(transport);
  const layout = bindPlayerLayout(screen, transport.followPlayback);
  let player: Player | undefined;
  let audio: AudioPlayer | undefined;
  let pendingMix: Mix | undefined;
  let download: AbortController | undefined;
  let generation = 0;
  let timeout: number;
  let ready = false;
  let chapters: AbortController | undefined;
  const message = document.getElementById('nav-message')!;
  let rateTimer: number;
  let requested: number | undefined;
  let scoreListener: (() => void) | undefined;
  let loadAudio: HTMLButtonElement | undefined;

  function displaySpeed(percent: number) {
    layout.colorSpeed(percent);
    speed.value = String(percent);
    value.value = percent + '%';
    speed.setAttribute('aria-valuetext', value.value);
    reset.disabled = !ready || percent === 100;
    slower.disabled = !ready || speed.disabled || percent <= Number(speed.min);
    faster.disabled = !ready || speed.disabled || percent >= Number(speed.max);
  }

  function clear() {
    chapters?.abort();
    message.textContent = '';
    layout.close();
    generation++;
    window.clearTimeout(timeout);
    ready = false;
    loadAudio = undefined;
    download?.abort();
    download = undefined;
    videoBeat.clear();
    player?.destroy();
    pendingMix = undefined;
    audio = undefined;
    player = undefined;
    screen.classList.remove('has-audio');
    speed.min = '70';
    screen.replaceChildren();
    window.clearTimeout(rateTimer);
    requested = undefined;
    displaySpeed(100);
    note.textContent = '';
    speed.disabled = true;
    transport.attach();
    scoreListener?.();
  }

  function syncSpeed(settled = false) {
    if (!player || !ready) return;
    const rate = player.getPlaybackRate() || 1;
    const actual = Math.round(rate * 100);
    transport.rate(rate);
    if (!audio) videoBeat.rate(rate);
    speed.disabled = player.getAvailablePlaybackRates().length <= 1 && actual === 100;
    // A reply for an earlier position can arrive while dragging the slider.
    if (!settled && requested !== undefined && requested !== actual) return;
    window.clearTimeout(rateTimer);
    displaySpeed(actual);
    note.textContent = requested !== undefined && requested !== actual
      ? `YouTube couldn't set ${requested}%. Playing at ${actual}%.`
      : speed.disabled ? 'Speed control is unavailable for this video.' : '';
    requested = undefined;
    scoreListener?.();
  }

  function setSpeed(percent: number) {
    if (!ready || !player) return;
    if (audio) {
      audio.setPlaybackRate(percent / 100);
      syncSpeed();
      return;
    }
    requested = percent;
    displaySpeed(percent);
    scoreListener?.();
    note.textContent = '';
    window.clearTimeout(rateTimer);
    // YouTube may round to the current speed without emitting a change event.
    rateTimer = window.setTimeout(() => syncSpeed(true), 800);
    player.setPlaybackRate(percent / 100);
  }
  speed.oninput = () => setSpeed(speed.valueAsNumber);
  slower.onclick = () => { speed.stepDown(); setSpeed(speed.valueAsNumber); };
  faster.onclick = () => { speed.stepUp(); setSpeed(speed.valueAsNumber); };
  reset.onclick = () => setSpeed(100);

  async function showBacking(track: Backing, mix: Mix, uid: string, cloud: SongCloud,
    save: (value: Mix) => void, cover?: string) {
    clear();
    const current = generation;
    const controller = new AbortController();
    download = controller;
    pendingMix = mix;
    speed.min = '50';
    screen.classList.add('has-audio');
    screen.textContent = 'Opening audio…';
    function load(blob: Blob) {
      if (current !== generation) return;
      loadAudio = undefined;
      audio = mountBacking(screen, track, blob, pendingMix ?? mix, {
        toggle: transport.toggle, seek: transport.seek, loop: transport.loop, save,
        ready() {
          if (current !== generation) return;
          ready = true;
          transport.attach(audio, track.id);
          syncSpeed();
        },
        state(code) {
          if (current !== generation) return;
          transport.state(code);
          scoreListener?.();
          if (code === 1) onPlay();
        },
        error(message) {
          if (current !== generation) return;
          clear();
          screen.classList.add('has-audio');
          screen.textContent = message;
        },
      }, cover);
      player = audio;
    }
    const cached = await cachedAudio(uid, track);
    if (current !== generation) return;
    if (cached) return load(cached);
    if (!track.driveId) {
      screen.textContent = 'Audio missing in this browser. Check Drive in Studio on the original device, or add the file again.';
      return;
    }
    const button = document.createElement('button');
    const info = document.createElement('small');
    button.type = 'button';
    button.textContent = 'Load from Google Drive';
    info.textContent = 'Download once to play offline in this browser.';
    screen.replaceChildren(button, info);
    loadAudio = button;
    scoreListener?.();
    button.onclick = async () => {
      button.disabled = true;
      scoreListener?.();
      info.textContent = 'Loading audio…';
      try {
        load(await downloadAudio(uid, track, cloud, controller.signal));
      } catch (reason) {
        if (current !== generation) return;
        info.textContent = reason instanceof AudioError ? reason.message : 'Could not load audio. Try again.';
        button.disabled = false;
        scoreListener?.();
      }
    };
  }

  async function show(id: string, mix: Mix, save: (value: BeatSettings) => void) {
    clear();
    videoBeat.open(mix, save);
    const current = generation;
    screen.textContent = 'Loading YouTube…';
    function fail(message: string) {
      if (current !== generation) return;
      clear();
      const retry = document.createElement('button');
      retry.textContent = 'Retry';
      retry.onclick = () => void show(id, mix, save);
      screen.append(message, retry);
    }
    const unavailable = 'Could not load this video. Check your connection or open it on YouTube.';
    try {
      const api = await loadApi();
      if (current !== generation) return;
      const mount = document.createElement('div');
      screen.replaceChildren(mount);
      timeout = window.setTimeout(() => fail(unavailable), 15000);
      player = new api.Player(mount, {
        videoId: id,
        playerVars: { origin: location.origin, playsinline: 1 },
        events: {
          onReady() {
            if (current !== generation) return;
            window.clearTimeout(timeout);
            ready = true;
            transport.attach(player, id);
            videoBeat.ready();
            if (actions.chapters) {
              chapters = new AbortController();
              void actions.chapters(id, chapters.signal).then(items => {
                if (current === generation) transport.setChapters(items);
              }).catch(() => {
                if (current === generation) message.textContent = 'Could not load YouTube chapters.';
              });
            }
            syncSpeed();
          },
          onPlaybackRateChange() {
            if (current === generation) syncSpeed();
          },
          onStateChange({ data }) {
            if (current !== generation || !ready) return;
            if (data === 1) syncSpeed();
            videoBeat.state(data === 1);
            transport.state(data);
            scoreListener?.();
            if (data === 1) onPlay();
          },
          onError({ data }) {
            fail([101, 150].includes(data) ? 'The owner disabled embedded playback.' : unavailable);
          },
        },
      });
    } catch { fail(unavailable); }
  }
  return {
    show, showBacking, clear, revealVersion: layout.revealVersion,
    score: {
      position: transport.position, duration: transport.duration, seek: transport.seek,
      listen(listener?: () => void) { scoreListener = listener; },
      get ready() { return ready; },
      get playing() { return transport.playing; },
      get percent() { return speed.valueAsNumber; },
      get min() { return Number(speed.min); },
      get max() { return Number(speed.max); },
      get fixed() { return speed.disabled; },
      get clickEnabled() { return audio?.clickEnabled ?? videoBeat.clickEnabled; },
      get download() { return loadAudio; },
      toggle: transport.toggle,
      setSpeed,
      follow(target?: HTMLElement | null) {
        if (audio) audio.follow(target);
        else videoBeat.follow(target);
      },
    },
    applyMix(value: Mix) {
      if (audio) { audio.applyMix(value); syncSpeed(); }
      else if (download) pendingMix = value;
      else videoBeat.apply(value);
    },
    toggle: transport.toggle, syncLoops: transport.syncLoops,
    get active() { return transport.active; },
    pause() { videoBeat.state(false); if (ready) player?.pauseVideo(); },
  };
}

// Use the official playlist embed with autoplay off, then release the iframe
// as soon as the queue has loaded. Only video IDs go to the metadata reader.
export async function playlistQueue(list: string, screen: HTMLElement, signal: AbortSignal) {
  const api = await loadApi();
  signal.throwIfAborted();
  const mount = document.createElement('div');
  screen.replaceChildren(mount);
  screen.hidden = false;
  let player: Player | undefined;
  let timer: number | undefined;
  let interval: number | undefined;
  let abort: (() => void) | undefined;
  try {
    return await new Promise<string[]>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort);
      const fail = () => reject(new Error('YouTube could not open this playlist. Use a public or unlisted playlist with available videos.'));
      timer = window.setTimeout(fail, 18000);
      function read() {
        const ids = player?.getPlaylist?.();
        if (ids?.length) resolve([...ids]);
        return !!ids?.length;
      }
      player = new api.Player(mount, {
        playerVars: { origin: location.origin, playsinline: 1, listType: 'playlist', list, autoplay: 0 },
        events: {
          onReady() {
            if (!read()) player?.cuePlaylist?.({ listType: 'playlist', list });
          },
          onStateChange() { read(); },
          onPlaybackRateChange() {},
          onError() { read(); fail(); },
        },
      });
      interval = window.setInterval(read, 300);
    });
  } finally {
    window.clearTimeout(timer);
    window.clearInterval(interval);
    if (abort) signal.removeEventListener('abort', abort);
    player?.destroy();
    if (!screen.children.length) screen.hidden = true;
  }
}
