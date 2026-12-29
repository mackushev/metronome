import { MetronomeEngine } from './audio/engine';
import { modeFromUrl, pushMode, replaceMode, onPopState } from './router';
import {
  BPM_MIN,
  BPM_MAX,
  clampBpm,
  loadSettings,
  resizeBeatStates,
  Store,
  cycleBeatState,
  toggleSubMute,
  togglePolyMute,
  type AppMode,
} from './state';
import {
  currentStageStepBpm,
  secondsToNextStep,
  trainerAtMax,
  trainerProgress,
  trainerTargetBpm,
} from './trainer';
import { BeatBar } from './ui/beatbar';
import { CircleView } from './ui/circle';
import { bindControls, bindNumberDrag } from './ui/controls';
import { ExerciseView } from './ui/exercise-view';
import { StageView } from './ui/stage-view';
import { applyTheme } from './themes';
import { bindPractice } from './ui/practice';
import { bindSongs, isLibrary } from './ui/songs';
import { bindSessionMenu } from './ui/session-menu';
import { bindCastTest } from './ui/cast-test';

// --- Determine the initial mode: URL wins, then localStorage, then default ---
const savedSettings = loadSettings();
applyTheme(savedSettings.theme);
function visibleMode(mode: AppMode, showPolyrhythm: boolean): AppMode {
  return mode === 'polyrhythm' && !showPolyrhythm ? 'metronome' : mode;
}
savedSettings.mode = visibleMode(modeFromUrl() ?? savedSettings.mode, savedSettings.showPolyrhythm);

const store = new Store(savedSettings);
const engine = new MetronomeEngine(() => store.get());
const practice = bindPractice();
const sessionMenu = bindSessionMenu(practice);
bindCastTest();

// Make sure the address bar reflects the active mode from the very start.
// `replaceMode` does *not* create a new back-stack entry.
replaceMode(store.get().mode);

function toggleBeatState(beatIndex: number): void {
  const states = [...store.get().beatStates];
  states[beatIndex] = cycleBeatState(states[beatIndex] ?? 'normal');
  store.update({ beatStates: states });
}

const svg = document.getElementById('circle') as unknown as SVGSVGElement;
const circle = new CircleView(svg, {
  onBeatClick: toggleBeatState,
  dial: {
    start: () => store.get().bpm,
    change: (value) => setUserBpm(clampBpm(value)),
    step: (delta) => setUserBpm(clampBpm(store.get().bpm + delta)),
  },
  onBeatsSelect: (beats) => {
    store.update({ beats, beatStates: resizeBeatStates(store.get().beatStates, beats) });
  },
  onSubdivSelect: (subdivision) => store.update({ subdivision }),
  onSubToggle: (beatIndex, subIndex) => {
    store.update({ mutedSubs: toggleSubMute(store.get().mutedSubs, beatIndex, subIndex) });
  },
  onPolyToggle: (voice, pulse) => {
    const voices = store.get().polyrhythm.voices.map((v, i) =>
      i === voice ? { ...v, muted: togglePolyMute(v.muted, pulse) } : v,
    );
    store.update({ polyrhythm: { voices } });
  },
});

const beatBarEl = document.getElementById('beat-bar')!;
const beatBar = new BeatBar(beatBarEl, toggleBeatState);

const bpmValue = document.getElementById('bpm-value')!;
const audioNotice = document.getElementById('audio-notice')!;
const audioNoticeText = document.getElementById('audio-notice-text')!;
const playBtn = document.getElementById('play') as HTMLButtonElement;
const playIcon = playBtn.querySelector('.icon-play')!;
const center = document.getElementById('center')!;

// --- Speed trainer: reference point (starting tempo and audio time) ---
let trainerBase: { startBpm: number; startTime: number } | null = null;
// While true, the trainer clock is armed on the first real beat (so a count-in
// bar neither fills the progress ring nor eats into the first step).
let trainerArmPending = false;

