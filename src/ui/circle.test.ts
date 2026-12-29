// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, type Settings } from '../state';
import { CircleView, normalizeDeltaDeg, type CircleCallbacks } from './circle';

const SVG_NS = 'http://www.w3.org/2000/svg';

function makeSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 360 360');
  document.body.appendChild(svg);
  return svg;
}

function noopCallbacks(): CircleCallbacks {
  return {
    onBeatClick: vi.fn(),
    dial: { start: () => 120, change: vi.fn(), step: vi.fn() },
    onBeatsSelect: vi.fn(),
    onSubdivSelect: vi.fn(),
    onSubToggle: vi.fn(),
    onPolyToggle: vi.fn(),
  };
}

// ---- normalizeDeltaDeg (pure function) ----

describe('normalizeDeltaDeg', () => {
  it('returns 0 for 0', () => {
    expect(normalizeDeltaDeg(0)).toBe(0);
  });

  it('returns small positive deltas as-is', () => {
    expect(normalizeDeltaDeg(45)).toBe(45);
  });

  it('returns small negative deltas as-is', () => {
    expect(normalizeDeltaDeg(-90)).toBe(-90);
  });

  it('wraps +270 to -90 (shortest path)', () => {
    expect(normalizeDeltaDeg(270)).toBe(-90);
  });

  it('wraps -270 to +90', () => {
    expect(normalizeDeltaDeg(-270)).toBe(90);
  });

  it('wraps exactly 180 to 180', () => {
    expect(normalizeDeltaDeg(180)).toBe(180);
  });

  it('wraps exactly -180 to 180 (open left, closed right)', () => {
    expect(normalizeDeltaDeg(-180)).toBe(180);
  });

  it('wraps full turns to 0', () => {
    expect(normalizeDeltaDeg(360)).toBe(0);
    expect(normalizeDeltaDeg(-360)).toBe(-0);
  });

  it('wraps multi-turn values correctly', () => {
    expect(normalizeDeltaDeg(360 + 45)).toBe(45);
    expect(normalizeDeltaDeg(-360 - 90)).toBe(-90);
  });
});

// ---- CircleView ----

