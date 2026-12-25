/**
 * QuickPass Access — Service Worker ligero (PWA instalable en Android / iOS / Desktop)
 * Estrategia Network-First: siempre prioriza la versión más reciente en red y solo usa
 * caché estática de respaldo si no hay conexión, evitando código desactualizado.
 */

const CACHE_NAME = 'quickpass-shell-v2.9';
const NETWORK_TIMEOUT_MS = 4000;
const SHELL_ASSETS = [
  './index.html',
  './staff.html',
  './css/tokens.css',
  './css/app.css',
  './manifest.webmanifest',
  './manifest-staff.webmanifest',
  './assets/icon-96.png',
  './assets/icon-192.png',
  './js/api.js',
  './js/config.js',
  './js/coursesView.js',
  './js/mockData.js',
  './js/publicPass.js',
  './js/pwa.js',
  './js/qr.js',
  './js/registerView.js',
  './js/reportExporter.js',
  './js/reportsView.js',
  './js/scannerView.js',
  './js/share.js',
  './js/staffApp.js',
  './js/ui.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch(() => { })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  // Solo interceptar peticiones GET del mismo origen (en localhost ir directo a red sin caché vieja)
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Nunca interceptar ni cachear llamadas a la API (/api/*): evita fuga de PII entre tenants y colisión de ?session_id=
  if (url.pathname.startsWith('/api/')) return;
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    event.respondWith(fetch(request, { cache: 'no-cache' }));
    return;
  }

  event.respondWith(networkFirst(event, url));
});

/**
 * Red primero; si tarda más de 4 s o falla, usa la copia guardada.
 * Se guarda sin parámetros: ?ticket=… no crea una copia por cada pase.
 */
async function networkFirst(event, url) {
  const cache = await caches.open(CACHE_NAME);
  const cacheKey = url.origin + url.pathname;

  const network = fetch(event.request).then((response) => {
    if (response && response.status === 200) {
      event.waitUntil(cache.put(cacheKey, response.clone()));
    }
    return response;
  });
  event.waitUntil(network.catch(() => { }));

  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, null));
  try {
    const response = await Promise.race([network, timeout]);
    if (response) return response;
  } catch {
    // Sin red: continuar con la copia guardada
  }
  return (await cache.match(cacheKey)) || network;
}
