import { grooveUrl, newPracticeId, type PracticePatch, type SongLoop } from '../songs/model';

function grooveLabel(url: string, index: number) {
  const params = new URL(url).searchParams;
  const title = params.get('Title')?.trim() || 'Groove ' + (index + 1);
  const tempo = params.get('Tempo');
  return title + (tempo && /^\d+$/.test(tempo) ? ' · ' + tempo + ' BPM' : '');
}

export function bindGrooves(save: (patch: PracticePatch) => void, pause: () => void) {
  const el = (id: string) => document.getElementById(id)!;
  const dialog = el('groove-dialog') as HTMLDialogElement;
  const links = el('groove-links') as HTMLTextAreaElement;
  const name = el('loop-name') as HTMLInputElement;
  const list = el('groove-list');
  const fallback = el('groove-fallback') as HTMLAnchorElement;
  const unlink = el('groove-unlink');
  let existing = new Set<string>();
  let change: ((name: string, url: string | null) => void) | undefined;

  function open(input: string) {
    const url = grooveUrl(input);
    if (!url) return;
    pause();
    const features = ['popup', 'width=' + window.innerWidth, 'height=' + window.innerHeight,
      'left=' + window.screenX, 'top=' + window.screenY].join(',');
    // Detach the opener before navigating. If popups are blocked, keep a normal link.
    const popup = window.open('about:blank', '_blank', features);
    fallback.hidden = !!popup;
    if (!popup) {
      fallback.href = url;
      fallback.focus();
      return;
    }
    popup.opener = null;
    popup.location.replace(url);
  }

  function edit(loop?: SongLoop, callback?: typeof change, focusLink = false) {
    change = callback;
    el('groove-heading').textContent = loop ? 'Edit loop' : 'Groove Scribe';
    el('loop-name-field').hidden = !loop;
    name.value = loop?.name ?? '';
    el('groove-prompt').textContent = loop ? 'Groove Scribe link (optional)' : 'Song links · one per line';
    links.required = !loop;
    links.value = loop?.groove ?? '';
    links.setCustomValidity('');
    unlink.hidden = !loop?.groove;
    dialog.showModal();
    const target = loop && !focusLink ? name : links;
    target.focus();
    target.select();
  }

  el('groove-add').onclick = () => edit();
  el('groove-cancel').onclick = () => dialog.close();
  unlink.onclick = () => { change?.(name.value.trim(), null); dialog.close(); };
  links.oninput = () => links.setCustomValidity('');
  el('groove-form').onsubmit = event => {
    event.preventDefault();
    const entries = links.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(grooveUrl);
    const urls = [...new Set(entries.filter((url): url is string => !!url))];
    const added = urls.filter(url => !existing.has(url));
    const error = (!change && !urls.length) || entries.includes(null) ? 'Use gscribe.com/share/ or mikeslessons.com/groove/ links, one per line.'
      : change && urls.length > 1 ? 'Choose one groove for this loop.'
      : !change && !added.length ? 'These links are already on this song.' : '';
    if (error) {
      links.setCustomValidity(error);
      links.reportValidity();
      return;
    }
    if (change) change(name.value.trim(), urls[0] ?? null);
    else save({ grooves: Object.fromEntries(added.map(url => [newPracticeId(), url])) });
    dialog.close();
  };

  function render(grooves: Record<string, string> = {}) {
    existing = new Set(Object.values(grooves));
    list.replaceChildren();
    Object.keys(grooves).sort().forEach((id, index) => {
      const url = grooves[id];
      const row = document.createElement('div');
      const launch = document.createElement('button');
      const remove = document.createElement('button');
      launch.type = remove.type = 'button';
      const label = grooveLabel(url, index);
      launch.textContent = label + ' ↗';
      launch.onclick = () => open(url);
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + label);
      remove.onclick = () => save({ grooves: { [id]: null } });
      row.append(launch, remove);
      list.append(row);
    });
  }

  function clear() {
    if (dialog.open) dialog.close();
    name.value = '';
    links.value = '';
    change = undefined;
    fallback.hidden = true;
    fallback.removeAttribute('href');
    render();
  }
  return { edit, open, render, clear };
}
