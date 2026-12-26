(function () {
  'use strict';

  const Core = window.MonsterStudioCore;
  if (!Core) throw new Error('Monster Studio Core nie został załadowany.');

  const $ = id => document.getElementById(id);
  const canvas = $('previewCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const soundtrack = $('soundtrack');
  const FPS = Core.FPS;
  const W = canvas.width;
  const H = canvas.height;
  const DB_NAME = 'edit-studio-monster-projects';
  const DB_VERSION = 1;
  const DB_PROJECT_KEY = 'active';
  const state = {
    project: Core.createProject(),
    assets: [],
    selectedLayerId: null,
    selectedAssetId: null,
    playheadFrame: 0,
    playing: false,
    playbackStartedAt: 0,
    playbackStartFrame: 0,
    rafId: 0,
    db: null,
    saveTimer: 0,
    objectUrls: new Set(),
    lastDrawnFrame: -1
  };

  const fieldMap = {
    layerStart: ['startFrame', Number], layerEnd: ['endFrame', Number],
    layerX: ['x', value => Number(value) / 100], layerY: ['y', value => Number(value) / 100],
    layerScale: ['scale', value => Number(value) / 100], layerOpacity: ['opacity', value => Number(value) / 100],
    layerRotation: ['rotation', Number], layerLook: ['look', String], layerFit: ['fit', String],
    transitionIn: ['transitionIn', String], transitionFrames: ['transitionFrames', Number],
    layerText: ['text', String], fontSize: ['fontSize', Number], tracking: ['tracking', Number],
    textColor: ['color', String], strokeWidth: ['strokeWidth', Number],
    textAnimation: ['textAnimation', String], textAlign: ['align', String]
  };

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function setSaveStatus(message, bad = false) {
    const el = $('saveStatus');
    el.textContent = message;
    el.classList.toggle('is-error', bad);
  }

  function openDatabase() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB niedostępne w tej przeglądarce.'));
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Nie udało się otworzyć lokalnej bazy projektu.'));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('Błąd zapisu lokalnego.'));
      transaction.onabort = () => reject(transaction.error || new Error('Zapis został przerwany.'));
    });
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Nie udało się odczytać danych projektu.'));
    });
  }

  function serializableProject() {
    return {
      ...state.project,
      layers: state.project.layers.map(layer => ({ ...layer }))
    };
  }

  async function saveNow() {
    if (!state.db) throw new Error('Lokalna baza projektu nie jest dostępna.');
    const tx = state.db.transaction(['projects', 'assets'], 'readwrite');
    tx.objectStore('projects').put({
      id: DB_PROJECT_KEY,
      project: serializableProject(),
      assetIds: state.assets.map(asset => asset.id),
      savedAt: new Date().toISOString()
    });
    const assetStore = tx.objectStore('assets');
    for (const asset of state.assets) {
      if (asset.file) {
        assetStore.put({
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          mimeType: asset.mimeType,
          file: asset.file,
          durationFrames: asset.durationFrames || 0
        });
      }
    }
    await transactionDone(tx);
    setSaveStatus('Zapisano lokalnie');
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    setSaveStatus('Zapisywanie…');
    state.saveTimer = setTimeout(() => {
      saveNow().catch(error => setSaveStatus(error.message || 'Nie udało się zapisać projektu.', true));
    }, 350);
  }

  function createVideoElement(url) {
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.disablePictureInPicture = true;
    video.setAttribute('aria-hidden', 'true');
    video.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:2px;height:2px;opacity:0;pointer-events:none';
    document.body.appendChild(video);
    return video;
  }

  async function buildAsset(file, saved = {}) {
    const url = URL.createObjectURL(file);
    state.objectUrls.add(url);
    const kind = saved.kind || (file.type.startsWith('image/') ? 'image' : (file.type.startsWith('audio/') ? 'audio' : 'video'));
    const asset = {
      id: saved.id || uid('asset'),
      name: saved.name || file.name || 'Bez nazwy',
      kind,
      mimeType: saved.mimeType || file.type || 'application/octet-stream',
      file,
      url,
      durationFrames: Number(saved.durationFrames) || 0,
      width: 0,
      height: 0,
      image: null,
      video: null,
      ready: false,
      error: null
    };

    if (kind === 'image') {
      const image = new Image();
      image.src = url;
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error(`Nie można odczytać obrazu: ${asset.name}`));
      });
      asset.image = image;
      asset.width = image.naturalWidth;
      asset.height = image.naturalHeight;
      asset.durationFrames = FPS * 3;
      asset.ready = true;
    } else if (kind === 'video') {
      const video = createVideoElement(url);
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Przekroczono czas wczytywania: ${asset.name}`)), 12000);
        video.addEventListener('loadedmetadata', () => { clearTimeout(timeout); resolve(); }, { once: true });
        video.addEventListener('error', () => { clearTimeout(timeout); reject(new Error(`Nie można odczytać wideo: ${asset.name}`)); }, { once: true });
      });
      asset.video = video;
      asset.width = video.videoWidth;
      asset.height = video.videoHeight;
      asset.durationFrames = Core.secondsToFrame(video.duration || 3);
      asset.ready = true;
    } else {
      asset.durationFrames = 0;
      asset.ready = true;
    }
    return asset;
  }

  async function importFiles(files, kindOverride = null) {
    const selected = Array.from(files || []);
    for (const file of selected) {
      try {
        const fileKind = kindOverride || (file.type.startsWith('image/') ? 'image' : (file.type.startsWith('audio/') ? 'audio' : 'video'));
        const asset = await buildAsset(file, { kind: fileKind });
        state.assets.push(asset);
        if (fileKind === 'audio') setSoundtrack(asset);
      } catch (error) {
        setSaveStatus(error.message || 'Nie udało się wczytać pliku.', true);
      }
    }
    renderAssets();
    scheduleSave();
  }

  function setSoundtrack(asset) {
    if (!asset || asset.kind === 'image') return;
    if (soundtrack.src && !soundtrack.paused) soundtrack.pause();
    state.project.audioAssetId = asset.id;
    soundtrack.src = asset.url;
    soundtrack.load();
    $('musicName').textContent = asset.name;
    $('musicMeta').textContent = asset.kind === 'video' ? 'Dźwięk z pliku wideo' : 'Ścieżka audio · lokalnie';
    $('clearMusicBtn').disabled = false;
    scheduleSave();
  }

  function clearSoundtrack() {
    soundtrack.pause();
    soundtrack.removeAttribute('src');
    soundtrack.load();
    state.project.audioAssetId = null;
    $('musicName').textContent = 'Brak soundtracku';
    $('musicMeta').textContent = 'Dodaj muzykę, aby odsłuchiwać projekt';
    $('clearMusicBtn').disabled = true;
    scheduleSave();
  }

  function getAsset(id) {
    return state.assets.find(asset => asset.id === id) || null;
  }

  function getSelectedLayer() {
    return state.project.layers.find(layer => layer.id === state.selectedLayerId) || null;
  }

  function renderAssets() {
    const list = $('assetList');
    list.replaceChildren();
    $('assetCount').textContent = `${state.assets.length} plików`;
    if (!state.assets.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Dodaj materiały źródłowe. Wideo i zdjęcia pojawią się tutaj.';
      list.appendChild(empty);
      return;
    }
    state.assets.forEach(asset => {
      const card = document.createElement('div');
      card.className = `asset-card${state.selectedAssetId === asset.id ? ' selected' : ''}`;
      if (asset.kind === 'image' && asset.image) {
        const thumb = document.createElement('img');
        thumb.className = 'asset-thumb';
        thumb.src = asset.url;
        thumb.alt = '';
        card.appendChild(thumb);
      } else {
        const icon = document.createElement('div');
        icon.className = 'asset-type-icon';
        icon.textContent = asset.kind === 'video' ? '▶' : '♫';
        card.appendChild(icon);
      }
      const info = document.createElement('div');
      info.className = 'asset-info';
      const name = document.createElement('strong');
      name.textContent = asset.name;
      const meta = document.createElement('small');
      meta.textContent = `${asset.kind === 'video' ? 'WIDEO' : asset.kind === 'image' ? 'OBRAZ' : 'AUDIO'} · ${asset.width && asset.height ? `${asset.width}×${asset.height}` : asset.kind === 'video' ? `${Core.formatTime(asset.durationFrames)}` : 'plik lokalny'}`;
      info.append(name, meta);
      card.appendChild(info);
      const buttons = document.createElement('div');
      buttons.className = 'asset-buttons';
      const add = document.createElement('button');
      add.className = 'button button-primary';
      add.textContent = asset.kind === 'audio' ? 'Muzyka' : '+ Dodaj';
      add.disabled = !asset.ready;
      add.addEventListener('click', event => {
        event.stopPropagation();
        if (asset.kind === 'audio') setSoundtrack(asset);
        else addAssetLayer(asset);
      });
      buttons.appendChild(add);
      if (asset.kind !== 'audio') {
        const select = document.createElement('button');
        select.className = 'button button-quiet';
        select.textContent = 'Wybierz';
        select.addEventListener('click', event => {
          event.stopPropagation();
          state.selectedAssetId = asset.id;
          renderAssets();
        });
        buttons.appendChild(select);
      }
      card.appendChild(buttons);
      card.addEventListener('click', () => {
        state.selectedAssetId = asset.id;
        renderAssets();
      });
      list.appendChild(card);
    });
  }

  function addAssetLayer(asset) {
    const startFrame = state.playheadFrame;
    const sourceDuration = asset.kind === 'video' ? asset.durationFrames : FPS * 3;
    const duration = Math.max(1, sourceDuration || FPS * 3);
    const layer = Core.normalizeLayer({
      id: uid('layer'), type: asset.kind, assetId: asset.id, name: asset.name,
      startFrame, endFrame: startFrame + duration,
      width: 0.94, height: 0.94, x: 0.5, y: 0.5,
      fit: asset.kind === 'image' ? 'contain' : 'cover',
      look: state.project.look, transitionIn: 'cut', transitionFrames: 8,
      zIndex: state.project.layers.length
    }, state.project.layers.length);
    state.project.layers.push(layer);
    state.project = Core.normalizeProject(state.project);
    state.selectedLayerId = layer.id;
    state.selectedAssetId = asset.id;
    $('previewEmpty').hidden = true;
    renderAll();
    scheduleSave();
  }

  function addTextLayer() {
    const startFrame = state.playheadFrame;
    const layer = Core.normalizeLayer({
      id: uid('text'), type: 'text', name: 'Tekst · MONSTER ENERGY',
      startFrame, endFrame: startFrame + FPS * 2,
      x: 0.5, y: 0.52, width: 0.94, height: 0.22,
      text: 'MONSTER ENERGY', fontSize: 106, fontWeight: 950,
      color: '#ffffff', strokeColor: '#050608', strokeWidth: 3,
      tracking: 3, textAnimation: 'pop', align: 'center',
      look: 'clean', transitionIn: 'pop', transitionFrames: 8,
      zIndex: state.project.layers.length
    }, state.project.layers.length);
    layer.transitionIn = 'fade';
    state.project.layers.push(layer);
    state.project = Core.normalizeProject(state.project);
    state.selectedLayerId = layer.id;
    renderAll();
    $('layerText').focus();
    scheduleSave();
  }

  function deleteSelectedLayer() {
    if (!state.selectedLayerId) return;
    state.project.layers = state.project.layers.filter(layer => layer.id !== state.selectedLayerId);
    state.selectedLayerId = null;
    renderAll();
    scheduleSave();
  }

  function clearTimeline() {
    if (!state.project.layers.length) return;
    state.project.layers = [];
    state.selectedLayerId = null;
    state.playheadFrame = 0;
    renderAll();
    scheduleSave();
  }

  function renderInspector() {
    const layer = getSelectedLayer();
    $('inspectorEmpty').hidden = Boolean(layer);
    $('layerInspector').hidden = !layer;
    if (!layer) return;
    $('selectedLayerType').textContent = layer.type === 'text' ? 'TEKST' : layer.type === 'image' ? 'OBRAZ' : 'WIDEO';
    $('selectedLayerName').textContent = layer.name;
    $('textControls').hidden = layer.type !== 'text';
    for (const [id, [key, transform]] of Object.entries(fieldMap)) {
      const el = $(id);
      if (!el) continue;
      let value = layer[key];
      if (id === 'layerX' || id === 'layerY' || id === 'layerScale' || id === 'layerOpacity') value = Math.round(Number(value) * 100);
      if (el.type === 'range' || el.type === 'number' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') el.value = value == null ? '' : String(value);
      else el.value = value == null ? '' : String(value);
    }
    updateRangeReadouts(layer);
  }

  function updateRangeReadouts(layer) {
    $('layerXValue').textContent = `${Math.round(layer.x * 100)}%`;
    $('layerYValue').textContent = `${Math.round(layer.y * 100)}%`;
    $('layerScaleValue').textContent = `${Math.round(layer.scale * 100)}%`;
    $('layerOpacityValue').textContent = `${Math.round(layer.opacity * 100)}%`;
    $('layerRotationValue').textContent = `${Math.round(layer.rotation)}°`;
  }

  function updateSelectedLayerFromField(id) {
    const layer = getSelectedLayer();
    if (!layer || !fieldMap[id]) return;
    const [key, convert] = fieldMap[id];
    let value = convert($(id).value);
    if (key === 'endFrame') value = Math.max(layer.startFrame + 1, value || layer.startFrame + 1);
    if (key === 'startFrame') value = Math.max(0, Math.min(value || 0, layer.endFrame - 1));
    if (key === 'fontSize') value = Core.clamp(value, 12, 360);
    if (key === 'strokeWidth') value = Core.clamp(value, 0, 24);
    if (key === 'transitionFrames') value = Core.clamp(value, 0, 90);
    layer[key] = value;
    if (key === 'text') layer.name = `Tekst · ${value.slice(0, 24) || 'bez treści'}`;
    state.project = Core.normalizeProject(state.project);
    renderTimeline();
    renderInspector();
    updatePlayheadUI();
    drawFrame(state.playheadFrame);
    scheduleSave();
  }

  function renderTimeline() {
    const container = $('timelineTracks');
    container.replaceChildren();
    const duration = Core.projectDurationFrames(state.project);
    const durationSecs = Math.ceil(duration / FPS);
    $('playhead').max = String(duration);
    $('playhead').value = String(Math.min(state.playheadFrame, duration));
    $('totalTime').textContent = Core.formatTime(duration);
    const ruler = $('timelineRuler');
    ruler.replaceChildren();
    for (let i = 0; i <= 5; i += 1) {
      const tick = document.createElement('span');
      tick.textContent = `${Math.round(durationSecs * i / 5)}s`;
      ruler.appendChild(tick);
    }
    $('layerCount').textContent = `${state.project.layers.length} warstw`;
    if (!state.project.layers.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-timeline';
      empty.textContent = 'Dodaj ujęcia z Biblioteki materiałów, aby zbudować warstwy.';
      container.appendChild(empty);
      return;
    }
    const tracks = [...state.project.layers].sort((a, b) => a.zIndex - b.zIndex);
    for (const layer of tracks) {
      const row = document.createElement('div');
      row.className = 'timeline-track';
      const label = document.createElement('div');
      label.className = 'track-label';
      label.textContent = layer.name;
      const area = document.createElement('div');
      area.className = 'track-area';
      area.addEventListener('pointerdown', event => {
        const rect = area.getBoundingClientRect();
        const ratio = Core.clamp((event.clientX - rect.left) / rect.width, 0, 1);
        setPlayhead(Math.round(ratio * duration));
      });
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.className = `timeline-layer${layer.type === 'text' ? ' text' : ''}${layer.id === state.selectedLayerId ? ' selected' : ''}`;
      const left = layer.startFrame / duration * 100;
      const width = (layer.endFrame - layer.startFrame) / duration * 100;
      bar.style.left = `${left}%`;
      bar.style.width = `${width}%`;
      bar.textContent = layer.type === 'text' ? layer.text || 'TEKST' : layer.name;
      bar.title = `${layer.name} · ${Core.formatTime(layer.startFrame)} – ${Core.formatTime(layer.endFrame)}`;
      bar.addEventListener('click', event => {
        event.stopPropagation();
        state.selectedLayerId = layer.id;
        renderInspector();
        renderTimeline();
      });
      area.appendChild(bar);
      const cursor = document.createElement('i');
      cursor.className = 'timeline-cursor';
      cursor.style.left = `${state.playheadFrame / duration * 100}%`;
      area.appendChild(cursor);
      row.append(label, area);
      container.appendChild(row);
    }
  }

  function setPlayhead(frame) {
    state.playheadFrame = Core.clamp(Math.round(frame), 0, Core.projectDurationFrames(state.project));
    if (state.playing) stopPlayback();
    syncMediaToPlayhead();
    updatePlayheadUI();
    drawFrame(state.playheadFrame);
    renderTimeline();
  }

  function updatePlayheadUI() {
    $('playhead').value = String(state.playheadFrame);
    $('currentTime').textContent = Core.formatTime(state.playheadFrame);
    $('frameReadout').textContent = `KLATKA ${String(state.playheadFrame).padStart(4, '0')} / ${String(Core.projectDurationFrames(state.project)).padStart(4, '0')}`;
  }

  function updateTimelineCursors() {
    const duration = Core.projectDurationFrames(state.project);
    const position = `${state.playheadFrame / duration * 100}%`;
    document.querySelectorAll('.timeline-cursor').forEach(cursor => { cursor.style.left = position; });
  }

  function filterForLook(look) {
    switch (look) {
      case 'silver': return 'contrast(1.16) saturate(.72) brightness(1.05)';
      case 'cold-blue': return 'contrast(1.17) saturate(.88) hue-rotate(174deg) brightness(.98)';
      case 'red-black': return 'contrast(1.3) saturate(1.15) sepia(.18) hue-rotate(315deg) brightness(.86)';
      case 'monochrome': return 'grayscale(1) contrast(1.16)';
      default: return 'none';
    }
  }

  function drawFittedImage(image, width, height, fit) {
    const iw = image.videoWidth || image.naturalWidth || image.width;
    const ih = image.videoHeight || image.naturalHeight || image.height;
    if (!iw || !ih) return;
    const scale = fit === 'contain' ? Math.min(width / iw, height / ih) : Math.max(width / iw, height / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(image, -dw / 2, -dh / 2, dw, dh);
  }

  function drawTrackedText(text, y, tracking, align) {
    const chars = Array.from(text);
    if (tracking <= 0) {
      const textWidth = ctx.measureText(text).width + tracking * (chars.length - 1);
      const startX = align === 'left' ? -W * 0.47 : align === 'right' ? W * 0.47 - textWidth : -textWidth / 2;
      ctx.fillText(text, startX, y);
      if (ctx.lineWidth > 0) ctx.strokeText(text, startX, y);
      return;
    }
    const widths = chars.map(char => ctx.measureText(char).width);
    const total = widths.reduce((sum, width) => sum + width, 0) + tracking * Math.max(0, chars.length - 1);
    let x = align === 'left' ? -W * 0.47 : align === 'right' ? W * 0.47 - total : -total / 2;
    for (let i = 0; i < chars.length; i += 1) {
      if (ctx.lineWidth > 0) ctx.strokeText(chars[i], x, y);
      ctx.fillText(chars[i], x, y);
      x += widths[i] + tracking;
    }
  }

  function drawTextLayer(layer, progress) {
    const lines = String(layer.text || '').split('\n').slice(0, 3);
    let scale = 1;
    let alpha = layer.opacity;
    let yOffset = 0;
    if (layer.textAnimation === 'pop') scale = 0.75 + 0.25 * Core.easeOutCubic(progress);
    if (layer.textAnimation === 'slide-up') yOffset = (1 - Core.easeOutCubic(progress)) * H * 0.08;
    if (layer.textAnimation === 'fade') alpha *= progress;
    ctx.save();
    ctx.translate(layer.x * W, layer.y * H + yOffset);
    ctx.rotate(layer.rotation * Math.PI / 180);
    ctx.scale(scale * layer.scale, scale * layer.scale);
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `${layer.fontWeight} ${layer.fontSize}px Impact, "Arial Narrow", "Arial Black", sans-serif`;
    ctx.fillStyle = layer.color;
    ctx.strokeStyle = layer.strokeColor;
    ctx.lineJoin = 'round';
    ctx.lineWidth = layer.strokeWidth;
    const lineHeight = layer.fontSize * 1.05;
    const totalHeight = (lines.length - 1) * lineHeight;
    lines.forEach((line, index) => drawTrackedText(line.toUpperCase(), index * lineHeight - totalHeight / 2, layer.tracking, layer.align));
    ctx.restore();
  }

  function drawMediaLayer(layer, asset, progress, offsetX = 0) {
    if (!asset) return;
    const source = asset.kind === 'image' ? asset.image : asset.video;
    if (!source || (asset.kind === 'video' && source.readyState < 2)) return;
    const width = W * layer.width * layer.scale;
    const height = H * layer.height * layer.scale;
    let transformScale = 1;
    let xOffset = offsetX;
    let yOffset = 0;
    let alpha = layer.opacity;
    if (layer.transitionIn === 'zoom-in') {
      transformScale = 1.16 - 0.16 * Core.easeOutCubic(progress);
      alpha *= progress;
    } else if (layer.transitionIn === 'fade') alpha *= progress;
    else if (layer.transitionIn === 'slide-up') {
      yOffset = (1 - Core.easeOutCubic(progress)) * H * 0.18;
      alpha *= progress;
    }
    ctx.save();
    ctx.translate(layer.x * W + xOffset, layer.y * H + yOffset);
    ctx.rotate(layer.rotation * Math.PI / 180);
    ctx.scale(transformScale, transformScale);
    ctx.globalAlpha = alpha;
    ctx.filter = filterForLook(layer.look);
    drawFittedImage(source, width, height, layer.fit);
    ctx.restore();
  }

  function drawLayer(layer, frame) {
    const progress = Core.layerEntryProgress(layer, frame);
    const entryFrames = Math.max(0, layer.transitionFrames || 0);
    if (layer.transitionIn === 'wipe-left' && entryFrames && frame < layer.startFrame + entryFrames) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W * progress, H);
      ctx.clip();
      if (layer.type === 'text') drawTextLayer(layer, progress);
      else drawMediaLayer(layer, getAsset(layer.assetId), progress);
      ctx.restore();
    } else if (layer.transitionIn === 'split-panels' && entryFrames && frame < layer.startFrame + entryFrames) {
      const asset = getAsset(layer.assetId);
      if (layer.type === 'text') {
        for (let panel = 0; panel < 4; panel += 1) {
          const panelStart = panel * 0.13;
          const localProgress = Core.easeOutCubic(Core.clamp((progress - panelStart) / (1 - panelStart), 0, 1));
          const left = panel * W / 4;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, 0, W / 4 + 1, H);
          ctx.clip();
          const offset = (panel % 2 ? -1 : 1) * (1 - localProgress) * W * 0.13;
          drawTextLayer({ ...layer, x: layer.x + offset / W }, progress);
          ctx.restore();
        }
      } else {
        for (let panel = 0; panel < 4; panel += 1) {
          const panelStart = panel * 0.13;
          const localProgress = Core.easeOutCubic(Core.clamp((progress - panelStart) / (1 - panelStart), 0, 1));
          const left = panel * W / 4;
          const offset = (panel % 2 ? -1 : 1) * (1 - localProgress) * W * 0.13;
          ctx.save();
          ctx.beginPath();
          ctx.rect(left, 0, W / 4 + 1, H);
          ctx.clip();
          drawMediaLayer(layer, asset, progress, offset);
          ctx.restore();
        }
      }
    } else {
      if (layer.type === 'text') drawTextLayer(layer, progress);
      else drawMediaLayer(layer, getAsset(layer.assetId), progress);
    }

    const flash = Core.transitionFlashOpacity(layer, frame);
    if (flash > 0) {
      ctx.save();
      ctx.globalAlpha = flash;
      ctx.fillStyle = layer.transitionIn === 'flash-red' ? '#e31328' : '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  function drawFrame(frame) {
    const safeFrame = Math.max(0, Math.round(Number(frame) || 0));
    state.lastDrawnFrame = safeFrame;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.fillStyle = state.project.background;
    ctx.fillRect(0, 0, W, H);
    const layers = Core.getActiveLayers(state.project, safeFrame);
    layers.forEach(layer => drawLayer(layer, safeFrame));
    if (state.project.look === 'cold-blue') {
      ctx.fillStyle = 'rgba(0, 85, 125, .09)';
      ctx.fillRect(0, 0, W, H);
    } else if (state.project.look === 'red-black') {
      ctx.fillStyle = 'rgba(180, 0, 24, .12)';
      ctx.fillRect(0, 0, W, H);
    } else if (state.project.look === 'silver') {
      ctx.fillStyle = 'rgba(205, 215, 225, .035)';
      ctx.fillRect(0, 0, W, H);
    } else if (state.project.look === 'monochrome') {
      ctx.fillStyle = 'rgba(0, 0, 0, .04)';
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
    $('previewEmpty').hidden = state.project.layers.length > 0;
    updatePlayheadUI();
  }

  function syncMediaToPlayhead() {
    const frame = state.playheadFrame;
    for (const asset of state.assets) {
      if (asset.kind !== 'video' || !asset.video) continue;
      const layer = state.project.layers.find(item => item.assetId === asset.id && Core.isLayerActive(item, frame));
      if (!layer) {
        if (asset.video.paused === false) asset.video.pause();
        continue;
      }
      const sourceSeconds = Math.max(0, (Number(layer.sourceInMs) || 0) / 1000 + (frame - layer.startFrame) / FPS);
      if (Math.abs(asset.video.currentTime - sourceSeconds) > 0.08) asset.video.currentTime = Math.min(sourceSeconds, Math.max(0, asset.video.duration - 0.04));
      if (state.playing && asset.video.paused) asset.video.play().catch(() => {});
      if (!state.playing && !asset.video.paused) asset.video.pause();
    }
  }

  function stopPlayback() {
    state.playing = false;
    if (state.rafId) cancelAnimationFrame(state.rafId);
    state.rafId = 0;
    soundtrack.pause();
    state.assets.forEach(asset => { if (asset.video && !asset.video.paused) asset.video.pause(); });
    $('playState').textContent = 'PAUZA';
    updatePlayheadUI();
    drawFrame(state.playheadFrame);
  }

  async function startPlayback() {
    if (state.playing) return;
    const duration = Core.projectDurationFrames(state.project);
    if (state.playheadFrame >= duration) state.playheadFrame = 0;
    state.playing = true;
    state.playbackStartFrame = state.playheadFrame;
    state.playbackStartedAt = performance.now();
    const audioOffset = Number(state.project.audioOffsetMs) / 1000;
    if (state.project.audioAssetId && soundtrack.src) {
      soundtrack.currentTime = Math.max(0, state.playheadFrame / FPS + audioOffset);
      soundtrack.play().catch(() => { $('playState').textContent = 'BRAK ODTWARZANIA AUDIO'; });
    }
    syncMediaToPlayhead();
    $('playState').textContent = 'ODTWARZANIE';
    const tick = now => {
      if (!state.playing) return;
      const elapsedFrames = Math.round((now - state.playbackStartedAt) * FPS / 1000);
      state.playheadFrame = Math.min(duration, state.playbackStartFrame + elapsedFrames);
      syncMediaToPlayhead();
      drawFrame(state.playheadFrame);
      updateTimelineCursors();
      if (state.playheadFrame >= duration) {
        stopPlayback();
        return;
      }
      state.rafId = requestAnimationFrame(tick);
    };
    state.rafId = requestAnimationFrame(tick);
  }

  function renderAll() {
    state.project = Core.normalizeProject(state.project);
    $('projectName').value = state.project.name;
    $('globalLookOptions').querySelectorAll('[data-look]').forEach(button => button.classList.toggle('active', button.dataset.look === state.project.look));
    renderAssets();
    renderInspector();
    renderTimeline();
    drawFrame(state.playheadFrame);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    state.objectUrls.add(url);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => { URL.revokeObjectURL(url); state.objectUrls.delete(url); }, 10000);
  }

  function exportProject() {
    const payload = {
      ...serializableProject(),
      assetReferences: state.assets.map(asset => ({ id: asset.id, name: asset.name, kind: asset.kind, mimeType: asset.mimeType, durationFrames: asset.durationFrames }))
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const safeName = state.project.name.toLowerCase().replace(/[^a-z0-9ąćęłńóśźż-]+/gi, '-').replace(/^-|-$/g, '') || 'monster-edit';
    downloadBlob(blob, `${safeName}.monster.json`);
  }

  async function restoreSavedProject() {
    try {
      const tx = state.db.transaction(['projects', 'assets'], 'readonly');
      const projectReq = requestResult(tx.objectStore('projects').get(DB_PROJECT_KEY));
      const assetReq = requestResult(tx.objectStore('assets').getAll());
      const [saved, assetRecords] = await Promise.all([projectReq, assetReq]);
      if (!saved || !saved.project) return;
      state.project = Core.normalizeProject(saved.project);
      state.assets = [];
      for (const record of assetRecords) {
        if (!saved.assetIds.includes(record.id) || !record.file) continue;
        try {
          const asset = await buildAsset(record.file, record);
          state.assets.push(asset);
        } catch (error) {
          console.warn('Nie odtworzono materiału', record.name, error);
        }
      }
      if (state.project.audioAssetId) {
        const audio = getAsset(state.project.audioAssetId);
        if (audio) setSoundtrack(audio);
      }
      renderAll();
      setSaveStatus('Przywrócono zapis lokalny');
    } catch (error) {
      setSaveStatus('Nie udało się przywrócić zapisu', true);
      console.warn(error);
    }
  }

  async function importProjectFile(file) {
    try {
      const parsed = Core.parseProject(await file.text());
      state.project = parsed;
      state.selectedLayerId = null;
      state.playheadFrame = 0;
      const missing = parsed.layers.filter(layer => layer.assetId && !getAsset(layer.assetId));
      renderAll();
      scheduleSave();
      if (missing.length) setSaveStatus(`Projekt wczytany · brakuje ${missing.length} plików`, true);
      else setSaveStatus('Wczytano projekt JSON');
    } catch (error) {
      setSaveStatus(error.message || 'Nie udało się wczytać projektu.', true);
    }
  }

  function wireEvents() {
    $('importMediaBtn').addEventListener('click', () => $('mediaInput').click());
    $('importAudioBtn').addEventListener('click', () => $('audioInput').click());
    $('mediaInput').addEventListener('change', event => importFiles(event.target.files).finally(() => { event.target.value = ''; }));
    $('audioInput').addEventListener('change', event => importFiles(event.target.files, 'audio').finally(() => { event.target.value = ''; }));
    $('clearMusicBtn').addEventListener('click', clearSoundtrack);
    $('addTextBtn').addEventListener('click', addTextLayer);
    $('deleteLayerBtn').addEventListener('click', deleteSelectedLayer);
    $('clearTimelineBtn').addEventListener('click', clearTimeline);
    $('playBtn').addEventListener('click', startPlayback);
    $('pauseBtn').addEventListener('click', stopPlayback);
    $('homeBtn').addEventListener('click', () => setPlayhead(0));
    $('playhead').addEventListener('input', event => setPlayhead(Number(event.target.value)));
    $('projectName').addEventListener('input', event => {
      state.project.name = event.target.value.slice(0, 80);
      scheduleSave();
    });
    Object.keys(fieldMap).forEach(id => {
      const el = $(id);
      if (!el) return;
      el.addEventListener(el.type === 'range' || el.tagName === 'TEXTAREA' ? 'input' : 'change', () => updateSelectedLayerFromField(id));
      if (el.type === 'range') el.addEventListener('change', () => updateSelectedLayerFromField(id));
    });
    $('globalLookOptions').querySelectorAll('[data-look]').forEach(button => {
      button.addEventListener('click', () => {
        state.project.look = button.dataset.look;
        renderAll();
        scheduleSave();
      });
    });
    $('saveProjectBtn').addEventListener('click', () => saveNow().catch(error => setSaveStatus(error.message, true)));
    $('exportProjectBtn').addEventListener('click', exportProject);
    $('importProjectBtn').addEventListener('click', () => $('projectInput').click());
    $('projectInput').addEventListener('change', async event => {
      const file = event.target.files && event.target.files[0];
      if (file) await importProjectFile(file);
      event.target.value = '';
    });
    window.addEventListener('beforeunload', () => {
      state.assets.forEach(asset => {
        if (asset.video) asset.video.pause();
      });
    });
    document.addEventListener('keydown', event => {
      const target = event.target;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.code === 'Space') {
        event.preventDefault();
        if (state.playing) stopPlayback(); else startPlayback();
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && state.selectedLayerId) deleteSelectedLayer();
    });
  }

  async function init() {
    wireEvents();
    drawFrame(0);
    try {
      state.db = await openDatabase();
      await restoreSavedProject();
      if (!state.project.layers.length && !state.assets.length) setSaveStatus('Projekt gotowy');
    } catch (error) {
      setSaveStatus('Zapis lokalny niedostępny · pobierz JSON', true);
      console.warn(error);
    }
    renderAll();
  }

  init();
})();
