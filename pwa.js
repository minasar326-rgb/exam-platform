if ('serviceWorker' in navigator) { window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {})); }
let deferred = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; const b = document.getElementById('installApp'); if (b) b.classList.remove('hidden'); });
window.installApp = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; const b = document.getElementById('installApp'); if (b) b.classList.add('hidden'); };
