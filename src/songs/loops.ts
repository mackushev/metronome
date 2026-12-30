import { bindStructure, type StructureActions } from './structure-controls';
import { grooveUrl, newPracticeId, type SongLoop } from './model';
import { bindNavigation, clock, type Section } from './navigation';
import { bindTimestampPaste } from './timestamp-paste';
import type { Chapter } from './youtube-api';

export const tenth = (seconds: number) => Math.round(seconds * 10) / 10;
const minLoop = 0.2;
export interface LoopActions {
  structure?: StructureActions;
  chapters?(id: string, signal: AbortSignal): Promise<Chapter[]>;
  read(): Record<string, SongLoop>;
  saveMany?(loops: Record<string, SongLoop>): Promise<boolean>;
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
  const edit = button('loop-edit');
  const link = button('loop-groove');
  const remove = button('loop-delete');
  const navigation = bindNavigation(section => {
    select();
    transport.seekTo(section.a);
    transport.play();
  }, section => select(active === section ? undefined : section));
  const status = el('loop-status');
  const trim = el('loop-trim');
  const earlierA = button('loop-a-minus'), laterA = button('loop-a-plus');
  const earlierB = button('loop-b-minus'), laterB = button('loop-b-plus');
  let video: string | undefined;
  let loops: Section[] = [];
  let chapters: Section[] = [];
  let active: Section | undefined;
  let start: number | undefined;
  let duration = 0;
  const structure = bindStructure(actions.structure, transport.position, sections => {
    chapters = sections;
    const playing = active;
    if (playing?.chapter) active = chapters.find(c => c.id === playing.id && c.name === playing.name);
    render();
  });
  const paste = bindTimestampPaste(() => ({ video, duration, loops }), actions.saveMany,
    actions.structure ? structure.paste : undefined);

  function save({ id, ...loop }: Section) {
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
      delete loop.link;
      Object.assign(loop, value, { id });
      return loop;
    });
    if (active && !active.chapter && !loops.includes(active)) active = undefined;
    if (actions.structure) structure.sync();
    else render();
  }

  function select(loop?: Section) {
    start = undefined;
    active = loop;
    render();
    if (loop) {
      transport.seekTo(loop.a);
      transport.play();
    }
  }

  function personal(section: Section): Section {
    if (!section.chapter) return section;
    const { video, name, a, b } = section;
    const copy = { video, name, a, b, id: newPracticeId() };
    loops.push(copy);
    active = copy;
    return copy;
  }

  function editLoop(focusLink: boolean) {
    const section = active;
    if (!section) return;
    actions.edit(section, (name, url) => {
      if (section !== active) return;
      const loop = personal(section);
      if (name) loop.name = name;
      else delete loop.name;
      delete loop.groove;
      delete loop.link;
      if (url) loop[grooveUrl(url) ? 'groove' : 'link'] = url;
      save(loop);
      render();
    }, focusLink);
  }
  edit.onclick = () => editLoop(false);
  link.onclick = () => {
    const url = active?.link ?? active?.groove;
    if (url) actions.open(url);
    else editLoop(true);
  };
  remove.onclick = () => {
    if (!active || active.chapter) return;
    const id = active.id;
    loops = loops.filter(loop => loop !== active);
    select();
    actions.save(id, null);
    mark.focus({ preventScroll: true });
  };

  function render() {
    paste.preview();
    mark.textContent = start === undefined ? 'Start loop' : 'End loop';
    full.textContent = start === undefined ? 'Full song' : 'Cancel';
    full.disabled = mark.disabled;
    full.setAttribute('aria-pressed', String(!active && start === undefined));
    navigation.render([...loops, ...chapters.filter(c => c.b - c.a >= minLoop)], active, duration, transport.position());
    el('loop-actions').hidden = !active;
    const url = active?.link ?? active?.groove;
    link.textContent = url ? 'Link ↗' : '+ Link';
    link.title = url || 'Attach a link';
    remove.hidden = !!active?.chapter;
    edit.textContent = active?.chapter ? '✎ Save a copy' : '✎ Name';
    trim.hidden = !active;
    status.textContent = start === undefined ? '' : 'A · ' + clock(start) + ' — Press End loop to repeat from here.';
    if (!active) return;
    const { a, b } = active;
    status.textContent = 'Looping ' + (active.name || 'A–B') + ' · ' + tenth(b - a) + 's';
    el('loop-a').textContent = clock(a);
    el('loop-b').textContent = clock(b);
    earlierA.disabled = a < 0.1;
    laterA.disabled = earlierB.disabled = Math.round(b * 10) - Math.round(a * 10) <= minLoop * 10;
    laterB.disabled = duration > 0 && tenth(b + 0.1) > duration;
  }

  mark.onclick = () => {
    if (!video) return;
    const now = Math.min(duration || Infinity, tenth(transport.position()));
    if (start === undefined) {
      active = undefined;
      start = now;
      if (duration && start >= duration) {
        start = 0;
        transport.seekTo(0);
      }
      render();
      transport.play();
    } else if (Math.round(now * 10) - Math.round(start * 10) < minLoop * 10) {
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
    active = personal(active);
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
    sync, full: () => select(),
    attach(videoId?: string) {
      video = videoId;
      mark.disabled = !video;
      paste.reset();
      navigation.reset();
      chapters = [];
      loops = [];
      duration = 0;
      active = start = undefined;
      structure.attach(videoId);
      if (!video) render();
      else sync();
    },
    followPlayback: navigation.followPlayback,
    update: navigation.update,
    setChapters: structure.setChapters,
    bounds: structure.bounds,
    setDuration(seconds: number) {
      duration = seconds;
      structure.setDuration(seconds);
    },
    get active() { return active; },
    get marking() { return start !== undefined; },
  };
}
