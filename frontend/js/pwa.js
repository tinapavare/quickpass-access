/**
 * QuickPass Access — Registro PWA e instalación nativa en Android / Chrome
 * En localhost desregistra cualquier Service Worker previo para evitar que el navegador
 * sirva HTML/JS antiguo en caché durante desarrollo; en HTTPS (CloudFront) activa sw.js.
 */

import { confirmDialog } from './ui.js?v=2.8';

let deferredInstallPrompt = null;

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

function isIos() {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function initPwaSupport() {
  if (typeof window === 'undefined') return;

  const isLocalDev =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  if ('serviceWorker' in navigator) {
    if (isLocalDev) {
      // Limpiar cualquier Service Worker o caché previa en localhost para desarrollo en vivo
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => { });
      if ('caches' in window) {
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => { });
      }
    } else if (window.location.protocol === 'https:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => { });
      });
    }
  }

  const installButtons = document.querySelectorAll('[data-pwa-install]');

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    installButtons.forEach((btn) => btn.classList.remove('hidden'));
  });

  // iOS no ofrece instalación automática: mostrar el botón con las instrucciones
  if (isIos() && !isStandalone()) {
    installButtons.forEach((btn) => btn.classList.remove('hidden'));
  }

  installButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!deferredInstallPrompt && isIos()) {
        await confirmDialog({
          title: 'Instalar en iPhone o iPad',
          message: 'En Safari, toca Compartir y elige "Agregar a pantalla de inicio".',
          confirmLabel: 'Entendido',
          cancelLabel: null,
        });
        return;
      }
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch {
        // Ignorar cancelación
      }
      deferredInstallPrompt = null;
      installButtons.forEach((b) => b.classList.add('hidden'));
    });
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installButtons.forEach((b) => b.classList.add('hidden'));
  });
}
