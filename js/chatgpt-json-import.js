(() => {
  'use strict';

  const fileInput = document.getElementById('planJsonFileInput');
  const chooseButton = document.getElementById('choosePlanJsonBtn');
  const planBox = document.getElementById('planBox');
  const status = document.getElementById('planImportStatus');

  if (!fileInput || !chooseButton || !planBox || !status) return;

  const setStatus = (message, kind = '') => {
    status.textContent = message;
    status.className = kind ? 'message ' + kind : 'message';
  };

  chooseButton.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async event => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('Plik JSON jest większy niż 5 MB. Użyj krótszego planu lub wklej treść bezpośrednio.');
      }
      const raw = String(await file.text()).replace(/^\uFEFF/, '').trim();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Plik musi zawierać jeden główny obiekt JSON.');
      }
      planBox.value = raw;
      planBox.dispatchEvent(new Event('input', { bubbles: true }));
      setStatus('Wczytano ' + file.name + '. Teraz kliknij „Sprawdź JSON i przygotuj podgląd”.', 'good');
    } catch (error) {
      setStatus('Nie udało się wczytać JSON: ' + (error && error.message ? error.message : String(error)), 'bad');
    } finally {
      fileInput.value = '';
    }
  });
})();