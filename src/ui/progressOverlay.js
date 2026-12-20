/**
 * Controller for the global progress overlay modal.
 */
export function showProgress(title = 'Memproses...', detail = 'Mohon tunggu sebentar', percent = 0) {
  const overlay = document.getElementById('progress-overlay');
  if (!overlay) return;
  overlay.classList.remove('hidden');
  overlay.classList.add('flex');
  updateProgress(percent, detail, title);
}

export function updateProgress(percent, detail, title) {
  const titleEl = document.getElementById('progress-title');
  const detailEl = document.getElementById('progress-detail');
  const percentEl = document.getElementById('progress-percent');
  const barEl = document.getElementById('progress-bar');

  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  if (title && titleEl) titleEl.textContent = title;
  if (detail !== undefined && detailEl) detailEl.textContent = detail;
  if (percentEl) percentEl.textContent = `${clamped}%`;
  if (barEl) barEl.style.width = `${clamped}%`;
}

export function hideProgress() {
  const overlay = document.getElementById('progress-overlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.classList.remove('flex');
}
