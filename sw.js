const APP_VERSION = '1.0.0';
const CACHE_NAME = `stagerhythm-pro-v${APP_VERSION}`;

const SHELL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './manifest.json',
  './js/main.js',
  './js/audio-engine.js',
  './js/analog-bus.js',
  './js/drive-midi.js',
  './js/drummer-style.js',
  './js/fill-library.js',
  './js/imported-rhythms.js',
  './js/midi-groove.js',
  './js/midi-player.js',
  './js/pedal-control.js',
  './js/pwa-updater.js',
  './js/storage.js',
  './js/tap2find.js',
  './js/ui-modal.js',
  './js/velocity-presets.js'
];

const ASSETS_TO_CACHE = [
  ...SHELL_ASSETS,
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './audio/metronome/metronome-1-hi.wav',
  './audio/metronome/metronome-1-mid.wav',
  './audio/metronome/metronome-1-low.wav',
  './audio/metronome/metronome-2-hi.wav',
  './audio/metronome/metronome-2-mid.wav',
  './audio/metronome/metronome-2-low.wav',
  './audio/metronome/metronome-3-hi.wav',
  './audio/metronome/metronome-3-mid.wav',
  './audio/metronome/metronome-3-low.wav',
  './audio/metronome/metronome-4-hi.wav',
  './audio/metronome/metronome-4-mid.wav',
  './audio/metronome/metronome-4-low.wav',
  './audio/metronome/count-1.wav',
  './audio/metronome/count-2.wav',
  './audio/metronome/count-3.wav',
  './audio/metronome/count-4.wav'
];

self.addEventListener('install', (event) => {
  if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') {
    self.skipWaiting();
  }
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache app shell & icons; do NOT force skipWaiting() here so
      // turning Wi-Fi on mid-gig never reloads the live stage console.
      await Promise.all(
        ASSETS_TO_CACHE.map((url) => {
          const isShell = SHELL_ASSETS.includes(url);
          return cache.add(isShell ? new Request(url, { cache: 'reload' }) : url);
        })
      );
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, timeoutMs) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (controller) { try { controller.abort(); } catch (_) {} }
      reject(new Error('timeout'));
    }, timeoutMs);
    fetch(request, controller ? { signal: controller.signal } : undefined)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const reqUrl = new URL(event.request.url);
  const isSameOrigin = reqUrl.origin === self.location.origin;

  // Never serve stale version.json from cache; fail fast (4s) on local Wi-Fi without internet
  if (isSameOrigin && reqUrl.pathname.endsWith('/version.json')) {
    event.respondWith(
      fetchWithTimeout(new Request(event.request.url, { cache: 'no-store' }), 4000)
        .catch(() => Response.error())
    );
    return;
  }

  // On localhost / 127.0.0.1, always go straight to network so local edits load immediately
  if (reqUrl.hostname === 'localhost' || reqUrl.hostname === '127.0.0.1') {
    return;
  }

  // Let cross-origin requests (Google Drive / Cloudflare Worker) pass straight through
  if (!isSameOrigin) return;

  const isNavigation =
    event.request.mode === 'navigate' ||
    reqUrl.pathname.endsWith('/') ||
    reqUrl.pathname.endsWith('/index.html');

  // Cache-First for HTML navigation: instant offline launch on iPad
  if (isNavigation) {
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true })
        .then((hit) => hit || caches.match('./index.html'))
        .then((cached) => {
          if (cached) return cached;
          return fetchWithTimeout(new Request(event.request.url, { cache: 'no-cache' }), 4000)
            .then((networkResponse) => {
              if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
                const clone = networkResponse.clone();
                event.waitUntil(
                  caches.open(CACHE_NAME).then((cache) => Promise.all([
                    cache.put(event.request.url, clone.clone()),
                    cache.put('./index.html', clone)
                  ]))
                );
              }
              return networkResponse;
            });
        })
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Cache-First for all same-origin static assets (.js, .css, .wav, .json, .png)
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
      if (cachedResponse) return cachedResponse;
      return fetchWithTimeout(event.request, 8000)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const clone = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone))
            );
          }
          return networkResponse;
        })
        .catch(() => Response.error());
    })
  );
});
