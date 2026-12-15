(() => {
  'use strict';

  // The current working project is stored locally in IndexedDB. Large media
  // blobs are saved separately from the small editable project metadata.
  const DB_NAME = 'edit-studio-local-workspace';
  const DB_VERSION = 1;
  const DRAFTS_STORE = 'drafts';
  const MEDIA_STORE = 'media';
  const CURRENT_DRAFT_KEY = 'current';
  const MEDIA_TIMEOUT_MS = 120000;

  const $ = id => document.getElementById(id);
  let dbPromise = null;
  let saveTimer = 0;
  let writeQueue = Promise.resolve();
  let restoring = false;
  let resetting = false;
  let persistenceRequested = false;
  let pendingRecoveryDraft = null;

  function setStatus(message, kind = 'good') {
    const node = $('projectAutosaveStatus');
    if (!node) return;
    node.textContent = message;
    node.className = 'message' + (kind ? ' ' + kind : '');
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('Ta przeglądarka nie udostępnia IndexedDB.'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DRAFTS_STORE)) db.createObjectStore(DRAFTS_STORE);
        if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('Nie udało się otworzyć lokalnej bazy projektu.'));
      request.onblocked = () => setStatus('Zamknij inne karty EDIT STUDIO, aby zaktualizować lokalny zapis.', 'warn');
    }).catch(error => {
      dbPromise = null;
      throw error;
    });
    return dbPromise;
  }

  function runStoreRequest(storeName, mode, makeRequest) {
    return openDatabase().then(db => new Promise((resolve, reject) => {
      let result;
      let settled = false;
      const tx = db.transaction(storeName, mode);
      const request = makeRequest(tx.objectStore(storeName));
      if (request) {
        request.onsuccess = () => { result = request.result; };
        request.onerror = () => {
          if (settled) return;
          settled = true;
          reject(request.error || new Error('Operacja IndexedDB nie powiodła się.'));
        };
      }
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      tx.onerror = () => {
        if (settled) return;
        settled = true;
        reject(tx.error || new Error('Nie udało się zapisać danych projektu.'));
      };
      tx.onabort = () => {
        if (settled) return;
        settled = true;
        reject(tx.error || new Error('Zapis projektu został przerwany.'));
      };
    }));
  }

  const getRecord = (store, key) => runStoreRequest(store, 'readonly', objectStore => objectStore.get(key));
  const putRecord = (store, key, value) => runStoreRequest(store, 'readwrite', objectStore => objectStore.put(value, key));
  const deleteRecord = (store, key) => runStoreRequest(store, 'readwrite', objectStore => objectStore.delete(key));

  function enqueueWrite(task) {
    const run = writeQueue.then(task, task);
    writeQueue = run.catch(error => {
      setStatus('Błąd automatycznego zapisu: ' + (error?.message || String(error)), 'bad');
    });
    return run;
  }

  async function requestPersistentStorage() {
    if (persistenceRequested) return;
    persistenceRequested = true;
    try {
      if (navigator.storage?.persist) await navigator.storage.persist();
    } catch (_) {
      // IndexedDB remains usable when the browser declines persistent storage.
    }
  }

  function mediaFile(kind) {
    const media = window.EDIT_STUDIO_GET_AUTOSAVE_MEDIA?.() || {};
    return kind === 'video' ? media.videoFile : media.audioFile;
  }

  function fileMetadata(file) {
    if (!file) return null;
    return {
      name: String(file.name || ''),
      size: Number(file.size) || 0,
      type: String(file.type || ''),
      lastModified: Number(file.lastModified) || 0
    };
  }

  function matchesSavedFile(file, expected) {
    if (!file || !expected) return false;
    return String(file.name || '') === String(expected.name || '') &&
      (Number(file.size) || 0) === (Number(expected.size) || 0) &&
      (Number(file.lastModified) || 0) === (Number(expected.lastModified) || 0) &&
      String(file.type || '') === String(expected.type || '');
  }

  async function applyPendingRecoveryDraft() {
    if (restoring || !pendingRecoveryDraft) return false;
    const media = window.EDIT_STUDIO_GET_AUTOSAVE_MEDIA?.() || {};
    const draft = pendingRecoveryDraft;
    if (!matchesSavedFile(media.videoFile, draft.media?.video) || !matchesSavedFile(media.audioFile, draft.media?.audio)) return false;
    pendingRecoveryDraft = null;
    if (draft.twoStage && window.EDIT_STUDIO_TWO_STAGE_IMPORT) window.EDIT_STUDIO_TWO_STAGE_IMPORT(draft.twoStage);
    $('planBox').value = String(draft.planText || '');
    if (String(draft.planText || '').trim() && window.EDIT_STUDIO_IMPORT_PLAN_TEXT) {
      await window.EDIT_STUDIO_IMPORT_PLAN_TEXT(draft.planText);
    }
    $('promptBox').value = draft.twoStage ? '' : String(draft.prompt || '');
    if (draft.twoStage) window.EDIT_STUDIO_RESTORE_PROMPT_SNAPSHOT?.('');
    else if (String(draft.prompt || '').trim()) window.EDIT_STUDIO_RESTORE_PROMPT_SNAPSHOT?.(draft.prompt);
    return true;
  }

  function readDraftFromUi() {
    const media = window.EDIT_STUDIO_GET_AUTOSAVE_MEDIA?.() || {};
    return {
      schema: 'edit-studio-local-draft',
      version: 1,
      savedAt: new Date().toISOString(),
      projectName: String($('projectName')?.value || 'TikTok Edit 01'),
      settings: {
        resolution: String($('resolution')?.value || '720'),
        fps: String($('fps')?.value || '30'),
        fit: String($('fit')?.value || 'cover'),
        clipDensity: String($('clipDensity')?.value || 'auto')
      },
      prompt: String($('promptBox')?.value || pendingRecoveryDraft?.prompt || ''),
      planText: String($('planBox')?.value || pendingRecoveryDraft?.planText || ''),
      twoStage: window.EDIT_STUDIO_TWO_STAGE_EXPORT?.() || pendingRecoveryDraft?.twoStage || null,
      media: {
        video: fileMetadata(media.videoFile) || pendingRecoveryDraft?.media?.video || null,
        audio: fileMetadata(media.audioFile) || pendingRecoveryDraft?.media?.audio || null
      }
    };
  }

  async function writeDraftRecord() {
    if (restoring || resetting) return;
    const draft = readDraftFromUi();
    await putRecord(DRAFTS_STORE, CURRENT_DRAFT_KEY, draft);
    const time = new Date(draft.savedAt).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setStatus('Zapisano automatycznie o ' + time + '. Projekt i wybrane media pozostają na tym urządzeniu.', 'good');
  }

  function scheduleSave() {
    if (restoring || resetting) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = 0;
      enqueueWrite(writeDraftRecord);
    }, 350);
  }

  async function saveSelectedMedia(kind) {
    if (restoring || resetting) return;
    const file = mediaFile(kind);
    if (!file) return;
    await requestPersistentStorage();
    await putRecord(MEDIA_STORE, kind, {
      kind,
      name: String(file.name || (kind === 'video' ? 'source-video' : 'source-audio')),
      type: String(file.type || ''),
      size: Number(file.size) || 0,
      lastModified: Number(file.lastModified) || 0,
      blob: file
    });
    await writeDraftRecord();
  }

  function waitForMediaReady(kind) {
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('Przywracanie pliku ' + (kind === 'video' ? 'wideo' : 'audio') + ' trwało zbyt długo. Wybierz ten plik ponownie.'));
      }, MEDIA_TIMEOUT_MS);
      const onReady = event => {
        if (event.detail?.kind !== kind) return;
        cleanup();
        if (event.detail?.ok) resolve(event.detail);
        else reject(new Error('Nie udało się odczytać zapisanego pliku ' + (kind === 'video' ? 'wideo' : 'audio') + '. Wybierz go ponownie.'));
      };
      function cleanup() {
        window.clearTimeout(timeout);
        window.removeEventListener('EDIT_STUDIO_MEDIA_FILE_READY', onReady);
      }
      window.addEventListener('EDIT_STUDIO_MEDIA_FILE_READY', onReady);
    });
  }

  async function restoreMediaFile(kind) {
    const saved = await getRecord(MEDIA_STORE, kind);
    if (!saved?.blob) return false;
    const file = new File([saved.blob], saved.name || (kind === 'video' ? 'source-video' : 'source-audio'), {
      type: saved.type || saved.blob.type || '',
      lastModified: Number(saved.lastModified) || Date.now()
    });
    const input = $(kind === 'video' ? 'videoInput' : 'audioInput');
    if (!input) throw new Error('Nie znaleziono pola pliku ' + kind + '.');
    if (typeof DataTransfer !== 'function') throw new Error('Przeglądarka nie obsługuje bezpiecznego przywracania wybranego pliku.');
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const ready = waitForMediaReady(kind);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await ready;
    return true;
  }

  async function restoreDraft() {
    const draft = await getRecord(DRAFTS_STORE, CURRENT_DRAFT_KEY);
    if (!draft || draft.schema !== 'edit-studio-local-draft') {
      setStatus('Automatyczny zapis jest włączony. Projekt zapisze się tutaj po wybraniu materiałów.', 'good');
      return;
    }

    restoring = true;
    pendingRecoveryDraft = draft;
    setStatus('Przywracam ostatni projekt i lokalne pliki…', 'warn');
    try {
      $('projectName').value = String(draft.projectName || 'TikTok Edit 01');
      if (draft.settings?.resolution) $('resolution').value = String(draft.settings.resolution);
      if (draft.settings?.fps) $('fps').value = String(draft.settings.fps);
      if (draft.settings?.fit) $('fit').value = String(draft.settings.fit);
      if (draft.settings?.clipDensity && $('clipDensity')) $('clipDensity').value = String(draft.settings.clipDensity);
      $('planBox').value = String(draft.planText || '');
      $('promptBox').value = String(draft.prompt || '');

      const results = await Promise.allSettled([
        draft.media?.video ? restoreMediaFile('video') : Promise.resolve(false),
        draft.media?.audio ? restoreMediaFile('audio') : Promise.resolve(false)
      ]);
      const videoOk = results[0].status === 'fulfilled' && results[0].value === true;
      const audioOk = results[1].status === 'fulfilled' && results[1].value === true;
      const restoreErrors = results.filter(result => result.status === 'rejected').map(result => result.reason?.message || String(result.reason));
      // The video handler clears planBox and invalidates prompt state on every file change.
      // Reapply the saved text after both restore attempts, even when one file needs manual retry.
      $('planBox').value = String(draft.planText || '');
      $('promptBox').value = String(draft.prompt || '');

      if (restoreErrors.length) {
        setStatus('Przywrócono część projektu. ' + restoreErrors.join(' ') + ' Pozostałe dane nadal są zapisane lokalnie.', 'warn');
      } else if (videoOk && audioOk) {
        setStatus('Wznowiono ostatni projekt: film, audio, ustawienia, prompt i plan. Możesz kontynuować bez ponownego wybierania plików.', 'good');
      } else if (!draft.media?.video && !draft.media?.audio) {
        setStatus('Przywrócono ustawienia i tekst projektu. Wybierz brakujące pliki, aby kontynuować.', 'warn');
      } else {
        setStatus('Przywrócono dane projektu. Wybierz ponownie brakujący plik, jeśli nie pojawił się w sekcji materiałów.', 'warn');
      }
    } finally {
      restoring = false;
      try { await applyPendingRecoveryDraft(); } catch (error) {
        setStatus('Projekt został przywrócony, ale nie udało się ponownie wczytać planu: ' + (error?.message || String(error)), 'warn');
      }
      scheduleSave();
    }
  }

  function bindAutosave() {
    for (const id of ['projectName', 'resolution', 'fps', 'fit', 'clipDensity', 'planBox', 'promptBox', 'rhytLabJsonBox', 'audioPromptBox', 'musicBlueprintBox']) {
      const node = $(id);
      if (!node) continue;
      node.addEventListener('input', scheduleSave);
      node.addEventListener('change', scheduleSave);
    }

    window.addEventListener('EDIT_STUDIO_MEDIA_FILE_SELECTED', event => {
      const kind = event.detail?.kind;
      if (kind !== 'video' && kind !== 'audio') return;
      const selectedFile = mediaFile(kind);
      const expected = pendingRecoveryDraft?.media?.[kind];
      if (!restoring && pendingRecoveryDraft && expected && !matchesSavedFile(selectedFile, expected)) pendingRecoveryDraft = null;
      setStatus('Zapisuję wybrany plik lokalnie…', 'warn');
      enqueueWrite(() => saveSelectedMedia(kind));
    });
    window.addEventListener('EDIT_STUDIO_MEDIA_FILE_READY', () => {
      scheduleSave();
      applyPendingRecoveryDraft().catch(error => setStatus('Nie udało się wznowić projektu: ' + (error?.message || String(error)), 'warn'));
    });
    window.addEventListener('EDIT_STUDIO_PLAN_READY', scheduleSave);
    window.addEventListener('EDIT_STUDIO_PLAN_INVALID', scheduleSave);
    window.addEventListener('EDIT_STUDIO_PROMPT_READY', scheduleSave);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') enqueueWrite(writeDraftRecord);
    });
    window.addEventListener('pagehide', () => enqueueWrite(writeDraftRecord));
    window.addEventListener('beforeunload', () => enqueueWrite(writeDraftRecord));

    $('resetProjectBtn')?.addEventListener('click', async () => {
      if (resetting) return;
      const confirmed = window.confirm(
        'Rozpocząć nowy projekt? Usunę bieżący szkic, prompt, plan oraz zapisane lokalnie pliki wideo i audio. Ręcznie zapisane projekty na liście pozostaną.'
      );
      if (!confirmed) return;
      resetting = true;
      if (saveTimer) window.clearTimeout(saveTimer);
      setStatus('Czyszczenie bieżącego projektu…', 'warn');
      try {
        await writeQueue.catch(() => {});
        await deleteRecord(DRAFTS_STORE, CURRENT_DRAFT_KEY);
        await deleteRecord(MEDIA_STORE, 'video');
        await deleteRecord(MEDIA_STORE, 'audio');
        window.location.reload();
      } catch (error) {
        resetting = false;
        setStatus('Nie udało się wyczyścić projektu: ' + (error?.message || String(error)), 'bad');
      }
    });
  }

  async function init() {
    bindAutosave();
    try {
      await openDatabase();
      await restoreDraft();
    } catch (error) {
      setStatus('Automatyczny zapis jest niedostępny: ' + (error?.message || String(error)), 'bad');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.EDIT_STUDIO_AUTOSAVE_VERSION = 1;
})();
