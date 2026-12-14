(function (root) {
  'use strict';
  function clone(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
  }
  function createManager() {
    let snapshot = null;
    let revision = 0;
    return {
      capture(signature, prompt, context) {
        const normalizedPrompt = String(prompt || '').trim();
        if (!normalizedPrompt) throw new Error('Nie można zapisać pustego promptu.');
        snapshot = {
          signature: String(signature || ''),
          prompt: normalizedPrompt,
          context: clone(context || {}),
          revision: ++revision
        };
        return revision;
      },
      isFresh(signature, prompt) {
        return !!snapshot && snapshot.signature === String(signature || '') &&
          snapshot.prompt === String(prompt || '').trim();
      },
      getPrompt(signature, prompt) {
        if (!this.isFresh(signature, prompt)) {
          throw new Error('Prompt jest nieaktualny. Wygeneruj go ponownie po zmianie materiałów lub ustawień.');
        }
        return snapshot.prompt;
      },
      getContext(signature, prompt) {
        if (!this.isFresh(signature, prompt)) {
          throw new Error('Pakiet PDF jest nieaktualny. Wygeneruj prompt ponownie po zmianie materiałów lub ustawień.');
        }
        return clone(snapshot.context);
      },
      invalidate() {
        snapshot = null;
        revision += 1;
        return revision;
      },
      getRevision() { return revision; }
    };
  }
  root.EDIT_STUDIO_PROMPT_SNAPSHOT = Object.freeze({ createManager });
})(typeof window !== 'undefined' ? window : globalThis);
