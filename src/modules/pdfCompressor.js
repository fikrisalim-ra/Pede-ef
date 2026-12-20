import { createDropzone } from '../ui/dropzone.js';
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
import { COMPRESS_PRESETS, compressPdfBytes } from '../engines/pdfCompress.js';

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Menginisialisasi modul Kompres PDF (100% client-side).
 *
 * @param {HTMLElement} container
 * @param {object} [options]
 * @param {(targetModule: string, file: File) => void} [options.onSendToModule]
 */
export function mountPdfCompressor(container, { onSendToModule } = {}) {
  let isModuleVisible = false;
  let isBusy = false;

  const docState = {
    file: null,
    bytes: null,
    pageCount: 0,
    previewUrl: null,
    result: null, // { bytes, originalSize, compressedSize, pageCount }
  };

  const settings = {
    preset: 'balanced', // 'light' | 'balanced' | 'extreme' | 'custom'
    scale: COMPRESS_PRESETS.balanced.scale,
    quality: COMPRESS_PRESETS.balanced.quality,
  };

  // Hidden file input untuk Ganti PDF
  const replaceInput = document.createElement('input');
  replaceInput.type = 'file';
  replaceInput.accept = 'application/pdf,.pdf';
  replaceInput.className = 'hidden';
  replaceInput.addEventListener('change', () => {
    const file = replaceInput.files?.[0];
    replaceInput.value = '';
    if (file) handleIncomingPdf(file);
  });

  // 1. Dropzone (Empty State)
  const dropzoneEl = createDropzone({
    title: 'Tarik & lepas file PDF untuk dikompresi',
    subtitle:
      'Perkecil ukuran file PDF secara instan langsung di browser. Pilih tingkat kompresi Ringan, Seimbang, Ekstrem, atau atur kualitas secara manual.',
    buttonLabel: 'Pilih File PDF',
    hint: 'Cocok untuk memperkecil PDF hasil scan atau dokumen bergambar agar lolos batas upload',
    accept: 'application/pdf,.pdf',
    multiple: false,
    onFiles: (files) => {
      if (files[0]) handleIncomingPdf(files[0]);
    },
  });

  // 2. Main Workspace
  const workspaceEl = document.createElement('div');
  workspaceEl.className = 'hidden flex-1 flex-col lg:flex-row items-start gap-6 pb-28';

  // Left Column: File Info + Preview + Compression Result Card
  const leftCol = document.createElement('div');
  leftCol.className = 'w-full flex-1 space-y-5';
  leftCol.innerHTML = `
    <!-- Document Info Card -->
    <div class="rounded-2xl border border-zinc-200/90 bg-white/85 p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70">
      <div class="flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <div class="thumb-stage flex h-28 w-22 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 p-1.5 dark:border-zinc-800 dark:bg-zinc-950">
          <img data-cmp-thumb src="" alt="Pratinjau halaman 1" class="max-h-full max-w-full rounded-xs object-contain shadow-xs" />
        </div>

        <div class="min-w-0 flex-1 space-y-1.5">
          <div class="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
            <i data-lucide="gauge" class="h-3.5 w-3.5"></i>
            <span>Siap Dikompresi</span>
          </div>
          <h2 data-cmp-filename class="text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            dokumen.pdf
          </h2>
          <div class="flex flex-wrap items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
            <span data-cmp-pages>0 halaman</span>
            <span>·</span>
            <span>Ukuran awal: <strong data-cmp-orig-size class="text-zinc-900 dark:text-zinc-100">0 MB</strong></span>
          </div>
        </div>
      </div>
    </div>

    <!-- Result Comparison Card (tampil setelah kompresi selesai) -->
    <div
      data-cmp-result-card
      class="hidden rounded-2xl border border-zinc-200/90 bg-white/90 p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/80 space-y-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <div data-cmp-status-icon class="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
            <i data-lucide="check-circle-2" class="h-4 w-4"></i>
          </div>
          <div>
            <h3 class="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Hasil Kompresi PDF</h3>
            <p data-cmp-result-meta class="text-xs text-zinc-500 dark:text-zinc-400">Selesai diproses lokal di browser</p>
          </div>
        </div>

        <span
          data-cmp-badge
          class="inline-flex items-center rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-300"
        >-0%</span>
      </div>

      <!-- Size Comparison Display -->
      <div class="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-4 dark:border-zinc-800 dark:bg-zinc-950/60">
        <div>
          <p class="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Ukuran Awal</p>
          <p data-cmp-before class="mt-0.5 text-lg font-bold tabular-nums text-zinc-700 dark:text-zinc-300">0 MB</p>
        </div>

        <div class="hidden sm:flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200/80 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
          <i data-lucide="arrow-right" class="h-4 w-4"></i>
        </div>

        <div class="sm:text-right">
          <p class="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Ukuran Baru</p>
          <p data-cmp-after class="mt-0.5 text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">0 MB</p>
        </div>
      </div>

      <!-- Visual Ratio Bar -->
      <div class="space-y-1.5">
        <div class="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div data-cmp-ratio-bar class="h-full rounded-full bg-emerald-500 transition-all duration-300" style="width: 50%"></div>
        </div>
      </div>

      <!-- Warning when compressed file is larger than original -->
      <div
        data-cmp-warning
        class="hidden items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200"
      >
        <i data-lucide="alert-triangle" class="mt-0.5 h-4 w-4 shrink-0 text-amber-500"></i>
        <p class="leading-relaxed">
          Hasil kompresi tidak lebih kecil dari file asli. Ini wajar terjadi pada PDF yang isinya
          murni teks/vektor yang sudah sangat ringan. Kamu bisa mencoba tingkat <strong>Ekstrem</strong>,
          menurunkan slider manual, atau tetap menggunakan file aslinya.
        </p>
      </div>

      <!-- Result Actions -->
      <div class="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          data-cmp-download-result
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 transition-colors cursor-pointer"
        >
          <i data-lucide="download" class="h-4 w-4"></i>
          <span>Download PDF Terkompresi</span>
        </button>
      </div>
    </div>
  `;
  refreshIcons(leftCol);

  const thumbImg = leftCol.querySelector('[data-cmp-thumb]');
  const filenameEl = leftCol.querySelector('[data-cmp-filename]');
  const pagesEl = leftCol.querySelector('[data-cmp-pages]');
  const origSizeEl = leftCol.querySelector('[data-cmp-orig-size]');
  const resultCardEl = leftCol.querySelector('[data-cmp-result-card]');
  const resultMetaEl = leftCol.querySelector('[data-cmp-result-meta]');
  const badgeEl = leftCol.querySelector('[data-cmp-badge]');
  const beforeEl = leftCol.querySelector('[data-cmp-before]');
  const afterEl = leftCol.querySelector('[data-cmp-after]');
  const ratioBarEl = leftCol.querySelector('[data-cmp-ratio-bar]');
  const warningEl = leftCol.querySelector('[data-cmp-warning]');
  const downloadResultBtn = leftCol.querySelector('[data-cmp-download-result]');

  downloadResultBtn.addEventListener('click', handleDownloadResult);

  // Right Column: Compression Level Presets + Manual Sliders
  const rightCol = document.createElement('aside');
  rightCol.className =
    'w-full lg:w-[370px] shrink-0 rounded-2xl border border-zinc-200/90 bg-white/85 p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 lg:sticky lg:top-24 space-y-5';

  const presetCardsHtml = Object.values(COMPRESS_PRESETS)
    .map(
      (p) => `
      <button
        type="button"
        data-cmp-preset="${p.id}"
        class="w-full rounded-xl border p-3.5 text-left transition-all cursor-pointer"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-zinc-900 dark:text-zinc-100">${p.label}</span>
          <span class="rounded-md bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            ${p.scale}x · ${Math.round(p.quality * 100)}%
          </span>
        </div>
        <p class="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">${p.desc}</p>
      </button>
    `
    )
    .join('');

  rightCol.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <i data-lucide="sliders-horizontal" class="h-4 w-4 text-rose-500"></i>
        <h3 class="text-sm font-semibold">Tingkat Kompresi</h3>
      </div>
      <span
        data-cmp-custom-pill
        class="hidden rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-400"
      >Kustom</span>
    </div>

    <!-- 3 Preset Buttons -->
    <div class="space-y-2.5">
      ${presetCardsHtml}
    </div>

    <!-- Optional Manual Sliders -->
    <div class="border-t border-zinc-200/80 pt-4 dark:border-zinc-800 space-y-4">
      <p class="text-xs font-semibold text-zinc-700 dark:text-zinc-200">Pengaturan Manual (Opsional)</p>

      <div>
        <div class="flex items-center justify-between text-xs mb-1.5">
          <label for="cmp-scale-input" class="font-medium text-zinc-600 dark:text-zinc-300">Skala Render</label>
          <span data-cmp-scale-val class="font-semibold tabular-nums text-rose-600 dark:text-rose-400">1.20x</span>
        </div>
        <input
          id="cmp-scale-input"
          type="range"
          data-cmp-scale
          min="0.75"
          max="2.0"
          step="0.05"
          value="1.2"
          class="w-full accent-rose-600 cursor-pointer"
        />
      </div>

      <div>
        <div class="flex items-center justify-between text-xs mb-1.5">
          <label for="cmp-quality-input" class="font-medium text-zinc-600 dark:text-zinc-300">Kualitas JPEG</label>
          <span data-cmp-quality-val class="font-semibold tabular-nums text-rose-600 dark:text-rose-400">65%</span>
        </div>
        <input
          id="cmp-quality-input"
          type="range"
          data-cmp-quality
          min="25"
          max="95"
          step="5"
          value="65"
          class="w-full accent-rose-600 cursor-pointer"
        />
      </div>
    </div>
  `;
  refreshIcons(rightCol);

  const presetBtns = rightCol.querySelectorAll('[data-cmp-preset]');
  const customPillEl = rightCol.querySelector('[data-cmp-custom-pill]');
  const scaleInput = rightCol.querySelector('[data-cmp-scale]');
  const scaleValEl = rightCol.querySelector('[data-cmp-scale-val]');
  const qualityInput = rightCol.querySelector('[data-cmp-quality]');
  const qualityValEl = rightCol.querySelector('[data-cmp-quality-val]');

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = COMPRESS_PRESETS[btn.dataset.cmpPreset];
      if (!preset) return;
      settings.preset = preset.id;
      settings.scale = preset.scale;
      settings.quality = preset.quality;
      syncSettingsUI();
    });
  });

  scaleInput.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.scale = Number(scaleInput.value);
    syncSettingsUI();
  });

  qualityInput.addEventListener('input', () => {
    settings.preset = 'custom';
    settings.quality = Number(qualityInput.value) / 100;
    syncSettingsUI();
  });

  workspaceEl.append(leftCol, rightCol);

  // 3. Floating Action Bar (selalu center)
  const floatingBar = document.createElement('div');
  floatingBar.className =
    'pointer-events-none fixed inset-x-0 bottom-4 sm:bottom-6 z-30 hidden justify-center px-3';
  floatingBar.innerHTML = `
    <div
      class="pointer-events-auto animate-float-up flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/92 px-3 py-2.5 shadow-2xl shadow-zinc-950/15 backdrop-blur-xl dark:border-zinc-700/80 dark:bg-zinc-900/92 dark:shadow-black/50"
    >
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-cmp-replace
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs sm:text-sm font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
        >
          <i data-lucide="file-plus-2" class="h-4 w-4"></i>
          <span>Ganti PDF</span>
        </button>

        <button
          type="button"
          data-cmp-reset
          title="Bersihkan workspace"
          class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:text-sm font-medium text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-ccw" class="h-4 w-4"></i>
          <span class="hidden sm:inline">Reset</span>
        </button>
      </div>

      <div data-cmp-bar-right class="flex flex-wrap items-center gap-2 ml-auto">
        <button
          type="button"
          data-cmp-run
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 active:scale-[0.99] transition-all cursor-pointer"
        >
          <i data-lucide="gauge" class="h-4 w-4"></i>
          <span data-cmp-run-label>Kompres PDF</span>
        </button>
      </div>
    </div>
  `;
  refreshIcons(floatingBar);

  const barRightSlot = floatingBar.querySelector('[data-cmp-bar-right]');
  const runBtn = floatingBar.querySelector('[data-cmp-run]');
  const runLabelEl = floatingBar.querySelector('[data-cmp-run-label]');

  let sendMenu = null;
  if (onSendToModule) {
    sendMenu = createSendMenu({
      excludeModule: 'compress',
      getHeaderNote: () =>
        docState.result
          ? 'Mengirim PDF hasil kompresi ke:'
          : 'Mengirim PDF saat ini ke:',
      onSelectTarget: handleSendToModule,
    });
    barRightSlot.insertBefore(sendMenu.element, runBtn);
  }

  floatingBar.querySelector('[data-cmp-replace]').addEventListener('click', () => {
    replaceInput.click();
  });
  floatingBar.querySelector('[data-cmp-reset]').addEventListener('click', handleReset);
  runBtn.addEventListener('click', handleCompress);

  container.append(replaceInput, dropzoneEl, workspaceEl, floatingBar);

  // =========================================================================
  // UI Sync
  // =========================================================================

  function syncSettingsUI() {
    presetBtns.forEach((btn) => {
      const active = btn.dataset.cmpPreset === settings.preset;
      if (active) {
        btn.className =
          'w-full rounded-xl border border-rose-500 bg-rose-500/8 p-3.5 text-left ring-1 ring-rose-500/30 transition-all cursor-pointer';
      } else {
        btn.className =
          'w-full rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 text-left hover:border-zinc-300 hover:bg-zinc-100/80 dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-800/70 transition-all cursor-pointer';
      }
    });

    customPillEl.classList.toggle('hidden', settings.preset !== 'custom');
    scaleInput.value = String(settings.scale);
    scaleValEl.textContent = `${settings.scale.toFixed(2)}x`;
    const qPct = Math.round(settings.quality * 100);
    qualityInput.value = String(qPct);
    qualityValEl.textContent = `${qPct}%`;
  }

  function syncResultUI() {
    const res = docState.result;
    if (!res) {
      resultCardEl.classList.add('hidden');
      runLabelEl.textContent = 'Kompres PDF';
      return;
    }

    resultCardEl.classList.remove('hidden');
    runLabelEl.textContent = 'Kompres Ulang';

    const orig = res.originalSize;
    const next = res.compressedSize;
    const diffPct = orig > 0 ? Math.round(((orig - next) / orig) * 100) : 0;
    const isSmaller = next < orig;

    beforeEl.textContent = formatFileSize(orig);
    afterEl.textContent = formatFileSize(next);

    const presetLabel =
      COMPRESS_PRESETS[settings.preset]?.label ||
      `Kustom (${settings.scale.toFixed(2)}x · ${Math.round(settings.quality * 100)}%)`;
    resultMetaEl.textContent = `${res.pageCount} halaman · ${presetLabel}`;

    if (isSmaller) {
      badgeEl.textContent = `Hemat ${diffPct}% (-${diffPct}%)`;
      badgeEl.className =
        'inline-flex items-center rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-300';
      afterEl.className = 'mt-0.5 text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400';
      ratioBarEl.className = 'h-full rounded-full bg-emerald-500 transition-all duration-300';
      ratioBarEl.style.width = `${Math.max(6, Math.min(100, Math.round((next / orig) * 100)))}%`;
      warningEl.classList.add('hidden');
      warningEl.classList.remove('flex');
    } else {
      const increasePct = Math.abs(diffPct);
      badgeEl.textContent = increasePct === 0 ? 'Ukuran Sama (0%)' : `+${increasePct}% Lebih Besar`;
      badgeEl.className =
        'inline-flex items-center rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold tabular-nums text-amber-700 dark:text-amber-300';
      afterEl.className = 'mt-0.5 text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400';
      ratioBarEl.className = 'h-full rounded-full bg-amber-500 transition-all duration-300';
      ratioBarEl.style.width = '100%';
      warningEl.classList.remove('hidden');
      warningEl.classList.add('flex');
    }
  }

  function syncWorkspaceVisibility() {
    const hasPdf = Boolean(docState.bytes);
    dropzoneEl.classList.toggle('hidden', hasPdf);
    workspaceEl.classList.toggle('hidden', !hasPdf);
    workspaceEl.classList.toggle('flex', hasPdf);

    const showBar = hasPdf && isModuleVisible;
    floatingBar.classList.toggle('hidden', !showBar);
    floatingBar.classList.toggle('flex', showBar);
  }

  // =========================================================================
  // Handlers
  // =========================================================================

  function releaseResources() {
    if (docState.previewUrl) {
      URL.revokeObjectURL(docState.previewUrl);
      docState.previewUrl = null;
    }
    docState.file = null;
    docState.bytes = null;
    docState.pageCount = 0;
    docState.result = null;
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

    let tempPdfDoc = null;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { pageCount } = await inspectPdfBytes(bytes);

      updateProgress(60, 'Menyiapkan pratinjau halaman pertama...');
      tempPdfDoc = await loadPdfForRender(bytes);
      const { thumbUrl } = await renderPageThumbnail(tempPdfDoc, 1, 240);

      releaseResources();
      docState.file = file;
      docState.bytes = bytes;
      docState.pageCount = pageCount;
      docState.previewUrl = thumbUrl;

      thumbImg.src = thumbUrl;
      filenameEl.textContent = file.name;
      pagesEl.textContent = `${pageCount} halaman`;
      origSizeEl.textContent = formatFileSize(bytes.byteLength);

      syncResultUI();
      syncWorkspaceVisibility();
      updateProgress(100, 'Siap dikompresi!');
      showToast(`PDF dimuat (${pageCount} halaman · ${formatFileSize(bytes.byteLength)}).`, 'success', 3000);
    } catch (err) {
      console.error('Load PDF for Compress error:', err);
      const msg = /encrypted|password/i.test(String(err?.message || err))
        ? 'PDF terproteksi password dan tidak dapat dikompresi.'
        : 'File PDF rusak atau tidak valid.';
      showToast(msg, 'error', 5000);
    } finally {
      if (tempPdfDoc) await destroyPdfDocument(tempPdfDoc);
      hideProgress();
      isBusy = false;
    }
  }

  async function handleCompress() {
    if (isBusy || !docState.bytes) return;

    isBusy = true;
    showProgress(
      'Mengompresi PDF...',
      `Memproses halaman 1 dari ${docState.pageCount}...`,
      4
    );

    try {
      const result = await compressPdfBytes(
        docState.bytes,
        { scale: settings.scale, quality: settings.quality },
        ({ current, total, percent }) => {
          updateProgress(percent, `Memproses halaman ${current} dari ${total}...`);
        }
      );

      docState.result = result;
      syncResultUI();

      if (result.compressedSize < result.originalSize) {
        const savedPct = Math.round(
          ((result.originalSize - result.compressedSize) / result.originalSize) * 100
        );
        showToast(
          `Kompresi selesai! Hemat ${savedPct}% (${formatFileSize(result.originalSize)} → ${formatFileSize(
            result.compressedSize
          )}).`,
          'success',
          4600
        );
      } else {
        showToast(
          'Kompresi selesai, namun ukuran hasil tidak lebih kecil dari file asli.',
          'info',
          4600
        );
      }
    } catch (err) {
      console.error('Compress PDF error:', err);
      showToast(
        `Gagal mengompresi PDF: ${err?.message || 'Terjadi kesalahan.'}`,
        'error',
        5000
      );
    } finally {
      hideProgress();
      isBusy = false;
    }
  }

  function handleDownloadResult() {
    if (!docState.result?.bytes) return;
    const filename = buildExportFilename('pede-ef-kompres', 'pdf');
    triggerDownload(docState.result.bytes, filename, 'application/pdf');
    showToast(`PDF terkompresi diunduh (${filename}).`, 'success', 3600);
  }

  function handleSendToModule(targetModule) {
    if (isBusy || !onSendToModule || !docState.bytes) return;
    const outBytes = docState.result?.bytes || docState.bytes;
    const filename = buildExportFilename(
      docState.result ? 'pede-ef-kompres' : 'pede-ef',
      'pdf'
    );
    const file = new File([outBytes], filename, { type: 'application/pdf' });
    onSendToModule(targetModule, file);
  }

  function handleReset() {
    if (isBusy) return;
    releaseResources();
    thumbImg.removeAttribute('src');
    syncResultUI();
    syncWorkspaceVisibility();
    showToast('Workspace Kompres PDF dibersihkan.', 'info', 2200);
  }

  // Initial sync
  syncSettingsUI();
  syncResultUI();
  syncWorkspaceVisibility();

  return {
    onVisibilityChange(active) {
      isModuleVisible = active;
      if (!active) sendMenu?.close();
      syncWorkspaceVisibility();
    },
    loadExternalFile: (file) => handleIncomingPdf(file),
  };
}
