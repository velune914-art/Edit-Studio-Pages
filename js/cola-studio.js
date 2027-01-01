(() => {
  'use strict';

  const canvas = document.getElementById('screen');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true });
  const audio = document.getElementById('audio');
  const seek = document.getElementById('seek');
  const statusEl = document.getElementById('status');
  const playBtn = document.getElementById('play');
  const exportBtn = document.getElementById('export');
  const slotsRoot = document.getElementById('slots');
  const countEl = document.getElementById('asset-count');
  const timeEl = document.getElementById('timecode');
  const soundInput = document.getElementById('sound');

  const W = 810;
  const H = 1080;
  const FPS = 30;
  const TOTAL_FRAMES = 418;
  const DURATION = TOTAL_FRAMES / FPS;
  const images = Array(12).fill(null);
  const objectUrls = Array(12).fill(null);
  let playing = false;
  let rafId = 0;
  let exporting = false;
  let exportRaf = 0;
  let audioGraph = null;

  const shots = [
    { start: 0.00, mode: 'intro', transition: 'flash' },
    { start: 0.63, mode: 'hero', asset: 0, angle: -0.13, transition: 'whip' },
    { start: 1.27, mode: 'lineup', asset: 1, transition: 'zoom' },
    { start: 1.90, mode: 'pour', asset: 2, transition: 'whip' },
    { start: 2.53, mode: 'hero', asset: 0, angle: 0.12, transition: 'flash' },
    { start: 3.17, mode: 'lineup', asset: 2, transition: 'whip' },
    { start: 3.83, mode: 'macro', asset: 0, angle: -0.08, transition: 'whip' },
    { start: 4.47, mode: 'pour', asset: 1, transition: 'flash' },
    { start: 5.10, mode: 'splash', asset: 2, transition: 'zoom' },
    { start: 5.73, mode: 'lineup', asset: 0, transition: 'cross' },
    { start: 6.33, mode: 'ice', asset: 1, transition: 'cross' },
    { start: 7.00, mode: 'macro', asset: 0, angle: 0.10, transition: 'whip' },
    { start: 7.63, mode: 'pour', asset: 2, transition: 'flash' },
    { start: 8.27, mode: 'lineup', asset: 1, transition: 'zoom' },
    { start: 8.60, mode: 'ice', asset: 0, transition: 'red' },
    { start: 8.87, mode: 'macro', asset: 2, angle: -0.12, transition: 'whip' },
    { start: 9.53, mode: 'pour', asset: 0, transition: 'flash' },
    { start: 10.17, mode: 'ice', asset: 1, transition: 'zoom' },
    { start: 10.80, mode: 'hero', asset: 0, angle: 0.08, transition: 'glitch' },
    { start: 11.40, mode: 'halftone', asset: 2, transition: 'red' },
    { start: 12.03, mode: 'macro', asset: 0, angle: -0.09, transition: 'whip' },
    { start: 12.67, mode: 'pour', asset: 1, transition: 'flash' },
    { start: 13.30, mode: 'end', asset: 0, transition: 'fade' }
  ];

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const mix = (a, b, p) => a + (b - a) * p;
  const smooth = p => { p = clamp(p, 0, 1); return p * p * (3 - 2 * p); };
  const fract = x => x - Math.floor(x);
  const easeOut = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  const assets = () => images.filter(Boolean);
  const pick = i => {
    const list = assets();
    return list.length ? list[((i % list.length) + list.length) % list.length] : null;
  };

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message || '';
  }

  function clock(t) {
    const s = clamp(t, 0, DURATION);
    const mm = Math.floor(s / 60);
    const ss = (s % 60).toFixed(2).padStart(5, '0');
    return String(mm).padStart(2, '0') + ':' + ss;
  }

  function updateReadout(t) {
    if (timeEl) timeEl.textContent = clock(t) + ' / ' + clock(DURATION);
  }

  function updateAssetCount() {
    const n = assets().length;
    if (countEl) countEl.textContent = n + ' / 12';
    if (playBtn) playBtn.disabled = n < 2 || exporting;
    if (exportBtn) exportBtn.disabled = n < 2 || exporting;
  }

  function drawSlot(index) {
    const host = document.getElementById('slot-' + index);
    if (!host) return;
    host.innerHTML = '';
    const label = document.createElement('label');
    label.className = 'asset-pick';
    const img = document.createElement('img');
    img.alt = images[index] ? 'Podgląd obrazu ' + (index + 1) : '';
    if (images[index]) {
      img.src = objectUrls[index];
      label.classList.add('has-image');
    } else {
      img.hidden = true;
      const plus = document.createElement('span');
      plus.className = 'slot-plus';
      plus.textContent = '+';
      label.appendChild(plus);
    }
    const caption = document.createElement('span');
    caption.className = 'slot-caption';
    caption.textContent = images[index] ? 'Obraz ' + (index + 1) : 'Dodaj PNG ' + (index + 1);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/webp,image/jpeg';
    input.setAttribute('aria-label', 'Wybierz obraz ' + (index + 1));
    input.addEventListener('change', event => loadAsset(index, event.target.files && event.target.files[0]));
    label.append(img, caption, input);
    host.appendChild(label);

    if (images[index]) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-asset';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Usuń obraz ' + (index + 1));
      remove.addEventListener('click', () => {
        images[index] = null;
        if (objectUrls[index]) URL.revokeObjectURL(objectUrls[index]);
        objectUrls[index] = null;
        drawSlot(index);
        updateAssetCount();
        drawAt(+seek.value / FPS);
      });
      host.appendChild(remove);
    }
  }

  function loadAsset(index, file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Wybierz plik graficzny, najlepiej PNG z przezroczystym tłem.');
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
      drawAt(+seek.value / FPS);
      setStatus('Dodano obraz ' + (index + 1) + '.');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('Nie udało się otworzyć tego obrazu. Spróbuj pliku PNG lub WebP.');
    };
    img.src = url;
  }

  function clearFrame(target) {
    target.clearRect(0, 0, W, H);
  }

  function containSize(img, maxW, maxH) {
    const ratio = Math.min(maxW / img.width, maxH / img.height);
    return { w: img.width * ratio, h: img.height * ratio };
  }

  function drawProduct(target, img, x, y, maxW, maxH, scale, angle, glow, alpha) {
    if (!img) return;
    const size = containSize(img, maxW, maxH);
    target.save();
    target.translate(x, y);
    target.rotate(angle || 0);
    target.globalAlpha = alpha == null ? 1 : alpha;
    target.drawImage(img, -size.w * scale / 2, -size.h * scale / 2, size.w * scale, size.h * scale);
    target.restore();
  }

  function drawMacro(target, img, x, y, scale, angle) {
    if (!img) return;
    const size = containSize(img, W * 0.90, H * 0.92);
    target.save();
    target.translate(x, y);
    target.rotate(angle || 0);
    target.drawImage(img, -size.w * scale / 2, -size.h * scale / 2, size.w * scale, size.h * scale);
    target.restore();
  }

  function renderShot(target, shot, t, p, index) {
    target.clearRect(0, 0, W, H);
    const img = pick(shot.asset == null ? index : shot.asset);
    const pulse = 1 + 0.025 * Math.sin(p * Math.PI * 2);
    const drift = Math.sin(p * Math.PI) * 17;

    // Tylko obrazy przesłane przez użytkownika. Bez generowanego tła,
    // kubków, szkła, nalewania, kropli i dodatkowych rekwizytów.
    switch (shot.mode) {
      case 'intro':
        drawProduct(target, img, W * 0.5, H * 0.5, W * 0.74, H * 0.84,
          0.88 + p * 0.12, shot.angle || 0, null, smooth(p));
        break;
      case 'lineup': {
        const a = pick(shot.asset == null ? 0 : shot.asset);
        const b = pick((shot.asset == null ? 1 : shot.asset) + 1);
        const c = pick((shot.asset == null ? 2 : shot.asset) + 2);
        if (a && b && c && assets().length > 2) {
          drawProduct(target, a, W * 0.22, H * 0.52, W * 0.40, H * 0.68, 0.96, -0.10, null);
          drawProduct(target, b, W * 0.52, H * 0.49, W * 0.43, H * 0.78, 1.04, 0, null);
          drawProduct(target, c, W * 0.81, H * 0.53, W * 0.38, H * 0.66, 0.94, 0.10, null);
        } else {
          drawProduct(target, a, W * 0.35, H * 0.50, W * 0.60, H * 0.82, 0.98, -0.07, null);
          drawProduct(target, b, W * 0.70, H * 0.55, W * 0.47, H * 0.70, 0.88, 0.09, null);
        }
        break;
      }
      case 'macro':
        drawMacro(target, img, W * (0.5 + 0.02 * Math.sin(t * 2)), H * 0.5,
          1.12 + 0.14 * easeOut(p), shot.angle || 0);
        break;
      case 'pour':
        drawProduct(target, img, W * 0.5 + drift, H * 0.5, W * 0.86, H * 0.91,
          pulse * (1.02 + p * 0.08), shot.angle || 0, null);
        break;
      case 'splash':
        drawProduct(target, img, W * 0.5 + drift * 1.3, H * 0.5, W * 0.90, H * 0.94,
          0.94 + 0.12 * easeOut(p), shot.angle || -0.06, null);
        break;
      case 'ice':
        drawProduct(target, img, W * 0.5 - drift, H * 0.5, W * 0.82, H * 0.90,
          1.02 + p * 0.08, shot.angle || 0.05, null);
        break;
      case 'halftone':
        drawProduct(target, img, W * 0.5, H * 0.5, W * 0.88, H * 0.92,
          1.02 + 0.03 * Math.sin(p * Math.PI), shot.angle || 0, null);
        break;
      case 'end':
        drawProduct(target, img, W * 0.5, H * 0.5, W * 0.82, H * 0.90,
          1, shot.angle || 0, null, 1 - smooth(p));
        break;
      default:
        drawProduct(target, img, W * 0.5, H * 0.5, W * 0.82, H * 0.90,
          1, shot.angle || 0, null);
    }
  }

  const bufferA = document.createElement('canvas');
  const bufferB = document.createElement('canvas');
  bufferA.width = bufferB.width = W;
  bufferA.height = bufferB.height = H;
  const ctxA = bufferA.getContext('2d');
  const ctxB = bufferB.getContext('2d');

  function drawTransition(target, prevCanvas, nextCanvas, type, p) {
    p = smooth(p);
    target.clearRect(0, 0, W, H);
    target.save();
    if (type === 'whip') {
      const dir = 1;
      const blur = Math.round(14 * Math.sin(p * Math.PI));
      target.save();
      target.filter = blur ? 'blur(' + blur + 'px)' : 'none';
      target.globalAlpha = 1 - p;
      target.drawImage(prevCanvas, -dir * p * W * 0.38, 0, W, H);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, dir * (1 - p) * W * 0.38, 0, W, H);
      target.restore();
      target.globalAlpha = 0.34 * Math.sin(p * Math.PI);
      const streak = target.createLinearGradient(0, 0, W, 0);
      streak.addColorStop(0, 'rgba(255,35,45,0)');
      streak.addColorStop(0.48, 'rgba(245,231,211,.7)');
      streak.addColorStop(1, 'rgba(255,35,45,0)');
      target.fillStyle = streak;
      target.fillRect(0, H * (0.32 + p * 0.13), W, H * 0.09);
    } else if (type === 'cross') {
      target.globalAlpha = 1;
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, 0, 0);
      target.globalAlpha = 0.95 * Math.sin(p * Math.PI);
      target.strokeStyle = '#fff7e9';
      target.lineWidth = W * 0.25;
      target.lineCap = 'square';
      target.beginPath();
      target.moveTo(-W * 0.12, -H * 0.06);
      target.lineTo(W * 1.12, H * 1.06);
      target.moveTo(W * 1.12, -H * 0.06);
      target.lineTo(-W * 0.12, H * 1.06);
      target.stroke();
      target.globalAlpha = 0.18 * Math.sin(p * Math.PI);
      target.fillStyle = '#fff8e9';
      target.fillRect(0, 0, W, H);
    } else if (type === 'red') {
      target.globalAlpha = 1 - p;
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, 0, 0);
      const band = target.createLinearGradient(0, 0, W, 0);
      band.addColorStop(0, 'rgba(125,0,12,0)');
      band.addColorStop(0.42, 'rgba(241,31,48,.73)');
      band.addColorStop(0.58, 'rgba(255,225,203,.42)');
      band.addColorStop(1, 'rgba(125,0,12,0)');
      target.globalAlpha = Math.sin(p * Math.PI) * 0.74;
      target.fillStyle = band;
      target.fillRect(mix(-W, W, p), 0, W * 0.76, H);
    } else if (type === 'glitch') {
      target.drawImage(prevCanvas, 0, 0);
      const bands = 8;
      for (let i = 0; i < bands; i++) {
        const y = i * H / bands;
        const h = H / bands + 1;
        const offset = (i % 2 ? 1 : -1) * (1 - p) * 34;
        target.globalAlpha = p;
        target.drawImage(nextCanvas, 0, y, W, h, offset, y, W, h);
      }
      target.globalAlpha = 0.28 * Math.sin(p * Math.PI);
      target.fillStyle = '#ec1d36';
      target.fillRect((p - 0.5) * W, 0, 5, H);
    } else if (type === 'zoom') {
      target.globalAlpha = 1 - p;
      target.translate(W / 2, H / 2);
      target.scale(1 + p * 0.08, 1 + p * 0.08);
      target.drawImage(prevCanvas, -W / 2, -H / 2, W, H);
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.globalAlpha = p;
      target.translate(W / 2, H / 2);
      target.scale(1.09 - p * 0.09, 1.09 - p * 0.09);
      target.drawImage(nextCanvas, -W / 2, -H / 2, W, H);
    } else if (type === 'fade') {
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.fillStyle = '#000';
      target.fillRect(0, 0, W, H);
    } else {
      target.globalAlpha = 1 - p;
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, 0, 0);
      const flash = Math.max(0, 1 - Math.abs(p - 0.5) * 2);
      target.globalAlpha = flash * 0.26;
      target.fillStyle = '#fff1df';
      target.fillRect(0, 0, W, H);
    }
    target.restore();
  }

  function sceneIndexAt(t) {
    let index = 0;
    for (let i = 1; i < shots.length; i++) {
      if (t >= shots[i].start) index = i;
      else break;
    }
    return index;
  }

  function drawAt(t) {
    const time = clamp(t, 0, DURATION);
    const index = sceneIndexAt(time);
    const shot = shots[index];
    const end = index < shots.length - 1 ? shots[index + 1].start : DURATION;
    const progress = clamp((time - shot.start) / Math.max(0.001, end - shot.start), 0, 1);

    if (index > 0 && time < shot.start + 0.105) {
      const prev = shots[index - 1];
      const prevStart = prev.start;
      const prevEnd = shot.start;
      renderShot(ctxA, prev, time, 1, index - 1);
      renderShot(ctxB, shot, time, 0, index);
      const p = (time - (shot.start - 0.095)) / 0.20;
      drawTransition(ctx, bufferA, bufferB, shot.transition || 'flash', p);
    } else if (index < shots.length - 1 && time > end - 0.095) {
      const next = shots[index + 1];
      renderShot(ctxA, shot, time, 1, index);
      renderShot(ctxB, next, time, 0, index + 1);
      const p = (time - (end - 0.095)) / 0.20;
      drawTransition(ctx, bufferA, bufferB, next.transition || 'flash', p);
    } else {
      renderShot(ctx, shot, time, progress, index);
    }
    if (time < 0.55) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,' + (1 - smooth(time / 0.55)) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    if (time > 13.54) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,' + smooth((time - 13.54) / 0.39) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  function updateTime(t) {
    if (seek) seek.value = String(Math.round(clamp(t, 0, DURATION) * FPS));
    updateReadout(t);
  }

  function drawEmptyState() {
    ctx.clearRect(0, 0, W, H);
  }

  function drawCurrent() {
    if (assets().length < 2) drawEmptyState();
    else drawAt(+seek.value / FPS);
    updateReadout(+seek.value / FPS);
  }

  function stopPlayback() {
    playing = false;
    cancelAnimationFrame(rafId);
    audio.pause();
    playBtn.textContent = '▶ Odtwórz';
  }

  function playbackTick() {
    if (!playing) return;
    const t = Math.min(DURATION, audio.currentTime || 0);
    updateTime(t);
    drawAt(t);
    if (audio.ended || t >= DURATION - 0.005) {
      stopPlayback();
      audio.currentTime = 0;
      updateTime(0);
      drawAt(0);
      return;
    }
    rafId = requestAnimationFrame(playbackTick);
  }

  if (window.STUDIO_AUDIO && audio) audio.src = window.STUDIO_AUDIO;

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
      setStatus('Wczytano nowy dźwięk. Montaż zachowuje długość 13,93 s.');
    });
  }

  if (seek) {
    seek.min = '0';
    seek.max = String(TOTAL_FRAMES - 1);
    seek.value = '0';
    seek.addEventListener('input', () => {
      if (playing) stopPlayback();
      const t = +seek.value / FPS;
      if (audio && Number.isFinite(audio.duration)) audio.currentTime = Math.min(t, Math.max(0, audio.duration - 0.02));
      drawCurrent();
    });
  }

  if (playBtn) {
    playBtn.addEventListener('click', async () => {
      if (assets().length < 2) {
        setStatus('Dodaj co najmniej 2 obrazy przed odtwarzaniem.');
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
  }

  async function getAudioGraph() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Ta przeglądarka nie obsługuje eksportu dźwięku.');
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
    const choices = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    return choices.find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  function setExporting(value) {
    exporting = value;
    exportBtn.disabled = value || assets().length < 2;
    playBtn.disabled = value || assets().length < 2;
    if (value) playBtn.textContent = 'Renderowanie…';
    else playBtn.textContent = '▶ Odtwórz';
  }

  async function exportVideo() {
    if (assets().length < 2) {
      setStatus('Dodaj co najmniej 2 obrazy przed eksportem.');
      return;
    }
    if (!canvas.captureStream || !window.MediaRecorder) {
      setStatus('Eksport wymaga aktualnego Chrome na Androidzie lub komputerze.');
      return;
    }
    const mime = supportedMime();
    if (!mime) {
      setStatus('Ta przeglądarka nie udostępnia obsługiwanego formatu eksportu.');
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

      const options = { mimeType: mime, videoBitsPerSecond: 10000000 };
      recorder = new MediaRecorder(stream, options);
      const chunks = [];
      recorder.addEventListener('dataavailable', event => {
        if (event.data && event.data.size) chunks.push(event.data);
      });

      const completed = new Promise((resolve, reject) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.addEventListener('error', event => reject(event.error || new Error('Błąd rejestratora.')), { once: true });
      });

      recorder.start(250);
      audio.currentTime = 0;
      updateTime(0);
      drawAt(0);
      await audio.play();

      let lastStatus = 0;
      const render = () => {
        const t = Math.min(DURATION, audio.currentTime || 0);
        drawAt(t);
        updateTime(t);
        const percent = Math.min(100, Math.round(t / DURATION * 100));
        if (percent !== lastStatus) {
          setStatus('Eksport filmu: ' + percent + '%');
          lastStatus = percent;
        }
        if (audio.ended || t >= DURATION - 0.005) {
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
      setStatus('Gotowe. Zapisano film ' + extension.toUpperCase() + '.');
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

  if (exportBtn) exportBtn.addEventListener('click', exportVideo);

  for (let i = 0; i < 12; i++) {
    const slot = document.createElement('div');
    slot.className = 'asset-slot-wrap';
    slot.id = 'slot-' + i;
    slotsRoot.appendChild(slot);
    drawSlot(i);
  }

  updateAssetCount();
  if (audio) {
    audio.addEventListener('error', () => setStatus('Nie udało się wczytać dźwięku. Wybierz własny plik audio.'));
  }
  drawCurrent();
})();