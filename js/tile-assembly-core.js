(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.EDIT_STUDIO_TILE_ASSEMBLY_CORE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const GRID_PRESETS = [
    { count: 4, cols: 2, rows: 2 },
    { count: 6, cols: 2, rows: 3 },
    { count: 8, cols: 2, rows: 4 },
    { count: 9, cols: 3, rows: 3 },
    { count: 10, cols: 2, rows: 5 },
    { count: 12, cols: 3, rows: 4 },
    { count: 15, cols: 3, rows: 5 },
    { count: 16, cols: 4, rows: 4 },
    { count: 18, cols: 3, rows: 6 },
    { count: 20, cols: 4, rows: 5 },
    { count: 24, cols: 4, rows: 6 },
    { count: 30, cols: 5, rows: 6 },
    { count: 36, cols: 6, rows: 6 }
  ];

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function getGridLayout(count) {
    const target = Number(count);
    const exact = GRID_PRESETS.find(item => item.count === target);
    if (!exact) throw new RangeError('Nieobsługiwana liczba kafelków: ' + count);
    return { ...exact };
  }

  function createTopDownRandomOrder(cols, rows, random) {
    const width = Number(cols), height = Number(rows);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new RangeError('Siatka musi mieć dodatnią liczbę kolumn i rzędów.');
    }
    const rng = typeof random === 'function' ? random : Math.random;
    const result = [];
    for (let row = 0; row < height; row++) {
      const columns = Array.from({ length: width }, (_, index) => index);
      for (let index = columns.length - 1; index > 0; index--) {
        const swap = Math.floor(clamp(Number(rng()) || 0, 0, 0.999999) * (index + 1));
        [columns[index], columns[swap]] = [columns[swap], columns[index]];
      }
      for (const col of columns) result.push({ col, row, order: result.length });
    }
    return result;
  }

  function detectSceneCount(width, height) {
    const w = Number(width), h = Number(height);
    if (!(w > 0 && h > 0)) return 1;
    const stripRatio = h / w;
    const frameRatio = 16 / 9;
    const candidate = Math.round(stripRatio / frameRatio);
    if (candidate < 2) return 1;
    const expected = candidate * frameRatio;
    const relativeError = Math.abs(stripRatio - expected) / expected;
    return relativeError <= 0.16 ? candidate : 1;
  }

  function percentile(values, fraction) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    const position = clamp(fraction, 0, 1) * (sorted.length - 1);
    const lower = Math.floor(position), upper = Math.ceil(position);
    const blend = position - lower;
    return sorted[lower] * (1 - blend) + sorted[upper] * blend;
  }

  function detectStrongEvents(bassEnergy, overallEnergy, stepSeconds, options) {
    const bass = Array.from(bassEnergy || [], value => Math.max(0, Number(value) || 0));
    const overall = Array.from(overallEnergy || [], value => Math.max(0, Number(value) || 0));
    const length = Math.min(bass.length, overall.length);
    const step = Number(stepSeconds);
    if (!length || !(step > 0)) return [];

    const low = bass.slice(0, length), full = overall.slice(0, length);
    const maxBass = Math.max(...low), maxFull = Math.max(...full);
    if (maxBass <= 1e-8 && maxFull <= 1e-8) return [];

    const bassThreshold = Math.max(percentile(low, 0.68), maxBass * 0.13);
    const fullThreshold = Math.max(percentile(full, 0.80), maxFull * 0.13);
    const minGap = Math.max(0.18, Number(options && options.minGapSeconds) || 0.34);
    const candidates = [];

    for (let index = 1; index < length - 1; index++) {
      const localBassPeak = low[index] >= low[index - 1] && low[index] >= low[index + 1];
      const localFullPeak = full[index] >= full[index - 1] && full[index] >= full[index + 1];
      if (!localBassPeak && !localFullPeak) continue;

      const bassNorm = maxBass > 0 ? low[index] / maxBass : 0;
      const fullNorm = maxFull > 0 ? full[index] / maxFull : 0;
      const qualifies = (localBassPeak && low[index] >= bassThreshold) ||
        (localFullPeak && full[index] >= fullThreshold);
      if (!qualifies) continue;

      candidates.push({
        time: (index + 0.5) * step,
        score: bassNorm * 0.64 + fullNorm * 0.36,
        bass: low[index],
        overall: full[index]
      });
    }

    candidates.sort((a, b) => a.time - b.time);
    const selected = [];
    for (const candidate of candidates) {
      const previous = selected[selected.length - 1];
      if (!previous || candidate.time - previous.time >= minGap) {
        selected.push(candidate);
      } else if (candidate.score > previous.score) {
        selected[selected.length - 1] = candidate;
      }
    }
    return selected;
  }

  function getPhaseBoundaries(speed) {
    const factor = clamp(Number(speed) || 1, 0.5, 1.8);
    const weights = [0.70 / factor, 0.12 / factor, 0.08, 0.07];
    const total = weights.reduce((sum, value) => sum + value, 0);
    const scaled = weights.map(value => value / total * 0.97);
    const assembleEnd = scaled[0];
    const expandEnd = assembleEnd + scaled[1];
    const holdEnd = expandEnd + scaled[2];
    return {
      assembleEnd,
      expandEnd,
      holdEnd,
      flashEnd: 0.97,
      blankEnd: 1
    };
  }

  function easeOutCubic(value) {
    const t = clamp(Number(value) || 0, 0, 1);
    return 1 - Math.pow(1 - t, 3);
  }

  return {
    GRID_PRESETS: GRID_PRESETS.map(item => ({ ...item })),
    clamp,
    getGridLayout,
    createTopDownRandomOrder,
    detectSceneCount,
    percentile,
    detectStrongEvents,
    getPhaseBoundaries,
    easeOutCubic
  };
});