function resetTrainerBase(): void {
  // During a count-in the clock is still armed for the first real beat — don't
  // start it early (that would run the progress ring through the prep bar).
  if (trainerArmPending) return;
  const time = engine.currentTime();
  trainerBase =
    engine.running && store.get().trainer.enabled && time !== null
      ? { startBpm: store.get().bpm, startTime: time }
      : null;
}

// The trainer tempo is applied from the nearest beat — no waiting for the measure end
engine.onBeatScheduled = (audioTime, beatIndex) => {
  const s = store.get();
  // onBeatScheduled fires only for real beats (count-in ticks are skipped), so
  // the first call after a start is the true downbeat — start the trainer clock
  // here, not at play time, so the count-in bar does not advance the ring.
  if (trainerArmPending) {
    trainerArmPending = false;
    trainerBase = s.trainer.enabled ? { startBpm: s.bpm, startTime: audioTime } : null;
  }
  if (s.trainer.enabled && trainerBase) {
    const target = trainerTargetBpm(trainerBase.startBpm, audioTime - trainerBase.startTime, s.trainer);
    if (target !== s.bpm) store.update({ bpm: target });
  }
  // Exercise auto-advance switches only at the start of a new measure.
  if (beatIndex === 0 && s.mode === 'exercises') {
    exerciseView.onMeasureStart();
  }
};

// --- Audio problem notices (mobile browsers, autoplay policies, iOS mute switch) ---
let noticeSticky = false;

function showAudioNotice(text: string, sticky: boolean): void {
  audioNoticeText.textContent = text;
  audioNotice.hidden = false;
  noticeSticky = sticky;
}

document.getElementById('audio-notice-close')!.addEventListener('click', () => {
  audioNotice.hidden = true;
});

engine.onAudioIssue = (issue) => {
  showAudioNotice(
    issue === 'unsupported'
      ? 'This browser cannot play sound (no Web Audio support). Please use an up-to-date Chrome, Safari, Firefox, or Edge.'
      : 'Audio did not start — the browser blocked playback. Tap play again; on iPhone/iPad also check the Silent Mode switch and the volume.',
    true,
  );
};

const isIOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);
const IOS_HINT_KEY = 'metronome-ios-hint-shown';

function maybeShowIosHint(): void {
  if (!isIOS) return;
  try {
    if (localStorage.getItem(IOS_HINT_KEY)) return;
    localStorage.setItem(IOS_HINT_KEY, '1');
  } catch {
    return;
  }
  showAudioNotice('No sound? Flip the Silent Mode switch off and raise the volume.', false);
}

function setUserBpm(bpm: number): void {
  store.update({ bpm });
  // The user changed the tempo — the trainer restarts its countdown from the new value
  resetTrainerBase();
}

bindControls(store, {
  onSoundPreview: (kind) => engine.preview(kind ?? 'normal'),
  onVoicePreview: (sound) => engine.preview('normal', sound),
});

// --- Mode switch: the navigation pills reshape the page ---
const exerciseView = new ExerciseView(store);
// Tapping the stage backdrop toggles play/stop; exit is the ✕ button or Esc.
// The stage overlay mirrors the current exercise via the exercise view.
const stageView = new StageView(store, () => togglePlay(), exerciseView);
const appEl = document.getElementById('app')!;

