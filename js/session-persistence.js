/* EDIT STUDIO — local session persistence.
   Media files are stored only in this browser's IndexedDB. No server upload. */
'use strict';

const ES_SESSION_DB_NAME = 'edit-studio-local-session';
const ES_SESSION_DB_VERSION = 1;
const ES_SESSION_STORE = 'records';
let esSessionDbPromise = null;
let esSessionRestoring = false;
let esSessionAutoSaveEnabled = true;
let esSessionSaveTimer = 0;
let esSessionPendingPrompt = '';
let esSessionPromptOutdated = false;
const esSessionPendingWrites = new Set();

function esSessionStatus(message, kind = '') {
  const node = document.getElementById('sessionSaveStatus');
  if (!node) return;
  node.textContent = message;
  node.className = kind ? 'message ' + kind : 'message';
}

function esOpenSessionDb() {
  if (esSessionDbPromise) return esSessionDbPromise;
  esSessionDbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('Ta przeglądarka nie udostępnia IndexedDB.'));
      return;
    }
    const request = indexedDB.open(ES_SESSION_DB_NAME, ES_SESSION_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ES_SESSION_STORE)) {
        db.createObjectStore(ES_SESSION_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Nie udało się otworzyć lokalnej bazy sesji.'));
    request.onblocked = () => reject(new Error('Lokalna baza jest zablokowana przez inną kartę EDIT STUDIO.'));
  });
  return esSessionDbPromise;
}

async function esSessionGet(key) {
  const db = await esOpenSessionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ES_SESSION_STORE, 'readonly');
    const request = tx.objectStore(ES_SESSION_STORE).get(key);
    request.onsuccess = () => resolve(request.result?.value ?? null);
    request.onerror = () => reject(request.error || new Error('Nie udało się odczytać lokalnej sesji.'));
    tx.onabort = () => reject(tx.error || new Error('Odczyt lokalnej sesji został przerwany.'));
  });
}

async function esSessionPut(key, value) {
  const db = await esOpenSessionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ES_SESSION_STORE, 'readwrite');
    tx.objectStore(ES_SESSION_STORE).put({ key, value, savedAt: Date.now() });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Nie udało się zapisać lokalnej sesji.'));
    tx.onabort = () => reject(tx.error || new Error('Zapis lokalnej sesji został przerwany.'));
  });
}

async function esSessionDelete(key) {
  const db = await esOpenSessionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ES_SESSION_STORE, 'readwrite');
    tx.objectStore(ES_SESSION_STORE).delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Nie udało się usunąć kopii lokalnej.'));
    tx.onabort = () => reject(tx.error || new Error('Usuwanie kopii lokalnej zostało przerwane.'));
  });
}

async function esSessionClearAll() {
  const db = await esOpenSessionDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ES_SESSION_STORE, 'readwrite');
    tx.objectStore(ES_SESSION_STORE).clear();
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error('Nie udało się wyczyścić lokalnej sesji.'));
    tx.onabort = () => reject(tx.error || new Error('Czyszczenie lokalnej sesji zostało przerwane.'));
  });
}

function esSessionTrackWrite(promise) {
  const tracked = Promise.resolve(promise);
  esSessionPendingWrites.add(tracked);
  tracked.finally(() => esSessionPendingWrites.delete(tracked)).catch(() => {});
  return tracked;
}

async function esStoreSessionFile(key, file) {
  if (!file) return;
  try {
    await esSessionPut('media:' + key, {
      file,
      name: file.name || key,
      type: file.type || 'application/octet-stream',
      size: Number(file.size) || 0,
      lastModified: Number(file.lastModified) || Date.now()
    });
    esSessionStatus('Autozapis lokalny: zapisano ' + (file.name || key) + ' (' + fmtSize(file.size) + ').', 'good');
  } catch (error) {
    esSessionStatus('Nie udało się zachować pliku ' + (file.name || key) + ' po restarcie strony: ' + (error.message || error) + '. Zwolnij miejsce w telefonie i wybierz plik ponownie.', 'bad');
  }
}

function esFilesFromInput(input) {
  return Array.from(input?.files || []);
}

