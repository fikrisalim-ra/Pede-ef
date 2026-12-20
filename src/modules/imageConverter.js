import Sortable from 'sortablejs';
import JSZip from 'jszip';
import { createDropzone } from '../ui/dropzone.js';
import { createSendMenu } from '../ui/sendMenu.js';
import { refreshIcons } from '../ui/icons.js';
import { showToast } from '../ui/toast.js';
import { showProgress, updateProgress, hideProgress } from '../ui/progressOverlay.js';
import {
  loadPdfForRender,
  renderPageThumbnail,
  renderPageToImageBlob,
  destroyPdfDocument,
} from '../engines/pdfRender.js';
import {
  inspectPdfBytes,
  buildPdfFromImages,
  triggerDownload,
  buildExportFilename,
} from '../engines/pdfModify.js';

let imgUid = 0;
function nextImgId() {
  imgUid += 1;
  return `img-${Date.now().toString(36)}-${imgUid}`;
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sanitizeBaseName(filename) {
  return String(filename || 'dokumen')
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'dokumen';
}

function setOptionButtonActive(btn, active) {
  btn.dataset.active = String(active);
  btn.setAttribute('aria-pressed', String(active));
  if (active) {
    btn.className =
      'flex-1 rounded-xl border border-rose-500 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300 transition-all cursor-pointer';
  } else {
    btn.className =
      'flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-all cursor-pointer';
  }
}

/**
 * Menginisialisasi modul Konversi Gambar (Gambar ke PDF & PDF ke Gambar).
 *
 * @param {HTMLElement} container
 */
export function mountImageConverter(container, { onSendToModule } = {}) {
  let activeSubMode = 'img2pdf'; // 'img2pdf' | 'pdf2img'
  let isModuleVisible = false;
  let isBusy = false;

  // State: Gambar ke PDF
  /** @type {Array<{ id: string, file: File, previewUrl: string }>} */
  let imageItems = [];
  const img2PdfSettings = {
    pageSize: 'a4', // 'a4' | 'fit'
    orientation: 'portrait', // 'portrait' | 'landscape'
    margin: 'small', // 'none' | 'small' | 'medium'
  };

  // State: PDF ke Gambar
  let pdfState = {
    file: null,
    pdfDoc: null,
    pageCount: 0,
    previewPage: 1,
    previewUrl: null,
    baseWidth: 0,
    baseHeight: 0,
  };
  const pdf2ImgSettings = {
    format: 'jpg', // 'jpg' | 'png'
    scale: 1.5, // 1 | 1.5 | 2
  };

  // =========================================================================
  // Root Shell + Sub-Mode Switcher
  // =========================================================================
  const subNavWrap = document.createElement('div');
  subNavWrap.className = 'mb-6 flex flex-wrap items-center justify-between gap-3';
  subNavWrap.innerHTML = `
    <div
      role="tablist"
      aria-label="Mode Konversi Gambar"
      class="inline-flex items-center gap-1 rounded-xl border border-zinc-200/90 bg-zinc-100/80 p-1 dark:border-zinc-800 dark:bg-zinc-900/90"
    >
      <button
        type="button"
        role="tab"
        data-submode="img2pdf"
        class="module-tab flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-all"
      >
        <i data-lucide="image-plus" class="h-4 w-4"></i>
        <span>Gambar ke PDF</span>
      </button>
      <button
        type="button"
        role="tab"
        data-submode="pdf2img"
        class="module-tab flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-all"
      >
        <i data-lucide="file-image" class="h-4 w-4"></i>
        <span>PDF ke Gambar</span>
      </button>
    </div>

    <p data-submode-desc class="text-xs text-zinc-500 dark:text-zinc-400">
      Gabungkan beberapa gambar JPG/PNG menjadi satu file PDF siap cetak.
    </p>
  `;
  refreshIcons(subNavWrap);
  container.appendChild(subNavWrap);

  const submodeDescEl = subNavWrap.querySelector('[data-submode-desc]');
  const submodeTabs = subNavWrap.querySelectorAll('button[data-submode]');

  // =========================================================================
  // Panel A: Gambar ke PDF
  // =========================================================================
  const img2PdfPanel = document.createElement('div');
  img2PdfPanel.className = 'flex-1 flex flex-col';

  const addImagesInput = document.createElement('input');
  addImagesInput.type = 'file';
  addImagesInput.accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
  addImagesInput.multiple = true;
  addImagesInput.className = 'hidden';
  addImagesInput.addEventListener('change', () => {
    const files = Array.from(addImagesInput.files || []);
    addImagesInput.value = '';
    if (files.length > 0) handleIncomingImages(files);
  });

  const imgDropzone = createDropzone({
    title: 'Tarik & lepas gambar JPG atau PNG di sini',
    subtitle:
      'Pilih banyak gambar sekaligus, atur urutannya dengan drag-and-drop, lalu atur ukuran kertas, orientasi, dan margin sebelum export ke PDF.',
    buttonLabel: 'Pilih File Gambar',
    hint: 'Mendukung JPG, PNG, dan WebP · Bisa pilih banyak gambar sekaligus',
    accept: 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp',
    multiple: true,
    onFiles: handleIncomingImages,
  });

  const imgWorkspace = document.createElement('div');
  imgWorkspace.className = 'hidden flex-1 flex-col lg:flex-row items-start gap-6 pb-28';

  // Left: Sortable image grid
  const imgListCol = document.createElement('div');
  imgListCol.className = 'w-full flex-1 flex flex-col gap-4';
  imgListCol.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/80 px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900/60">
      <div class="flex items-center gap-2.5">
        <div class="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <i data-lucide="images" class="h-4 w-4"></i>
        </div>
        <div>
          <h2 class="text-sm font-semibold">Urutan Gambar</h2>
          <p data-img-summary class="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">0 gambar</p>
        </div>
      </div>
      <span class="text-[11px] text-zinc-400 dark:text-zinc-500">
        Geser kartu untuk mengubah urutan halaman PDF
      </span>
    </div>
    <div data-img-grid class="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4"></div>
  `;
  refreshIcons(imgListCol);

  const imgSummaryEl = imgListCol.querySelector('[data-img-summary]');
  const imgGridEl = imgListCol.querySelector('[data-img-grid]');

  Sortable.create(imgGridEl, {
    animation: 180,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    dragClass: 'sortable-drag',
    filter: 'button',
    preventOnFilter: false,
    onEnd: () => {
      const orderedIds = Array.from(imgGridEl.children)
        .map((el) => el.dataset.imgId)
        .filter(Boolean);
      const map = new Map(imageItems.map((item) => [item.id, item]));
      const next = orderedIds.map((id) => map.get(id)).filter(Boolean);
      if (next.length === imageItems.length) {
        imageItems = next;
        syncImageOrderNumbers();
      }
    },
  });

  imgGridEl.addEventListener('click', (e) => {
    const deleteBtn = e.target.closest('button[data-remove-img]');
    if (!deleteBtn) return;
    const card = deleteBtn.closest('[data-img-id]');
    if (!card) return;
    removeImageItem(card.dataset.imgId);
  });

  // Right: Image-to-PDF settings panel
  const imgSettingsCol = document.createElement('aside');
  imgSettingsCol.className =
    'w-full lg:w-80 shrink-0 rounded-2xl border border-zinc-200/90 bg-white/85 p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 lg:sticky lg:top-24';
  imgSettingsCol.innerHTML = `
    <div class="flex items-center gap-2 mb-5">
      <i data-lucide="sliders-horizontal" class="h-4 w-4 text-rose-500"></i>
      <h3 class="text-sm font-semibold">Pengaturan Halaman PDF</h3>
    </div>

    <div class="space-y-5">
      <!-- Ukuran Kertas -->
      <div>
        <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">
          Ukuran Kertas
        </label>
        <div class="flex gap-2">
          <button type="button" data-pagesize="a4">A4 Standar</button>
          <button type="button" data-pagesize="fit">Fit to Image</button>
        </div>
      </div>

      <!-- Orientasi -->
      <div data-orientation-wrap>
        <div class="flex items-center justify-between mb-2">
          <label class="text-xs font-medium text-zinc-600 dark:text-zinc-300">
            Orientasi
          </label>
          <span data-orientation-note class="hidden text-[11px] text-zinc-400">
            Mengikuti gambar
          </span>
        </div>
        <div class="flex gap-2">
          <button type="button" data-orientation="portrait">Portrait</button>
          <button type="button" data-orientation="landscape">Landscape</button>
        </div>
      </div>

      <!-- Margin -->
      <div>
        <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">
          Margin
        </label>
        <div class="flex gap-2">
          <button type="button" data-margin="none">Tanpa</button>
          <button type="button" data-margin="small">Kecil</button>
          <button type="button" data-margin="medium">Sedang</button>
        </div>
      </div>
    </div>
  `;
  refreshIcons(imgSettingsCol);

  const pageSizeBtns = imgSettingsCol.querySelectorAll('button[data-pagesize]');
  const orientationWrap = imgSettingsCol.querySelector('[data-orientation-wrap]');
  const orientationNote = imgSettingsCol.querySelector('[data-orientation-note]');
  const orientationBtns = imgSettingsCol.querySelectorAll('button[data-orientation]');
  const marginBtns = imgSettingsCol.querySelectorAll('button[data-margin]');

  pageSizeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      img2PdfSettings.pageSize = btn.dataset.pagesize;
      syncImg2PdfSettingsUI();
    });
  });

  orientationBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (img2PdfSettings.pageSize === 'fit') return;
      img2PdfSettings.orientation = btn.dataset.orientation;
      syncImg2PdfSettingsUI();
    });
  });

  marginBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      img2PdfSettings.margin = btn.dataset.margin;
      syncImg2PdfSettingsUI();
    });
  });

  imgWorkspace.append(imgListCol, imgSettingsCol);
  img2PdfPanel.append(addImagesInput, imgDropzone, imgWorkspace);

  // =========================================================================
  // Panel B: PDF ke Gambar
  // =========================================================================
  const pdf2ImgPanel = document.createElement('div');
  pdf2ImgPanel.className = 'hidden flex-1 flex-col';

  const replacePdfInput = document.createElement('input');
  replacePdfInput.type = 'file';
  replacePdfInput.accept = 'application/pdf,.pdf';
  replacePdfInput.className = 'hidden';
  replacePdfInput.addEventListener('change', () => {
    const file = replacePdfInput.files?.[0];
    replacePdfInput.value = '';
    if (file) handleIncomingPdfForImages(file);
  });

  const pdfDropzone = createDropzone({
    title: 'Tarik & lepas file PDF untuk diubah jadi gambar',
    subtitle:
      'Render setiap halaman PDF menjadi gambar JPG atau PNG berkualitas tinggi. Jika lebih dari 1 halaman, hasil otomatis dibungkus ke dalam 1 file ZIP.',
    buttonLabel: 'Pilih File PDF',
    hint: '1 halaman → langsung download gambar · >1 halaman → otomatis file .zip',
    accept: 'application/pdf,.pdf',
    multiple: false,
    onFiles: (files) => {
      if (files[0]) handleIncomingPdfForImages(files[0]);
    },
  });

  const pdfWorkspace = document.createElement('div');
  pdfWorkspace.className = 'hidden flex-1 flex-col lg:flex-row items-start gap-6 pb-28';

  // Left: PDF preview & pager
  const pdfPreviewCol = document.createElement('div');
  pdfPreviewCol.className =
    'w-full flex-1 flex flex-col rounded-2xl border border-zinc-200/90 bg-white/80 overflow-hidden dark:border-zinc-800 dark:bg-zinc-900/60';
  pdfPreviewCol.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 px-4 py-3 dark:border-zinc-800">
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <i data-lucide="file-text" class="h-4 w-4"></i>
        </div>
        <div class="min-w-0">
          <p data-p2i-filename class="text-sm font-semibold truncate">dokumen.pdf</p>
          <p data-p2i-meta class="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">0 halaman</p>
        </div>
      </div>

      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-p2i-prev
          aria-label="Halaman sebelumnya"
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="chevron-left" class="h-4 w-4"></i>
        </button>
        <span data-p2i-pager class="min-w-[82px] text-center text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
          Hal. 1 / 1
        </span>
        <button
          type="button"
          data-p2i-next
          aria-label="Halaman berikutnya"
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="chevron-right" class="h-4 w-4"></i>
        </button>
      </div>
    </div>

    <div class="thumb-stage flex min-h-[380px] sm:min-h-[460px] flex-1 items-center justify-center p-6">
      <img
        data-p2i-preview
        src=""
        alt="Pratinjau halaman PDF"
        class="max-h-[460px] max-w-full rounded-md object-contain shadow-xl ring-1 ring-black/10 dark:ring-white/10"
      />
    </div>
  `;
  refreshIcons(pdfPreviewCol);

  const p2iFilenameEl = pdfPreviewCol.querySelector('[data-p2i-filename]');
  const p2iMetaEl = pdfPreviewCol.querySelector('[data-p2i-meta]');
  const p2iPrevBtn = pdfPreviewCol.querySelector('[data-p2i-prev]');
  const p2iNextBtn = pdfPreviewCol.querySelector('[data-p2i-next]');
  const p2iPagerEl = pdfPreviewCol.querySelector('[data-p2i-pager]');
  const p2iPreviewImg = pdfPreviewCol.querySelector('[data-p2i-preview]');

  p2iPrevBtn.addEventListener('click', () => changePdfPreviewPage(-1));
  p2iNextBtn.addEventListener('click', () => changePdfPreviewPage(1));

  // Right: PDF-to-Image settings panel
  const pdfSettingsCol = document.createElement('aside');
  pdfSettingsCol.className =
    'w-full lg:w-80 shrink-0 rounded-2xl border border-zinc-200/90 bg-white/85 p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 lg:sticky lg:top-24';
  pdfSettingsCol.innerHTML = `
    <div class="flex items-center gap-2 mb-5">
      <i data-lucide="sliders-horizontal" class="h-4 w-4 text-rose-500"></i>
      <h3 class="text-sm font-semibold">Pengaturan Export Gambar</h3>
    </div>

    <div class="space-y-5">
      <!-- Format -->
      <div>
        <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">
          Format Gambar
        </label>
        <div class="flex gap-2">
          <button type="button" data-p2i-format="jpg">JPG (Ringan)</button>
          <button type="button" data-p2i-format="png">PNG (Tajam)</button>
        </div>
      </div>

      <!-- Skala / Kualitas -->
      <div>
        <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">
          Kualitas / Skala Render
        </label>
        <div class="flex gap-2">
          <button type="button" data-p2i-scale="1">1x</button>
          <button type="button" data-p2i-scale="1.5">1.5x</button>
          <button type="button" data-p2i-scale="2">2x</button>
        </div>
        <p data-p2i-resolution class="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
          Estimasi resolusi: —
        </p>
      </div>

      <!-- Output Packaging Info -->
      <div class="rounded-xl border border-zinc-200/80 bg-zinc-50/90 p-3 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400">
        <div class="flex items-start gap-2">
          <i data-lucide="archive" class="mt-0.5 h-4 w-4 shrink-0 text-rose-500"></i>
          <p data-p2i-output-note class="leading-relaxed">
            Hasil akan langsung diunduh ke perangkatmu.
          </p>
        </div>
      </div>
    </div>
  `;
  refreshIcons(pdfSettingsCol);

  const p2iFormatBtns = pdfSettingsCol.querySelectorAll('button[data-p2i-format]');
  const p2iScaleBtns = pdfSettingsCol.querySelectorAll('button[data-p2i-scale]');
  const p2iResEl = pdfSettingsCol.querySelector('[data-p2i-resolution]');
  const p2iOutputNoteEl = pdfSettingsCol.querySelector('[data-p2i-output-note]');

  p2iFormatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      pdf2ImgSettings.format = btn.dataset.p2iFormat;
      syncPdf2ImgSettingsUI();
    });
  });

  p2iScaleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      pdf2ImgSettings.scale = Number(btn.dataset.p2iScale);
      syncPdf2ImgSettingsUI();
    });
  });

  pdfWorkspace.append(pdfPreviewCol, pdfSettingsCol);
  pdf2ImgPanel.append(replacePdfInput, pdfDropzone, pdfWorkspace);

  // =========================================================================
  // Floating Action Bar (Dipakai bersama untuk sub-mode yang sedang aktif)
  // =========================================================================
  const floatingBar = document.createElement('div');
  floatingBar.className =
    'pointer-events-none fixed inset-x-0 bottom-4 sm:bottom-6 z-30 hidden justify-center px-3';
  floatingBar.innerHTML = `
    <div
      class="pointer-events-auto animate-float-up flex w-full max-w-xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/92 px-3 py-2.5 shadow-2xl shadow-zinc-950/15 backdrop-blur-xl dark:border-zinc-700/80 dark:bg-zinc-900/92 dark:shadow-black/50"
    >
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-bar-add
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs sm:text-sm font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
        >
          <i data-lucide="plus" class="h-4 w-4"></i>
          <span data-bar-add-label>Tambah Gambar</span>
        </button>

        <button
          type="button"
          data-bar-reset
          title="Bersihkan workspace"
          class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:text-sm font-medium text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-ccw" class="h-4 w-4"></i>
          <span class="hidden sm:inline">Reset</span>
        </button>
      </div>

      <div data-img-bar-right class="flex flex-wrap items-center gap-2 ml-auto">
        <button
          type="button"
          data-bar-export
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 active:scale-[0.99] transition-all cursor-pointer"
        >
          <i data-lucide="download" class="h-4 w-4"></i>
          <span data-bar-export-label>Export ke PDF</span>
        </button>
      </div>
    </div>
  `;
  refreshIcons(floatingBar);

  const imgBarRight = floatingBar.querySelector('[data-img-bar-right]');
  const barAddBtn = floatingBar.querySelector('[data-bar-add]');
  const barAddLabel = floatingBar.querySelector('[data-bar-add-label]');
  const barResetBtn = floatingBar.querySelector('[data-bar-reset]');
  const barExportBtn = floatingBar.querySelector('[data-bar-export]');
  const barExportLabel = floatingBar.querySelector('[data-bar-export-label]');

  let sendMenu = null;
  if (onSendToModule) {
    sendMenu = createSendMenu({
      excludeModule: 'image',
      getHeaderNote: () => 'Mengonversi ke PDF lalu kirim ke:',
      onSelectTarget: handleSendImagesAsPdf,
    });
    imgBarRight.insertBefore(sendMenu.element, barExportBtn);
  }

  barAddBtn.addEventListener('click', () => {
    if (activeSubMode === 'img2pdf') addImagesInput.click();
    else replacePdfInput.click();
  });

  barResetBtn.addEventListener('click', () => {
    if (activeSubMode === 'img2pdf') resetImg2Pdf();
    else resetPdf2Img();
  });

  barExportBtn.addEventListener('click', () => {
    if (activeSubMode === 'img2pdf') exportImagesToPdf();
    else exportPdfToImages();
  });

  container.append(img2PdfPanel, pdf2ImgPanel, floatingBar);

  // Drag-and-drop gambar tambahan langsung ke workspace saat sub-mode Gambar ke PDF terisi
  const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  imgWorkspace.addEventListener('dragover', (e) => {
    if (!isModuleVisible || activeSubMode !== 'img2pdf' || !isFileDrag(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  imgWorkspace.addEventListener('drop', (e) => {
    if (!isModuleVisible || activeSubMode !== 'img2pdf' || !isFileDrag(e)) return;
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) handleIncomingImages(files);
  });

  // Sub-mode switcher clicks
  submodeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      setSubMode(tab.dataset.submode);
    });
  });

  // =========================================================================
  // State & UI Sync Functions
  // =========================================================================

  function setSubMode(mode) {
    activeSubMode = mode;
    submodeTabs.forEach((tab) => {
      const isActive = tab.dataset.submode === mode;
      tab.dataset.active = String(isActive);
      tab.setAttribute('aria-selected', String(isActive));
    });

    img2PdfPanel.classList.toggle('hidden', mode !== 'img2pdf');
    img2PdfPanel.classList.toggle('flex', mode === 'img2pdf');
    pdf2ImgPanel.classList.toggle('hidden', mode !== 'pdf2img');
    pdf2ImgPanel.classList.toggle('flex', mode === 'pdf2img');

    submodeDescEl.textContent =
      mode === 'img2pdf'
        ? 'Gabungkan beberapa gambar JPG/PNG menjadi satu file PDF siap cetak.'
        : 'Ubah halaman PDF menjadi gambar JPG/PNG (otomatis ZIP jika lebih dari 1 halaman).';

    syncFloatingBar();
  }

  function syncImg2PdfSettingsUI() {
    pageSizeBtns.forEach((btn) =>
      setOptionButtonActive(btn, btn.dataset.pagesize === img2PdfSettings.pageSize)
    );
    orientationBtns.forEach((btn) =>
      setOptionButtonActive(btn, btn.dataset.orientation === img2PdfSettings.orientation)
    );
    marginBtns.forEach((btn) =>
      setOptionButtonActive(btn, btn.dataset.margin === img2PdfSettings.margin)
    );

    const isFit = img2PdfSettings.pageSize === 'fit';
    orientationWrap.classList.toggle('opacity-50', isFit);
    orientationNote.classList.toggle('hidden', !isFit);
    orientationBtns.forEach((btn) => {
      btn.disabled = isFit;
    });
  }

  function syncPdf2ImgSettingsUI() {
    p2iFormatBtns.forEach((btn) =>
      setOptionButtonActive(btn, btn.dataset.p2iFormat === pdf2ImgSettings.format)
    );
    p2iScaleBtns.forEach((btn) =>
      setOptionButtonActive(btn, Number(btn.dataset.p2iScale) === pdf2ImgSettings.scale)
    );

    if (pdfState.baseWidth > 0 && pdfState.baseHeight > 0) {
      const estW = Math.round(pdfState.baseWidth * pdf2ImgSettings.scale);
      const estH = Math.round(pdfState.baseHeight * pdf2ImgSettings.scale);
      p2iResEl.textContent = `Estimasi resolusi hal. ini: ~${estW} × ${estH} px`;
    } else {
      p2iResEl.textContent = 'Estimasi resolusi: —';
    }

    const fmtUpper = pdf2ImgSettings.format.toUpperCase();
    if (pdfState.pageCount <= 1) {
      p2iOutputNoteEl.textContent = `Dokumen ini hanya 1 halaman, jadi akan langsung terunduh sebagai 1 file gambar ${fmtUpper}.`;
    } else {
      p2iOutputNoteEl.textContent = `${pdfState.pageCount} halaman akan dirender ke ${fmtUpper} lalu dibungkus otomatis menjadi 1 file arsip .zip.`;
    }

    syncFloatingBar();
  }

  function syncFloatingBar() {
    if (!isModuleVisible) {
      floatingBar.classList.add('hidden');
      floatingBar.classList.remove('flex');
      return;
    }

    if (activeSubMode === 'img2pdf') {
      const hasImages = imageItems.length > 0;
      floatingBar.classList.toggle('hidden', !hasImages);
      floatingBar.classList.toggle('flex', hasImages);
      if (sendMenu) sendMenu.element.classList.toggle('hidden', !hasImages);
      if (hasImages) {
        barAddLabel.textContent = 'Tambah Gambar';
        barExportLabel.textContent = `Export ke PDF (${imageItems.length})`;
      }
    } else {
      const hasPdf = Boolean(pdfState.pdfDoc);
      floatingBar.classList.toggle('hidden', !hasPdf);
      floatingBar.classList.toggle('flex', hasPdf);
      if (sendMenu) sendMenu.element.classList.add('hidden');
      if (hasPdf) {
        const fmtUpper = pdf2ImgSettings.format.toUpperCase();
        barAddLabel.textContent = 'Ganti PDF';
        barExportLabel.textContent =
          pdfState.pageCount > 1
            ? `Download ZIP (${pdfState.pageCount} ${fmtUpper})`
            : `Download ${fmtUpper}`;
      }
    }
  }

  // =========================================================================
  // Gambar ke PDF Handlers
  // =========================================================================

  function buildImageCard(item, index) {
    const card = document.createElement('div');
    card.dataset.imgId = item.id;
    card.className = 'group relative select-none';

    card.innerHTML = `
      <div class="page-card-inner relative flex flex-col overflow-hidden rounded-2xl border border-zinc-200/90 bg-white shadow-xs transition-all hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900/90 dark:hover:border-zinc-700">
        <div class="pointer-events-none absolute inset-x-2 top-2 z-10 flex items-center justify-between">
          <span
            data-img-order
            class="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-zinc-900/75 px-1.5 text-[11px] font-semibold tabular-nums text-white backdrop-blur-md"
          >#${index + 1}</span>
          <button
            type="button"
            data-remove-img
            aria-label="Hapus gambar"
            title="Hapus gambar"
            class="pointer-events-auto flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-200/90 bg-white/95 text-zinc-700 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-200 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 transition-all cursor-pointer"
          >
            <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
          </button>
        </div>

        <div class="thumb-stage flex aspect-[4/3] w-full items-center justify-center overflow-hidden p-3 cursor-grab active:cursor-grabbing">
          <img
            src="${item.previewUrl}"
            alt=""
            draggable="false"
            class="max-h-full max-w-full rounded-sm object-contain shadow-sm"
          />
        </div>

        <div class="flex items-center justify-between gap-2 border-t border-zinc-100 bg-zinc-50/80 px-3 py-2 text-[11px] dark:border-zinc-800/80 dark:bg-zinc-900/70">
          <span data-img-name class="truncate font-medium text-zinc-700 dark:text-zinc-200"></span>
          <span class="shrink-0 tabular-nums text-zinc-400 dark:text-zinc-500">${formatFileSize(
            item.file.size
          )}</span>
        </div>
      </div>
    `;

    card.querySelector('[data-img-name]').textContent = item.file.name;
    card.querySelector('img').alt = item.file.name;
    refreshIcons(card);
    return card;
  }

  function syncImageOrderNumbers() {
    Array.from(imgGridEl.children).forEach((card, idx) => {
      const badge = card.querySelector('[data-img-order]');
      if (badge) badge.textContent = `#${idx + 1}`;
    });
  }

  function syncImgWorkspaceView() {
    const hasImages = imageItems.length > 0;
    imgDropzone.classList.toggle('hidden', hasImages);
    imgWorkspace.classList.toggle('hidden', !hasImages);
    imgWorkspace.classList.toggle('flex', hasImages);

    const totalBytes = imageItems.reduce((sum, item) => sum + item.file.size, 0);
    imgSummaryEl.textContent = `${imageItems.length} gambar · ${formatFileSize(totalBytes)}`;
    syncFloatingBar();
  }

  function handleIncomingImages(rawFiles) {
    const valid = rawFiles.filter((file) =>
      /\.(jpe?g|png|webp)$/i.test(file.name) ||
      ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    );
    const rejected = rawFiles.length - valid.length;
    if (rejected > 0) {
      showToast(`${rejected} file dilewati karena bukan JPG, PNG, atau WebP.`, 'error');
    }
    if (!valid.length) return;

    const startIndex = imageItems.length;
    const fragment = document.createDocumentFragment();
    valid.forEach((file, i) => {
      const item = {
        id: nextImgId(),
        file,
        previewUrl: URL.createObjectURL(file),
      };
      imageItems.push(item);
      fragment.appendChild(buildImageCard(item, startIndex + i));
    });

    imgGridEl.appendChild(fragment);
    syncImgWorkspaceView();
    showToast(`${valid.length} gambar berhasil ditambahkan.`, 'success', 2600);
  }

  function removeImageItem(id) {
    const idx = imageItems.findIndex((item) => item.id === id);
    if (idx === -1) return;

    const [removed] = imageItems.splice(idx, 1);
    URL.revokeObjectURL(removed.previewUrl);

    const card = imgGridEl.querySelector(`[data-img-id="${CSS.escape(id)}"]`);
    if (card) card.remove();

    syncImageOrderNumbers();
    syncImgWorkspaceView();
  }

  function resetImg2Pdf() {
    if (isBusy) return;
    imageItems.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    imageItems = [];
    imgGridEl.innerHTML = '';
    syncImgWorkspaceView();
    showToast('Daftar gambar berhasil dibersihkan.', 'info', 2200);
  }

  async function exportImagesToPdf() {
    if (isBusy || !imageItems.length) return;

    isBusy = true;
    showProgress('Membuat PDF dari gambar...', `Memproses ${imageItems.length} gambar...`, 5);

    try {
      const pdfBytes = await buildPdfFromImages(
        imageItems,
        img2PdfSettings,
        ({ current, total, percent }) => {
          updateProgress(percent, `Memasukkan gambar ${current} dari ${total}...`);
        }
      );

      const filename = buildExportFilename('pede-ef-gambar', 'pdf');
      triggerDownload(pdfBytes, filename, 'application/pdf');
      showToast(`PDF berhasil dibuat dari ${imageItems.length} gambar!`, 'success', 4000);
    } catch (err) {
      console.error('Image-to-PDF error:', err);
      showToast(
        `Gagal membuat PDF: ${err?.message || 'Pastikan semua file gambar valid.'}`,
        'error',
        5000
      );
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  // =========================================================================
  // PDF ke Gambar Handlers
  // =========================================================================

  async function releasePdf2ImgResources() {
    if (pdfState.previewUrl) {
      URL.revokeObjectURL(pdfState.previewUrl);
      pdfState.previewUrl = null;
    }
    if (pdfState.pdfDoc) {
      await destroyPdfDocument(pdfState.pdfDoc);
      pdfState.pdfDoc = null;
    }
    pdfState.file = null;
    pdfState.pageCount = 0;
    pdfState.previewPage = 1;
    pdfState.baseWidth = 0;
    pdfState.baseHeight = 0;
  }

  async function renderPdf2ImgPreview(pageNum) {
    if (!pdfState.pdfDoc) return;
    const { thumbUrl, width, height } = await renderPageThumbnail(pdfState.pdfDoc, pageNum, 560);

    if (pdfState.previewUrl) {
      URL.revokeObjectURL(pdfState.previewUrl);
    }
    pdfState.previewUrl = thumbUrl;
    pdfState.previewPage = pageNum;
    pdfState.baseWidth = width;
    pdfState.baseHeight = height;

    p2iPreviewImg.src = thumbUrl;
    p2iPagerEl.textContent = `Hal. ${pageNum} / ${pdfState.pageCount}`;
    p2iPrevBtn.disabled = pageNum <= 1;
    p2iNextBtn.disabled = pageNum >= pdfState.pageCount;
    syncPdf2ImgSettingsUI();
  }

  async function changePdfPreviewPage(delta) {
    if (isBusy || !pdfState.pdfDoc) return;
    const target = pdfState.previewPage + delta;
    if (target < 1 || target > pdfState.pageCount) return;

    try {
      await renderPdf2ImgPreview(target);
    } catch (err) {
      console.error('Gagal merender pratinjau:', err);
      showToast('Gagal memuat pratinjau halaman tersebut.', 'error');
    }
  }

  function syncPdf2ImgView() {
    const hasPdf = Boolean(pdfState.pdfDoc);
    pdfDropzone.classList.toggle('hidden', hasPdf);
    pdfWorkspace.classList.toggle('hidden', !hasPdf);
    pdfWorkspace.classList.toggle('flex', hasPdf);
    syncFloatingBar();
  }

  async function handleIncomingPdfForImages(file) {
    if (isBusy) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      showToast('File harus berformat PDF.', 'error');
      return;
    }

    isBusy = true;
    showProgress('Membaca file PDF...', file.name, 20);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await inspectPdfBytes(bytes);
      const pdfDoc = await loadPdfForRender(bytes);

      await releasePdf2ImgResources();

      pdfState.file = file;
      pdfState.pdfDoc = pdfDoc;
      pdfState.pageCount = pdfDoc.numPages;

      updateProgress(65, 'Menyiapkan pratinjau halaman pertama...');
      p2iFilenameEl.textContent = file.name;
      p2iMetaEl.textContent = `${pdfDoc.numPages} halaman · ${formatFileSize(file.size)}`;

      await renderPdf2ImgPreview(1);
      syncPdf2ImgView();
      updateProgress(100, 'Selesai!');
      showToast(`PDF dimuat (${pdfDoc.numPages} halaman siap dikonversi).`, 'success', 3000);
    } catch (err) {
      console.error('Load PDF for images error:', err);
      const msg = /encrypted|password/i.test(String(err?.message || err))
        ? 'PDF terproteksi password dan tidak dapat dibuka.'
        : 'File PDF rusak atau tidak valid.';
      showToast(msg, 'error', 5000);
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  async function resetPdf2Img() {
    if (isBusy) return;
    await releasePdf2ImgResources();
    p2iPreviewImg.removeAttribute('src');
    syncPdf2ImgView();
    showToast('File PDF berhasil dibersihkan.', 'info', 2200);
  }

  async function exportPdfToImages() {
    if (isBusy || !pdfState.pdfDoc) return;

    isBusy = true;
    const total = pdfState.pageCount;
    const format = pdf2ImgSettings.format;
    const scale = pdf2ImgSettings.scale;
    const ext = format === 'png' ? 'png' : 'jpg';
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const baseName = sanitizeBaseName(pdfState.file?.name);

    showProgress(
      'Mengonversi PDF ke Gambar...',
      `Merender ${total} halaman ke ${ext.toUpperCase()} (${scale}x)...`,
      5
    );

    try {
      if (total === 1) {
        updateProgress(40, 'Merender halaman 1 dari 1...');
        const { blob } = await renderPageToImageBlob(pdfState.pdfDoc, 1, { format, scale });
        updateProgress(100, 'Selesai!');
        const filename = `${baseName}-hal-1.${ext}`;
        triggerDownload(blob, filename, mime);
        showToast(`Gambar berhasil diunduh (${filename}).`, 'success', 4000);
      } else {
        const zip = new JSZip();
        const padLen = String(total).length;

        for (let pageNum = 1; pageNum <= total; pageNum += 1) {
          updateProgress(
            Math.round(((pageNum - 1) / total) * 80) + 5,
            `Merender halaman ${pageNum} dari ${total}...`
          );
          const { blob } = await renderPageToImageBlob(pdfState.pdfDoc, pageNum, { format, scale });
          const numStr = String(pageNum).padStart(padLen, '0');
          zip.file(`${baseName}-hal-${numStr}.${ext}`, blob);
        }

        updateProgress(90, 'Membungkus semua gambar ke file .zip...');
        const zipBlob = await zip.generateAsync(
          { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } },
          (meta) => {
            updateProgress(90 + Math.round(meta.percent * 0.1), 'Membuat arsip ZIP...');
          }
        );

        const zipFilename = `${baseName}-${total}hal-${ext}.zip`;
        triggerDownload(zipBlob, zipFilename, 'application/zip');
        showToast(
          `${total} gambar berhasil dibungkus & diunduh (${zipFilename}).`,
          'success',
          4400
        );
      }
    } catch (err) {
      console.error('PDF-to-Image export error:', err);
      showToast(
        `Gagal mengonversi PDF ke gambar: ${err?.message || 'Terjadi kesalahan.'}`,
        'error',
        5000
      );
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  async function handleSendImagesAsPdf(targetModule) {
    if (isBusy || !imageItems.length || !onSendToModule) return;

    isBusy = true;
    showProgress('Menyiapkan PDF dari gambar...', `Memproses ${imageItems.length} gambar...`, 5);

    try {
      const pdfBytes = await buildPdfFromImages(
        imageItems,
        img2PdfSettings,
        ({ current, total, percent }) => {
          updateProgress(percent, `Memasukkan gambar ${current} dari ${total}...`);
        }
      );

      const filename = buildExportFilename('pede-ef-gambar', 'pdf');
      const file = new File([pdfBytes], filename, { type: 'application/pdf' });

      hideProgress();
      isBusy = false;
      onSendToModule(targetModule, file);
    } catch (err) {
      console.error('Send images as PDF error:', err);
      hideProgress();
      isBusy = false;
      showToast(`Gagal menyiapkan PDF: ${err?.message || 'Terjadi kesalahan.'}`, 'error', 4500);
    }
  }

  // Initial state
  syncImg2PdfSettingsUI();
  syncPdf2ImgSettingsUI();
  setSubMode('img2pdf');

  return {
    onVisibilityChange(active) {
      isModuleVisible = active;
      if (!active) sendMenu?.close();
      syncFloatingBar();
    },
    loadExternalFile(file) {
      setSubMode('pdf2img');
      return handleIncomingPdfForImages(file);
    },
  };
}
