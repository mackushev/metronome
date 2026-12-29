// Compare the visible 16:9 picture, not the area of a letterboxed iframe.
export function videoLayout(width: number, height: number, expanded?: boolean) {
  const ratio = 16 / 9;
  // Give the picture priority if a full-width frame takes at least 3/4 of the window.
  if (!(expanded ?? (width / ratio >= height * 0.75))) return 'inline';
  const bottom = Math.min(width, (height - 58) * ratio);
  const side = Math.min(width - 64, height * ratio);
  return height >= 320 && side > bottom ? 'side' : 'bottom';
}

export function bindPlayerLayout(screen: HTMLElement, followPlayback: () => void) {
  const app = document.getElementById('app')!;
  const versions = document.getElementById('song-version')!;
  const player = document.getElementById('song-player')!;
  const size = document.getElementById('player-size')!;
  const back = document.getElementById('player-back')!;
  let expanded: boolean | undefined;
  const bar = document.querySelector<HTMLElement>('.song-speed-control')!;
  const toggle = document.getElementById('song-tools-toggle')!;
  const panel = document.getElementById('song-tools')!;
  const close = document.getElementById('song-tools-close')!;
  const handle = document.getElementById('song-tools-title')!;
  let position: { x: number; y: number } | undefined;
  let drag: { id: number; dx: number; dy: number } | undefined;

  function placePanel() {
    if (panel.hidden) return;
    if (position) {
      const { width, height } = panel.getBoundingClientRect();
      const x = Math.max(8, Math.min(position.x, document.documentElement.clientWidth - width - 8));
      const y = Math.max(8, Math.min(position.y, window.innerHeight - height - 8));
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
      return;
    }
    if (player.dataset.layout === 'side') {
      panel.classList.remove('below');
      panel.style.maxHeight = '';
      return;
    }
    const rect = bar.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    panel.classList.toggle('below', below > rect.top);
    panel.style.maxHeight = Math.max(100, Math.max(rect.top, below) - 16) + 'px';
  }

  function move(x: number, y: number) {
    position = { x, y };
    panel.classList.remove('below');
    panel.classList.add('moved');
    panel.style.maxHeight = '';
    placePanel();
  }

  function stopDrag() {
    if (!drag) return;
    const { id } = drag;
    drag = undefined;
    panel.classList.remove('dragging');
    if (handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
  }
  handle.onpointerdown = event => {
    if (drag || event.button !== 0) return;
    const rect = panel.getBoundingClientRect();
    drag = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    handle.setPointerCapture?.(event.pointerId);
    panel.classList.add('dragging');
  };
  handle.onpointermove = event => {
    if (drag && drag.id === event.pointerId) move(event.clientX - drag.dx, event.clientY - drag.dy);
  };
  handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = event => {
    if (drag?.id === event.pointerId) stopDrag();
  };
  handle.onkeydown = event => {
    const rect = panel.getBoundingClientRect();
    switch (event.key) {
      case 'ArrowLeft': move(rect.left - 16, rect.top); break;
      case 'ArrowRight': move(rect.left + 16, rect.top); break;
      case 'ArrowUp': move(rect.left, rect.top - 16); break;
      case 'ArrowDown': move(rect.left, rect.top + 16); break;
      case 'Home':
        position = undefined;
        panel.classList.remove('moved');
        panel.style.left = panel.style.top = '';
        placePanel();
        break;
      default: return;
    }
    event.preventDefault();
  };

  function showPanel(open: boolean) {
    if (!open) stopDrag();
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      panel.scrollTop = 0;
      placePanel();
      followPlayback();
      close.focus({ preventScroll: true });
    }
  }

  function dismiss() {
    showPanel(false);
    toggle.focus({ preventScroll: true });
  }
  toggle.onclick = () => showPanel(!!panel.hidden);
  close.onclick = dismiss;
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open]')) dismiss();
  });
  document.addEventListener('pointerdown', event => {
    if (screen.classList.contains('has-audio') && screen.contains(event.target as Node)) return;
    if (!panel.hidden && !bar.contains(event.target as Node) && !document.querySelector('dialog[open]')) showPanel(false);
  });
  window.addEventListener('scroll', placePanel, { passive: true });

  back.onclick = () => document.getElementById('song-back')!.click();
  size.onclick = () => {
    expanded = !player.dataset.layout;
    fit();
    (document.scrollingElement ?? document.documentElement).scrollTop = 0;
  };

  function fit() {
    if (player.closest('[hidden]')) return;
    const audio = screen.classList.contains('has-audio');
    size.hidden = audio;
    const layout = audio ? 'inline' : videoLayout(document.documentElement.clientWidth || window.innerWidth, window.innerHeight, expanded);
    const large = layout !== 'inline';
    back.hidden = !large;
    size.setAttribute('aria-pressed', String(large));
    size.title = large ? 'Show song details' : 'Expand video';
    size.setAttribute('aria-label', size.title);
    if (!large) delete player.dataset.layout;
    else if (player.dataset.layout !== layout) {
      player.dataset.layout = layout;
      (document.scrollingElement ?? document.documentElement).scrollTop = 0;
    }
    // The picker precedes the header in side mode and can wrap onto multiple lines.
    if (layout === 'side' && !versions.hidden) {
      app.style.setProperty('--version-height', versions.offsetHeight + 'px');
    } else {
      app.style.removeProperty('--version-height');
    }
    if (large) {
      placePanel();
      return;
    }
    if (audio) { placePanel(); return; }
    const video = screen.getBoundingClientRect();
    if (!video.width) return;
    const controls = bar.getBoundingClientRect();
    // Measure the actual title and version rows; both can wrap. Keep a bottom inset.
    const reserved = video.top + window.scrollY + controls.bottom - video.bottom + 12;
    screen.style.setProperty('--video-reserved', Math.ceil(reserved) + 'px');
    // In short landscape windows the header must scroll away to fit the player.
    if (window.scrollY === 0 && window.innerHeight - reserved < 200) {
      screen.scrollIntoView({ block: 'start' });
    }
    placePanel();
  }

  if (typeof ResizeObserver !== 'undefined') {
    // Re-clamp when the loop list or the trim controls change the panel height.
    new ResizeObserver(() => { if (position) placePanel(); }).observe(panel);
    const observer = new ResizeObserver(fit);
    for (const row of document.querySelectorAll('.top-bar, #library > .song-bar, .song-heading, #song-version, .song-speed-control')) {
      observer.observe(row);
    }
  }
  window.addEventListener('resize', fit);

  function colorSpeed(percent: number) {
    const amount = Math.min(1, Math.abs(percent - 100) / (percent < 100 ? (screen.classList.contains('has-audio') ? 50 : 30) : 10));
    bar.dataset.speed = percent === 100 ? 'normal' : percent < 100 ? 'slow' : 'fast';
    bar.style.setProperty('--speed-change', Math.round(amount * 100) + '%');
  }

  function showVideo() {
    fit();
    if (player.dataset.layout) {
      (document.scrollingElement ?? document.documentElement).scrollTop = 0;
      back.focus({ preventScroll: true });
    }
  }

  return { showVideo, colorSpeed, close: () => showPanel(false) };
}