function esBindMediaPersistence() {
  const single = [
    ['videoInput', 'video', true],
    ['audioInput', 'audio', false],
    ['referenceVideoInput', 'reference', false]
  ];
  for (const [inputId, key, clearTiles] of single) {
    const input = document.getElementById(inputId);
    if (!input) continue;
    input.addEventListener('change', event => {
      if (esSessionRestoring) return;
      const file = event.target.files?.[0];
      if (!file) return;
      esSessionAutoSaveEnabled = true;
      if (clearTiles) {
        esSessionTrackWrite(esSessionDelete('media:tiles').catch(() => {}));
      }
      esSessionTrackWrite(esStoreSessionFile(key, file));
      esScheduleSessionSave();
    }, true);
  }

  const tileInput = document.getElementById('tileSourcesInput');
  tileInput?.addEventListener('change', event => {
    if (esSessionRestoring) return;
    const files = esFilesFromInput(event.target).slice(0, 3);
    esSessionAutoSaveEnabled = true;
    const task = files.length
      ? esSessionPut('media:tiles', files.map(file => ({
          file,
          name: file.name || 'video',
          type: file.type || 'video/*',
          size: Number(file.size) || 0,
          lastModified: Number(file.lastModified) || Date.now()
        }))).then(() => {
          esSessionStatus('Autozapis lokalny: zapisano również ' + files.length + ' dodatkowe filmy.', 'good');
        }).catch(error => {
          esSessionStatus('Nie udało się zachować dodatkowych filmów: ' + (error.message || error), 'bad');
        })
      : esSessionDelete('media:tiles');
    esSessionTrackWrite(task);
    esScheduleSessionSave();
  }, true);
}

function esSessionSnapshot() {
  let loadedPlan = false;
  try { loadedPlan = typeof canonicalPlan !== 'undefined' && !!canonicalPlan; } catch (_) {}
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    projectName: document.getElementById('projectName')?.value || 'EDIT STUDIO',
    planText: document.getElementById('planBox')?.value || '',
    planLoaded: loadedPlan,
    promptText: document.getElementById('promptBox')?.value || '',
    generatedPromptText: typeof generatedPromptText === 'string' ? generatedPromptText : '',
    generatedPromptVersion: typeof ES_GEMINI_PROMPT_VERSION !== 'undefined' ? ES_GEMINI_PROMPT_VERSION : '',
    settings: {
      resolution: document.getElementById('resolution')?.value || '720',
      fps: document.getElementById('fps')?.value || '30',
      fit: document.getElementById('fit')?.value || 'cover',
      cameraTracking: !!document.getElementById('cameraTracking')?.checked,
      snapBeats: !!document.getElementById('snapBeats')?.checked
    }
  };
}

async function esSaveSessionNow() {
  if (!esSessionAutoSaveEnabled || esSessionRestoring) return;
  try {
    await Promise.all([...esSessionPendingWrites]);
    await esSessionPut('session', esSessionSnapshot());
  } catch (error) {
    esSessionStatus('Nie udało się zapisać stanu projektu: ' + (error.message || error), 'bad');
  }
}

function esScheduleSessionSave() {
  if (!esSessionAutoSaveEnabled || esSessionRestoring) return;
  clearTimeout(esSessionSaveTimer);
  esSessionSaveTimer = setTimeout(() => {
    esSaveSessionNow().catch(error => esSessionStatus('Błąd autozapisu: ' + (error.message || error), 'bad'));
  }, 300);
}

