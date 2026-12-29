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
  const transport = bindTransport(actions);
  const layout = bindPlayerLayout(screen, transport.followPlayback);
  let player: Player | undefined;
  let generation = 0;
  let timeout: number;
  let ready = false;
  let chapters: AbortController | undefined;
  const message = document.getElementById('nav-message')!;
  let rateTimer: number;
  let requested: number | undefined;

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
    player?.destroy();
    player = undefined;
    screen.replaceChildren();
    window.clearTimeout(rateTimer);
    requested = undefined;
    displaySpeed(100);
    note.textContent = '';
    speed.disabled = true;
    transport.attach();
  }

  function syncSpeed(settled = false) {
    if (!player || !ready) return;
    const actual = Math.round(player.getPlaybackRate() * 100);
    transport.rate(actual / 100 || 1);
    speed.disabled = player.getAvailablePlaybackRates().length <= 1 && actual === 100;
    // A reply for an earlier position can arrive while dragging the slider.
    if (!settled && requested !== undefined && requested !== actual) return;
    window.clearTimeout(rateTimer);
    displaySpeed(actual);
    note.textContent = requested !== undefined && requested !== actual
      ? `YouTube couldn't set ${requested}%. Playing at ${actual}%.`
      : speed.disabled ? 'Speed control is unavailable for this video.' : '';
    requested = undefined;
  }

  function setSpeed(percent: number) {
    if (!ready || !player) return;
    requested = percent;
    displaySpeed(percent);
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

  async function show(id: string) {
    clear();
    const current = generation;
    screen.textContent = 'Loading YouTube…';
    layout.showVideo();
    function fail(message: string) {
      if (current !== generation) return;
      clear();
      const retry = document.createElement('button');
      retry.textContent = 'Retry';
      retry.onclick = () => void show(id);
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
            transport.state(data);
            if (data !== 1) return;
            syncSpeed();
            onPlay();
          },
          onError({ data }) {
            fail([101, 150].includes(data) ? 'The owner disabled embedded playback.' : unavailable);
          },
        },
      });
    } catch { fail(unavailable); }
  }
  return {
    show, clear, toggle: transport.toggle, syncLoops: transport.syncLoops,
    get active() { return transport.active; },
    pause() { if (ready) player?.pauseVideo(); },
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
