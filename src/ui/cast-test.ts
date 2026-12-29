/// <reference types="chromecast-caf-sender" />

// A receiver opens this URL on the TV itself. localhost and blob: URLs on
// the tablet would not work. The clip never depends on a signed-in user.
const clip = import.meta.env.DEV
  ? 'https://mackushev.github.io/metronome/cast-check.mp4'
  : new URL(import.meta.env.BASE_URL + 'cast-check.mp4', location.origin).href;

let sdk: Promise<void> | undefined;
function loadSdk() {
  if (window.cast?.framework && globalThis.chrome?.cast?.media) return Promise.resolve();
  if (sdk) return sdk;
  sdk = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timer = window.setTimeout(() => finish('timeout'), 12000);
    function finish(error?: string) {
      window.clearTimeout(timer);
      script.onerror = null;
      if (error) {
        script.remove();
        sdk = undefined;
        reject(error);
      } else resolve();
    }
    window.__onGCastApiAvailable = available => finish(available ? undefined : 'unsupported');
    script.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    script.async = true;
    script.onerror = () => finish('network');
    document.head.append(script);
  });
  return sdk;
}

function request() {
  const media = chrome.cast.media;
  const info = new media.MediaInfo(clip, 'video/mp4');
  const metadata = new media.GenericMediaMetadata();
  metadata.title = 'Metronome · Cast test';
  metadata.subtitle = 'One click per flash';
  info.metadata = metadata;
  info.streamType = media.StreamType.BUFFERED;
  const load = new media.LoadRequest(info);
  load.autoplay = true;
  return load;
}

export function bindCastTest() {
  const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const toggle = button('cast-test');
  const dialog = document.querySelector<HTMLDialogElement>('#cast-dialog')!;
  const status = document.getElementById('cast-status')!;
  const start = button('cast-start');
  const stop = button('cast-stop');
  let context: cast.framework.CastContext | undefined;
  let session: cast.framework.CastSession | undefined;
  let selecting = false;
  let attempt = 0;
  let timer: number | undefined;
  let unwatch: (() => void) | undefined;

  function display(text: string, action = '', state = '') {
    status.textContent = text;
    status.dataset.state = state;
    start.textContent = action || (state === 'playing' ? 'Playing…' : 'Please wait…');
    start.disabled = !action;
    stop.hidden = !session;
    toggle.classList.toggle('selected', !!session);
  }

  function discover() {
    if (!dialog.open || !context || selecting || session) return;
    display(context.getCastState() === 'NO_DEVICES_AVAILABLE'
      ? 'No Cast device detected yet. Check that the TV supports Google Cast.'
      : 'Google Cast is ready. Select the TV in your room.', 'Choose TV');
  }

  function clearWatch() {
    window.clearTimeout(timer);
    unwatch?.();
    unwatch = undefined;
  }

  function reset() {
    attempt++;
    selecting = false;
    clearWatch();
    session = undefined;
    toggle.classList.remove('selected');
  }

  function disconnect() {
    const previous = session;
    reset();
    if (previous && context?.getCurrentSession() === previous) previous.endSession(true);
    display('Disconnected.', 'Choose TV');
  }

  async function play(target: cast.framework.CastSession) {
    clearWatch();
    const id = ++attempt;
    const name = target.getCastDevice().friendlyName || 'TV';
    display('Connected to ' + name + '. Loading the test clip…');
    function done(text: string, error = false) {
      if (attempt !== id) return;
      attempt++;
      clearWatch();
      display(text, 'Play again', error ? 'error' : '');
    }
    const failed = () => done(name + ' connected but could not play the clip. Check internet access on the TV.', true);
    timer = window.setTimeout(() => done('No playback confirmation from ' + name + '. Check the TV.', true), 20000);
    try {
      const error = await target.loadMedia(request());
      if (id !== attempt) return;
      const media = target.getMediaSession();
      if (error || !media) return failed();
      function update(alive: boolean) {
        if (id !== attempt || !media) return;
        if (media.idleReason === 'FINISHED') return done('Clip finished on ' + name + '. Did each flash match a click?');
        if (media.idleReason === 'ERROR') return failed();
        if (media.idleReason === 'INTERRUPTED') {
          // Another sender has replaced our test. Leave their playback alone.
          reset();
          display('The test was replaced by other media.', 'Choose TV');
          return;
        }
        if (!alive || media.playerState === 'IDLE') return done('Playback ended on ' + name + '.');
        if (media.playerState === 'PLAYING') {
          display('Playing on ' + name + '. Look for eight flashes and listen for eight clicks.', '', 'playing');
        } else if (media.playerState === 'PAUSED') {
          display('Paused on ' + name + '.', 'Play again');
        } else display('Buffering on ' + name + '…');
      }
      media.addUpdateListener(update);
      unwatch = () => media.removeUpdateListener(update);
      update(true);
    } catch { failed(); }
  }

  function connected(target: cast.framework.CastSession) {
    if (!selecting || !dialog.open) return;
    selecting = false;
    session = target;
    void play(target);
  }

  function setup() {
    const framework = cast.framework;
    const ctx = framework.CastContext.getInstance();
    ctx.setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.PAGE_SCOPED,
      resumeSavedSession: false,
    });
    ctx.addEventListener(framework.CastContextEventType.CAST_STATE_CHANGED, discover);
    ctx.addEventListener(framework.CastContextEventType.SESSION_STATE_CHANGED, event => {
      if (event.sessionState === 'SESSION_STARTED') connected(event.session);
      if (session && event.sessionState === 'SESSION_ENDED' && session === event.session) {
        reset();
        display('TV disconnected.', 'Choose TV');
      }
    });
    context = ctx;
  }

  async function init() {
    const id = ++attempt;
    display('Checking Google Cast…');
    try {
      if (!context) {
        await loadSdk();
        if (id !== attempt || !dialog.open) return;
        setup();
      }
      discover();
    } catch (reason) {
      if (id !== attempt) return;
      display(reason === 'unsupported'
        ? 'Google Cast is unavailable in this browser. Open the site in Chrome on Android.'
        : 'Could not load Google Cast. Check your connection and allow Google scripts in Chrome.', 'Retry', 'error');
    }
  }

  toggle.onclick = () => {
    dialog.showModal();
    void init();
  };
  start.onclick = async () => {
    if (!context) return init();
    if (session) return play(session);
    // Keep the picker in the actual user gesture, after the SDK is ready.
    const id = ++attempt;
    selecting = true;
    display('Choose your TV in the Cast menu…');
    try {
      const error = await context.requestSession();
      if (id !== attempt) return;
      if (error) throw error;
      const target = context.getCurrentSession();
      if (target?.getSessionState() === 'SESSION_STARTED') connected(target);
      else timer = window.setTimeout(() => {
        if (id !== attempt) return;
        reset();
        display('Connection timed out. Check the TV and try again.', 'Choose TV', 'error');
      }, 20000);
    } catch (reason) {
      if (id !== attempt) return;
      reset();
      const code = typeof reason === 'string' ? reason : (reason as { code?: string })?.code;
      if (code === 'cancel') display('Selection cancelled.', 'Choose TV');
      else display(code === 'receiver_unavailable' ? 'No TV available. Check Google Cast and Wi-Fi.'
        : 'Could not connect. Try Chrome on Android and check the TV’s Wi-Fi.', 'Choose TV', 'error');
    }
  };
  stop.onclick = disconnect;
  button('cast-close').onclick = () => dialog.close();
  dialog.onclose = disconnect;
  window.addEventListener('pagehide', () => {
    if (dialog.open) {
      disconnect();
      dialog.close();
    }
  });
}