function esBindStatePersistence() {
  for (const id of ['projectName', 'planBox', 'promptBox']) {
    const node = document.getElementById(id);
    node?.addEventListener('input', esScheduleSessionSave);
    node?.addEventListener('change', esScheduleSessionSave);
  }
  for (const id of ['resolution', 'fps', 'fit', 'cameraTracking', 'snapBeats']) {
    document.getElementById(id)?.addEventListener('change', esScheduleSessionSave);
  }
  document.getElementById('clearAllProjectBtn')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const confirmed = window.confirm('Wyczyścić CAŁY EDIT STUDIO w tej przeglądarce? Usunięte zostaną bieżące media, plan, prompt, eksport, lokalna sesja i wszystkie zapisane projekty. Tej operacji nie można cofnąć.');
    if (!confirmed) return;
    button.disabled = true;
    esSessionRestoring = true;
    clearTimeout(esSessionSaveTimer);
    try {
      if (typeof window.EDIT_STUDIO_RESET_ALL !== 'function')
        throw new Error('Funkcja czyszczenia projektu nie została załadowana. Odśwież stronę i spróbuj ponownie.');
      await window.EDIT_STUDIO_RESET_ALL();
      await Promise.all([...esSessionPendingWrites].map(write => write.catch(() => {})));
      await esSessionClearAll();
      esSessionAutoSaveEnabled = false;
      esSessionStatus('Wyczyszczono wszystko: bieżący projekt, media, prompt i zapisane projekty. Wybierz nowe pliki, aby rozpocząć od początku.', 'good');
    } catch (error) {
      esSessionAutoSaveEnabled = true;
      esSessionStatus('Nie udało się w pełni wyczyścić projektu: ' + (error.message || error), 'bad');
    } finally {
      esSessionRestoring = false;
      button.disabled = false;
    }
  });
  window.addEventListener('pagehide', () => {
    if (esSessionAutoSaveEnabled && !esSessionRestoring) {
      esSaveSessionNow().catch(() => {});
    }
  });
}

function esRebuildFile(record) {
  if (!record?.file) return null;
  if (typeof File !== 'undefined' && record.file instanceof File) return record.file;
  if (record.file instanceof Blob) {
    return new File([record.file], record.name || 'restored-media', {
      type: record.type || record.file.type || 'application/octet-stream',
      lastModified: record.lastModified || Date.now()
    });
  }
  return null;
}

function esDispatchFiles(inputId, files) {
  const input = document.getElementById(inputId);
  if (!input || !files?.length) throw new Error('Nie znaleziono pola importu: ' + inputId);
  if (typeof DataTransfer === 'undefined') throw new Error('Ta wersja przeglądarki nie obsługuje automatycznego przywracania wyboru plików.');
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function esWaitFor(predicate, timeoutMs, description) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if (predicate()) return true; } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Przekroczono czas przywracania: ' + description + '.');
}

