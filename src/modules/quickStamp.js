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
import { applyQuickStamp } from '../engines/pdfStamp.js';

const COLOR_SWATCHES = [
  { hex: '#e11d48', label: 'Merah' },
  { hex: '#64748b', label: 'Abu-abu' },
  { hex: '#18181b', label: 'Hitam' },
  { hex: '#2563eb', label: 'Biru' },
  { hex: '#059669', label: 'Hijau' },
];

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function setTogglePill(btn, active) {
  btn.setAttribute('aria-pressed', String(active));
  if (active) {
    btn.className =
      'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300 transition-all cursor-pointer';
  } else {
    btn.className =
      'flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 transition-all cursor-pointer';
  }
}

/**
 * Menginisialisasi modul Quick Stamp (Watermark Teks & Nomor Halaman) dengan live preview.
 *
 * @param {HTMLElement} container
 */
export function mountQuickStamp(container, { onSendToModule } = {}) {
  let isModuleVisible = false;
  let isBusy = false;

  const docState = {
    file: null,
    bytes: null,
    pdfDoc: null,
    pageCount: 0,
    previewPage: 1,
    previewUrl: null,
    pageWidthPt: 595.28,
    pageHeightPt: 841.89,
  };

  const settings = {
    watermark: {
      enabled: true,
      text: 'RAHASIA',
      opacity: 0.25,
      fontSize: 52,
      angle: -45,
      color: '#e11d48',
    },
    pageNumbers: {
      enabled: true,
      position: 'center', // 'left' | 'center' | 'right'
      format: 'n_of_total', // 'n' | 'n_of_total'
      fontSize: 11,
    },
  };

  // Hidden file input untuk tombol Ganti PDF
  const replaceInput = document.createElement('input');
  replaceInput.type = 'file';
  replaceInput.accept = 'application/pdf,.pdf';
  replaceInput.className = 'hidden';
  replaceInput.addEventListener('change', () => {
    const file = replaceInput.files?.[0];
    replaceInput.value = '';
    if (file) handleIncomingPdf(file);
  });

  // 1. Empty State Dropzone
  const dropzoneEl = createDropzone({
    title: 'Tarik & lepas file PDF untuk diberi stempel',
    subtitle:
      'Tambahkan Watermark teks transparan dan Nomor Halaman otomatis ke seluruh halaman PDF lengkap dengan pratinjau langsung sebelum export.',
    buttonLabel: 'Pilih File PDF',
    hint: 'Atur teks, opasitas, sudut rotasi, warna, serta posisi & format nomor halaman',
    accept: 'application/pdf,.pdf',
    multiple: false,
    onFiles: (files) => {
      if (files[0]) handleIncomingPdf(files[0]);
    },
  });

  // 2. Main Workspace (Preview Left + Settings Right)
  const workspaceEl = document.createElement('div');
  workspaceEl.className = 'hidden flex-1 flex-col lg:flex-row items-start gap-6 pb-28';

  // Left: Live Preview Panel (juga berfungsi sebagai fullscreenHost)
  const previewCol = document.createElement('div');
  previewCol.className =
    'w-full flex-1 flex flex-col rounded-2xl border border-zinc-200/90 bg-white/80 overflow-hidden dark:border-zinc-800 dark:bg-zinc-900/60';
  previewCol.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 px-4 py-3 dark:border-zinc-800">
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <i data-lucide="stamp" class="h-4 w-4"></i>
        </div>
        <div class="min-w-0">
          <p data-stamp-filename class="text-sm font-semibold truncate">dokumen.pdf</p>
          <p data-stamp-meta class="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">Pratinjau langsung</p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <div class="flex items-center gap-1">
          <button
            type="button"
            data-stamp-prev
            aria-label="Halaman sebelumnya"
            class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="chevron-left" class="h-4 w-4"></i>
          </button>
          <span data-stamp-pager class="min-w-[76px] text-center text-xs font-medium tabular-nums text-zinc-600 dark:text-zinc-300">
            Hal. 1 / 1
          </span>
          <button
            type="button"
            data-stamp-next
            aria-label="Halaman berikutnya"
            class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-35 disabled:pointer-events-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <i data-lucide="chevron-right" class="h-4 w-4"></i>
          </button>
        </div>

        <div class="hidden sm:block h-5 w-px bg-zinc-200 dark:bg-zinc-800 mx-0.5"></div>

        <!-- Zoom & Fullscreen Controls -->
        <div class="flex items-center gap-1">
          <button type="button" data-qs-zoom-out title="Perkecil" aria-label="Perkecil" class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer">
            <i data-lucide="minus" class="h-3.5 w-3.5"></i>
          </button>
          <button type="button" data-qs-zoom-100 title="Setel ke 100%" class="h-8 min-w-[46px] rounded-lg border border-zinc-200 bg-zinc-50 px-1.5 text-[11px] font-semibold tabular-nums text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 cursor-pointer">100%</button>
          <button type="button" data-qs-zoom-in title="Perbesar" aria-label="Perbesar" class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer">
            <i data-lucide="plus" class="h-3.5 w-3.5"></i>
          </button>
          <button type="button" data-qs-fit title="Pas ke layar" aria-label="Pas ke layar" class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer">
            <i data-lucide="scan" class="h-3.5 w-3.5"></i>
          </button>
          <button type="button" data-qs-fullscreen title="Layar penuh (ESC untuk keluar)" aria-label="Layar penuh" class="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-900 text-white hover:bg-zinc-800 dark:border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white cursor-pointer">
            <i data-lucide="maximize-2" data-qs-fs-enter class="h-3.5 w-3.5"></i>
            <i data-lucide="minimize-2" data-qs-fs-exit class="h-3.5 w-3.5 hidden"></i>
          </button>
        </div>
      </div>
    </div>

    <div data-qs-stage class="thumb-stage relative min-h-[420px] sm:min-h-[540px] flex-1 overflow-hidden select-none touch-none">
      <div data-qs-world class="absolute top-0 left-0">
        <div data-preview-frame class="relative leading-none shadow-2xl ring-1 ring-black/10 dark:ring-white/10 rounded-sm overflow-hidden bg-white" style="width: 520px; height: 735px;">
          <img
            data-stamp-img
            src=""
            alt="Pratinjau halaman PDF"
            draggable="false"
            class="pointer-events-none block h-full w-full select-none"
          />
          <!-- Live Overlay Layer -->
          <div class="pointer-events-none absolute inset-0 overflow-hidden select-none">
            <div
              data-overlay-wm
              class="absolute left-1/2 top-1/2 whitespace-nowrap font-bold tracking-normal leading-none"
              style="font-family: Helvetica, Arial, sans-serif;"
            ></div>
            <div
              data-overlay-pn
              class="absolute whitespace-nowrap font-normal leading-none tabular-nums"
              style="font-family: Helvetica, Arial, sans-serif; color: rgb(66, 66, 76);"
            ></div>
          </div>
        </div>
      </div>
    </div>
  `;
  refreshIcons(previewCol);

  const filenameEl = previewCol.querySelector('[data-stamp-filename]');
  const metaEl = previewCol.querySelector('[data-stamp-meta]');
  const prevBtn = previewCol.querySelector('[data-stamp-prev]');
  const nextBtn = previewCol.querySelector('[data-stamp-next]');
  const pagerEl = previewCol.querySelector('[data-stamp-pager]');
  const qsStageEl = previewCol.querySelector('[data-qs-stage]');
  const qsWorldEl = previewCol.querySelector('[data-qs-world]');
  const previewFrame = previewCol.querySelector('[data-preview-frame]');
  const previewImg = previewCol.querySelector('[data-stamp-img]');
  const overlayWmEl = previewCol.querySelector('[data-overlay-wm]');
  const overlayPnEl = previewCol.querySelector('[data-overlay-pn]');
  const qsZoomOutBtn = previewCol.querySelector('[data-qs-zoom-out]');
  const qsZoom100Btn = previewCol.querySelector('[data-qs-zoom-100]');
  const qsZoomInBtn = previewCol.querySelector('[data-qs-zoom-in]');
  const qsFitBtn = previewCol.querySelector('[data-qs-fit]');
  const qsFsBtn = previewCol.querySelector('[data-qs-fullscreen]');
  const qsFsEnter = previewCol.querySelector('[data-qs-fs-enter]');
  const qsFsExit = previewCol.querySelector('[data-qs-fs-exit]');

  const qsViewport = createCanvasViewport({
    stageEl: qsStageEl,
    worldEl: qsWorldEl,
    contentEl: previewFrame,
    fullscreenHost: previewCol,
    isActive: () => isModuleVisible && Boolean(docState.pdfDoc),
    isHandToolSelected: () => true, // Preview Quick Stamp selalu bisa langsung digeser (Hand Tool aktif)
    onZoomChange: (s) => {
      qsZoom100Btn.textContent = `${Math.round(s * 100)}%`;
    },
    onFullscreenChange: (isFs) => {
      qsFsEnter.classList.toggle('hidden', isFs);
      qsFsExit.classList.toggle('hidden', !isFs);
    },
  });
  qsViewport.syncCursor();

  qsZoomOutBtn.addEventListener('click', () => qsViewport.zoomOut());
  qsZoomInBtn.addEventListener('click', () => qsViewport.zoomIn());
  qsZoom100Btn.addEventListener('click', () => qsViewport.zoomTo(1));
  qsFitBtn.addEventListener('click', () => qsViewport.fitToScreen());
  qsFsBtn.addEventListener('click', () => qsViewport.toggleFullscreen());

  prevBtn.addEventListener('click', () => changePreviewPage(-1));
  nextBtn.addEventListener('click', () => changePreviewPage(1));
  previewImg.addEventListener('load', () => syncLiveOverlay());

  // Right: Settings Column
  const settingsCol = document.createElement('aside');
  settingsCol.className = 'w-full lg:w-[360px] shrink-0 space-y-4 lg:sticky lg:top-24';

  const swatchButtonsHtml = COLOR_SWATCHES.map(
    (sw) => `
      <button
        type="button"
        data-wm-swatch="${sw.hex}"
        title="${sw.label}"
        aria-label="Warna ${sw.label}"
        class="h-6 w-6 rounded-full border-2 border-transparent ring-1 ring-black/15 dark:ring-white/20 transition-transform hover:scale-110 cursor-pointer"
        style="background-color: ${sw.hex}"
      ></button>
    `
  ).join('');

  settingsCol.innerHTML = `
    <!-- Card 1: Watermark Teks -->
    <div class="rounded-2xl border border-zinc-200/90 bg-white/85 p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <div class="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500">
            <i data-lucide="type" class="h-4 w-4"></i>
          </div>
          <div>
            <h3 class="text-sm font-semibold">Watermark Teks</h3>
            <p class="text-[11px] text-zinc-500 dark:text-zinc-400">Cap teks di tengah halaman</p>
          </div>
        </div>
        <label class="inline-flex items-center cursor-pointer">
          <input type="checkbox" data-wm-enabled checked class="peer sr-only" />
          <div class="relative h-6 w-11 rounded-full bg-zinc-300 peer-checked:bg-rose-600 dark:bg-zinc-700 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow-xs after:transition-all peer-checked:after:translate-x-5"></div>
        </label>
      </div>

      <div data-wm-fields class="mt-4 space-y-4 border-t border-zinc-200/70 pt-4 dark:border-zinc-800/80">
        <!-- Text -->
        <div>
          <label for="wm-text-input" class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
            Teks Watermark
          </label>
          <input
            id="wm-text-input"
            type="text"
            data-wm-text
            value="RAHASIA"
            maxlength="80"
            placeholder="Contoh: RAHASIA, DRAFT, SALINAN"
            class="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-rose-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 dark:border-zinc-700/90 dark:bg-zinc-950/70 dark:text-zinc-100 dark:focus:bg-zinc-950"
          />
        </div>

        <!-- Opasitas -->
        <div>
          <div class="flex items-center justify-between text-xs mb-1.5">
            <label for="wm-opacity-input" class="font-medium text-zinc-600 dark:text-zinc-300">Opasitas</label>
            <span data-wm-opacity-val class="font-semibold tabular-nums text-rose-600 dark:text-rose-400">25%</span>
          </div>
          <input
            id="wm-opacity-input"
            type="range"
            data-wm-opacity
            min="5"
            max="100"
            step="1"
            value="25"
            class="w-full accent-rose-600 cursor-pointer"
          />
        </div>

        <!-- Ukuran Font -->
        <div>
          <div class="flex items-center justify-between text-xs mb-1.5">
            <label for="wm-size-input" class="font-medium text-zinc-600 dark:text-zinc-300">Ukuran Font</label>
            <span data-wm-size-val class="font-semibold tabular-nums text-rose-600 dark:text-rose-400">52 pt</span>
          </div>
          <input
            id="wm-size-input"
            type="range"
            data-wm-size
            min="16"
            max="120"
            step="1"
            value="52"
            class="w-full accent-rose-600 cursor-pointer"
          />
        </div>

        <!-- Sudut Rotasi -->
        <div>
          <div class="flex items-center justify-between text-xs mb-1.5">
            <label for="wm-angle-input" class="font-medium text-zinc-600 dark:text-zinc-300">Sudut Rotasi</label>
            <span data-wm-angle-val class="font-semibold tabular-nums text-rose-600 dark:text-rose-400">-45°</span>
          </div>
          <input
            id="wm-angle-input"
            type="range"
            data-wm-angle
            min="-90"
            max="90"
            step="1"
            value="-45"
            class="w-full accent-rose-600 cursor-pointer"
          />
          <div class="mt-2 flex gap-1.5">
            <button type="button" data-angle-preset="-45" class="flex-1 rounded-lg border border-zinc-200 bg-zinc-50 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer">-45°</button>
            <button type="button" data-angle-preset="0" class="flex-1 rounded-lg border border-zinc-200 bg-zinc-50 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer">0° (Lurus)</button>
            <button type="button" data-angle-preset="45" class="flex-1 rounded-lg border border-zinc-200 bg-zinc-50 py-1 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950/60 dark:text-zinc-400 dark:hover:bg-zinc-800 cursor-pointer">+45°</button>
          </div>
        </div>

        <!-- Warna -->
        <div>
          <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">Warna Teks</label>
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-2">
              ${swatchButtonsHtml}
            </div>
            <label class="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-mono text-zinc-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300 cursor-pointer">
              <input type="color" data-wm-color value="#e11d48" class="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0" />
              <span data-wm-color-hex>#e11d48</span>
            </label>
          </div>
        </div>
      </div>
    </div>

    <!-- Card 2: Nomor Halaman -->
    <div class="rounded-2xl border border-zinc-200/90 bg-white/85 p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <div class="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500">
            <i data-lucide="hash" class="h-4 w-4"></i>
          </div>
          <div>
            <h3 class="text-sm font-semibold">Nomor Halaman</h3>
            <p class="text-[11px] text-zinc-500 dark:text-zinc-400">Penomoran otomatis di bagian bawah</p>
          </div>
        </div>
        <label class="inline-flex items-center cursor-pointer">
          <input type="checkbox" data-pn-enabled checked class="peer sr-only" />
          <div class="relative h-6 w-11 rounded-full bg-zinc-300 peer-checked:bg-rose-600 dark:bg-zinc-700 transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow-xs after:transition-all peer-checked:after:translate-x-5"></div>
        </label>
      </div>

      <div data-pn-fields class="mt-4 space-y-4 border-t border-zinc-200/70 pt-4 dark:border-zinc-800/80">
        <!-- Posisi -->
        <div>
          <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">Posisi Bawah</label>
          <div class="flex gap-2">
            <button type="button" data-pn-pos="left">
              <i data-lucide="align-left" class="h-3.5 w-3.5"></i>
              <span>Kiri</span>
            </button>
            <button type="button" data-pn-pos="center">
              <i data-lucide="align-center" class="h-3.5 w-3.5"></i>
              <span>Tengah</span>
            </button>
            <button type="button" data-pn-pos="right">
              <i data-lucide="align-right" class="h-3.5 w-3.5"></i>
              <span>Kanan</span>
            </button>
          </div>
        </div>

        <!-- Format -->
        <div>
          <label class="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-2">Format Nomor</label>
          <div class="flex gap-2">
            <button type="button" data-pn-fmt="n">Angka saja (1)</button>
            <button type="button" data-pn-fmt="n_of_total">Total halaman (1 / N)</button>
          </div>
        </div>
      </div>
    </div>
  `;
  refreshIcons(settingsCol);

  // Bind settings elements
  const wmEnabledInput = settingsCol.querySelector('[data-wm-enabled]');
  const wmFieldsEl = settingsCol.querySelector('[data-wm-fields]');
  const wmTextInput = settingsCol.querySelector('[data-wm-text]');
  const wmOpacityInput = settingsCol.querySelector('[data-wm-opacity]');
  const wmOpacityVal = settingsCol.querySelector('[data-wm-opacity-val]');
  const wmSizeInput = settingsCol.querySelector('[data-wm-size]');
  const wmSizeVal = settingsCol.querySelector('[data-wm-size-val]');
  const wmAngleInput = settingsCol.querySelector('[data-wm-angle]');
  const wmAngleVal = settingsCol.querySelector('[data-wm-angle-val]');
  const anglePresetBtns = settingsCol.querySelectorAll('[data-angle-preset]');
  const wmColorInput = settingsCol.querySelector('[data-wm-color]');
  const wmColorHex = settingsCol.querySelector('[data-wm-color-hex]');
  const wmSwatchBtns = settingsCol.querySelectorAll('[data-wm-swatch]');

  const pnEnabledInput = settingsCol.querySelector('[data-pn-enabled]');
  const pnFieldsEl = settingsCol.querySelector('[data-pn-fields]');
  const pnPosBtns = settingsCol.querySelectorAll('[data-pn-pos]');
  const pnFmtBtns = settingsCol.querySelectorAll('[data-pn-fmt]');

  wmEnabledInput.addEventListener('change', () => {
    settings.watermark.enabled = wmEnabledInput.checked;
    syncSettingsUI();
    syncLiveOverlay();
  });

  wmTextInput.addEventListener('input', () => {
    settings.watermark.text = wmTextInput.value;
    syncLiveOverlay();
  });

  wmOpacityInput.addEventListener('input', () => {
    const pct = Number(wmOpacityInput.value);
    settings.watermark.opacity = pct / 100;
    wmOpacityVal.textContent = `${pct}%`;
    syncLiveOverlay();
  });

  wmSizeInput.addEventListener('input', () => {
    const sz = Number(wmSizeInput.value);
    settings.watermark.fontSize = sz;
    wmSizeVal.textContent = `${sz} pt`;
    syncLiveOverlay();
  });

  wmAngleInput.addEventListener('input', () => {
    const deg = Number(wmAngleInput.value);
    settings.watermark.angle = deg;
    wmAngleVal.textContent = `${deg}°`;
    syncLiveOverlay();
  });

  anglePresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const deg = Number(btn.dataset.anglePreset);
      settings.watermark.angle = deg;
      wmAngleInput.value = String(deg);
      wmAngleVal.textContent = `${deg}°`;
      syncLiveOverlay();
    });
  });

  wmColorInput.addEventListener('input', () => {
    settings.watermark.color = wmColorInput.value;
    wmColorHex.textContent = wmColorInput.value.toLowerCase();
    syncColorSwatchRing();
    syncLiveOverlay();
  });

  wmSwatchBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const hex = btn.dataset.wmSwatch;
      settings.watermark.color = hex;
      wmColorInput.value = hex;
      wmColorHex.textContent = hex.toLowerCase();
      syncColorSwatchRing();
      syncLiveOverlay();
    });
  });

  pnEnabledInput.addEventListener('change', () => {
    settings.pageNumbers.enabled = pnEnabledInput.checked;
    syncSettingsUI();
    syncLiveOverlay();
  });

  pnPosBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.pageNumbers.position = btn.dataset.pnPos;
      syncSettingsUI();
      syncLiveOverlay();
    });
  });

  pnFmtBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.pageNumbers.format = btn.dataset.pnFmt;
      syncSettingsUI();
      syncLiveOverlay();
    });
  });

  workspaceEl.append(previewCol, settingsCol);

  // 3. Floating Action Bar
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
          data-stamp-replace
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs sm:text-sm font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
        >
          <i data-lucide="file-plus-2" class="h-4 w-4"></i>
          <span>Ganti PDF</span>
        </button>

        <button
          type="button"
          data-stamp-reset
          title="Bersihkan workspace"
          class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:text-sm font-medium text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-ccw" class="h-4 w-4"></i>
          <span class="hidden sm:inline">Reset</span>
        </button>
      </div>

      <div data-stamp-bar-right class="flex flex-wrap items-center gap-2 ml-auto">
        <button
          type="button"
          data-stamp-export
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 active:scale-[0.99] transition-all cursor-pointer"
        >
          <i data-lucide="download" class="h-4 w-4"></i>
          <span>Terapkan &amp; Download PDF</span>
        </button>
      </div>
    </div>
  `;
  refreshIcons(floatingBar);

  const stampBarRight = floatingBar.querySelector('[data-stamp-bar-right]');
  const stampExportBtn = floatingBar.querySelector('[data-stamp-export]');
  let sendMenu = null;
  if (onSendToModule) {
    sendMenu = createSendMenu({
      excludeModule: 'stamp',
      getHeaderNote: () => 'Menerapkan stempel lalu kirim ke:',
      onSelectTarget: handleSendToModule,
    });
    stampBarRight.insertBefore(sendMenu.element, stampExportBtn);
  }

  floatingBar.querySelector('[data-stamp-replace]').addEventListener('click', () => {
    replaceInput.click();
  });
  floatingBar.querySelector('[data-stamp-reset]').addEventListener('click', handleReset);
  stampExportBtn.addEventListener('click', handleExport);

  container.append(replaceInput, dropzoneEl, workspaceEl, floatingBar);

  // =========================================================================
  // UI Sync & Live Overlay Logic
  // =========================================================================

  function syncColorSwatchRing() {
    const activeHex = settings.watermark.color.toLowerCase();
    wmSwatchBtns.forEach((btn) => {
      const match = btn.dataset.wmSwatch.toLowerCase() === activeHex;
      btn.classList.toggle('border-zinc-900', match);
      btn.classList.toggle('dark:border-white', match);
      btn.classList.toggle('scale-110', match);
      btn.classList.toggle('border-transparent', !match);
    });
  }

  function syncSettingsUI() {
    wmFieldsEl.classList.toggle('opacity-45', !settings.watermark.enabled);
    wmFieldsEl.classList.toggle('pointer-events-none', !settings.watermark.enabled);

    pnFieldsEl.classList.toggle('opacity-45', !settings.pageNumbers.enabled);
    pnFieldsEl.classList.toggle('pointer-events-none', !settings.pageNumbers.enabled);

    pnPosBtns.forEach((btn) =>
      setTogglePill(btn, btn.dataset.pnPos === settings.pageNumbers.position)
    );
    pnFmtBtns.forEach((btn) =>
      setTogglePill(btn, btn.dataset.pnFmt === settings.pageNumbers.format)
    );
    syncColorSwatchRing();
  }

  function syncLiveOverlay() {
    const frameWidth = previewFrame.offsetWidth || 520;
    if (!frameWidth || !docState.pageWidthPt) return;

    // Rasio pixel tampilan terhadap PDF points agar ukuran font & margin akurat 1:1
    const pxPerPt = frameWidth / docState.pageWidthPt;

    // 1. Watermark overlay
    const wmText = settings.watermark.text.trim();
    if (settings.watermark.enabled && wmText.length > 0) {
      overlayWmEl.classList.remove('hidden');
      overlayWmEl.textContent = wmText;
      overlayWmEl.style.fontSize = `${Math.max(8, settings.watermark.fontSize * pxPerPt)}px`;
      overlayWmEl.style.color = settings.watermark.color;
      overlayWmEl.style.opacity = String(settings.watermark.opacity);
      overlayWmEl.style.transform = `translate(-50%, -50%) rotate(${settings.watermark.angle}deg)`;
    } else {
      overlayWmEl.classList.add('hidden');
    }

    // 2. Page number overlay
    if (settings.pageNumbers.enabled && docState.pageCount > 0) {
      overlayPnEl.classList.remove('hidden');
      const label =
        settings.pageNumbers.format === 'n_of_total'
          ? `${docState.previewPage} / ${docState.pageCount}`
          : `${docState.previewPage}`;
      overlayPnEl.textContent = label;
      overlayPnEl.style.fontSize = `${Math.max(7, settings.pageNumbers.fontSize * pxPerPt)}px`;
      overlayPnEl.style.bottom = `${22 * pxPerPt}px`;

      const marginXPx = 32 * pxPerPt;
      overlayPnEl.style.left = '';
      overlayPnEl.style.right = '';
      overlayPnEl.style.transform = '';

      if (settings.pageNumbers.position === 'left') {
        overlayPnEl.style.left = `${marginXPx}px`;
      } else if (settings.pageNumbers.position === 'right') {
        overlayPnEl.style.right = `${marginXPx}px`;
      } else {
        overlayPnEl.style.left = '50%';
        overlayPnEl.style.transform = 'translateX(-50%)';
      }
    } else {
      overlayPnEl.classList.add('hidden');
    }
  }

  function syncWorkspaceVisibility() {
    const hasPdf = Boolean(docState.pdfDoc);
    dropzoneEl.classList.toggle('hidden', hasPdf);
    workspaceEl.classList.toggle('hidden', !hasPdf);
    workspaceEl.classList.toggle('flex', hasPdf);
    const showBar = hasPdf && isModuleVisible;
    floatingBar.classList.toggle('hidden', !showBar);
    floatingBar.classList.toggle('flex', showBar);
  }

  // =========================================================================
  // Document Handlers
  // =========================================================================

  async function releaseResources() {
    if (docState.previewUrl) {
      URL.revokeObjectURL(docState.previewUrl);
      docState.previewUrl = null;
    }
    if (docState.pdfDoc) {
      await destroyPdfDocument(docState.pdfDoc);
      docState.pdfDoc = null;
    }
    docState.file = null;
    docState.bytes = null;
    docState.pageCount = 0;
    docState.previewPage = 1;
  }

  async function renderPreviewPage(pageNum, shouldFit = false) {
    if (!docState.pdfDoc) return;
    const { thumbUrl, width, height } = await renderPageThumbnail(docState.pdfDoc, pageNum, 900);

    if (docState.previewUrl) {
      URL.revokeObjectURL(docState.previewUrl);
    }
    docState.previewUrl = thumbUrl;
    docState.previewPage = pageNum;
    docState.pageWidthPt = width || 595.28;
    docState.pageHeightPt = height || 841.89;

    const frameW = 520;
    const frameH = Math.round(frameW * (docState.pageHeightPt / Math.max(docState.pageWidthPt, 1)));
    previewFrame.style.width = `${frameW}px`;
    previewFrame.style.height = `${frameH}px`;

    previewImg.src = thumbUrl;
    pagerEl.textContent = `Hal. ${pageNum} / ${docState.pageCount}`;
    prevBtn.disabled = pageNum <= 1;
    nextBtn.disabled = pageNum >= docState.pageCount;

    requestAnimationFrame(() => {
      syncLiveOverlay();
      if (shouldFit) qsViewport.fitToScreen(24);
    });
  }

  async function changePreviewPage(delta) {
    if (isBusy || !docState.pdfDoc) return;
    const target = docState.previewPage + delta;
    if (target < 1 || target > docState.pageCount) return;

    try {
      await renderPreviewPage(target);
    } catch (err) {
      console.error('Gagal memuat pratinjau halaman:', err);
      showToast('Gagal memuat pratinjau halaman tersebut.', 'error');
    }
  }

  async function handleIncomingPdf(file) {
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

      await releaseResources();

      docState.file = file;
      docState.bytes = bytes;
      docState.pdfDoc = pdfDoc;
      docState.pageCount = pdfDoc.numPages;

      updateProgress(65, 'Menyiapkan pratinjau langsung...');
      filenameEl.textContent = file.name;
      metaEl.textContent = `${pdfDoc.numPages} halaman · ${formatFileSize(file.size)}`;

      await renderPreviewPage(1, true);
      syncWorkspaceVisibility();
      requestAnimationFrame(() => qsViewport.fitToScreen(24));
      updateProgress(100, 'Selesai!');
      showToast(`PDF dimuat (${pdfDoc.numPages} halaman). Sesuaikan stempel di kanan.`, 'success', 3200);
    } catch (err) {
      console.error('Load PDF for Quick Stamp error:', err);
      const msg = /encrypted|password/i.test(String(err?.message || err))
        ? 'PDF terproteksi password dan tidak dapat diproses.'
        : 'File PDF rusak atau tidak valid.';
      showToast(msg, 'error', 5000);
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  async function handleReset() {
    if (isBusy) return;
    await releaseResources();
    previewImg.removeAttribute('src');
    syncWorkspaceVisibility();
    showToast('Workspace Quick Stamp dibersihkan.', 'info', 2200);
  }

  async function handleExport() {
    if (isBusy || !docState.bytes) return;

    const wmActive = settings.watermark.enabled && settings.watermark.text.trim().length > 0;
    const pnActive = settings.pageNumbers.enabled;

    if (!wmActive && !pnActive) {
      showToast(
        'Aktifkan minimal Watermark (dengan teks terisi) atau Nomor Halaman terlebih dahulu.',
        'error',
        4200
      );
      return;
    }

    isBusy = true;
    showProgress(
      'Menerapkan Quick Stamp...',
      `Memproses ${docState.pageCount} halaman...`,
      10
    );

    try {
      const stampedBytes = await applyQuickStamp(
        docState.bytes,
        settings,
        ({ current, total, percent }) => {
          updateProgress(percent, `Memberi stempel halaman ${current} dari ${total}...`);
        }
      );

      const filename = buildExportFilename('pede-ef-stamp', 'pdf');
      triggerDownload(stampedBytes, filename, 'application/pdf');
      showToast(`PDF berhasil diberi stempel dan siap diunduh (${filename}).`, 'success', 4200);
    } catch (err) {
      console.error('Quick Stamp export error:', err);
      showToast(
        `Gagal menerapkan stempel: ${err?.message || 'Terjadi kesalahan.'}`,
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

    const wmActive = settings.watermark.enabled && settings.watermark.text.trim().length > 0;
    const pnActive = settings.pageNumbers.enabled;

    isBusy = true;
    showProgress('Menyiapkan PDF untuk dikirim...', 'Memproses hasil Quick Stamp...', 10);

    try {
      const outBytes =
        wmActive || pnActive
          ? await applyQuickStamp(docState.bytes, settings, ({ current, total, percent }) => {
              updateProgress(percent, `Memberi stempel halaman ${current} dari ${total}...`);
            })
          : docState.bytes;

      const filename = buildExportFilename('pede-ef-stamp', 'pdf');
      const file = new File([outBytes], filename, { type: 'application/pdf' });

      hideProgress();
      isBusy = false;
      onSendToModule(targetModule, file);
    } catch (err) {
      console.error('Quick Stamp send error:', err);
      hideProgress();
      isBusy = false;
      showToast(`Gagal mengirim PDF: ${err?.message || 'Terjadi kesalahan.'}`, 'error', 4500);
    }
  }

  // Initial sync
  syncSettingsUI();
  syncWorkspaceVisibility();

  return {
    onVisibilityChange(active) {
      isModuleVisible = active;
      if (!active) {
        sendMenu?.close();
        if (qsViewport.isFullscreen()) {
          qsViewport.setFullscreen(false);
        }
      }
      syncWorkspaceVisibility();
      if (active && docState.pdfDoc) {
        requestAnimationFrame(() => {
          syncLiveOverlay();
          qsViewport.fitToScreen(24);
        });
      }
    },
    loadExternalFile: (file) => handleIncomingPdf(file),
  };
}
