import { barBeat, beatAt, beatTime, type BeatSettings, type Mix } from './backing';

// Both players use original media seconds for the downbeat, even when slowed down.
export function bindBeatControls(root: HTMLElement, position: () => number, duration: () => number,
  change: (patch: Partial<BeatSettings>) => void) {
  const part = (name: string) => root.querySelector<HTMLElement>('.track-' + name)!;
  const template = document.querySelector<HTMLTemplateElement>('#track-anchor-template')!;
  part('alignment').replaceChildren(template.content.cloneNode(true));
  const click = part('click'), flash = part('flash'), offset = part('offset');
  const volume = root.querySelector<HTMLInputElement>('[data-mix=click]')!;
  let current: Mix;
  function shift(value: number) {
    const limit = duration() || Infinity;
    change({ anchor: Math.max(0, Math.min(limit, Math.round(value * 1000) / 1000)) });
  }
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-shift]')) {
    button.onclick = () => shift(current.anchor + Number(button.dataset.shift));
  }
  part('set').onclick = () => shift(position());
  click.onclick = () => change({ enabled: !current.enabled });
  flash.onclick = () => change({ flash: !current.flash });
  volume.oninput = () => change({ click: volume.valueAsNumber });
  return (mix: Mix) => {
    current = mix;
    offset.textContent = mix.anchor.toFixed(3) + ' s';
    click.setAttribute('aria-pressed', String(mix.enabled));
    flash.setAttribute('aria-pressed', String(mix.flash));
    volume.value = String(mix.click);
  };
}

export function createBeatPulse(pulse: HTMLElement, indicator?: HTMLElement) {
  let lastBeat: number | undefined;
  let flashUntil = 0;
  const clicks = new Set<OscillatorNode>();

  function reset() {
    for (const node of clicks) node.stop();
    clicks.clear();
    lastBeat = undefined;
    flashUntil = 0;
    pulse.classList.remove('lit');
    indicator?.classList.remove('lit', 'strong');
  }

  function click(context: AudioContext, level: number, at: number, strong: boolean) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = strong ? 1550 : 975;
    gain.gain.setValueAtTime(level / 100 * (strong ? 0.44 : 0.32), at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.042);
    oscillator.connect(gain).connect(context.destination);
    oscillator.onended = () => { clicks.delete(oscillator); oscillator.disconnect(); gain.disconnect(); };
    clicks.add(oscillator);
    oscillator.start(at);
    oscillator.stop(at + 0.046);
  }

  function update(mix: Mix, now: number, rate: number, end: number, playing: boolean, context?: AudioContext) {
    const beat = beatAt(mix, now);
    const index = Math.floor(beat + 0.00001);
    const number = barBeat(mix, index) + 1;
    if (pulse.textContent !== String(number)) pulse.textContent = String(number);
    if (playing && context && mix.enabled && mix.click) {
      // Schedule only the next beat, with a short lookahead bounded by the current loop.
      const next = lastBeat === undefined ? Math.ceil(beat - 0.045 * rate * mix.bpm / 60) : lastBeat + 1;
      const when = beatTime(mix, next);
      const delta = (when - now) / rate;
      if (delta <= 0.075 && when < end - 0.0001) {
        if (delta >= -0.05) click(context, mix.click, context.currentTime + Math.max(0, delta), !barBeat(mix, next));
        lastBeat = delta < -0.05 ? Math.floor(beat) : next;
      }
    }
    if (mix.flash && playing && beat - Math.floor(beat) < 0.095 * mix.bpm * rate / 60) {
      flashUntil = performance.now() + 30;
    }
    const lit = mix.flash && playing && performance.now() < flashUntil;
    pulse.classList.toggle('lit', lit);
    pulse.classList.toggle('strong', number === 1);
    indicator?.classList.toggle('lit', lit);
    indicator?.classList.toggle('strong', lit && number === 1);
  }
  return { update, reset };
}
