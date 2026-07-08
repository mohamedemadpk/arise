/* ARISE service worker — cache-first so the System works offline */
const CACHE = 'arise-v2';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit =>
      hit ||
      fetch(e.request).then(res => {
        // runtime-cache successful same-origin + font requests for offline use
        if (res.ok && (new URL(e.request.url).origin === location.origin ||
                       e.request.url.includes('fonts.g'))) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, clone));
        }
        return res;
      }).catch(() => caches.match('./index.html'))
    )
  );
});

/* ============ NOTIFICATIONS / REMINDERS ============ */
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) if ('focus' in c) return c.focus();
      return clients.openWindow('./index.html');
    })
  );
});

// the page mirrors reminder settings into IndexedDB (the SW can't read localStorage)
function reminderStore(mode, value) {
  return new Promise(resolve => {
    const req = indexedDB.open('arise-sw', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('kv', mode);
      const os = tx.objectStore('kv');
      const op = mode === 'readwrite' ? os.put(value, 'reminder') : os.get('reminder');
      op.onsuccess = () => resolve(op.result);
      op.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    };
  });
}

function todayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

async function checkReminder() {
  const st = await reminderStore('readonly');
  if (!st || !st.remind) return;
  const today = todayStr();
  if (st.lastRemindDate === today) return;            // already reminded today
  if (st.claimed && st.questDate === today) return;   // today's quest is done
  const [h, m] = (st.time || '18:00').split(':').map(Number);
  const now = new Date();
  if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
  await reminderStore('readwrite', Object.assign({}, st, { lastRemindDate: today }));
  return self.registration.showNotification('ARISE — DAILY QUEST', {
    body: (st.name || 'Hunter') + ', the daily quest is incomplete. Failure will carry a penalty.',
    icon: 'icon.svg',
    badge: 'icon.svg',
    tag: 'arise-daily'
  });
}

// fires periodically even with the app closed (Chromium, installed PWA)
self.addEventListener('periodicsync', e => {
  if (e.tag === 'arise-reminder') e.waitUntil(checkReminder());
});
