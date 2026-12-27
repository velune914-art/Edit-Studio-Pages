(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NikeStudioCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FPS = 30;
  const WIDTH = 1080;
  const HEIGHT = 1920;
  const MIN_DURATION_FRAMES = FPS * 15;
  const TRANSITIONS = Object.freeze(['cut', 'fade', 'flash-white', 'flash-red', 'wipe-left', 'wipe-right', 'wipe-up', 'wipe-down', 'split-panels', 'zoom-in', 'slide-up', 'mask-diagonal', 'mask-circle', 'mask-star', 'mask-x', 'mask-bars', 'smear-horizontal', 'smear-vertical']);
  const MASK_SHAPES = Object.freeze(['none', 'rectangle', 'rounded-rectangle', 'circle', 'diamond', 'star', 'x', 'torn']);
  const LOOKS = Object.freeze(['silver', 'cold-blue', 'red-black', 'monochrome', 'clean']);

  function clamp(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.min(max, Math.max(min, number));
  }

  function frameToSeconds(frame, fps = FPS) {
    return Math.max(0, Math.round(Number(frame) || 0)) / Math.max(1, Number(fps) || FPS);
  }

  function secondsToFrame(seconds, fps = FPS) {
    return Math.max(0, Math.round((Number(seconds) || 0) * Math.max(1, Number(fps) || FPS)));
  }

  function formatTime(frame, fps = FPS, withFrames = false) {
    const safeFrame = Math.max(0, Math.round(Number(frame) || 0));
    const totalSeconds = Math.floor(safeFrame / fps);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const frames = safeFrame % fps;
    const base = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    return withFrames ? `${base}:${String(frames).padStart(2, '0')}` : `${base}.${String(Math.floor((frames / fps) * 100)).padStart(2, '0')}`;
  }

  function createProject(overrides = {}) {
    const project = {
      schema: 'nike-air-max-project',
      version: 1,
      name: 'Nike Air Max Edit',
      fps: FPS,
      width: WIDTH,
      height: HEIGHT,
      durationFrames: MIN_DURATION_FRAMES,
      background: '#050608',
      look: 'silver',
      audioAssetId: null,
      audioOffsetMs: 0,
      layers: [],
      beatMarkersMs: [],
      textEvents: []
    };
    return normalizeProject({ ...project, ...overrides });
  }

  function normalizeLayer(input, index = 0) {
    const source = input && typeof input === 'object' ? input : {};
    const type = source.type === 'text' ? 'text' : (source.type === 'image' ? 'image' : 'video');
    const startFrame = Math.max(0, Math.round(Number(source.startFrame) || 0));
    const endFrame = Math.max(startFrame + 1, Math.round(Number(source.endFrame) || startFrame + FPS * 3));
    const transition = TRANSITIONS.includes(source.transitionIn) ? source.transitionIn : 'cut';
    return {
      id: String(source.id || `layer-${index + 1}`),
      type,
      assetId: source.assetId == null ? null : String(source.assetId),
      name: String(source.name || (type === 'text' ? 'Warstwa tekstowa' : `Warstwa ${index + 1}`)).slice(0, 100),
      startFrame,
      endFrame,
      sourceInMs: clamp(source.sourceInMs, 0, 60 * 60 * 1000),
      x: clamp(source.x == null ? 0.5 : source.x, -0.5, 1.5),
      y: clamp(source.y == null ? 0.5 : source.y, -0.5, 1.5),
      width: clamp(source.width == null ? 0.9 : source.width, 0.02, 2),
      height: clamp(source.height == null ? 0.9 : source.height, 0.02, 2),
      scale: clamp(source.scale == null ? 1 : source.scale, 0.1, 4),
      rotation: clamp(source.rotation, -360, 360),
      opacity: clamp(source.opacity == null ? 1 : source.opacity, 0, 1),
      fit: source.fit === 'contain' ? 'contain' : 'cover',
      look: LOOKS.includes(source.look) ? source.look : 'clean',
      transitionIn: transition,
      transitionFrames: Math.round(clamp(source.transitionFrames == null ? 8 : source.transitionFrames, 0, 90)),
      maskShape: MASK_SHAPES.includes(source.maskShape) ? source.maskShape : 'none',
      text: String(source.text || (type === 'text' ? 'NIKE AIR MAX' : '')).slice(0, 120),
      fontSize: Math.round(clamp(source.fontSize == null ? 112 : source.fontSize, 12, 360)),
      fontWeight: Math.round(clamp(source.fontWeight == null ? 900 : source.fontWeight, 300, 1000)),
      color: /^#[0-9a-f]{6}$/i.test(source.color || '') ? source.color : '#ffffff',
      strokeColor: /^#[0-9a-f]{6}$/i.test(source.strokeColor || '') ? source.strokeColor : '#050608',
      strokeWidth: clamp(source.strokeWidth, 0, 24),
      tracking: clamp(source.tracking, -8, 36),
      textAnimation: ['none', 'pop', 'slide-up', 'fade'].includes(source.textAnimation) ? source.textAnimation : 'pop',
      align: ['left', 'center', 'right'].includes(source.align) ? source.align : 'center',
      zIndex: Math.round(clamp(source.zIndex == null ? index : source.zIndex, -1000, 1000))
    };
  }

  function normalizeProject(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    const fps = FPS;
    const layers = Array.isArray(source.layers) ? source.layers.map(normalizeLayer) : [];
    const contentEnd = layers.reduce((max, layer) => Math.max(max, layer.endFrame), 0);
    const requestedDuration = Math.round(clamp(source.durationFrames == null ? MIN_DURATION_FRAMES : source.durationFrames, FPS, FPS * 60 * 10));
    const beatMarkersMs = Array.isArray(source.beatMarkersMs)
      ? source.beatMarkersMs.map(value => clamp(value, 0, 60 * 60 * 1000)).sort((a, b) => a - b).slice(0, 10000)
      : [];
    return {
      schema: 'nike-air-max-project',
      version: 1,
      name: String(source.name || 'Nike Air Max Edit').slice(0, 80),
      fps,
      width: WIDTH,
      height: HEIGHT,
      durationFrames: Math.max(MIN_DURATION_FRAMES, requestedDuration, contentEnd),
      background: /^#[0-9a-f]{6}$/i.test(source.background || '') ? source.background : '#050608',
      look: LOOKS.includes(source.look) ? source.look : 'silver',
      audioAssetId: source.audioAssetId == null ? null : String(source.audioAssetId),
      audioOffsetMs: clamp(source.audioOffsetMs, -60000, 60000),
      layers: layers.sort((a, b) => a.zIndex - b.zIndex || a.startFrame - b.startFrame),
      beatMarkersMs,
      textEvents: Array.isArray(source.textEvents) ? source.textEvents.slice(0, 2000) : []
    };
  }

  function isLayerActive(layer, frame) {
    return Boolean(layer) && frame >= layer.startFrame && frame < layer.endFrame;
  }

  function easeOutCubic(progress) {
    const p = clamp(progress, 0, 1);
    return 1 - Math.pow(1 - p, 3);
  }

  function layerEntryProgress(layer, frame) {
    if (!layer) return 1;
    const length = Math.max(0, Number(layer.transitionFrames) || 0);
    if (!length || layer.transitionIn === 'cut') return 1;
    return easeOutCubic((frame - layer.startFrame + 1) / length);
  }

  function getActiveLayers(project, frame) {
    const safe = Math.max(0, Math.round(Number(frame) || 0));
    return project.layers.filter(layer => isLayerActive(layer, safe)).sort((a, b) => a.zIndex - b.zIndex || a.startFrame - b.startFrame);
  }

  function projectDurationFrames(project) {
    const contentEnd = (project.layers || []).reduce((max, layer) => Math.max(max, Number(layer.endFrame) || 0), 0);
    return Math.max(MIN_DURATION_FRAMES, Number(project.durationFrames) || 0, contentEnd);
  }

  function transitionFlashOpacity(layer, frame) {
    if (!layer || !['flash-white', 'flash-red'].includes(layer.transitionIn)) return 0;
    const length = Math.max(1, layer.transitionFrames || 8);
    const elapsed = frame - layer.startFrame;
    if (elapsed < 0 || elapsed >= length) return 0;
    const p = clamp(elapsed / length, 0, 1);
    return Math.pow(1 - p, 2) * 0.78;
  }

  function createPanelLayoutLayers(sourceLayer, makeId = index => `${sourceLayer && sourceLayer.id || 'layer'}-panel-${index + 1}`) {
    if (!sourceLayer || !['video', 'image'].includes(sourceLayer.type)) {
      throw new Error('Układ paneli wymaga zaznaczonej warstwy wideo lub obrazu.');
    }
    const panels = [
      { name: 'Panel 01 · HERO', x: 0.5, y: 0.33, width: 0.92, height: 0.58, maskShape: 'rounded-rectangle', transitionIn: 'mask-diagonal', transitionFrames: 16 },
      { name: 'Panel 02 · DETAIL', x: 0.17, y: 0.82, width: 0.29, height: 0.28, maskShape: 'rectangle', transitionIn: 'mask-bars', transitionFrames: 18 },
      { name: 'Panel 03 · DETAIL', x: 0.5, y: 0.82, width: 0.29, height: 0.28, maskShape: 'circle', transitionIn: 'mask-circle', transitionFrames: 14 },
      { name: 'Panel 04 · DETAIL', x: 0.83, y: 0.82, width: 0.29, height: 0.28, maskShape: 'star', transitionIn: 'mask-star', transitionFrames: 14 }
    ];
    return panels.map((panel, index) => normalizeLayer({
      ...sourceLayer,
      ...panel,
      id: makeId(index),
      zIndex: Number(sourceLayer.zIndex || 0) + index,
      fit: 'cover'
    }, index));
  }

  function parseProject(json) {
    const value = typeof json === 'string' ? JSON.parse(json) : json;
    if (!value || value.schema !== 'nike-air-max-project' || Number(value.version) !== 1) {
      throw new Error('Nieobsługiwany format projektu Nike Air Max Studio.');
    }
    return normalizeProject(value);
  }

  return Object.freeze({
    FPS, WIDTH, HEIGHT, MIN_DURATION_FRAMES, TRANSITIONS, MASK_SHAPES, LOOKS,
    clamp, frameToSeconds, secondsToFrame, formatTime,
    createProject, normalizeLayer, normalizeProject,
    isLayerActive, easeOutCubic, layerEntryProgress,
    getActiveLayers, projectDurationFrames, transitionFlashOpacity, createPanelLayoutLayers,
    parseProject
  });
});
