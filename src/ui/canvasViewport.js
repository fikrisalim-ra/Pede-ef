const MIN_SCALE = 0.25;
const MAX_SCALE = 4.0;

function isTypingTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Membuat viewport interaktif dengan dukungan Pan (Hand Tool + Space shortcut + middle click),
 * Zoom (tombol, Fit to Screen, 100%, Ctrl+Scroll terpusat ke kursor), dan Mode Fullscreen.
 *
 * @param {object} options
 * @param {HTMLElement} options.stageEl - Elemen container viewport (overflow-hidden)
 * @param {HTMLElement} options.worldEl - Elemen yang dikenai CSS transform translate3d + scale
 * @param {HTMLElement} options.contentEl - Elemen halaman PDF di dalam worldEl (untuk ukur fit-to-screen)
 * @param {HTMLElement} options.fullscreenHost - Elemen wrapper yang akan diperluas saat fullscreen
 * @param {() => boolean} options.isActive - Apakah modul pemilik viewport sedang tampil aktif
 * @param {() => boolean} [options.isHandToolSelected] - Apakah Hand Tool sedang dipilih user
 * @param {(panningViaSpace: boolean) => void} [options.onSpacePanChange]
 * @param {(scale: number) => void} [options.onZoomChange]
 * @param {(isFullscreen: boolean) => void} [options.onFullscreenChange]
 */
