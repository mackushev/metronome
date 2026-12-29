import { initialMix } from '../songs/backing';
import { createBeatPulse } from '../songs/media-beat';
import type { Song } from '../songs/model';
import type { bindPlayer } from '../songs/youtube';

export interface ScorePractice {
  song: Pick<Song, 'bpm' | 'beats' | 'unit'>;
  track?: ReturnType<typeof bindPlayer>['score'];
  onPlay(): void;
}

export function bindScorePractice() {
  const panel = document.getElementById('score-practice')!;
  const handle = document.getElementById('score-grip')!;
  const led = document.getElementById('score-beat')!;
  const error = document.getElementById('score-audio-error')!;
  const button = (id: string) => document.querySelector<HTMLButtonElement>('#score-' + id)!;
  const play = button('play'), click = button('click'), down = button('down'), up = button('up');
  const speed = document.getElementById('score-tempo')!;
  const timeline = document.getElementById('score-timeline')!;
  const elapsed = document.getElementById('score-elapsed')!;
  const total = document.getElementById('score-duration')!;
  const seek = document.querySelector<HTMLInputElement>('#score-seek')!;
  const solo = createBeatPulse(led);
  let current: ScorePractice | undefined;
  let context: AudioContext | undefined;
  let timer: number | undefined;
  let progressTimer: number | undefined;
  let scrubbing = false;
  let percent = 100;
  let adjusted = false;
  let wasPlaying = false;
  let withClick: boolean | undefined;
  let drag: { id: number; x: number; y: number } | undefined;

  function move(x: number, y: number) {
    const toolbar = document.getElementById('score-toolbar')!;
    panel.style.left = Math.max(4, Math.min(x, window.innerWidth - panel.offsetWidth - 4)) + 'px';
    panel.style.top = Math.max(toolbar.offsetHeight + 4, Math.min(y, window.innerHeight - panel.offsetHeight - 4)) + 'px';
    panel.style.bottom = 'auto';
    panel.style.right = 'auto';
  }
  handle.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    const rect = panel.getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top };
    handle.setPointerCapture?.(e.pointerId);
  };
  handle.onpointermove = e => {
    if (drag && drag.id === e.pointerId) move(e.clientX - drag.x, e.clientY - drag.y);
  };
  handle.onlostpointercapture = handle.onpointercancel = handle.onpointerup = () => { drag = undefined; };
  window.addEventListener('resize', () => {
    if (!panel.hidden && panel.style.left) move(panel.offsetLeft, panel.offsetTop);
  });

  function time(seconds: number) {
    return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds) % 60).padStart(2, '0');
  }

  function showPosition() {
    const text = time(seek.valueAsNumber);
    if (elapsed.textContent !== text) elapsed.textContent = text;
    seek.setAttribute('aria-valuetext', text + ' / ' + total.textContent);
  }

  function progress() {
    const track = current?.track;
    const duration = track?.ready ? track.duration() : 0;
    const hidden = !Number.isFinite(duration) || duration <= 0;
    if (timeline.hidden !== hidden) {
      timeline.hidden = hidden;
      if (panel.style.left) move(panel.offsetLeft, panel.offsetTop);
    }
    if (!track || hidden || scrubbing) return;
    if (seek.max !== String(duration)) {
      seek.max = String(duration);
      total.textContent = time(duration);
    }
    seek.valueAsNumber = track.position();
    showPosition();
  }

  // Preview while dragging and send a single seek to the iframe on release.
  seek.oninput = () => { scrubbing = true; showPosition(); };
  seek.onpointerup = () => { scrubbing = false; };
  seek.onchange = () => {
    scrubbing = false;
    current?.track?.seek(seek.valueAsNumber);
    progress();
  };
  seek.onpointercancel = seek.onblur = () => { scrubbing = false; progress(); };

  function stopSolo() {
    window.clearInterval(timer);
    timer = undefined;
    solo.reset();
    void context?.close();
    context = undefined;
  }

  function startSolo() {
    if (!current) return;
    error.textContent = '';
    try {
      const clock = context = new AudioContext();
      if (clock.state === 'suspended') void clock.resume().catch(() => {
        if (context !== clock) return;
        stopSolo();
        error.textContent = 'Tap Click to enable sound.';
        sync();
      });
      const mix = initialMix(current.song, { enabled: true, flash: true });
      // Keep beat phase when changing tempo instead of restarting each bar.
      let last = clock.currentTime, position = 0;
      function tick() {
        const now = clock.currentTime;
        const rate = percent / 100;
        position += (now - last) * rate;
        last = now;
        solo.update(mix, position, rate, Infinity, true, clock);
      }
      tick();
      timer = window.setInterval(tick, 20);
      current.onPlay();
    } catch {
      stopSolo();
      error.textContent = 'Click audio unavailable.';
    }
  }

  function sync() {
    if (!current) return;
    const { track } = current;
    const playing = !!track?.playing;
    if (playing !== wasPlaying) {
      window.clearInterval(progressTimer);
      if (playing) progressTimer = window.setInterval(progress, 200);
      wasPlaying = playing;
      if (track && playing) {
        if (context) { withClick = true; stopSolo(); }
        withClick ??= track.clickEnabled;
        track.follow(withClick ? led : null);
      } else {
        track?.follow();
        led.textContent = '–';
      }
    }
    progress();
    if (track?.ready && (playing || (!adjusted && !context))) {
      percent = track.percent;
      adjusted = false;
    }
    const downloading = track?.download;
    play.hidden = !track;
    play.disabled = downloading ? downloading.disabled : !track?.ready;
    play.textContent = downloading ? '↓ Drive' : playing ? 'Ⅱ' : '▶';
    play.setAttribute('aria-label', downloading ? 'Load audio from Drive' : playing ? 'Pause track' : 'Play track');
    play.setAttribute('aria-pressed', String(playing));
    const ticking = playing ? !!withClick : !!context;
    click.setAttribute('aria-pressed', String(ticking));
    if (!ticking) led.textContent = '–';
    speed.textContent = percent + '%';
    const fixed = playing && !!track?.fixed;
    down.disabled = fixed || percent <= (track?.min ?? 50);
    up.disabled = fixed || percent >= (track?.max ?? 110);
  }

  play.onclick = () => {
    const track = current?.track;
    if (!track || !current) return;
    if (track.download) { track.download.click(); return; }
    if (!track.ready) return;
    if (!track.playing) {
      if (context) {
        stopSolo();
        withClick = true;
      }
      withClick ??= track.clickEnabled;
      track.follow(withClick ? led : null);
      if (adjusted && !track.fixed) track.setSpeed(percent);
      adjusted = false;
    }
    track.toggle();
    sync();
  };
  click.onclick = () => {
    const track = current?.track;
    if (track?.playing) {
      withClick = !withClick;
      track.follow(withClick ? led : null);
    } else if (context) {
      stopSolo();
      withClick = false;
    } else startSolo();
    sync();
  };

  function change(step: number) {
    if (!current) return;
    const { track } = current;
    if (track?.playing) {
      track.setSpeed(percent + step);
    } else {
      solo.retime(context);
      percent += step;
      adjusted = true;
    }
    sync();
  }
  down.onclick = () => change(-5);
  up.onclick = () => change(5);
  panel.onkeydown = e => e.stopPropagation();
  window.addEventListener('pagehide', () => { if (context) { stopSolo(); sync(); } });

  function close() {
    if (!current) return;
    window.clearInterval(progressTimer);
    scrubbing = false;
    current.track?.listen();
    current.track?.follow();
    stopSolo();
    current = undefined;
    drag = undefined;
    panel.hidden = true;
  }
  function open(config: ScorePractice) {
    current = config;
    percent = 100;
    withClick = undefined;
    adjusted = wasPlaying = false;
    panel.hidden = false;
    error.textContent = '';
    config.track?.listen(sync);
    sync();
    if (panel.style.left) move(panel.offsetLeft, panel.offsetTop);
  }
  return { open, close };
}
