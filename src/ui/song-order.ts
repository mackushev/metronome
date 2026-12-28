import type { Song, SongCloud } from '../songs/model';

function orderedSongs(songs: Map<string, Song>, order: string[]) {
  const ranks = new Map(order.map((id, i) => [id, i]));
  return [...songs.entries()].sort(([idA, a], [idB, b]) =>
    (ranks.get(idA) ?? order.length) - (ranks.get(idB) ?? order.length) ||
    a.title.localeCompare(b.title) || a.artist.localeCompare(b.artist) || idA.localeCompare(idB));
}

// Only shuffle the visible slots. A search must not move any hidden songs.
function moveSong(ids: string[], visible: string[], from: number, to: number) {
  const slots = new Set(visible);
  const moved = [...visible];
  moved.splice(to, 0, ...moved.splice(from, 1));
  let i = 0;
  return ids.map(id => slots.has(id) ? moved[i++] : id);
}

export function bindSongOrder(list: HTMLElement, render: () => void) {
  const status = document.getElementById('song-order-status')!;
  let order: string[] = [];
  let unsubscribe: (() => void) | undefined;
  let save: ((ids: string[]) => void) | undefined;
  let session = 0;
  let cancelDrag: (() => void) | undefined;

  function connect(uid: string | null, cloud?: SongCloud) {
    const token = ++session;
    unsubscribe?.();
    unsubscribe = undefined;
    save = undefined;
    cancelDrag?.();
    order = [];
    status.textContent = '';
    if (!uid || !cloud) return;

    const key = 'metronome.songOrder:' + uid;
    let version = 0;
    let localOnly = false;
    const localMessage = 'Order saved in this browser only. Check Firestore access.';
    function loadLocal() {
      try {
        const ids = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) {
          order = ids;
          status.textContent = localMessage;
        }
      } catch { /* Storage is optional. */ }
    }
    function saveLocal(ids: string[]) {
      order = ids;
      try {
        localStorage.setItem(key, JSON.stringify(ids));
        status.textContent = localMessage;
      } catch { status.textContent = 'Could not save this order. Try again.'; }
    }
    save = ids => {
      const current = ++version;
      order = ids;
      if (localOnly) return saveLocal(ids);
      void cloud.saveOrder(uid, ids).then(() => {
        if (session !== token || version !== current) return;
        status.textContent = '';
        try { localStorage.removeItem(key); } catch { /* Storage is optional. */ }
      }, () => {
        if (session !== token || version !== current) return;
        saveLocal(ids);
        render();
      });
    };
    unsubscribe = cloud.watchOrder(uid, ids => {
      if (session !== token) return;
      if (ids.length === order.length && order.every((id, i) => id === ids[i]) && (version || ids.length)) return;
      order = ids;
      status.textContent = '';
      if (!ids.length && !version) loadLocal();
      render();
    }, () => {
      if (session !== token) return;
      localOnly = true;
      if (!version) loadLocal();
      render();
    });
  }

  function arrange(songs: Map<string, Song>, query: string) {
    cancelDrag?.();
    const sorted = orderedSongs(songs, order);
    const matches = sorted.filter(([, song]) => (song.title + ' ' + song.artist).toLowerCase().includes(query));
    const visible = matches.map(([id]) => id);

    function move(from: number, to: number) {
      if (!save || to === from || to < 0 || to >= visible.length) return;
      save(moveSong(sorted.map(([id]) => id), visible, from, to));
      render();
      const grip = list.children[to]?.querySelector<HTMLElement>('.song-grip');
      grip?.focus({ preventScroll: true });
      grip?.scrollIntoView?.({ block: 'nearest' });
    }

    function append(button: HTMLButtonElement, index: number) {
      const row = document.createElement('div');
      row.className = 'song-row';
      row.append(button);
      list.append(row);
      if (matches.length < 2) return;
      const grip = document.createElement('div');
      grip.className = 'song-grip';
      grip.tabIndex = 0;
      grip.dataset.moveSong = visible[index];
      grip.title = 'Drag to reorder or use ↑ and ↓';
      grip.setAttribute('role', 'slider');
      grip.setAttribute('aria-label', 'Move ' + matches[index][1].title);
      grip.setAttribute('aria-orientation', 'vertical');
      grip.setAttribute('aria-valuemin', '1');
      grip.setAttribute('aria-valuemax', String(visible.length));
      grip.setAttribute('aria-valuenow', String(index + 1));
      grip.onkeydown = event => {
        const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: visible.length - 1 }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        move(index, target);
      };
      grip.onpointerdown = event => beginDrag(event, grip, row, index, move);
      row.append(grip);
    }
    return { matches, append };
  }

  function beginDrag(event: PointerEvent, grip: HTMLElement, row: HTMLElement, index: number,
    move: (from: number, to: number) => void) {
    if (event.button !== 0 || cancelDrag) return;
    const { pointerId, clientY: start } = event;
    grip.setPointerCapture?.(pointerId);
    let y = start, target = index, frame = 0;
    const offset = start - row.getBoundingClientRect().top;
    const rows = [...list.children] as HTMLElement[];
    // Measure the row centers once. Only the list and page scroll while dragging.
    const centers = rows.map(item => {
      const rect = item.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    const origin = row.getBoundingClientRect();
    const initialScroll = list.scrollTop + window.scrollY;

    function preview() {
      const bounds = list.getBoundingClientRect();
      const top = Math.max(bounds.top, 0), bottom = Math.min(bounds.bottom, window.innerHeight);
      const direction = y < top + 32 ? -1 : y > bottom - 32 ? 1 : 0;
      if (direction) {
        const scroller = list.scrollHeight > list.clientHeight ? list : document.scrollingElement;
        if (scroller) {
          const before = scroller.scrollTop;
          scroller.scrollTop += direction * 10;
          if (scroller.scrollTop !== before) frame = requestAnimationFrame(preview);
        }
      }
      const scroll = list.scrollTop + window.scrollY - initialScroll;
      const desired = y - offset;
      const delta = Math.max(bounds.top, Math.min(bounds.bottom - origin.height, desired)) - origin.top + scroll;
      const center = desired + origin.height / 2 + scroll;
      delete rows[target].dataset.drop;
      target = index;
      while (target > 0 && center <= centers[target - 1]) target--;
      while (target + 1 < centers.length && center >= centers[target + 1]) target++;
      if (target !== index) rows[target].dataset.drop = target > index ? 'after' : 'before';
      row.style.transform = 'translateY(' + delta + 'px)';
    }

    const cancel = () => {
      cancelDrag = undefined;
      if (frame) cancelAnimationFrame(frame);
      delete rows[target].dataset.drop;
      row.classList.remove('dragging');
      row.style.transform = '';
      grip.onpointermove = grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = null;
      if (grip.hasPointerCapture?.(pointerId)) grip.releasePointerCapture(pointerId);
    };
    cancelDrag = cancel;
    grip.onpointermove = moveEvent => {
      if (moveEvent.pointerId !== pointerId) return;
      y = moveEvent.clientY;
      if (Math.abs(y - start) < 4 && !row.classList.contains('dragging')) return;
      row.classList.add('dragging');
      if (frame) cancelAnimationFrame(frame);
      preview();
    };
    grip.onpointerup = up => {
      if (up.pointerId !== pointerId) return;
      cancel();
      move(index, target);
    };
    grip.onpointercancel = grip.onlostpointercapture = cancel;
  }

  document.addEventListener('keydown', event => { if (event.key === 'Escape') cancelDrag?.(); });
  return { connect, arrange };
}