// --- Stage view: a full-screen presentation overlay, orthogonal to the mode ---
function showStage(): void {
  stageView.show();
  requestFrameLoop();
}
document.getElementById('stage-enter')!.addEventListener('click', showStage);
const library = bindSongs(practice, {
  navigate: setMode,
  metronome(bpm) {
    setMode('metronome');
    if (store.get().mode === 'metronome') setUserBpm(bpm);
  },
  videoStarted() {
    if (engine.running) togglePlay();
    sessionMenu.onPlay();
  },
});
const modeScores = document.getElementById('mode-scores')!;
const modeSongs = document.getElementById('mode-songs')!;
const modeMetronome = document.getElementById('mode-metronome') as HTMLButtonElement;
const modeExercises = document.getElementById('mode-exercises') as HTMLButtonElement;
const modePolyrhythm = document.getElementById('mode-polyrhythm') as HTMLButtonElement;
const showPolyrhythm = document.getElementById('show-polyrhythm') as HTMLInputElement;
showPolyrhythm.checked = store.get().showPolyrhythm;
modePolyrhythm.hidden = !showPolyrhythm.checked;
showPolyrhythm.onchange = () => {
  const { checked } = showPolyrhythm;
  modePolyrhythm.hidden = !checked;
  if (!checked && store.get().mode === 'polyrhythm') {
    if (engine.running) togglePlay();
    store.update({ showPolyrhythm: false, mode: 'metronome' });
    replaceMode('metronome');
    syncMode();
  } else {
    store.update({ showPolyrhythm: checked });
  }
};

function syncMode(): void {
  const mode = store.get().mode;
  const inLibrary = isLibrary(mode);
  appEl.classList.toggle('mode-library', inLibrary);
  modeSongs.classList.toggle('selected', mode === 'songs' || mode === 'studio');
  modeScores.classList.toggle('selected', mode === 'scores');
  const noticeParent = document.querySelector(inLibrary ? '#library' : '.circle-col')!;
  noticeParent.append(audioNotice);
  library.show(mode);
  appEl.classList.toggle('mode-metronome', mode === 'metronome');
  appEl.classList.toggle('mode-exercises', mode === 'exercises');
  appEl.classList.toggle('mode-polyrhythm', mode === 'polyrhythm');
  modeMetronome.classList.toggle('selected', mode === 'metronome');
  modeExercises.classList.toggle('selected', mode === 'exercises');
  modePolyrhythm.classList.toggle('selected', mode === 'polyrhythm');
  // The beat bar is only meaningful in metronome mode.
  beatBarEl.hidden = mode !== 'metronome';
  if (mode === 'exercises') void exerciseView.show();
  else exerciseView.hide();
  // Render the right circle layout for the active mode.
  if (mode === 'polyrhythm') circle.renderPoly(store.get());
  else circle.render(store.get());
}

/**
 * Switch the app to a new mode. When `fromPopState` is true we are reacting to
 * browser back/forward — the URL is already correct, so we must NOT push a new
 * history entry (that would break the back button).
 */
function setMode(requested: AppMode, fromPopState = false): void {
  const mode = visibleMode(requested, store.get().showPolyrhythm);
  if (fromPopState && mode !== requested) replaceMode(mode);
  const previous = store.get().mode;
  if (previous === mode) return;
  if (isLibrary(previous) && !library.canLeave()) {
    if (fromPopState) pushMode(previous);
    return;
  }
  if (isLibrary(previous) || isLibrary(mode)) {
    if (engine.running) togglePlay();
    stageView.hide();
  }
  store.update({ mode });
  if (!fromPopState) pushMode(mode);
  syncMode();
}

modeScores.addEventListener('click', () => setMode('scores'));
modeSongs.addEventListener('click', () => setMode('songs'));
modeMetronome.addEventListener('click', () => setMode('metronome'));
modeExercises.addEventListener('click', () => setMode('exercises'));
modePolyrhythm.addEventListener('click', () => setMode('polyrhythm'));

// --- Browser back / forward: sync the mode from the URL ---
onPopState((mode) => setMode(mode, true));

syncMode();

// The collapsible panels are collapsed by the syncs above; re-enable transitions
// only after the browser has painted that initial (collapsed) state, so the
// expanded→collapsed border/padding animation does not flash on load.
requestAnimationFrame(() => requestAnimationFrame(() => appEl.classList.remove('preload')));

