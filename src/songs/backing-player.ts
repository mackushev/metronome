import { barBeat, beatAt, beatTime, snapTime, type Backing, type Mix } from './backing';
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
  const pulse = el('pulse');
  const time = el('time');
  const head = el('head');
  const fields = root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-mix]');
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
  let countTimer: number | undefined;
  let countEnd = 0;
  let saveTimer: number | undefined;
  let lastBeat: number | undefined;
  let lastLoop = '';
  let lastText = '';
  let flashUntil = 0;
  const clicks = new Set<OscillatorNode>();
  const duration = () => Number.isFinite(audio.duration) ? audio.duration : 0;
  const speed = () => mix.speed / 100;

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

  function cancelClicks() {
    for (const node of clicks) node.stop();
    clicks.clear();
    lastBeat = undefined;
    flashUntil = 0;
    pulse.classList.remove('lit');
  }

  function click(at: number, strong: boolean) {
    if (!context || mix.click === 0) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = strong ? 1550 : 975;
    gain.gain.setValueAtTime(mix.click / 100 * (strong ? 0.44 : 0.32), at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.042);
    oscillator.connect(gain).connect(context.destination);
    oscillator.onended = () => { clicks.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
    clicks.add(oscillator);
    oscillator.start(at);
    oscillator.stop(at + 0.046);
  }

  function update(schedule = true) {
    if (disposed || !ready) return;
    const now = audio.currentTime;
    const section = events.loop();
    const key = section ? section.a + '/' + section.b : '';
    if (lastLoop !== key) {
      lastLoop = key;
      draw();
      if (countTimer === undefined) cancelClicks();
    }
    const inCount = countTimer !== undefined && context;
    const text = clock(now) + ' / ' + clock(duration());
    if (text !== lastText) {
      time.textContent = text;
      lastText = text;
      seek.value = String(now);
      seek.setAttribute('aria-valuetext', clock(now));
      head.style.left = 100 * now / duration() + '%';
    }
    const beat = beatAt(mix, now);
    const index = Math.floor(beat + 0.00001);
    const pulseIndex = inCount ? Math.floor((inCount.currentTime - countEnd) * speed() * mix.bpm / 60) : index;
    const number = barBeat(mix, pulseIndex) + 1;
    if (pulse.textContent !== String(number)) pulse.textContent = String(number);
    if (schedule && context && playing && !inCount && !audio.paused && !audio.seeking && audio.readyState >= 2) {
      // Rebase on media time every tick. Never carry a forecast across a seek or a rate change.
      const next = lastBeat === undefined ? Math.ceil(beat - 0.045 * speed() * mix.bpm / 60) : lastBeat + 1;
      const when = beatTime(mix, next);
      const delta = (when - now) / speed();
      if (delta <= 0.075 && when < (section?.b ?? duration()) - 0.0001) {
        if (delta >= -0.05 && mix.enabled) click(context.currentTime + Math.max(0, delta), !barBeat(mix, next));
        lastBeat = delta < -0.05 ? Math.floor(beat) : next;
      }
    }
    const phase = inCount ? (inCount.currentTime - countEnd) * speed() * mix.bpm / 60 : beat;
    if ((inCount || (mix.flash && playing && !audio.paused)) && phase - Math.floor(phase) < 0.095 * mix.bpm * speed() / 60) {
      flashUntil = performance.now() + 30;
    }
    pulse.classList.toggle('lit', performance.now() < flashUntil);
    pulse.classList.toggle('strong', number === 1);
  }

  function controls() {
    for (const field of fields) field.value = String(mix[field.dataset.mix as keyof Mix]);
    el('offset').textContent = mix.anchor.toFixed(3) + ' s';
    el('click').setAttribute('aria-pressed', String(mix.enabled));
    el('flash').setAttribute('aria-pressed', String(mix.flash));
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
    if (countTimer !== undefined) pause();
    const timing = Object.keys(patch).some(k => !['audio', 'click', 'flash', 'snap', 'count'].includes(k));
    if (timing) cancelClicks();
    mix = { ...mix, ...patch };
    controls();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flush, 350);
  }

  function pause() {
    window.clearTimeout(countTimer);
    window.clearInterval(timer);
    timer = countTimer = undefined;
    playing = false;
    audio.pause();
    cancelClicks();
    play.textContent = '▶';
    play.setAttribute('aria-label', 'Play audio');
    if (!disposed) { events.state(2); update(); }
  }

  function startAudio() {
    countTimer = undefined;
    if (disposed || !playing) return;
    void audio.play().catch(error => {
      if (disposed || error?.name === 'AbortError') return;
      pause();
      el('error').textContent = 'Could not start playback. Tap Play or try without count-in.';
    });
  }

  function start(restart = false) {
    if (restart && playing && mix.count) pause();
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
    const count = mix.count * mix.beats;
    if (count) {
      const first = context.currentTime + 0.04;
      const period = 60 / mix.bpm / speed();
      for (let i = 0; i < count; i++) click(first + i * period, i % mix.beats === 0);
      countEnd = first + count * period;
      countTimer = window.setTimeout(startAudio, (countEnd - context.currentTime) * 1000);
    } else startAudio();
    timer = window.setInterval(update, 20);
    events.state(1);
    update();
  }

  function shift(value: number) {
    change({ anchor: Math.max(0, Math.min(duration(), Math.round(value * 1000) / 1000)) });
  }
  for (const field of fields) {
    const key = field.dataset.mix!;
    const handler = () => {
      if (!field.checkValidity() || !field.value) { controls(); return; }
      change({ [key]: key === 'snap' ? field.value : Number(field.value) });
    };
    if (field.type === 'range') field.oninput = handler;
    else field.onchange = handler;
  }
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-shift]')) {
    button.onclick = () => shift(mix.anchor + Number(button.dataset.shift));
  }
  el('set').onclick = () => shift(audio.currentTime);
  el('click').onclick = () => change({ enabled: !mix.enabled });
  el('flash').onclick = () => change({ flash: !mix.flash });
  play.onclick = events.toggle;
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
  audio.onwaiting = audio.onseeking = () => {
    // A seek to the beginning of a loop can complete during the count-in.
    if (countTimer === undefined) cancelClicks();
  };
  audio.onseeked = () => { lastText = ''; update(); };
  audio.onpause = () => { if (!audio.ended && audio.paused && playing && countTimer === undefined) pause(); };
  audio.onended = () => {
    if (disposed) return;
    if (events.loop()) {
      audio.currentTime = events.loop()!.a;
      cancelClicks();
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
      if (countTimer !== undefined) pause();
      cancelClicks();
      audio.currentTime = seconds;
      lastText = '';
      // Wait until seeked or the next tick to avoid an extra beat before a count-in.
      update(false);
    },
    snap: value => snapTime(mix, value, duration()),
    applyMix(value) {
      if (saveTimer !== undefined || (Object.keys(mix) as (keyof Mix)[]).every(k => mix[k] === value[k])) return;
      if (countTimer !== undefined) pause();
      cancelClicks();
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
