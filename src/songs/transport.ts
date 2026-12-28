export interface VideoTransport {
  getCurrentTime(): number;
  getDuration(): number;
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
}

function clock(seconds: number) {
  const ticks = Math.round(seconds * 10);
  return Math.floor(ticks / 600) + ':' + String(Math.floor(ticks / 10) % 60).padStart(2, '0') + '.' + ticks % 10;
}

const tenth = (seconds: number) => Math.round(seconds * 10) / 10;
const minLoop = 0.2;

export function bindTransport() {
  const el = (id: string) => document.getElementById(id)!;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const seek = el('song-seek') as HTMLInputElement;
  const time = el('song-time');
  const length = el('song-duration');
  const play = button('song-play');
  const steps = el('song-steps').querySelectorAll<HTMLButtonElement>('[data-seek]');
  const start = button('loop-start');
  const stop = button('loop-stop');
  const reset = button('loop-reset');
  const status = el('loop-status');
  const trim = el('loop-trim');
  const earlierA = button('loop-a-minus'), laterA = button('loop-a-plus');
  const earlierB = button('loop-b-minus'), laterB = button('loop-b-plus');
  let player: VideoTransport | undefined;
  let playing = false;
  let timer: number | undefined;
  let duration = 0;
  let a: number | undefined;
  let b: number | undefined;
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

  function renderLoop() {
    start.disabled = !player || a !== undefined;
    stop.disabled = a === undefined || b !== undefined;
    reset.disabled = a === undefined;
    start.classList.toggle('song-primary', !start.disabled);
    stop.classList.toggle('song-primary', !stop.disabled);
    trim.hidden = a === undefined || b === undefined;
    status.textContent = '';
    if (a === undefined) return;
    if (b === undefined) {
      status.textContent = 'A · ' + clock(a) + ' — Press Stop B to repeat from here.';
      return;
    }
    status.textContent = 'Looping A–B · ' + tenth(b - a) + 's';
    el('loop-a').textContent = clock(a);
    el('loop-b').textContent = clock(b);
    earlierA.disabled = a < 0.1;
    laterA.disabled = earlierB.disabled = tenth(b - a) <= minLoop;
    laterB.disabled = duration > 0 && tenth(b + 0.1) > duration;
  }

  function seekTo(seconds: number) {
    if (!player) return;
    const target = Math.min(duration || Infinity, Math.max(0, seconds));
    pending = { target, from: player.getCurrentTime(), until: performance.now() + 700 };
    player.seekTo(target, true);
    display(target);
  }

  function jump(seconds: number) {
    const target = a !== undefined && b !== undefined ? Math.max(a, Math.min(b - 0.1, seconds)) : seconds;
    seekTo(tenth(target));
  }

  function tick() {
    const total = player?.getDuration() || 0;
    if (duration !== total) {
      duration = total;
      seek.max = String(duration);
      seek.disabled = !duration;
      length.textContent = duration ? clock(duration) : '–:––';
      renderLoop();
    }
    if (dragging) return;
    const now = position();
    if (playing && a !== undefined && b !== undefined && now >= b) seekTo(a);
    else display(now);
  }

  function state(code: number) {
    window.clearInterval(timer);
    playing = code === 1;
    play.textContent = playing ? 'Ⅱ' : '▶';
    play.setAttribute('aria-label', playing ? 'Pause video' : 'Play video');
    // YouTube can signal ENDED before the poll at the last frame.
    if (code === 0 && a !== undefined && b !== undefined) {
      seekTo(a);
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
      if (a !== undefined && b !== undefined && (now < a || now >= b)) seekTo(a);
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

  start.onclick = () => {
    if (!player) return;
    a = tenth(position());
    if (duration && a >= duration) {
      a = 0;
      seekTo(a);
    }
    renderLoop();
    player.playVideo();
  };
  stop.onclick = () => {
    if (!player || a === undefined) return;
    const end = tenth(position());
    if (tenth(end - a) < minLoop) {
      status.textContent = 'Set B at least 0.2s after A (' + clock(a) + ').';
      return;
    }
    b = end;
    renderLoop();
    seekTo(a);
    player.playVideo();
  };
  reset.onclick = () => {
    a = b = undefined;
    renderLoop();
  };

  function adjust(edge: 'a' | 'b', delta: number) {
    if (a === undefined || b === undefined) return;
    if (edge === 'a') a = tenth(a + delta);
    else b = tenth(b + delta);
    renderLoop();
    if (edge === 'a' || position() >= b) seekTo(a);
  }
  earlierA.onclick = () => adjust('a', -0.1);
  laterA.onclick = () => adjust('a', 0.1);
  earlierB.onclick = () => adjust('b', -0.1);
  laterB.onclick = () => adjust('b', 0.1);

  function attach(video?: VideoTransport) {
    player = video;
    a = b = pending = undefined;
    dragging = false;
    seek.disabled = true;
    duration = 0;
    seek.max = '0';
    length.textContent = '–:––';
    play.disabled = !video;
    for (const step of steps) step.disabled = !video;
    state(-1);
    renderLoop();
  }

  return { attach, state, toggle, get active() { return playing || a !== undefined; } };
}
