import { refreshIcons } from './icons.js';

/**
 * Creates a large, File-First drag-and-drop area.
 *
 * @param {object} options
 * @param {string} options.title
 * @param {string} options.subtitle
 * @param {string} options.buttonLabel
 * @param {string} [options.hint]
 * @param {string} [options.accept='application/pdf,.pdf']
 * @param {boolean} [options.multiple=true]
 * @param {(files: File[]) => void} options.onFiles
 */
export function createDropzone({
  title,
  subtitle,
  buttonLabel,
  hint = '',
  accept = 'application/pdf,.pdf',
  multiple = true,
  onFiles,
}) {
  const wrapper = document.createElement('div');
  wrapper.className = 'flex-1 flex flex-col items-center justify-center py-6 sm:py-12';

  wrapper.innerHTML = `
    <div
      data-dropzone-area
      tabindex="0"
      role="button"
      aria-label="${title}"
      class="group relative flex w-full max-w-2xl flex-col items-center justify-center rounded-3xl border-2 border-dashed border-zinc-300 bg-white/80 px-6 py-14 sm:px-12 sm:py-20 text-center transition-all duration-200 hover:border-rose-500/70 hover:bg-rose-50/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-rose-500/60 dark:hover:bg-rose-950/15 cursor-pointer"
    >
      <input
        type="file"
        data-dropzone-input
        accept="${accept}"
        ${multiple ? 'multiple' : ''}
        class="hidden"
      />

      <div
        class="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-600 ring-1 ring-rose-500/20 transition-transform duration-200 group-hover:scale-105 dark:bg-rose-500/15 dark:text-rose-400"
      >
        <i data-lucide="upload-cloud" class="h-8 w-8"></i>
      </div>

      <h1 class="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
        ${title}
      </h1>

      <p class="mt-2 max-w-md text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed">
        ${subtitle}
      </p>

      <div class="mt-6 flex flex-wrap items-center justify-center gap-3">
        <span
          class="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-rose-600/25 transition-all group-hover:bg-rose-500"
        >
          <i data-lucide="file-plus-2" class="h-4 w-4"></i>
          <span>${buttonLabel}</span>
        </span>
      </div>

      ${
        hint
          ? `<p class="mt-5 text-xs text-zinc-400 dark:text-zinc-500">${hint}</p>`
          : ''
      }
    </div>
  `;

  const area = wrapper.querySelector('[data-dropzone-area]');
  const input = wrapper.querySelector('[data-dropzone-input]');

  const setDragging = (active) => {
    area.classList.toggle('border-rose-500', active);
    area.classList.toggle('bg-rose-50/70', active);
    area.classList.toggle('dark:bg-rose-950/30', active);
    area.classList.toggle('scale-[1.01]', active);
  };

  area.addEventListener('click', () => input.click());
  area.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      input.click();
    }
  });

  input.addEventListener('change', () => {
    const files = Array.from(input.files || []);
    input.value = '';
    if (files.length > 0) onFiles(files);
  });

  let dragDepth = 0;
  area.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    setDragging(true);
  });
  area.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  area.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDragging(false);
  });
  area.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) onFiles(files);
  });

  refreshIcons(wrapper);
  return wrapper;
}
