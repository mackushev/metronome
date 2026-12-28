import { grooveUrl, newPracticeId, type PracticePatch } from '../songs/model';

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
  const list = el('groove-list');
  const fallback = el('groove-fallback') as HTMLAnchorElement;
  const unlink = el('groove-unlink');
  let existing = new Set<string>();
  let change: ((url: string | null) => void) | undefined;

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

  function edit(url?: string, callback?: (url: string | null) => void) {
    change = callback;
    el('groove-prompt').textContent = change ? 'Link for this loop' : 'Song links · one per line';
    links.value = url ?? '';
    links.setCustomValidity('');
    unlink.hidden = !url;
    dialog.showModal();
    links.select();
  }

  el('groove-add').onclick = () => edit();
  el('groove-cancel').onclick = () => dialog.close();
  unlink.onclick = () => { change?.(null); dialog.close(); };
  links.oninput = () => links.setCustomValidity('');
  el('groove-form').onsubmit = event => {
    event.preventDefault();
    const entries = links.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(grooveUrl);
    const urls = [...new Set(entries.filter((url): url is string => !!url))];
    const added = urls.filter(url => !existing.has(url));
    const error = !urls.length || entries.includes(null) ? 'Paste a mikeslessons.com/groove/ link on each line.'
      : change && urls.length !== 1 ? 'Choose one groove for this loop.'
      : !change && !added.length ? 'These links are already on this song.' : '';
    if (error) {
      links.setCustomValidity(error);
      links.reportValidity();
      return;
    }
    if (change) change(urls[0]);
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
    links.value = '';
    change = undefined;
    fallback.hidden = true;
    fallback.removeAttribute('href');
    render();
  }
  return { edit, open, render, clear };
}
