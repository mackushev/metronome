import { PracticeLog, type PracticeCloud } from '../practice/log';
import { duration, localDay, totals } from '../practice/stats';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

function countLabel(count: number) {
  return `${count} session${count === 1 ? '' : 's'}`;
}

export function bindPractice() {
  const log = new PracticeLog();
  const auth = document.querySelector<HTMLButtonElement>('#practice-auth')!;
  const avatar = document.querySelector<HTMLImageElement>('#practice-avatar')!;
  const name = document.getElementById('practice-user')!;
  const status = document.getElementById('practice-status')!;
  const transfer = document.querySelector<HTMLButtonElement>('#practice-import')!;
  let cloud: PracticeCloud | undefined;
  let busy = false;
  let error = '';

  function message() {
    if (error) return error;
    if (log.storageFailed) return 'Device storage unavailable. Unsynced sessions may be lost.';
    if (!cloud) return 'On this device only · Google sync unavailable';
    if (!log.account) return 'Sign in to sync practice statistics only.';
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
    auth.disabled = busy || !cloud;
    auth.textContent = user ? 'Sign out' : 'Sign in with Google';
    transfer.hidden = !user || !log.guestCount;
    transfer.disabled = busy;
    transfer.textContent = `Import ${countLabel(log.guestCount)} from this device`;
    status.textContent = message();
  }

  auth.addEventListener('click', async () => {
    if (!cloud || busy) return;
    busy = true;
    error = '';
    render();
    try {
      if (log.account) await cloud.logout();
      else await cloud.login();
    } catch (reason) {
      const code = (reason as { code?: string })?.code;
      if (code === 'auth/popup-blocked') error = 'Allow pop-ups to sign in with Google.';
      else if (code !== 'auth/popup-closed-by-user') error = 'Account unavailable. Please try again.';
    } finally {
      busy = false;
      render();
    }
  });
  transfer.addEventListener('click', () => log.importGuests());
  log.changed = render;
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
