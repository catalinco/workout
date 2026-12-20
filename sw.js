importScripts('csv.js');

const scope = self.registration.scope;
const prefix = 'workout-' + scope + '-';
const version = prefix + '1';
const shell = ['index.html', 'style.css', 'csv.js', 'app.js'];
const url = file => new URL(file, scope).href;

async function download(file, cache, signal) {
  const response = await fetch(url(file), {cache: 'no-cache', signal});
  if (!response.ok) throw Error('Could not download ' + file);
  if (file.endsWith('.csv')) {
    const text = await response.clone().text();
    if (file === 'programs.csv') readCatalog(text);
    else buildProgram(parseCSV(text));
  }
  await cache.put(url(file), response.clone());
  return response;
}

async function cachePrograms(cache) {
  const catalog = await download('programs.csv', cache);
  const list = readCatalog(await catalog.text());
  await Promise.all(list.map(p => download(p.file, cache)));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    await Promise.all(shell.map(file => download(file, cache)));
    await cachePrograms(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(prefix) && k !== version).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const path = request.url.slice(scope.length).split('?')[0];
  const file = path || 'index.html';
  if (!shell.includes(file) && file !== 'programs.csv' && !/^programs\/[\w-]+\.csv$/.test(file)) return;
  event.respondWith((async () => {
    const cache = await caches.open(version);
    const cached = await cache.match(url(file));
    // Revalidate on every visit, but don't wait on a weak gym connection.
    const controller = new AbortController();
    const timer = cached && setTimeout(() => controller.abort(), 3500);
    try {
      return await download(file, cache, controller.signal);
    } catch (error) {
      if (cached) return cached;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  })());
});
