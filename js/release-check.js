(() => {
  'use strict';

  // This check is advisory only. Never reload while a project may be in use.
  const buildMeta = document.querySelector('meta[name="application-build"]');
  const appBuild = String(buildMeta?.content || '').trim();
  const notice = document.getElementById('releaseUpdateNotice');
  if (!appBuild || !notice || typeof fetch !== 'function') return;

  let checking = false;

  async function checkForUpdate() {
    if (checking) return;
    checking = true;
    try {
      const response = await fetch('./version.json?check=' + encodeURIComponent(String(Date.now())), {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      if (!response.ok) return;
      const release = await response.json();
      if (!release || typeof release.buildId !== 'string' || release.buildId === appBuild) return;

      notice.hidden = false;
      notice.textContent = '';
      const message = document.createElement('span');
      message.textContent = 'Dostępna jest nowsza wersja ' +
        String(release.displayVersion || release.buildId) +
        '. Zapisz ważne dane projektu, a następnie odśwież stronę.';
      const refresh = document.createElement('button');
      refresh.type = 'button';
      refresh.className = 'btn';
      refresh.textContent = 'Odśwież stronę';
      refresh.addEventListener('click', () => {
        const target = new URL(window.location.href);
        target.searchParams.set('refresh', release.buildId);
        window.location.replace(target.href);
      });
      notice.append(message, document.createTextNode(' '), refresh);
    } catch (_) {
      // The update check must never interfere with editing when offline.
    } finally {
      checking = false;
    }
  }

  void checkForUpdate();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void checkForUpdate();
  });
  window.addEventListener('online', () => void checkForUpdate());
})();