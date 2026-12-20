import { createDropzone } from '../ui/dropzone.js';
import { createGridView } from '../ui/gridView.js';
import { createFloatingToolbar } from '../ui/toolbar.js';
import { createPeekModal } from '../ui/peekModal.js';
import { refreshIcons } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';
import { showProgress, updateProgress, hideProgress } from '../ui/progressOverlay.js';
import {
  loadPdfForRender,
  renderPageThumbnail,
  destroyPdfDocument,
} from '../engines/pdfRender.js';
import {
  inspectPdfBytes,
  buildPdfFromPages,
  triggerDownload,
  buildExportFilename,
} from '../engines/pdfModify.js';

const SOURCE_COLORS = [
  '#f43f5e', // rose
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#ec4899', // pink
  '#84cc16', // lime
];

const MAX_HISTORY = 30;

let uidCounter = 0;
function nextId(prefix) {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`;
}

function isTypingTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable || target.closest('[contenteditable="true"]'));
}

/**
 * Mengurai string rentang halaman seperti "1-5, 10, 12-15" menjadi Set indeks 0-based yang valid.
 *
 * @param {string} rawInput
 * @param {number} totalPages
 * @returns {Set<number>}
 */
function parsePageRangeInput(rawInput, totalPages) {
  const result = new Set();
  const tokens = String(rawInput || '')
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
      let a = Number.parseInt(rangeMatch[1], 10);
      let b = Number.parseInt(rangeMatch[2], 10);
      if (a > b) [a, b] = [b, a];
      const start = Math.max(1, a);
      const end = Math.min(totalPages, b);
      for (let p = start; p <= end; p += 1) {
        result.add(p - 1);
      }
      continue;
    }

    const singleMatch = token.match(/^(\d+)$/);
    if (singleMatch) {
      const p = Number.parseInt(singleMatch[1], 10);
      if (p >= 1 && p <= totalPages) {
        result.add(p - 1);
      }
    }
  }

  return result;
}

/**
 * Menginisialisasi modul Organize Studio di dalam container target.
 *
 * @param {HTMLElement} container
 * @param {object} [options]
 * @param {(targetModule: string, file: File) => void} [options.onSendToModule]
 */
export function mountOrganizeStudio(container, { onSendToModule } = {}) {
  /** @type {Map<string, { id: string, name: string, bytes: Uint8Array, pdfDoc: any, color: string, pageCount: number }>} */
  const sources = new Map();

  /** @type {Array<{ id: string, sourceId: string, pageIndex: number, rotation: number, selected: boolean, thumbUrl: string }>} */
  let pages = [];

  /** @type {Set<string>} Melacak semua Object URL thumbnail agar hanya di-revoke bila tak lagi ada di pages/undo/redo */
  const trackedThumbUrls = new Set();

  /** @type {Array<Array<object>>} */
  let undoStack = [];
  /** @type {Array<Array<object>>} */
  let redoStack = [];

  let lastSelectedPageId = null;
  let colorIndex = 0;
  let isBusy = false;
  let isModuleVisible = true;

  // Hidden file input untuk tombol "Tambah PDF"
  const addFileInput = document.createElement('input');
  addFileInput.type = 'file';
  addFileInput.accept = 'application/pdf,.pdf';
  addFileInput.multiple = true;
  addFileInput.className = 'hidden';
  addFileInput.addEventListener('change', () => {
    const files = Array.from(addFileInput.files || []);
    addFileInput.value = '';
    if (files.length > 0) handleIncomingFiles(files);
  });

  // 1. Dropzone (Empty State)
  const dropzoneEl = createDropzone({
    title: 'Tarik & lepas file PDF di sini',
    subtitle:
      'Upload satu atau banyak file PDF sekaligus. Semua halaman akan langsung tampil sebagai thumbnail yang bebas diatur ulang, diputar, dihapus, atau diekstrak.',
    buttonLabel: 'Pilih File PDF',
    hint: 'Mendukung banyak file PDF sekaligus · Otomatis tergabung di workspace · 100% lokal di browser',
    accept: 'application/pdf,.pdf',
    multiple: true,
    onFiles: handleIncomingFiles,
  });

  // 2. Workspace Terisi (Bulk Action Header + File Source Pills + Grid)
  const workspaceEl = document.createElement('div');
  workspaceEl.className = 'hidden flex-1 flex-col gap-5';

  const headerBar = document.createElement('div');
  headerBar.className =
    'flex flex-col gap-3 rounded-2xl border border-zinc-200/90 bg-white/80 p-3.5 sm:p-4 dark:border-zinc-800 dark:bg-zinc-900/60';
  headerBar.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3">
      <!-- Summary -->
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <i data-lucide="layers" class="h-4 w-4"></i>
        </div>
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Organize Studio
          </h2>
          <p data-summary-text class="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
            0 file · 0 halaman
          </p>
        </div>
      </div>

      <!-- Bulk Actions + Range Picker + Undo/Redo -->
      <div class="flex flex-wrap items-center gap-1.5">
        <!-- Undo / Redo -->
        <div class="flex items-center gap-1 mr-1">
          <button
            type="button"
            data-org-undo
            disabled
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            class="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="undo-2" class="h-3.5 w-3.5"></i>
          </button>
          <button
            type="button"
            data-org-redo
            disabled
            title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Redo"
            class="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="redo-2" class="h-3.5 w-3.5"></i>
          </button>
        </div>

        <button
          type="button"
          data-bulk-toggle-all
          class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="check-square" class="h-3.5 w-3.5"></i>
          <span data-toggle-all-label>Pilih Semua</span>
        </button>

        <!-- Range Selection Popover -->
        <div class="relative" data-range-wrap>
          <button
            type="button"
            data-range-trigger
            aria-expanded="false"
            class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="list-filter" class="h-3.5 w-3.5 text-rose-500"></i>
            <span>Pilih Rentang</span>
          </button>

          <div
            data-range-popover
            class="hidden absolute right-0 top-full mt-2 z-30 w-72 rounded-2xl border border-zinc-200/90 bg-white/98 p-3.5 shadow-2xl shadow-zinc-950/15 backdrop-blur-xl dark:border-zinc-700/90 dark:bg-zinc-900/98 dark:shadow-black/60"
          >
            <form data-range-form class="space-y-2.5">
              <label class="block text-xs font-semibold text-zinc-800 dark:text-zinc-100">
                Ketik rentang halaman
              </label>
              <div class="flex gap-1.5">
                <input
                  type="text"
                  data-range-input
                  placeholder="Contoh: 1-5, 10, 12-15"
                  class="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-rose-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
                <button
                  type="submit"
                  class="shrink-0 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 transition-colors cursor-pointer"
                >
                  Pilih
                </button>
              </div>
              <p class="text-[11px] text-zinc-400 dark:text-zinc-500">
                Tips: Tahan <kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 font-mono text-[10px]">Shift</kbd> + klik dua halaman untuk seleksi cepat.
              </p>
            </form>

            <div class="mt-3 border-t border-zinc-200/80 pt-3 dark:border-zinc-800">
              <p class="mb-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Seleksi cepat</p>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  data-quick-select="odd"
                  class="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >Ganjil</button>
                <button
                  type="button"
                  data-quick-select="even"
                  class="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >Genap</button>
                <button
                  type="button"
                  data-quick-select="invert"
                  class="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                >Balik</button>
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          data-bulk-rotate
          disabled
          class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 disabled:pointer-events-none dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-cw" class="h-3.5 w-3.5"></i>
          <span>Putar Terpilih</span>
        </button>

        <button
          type="button"
          data-bulk-delete
          disabled
          class="inline-flex h-8 items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 text-xs font-medium text-rose-600 hover:bg-rose-500/15 disabled:opacity-40 disabled:pointer-events-none dark:text-rose-400 dark:hover:bg-rose-500/20 transition-colors cursor-pointer"
        >
          <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
          <span>Hapus Terpilih</span>
        </button>
      </div>
    </div>

    <!-- Loaded Source Files Pills + Tip -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-200/70 pt-3 dark:border-zinc-800/80">
      <div data-source-pills class="flex flex-wrap items-center gap-1.5"></div>
      <span class="text-[11px] text-zinc-400 dark:text-zinc-500">
        Klik thumbnail untuk pratinjau · <kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 font-mono text-[10px]">Shift</kbd>+Klik pilih rentang · Geser kartu ubah urutan
      </span>
    </div>
  `;

  const summaryTextEl = headerBar.querySelector('[data-summary-text]');
  const sourcePillsEl = headerBar.querySelector('[data-source-pills]');
  const undoBtn = headerBar.querySelector('[data-org-undo]');
  const redoBtn = headerBar.querySelector('[data-org-redo]');
  const toggleAllBtn = headerBar.querySelector('[data-bulk-toggle-all]');
  const toggleAllLabel = headerBar.querySelector('[data-toggle-all-label]');
  const bulkRotateBtn = headerBar.querySelector('[data-bulk-rotate]');
  const bulkDeleteBtn = headerBar.querySelector('[data-bulk-delete]');

  const rangeWrap = headerBar.querySelector('[data-range-wrap]');
  const rangeTriggerBtn = headerBar.querySelector('[data-range-trigger]');
  const rangePopoverEl = headerBar.querySelector('[data-range-popover]');
  const rangeFormEl = headerBar.querySelector('[data-range-form]');
  const rangeInputEl = headerBar.querySelector('[data-range-input]');
  const quickSelectBtns = headerBar.querySelectorAll('[data-quick-select]');

  let isRangePopoverOpen = false;
  function closeRangePopover() {
    if (!isRangePopoverOpen) return;
    isRangePopoverOpen = false;
    rangePopoverEl.classList.add('hidden');
    rangeTriggerBtn.setAttribute('aria-expanded', 'false');
  }
  function openRangePopover() {
    isRangePopoverOpen = true;
    rangePopoverEl.classList.remove('hidden');
    rangeTriggerBtn.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => rangeInputEl.focus());
  }

  rangeTriggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isRangePopoverOpen) closeRangePopover();
    else openRangePopover();
  });

  document.addEventListener('click', (e) => {
    if (isRangePopoverOpen && !rangeWrap.contains(e.target)) closeRangePopover();
  });

  rangeFormEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const matchedIndices = parsePageRangeInput(rangeInputEl.value, pages.length);
    if (matchedIndices.size === 0) {
      showToast(
        `Format rentang tidak valid atau di luar batas 1–${pages.length}. Contoh: 1-5, 10`,
        'error',
        3600
      );
      return;
    }

    pages.forEach((page, idx) => {
      page.selected = matchedIndices.has(idx);
      gridView.updateCard(page);
    });
    const lastIdx = Math.max(...matchedIndices);
    lastSelectedPageId = pages[lastIdx]?.id || null;
    syncUIState();
    closeRangePopover();
    showToast(`${matchedIndices.size} halaman berhasil dipilih.`, 'success', 2400);
  });

  quickSelectBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.quickSelect;
      let count = 0;
      pages.forEach((page, idx) => {
        if (mode === 'odd') page.selected = (idx + 1) % 2 === 1;
        else if (mode === 'even') page.selected = (idx + 1) % 2 === 0;
        else if (mode === 'invert') page.selected = !page.selected;
        if (page.selected) count += 1;
        gridView.updateCard(page);
      });
      lastSelectedPageId = null;
      syncUIState();
      closeRangePopover();
      const labelMap = {
        odd: 'halaman ganjil',
        even: 'halaman genap',
        invert: 'halaman (seleksi dibalik)',
      };
      showToast(`${count} ${labelMap[mode]} dipilih.`, 'info', 2200);
    });
  });

  undoBtn.addEventListener('click', performUndo);
  redoBtn.addEventListener('click', performRedo);
  toggleAllBtn.addEventListener('click', handleToggleSelectAll);
  bulkRotateBtn.addEventListener('click', handleRotateSelected);
  bulkDeleteBtn.addEventListener('click', handleDeleteSelected);
  refreshIcons(headerBar);

  // 3. Center Peek Preview Modal
  const peekModal = createPeekModal({
    getPages: () => pages,
    getSource: (sourceId) => sources.get(sourceId),
    onRotate: handleRotateSingle,
    onToggleSelect: (pageId) => handleToggleSelectSingle(pageId, { shiftKey: false }),
    onDelete: handleDeleteSingle,
  });

  // 4. Grid View
  const gridView = createGridView({
    onReorder: handleReorder,
    onRotate: handleRotateSingle,
    onDelete: handleDeleteSingle,
    onToggleSelect: handleToggleSelectSingle,
    onPreview: (pageId) => peekModal.open(pageId),
  });

  // 5. Floating Toolbar
  const floatingToolbar = createFloatingToolbar({
    onAddFiles: () => addFileInput.click(),
    onReset: handleResetWorkspace,
    onExportMerged: () => handleExport(false),
    onExportSelected: () => handleExport(true),
    onSendToModule: onSendToModule ? handleSendToModule : undefined,
  });

  // 6. Drag-over Overlay saat workspace sudah ada isinya
  const dragOverlay = document.createElement('div');
  dragOverlay.className =
    'pointer-events-none fixed inset-0 z-40 hidden items-center justify-center bg-zinc-950/65 backdrop-blur-xs p-6';
  dragOverlay.innerHTML = `
    <div class="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-rose-400 bg-zinc-900/95 px-10 py-10 text-center text-white shadow-2xl">
      <div class="flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-400">
        <i data-lucide="file-plus-2" class="h-7 w-7"></i>
      </div>
      <p class="text-base font-semibold">Lepaskan file PDF untuk menambahkan</p>
      <p class="text-xs text-zinc-400">Halaman baru akan ditambahkan ke akhir workspace saat ini</p>
    </div>
  `;
  refreshIcons(dragOverlay);

  workspaceEl.appendChild(headerBar);
  workspaceEl.appendChild(gridView.element);

  container.appendChild(addFileInput);
  container.appendChild(dropzoneEl);
  container.appendChild(workspaceEl);
  container.appendChild(floatingToolbar.element);
  container.appendChild(dragOverlay);

  // Global drag-and-drop file ke window saat panel Organize aktif & sudah ada halaman
  let windowDragDepth = 0;
  const isOrganizeVisible = () => isModuleVisible && !container.classList.contains('hidden');
  const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

  window.addEventListener('dragenter', (e) => {
    if (!isOrganizeVisible() || pages.length === 0 || !isFileDrag(e)) return;
    e.preventDefault();
    windowDragDepth += 1;
    dragOverlay.classList.remove('hidden');
    dragOverlay.classList.add('flex');
  });

  window.addEventListener('dragover', (e) => {
    if (!isOrganizeVisible() || pages.length === 0 || !isFileDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (e) => {
    if (!isOrganizeVisible() || pages.length === 0 || !isFileDrag(e)) return;
    windowDragDepth = Math.max(0, windowDragDepth - 1);
    if (windowDragDepth === 0) {
      dragOverlay.classList.add('hidden');
      dragOverlay.classList.remove('flex');
    }
  });

  window.addEventListener('drop', (e) => {
    if (!isOrganizeVisible() || pages.length === 0 || !isFileDrag(e)) return;
    e.preventDefault();
    windowDragDepth = 0;
    dragOverlay.classList.add('hidden');
    dragOverlay.classList.remove('flex');
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) handleIncomingFiles(files);
  });

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y untuk Undo/Redo, ESC tutup popover
  window.addEventListener('keydown', (e) => {
    if (!isOrganizeVisible()) return;
    if (e.key === 'Escape' && isRangePopoverOpen) {
      closeRangePopover();
      return;
    }
    if (peekModal.isOpen() || isTypingTarget(e.target)) return;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      if (undoStack.length === 0 && !e.shiftKey) return;
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      if (redoStack.length === 0) return;
      e.preventDefault();
      performRedo();
    }
  });

  // =========================================================================
  // Undo / Redo & Safe Memory Garbage Collection
  // =========================================================================

  function clonePagesSnapshot(list) {
    return list.map((p) => ({ ...p }));
  }

  function pushHistorySnapshot() {
    undoStack.push(clonePagesSnapshot(pages));
    if (undoStack.length > MAX_HISTORY) {
      undoStack.shift();
    }
    redoStack = [];
    garbageCollectDetachedResources();
    syncHistoryButtons();
  }

  function garbageCollectDetachedResources() {
    const referencedUrls = new Set();
    const referencedSourceIds = new Set();

    const collect = (list) => {
      for (const p of list) {
        referencedUrls.add(p.thumbUrl);
        referencedSourceIds.add(p.sourceId);
      }
    };

    collect(pages);
    undoStack.forEach(collect);
    redoStack.forEach(collect);

    // Revoke Object URL yang sudah tidak ada di pages maupun history
    for (const url of trackedThumbUrls) {
      if (!referencedUrls.has(url)) {
        URL.revokeObjectURL(url);
        trackedThumbUrls.delete(url);
      }
    }

    // Destroy PDFDocumentProxy yang sudah tidak direferensikan di mana pun
    for (const [srcId, src] of sources.entries()) {
      if (!referencedSourceIds.has(srcId)) {
        destroyPdfDocument(src.pdfDoc);
        sources.delete(srcId);
      }
    }
  }

  function syncHistoryButtons() {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  function performUndo() {
    if (undoStack.length === 0 || isBusy) return;
    redoStack.push(clonePagesSnapshot(pages));
    pages = undoStack.pop();
    gridView.renderAll(pages, sources);
    peekModal.syncCurrentPage();
    syncUIState();
    showToast('Perubahan dibatalkan (Undo).', 'info', 1800);
  }

  function performRedo() {
    if (redoStack.length === 0 || isBusy) return;
    undoStack.push(clonePagesSnapshot(pages));
    pages = redoStack.pop();
    gridView.renderAll(pages, sources);
    peekModal.syncCurrentPage();
    syncUIState();
    showToast('Perubahan dikembalikan (Redo).', 'info', 1800);
  }

  // =========================================================================
  // Core Handlers
  // =========================================================================

  function syncUIState() {
    const hasPages = pages.length > 0;
    const selectedCount = pages.filter((p) => p.selected).length;
    const allSelected = hasPages && selectedCount === pages.length;

    dropzoneEl.classList.toggle('hidden', hasPages);
    workspaceEl.classList.toggle('hidden', !hasPages);
    workspaceEl.classList.toggle('flex', hasPages);

    floatingToolbar.update({
      totalPages: pages.length,
      selectedCount,
      visible: hasPages && isOrganizeVisible(),
    });

    if (hasPages) {
      const activeSourceIds = new Set(pages.map((p) => p.sourceId));
      const fileCount = activeSourceIds.size;
      const selectedSuffix = selectedCount > 0 ? ` · ${selectedCount} terpilih` : '';
      summaryTextEl.textContent = `${fileCount} file · ${pages.length} halaman${selectedSuffix}`;

      toggleAllLabel.textContent = allSelected ? 'Batal Pilih' : 'Pilih Semua';
      bulkRotateBtn.disabled = selectedCount === 0;
      bulkDeleteBtn.disabled = selectedCount === 0;

      renderSourcePills(activeSourceIds);
    }

    syncHistoryButtons();
  }

  function renderSourcePills(activeSourceIds) {
    sourcePillsEl.innerHTML = '';
    activeSourceIds.forEach((srcId) => {
      const src = sources.get(srcId);
      if (!src) return;
      const count = pages.filter((p) => p.sourceId === srcId).length;
      const pill = document.createElement('span');
      pill.className =
        'inline-flex max-w-[200px] items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-300';
      pill.title = `${src.name} (${count} halaman aktif)`;

      const dot = document.createElement('span');
      dot.className = 'h-2 w-2 shrink-0 rounded-full';
      dot.style.backgroundColor = src.color;

      const label = document.createElement('span');
      label.className = 'truncate';
      label.textContent = src.name;

      const badge = document.createElement('span');
      badge.className = 'shrink-0 text-zinc-400 dark:text-zinc-500 tabular-nums';
      badge.textContent = `(${count})`;

      pill.append(dot, label, badge);
      sourcePillsEl.appendChild(pill);
    });
  }

  async function handleIncomingFiles(rawFiles) {
    if (isBusy) return;

    const pdfFiles = rawFiles.filter(
      (file) =>
        file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    );
    const rejectedCount = rawFiles.length - pdfFiles.length;

    if (rejectedCount > 0) {
      showToast(`${rejectedCount} file dilewati karena bukan format PDF.`, 'error');
    }

    if (pdfFiles.length === 0) return;

    isBusy = true;
    showProgress('Membaca file PDF...', `Memuat ${pdfFiles.length} file`, 5);

    let totalPagesAdded = 0;
    let filesLoaded = 0;
    const failedFiles = [];
    const hadPagesBefore = pages.length > 0;
    const snapshotBeforeLoad = hadPagesBefore ? clonePagesSnapshot(pages) : null;

    try {
      const prepared = [];
      let expectedTotalPages = 0;

      for (let i = 0; i < pdfFiles.length; i += 1) {
        const file = pdfFiles[i];
        updateProgress(5 + (i / pdfFiles.length) * 15, `Memvalidasi ${file.name}...`);

        try {
          const arrayBuffer = await file.arrayBuffer();
          const bytes = new Uint8Array(arrayBuffer);

          await inspectPdfBytes(bytes);
          const pdfDoc = await loadPdfForRender(bytes);

          prepared.push({
            file,
            bytes,
            pdfDoc,
            pageCount: pdfDoc.numPages,
          });
          expectedTotalPages += pdfDoc.numPages;
        } catch (err) {
          console.error(`Gagal memuat ${file.name}:`, err);
          failedFiles.push({
            name: file.name,
            reason: /encrypted|password/i.test(String(err?.message || err))
              ? 'terproteksi password'
              : 'file rusak atau tidak valid',
          });
        }
      }

      if (prepared.length > 0 && snapshotBeforeLoad) {
        undoStack.push(snapshotBeforeLoad);
        if (undoStack.length > MAX_HISTORY) undoStack.shift();
        redoStack = [];
      }

      let renderedCount = 0;
      for (const entry of prepared) {
        const sourceId = nextId('src');
        const color = SOURCE_COLORS[colorIndex % SOURCE_COLORS.length];
        colorIndex += 1;

        const sourceRecord = {
          id: sourceId,
          name: entry.file.name,
          bytes: entry.bytes,
          pdfDoc: entry.pdfDoc,
          color,
          pageCount: entry.pageCount,
        };
        sources.set(sourceId, sourceRecord);

        const newPages = [];
        const startIndex = pages.length;

        for (let pageNum = 1; pageNum <= entry.pageCount; pageNum += 1) {
          renderedCount += 1;
          const pct = 20 + (renderedCount / Math.max(expectedTotalPages, 1)) * 78;
          updateProgress(
            pct,
            `Merender ${entry.file.name} (hal. ${pageNum}/${entry.pageCount})`,
            'Merender thumbnail halaman...'
          );

          const { thumbUrl } = await renderPageThumbnail(entry.pdfDoc, pageNum);
          trackedThumbUrls.add(thumbUrl);
          newPages.push({
            id: nextId('pg'),
            sourceId,
            pageIndex: pageNum - 1,
            rotation: 0,
            selected: false,
            thumbUrl,
          });
        }

        pages.push(...newPages);
        gridView.appendPages(newPages, startIndex, sources);
        totalPagesAdded += newPages.length;
        filesLoaded += 1;
      }

      updateProgress(100, 'Selesai!');
      garbageCollectDetachedResources();
      syncUIState();

      if (filesLoaded > 0) {
        showToast(
          `Berhasil memuat ${filesLoaded} file PDF (${totalPagesAdded} halaman).`,
          'success'
        );
      }

      if (failedFiles.length > 0) {
        const detail = failedFiles.map((f) => `${f.name} (${f.reason})`).join(', ');
        showToast(`Gagal memuat: ${detail}`, 'error', 5500);
      }
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  function handleReorder(orderedIds) {
    const unchanged =
      orderedIds.length === pages.length &&
      orderedIds.every((id, idx) => pages[idx].id === id);
    if (unchanged) return;

    const pageMap = new Map(pages.map((p) => [p.id, p]));
    const reordered = orderedIds.map((id) => pageMap.get(id)).filter(Boolean);
    if (reordered.length === pages.length) {
      pushHistorySnapshot();
      pages = reordered;
      gridView.syncOrderNumbers();
      syncHistoryButtons();
    }
  }

  function handleRotateSingle(pageId) {
    const page = pages.find((p) => p.id === pageId);
    if (!page) return;
    pushHistorySnapshot();
    page.rotation = (page.rotation + 90) % 360;
    gridView.updateCard(page);
  }

  function handleDeleteSingle(pageId) {
    const index = pages.findIndex((p) => p.id === pageId);
    if (index === -1) return;

    pushHistorySnapshot();
    const [removed] = pages.splice(index, 1);
    if (lastSelectedPageId === removed.id) lastSelectedPageId = null;
    gridView.removeCards([removed.id]);
    syncUIState();
  }

  function handleToggleSelectSingle(pageId, { shiftKey = false } = {}) {
    const targetIdx = pages.findIndex((p) => p.id === pageId);
    if (targetIdx === -1) return;

    if (shiftKey && lastSelectedPageId) {
      const anchorIdx = pages.findIndex((p) => p.id === lastSelectedPageId);
      if (anchorIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        for (let i = start; i <= end; i += 1) {
          pages[i].selected = true;
          gridView.updateCard(pages[i]);
        }
        lastSelectedPageId = pageId;
        syncUIState();
        return;
      }
    }

    const page = pages[targetIdx];
    page.selected = !page.selected;
    lastSelectedPageId = pageId;
    gridView.updateCard(page);
    syncUIState();
  }

  function handleToggleSelectAll() {
    if (pages.length === 0) return;
    const allSelected = pages.every((p) => p.selected);
    const nextState = !allSelected;
    pages.forEach((page) => {
      page.selected = nextState;
      gridView.updateCard(page);
    });
    lastSelectedPageId = null;
    syncUIState();
  }

  function handleRotateSelected() {
    const selected = pages.filter((p) => p.selected);
    if (selected.length === 0) return;
    pushHistorySnapshot();
    selected.forEach((page) => {
      page.rotation = (page.rotation + 90) % 360;
      gridView.updateCard(page);
    });
    showToast(`${selected.length} halaman diputar 90°.`, 'info', 2200);
  }

  function handleDeleteSelected() {
    const selected = pages.filter((p) => p.selected);
    if (selected.length === 0) return;

    pushHistorySnapshot();
    const selectedIds = new Set(selected.map((p) => p.id));
    pages = pages.filter((p) => !selectedIds.has(p.id));
    lastSelectedPageId = null;

    gridView.removeCards(Array.from(selectedIds));
    syncUIState();
    showToast(`${selected.length} halaman dihapus (tekan Ctrl+Z untuk Undo).`, 'info', 2800);
  }

  async function handleResetWorkspace() {
    if (isBusy) return;
    peekModal.close();
    closeRangePopover();

    pages = [];
    undoStack = [];
    redoStack = [];
    lastSelectedPageId = null;

    // Bersihkan semua Object URL thumbnail
    trackedThumbUrls.forEach((url) => URL.revokeObjectURL(url));
    trackedThumbUrls.clear();

    // Hancurkan semua PDFDocumentProxy di worker PDF.js
    const destroyTasks = [];
    for (const src of sources.values()) {
      destroyTasks.push(destroyPdfDocument(src.pdfDoc));
    }
    sources.clear();
    colorIndex = 0;

    gridView.renderAll(pages, sources);
    syncUIState();

    await Promise.allSettled(destroyTasks);
    showToast('Workspace berhasil dibersihkan.', 'info', 2400);
  }

  async function handleExport(selectedOnly) {
    if (isBusy) return;

    const targetPages = selectedOnly ? pages.filter((p) => p.selected) : pages;
    if (targetPages.length === 0) {
      showToast(
        selectedOnly
          ? 'Pilih minimal 1 halaman terlebih dahulu untuk diekstrak.'
          : 'Belum ada halaman yang bisa diekspor.',
        'error'
      );
      return;
    }

    isBusy = true;
    const actionLabel = selectedOnly
      ? 'Mengekstrak halaman terpilih...'
      : 'Menggabungkan halaman PDF...';
    showProgress(actionLabel, `Menyiapkan ${targetPages.length} halaman...`, 5);

    try {
      const pdfBytes = await buildPdfFromPages(
        sources,
        targetPages,
        ({ current, total, percent }) => {
          updateProgress(percent, `Menyusun halaman ${current} dari ${total}...`);
        }
      );

      const prefix = selectedOnly
        ? `pede-ef-ekstrak-${targetPages.length}hal`
        : 'pede-ef-gabungan';
      const filename = buildExportFilename(prefix);

      triggerDownload(pdfBytes, filename, 'application/pdf');
      showToast(
        selectedOnly
          ? `Berhasil mengekstrak ${targetPages.length} halaman (${filename}).`
          : `PDF gabungan siap diunduh (${targetPages.length} halaman).`,
        'success',
        4200
      );
    } catch (err) {
      console.error('Export PDF error:', err);
      showToast(
        `Gagal mengekspor PDF: ${err?.message || 'Terjadi kesalahan tidak terduga.'}`,
        'error',
        5000
      );
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  async function handleSendToModule(targetModule) {
    if (isBusy || !onSendToModule || pages.length === 0) return;

    const selected = pages.filter((p) => p.selected);
    const useSelected = selected.length > 0;
    const targetPages = useSelected ? selected : pages;

    isBusy = true;
    showProgress(
      'Menyiapkan PDF untuk dikirim...',
      `Menyusun ${targetPages.length} halaman di memori...`,
      10
    );

    try {
      const pdfBytes = await buildPdfFromPages(
        sources,
        targetPages,
        ({ current, total, percent }) => {
          updateProgress(percent, `Menyiapkan halaman ${current} dari ${total}...`);
        }
      );

      const filename = buildExportFilename(
        useSelected ? `pede-ef-pilihan-${targetPages.length}hal` : 'pede-ef-organize',
        'pdf'
      );
      const file = new File([pdfBytes], filename, { type: 'application/pdf' });

      hideProgress();
      isBusy = false;
      onSendToModule(targetModule, file);
    } catch (err) {
      console.error('Send to module error:', err);
      hideProgress();
      isBusy = false;
      showToast(`Gagal menyiapkan PDF: ${err?.message || 'Terjadi kesalahan.'}`, 'error', 4500);
    }
  }

  function onVisibilityChange(isActive) {
    isModuleVisible = isActive;
    if (!isActive) {
      peekModal.close();
      closeRangePopover();
    }
    floatingToolbar.update({
      totalPages: pages.length,
      selectedCount: pages.filter((p) => p.selected).length,
      visible: isActive && pages.length > 0,
    });
  }

  syncUIState();

  return {
    onVisibilityChange,
    reset: handleResetWorkspace,
    loadExternalFile: (file) => handleIncomingFiles([file]),
  };
}
