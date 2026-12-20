import { refreshIcons } from './icons.js';
import { renderPageHighRes } from '../engines/pdfRender.js';

/**
 * Membuat Modal Center Peek Preview untuk Organize Studio.
 *
 * @param {object} callbacks
 * @param {() => Array<object>} callbacks.getPages - Mengembalikan array pages terbaru
 * @param {(sourceId: string) => object | undefined} callbacks.getSource
 * @param {(pageId: string) => void} callbacks.onRotate
 * @param {(pageId: string) => void} callbacks.onToggleSelect
 * @param {(pageId: string) => void} callbacks.onDelete
 */
export function createPeekModal({
  getPages,
  getSource,
  onRotate,
  onToggleSelect,
  onDelete,
}) {
  let isOpen = false;
  let currentPageId = null;
  let currentHdUrl = null;
  let renderSeq = 0;

  const overlay = document.createElement('div');
  overlay.className =
    'fixed inset-0 z-50 hidden items-center justify-center bg-zinc-950/72 backdrop-blur-sm p-3 sm:p-6';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Pratinjau Halaman PDF');

  overlay.innerHTML = `
    <div
      data-peek-dialog
      class="animate-toast-in flex h-[84vh] max-h-[860px] w-[92vw] sm:w-[82vw] max-w-5xl flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white/95 shadow-2xl shadow-black/40 dark:border-zinc-800 dark:bg-zinc-900/95"
    >
      <!-- Header -->
      <div class="flex items-center justify-between gap-3 border-b border-zinc-200/80 px-4 py-3 sm:px-5 dark:border-zinc-800">
        <div class="flex min-w-0 items-center gap-2.5">
          <span
            data-peek-counter
            class="shrink-0 rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100"
          >Hal. 1 dari 1</span>

          <span
            data-peek-rot-badge
            class="hidden shrink-0 rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-rose-600 dark:text-rose-400"
          >90°</span>

          <div class="flex min-w-0 items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
            <span data-peek-dot class="h-2 w-2 shrink-0 rounded-full bg-rose-500"></span>
            <span data-peek-filename class="truncate font-medium">dokumen.pdf</span>
            <span data-peek-orig-page class="hidden sm:inline shrink-0 text-[11px] text-zinc-400 dark:text-zinc-500"></span>
          </div>
        </div>

        <button
          type="button"
          data-peek-close
          title="Tutup pratinjau (ESC)"
          aria-label="Tutup pratinjau"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/90 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
        >
          <i data-lucide="x" class="h-4 w-4"></i>
        </button>
      </div>

      <!-- Preview Stage -->
      <div class="thumb-stage relative flex flex-1 min-h-0 items-center justify-center overflow-hidden p-4 sm:p-8">
        <!-- Prev Arrow -->
        <button
          type="button"
          data-peek-prev
          title="Halaman sebelumnya (←)"
          aria-label="Halaman sebelumnya"
          class="absolute left-3 sm:left-4 top-1/2 -translate-y-1/2 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200/90 bg-white/90 text-zinc-800 shadow-lg backdrop-blur-md hover:bg-white hover:scale-105 disabled:opacity-30 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:bg-zinc-800 transition-all cursor-pointer"
        >
          <i data-lucide="chevron-left" class="h-5 w-5"></i>
        </button>

        <!-- Image Container -->
        <div
          data-peek-img-wrap
          class="flex h-full w-full items-center justify-center px-10 sm:px-14"
        >
          <img
            data-peek-img
            src=""
            alt="Pratinjau resolusi tinggi"
            draggable="false"
            class="thumb-img max-h-full max-w-full rounded-md object-contain shadow-2xl ring-1 ring-black/15 dark:ring-white/15 select-none"
          />
        </div>

        <!-- HD Loading Pill -->
        <div
          data-peek-loading
          class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 hidden items-center gap-1.5 rounded-full bg-zinc-900/85 px-3 py-1 text-[11px] font-medium text-white shadow-md backdrop-blur-md"
        >
          <i data-lucide="loader-circle" class="h-3.5 w-3.5 animate-spin text-rose-400"></i>
          <span>Memuat resolusi HD...</span>
        </div>

        <!-- Next Arrow -->
        <button
          type="button"
          data-peek-next
          title="Halaman berikutnya (→)"
          aria-label="Halaman berikutnya"
          class="absolute right-3 sm:right-4 top-1/2 -translate-y-1/2 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-zinc-200/90 bg-white/90 text-zinc-800 shadow-lg backdrop-blur-md hover:bg-white hover:scale-105 disabled:opacity-30 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-900/90 dark:text-zinc-100 dark:hover:bg-zinc-800 transition-all cursor-pointer"
        >
          <i data-lucide="chevron-right" class="h-5 w-5"></i>
        </button>
      </div>

      <!-- Footer Quick Actions -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/80 bg-zinc-50/90 px-4 py-3 sm:px-5 dark:border-zinc-800 dark:bg-zinc-950/60">
        <div class="hidden sm:flex items-center gap-2 text-[11px] text-zinc-400 dark:text-zinc-500">
          <span><kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 py-0.5 font-mono text-[10px]">←</kbd> <kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 py-0.5 font-mono text-[10px]">→</kbd> Pindah halaman</span>
          <span>·</span>
          <span><kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 py-0.5 font-mono text-[10px]">ESC</kbd> Tutup</span>
        </div>

        <div class="flex flex-wrap items-center gap-2 ml-auto">
          <button
            type="button"
            data-peek-select
            class="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer"
          >
            <i data-lucide="check-square" class="h-3.5 w-3.5"></i>
            <span data-peek-select-label>Pilih Halaman</span>
          </button>

          <button
            type="button"
            data-peek-rotate
            class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="rotate-cw" class="h-3.5 w-3.5"></i>
            <span>Putar 90°</span>
          </button>

          <button
            type="button"
            data-peek-delete
            class="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 transition-colors cursor-pointer"
          >
            <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
            <span>Hapus Halaman</span>
          </button>
        </div>
      </div>
    </div>
  `;

  refreshIcons(overlay);
  document.body.appendChild(overlay);

  const dialogEl = overlay.querySelector('[data-peek-dialog]');
  const counterEl = overlay.querySelector('[data-peek-counter]');
  const rotBadgeEl = overlay.querySelector('[data-peek-rot-badge]');
  const dotEl = overlay.querySelector('[data-peek-dot]');
  const filenameEl = overlay.querySelector('[data-peek-filename]');
  const origPageEl = overlay.querySelector('[data-peek-orig-page]');
  const closeBtn = overlay.querySelector('[data-peek-close]');
  const prevBtn = overlay.querySelector('[data-peek-prev]');
  const nextBtn = overlay.querySelector('[data-peek-next]');
  const imgWrapEl = overlay.querySelector('[data-peek-img-wrap]');
  const imgEl = overlay.querySelector('[data-peek-img]');
  const loadingPill = overlay.querySelector('[data-peek-loading]');
  const selectBtn = overlay.querySelector('[data-peek-select]');
  const selectLabelEl = overlay.querySelector('[data-peek-select-label]');
  const rotateBtn = overlay.querySelector('[data-peek-rotate]');
  const deleteBtn = overlay.querySelector('[data-peek-delete]');

  function revokeCurrentHdUrl() {
    if (currentHdUrl) {
      URL.revokeObjectURL(currentHdUrl);
      currentHdUrl = null;
    }
  }

  function applyImageRotation(rotation) {
    const norm = ((rotation % 360) + 360) % 360;
    const isSideways = norm === 90 || norm === 270;

    if (isSideways) {
      // Sesuaikan batas lebar/tinggi terhadap container agar kertas portrait yang diputar 90° tetap utuh
      const rect = imgWrapEl.getBoundingClientRect();
      const maxRotatedW = Math.max(rect.height - 8, 160);
      const maxRotatedH = Math.max(rect.width - 64, 160);
      imgEl.style.maxWidth = `${maxRotatedW}px`;
      imgEl.style.maxHeight = `${maxRotatedH}px`;
    } else {
      imgEl.style.maxWidth = '100%';
      imgEl.style.maxHeight = '100%';
    }
    imgEl.style.transform = `rotate(${norm}deg)`;
  }

  function syncMetadataUI(page, index, total, source) {
    counterEl.textContent = `Hal. ${index + 1} dari ${total}`;

    const rot = ((page.rotation % 360) + 360) % 360;
    rotBadgeEl.textContent = `${rot}°`;
    rotBadgeEl.classList.toggle('hidden', rot === 0);
    rotBadgeEl.classList.toggle('inline-flex', rot !== 0);

    dotEl.style.backgroundColor = source?.color || '#f43f5e';
    filenameEl.textContent = source?.name || 'Dokumen.pdf';
    filenameEl.title = source?.name || 'Dokumen.pdf';
    origPageEl.textContent = `(asli hal. ${page.pageIndex + 1})`;

    prevBtn.disabled = index <= 0;
    nextBtn.disabled = index >= total - 1;

    const isSelected = Boolean(page.selected);
    selectLabelEl.textContent = isSelected ? 'Batal Pilih' : 'Pilih Halaman';
    if (isSelected) {
      selectBtn.className =
        'inline-flex items-center gap-1.5 rounded-xl border border-rose-500 bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 transition-colors cursor-pointer';
    } else {
      selectBtn.className =
        'inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer';
    }

    applyImageRotation(rot);
  }

  async function loadPageIntoModal(pageId) {
    const pages = getPages();
    const index = pages.findIndex((p) => p.id === pageId);
    if (index === -1) {
      close();
      return;
    }

    const page = pages[index];
    const source = getSource(page.sourceId);
    currentPageId = page.id;

    // Tampilkan thumbnail langsung agar respons instan sambil render HD di background
    imgEl.src = page.thumbUrl;
    syncMetadataUI(page, index, pages.length, source);

    if (!source?.pdfDoc) return;

    const seq = ++renderSeq;
    loadingPill.classList.remove('hidden');
    loadingPill.classList.add('inline-flex');

    try {
      const { previewUrl } = await renderPageHighRes(source.pdfDoc, page.pageIndex + 1, 1.8);
      if (!isOpen || seq !== renderSeq) {
        URL.revokeObjectURL(previewUrl);
        return;
      }
      revokeCurrentHdUrl();
      currentHdUrl = previewUrl;
      imgEl.src = previewUrl;
      applyImageRotation(page.rotation);
    } catch (err) {
      console.error('Center Peek HD render error:', err);
    } finally {
      if (seq === renderSeq) {
        loadingPill.classList.add('hidden');
        loadingPill.classList.remove('inline-flex');
      }
    }
  }

  function open(pageId) {
    const pages = getPages();
    if (!pages.some((p) => p.id === pageId)) return;

    isOpen = true;
    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
    document.body.classList.add('overflow-hidden');

    loadPageIntoModal(pageId);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    renderSeq += 1;
    currentPageId = null;
    revokeCurrentHdUrl();
    imgEl.removeAttribute('src');
    overlay.classList.add('hidden');
    overlay.classList.remove('flex');
    document.body.classList.remove('overflow-hidden');
  }

  function step(delta) {
    if (!isOpen || !currentPageId) return;
    const pages = getPages();
    const idx = pages.findIndex((p) => p.id === currentPageId);
    if (idx === -1) return;
    const target = pages[idx + delta];
    if (target) loadPageIntoModal(target.id);
  }

  function syncCurrentPage() {
    if (!isOpen || !currentPageId) return;
    const pages = getPages();
    const index = pages.findIndex((p) => p.id === currentPageId);
    if (index === -1) {
      close();
      return;
    }
    const page = pages[index];
    syncMetadataUI(page, index, pages.length, getSource(page.sourceId));
  }

  // Event listeners
  closeBtn.addEventListener('click', close);
  prevBtn.addEventListener('click', () => step(-1));
  nextBtn.addEventListener('click', () => step(1));

  // Klik area luar backdrop untuk menutup modal
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  dialogEl.addEventListener('click', (e) => e.stopPropagation());

  selectBtn.addEventListener('click', () => {
    if (!currentPageId) return;
    onToggleSelect(currentPageId);
    syncCurrentPage();
  });

  rotateBtn.addEventListener('click', () => {
    if (!currentPageId) return;
    onRotate(currentPageId);
    syncCurrentPage();
  });

  deleteBtn.addEventListener('click', () => {
    if (!currentPageId) return;
    const pagesBefore = getPages();
    const idx = pagesBefore.findIndex((p) => p.id === currentPageId);
    const deletingId = currentPageId;
    onDelete(deletingId);

    const pagesAfter = getPages();
    if (pagesAfter.length === 0) {
      close();
      return;
    }
    const nextTarget = pagesAfter[Math.min(idx, pagesAfter.length - 1)];
    loadPageIntoModal(nextTarget.id);
  });

  // Keyboard navigation: ESC, ArrowLeft, ArrowRight
  window.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    }
  });

  // Update batas rotasi jika ukuran window berubah saat modal terbuka
  window.addEventListener('resize', () => {
    if (isOpen) syncCurrentPage();
  });

  return {
    open,
    close,
    syncCurrentPage,
    isOpen: () => isOpen,
  };
}
