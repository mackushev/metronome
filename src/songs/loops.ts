import { newPracticeId, type SongLoop } from './model';

function clock(seconds: number) {
  const ticks = Math.round(seconds * 10);
  return Math.floor(ticks / 600) + ':' + String(Math.floor(ticks / 10) % 60).padStart(2, '0') + '.' + ticks % 10;
}

export const tenth = (seconds: number) => Math.round(seconds * 10) / 10;
const minLoop = 0.2;
interface Loop extends SongLoop { id: string }
export interface LoopActions {
  read(): Record<string, SongLoop>;
  save(id: string, value: SongLoop | null): void;
  edit(loop: SongLoop, change: (name: string, url: string | null) => void, focusLink: boolean): void;
  open(url: string): void;
}

export function bindLoops(transport: {
  position(): number;
  seekTo(seconds: number): void;
  play(): void;
}, actions: LoopActions) {
  const el = (id: string) => document.getElementById(id)!;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const mark = button('loop-mark');
  const full = button('loop-full');
  const list = el('loop-list');
  const status = el('loop-status');
  const trim = el('loop-trim');
  const earlierA = button('loop-a-minus'), laterA = button('loop-a-plus');
  const earlierB = button('loop-b-minus'), laterB = button('loop-b-plus');
  let video: string | undefined;
  let loops: Loop[] = [];
  let active: Loop | undefined;
  let start: number | undefined;
  let duration = 0;

  function save({ id, ...loop }: Loop) {
    actions.save(id, loop);
  }

  function sync() {
    if (!video) return;
    const items = Object.entries(actions.read()).filter(([, value]) => value.video === video)
      .sort(([a], [b]) => a.localeCompare(b));
    const previous = new Map(loops.map(loop => [loop.id, loop]));
    loops = items.map(([id, value]) => {
      const loop = previous.get(id);
      if (!loop) return { ...value, id };
      delete loop.name;
      delete loop.groove;
      Object.assign(loop, value, { id });
      return loop;
    });
    if (active && !loops.includes(active)) active = undefined;
    list.replaceChildren();
    render();
  }

  function select(loop?: Loop) {
    start = undefined;
    active = loop;
    render();
    if (loop) {
      transport.seekTo(loop.a);
      transport.play();
    }
  }

  function addRow(loop: Loop) {
    const row = document.createElement('div');
    const choose = document.createElement('button');
    const remove = document.createElement('button');
    const groove = document.createElement('button');
    const edit = document.createElement('button');
    choose.type = remove.type = groove.type = edit.type = 'button';
    edit.textContent = '✎';
    const editLoop = (focusLink: boolean) => actions.edit(loop, (name, url) => {
      if (!loops.includes(loop)) return;
      if (name) loop.name = name;
      else delete loop.name;
      if (url) loop.groove = url;
      else delete loop.groove;
      save(loop);
      render();
    }, focusLink);
    edit.onclick = () => editLoop(false);
    groove.onclick = () => loop.groove ? actions.open(loop.groove) : editLoop(true);
    choose.onclick = () => select(active === loop ? undefined : loop);
    remove.textContent = '×';
    remove.onclick = () => {
      if (loop === active) active = undefined;
      loops.splice(loops.indexOf(loop), 1);
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      actions.save(loop.id, null);
      render();
      (next?.querySelector('button') ?? mark).focus({ preventScroll: true });
    };
    row.append(choose, groove, edit, remove);
    list.append(row);
    return row;
  }

  function render() {
    mark.textContent = start === undefined ? 'Start loop' : 'End loop';
    full.textContent = start === undefined ? 'Full song' : 'Cancel';
    full.disabled = mark.disabled;
    full.setAttribute('aria-pressed', String(!active && start === undefined));
    list.hidden = !loops.length;
    loops.forEach((loop, index) => {
      const row = list.children[index] ?? addRow(loop);
      const [choose, groove, edit, remove] = row.querySelectorAll('button');
      const label = clock(loop.a) + ' – ' + clock(loop.b);
      choose.textContent = (active === loop ? '↻ ' : '') + label;
      if (loop.name) {
        const name = document.createElement('strong');
        name.textContent = loop.name;
        choose.prepend(name);
      }
      choose.setAttribute('aria-pressed', String(active === loop));
      groove.textContent = loop.groove ? 'Groove ↗' : '+ Groove';
      edit.title = 'Edit loop name and Groove Scribe link';
      edit.setAttribute('aria-label', 'Edit loop ' + (loop.name || label));
      remove.setAttribute('aria-label', 'Delete loop ' + label);
    });
    trim.hidden = !active;
    status.textContent = start === undefined ? '' : 'A · ' + clock(start) + ' — Press End loop to repeat from here.';
    if (!active) return;
    const { a, b } = active;
    status.textContent = 'Looping ' + (active.name || 'A–B') + ' · ' + tenth(b - a) + 's';
    el('loop-a').textContent = clock(a);
    el('loop-b').textContent = clock(b);
    earlierA.disabled = a < 0.1;
    laterA.disabled = earlierB.disabled = tenth(b - a) <= minLoop;
    laterB.disabled = duration > 0 && tenth(b + 0.1) > duration;
  }

  mark.onclick = () => {
    if (!video) return;
    const now = tenth(transport.position());
    if (start === undefined) {
      active = undefined;
      start = now;
      if (duration && start >= duration) {
        start = 0;
        transport.seekTo(0);
      }
      render();
      transport.play();
    } else if (tenth(now - start) < minLoop) {
      status.textContent = 'Set B at least 0.2s after A (' + clock(start) + ').';
    } else {
      const loop = { id: newPracticeId(), video, a: start, b: now };
      loops.push(loop);
      select(loop);
      save(loop);
    }
  };
  full.onclick = () => select();

  function adjust(edge: 'a' | 'b', delta: number) {
    if (!active) return;
    active[edge] = tenth(active[edge] + delta);
    save(active);
    render();
    if (edge === 'a' || transport.position() >= active.b) transport.seekTo(active.a);
  }
  earlierA.onclick = () => adjust('a', -0.1);
  laterA.onclick = () => adjust('a', 0.1);
  earlierB.onclick = () => adjust('b', -0.1);
  laterB.onclick = () => adjust('b', 0.1);

  return {
    sync,
    attach(videoId?: string) {
      video = videoId;
      mark.disabled = !video;
      list.replaceChildren();
      loops = [];
      duration = 0;
      select();
      sync();
    },
    setDuration(seconds: number) { duration = seconds; render(); },
    get active() { return active; },
    get marking() { return start !== undefined; },
  };
}
