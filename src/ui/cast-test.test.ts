// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindCastTest } from './cast-test';

const button = (name: string) => document.querySelector<HTMLButtonElement>('#cast-' + name)!;
const status = () => button('status').textContent;
const tick = () => vi.advanceTimersByTimeAsync(0);
const script = () => document.head.querySelector<HTMLScriptElement>('script[src*="cast_sender.js"]');

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<body>([\s\S]*)<\/body>/)![1];
  const dialog = document.querySelector<HTMLDialogElement>('#cast-dialog')!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event('close')); };
  bindCastTest();
});
afterEach(() => {
  button('close').click();
  script()?.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fakeCast() {
  const handlers: Record<string, (e: unknown) => void> = {};
  let update: (alive: boolean) => void;
  const media = {
    playerState: 'BUFFERING', idleReason: '',
    addUpdateListener: vi.fn(fn => { update = fn; }),
    removeUpdateListener: vi.fn(),
  };
  const session = {
    getSessionState: () => 'SESSION_STARTED',
    loadMedia: vi.fn().mockResolvedValue(undefined),
    getMediaSession: () => media,
    getCastDevice: () => ({ friendlyName: 'Room 2' }),
    endSession: vi.fn(),
  };
  const ctx = {
    setOptions: vi.fn(),
    addEventListener: (key: string, fn: (e: unknown) => void) => { handlers[key] = fn; },
    requestSession: vi.fn().mockResolvedValue(undefined),
    getCurrentSession: vi.fn(() => session as typeof session | null),
    getCastState: vi.fn(() => 'NOT_CONNECTED'),
  };
  vi.stubGlobal('cast', { framework: {
    CastContext: { getInstance: () => ctx },
    CastContextEventType: { CAST_STATE_CHANGED: 'availability', SESSION_STATE_CHANGED: 'state' },
  } });
  vi.stubGlobal('chrome', { cast: {
    AutoJoinPolicy: { PAGE_SCOPED: 'page' },
    media: {
      DEFAULT_MEDIA_RECEIVER_APP_ID: 'default', StreamType: { BUFFERED: 'BUFFERED' },
      MediaInfo: class {
        constructor(contentId: string, contentType: string) { Object.assign(this, { contentId, contentType }); }
      },
      GenericMediaMetadata: class {},
      LoadRequest: class { constructor(media: unknown) { Object.assign(this, { media }); } },
    },
  } });
  return { ctx, session, handlers, media, notify: (alive: boolean) => update(alive) };
}

it('loads the SDK on demand and lets the user retry a failed or unsupported SDK', async () => {
  expect(script()).toBeNull();
  button('test').click();
  expect(script()?.src).toBe('https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1');
  expect(button('start').disabled).toBe(true);
  script()!.dispatchEvent(new Event('error'));
  await tick();
  expect(status()).toContain('Could not load');
  button('start').click();
  window.__onGCastApiAvailable(false);
  await tick();
  expect(status()).toContain('Chrome on Android');
  button('start').click();
  const { ctx } = fakeCast();
  window.__onGCastApiAvailable(true);
  await tick();
  expect(ctx.requestSession).not.toHaveBeenCalled();
  expect(button('start').textContent).toBe('Choose TV');
});

it('sends only the public clip after selection and reports actual playback, completion, replay and disconnect', async () => {
  const { ctx, session, media, notify } = fakeCast();
  button('test').click();
  await tick();
  expect(ctx.setOptions).toHaveBeenCalledWith({
    receiverApplicationId: 'default', autoJoinPolicy: 'page', resumeSavedSession: false,
  });
  expect(session.loadMedia).not.toHaveBeenCalled();
  button('start').click();
  expect(ctx.requestSession).toHaveBeenCalledOnce();
  await tick();
  expect(session.loadMedia.mock.calls[0][0]).toEqual({
    autoplay: true, media: {
      contentId: 'https://mackushev.github.io/metronome/cast-check.mp4',
      contentType: 'video/mp4', streamType: 'BUFFERED',
      metadata: { title: 'Metronome · Cast test', subtitle: 'One click per flash' },
    },
  });
  expect(status()).toContain('Buffering');
  media.playerState = 'PLAYING';
  notify(true);
  expect(status()).toContain('Playing on Room 2');
  media.idleReason = 'FINISHED';
  notify(false);
  expect(status()).toContain('finished');
  expect(media.removeUpdateListener).toHaveBeenCalledOnce();
  media.idleReason = '';
  button('start').click();
  await tick();
  expect(session.loadMedia).toHaveBeenCalledTimes(2);
  expect(ctx.requestSession).toHaveBeenCalledOnce();
  button('stop').click();
  expect(session.endSession).toHaveBeenCalledWith(true);
  notify(false);
  expect(status()).toBe('Disconnected.');
  expect(button('stop').hidden).toBe(true);
});

it('handles discovery, cancellation, delayed session start and media failure', async () => {
  const { ctx, handlers, session } = fakeCast();
  ctx.getCastState.mockReturnValueOnce('NO_DEVICES_AVAILABLE');
  button('test').click();
  await tick();
  expect(status()).toContain('No Cast device');
  handlers.availability({});
  expect(status()).toContain('ready');
  ctx.requestSession.mockRejectedValueOnce('cancel');
  button('start').click();
  await tick();
  expect(status()).toContain('cancelled');
  expect(session.loadMedia).not.toHaveBeenCalled();
  ctx.getCurrentSession.mockReturnValueOnce(null);
  session.loadMedia.mockRejectedValueOnce('load_media_failed');
  button('start').click();
  await tick();
  expect(session.loadMedia).not.toHaveBeenCalled();
  handlers.state({ sessionState: 'SESSION_STARTED', session });
  await tick();
  expect(status()).toContain('could not play');
  expect(button('stop').hidden).toBe(false);
  handlers.state({ sessionState: 'SESSION_ENDED', session });
  expect(button('stop').hidden).toBe(true);
});

it('never sends media after close or an unsolicited session event', async () => {
  const { ctx, handlers, session } = fakeCast();
  button('test').click();
  await tick();
  handlers.state({ sessionState: 'SESSION_RESUMED', session });
  handlers.state({ sessionState: 'SESSION_STARTED', session });
  expect(session.loadMedia).not.toHaveBeenCalled();
  button('start').click();
  button('close').click();
  await tick();
  handlers.state({ sessionState: 'SESSION_STARTED', session });
  expect(ctx.requestSession).toHaveBeenCalledOnce();
  expect(session.loadMedia).not.toHaveBeenCalled();
});

it('times out a silent device and stops a pending test on close', async () => {
  const { session } = fakeCast();
  session.loadMedia.mockReturnValue(new Promise(() => {}));
  button('test').click();
  await tick();
  button('start').click();
  await vi.advanceTimersByTimeAsync(20500);
  expect(status()).toContain('No playback confirmation');
  expect(button('start').disabled).toBe(false);
  button('close').click();
  expect(session.endSession).toHaveBeenCalledOnce();
});