describe('CircleView', () => {
  let svg: SVGSVGElement;
  let callbacks: CircleCallbacks;
  let circle: CircleView;
  let settings: Settings;

  beforeEach(() => {
    svg = makeSvg();
    callbacks = noopCallbacks();
    circle = new CircleView(svg, callbacks);
    settings = defaultSettings();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  describe('render (metronome mode)', () => {
    it('creates beat dots for 4/4 with subdivision=1', () => {
      circle.render(settings);
      const dots = svg.querySelectorAll('.dot-beat');
      expect(dots.length).toBe(4);
    });

    it('creates subdivision dots when subdivision > 1', () => {
      settings.subdivision = 2;
      circle.render(settings);
      const beatDots = svg.querySelectorAll('.dot-beat');
      const subDots = svg.querySelectorAll('.dot-sub');
      expect(beatDots.length).toBe(4);
      expect(subDots.length).toBe(4); // 4 beats × 2 subs, 4 are beat dots, 4 are sub dots
    });

    it('creates quiet click subsectors only when subdivisions exist', () => {
      circle.render(settings);
      expect(svg.querySelectorAll('.click-subsector').length).toBe(0);

      settings.subdivision = 3;
      circle.render(settings);
      expect(svg.querySelectorAll('.click-subsector').length).toBe(8);
    });

    it('smoothly flows into and out of the subdivision click sector', () => {
      settings.subdivision = 2;
      circle.render(settings);
      const sector = svg.querySelector('.click-subsector[data-tick-index="1"]') as SVGPathElement;

      circle.tick({ beatIndex: 0, subIndex: 0, fraction: 0.5 });
      expect(Number(sector.style.opacity)).toBeGreaterThan(0);

      circle.tick({ beatIndex: 0, subIndex: 1, fraction: 0 });
      expect(Number(sector.style.opacity)).toBeGreaterThan(0);
      const peak = Number(sector.style.opacity);

      circle.tick({ beatIndex: 0, subIndex: 1, fraction: 0.5 });
      expect(Number(sector.style.opacity)).toBeLessThan(peak);

      circle.tick({ beatIndex: 1, subIndex: 0, fraction: 0 });
      expect(Number(sector.style.opacity)).toBe(0);
    });

    it('disables the flowing subsector when clicks are too frequent', () => {
      settings.bpm = 300;
      settings.subdivision = 8;
      circle.render(settings);
      const sector = svg.querySelector('.click-subsector[data-tick-index="1"]') as SVGPathElement;

      circle.tick({ beatIndex: 0, subIndex: 0, fraction: 0.75 });
      expect(Number(sector.style.opacity)).toBe(0);
    });

    it('changes dot count when beats change', () => {
      circle.render(settings); // 4 beats
      settings.beats = 6;
      settings.beatStates = ['accent', 'normal', 'normal', 'normal', 'normal', 'normal'];
      circle.render(settings);
      expect(svg.querySelectorAll('.dot-beat').length).toBe(6);
    });

    it('applies accent class to the first beat by default', () => {
      circle.render(settings);
      const beatDots = svg.querySelectorAll('.dot-beat');
      expect(beatDots[0]?.classList.contains('accent')).toBe(true);
    });

    it('applies mute class to muted beats', () => {
      settings.beatStates = ['mute', 'normal', 'normal', 'normal'];
      circle.render(settings);
      const beatDots = svg.querySelectorAll('.dot-beat');
      expect(beatDots[0]?.classList.contains('mute')).toBe(true);
    });

    it('applies muted class to muted subdivision dots', () => {
      settings.subdivision = 2;
      settings.mutedSubs = ['0-1']; // beat 0, sub 1 muted
      circle.render(settings);
      const subDots = svg.querySelectorAll('.dot-sub');
      // The first sub dot (beat 0, sub 1) should be muted
      expect(subDots[0]?.classList.contains('muted')).toBe(true);
    });
  });

  describe('tick (animation)', () => {
    it('sets active class on the correct dot', () => {
      circle.render(settings);
      circle.tick({ beatIndex: 0, subIndex: 0, fraction: 0 });
      const dots = svg.querySelectorAll('.dot');
      expect(dots[0]?.classList.contains('active')).toBe(true);
    });

    it('removes active class on null (stopped)', () => {
      circle.render(settings);
      circle.tick({ beatIndex: 1, subIndex: 0, fraction: 0 });
      circle.tick(null);
      const activeDots = svg.querySelectorAll('.dot.active');
      expect(activeDots.length).toBe(0);
    });

    it('builds one sector wedge per beat', () => {
      circle.render(settings); // 4 beats
      expect(svg.querySelectorAll('.sector').length).toBe(4);
    });

    it('lights the current beat sector fully and the next one partially', () => {
      circle.render(settings);
      circle.tick({ beatIndex: 0, subIndex: 0, fraction: 0.5 });
      const sectors = svg.querySelectorAll('.sector') as NodeListOf<SVGElement>;
      // Current beat is full; the upcoming beat leads ahead; the rest stay dark.
      expect(Number(sectors[0].style.opacity)).toBeGreaterThan(0);
      expect(Number(sectors[1].style.opacity)).toBeGreaterThan(0);
      expect(Number(sectors[2].style.opacity)).toBe(0);
      expect(Number(sectors[0].style.opacity)).toBeGreaterThan(Number(sectors[1].style.opacity));
    });

    it('clears all sectors when stopped', () => {
      circle.render(settings);
      circle.tick({ beatIndex: 1, subIndex: 0, fraction: 0.5 });
      circle.tick(null);
      const sectors = svg.querySelectorAll('.sector') as NodeListOf<SVGElement>;
      sectors.forEach((s) => expect(Number(s.style.opacity)).toBe(0));
    });
  });

  describe('renderPoly (polyrhythm mode)', () => {
    it('creates a base ring plus one dot ring per voice', () => {
      circle.renderPoly(settings); // base 4 beats; voices 3,4,3,2
      expect(svg.querySelectorAll('.dot-beat').length).toBe(settings.beats);
      expect(svg.querySelectorAll('.dot-poly-v0').length).toBe(3);
      expect(svg.querySelectorAll('.dot-poly-v1').length).toBe(4);
      expect(svg.querySelectorAll('.dot-poly-v2').length).toBe(3);
      expect(svg.querySelectorAll('.dot-poly-v3').length).toBe(2);
    });

    it('rebuilds when a voice pulse count changes', () => {
      circle.renderPoly(settings);
      settings.polyrhythm.voices[0].pulses = 5;
      circle.renderPoly(settings);
      expect(svg.querySelectorAll('.dot-poly-v0').length).toBe(5);
    });

    it('marks muted pulses in a voice', () => {
      settings.polyrhythm.voices[0].muted = [1];
      circle.renderPoly(settings);
      const dots = svg.querySelectorAll('.dot-poly-v0');
      expect(dots[1]?.classList.contains('muted')).toBe(true);
      expect(dots[0]?.classList.contains('muted')).toBe(false);
    });

    it('adds ghost subdivision dots to the base ring', () => {
      settings.subdivision = 2;
      circle.renderPoly(settings);
      // base = beats(4) × subdivision(2): 4 beat dots + 4 ghost sub dots
      expect(svg.querySelectorAll('.dot-beat').length).toBe(4);
      expect(svg.querySelectorAll('.dot-sub').length).toBe(4);
    });

    it('marks a disabled voice ring', () => {
      settings.polyrhythm.voices[0].enabled = false;
      circle.renderPoly(settings);
      const dots = svg.querySelectorAll('.dot-poly-v0');
      expect(dots[0]?.classList.contains('disabled')).toBe(true);
    });
  });

  describe('polyTick (polyrhythm animation)', () => {
    it('reflashes a single-pulse voice at each new bar', () => {
      vi.useFakeTimers();
      try {
        settings.polyrhythm.voices[0].pulses = 1;
        circle.renderPoly(settings);
        const voice = svg.querySelector('.dot-poly-v0')!;
        const readout = { phase: 0, base: 0, voices: [0, -1, -1, -1] };
        circle.polyTick(readout);
        vi.advanceTimersByTime(180);
        circle.polyTick({ ...readout, phase: 0.96 });
        expect(voice.classList.contains('active')).toBe(false);
        circle.polyTick(readout);
        expect(voice.classList.contains('active')).toBe(true);
      } finally { vi.useRealTimers(); }
    });

    it('highlights base + voice dots and shows the needle', () => {
      circle.renderPoly(settings);
      circle.polyTick({ phase: 0, base: 0, voices: [1, -1, -1, -1] });
      expect(svg.querySelectorAll('.dot-beat')[0]?.classList.contains('active')).toBe(true);
      expect(svg.querySelectorAll('.dot-poly-v0')[1]?.classList.contains('active')).toBe(true);
      const needle = svg.querySelector('.needle') as SVGElement;
      expect(needle?.style.visibility).toBe('visible');
    });

    it('hides everything on null (stopped)', () => {
      circle.renderPoly(settings);
      circle.polyTick({ phase: 0, base: 0, voices: [0, 1, 0, 0] });
      circle.polyTick(null);
      const needle = svg.querySelector('.needle') as SVGElement;
      expect(needle?.style.visibility).toBe('hidden');
    });

    it('fades out a voice dot after POLY_HIGHLIGHT_MS', () => {
      vi.useFakeTimers();
      circle.renderPoly(settings);
      circle.polyTick({ phase: 0, base: -1, voices: [2, -1, -1, -1] });
      const dots = svg.querySelectorAll('.dot-poly-v0');
      expect(dots[2]?.classList.contains('active')).toBe(true);
      vi.advanceTimersByTime(150);
      expect(dots[2]?.classList.contains('active')).toBe(false);
      vi.useRealTimers();
    });
  });

  describe('tempo dial drag lifecycle', () => {
    function startDrag(): { hit: Element; wheel: Element } {
      circle.render(settings);
      const hit = svg.querySelector('.dial-hit')!;
      const wheel = svg.querySelector('.dial')!;
      hit.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      return { hit, wheel };
    }

    it('marks the wheel grabbing on pointerdown', () => {
      const { wheel } = startDrag();
      expect(wheel.classList.contains('grabbing')).toBe(true);
    });

    it('ends the drag on a window pointerup (released anywhere, incl. over the center)', () => {
      const { wheel } = startDrag();
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      expect(wheel.classList.contains('grabbing')).toBe(false);
    });

    it('does not keep tracking the pointer after release', () => {
      startDrag();
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      (callbacks.dial.change as ReturnType<typeof vi.fn>).mockClear();
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 1 }));
      expect(callbacks.dial.change).not.toHaveBeenCalled();
    });

    it('treats a buttons-released move as the end of the drag (missed pointerup)', () => {
      const { wheel } = startDrag();
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, buttons: 0 }));
      expect(wheel.classList.contains('grabbing')).toBe(false);
    });
  });

  describe('setTrainerProgress', () => {
    it('shows the trainer ring with a progress fraction', () => {
      circle.render(settings);
      circle.setTrainerProgress(0.5);
      const ring = svg.querySelector('.trainer-ring') as SVGElement;
      expect(ring?.style.visibility).toBe('visible');
    });

    it('hides the trainer ring when null', () => {
      circle.render(settings);
      circle.setTrainerProgress(0.5);
      circle.setTrainerProgress(null);
      const ring = svg.querySelector('.trainer-ring') as SVGElement;
      expect(ring?.style.visibility).toBe('hidden');
    });
  });

  describe('callbacks', () => {
    it('fires onBeatClick when a beat dot is tapped', () => {
      circle.render(settings);
      const beatDot = svg.querySelectorAll('.dot-beat')[1];
      beatDot?.dispatchEvent(new Event('pointerdown'));
      expect(callbacks.onBeatClick).toHaveBeenCalledWith(1);
    });

    it('fires onSubToggle when a subdivision dot is tapped', () => {
      settings.subdivision = 2;
      circle.render(settings);
      const subDot = svg.querySelectorAll('.dot-sub')[0]; // beat 0, sub 1
      subDot?.dispatchEvent(new Event('pointerdown'));
      expect(callbacks.onSubToggle).toHaveBeenCalledWith(0, 1);
    });

    it('fires onPolyToggle with the voice index and pulse when a voice dot is tapped', () => {
      circle.renderPoly(settings);
      const dot = svg.querySelectorAll('.dot-poly-v1')[2];
      dot?.dispatchEvent(new Event('pointerdown'));
      expect(callbacks.onPolyToggle).toHaveBeenCalledWith(1, 2);
    });
  });

  describe('mode switching', () => {
    it('can switch from poly to metronome mode cleanly', () => {
      circle.renderPoly(settings);
      expect(svg.querySelectorAll('.dot-poly-v0').length).toBe(3);

      // Now switch to metronome
      circle.render(settings);
      expect(svg.querySelectorAll('.dot-beat').length).toBe(4);
      expect(svg.querySelectorAll('.dot-poly').length).toBe(0);
    });

    it('can switch from metronome to poly mode cleanly', () => {
      circle.render(settings);
      expect(svg.querySelectorAll('.dot-beat').length).toBe(4);

      circle.renderPoly(settings);
      expect(svg.querySelectorAll('.dot-poly-v0').length).toBe(3);
      expect(svg.querySelectorAll('.dot-poly-v1').length).toBe(4);
    });
  });
});
