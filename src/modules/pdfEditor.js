import { createDropzone } from '../ui/dropzone.js';
import { createCanvasViewport } from '../ui/canvasViewport.js';
import { createSendMenu } from '../ui/sendMenu.js';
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
  triggerDownload,
  buildExportFilename,
} from '../engines/pdfModify.js';
import { exportEditedPdf } from '../engines/pdfEdit.js';

const BASE_PAGE_WIDTH_PX = 680;
const MAX_HISTORY = 40;

const TOOL_COLORS = [
  { hex: '#18181b', label: 'Hitam' },
  { hex: '#e11d48', label: 'Merah' },
  { hex: '#1d4ed8', label: 'Biru Tinta' },
  { hex: '#059669', label: 'Hijau' },
  { hex: '#ffffff', label: 'Putih' },
];

let annUid = 0;
function nextAnnId(prefix = 'ann') {
  annUid += 1;
  return `${prefix}-${Date.now().toString(36)}-${annUid}`;
}

function clamp(val, min, max) {
  return Math.min(Math.max(val, min), max);
}

function isTypingTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable || target.closest('[contenteditable="true"]'));
}

/**
 * Clone daftar anotasi secara dangkal-aman (mempertahankan referensi Uint8Array bytes gambar).
 */
function cloneAnnotationList(list) {
  return (list || []).map((item) => {
    if (item.type === 'freehand') {
      return {
        ...item,
        points: item.points.map((pt) => ({ x: pt.x, y: pt.y })),
      };
    }
    return { ...item };
  });
}

function getFreehandBounds(points) {
  if (!points || !points.length) {
    return { x: 0, y: 0, w: 0.02, h: 0.02 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const pad = 0.006;
  const x = clamp(minX - pad, 0, 1);
  const y = clamp(minY - pad, 0, 1);
  const w = Math.max(maxX - minX + pad * 2, 0.02);
  const h = Math.max(maxY - minY + pad * 2, 0.02);
  return { x, y, w, h, rawMinX: minX, rawMinY: minY, rawW: Math.max(maxX - minX, 0.001), rawH: Math.max(maxY - minY, 0.001) };
}

/**
 * Memuat File gambar PNG/JPG/WebP menjadi bytes kompatibel pdf-lib + Object URL preview + dimensi.
 */
async function loadImageAsset(file) {
  const previewUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      image.src = previewUrl;
    });

    const natW = img.naturalWidth || img.width || 200;
    const natH = img.naturalHeight || img.height || 100;
    const rawBytes = new Uint8Array(await file.arrayBuffer());

    const isPng =
      rawBytes.length >= 8 &&
      rawBytes[0] === 0x89 &&
      rawBytes[1] === 0x50 &&
      rawBytes[2] === 0x4e &&
      rawBytes[3] === 0x47;
    const isJpg =
      rawBytes.length >= 3 &&
      rawBytes[0] === 0xff &&
      rawBytes[1] === 0xd8 &&
      rawBytes[2] === 0xff;

    let finalBytes = rawBytes;
    let mime = isJpg ? 'image/jpeg' : 'image/png';

    if (!isPng && !isJpg) {
      // Konversi WebP / format lain ke PNG agar bisa di-embed oleh pdf-lib
      const canvas = document.createElement('canvas');
      canvas.width = natW;
      canvas.height = natH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((res) => (res ? resolve(res) : reject(new Error('Gagal konversi gambar.'))), 'image/png');
      });
      canvas.width = 0;
      canvas.height = 0;
      finalBytes = new Uint8Array(await blob.arrayBuffer());
      mime = 'image/png';
    }

    return {
      assetId: nextAnnId('asset'),
      previewUrl,
      bytes: finalBytes,
      mime,
      width: natW,
      height: natH,
      aspectRatio: natW / Math.max(natH, 1),
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}

/**
 * Menginisialisasi modul Edit PDF (Per-Halaman) dengan Pan/Zoom, Hand Tool, dan Fullscreen.
 *
 * @param {HTMLElement} container
 */