async function esRestoreSession() {
  const session = await esSessionGet('session');
  const videoRecord = await esSessionGet('media:video');
  const audioRecord = await esSessionGet('media:audio');
  const referenceRecord = await esSessionGet('media:reference');
  const tileRecords = await esSessionGet('media:tiles');
  const video = esRebuildFile(videoRecord);
  const audio = esRebuildFile(audioRecord);
  const reference = esRebuildFile(referenceRecord);
  const tiles = Array.isArray(tileRecords) ? tileRecords.map(esRebuildFile).filter(Boolean) : [];
  const hasAnything = !!(session || video || audio || reference || tiles.length);
  if (!hasAnything) {
    esSessionStatus('Autozapis lokalny jest aktywny. Wybrane media i plan będą zachowane po przejściu do Gemini.', 'good');
    return;
  }

  esSessionRestoring = true;
  esSessionStatus('Odtwarzam poprzednią sesję i lokalne pliki…', '');
  try {
    const settings = session?.settings || {};
    if (settings.resolution) document.getElementById('resolution').value = String(settings.resolution);
    if (settings.fps) document.getElementById('fps').value = String(settings.fps);
    if (settings.fit) document.getElementById('fit').value = settings.fit;
    if (typeof settings.cameraTracking === 'boolean') document.getElementById('cameraTracking').checked = settings.cameraTracking;
    if (typeof settings.snapBeats === 'boolean') document.getElementById('snapBeats').checked = settings.snapBeats;

    if (video) {
      document.getElementById('mediaMessage').textContent = 'Odtwarzam zapisany film z pamięci telefonu…';
      esDispatchFiles('videoInput', [video]);
      await esWaitFor(() => !!videoReady, 120000, 'dekoder głównego filmu');
    }
    if (audio) {
      esDispatchFiles('audioInput', [audio]);
      await esWaitFor(() => !!audioReady, 60000, 'wczytanie muzyki');
    }
    if (reference) esDispatchFiles('referenceVideoInput', [reference]);
    if (tiles.length && videoReady) {
      await importAdditionalTileSources(tiles);
    }

    if (session) {
      document.getElementById('projectName').value = session.projectName || 'EDIT STUDIO';
      document.getElementById('planBox').value = session.planText || '';
      const currentPromptVersion = typeof ES_GEMINI_PROMPT_VERSION !== 'undefined' ? ES_GEMINI_PROMPT_VERSION : '';
      const savedPromptIsCurrent = !!(currentPromptVersion && session.generatedPromptVersion === currentPromptVersion);
      esSessionPromptOutdated = !!((session.generatedPromptText || session.promptText) && !savedPromptIsCurrent);
      document.getElementById('promptBox').value = savedPromptIsCurrent ? (session.promptText || '') : '';
      esSessionPendingPrompt = savedPromptIsCurrent ? (session.generatedPromptText || '') : '';
    }

    if (session?.planLoaded && session.planText && videoReady && audioReady) {
      try {
        await parsePlan();
      } catch (error) {
        esSessionStatus('Media przywrócone, ale zapisany plan wymaga ponownego wczytania: ' + (error.message || error), 'warn');
      }
    }

    if (esSessionPendingPrompt) {
      try {
        await esWaitFor(() => !!(audioDiagnostics && decodedAudioCache?.sampleRate), 120000, 'ponowna analiza muzyki');
        if (esSessionPendingPrompt) {
          generatedPromptText = esSessionPendingPrompt;
          document.getElementById('promptBox').value = esSessionPendingPrompt;
          generatedPromptSignature = getPromptInputSignature();
          esSessionPendingPrompt = '';
          updateGeminiPackageState();
        }
      } catch (_) {
        generatedPromptText = '';
        generatedPromptSignature = '';
        esSessionStatus('Filmy i audio przywrócono. Prompt jest widoczny, ale wygeneruj go ponownie, aby PDF był dopasowany do aktualnej analizy.', 'warn');
      }
    }

    if (typeof switchTab === 'function') switchTab('studio');
    if (typeof updateReadyState === 'function') updateReadyState();
    if (typeof updateReadyPlan === 'function') updateReadyPlan();
    if (typeof updateGeminiPackageState === 'function') updateGeminiPackageState();
    esSessionStatus(
      esSessionPromptOutdated
        ? 'Przywrócono film i muzykę. Stary prompt Gemini został unieważniony po aktualizacji reżysera. Kliknij „Generuj prompt”, a potem pobierz nowy PDF. Nie trzeba ponownie wybierać mediów.'
        : 'Przywrócono sesję: ' + (video ? 'film' : 'bez filmu') + ', ' +
          (audio ? 'muzyka' : 'bez muzyki') + (tiles.length ? ', ' + tiles.length + ' dodatkowe filmy' : '') +
          '. Możesz kontynuować bez ponownego wybierania plików.',
      esSessionPromptOutdated ? 'warn' : 'good'
    );
    esSessionRestoring = false;
    await esSaveSessionNow();
  } catch (error) {
    esSessionRestoring = false;
    esSessionStatus('Nie udało się w pełni przywrócić sesji: ' + (error.message || error) + '. Pliki nie zostały usunięte z lokalnej kopii.', 'warn');
  }
}

window.EDIT_STUDIO_SESSION_SAVE = esScheduleSessionSave;
window.EDIT_STUDIO_SESSION_AUDIO_ANALYSED = () => {
  if (!esSessionPendingPrompt) return;
  try {
    generatedPromptText = esSessionPendingPrompt;
    document.getElementById('promptBox').value = esSessionPendingPrompt;
    generatedPromptSignature = getPromptInputSignature();
    esSessionPendingPrompt = '';
    updateGeminiPackageState();
    esScheduleSessionSave();
  } catch (_) {}
};

esBindMediaPersistence();
esBindStatePersistence();

(async () => {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist().catch(() => false);
    await esRestoreSession();
  } catch (error) {
    esSessionStatus('Autozapis lokalny nie jest dostępny: ' + (error.message || error), 'warn');
  }
})();
