import Sortable from 'sortablejs';
import { refreshIcons } from './icons.js';

/**
 * Menghitung transform CSS untuk thumbnail agar tetap proporsional saat diputar 90°/270°.
 */
function getRotationTransform(rotation) {
  const normalized = ((rotation % 360) + 360) % 360;
  if (normalized === 90 || normalized === 270) {
    return `rotate(${normalized}deg) scale(0.76)`;
  }
  return `rotate(${normalized}deg)`;
}

/**
 * Membangun satu elemen kartu thumbnail halaman.
 */
function buildPageCard(page, orderIndex, source) {
  const card = document.createElement('div');
  card.dataset.pageId = page.id;
  card.className = 'page-card group relative select-none';

  const isSelected = Boolean(page.selected);
  const rotation = ((page.rotation % 360) + 360) % 360;
  const sourceColor = source?.color || '#f43f5e';
  const sourceName = source?.name || 'Dokumen.pdf';

  card.innerHTML = `
    <div
      data-card-inner
      class="page-card-inner relative flex flex-col overflow-hidden rounded-2xl border bg-white shadow-xs transition-all duration-150 dark:bg-zinc-900/90 ${
        isSelected
          ? 'border-rose-500 ring-2 ring-rose-500/30 dark:border-rose-500'
          : 'border-zinc-200/90 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700'
      }"
    >
      <!-- Top Controls Overlay -->
      <div class="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between gap-1">
        <!-- Selection Checkbox -->
        <button
          type="button"
          data-action="toggle-select"
          aria-label="Pilih halaman"
          aria-pressed="${isSelected}"
          title="Pilih halaman"
          class="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-lg border shadow-xs backdrop-blur-md transition-all cursor-pointer ${
            isSelected
              ? 'border-rose-500 bg-rose-600 text-white opacity-100'
              : 'border-zinc-300/90 bg-white/90 text-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:border-rose-400 dark:border-zinc-700 dark:bg-zinc-900/90'
          }"
        >
          <i data-lucide="check" class="h-4 w-4"></i>
        </button>

        <!-- Quick Hover Actions: Preview, Rotate & Delete -->
        <div
          class="pointer-events-auto flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
        >
          <button
            type="button"
            data-action="preview"
            aria-label="Pratinjau halaman"
            title="Pratinjau halaman (Center Peek)"
            class="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200/90 bg-white/95 text-zinc-700 shadow-xs backdrop-blur-md hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
          >
            <i data-lucide="eye" class="h-3.5 w-3.5"></i>
          </button>
          <button
            type="button"
            data-action="rotate"
            aria-label="Putar 90 derajat"
            title="Putar 90° searah jarum jam"
            class="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200/90 bg-white/95 text-zinc-700 shadow-xs backdrop-blur-md hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
          >
            <i data-lucide="rotate-cw" class="h-3.5 w-3.5"></i>
          </button>
          <button
            type="button"
            data-action="delete"
            aria-label="Hapus halaman"
            title="Hapus halaman"
            class="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200/90 bg-white/95 text-zinc-700 shadow-xs backdrop-blur-md hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-200 dark:hover:border-rose-500/40 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 transition-colors cursor-pointer"
          >
            <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
          </button>
        </div>
      </div>

      <!-- Thumbnail Stage (Draggable Handle Area & Click-to-Preview) -->
      <div
        data-drag-surface
        title="Klik untuk pratinjau besar · Geser untuk ubah urutan"
        class="thumb-stage relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden p-4 cursor-pointer active:cursor-grabbing"
      >
        <img
          data-thumb-img
          src="${page.thumbUrl}"
          alt="Pratinjau halaman ${orderIndex + 1}"
          draggable="false"
          style="transform: ${getRotationTransform(rotation)}"
          class="thumb-img max-h-full max-w-full rounded-sm object-contain shadow-md ring-1 ring-black/10 dark:ring-white/10"
        />
      </div>

      <!-- Footer Info -->
      <div
        class="flex items-center justify-between gap-2 border-t border-zinc-100 bg-zinc-50/80 px-2.5 py-2 text-xs dark:border-zinc-800/80 dark:bg-zinc-900/70"
      >
        <div class="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span
            data-page-number
            class="shrink-0 font-semibold tabular-nums text-zinc-800 dark:text-zinc-100"
            >Hal. ${orderIndex + 1}</span
          >
          <span
            data-rotation-badge
            class="${
              rotation === 0 ? 'hidden' : 'inline-flex'
            } shrink-0 items-center rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums text-rose-600 dark:text-rose-400"
            >${rotation}°</span
          >
        </div>

        <div class="flex min-w-0 flex-1 items-center justify-end gap-1.5 overflow-hidden" title="${sourceName} — Hal. asli ${
          page.pageIndex + 1
        }">
          <span
            class="h-2 w-2 shrink-0 rounded-full"
            style="background-color: ${sourceColor}"
          ></span>
          <span class="min-w-0 truncate text-[11px] text-zinc-500 dark:text-zinc-400"></span>
        </div>
      </div>
    </div>
  `;

  // Set nama file via textContent agar aman dari karakter spesial HTML
  const nameSpan = card.querySelector('.truncate');
  if (nameSpan) nameSpan.textContent = sourceName;

  refreshIcons(card);
  return card;
}