export function mountPdfEditor(container, { onSendToModule } = {}) {
  let isModuleVisible = false;
  let isBusy = false;

  const docState = {
    file: null,
    bytes: null,
    pdfDoc: null,
    pageCount: 0,
    currentPage: 1, // 1-indexed
    previewUrl: null,
    pageWidthPt: 595.28,
    pageHeightPt: 841.89,
  };

  /** @type {Record<number, Array<object>>} */
  let annotationsByPage = {};

  /** @type {Record<number, { undo: Array<Array<object>>, redo: Array<Array<object>> }>} */
  let historyByPage = {};

  /** @type {Set<string>} */
  const allocatedObjectUrls = new Set();

  let activeTool = 'select'; // 'select' | 'hand' | 'text' | 'freehand' | 'rect'
  let spacePanActive = false;
  let selectedId = null;

  // Pengaturan default alat aktif
  const toolDefaults = {
    text: { fontSizePt: 18, color: '#18181b', bold: false },
    freehand: { color: '#18181b', strokeWidthPt: 2.5 },
    rect: { mode: 'solid', color: '#ffffff', borderWidthPt: 2 },
  };

  // Hidden file inputs
  const replacePdfInput = document.createElement('input');
  replacePdfInput.type = 'file';
  replacePdfInput.accept = 'application/pdf,.pdf';
  replacePdfInput.className = 'hidden';
  replacePdfInput.addEventListener('change', () => {
    const file = replacePdfInput.files?.[0];
    replacePdfInput.value = '';
    if (file) handleIncomingPdf(file);
  });

  const addImageOverlayInput = document.createElement('input');
  addImageOverlayInput.type = 'file';
  addImageOverlayInput.accept = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
  addImageOverlayInput.className = 'hidden';
  addImageOverlayInput.addEventListener('change', () => {
    const file = addImageOverlayInput.files?.[0];
    addImageOverlayInput.value = '';
    if (file) handleInsertImageOverlay(file);
  });

  // 1. Empty State Dropzone
  const dropzoneEl = createDropzone({
    title: 'Tarik & lepas file PDF untuk diedit per halaman',
    subtitle:
      'Tambahkan teks bebas, tanda tangan/gambar PNG, coretan tangan bebas, atau white-out penutup teks pada halaman yang kamu pilih — lengkap dengan zoom, pan, dan mode layar penuh.',
    buttonLabel: 'Pilih File PDF',
    hint: 'Edit khusus halaman tertentu · Undo/Redo · Koordinat export presisi 100% lokal',
    accept: 'application/pdf,.pdf',
    multiple: false,
    onFiles: (files) => {
      if (files[0]) handleIncomingPdf(files[0]);
    },
  });

  // 2. Editor Frame (juga berfungsi sebagai fullscreenHost)
  const editorFrame = document.createElement('div');
  editorFrame.className =
    'hidden flex-1 flex-col gap-3 pb-24 transition-colors';

  editorFrame.innerHTML = `
    <!-- Top Control Bar -->
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/90 px-3 py-2.5 shadow-xs backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/85">
      <!-- Left: File Info + Page Navigation -->
      <div class="flex flex-wrap items-center gap-2 min-w-0">
        <div class="hidden sm:flex items-center gap-2 min-w-0 max-w-[180px] lg:max-w-[220px] pr-2 border-r border-zinc-200 dark:border-zinc-800">
          <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-500">
            <i data-lucide="file-pen-line" class="h-4 w-4"></i>
          </div>
          <div class="min-w-0">
            <p data-ed-filename class="text-xs font-semibold truncate">dokumen.pdf</p>
            <p data-ed-edited-summary class="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">Belum ada editan</p>
          </div>
        </div>

        <!-- Pager -->
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-ed-prev
            aria-label="Halaman sebelumnya"
            title="Halaman sebelumnya"
            class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="chevron-left" class="h-4 w-4"></i>
          </button>

          <div class="relative inline-flex items-center">
            <select
              data-ed-page-select
              aria-label="Pilih halaman"
              class="h-8 rounded-lg border border-zinc-200 bg-white pl-2.5 pr-6 text-xs font-semibold tabular-nums text-zinc-800 focus:border-rose-500 focus:outline-none dark:border-zinc-700/90 dark:bg-zinc-950 dark:text-zinc-100 cursor-pointer"
            ></select>
            <span
              data-ed-page-dot
              title="Halaman ini memiliki editan"
              class="hidden pointer-events-none absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-zinc-900"
            ></span>
          </div>

          <button
            type="button"
            data-ed-next
            aria-label="Halaman berikutnya"
            title="Halaman berikutnya"
            class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-800/70 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="chevron-right" class="h-4 w-4"></i>
          </button>
        </div>
      </div>

      <!-- Center: Undo / Redo / Reset Halaman Ini -->
      <div class="flex items-center gap-1">
        <button
          type="button"
          data-ed-undo
          disabled
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="undo-2" class="h-3.5 w-3.5"></i>
        </button>
        <button
          type="button"
          data-ed-redo
          disabled
          title="Redo (Ctrl+Y)"
          aria-label="Redo"
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="redo-2" class="h-3.5 w-3.5"></i>
        </button>
        <button
          type="button"
          data-ed-reset-page
          disabled
          title="Hapus semua editan di halaman ini saja"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-rose-500/40 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-colors cursor-pointer"
        >
          <i data-lucide="eraser" class="h-3.5 w-3.5"></i>
          <span class="hidden md:inline">Reset Halaman Ini</span>
        </button>
      </div>

      <!-- Right: Zoom Controls + Fullscreen -->
      <div class="flex items-center gap-1">
        <button
          type="button"
          data-vp-zoom-out
          title="Perkecil (Ctrl + Scroll)"
          aria-label="Perkecil"
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="minus" class="h-3.5 w-3.5"></i>
        </button>
        <button
          type="button"
          data-vp-zoom-100
          title="Setel ke 100%"
          class="h-8 min-w-[52px] rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs font-semibold tabular-nums text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700/90 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >100%</button>
        <button
          type="button"
          data-vp-zoom-in
          title="Perbesar (Ctrl + Scroll)"
          aria-label="Perbesar"
          class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="plus" class="h-3.5 w-3.5"></i>
        </button>
        <button
          type="button"
          data-vp-fit
          title="Pas ke layar (Fit to Screen)"
          class="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700/90 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
        >
          <i data-lucide="scan" class="h-3.5 w-3.5"></i>
          <span class="hidden sm:inline">Fit</span>
        </button>
        <button
          type="button"
          data-vp-fullscreen
          title="Mode Layar Penuh (ESC untuk keluar)"
          aria-label="Mode Layar Penuh"
          class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-900 px-2.5 text-xs font-medium text-white hover:bg-zinc-800 dark:border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white transition-colors cursor-pointer"
        >
          <i data-lucide="maximize-2" data-fs-icon-enter class="h-3.5 w-3.5"></i>
          <i data-lucide="minimize-2" data-fs-icon-exit class="h-3.5 w-3.5 hidden"></i>
          <span data-fs-label class="hidden lg:inline">Fullscreen</span>
        </button>
      </div>
    </div>

    <!-- Contextual Properties Bar -->
    <div
      data-ed-props-bar
      class="flex min-h-[46px] flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/85 px-3.5 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900/75"
    ></div>

    <!-- Main Editor Body: Left Tools Sidebar + Viewport Stage -->
    <div class="relative flex flex-1 flex-col md:flex-row gap-3 min-h-[540px]">
      <!-- Tool Rail -->
      <div
        role="toolbar"
        aria-label="Alat Edit PDF"
        class="flex md:flex-col items-center justify-center md:justify-start gap-1.5 rounded-2xl border border-zinc-200/90 bg-white/90 p-2 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/85 overflow-x-auto shrink-0"
      >
        <button type="button" data-ed-tool="select" title="Pilih / Geser / Ubah Ukuran (V)" class="ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl transition-all cursor-pointer">
          <i data-lucide="mouse-pointer-2" class="h-4 w-4"></i>
        </button>
        <button type="button" data-ed-tool="hand" title="Hand Tool — Geser Kanvas (H atau tahan Space)" class="ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl transition-all cursor-pointer">
          <i data-lucide="hand" class="h-4 w-4"></i>
        </button>
        <div class="h-6 w-px md:h-px md:w-7 bg-zinc-200 dark:bg-zinc-800 my-0.5 shrink-0"></div>
        <button type="button" data-ed-tool="text" title="Tambah Teks (T)" class="ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl transition-all cursor-pointer">
          <i data-lucide="type" class="h-4 w-4"></i>
        </button>
        <button type="button" data-ed-tool="image" title="Sisipkan Gambar / Tanda Tangan PNG/JPG (I)" class="ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl transition-all cursor-pointer">
          <i data-lucide="image-plus" class="h-4 w-4"></i>
        </button>
        <button type="button" data-ed-tool="freehand" title="Coret / Tanda Tangan Bebas (P)" class="ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl transition-all cursor-pointer">
          <i data-lucide="pen-tool" class="h-4 w-4"></i>
        </button>
        <button type="button" data-ed-tool="rect" title="Kotak / White-out Penutup Teks (R)" class="ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl transition-all cursor-pointer">
          <i data-lucide="square" class="h-4 w-4"></i>
        </button>
      </div>

      <!-- Interactive Canvas Viewport Stage -->
      <div
        data-vp-stage
        class="thumb-stage relative flex-1 min-h-[480px] overflow-hidden rounded-2xl border border-zinc-200/90 bg-zinc-100/80 select-none touch-none dark:border-zinc-800 dark:bg-zinc-950/90"
      >
        <div data-vp-world class="absolute top-0 left-0">
          <div
            data-ed-page-surface
            class="relative bg-white shadow-2xl ring-1 ring-black/15 dark:ring-white/15"
            style="width: 680px; height: 960px;"
          >
            <img
              data-ed-bg-img
              src=""
              alt="Halaman PDF"
              draggable="false"
              class="pointer-events-none block h-full w-full select-none"
            />
            <!-- SVG Layer untuk coretan freehand (viewBox = pageWidthPt x pageHeightPt) -->
            <svg
              data-ed-svg-layer
              class="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              preserveAspectRatio="none"
            ></svg>
            <!-- DOM Layer untuk kotak, gambar, teks, dan selection handles -->
            <div data-ed-dom-layer class="absolute inset-0"></div>
          </div>
        </div>

        <!-- Subtle Space-Pan Indicator Pill -->
        <div
          data-space-hint
          class="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 hidden items-center gap-1.5 rounded-full bg-zinc-900/85 px-3 py-1 text-[11px] font-medium text-white shadow-lg backdrop-blur-md"
        >
          <i data-lucide="hand" class="h-3.5 w-3.5 text-rose-400"></i>
          <span>Hand Tool aktif (lepas Space untuk kembali)</span>
        </div>
      </div>
    </div>
  `;
  refreshIcons(editorFrame);

  // Query elements
  const filenameEl = editorFrame.querySelector('[data-ed-filename]');
  const editedSummaryEl = editorFrame.querySelector('[data-ed-edited-summary]');
  const prevBtn = editorFrame.querySelector('[data-ed-prev]');
  const nextBtn = editorFrame.querySelector('[data-ed-next]');
  const pageSelectEl = editorFrame.querySelector('[data-ed-page-select]');
  const pageDotEl = editorFrame.querySelector('[data-ed-page-dot]');

  const undoBtn = editorFrame.querySelector('[data-ed-undo]');
  const redoBtn = editorFrame.querySelector('[data-ed-redo]');
  const resetPageBtn = editorFrame.querySelector('[data-ed-reset-page]');

  const zoomOutBtn = editorFrame.querySelector('[data-vp-zoom-out]');
  const zoom100Btn = editorFrame.querySelector('[data-vp-zoom-100]');
  const zoomInBtn = editorFrame.querySelector('[data-vp-zoom-in]');
  const fitBtn = editorFrame.querySelector('[data-vp-fit]');
  const fullscreenBtn = editorFrame.querySelector('[data-vp-fullscreen]');
  const fsIconEnter = editorFrame.querySelector('[data-fs-icon-enter]');
  const fsIconExit = editorFrame.querySelector('[data-fs-icon-exit]');
  const fsLabel = editorFrame.querySelector('[data-fs-label]');

  const propsBarEl = editorFrame.querySelector('[data-ed-props-bar]');
  const toolBtns = editorFrame.querySelectorAll('[data-ed-tool]');
  const stageEl = editorFrame.querySelector('[data-vp-stage]');
  const worldEl = editorFrame.querySelector('[data-vp-world]');
  const pageSurfaceEl = editorFrame.querySelector('[data-ed-page-surface]');
  const bgImgEl = editorFrame.querySelector('[data-ed-bg-img]');
  const svgLayerEl = editorFrame.querySelector('[data-ed-svg-layer]');
  const domLayerEl = editorFrame.querySelector('[data-ed-dom-layer]');
  const spaceHintEl = editorFrame.querySelector('[data-space-hint]');

  // 3. Floating Action Bar (selalu center dengan fixed inset-x-0 flex justify-center)
  const floatingBar = document.createElement('div');
  floatingBar.className =
    'pointer-events-none fixed inset-x-0 bottom-4 sm:bottom-6 z-50 hidden justify-center px-3';
  floatingBar.innerHTML = `
    <div
      class="pointer-events-auto animate-float-up flex w-full max-w-xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/92 px-3 py-2.5 shadow-2xl shadow-zinc-950/15 backdrop-blur-xl dark:border-zinc-700/80 dark:bg-zinc-900/92 dark:shadow-black/50"
    >
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-ed-replace
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs sm:text-sm font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
        >
          <i data-lucide="file-plus-2" class="h-4 w-4"></i>
          <span>Ganti PDF</span>
        </button>

        <button
          type="button"
          data-ed-reset-all
          title="Bersihkan workspace Edit PDF"
          class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:text-sm font-medium text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-ccw" class="h-4 w-4"></i>
          <span class="hidden sm:inline">Reset</span>
        </button>
      </div>

      <div data-ed-bar-right class="flex flex-wrap items-center gap-2 ml-auto">
        <button
          type="button"
          data-ed-export
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 active:scale-[0.99] transition-all cursor-pointer"
        >
          <i data-lucide="download" class="h-4 w-4"></i>
          <span data-ed-export-label>Download PDF</span>
        </button>
      </div>
    </div>
  `;
  refreshIcons(floatingBar);

  const edBarRight = floatingBar.querySelector('[data-ed-bar-right]');
  const edExportBtn = floatingBar.querySelector('[data-ed-export]');
  const exportLabelEl = floatingBar.querySelector('[data-ed-export-label]');
  let sendMenu = null;
  if (onSendToModule) {
    sendMenu = createSendMenu({
      excludeModule: 'edit',
      getHeaderNote: () => 'Menyimpan editan lalu kirim ke:',
      onSelectTarget: handleSendToModule,
    });
    edBarRight.insertBefore(sendMenu.element, edExportBtn);
  }

  floatingBar.querySelector('[data-ed-replace]').addEventListener('click', () => {
    replacePdfInput.click();
  });
  floatingBar.querySelector('[data-ed-reset-all]').addEventListener('click', handleResetAll);
  edExportBtn.addEventListener('click', handleExport);

  container.append(replacePdfInput, addImageOverlayInput, dropzoneEl, editorFrame, floatingBar);

  // =========================================================================
  // Canvas Viewport (Pan, Zoom, Hand Tool + Space, Fullscreen)
  // =========================================================================
  const viewport = createCanvasViewport({
    stageEl,
    worldEl,
    contentEl: pageSurfaceEl,
    fullscreenHost: editorFrame,
    isActive: () => isModuleVisible && Boolean(docState.pdfDoc),
    isHandToolSelected: () => activeTool === 'hand',
    onSpacePanChange: (active) => {
      spacePanActive = active;
      spaceHintEl.classList.toggle('hidden', !active);
      spaceHintEl.classList.toggle('inline-flex', active);
      syncToolButtonsUI();
    },
    onZoomChange: (scale) => {
      zoom100Btn.textContent = `${Math.round(scale * 100)}%`;
    },
    onFullscreenChange: (isFs) => {
      fsIconEnter.classList.toggle('hidden', isFs);
      fsIconExit.classList.toggle('hidden', !isFs);
      fsLabel.textContent = isFs ? 'Keluar (ESC)' : 'Fullscreen';
      editorFrame.classList.toggle('pb-24', !isFs);
      editorFrame.classList.toggle('pb-20', isFs);
    },
  });

  zoomOutBtn.addEventListener('click', () => viewport.zoomOut());
  zoomInBtn.addEventListener('click', () => viewport.zoomIn());
  zoom100Btn.addEventListener('click', () => viewport.zoomTo(1));
  fitBtn.addEventListener('click', () => viewport.fitToScreen());
  fullscreenBtn.addEventListener('click', () => viewport.toggleFullscreen());

  // =========================================================================
  // Page State & History Helpers
  // =========================================================================
  function getCurrentPageIndex() {
    return docState.currentPage - 1;
  }

  function getPageAnnotations(pageIndex = getCurrentPageIndex()) {
    if (!annotationsByPage[pageIndex]) annotationsByPage[pageIndex] = [];
    return annotationsByPage[pageIndex];
  }

  function getPageHistory(pageIndex = getCurrentPageIndex()) {
    if (!historyByPage[pageIndex]) historyByPage[pageIndex] = { undo: [], redo: [] };
    return historyByPage[pageIndex];
  }

  function pushUndoSnapshot(pageIndex = getCurrentPageIndex()) {
    const hist = getPageHistory(pageIndex);
    hist.undo.push(cloneAnnotationList(getPageAnnotations(pageIndex)));
    if (hist.undo.length > MAX_HISTORY) hist.undo.shift();
    hist.redo = [];
    syncHistoryButtons();
  }

  function performUndo() {
    const pageIndex = getCurrentPageIndex();
    const hist = getPageHistory(pageIndex);
    if (!hist.undo.length) return;
    hist.redo.push(cloneAnnotationList(getPageAnnotations(pageIndex)));
    annotationsByPage[pageIndex] = hist.undo.pop();
    if (selectedId && !getPageAnnotations(pageIndex).some((a) => a.id === selectedId)) {
      selectedId = null;
    }
    renderAnnotations();
    syncHeaderMeta();
    syncPropsBar();
  }

  function performRedo() {
    const pageIndex = getCurrentPageIndex();
    const hist = getPageHistory(pageIndex);
    if (!hist.redo.length) return;
    hist.undo.push(cloneAnnotationList(getPageAnnotations(pageIndex)));
    annotationsByPage[pageIndex] = hist.redo.pop();
    if (selectedId && !getPageAnnotations(pageIndex).some((a) => a.id === selectedId)) {
      selectedId = null;
    }
    renderAnnotations();
    syncHeaderMeta();
    syncPropsBar();
  }

  function handleResetCurrentPage() {
    const pageIndex = getCurrentPageIndex();
    const currentList = getPageAnnotations(pageIndex);
    if (!currentList.length) return;
    pushUndoSnapshot(pageIndex);
    annotationsByPage[pageIndex] = [];
    selectedId = null;
    renderAnnotations();
    syncHeaderMeta();
    syncPropsBar();
    showToast(`Editan di halaman ${docState.currentPage} dibersihkan (bisa di-Undo).`, 'info', 2600);
  }

  undoBtn.addEventListener('click', performUndo);
  redoBtn.addEventListener('click', performRedo);
  resetPageBtn.addEventListener('click', handleResetCurrentPage);

  prevBtn.addEventListener('click', () => goToPage(docState.currentPage - 1));
  nextBtn.addEventListener('click', () => goToPage(docState.currentPage + 1));
  pageSelectEl.addEventListener('change', () => {
    const target = Number(pageSelectEl.value);
    if (target >= 1 && target <= docState.pageCount) goToPage(target);
  });

  // Tool switching
  function setActiveTool(tool) {
    if (tool === 'image') {
      addImageOverlayInput.click();
      return;
    }
    activeTool = tool;
    if (tool !== 'select') {
      selectedId = null;
      renderAnnotations();
    }
    syncToolButtonsUI();
    syncStageCursor();
    viewport.syncCursor();
    syncPropsBar();
  }

  toolBtns.forEach((btn) => {
    btn.addEventListener('click', () => setActiveTool(btn.dataset.edTool));
  });

  function syncToolButtonsUI() {
    const effectiveTool = spacePanActive ? 'hand' : activeTool;
    toolBtns.forEach((btn) => {
      const active = btn.dataset.edTool === effectiveTool;
      if (active) {
        btn.className =
          'ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white shadow-sm shadow-rose-600/30 transition-all cursor-pointer';
      } else {
        btn.className =
          'ed-tool-btn flex h-10 w-10 md:w-11 md:h-11 shrink-0 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-all cursor-pointer';
      }
    });
  }

  function syncStageCursor() {
    pageSurfaceEl.classList.remove('cursor-crosshair', 'cursor-text', 'cursor-default');
    if (activeTool === 'text') pageSurfaceEl.classList.add('cursor-text');
    else if (activeTool === 'freehand' || activeTool === 'rect')
      pageSurfaceEl.classList.add('cursor-crosshair');
    else pageSurfaceEl.classList.add('cursor-default');
  }

  function syncHistoryButtons() {
    const hist = getPageHistory();
    const list = getPageAnnotations();
    undoBtn.disabled = hist.undo.length === 0;
    redoBtn.disabled = hist.redo.length === 0;
    resetPageBtn.disabled = list.length === 0;
  }

  function getEditedStats() {
    let editedPages = 0;
    let totalAnnotations = 0;
    Object.values(annotationsByPage).forEach((list) => {
      if (list && list.length > 0) {
        editedPages += 1;
        totalAnnotations += list.length;
      }
    });
    return { editedPages, totalAnnotations };
  }

  function syncHeaderMeta() {
    const currentList = getPageAnnotations();
    const hasCurrentEdits = currentList.length > 0;
    pageDotEl.classList.toggle('hidden', !hasCurrentEdits);

    const { editedPages, totalAnnotations } = getEditedStats();
    editedSummaryEl.textContent =
      totalAnnotations > 0
        ? `${editedPages} hal. diedit · ${totalAnnotations} objek`
        : `${docState.pageCount} halaman · Belum ada editan`;

    exportLabelEl.textContent =
      totalAnnotations > 0
        ? `Download PDF (${totalAnnotations} editan)`
        : 'Download PDF';

    // Update label di dropdown pemilih halaman agar menandai halaman yg punya editan
    if (docState.pageCount > 0) {
      Array.from(pageSelectEl.options).forEach((opt) => {
        const pNum = Number(opt.value);
        const count = (annotationsByPage[pNum - 1] || []).length;
        opt.textContent =
          count > 0
            ? `Hal. ${pNum} / ${docState.pageCount} • (${count})`
            : `Hal. ${pNum} / ${docState.pageCount}`;
      });
      pageSelectEl.value = String(docState.currentPage);
    }

    prevBtn.disabled = docState.currentPage <= 1;
    nextBtn.disabled = docState.currentPage >= docState.pageCount;
    syncHistoryButtons();
  }

  // =========================================================================
  // Contextual Properties Bar
  // =========================================================================
  function getSelectedAnnotation() {
    if (!selectedId) return null;
    return getPageAnnotations().find((a) => a.id === selectedId) || null;
  }

  function buildColorSwatchesHtml(currentColor) {
    return TOOL_COLORS.map((sw) => {
      const isMatch = sw.hex.toLowerCase() === String(currentColor || '').toLowerCase();
      return `
        <button
          type="button"
          data-prop-swatch="${sw.hex}"
          title="${sw.label}"
          class="h-5 w-5 rounded-full border-2 ${
            isMatch
              ? 'border-rose-500 scale-110'
              : 'border-zinc-300 dark:border-zinc-600'
          } transition-transform hover:scale-110 cursor-pointer"
          style="background-color: ${sw.hex}"
        ></button>
      `;
    }).join('');
  }

  function syncPropsBar() {
    const selected = getSelectedAnnotation();
    const targetType = selected ? selected.type : activeTool;

    if (targetType === 'text') {
      const cfg = selected || toolDefaults.text;
      propsBarEl.innerHTML = `
        <div class="flex flex-wrap items-center gap-2.5 w-full">
          <span class="font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
            <i data-lucide="type" class="h-3.5 w-3.5 text-rose-500"></i>
            ${selected ? 'Edit Teks' : 'Alat Teks'}
          </span>

          ${
            selected
              ? `<input
                  type="text"
                  data-prop-text-content
                  placeholder="Ketik teks..."
                  class="min-w-[140px] flex-1 max-w-xs rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs text-zinc-900 focus:border-rose-500 focus:bg-white focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />`
              : `<span class="text-zinc-400">Klik di halaman untuk menaruh teks</span>`
          }

          <label class="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
            <span>Ukuran</span>
            <input
              type="number"
              data-prop-font-size
              min="8"
              max="96"
              value="${cfg.fontSizePt}"
              class="w-14 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-950"
            />
            <span class="text-zinc-400">pt</span>
          </label>

          <button
            type="button"
            data-prop-bold
            title="Tebal (Bold)"
            class="flex h-7 w-7 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
              cfg.bold
                ? 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
            }"
          >
            <i data-lucide="bold" class="h-3.5 w-3.5"></i>
          </button>

          <div class="flex items-center gap-1.5">
            ${buildColorSwatchesHtml(cfg.color)}
            <input type="color" data-prop-color value="${cfg.color}" class="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0" />
          </div>

          ${
            selected
              ? `<button type="button" data-prop-delete class="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer">
                  <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
                  <span>Hapus</span>
                </button>`
              : ''
          }
        </div>
      `;
      refreshIcons(propsBarEl);

      const textInput = propsBarEl.querySelector('[data-prop-text-content]');
      if (textInput && selected) {
        textInput.value = selected.text;
        let snapshotTaken = false;
        textInput.addEventListener('input', () => {
          if (!snapshotTaken) {
            pushUndoSnapshot();
            snapshotTaken = true;
          }
          selected.text = textInput.value;
          renderAnnotations();
        });
      }

      const sizeInput = propsBarEl.querySelector('[data-prop-font-size]');
      sizeInput?.addEventListener('change', () => {
        const val = clamp(Number(sizeInput.value) || 16, 8, 96);
        sizeInput.value = String(val);
        if (selected) {
          pushUndoSnapshot();
          selected.fontSizePt = val;
          renderAnnotations();
        } else {
          toolDefaults.text.fontSizePt = val;
        }
      });

      const boldBtn = propsBarEl.querySelector('[data-prop-bold]');
      boldBtn?.addEventListener('click', () => {
        if (selected) {
          pushUndoSnapshot();
          selected.bold = !selected.bold;
          renderAnnotations();
          syncPropsBar();
        } else {
          toolDefaults.text.bold = !toolDefaults.text.bold;
          syncPropsBar();
        }
      });

      const applyColor = (hex) => {
        if (selected) {
          pushUndoSnapshot();
          selected.color = hex;
          renderAnnotations();
          syncPropsBar();
        } else {
          toolDefaults.text.color = hex;
          syncPropsBar();
        }
      };

      propsBarEl.querySelectorAll('[data-prop-swatch]').forEach((sw) => {
        sw.addEventListener('click', () => applyColor(sw.dataset.propSwatch));
      });
      propsBarEl.querySelector('[data-prop-color]')?.addEventListener('input', (e) => {
        applyColor(e.target.value);
      });

      propsBarEl.querySelector('[data-prop-delete]')?.addEventListener('click', deleteSelectedAnnotation);
      return;
    }

    if (targetType === 'freehand') {
      const cfg = selected || toolDefaults.freehand;
      propsBarEl.innerHTML = `
        <div class="flex flex-wrap items-center gap-3 w-full">
          <span class="font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
            <i data-lucide="pen-tool" class="h-3.5 w-3.5 text-rose-500"></i>
            ${selected ? 'Coretan Terpilih' : 'Coret / Tanda Tangan Bebas'}
          </span>

          <label class="inline-flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
            <span>Tebal</span>
            <input type="range" data-prop-stroke min="1" max="12" step="0.5" value="${cfg.strokeWidthPt}" class="w-24 accent-rose-600 cursor-pointer" />
            <span data-prop-stroke-val class="w-10 font-semibold tabular-nums text-rose-600 dark:text-rose-400">${cfg.strokeWidthPt} pt</span>
          </label>

          <div class="flex items-center gap-1.5">
            ${buildColorSwatchesHtml(cfg.color)}
            <input type="color" data-prop-color value="${cfg.color}" class="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0" />
          </div>

          ${
            selected
              ? `<button type="button" data-prop-delete class="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer">
                  <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
                  <span>Hapus</span>
                </button>`
              : `<span class="ml-auto hidden lg:inline text-zinc-400">Klik-tahan &amp; gambar langsung di halaman</span>`
          }
        </div>
      `;
      refreshIcons(propsBarEl);

      const strokeInput = propsBarEl.querySelector('[data-prop-stroke]');
      const strokeVal = propsBarEl.querySelector('[data-prop-stroke-val]');
      let strokeSnapshot = false;
      strokeInput?.addEventListener('input', () => {
        const val = Number(strokeInput.value);
        strokeVal.textContent = `${val} pt`;
        if (selected) {
          if (!strokeSnapshot) {
            pushUndoSnapshot();
            strokeSnapshot = true;
          }
          selected.strokeWidthPt = val;
          renderAnnotations();
        } else {
          toolDefaults.freehand.strokeWidthPt = val;
        }
      });

      const applyColor = (hex) => {
        if (selected) {
          pushUndoSnapshot();
          selected.color = hex;
          renderAnnotations();
          syncPropsBar();
        } else {
          toolDefaults.freehand.color = hex;
          syncPropsBar();
        }
      };

      propsBarEl.querySelectorAll('[data-prop-swatch]').forEach((sw) => {
        sw.addEventListener('click', () => applyColor(sw.dataset.propSwatch));
      });
      propsBarEl.querySelector('[data-prop-color]')?.addEventListener('input', (e) => {
        applyColor(e.target.value);
      });
      propsBarEl.querySelector('[data-prop-delete]')?.addEventListener('click', deleteSelectedAnnotation);
      return;
    }

    if (targetType === 'rect') {
      const cfg = selected || toolDefaults.rect;
      const isSolid = cfg.mode !== 'outline';
      propsBarEl.innerHTML = `
        <div class="flex flex-wrap items-center gap-2.5 w-full">
          <span class="font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
            <i data-lucide="square" class="h-3.5 w-3.5 text-rose-500"></i>
            ${selected ? 'Kotak Terpilih' : 'Kotak / White-out'}
          </span>

          <!-- Preset cepat -->
          <div class="flex items-center gap-1">
            <button type="button" data-rect-preset="whiteout" class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              isSolid && cfg.color.toLowerCase() === '#ffffff'
                ? 'border-rose-500 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
            }">White-out</button>
            <button type="button" data-rect-preset="redact" class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              isSolid && cfg.color.toLowerCase() === '#18181b'
                ? 'border-rose-500 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
            }">Tutup Hitam</button>
            <button type="button" data-rect-preset="outline" class="rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
              !isSolid
                ? 'border-rose-500 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300'
            }">Border Saja</button>
          </div>

          <div class="flex items-center gap-1.5">
            ${buildColorSwatchesHtml(cfg.color)}
            <input type="color" data-prop-color value="${cfg.color}" class="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0" />
          </div>

          ${
            !isSolid
              ? `<label class="inline-flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
                  <span>Garis</span>
                  <input type="number" data-prop-border-w min="1" max="12" value="${cfg.borderWidthPt || 2}" class="w-12 rounded-lg border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums dark:border-zinc-700 dark:bg-zinc-950" />
                  <span class="text-zinc-400">pt</span>
                </label>`
              : ''
          }

          ${
            selected
              ? `<button type="button" data-prop-delete class="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer">
                  <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
                  <span>Hapus</span>
                </button>`
              : `<span class="ml-auto hidden xl:inline text-zinc-400">Tarik di halaman untuk membuat kotak</span>`
          }
        </div>
      `;
      refreshIcons(propsBarEl);

      const updateRect = (patch) => {
        if (selected) {
          pushUndoSnapshot();
          Object.assign(selected, patch);
          renderAnnotations();
          syncPropsBar();
        } else {
          Object.assign(toolDefaults.rect, patch);
          syncPropsBar();
        }
      };

      propsBarEl.querySelectorAll('[data-rect-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = btn.dataset.rectPreset;
          if (p === 'whiteout') updateRect({ mode: 'solid', color: '#ffffff' });
          else if (p === 'redact') updateRect({ mode: 'solid', color: '#18181b' });
          else if (p === 'outline') updateRect({ mode: 'outline', color: cfg.color === '#ffffff' ? '#e11d48' : cfg.color });
        });
      });

      propsBarEl.querySelectorAll('[data-prop-swatch]').forEach((sw) => {
        sw.addEventListener('click', () => updateRect({ color: sw.dataset.propSwatch }));
      });
      propsBarEl.querySelector('[data-prop-color]')?.addEventListener('input', (e) => {
        updateRect({ color: e.target.value });
      });
      propsBarEl.querySelector('[data-prop-border-w]')?.addEventListener('change', (e) => {
        updateRect({ borderWidthPt: clamp(Number(e.target.value) || 2, 1, 12) });
      });
      propsBarEl.querySelector('[data-prop-delete]')?.addEventListener('click', deleteSelectedAnnotation);
      return;
    }

    if (targetType === 'image' && selected) {
      propsBarEl.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 w-full">
          <span class="font-semibold text-zinc-700 dark:text-zinc-200 flex items-center gap-1.5">
            <i data-lucide="image-plus" class="h-3.5 w-3.5 text-rose-500"></i>
            Gambar / Tanda Tangan Terpilih
          </span>
          <span class="text-zinc-400 hidden sm:inline">Geser gambar atau tarik sudutnya untuk ubah ukuran</span>
          <button type="button" data-prop-delete class="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer">
            <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
            <span>Hapus</span>
          </button>
        </div>
      `;
      refreshIcons(propsBarEl);
      propsBarEl.querySelector('[data-prop-delete]')?.addEventListener('click', deleteSelectedAnnotation);
      return;
    }

    // Default / Select / Hand hints
    propsBarEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 w-full text-zinc-500 dark:text-zinc-400">
        <span class="flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-200">
          <i data-lucide="${activeTool === 'hand' ? 'hand' : 'mouse-pointer-2'}" class="h-3.5 w-3.5 text-rose-500"></i>
          ${
            activeTool === 'hand'
              ? 'Hand Tool — Klik-tahan dan geser untuk menggerakkan kanvas'
              : 'Mode Pilih — Klik objek untuk memindahkan, mengubah ukuran, atau menghapus'
          }
        </span>
        <span class="hidden md:inline text-[11px] text-zinc-400">
          Tahan <kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 py-0.5 font-mono text-[10px]">Space</kbd> = Pan ·
          <kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 py-0.5 font-mono text-[10px]">Ctrl+Scroll</kbd> = Zoom ·
          <kbd class="rounded border border-zinc-300 dark:border-zinc-700 px-1 py-0.5 font-mono text-[10px]">Del</kbd> = Hapus
        </span>
      </div>
    `;
    refreshIcons(propsBarEl);
  }

  function deleteSelectedAnnotation() {
    if (!selectedId) return;
    const pageIndex = getCurrentPageIndex();
    const list = getPageAnnotations(pageIndex);
    const idx = list.findIndex((a) => a.id === selectedId);
    if (idx === -1) return;

    pushUndoSnapshot(pageIndex);
    list.splice(idx, 1);
    selectedId = null;
    renderAnnotations();
    syncHeaderMeta();
    syncPropsBar();
  }

  // =========================================================================
  // Render Anotasi ke Kanvas (SVG + DOM Layer)
  // =========================================================================
  function getPxPerPt() {
    return BASE_PAGE_WIDTH_PX / Math.max(docState.pageWidthPt, 1);
  }

  function renderAnnotations() {
    const list = getPageAnnotations();
    const pxPerPt = getPxPerPt();
    const pageW = docState.pageWidthPt;
    const pageH = docState.pageHeightPt;

    svgLayerEl.setAttribute('viewBox', `0 0 ${pageW} ${pageH}`);
    svgLayerEl.innerHTML = '';
    domLayerEl.innerHTML = '';

    for (const obj of list) {
      const isSel = obj.id === selectedId;

      if (obj.type === 'freehand') {
        // Render vektor halus ke SVG layer
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        const pts = obj.points || [];
        if (pts.length > 0) {
          const d =
            pts.length === 1
              ? `M ${(pts[0].x * pageW).toFixed(2)} ${(pts[0].y * pageH).toFixed(2)} L ${(
                  pts[0].x * pageW +
                  0.2
                ).toFixed(2)} ${(pts[0].y * pageH).toFixed(2)}`
              : `M ${pts
                  .map((pt) => `${(pt.x * pageW).toFixed(2)} ${(pt.y * pageH).toFixed(2)}`)
                  .join(' L ')}`;
          path.setAttribute('d', d);
          path.setAttribute('fill', 'none');
          path.setAttribute('stroke', obj.color || '#18181b');
          path.setAttribute('stroke-width', String(obj.strokeWidthPt || 2.5));
          path.setAttribute('stroke-linecap', 'round');
          path.setAttribute('stroke-linejoin', 'round');
          svgLayerEl.appendChild(path);
        }

        // Hit-box transparan di DOM layer agar bisa dipilih, digeser, dan di-resize
        const bounds = getFreehandBounds(obj.points);
        const box = document.createElement('div');
        box.dataset.annId = obj.id;
        box.className = `absolute ${
          activeTool === 'select' ? 'cursor-move pointer-events-auto' : 'pointer-events-none'
        } ${isSel ? 'ring-2 ring-rose-500 bg-rose-500/5' : 'hover:ring-1 hover:ring-rose-400/50'}`;
        box.style.left = `${bounds.x * 100}%`;
        box.style.top = `${bounds.y * 100}%`;
        box.style.width = `${bounds.w * 100}%`;
        box.style.height = `${bounds.h * 100}%`;

        if (isSel) appendResizeHandles(box);
        domLayerEl.appendChild(box);
      } else if (obj.type === 'rect') {
        const el = document.createElement('div');
        el.dataset.annId = obj.id;
        el.className = `absolute box-border ${
          activeTool === 'select' ? 'cursor-move pointer-events-auto' : 'pointer-events-none'
        } ${isSel ? 'ring-2 ring-rose-500 ring-offset-1' : 'hover:ring-1 hover:ring-rose-400/50'}`;
        el.style.left = `${obj.x * 100}%`;
        el.style.top = `${obj.y * 100}%`;
        el.style.width = `${obj.w * 100}%`;
        el.style.height = `${obj.h * 100}%`;

        if (obj.mode === 'outline') {
          el.style.borderStyle = 'solid';
          el.style.borderColor = obj.color || '#e11d48';
          el.style.borderWidth = `${Math.max((obj.borderWidthPt || 2) * pxPerPt, 1)}px`;
          el.style.backgroundColor = 'transparent';
        } else {
          el.style.backgroundColor = obj.color || '#ffffff';
          if (String(obj.color).toLowerCase() === '#ffffff' && !isSel) {
            el.style.boxShadow = 'inset 0 0 0 1px rgba(113,113,122,0.22)';
          }
        }

        if (isSel) appendResizeHandles(el);
        domLayerEl.appendChild(el);
      } else if (obj.type === 'image') {
        const el = document.createElement('div');
        el.dataset.annId = obj.id;
        el.className = `absolute ${
          activeTool === 'select' ? 'cursor-move pointer-events-auto' : 'pointer-events-none'
        } ${isSel ? 'ring-2 ring-rose-500 ring-offset-1' : 'hover:ring-1 hover:ring-rose-400/50'}`;
        el.style.left = `${obj.x * 100}%`;
        el.style.top = `${obj.y * 100}%`;
        el.style.width = `${obj.w * 100}%`;
        el.style.height = `${obj.h * 100}%`;

        const img = document.createElement('img');
        img.src = obj.srcUrl;
        img.alt = 'Gambar sisipan';
        img.draggable = false;
        img.className = 'pointer-events-none block h-full w-full select-none object-fill';
        el.appendChild(img);

        if (isSel) appendResizeHandles(el);
        domLayerEl.appendChild(el);
      } else if (obj.type === 'text') {
        const el = document.createElement('div');
        el.dataset.annId = obj.id;
        el.className = `absolute whitespace-pre select-none ${
          activeTool === 'select' ? 'cursor-move pointer-events-auto' : 'pointer-events-none'
        } ${isSel ? 'ring-2 ring-rose-500 rounded-xs bg-rose-500/5' : 'hover:ring-1 hover:ring-rose-400/50'}`;
        el.style.left = `${obj.x * 100}%`;
        el.style.top = `${obj.y * 100}%`;
        el.style.fontFamily = 'Helvetica, Arial, sans-serif';
        el.style.fontSize = `${(obj.fontSizePt || 16) * pxPerPt}px`;
        el.style.lineHeight = '1.25';
        el.style.fontWeight = obj.bold ? '700' : '400';
        el.style.color = obj.color || '#18181b';
        el.textContent = obj.text || ' ';

        domLayerEl.appendChild(el);
      }
    }
  }

  function appendResizeHandles(parentEl) {
    const handles = [
      { pos: 'nw', cls: '-top-1.5 -left-1.5 cursor-nwse-resize' },
      { pos: 'ne', cls: '-top-1.5 -right-1.5 cursor-nesw-resize' },
      { pos: 'sw', cls: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
      { pos: 'se', cls: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
    ];
    handles.forEach(({ pos, cls }) => {
      const h = document.createElement('div');
      h.dataset.resizeHandle = pos;
      h.className = `pointer-events-auto absolute h-3 w-3 rounded-full border-2 border-rose-600 bg-white shadow-sm ${cls}`;
      parentEl.appendChild(h);
    });
  }

  // =========================================================================
  // Interaksi Kanvas: Draw Freehand, Draw Rect, Place Text, Move & Resize
  // =========================================================================
  let interaction = null;

  pageSurfaceEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || viewport.isHandModeActive()) return;

    const pt = viewport.clientToNormalized(e.clientX, e.clientY);

    // 1. Tool Text: klik di kanvas untuk menaruh teks baru
    if (activeTool === 'text') {
      e.preventDefault();
      e.stopPropagation();
      pushUndoSnapshot();
      const newText = {
        id: nextAnnId('txt'),
        type: 'text',
        x: clamp(pt.x, 0, 0.92),
        y: clamp(pt.y, 0, 0.94),
        text: 'Teks baru',
        fontSizePt: toolDefaults.text.fontSizePt,
        color: toolDefaults.text.color,
        bold: toolDefaults.text.bold,
      };
      getPageAnnotations().push(newText);
      selectedId = newText.id;
      activeTool = 'select';
      syncToolButtonsUI();
      syncStageCursor();
      renderAnnotations();
      syncHeaderMeta();
      syncPropsBar();

      // Fokuskan input teks di bar properti agar user bisa langsung mengetik
      const textInput = propsBarEl.querySelector('[data-prop-text-content]');
      if (textInput) {
        textInput.focus();
        textInput.select();
      }
      return;
    }

    // 2. Tool Freehand: mulai menggambar coretan bebas
    if (activeTool === 'freehand') {
      e.preventDefault();
      e.stopPropagation();
      pushUndoSnapshot();
      const stroke = {
        id: nextAnnId('draw'),
        type: 'freehand',
        points: [{ x: clamp(pt.x, 0, 1), y: clamp(pt.y, 0, 1) }],
        color: toolDefaults.freehand.color,
        strokeWidthPt: toolDefaults.freehand.strokeWidthPt,
      };
      getPageAnnotations().push(stroke);
      interaction = {
        kind: 'freehand',
        pointerId: e.pointerId,
        obj: stroke,
      };
      try {
        pageSurfaceEl.setPointerCapture(e.pointerId);
      } catch {}
      renderAnnotations();
      syncHeaderMeta();
      return;
    }

    // 3. Tool Rect: mulai tarik kotak / white-out
    if (activeTool === 'rect') {
      e.preventDefault();
      e.stopPropagation();
      pushUndoSnapshot();
      const sx = clamp(pt.x, 0, 1);
      const sy = clamp(pt.y, 0, 1);
      const rectObj = {
        id: nextAnnId('rect'),
        type: 'rect',
        x: sx,
        y: sy,
        w: 0.005,
        h: 0.005,
        mode: toolDefaults.rect.mode,
        color: toolDefaults.rect.color,
        borderWidthPt: toolDefaults.rect.borderWidthPt,
      };
      getPageAnnotations().push(rectObj);
      interaction = {
        kind: 'draw-rect',
        pointerId: e.pointerId,
        obj: rectObj,
        startX: sx,
        startY: sy,
      };
      try {
        pageSurfaceEl.setPointerCapture(e.pointerId);
      } catch {}
      renderAnnotations();
      syncHeaderMeta();
      return;
    }

    // 4. Tool Select: cek resize handle atau objek anotasi
    if (activeTool === 'select') {
      const handleEl = e.target.closest('[data-resize-handle]');
      const annEl = e.target.closest('[data-ann-id]');

      if (handleEl && annEl) {
        e.preventDefault();
        e.stopPropagation();
        const obj = getPageAnnotations().find((a) => a.id === annEl.dataset.annId);
        if (!obj) return;
        pushUndoSnapshot();

        const initBounds =
          obj.type === 'freehand'
            ? getFreehandBounds(obj.points)
            : { x: obj.x, y: obj.y, w: obj.w, h: obj.h };

        interaction = {
          kind: 'resize',
          pointerId: e.pointerId,
          handle: handleEl.dataset.resizeHandle,
          obj,
          startPt: pt,
          initBounds,
          initPoints: obj.type === 'freehand' ? obj.points.map((p) => ({ ...p })) : null,
        };
        try {
          pageSurfaceEl.setPointerCapture(e.pointerId);
        } catch {}
        return;
      }

      if (annEl) {
        e.preventDefault();
        e.stopPropagation();
        const obj = getPageAnnotations().find((a) => a.id === annEl.dataset.annId);
        if (!obj) return;
        selectedId = obj.id;
        renderAnnotations();
        syncPropsBar();

        interaction = {
          kind: 'move',
          pointerId: e.pointerId,
          obj,
          startPt: pt,
          moved: false,
          initX: obj.x,
          initY: obj.y,
          initPoints: obj.type === 'freehand' ? obj.points.map((p) => ({ ...p })) : null,
        };
        try {
          pageSurfaceEl.setPointerCapture(e.pointerId);
        } catch {}
        return;
      }

      // Klik area kosong pada halaman -> deselect
      if (selectedId) {
        selectedId = null;
        renderAnnotations();
        syncPropsBar();
      }
    }
  });

  // Klik area kosong di luar halaman pada stage -> deselect
  stageEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || viewport.isHandModeActive()) return;
    if (e.target === stageEl && selectedId) {
      selectedId = null;
      renderAnnotations();
      syncPropsBar();
    }
  });

  // Double-click teks untuk langsung fokus edit
  domLayerEl.addEventListener('dblclick', (e) => {
    const annEl = e.target.closest('[data-ann-id]');
    if (!annEl) return;
    const obj = getPageAnnotations().find((a) => a.id === annEl.dataset.annId);
    if (obj && obj.type === 'text') {
      selectedId = obj.id;
      renderAnnotations();
      syncPropsBar();
      const input = propsBarEl.querySelector('[data-prop-text-content]');
      if (input) {
        input.focus();
        input.select();
      }
    }
  });

  pageSurfaceEl.addEventListener('pointermove', (e) => {
    if (!interaction || e.pointerId !== interaction.pointerId) return;
    e.preventDefault();
    const pt = viewport.clientToNormalized(e.clientX, e.clientY);

    if (interaction.kind === 'freehand') {
      const nx = clamp(pt.x, 0, 1);
      const ny = clamp(pt.y, 0, 1);
      const pts = interaction.obj.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(nx - last.x, ny - last.y) >= 0.002) {
        pts.push({ x: nx, y: ny });
        renderAnnotations();
      }
      return;
    }

    if (interaction.kind === 'draw-rect') {
      const nx = clamp(pt.x, 0, 1);
      const ny = clamp(pt.y, 0, 1);
      interaction.obj.x = Math.min(interaction.startX, nx);
      interaction.obj.y = Math.min(interaction.startY, ny);
      interaction.obj.w = Math.max(Math.abs(nx - interaction.startX), 0.008);
      interaction.obj.h = Math.max(Math.abs(ny - interaction.startY), 0.008);
      renderAnnotations();
      return;
    }

    if (interaction.kind === 'move') {
      const dx = pt.x - interaction.startPt.x;
      const dy = pt.y - interaction.startPt.y;
      if (!interaction.moved && Math.hypot(dx, dy) > 0.003) {
        pushUndoSnapshot();
        interaction.moved = true;
      }
      if (!interaction.moved) return;

      const obj = interaction.obj;
      if (obj.type === 'freehand') {
        obj.points = interaction.initPoints.map((p) => ({
          x: clamp(p.x + dx, 0, 1),
          y: clamp(p.y + dy, 0, 1),
        }));
      } else {
        const maxW = obj.w || 0.04;
        const maxH = obj.h || 0.03;
        obj.x = clamp(interaction.initX + dx, 0, Math.max(1 - maxW, 0));
        obj.y = clamp(interaction.initY + dy, 0, Math.max(1 - maxH, 0));
      }
      renderAnnotations();
      return;
    }

    if (interaction.kind === 'resize') {
      const dx = pt.x - interaction.startPt.x;
      const dy = pt.y - interaction.startPt.y;
      const { x: ix, y: iy, w: iw, h: ih } = interaction.initBounds;
      const handle = interaction.handle;

      let nx = ix;
      let ny = iy;
      let nw = iw;
      let nh = ih;

      if (handle.includes('e')) nw = Math.max(iw + dx, 0.025);
      if (handle.includes('s')) nh = Math.max(ih + dy, 0.02);
      if (handle.includes('w')) {
        nw = Math.max(iw - dx, 0.025);
        nx = ix + (iw - nw);
      }
      if (handle.includes('n')) {
        nh = Math.max(ih - dy, 0.02);
        ny = iy + (ih - nh);
      }

      const obj = interaction.obj;
      if (obj.type === 'image' && obj.aspectRatio) {
        // Jaga proporsi asli gambar agar tanda tangan tidak gepeng
        const pageAspect = docState.pageWidthPt / Math.max(docState.pageHeightPt, 1);
        const targetH = (nw * pageAspect) / obj.aspectRatio;
        if (handle.includes('n')) ny = iy + ih - targetH;
        nh = targetH;
      }

      nx = clamp(nx, 0, 0.98);
      ny = clamp(ny, 0, 0.98);
      nw = clamp(nw, 0.02, 1 - nx);
      nh = clamp(nh, 0.015, 1 - ny);

      if (obj.type === 'freehand') {
        const { rawMinX, rawMinY, rawW, rawH } = interaction.initBounds;
        obj.points = interaction.initPoints.map((p) => ({
          x: clamp(nx + ((p.x - rawMinX) / rawW) * nw, 0, 1),
          y: clamp(ny + ((p.y - rawMinY) / rawH) * nh, 0, 1),
        }));
      } else {
        obj.x = nx;
        obj.y = ny;
        obj.w = nw;
        obj.h = nh;
      }

      renderAnnotations();
    }
  });

  function finishInteraction(e) {
    if (!interaction) return;
    if (e && e.pointerId !== interaction.pointerId) return;

    const current = interaction;
    interaction = null;
    try {
      if (e) pageSurfaceEl.releasePointerCapture(e.pointerId);
    } catch {}

    if (current.kind === 'draw-rect') {
      // Kalau user cuma klik cepat tanpa drag, buat kotak ukuran default yang pas
      if (current.obj.w < 0.02 && current.obj.h < 0.02) {
        current.obj.w = 0.22;
        current.obj.h = 0.06;
        current.obj.x = clamp(current.obj.x, 0, 1 - current.obj.w);
        current.obj.y = clamp(current.obj.y, 0, 1 - current.obj.h);
      }
      selectedId = current.obj.id;
      activeTool = 'select';
      syncToolButtonsUI();
      syncStageCursor();
      renderAnnotations();
      syncPropsBar();
    }
  }

  pageSurfaceEl.addEventListener('pointerup', finishInteraction);
  pageSurfaceEl.addEventListener('pointercancel', finishInteraction);

  // =========================================================================
  // Keyboard Shortcuts (Undo, Redo, Delete, Tool Hotkeys)
  // =========================================================================
  window.addEventListener('keydown', (e) => {
    if (!isModuleVisible || !docState.pdfDoc) return;
    if (isTypingTarget(e.target)) return;

    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      performRedo();
      return;
    }

    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
      e.preventDefault();
      deleteSelectedAnnotation();
      return;
    }

    if (mod || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'v') setActiveTool('select');
    else if (key === 'h') setActiveTool('hand');
    else if (key === 't') setActiveTool('text');
    else if (key === 'i') setActiveTool('image');
    else if (key === 'p') setActiveTool('freehand');
    else if (key === 'r') setActiveTool('rect');
  });

  // =========================================================================
  // Insert Image / Signature Handler
  // =========================================================================
  async function handleInsertImageOverlay(file) {
    if (!docState.pdfDoc) return;
    try {
      const asset = await loadImageAsset(file);
      allocatedObjectUrls.add(asset.previewUrl);

      const pageAspect = docState.pageWidthPt / Math.max(docState.pageHeightPt, 1);
      const normW = 0.28;
      const normH = clamp((normW * pageAspect) / asset.aspectRatio, 0.04, 0.5);

      pushUndoSnapshot();
      const newImg = {
        id: nextAnnId('img'),
        type: 'image',
        assetId: asset.assetId,
        x: clamp((1 - normW) / 2, 0.05, 0.7),
        y: clamp((1 - normH) / 2, 0.05, 0.75),
        w: normW,
        h: normH,
        srcUrl: asset.previewUrl,
        bytes: asset.bytes,
        mime: asset.mime,
        aspectRatio: asset.aspectRatio,
      };
      getPageAnnotations().push(newImg);
      selectedId = newImg.id;
      activeTool = 'select';
      syncToolButtonsUI();
      syncStageCursor();
      renderAnnotations();
      syncHeaderMeta();
      syncPropsBar();
      showToast('Gambar ditambahkan. Geser atau tarik sudutnya untuk mengatur posisi.', 'success', 3000);
    } catch (err) {
      console.error('Insert image error:', err);
      showToast(err?.message || 'Gagal menyisipkan gambar.', 'error');
    }
  }

  // =========================================================================
  // Document Lifecycle (Load, Render Page, Reset, Export)
  // =========================================================================
  async function releaseResources() {
    if (docState.previewUrl) {
      URL.revokeObjectURL(docState.previewUrl);
      docState.previewUrl = null;
    }
    allocatedObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    allocatedObjectUrls.clear();

    if (docState.pdfDoc) {
      await destroyPdfDocument(docState.pdfDoc);
      docState.pdfDoc = null;
    }
    docState.file = null;
    docState.bytes = null;
    docState.pageCount = 0;
    docState.currentPage = 1;
    annotationsByPage = {};
    historyByPage = {};
    selectedId = null;
  }

  async function renderCurrentPage(shouldFit = false) {
    if (!docState.pdfDoc) return;
    const pageNum = docState.currentPage;
    // Render resolusi tajam (1050px) supaya tetap crisp saat zoom in
    const { thumbUrl, width, height } = await renderPageThumbnail(docState.pdfDoc, pageNum, 1050);

    if (docState.previewUrl) {
      URL.revokeObjectURL(docState.previewUrl);
    }
    docState.previewUrl = thumbUrl;
    docState.pageWidthPt = width || 595.28;
    docState.pageHeightPt = height || 841.89;

    const surfaceHeight = Math.round(
      BASE_PAGE_WIDTH_PX * (docState.pageHeightPt / Math.max(docState.pageWidthPt, 1))
    );
    pageSurfaceEl.style.width = `${BASE_PAGE_WIDTH_PX}px`;
    pageSurfaceEl.style.height = `${surfaceHeight}px`;
    bgImgEl.src = thumbUrl;

    renderAnnotations();
    syncHeaderMeta();
    syncPropsBar();

    if (shouldFit) {
      requestAnimationFrame(() => viewport.fitToScreen());
    }
  }

  async function goToPage(pageNum) {
    if (isBusy || !docState.pdfDoc) return;
    const clamped = clamp(pageNum, 1, docState.pageCount);
    if (clamped === docState.currentPage) return;

    isBusy = true;
    selectedId = null;
    docState.currentPage = clamped;
    try {
      await renderCurrentPage(true);
    } catch (err) {
      console.error('Gagal pindah halaman:', err);
      showToast('Gagal memuat halaman tersebut.', 'error');
    } finally {
      isBusy = false;
    }
  }

  function populatePageSelect() {
    pageSelectEl.innerHTML = '';
    for (let i = 1; i <= docState.pageCount; i += 1) {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `Hal. ${i} / ${docState.pageCount}`;
      pageSelectEl.appendChild(opt);
    }
  }

  function syncWorkspaceVisibility() {
    const hasPdf = Boolean(docState.pdfDoc);
    dropzoneEl.classList.toggle('hidden', hasPdf);
    editorFrame.classList.toggle('hidden', !hasPdf);
    editorFrame.classList.toggle('flex', hasPdf);

    const showBar = hasPdf && isModuleVisible;
    floatingBar.classList.toggle('hidden', !showBar);
    floatingBar.classList.toggle('flex', showBar);
  }

  async function handleIncomingPdf(file) {
    if (isBusy) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      showToast('File harus berformat PDF.', 'error');
      return;
    }

    isBusy = true;
    showProgress('Membuka PDF di Editor...', file.name, 20);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await inspectPdfBytes(bytes);
      const pdfDoc = await loadPdfForRender(bytes);

      await releaseResources();

      docState.file = file;
      docState.bytes = bytes;
      docState.pdfDoc = pdfDoc;
      docState.pageCount = pdfDoc.numPages;
      docState.currentPage = 1;

      filenameEl.textContent = file.name;
      populatePageSelect();

      updateProgress(65, 'Merender halaman pertama dengan kualitas tinggi...');
      syncWorkspaceVisibility();
      await renderCurrentPage(true);
      updateProgress(100, 'Siap diedit!');
      showToast(`PDF dimuat (${pdfDoc.numPages} halaman). Pilih alat di kiri untuk mulai mengedit.`, 'success', 3400);
    } catch (err) {
      console.error('Load PDF in Editor error:', err);
      const msg = /encrypted|password/i.test(String(err?.message || err))
        ? 'PDF terproteksi password dan tidak dapat diedit.'
        : 'File PDF rusak atau tidak valid.';
      showToast(msg, 'error', 5000);
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  async function handleResetAll() {
    if (isBusy) return;
    if (viewport.isFullscreen()) viewport.setFullscreen(false);
    await releaseResources();
    bgImgEl.removeAttribute('src');
    svgLayerEl.innerHTML = '';
    domLayerEl.innerHTML = '';
    syncWorkspaceVisibility();
    showToast('Workspace Edit PDF dibersihkan.', 'info', 2200);
  }

  async function handleExport() {
    if (isBusy || !docState.bytes) return;

    const { totalAnnotations, editedPages } = getEditedStats();
    if (totalAnnotations === 0) {
      showToast('Belum ada editan yang ditambahkan di halaman mana pun.', 'info', 3000);
      return;
    }

    isBusy = true;
    showProgress(
      'Mengekspor PDF Hasil Edit...',
      `Menerapkan ${totalAnnotations} objek di ${editedPages} halaman...`,
      10
    );

    try {
      const outBytes = await exportEditedPdf(
        docState.bytes,
        annotationsByPage,
        ({ current, total, percent }) => {
          updateProgress(percent, `Menulis editan halaman ${current} dari ${total}...`);
        }
      );

      const filename = buildExportFilename('pede-ef-edit', 'pdf');
      triggerDownload(outBytes, filename, 'application/pdf');
      showToast(
        `PDF hasil edit siap diunduh (${totalAnnotations} objek di ${editedPages} halaman).`,
        'success',
        4400
      );
    } catch (err) {
      console.error('Export edited PDF error:', err);
      showToast(
        `Gagal mengekspor PDF: ${err?.message || 'Terjadi kesalahan.'}`,
        'error',
        5000
      );
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  async function handleSendToModule(targetModule) {
    if (isBusy || !docState.bytes || !onSendToModule) return;

    const { totalAnnotations } = getEditedStats();
    isBusy = true;
    showProgress('Menyiapkan PDF untuk dikirim...', 'Menyimpan hasil editan...', 10);

    try {
      const outBytes =
        totalAnnotations > 0
          ? await exportEditedPdf(docState.bytes, annotationsByPage, ({ current, total, percent }) => {
              updateProgress(percent, `Menulis editan halaman ${current} dari ${total}...`);
            })
          : docState.bytes;

      const filename = buildExportFilename('pede-ef-edit', 'pdf');
      const file = new File([outBytes], filename, { type: 'application/pdf' });

      if (viewport.isFullscreen()) viewport.setFullscreen(false);
      hideProgress();
      isBusy = false;
      onSendToModule(targetModule, file);
    } catch (err) {
      console.error('Edit PDF send error:', err);
      hideProgress();
      isBusy = false;
      showToast(`Gagal mengirim PDF: ${err?.message || 'Terjadi kesalahan.'}`, 'error', 4500);
    }
  }

  // Init UI
  syncToolButtonsUI();
  syncStageCursor();
  syncPropsBar();
  syncWorkspaceVisibility();

  return {
    onVisibilityChange(active) {
      isModuleVisible = active;
      if (!active) {
        sendMenu?.close();
        if (viewport.isFullscreen()) {
          viewport.setFullscreen(false);
        }
      }
      syncWorkspaceVisibility();
      if (active && docState.pdfDoc) {
        requestAnimationFrame(() => viewport.fitToScreen());
      }
    },
    loadExternalFile: (file) => handleIncomingPdf(file),
  };
}
