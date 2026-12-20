import './style.css';
import { refreshIcons } from './ui/icons.js';
import { mountOrganizeStudio } from './modules/organizeStudio.js';
import { mountImageConverter } from './modules/imageConverter.js';
import { mountQuickStamp } from './modules/quickStamp.js';
import { mountPdfEditor } from './modules/pdfEditor.js';

const THEME_STORAGE_KEY = 'pede-ef-theme';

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
}

function bootstrap() {
  refreshIcons(document);
  initThemeToggle();

  const organizePanel = document.getElementById('panel-organize');
  const imagePanel = document.getElementById('panel-image');
  const stampPanel = document.getElementById('panel-stamp');
  const editPanel = document.getElementById('panel-edit');

  const organizeCtrl = organizePanel ? mountOrganizeStudio(organizePanel) : null;
  const imageCtrl = imagePanel ? mountImageConverter(imagePanel) : null;
  const stampCtrl = stampPanel ? mountQuickStamp(stampPanel) : null;
  const editCtrl = editPanel ? mountPdfEditor(editPanel) : null;

  initModuleSwitcher({
    organize: organizeCtrl,
    image: imageCtrl,
    stamp: stampCtrl,
    edit: editCtrl,
  });
}

bootstrap();
