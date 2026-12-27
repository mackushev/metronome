import type { PracticeLog } from '../practice/log';
import { KINDS, manualRecord, type Kind } from '../practice/sessions';
import { duration, localDay } from '../practice/stats';

export function bindHistory(log: PracticeLog) {
  const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const toggle = button('history-toggle');
  const add = button('history-add');
  const form = document.querySelector<HTMLFormElement>('#history-form')!;
  const date = document.querySelector<HTMLInputElement>('#history-date')!;
  const kind = document.querySelector<HTMLSelectElement>('#history-kind')!;
  const amount = document.getElementById('history-duration')!;
  const list = document.getElementById('history-list')!;
  const less = button('history-less');
  const more = button('history-more');
  let minutes = 60;
  let owner = log.owner;
  let confirming: string | null = null;

  for (const name of KINDS) kind.add(new Option(name, name));

  function setMinutes(value: number) {
    minutes = Math.min(1440, Math.max(30, value));
    amount.textContent = minutes % 60 === 0 ? minutes / 60 + 'h'
      : minutes === 30 ? '30m' : Math.floor(minutes / 60) + 'h 30m';
    less.disabled = minutes === 30;
    more.disabled = minutes === 1440;
  }

  function showForm(open: boolean) {
    form.hidden = !open;
    add.setAttribute('aria-expanded', String(open));
    if (open) {
      date.max = date.value = localDay();
      kind.value = '';
      setMinutes(60);
      date.focus();
    }
  }

  function showList(open: boolean) {
    list.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    confirming = null;
    if (open) render();
    else list.replaceChildren();
  }

  function render() {
    if (owner !== log.owner) {
      owner = log.owner;
      showForm(false);
      showList(false);
      return;
    }
    if (list.hidden) return;
    const items = [...log.sessions].sort(([a, x], [b, y]) =>
      y.day.localeCompare(x.day) || (y.startedAt ?? 0) - (x.startedAt ?? 0) || a.localeCompare(b));
    const rows = document.createDocumentFragment();
    if (!items.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No completed sessions yet.';
      rows.append(empty);
    }
    for (const [id, session] of items) {
      const row = document.createElement('li');
      row.dataset.sessionId = id;
      const info = document.createElement('div');
      const label = document.createElement('strong');
      const length = duration(session.seconds).replace(/ 0[ms]$/, '');
      label.textContent = `${session.kind ?? 'Metronome'} · ${length}`;
      const when = document.createElement('time');
      when.dateTime = session.day;
      when.textContent = session.day;
      if (session.startedAt) {
        when.textContent += ' · ' + new Date(session.startedAt).toLocaleTimeString([], {
          hour: '2-digit', minute: '2-digit',
        });
      }
      info.append(label, when);
      row.append(info);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = confirming === id ? 'Confirm' : 'Delete';
      remove.setAttribute('aria-label', `${confirming === id ? 'Confirm deletion of' : 'Delete'} ${label.textContent}, ${when.textContent}`);
      if (confirming === id) {
        remove.className = 'history-confirm';
        remove.onclick = () => {
          if (confirming !== id || owner !== log.owner) return;
          confirming = null;
          log.removeCompleted(id);
          toggle.focus({ preventScroll: true });
        };
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = 'Cancel';
        cancel.onclick = () => { confirming = null; render(); };
        row.append(remove, cancel);
      } else {
        remove.onclick = () => {
          confirming = id;
          render();
          list.querySelector<HTMLButtonElement>('.history-confirm')?.focus({ preventScroll: true });
        };
        row.append(remove);
      }
      rows.append(row);
    }
    list.replaceChildren(rows);
  }

  less.onclick = () => setMinutes(minutes - 30);
  more.onclick = () => setMinutes(minutes + 30);
  add.onclick = () => {
    confirming = null;
    showForm(Boolean(form.hidden));
    render();
  };
  button('history-cancel').onclick = () => { showForm(false); add.focus(); };
  toggle.onclick = () => showList(Boolean(list.hidden));
  form.onsubmit = (event) => {
    event.preventDefault();
    if (form.hidden || owner !== log.owner) return;
    const entry = manualRecord(date.value, kind.value as Kind, minutes);
    if (!entry) return;
    showForm(false);
    const id = log.record(entry);
    showList(true);
    list.querySelector<HTMLElement>(`[data-session-id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' });
    add.focus({ preventScroll: true });
  };
  document.getElementById('settings-toggle')!.addEventListener('click', () => {
    showForm(false);
    showList(false);
  });
  log.subscribe(render);
}