export function createCanvasViewport({
  stageEl,
  worldEl,
  contentEl,
  fullscreenHost,
  isActive,
  isHandToolSelected = () => false,
  onSpacePanChange,
  onZoomChange,
  onFullscreenChange,
}) {
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let spacePressed = false;
  let isPanning = false;
  let panPointerId = null;
  let panStartX = 0;
  let panStartY = 0;
  let panOriginTx = 0;
  let panOriginTy = 0;
  let isFullscreen = false;

  worldEl.style.transformOrigin = '0 0';
  worldEl.style.willChange = 'transform';

  function applyTransform() {
    worldEl.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    onZoomChange?.(scale);
  }

  function isHandModeActive() {
    return Boolean(spacePressed || isHandToolSelected());
  }

  function syncCursor() {
    const hand = isHandModeActive();
    stageEl.classList.toggle('cursor-grab-force', hand && !isPanning);
    stageEl.classList.toggle('cursor-grabbing-force', isPanning);
  }

  function getContentNaturalSize() {
    const w = contentEl.offsetWidth || 600;
    const h = contentEl.offsetHeight || 840;
    return { w, h };
  }

  function centerAtScale(nextScale) {
    const stageRect = stageEl.getBoundingClientRect();
    if (!stageRect.width || !stageRect.height) return;
    const { w, h } = getContentNaturalSize();
    scale = Math.min(Math.max(nextScale, MIN_SCALE), MAX_SCALE);
    tx = (stageRect.width - w * scale) / 2;
    ty = (stageRect.height - h * scale) / 2;
    applyTransform();
  }

  function fitToScreen(padding = 40) {
    const stageRect = stageEl.getBoundingClientRect();
    if (!stageRect.width || !stageRect.height) return;
    const { w, h } = getContentNaturalSize();
    const availW = Math.max(stageRect.width - padding * 2, 120);
    const availH = Math.max(stageRect.height - padding * 2, 120);
    const fitScale = Math.min(availW / w, availH / h, 1.5);
    centerAtScale(fitScale);
  }

  function zoomAroundPoint(nextScale, clientX, clientY) {
    const clamped = Math.min(Math.max(nextScale, MIN_SCALE), MAX_SCALE);
    const stageRect = stageEl.getBoundingClientRect();
    const px = clientX - stageRect.left;
    const py = clientY - stageRect.top;

    const worldX = (px - tx) / scale;
    const worldY = (py - ty) / scale;

    scale = clamped;
    tx = px - worldX * scale;
    ty = py - worldY * scale;
    applyTransform();
  }

  function zoomByStep(delta) {
    const stageRect = stageEl.getBoundingClientRect();
    const cx = stageRect.left + stageRect.width / 2;
    const cy = stageRect.top + stageRect.height / 2;
    const next = Math.round((scale + delta) * 20) / 20;
    zoomAroundPoint(next, cx, cy);
  }

  function zoomTo(targetScale) {
    centerAtScale(targetScale);
  }

  function setFullscreen(next) {
    const target = Boolean(next);
    if (target === isFullscreen) return;
    isFullscreen = target;

    if (fullscreenHost) {
      fullscreenHost.classList.toggle('fixed', isFullscreen);
      fullscreenHost.classList.toggle('inset-0', isFullscreen);
      fullscreenHost.classList.toggle('z-50', isFullscreen);
      fullscreenHost.classList.toggle('bg-zinc-100', isFullscreen);
      fullscreenHost.classList.toggle('dark:bg-zinc-950', isFullscreen);
      fullscreenHost.classList.toggle('p-3', isFullscreen);
      fullscreenHost.classList.toggle('sm:p-4', isFullscreen);
      fullscreenHost.classList.toggle('h-screen', isFullscreen);
      fullscreenHost.classList.toggle('w-screen', isFullscreen);
      fullscreenHost.classList.toggle('max-w-none', isFullscreen);
      fullscreenHost.classList.toggle('rounded-none', isFullscreen);
      fullscreenHost.classList.toggle('border-0', isFullscreen);
    }

    document.body.classList.toggle('overflow-hidden', isFullscreen);
    onFullscreenChange?.(isFullscreen);

    requestAnimationFrame(() => {
      fitToScreen(isFullscreen ? 32 : 40);
    });
  }

  function toggleFullscreen() {
    setFullscreen(!isFullscreen);
  }

  // =========================================================================
  // Pointer Panning (Capture phase agar Hand Tool / Space menang atas tool edit)
  // =========================================================================
  function onPointerDownCapture(e) {
    const wantPan = isHandModeActive() || e.button === 1;
    if (!wantPan) return;
    if (e.button !== 0 && e.button !== 1) return;

    e.preventDefault();
    e.stopPropagation();

    isPanning = true;
    panPointerId = e.pointerId;
    panStartX = e.clientX;
    panStartY = e.clientY;
    panOriginTx = tx;
    panOriginTy = ty;

    try {
      stageEl.setPointerCapture(e.pointerId);
    } catch {
      // Abaikan jika browser menolak pointer capture
    }
    syncCursor();
  }

  function onPointerMove(e) {
    if (!isPanning || e.pointerId !== panPointerId) return;
    e.preventDefault();
    tx = panOriginTx + (e.clientX - panStartX);
    ty = panOriginTy + (e.clientY - panStartY);
    applyTransform();
  }

  function endPan(e) {
    if (!isPanning) return;
    if (e && panPointerId !== null && e.pointerId !== panPointerId) return;
    isPanning = false;
    if (panPointerId !== null) {
      try {
        stageEl.releasePointerCapture(panPointerId);
      } catch {
        // Abaikan
      }
    }
    panPointerId = null;
    syncCursor();
  }

  // Wheel Zoom (Ctrl/Meta + Wheel) & Pan (Wheel saat fullscreen atau Shift+Wheel)
  function onWheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0022);
      zoomAroundPoint(scale * factor, e.clientX, e.clientY);
      return;
    }

    if (isFullscreen || isHandModeActive()) {
      e.preventDefault();
      tx -= e.deltaX;
      ty -= e.deltaY;
      applyTransform();
    }
  }

  // Keyboard: Space untuk Hand Tool sementara, Escape untuk keluar Fullscreen
  function onKeyDown(e) {
    if (!isActive()) return;

    if (e.key === 'Escape' && isFullscreen) {
      e.preventDefault();
      setFullscreen(false);
      return;
    }

    if (e.code === 'Space' && !e.repeat && !isTypingTarget(e.target)) {
      e.preventDefault();
      spacePressed = true;
      syncCursor();
      onSpacePanChange?.(true);
    }
  }

  function onKeyUp(e) {
    if (e.code === 'Space' && spacePressed) {
      spacePressed = false;
      syncCursor();
      onSpacePanChange?.(false);
    }
  }

  function onWindowBlur() {
    if (spacePressed) {
      spacePressed = false;
      syncCursor();
      onSpacePanChange?.(false);
    }
    endPan();
  }

  stageEl.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
  stageEl.addEventListener('pointermove', onPointerMove);
  stageEl.addEventListener('pointerup', endPan);
  stageEl.addEventListener('pointercancel', endPan);
  stageEl.addEventListener('wheel', onWheel, { passive: false });

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);

  return {
    fitToScreen,
    zoomIn: () => zoomByStep(0.15),
    zoomOut: () => zoomByStep(-0.15),
    zoomTo,
    setFullscreen,
    toggleFullscreen,
    syncCursor,
    isFullscreen: () => isFullscreen,
    isHandModeActive,
    getScale: () => scale,
    /**
     * Konversi koordinat pointer (clientX, clientY) ke koordinat relatif 0..1 terhadap contentEl.
     */
    clientToNormalized(clientX, clientY) {
      const rect = contentEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left) / rect.width,
        y: (clientY - rect.top) / rect.height,
      };
    },
    destroy() {
      if (isFullscreen) setFullscreen(false);
      stageEl.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
      stageEl.removeEventListener('pointermove', onPointerMove);
      stageEl.removeEventListener('pointerup', endPan);
      stageEl.removeEventListener('pointercancel', endPan);
      stageEl.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    },
  };
}
