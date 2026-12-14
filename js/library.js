(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  async function init() {
    const count = byId('libraryCount'), empty = byId('libraryEmptyState'), status = byId('libraryStatus');
    if (count) count.textContent = '0 pozycji';
    try {
      const response = await fetch('./data/edit-library.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      if (data?.schema !== 'edit-studio-library' || !Array.isArray(data.items)) throw new Error('Nieprawidłowy katalog.');
      if (data.items.length + (data.principles || []).length + (data.references || []).length !== 0) throw new Error('Znaleziono stare wpisy.');
      if (empty) empty.textContent = 'Biblioteka jest pusta. Stare pozycje są wyłączone. Nowe efekty lub przejścia dodamy dopiero po osobnym zaprojektowaniu i teście w podglądzie oraz eksporcie.';
      if (status) status.textContent = 'Katalog sprawdzony: 0 przepisów, 0 efektów, 0 przejść, 0 referencji.';
    } catch (error) {
      if (status) { status.textContent = 'Nie udało się potwierdzić pustej biblioteki: ' + (error.message || String(error)); status.dataset.type = 'error'; }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else void init();
})();