/* Proofaro service worker — it used to serve the Web Share Target for
   /whatsapp-check (Feature C, S1). That tool is unpublished (it has not
   passed its blind test), so a share POST is now answered HERE, on the
   device, and the user is landed on the /share-target explainer page —
   never on a 404. The file is held in this worker's cache only; it is
   never sent to the server. */
var CACHE = 'proofaro-share';
self.addEventListener('install', function (e) { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method === 'POST' && url.pathname === '/share-target') {
    e.respondWith((async function () {
      try {
        var form = await e.request.formData();
        var file = form.get('chat');
        var text = form.get('text');
        var cache = await caches.open(CACHE);
        if (file && typeof file !== 'string' && file.size) {
          await cache.put('/shared-chat', new Response(file, {
            headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': file.name || 'chat.txt' }
          }));
        } else if (text) {
          await cache.put('/shared-text', new Response(String(text), { headers: { 'Content-Type': 'text/plain' } }));
        }
      } catch (err) { /* fall through to the page either way */ }
      return Response.redirect('/share-target', 303);
    })());
  }
});
