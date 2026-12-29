// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadSettings } from './state';

describe('smoke: the app mounts', () => {
  let audioTime = 0;
  beforeAll(async () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8');
    document.body.innerHTML = html.match(/<body>([\s\S]*)<\/body>/)![1];
    if (!('requestAnimationFrame' in globalThis) || typeof requestAnimationFrame !== 'function') {
      (globalThis as Record<string, unknown>).requestAnimationFrame = () => 0;
    }
    // Relative-URL content requests need a fixture in jsdom.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] })));
    // jsdom has no Web Audio — a minimal stub so previews triggered by clicks do not throw
    const audioParam = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
    (globalThis as Record<string, unknown>).AudioContext = class {
      get currentTime() { return audioTime; }
      destination = {};
      resume() {
        return Promise.resolve();
      }
      createGain() {
        return { gain: { ...audioParam }, connect: () => this.destination, disconnect() {} };
      }
      createOscillator() {
        return { type: '', frequency: { ...audioParam }, connect() {}, start() {}, stop() {} };
      }
      createBiquadFilter() {
        return { type: '', frequency: { ...audioParam }, Q: { ...audioParam }, connect() {} };
      }
      createBuffer(_ch: number, len: number) {
        return { getChannelData: () => new Float32Array(len) };
      }
      createBufferSource() {
        return { buffer: null, connect: () => ({ connect() {} }), start() {}, stop() {} };
      }
    };
    await import('./main');
  });

  it('ignores repeated Space keydown events when the key is held', () => {
    const play = document.getElementById('play')!;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', repeat: true }));
    expect(play.classList.contains('playing')).toBe(false);
  });

  it('the circle is rendered: 4 beats with the first one accented', () => {
    const beatDots = document.querySelectorAll('#circle .dot-beat');
    expect(beatDots.length).toBe(4);
    expect(beatDots[0].classList.contains('accent')).toBe(true);
  });

  it('shows the default BPM', () => {
    expect(document.getElementById('bpm-value')!.textContent).toBe('120');
  });

  it('shows a centered audio sync reset control', () => {
    const slider = document.getElementById('audio-offset-slider') as HTMLInputElement;
    const reset = document.getElementById('audio-offset-reset') as HTMLButtonElement;
    expect(slider.min).toBe('-0.6');
    expect(slider.max).toBe('0.6');
    expect(reset.textContent).toContain('reset');
  });

  it('calibrates highlight lead and lag and resets to zero', () => {
    const slider = document.getElementById('audio-offset-slider') as HTMLInputElement;
    const output = document.getElementById('audio-offset-value')!;
    for (const [value, label] of [['-0.4', 'highlight earlier'], ['0.4', 'highlight later']]) {
      slider.value = value;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(output.textContent).toContain(label);
      expect(Number(slider.value)).toBe(Number(value));
    }
    document.getElementById('audio-offset-reset')!.click();
    expect(Number(slider.value)).toBe(0);
    expect(output.textContent).toContain('in sync');
  });

  it('sound controls are built', () => {
    // The main-beat sound row offers the two click timbres plus the Voice count
    expect(document.querySelectorAll('#sound-seg .seg-btn').length).toBe(3);
    expect(document.querySelector('#sound-seg .seg-btn[data-value="voice"]')).not.toBeNull();
  });

  it('settings open from the top-bar menu and close with Escape', () => {
    const toggle = document.getElementById('settings-toggle') as HTMLButtonElement;
    const popup = document.getElementById('settings-popup') as HTMLDivElement;
    expect(popup.hidden).toBe(true);

    toggle.click();
    expect(popup.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(popup.querySelector('#practice-auth')?.textContent).toBe('Sign in with Google');
    expect(popup.querySelector('#practice-import')?.hasAttribute('hidden')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(popup.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('offers a session on Play and never counts unconfirmed playback', async () => {
    const play = document.getElementById('play')!;
    const count = document.getElementById('practice-today-count')!;
    expect(count.textContent).toBe('0 sessions');
    play.click();
    await Promise.resolve();
    const panel = document.getElementById('session-panel')!;
    expect(panel.hidden).toBe(false);
    document.getElementById('session-close')!.click();
    audioTime = 0.02;
    play.click();
    expect(count.textContent).toBe('0 sessions');
    play.click();
    await Promise.resolve();
    audioTime = 65.1;
    play.click();
    expect(panel.hidden).toBe(true);
    expect(count.textContent).toBe('0 sessions');
    expect(document.getElementById('practice-all')!.textContent).toBe('0s');
  });

  it('Speed trainer header enables, expands, disables and collapses the mode', () => {
    const toggle = document.getElementById('trainer-toggle') as HTMLButtonElement;
    const panel = document.getElementById('trainer-panel') as HTMLDivElement;
    expect(panel.classList.contains('collapsed')).toBe(true);

    toggle.click();
    expect(panel.classList.contains('collapsed')).toBe(false);

    toggle.click();
    expect(panel.classList.contains('collapsed')).toBe(true);
  });

  it('Gap Click is a separate collapsible panel with independent bar counts', () => {
    const toggle = document.getElementById('gap-toggle') as HTMLButtonElement;
    const panel = document.getElementById('gap-panel') as HTMLDivElement;
    expect(panel.classList.contains('collapsed')).toBe(true);
    expect(document.getElementById('gap-click-num')!.textContent).toBe('1');
    expect(document.getElementById('gap-bars-num')!.textContent).toBe('1');
    const random = document.getElementById('gap-random') as HTMLInputElement;
    expect(random.checked).toBe(false);
    expect(random.closest('.gap-header')).not.toBeNull();

    toggle.click();
    expect(panel.classList.contains('collapsed')).toBe(false);
    (document.getElementById('gap-click-inc') as HTMLButtonElement).click();
    (document.getElementById('gap-bars-inc') as HTMLButtonElement).click();
    expect(document.getElementById('gap-click-num')!.textContent).toBe('2');
    expect(document.getElementById('gap-bars-num')!.textContent).toBe('2');
    random.checked = true;
    random.dispatchEvent(new Event('change', { bubbles: true }));
    expect(random.checked).toBe(true);
    expect(document.getElementById('gap-then')!.textContent).toContain('random');

    // Speed Trainer remains independently controllable while Gap Click is on.
    const trainerToggle = document.getElementById('trainer-toggle') as HTMLButtonElement;
    trainerToggle.click();
    expect(panel.classList.contains('collapsed')).toBe(false);
    expect(document.getElementById('trainer-panel')!.classList.contains('collapsed')).toBe(false);
    trainerToggle.click();
    toggle.click();
  });

  it('has a hidden, non-rhythmic challenge cue for Gap Click playback', () => {
    const status = document.getElementById('gap-status') as HTMLDivElement;
    expect(status.hidden).toBe(true);
    expect(status.textContent).toContain('Gap');
    expect(status.textContent).toContain('Are you in my tempo?');
    expect((document.querySelector('.gap-face') as HTMLImageElement).src).toContain('gap-face.webp');
  });

  it('theme cards show visual choices and apply the selected theme', () => {
    const cards = document.querySelectorAll<HTMLButtonElement>('#theme-picker .theme-card');
    expect(cards.length).toBe(2);
    expect(cards[0].getAttribute('aria-checked')).toBe('true');
    expect(cards[0].querySelector('.theme-preview')).not.toBeNull();

    cards[1].click();
    expect(document.documentElement.dataset.theme).toBe('acid');
    expect(cards[1].getAttribute('aria-checked')).toBe('true');

    cards[0].click();
    expect(document.documentElement.dataset.theme).toBe('classic');
  });

  it('outer selectors: 8 dots per arc plus sector backdrops', () => {
    expect(document.querySelectorAll('#circle .sel-dot.sel-beats').length).toBe(8);
    expect(document.querySelectorAll('#circle .sel-dot.sel-subdiv').length).toBe(8);
    expect(document.querySelectorAll('#circle .sel-band').length).toBe(2);
  });

  it('tapping an outer dot sets the number of beats', () => {
    const hits = document.querySelectorAll('#circle .sel-hit');
    // the first 8 hit zones belong to the beats arc; take the sixth dot
    hits[5].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.querySelectorAll('#circle .dot-beat').length).toBe(6);
    expect(document.querySelectorAll('#circle .sel-dot.sel-beats.filled').length).toBe(6);
  });

  it('a tap on a beat dot cycles its state', () => {
    const dot = document.querySelectorAll('#circle .dot-beat')[1];
    dot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.querySelectorAll('#circle .dot-beat')[1].classList.contains('accent')).toBe(true);
  });

  it('the tempo dial is rendered as a jog wheel: rim, marker, grab zone and two ±1 buttons', () => {
    expect(document.querySelector('#circle .dial-rim')).not.toBeNull();
    expect(document.querySelector('#circle .dial-marker')).not.toBeNull();
    expect(document.querySelector('#circle .dial-hit')).not.toBeNull();
    expect(document.querySelectorAll('#circle .dial-arrow-btn').length).toBe(2);
  });

  it('clicks-vs-beats balance: 3 positions, soft selected by default', () => {
    const btns = document.querySelectorAll<HTMLButtonElement>('#balance-seg .balance-btn');
    expect(btns.length).toBe(3);
    expect(btns[0].classList.contains('selected')).toBe(true);
    btns[2].click();
    expect(btns[2].classList.contains('selected')).toBe(true);
    expect(btns[0].classList.contains('selected')).toBe(false);
  });

  it('the volume slider is bound to the settings', () => {
    const slider = document.getElementById('volume-slider') as HTMLInputElement;
    expect(slider.value).toBe('80');
    slider.value = '40';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(slider.value).toBe('40');
  });

  it('tempo is displayed correctly', () => {
    expect(document.getElementById('bpm-value')!.textContent).toBe('120');
  });

  it('Space on an interactive control does not also toggle playback', () => {
    const icon = document.querySelector('.icon-play')!;
    const before = icon.textContent;
    document.getElementById('t0-step-inc')!.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Space', bubbles: true }),
    );
    expect(icon.textContent).toBe(before);
  });

  it('beat bar: one rectangle per beat, a tap cycles its state', () => {
    const beats = document.querySelectorAll('#circle .dot-beat').length;
    let cells = document.querySelectorAll('#beat-bar .beat-cell');
    expect(cells.length).toBe(beats);
    cells[2].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    cells = document.querySelectorAll('#beat-bar .beat-cell');
    expect(cells[2].classList.contains('accent')).toBe(true);
  });

  it('exercises are off by default, so the beat bar is visible', () => {
    expect((document.getElementById('beat-bar') as HTMLElement).hidden).toBe(false);
    expect((document.getElementById('exercise-view') as HTMLElement).hidden).toBe(true);
    expect(document.getElementById('app')!.classList.contains('mode-metronome')).toBe(true);
  });

  it('the Exercises pill reshapes the page: sheet shown, beat bar hidden', () => {
    (document.getElementById('mode-exercises') as HTMLButtonElement).click();
    expect((document.getElementById('exercise-view') as HTMLElement).hidden).toBe(false);
    expect((document.getElementById('beat-bar') as HTMLElement).hidden).toBe(true);
    expect(document.getElementById('app')!.classList.contains('mode-exercises')).toBe(true);
    // back to the metronome
    (document.getElementById('mode-metronome') as HTMLButtonElement).click();
    expect((document.getElementById('beat-bar') as HTMLElement).hidden).toBe(false);
  });

  it('hides Polyrhythm by default and respects the Settings toggle during playback and navigation', () => {
    const tab = document.querySelector<HTMLButtonElement>('#mode-polyrhythm')!;
    const checkbox = document.querySelector<HTMLInputElement>('#settings-popup #show-polyrhythm')!;
    const play = document.getElementById('play')!;
    const settings = document.getElementById('settings-toggle')!;
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    try {
      expect(checkbox.checked).toBe(false);
      expect(tab.hidden).toBe(true);
      data.set('metronome-settings-v1', JSON.stringify({ bpm: 105 }));
      expect(loadSettings()).toMatchObject({ bpm: 105, showPolyrhythm: false });
      settings.click();
      checkbox.click();
      settings.click();
      expect(checkbox.checked).toBe(true);
      expect(tab.hidden).toBe(false);
      tab.click();
      play.click();
      expect(play.classList.contains('playing')).toBe(true);
      settings.click();
      checkbox.click();
      expect(tab.hidden).toBe(true);
      expect(loadSettings()).toMatchObject({ showPolyrhythm: false, mode: 'metronome' });
      expect(play.classList.contains('playing')).toBe(false);
      expect(location.pathname).toBe('/');
      expect(document.querySelector('#circle .dot-poly')).toBeNull();
      history.pushState({ mode: 'polyrhythm' }, '', '/polyrhythm');
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      expect(location.pathname).toBe('/');
      expect(document.getElementById('mode-metronome')!.classList.contains('selected')).toBe(true);
      checkbox.click();
      expect(tab.hidden).toBe(false);
      expect(loadSettings().showPolyrhythm).toBe(true);
      settings.click();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  function openPolyrhythm() {
    const tab = document.getElementById('mode-polyrhythm')!;
    if (tab.hidden) document.getElementById('show-polyrhythm')!.click();
    tab.click();
  }

  it('the Polyrhythm pill shows the base ring plus voice rings and hides the beat bar', () => {
    openPolyrhythm();
    expect(document.getElementById('app')!.classList.contains('mode-polyrhythm')).toBe(true);
    expect((document.getElementById('beat-bar') as HTMLElement).hidden).toBe(true);
    // base meter ticks (the beat count carries over from metronome mode) + voices 3,4,3,2
    expect(document.querySelectorAll('#circle .dot-beat').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('#circle .dot-poly-v0').length).toBe(3);
    expect(document.querySelectorAll('#circle .dot-poly-v1').length).toBe(4);
    expect(document.querySelectorAll('#circle .dot-poly-v3').length).toBe(2);
    // back to the metronome removes the voice rings
    (document.getElementById('mode-metronome') as HTMLButtonElement).click();
    expect(document.querySelectorAll('#circle .dot-poly').length).toBe(0);
    expect((document.getElementById('beat-bar') as HTMLElement).hidden).toBe(false);
  });

  it('a voice pulse stepper changes that voice ring', () => {
    openPolyrhythm();
    const row0 = document.querySelectorAll('#poly-voices .poly-voice')[0];
    const [dec, inc] = row0.querySelectorAll<HTMLButtonElement>('.poly-voice-pulses .btn');
    inc.click();
    expect(row0.querySelector('.trainer-num')!.textContent).toBe('4');
    expect(document.querySelectorAll('#circle .dot-poly-v0').length).toBe(4);
    dec.click();
    expect(row0.querySelector('.trainer-num')!.textContent).toBe('3');
    expect(document.querySelectorAll('#circle .dot-poly-v0').length).toBe(3);
    (document.getElementById('mode-metronome') as HTMLButtonElement).click();
  });

  it('tapping a voice on/off dot disables and re-enables the whole voice', () => {
    openPolyrhythm();
    const row0 = document.querySelectorAll('#poly-voices .poly-voice')[0];
    const toggle = row0.querySelector('.poly-voice-dot') as HTMLButtonElement;
    toggle.click();
    expect(toggle.classList.contains('off')).toBe(true);
    expect(row0.classList.contains('disabled')).toBe(true);
    expect(document.querySelectorAll('#circle .dot-poly-v0.disabled').length).toBeGreaterThan(0);
    toggle.click();
    expect(toggle.classList.contains('off')).toBe(false);
    expect(document.querySelectorAll('#circle .dot-poly-v0.disabled').length).toBe(0);
    (document.getElementById('mode-metronome') as HTMLButtonElement).click();
  });

  it('tapping a voice dot mutes only that single pulse', () => {
    openPolyrhythm();
    let dots = document.querySelectorAll('#circle .dot-poly-v1');
    dots[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    dots = document.querySelectorAll('#circle .dot-poly-v1');
    expect(dots[1].classList.contains('muted')).toBe(true);
    expect(dots[0].classList.contains('muted')).toBe(false);
    dots[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    dots = document.querySelectorAll('#circle .dot-poly-v1');
    expect(dots[1].classList.contains('muted')).toBe(false);
    (document.getElementById('mode-metronome') as HTMLButtonElement).click();
  });

  it('trainer: every button updates the displayed value', () => {
    const incBtn = document.getElementById('t0-delta-inc') as HTMLButtonElement;
    const decBtn = document.getElementById('t0-delta-dec') as HTMLButtonElement;
    const num = document.getElementById('t0-delta-num')!;
    // default is 30; tap +15s
    incBtn.click();
    expect(num.textContent).toBe('45');
    // tap −15s
    decBtn.click();
    expect(num.textContent).toBe('30');
  });

  it('scrubs trainer numbers by one, including unlimited targets and both stages', () => {
    const move = (el: HTMLElement, type: string, y: number) =>
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY: y, button: 0 }));
    for (const stage of ['t0', 't1']) {
      const max = document.getElementById(`${stage}-max-num`)!;
      const bpm = Number(document.getElementById('bpm-value')!.textContent);
      expect(max.textContent).toBe('∞');
      move(max, 'pointerdown', 100);
      move(max, 'pointermove', 92);
      expect(max.textContent).toBe(String(bpm + 1));
      move(max, 'pointermove', 84);
      expect(max.textContent).toBe(String(bpm + 2));
      move(max, 'pointermove', 92);
      expect(max.textContent).toBe(String(bpm + 1));
      move(max, 'pointerup', 92);
      expect(max.classList.contains('scrubbing')).toBe(false);
      if (stage === 't0') (document.getElementById('trainer-add-stage')! as HTMLButtonElement).click();
    }
    (document.getElementById('trainer-remove-stage')! as HTMLButtonElement).click();
    (document.getElementById('t0-max-clear')! as HTMLButtonElement).click();
    const every = document.getElementById('t0-delta-num')!;
    move(every, 'pointerdown', 100);
    move(every, 'pointermove', 92);
    expect(every.textContent).toBe('30');
    move(every, 'pointermove', 100);
    move(every, 'pointerup', 100);
    expect(every.textContent).toBe('30');
  });

  it('uses the same scrub surface for the dial and settings, with coarse buttons excluded', () => {
    for (const id of ['center', 't0-max-num', 't1-max-num', 'ex-delta-num']) {
      expect(document.getElementById(id)!.classList.contains('number-scrubber')).toBe(true);
    }
    expect(document.querySelector('button.number-scrubber')).toBeNull();
    for (const id of ['bpm-value', 't0-delta-num', 't0-step-num', 't1-delta-num', 't1-step-num']) {
      expect(document.getElementById(id)!.classList.contains('number-scrubber')).toBe(false);
    }
    const value = document.getElementById('bpm-value')!;
    const surface = document.getElementById('center')!;
    const before = Number(value.textContent);
    surface.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientY: 100 }));
    surface.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientY: 92 }));
    expect(value.textContent).toBe(String(before + 1));
    surface.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
    surface.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientY: 84 }));
    expect(value.textContent).toBe(String(before + 1));
  });

  it('tapping a subdivision dot mutes only that single ghost click', () => {
    // Use the circle arc selector to turn on subdivisions (2nd dot = value 2)
    const subdivDots = document.querySelectorAll('#circle .sel-hit');
    // The last 8 hit zones belong to the subdiv arc
    const subdiv2Hit = subdivDots[subdivDots.length - 7]; // 2nd subdiv dot (value=2)
    subdiv2Hit.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    let subs = document.querySelectorAll('#circle .dot-sub');
    expect(subs.length).toBeGreaterThan(1);
    subs[0].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    subs = document.querySelectorAll('#circle .dot-sub');
    expect(subs[0].classList.contains('muted')).toBe(true);
    expect(subs[1].classList.contains('muted')).toBe(false);
    subs[0].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    subs = document.querySelectorAll('#circle .dot-sub');
    expect(subs[0].classList.contains('muted')).toBe(false);
  });

  it('the audio notice is hidden by default', () => {
    expect((document.getElementById('audio-notice') as HTMLElement).hidden).toBe(true);
  });

  it('dial arrows nudge the tempo by ±1', () => {
    const hits = document.querySelectorAll('#circle .dial-arrow-hit');
    const before = Number(document.getElementById('bpm-value')!.textContent);
    hits[1].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.getElementById('bpm-value')!.textContent).toBe(String(before + 1));
    hits[0].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.getElementById('bpm-value')!.textContent).toBe(String(before));
  });
});
