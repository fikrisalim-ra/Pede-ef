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

let uidCounter = 0;
function nextId(prefix) {
  uidCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${uidCounter}`;
}

/**
 * Menginisialisasi modul Organize Studio di dalam container target.
 *
 * @param {HTMLElement} container
 */
export function mountOrganizeStudio(container) {
  /** @type {Map<string, { id: string, name: string, bytes: Uint8Array, pdfDoc: any, color: string, pageCount: number }>} */
  const sources = new Map();

  /** @type {Array<{ id: string, sourceId: string, pageIndex: number, rotation: number, selected: boolean, thumbUrl: string }>} */
  let pages = [];

  let colorIndex = 0;
  let isBusy = false;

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

      <!-- Bulk Actions -->
      <div class="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-bulk-toggle-all
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700/80 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="check-square" class="h-3.5 w-3.5"></i>
          <span data-toggle-all-label>Pilih Semua</span>
        </button>

        <button
          type="button"
          data-bulk-rotate
          disabled
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 disabled:pointer-events-none dark:border-zinc-700/80 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-cw" class="h-3.5 w-3.5"></i>
          <span>Putar Terpilih</span>
        </button>

        <button
          type="button"
          data-bulk-delete
          disabled
          class="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/15 disabled:opacity-40 disabled:pointer-events-none dark:text-rose-400 dark:hover:bg-rose-500/20 transition-colors cursor-pointer"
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
        Klik thumbnail untuk pratinjau besar · Geser kartu untuk mengubah urutan
      </span>
    </div>
  `;

  const summaryTextEl = headerBar.querySelector('[data-summary-text]');
  const sourcePillsEl = headerBar.querySelector('[data-source-pills]');
  const toggleAllBtn = headerBar.querySelector('[data-bulk-toggle-all]');
  const toggleAllLabel = headerBar.querySelector('[data-toggle-all-label]');
  const bulkRotateBtn = headerBar.querySelector('[data-bulk-rotate]');
  const bulkDeleteBtn = headerBar.querySelector('[data-bulk-delete]');

  toggleAllBtn.addEventListener('click', handleToggleSelectAll);
  bulkRotateBtn.addEventListener('click', handleRotateSelected);
  bulkDeleteBtn.addEventListener('click', handleDeleteSelected);
  refreshIcons(headerBar);

  // 3. Center Peek Preview Modal
  const peekModal = createPeekModal({
    getPages: () => pages,
    getSource: (sourceId) => sources.get(sourceId),
    onRotate: handleRotateSingle,
    onToggleSelect: handleToggleSelectSingle,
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

  // 4. Floating Toolbar
  const floatingToolbar = createFloatingToolbar({
    onAddFiles: () => addFileInput.click(),
    onReset: handleResetWorkspace,
    onExportMerged: () => handleExport(false),
    onExportSelected: () => handleExport(true),
  });

  // 5. Drag-over Overlay saat workspace sudah ada isinya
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
  const isOrganizeVisible = () => !container.classList.contains('hidden');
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
      showToast(
        `${rejectedCount} file dilewati karena bukan format PDF.`,
        'error'
      );
    }

    if (pdfFiles.length === 0) return;

    isBusy = true;
    showProgress('Membaca file PDF...', `Memuat ${pdfFiles.length} file`, 5);

    let totalPagesAdded = 0;
    let filesLoaded = 0;
    const failedFiles = [];

    try {
      // Tahap 1: Baca & validasi semua file PDF yang masuk
      const prepared = [];
      let expectedTotalPages = 0;

      for (let i = 0; i < pdfFiles.length; i += 1) {
        const file = pdfFiles[i];
        updateProgress(
          5 + (i / pdfFiles.length) * 15,
          `Memvalidasi ${file.name}...`
        );

        try {
          const arrayBuffer = await file.arrayBuffer();
          const bytes = new Uint8Array(arrayBuffer);

          // Validasi pdf-lib dulu (deteksi PDF rusak / terproteksi password)
          await inspectPdfBytes(bytes);

          // Muat ke PDF.js (memakai copy internal agar buffer tidak detached)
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

      // Tahap 2: Render thumbnail setiap halaman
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
      syncUIState();

      if (filesLoaded > 0) {
        showToast(
          `Berhasil memuat ${filesLoaded} file PDF (${totalPagesAdded} halaman).`,
          'success'
        );
      }

      if (failedFiles.length > 0) {
        const detail = failedFiles
          .map((f) => `${f.name} (${f.reason})`)
          .join(', ');
        showToast(`Gagal memuat: ${detail}`, 'error', 5500);
      }
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  function handleReorder(orderedIds) {
    const pageMap = new Map(pages.map((p) => [p.id, p]));
    const reordered = orderedIds.map((id) => pageMap.get(id)).filter(Boolean);
    if (reordered.length === pages.length) {
      pages = reordered;
      gridView.syncOrderNumbers();
    }
  }

  function handleRotateSingle(pageId) {
    const page = pages.find((p) => p.id === pageId);
    if (!page) return;
    page.rotation = (page.rotation + 90) % 360;
    gridView.updateCard(page);
  }

  function handleDeleteSingle(pageId) {
    const index = pages.findIndex((p) => p.id === pageId);
    if (index === -1) return;

    const [removed] = pages.splice(index, 1);
    URL.revokeObjectURL(removed.thumbUrl);
    gridView.removeCards([removed.id]);
    cleanupUnusedSources();
    syncUIState();
  }

  function handleToggleSelectSingle(pageId) {
    const page = pages.find((p) => p.id === pageId);
    if (!page) return;
    page.selected = !page.selected;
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
    syncUIState();
  }

  function handleRotateSelected() {
    const selected = pages.filter((p) => p.selected);
    if (selected.length === 0) return;
    selected.forEach((page) => {
      page.rotation = (page.rotation + 90) % 360;
      gridView.updateCard(page);
    });
    showToast(`${selected.length} halaman diputar 90°.`, 'info', 2200);
  }

  function handleDeleteSelected() {
    const selected = pages.filter((p) => p.selected);
    if (selected.length === 0) return;

    const selectedIds = new Set(selected.map((p) => p.id));
    selected.forEach((page) => URL.revokeObjectURL(page.thumbUrl));
    pages = pages.filter((p) => !selectedIds.has(p.id));

    gridView.removeCards(Array.from(selectedIds));
    cleanupUnusedSources();
    syncUIState();
    showToast(`${selected.length} halaman berhasil dihapus.`, 'info', 2600);
  }

  function cleanupUnusedSources() {
    const usedIds = new Set(pages.map((p) => p.sourceId));
    for (const [srcId, src] of sources.entries()) {
      if (!usedIds.has(srcId)) {
        destroyPdfDocument(src.pdfDoc);
        sources.delete(srcId);
      }
    }
  }

  async function handleResetWorkspace() {
    if (isBusy) return;
    peekModal.close();

    // Bersihkan semua Object URL thumbnail
    pages.forEach((page) => URL.revokeObjectURL(page.thumbUrl));
    pages = [];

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
      const pdfBytes = await buildPdfFromPages(sources, targetPages, ({ current, total, percent }) => {
        updateProgress(percent, `Menyusun halaman ${current} dari ${total}...`);
      });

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

  // Dipanggil dari main.js saat user pindah tab modul agar floating bar ikut tersembunyi/tampil
  function onVisibilityChange(isActive) {
    if (!isActive) peekModal.close();
    floatingToolbar.update({
      totalPages: pages.length,
      selectedCount: pages.filter((p) => p.selected).length,
      visible: isActive && pages.length > 0,
    });
  }

  // Initial sync
  syncUIState();

  return {
    onVisibilityChange,
    reset: handleResetWorkspace,
  };
}
