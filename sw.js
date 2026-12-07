// Soirée films — service worker minimal (installation de l'appli ; notifications à l'étape 2)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
