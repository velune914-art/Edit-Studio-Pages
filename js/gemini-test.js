'use strict';
(() => {
  const promptField = document.getElementById('geminiTestPrompt');
  const copyButtons = [
    document.getElementById('copyTestPromptBtn'),
    document.getElementById('copyTestPromptBtnBottom')
  ].filter(Boolean);
  const statusFields = [
    document.getElementById('testPromptStatus'),
    document.getElementById('testPromptStatusBottom')
  ].filter(Boolean);

  function setStatus(message, kind = '') {
    for (const field of statusFields) {
      field.textContent = message;
      field.className = 'gt-status' + (kind ? ' ' + kind : '');
    }
  }

  async function copyPrompt() {
    const value = promptField?.value || '';
    if (!value.trim()) {
      setStatus('Prompt nie został jeszcze wczytany.', 'bad');
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        promptField.focus();
        promptField.select();
        const copied = document.execCommand('copy');
        promptField.setSelectionRange(0, 0);
        if (!copied) throw new Error('Przeglądarka zablokowała kopiowanie.');
      }
      setStatus('Skopiowano cały prompt. Wklej go w rozmowie z Gemini.', 'good');
    } catch (error) {
      promptField.focus();
      promptField.select();
      setStatus('Automatyczne kopiowanie nie zadziałało. Zaznaczyłem tekst, wybierz Kopiuj.', 'bad');
    }
  }

  for (const button of copyButtons) button?.addEventListener('click', copyPrompt);

  fetch('prompts/GEMINI_TEST_BEST_EFFECTS_AND_TILE_GRID_PL.txt', { cache: 'no-cache' })
    .then(response => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.text();
    })
    .then(text => {
      if (!text.trim()) throw new Error('Plik promptu jest pusty.');
      promptField.value = text;
      for (const button of copyButtons) button.disabled = false;
      setStatus('Prompt gotowy. Możesz skopiować całą instrukcję.', 'good');
    })
    .catch(error => {
      setStatus('Nie udało się wczytać promptu: ' + error.message + '. Otwórz plik promptu powyżej.', 'bad');
    });
})();
