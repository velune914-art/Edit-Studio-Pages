/* EDIT STUDIO Local AI worker
 * No API key, no provider account, no media upload.
 * Model weights are downloaded from the public Hugging Face model repository
 * on explicit user action and cached by Transformers.js in the browser.
 */
const TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';
const MODEL_ID = 'onnx-community/LFM2.5-350M-ONNX';
let generator = null;
let activeMode = null;
let loadPromise = null;

function send(id, type, data = {}) {
  self.postMessage({ id, type, ...data });
}

function progressMessage(info) {
  const name = info?.file || info?.name || info?.status || 'model';
  let progress = null;
  if (Number.isFinite(info?.progress)) progress = Math.max(0, Math.min(100, info.progress));
  else if (Number.isFinite(info?.loaded) && Number.isFinite(info?.total) && info.total > 0) {
    progress = Math.max(0, Math.min(100, 100 * info.loaded / info.total));
  }
  return { name: String(name).slice(0, 100), progress };
}

async function loadModel(id, mode) {
  if (generator && activeMode === mode) {
    send(id, 'loaded', { mode, cached: true, model: MODEL_ID });
    return;
  }
  if (loadPromise) {
    await loadPromise;
    if (generator && activeMode === mode) {
      send(id, 'loaded', { mode, cached: true, model: MODEL_ID });
      return;
    }
  }

  loadPromise = (async () => {
    send(id, 'status', { message: 'Ładowanie silnika Transformers.js…' });
    const { pipeline, env } = await import(TRANSFORMERS_URL);
    env.useBrowserCache = true;
    env.allowRemoteModels = true;
    env.allowLocalModels = false;
    // Keep CPU side work conservative on mobile devices.
    if (env.backends?.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1;

    const options = {
      dtype: 'q4',
      progress_callback: info => send(id, 'progress', progressMessage(info))
    };
    if (mode === 'webgpu') options.device = 'webgpu';

    send(id, 'status', {
      message: mode === 'webgpu'
        ? 'Pobieranie modelu i inicjalizacja WebGPU. Pierwsze uruchomienie może pobrać około 250 MB wag.'
        : 'Pobieranie modelu i inicjalizacja WASM/CPU. To może działać wolniej i bardziej obciążać telefon.'
    });
    generator = await pipeline('text-generation', MODEL_ID, options);
    activeMode = mode;
  })();

  try {
    await loadPromise;
    send(id, 'loaded', { mode, cached: false, model: MODEL_ID });
  } finally {
    loadPromise = null;
  }
}

function extractAssistantText(output) {
  const generated = output?.[0]?.generated_text;
  if (Array.isArray(generated)) {
    const assistant = [...generated].reverse().find(item => item?.role === 'assistant');
    return String(assistant?.content || '');
  }
  return String(generated || '');
}

async function reviewPlan(id, context) {
  if (!generator) throw new Error('Model lokalny nie został jeszcze załadowany.');
  const compact = JSON.stringify(context || {});
  if (compact.length > 12000) throw new Error('Pakiet danych do recenzji jest zbyt duży.');
  const messages = [
    {
      role: 'system',
      content: [
        'You are a cautious editorial metadata reviewer for a video-editing timeline.',
        'You have NOT seen the source video or listened to the source audio. Never claim that you have.',
        'Review only the supplied JSON metadata. Do not repair or rewrite the plan.',
        'Return exactly one JSON object and no markdown or prose.',
        'Schema: {"status":"ok"|"review","risks":[{"code":"CODE","severity":"low"|"medium"|"high","path":"optional.path","clip_ids":["optional-id"]}]}',
        'Allowed codes only: REPEATED_SOURCE_RANGE, VERY_SHORT_SHOT, LONG_SHOT_WITHOUT_ACTION, NARRATIVE_RHYTHM_RISK, UNUSED_OBSERVATION, MUSIC_ANCHOR_UNCLEAR, LIMITED_SOURCE_COVERAGE, SHOT_ORDER_RISK, DURATION_TARGET_MISMATCH.',
        'Only report a risk when the supplied metadata supports it. Do not infer visual quality, emotion, or music sound from timestamps alone.',
        'Use at most 5 risks. If uncertain, return {"status":"ok","risks":[]}.'
      ].join(' ')
    },
    { role: 'user', content: 'Review this plan metadata only. Return the required JSON object:\n' + compact }
  ];
  const result = await generator(messages, {
    max_new_tokens: 180,
    do_sample: false,
    temperature: 0.1,
    repetition_penalty: 1.05
  });
  const text = extractAssistantText(result);
  send(id, 'result', { text });
}

self.onmessage = async event => {
  const message = event.data || {};
  const id = message.id;
  try {
    if (message.type === 'load') {
      await loadModel(id, message.mode === 'webgpu' ? 'webgpu' : 'wasm');
      return;
    }
    if (message.type === 'review') {
      await reviewPlan(id, message.context);
      return;
    }
    if (message.type === 'dispose') {
      generator = null;
      activeMode = null;
      send(id, 'disposed');
    }
  } catch (error) {
    send(id, 'error', { message: String(error?.message || error || 'Nieznany błąd modelu').slice(0, 500) });
  }
};
