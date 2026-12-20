import { refreshIcons } from './icons.js';

const VARIANT_STYLES = {
  success: {
    icon: 'check-circle-2',
    border: 'border-emerald-500/30',
    iconColor: 'text-emerald-500',
  },
  error: {
    icon: 'alert-circle',
    border: 'border-rose-500/35',
    iconColor: 'text-rose-500',
  },
  info: {
    icon: 'info',
    border: 'border-zinc-300 dark:border-zinc-700',
    iconColor: 'text-sky-500',
  },
};

/**
 * Show a non-blocking toast notification.
 * @param {string} message
 * @param {'success'|'error'|'info'} [type='info']
 * @param {number} [duration=3600]
 */
export function showToast(message, type = 'info', duration = 3600) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const variant = VARIANT_STYLES[type] || VARIANT_STYLES.info;
  const el = document.createElement('div');
  el.className = [
    'pointer-events-auto flex items-start gap-3 rounded-xl border bg-white/95 px-4 py-3 text-sm text-zinc-900 shadow-lg backdrop-blur-md dark:bg-zinc-900/95 dark:text-zinc-100 animate-toast-in',
    variant.border,
  ].join(' ');

  el.innerHTML = `
    <i data-lucide="${variant.icon}" class="mt-0.5 h-4 w-4 shrink-0 ${variant.iconColor}"></i>
    <p class="flex-1 text-[13px] leading-snug font-medium"></p>
    <button
      type="button"
      aria-label="Tutup notifikasi"
      class="shrink-0 rounded-md p-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 transition-colors cursor-pointer"
    >
      <i data-lucide="x" class="h-3.5 w-3.5"></i>
    </button>
  `;

  el.querySelector('p').textContent = message;
  refreshIcons(el);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    el.classList.remove('animate-toast-in');
    el.classList.add('animate-toast-out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 260);
  };

  el.querySelector('button').addEventListener('click', dismiss);
  container.appendChild(el);

  if (duration > 0) {
    setTimeout(dismiss, duration);
  }
}
