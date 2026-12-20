import { refreshIcons } from './icons.js';
import { createSendMenu } from './sendMenu.js';

/**
 * Floating Action Bar di bagian bawah layar untuk Organize Studio.
 *
 * @param {object} callbacks
 * @param {() => void} callbacks.onAddFiles
 * @param {() => void} callbacks.onReset
 * @param {() => void} callbacks.onExportMerged
 * @param {() => void} callbacks.onExportSelected
 * @param {(targetModule: string) => void} [callbacks.onSendToModule]
 */
export function createFloatingToolbar({
  onAddFiles,
  onReset,
  onExportMerged,
  onExportSelected,
  onSendToModule,
}) {
  let latestState = { totalPages: 0, selectedCount: 0 };

  const bar = document.createElement('div');
  bar.className =
    'pointer-events-none fixed inset-x-0 bottom-4 sm:bottom-6 z-30 hidden justify-center px-3';

  bar.innerHTML = `
    <div
      class="pointer-events-auto animate-float-up flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/90 bg-white/92 px-3 py-2.5 shadow-2xl shadow-zinc-950/15 backdrop-blur-xl dark:border-zinc-700/80 dark:bg-zinc-900/92 dark:shadow-black/50"
    >
      <!-- Left: Add & Reset -->
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          data-toolbar-add
          class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs sm:text-sm font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
        >
          <i data-lucide="plus" class="h-4 w-4"></i>
          <span>Tambah PDF</span>
        </button>

        <button
          type="button"
          data-toolbar-reset
          title="Bersihkan workspace"
          class="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs sm:text-sm font-medium text-zinc-500 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors cursor-pointer"
        >
          <i data-lucide="rotate-ccw" class="h-4 w-4"></i>
          <span class="hidden sm:inline">Reset</span>
        </button>
      </div>

      <!-- Right: Send To + Export Actions -->
      <div data-toolbar-right class="flex flex-wrap items-center gap-2 ml-auto">
        <button
          type="button"
          data-toolbar-extract
          class="hidden items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs sm:text-sm font-semibold text-rose-600 hover:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/20 transition-colors cursor-pointer"
        >
          <i data-lucide="file-output" class="h-4 w-4"></i>
          <span data-extract-label>Ekstrak (0)</span>
        </button>

        <button
          type="button"
          data-toolbar-merge
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 active:scale-[0.99] transition-all cursor-pointer"
        >
          <i data-lucide="download" class="h-4 w-4"></i>
          <span data-merge-label>Download Gabungan</span>
        </button>
      </div>
    </div>
  `;

  const addBtn = bar.querySelector('[data-toolbar-add]');
  const resetBtn = bar.querySelector('[data-toolbar-reset]');
  const rightSlot = bar.querySelector('[data-toolbar-right]');
  const extractBtn = bar.querySelector('[data-toolbar-extract]');
  const extractLabel = bar.querySelector('[data-extract-label]');
  const mergeBtn = bar.querySelector('[data-toolbar-merge]');
  const mergeLabel = bar.querySelector('[data-merge-label]');

  let sendMenu = null;
  if (onSendToModule) {
    sendMenu = createSendMenu({
      excludeModule: 'organize',
      getHeaderNote: () =>
        latestState.selectedCount > 0
          ? `Mengirim ${latestState.selectedCount} halaman terpilih`
          : `Mengirim semua ${latestState.totalPages} halaman`,
      onSelectTarget: onSendToModule,
    });
    rightSlot.insertBefore(sendMenu.element, extractBtn);
  }

  addBtn.addEventListener('click', onAddFiles);
  resetBtn.addEventListener('click', onReset);
  extractBtn.addEventListener('click', onExportSelected);
  mergeBtn.addEventListener('click', onExportMerged);

  refreshIcons(bar);

  function update({ totalPages, selectedCount, visible }) {
    latestState = { totalPages, selectedCount };
    bar.classList.toggle('hidden', !visible);
    bar.classList.toggle('flex', visible);
    if (!visible) sendMenu?.close();

    if (selectedCount > 0) {
      extractBtn.classList.remove('hidden');
      extractBtn.classList.add('inline-flex');
      extractLabel.textContent = `Ekstrak Terpilih (${selectedCount})`;
    } else {
      extractBtn.classList.add('hidden');
      extractBtn.classList.remove('inline-flex');
    }

    mergeLabel.textContent = `Download Gabungan (${totalPages})`;
  }

  return {
    element: bar,
    update,
  };
}
