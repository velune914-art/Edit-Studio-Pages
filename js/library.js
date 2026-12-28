(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const BUILD = '2026-12-28.1';

  async function loadApprovedLibrary() {
    const count = $('libraryCount');
    const emptyTitle = $('libraryEmptyTitle');
    const emptyText = $('libraryEmptyText');
    const status = $('libraryStatus');

    try {
      const response = await fetch('./data/edit-library.json?v=' + BUILD, { cache: 'no-cache' });
      if (!response.ok) throw new Error('Katalog HTTP ' + response.status);

      const catalog = await response.json();
      if (
        !catalog ||
        catalog.schema !== 'edit-studio-library' ||
        !Array.isArray(catalog.items) ||
        !Array.isArray(catalog.principles) ||
        !Array.isArray(catalog.references)
      ) {
        throw new Error('Nieprawidłowy format katalogu.');
      }

      const total = catalog.items.length + catalog.principles.length + catalog.references.length;
      if (count) count.textContent = total + (total === 1 ? ' zatwierdzona pozycja' : ' zatwierdzonych pozycji');

      if (total === 0) {
        if (emptyTitle) emptyTitle.textContent = 'Nie ma jeszcze zatwierdzonych efektów';
        if (emptyText) emptyText.textContent = 'To celowe. Nie dodajemy tutaj starych presetów ani niedokończonych eksperymentów. Najpierw efekt musi przejść test jakości i zgodności z V5.';
        if (status) {
          status.textContent = 'Katalog sprawdzony. Biblioteka jest pusta; żaden prototyp nie jest przedstawiany jako gotowy efekt.';
          status.dataset.type = 'success';
        }
      } else {
        if (emptyTitle) emptyTitle.textContent = 'Katalog zawiera ' + total + ' zapisanych elementów';
        if (emptyText) emptyText.textContent = 'Pozycje katalogu są zapisane, ale ich prezentacja wymaga osobnego widoku. Nie są automatycznie dołączane do planu montażu.';
        if (status) {
          status.textContent = 'Katalog odczytany. Plan JSON nadal może używać wyłącznie funkcji zweryfikowanych przez renderer V5.';
          status.dataset.type = 'success';
        }
      }
    } catch (error) {
      if (count) count.textContent = 'katalog niedostępny';
      if (emptyTitle) emptyTitle.textContent = 'Nie udało się odczytać biblioteki';
      if (emptyText) emptyText.textContent = 'Sprawdź połączenie i odśwież stronę. Ten problem nie blokuje głównego importu JSON ani eksportu projektu.';
      if (status) {
        status.textContent = 'Błąd katalogu: ' + (error && error.message ? error.message : String(error));
        status.dataset.type = 'error';
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void loadApprovedLibrary(); }, { once: true });
  } else {
    void loadApprovedLibrary();
  }
})();
