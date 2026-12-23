/* EDIT STUDIO · Motion Burst v2
 * Stylized impact/velocity burst: aspect-correct radial or directional smear,
 * asymmetrical attack/release, focal sharpness, controlled warp and camera impulse.
 * WebGL 1.0 is preferred; Canvas 2D is a deliberately lighter fallback.
 */
(function (root) {
  'use strict';

  const clamp = (value, min, max, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  const DEFAULTS = Object.freeze({
    mode: 'radial',
    intensity: 0.036,
    zoom: 1.14,
    flash: 0.10,
    chromatic: 0.0022,
    direction_deg: 0,
    anchor_x: 0.5,
    anchor_y: 0.5,
    shake: 0.009,
    warp: 0.012,
    focus_preserve: 0.68,
    trail_bias: 0.67
  });

  const PRESETS = Object.freeze({
    impact: Object.freeze({
      mode: 'radial', intensity: 0.040, zoom: 1.17, flash: 0.11,
      chromatic: 0.0028, shake: 0.011, warp: 0.014,
      focus_preserve: 0.72, trail_bias: 0.66
    }),
    velocity: Object.freeze({
      mode: 'horizontal', intensity: 0.047, zoom: 1.09, flash: 0.045,
      chromatic: 0.0018, shake: 0.007, warp: 0.007,
      focus_preserve: 0.54, trail_bias: 0.72
    }),
    subtle: Object.freeze({
      mode: 'radial', intensity: 0.025, zoom: 1.08, flash: 0.035,
      chromatic: 0.0012, shake: 0.004, warp: 0.005,
      focus_preserve: 0.82, trail_bias: 0.64
    })
  });

  function normalizeParams(input) {
    const p = input && typeof input === 'object' ? input : {};
    const allowedModes = ['radial', 'horizontal', 'vertical'];
    return {
      mode: allowedModes.includes(p.mode) ? p.mode : DEFAULTS.mode,
      intensity: clamp(p.intensity, 0, 0.08, DEFAULTS.intensity),
      zoom: clamp(p.zoom, 1, 1.35, DEFAULTS.zoom),
      flash: clamp(p.flash, 0, 0.55, DEFAULTS.flash),
      chromatic: clamp(p.chromatic, 0, 0.012, DEFAULTS.chromatic),
      direction_deg: clamp(p.direction_deg, 0, 359, DEFAULTS.direction_deg),
      anchor_x: clamp(p.anchor_x, 0, 1, DEFAULTS.anchor_x),
      anchor_y: clamp(p.anchor_y, 0, 1, DEFAULTS.anchor_y),
      shake: clamp(p.shake, 0, 0.03, DEFAULTS.shake),
      warp: clamp(p.warp, 0, 0.035, DEFAULTS.warp),
      focus_preserve: clamp(p.focus_preserve, 0, 1, DEFAULTS.focus_preserve),
      trail_bias: clamp(p.trail_bias, 0.5, 0.9, DEFAULTS.trail_bias)
    };
  }

  // A fast impact followed by a longer, smoother release. The v1 sine pulse
  // peaked at the exact middle, which made the movement feel like a generic fade.
  function burstEnvelope(progress) {
    const p = clamp(progress, 0, 1, 0);
    const peak = 0.34;
    if (p <= 0) return 0;
    if (p >= 1) return 0;
    if (p < peak) {
      const q = p / peak;
      return 1 - Math.pow(1 - q, 3.2);
    }
    const q = (p - peak) / (1 - peak);
    return Math.pow(1 - q, 1.65);
  }

  const VERTEX_SHADER = `
    attribute vec2 a_position;
    attribute vec2 a_uv;
    varying vec2 v_uv;
    void main() {
      gl_Position = vec4(a_position, 0.0, 1.0);
      v_uv = a_uv;
    }
  `;

  const FRAGMENT_SHADER = `
    precision mediump float;
    uniform sampler2D u_texture;
    uniform float u_progress;
    uniform float u_aspect;
    uniform float u_intensity;
    uniform float u_zoom;
    uniform float u_flash;
    uniform float u_chromatic;
    uniform float u_mode;
    uniform float u_shake;
    uniform float u_warp;
    uniform float u_focus_preserve;
    uniform float u_trail_bias;
    uniform vec2 u_anchor;
    uniform vec2 u_direction;
    varying vec2 v_uv;

    float burst(float p) {
      float peak = 0.34;
      if (p <= 0.0 || p >= 1.0) return 0.0;
      if (p < peak) {
        float q = p / peak;
        return 1.0 - pow(1.0 - q, 3.2);
      }
      float q = (p - peak) / (1.0 - peak);
      return pow(1.0 - q, 1.65);
    }

    void main() {
      float pulse = burst(clamp(u_progress, 0.0, 1.0));
      vec2 centeredUv = v_uv - u_anchor;

      // Work in screen-space units so a radial burst stays circular on 9:16,
      // 1:1 and landscape sources instead of becoming an oval.
      vec2 centered = vec2(centeredUv.x * u_aspect, centeredUv.y);
      float radius = length(centered);
      vec2 radialDirection = centered / max(radius, 0.0001);
      vec2 direction = u_mode < 0.5 ? radialDirection : normalize(u_direction);

      // Tiny anticipation pull, then a short overshoot and settle.
      float anticipation = (1.0 - smoothstep(0.0, 0.34, u_progress))
                         * sin(3.14159265 * clamp(u_progress / 0.34, 0.0, 1.0));
      float zoomFactor = 1.0 + (u_zoom - 1.0) * pulse - anticipation * 0.012;

      float rotation = (u_progress - 0.34) * 0.022 * pulse;
      float c = cos(rotation);
      float s = sin(rotation);
      vec2 rotated = vec2(centered.x * c - centered.y * s,
                          centered.x * s + centered.y * c);

      vec2 cameraImpulse = vec2(
        sin(u_progress * 19.0 + 0.35),
        cos(u_progress * 15.0 + 0.8)
      ) * u_shake * pulse;

      // A restrained radial warp gives the burst a little lens/warp energy
      // without turning the whole picture into a watery distortion.
      float wave = sin(radius * 18.0 - u_progress * 5.2);
      vec2 warpOffset = radialDirection * wave * u_warp * pulse
                      * smoothstep(0.025, 0.42, radius);
      vec2 transformed = rotated / max(zoomFactor, 0.5) + cameraImpulse + warpOffset;
      vec2 baseUv = u_anchor + vec2(transformed.x / u_aspect, transformed.y);

      vec3 accumulated = vec3(0.0);
      float weightTotal = 0.0;
      float blurSize = u_intensity * pulse;

      // 13 weighted taps with a trailing bias. This is intentionally not a
      // uniform symmetric blur: most smear sits behind the movement direction.
      for (int i = 0; i < 13; i++) {
        float samplePosition = float(i) / 12.0;
        float offset = (samplePosition - u_trail_bias) * blurSize;
        float weight = 1.0 - abs(samplePosition - u_trail_bias) * 0.52;
        vec2 sampleScreen = transformed + direction * offset;
        vec2 sampleUv = u_anchor + vec2(sampleScreen.x / u_aspect, sampleScreen.y);
        sampleUv = clamp(sampleUv, vec2(0.001), vec2(0.999));
        accumulated += texture2D(u_texture, sampleUv).rgb * weight;
        weightTotal += weight;
      }
      vec3 blurred = accumulated / max(weightTotal, 0.0001);

      vec2 sharpUv = clamp(baseUv, vec2(0.001), vec2(0.999));
      vec3 sharp = texture2D(u_texture, sharpUv).rgb;

      // Keep the selected focal point readable. Blur should frame the subject,
      // not erase the eyes/face/detail at the centre of the move.
      float focusMask = 1.0 - smoothstep(0.075, 0.57, radius);
      float focusAmount = focusMask * u_focus_preserve;
      vec3 color = mix(blurred, sharp, focusAmount);

      // RGB separation is kept close to the outer edges and grows only during
      // the impact. This avoids the cheap full-frame colour-fringing look.
      float edgeShift = u_chromatic * pulse * smoothstep(0.12, 0.72, radius);
      if (edgeShift > 0.00001) {
        vec2 redUv = clamp(sharpUv + vec2(direction.x / u_aspect, direction.y) * edgeShift,
                           vec2(0.001), vec2(0.999));
        vec2 blueUv = clamp(sharpUv - vec2(direction.x / u_aspect, direction.y) * edgeShift,
                            vec2(0.001), vec2(0.999));
        float redChannel = texture2D(u_texture, redUv).r;
        float blueChannel = texture2D(u_texture, blueUv).b;
        color.r = mix(color.r, redChannel, 0.78);
        color.b = mix(color.b, blueChannel, 0.78);
      }

      // Compact exposure kick. No long, flat white wash.
      float impactFlash = u_flash * pulse * (0.65 + 0.35 * (1.0 - focusMask));
      color = min(color * (1.0 + impactFlash * 0.62) + vec3(impactFlash * 0.035), 1.0);
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Nie można utworzyć shadera WebGL.');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || 'Nieznany błąd kompilacji GLSL.';
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  }

  function createRenderer() {
    if (!root.document?.createElement) throw new Error('Renderer wymaga przeglądarki z obsługą Canvas.');
    const glCanvas = root.document.createElement('canvas');
    const fallbackCanvas = root.document.createElement('canvas');
    const fitCanvas = root.document.createElement('canvas');
    const focusCanvas = root.document.createElement('canvas');
    let gl = null;
    let program = null;
    let texture = null;
    let vertexBuffer = null;
    let uniforms = null;
    let mode = 'canvas-fallback';
    let fitContext = fitCanvas.getContext('2d', { alpha: false });
    let focusContext = focusCanvas.getContext('2d');
    let fallbackContext = fallbackCanvas.getContext('2d', { alpha: false });

    function initialiseWebGL() {
      try {
        gl = glCanvas.getContext('webgl', {
          alpha: false, antialias: false, depth: false, stencil: false,
          premultipliedAlpha: false, preserveDrawingBuffer: true
        });
        if (!gl) return false;
        const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        program = gl.createProgram();
        if (!program) throw new Error('Nie można utworzyć programu WebGL.');
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          throw new Error(gl.getProgramInfoLog(program) || 'Nie można połączyć shaderów WebGL.');
        }
        gl.deleteShader(vertex);
        gl.deleteShader(fragment);

        vertexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
          -1, -1, 0, 0,
           1, -1, 1, 0,
          -1,  1, 0, 1,
           1,  1, 1, 1
        ]), gl.STATIC_DRAW);

        gl.useProgram(program);
        const position = gl.getAttribLocation(program, 'a_position');
        const uv = gl.getAttribLocation(program, 'a_uv');
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(uv);
        gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 16, 8);

        uniforms = {
          texture: gl.getUniformLocation(program, 'u_texture'),
          progress: gl.getUniformLocation(program, 'u_progress'),
          aspect: gl.getUniformLocation(program, 'u_aspect'),
          intensity: gl.getUniformLocation(program, 'u_intensity'),
          zoom: gl.getUniformLocation(program, 'u_zoom'),
          flash: gl.getUniformLocation(program, 'u_flash'),
          chromatic: gl.getUniformLocation(program, 'u_chromatic'),
          mode: gl.getUniformLocation(program, 'u_mode'),
          shake: gl.getUniformLocation(program, 'u_shake'),
          warp: gl.getUniformLocation(program, 'u_warp'),
          focusPreserve: gl.getUniformLocation(program, 'u_focus_preserve'),
          trailBias: gl.getUniformLocation(program, 'u_trail_bias'),
          anchor: gl.getUniformLocation(program, 'u_anchor'),
          direction: gl.getUniformLocation(program, 'u_direction')
        };

        texture = gl.createTexture();
        if (!texture) throw new Error('Nie można utworzyć tekstury WebGL.');
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.disable(gl.BLEND);
        mode = 'webgl';
        return true;
      } catch (_) {
        gl = null;
        program = null;
        texture = null;
        uniforms = null;
        mode = 'canvas-fallback';
        return false;
      }
    }

    initialiseWebGL();

    function resizeCanvas(target, context, width, height) {
      if (target.width !== width) target.width = width;
      if (target.height !== height) target.height = height;
      return context;
    }

    function prepareInput(source, width, height, rect) {
      if (fitCanvas.width !== width) fitCanvas.width = width;
      if (fitCanvas.height !== height) fitCanvas.height = height;
      if (!fitContext) fitContext = fitCanvas.getContext('2d', { alpha: false });
      fitContext.fillStyle = '#05070b';
      fitContext.fillRect(0, 0, width, height);
      fitContext.imageSmoothingEnabled = true;
      try { fitContext.imageSmoothingQuality = 'high'; } catch (_) {}
      const r = rect || { x: 0, y: 0, w: width, h: height };
      fitContext.drawImage(source, r.x, r.y, r.w, r.h);
    }

    function drawFocusPreserve(context, width, height, params) {
      if (params.focus_preserve <= 0.001) return;
      if (focusCanvas.width !== width) focusCanvas.width = width;
      if (focusCanvas.height !== height) focusCanvas.height = height;
      if (!focusContext) focusContext = focusCanvas.getContext('2d');
      focusContext.clearRect(0, 0, width, height);
      focusContext.drawImage(fitCanvas, 0, 0);
      focusContext.globalCompositeOperation = 'destination-in';
      const centerX = params.anchor_x * width;
      const centerY = params.anchor_y * height;
      const inner = Math.min(width, height) * 0.06;
      const outer = Math.min(width, height) * 0.57;
      const mask = focusContext.createRadialGradient(centerX, centerY, inner, centerX, centerY, outer);
      mask.addColorStop(0, 'rgba(255,255,255,' + params.focus_preserve + ')');
      mask.addColorStop(0.62, 'rgba(255,255,255,' + (params.focus_preserve * 0.55) + ')');
      mask.addColorStop(1, 'rgba(255,255,255,0)');
      focusContext.fillStyle = mask;
      focusContext.fillRect(0, 0, width, height);
      focusContext.globalCompositeOperation = 'source-over';
      context.drawImage(focusCanvas, 0, 0);
    }

    function renderFallback(width, height, params, progress) {
      if (!fallbackContext) throw new Error('Canvas 2D nie jest dostępny na tym urządzeniu.');
      resizeCanvas(fallbackCanvas, fallbackContext, width, height);
      const pulse = burstEnvelope(progress);
      const zoom = 1 + (params.zoom - 1) * pulse;
      const blurPx = params.intensity * Math.min(width, height) * 1.05 * pulse;
      const radians = (params.mode === 'vertical' ? 90 : params.direction_deg) * Math.PI / 180;
      const dx = Math.cos(radians) * params.shake * height * pulse;
      const dy = Math.sin(radians) * params.shake * height * pulse;
      const centerX = params.anchor_x * width;
      const centerY = params.anchor_y * height;

      fallbackContext.save();
      fallbackContext.fillStyle = '#05070b';
      fallbackContext.fillRect(0, 0, width, height);
      fallbackContext.translate(centerX + dx, centerY + dy);
      fallbackContext.rotate(0.008 * pulse);
      fallbackContext.scale(zoom, zoom);
      fallbackContext.translate(-centerX, -centerY);
      fallbackContext.filter = blurPx > 0.1
        ? 'blur(' + blurPx.toFixed(2) + 'px) saturate(1.12) contrast(1.08)'
        : 'saturate(1.12) contrast(1.08)';
      fallbackContext.drawImage(fitCanvas, 0, 0, width, height);
      fallbackContext.filter = 'none';
      fallbackContext.restore();

      drawFocusPreserve(fallbackContext, width, height, params);

      const flash = params.flash * pulse;
      if (flash > 0.001) {
        fallbackContext.save();
        fallbackContext.globalAlpha = Math.min(0.38, flash * 0.55);
        fallbackContext.fillStyle = '#eef5ff';
        fallbackContext.fillRect(0, 0, width, height);
        fallbackContext.restore();
      }
      return fallbackCanvas;
    }

    function render(source, width, height, rect, inputParams, progress) {
      const w = Math.max(2, Math.floor(Number(width) || 2));
      const h = Math.max(2, Math.floor(Number(height) || 2));
      const params = normalizeParams(inputParams);
      const p = clamp(progress, 0, 1, 0);
      prepareInput(source, w, h, rect);

      if (mode !== 'webgl' || !gl || !program || !texture) return renderFallback(w, h, params, p);
      try {
        if (glCanvas.width !== w) glCanvas.width = w;
        if (glCanvas.height !== h) glCanvas.height = h;
        gl.viewport(0, 0, w, h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fitCanvas);

        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.uniform1i(uniforms.texture, 0);
        gl.uniform1f(uniforms.progress, p);
        gl.uniform1f(uniforms.aspect, w / h);
        gl.uniform1f(uniforms.intensity, params.intensity);
        gl.uniform1f(uniforms.zoom, params.zoom);
        gl.uniform1f(uniforms.flash, params.flash);
        gl.uniform1f(uniforms.chromatic, params.chromatic);
        gl.uniform1f(uniforms.mode, params.mode === 'radial' ? 0 : 1);
        gl.uniform1f(uniforms.shake, params.shake);
        gl.uniform1f(uniforms.warp, params.warp);
        gl.uniform1f(uniforms.focusPreserve, params.focus_preserve);
        gl.uniform1f(uniforms.trailBias, params.trail_bias);
        gl.uniform2f(uniforms.anchor, params.anchor_x, 1 - params.anchor_y);
        const angle = params.mode === 'vertical' ? 90 : params.direction_deg;
        const radians = angle * Math.PI / 180;
        gl.uniform2f(uniforms.direction, Math.cos(radians), Math.sin(radians));
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return glCanvas;
      } catch (_) {
        mode = 'canvas-fallback';
        return renderFallback(w, h, params, p);
      }
    }

    return Object.freeze({
      render,
      get canvas() { return mode === 'webgl' ? glCanvas : fallbackCanvas; },
      get mode() { return mode; },
      dispose() {
        try {
          if (gl && texture) gl.deleteTexture(texture);
          if (gl && vertexBuffer) gl.deleteBuffer(vertexBuffer);
          if (gl && program) gl.deleteProgram(program);
        } catch (_) {}
      }
    });
  }

  const api = Object.freeze({
    DEFAULTS,
    PRESETS,
    normalizeParams,
    burstEnvelope,
    createRenderer,
    SHADER_SOURCE: Object.freeze({ vertex: VERTEX_SHADER, fragment: FRAGMENT_SHADER })
  });
  root.EDIT_STUDIO_MOTION_BURST = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
