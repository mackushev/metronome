import type { PracticeLog } from '../practice/log';
import { KINDS, startRecord, timeLeft, type Extension, type TimedSession } from '../practice/sessions';

const OFFER_MS = 3 * 60_000;

export function bindSessionMenu(log: PracticeLog) {
  const menu = document.getElementById('session-menu')!;
  const toggle = document.getElementById('session-toggle')!;
  const panel = document.getElementById('session-panel')!;
  const clock = toggle.querySelector('svg')!;
  const time = document.getElementById('session-time')!;
  const title = document.getElementById('session-title')!;
  const options = document.getElementById('session-options')!;
  const actions = document.getElementById('session-actions')!;
  const summary = document.getElementById('session-summary')!;
  const settings = document.getElementById('settings-popup')!;
  const settingsToggle = document.getElementById('settings-toggle')!;

  let owner = log.owner;
  let prompted = false;
  let offeredAt: number | null = null;
  let current: TimedSession | null = null;
  let expired = false;
  let wakeup: number | undefined;

  function show(open: boolean) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('selected', open);
    if (!open) {
      offeredAt = null;
      if (expired) current = null;
      expired = false;
    }
  }

  function render() {
    window.clearTimeout(wakeup);
    const now = Date.now();
    const { active, latest } = log.historyAt(now);
    if (owner !== log.owner) {
      owner = log.owner;
      current = null;
      prompted = false;
      show(false);
    }
    if (offeredAt !== null && now >= offeredAt + OFFER_MS) show(false);

    // Only offer to extend a session this window saw running. Reopening the
    // app after a deadline should simply show the recorded duration.
    const justEnded = !!current && latest?.id === current.id && !latest.finished && !active;
    if (justEnded && !expired && settings.hidden) show(true);
    if (active && (offeredAt !== null || expired)) show(false);
    if (current && !active && !justEnded) show(false);
    expired = justEnded;
    current = active ?? (expired ? latest : null);
    panel.classList.toggle('automatic', offeredAt !== null || expired);
    const remaining = timeLeft(active ? active.end - now : 0);
    clock.style.display = active ? 'none' : '';
    time.hidden = !active;
    time.textContent = remaining;
    toggle.classList.toggle('running', !!active);
    const label = active ? `${active.kind} · ${remaining} remaining`
      : expired ? 'Session complete' : 'Start session';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    title.textContent = current?.kind ?? (offeredAt === null ? 'Start session' : 'Start a session?');
    options.hidden = !!current;
    actions.hidden = !current;
    summary.textContent = expired ? 'Session complete' : `${remaining} remaining`;
    if (active) {
      // Only repaint the minute display at its next change.
      const ms = active.end - now;
      wakeup = window.setTimeout(ms <= 60000 ? () => log.refresh() : render, ((ms - 1) % 60000) + 1);
    } else if (offeredAt !== null) {
      wakeup = window.setTimeout(render, offeredAt + OFFER_MS - now);
    }
  }

  log.subscribe(render);

  for (const kind of KINDS) {
    const row = document.createElement('div');
    row.className = 'session-choice';
    const name = document.createElement('span');
    name.textContent = kind;
    row.append(name);
    for (const minutes of [60, 120] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn';
      button.textContent = `${minutes / 60}h`;
      button.setAttribute('aria-label', `${kind}, ${minutes / 60}h`);
      button.addEventListener('click', () => {
        if (panel.hidden || log.history.active) return;
        const now = Date.now();
        const start = offeredAt !== null && now - offeredAt < OFFER_MS ? offeredAt : now;
        show(false);
        log.record(startRecord(kind, minutes, start));
      });
      row.append(button);
    }
    options.append(row);
  }

  for (const button of actions.querySelectorAll<HTMLButtonElement>('[data-add]')) {
    button.addEventListener('click', () => {
      if (!current || panel.hidden) return;
      const sessionId = current.id;
      show(false);
      log.record({ sessionId, addMinutes: Number(button.dataset.add) as Extension });
    });
  }
  document.getElementById('session-finish')!.addEventListener('click', () => {
    if (!current || panel.hidden) return;
    const { id, end } = current;
    show(false);
    log.record({ sessionId: id, finishedAt: Math.min(Date.now(), end) });
  });

  toggle.addEventListener('click', () => {
    if (!settings.hidden) settingsToggle.click();
    show(Boolean(panel.hidden));
    render();
  });
  document.getElementById('session-close')!.addEventListener('click', () => show(false));
  settingsToggle.addEventListener('click', () => {
    if (expired && settings.hidden && panel.hidden) show(true);
    else show(false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!panel.hidden && !menu.contains(event.target as Node)) show(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      show(false);
      toggle.focus();
    }
  });
  document.addEventListener('visibilitychange', render);
  window.addEventListener('pageshow', render);
  render();

  return {
    onPlay() {
      if (prompted || current || !panel.hidden || !settings.hidden) return;
      prompted = true;
      offeredAt = Date.now();
      show(true);
      render();
    },
  };
}
