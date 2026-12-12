// Service worker of the installed app. No caching on purpose: the platform is always loaded
// fresh from the network (orders change every minute and each deploy must show at once).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
