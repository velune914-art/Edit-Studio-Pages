/* EDIT STUDIO · Local library effect and transition tester.
   Runs entirely in the browser. It never uploads the selected video. */
(() => {
  'use strict';
  const SUPPORTED_EFFECTS = new Set(['zoom','shake','blur','flash','glitch','monochrome','saturation','vignette','contrast','brightness','rotate','speed_ramp','tile_mosaic']);
  const SUPPORTED_TRANSITIONS = new Set(['cut','crossfade','flash','whip_left','whip_right','whip_up','whip_down','zoom','spin','glitch']);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Number(v) || 0));
  const ease = (value, name) => {
    const p = clamp(value, 0, 1);
    if (name === 'easeIn') return p * p;
    if (name === 'easeOutCubic') return 1 - Math.pow(1 - p, 3);
    if (name === 'easeInOut') return p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    return p;
  };

  function resolveDemo(item) {
    if (!item || !['effect','transition'].includes(item.kind))
      return { mode: 'recipe', message: 'To jest przepis montażowy, a nie pojedynczy efekt lub przejście. Wybierz pozycję z kategorii „Efekty” albo „Przejścia”.' };
    const params = item.parameters?.params && typeof item.parameters.params === 'object' ? { ...item.parameters.params } : {};
    let type = item.parameters?.type || '';
    const exampleEffects = Array.isArray(item.example_v5?.effects) ? item.example_v5.effects : null;
    if (!type && item.kind === 'effect' && exampleEffects?.length) type = 'compound';
    const approximate = item.support === 'approximate';
    let note = '';
    if (item.support === 'new_engine_required')
      return { mode: 'unsupported', message: 'Ta technika wymaga rozbudowy silnika. EDIT STUDIO nie potrafi jej jeszcze wykonać, więc nie pokażę fałszywej symulacji.' };
    if (approximate) {
      const maps = {
        'ref.btex.opening-flare': { kind: 'effect', type: 'flash', params: { color: '#ffffff', opacity: .48 }, note: 'Przybliżenie: pokazuje świetlny błysk. Nie odtwarza osobnego poziomego streak/flary.' },
        'ref.whatif.bright-blur-transition': { kind: 'transition', type: 'flash', params: { color: '#ffffff', opacity: .42 }, note: 'Przybliżenie: silnik wykona flash transition. Nie odtwarza osobnej warstwy rozmycia.' },
        'ref.montag.radial-eye-zoom': { kind: 'effect', type: 'zoom', params: { from: 1, to: 1.28, easing: 'easeOutCubic' }, note: 'Przybliżenie: zwykły zoom. Nie tworzy radialnej maski tęczówki.' },
        'ref.montag.smoke-edge-reveal': { kind: 'transition', type: 'crossfade', params: { easing: 'easeInOut' }, note: 'Przybliżenie: zwykłe przenikanie. Nie generuje dymnej/organicznej maski.' }
      };
      const mapped = maps[item.id];
      if (!mapped) return { mode: 'unsupported', message: 'Ta pozycja ma status „przybliżenie”, ale nie ma bezpiecznego odpowiednika w aktualnym rendererze.' };
      type = mapped.type; Object.assign(params, mapped.params); note = mapped.note;
    }
    if (item.kind === 'effect' && type !== 'compound' && !SUPPORTED_EFFECTS.has(type))
      return { mode: 'unsupported', message: 'Typ efektu „' + (type || 'nieokreślony') + '” nie jest obsługiwany przez aktualny renderer.' };
    if (item.kind === 'transition' && !SUPPORTED_TRANSITIONS.has(type))
      return { mode: 'unsupported', message: 'Typ przejścia „' + (type || 'nieokreślony') + '” nie jest obsługiwany przez aktualny renderer.' };
    return { mode: 'preview', kind: item.kind, type, params, effects: type === 'compound' ? exampleEffects : null, approximate, note, title: item.name, itemId: item.id };
  }

  function make(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined) el.textContent = String(value);
    return el;
  }
  function coverRect(source, width, height) {
    const sw = source.videoWidth || source.width || 1, sh = source.videoHeight || source.height || 1;
    const scale = Math.max(width / sw, height / sh), dw = sw * scale, dh = sh * scale;
    return { x: (width - dw) / 2, y: (height - dh) / 2, w: dw, h: dh };
  }
  function drawBase(ctx, source, width, height, transform) {
    if (!source || !(source.videoWidth || source.width)) return;
    const tr = transform || {}, rect = coverRect(source, width, height);
    ctx.save();
    ctx.globalAlpha = clamp(tr.alpha === undefined ? 1 : tr.alpha, 0, 1);
    ctx.translate(width / 2 + (tr.x || 0), height / 2 + (tr.y || 0));
    ctx.rotate(Number(tr.rotation) || 0);
    ctx.scale(Number(tr.scale) || 1, Number(tr.scale) || 1);
    ctx.translate(-width / 2, -height / 2);
    ctx.filter = tr.filter || 'none';
    ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h);
    ctx.filter = 'none';
    if (tr.glitch > .5) {
      const amount = Math.min(20, tr.glitch);
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha *= .42;
      ctx.filter = 'sepia(1) saturate(8) hue-rotate(285deg)';
      ctx.drawImage(source, rect.x + amount, rect.y, rect.w, rect.h);
      ctx.filter = 'sepia(1) saturate(8) hue-rotate(145deg)';
      ctx.drawImage(source, rect.x - amount, rect.y, rect.w, rect.h);
      ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
  }
  function drawVignette(ctx, width, height, amount) {
    if (!(amount > 0)) return;
    const grad = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * .15, width / 2, height / 2, Math.max(width, height) * .72);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,' + clamp(amount, 0, .9) + ')');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, width, height);
  }
  function drawTileMosaic(ctx, video, width, height, params) {
    const compositor = window.ES_TILE_MOSAIC;
    if (compositor?.getTileStates && compositor?.drawCanvasTile) {
      const state = compositor.getTileStates({ start: 0, end: Math.max(.001, video.duration || 1), params }, video.currentTime);
      ctx.fillStyle = state.background || '#05070b'; ctx.fillRect(0, 0, width, height);
      if (!state.replaceBase) drawBase(ctx, video, width, height, { alpha: 1, scale: 1, rotation: 0 });
      for (const tile of state.tiles) compositor.drawCanvasTile(ctx, video, tile, width, height, state.borderColor, state.borderWidth * (width / 720));
      return;
    }
    const tiles = Array.isArray(params.tiles) && params.tiles.length ? params.tiles.slice(0, 4) : [
      { id: 'tile_1', rect: { x: 0, y: 0, w: .5, h: .5 } },
      { id: 'tile_2', rect: { x: .5, y: 0, w: .5, h: .5 } },
      { id: 'tile_3', rect: { x: 0, y: .5, w: .5, h: .5 } },
      { id: 'tile_4', rect: { x: .5, y: .5, w: .5, h: .5 } }
    ];
    ctx.fillStyle = params.background || '#05070b'; ctx.fillRect(0, 0, width, height);
    const sw = video.videoWidth || 1, sh = video.videoHeight || 1;
    for (const tile of tiles) {
      const r = tile.rect || { x: 0, y: 0, w: .5, h: .5 };
      const x = clamp(r.x, 0, 1) * width, y = clamp(r.y, 0, 1) * height;
      const w = clamp(r.w, .001, 1) * width, h = clamp(r.h, .001, 1) * height;
      const crop = tile.crop || { x: 0, y: 0, w: 1, h: 1 };
      let sx = clamp(crop.x, 0, 1) * sw, sy = clamp(crop.y, 0, 1) * sh;
      let cw = Math.max(1, clamp(crop.w, .001, 1) * sw), ch = Math.max(1, clamp(crop.h, .001, 1) * sh);
      cw = Math.min(cw, sw - sx); ch = Math.min(ch, sh - sy);
      const target = w / h, sourceAspect = cw / ch;
      if (sourceAspect > target) { const nw = ch * target; sx += (cw - nw) / 2; cw = nw; }
      else { const nh = cw / target; sy += (ch - nh) / 2; ch = nh; }
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.fillStyle = tile.background || '#05070b'; ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = clamp(tile.opacity === undefined ? 1 : tile.opacity, 0, 1);
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate((Number(tile.rotation) || 0) * Math.PI / 180);
      ctx.scale(Number(tile.scale) || 1, Number(tile.scale) || 1);
      ctx.drawImage(video, sx, sy, cw, ch, -w / 2, -h / 2, w, h);
      ctx.restore();
      const border = Math.max(0, Number(params.border_width) || 0) * (width / 720);
      if (border > 0) {
        ctx.strokeStyle = tile.border_color || params.border_color || '#080a0f';
        ctx.lineWidth = border; ctx.strokeRect(x + border / 2, y + border / 2, Math.max(0, w - border), Math.max(0, h - border));
      }
    }
  }
  function effectPlaybackRate(params, progress) {
    const points = Array.isArray(params.points) ? params.points : [];
    if (points.length < 2) return 1;
    const p = clamp(progress, 0, 1);
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      if (p >= Number(a.at) && p <= Number(b.at)) {
        const q = (p - Number(a.at)) / Math.max(.001, Number(b.at) - Number(a.at));
        return clamp(Number(a.speed) + (Number(b.speed) - Number(a.speed)) * q, .25, 3);
      }
    }
    return clamp(Number(points[points.length - 1].speed) || 1, .25, 3);
  }
  function transitionTransform(type, p, side, width, height, params) {
    const amount = clamp(params.amount === undefined ? .8 : params.amount, .2, 1.5);
    if (type === 'whip_left') return { x: (side === 'out' ? -p : 1 - p) * width * amount, y: 0, scale: 1 + Math.sin(Math.PI * p) * .07, rotation: 0, alpha: 1 };
    if (type === 'whip_right') return { x: (side === 'out' ? p : -(1 - p)) * width * amount, y: 0, scale: 1 + Math.sin(Math.PI * p) * .07, rotation: 0, alpha: 1 };
    if (type === 'whip_up') return { x: 0, y: (side === 'out' ? -p : 1 - p) * height * amount, scale: 1 + Math.sin(Math.PI * p) * .05, rotation: 0, alpha: 1 };
    if (type === 'whip_down') return { x: 0, y: (side === 'out' ? p : -(1 - p)) * height * amount, scale: 1 + Math.sin(Math.PI * p) * .05, rotation: 0, alpha: 1 };
    if (type === 'zoom') return { x: 0, y: 0, scale: side === 'out' ? 1 + .42 * p : .58 + .42 * p, rotation: 0, alpha: side === 'out' ? 1 - p : p };
    if (type === 'spin') return { x: 0, y: 0, scale: side === 'out' ? 1 + .25 * p : .75 + .25 * p, rotation: (side === 'out' ? -1 : 1) * (side === 'out' ? p : 1 - p) * .42, alpha: side === 'out' ? 1 - p : p };
    return { x: 0, y: 0, scale: 1, rotation: 0, alpha: side === 'out' ? 1 - p : p };
  }

  let currentPanel = null, currentDestroy = null;
  function destroy() {
    if (currentDestroy) currentDestroy();
    currentDestroy = null; currentPanel = null;
  }

  function mount(host, item) {
    destroy();
    const spec = resolveDemo(item);
    const panel = make('section', 'library-preview');
    panel.append(make('h4', 'library-detail-heading', 'Przetestuj na swoim filmie'));
    if (spec.mode !== 'preview') {
      panel.append(make('div', 'library-preview-notice', spec.message));
      host.append(panel); currentPanel = panel; return;
    }
    panel.append(make('p', 'library-preview-copy', 'Wybierz film z urządzenia. Podgląd działa lokalnie i nie wysyła pliku na serwer.'));
    if (spec.approximate) panel.append(make('div', 'library-preview-note', 'PRZYBLIŻENIE · ' + spec.note));

    const fileRow = make('div', 'library-preview-file-row');
    const fileInput = make('input', 'library-preview-input');
    fileInput.type = 'file'; fileInput.accept = 'video/*'; fileInput.setAttribute('aria-label', 'Wybierz film do testu');
    const pick = make('button', 'library-action primary', 'WYBIERZ FILM Z URZĄDZENIA');
    pick.type = 'button'; pick.addEventListener('click', () => fileInput.click());
    const filename = make('span', 'library-preview-filename', 'Nie wybrano filmu');
    fileRow.append(pick, fileInput, filename); panel.append(fileRow);

    const canvas = make('canvas', 'library-preview-canvas');
    canvas.width = 540; canvas.height = 960;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#080b12'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    panel.append(canvas);

    const controls = make('div', 'library-preview-controls');
    const play = make('button', 'library-action', '▶ PODGLĄD');
    play.type = 'button'; play.disabled = true;
    const seek = make('input', 'library-preview-seek');
    seek.type = 'range'; seek.min = '0'; seek.max = '1'; seek.step = '.01'; seek.value = '0'; seek.disabled = true;
    const timeLabel = make('span', 'library-preview-time', '00:00 / 00:00');
    controls.append(play, seek, timeLabel); panel.append(controls);
    const status = make('div', 'library-preview-status', 'Najpierw wybierz film.');
    panel.append(status);
    if (spec.kind === 'transition') panel.append(make('p', 'library-preview-footnote', 'Przejście łączy dwa różne fragmenty tego samego filmu. Aplikacja wybierze je automatycznie.'));
    if (spec.type === 'tile_mosaic') panel.append(make('p', 'library-preview-footnote', 'Podgląd siatki używa jednego przesłanego źródła we wszystkich kafelkach. Dodatkowe filmy można dodać w normalnym projekcie.'));

    const video = document.createElement('video'), videoB = document.createElement('video');
    [video, videoB].forEach(v => { v.muted = true; v.playsInline = true; v.preload = 'auto'; v.className = 'library-preview-source'; panel.append(v); });

    let objectUrl = null, raf = 0, playing = false, disposed = false;
    let previewTime = 0, previewDuration = 0, transitionData = null, lastRate = 1;

    function setStatus(message, bad) { status.textContent = message; status.dataset.type = bad ? 'error' : 'success'; }
    function formatTime(s) {
      const n = Math.max(0, Number(s) || 0), minutes = Math.floor(n / 60);
      return String(minutes).padStart(2, '0') + ':' + (n % 60).toFixed(1).padStart(4, '0');
    }
    function seekVideo(v, t) {
      if (!v || !Number.isFinite(v.duration)) return;
      const target = clamp(t, 0, Math.max(0, v.duration - .04));
      if (Math.abs(v.currentTime - target) > .06) { try { v.currentTime = target; } catch (_) {} }
    }
    function updateControls(t) {
      seek.value = String(clamp(t, 0, previewDuration));
      timeLabel.textContent = formatTime(t) + ' / ' + formatTime(previewDuration);
    }
    function drawBackground() { ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, canvas.width, canvas.height); }

    function drawEffect(t) {
      const duration = Math.max(.01, video.duration || 1), p = clamp(video.currentTime / duration, 0, 1);
      if (spec.type === 'speed_ramp') {
        const rate = effectPlaybackRate(spec.params, p);
        if (Math.abs(rate - lastRate) > .02) { video.playbackRate = rate; lastRate = rate; }
      } else if (video.playbackRate !== 1) { video.playbackRate = 1; lastRate = 1; }
      if (spec.type === 'tile_mosaic') { drawTileMosaic(ctx, video, canvas.width, canvas.height, spec.params); return; }

      const q = ease(p, spec.params.easing || (spec.type === 'zoom' ? 'easeOutCubic' : 'linear'));
      let scale = 1, x = 0, y = 0, rotation = 0;
      let blur = 0, saturation = 1, grayscale = 0, contrast = 1, brightness = 1, glitch = 0, flash = 0, vignette = 0;
      if (spec.type === 'zoom') scale = Number(spec.params.from ?? 1) + (Number(spec.params.to ?? 1.08) - Number(spec.params.from ?? 1)) * q;
      if (spec.type === 'shake') {
        const env = Math.sin(Math.PI * p), intensity = clamp(spec.params.intensity ?? 7, 0, 60) * env;
        const frequency = clamp(spec.params.frequency ?? 28, 8, 60);
        x = Math.sin(t * frequency * 2.7) * intensity; y = Math.cos(t * frequency * 2.1) * intensity * .78;
      }
      if (spec.type === 'blur') blur = clamp(spec.params.amount ?? 4, 0, 24) * Math.sin(Math.PI * p);
      if (spec.type === 'saturation') saturation = clamp(spec.params.amount ?? 1.12, 0, 3);
      if (spec.type === 'monochrome') grayscale = clamp(spec.params.amount ?? 1, 0, 1);
      if (spec.type === 'contrast') contrast = clamp(spec.params.amount ?? 1.06, .3, 3);
      if (spec.type === 'brightness') brightness = clamp(spec.params.amount ?? 1.04, .2, 2.5);
      if (spec.type === 'glitch') glitch = clamp(spec.params.amount ?? 7, 0, 40) * Math.sin(Math.PI * p);
      if (spec.type === 'flash') flash = clamp(spec.params.opacity ?? .38, 0, 1) * Math.sin(Math.PI * p);
      if (spec.type === 'vignette') vignette = clamp(spec.params.amount ?? .18, 0, .9);
      if (spec.type === 'rotate') {
        const from = Number(spec.params.from) || 0, to = Number(spec.params.to) || 3;
        rotation = (from + (to - from) * q) * Math.PI / 180;
      }
      if (spec.type === 'compound') {
        for (const effect of (spec.effects || [])) {
          const start = Number(effect.start) || 0;
          const end = Number.isFinite(Number(effect.end)) ? Number(effect.end) : duration;
          const ep = clamp((t - start) / Math.max(.001, end - start), 0, 1);
          const raw = Number(effect.params?.amount);
          if (effect.type === 'brightness') {
            const amount = clamp(Number.isFinite(raw) ? raw : 1.1, .2, 2.5);
            brightness = effect.params?.pulse === true ? 1 + (amount - 1) * Math.sin(Math.PI * ep) : amount;
          }
          if (effect.type === 'saturation') {
            const amount = clamp(Number.isFinite(raw) ? raw : 1.5, 0, 3);
            saturation = effect.params?.pulse === true ? 1 + (amount - 1) * Math.sin(Math.PI * ep) : amount;
          }
        }
      }
      drawBackground();
      const filter = 'blur(' + blur.toFixed(2) + 'px) saturate(' + saturation.toFixed(2) + ') grayscale(' + grayscale.toFixed(2) + ') contrast(' + contrast.toFixed(2) + ') brightness(' + brightness.toFixed(2) + ')';
      drawBase(ctx, video, canvas.width, canvas.height, { x, y, scale, rotation, filter, glitch });
      drawVignette(ctx, canvas.width, canvas.height, vignette);
      if (flash > 0) {
        ctx.save(); ctx.globalAlpha = flash; ctx.fillStyle = spec.params.color || '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.restore();
      }
    }

    function drawTransition(t) {
      const a = transitionData, transitionStart = a.segmentSeconds - a.transitionSeconds, transitionEnd = a.segmentSeconds;
      drawBackground();
      if (t < transitionStart) { drawBase(ctx, video, canvas.width, canvas.height, { alpha: 1, scale: 1, rotation: 0 }); return; }
      if (t > transitionEnd) { drawBase(ctx, videoB, canvas.width, canvas.height, { alpha: 1, scale: 1, rotation: 0 }); return; }
      const p = ease(clamp((t - transitionStart) / a.transitionSeconds, 0, 1), spec.params.easing || 'easeInOut');
      if (spec.type === 'cut') { drawBase(ctx, p < .5 ? video : videoB, canvas.width, canvas.height, { alpha: 1, scale: 1, rotation: 0 }); return; }
      const out = transitionTransform(spec.type, p, 'out', canvas.width, canvas.height, spec.params);
      const incoming = transitionTransform(spec.type, p, 'in', canvas.width, canvas.height, spec.params);
      if (spec.type === 'glitch') {
        out.glitch = (1 - p) * Math.max(3, Number(spec.params.amount) || 14);
        incoming.glitch = p * Math.max(3, Number(spec.params.amount) || 14);
      }
      drawBase(ctx, video, canvas.width, canvas.height, out);
      drawBase(ctx, videoB, canvas.width, canvas.height, incoming);
      if (spec.type === 'flash') {
        const peak = Math.max(0, 1 - Math.abs(p - .5) * 2);
        ctx.fillStyle = spec.params.color || '#ffffff';
        ctx.globalAlpha = clamp(Number(spec.params.opacity) || .42, 0, .9) * peak;
        ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1;
      }
    }

    function renderAt(t) {
      if (!video.videoWidth || (spec.kind === 'transition' && !videoB.videoWidth)) return;
      if (spec.kind === 'effect') drawEffect(t); else drawTransition(t);
      updateControls(t);
    }
    function transitionTimes(t) {
      const a = transitionData, bInitial = a.bStart - a.rate * a.transitionStart;
      seekVideo(video, a.aStart + Math.min(t, a.segmentSeconds) * a.rate);
      seekVideo(videoB, bInitial + t * a.rate);
    }
    function frame() {
      if (disposed || !playing) return;
      if (spec.kind === 'effect') {
        if (video.ended) { playing = false; play.textContent = '▶ PODGLĄD'; renderAt(video.currentTime); cancelAnimationFrame(raf); return; }
        renderAt(video.currentTime);
      } else {
        const elapsed = (performance.now() - transitionData.clockStart) / 1000 + transitionData.clockBase;
        previewTime = clamp(elapsed, 0, previewDuration);
        renderAt(previewTime);
        if (previewTime >= previewDuration) {
          playing = false; video.pause(); videoB.pause(); play.textContent = '↻ ODTWÓRZ PONOWNIE'; return;
        }
      }
      raf = requestAnimationFrame(frame);
    }
    function stopPlayback() {
      playing = false; if (raf) cancelAnimationFrame(raf); raf = 0;
      video.pause(); videoB.pause(); play.textContent = '▶ PODGLĄD';
    }
    async function startPlayback() {
      if (!fileInput.files?.[0]) return;
      try {
        if (spec.kind === 'effect') {
          if (video.ended || video.currentTime >= video.duration - .05) video.currentTime = 0;
          video.playbackRate = 1; lastRate = 1; playing = true; await video.play();
        } else {
          if (previewTime >= previewDuration - .05) previewTime = 0;
          transitionTimes(previewTime);
          video.playbackRate = transitionData.rate; videoB.playbackRate = transitionData.rate;
          transitionData.clockBase = previewTime; transitionData.clockStart = performance.now();
          playing = true; await Promise.all([video.play(), videoB.play()]);
        }
        play.textContent = 'Ⅱ PAUZA'; raf = requestAnimationFrame(frame);
      } catch (error) {
        stopPlayback(); setStatus('Nie udało się uruchomić podglądu: ' + (error.message || error), true);
      }
    }

    play.addEventListener('click', () => {
      if (playing) { stopPlayback(); renderAt(spec.kind === 'effect' ? video.currentTime : previewTime); }
      else startPlayback();
    });
    seek.addEventListener('input', () => {
      if (!fileInput.files?.[0]) return;
      stopPlayback(); previewTime = Number(seek.value) || 0;
      if (spec.kind === 'effect') { seekVideo(video, previewTime); renderAt(previewTime); }
      else { transitionTimes(previewTime); renderAt(previewTime); }
    });

    fileInput.addEventListener('change', async () => {
      stopPlayback();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      const file = fileInput.files?.[0]; if (!file) return;
      if (!file.type.startsWith('video/')) { setStatus('Wybierz plik wideo.', true); return; }
      objectUrl = URL.createObjectURL(file); filename.textContent = file.name;
      play.disabled = true; seek.disabled = true; setStatus('Wczytywanie filmu lokalnie…');
      video.src = objectUrl; video.load();
      if (spec.kind === 'transition') { videoB.src = objectUrl; videoB.load(); }
      try {
        await new Promise((resolve, reject) => {
          if (video.readyState >= 1) resolve();
          else { video.addEventListener('loadedmetadata', resolve, { once: true }); video.addEventListener('error', () => reject(new Error('Nie można odczytać tego filmu.')), { once: true }); }
        });
        const waitForFrame = v => new Promise((resolve, reject) => {
          if (v.readyState >= 2 && v.videoWidth > 0) return resolve();
          v.addEventListener('loadeddata', resolve, { once: true });
          v.addEventListener('error', () => reject(new Error('Nie udało się zdekodować pierwszej klatki filmu.')), { once: true });
        });
        await waitForFrame(video);
        if (video.duration < 1.2) throw new Error('Film jest za krótki do czytelnego testu. Wybierz plik dłuższy niż 1,2 s.');
        if (spec.kind === 'transition') {
          await new Promise((resolve, reject) => {
            if (videoB.readyState >= 1) resolve();
            else { videoB.addEventListener('loadedmetadata', resolve, { once: true }); videoB.addEventListener('error', () => reject(new Error('Nie można otworzyć drugiego fragmentu filmu.')), { once: true }); }
          });
          await waitForFrame(videoB);
          const d = video.duration, segmentSeconds = Math.min(d * .35, 6), rate = segmentSeconds / 3;
          const aStart = d * .05, bStart = d * .55, transitionSeconds = .75, transitionStart = 3 - transitionSeconds;
          transitionData = { segmentSeconds, rate, aStart, bStart, transitionSeconds, transitionStart, clockStart: 0, clockBase: 0 };
          previewDuration = 3 + (3 - transitionSeconds);
          video.playbackRate = rate; videoB.playbackRate = rate; transitionTimes(0);
        } else {
          previewDuration = video.duration; seekVideo(video, 0);
        }
        seek.max = String(previewDuration); seek.value = '0'; seek.disabled = false;
        play.disabled = false; renderAt(0);
        setStatus(spec.approximate ? 'Film gotowy. Podgląd jest przybliżeniem, nie identycznym efektem referencyjnym.' : 'Film gotowy. Podgląd działa lokalnie w przeglądarce.', false);
      } catch (error) {
        setStatus(error.message || String(error), true); play.disabled = true; seek.disabled = true;
      }
    });

    host.append(panel); currentPanel = panel;
    currentDestroy = () => {
      disposed = true; stopPlayback();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      video.removeAttribute('src'); videoB.removeAttribute('src'); video.load(); videoB.load();
    };
  }

  window.addEventListener('pagehide', destroy, { once: true });
  document.querySelectorAll('.nav button').forEach(button => {
    button.addEventListener('click', () => { if (button.dataset.tab !== 'library') destroy(); });
  });
  window.EDIT_STUDIO_LIBRARY_PREVIEW = Object.freeze({ mount, destroy, resolveDemo });
})();