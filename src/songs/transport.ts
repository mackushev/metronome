import { bindLoops, clock, tenth, type LoopActions } from './loops';

export interface VideoTransport {
  getCurrentTime(): number;
  getDuration(): number;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
}

export function bindTransport(actions: LoopActions) {
  const el = (id: string) => document.getElementById(id)!;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const seek = el('song-seek') as HTMLInputElement;
  const time = el('song-time');
  const length = el('song-duration');
  const play = button('song-play');
  const steps = el('song-steps').querySelectorAll<HTMLButtonElement>('[data-seek]');
  let player: VideoTransport | undefined;
  let playing = false;
  let timer: number | undefined;
  let duration = 0;
  const loops = bindLoops({ position, seekTo, play: () => player?.playVideo() }, actions);
  let dragging = false;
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

  function display(seconds: number) {
    if (dragging) return;
    const label = clock(seconds);
    if (time.textContent !== label) {
      time.textContent = label;
      seek.setAttribute('aria-valuetext', label);
    }
    seek.value = String(tenth(seconds));
  }

  function seekTo(seconds: number) {
    if (!player) return;
    const target = Math.min(duration || Infinity, Math.max(0, seconds));
    pending = { target, from: player.getCurrentTime(), until: performance.now() + 700 };
    player.seekTo(target, true);
    display(target);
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
      seek.max = String(duration);
      seek.disabled = !duration;
      length.textContent = duration ? clock(duration) : '–:––';
      loops.setDuration(duration);
    }
    if (dragging) return;
    const now = position();
    const loop = loops.active;
    if (playing && loop && now >= loop.b) seekTo(loop.a);
    else display(now);
  }

  function state(code: number) {
    window.clearInterval(timer);
    playing = code === 1;
    play.textContent = playing ? 'Ⅱ' : '▶';
    play.setAttribute('aria-label', playing ? 'Pause video' : 'Play video');
    // YouTube can signal ENDED before the poll at the last frame.
    if (code === 0 && loops.active) {
      seekTo(loops.active.a);
      player?.playVideo();
      return;
    }
    tick();
    if (playing) timer = window.setInterval(tick, 50);
  }

  function toggle() {
    if (!player) return;
    if (playing) player.pauseVideo();
    else {
      const now = position();
      const loop = loops.active;
      if (loop && (now < loop.a || now >= loop.b)) seekTo(loop.a);
      player.playVideo();
    }
  }

  play.onclick = toggle;
  seek.oninput = () => {
    dragging = true;
    time.textContent = clock(seek.valueAsNumber);
    seek.setAttribute('aria-valuetext', time.textContent);
  };
  seek.onchange = () => { dragging = false; jump(seek.valueAsNumber); };
  seek.onpointercancel = seek.onblur = () => { dragging = false; tick(); };
  for (const step of steps) step.onclick = () => jump(position() + Number(step.dataset.seek));

  function attach(video?: VideoTransport, videoId?: string) {
    player = video;
    loops.attach(videoId);
    pending = undefined;
    dragging = false;
    seek.disabled = true;
    duration = 0;
    seek.max = '0';
    length.textContent = '–:––';
    play.disabled = !video;
    for (const step of steps) step.disabled = !video;
    state(-1);
  }

  return { attach, state, toggle, syncLoops: loops.sync, get active() { return playing || loops.marking || !!loops.active; } };
}
