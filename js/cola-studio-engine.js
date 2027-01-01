(() => {
  'use strict';

  const canvas = document.getElementById('screen');
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const audio = document.getElementById('audio');
  const seek = document.getElementById('seek');
  const statusEl = document.getElementById('status');
  const playBtn = document.getElementById('play');
  const exportBtn = document.getElementById('export');
  const slotsRoot = document.getElementById('slots');
  const soundInput = document.getElementById('sound');
  const colorInput = document.getElementById('color');

  const W = 810;
  const H = 1080;
  const FPS = 30;
  const TOTAL_FRAMES = 418;
  const DURATION = TOTAL_FRAMES / FPS;
  const images = Array(12).fill(null);
  const objectUrls = Array(12).fill(null);

  let playing = false;
  let exporting = false;
  let rafId = 0;
  let exportRaf = 0;
  let audioGraph = null;

  // Timing follows the uploaded 0.3x reference, converted back to normal speed.
  // Most changes are hard cuts. Special transitions are only used where visible.
  const shots = [
    { at: 0.00, type: 'empty' },
    { at: 0.63, type: 'hero', asset: 0, scale: 0.91, endScale: 1.08, angle: -0.12, move: 'enter-right' },
    { at: 1.35, type: 'hero', asset: 0, scale: 1.02, endScale: 1.12, angle: 0.07, fx: 'whip' },
    { at: 1.95, type: 'duo', asset: 1, scale: 1.0, fx: 'hard' },
    { at: 2.50, type: 'trio', asset: 0, scale: 1.0, fx: 'hard' },
    { at: 3.15, type: 'trio', asset: 1, scale: 1.03, fx: 'hard' },
    { at: 3.50, type: 'trio', asset: 2, scale: 1.02, fx: 'hard' },
    { at: 3.83, type: 'hero', asset: 0, scale: 1.14, endScale: 1.20, angle: -0.08, fx: 'whip' },
    { at: 4.45, type: 'hero', asset: 0, scale: 1.04, endScale: 1.10, angle: 0.04, fx: 'hard' },
    { at: 5.08, type: 'hero', asset: 1, scale: 0.98, endScale: 1.12, angle: -0.04, fx: 'hard' },
    { at: 5.72, type: 'trio', asset: 0, scale: 1.0, fx: 'whip' },
    { at: 5.95, type: 'hero', asset: 0, scale: 1.05, endScale: 1.10, angle: 0.02, fx: 'x' },
    { at: 6.45, type: 'hero', asset: 1, scale: 1.12, endScale: 1.18, angle: -0.05, fx: 'hard' },
    { at: 6.98, type: 'hero', asset: 0, scale: 1.02, endScale: 1.12, angle: 0.06, fx: 'hard' },
    { at: 7.62, type: 'duo', asset: 1, scale: 1.0, fx: 'hard' },
    { at: 8.25, type: 'trio', asset: 0, scale: 1.0, fx: 'whip' },
    { at: 8.59, type: 'hero', asset: 0, scale: 1.04, endScale: 1.16, angle: -0.08, fx: 'whip' },
    { at: 8.86, type: 'hero', asset: 1, scale: 1.00, endScale: 1.10, angle: 0.06, fx: 'hard' },
    { at: 9.52, type: 'hero', asset: 0, scale: 0.94, endScale: 1.18, angle: -0.05, fx: 'zoom' },
    { at: 10.15, type: 'duo', asset: 1, scale: 1.02, fx: 'whip' },
    { at: 10.78, type: 'trio', asset: 0, scale: 1.0, fx: 'hard' },
    { at: 10.97, type: 'hero', asset: 0, scale: 1.07, endScale: 1.14, angle: -0.04, fx: 'glitch' },
    { at: 11.40, type: 'hero', asset: 0, scale: 1.10, endScale: 1.16, angle: 0.05, fx: 'halftone' },
    { at: 12.02, type: 'hero', asset: 0, scale: 1.02, endScale: 1.13, angle: -0.06, fx: 'whip' },
    { at: 12.66, type: 'trio', asset: 0, scale: 1.0, fx: 'hard' },
    { at: 13.20, type: 'trio', asset: 0, scale: 1.0, fx: 'fade' }
  ];

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const smooth = p => { p = clamp(p, 0, 1); return p * p * (3 - 2 * p); };
  const easeOut = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  const activeImages = () => images.map((image, index) => image ? { image, index } : null).filter(Boolean);
  const getImage = index => {
    const list = activeImages();
    if (!list.length) return null;
    return list[((index % list.length) + list.length) % list.length].image;
  };

  const previousFrame = document.createElement('canvas');
  const currentFrame = document.createElement('canvas');
  const effectFrame = document.createElement('canvas');
  [previousFrame, currentFrame, effectFrame].forEach(c => { c.width = W; c.height = H; });
  const prevCtx = previousFrame.getContext('2d');
  const currentCtx = currentFrame.getContext('2d');
  const effectCtx = effectFrame.getContext('2d');

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message || '';
  }

  function clock(t) {
    const minutes = Math.floor(t / 60);
    const seconds = (t % 60).toFixed(2).padStart(5, '0');
    return String(minutes).padStart(2, '0') + ':' + seconds;
  }

  function updateReadout(t) {
    const node = document.getElementById('timecode');
    if (node) node.textContent = clock(t) + ' / ' + clock(DURATION);
  }

  function updateAssetCount() {
    const count = activeImages().length;
    const node = document.getElementById('asset-count');
    if (node) node.textContent = count + ' / 12';
    if (playBtn) playBtn.disabled = count < 2 || exporting;
    if (exportBtn) exportBtn.disabled = count < 2 || exporting;
  }

  function loadAsset(index, file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Wybierz obraz PNG, WebP lub JPG.');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (objectUrls[index]) URL.revokeObjectURL(objectUrls[index]);
      images[index] = img;
      objectUrls[index] = url;
      drawSlot(index);
      updateAssetCount();
      drawCurrent();
      setStatus('Dodano obraz ' + (index + 1) + '.');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('Nie można odczytać tego obrazu.');
    };
    img.src = url;
  }

  function drawSlot(index) {
    const host = document.getElementById('slot-' + index);
    if (!host) return;
    host.replaceChildren();

    const label = document.createElement('label');
    label.className = 'slot';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/webp,image/jpeg';
    input.setAttribute('aria-label', 'Wybierz obraz ' + (index + 1));

    if (images[index]) {
      const thumb = document.createElement('img');
      thumb.src = objectUrls[index];
      thumb.alt = 'Obraz ' + (index + 1);
      const caption = document.createElement('small');
      caption.textContent = 'Obraz ' + (index + 1) + ' · zmień';
      label.append(thumb, caption, input);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-asset';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Usuń obraz ' + (index + 1));
      remove.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        images[index] = null;
        if (objectUrls[index]) URL.revokeObjectURL(objectUrls[index]);
        objectUrls[index] = null;
        drawSlot(index);
        updateAssetCount();
        drawCurrent();
      });
      host.append(label, remove);
    } else {
      label.append('＋ ' + (index + 1), input);
      host.append(label);
    }
    input.addEventListener('change', event => loadAsset(index, event.target.files && event.target.files[0]));
  }

  function fillBase(target) {
    // A flat user-selected colour only. No generated scene, particles or backdrop.
    target.save();
    target.globalCompositeOperation = 'source-over';
    target.globalAlpha = 1;
    target.filter = 'none';
    target.fillStyle = colorInput ? colorInput.value : '#000000';
    target.fillRect(0, 0, W, H);
    target.restore();
  }

  function drawImageLayer(target, image, x, y, maxW, maxH, scale, angle, options) {
    if (!image) return;
    const opts = options || {};
    const fit = Math.min(maxW / image.width, maxH / image.height);
    const width = image.width * fit * scale;
    const height = image.height * fit * scale;
    const motionX = opts.motionX || 0;
    const blur = Math.max(0, opts.blur || 0);
    const echoes = Math.max(0, opts.echoes || 0);

    target.save();
    target.translate(x, y);
    target.rotate(angle || 0);

    // Echo copies are the same uploaded source image, used only during reference whip moves.
    for (let i = echoes; i >= 1; i--) {
      target.save();
      target.globalAlpha = Math.min(0.22, 0.055 * (echoes - i + 1));
      target.filter = blur ? 'blur(' + Math.max(1, blur * (i / echoes)) + 'px)' : 'none';
      target.drawImage(image, -width / 2 - motionX * i / echoes, -height / 2, width, height);
      target.restore();
    }

    target.globalAlpha = 1;
    target.filter = blur ? 'blur(' + blur + 'px)' : 'none';
    target.drawImage(image, -width / 2, -height / 2, width, height);
    target.restore();
  }

  function renderShot(target, shot, time, progress) {
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = 1;
    target.filter = 'none';
    target.clearRect(0, 0, W, H);
    fillBase(target);

    if (shot.type === 'empty') {
      target.restore();
      return;
    }

    const list = activeImages();
    if (!list.length) {
      target.restore();
      return;
    }

    const p = easeOut(progress);
    const selected = shot.asset || 0;
    const source = getImage(selected);
    const scale = (shot.scale || 1) + ((shot.endScale || shot.scale || 1) - (shot.scale || 1)) * p;
    const drift = shot.move === 'enter-right' ? (1 - smooth(progress)) * W * 0.17 : Math.sin(progress * Math.PI) * 7;

    if (shot.type === 'hero') {
      let blur = 0;
      let echoes = 0;
      let motionX = 0;
      if (shot.fx === 'whip' && progress < 0.18) {
        const strength = 1 - smooth(progress / 0.18);
        blur = 9 * strength;
        echoes = strength > 0.12 ? 3 : 0;
        motionX = W * 0.035 * strength;
      }
      drawImageLayer(
        target, source,
        W * 0.5 + drift, H * 0.5,
        W * 0.82, H * 0.90,
        scale, shot.angle || 0,
        { blur, echoes, motionX }
      );
    } else if (shot.type === 'duo') {
      const second = getImage(selected + 1);
      drawImageLayer(target, source, W * 0.31, H * 0.51, W * 0.55, H * 0.82, scale * 0.98, -0.075, {});
      drawImageLayer(target, second, W * 0.72, H * 0.51, W * 0.52, H * 0.82, scale * 0.96, 0.075, {});
    } else if (shot.type === 'trio') {
      const second = getImage(selected + 1);
      const third = list.length >= 3 ? getImage(selected + 2) : null;
      if (third) {
        drawImageLayer(target, source, W * 0.19, H * 0.53, W * 0.38, H * 0.72, scale * 0.94, -0.10, {});
        drawImageLayer(target, second, W * 0.50, H * 0.49, W * 0.43, H * 0.82, scale * 1.02, 0, {});
        drawImageLayer(target, third, W * 0.81, H * 0.53, W * 0.38, H * 0.72, scale * 0.94, 0.10, {});
      } else {
        drawImageLayer(target, source, W * 0.31, H * 0.51, W * 0.55, H * 0.82, scale * 0.98, -0.075, {});
        drawImageLayer(target, second, W * 0.72, H * 0.51, W * 0.52, H * 0.82, scale * 0.96, 0.075, {});
      }
    }

    target.restore();
  }

  function sceneIndexAt(time) {
    let index = 0;
    for (let i = 1; i < shots.length; i++) {
      if (time >= shots[i].at) index = i;
      else break;
    }
    return index;
  }

  function drawWhipTransition(target, previous, current, elapsed) {
    const p = smooth(elapsed / 0.15);
    const strength = 1 - p;
    target.save();
    target.globalAlpha = 0.52 * strength;
    target.filter = 'blur(' + (2 + 9 * strength) + 'px)';
    target.drawImage(previous, -W * 0.055 * p, 0, W, H);
    target.restore();

    target.save();
    target.globalAlpha = 0.15 * strength;
    target.filter = 'blur(' + (3 + 7 * strength) + 'px)';
    target.drawImage(current, W * 0.035 * strength, 0, W, H);
    target.restore();

    target.save();
    target.globalAlpha = 1;
    target.filter = 'none';
    target.drawImage(current, 0, 0, W, H);
    target.restore();
  }

  function drawZoomTransition(target, previous, current, elapsed) {
    const p = smooth(elapsed / 0.16);
    const scaleOut = 1 + 0.085 * (1 - p);
    const scaleIn = 1 + 0.055 * (1 - p);
    target.save();
    target.globalAlpha = 0.30 * (1 - p);
    target.filter = 'blur(' + (2 + 8 * (1 - p)) + 'px)';
    target.translate(W / 2, H / 2);
    target.scale(scaleOut, scaleOut);
    target.drawImage(previous, -W / 2, -H / 2, W, H);
    target.restore();

    target.save();
    target.globalAlpha = 0.20 * (1 - p);
    target.filter = 'blur(' + (2 + 7 * (1 - p)) + 'px)';
    target.translate(W / 2, H / 2);
    target.scale(scaleIn, scaleIn);
    target.drawImage(current, -W / 2, -H / 2, W, H);
    target.restore();

    target.save();
    target.globalAlpha = 1;
    target.filter = 'none';
    target.drawImage(current, 0, 0, W, H);
    target.restore();
  }

  function drawGeometricX(target, time) {
    const start = 5.95;
    const end = 6.42;
    if (time < start || time > end) return;
    const p = (time - start) / (end - start);
    const enter = smooth(Math.min(1, p / 0.36));
    const leave = smooth(Math.max(0, (1 - p) / 0.30));
    const alpha = Math.min(enter, leave);
    const width = 74 * enter;
    target.save();
    target.globalAlpha = alpha * 0.96;
    target.strokeStyle = '#f1e4ce';
    target.lineWidth = width;
    target.lineCap = 'butt';
    target.lineJoin = 'miter';
    target.beginPath();
    target.moveTo(-W * 0.12, -H * 0.06);
    target.lineTo(W * 1.12, H * 1.06);
    target.moveTo(W * 1.12, -H * 0.06);
    target.lineTo(-W * 0.12, H * 1.06);
    target.stroke();
    target.restore();
  }

  function applyHorizontalGlitch(target, time) {
    const start = 10.97;
    const end = 11.32;
    if (time < start || time > end) return;
    const p = (time - start) / (end - start);
    const strength = Math.sin(p * Math.PI);
    effectCtx.clearRect(0, 0, W, H);
    effectCtx.drawImage(currentFrame, 0, 0);
    target.save();
    target.globalAlpha = 0.90;
    target.drawImage(effectFrame, 0, 0);
    const bands = [
      { y: H * 0.30, h: H * 0.055, x: -24 * strength },
      { y: H * 0.47, h: H * 0.035, x: 18 * strength },
      { y: H * 0.66, h: H * 0.045, x: -15 * strength }
    ];
    for (const band of bands) {
      target.drawImage(effectFrame, 0, band.y, W, band.h, band.x, band.y, W, band.h);
    }
    target.restore();
  }

  function applyHalftone(target, time) {
    const start = 11.40;
    const end = 11.94;
    if (time < start || time > end) return;
    const p = (time - start) / (end - start);
    const alpha = 0.12 + 0.20 * Math.sin(p * Math.PI);
    const spacing = 12;
    target.save();
    target.globalAlpha = alpha;
    target.fillStyle = '#080609';
    for (let y = 0; y < H; y += spacing) {
      for (let x = 0; x < W; x += spacing) {
        const radius = 1.1 + 1.5 * (0.5 + 0.5 * Math.sin((x + y) * 0.018));
        target.beginPath();
        target.arc(x + spacing / 2, y + spacing / 2, radius, 0, Math.PI * 2);
        target.fill();
      }
    }
    target.restore();
  }

  function drawAt(time) {
    const t = clamp(time, 0, DURATION);
    const index = sceneIndexAt(t);
    const shot = shots[index];
    const nextStart = index < shots.length - 1 ? shots[index + 1].at : DURATION;
    const progress = clamp((t - shot.at) / Math.max(0.001, nextStart - shot.at), 0, 1);

    renderShot(currentCtx, shot, t, progress);
    ctx.clearRect(0, 0, W, H);

    const elapsed = t - shot.at;
    if (index > 0 && shot.fx === 'whip' && elapsed >= 0 && elapsed < 0.15) {
      renderShot(prevCtx, shots[index - 1], shot.at, 1);
      drawWhipTransition(ctx, previousFrame, currentFrame, elapsed);
    } else if (index > 0 && shot.fx === 'zoom' && elapsed >= 0 && elapsed < 0.16) {
      renderShot(prevCtx, shots[index - 1], shot.at, 1);
      drawZoomTransition(ctx, previousFrame, currentFrame, elapsed);
    } else {
      ctx.drawImage(currentFrame, 0, 0, W, H);
    }

    if (shot.fx === 'x' || (t >= 5.95 && t <= 6.42)) drawGeometricX(ctx, t);
    applyHorizontalGlitch(ctx, t);
    applyHalftone(ctx, t);

    // Fade down to black at the end of the actual edit; no CapCut outro is added.
    if (t >= 13.20) {
      const alpha = smooth((t - 13.20) / 0.48);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  function drawEmptyState() {
    fillBase(ctx);
    // Neutral instruction only. No decorative objects or simulated scene content.
    ctx.save();
    ctx.fillStyle = '#b6b0bd';
    ctx.textAlign = 'center';
    ctx.font = '26px system-ui';
    ctx.fillText('Dodaj obrazy, aby zobaczyć podgląd', W / 2, H / 2);
    ctx.restore();
  }

  function drawCurrent() {
    if (activeImages().length < 2) drawEmptyState();
    else drawAt(+seek.value / FPS);
    updateReadout(+seek.value / FPS);
  }

  function updateTime(time) {
    if (seek) seek.value = String(Math.round(clamp(time, 0, DURATION) * FPS));
    updateReadout(time);
  }

  function stopPlayback() {
    playing = false;
    cancelAnimationFrame(rafId);
    audio.pause();
    playBtn.textContent = '▶ Odtwórz';
  }

  function playbackTick() {
    if (!playing) return;
    const time = Math.min(DURATION, audio.currentTime || 0);
    updateTime(time);
    drawAt(time);
    if (audio.ended || time >= DURATION - 0.005) {
      stopPlayback();
      audio.currentTime = 0;
      updateTime(0);
      drawCurrent();
      return;
    }
    rafId = requestAnimationFrame(playbackTick);
  }

  async function getAudioGraph() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Ta przeglądarka nie obsługuje eksportu audio.');
    if (!audioGraph) {
      const context = new AudioCtx();
      const source = context.createMediaElementSource(audio);
      source.connect(context.destination);
      audioGraph = { context, source };
    }
    if (audioGraph.context.state === 'suspended') await audioGraph.context.resume();
    return audioGraph;
  }

  function supportedMime() {
    if (!window.MediaRecorder) return '';
    const formats = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    return formats.find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  function setExporting(value) {
    exporting = value;
    updateAssetCount();
    playBtn.disabled = value || activeImages().length < 2;
    exportBtn.disabled = value || activeImages().length < 2;
    if (value) playBtn.textContent = 'Renderowanie…';
    else playBtn.textContent = '▶ Odtwórz';
  }

  async function exportVideo() {
    if (activeImages().length < 2) {
      setStatus('Dodaj co najmniej 2 obrazy przed eksportem.');
      return;
    }
    const mime = supportedMime();
    if (!canvas.captureStream || !mime) {
      setStatus('Eksport wymaga aktualnego Chrome lub Edge.');
      return;
    }

    stopPlayback();
    setExporting(true);
    let stream = null;
    let recorder = null;
    let destination = null;

    try {
      const graph = await getAudioGraph();
      destination = graph.context.createMediaStreamDestination();
      graph.source.connect(destination);
      stream = canvas.captureStream(FPS);
      destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));

      recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10000000 });
      const chunks = [];
      recorder.addEventListener('dataavailable', event => {
        if (event.data && event.data.size) chunks.push(event.data);
      });

      const completed = new Promise((resolve, reject) => {
        recorder.addEventListener('stop', resolve, { once: true });
        recorder.addEventListener('error', event => reject(event.error || new Error('Błąd rejestratora.')), { once: true });
      });

      recorder.start(250);
      audio.currentTime = 0;
      drawAt(0);
      await audio.play();

      let lastPercent = -1;
      const render = () => {
        const time = Math.min(DURATION, audio.currentTime || 0);
        drawAt(time);
        updateTime(time);
        const percent = Math.min(100, Math.round(time / DURATION * 100));
        if (percent !== lastPercent) {
          setStatus('Eksport filmu: ' + percent + '%');
          lastPercent = percent;
        }
        if (audio.ended || time >= DURATION - 0.005) {
          audio.pause();
          if (recorder.state === 'recording') recorder.stop();
          return;
        }
        exportRaf = requestAnimationFrame(render);
      };
      exportRaf = requestAnimationFrame(render);
      await completed;

      const blob = new Blob(chunks, { type: mime });
      if (!blob.size) throw new Error('Plik eksportu jest pusty.');
      const extension = mime.includes('mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'cola-cut-edit.' + extension;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setStatus('Film zapisany w formacie ' + extension.toUpperCase() + '.');
    } catch (error) {
      if (recorder && recorder.state === 'recording') recorder.stop();
      setStatus('Eksport nieudany: ' + (error && error.message ? error.message : 'nieznany błąd'));
    } finally {
      cancelAnimationFrame(exportRaf);
      audio.pause();
      if (destination && audioGraph) {
        try { audioGraph.source.disconnect(destination); } catch (_) {}
      }
      if (stream) stream.getTracks().forEach(track => track.stop());
      setExporting(false);
      updateTime(0);
      drawCurrent();
    }
  }

  if (window.STUDIO_AUDIO) audio.src = window.STUDIO_AUDIO;

  if (soundInput) {
    soundInput.addEventListener('change', event => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      stopPlayback();
      if (audio.dataset.customUrl) URL.revokeObjectURL(audio.dataset.customUrl);
      const url = URL.createObjectURL(file);
      audio.dataset.customUrl = url;
      audio.src = url;
      audio.load();
      setStatus('Wczytano własny dźwięk.');
    });
  }

  seek.min = '0';
  seek.max = String(TOTAL_FRAMES);
  seek.value = '0';
  seek.addEventListener('input', () => {
    if (playing) stopPlayback();
    const time = +seek.value / FPS;
    if (Number.isFinite(audio.duration)) audio.currentTime = Math.min(time, Math.max(0, audio.duration - 0.02));
    drawCurrent();
  });

  playBtn.addEventListener('click', async () => {
    if (activeImages().length < 2) {
      setStatus('Dodaj minimum 2 obrazy przed odtwarzaniem.');
      return;
    }
    if (playing) {
      stopPlayback();
      return;
    }
    if (audio.readyState < 2) {
      setStatus('Dźwięk jest jeszcze wczytywany. Spróbuj ponownie za chwilę.');
      return;
    }
    if (+seek.value >= TOTAL_FRAMES - 2 || audio.currentTime >= DURATION - 0.05) {
      audio.currentTime = 0;
      seek.value = '0';
    } else {
      audio.currentTime = Math.min(+seek.value / FPS, Math.max(0, audio.duration - 0.02));
    }
    try {
      await audio.play();
      playing = true;
      playBtn.textContent = 'Ⅱ Pauza';
      playbackTick();
    } catch (error) {
      setStatus('Nie można odtworzyć dźwięku: ' + error.message);
    }
  });

  exportBtn.addEventListener('click', exportVideo);
  if (colorInput) colorInput.addEventListener('input', drawCurrent);

  for (let i = 0; i < 12; i++) {
    const slot = document.createElement('div');
    slot.className = 'slot-wrap';
    slot.id = 'slot-' + i;
    slotsRoot.appendChild(slot);
    drawSlot(i);
  }

  audio.addEventListener('error', () => setStatus('Nie udało się wczytać podkładu. Możesz wybrać własny plik audio.'));
  updateAssetCount();
  drawCurrent();
})();