import { grooveUrl, newPracticeId, practiceUrl, type PracticePatch, type SongLoop } from '../songs/model';

function linkLabel(url: string, index: number) {
  const { host, pathname, searchParams } = new URL(url);
  if (grooveUrl(url)) {
    const title = searchParams.get('Title')?.trim() || 'Groove ' + (index + 1);
    const tempo = searchParams.get('Tempo');
    return title + (tempo && /^\d+$/.test(tempo) ? ' · ' + tempo + ' BPM' : '');
  }
  const site = host.replace(/^www\./, '');
  let page = pathname.split('/').filter(Boolean).at(-1) ?? '';
  try { page = decodeURIComponent(page); } catch { /* Leave malformed escapes as text. */ }
  if (site === 'songsterr.com') {
    page = page.replace(/-s\d+$/, '').replace(/-/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  }
  if (page.length > 72) page = page.slice(0, 71) + '…';
  return page ? site + ' · ' + page : site;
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
    const url = practiceUrl(input);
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
    el('groove-heading').textContent = loop ? 'Edit loop' : 'Add links';
    el('loop-name-field').hidden = !loop;
    name.value = loop?.name ?? '';
    el('groove-prompt').textContent = loop ? 'Link (optional)' : 'One web link per line';
    links.required = !loop;
    links.value = loop?.link ?? loop?.groove ?? '';
    links.setCustomValidity('');
    unlink.hidden = !links.value;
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
    const entries = links.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(practiceUrl);
    const urls = [...new Set(entries.filter((url): url is string => !!url))];
    const added = urls.filter(url => !existing.has(url));
    const error = (!change && !urls.length) || entries.includes(null) ? 'Enter a valid HTTP or HTTPS link on each line.'
      : change && urls.length > 1 ? 'Choose one link for this loop.'
      : !change && !added.length ? 'These links are already on this song.' : '';
    if (error) {
      links.setCustomValidity(error);
      links.reportValidity();
      return;
    }
    if (change) change(name.value.trim(), urls[0] ?? null);
    else {
      const patch: PracticePatch = {};
      for (const url of added) {
        const group = grooveUrl(url) ? 'grooves' : 'links';
        (patch[group] ??= {})[newPracticeId()] = url;
      }
      save(patch);
    }
    dialog.close();
  };

  function render(grooves: Record<string, string> = {}, links: Record<string, string> = {}) {
    const all = { ...grooves, ...links };
    existing = new Set();
    list.replaceChildren();
    Object.keys(all).sort().forEach((id, index) => {
      const url = practiceUrl(all[id]);
      if (!url) return;
      existing.add(url);
      const row = document.createElement('div');
      const launch = document.createElement('button');
      const remove = document.createElement('button');
      launch.type = remove.type = 'button';
      const label = linkLabel(url, index);
      launch.title = url;
      launch.textContent = label + ' ↗';
      launch.onclick = () => open(url);
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + label);
      const group = Object.hasOwn(links, id) ? 'links' : 'grooves';
      remove.onclick = () => save({ [group]: { [id]: null } });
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
