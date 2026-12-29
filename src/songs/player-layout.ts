export function bindPlayerLayout(screen: HTMLElement, followPlayback: () => void) {
  const media = document.getElementById('song-media')!;
  const versions = document.getElementById('song-version')!;
  const speed = document.getElementById('song-speed')!;
  const portrait = window.matchMedia?.('(max-width: 640px) and (orientation: portrait)');
  const back = document.getElementById('player-back')!;
  const bar = document.querySelector<HTMLElement>('.song-speed-control')!;
  const toggle = document.getElementById('song-tools-toggle')!;
  const panel = document.getElementById('song-tools')!;
  const close = document.getElementById('song-tools-close')!;
  const handle = document.getElementById('song-tools-title')!;
  const dragTitle = handle.title;
  let position: { x: number; y: number } | undefined;
  let drag: { id: number; dx: number; dy: number } | undefined;

  function placePanel() {
    if (portrait?.matches || panel.hidden || !position) return;
    const { width, height } = panel.getBoundingClientRect();
    const x = Math.max(8, Math.min(position.x, document.documentElement.clientWidth - width - 8));
    const y = Math.max(8, Math.min(position.y, window.innerHeight - height - 8));
    panel.style.left = x + 'px';
    panel.style.top = y + 'px';
  }

  function move(x: number, y: number) {
    position = { x, y };
    panel.classList.add('moved');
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
    if (portrait?.matches || drag || event.button !== 0) return;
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
    if (portrait?.matches) return;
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
  back.onclick = () => document.getElementById('song-back')!.click();

  // Only scroll the chip row. scrollIntoView would also move the video.
  function revealVersion() {
    if (!portrait?.matches || versions.hidden || versions.scrollWidth <= versions.clientWidth) return;
    const active = versions.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!active) return;
    const row = versions.getBoundingClientRect();
    const chip = active.getBoundingClientRect();
    if (chip.left < row.left) versions.scrollLeft += chip.left - row.left;
    else if (chip.right > row.right) versions.scrollLeft += chip.right - row.right;
  }

  function updateLayout() {
    const docked = !!portrait?.matches;
    stopDrag();
    media.classList.toggle('phone-player', docked);
    speed.setAttribute('aria-orientation', docked ? 'horizontal' : 'vertical');
    handle.tabIndex = docked ? -1 : 0;
    handle.title = docked ? '' : dragTitle;
    revealVersion();
    placePanel();
  }
  portrait?.addEventListener('change', updateLayout);
  updateLayout();

  // Keep the dragged panel on screen when the window or the loop list changes size.
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(placePanel).observe(panel);
  window.addEventListener('resize', placePanel);

  function colorSpeed(percent: number) {
    const amount = Math.min(1, Math.abs(percent - 100) / (percent < 100 ? (screen.classList.contains('has-audio') ? 50 : 30) : 10));
    bar.dataset.speed = percent === 100 ? 'normal' : percent < 100 ? 'slow' : 'fast';
    bar.style.setProperty('--speed-change', Math.round(amount * 100) + '%');
  }

  return { colorSpeed, revealVersion, close: () => showPanel(false) };
}
