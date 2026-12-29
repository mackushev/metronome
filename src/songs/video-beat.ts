import type { BeatSettings, Mix } from './backing';
import { bindBeatControls, createBeatPulse } from './media-beat';
import type { bindTransport } from './transport';

export function bindVideoBeat(transport: ReturnType<typeof bindTransport>) {
  const panel = document.getElementById('video-beat')!;
  const error = panel.querySelector<HTMLElement>('.track-error')!;
  const pulse = createBeatPulse(panel.querySelector<HTMLElement>('.track-pulse')!,
    document.getElementById('song-tools-toggle')!);
  const render = bindBeatControls(panel, transport.position, transport.duration, change);
  let context: AudioContext | undefined;
  let save: ((settings: BeatSettings) => void) | undefined;
  let mix: Mix;
  let playing = false;
  let rate = 1;
  let timer: number | undefined;
  let saveTimer: number | undefined;
  let sample: { time: number; at: number } | undefined;

  function reset() {
    sample = undefined;
    pulse.reset();
  }

  function tick() {
    const time = transport.position();
    const at = performance.now() / 1000;
    let now = time;
    if (playing && sample) {
      // The iframe can repeat a reading between updates. Interpolate briefly,
      // but never keep a free-running metronome over a stalled video.
      const elapsed = at - sample.at;
      const expected = sample.time + elapsed * rate;
      if (sample.time === time) {
        if (elapsed > 0.3) { pulse.reset(); return; }
        now = expected;
      } else if (time < sample.time || Math.abs(time - expected) > 0.12) pulse.reset();
    }
    if (sample?.time !== time) sample = { time, at };
    const end = transport.loop()?.b ?? (transport.duration() || Infinity);
    pulse.update(mix, now, rate, end, playing && now < end, context);
  }

  function run() {
    window.clearInterval(timer);
    if (!save || panel.hidden) return;
    tick();
    if (playing && (pulse.audible(mix) || mix.flash)) timer = window.setInterval(tick, 20);
  }

  function enableSound() {
    error.textContent = '';
    if (!pulse.audible(mix)) return;
    try {
      context ??= new AudioContext();
      if (context.state === 'suspended') void context.resume().catch(() => {
        if (save && pulse.audible(mix)) error.textContent = 'Tap Click again to enable audio.';
      });
    } catch { error.textContent = 'Click audio unavailable in this browser.'; }
  }

  function flush() {
    if (saveTimer === undefined) return;
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
    const { anchor, click, enabled, flash } = mix;
    save?.({ anchor, click, enabled, flash });
  }
  window.addEventListener('pagehide', flush);

  function change(patch: Partial<BeatSettings>) {
    if (!save) return;
    mix = { ...mix, ...patch };
    if (patch.anchor !== undefined || patch.enabled !== undefined) reset();
    if (patch.enabled !== undefined) enableSound();
    render(mix);
    run();
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(flush, 350);
  }

  function apply(value: Mix) {
    if (!save || saveTimer !== undefined) return;
    if ((Object.keys(mix) as (keyof Mix)[]).every(key => mix[key] === value[key])) return;
    reset();
    mix = value;
    render(mix);
    enableSound();
    run();
  }

  return {
    open(initial: Mix, persist: (value: BeatSettings) => void) {
      save = persist;
      mix = initial;
      render(mix);
      // Open the context while the song/variant selection is still a user gesture.
      enableSound();
    },
    ready() { panel.hidden = false; run(); },
    state(active: boolean) {
      if (active === playing) return;
      playing = active;
      reset();
      if (playing) enableSound();
      run();
    },
    rate(value: number) {
      if (rate === value) return;
      rate = value;
      sample = undefined;
      pulse.retime(context);
      run();
    },
    reset, apply,
    get clickEnabled() { return !!mix?.enabled; },
    follow(target?: HTMLElement | null) {
      if (!save) return;
      pulse.follow(target, mix);
      enableSound();
      run();
    },
    clear() {
      flush();
      save = undefined;
      pulse.follow();
      playing = false;
      rate = 1;
      window.clearInterval(timer);
      reset();
      panel.hidden = true;
      void context?.close();
      context = undefined;
    },
  };
}
