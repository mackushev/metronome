import { PracticeLog, type PracticeCloud } from '../practice/log';
import { duration, localDay, totals } from '../practice/stats';
import { bindHistory } from './history';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

function countLabel(count: number) {
  return `${count} session${count === 1 ? '' : 's'}`;
}

function authError(reason: unknown): string {
  const code = (reason as { code?: unknown } | null)?.code;
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return '';
    case 'auth/popup-blocked':
      return 'Allow pop-ups to sign in with Google.';
    case 'auth/network-request-failed':
      return 'Could not reach Firebase. Check your connection and retry.';
    case 'auth/web-storage-unsupported':
      return 'Sign-in needs browser storage. Check site permissions.';
    case 'auth/unauthorized-domain':
      return 'This site is not authorized for Firebase sign-in.';
    default:
      // Avoid exposing OAuth URLs, email addresses or other error details.
      return typeof code === 'string' && /^auth\/[a-z0-9-]+$/.test(code)
        ? `Account unavailable (${code}). Please try again.`
        : 'Account unavailable. Please try again.';
  }
}

export function bindPractice() {
  const log = new PracticeLog();
  bindHistory(log);
  const auth = document.querySelector<HTMLButtonElement>('#practice-auth')!;
  const avatar = document.querySelector<HTMLImageElement>('#practice-avatar')!;
  const name = document.getElementById('practice-user')!;
  const status = document.getElementById('practice-status')!;
  const transfer = document.querySelector<HTMLButtonElement>('#practice-import')!;
  let cloud: PracticeCloud | undefined;
  let busy = false;
  let canRetry = false;
  let attempt = 0;
  let error = '';

  function message() {
    if (error) return error;
    if (busy && !log.account) return canRetry
      ? 'Still waiting for Google. If the window is blank, retry to reopen it.'
      : 'Waiting for Google sign-in…';
    if (log.storageFailed) return 'Device storage unavailable. Unsynced sessions may be lost.';
    if (!cloud) return 'On this device only · Google sync unavailable';
    if (!log.account) return 'Sign in to sync practice statistics and songs.';
    if (log.readFailed || log.writeFailed) return 'Sync failed. Reload to retry.';
    if (!navigator.onLine) return 'Offline · Sync resumes when connected';
    if (log.syncing || log.cached) return 'Waiting for sync…';
    return 'Practice statistics synced';
  }

  function render() {
    const stats = totals(log.sessions.values(), localDay());
    for (const key of ['today', 'all'] as const) {
      document.getElementById('practice-' + key)!.textContent = duration(stats[key].seconds);
      document.getElementById('practice-' + key + '-count')!.textContent = countLabel(stats[key].count);
    }
    const user = log.account;
    name.textContent = user?.label ?? 'Practice';
    name.title = name.textContent;
    avatar.hidden = !user?.photo;
    if (user?.photo) {
      if (avatar.src !== user.photo) avatar.src = user.photo;
    } else avatar.removeAttribute('src');
    auth.disabled = !cloud || (busy && (!canRetry || !!user));
    auth.textContent = user ? 'Sign out' : canRetry ? 'Retry sign-in' : 'Sign in with Google';
    transfer.hidden = !user || !log.guestCount;
    transfer.disabled = busy;
    transfer.textContent = `Import ${countLabel(log.guestCount)} from this device`;
    status.textContent = message();
  }

  auth.addEventListener('click', async () => {
    if (!cloud || (busy && (!canRetry || log.account))) return;
    const current = ++attempt;
    busy = true;
    canRetry = false;
    error = '';
    render();
    // A slow but valid sign-in can still finish. Only an explicit retry
    // starts a replacement popup, which cancels the previous Firebase request.
    const timer = log.account ? undefined : window.setTimeout(() => {
      if (current !== attempt || log.account) return;
      canRetry = true;
      render();
    }, 12000);
    try {
      if (log.account) await cloud.logout();
      else await cloud.login();
    } catch (reason) {
      if (current === attempt) error = authError(reason);
    } finally {
      window.clearTimeout(timer);
      if (current === attempt) {
        busy = false;
        canRetry = false;
        render();
      }
    }
  });
  transfer.addEventListener('click', () => log.importGuests());
  log.subscribe(render);
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
  document.getElementById('settings-toggle')!.addEventListener('click', render);
  document.addEventListener('visibilitychange', render);
  function refreshAtMidnight() {
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    window.setTimeout(() => { render(); refreshAtMidnight(); }, next.getTime() - Date.now() + 100);
  }
  refreshAtMidnight();
  render();

  if (config.apiKey && config.projectId && config.appId && config.authDomain) {
    status.textContent = 'Connecting…';
    void import('../practice/firebase').then(({ createCloud }) => {
      cloud = createCloud(config);
      log.connect(cloud);
    }).catch(() => {
      cloud = undefined;
      error = 'Google sync unavailable. Reload to retry.';
      render();
    });
  }
  return log;
}
