import { clock, type Section } from './navigation';
import { ranges, suggestedBounds, type Arrangement, type Choice } from './structure';
import type { Cue } from '../../shared/timestamps';

export interface StructureActions {
  read(id: string): Arrangement | undefined;
  save(id: string, value: Arrangement | null): Promise<boolean>;
  prepare(id: string, signal: AbortSignal): Promise<void>;
  choices(id: string, duration: number): Choice[];
}

export function bindStructure(actions: StructureActions | undefined, position: () => number,
  changed: (sections: Section[]) => void) {
  const panel = document.querySelector<HTMLDetailsElement>('#structure')!;
  const el = (id: string) => document.getElementById('structure-' + id)!;
  const button = (id: string) => el(id) as HTMLButtonElement;
  const source = el('source') as HTMLSelectElement;
  const part = el('part') as HTMLSelectElement;
  const skip = el('skip') as HTMLInputElement;
  const hint = el('hint');
  let video = '';
  let duration = 0;
  let description: Cue[] = [];
  let session: AbortController | undefined;
  let saved: Arrangement = {};
  let draft: Arrangement = {};
  let options: Choice[] = [];
  let selected: Choice | undefined;
  let dirty = false;
  let saving = false;
  let lookup = '';

  function choices() {
    const all = actions?.choices(video, duration) ?? [];
    if (description.length && !all.some(c => c.badge === 'YouTube')) {
      all.unshift({ label: 'YouTube description', marks: description, badge: 'YouTube' });
    }
    return all;
  }

  function render(note = '') {
    options = choices();
    const custom = draft.marks;
    selected = custom ? { label: draft.source || 'My structure', marks: custom, badge: 'Saved' } : options[0];
    const label = selected?.label ?? 'No chapters';
    const offset = draft.offset ?? 0;
    const marks = selected?.marks ?? [];
    const key = part.value;
    const limited = !!(draft.start || draft.end);
    const summary = (limited && !draft.bypass ? ' · Trimmed' : '') + (dirty ? ' · Unsaved' : '');
    el('summary').textContent = 'Structure' + summary + ' · ' + (custom ? '' : 'Auto · ') + label;
    source.replaceChildren(new Option('Auto · ' + (options[0]?.label ?? 'No chapters'), 'auto'));
    if (custom?.length) source.add(new Option('Selected · ' + label, 'selected'));
    options.forEach((value, i) => source.add(new Option(value.label + ' (' + value.marks.length + ')', String(i))));
    source.add(new Option('Personal loops only', 'off'));
    source.value = custom ? custom.length ? 'selected' : 'off' : 'auto';
    part.replaceChildren(...marks.map((m, i) => new Option(m.name, String(i))));
    if (key && Number(key) < marks.length) part.value = key;
    el('shift').hidden = el('align').hidden = !marks.length;
    el('offset').textContent = (offset > 0 ? '+' : '') + offset.toFixed(1) + 's';
    button('start').textContent = draft.start ? 'In ' + clock(draft.start) : 'Set start';
    button('end').textContent = draft.end ? 'Out ' + clock(draft.end) : 'Set end';
    const suggestion = suggestedBounds(marks, duration, offset);
    const detect = button('detect');
    detect.hidden = limited || !suggestion;
    if (suggestion) {
      detect.textContent = 'Use music range · ' + clock(suggestion.start) + ' – ' + clock(suggestion.end);
      detect.onclick = () => edit({ ...draft, ...suggestion, bypass: false });
    }
    button('clear').disabled = !limited || saving;
    el('bounds').hidden = !limited;
    skip.checked = !draft.bypass;
    button('undo').disabled = !dirty || saving;
    button('save').disabled = saving || (!dirty && (custom !== undefined || !marks.length));
    panel.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>('button, select, input').forEach(node => {
      if (node !== button('undo') && node !== button('save') && node !== button('clear')) {
        node.disabled = saving;
      }
    });
    const sections = ranges(marks, duration, offset).map(({ a, b, name, index }) => ({
      a, b, name, video, id: 'section-' + index, chapter: true, badge: selected?.badge,
    }));
    hint.textContent = note || (saving ? 'Saving…' : sections.length < marks.length ?
      'Some sections fall outside this recording.' : lookup);
    changed(sections);
  }

  function edit(value: Arrangement) {
    if (saving) return;
    draft = value;
    dirty = true;
    render();
  }

  function choose(choice: Choice) {
    part.value = '0';
    edit({ ...draft, marks: choice.marks, source: choice.label, offset: 0 });
  }

  source.onchange = () => {
    if (source.value === 'auto') {
      const next = { ...draft };
      delete next.source;
      delete next.marks;
      delete next.offset;
      edit(next);
    } else if (source.value === 'off') choose({ label: 'Personal loops only', marks: [], badge: '' });
    else if (source.value !== 'selected') choose(options[Number(source.value)]);
  };

  function shift(value: number) {
    if (!selected) return;
    const offset = Math.round(value * 1000) / 1000;
    if ((duration && Math.abs(offset) >= duration) || !ranges(selected.marks, duration, offset).length) {
      hint.textContent = 'Keep at least one section inside the track.';
      return;
    }
    edit({ ...draft, source: selected.label, marks: selected.marks, offset });
  }
  for (const control of panel.querySelectorAll<HTMLButtonElement>('[data-offset]')) {
    control.onclick = () => shift((draft.offset || 0) + Number(control.dataset.offset));
  }
  button('here').onclick = () => {
    const mark = selected?.marks[Number(part.value)];
    if (mark) shift(position() - mark.at);
  };

  function boundary(edge: 'start' | 'end') {
    const at = Math.round(position() * 1000) / 1000;
    const next = { ...draft, [edge]: at, bypass: false };
    if (!duration || at > duration || (next.end ?? duration) < (next.start ?? 0) + 0.2) {
      hint.textContent = 'Set the end at least 0.2s after the start.';
      return;
    }
    edit(next);
  }
  button('start').onclick = () => boundary('start');
  button('end').onclick = () => boundary('end');
  skip.onchange = () => edit({ ...draft, bypass: !skip.checked });
  button('clear').onclick = () => {
    const next = { ...draft };
    delete next.start;
    delete next.end;
    delete next.bypass;
    edit(next);
  };
  button('undo').onclick = () => { draft = saved; dirty = false; render(); };
  button('save').onclick = async () => {
    if (!actions || !session || saving) return;
    const token = session;
    // Saving an automatic suggestion explicitly pins it for this recording.
    const value = !dirty && selected ? { ...draft, source: selected.label, marks: selected.marks } : { ...draft };
    if (duration) value.duration = duration;
    saving = true;
    render();
    const ok = await actions.save(video, value).catch(() => false);
    if (session !== token) return;
    saving = false;
    if (ok) {
      saved = draft = value;
      dirty = false;
    }
    render(ok ? 'Saved for this version.' : 'Could not save. Retry or cancel.');
  };

  return {
    attach(id?: string) {
      session?.abort();
      session = undefined;
      video = id ?? '';
      panel.hidden = !actions || !id;
      panel.open = dirty = saving = false;
      duration = 0;
      description = [];
      part.replaceChildren();
      lookup = '';
      saved = draft = id ? actions?.read(id) ?? {} : {};
      if (!id || !actions) return;
      const request = session = new AbortController();
      void actions.prepare(id, request.signal).catch(() => {
        if (!request.signal.aborted) lookup = 'Comment search unavailable. Other sources still work.';
      }).finally(() => { if (!request.signal.aborted) render(); });
    },
    sync() {
      if (!video || !actions) return;
      saved = actions.read(video) ?? {};
      if (!dirty && !saving) draft = saved;
      render();
    },
    setDuration(seconds: number) { duration = seconds; render(); },
    setChapters(items: Cue[]) { description = items; render(); },
    paste(marks: Cue[]) {
      if (saving) return;
      choose({ label: 'Pasted timestamps', marks, badge: 'Saved' });
      panel.open = true;
      hint.textContent = 'Previewing pasted sections. Save to keep them.';
    },
    bounds() {
      if (draft.bypass || (!draft.start && !draft.end)) return;
      const start = draft.start ?? 0;
      const end = Math.min(draft.end ?? Infinity, duration || Infinity);
      if (end > start) return { start, end };
    },
  };
}
