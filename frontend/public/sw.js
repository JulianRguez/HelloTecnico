/*
  Service worker: guarda la aplicación en el celular para que el
  técnico pueda abrirla sin internet (después de cerrar el navegador).
  - Solo guarda los archivos de la página (mismo dominio, no /api).
  - Siempre intenta primero la red (así llegan las versiones nuevas)
    y usa lo guardado solo cuando no hay conexión.
  Los datos de la ruta se guardan aparte (localStorage).
*/
const CACHE = "hellotecnico-app-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((claves) => Promise.all(claves.filter((c) => c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api")) {
    return; // el resto va directo a la red
  }

  event.respondWith(
    fetch(request)
      .then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copia));
        }
        return respuesta;
      })
      .catch(async () => {
        const guardada = await caches.match(request);
        if (guardada) return guardada;
        // Rutas de la app (/tecnico, /clientes...): se sirve la página principal
        if (request.mode === "navigate") return caches.match("/index.html").then((r) => r || caches.match("/"));
        return Response.error();
      }),
  );
});