// --- Start/stop ---
function togglePlay(): void {
  if (isLibrary(store.get().mode) && !engine.running) return;
  engine.toggle();
  if (engine.running) sessionMenu.onPlay();
  // Defer the trainer clock to the first real beat (after any count-in); on stop
  // clear it. Mid-play tempo/param changes still rebase immediately via resetTrainerBase.
  trainerBase = null;
  trainerArmPending = engine.running;
  playIcon.textContent = engine.running ? '❚❚' : '▶';
  playBtn.classList.toggle('playing', engine.running);
  document.getElementById('stage-enter')!.classList.toggle('playing', engine.running);
  if (engine.running) maybeShowIosHint();
  exerciseView.setPlaying(engine.running);
  // Start animation while playing, or paint one final idle frame after stop.
  requestFrameLoop();
}

playBtn.addEventListener('click', togglePlay);
window.addEventListener('pagehide', () => {
  if (engine.running) togglePlay();
});
window.addEventListener('keydown', (event) => {
  if (document.querySelector('#cast-dialog[open], #score-dialog[open], #score-viewer[open]')) return;
  const target = event.target instanceof Element ? event.target : null;
  const interactive = target?.closest(
    'button, input, select, textarea, a[href], [role="button"], [contenteditable]:not([contenteditable="false"])',
  );
  if (event.code === 'Space' && !interactive) {
    event.preventDefault();
    if (isLibrary(store.get().mode)) library.toggleVideo();
    else togglePlay();
  }
});

// --- The central disc supports vertical tempo adjustment ---
bindNumberDrag(center, () => store.get().bpm, setUserBpm, BPM_MIN, BPM_MAX);

// --- React to settings changes ---
// Store.update() always spreads to a new settings object; nested slices keep
// their identity unless a patch replaces them. Ref-compare `trainer` to avoid
// stringifying on every unrelated update (e.g. per-beat BPM ticks).
let prevTrainer = store.get().trainer;
let prevTheme = store.get().theme;
store.subscribe((s) => {
  bpmValue.textContent = String(s.bpm);
  if (s.mode === 'polyrhythm') circle.renderPoly(s);
  else circle.render(s);
  beatBar.render(s);
  if (s.trainer !== prevTrainer) {
    prevTrainer = s.trainer;
    resetTrainerBase();
  }
  if (s.theme !== prevTheme) {
    prevTheme = s.theme;
    applyTheme(s.theme);
  }
  // Most settings changes need only one repaint while playback is idle.
  requestFrameLoop();
});
// syncMode() above already rendered the circle for the initial mode; only the
// bits it does not touch need an initial paint.
bpmValue.textContent = String(store.get().bpm);
beatBar.render(store.get());

// --- Frame loop: needle, tick highlight, trainer progress ---
// While a count-in plays the circle goes quiet: the beat sectors/dots stop
// running (see frame()), the SVG fades out, and an overlay shows a big countdown
// number plus a Ready / Set / Go cue. The overlay is separate from the center's
// flow, so the play button stays put — the fixed anchor of the composition.
const countNum = document.getElementById('count-num') as HTMLDivElement;
const countWord = document.getElementById('count-word') as HTMLDivElement;
const circleWrap = document.querySelector('.circle-wrap') as HTMLElement;
const gapStatus = document.getElementById('gap-status') as HTMLDivElement;
let countdownShown = false;
let lastCountIn: number | null = null;
function updateCenterCountdown(countIn: number | null | undefined): void {
  if (countIn != null) {
    if (!countdownShown) {
      center.classList.add('counting');
      circleWrap.classList.add('counting');
    }
    // Only act on beat changes so the flash retriggers once per count, not per frame.
    if (countIn !== lastCountIn) {
      countNum.textContent = String(countIn);
      // Ready shows from the start; the final two beats snap to Set then Go.
      // Go is the launch — blown up to cover everything but the stop button.
      countWord.textContent = countIn <= 1 ? 'Go' : countIn === 2 ? 'Set' : 'Ready';
      circleWrap.classList.toggle('go', countIn <= 1);
      // Ready holds steady; Set and Go blink in with a highlight and fade out.
      circleWrap.classList.toggle('flash-word', countIn <= 2);
      // Restart the flash animation by forcing a reflow between class toggles.
      circleWrap.classList.remove('tick');
      void circleWrap.offsetWidth;
      circleWrap.classList.add('tick');
      lastCountIn = countIn;
    }
    countdownShown = true;
  } else if (countdownShown) {
    countdownShown = false;
    lastCountIn = null;
    center.classList.remove('counting');
    circleWrap.classList.remove('counting', 'tick', 'go', 'flash-word');
    countNum.textContent = '';
    countWord.textContent = '';
  }
}

