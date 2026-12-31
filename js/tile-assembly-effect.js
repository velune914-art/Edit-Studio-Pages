(() => {
  'use strict';
  const Core = window.EDIT_STUDIO_TILE_ASSEMBLY_CORE;
  const $ = id => document.getElementById(id);
  const canvas = $('tileEffectCanvas');
  if (!Core || !canvas) return;

  const ctx = canvas.getContext('2d', { alpha: false });
  const W = canvas.width, H = canvas.height;
  const state = {
    image: null, imageUrl: null, sceneCount: 1, sceneCache: new Map(),
    audioFile: null, audioUrl: null, audio: new Audio(), audioMetaReady: false,
    analysisPromise: null, analysisToken: 0, analysisFallback: false, events: [], playing: false, raf: 0,
    demoStart: 0, runtime: null, eventIndex: -1,
    tileCount: 12, gap: 5, speed: 1, flash: 0.9
  };

  const clamp = Core.clamp;
  const fmtTime = value => {
    const seconds = Math.max(0, Number(value) || 0);
    const minutes = Math.floor(seconds / 60);
    const rest = seconds - minutes * 60;
    return String(minutes).padStart(2, '0') + ':' + rest.toFixed(2).padStart(5, '0');
  };

  function setStatus(message, type) {
    const el = $('tileEffectStatus');
    if (!el) return;
    el.textContent = message;
    el.dataset.type = type || 'info';
  }

  function buildDemoStrip() {
    const strip = document.createElement('canvas');
    strip.width = W;
    strip.height = H * 3;
    const g = strip.getContext('2d');
    const palettes = [
      ['#080b13', '#172a41', '#a8d7ff'],
      ['#0d0b12', '#39212f', '#ff5269'],
      ['#080e10', '#1d3d37', '#b5ffda']
    ];
    palettes.forEach((colors, index) => {
      const y = index * H;
      const gradient = g.createLinearGradient(0, y, W, y + H);
      gradient.addColorStop(0, colors[0]);
      gradient.addColorStop(0.55, colors[1]);
      gradient.addColorStop(1, '#05070b');
      g.fillStyle = gradient;
      g.fillRect(0, y, W, H);
      const glow = g.createRadialGradient(W * (0.25 + index * 0.22), y + H * 0.37, 5, W * 0.45, y + H * 0.43, W * 0.72);
      glow.addColorStop(0, colors[2] + '55');
      glow.addColorStop(1, '#00000000');
      g.fillStyle = glow;
      g.fillRect(0, y, W, H);
      g.save();
      g.translate(W * 0.52, y + H * 0.48);
      g.rotate(-0.27 + index * 0.12);
      g.strokeStyle = colors[2] + '88';
      g.lineWidth = 2;
      for (let k = -5; k <= 5; k++) {
        g.beginPath();
        g.moveTo(k * 90, -H);
        g.lineTo(k * 90 + 250, H);
        g.stroke();
      }
      g.restore();
      g.strokeStyle = colors[2] + 'aa';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(W * (0.7 - index * 0.08), y + H * 0.32, 112 + index * 12, 0.2, 5.2);
      g.stroke();
      g.fillStyle = '#ffffff';
      g.font = '800 30px system-ui, sans-serif';
      g.textAlign = 'left';
      g.fillText('EDIT STUDIO / TILE LAB', 38, y + 86);
      g.font = '900 104px system-ui, sans-serif';
      g.fillText('FRAME 0' + (index + 1), 34, y + H * 0.64);
      g.font = '700 22px system-ui, sans-serif';
      g.fillStyle = colors[2];
      g.fillText('IMAGE ASSEMBLY STUDY', 40, y + H * 0.70);
      g.fillStyle = '#ffffff88';
      g.fillRect(40, y + H * 0.75, W * 0.34, 3);
    });
    return strip;
  }

  state.image = buildDemoStrip();
  state.sceneCount = 3;

  function getSceneCanvas(index) {
    const sceneIndex = Math.max(0, Math.min(state.sceneCount - 1, Number(index) || 0));
    if (state.sceneCache.has(sceneIndex)) return state.sceneCache.get(sceneIndex);

    const image = state.image;
    const segmentHeight = image.height / state.sceneCount;
    const source = { x: 0, y: segmentHeight * sceneIndex, width: image.width, height: segmentHeight };
    const sourceRatio = source.width / source.height;
    const targetRatio = W / H;
    let sx = source.x, sy = source.y, sw = source.width, sh = source.height;

    if (sourceRatio > targetRatio) {
      sw = sh * targetRatio;
      sx += (source.width - sw) / 2;
    } else {
      sh = sw / targetRatio;
      sy += (source.height - sh) / 2;
    }

    const scene = document.createElement('canvas');
    scene.width = W;
    scene.height = H;
    scene.getContext('2d').drawImage(image, sx, sy, sw, sh, 0, 0, W, H);
    state.sceneCache.set(sceneIndex, scene);
    return scene;
  }

  function getTileGeometry() {
    const grid = Core.getGridLayout(state.tileCount);
    const gap = state.gap;
    const tileWidth = (W - gap * (grid.cols - 1)) / grid.cols;
    const tileHeight = (H - gap * (grid.rows - 1)) / grid.rows;
    return { ...grid, gap, tileWidth, tileHeight };
  }

  function createRuntime(eventIndex) {
    const grid = getTileGeometry();
    const order = Core.createTopDownRandomOrder(grid.cols, grid.rows);
    const directions = ['left', 'right', 'top', 'bottom'];
    const tiles = order.map(item => ({
      ...item,
      direction: directions[Math.floor(Math.random() * directions.length)]
    }));
    return { eventIndex, grid, tiles, scene: getSceneCanvas(eventIndex % state.sceneCount) };
  }

  function drawTile(scene, grid, tile, x, y, width, height) {
    const sx = tile.col * (W / grid.cols);
    const sy = tile.row * (H / grid.rows);
    const sw = W / grid.cols;
    const sh = H / grid.rows;
    ctx.drawImage(scene, sx, sy, sw, sh, x, y, width, height);
  }

  function drawStaticGrid() {
    const runtime = createRuntime(0);
    const { grid } = runtime;
    ctx.fillStyle = '#03060b';
    ctx.fillRect(0, 0, W, H);
    for (const tile of runtime.tiles) {
      const x = tile.col * (grid.tileWidth + grid.gap);
      const y = tile.row * (grid.tileHeight + grid.gap);
      drawTile(runtime.scene, grid, tile, x, y, grid.tileWidth, grid.tileHeight);
    }
    ctx.strokeStyle = '#ffffff22';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
  }

  function upperBound(events, time) {
    let low = 0, high = events.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (events[mid].time <= time) low = mid + 1;
      else high = mid;
    }
    return Math.max(0, low - 1);
  }

  function drawAt(time) {
    const events = state.events;
    if (!events.length) {
      drawStaticGrid();
      return;
    }
    const index = upperBound(events, time);
    if (!state.runtime || state.eventIndex !== index) {
      state.eventIndex = index;
      state.runtime = createRuntime(index);
    }

    const event = events[index];
    const next = events[index + 1];
    const interval = Math.max(0.22, next ? next.time - event.time : 1.25);
    const progress = clamp((time - event.time) / interval, 0, 1);
    const bounds = Core.getPhaseBoundaries(state.speed);
    const { grid, tiles, scene } = state.runtime;
    const gapX = grid.gap / Math.max(1, grid.tileWidth);
    const gapY = grid.gap / Math.max(1, grid.tileHeight);

    ctx.fillStyle = '#02050a';
    ctx.fillRect(0, 0, W, H);

    if (progress < bounds.assembleEnd) {
      const duration = bounds.assembleEnd;
      tiles.forEach((tile, orderIndex) => {
        const stagger = (orderIndex / Math.max(1, tiles.length)) * duration * 0.55;
        const tileDuration = duration * 0.45;
        const raw = clamp((progress - stagger) / tileDuration, 0, 1);
        if (raw <= 0) return;
        const eased = Core.easeOutCubic(raw);
        const targetX = tile.col * (grid.tileWidth + grid.gap);
        const targetY = tile.row * (grid.tileHeight + grid.gap);
        let x = targetX, y = targetY;
        if (tile.direction === 'left') x = targetX - (1 - eased) * (W + grid.tileWidth);
        if (tile.direction === 'right') x = targetX + (1 - eased) * (W + grid.tileWidth);
        if (tile.direction === 'top') y = targetY - (1 - eased) * (H + grid.tileHeight);
        if (tile.direction === 'bottom') y = targetY + (1 - eased) * (H + grid.tileHeight);
        drawTile(scene, grid, tile, x, y, grid.tileWidth, grid.tileHeight);
      });
    } else {
      let expand = 1;
      if (progress < bounds.expandEnd) {
        const local = (progress - bounds.assembleEnd) / Math.max(0.001, bounds.expandEnd - bounds.assembleEnd);
        const eased = Core.easeOutCubic(local);
        expand = 1 + Math.max(gapX, gapY) * eased;
      } else {
        expand = 1 + Math.max(gapX, gapY);
      }
      tiles.forEach(tile => {
        const x = tile.col * (grid.tileWidth + grid.gap);
        const y = tile.row * (grid.tileHeight + grid.gap);
        const width = grid.tileWidth * expand;
        const height = grid.tileHeight * expand;
        drawTile(scene, grid, tile, x - (width - grid.tileWidth) / 2, y - (height - grid.tileHeight) / 2, width, height);
      });
    }

    if (progress >= bounds.holdEnd && progress < bounds.flashEnd) {
      const flashProgress = (progress - bounds.holdEnd) / Math.max(0.001, bounds.flashEnd - bounds.holdEnd);
      let opacity;
      if (flashProgress < 0.34) opacity = flashProgress / 0.34;
      else if (flashProgress < 0.56) opacity = 1;
      else opacity = (1 - flashProgress) / 0.44;
      ctx.fillStyle = 'rgba(255,255,255,' + clamp(opacity * state.flash, 0, 1) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    if (progress >= bounds.flashEnd) {
      ctx.fillStyle = '#02050a';
      ctx.fillRect(0, 0, W, H);
    }

    const readout = $('tileEffectReadout');
    if (readout) {
      readout.textContent = 'Uderzenie ' + (index + 1) + ' / ' + events.length +
        ' · ' + fmtTime(event.time) + ' · kadr ' + ((index % state.sceneCount) + 1) + ' / ' + state.sceneCount;
    }
  }

  function animationTick() {
    if (!state.playing) return;
    const time = state.audioFile
      ? (Number(state.audio.currentTime) || 0)
      : Math.max(0, (performance.now() - state.demoStart) / 1000);
    drawAt(time);
    if (state.audioFile && state.audio.ended) {
      stopPreview();
      setStatus('Odtwarzanie zakończone. Zmień ustawienia lub uruchom podgląd ponownie.', 'success');
      return;
    }
    state.raf = requestAnimationFrame(animationTick);
  }

  function stopPreview() {
    state.playing = false;
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
    state.audio.pause();
    state.runtime = null;
    state.eventIndex = -1;
    drawStaticGrid();
  }

  function fallbackEvents(duration) {
    const length = Math.max(4, Number(duration) || 12);
    const result = [];
    for (let time = 0.12; time < length; time += 1.18) {
      result.push({ time, score: 0, bass: 0, overall: 0 });
    }
    return result.length ? result : [{ time: 0.12, score: 0, bass: 0, overall: 0 }];
  }

  async function analyseAudio(file) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Analiza audio nie jest obsługiwana w tej przeglądarce.');
    const audioContext = new AudioContextClass();
    try {
      const buffer = await audioContext.decodeAudioData(await file.arrayBuffer());
      const sampleRate = buffer.sampleRate;
      const stepSeconds = 0.02;
      const stepSamples = Math.max(128, Math.round(sampleRate * stepSeconds));
      const channelA = buffer.getChannelData(0);
      const channelB = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : channelA;
      const bass = [], overall = [];
      const alpha = 1 - Math.exp(-2 * Math.PI * 145 / sampleRate);
      let lowState = 0;
      let analysedWindows = 0;
      for (let start = 0; start < buffer.length; start += stepSamples) {
        const end = Math.min(buffer.length, start + stepSamples);
        let lowEnergy = 0, fullEnergy = 0;
        for (let index = start; index < end; index++) {
          const sample = (channelA[index] + channelB[index]) * 0.5;
          lowState += alpha * (sample - lowState);
          lowEnergy += lowState * lowState;
          fullEnergy += sample * sample;
        }
        const count = Math.max(1, end - start);
        bass.push(Math.sqrt(lowEnergy / count));
        overall.push(Math.sqrt(fullEnergy / count));
        analysedWindows++;
        if (analysedWindows % 160 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      const detected = Core.detectStrongEvents(bass, overall, stepSeconds, { minGapSeconds: 0.34 });
      if (detected.length) {
        return { events: detected, duration: buffer.duration, fallback: false };
      }
      return { events: fallbackEvents(buffer.duration), duration: buffer.duration, fallback: true };
    } finally {
      await audioContext.close().catch(() => {});
    }
  }

  function updateImageInfo() {
    const info = $('tileEffectImageInfo');
    if (!info) return;
    info.textContent = state.sceneCount > 1
      ? 'Automatycznie wykryto ' + state.sceneCount + ' kolejnych kadrów 9:16 w jednym długim obrazie.'
      : 'Wykryto jeden kadr. Obraz zostanie automatycznie przycięty do pełnego 9:16.';
  }

  function updateSettings() {
    const count = Number($('tileEffectCount').value) || 12;
    state.tileCount = Core.getGridLayout(count).count;
    state.gap = Number($('tileEffectGap').value) || 0;
    state.speed = Number($('tileEffectSpeed').value) || 1;
    state.flash = (Number($('tileEffectFlash').value) || 90) / 100;
    $('tileEffectCountValue').textContent = state.tileCount + ' kafelków';
    $('tileEffectGapValue').textContent = state.gap + ' px';
    $('tileEffectSpeedValue').textContent = state.speed.toFixed(2) + '×';
    $('tileEffectFlashValue').textContent = Math.round(state.flash * 100) + '%';
    state.runtime = null;
    state.eventIndex = -1;
    if (!state.playing) drawStaticGrid();
  }

  $('tileEffectImageBtn').addEventListener('click', () => $('tileEffectImageInput').click());
  $('tileEffectAudioBtn').addEventListener('click', () => $('tileEffectAudioInput').click());
  $('tileEffectImageInput').addEventListener('change', event => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Wybierz plik graficzny, np. PNG, JPG lub WEBP.', 'error');
      event.target.value = '';
      return;
    }
    stopPreview();
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      state.image = image;
      state.sceneCount = Core.detectSceneCount(image.naturalWidth || image.width, image.naturalHeight || image.height);
      state.sceneCache.clear();
      state.runtime = null;
      updateImageInfo();
      drawStaticGrid();
      setStatus('Obraz wczytany lokalnie. Podgląd użyje ' + state.sceneCount + ' kadru/kadrów.', 'success');
    };
    image.onerror = () => setStatus('Nie udało się odczytać obrazu. Spróbuj PNG, JPG lub WEBP.', 'error');
    image.src = state.imageUrl;
    $('tileEffectImageName').textContent = file.name;
    event.target.value = '';
  });

  $('tileEffectAudioInput').addEventListener('change', event => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      setStatus('Wybierz plik audio, np. MP3, M4A lub WAV.', 'error');
      event.target.value = '';
      return;
    }
    stopPreview();
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioFile = file;
    state.audioUrl = URL.createObjectURL(file);
    state.audioMetaReady = false;
    state.analysisFallback = false;
    const analysisToken = ++state.analysisToken;
    state.events = [];
    state.audio.src = state.audioUrl;
    state.audio.preload = 'auto';
    state.audio.onloadedmetadata = () => {
      state.audioMetaReady = true;
      if (state.analysisFallback && analysisToken === state.analysisToken) {
        state.events = fallbackEvents(state.audio.duration);
      }
      if (state.analysisPromise) state.analysisPromise.then(() => {
        if (analysisToken === state.analysisToken) $('tileEffectPlayBtn').disabled = false;
      }).catch(() => {});
    };
    state.audio.onerror = () => {
      state.audioMetaReady = false;
      setStatus('Nie udało się odtworzyć tego pliku audio w przeglądarce.', 'error');
    };
    $('tileEffectAudioName').textContent = file.name;
    $('tileEffectPlayBtn').disabled = true;
    setStatus('Analizuję bas i najmocniejsze uderzenia w całym utworze…', 'info');
    state.analysisPromise = analyseAudio(file).then(result => {
      if (analysisToken !== state.analysisToken) return result;
      state.analysisFallback = !!result.fallback;
      state.events = result.events;
      if (result.fallback && state.audioMetaReady) state.events = fallbackEvents(state.audio.duration);
      const first = state.events[0] ? fmtTime(state.events[0].time) : '00:00';
      const note = result.fallback
        ? 'Nie wykryto wyraźnych szczytów. Użyję równych punktów podglądu.'
        : 'Wykryto ' + state.events.length + ' mocnych punktów, w tym energię basu i całego utworu.';
      setStatus(note + ' Pierwszy punkt: ' + first + '.', result.fallback ? 'warning' : 'success');
      if (state.audioMetaReady) $('tileEffectPlayBtn').disabled = false;
      return result;
    }).catch(error => {
      if (analysisToken !== state.analysisToken) return { events: [], fallback: true };
      state.analysisFallback = true;
      state.events = fallbackEvents(Number(state.audio.duration) || 20);
      setStatus('Analiza audio nie powiodła się: ' + error.message + ' Użyję rytmu zastępczego.', 'warning');
      if (state.audioMetaReady) $('tileEffectPlayBtn').disabled = false;
      return { events: state.events, fallback: true };
    });
    event.target.value = '';
  });

  $('tileEffectCount').addEventListener('change', updateSettings);
  ['tileEffectGap', 'tileEffectSpeed', 'tileEffectFlash'].forEach(id => $(id).addEventListener('input', updateSettings));

  $('tileEffectPlayBtn').addEventListener('click', () => {
    if (state.playing) stopPreview();
    state.runtime = null;
    state.eventIndex = -1;
    if (state.audioFile) {
      if (!state.audioMetaReady || !state.events.length) {
        setStatus('Audio jest jeszcze przygotowywane. Poczekaj na zakończenie analizy.', 'warning');
        return;
      }
      const firstTime = state.events[0] ? state.events[0].time : 0;
      try { state.audio.currentTime = Math.min(firstTime, Math.max(0, state.audio.duration - 0.05)); }
      catch (_) { state.audio.currentTime = 0; }
      const playPromise = state.audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(error => setStatus('Nie można uruchomić audio: ' + error.message, 'error'));
      }
      state.playing = true;
      setStatus('Podgląd zsynchronizowany z wykrytymi uderzeniami muzyki.', 'success');
    } else {
      state.events = fallbackEvents(40);
      state.demoStart = performance.now() - state.events[0].time * 1000;
      state.playing = true;
      setStatus('Podgląd demonstracyjny bez audio. Dodaj własny soundtrack, aby zsynchronizować efekt z muzyką.', 'info');
    }
    state.raf = requestAnimationFrame(animationTick);
  });

  $('tileEffectStopBtn').addEventListener('click', () => {
    stopPreview();
    setStatus('Podgląd zatrzymany.', 'info');
  });

  $('tileEffectResetBtn').addEventListener('click', () => {
    stopPreview();
    if (state.audioFile) {
      state.audio.pause();
      try { state.audio.currentTime = 0; } catch (_) {}
    }
    state.runtime = null;
    state.eventIndex = -1;
    drawStaticGrid();
    setStatus('Podgląd zatrzymany i cofnięty do początku. Wykryte uderzenia audio zostały zachowane.', 'info');
  });

  state.audio.addEventListener('ended', () => {
    stopPreview();
    setStatus('Odtwarzanie zakończone.', 'success');
  });

  updateSettings();
  updateImageInfo();
  $('tileEffectImageName').textContent = 'Przykładowy obraz demonstracyjny';
  $('tileEffectAudioName').textContent = 'Nie dodano audio · dostępny tryb demonstracyjny';
  $('tileEffectPlayBtn').disabled = false;
  setStatus('To jest prototyp do oceny. Uruchom demonstrację albo wczytaj własny obraz i soundtrack.', 'info');

  window.addEventListener('pagehide', () => {
    stopPreview();
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
  }, { once: true });
})();
