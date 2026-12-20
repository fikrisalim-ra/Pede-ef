import './style.css';
import { refreshIcons } from './ui/icons.js';
import { showToast } from './ui/toast.js';
import { mountOrganizeStudio } from './modules/organizeStudio.js';
import { mountImageConverter } from './modules/imageConverter.js';
import { mountQuickStamp } from './modules/quickStamp.js';
import { mountPdfEditor } from './modules/pdfEditor.js';
import { mountPdfCompressor } from './modules/pdfCompressor.js';

const THEME_STORAGE_KEY = 'pede-ef-theme';

const MODULE_LABELS = {
  organize: 'Organize Studio',
  image: 'Konversi Gambar',
  stamp: 'Quick Stamp',
  edit: 'Edit PDF',
  compress: 'Kompres PDF',
};

function initThemeToggle() {
  const toggleBtn = document.getElementById('theme-toggle');
  if (!toggleBtn) return;

  toggleBtn.addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Abaikan jika localStorage diblokir
    }
  });
}

function initModuleSwitcher(moduleControllers) {
  const tabs = document.querySelectorAll('.module-tab[data-module]');
  const panels = document.querySelectorAll('section[data-panel]');

  function setActiveModule(moduleName) {
    tabs.forEach((tab) => {
      const active = tab.dataset.module === moduleName;
      tab.dataset.active = String(active);
      tab.setAttribute('aria-current', active ? 'page' : 'false');
    });

    panels.forEach((panel) => {
      const isMatch = panel.dataset.panel === moduleName;
      panel.classList.toggle('hidden', !isMatch);
      panel.classList.toggle('flex', isMatch);
    });

    Object.entries(moduleControllers).forEach(([key, ctrl]) => {
      ctrl?.onVisibilityChange?.(key === moduleName);
    });
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      setActiveModule(tab.dataset.module);
    });
  });

  // Modul default: Organize Studio
  setActiveModule('organize');

  return { setActiveModule };
}

function bootstrap() {
  refreshIcons(document);
  initThemeToggle();

  const moduleControllers = {};
  let switcher = null;

  async function transferFileToModule(targetModule, file) {
    const targetCtrl = moduleControllers[targetModule];
    if (!targetCtrl || !switcher) return;

    switcher.setActiveModule(targetModule);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (typeof targetCtrl.loadExternalFile === 'function') {
      showToast(
        `Mengirim file ke ${MODULE_LABELS[targetModule] || targetModule}...`,
        'info',
        2200
      );
      await targetCtrl.loadExternalFile(file);
    }
  }

  const organizePanel = document.getElementById('panel-organize');
  const imagePanel = document.getElementById('panel-image');
  const stampPanel = document.getElementById('panel-stamp');
  const editPanel = document.getElementById('panel-edit');
  const compressPanel = document.getElementById('panel-compress');

  moduleControllers.organize = organizePanel
    ? mountOrganizeStudio(organizePanel, { onSendToModule: transferFileToModule })
    : null;
  moduleControllers.image = imagePanel
    ? mountImageConverter(imagePanel, { onSendToModule: transferFileToModule })
    : null;
  moduleControllers.stamp = stampPanel
    ? mountQuickStamp(stampPanel, { onSendToModule: transferFileToModule })
    : null;
  moduleControllers.edit = editPanel
    ? mountPdfEditor(editPanel, { onSendToModule: transferFileToModule })
    : null;
  moduleControllers.compress = compressPanel
    ? mountPdfCompressor(compressPanel, { onSendToModule: transferFileToModule })
    : null;

  switcher = initModuleSwitcher(moduleControllers);
}

bootstrap();
