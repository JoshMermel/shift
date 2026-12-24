import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Generates a subpath-safe offline precaching service worker (`dist/sw.js`)
 * with every built bundle, worker, icon, and manifest URL baked in.
 */
function offlinePwaPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'shift-offline-pwa',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const files: string[] = [];
      const hash = createHash('sha256');

      const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
          const full = join(dir, entry);
          if (statSync(full).isDirectory()) {
            walk(full);
          } else {
            const rel = relative(outDir, full).replaceAll('\\', '/');
            if (rel === 'sw.js' || rel === 'icons/og-image.png') continue;
            files.push('./' + rel);
            hash.update(rel);
            hash.update(readFileSync(full));
          }
        }
      };

      walk(outDir);
      files.sort();
      const cacheName = `shift-pwa-${hash.digest('hex').slice(0, 10)}`;
      const precacheList = ['./', ...files];

      const swSource = `// Auto-generated offline service worker for SHIFT
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheList, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    })
  );
});
`;

      writeFileSync(join(outDir, 'sw.js'), swSource, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [offlinePwaPlugin()],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/src/data/books.json') || id.includes('/src/data/ice_books.json')) {
            return 'data-core';
          }
          if (id.includes('/src/data/lunar_books.json') || id.includes('/src/data/hive_books.json')) {
            return 'data-expansion';
          }
          if (id.includes('/src/data/')) {
            return 'data-biomes';
          }
        },
      },
    },
  },
});
