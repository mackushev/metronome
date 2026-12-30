import type { SongLoop } from './model';

export interface Section extends SongLoop { id: string; chapter?: boolean; badge?: string }

export function clock(seconds: number) {
  const ticks = Math.round(seconds * 10);
  return Math.floor(ticks / 600) + ':' + String(Math.floor(ticks / 10) % 60).padStart(2, '0') + '.' + ticks % 10;
}

export function bindNavigation(jump: (section: Section) => void, repeat: (section: Section) => void) {
  const el = (id: string) => document.getElementById(id)!;
  const list = el('loop-list');
  const panel = el('song-tools');
  const marks = el('nav-marks');
  const range = el('nav-range');
  const head = el('nav-head');
  const time = el('nav-time');
  const cue = el('song-cue');
  const follow = el('nav-follow');
  let sections: Section[] = [];
  let active: Section | undefined;
  let current: Section | undefined;
  let duration = 0;
  let lastTick = -1;
  let rate = 1;
  const rows = new Map<Section, HTMLElement>();

  function reveal() {
    if (!current || !follow.hidden || panel.hidden) return;
    const row = rows.get(current)!;
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset + row.offsetHeight * 2 > list.clientHeight) {
      list.scrollTop += offset - row.offsetHeight;
    }
  }

  const pauseFollow = () => { follow.hidden = false; };
  list.onwheel = list.ontouchmove = pauseFollow;
  list.onkeydown = event => {
    if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(event.key)) pauseFollow();
  };
  list.onpointerdown = event => { if (event.target === list) pauseFollow(); };
  follow.onclick = followPlayback;
  function followPlayback() {
    follow.hidden = true;
    reveal();
  }

  function percent(value: number) {
    return Math.min(100, Math.max(0, duration ? 100 * value / duration : 0)) + '%';
  }

  function span(node: HTMLElement, section: Section) {
    node.style.left = percent(section.a);
    node.style.right = percent(duration - section.b);
  }

  function rowFor(section: Section) {
    const row = document.createElement('div');
    const go = document.createElement('button');
    const loop = document.createElement('button');
    go.type = loop.type = 'button';
    row.dataset.source = section.chapter ? (section.badge || 'YouTube').toLowerCase() : 'personal';
    const badge = document.createElement('span');
    badge.textContent = section.chapter ? section.badge || 'YouTube' : '★ Mine';
    const label = document.createElement('span');
    const knownEnd = Number.isFinite(section.b);
    const bounds = clock(section.a) + ' – ' + (knownEnd ? clock(section.b) : 'End');
    if (section.name) {
      const name = document.createElement('strong');
      name.textContent = section.name;
      label.append(name);
    }
    label.append(bounds);
    go.append(badge, label);
    go.title = 'Play from here';
    go.onclick = () => jump(section);
    loop.textContent = '↻';
    loop.disabled = !knownEnd;
    loop.title = knownEnd ? 'Repeat ' + (section.name || bounds) : 'Start playback to load the duration';
    loop.setAttribute('aria-label', loop.title);
    loop.setAttribute('aria-pressed', String(active === section));
    loop.onclick = () => repeat(section);
    row.append(go, loop);
    return row;
  }

  function text(id: string, value: string) {
    const node = el(id);
    if (node.textContent !== value) node.textContent = value;
  }

  function sectionAt(now: number) {
    const contains = (part: Section) => part.a <= now && now < part.b;
    return sections.findLast(s => !s.chapter && contains(s)) ?? sections.findLast(contains);
  }

  function update(now: number, speed = rate) {
    const tick = Math.floor(now * 10);
    if (tick === lastTick && speed === rate) return;
    lastTick = tick;
    rate = speed;
    time.textContent = clock(now);
    head.style.left = percent(now);
    if (!sections.length) return;

    // A personal passage can sit inside a longer YouTube chapter.
    const part = active ?? sectionAt(now);
    if (part !== current) {
      if (current) rows.get(current)?.removeAttribute('aria-current');
      current = part;
      if (current) rows.get(current)!.setAttribute('aria-current', 'time');
      range.hidden = !current || !duration;
      if (current) span(range, current);
      reveal();
    }
    const next = active ? undefined : sections.find(s => s.a > now && (!part || part.chapter || !s.chapter));
    const end = Math.min(part?.b ?? Infinity, next?.a ?? Infinity);
    const upcoming = active ? undefined : sectionAt(end);
    const hide = !part && !upcoming;
    if (cue.hidden !== hide) cue.hidden = hide;
    const title = (s: Section) => s.name || clock(s.a);
    text('cue-now', part ? (active ? '↻ ' : '') + title(part) : '');
    text('cue-next', upcoming ? '→ ' + title(upcoming) : '');
    text('cue-time', Number.isFinite(end) && end > now ? Math.ceil((end - now) / rate) + 's' : '');
  }

  function render(items: Section[], selected: Section | undefined, total: number, now: number) {
    duration = total;
    active = selected;
    sections = items.sort((a, b) => a.a - b.a || Number(!!b.chapter) - Number(!!a.chapter) || a.id.localeCompare(b.id));
    const focus = document.activeElement;
    const focused = [...rows].find(([, row]) => row.contains(focus));
    const top = list.scrollTop;
    rows.clear();
    list.replaceChildren();
    marks.replaceChildren();
    list.hidden = !sections.length;
    if (list.hidden) follow.hidden = true;
    el('nav-total').textContent = total ? clock(total) : '–';
    for (const section of sections) {
      const row = rowFor(section);
      rows.set(section, row);
      list.append(row);
      if (!duration) continue;
      const marker = document.createElement('i');
      if (section.chapter) {
        marker.className = 'chapter';
        marker.style.left = percent(section.a);
      } else span(marker, section);
      marks.append(marker);
    }
    if (focused) {
      const [item, row] = focused;
      const index = focus === row.firstChild ? 0 : 1;
      rows.get(item)?.querySelectorAll('button')[index].focus({ preventScroll: true });
    }
    list.scrollTop = top;
    current = undefined;
    range.hidden = cue.hidden = true;
    lastTick = -1;
    update(now);
  }

  return { render, update, followPlayback, reset() { follow.hidden = true; list.scrollTop = 0; rate = 1; } };
}
