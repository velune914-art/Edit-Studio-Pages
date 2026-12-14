/* EDIT STUDIO · Dynamic Tile Mosaic Composite v1.
   Shared geometry/time helpers used by native DOM preview and Canvas export. */
(function (global) {
  'use strict';

  const MAX_TILES = 4;
  const FULL_CROP = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const SUPPORTED_EASINGS = Object.freeze(['linear', 'easeIn', 'easeInOut', 'easeOutCubic']);
  const EASING_ALIASES = Object.freeze({
    easeOut: 'easeOutCubic',
    easeOutQuad: 'easeOutCubic',
    easeInQuad: 'easeIn',
    easeInCubic: 'easeIn',
    easeInOutQuad: 'easeInOut',
    easeInOutCubic: 'easeInOut',
    easeInOutSine: 'easeInOut',
    easeInSine: 'easeIn',
    easeOutSine: 'easeOutCubic',
    smooth: 'easeInOut'
  });

  function normalizeEasing(type) {
    if (typeof type !== 'string') return null;
    const name = type.trim();
    if (SUPPORTED_EASINGS.includes(name)) return name;
    return EASING_ALIASES[name] || null;
  }

  function normalizePlanEasings(plan) {
    const changes = [], warnings = [];
    const clips = plan?.render_plan?.clips;
    if (!Array.isArray(clips)) return { changes, warnings };

    const normalizeField = (target, path) => {
      if (!target || typeof target !== 'object' || Array.isArray(target) ||
          !Object.prototype.hasOwnProperty.call(target, 'easing')) return;
      const original = target.easing;
      const canonical = normalizeEasing(original);
      if (canonical) {
        if (canonical !== original) {
          target.easing = canonical;
          changes.push({
            path: path + '.easing',
            action: 'mapped_mosaic_easing_alias',
            detail: 'Zamieniono alias ' + String(original) + ' na obsługiwane ' + canonical + '.'
          });
          warnings.push('Mozaika: easing ' + String(original) + ' zamieniono na ' + canonical + '.');
        }
      } else {
        delete target.easing;
        changes.push({
          path: path + '.easing',
          action: 'removed_unsupported_optional_mosaic_easing',
          detail: 'Usunięto opcjonalne, nieobsługiwane easing; renderer użyje easing kafelka lub linear.'
        });
        warnings.push('Mozaika: usunięto nieobsługiwane easing w ' + path + '; zastosowano bezpieczny fallback.');
      }
    };

    clips.forEach((clip, clipIndex) => {
      if (!Array.isArray(clip?.effects)) return;
      clip.effects.forEach((effect, effectIndex) => {
        if (effect?.type !== 'tile_mosaic' || !effect.params || typeof effect.params !== 'object') return;
        const base = 'render_plan.clips[' + clipIndex + '].effects[' + effectIndex + '].params';
        normalizeField(effect.params, base);
        if (!Array.isArray(effect.params.tiles)) return;
        effect.params.tiles.forEach((tile, tileIndex) => {
          if (!tile || typeof tile !== 'object') return;
          const tilePath = base + '.tiles[' + tileIndex + ']';
          normalizeField(tile, tilePath);
          if (Array.isArray(tile.keyframes)) {
            tile.keyframes.forEach((frame, frameIndex) => {
              if (frame && typeof frame === 'object') {
                normalizeField(frame, tilePath + '.keyframes[' + frameIndex + ']');
              }
            });
          }
        });
      });
    });
    return { changes, warnings };
  }

  function ease(value, type) {
    const p = clamp(Number(value) || 0, 0, 1);
    const easing = normalizeEasing(type) || 'linear';
    if (easing === 'easeIn') return p * p;
    if (easing === 'easeOutCubic') return 1 - Math.pow(1 - p, 3);
    if (easing === 'easeInOut') return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    return p;
  }

  function activeEffect(clip, timelineTime) {
    if (!clip || !Array.isArray(clip.effects)) return null;
    const localTime = Number(timelineTime) - Number(clip.timeline_start);
    return clip.effects.find(effect =>
      effect && effect.type === 'tile_mosaic' &&
      localTime >= Number(effect.start) - 1e-7 &&
      localTime < Number(effect.end) - 1e-7
    ) || null;
  }

  function effectProgress(effect, localTime) {
    const start = Number(effect && effect.start) || 0;
    const end = Number(effect && effect.end) || start;
    if (!(end > start)) return 0;
    const raw = clamp((Number(localTime) - start) / (end - start), 0, 1);
    return ease(raw, effect && effect.params && effect.params.easing);
  }

  function interpolate(a, b, p, fallback) {
    const av = finite(a) ? a : fallback;
    const bv = finite(b) ? b : av;
    return av + (bv - av) * p;
  }

  function interpolateRect(a, b, p, fallback) {
    const left = a || fallback;
    const right = b || left;
    return {
      x: interpolate(left && left.x, right && right.x, p, 0),
      y: interpolate(left && left.y, right && right.y, p, 0),
      w: interpolate(left && left.w, right && right.w, p, 1),
      h: interpolate(left && left.h, right && right.h, p, 1)
    };
  }

  function evaluateTile(tile, progress) {
    const p = clamp(Number(progress) || 0, 0, 1);
    const baseRect = tile.rect || { x: 0, y: 0, w: 1, h: 1 };
    const baseCrop = tile.crop || FULL_CROP;
    const frames = Array.isArray(tile.keyframes) ? tile.keyframes : [];
    let left = null, right = null, segment = 0;

    if (frames.length) {
      if (p <= Number(frames[0].at)) {
        left = right = frames[0];
      } else if (p >= Number(frames[frames.length - 1].at)) {
        left = right = frames[frames.length - 1];
      } else {
        for (let i = 0; i < frames.length - 1; i++) {
          if (p >= Number(frames[i].at) && p <= Number(frames[i + 1].at)) {
            left = frames[i];
            right = frames[i + 1];
            segment = i;
            break;
          }
        }
      }
    }

    let q = 0;
    if (left && right && left !== right) {
      q = clamp((p - Number(left.at)) / Math.max(1e-8, Number(right.at) - Number(left.at)), 0, 1);
      q = ease(q, left.easing || tile.easing || 'linear');
    }

    const leftRect = left && left.rect ? left.rect : baseRect;
    const rightRect = right && right.rect ? right.rect : leftRect;
    const leftCrop = left && left.crop ? left.crop : baseCrop;
    const rightCrop = right && right.crop ? right.crop : leftCrop;
    const sourceStart = Number(tile.source_start) || 0;
    const sourceEnd = Number(tile.source_end);
    const safeSourceEnd = Number.isFinite(sourceEnd) ? sourceEnd : sourceStart;

    return {
      id: String(tile.id),
      sourceId: String(tile.source_id || 'source_main'),
      sourceTime: sourceStart + (safeSourceEnd - sourceStart) * p,
      rect: interpolateRect(leftRect, rightRect, q, baseRect),
      crop: interpolateRect(leftCrop, rightCrop, q, baseCrop),
      opacity: clamp(interpolate(left && left.opacity, right && right.opacity, q, Number(tile.opacity ?? 1)), 0, 1),
      rotation: interpolate(left && left.rotation, right && right.rotation, q, Number(tile.rotation) || 0),
      scale: clamp(interpolate(left && left.scale, right && right.scale, q, Number(tile.scale) || 1), 0.1, 4),
      z: Number(tile.z) || 0,
      fit: tile.fit === 'contain' ? 'contain' : 'cover',
      background: tile.background || '#05070b',
      borderColor: tile.border_color || null,
      keyframeSegment: segment
    };
  }

  function getTileStates(effect, localTime) {
    const params = effect && effect.params || {};
    const progress = effectProgress(effect, localTime);
    const tiles = Array.isArray(params.tiles) ? params.tiles : [];
    return {
      progress,
      replaceBase: params.replace_base !== false,
      background: params.background || '#05070b',
      borderColor: params.border_color || '#080a0f',
      borderWidth: Math.max(0, Number(params.border_width) || 0),
      tiles: tiles.map(tile => evaluateTile(tile, progress)).sort((a, b) => a.z - b.z || a.id.localeCompare(b.id))
    };
  }

  /* Returns source pixels and destination pixels relative to the tile rectangle.
     Cover crops inside the user-selected crop. Contain preserves the whole crop
     and produces letterbox/pillarbox margins. */
  function resolveGeometry(sourceWidth, sourceHeight, tileWidth, tileHeight, crop, fit) {
    const sw0 = Math.max(1, Number(sourceWidth) || 1);
    const sh0 = Math.max(1, Number(sourceHeight) || 1);
    const tw = Math.max(1, Number(tileWidth) || 1);
    const th = Math.max(1, Number(tileHeight) || 1);
    const c = crop || FULL_CROP;

    let sx = clamp(Number(c.x) || 0, 0, 1) * sw0;
    let sy = clamp(Number(c.y) || 0, 0, 1) * sh0;
    let sw = clamp(Number(c.w) || 1, 0.001, 1) * sw0;
    let sh = clamp(Number(c.h) || 1, 0.001, 1) * sh0;
    sw = Math.min(sw, sw0 - sx);
    sh = Math.min(sh, sh0 - sy);
    const targetAspect = tw / th;
    const sourceAspect = sw / sh;
    let dx = 0, dy = 0, dw = tw, dh = th;

    if (fit === 'contain') {
      if (sourceAspect > targetAspect) {
        dh = dw / sourceAspect;
        dy = (th - dh) * 0.5;
      } else {
        dw = dh * sourceAspect;
        dx = (tw - dw) * 0.5;
      }
    } else if (sourceAspect > targetAspect) {
      const nextWidth = sh * targetAspect;
      sx += (sw - nextWidth) * 0.5;
      sw = nextWidth;
    } else {
      const nextHeight = sw / targetAspect;
      sy += (sh - nextHeight) * 0.5;
      sh = nextHeight;
    }

    return {
      source: { x: sx, y: sy, w: sw, h: sh },
      destination: { x: dx, y: dy, w: dw, h: dh }
    };
  }

  function cssVideoGeometry(sourceWidth, sourceHeight, tileWidth, tileHeight, crop, fit) {
    const geometry = resolveGeometry(sourceWidth, sourceHeight, tileWidth, tileHeight, crop, fit);
    const src = geometry.source;
    const dst = geometry.destination;
    const videoWidth = dst.w / (src.w / Math.max(1, sourceWidth));
    const videoHeight = dst.h / (src.h / Math.max(1, sourceHeight));
    return {
      width: videoWidth,
      height: videoHeight,
      left: dst.x - (src.x / Math.max(1, sourceWidth)) * videoWidth,
      top: dst.y - (src.y / Math.max(1, sourceHeight)) * videoHeight,
      transformOriginX: tileWidth * 0.5 - (dst.x - (src.x / Math.max(1, sourceWidth)) * videoWidth),
      transformOriginY: tileHeight * 0.5 - (dst.y - (src.y / Math.max(1, sourceHeight)) * videoHeight),
      source: src,
      destination: dst
    };
  }

  function drawCanvasTile(ctx, source, state, outputWidth, outputHeight, borderColor, borderWidth) {
    if (!ctx || !source || !state) return;
    const rect = state.rect;
    const x = rect.x * outputWidth, y = rect.y * outputHeight;
    const width = rect.w * outputWidth, height = rect.h * outputHeight;
    if (!(width > 0 && height > 0)) return;

    ctx.save();
    ctx.fillStyle = state.background || '#05070b';
    ctx.fillRect(x, y, width, height);
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();

    const sw = source.width || source.videoWidth || 1;
    const sh = source.height || source.videoHeight || 1;
    const geometry = resolveGeometry(sw, sh, width, height, state.crop, state.fit);
    const src = geometry.source;
    const dst = geometry.destination;
    ctx.globalAlpha = clamp(Number(state.opacity), 0, 1);
    ctx.translate(x + width * 0.5, y + height * 0.5);
    ctx.rotate((Number(state.rotation) || 0) * Math.PI / 180);
    ctx.scale(Number(state.scale) || 1, Number(state.scale) || 1);
    ctx.translate(-(x + width * 0.5), -(y + height * 0.5));
    ctx.drawImage(source, src.x, src.y, src.w, src.h,
      x + dst.x, y + dst.y, dst.w, dst.h);
    ctx.restore();

    const lineWidth = Math.max(0, Number(borderWidth) || 0);
    if (lineWidth > 0) {
      ctx.save();
      ctx.strokeStyle = state.borderColor || borderColor || '#080a0f';
      ctx.lineWidth = lineWidth;
      ctx.strokeRect(x + lineWidth * 0.5, y + lineWidth * 0.5,
        Math.max(0, width - lineWidth), Math.max(0, height - lineWidth));
      ctx.restore();
    }
  }

  global.ES_TILE_MOSAIC = Object.freeze({
    MAX_TILES,
    normalizeEasing,
    normalizePlanEasings,
    activeEffect,
    effectProgress,
    evaluateTile,
    getTileStates,
    resolveGeometry,
    cssVideoGeometry,
    drawCanvasTile
  });
})(window);