let frameRaf: number | null = null;

function requestFrameLoop(): void {
  if (frameRaf === null) frameRaf = requestAnimationFrame(frame);
}

function frame(): void {
  frameRaf = null;
  if (store.get().mode === 'polyrhythm') {
    circleWrap.classList.remove('gap-active');
    gapStatus.hidden = true;
    circle.polyTick(engine.polyPosition());
    circle.setTrainerProgress(null);
    stageView.tick(engine.position());
    if (engine.running) requestFrameLoop();
    return;
  }
  const pos = engine.position();
  // A sticky "audio blocked" notice disappears as soon as audio actually plays
  if (noticeSticky && !audioNotice.hidden && engine.audioRunning()) {
    audioNotice.hidden = true;
  }

  if (isLibrary(store.get().mode)) return;

  // During the count-in the beats must not run: freeze the circle and beat bar
  // so only the countdown cue moves.
  const counting = pos?.countIn != null;
  const gap = Boolean(pos?.gap) && !counting;
  circleWrap.classList.toggle('gap-active', gap);
  gapStatus.hidden = !gap;
  circle.tick(counting || gap ? null : pos);
  updateCenterCountdown(pos?.countIn);
  beatBar.setActive(pos && !counting && !gap ? pos.beatIndex : null);

  // Short trainer status for the stage overlay, built alongside the full one.
  let stageTrainerText: string | null = null;
  const s = store.get();
  const time = engine.currentTime();
  if (engine.running && s.trainer.enabled && trainerBase && time !== null) {
    const elapsed = time - trainerBase.startTime;
    // The overall ceiling is the last stage's cap (null = grow forever).
    const stages = s.trainer.stages;
    const overallCap = stages.length ? stages[stages.length - 1].maxBpm : null;
    // Nowhere left to climb: either the cap was reached from below, or the
    // target sits at/below the tempo we started from (an up-only trainer can't
    // go there). Both mean the tempo won't change — say so instead of running a
    // "+N in Xs" countdown that never fires.
    const holding =
      trainerAtMax(s.bpm, trainerBase.startBpm, s.trainer) ||
      (overallCap !== null && s.bpm >= overallCap);
    if (holding) {
      circle.setTrainerProgress(1);
      stageTrainerText = `${s.bpm} BPM · target reached`;
    } else {
      circle.setTrainerProgress(trainerProgress(elapsed, trainerBase.startBpm, s.trainer));
      const toNext = Math.ceil(secondsToNextStep(elapsed, trainerBase.startBpm, s.trainer));
      const stepBpm = currentStageStepBpm(elapsed, trainerBase.startBpm, s.trainer);
      stageTrainerText = `${s.bpm} BPM · +${stepBpm} in ${toNext}s`;
    }
  } else {
    circle.setTrainerProgress(null);
  }
  stageView.tick(pos, { statusText: stageTrainerText });
  if (engine.running) requestFrameLoop();
}
requestFrameLoop();

// --- Service worker: reload the page when a new version takes control ---
// With skipWaiting + clientsClaim the new SW activates immediately after
// install; the `controllerchange` event fires on the *old* page that is
// still running stale JS/CSS.  A reload picks up the fresh precache.
if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}
