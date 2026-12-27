import { videoUrl } from './model';

interface Player {
  destroy(): void;
  pauseVideo(): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
}
interface Api {
  Player: new (target: HTMLElement, options: {
    videoId: string;
    playerVars: { origin: string; playsinline: number };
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

export function bindPlayer(onPlay: () => void) {
  const screen = document.getElementById('song-screen')!;
  const speed = document.querySelector<HTMLSelectElement>('#song-speed')!;
  const external = document.querySelector<HTMLAnchorElement>('#song-external')!;
  let player: Player | undefined;
  let generation = 0;
  let timeout: number;
  let ready = false;

  function clear() {
    generation++;
    window.clearTimeout(timeout);
    ready = false;
    player?.destroy();
    player = undefined;
    screen.replaceChildren();
    speed.replaceChildren(new Option('1×', '1'));
    speed.disabled = true;
    external.removeAttribute('href');
  }

  function rates() {
    if (!player || !ready) return;
    const actual = player.getPlaybackRate();
    const available = player.getAvailablePlaybackRates();
    if (!available.includes(actual)) available.push(actual);
    speed.replaceChildren(...available.map(rate => new Option(rate + '×', String(rate))));
    speed.value = String(actual);
    speed.disabled = available.length <= 1;
  }
  speed.onchange = () => {
    if (!ready || !player) return;
    player.setPlaybackRate(Number(speed.value));
    // YouTube can reject a request. Only show the rate reported by the player.
    speed.value = String(player.getPlaybackRate());
  };

  async function show(id: string) {
    clear();
    external.href = videoUrl(id);
    const current = generation;
    screen.textContent = 'Loading YouTube…';
    function fail(message: string) {
      if (current !== generation) return;
      clear();
      external.href = videoUrl(id);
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
            rates();
          },
          onPlaybackRateChange() {
            if (current === generation) rates();
          },
          onStateChange({ data }) {
            if (current !== generation || data !== 1) return;
            rates();
            onPlay();
          },
          onError({ data }) {
            fail([101, 150].includes(data) ? 'The owner disabled embedded playback.' : unavailable);
          },
        },
      });
    } catch { fail(unavailable); }
  }
  return { show, clear, pause() { if (ready) player?.pauseVideo(); } };
}
