(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EDIT_STUDIO_DIRECTIONAL_SMEAR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (value, min, max) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
  };

  function normalizeOptions(options = {}) {
    const axis = options.axis === 'vertical' ? 'vertical' : 'horizontal';
    const direction = Number(options.direction) < 0 ? -1 : 1;
    const amount = clamp(options.amount, 0, 1.25);
    const width = clamp(options.width, 1, 16384);
    const height = clamp(options.height, 1, 16384);
    const axisLength = axis === 'horizontal' ? width : height;
    const maxDistance = axisLength * 0.075 * amount;
    const trailCount = amount < 0.04 ? 0 : Math.round(clamp(2 + amount * 4, 3, 7));
    return { axis, direction, amount, width, height, maxDistance, trailCount };
  }

  /**
   * Draw short directional echo trails behind the current source frame.
   * The caller supplies paint(dx, dy), preserving the same fit/crop transform
   * for every echo. This is a bounded frame-echo smear, not optical flow.
   */
  function draw(ctx, paint, options = {}) {
    if (!ctx || typeof ctx.save !== 'function' || typeof ctx.restore !== 'function') {
      throw new TypeError('Directional smear requires a Canvas 2D context.');
    }
    if (typeof paint !== 'function') {
      throw new TypeError('Directional smear requires a paint(dx, dy) callback.');
    }

    const normalized = normalizeOptions(options);
    const { axis, direction, amount, maxDistance, trailCount } = normalized;
    if (!trailCount || amount <= 0) {
      return { drawn: 0, axis, amount, maxDistance: 0 };
    }

    const baseAlpha = clamp(ctx.globalAlpha, 0, 1);
    const baseFilter = typeof ctx.filter === 'string' && ctx.filter !== 'none' ? ctx.filter : '';

    // Draw the farthest/softest echo first; nearer echoes are progressively stronger.
    for (let index = trailCount; index >= 1; index -= 1) {
      const position = index / (trailCount + 1);
      const opacity = 0.16 * amount * Math.pow(1 - position, 1.2);
      const offset = maxDistance * position * direction;
      const blur = 0.35 + amount * (1.2 + position * 1.4);
      const filter = (baseFilter ? baseFilter + ' ' : '') + 'blur(' + blur.toFixed(2) + 'px)';

      ctx.save();
      ctx.globalAlpha = baseAlpha * opacity;
      ctx.filter = filter;
      if (axis === 'horizontal') paint(offset, 0);
      else paint(0, offset);
      ctx.restore();
    }

    return { drawn: trailCount, axis, amount, maxDistance };
  }

  return Object.freeze({ normalizeOptions, draw });
});
