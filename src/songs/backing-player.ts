import { barBeat, beatAt, beatTime, type Backing, type Mix } from './backing';
import { bindBeatControls, createBeatPulse } from './media-beat';
import { clock } from './navigation';
import { coverImage } from './cover';
import type { SongLoop } from './model';
import type { VideoTransport } from './transport';

interface Events {
  state(code: number): void;
  ready(): void;
  toggle(): void;
  seek(value: number): void;
  loop(): SongLoop | undefined;
  save(mix: Mix): void;
  error(text: string): void;
}

export interface AudioPlayer extends VideoTransport {
  destroy(): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  setPlaybackRate(rate: number): void;
  applyMix(mix: Mix): void;
  readonly clickEnabled: boolean;
  follow(target?: HTMLElement | null): void;
}

function peaks(buffer: AudioBuffer) {
  const values = new Float32Array(Math.min(buffer.length, 2400));
  const size = buffer.length / values.length;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const samples = buffer.getChannelData(ch);
    for (let i = 0; i < values.length; i++) {
      let max = values[i];
      for (let k = Math.floor(i * size); k < Math.floor((i + 1) * size); k++) max = Math.max(max, Math.abs(samples[k]));
      values[i] = max;
    }
  }
  return values;
}

export function mountBacking(screen: HTMLElement, track: Backing, file: Blob, initial: Mix, events: Events, cover = track.cover): AudioPlayer {
  const template = document.querySelector<HTMLTemplateElement>('#backing-template')!;
  const root = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  screen.replaceChildren(root);
  const el = (name: string) => root.querySelector<HTMLElement>('.track-' + name)!;
  const wave = el('wave');
  const canvas = wave.querySelector('canvas')!;
  const seek = wave.querySelector('input')!;
  const play = el('play') as HTMLButtonElement;
  const pulse = createBeatPulse(el('pulse'));
  const time = el('time');
  const head = el('head');
  const level = root.querySelector<HTMLInputElement>('[data-mix=audio]')!;
  el('title').textContent = track.label;
  if (cover) el('header').prepend(coverImage(cover));
  el('album').textContent = track.album ?? '';
  el('cache').textContent = track.driveId ? 'Google Drive' : 'This browser';
  const audio = new Audio();
  const url = URL.createObjectURL(file);
  let mix = { ...initial };
  let samples: Float32Array | undefined;
  let context: AudioContext | undefined;
  let volume: GainNode | undefined;
  let disposed = false;
  let ready = false;
  let playing = false;
  let timer: number | undefined;
  let saveTimer: number | undefined;
  let lastLoop = '';
  let lastText = '';
  const duration = () => Number.isFinite(audio.duration) ? audio.duration : 0;
  const speed = () => mix.speed / 100;
  const renderBeat = bindBeatControls(root, () => audio.currentTime, duration, change);

  function draw() {
    const width = Math.round(wave.clientWidth * devicePixelRatio);
    const height = Math.round(wave.clientHeight * devicePixelRatio);
    const total = duration();
    if (!width || !height || !total) return;
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) return;
    const theme = getComputedStyle(root);
    const color = (prop: string) => theme.getPropertyValue('--' + prop).trim();
    const section = events.loop();
    const x = (seconds: number) => seconds / total * width;
    if (section) {
      g.fillStyle = color('trainer');
      g.globalAlpha = 0.18;
      g.fillRect(x(section.a), 0, x(section.b - section.a), height);
    }
    const spacing = x(60 / mix.bpm);
    const step = spacing >= 6 * devicePixelRatio ? 1 :
      mix.beats * Math.max(1, Math.ceil(5 * devicePixelRatio / (spacing * mix.beats)));
    const first = Math.ceil(beatAt(mix, 0) / step) * step;
    g.fillStyle = color('dim');
    for (let beat = first; beatTime(mix, beat) < total; beat += step) {
      const strong = !barBeat(mix, beat);
      g.globalAlpha = strong ? 0.55 : 0.22;
      g.fillRect(Math.round(x(beatTime(mix, beat))), 0, devicePixelRatio, height);
    }
    if (samples?.length) {
      g.fillStyle = color('accent');
      g.globalAlpha = 0.9;
      const bar = Math.max(2, Math.round(3 * devicePixelRatio));
      for (let i = 0; i < width; i += bar) {
        const a = Math.floor(i / width * samples.length);
        const b = Math.ceil((i + bar) / width * samples.length);
        let max = 0;
        for (let j = a; j < Math.min(b, samples.length); j++) max = Math.max(max, samples[j]);
        const h = Math.max(2, Math.sqrt(max) * height * 0.91);
        g.fillRect(i, (height - h) / 2, bar - 1, h);
      }
    }
    g.globalAlpha = 1;
    g.fillStyle = color('trainer');
    g.fillRect(x(mix.anchor), 0, 2 * devicePixelRatio, height);
  }

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
  observer?.observe(wave);

  async function decode() {
    try {
      // Downsample the preview only. Playback always uses the original file.
      const bytes = await file.arrayBuffer();
      if (disposed) return;
      const decoder = new OfflineAudioContext(1, 1, 11025);
      const decoded = await decoder.decodeAudioData(bytes);
      if (disposed) return;
      samples = peaks(decoded);
      draw();
    } catch {
      if (!disposed) el('error').textContent = 'Waveform unavailable. You can still seek and play.';
    }
  }

  function update(schedule = true) {
    if (disposed || !ready) return;
    const now = audio.currentTime;
    const section = events.loop();
    const key = section ? section.a + '/' + section.b : '';
    if (lastLoop !== key) {
      lastLoop = key;
      draw();
      pulse.reset();
    }
    const text = clock(now) + ' / ' + clock(duration());
    if (text !== lastText) {
      time.textContent = text;
      lastText = text;
      seek.value = String(now);
      seek.setAttribute('aria-valuetext', clock(now));
      head.style.left = 100 * now / duration() + '%';
    }
    pulse.update(mix, now, speed(), section?.b ?? duration(),
      schedule && playing && !audio.paused && !audio.seeking && audio.readyState >= 2, context);
  }

  function controls() {
    level.value = String(mix.audio);
    renderBeat(mix);
    if (audio.playbackRate !== speed()) audio.playbackRate = speed();
    if (volume) volume.gain.value = mix.audio / 100;
    draw();
    update();
  }

  function flush() {
    if (saveTimer === undefined) return;
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
    events.save({ ...mix });
  }
  window.addEventListener('pagehide', flush);

  function change(patch: Partial<Mix>) {
    const timing = Object.keys(patch).some(k => !['audio', 'click', 'flash', 'speed'].includes(k));
    if (timing) pulse.reset();
    else if (patch.speed !== undefined) pulse.retime(context);
    mix = { ...mix, ...patch };
    controls();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flush, 350);
  }

  function pause() {
    window.clearInterval(timer);
    timer = undefined;
    playing = false;
    audio.pause();
    pulse.reset();
    play.textContent = '▶';
    play.setAttribute('aria-label', 'Play audio');
    if (!disposed) { events.state(2); update(); }
  }

  function startAudio() {
    if (disposed || !playing) return;
    void audio.play().catch(error => {
      if (disposed || error?.name === 'AbortError') return;
      pause();
      el('error').textContent = 'Could not start playback. Tap Play to try again.';
    });
  }

  function start() {
    if (!ready || disposed || playing) return;
    if (!context) {
      context = new AudioContext();
      volume = context.createGain();
      volume.gain.value = mix.audio / 100;
      context.createMediaElementSource(audio).connect(volume).connect(context.destination);
    }
    void context.resume();
    if (audio.ended || audio.currentTime >= duration()) audio.currentTime = 0;
    playing = true;
    play.textContent = 'Ⅱ';
    play.setAttribute('aria-label', 'Pause audio');
    startAudio();
    timer = window.setInterval(update, 20);
    events.state(1);
    update();
  }

  level.oninput = () => change({ audio: level.valueAsNumber });
  play.onclick = events.toggle;
  renderBeat(mix);
  play.disabled = true;
  seek.oninput = () => events.seek(seek.valueAsNumber);
  audio.onloadedmetadata = () => {
    if (disposed || !duration()) return;
    ready = true;
    seek.max = String(duration());
    play.disabled = false;
    controls();
    events.ready();
    void decode();
  };
  audio.onwaiting = audio.onseeking = pulse.reset;
  audio.onseeked = () => { lastText = ''; update(); };
  audio.onpause = () => { if (!audio.ended && audio.paused && playing) pause(); };
  audio.onended = () => {
    if (disposed) return;
    if (events.loop()) {
      audio.currentTime = events.loop()!.a;
      pulse.reset();
      startAudio();
    } else { pause(); events.state(0); }
  };
  audio.onerror = () => { if (!disposed) events.error('This browser could not decode the audio file.'); };
  audio.preload = 'auto';
  audio.preservesPitch = true;
  audio.src = url;

  return {
    getCurrentTime: () => audio.currentTime,
    getDuration: duration,
    getPlaybackRate: speed,
    getAvailablePlaybackRates: () => Array.from({ length: 13 }, (_, i) => (50 + i * 5) / 100),
    setPlaybackRate: rate => change({ speed: Math.round(rate * 100) }),
    playVideo: start, pauseVideo: pause,
    seekTo(seconds) {
      pulse.reset();
      audio.currentTime = seconds;
      lastText = '';
      update(false);
    },
    isAudio: true,
    get clickEnabled() { return mix.enabled; },
    follow(target) { pulse.follow(target, mix); update(); },
    applyMix(value) {
      if (saveTimer !== undefined || (Object.keys(mix) as (keyof Mix)[]).every(k => mix[k] === value[k])) return;
      pulse.reset();
      mix = { ...value };
      controls();
    },
    destroy() {
      disposed = true;
      pause();
      window.removeEventListener('pagehide', flush);
      flush();
      observer?.disconnect();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      void context?.close();
    },
  };
}
