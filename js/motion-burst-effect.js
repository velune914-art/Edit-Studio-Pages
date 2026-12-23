/* EDIT STUDIO · Motion Burst renderer v1
 * WebGL 1.0 post-process with a Canvas2D fallback. All media stays local.
 */
(function (root) {
  'use strict';

  const clamp = (value, min, max, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  const DEFAULTS = Object.freeze({
    mode: 'radial',
    intensity: 0.022,
    zoom: 1.10,
    flash: 0.22,
    chromatic: 0.0025,
    direction_deg: 0,
    anchor_x: 0.5,
    anchor_y: 0.5
  });

  function normalizeParams(input) {
    const p = input && typeof input === 'object' ? input : {};
    const allowedModes = ['radial', 'horizontal', 'vertical'];
    return {
      mode: allowedModes.includes(p.mode) ? p.mode : DEFAULTS.mode,
      intensity: clamp(p.intensity, 0, 0.08, DEFAULTS.intensity),
      zoom: clamp(p.zoom, 1, 1.35, DEFAULTS.zoom),
      flash: clamp(p.flash, 0, 0.8, DEFAULTS.flash),
      chromatic: clamp(p.chromatic, 0, 0.015, DEFAULTS.chromatic),
      direction_deg: clamp(p.direction_deg, 0, 359, DEFAULTS.direction_deg),
      anchor_x: clamp(p.anchor_x, 0, 1, DEFAULTS.anchor_x),
      anchor_y: clamp(p.anchor_y, 0, 1, DEFAULTS.anchor_y)
    };
  }

  function burstEnvelope(progress) {
    const p = clamp(progress, 0, 1, 0);
    return Math.sin(Math.PI * p);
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
    uniform float u_intensity;
    uniform float u_zoom;
    uniform float u_flash;
    uniform float u_chromatic;
    uniform float u_mode;
    uniform vec2 u_anchor;
    uniform vec2 u_direction;
    varying vec2 v_uv;

    void main() {
      float pulse = sin(clamp(u_progress, 0.0, 1.0) * 3.14159265);
      vec2 centered = v_uv - u_anchor;
      float radius = max(length(centered), 0.0001);
      vec2 radialDirection = centered / radius;
      vec2 blurDirection = u_mode < 0.5 ? radialDirection : u_direction;
      float zoomFactor = 1.0 + (u_zoom - 1.0) * pulse;
      vec2 zoomUv = u_anchor + centered / zoomFactor;
      float blurSize = u_intensity * pulse;

      vec3 accumulated = vec3(0.0);
      float weightTotal = 0.0;
      for (int i = 0; i < 9; i++) {
        float stepValue = (float(i) - 4.0) / 4.0;
        float weight = 1.0 - abs(stepValue) * 0.13;
        vec2 sampleUv = clamp(zoomUv + blurDirection * blurSize * stepValue, vec2(0.001), vec2(0.999));
        accumulated += texture2D(u_texture, sampleUv).rgb * weight;
        weightTotal += weight;
      }
      vec3 color = accumulated / max(weightTotal, 0.0001);

      float edgeShift = u_chromatic * pulse;
      if (edgeShift > 0.00001) {
        vec2 redUv = clamp(zoomUv + blurDirection * edgeShift, vec2(0.001), vec2(0.999));
        vec2 blueUv = clamp(zoomUv - blurDirection * edgeShift, vec2(0.001), vec2(0.999));
        float redChannel = texture2D(u_texture, redUv).r;
        float blueChannel = texture2D(u_texture, blueUv).b;
        color.r = mix(color.r, redChannel, 0.72);
        color.b = mix(color.b, blueChannel, 0.72);
      }

      color = mix(color, vec3(1.0), clamp(u_flash * pulse, 0.0, 0.85));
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
    let gl = null;
    let program = null;
    let texture = null;
    let fitCanvas = root.document.createElement('canvas');
    let fitContext = fitCanvas.getContext('2d', { alpha: false });
    let fallbackContext = fallbackCanvas.getContext('2d', { alpha: false });
    let mode = 'canvas-fallback';
    let uniforms = null;
    let vertexBuffer = null;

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
          intensity: gl.getUniformLocation(program, 'u_intensity'),
          zoom: gl.getUniformLocation(program, 'u_zoom'),
          flash: gl.getUniformLocation(program, 'u_flash'),
          chromatic: gl.getUniformLocation(program, 'u_chromatic'),
          mode: gl.getUniformLocation(program, 'u_mode'),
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
        return false;
      }
    }

    initialiseWebGL();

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

    function renderFallback(width, height, params, progress) {
      if (!fallbackContext) throw new Error('Canvas 2D nie jest dostępny na tym urządzeniu.');
      if (fallbackCanvas.width !== width) fallbackCanvas.width = width;
      if (fallbackCanvas.height !== height) fallbackCanvas.height = height;
      const pulse = burstEnvelope(progress);
      const zoom = 1 + (params.zoom - 1) * pulse;
      const blurPx = params.intensity * Math.min(width, height) * 1.2 * pulse;
      const angle = params.mode === 'vertical' ? 90 : params.direction_deg;
      const radians = angle * Math.PI / 180;
      const dx = Math.cos(radians) * params.intensity * Math.min(width, height) * pulse;
      const dy = Math.sin(radians) * params.intensity * Math.min(width, height) * pulse;
      fallbackContext.save();
      fallbackContext.fillStyle = '#05070b';
      fallbackContext.fillRect(0, 0, width, height);
      fallbackContext.translate(params.anchor_x * width, params.anchor_y * height);
      fallbackContext.scale(zoom, zoom);
      fallbackContext.translate(-params.anchor_x * width, -params.anchor_y * height);
      fallbackContext.filter = blurPx > 0.1 ? 'blur(' + blurPx.toFixed(2) + 'px)' : 'none';
      fallbackContext.drawImage(fitCanvas, dx, dy, width, height);
      fallbackContext.filter = 'none';
      fallbackContext.restore();
      const flash = params.flash * pulse;
      if (flash > 0) {
        fallbackContext.save();
        fallbackContext.globalAlpha = Math.min(0.85, flash);
        fallbackContext.fillStyle = '#fff';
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
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(uniforms.texture, 0);
        gl.uniform1f(uniforms.progress, p);
        gl.uniform1f(uniforms.intensity, params.intensity);
        gl.uniform1f(uniforms.zoom, params.zoom);
        gl.uniform1f(uniforms.flash, params.flash);
        gl.uniform1f(uniforms.chromatic, params.chromatic);
        gl.uniform1f(uniforms.mode, params.mode === 'radial' ? 0 : 1);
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

  const api = Object.freeze({ DEFAULTS, normalizeParams, burstEnvelope, createRenderer });
  root.EDIT_STUDIO_MOTION_BURST = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
