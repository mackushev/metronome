import { bindLoops, tenth, type LoopActions } from './loops';

export interface VideoTransport {
  getCurrentTime(): number;
  getDuration(): number;
  readonly isAudio?: boolean;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
}

export function bindTransport(actions: LoopActions, onSeek: () => void) {
  const el = (id: string) => document.getElementById(id)!;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const play = button('song-play');
  const steps = el('song-steps').querySelectorAll<HTMLButtonElement>('[data-seek]');
  let player: VideoTransport | undefined;
  let playing = false;
  let timer: number | undefined;
  let duration = 0;
  const loops = bindLoops({
    position, seekTo, play: () => player?.playVideo(),
  }, actions);
  let pending: { target: number; from: number; until: number } | undefined;

  function position() {
    const actual = Math.max(0, player?.getCurrentTime() || 0);
    // The iframe reports the old time for a few frames after seekTo.
    // Accumulate quick button presses against the last requested position.
    if (pending && performance.now() < pending.until &&
        Math.abs(actual - pending.target) > Math.abs(actual - pending.from)) {
      return pending.target;
    }
    pending = undefined;
    return actual;
  }

  function seekTo(seconds: number) {
    if (!player) return;
    const target = Math.min(duration || Infinity, Math.max(0, seconds));
    pending = { target, from: player.getCurrentTime(), until: performance.now() + 700 };
    onSeek();
    player.seekTo(target, true);
    loops.update(target);
  }

  function jump(seconds: number) {
    const loop = loops.active;
    const target = loop ? Math.max(loop.a, Math.min(loop.b - 0.1, seconds)) : seconds;
    seekTo(tenth(target));
  }

  function tick() {
    const total = player?.getDuration() || 0;
    if (duration !== total) {
      duration = total;
      loops.setDuration(duration);
    }
    const loop = loops.active;
    const now = position();
    const range = !loop && !loops.marking && loops.bounds();
    if (playing && range && now < range.start - 0.01) seekTo(range.start);
    else if (playing && range && now >= range.end) {
      player?.pauseVideo();
      seekTo(range.start);
    } else if (playing && loop && now >= loop.b) seekTo(loop.a);
    else loops.update(now);
  }

  function state(code: number) {
    window.clearInterval(timer);
    playing = code === 1;
    play.textContent = playing ? 'Ⅱ' : '▶';
    play.setAttribute('aria-label', (playing ? 'Pause ' : 'Play ') + (player?.isAudio ? 'audio' : 'video'));
    // YouTube can signal ENDED before the poll at the last frame.
    if (code === 0 && loops.active) {
      seekTo(loops.active.a);
      player?.playVideo();
      return;
    }
    const range = loops.bounds();
    if (playing && range && !loops.active && !loops.marking &&
        (position() < range.start || position() >= range.end)) seekTo(range.start);
    tick();
    if (playing) timer = window.setInterval(tick, player?.isAudio ? 15 : 50);
  }

  function toggle() {
    if (!player) return;
    if (playing) player.pauseVideo();
    else {
      const now = position();
      const loop = loops.active;
      if (loop && (now < loop.a || now >= loop.b)) seekTo(loop.a);
      const range = loops.bounds();
      if (!loop && range && (now < range.start || now >= range.end)) seekTo(range.start);
      player.playVideo();
    }
  }

  play.onclick = toggle;
  for (const step of steps) step.onclick = () => jump(position() + Number(step.dataset.seek));

  function attach(video?: VideoTransport, videoId?: string) {
    player = video;
    pending = undefined;
    loops.attach(videoId);
    duration = 0;
    play.disabled = !video;
    for (const step of steps) step.disabled = !video;
    state(-1);
  }

  return {
    seek(seconds: number) {
      const loop = loops.active;
      if (loop && (seconds < loop.a || seconds >= loop.b)) loops.full();
      seekTo(seconds);
    },
    position, duration: () => duration,
    loop: () => loops.active,
    attach, state, toggle, syncLoops: loops.sync, setChapters: loops.setChapters,
    followPlayback: loops.followPlayback,
    rate(speed: number) { loops.update(position(), speed); },
    get playing() { return playing; },
    get active() { return playing || loops.marking || !!loops.active; },
  };
}
