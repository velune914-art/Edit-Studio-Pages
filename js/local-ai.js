(() => {
  'use strict';

  const MODEL_ID = 'onnx-community/LFM2.5-350M-ONNX';
  const $ = id => document.getElementById(id);
  const allowedCodes = new Set([
    'REPEATED_SOURCE_RANGE','VERY_SHORT_SHOT','LONG_SHOT_WITHOUT_ACTION',
    'NARRATIVE_RHYTHM_RISK','UNUSED_OBSERVATION','MUSIC_ANCHOR_UNCLEAR',
    'LIMITED_SOURCE_COVERAGE','SHOT_ORDER_RISK','DURATION_TARGET_MISMATCH'
  ]);
  const labels = {
    REPEATED_SOURCE_RANGE: 'Powtarzające się zakresy źródłowe',
    VERY_SHORT_SHOT: 'Bardzo krótkie ujęcie',
    LONG_SHOT_WITHOUT_ACTION: 'Długie ujęcie bez opisanej akcji',
    NARRATIVE_RHYTHM_RISK: 'Możliwe ryzyko rytmu narracji',
    UNUSED_OBSERVATION: 'Scena bez wykorzystania w montażu',
    MUSIC_ANCHOR_UNCLEAR: 'Niejasne odniesienie do muzyki',
    LIMITED_SOURCE_COVERAGE: 'Ograniczone wykorzystanie źródła',
    SHOT_ORDER_RISK: 'Możliwe ryzyko kolejności ujęć',
    DURATION_TARGET_MISMATCH: 'Długość różni się od celu reżyserskiego'
  };
  const descriptions = {
    REPEATED_SOURCE_RANGE: 'Te same zakresy źródłowe są używane ponownie. Powtórzenie może być celowe, ale warto sprawdzić, czy wnosi wartość.',
    VERY_SHORT_SHOT: 'Jedno z ujęć jest bardzo krótkie. Sprawdź czy akcja pozostaje czytelna w podglądzie.',
    LONG_SHOT_WITHOUT_ACTION: 'Opis długiego ujęcia nie zawiera wyraźnej akcji. Może to być świadoma pauza, więc nie zmieniaj go automatycznie.',
    NARRATIVE_RHYTHM_RISK: 'Na podstawie samych metadanych model nie jest pewien, czy rytm ujęć wspiera zamierzony rozwój filmu.',
    UNUSED_OBSERVATION: 'W analizie znajduje się scena, do której nie odwołuje się żadne ujęcie reżyserskie.',
    MUSIC_ANCHOR_UNCLEAR: 'Opisane kotwice muzyczne nie tworzą oczywistego odniesienia do wybranego montażu.',
    LIMITED_SOURCE_COVERAGE: 'Montaż korzysta z ograniczonego fragmentu materiału źródłowego.',
    SHOT_ORDER_RISK: 'Powiązania między opisami scen a kolejnością klipów mogą wymagać dodatkowego sprawdzenia.',
    DURATION_TARGET_MISMATCH: 'Rzeczywista długość montażu różni się od zadeklarowanego celu reżyserskiego.'
  };

  let worker = null;
  let sequence = 0;
  let loadedMode = null;
  let deviceChecked = false;
  let webGpuAvailable = false;
  const pending = new Map();

  function setStatus(message, type = '') {
    const node = $('localAiStatus');
    if (!node) return;
    node.textContent = message;
    node.className = 'message' + (type ? ' ' + type : '');
  }

  function setProgress(value) {
    const bar = $('localAiProgressFill');
    if (!bar) return;
    const percent = Math.max(0, Math.min(100, Number(value) || 0));
    bar.style.width = percent.toFixed(1) + '%';
  }

  function enablePlanReview() {
    const ready = Boolean(window.EDIT_STUDIO_CANONICAL_PLAN_READY && loadedMode && worker);
    const button = $('localAiReviewBtn');
    if (button) button.disabled = !ready;
  }

  function ensureWorker() {
    if (worker) return worker;
    if (!('Worker' in window)) throw new Error('Ta przeglądarka nie obsługuje Web Worker.');
    worker = new Worker('./js/local-ai-worker.js', { type: 'module', name: 'EDIT-STUDIO-LOCAL-AI' });
    worker.addEventListener('message', handleWorkerMessage);
    worker.addEventListener('error', event => {
      const error = new Error(event.message || 'Lokalny model przerwał działanie w Web Worker.');
      for (const job of pending.values()) job.reject(error);
      pending.clear();
      worker?.terminate();
      worker = null;
      loadedMode = null;
      enablePlanReview();
      setStatus(error.message + ' Podstawowy Plan Doctor nadal działa bez modelu.', 'bad');
    });
    return worker;
  }

  function handleWorkerMessage(event) {
    const message = event.data || {};
    const job = pending.get(message.id);
    if (!job) return;
    if (message.type === 'status') {
      setStatus(message.message || 'Praca lokalnego modelu…', 'warn');
      return;
    }
    if (message.type === 'progress') {
      const progress = message.progress;
      const label = message.name || 'model';
      if (Number.isFinite(progress)) {
        setProgress(progress);
        setStatus('Pobieranie / inicjalizacja: ' + label + ' · ' + progress.toFixed(0) + '%', 'warn');
      } else {
        setStatus('Pobieranie / inicjalizacja: ' + label, 'warn');
      }
      return;
    }
    if (message.type === 'loaded') {
      loadedMode = message.mode;
      setProgress(100);
      enablePlanReview();
      job.resolve(message);
      pending.delete(message.id);
      setStatus(
        (message.mode === 'webgpu' ? 'Model gotowy: WebGPU.' : 'Model gotowy: WASM/CPU. Działanie może być wolniejsze.') +
        ' Recenzja analizuje wyłącznie opisowy JSON, nie film ani audio.',
        'good'
      );
      return;
    }
    if (message.type === 'result') {
      job.resolve(message);
      pending.delete(message.id);
      return;
    }
    if (message.type === 'disposed') {
      job.resolve(message);
      pending.delete(message.id);
      return;
    }
    if (message.type === 'error') {
      job.reject(new Error(message.message || 'Lokalny model zgłosił błąd.'));
      pending.delete(message.id);
    }
  }

  function sendJob(type, data = {}) {
    const currentWorker = ensureWorker();
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Lokalny model nie odpowiedział w wyznaczonym czasie.'));
      }, type === 'load' ? 20 * 60 * 1000 : 5 * 60 * 1000);
      pending.set(id, {
        resolve: value => { clearTimeout(timeout); resolve(value); },
        reject: error => { clearTimeout(timeout); reject(error); }
      });
      currentWorker.postMessage({ id, type, ...data });
    });
  }

  async function checkDevice() {
    const check = $('localAiCheckBtn');
    if (check) check.disabled = true;
    setProgress(0);
    setStatus('Sprawdzam obsługę WebGPU i możliwości przeglądarki…', 'warn');
    try {
      deviceChecked = true;
      webGpuAvailable = false;
      let adapter = null;
      if (window.isSecureContext && navigator.gpu?.requestAdapter) {
        try {
          adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
        } catch (_) {
          adapter = null;
        }
      }
      webGpuAvailable = Boolean(adapter);
      const memory = Number(navigator.deviceMemory);
      const memoryText = Number.isFinite(memory) && memory > 0 ? ' Wykryta pamięć urządzenia: około ' + memory + ' GB.' : '';
      const gpuLoad = $('localAiLoadBtn');
      const cpuLoad = $('localAiCpuBtn');
      if (gpuLoad) gpuLoad.disabled = !webGpuAvailable || Boolean(loadedMode);
      if (cpuLoad) cpuLoad.disabled = Boolean(loadedMode);
      if (webGpuAvailable) {
        setStatus('WebGPU jest dostępne. Zalecany jest tryb GPU. Pierwsze pobranie modelu to około 250 MB wag i dodatkowe pliki runtime.' + memoryText, 'good');
      } else if (!window.isSecureContext) {
        setStatus('Przeglądarka nie zgłasza bezpiecznego kontekstu HTTPS. Lokalny model wymaga HTTPS. Plan Doctor działa normalnie bez AI.' + memoryText, 'warn');
      } else {
        setStatus('WebGPU nie jest dostępne. Możesz spróbować wolniejszego trybu WASM/CPU, ale może mocniej obciążać telefon. Plan Doctor działa bez modelu.' + memoryText, 'warn');
      }
    } catch (error) {
      setStatus('Nie udało się sprawdzić urządzenia: ' + (error.message || String(error)), 'bad');
    } finally {
      if (check) check.disabled = false;
    }
  }

  async function loadModel(mode) {
    if (loadedMode) {
      setStatus('Model jest już załadowany (' + loadedMode + ').', 'good');
      enablePlanReview();
      return;
    }
    const gpuButton = $('localAiLoadBtn');
    const cpuButton = $('localAiCpuBtn');
    if (gpuButton) gpuButton.disabled = true;
    if (cpuButton) cpuButton.disabled = true;
    setProgress(0);
    try {
      const result = await sendJob('load', { mode });
      loadedMode = result.mode;
      if (gpuButton) gpuButton.disabled = true;
      if (cpuButton) cpuButton.disabled = true;
      enablePlanReview();
    } catch (error) {
      if (gpuButton) gpuButton.disabled = !webGpuAvailable;
      if (cpuButton) cpuButton.disabled = false;
      loadedMode = null;
      setProgress(0);
      setStatus('Nie udało się uruchomić lokalnego modelu: ' + (error.message || String(error)) + ' Nic nie zostało wysłane do API. Możesz dalej używać deterministycznego Plan Doctor.', 'bad');
    }
  }

  function parseJsonOutput(raw) {
    const text = String(raw || '').trim();
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('Model nie zwrócił obiektu JSON.');
    return JSON.parse(text.slice(start, end + 1));
  }

  function normalizeReview(raw) {
    const parsed = parseJsonOutput(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Nieprawidłowy format recenzji AI.');
    const risks = Array.isArray(parsed.risks) ? parsed.risks : [];
    const safeRisks = risks.filter(item => item && allowedCodes.has(item.code)).slice(0, 5).map(item => ({
      code: item.code,
      severity: ['low','medium','high'].includes(item.severity) ? item.severity : 'low',
      path: String(item.path || '').slice(0, 100),
      clip_ids: Array.isArray(item.clip_ids) ? item.clip_ids.filter(x => typeof x === 'string').slice(0, 4) : []
    }));
    return {
      status: safeRisks.length ? 'review' : 'ok',
      risks: safeRisks,
      model: MODEL_ID,
      mode: loadedMode,
      reviewedAt: new Date().toISOString(),
      scope: 'metadata_only_no_source_media'
    };
  }

  function renderReview(review) {
    const host = $('localAiReport');
    if (!host) return;
    host.replaceChildren();
    const header = document.createElement('div');
    header.className = 'tiny';
    header.textContent = review.risks.length
      ? 'Lokalna recenzja znalazła ' + review.risks.length + ' potencjalnych ryzyk. To sugestie, nie błędy walidatora.'
      : 'Nie wykryto wyraźnych ryzyk w metadanych. To nie jest dowód jakości filmu.';
    host.appendChild(header);
    if (!review.risks.length) return;
    const list = document.createElement('div');
    list.className = 'ai-risk-list';
    for (const risk of review.risks) {
      const card = document.createElement('div');
      card.className = 'ai-risk';
      card.dataset.severity = risk.severity;
      const title = document.createElement('strong');
      title.textContent = (labels[risk.code] || 'Uwaga recenzji AI') + ' · ' + risk.severity.toUpperCase();
      const description = document.createElement('p');
      description.textContent = descriptions[risk.code] || 'Sugestia do ręcznej oceny.';
      card.append(title, description);
      if (risk.path || risk.clip_ids.length) {
        const path = document.createElement('p');
        path.textContent = [risk.path, risk.clip_ids.join(', ')].filter(Boolean).join(' · ');
        card.appendChild(path);
      }
      list.appendChild(card);
    }
    host.appendChild(list);
  }

  async function reviewPlan() {
    const button = $('localAiReviewBtn');
    if (!loadedMode || !worker) {
      setStatus('Najpierw pobierz i uruchom model lokalny.', 'warn');
      return;
    }
    if (!window.EDIT_STUDIO_CANONICAL_PLAN_READY) {
      setStatus('Najpierw poprawnie wczytaj i skompiluj plan Gemini V5.', 'warn');
      return;
    }
    if (button) { button.disabled = true; button.textContent = 'Analizuję plan…'; }
    try {
      const context = window.EDIT_STUDIO_GET_LOCAL_AI_CONTEXT?.();
      if (!context) throw new Error('Nie udało się przygotować bezpiecznego pakietu metadanych.');
      const result = await sendJob('review', { context });
      const review = normalizeReview(result.text);
      window.EDIT_STUDIO_LOCAL_AI_REVIEW = review;
      renderReview(review);
      setStatus('Lokalna recenzja zakończona. Plan nie został zmieniony; walidator V5 pozostaje źródłem prawdy.', 'good');
      window.dispatchEvent(new CustomEvent('EDIT_STUDIO_LOCAL_AI_REVIEW_UPDATED'));
    } catch (error) {
      setStatus('Recenzja AI nie powiodła się: ' + (error.message || String(error)) + ' Plan i lokalny edytor pozostają dostępne.', 'bad');
    } finally {
      if (button) { button.disabled = !Boolean(loadedMode && window.EDIT_STUDIO_CANONICAL_PLAN_READY); button.textContent = 'Sprawdź plan AI'; }
    }
  }

  function init() {
    $('localAiCheckBtn')?.addEventListener('click', checkDevice);
    $('localAiLoadBtn')?.addEventListener('click', () => loadModel('webgpu'));
    $('localAiCpuBtn')?.addEventListener('click', () => loadModel('wasm'));
    $('localAiReviewBtn')?.addEventListener('click', reviewPlan);
    window.addEventListener('EDIT_STUDIO_PLAN_READY', enablePlanReview);
    window.addEventListener('EDIT_STUDIO_PLAN_INVALID', enablePlanReview);
    enablePlanReview();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else init();

  window.EDIT_STUDIO_LOCAL_AI = {
    checkDevice,
    loadModel,
    reviewPlan,
    get status() {
      return { loaded: Boolean(loadedMode), mode: loadedMode, webGpuAvailable, deviceChecked };
    }
  };
})();
