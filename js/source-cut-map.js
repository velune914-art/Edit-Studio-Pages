(function (root) {
  'use strict';

  const DEFAULTS = Object.freeze({
    sampleHz: 4,
    maxSamples: 360,
    width: 64,
    gridColumns: 8,
    gridRows: 4,
    minThreshold: 0.22,
    madMultiplier: 2.5,
    maxThreshold: 0.68,
    maxPromptCuts: 120
  });

  function median(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function signatureFromPixels(data, width, height, gridColumns = 8, gridRows = 4) {
    if (!data || !Number.isInteger(width) || !Number.isInteger(height) ||
        width < gridColumns || height < gridRows || data.length < width * height * 4) {
      throw new Error('Nieprawidłowe dane klatki do analizy cięć.');
    }

    const features = new Float32Array(gridColumns * gridRows * 3);
    const histogram = new Float32Array(16);
    let globalPixels = 0;

    for (let gy = 0; gy < gridRows; gy += 1) {
      const y0 = Math.floor(gy * height / gridRows);
      const y1 = Math.max(y0 + 1, Math.floor((gy + 1) * height / gridRows));
      for (let gx = 0; gx < gridColumns; gx += 1) {
        const x0 = Math.floor(gx * width / gridColumns);
        const x1 = Math.max(x0 + 1, Math.floor((gx + 1) * width / gridColumns));
        let sumY = 0;
        let sumRG = 0;
        let sumBG = 0;
        let count = 0;

        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const offset = (y * width + x) * 4;
            const r = data[offset];
            const g = data[offset + 1];
            const b = data[offset + 2];
            const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            sumY += luminance;
            sumRG += r - g;
            sumBG += b - g;
            histogram[Math.min(15, Math.floor(luminance / 16))] += 1;
            count += 1;
            globalPixels += 1;
          }
        }

        const index = (gy * gridColumns + gx) * 3;
        features[index] = sumY / Math.max(1, count) / 255;
        features[index + 1] = sumRG / Math.max(1, count) / 255;
        features[index + 2] = sumBG / Math.max(1, count) / 255;
      }
    }

    if (globalPixels > 0) {
      for (let i = 0; i < histogram.length; i += 1) histogram[i] /= globalPixels;
    }
    return { features, histogram };
  }

  function signatureFromCanvas(canvas, gridColumns = 8, gridRows = 4) {
    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new Error('Dekoder nie zwrócił prawidłowej klatki obrazu.');
    }
    let context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) context = canvas.getContext('2d');
    if (!context || typeof context.getImageData !== 'function') {
      throw new Error('Nie można odczytać pikseli klatki źródłowej.');
    }
    const width = Number(canvas.width) || 0;
    const height = Number(canvas.height) || 0;
    const image = context.getImageData(0, 0, width, height);
    return signatureFromPixels(image.data, width, height, gridColumns, gridRows);
  }

  function frameChangeScore(a, b) {
    if (!a || !b || !a.features || !b.features ||
        a.features.length !== b.features.length ||
        !a.histogram || !b.histogram ||
        a.histogram.length !== b.histogram.length) return 0;

    let lumaDelta = 0;
    let chromaDelta = 0;
    const cellCount = a.features.length / 3;
    for (let i = 0; i < a.features.length; i += 3) {
      lumaDelta += Math.abs(a.features[i] - b.features[i]);
      chromaDelta += (Math.abs(a.features[i + 1] - b.features[i + 1]) +
        Math.abs(a.features[i + 2] - b.features[i + 2])) / 2;
    }
    lumaDelta /= Math.max(1, cellCount);
    chromaDelta /= Math.max(1, cellCount);

    let histogramDelta = 0;
    for (let i = 0; i < a.histogram.length; i += 1) {
      histogramDelta += Math.abs(a.histogram[i] - b.histogram[i]);
    }
    histogramDelta /= 2;

    return Math.max(0, Math.min(1,
      0.62 * lumaDelta + 0.23 * chromaDelta + 0.15 * histogramDelta
    ));
  }

  function detectCutCandidates(samples, options = {}) {
    const settings = { ...DEFAULTS, ...options };
    const valid = (Array.isArray(samples) ? samples : [])
      .filter(sample => sample && Number.isFinite(sample.time) && sample.signature)
      .sort((a, b) => a.time - b.time);
    if (valid.length < 3) {
      return {
        candidates: [],
        threshold: settings.minThreshold,
        sampleCount: valid.length,
        medianChange: 0
      };
    }

    const changes = [];
    for (let i = 1; i < valid.length; i += 1) {
      changes.push({
        index: i,
        time: valid[i].time,
        score: frameChangeScore(valid[i - 1].signature, valid[i].signature)
      });
    }

    const values = changes.map(change => change.score);
    const baseline = median(values);
    const deviation = median(values.map(value => Math.abs(value - baseline)));
    const threshold = Math.min(
      settings.maxThreshold,
      Math.max(settings.minThreshold, baseline + Math.max(0.06, deviation * settings.madMultiplier))
    );

    const candidates = changes
      .filter(change => change.score >= threshold)
      .map(change => {
        // A one-sample flash can create two large deltas. Compare both sides
        // of the changed sample so the pair is marked ambiguous, not treated
        // as two certain editorial cuts.
        const beforeAfter = change.index + 1 < valid.length
          ? frameChangeScore(valid[change.index - 1].signature, valid[change.index + 1].signature)
          : null;
        const twoBeforeToCurrent = change.index > 1
          ? frameChangeScore(valid[change.index - 2].signature, valid[change.index].signature)
          : null;
        const transient =
          (Number.isFinite(beforeAfter) && beforeAfter < threshold * 0.62) ||
          (Number.isFinite(twoBeforeToCurrent) && twoBeforeToCurrent < threshold * 0.62);
        return {
          time: Number(change.time.toFixed(3)),
          score: Number(change.score.toFixed(3)),
          confidence: transient ? 'low' : (change.score >= threshold * 1.45 ? 'high' : 'medium'),
          review_note: transient ? 'possible_flash_or_very_short_shot' : 'possible_source_cut'
        };
      });

    return {
      candidates,
      threshold: Number(threshold.toFixed(3)),
      sampleCount: valid.length,
      medianChange: Number(baseline.toFixed(3))
    };
  }

  async function analyzeSourceCuts(args = {}) {
    const videoTrack = args.videoTrack;
    const MediaBunny = args.MediaBunny;
    const firstTimestamp = Number(args.firstTimestamp) || 0;
    const duration = Number(args.duration);
    const options = { ...DEFAULTS, ...(args.options || {}) };
    const signal = args.signal || null;
    const ABORTED = {};
    const abortPromise = signal ? new Promise(resolve => {
      if (signal.aborted) resolve(ABORTED);
      else signal.addEventListener('abort', () => resolve(ABORTED), { once: true });
    }) : null;
    const awaitWithAbort = promise => abortPromise
      ? Promise.race([promise, abortPromise]).then(value => {
          if (value === ABORTED) throw new Error('Analiza mapy cięć została przerwana po przekroczeniu limitu czasu.');
          return value;
        })
      : promise;

    if (!videoTrack || !MediaBunny || typeof MediaBunny.CanvasSink !== 'function' ||
        !Number.isFinite(duration) || duration <= 0) {
      throw new Error('Brakuje dekodera albo prawidłowej długości filmu do analizy cięć.');
    }
    if (typeof videoTrack.canDecode === 'function' && !(await awaitWithAbort(videoTrack.canDecode()))) {
      throw new Error('Film nie udostępnia dekodowalnej ścieżki wideo do analizy cięć.');
    }

    const interval = Math.max(1 / options.sampleHz, duration / options.maxSamples);
    const requested = [];
    for (let relative = 0; relative < duration; relative += interval) {
      requested.push(firstTimestamp + relative);
    }
    if (requested.length < 3) {
      throw new Error('Film jest zbyt krótki, aby zbudować mapę zmian ujęć.');
    }

    const sink = new MediaBunny.CanvasSink(videoTrack, {
      width: options.width,
      poolSize: 1
    });
    const samples = [];
    let processed = 0;
    const onProgress = typeof args.onProgress === 'function' ? args.onProgress : null;

    const addFrame = (wrapped, requestedTimestamp) => {
      processed += 1;
      if (wrapped && wrapped.canvas) {
        const signature = signatureFromCanvas(wrapped.canvas, options.gridColumns, options.gridRows);
        const absoluteTimestamp = Number(wrapped.timestamp);
        const time = Number.isFinite(absoluteTimestamp)
          ? absoluteTimestamp - firstTimestamp
          : requestedTimestamp - firstTimestamp;
        if (time >= -0.02 && time < duration + 0.02) {
          samples.push({ time: Math.max(0, Math.min(duration, time)), signature });
        }
      }
      if (onProgress && (processed === requested.length || processed % 18 === 0)) {
        onProgress({ processed, total: requested.length, ratio: processed / requested.length });
      }
    };

    if (typeof sink.canvasesAtTimestamps === 'function') {
      const iterator = sink.canvasesAtTimestamps(requested)[Symbol.asyncIterator]();
      let index = 0;
      try {
        while (true) {
          const step = await awaitWithAbort(iterator.next());
          if (step.done) break;
          addFrame(step.value, requested[index] ?? requested[requested.length - 1]);
          index += 1;
          // Yield regularly so the editor UI remains responsive on mid-range phones.
          if (index % 12 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
      } finally {
        if (signal?.aborted && typeof iterator.return === 'function') {
          Promise.resolve(iterator.return()).catch(() => {});
        }
      }
    } else if (typeof sink.getCanvas === 'function') {
      for (let i = 0; i < requested.length; i += 1) {
        const wrapped = await awaitWithAbort(sink.getCanvas(requested[i]));
        addFrame(wrapped, requested[i]);
        if ((i + 1) % 12 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
    } else {
      throw new Error('Wersja dekodera nie udostępnia odczytu klatek do analizy.');
    }
    if (signal?.aborted) throw new Error('Analiza mapy cięć została przerwana po przekroczeniu limitu czasu.');

    samples.sort((a, b) => a.time - b.time);
    const detected = detectCutCandidates(samples, options);
    const sampleHz = interval > 0 ? 1 / interval : 0;
    const candidates = detected.candidates.slice(0, options.maxPromptCuts);

    return {
      status: 'complete',
      method: 'local_low_resolution_frame_change_scan',
      duration: Number(duration.toFixed(3)),
      sample_hz: Number(sampleHz.toFixed(2)),
      sample_interval: Number(interval.toFixed(3)),
      sample_count: samples.length,
      candidate_count: detected.candidates.length,
      candidates,
      truncated: detected.candidates.length > candidates.length,
      threshold: detected.threshold,
      note: 'Przybliżona mapa lokalnych zmian obrazu. Kandydaci mogą obejmować błyski/ruch kamery; bardzo krótkie ujęcia mogą zostać pominięte. Nie są to klatka-po-klatce potwierdzone granice.'
    };
  }

  root.EDIT_STUDIO_SOURCE_CUT_MAP = Object.freeze({
    signatureFromPixels,
    signatureFromCanvas,
    frameChangeScore,
    detectCutCandidates,
    analyzeSourceCuts
  });
})(typeof globalThis !== 'undefined' ? globalThis : window);
