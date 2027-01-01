(() => {
  'use strict';

  const canvas = document.getElementById('screen');
  if (!canvas) return;

  const ctx = canvas.getContext('2d', { alpha: false });
  const audio = document.getElementById('audio');
  const seek = document.getElementById('seek');
  const statusEl = document.getElementById('status');
  const playBtn = document.getElementById('play');
  const exportBtn = document.getElementById('export');
  const slotsRoot = document.getElementById('slots');
  const soundInput = document.getElementById('sound');

  // The reference is 25 fps. Do not ask mobile browsers to capture 30 fps.
  const W = 810;
  const H = 1080;
  const FPS = 25;
  const TOTAL_FRAMES = 348;
  const DURATION = TOTAL_FRAMES / FPS;
  const images = Array(12).fill(null);
  const objectUrls = Array(12).fill(null);
  const slotHints = [
    '01 · Zbliżenie główne',
    '02 · Mokre / zimne główne',
    '03 · Kompozycja główna',
    '04 · Zbliżenie alternatywne',
    '05 · Mokre / zimne alternatywne',
    '06 · Kompozycja alternatywna',
    '07 · Zbliżenie alternatywne',
    '08 · Mokre / zimne alternatywne',
    '09 · Kompozycja alternatywna',
    '10 · Zbliżenie alternatywne',
    '11 · Mokre / zimne alternatywne',
    '12 · Kompozycja alternatywna'
  ];

  let playing = false;
  let exporting = false;
  let rafId = 0;
  let exportRaf = 0;
  let audioGraph = null;

  // Source slots are fixed: 1 = close-up / hero, 2 = cold or wet product,
  // 3 = multi-product composition. Extra slots can hold alternate source images.
  // Shot times are taken from the user's slowed reference and converted to normal speed.
  // Cuts stay hard unless the reference visibly contains a whip / zoom transition.
  const shots = [
    { at: 0.00, asset: null, type: 'empty' },
    { at: 0.70, asset: 0, type: 'enter', startScale: 0.94, endScale: 1.02, angle: -0.10 },
    { at: 1.35, asset: 0, type: 'full', startScale: 1.04, endScale: 1.09, angle: 0.08, fx: 'whip' },
    { at: 1.44, asset: 1, type: 'full', startScale: 1.00, endScale: 1.04, angle: -0.025 },
    { at: 1.95, asset: 2, type: 'full', startScale: 1.02, endScale: 1.06, fx: 'whip' },
    { at: 2.07, asset: 2, type: 'full', startScale: 1.02, endScale: 1.07 },
    { at: 2.61, asset: 5, fallback: 2, type: 'full', startScale: 1.05, endScale: 1.10, fx: 'whip' },
    { at: 2.70, asset: 2, type: 'full', startScale: 1.08, endScale: 1.12 },
    { at: 3.15, asset: 8, fallback: 2, type: 'full', startScale: 1.04, endScale: 1.10 },
    { at: 3.50, asset: 11, fallback: 2, type: 'full', startScale: 1.08, endScale: 1.12 },
    { at: 3.60, asset: 3, fallback: 0, type: 'full', startScale: 1.04, endScale: 1.12, fx: 'whip' },
    { at: 3.87, asset: 0, type: 'full', startScale: 1.12, endScale: 1.16, angle: -0.035 },
    { at: 4.41, asset: 6, fallback: 0, type: 'full', startScale: 1.16, endScale: 1.19 },
    { at: 4.50, asset: 4, fallback: 1, type: 'full', startScale: 1.00, endScale: 1.06, fx: 'whip' },
    { at: 4.59, asset: 1, type: 'full', startScale: 1.02, endScale: 1.07 },
    { at: 5.08, asset: 7, fallback: 1, type: 'full', startScale: 1.06, endScale: 1.10 },
    { at: 5.13, asset: 5, fallback: 2, type: 'full', startScale: 1.00, endScale: 1.05, fx: 'whip' },
    { at: 5.22, asset: 8, fallback: 2, type: 'full', startScale: 1.02, endScale: 1.07 },
    { at: 5.67, asset: 10, fallback: 1, type: 'full', startScale: 1.02, endScale: 1.06, fx: 'whip' },
    { at: 5.76, asset: 1, type: 'full', startScale: 1.02, endScale: 1.06 },
    { at: 6.30, asset: 6, fallback: 0, type: 'full', startScale: 1.10, endScale: 1.16, fx: 'whip' },
    { at: 6.39, asset: 9, fallback: 0, type: 'full', startScale: 1.12, endScale: 1.17, angle: -0.035 },
    { at: 6.93, asset: 3, fallback: 0, type: 'full', startScale: 1.16, endScale: 1.19 },
    { at: 7.02, asset: 7, fallback: 1, type: 'full', startScale: 1.00, endScale: 1.06, fx: 'whip' },
    { at: 7.11, asset: 4, fallback: 1, type: 'full', startScale: 1.02, endScale: 1.07 },
    { at: 7.56, asset: 8, fallback: 2, type: 'full', startScale: 1.02, endScale: 1.07, fx: 'whip' },
    { at: 7.65, asset: 5, fallback: 2, type: 'full', startScale: 1.04, endScale: 1.09 },
    { at: 8.19, asset: 10, fallback: 1, type: 'full', startScale: 1.02, endScale: 1.07, fx: 'whip' },
    { at: 8.28, asset: 4, fallback: 1, type: 'full', startScale: 1.04, endScale: 1.09 },
    { at: 8.64, asset: 9, fallback: 0, type: 'full', startScale: 1.08, endScale: 1.15, fx: 'whip' },
    { at: 8.73, asset: 3, fallback: 0, type: 'full', startScale: 1.10, endScale: 1.16 },
    { at: 8.91, asset: 6, fallback: 0, type: 'full', startScale: 1.14, endScale: 1.22 },
    { at: 9.45, asset: 9, fallback: 0, type: 'full', startScale: 1.12, endScale: 1.16 },
    { at: 9.54, asset: 10, fallback: 1, type: 'full', startScale: 1.00, endScale: 1.06, fx: 'whip' },
    { at: 10.08, asset: 11, fallback: 2, type: 'full', startScale: 1.02, endScale: 1.07, fx: 'whip' },
    { at: 10.17, asset: 5, fallback: 2, type: 'full', startScale: 1.04, endScale: 1.09 },
    { at: 10.71, asset: 7, fallback: 1, type: 'full', startScale: 1.02, endScale: 1.07, fx: 'whip' },
    { at: 10.80, asset: 4, fallback: 1, type: 'full', startScale: 1.04, endScale: 1.09 },
    { at: 11.34, asset: 3, fallback: 0, type: 'full', startScale: 1.04, endScale: 1.10, fx: 'whip' },
    { at: 11.40, asset: 6, fallback: 0, type: 'full', startScale: 1.06, endScale: 1.12, fx: 'halftone' },
    { at: 11.70, asset: 9, fallback: 0, type: 'full', startScale: 1.12, endScale: 1.16 },
    { at: 11.97, asset: 0, type: 'full', startScale: 1.12, endScale: 1.16 },
    { at: 12.02, asset: 10, fallback: 1, type: 'full', startScale: 1.00, endScale: 1.06, fx: 'whip' },
    { at: 12.06, asset: 4, fallback: 1, type: 'full', startScale: 1.02, endScale: 1.07 },
    { at: 12.60, asset: 11, fallback: 2, type: 'full', startScale: 1.00, endScale: 1.06, fx: 'whip' },
    { at: 12.69, asset: 5, fallback: 2, type: 'full', startScale: 1.02, endScale: 1.08 },
    { at: 13.20, asset: 8, fallback: 2, type: 'full', startScale: 1.04, endScale: 1.08 }
  ];

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const smooth = value => {
    const p = clamp(value, 0, 1);
    return p * p * (3 - 2 * p);
  };
  const easeOut = value => 1 - Math.pow(1 - clamp(value, 0, 1), 3);
  const loadedCount = () => images.filter(Boolean).length;

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message || '';
  }

  function clock(time) {
    const safe = clamp(time, 0, DURATION);
    const minutes = Math.floor(safe / 60);
    const seconds = (safe % 60).toFixed(2).padStart(5, '0');
    return String(minutes).padStart(2, '0') + ':' + seconds;
  }

  function updateReadout(time) {
    const node = document.getElementById('timecode');
    if (node) node.textContent = clock(time) + ' / ' + clock(DURATION);
  }

  function updateAssetCount() {
    const count = loadedCount();
    const node = document.getElementById('asset-count');
    if (node) node.textContent = count + ' / 12';
    if (playBtn) playBtn.disabled = count < 2 || exporting;
    if (exportBtn) exportBtn.disabled = count < 2 || exporting;
  }

  // Each alternate slot belongs to one fixed role. Missing alternates fall back
  // only to that role's main source, never to an unrelated image.
  function getImage(slotIndex, fallbackIndex) {
    if (slotIndex != null && images[slotIndex]) return images[slotIndex];
    if (fallbackIndex != null && images[fallbackIndex]) return images[fallbackIndex];

    // A missing scene type falls back to an available main source, never to black.
    if (fallbackIndex === 2 || slotIndex === 2) return images[1] || images[0] || null;
    if (fallbackIndex === 1 || slotIndex === 1) return images[0] || null;
    return images.find(Boolean) || null;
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
      caption.textContent = slotHints[index] + ' · zmień';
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
      const plus = document.createElement('span');
      plus.textContent = '+';
      const caption = document.createElement('small');
      caption.textContent = slotHints[index];
      label.append(plus, caption, input);
      host.append(label);
    }

    input.addEventListener('change', event => loadAsset(index, event.target.files && event.target.files[0]));
  }

  function loadAsset(index, file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Wybierz obraz PNG, WebP lub JPG.');
      return;
    }

    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (objectUrls[index]) URL.revokeObjectURL(objectUrls[index]);
      images[index] = image;
      objectUrls[index] = url;
      drawSlot(index);
      updateAssetCount();
      drawCurrent();
      setStatus('Dodano obraz ' + (index + 1) + '.');
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('Nie można odczytać tego obrazu.');
    };
    image.src = url;
  }

  function fillBase(target) {
    // The only generated pixels are a plain black backing behind transparent PNG areas.
    target.save();
    target.globalAlpha = 1;
    target.globalCompositeOperation = 'source-over';
    target.filter = 'none';
    target.fillStyle = '#000000';
    target.fillRect(0, 0, W, H);
    target.restore();
  }

  function imageSize(image) {
    return {
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height
    };
  }

  function drawSourceImage(target, image, x, y, maxWidth, maxHeight, scale, angle, options) {
    if (!image) return;
    const opts = options || {};
    const size = imageSize(image);
    if (!size.width || !size.height) return;

    const fit = Math.min(maxWidth / size.width, maxHeight / size.height);
    const width = size.width * fit * scale;
    const height = size.height * fit * scale;

    target.save();
    target.globalAlpha = opts.alpha == null ? 1 : opts.alpha;
    target.translate(x + (opts.offsetX || 0), y + (opts.offsetY || 0));
    target.rotate(angle || 0);
    target.filter = opts.blur ? 'blur(' + opts.blur + 'px)' : 'none';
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

    const image = getImage(shot.asset, shot.fallback);
    if (!image) {
      target.restore();
      return;
    }

    const p = easeOut(progress);
    const startScale = shot.startScale == null ? 1 : shot.startScale;
    const endScale = shot.endScale == null ? startScale : shot.endScale;
    const scale = startScale + (endScale - startScale) * p;

    if (shot.type === 'enter') {
      const x = W * (1.10 - 0.36 * smooth(progress));
      const y = H * (0.50 + 0.025 * Math.sin(progress * Math.PI));
      drawSourceImage(
        target, image, x, y,
        W * 0.48, H * 0.57,
        scale, shot.angle || 0,
        { offsetX: 0 }
      );
    } else {
      const driftX = Math.sin(progress * Math.PI) * 7;
      const driftY = Math.cos(progress * Math.PI * 2) * 3;
      drawSourceImage(
        target, image, W * 0.5 + driftX, H * 0.5 + driftY,
        W * 1.04, H * 1.04,
        scale, shot.angle || 0,
        {}
      );
    }

    target.restore();
  }

  const previousFrame = document.createElement('canvas');
  const currentFrame = document.createElement('canvas');
  const effectFrame = document.createElement('canvas');
  [previousFrame, currentFrame, effectFrame].forEach(buffer => {
    buffer.width = W;
    buffer.height = H;
  });

  const previousCtx = previousFrame.getContext('2d');
  const currentCtx = currentFrame.getContext('2d');
  const effectCtx = effectFrame.getContext('2d');

  function drawWhipTransition(target, previous, current, elapsed) {
    const duration = 0.12;
    const p = clamp(elapsed / duration, 0, 1);
    const eased = smooth(p);
    const strength = 1 - eased;
    const direction = 1;

    target.save();
    target.globalAlpha = 1 - eased;
    target.filter = 'blur(' + (1 + 8 * strength) + 'px)';
    target.drawImage(previous, -direction * W * 0.17 * eased, 0, W, H);
    target.restore();

    // Multiple displaced copies of the actual next frame create a directional trail.
    // No drawn streaks or decorative particles are added.
    for (let i = 0; i < 6; i++) {
      const amount = i / 5;
      const offset = direction * W * (0.16 * strength) * amount;
      const alpha = (0.035 + amount * 0.035) * strength;
      target.save();
      target.globalAlpha = alpha;
      target.filter = 'blur(' + (2 + 11 * strength * (1 - amount * 0.55)) + 'px)';
      target.drawImage(current, offset, 0, W, H);
      target.restore();
    }

    target.save();
    target.globalAlpha = eased;
    target.filter = 'blur(' + (10 * strength) + 'px)';
    target.drawImage(current, direction * W * 0.12 * strength, 0, W, H);
    target.restore();

    if (p > 0.72) {
      target.save();
      target.globalAlpha = (p - 0.72) / 0.28;
      target.filter = 'none';
      target.drawImage(current, 0, 0, W, H);
      target.restore();
    }
  }

  function drawZoomTransition(target, previous, current, elapsed) {
    const p = smooth(clamp(elapsed / 0.20, 0, 1));
    const strength = 1 - p;

    target.save();
    target.globalAlpha = 0.42 * strength;
    target.translate(W / 2, H / 2);
    target.scale(1 + 0.13 * strength, 1 + 0.13 * strength);
    target.filter = 'blur(' + (2 + 12 * strength) + 'px)';
    target.drawImage(previous, -W / 2, -H / 2, W, H);
    target.restore();

    for (let i = 0; i < 5; i++) {
      const amount = i / 4;
      target.save();
      target.globalAlpha = 0.07 * strength * (1 - amount * 0.45);
      target.translate(W / 2, H / 2);
      const zoom = 1.15 - 0.13 * p + amount * 0.018 * strength;
      target.scale(zoom, zoom);
      target.filter = 'blur(' + (10 * strength * (1 - amount * 0.4)) + 'px)';
      target.drawImage(current, -W / 2, -H / 2, W, H);
      target.restore();
    }

    target.save();
    target.globalAlpha = p;
    target.filter = 'blur(' + (8 * strength) + 'px)';
    target.drawImage(current, 0, 0, W, H);
    target.restore();

    if (p > 0.78) {
      target.save();
      target.globalAlpha = (p - 0.78) / 0.22;
      target.filter = 'none';
      target.drawImage(current, 0, 0, W, H);
      target.restore();
    }
  }

  function drawGeometricX(target, time) {
    const start = 5.94;
    const peak = 6.20;
    const end = 6.30;
    if (time < start || time > end) return;

    const entering = smooth((time - start) / (peak - start));
    const leaving = smooth((end - time) / (end - peak));
    const alpha = Math.min(entering, leaving);

    target.save();
    target.globalAlpha = alpha * 0.98;
    target.strokeStyle = '#f4ecd9';
    target.lineWidth = 94;
    target.lineCap = 'butt';
    target.lineJoin = 'miter';
    target.beginPath();
    target.moveTo(-W * 0.14, -H * 0.05);
    target.lineTo(W * 1.14, H * 1.05);
    target.moveTo(W * 1.14, -H * 0.05);
    target.lineTo(-W * 0.14, H * 1.05);
    target.stroke();
    target.restore();
  }

  function applyHorizontalGlitch(target, time) {
    const start = 10.97;
    const end = 11.34;
    if (time < start || time > end) return;

    const p = (time - start) / (end - start);
    const strength = Math.sin(p * Math.PI);
    effectCtx.clearRect(0, 0, W, H);
    effectCtx.drawImage(target.canvas, 0, 0);

    const bands = [
      { y: H * 0.26, h: H * 0.045, x: -27 * strength },
      { y: H * 0.39, h: H * 0.026, x: 19 * strength },
      { y: H * 0.54, h: H * 0.055, x: -22 * strength },
      { y: H * 0.70, h: H * 0.032, x: 14 * strength }
    ];

    target.save();
    for (const band of bands) {
      target.globalAlpha = 0.84;
      target.drawImage(effectFrame, 0, band.y, W, band.h, band.x, band.y, W, band.h);
    }
    target.restore();
  }

  function applyHalftone(target, time) {
    const start = 11.40;
    const end = 11.70;
    if (time < start || time > end) return;

    const progress = (time - start) / (end - start);
    const strength = Math.sin(progress * Math.PI);
    const top = H * 0.22;
    const height = H * 0.58;
    const spacing = 11;

    target.save();
    target.beginPath();
    target.rect(0, top, W, height);
    target.clip();
    target.globalAlpha = 0.16 + 0.42 * strength;
    target.fillStyle = '#080609';

    for (let y = top; y < top + height; y += spacing) {
      for (let x = 0; x < W; x += spacing) {
        const radius = 1.2 + 1.6 * (0.5 + 0.5 * Math.sin((x + y) * 0.018));
        target.beginPath();
        target.arc(x + spacing / 2, y + spacing / 2, radius, 0, Math.PI * 2);
        target.fill();
      }
    }
    target.restore();
  }

  function applyZoomBurst(target, time) {
    const start = 8.91;
    const end = 9.15;
    if (time < start || time > end) return;

    const p = (time - start) / (end - start);
    const strength = Math.sin(p * Math.PI);
    effectCtx.clearRect(0, 0, W, H);
    effectCtx.drawImage(target.canvas, 0, 0);

    target.save();
    target.globalAlpha = 0.18 * strength;
    target.filter = 'blur(' + (2 + 9 * strength) + 'px)';
    target.translate(W / 2, H / 2);
    target.scale(1.08 + 0.04 * strength, 1.08 + 0.04 * strength);
    target.drawImage(effectFrame, -W / 2, -H / 2, W, H);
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

  function drawAt(time) {
    const safeTime = clamp(time, 0, DURATION);
    const index = sceneIndexAt(safeTime);
    const shot = shots[index];
    const nextStart = index < shots.length - 1 ? shots[index + 1].at : DURATION;
    const progress = clamp((safeTime - shot.at) / Math.max(0.001, nextStart - shot.at), 0, 1);
    const elapsed = safeTime - shot.at;

    renderShot(currentCtx, shot, safeTime, progress);
    ctx.clearRect(0, 0, W, H);

    if (index > 0 && shot.fx === 'whip' && elapsed >= 0 && elapsed < 0.12) {
      renderShot(previousCtx, shots[index - 1], shot.at, 1);
      drawWhipTransition(ctx, previousFrame, currentFrame, elapsed);
    } else if (index > 0 && shot.fx === 'zoom' && elapsed >= 0 && elapsed < 0.20) {
      renderShot(previousCtx, shots[index - 1], shot.at, 1);
      drawZoomTransition(ctx, previousFrame, currentFrame, elapsed);
    } else {
      ctx.drawImage(currentFrame, 0, 0, W, H);
    }

    drawGeometricX(ctx, safeTime);
    applyZoomBurst(ctx, safeTime);
    applyHorizontalGlitch(ctx, safeTime);
    applyHalftone(ctx, safeTime);

    // The reference goes dark at the end of the actual edit.
    if (safeTime >= 13.20) {
      const alpha = smooth((safeTime - 13.20) / 0.48);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  function drawEmptyState() {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
  }

  function drawCurrent() {
    if (loadedCount() < 2) drawEmptyState();
    else drawAt(+seek.value / FPS);
    updateReadout(+seek.value / FPS);
  }

  function updateTime(time) {
    seek.value = String(Math.round(clamp(time, 0, DURATION) * FPS));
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
    playBtn.disabled = value || loadedCount() < 2;
    exportBtn.disabled = value || loadedCount() < 2;
    playBtn.textContent = value ? 'Renderowanie…' : '▶ Odtwórz';
  }

  async function exportVideo() {
    if (loadedCount() < 2) {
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

      // Match the source reference cadence to reduce dropped frames on phones.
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
    if (loadedCount() < 2) {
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