/**
 * Membuat komponen GridView dengan dukungan SortableJS drag-and-drop.
 *
 * @param {object} callbacks
 * @param {(orderedPageIds: string[]) => void} callbacks.onReorder
 * @param {(pageId: string) => void} callbacks.onRotate
 * @param {(pageId: string) => void} callbacks.onDelete
 * @param {(pageId: string) => void} callbacks.onToggleSelect
 * @param {(pageId: string) => void} [callbacks.onPreview]
 */
export function createGridView({ onReorder, onRotate, onDelete, onToggleSelect, onPreview }) {
  const gridEl = document.createElement('div');
  gridEl.className =
    'grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 pb-28';

  let justDragged = false;

  const sortable = Sortable.create(gridEl, {
    animation: 180,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    dragClass: 'sortable-drag',
    filter: 'button',
    preventOnFilter: false,
    onStart: () => {
      justDragged = true;
    },
    onEnd: () => {
      const orderedIds = Array.from(gridEl.children)
        .map((el) => el.dataset.pageId)
        .filter(Boolean);
      onReorder(orderedIds);
      setTimeout(() => {
        justDragged = false;
      }, 120);
    },
  });

  // Event delegation untuk aksi cepat di kartu, Shift+Click seleksi rentang, & klik thumbnail untuk Center Peek
  gridEl.addEventListener('click', (e) => {
    const actionBtn = e.target.closest('button[data-action]');
    const cardEl = e.target.closest('[data-page-id]');
    if (!cardEl) return;
    const pageId = cardEl.dataset.pageId;

    if (actionBtn) {
      e.stopPropagation();
      const action = actionBtn.dataset.action;
      if (action === 'preview') onPreview?.(pageId);
      else if (action === 'rotate') onRotate(pageId);
      else if (action === 'delete') onDelete(pageId);
      else if (action === 'toggle-select') onToggleSelect(pageId, { shiftKey: e.shiftKey });
      return;
    }

    if (!justDragged && e.target.closest('[data-drag-surface]')) {
      if (e.shiftKey) {
        onToggleSelect(pageId, { shiftKey: true });
      } else {
        onPreview?.(pageId);
      }
    }
  });

  function renderAll(pages, sourcesMap) {
    gridEl.innerHTML = '';
    const fragment = document.createDocumentFragment();
    pages.forEach((page, index) => {
      fragment.appendChild(buildPageCard(page, index, sourcesMap.get(page.sourceId)));
    });
    gridEl.appendChild(fragment);
  }

  function appendPages(newPages, startIndex, sourcesMap) {
    const fragment = document.createDocumentFragment();
    newPages.forEach((page, i) => {
      fragment.appendChild(buildPageCard(page, startIndex + i, sourcesMap.get(page.sourceId)));
    });
    gridEl.appendChild(fragment);
  }

  function updateCard(page) {
    const cardEl = gridEl.querySelector(`[data-page-id="${CSS.escape(page.id)}"]`);
    if (!cardEl) return;

    const inner = cardEl.querySelector('[data-card-inner]');
    const checkBtn = cardEl.querySelector('button[data-action="toggle-select"]');
    const img = cardEl.querySelector('[data-thumb-img]');
    const rotBadge = cardEl.querySelector('[data-rotation-badge]');
    const isSelected = Boolean(page.selected);
    const rotation = ((page.rotation % 360) + 360) % 360;

    if (inner) {
      inner.classList.toggle('border-rose-500', isSelected);
      inner.classList.toggle('ring-2', isSelected);
      inner.classList.toggle('ring-rose-500/30', isSelected);
      inner.classList.toggle('dark:border-rose-500', isSelected);
      inner.classList.toggle('border-zinc-200/90', !isSelected);
      inner.classList.toggle('dark:border-zinc-800', !isSelected);
    }

    if (checkBtn) {
      checkBtn.setAttribute('aria-pressed', String(isSelected));
      checkBtn.className = [
        'pointer-events-auto flex h-7 w-7 items-center justify-center rounded-lg border shadow-xs backdrop-blur-md transition-all cursor-pointer',
        isSelected
          ? 'border-rose-500 bg-rose-600 text-white opacity-100'
          : 'border-zinc-300/90 bg-white/90 text-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:border-rose-400 dark:border-zinc-700 dark:bg-zinc-900/90',
      ].join(' ');
    }

    if (img) {
      img.style.transform = getRotationTransform(rotation);
    }

    if (rotBadge) {
      rotBadge.textContent = `${rotation}°`;
      rotBadge.classList.toggle('hidden', rotation === 0);
      rotBadge.classList.toggle('inline-flex', rotation !== 0);
    }
  }

  function removeCards(pageIds) {
    pageIds.forEach((id) => {
      const cardEl = gridEl.querySelector(`[data-page-id="${CSS.escape(id)}"]`);
      if (cardEl) cardEl.remove();
    });
    syncOrderNumbers();
  }

  function syncOrderNumbers() {
    Array.from(gridEl.children).forEach((cardEl, index) => {
      const numEl = cardEl.querySelector('[data-page-number]');
      if (numEl) numEl.textContent = `Hal. ${index + 1}`;
      const img = cardEl.querySelector('[data-thumb-img]');
      if (img) img.alt = `Pratinjau halaman ${index + 1}`;
    });
  }

  function destroy() {
    sortable.destroy();
    gridEl.innerHTML = '';
  }

  return {
    element: gridEl,
    renderAll,
    appendPages,
    updateCard,
    removeCards,
    syncOrderNumbers,
    destroy,
  };
}
