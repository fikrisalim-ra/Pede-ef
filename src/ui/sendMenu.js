import { refreshIcons } from './icons.js';

const ALL_TARGETS = [
  { id: 'stamp', label: 'Quick Stamp', desc: 'Beri watermark & nomor halaman', icon: 'stamp' },
  { id: 'edit', label: 'Edit PDF', desc: 'Teks, tanda tangan & white-out', icon: 'file-pen-line' },
  { id: 'compress', label: 'Kompres PDF', desc: 'Perkecil ukuran file PDF', icon: 'gauge' },
  { id: 'image', label: 'PDF ke Gambar', desc: 'Export halaman ke JPG/PNG/ZIP', icon: 'file-image' },
];

/**
 * Membuat tombol dropdown "Kirim ke..." (membuka menu ke atas untuk Floating Action Bar).
 *
 * @param {object} options
 * @param {string} [options.excludeModule] - Modul asal (tidak ditampilkan di daftar tujuan)
 * @param {() => string} [options.getHeaderNote] - Teks info opsional di atas daftar (mis. "Mengirim 5 halaman terpilih")
 * @param {(targetModule: string) => void} options.onSelectTarget
 */
export function createSendMenu({ excludeModule = '', getHeaderNote, onSelectTarget }) {
  const targets = ALL_TARGETS.filter((t) => t.id !== excludeModule);

  const wrap = document.createElement('div');
  wrap.className = 'relative';

  const itemsHtml = targets
    .map(
      (t) => `
      <button
        type="button"
        data-send-target="${t.id}"
        class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
      >
        <div class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-500">
          <i data-lucide="${t.icon}" class="h-3.5 w-3.5"></i>
        </div>
        <div class="min-w-0">
          <p class="text-xs font-semibold text-zinc-900 dark:text-zinc-100 leading-tight">${t.label}</p>
          <p class="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">${t.desc}</p>
        </div>
      </button>
    `
    )
    .join('');

  wrap.innerHTML = `
    <button
      type="button"
      data-send-trigger
      aria-haspopup="menu"
      aria-expanded="false"
      title="Kirim hasil PDF langsung ke modul lain tanpa download ulang"
      class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs sm:text-sm font-medium text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800 dark:hover:text-white transition-colors cursor-pointer"
    >
      <i data-lucide="send" class="h-3.5 w-3.5 text-rose-500"></i>
      <span>Kirim ke...</span>
      <i data-lucide="chevron-down" class="h-3.5 w-3.5 opacity-60"></i>
    </button>

    <div
      data-send-popover
      role="menu"
      class="hidden absolute right-0 bottom-full mb-2.5 z-40 w-60 rounded-2xl border border-zinc-200/90 bg-white/98 p-1.5 shadow-2xl shadow-zinc-950/20 backdrop-blur-xl dark:border-zinc-700/90 dark:bg-zinc-900/98 dark:shadow-black/60"
    >
      <div
        data-send-note
        class="hidden border-b border-zinc-200/70 px-2.5 py-1.5 mb-1 text-[11px] font-medium text-zinc-500 dark:border-zinc-800 dark:text-zinc-400"
      ></div>
      <div class="space-y-0.5">
        ${itemsHtml}
      </div>
    </div>
  `;

  refreshIcons(wrap);

  const triggerBtn = wrap.querySelector('[data-send-trigger]');
  const popoverEl = wrap.querySelector('[data-send-popover]');
  const noteEl = wrap.querySelector('[data-send-note]');
  let isOpen = false;

  function open() {
    isOpen = true;
    const note = getHeaderNote?.() || '';
    if (note) {
      noteEl.textContent = note;
      noteEl.classList.remove('hidden');
    } else {
      noteEl.classList.add('hidden');
    }
    popoverEl.classList.remove('hidden');
    triggerBtn.setAttribute('aria-expanded', 'true');
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    popoverEl.classList.add('hidden');
    triggerBtn.setAttribute('aria-expanded', 'false');
  }

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen) close();
    else open();
  });

  popoverEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-send-target]');
    if (!btn) return;
    const target = btn.dataset.sendTarget;
    close();
    onSelectTarget(target);
  });

  document.addEventListener('click', (e) => {
    if (isOpen && !wrap.contains(e.target)) close();
  });

  window.addEventListener('keydown', (e) => {
    if (isOpen && e.key === 'Escape') close();
  });

  return {
    element: wrap,
    close,
  };
}
