
// ============================================
// SERVICE WORKER - NJ Cabuçu
// ============================================
// - Cache de recursos estáticos
// - Push notifications
// - Notification click handler
// ============================================

const CACHE_NAME = 'nj-cabucu-v1';
const URLS_PARA_CACHEAR = [
    '/',
    '/index.html',
    '/admin.html',
    '/departamento.html',
    '/manifest.json',
    '/icons/icon-192x192.png',
    '/icons/icon-512x512.png',
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
    'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Orbitron:wght@500;600;700;800;900&display=swap'
];

// ===== INSTALL: cacheia recursos =====
self.addEventListener('install', (event) => {
    console.log('✅ SW instalando...');
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(URLS_PARA_CACHEAR).catch(() => {}))
            .then(() => self.skipWaiting())
    );
});

// ===== ACTIVATE: limpa caches antigos =====
self.addEventListener('activate', (event) => {
    console.log('✅ SW ativado');
    event.waitUntil(
        caches.keys().then(cacheNames =>
            Promise.all(
                cacheNames
                    .filter(name => name !== CACHE_NAME)
                    .map(name => caches.delete(name))
            )
        ).then(() => self.clients.claim())
    );
});

// ===== FETCH: cache-first pra recursos, network-first pra API =====
self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Não intercepta requisições POST/PUT/DELETE (só GET)
    if (event.request.method !== 'GET') return;

    // Não intercepta API (precisa sempre ir pro servidor)
    if (url.pathname.startsWith('/api/')) return;

    // Não interceptacheckout/overlays
    if (url.pathname.includes('checkout') || url.pathname.includes('bible')) return;

    // Cache-first para recursos estáticos
    event.respondWith(
        caches.match(event.request).then(cached => {
            if (cached) return cached;
            return fetch(event.request).then(response => {
                // Cacheia apenas respostas OK
                if (response.ok && response.type === 'basic') {
                    const responseClone = response.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request, responseClone).catch(() => {});
                    });
                }
                return response;
            }).catch(() => cached);
        })
    );
});

// ===== PUSH: recebe notificação push e mostra =====
self.addEventListener('push', (event) => {
    console.log('📩 Push recebido');
    let data = { title: 'NJ Cabuçu', body: 'Nova notificação' };

    try {
        if (event.data) {
            data = JSON.parse(event.data.text());
        }
    } catch (e) {
        // Se não for JSON, trata como texto
        if (event.data) {
            data.body = event.data.text();
        }
    }

    const options = {
        body: data.body || '',
        icon: data.icon || '/icons/icon-192x192.png',
        badge: data.badge || '/icons/icon-72x72.png',
        vibrate: [100, 50, 100],
        data: data.data || {},
        requireInteraction: false,
        tag: data.tag || 'nj-cabucu-notification',
        renotify: true
    };

    event.waitUntil(
        self.registration.showNotification(data.title || 'NJ Cabuçu', options)
    );
});

// ===== NOTIFICATION CLICK: abre o site quando clicar =====
self.addEventListener('notificationclick', (event) => {
    console.log('👆 Clique na notificação');
    event.notification.close();

    const targetUrl = (event.notification.data && event.notification.data.url)
        ? event.notification.data.url
        : '/';

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
            // Se já tem uma aba aberta, foca nela e navega
            for (const client of clientList) {
                if (client.url.includes(targetUrl) && 'focus' in client) {
                    return client.focus();
                }
            }
            // Senão, abre nova aba
            if (clients.openWindow) {
                return clients.openWindow(targetUrl);
            }
        })
    );
});

// ===== PUSH SUBSCRIPTION CHANGE: renova subscription quando expira =====
self.addEventListener('pushsubscriptionchange', (event) => {
    console.log('🔄 Subscription renovada');
    event.waitUntil(
        Promise.all([
            fetch('/api/push/unsubscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint: event.oldSubscription ? event.oldSubscription.endpoint : '' })
            }).catch(() => {}),
            self.registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(
                    // VAPID public key será setada dinamicamente quando o cliente se inscreve
                    // Aqui usamos uma chave fixa - atualize se necessário
                    'BP19kizwimK4dA4cqkh4tEjLBqiL9KkEp-PmpeEJ41vlRqlqOt3ZTnJ_Hb22LmtBlrrhMZGGcnBnvDa-tGiZQSA'
                )
            }).then(subscription => {
                return fetch('/api/push/subscribe', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(subscription)
                });
            })
        ])
    );
});

// Helper: converte base64url para Uint8Array (necessário para applicationServerKey)
function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}
