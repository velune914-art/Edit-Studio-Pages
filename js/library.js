(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  async function load() {
    const count=$('libraryCount'), empty=$('libraryEmptyState'), status=$('libraryStatus');
    const field=$('libraryMasterPrompt'), button=$('copyMasterPromptBtn'), promptStatus=$('libraryPromptStatus');
    if(count)count.textContent='0 pozycji';
    try {
      const [masterResponse,catalogResponse]=await Promise.all([
        fetch('./prompts/GEMINI_MASTER_PROMPT_PL.txt',{cache:'no-cache'}),
        fetch('./data/edit-library.json',{cache:'no-cache'})
      ]);
      if(!masterResponse.ok)throw new Error('Master Prompt HTTP '+masterResponse.status);
      if(!catalogResponse.ok)throw new Error('Katalog HTTP '+catalogResponse.status);
      const master=await masterResponse.text(), catalog=await catalogResponse.json();
      if(field)field.value=master;
      if(button)button.disabled=!master.trim();
      if(promptStatus){promptStatus.textContent='Poprzedni Master Prompt jest zachowany archiwalnie. Aktualny etap: pobierz PDF analizy efektów v1.0 i dołącz go do Gemini razem ze wszystkimi editami z tym samym dźwiękiem. Prompt 1, Prompt 2 i Director V6 są na razie wstrzymane.';promptStatus.dataset.type='success';}
      if(catalog?.schema!=='edit-studio-library'||!Array.isArray(catalog.items))throw new Error('Nieprawidłowy katalog.');
      const total=catalog.items.length+(catalog.principles||[]).length+(catalog.references||[]).length;
      if(total!==0)throw new Error('Znaleziono stare wpisy w wyczyszczonej bibliotece.');
      if(empty)empty.textContent='Biblioteka zatwierdzonych efektów jest jeszcze pusta. Motion Burst jest pierwszym prototypem w testerze powyżej; trafi do biblioteki dopiero po teście na Twoim innym filmie.';
      if(status)status.textContent='Katalog sprawdzony: 0 pozycji.';
    } catch(error) {
      if(status){status.textContent='Nie udało się potwierdzić pustej biblioteki: '+(error.message||String(error));status.dataset.type='error';}
      if(promptStatus){promptStatus.textContent='Błąd ładowania: '+(error.message||String(error));promptStatus.dataset.type='error';}
    }
  }

  function initMotionBurstLab() {
    const $ = id => document.getElementById(id);
    const video = $('motionBurstVideo');
    const canvas = $('motionBurstCanvas');
    const fileInput = $('motionBurstFile');
    if (!video || !canvas || !fileInput || !window.EDIT_STUDIO_MOTION_BURST) return;

    const api = window.EDIT_STUDIO_MOTION_BURST;
    let renderer = null;
    let ctx = canvas.getContext('2d', { alpha: false });
    let objectUrl = null;
    let videoReady = false;
    let rvfcId = 0;
    let rafId = 0;
    let currentFileName = '';
    let compareOriginal = false;
    let anchorX = api.DEFAULTS.anchor_x;
    let anchorY = api.DEFAULTS.anchor_y;

    const controls = {
      preset: $('motionBurstPreset'),
      mode: $('motionBurstMode'),
      time: $('motionBurstTime'),
      length: $('motionBurstLength'),
      intensity: $('motionBurstIntensity'),
      zoom: $('motionBurstZoom'),
      flash: $('motionBurstFlash'),
      chromatic: $('motionBurstChromatic'),
      direction: $('motionBurstDirection'),
      shake: $('motionBurstShake'),
      warp: $('motionBurstWarp'),
      focus: $('motionBurstFocusPreserve'),
      trailBias: $('motionBurstTrailBias')
    };

    function clock(seconds) {
      const n = Math.max(0, Number(seconds) || 0);
      const minutes = Math.floor(n / 60);
      return String(minutes).padStart(2, '0') + ':' + (n % 60).toFixed(2).padStart(5, '0');
    }

    function readParams() {
      return api.normalizeParams({
        mode: controls.mode.value,
        intensity: Number(controls.intensity.value),
        zoom: Number(controls.zoom.value),
        flash: Number(controls.flash.value),
        chromatic: Number(controls.chromatic.value),
        direction_deg: Number(controls.direction.value),
        shake: Number(controls.shake.value),
        warp: Number(controls.warp.value),
        focus_preserve: Number(controls.focus.value),
        trail_bias: Number(controls.trailBias.value),
        anchor_x: anchorX,
        anchor_y: anchorY
      });
    }

    function updateFocusMarker() {
      const marker = $('motionBurstFocusMarker');
      if (marker) {
        marker.style.left = (anchorX * 100).toFixed(2) + '%';
        marker.style.top = (anchorY * 100).toFixed(2) + '%';
        marker.hidden = !videoReady;
      }
      $('motionBurstFocusReadout').textContent =
        'Punkt ostrości: ' + Math.round(anchorX * 100) + '%, ' + Math.round(anchorY * 100) + '% · dotknij obiektu na obrazie';
    }

    function updateControlLabels() {
      $('motionBurstTimeValue').textContent = videoReady ? clock(controls.time.value) : '—';
      $('motionBurstLengthValue').textContent = Number(controls.length.value).toFixed(2).replace('.', ',') + ' s';
      $('motionBurstIntensityValue').textContent = Number(controls.intensity.value).toFixed(3).replace('.', ',');
      $('motionBurstZoomValue').textContent = Number(controls.zoom.value).toFixed(2).replace('.', ',') + '×';
      $('motionBurstFlashValue').textContent = Number(controls.flash.value).toFixed(2).replace('.', ',');
      $('motionBurstChromaticValue').textContent = Number(controls.chromatic.value).toFixed(4).replace('.', ',');
      $('motionBurstDirectionValue').textContent = Math.round(Number(controls.direction.value) || 0) + '°';
      $('motionBurstShakeValue').textContent = Number(controls.shake.value).toFixed(3).replace('.', ',');
      $('motionBurstWarpValue').textContent = Number(controls.warp.value).toFixed(3).replace('.', ',');
      $('motionBurstFocusPreserveValue').textContent = Number(controls.focus.value).toFixed(2).replace('.', ',');
      $('motionBurstTrailBiasValue').textContent = Number(controls.trailBias.value).toFixed(2).replace('.', ',');
      controls.direction.disabled = controls.mode.value !== 'horizontal';
      updateFocusMarker();
    }

    function setStatus(message, type) {
      const node = $('motionBurstStatus');
      node.textContent = message;
      node.dataset.type = type || '';
    }

    function applyPreset(name) {
      const preset = api.PRESETS[name] || api.PRESETS.impact;
      controls.mode.value = preset.mode;
      controls.intensity.value = String(preset.intensity);
      controls.zoom.value = String(preset.zoom);
      controls.flash.value = String(preset.flash);
      controls.chromatic.value = String(preset.chromatic);
      controls.shake.value = String(preset.shake);
      controls.warp.value = String(preset.warp);
      controls.focus.value = String(preset.focus_preserve);
      controls.trailBias.value = String(preset.trail_bias);
      updateControlLabels();
      drawFrame();
    }

    function effectProgress(time) {
      // The time slider marks the actual visual peak, not the midpoint of the
      // full effect window. The v2 envelope peaks at 34% of its duration.
      const duration = Math.max(0.18, Number(controls.length.value) || 0.55);
      const peakTime = Number(controls.time.value) || 0;
      const start = peakTime - duration * 0.34;
      const progress = (time - start) / duration;
      return Math.max(0, Math.min(1, progress));
    }

    function drawFrame() {
      if (!videoReady || video.readyState < 2 || !renderer || !ctx) return;
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);
      if (compareOriginal) {
        ctx.drawImage(video, 0, 0, width, height);
      } else {
        const frame = renderer.render(
          video, width, height,
          { x: 0, y: 0, w: width, h: height },
          readParams(),
          effectProgress(video.currentTime)
        );
        ctx.drawImage(frame, 0, 0, width, height);
      }
      $('motionBurstCompareBtn').textContent = compareOriginal ? 'Pokaż efekt' : 'Porównaj z oryginałem';
      $('motionBurstCurrent').textContent = clock(video.currentTime);
      $('motionBurstSeek').value = String(video.currentTime);
    }

    function stopLoop() {
      if (rvfcId && typeof video.cancelVideoFrameCallback === 'function') {
        try { video.cancelVideoFrameCallback(rvfcId); } catch (_) {}
      }
      if (rafId) cancelAnimationFrame(rafId);
      rvfcId = 0;
      rafId = 0;
    }

    function frameLoop() {
      if (video.paused || video.ended) {
        drawFrame();
        stopLoop();
        return;
      }
      drawFrame();
      if (typeof video.requestVideoFrameCallback === 'function') {
        rvfcId = video.requestVideoFrameCallback(frameLoop);
      } else {
        rafId = requestAnimationFrame(frameLoop);
      }
    }

    function startLoop() {
      stopLoop();
      frameLoop();
    }

    function setVideoSize() {
      const naturalWidth = video.videoWidth || 1;
      const naturalHeight = video.videoHeight || 1;
      // Keep mobile preview work bounded; the export renderer uses the output
      // dimensions separately and is not constrained by this preview cap.
      const scale = Math.min(1, 640 / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(2, Math.round(naturalWidth * scale));
      const height = Math.max(2, Math.round(naturalHeight * scale));
      canvas.width = width;
      canvas.height = height;
      canvas.style.aspectRatio = width + ' / ' + height;
      ctx = canvas.getContext('2d', { alpha: false });
      if (renderer) renderer.dispose();
      renderer = api.createRenderer();
      controls.time.max = String(Math.max(0, video.duration || 0));
      controls.time.value = String(Math.max(0, (video.duration || 0) * 0.5));
      $('motionBurstSeek').max = String(Math.max(0, video.duration || 0));
      $('motionBurstSeek').value = '0';
      $('motionBurstDuration').textContent = clock(video.duration);
      $('motionBurstSeek').disabled = false;
      $('motionBurstTime').disabled = false;
      $('motionBurstPlayBtn').disabled = false;
      $('motionBurstPauseBtn').disabled = false;
      $('motionBurstCompareBtn').disabled = false;
      $('motionBurstPlaceholder').hidden = true;
      videoReady = true;
      updateControlLabels();
      drawFrame();
      setStatus(
        'Wczytano: ' + currentFileName + ' · ' + naturalWidth + '×' + naturalHeight +
        '. Silnik: ' + (renderer.mode === 'webgl' ? 'WebGL/GPU.' : 'Canvas 2D (tryb zgodności).') +
        ' Dotknij obiektu w podglądzie, aby ustawić ostrość.',
        'success'
      );
    }

    $('motionBurstChooseBtn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      stopLoop();
      video.pause();
      videoReady = false;
      compareOriginal = false;
      $('motionBurstCompareBtn').textContent = 'Porównaj z oryginałem';
      if (renderer) renderer.dispose();
      renderer = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      currentFileName = file.name;
      objectUrl = URL.createObjectURL(file);
      video.src = objectUrl;
      video.load();
      fileInput.value = '';
      $('motionBurstPlaceholder').hidden = false;
      $('motionBurstPlaceholder').textContent = 'WCZYTYWANIE FILMU…';
      setStatus('Wczytywanie filmu lokalnego…');
    });

    video.addEventListener('loadedmetadata', setVideoSize);
    video.addEventListener('loadeddata', drawFrame);
    video.addEventListener('play', startLoop);
    video.addEventListener('pause', () => { stopLoop(); drawFrame(); });
    video.addEventListener('seeked', drawFrame);
    video.addEventListener('timeupdate', () => {
      if (video.paused) drawFrame();
      $('motionBurstCurrent').textContent = clock(video.currentTime);
    });
    video.addEventListener('ended', () => { stopLoop(); drawFrame(); });
    video.addEventListener('error', () => {
      videoReady = false;
      setStatus('Nie udało się odczytać tego pliku w przeglądarce. Spróbuj MP4 z kodekiem H.264.', 'error');
      $('motionBurstPlaceholder').hidden = false;
      $('motionBurstPlaceholder').textContent = 'NIE MOŻNA ODTWORZYĆ TEGO PLIKU';
      updateFocusMarker();
    });

    $('motionBurstPlayBtn').addEventListener('click', async () => {
      if (!videoReady) return;
      try { await video.play(); }
      catch (_) { setStatus('Przeglądarka zablokowała odtwarzanie. Naciśnij ponownie Odtwórz.', 'error'); }
    });
    $('motionBurstPauseBtn').addEventListener('click', () => video.pause());
    $('motionBurstCompareBtn').addEventListener('click', () => {
      compareOriginal = !compareOriginal;
      drawFrame();
    });
    $('motionBurstSeek').addEventListener('input', () => {
      if (!videoReady) return;
      video.currentTime = Number($('motionBurstSeek').value) || 0;
      if (video.paused) drawFrame();
    });

    canvas.addEventListener('pointerdown', event => {
      if (!videoReady) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      anchorX = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
      anchorY = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      updateControlLabels();
      drawFrame();
      setStatus('Ustawiono punkt ostrości na ' + Math.round(anchorX * 100) + '%, ' + Math.round(anchorY * 100) + '%.');
    });

    controls.preset.addEventListener('change', () => applyPreset(controls.preset.value));
    Object.entries(controls).forEach(([key, control]) => {
      if (key === 'preset') return;
      control.addEventListener('input', () => {
        if (key === 'mode') controls.preset.value = 'custom';
        updateControlLabels();
        drawFrame();
      });
      control.addEventListener('change', () => {
        if (key === 'mode') controls.preset.value = 'custom';
        updateControlLabels();
        drawFrame();
      });
    });

    $('motionBurstResetBtn').addEventListener('click', () => {
      anchorX = api.DEFAULTS.anchor_x;
      anchorY = api.DEFAULTS.anchor_y;
      compareOriginal = false;
      controls.preset.value = 'impact';
      if (videoReady) controls.time.value = String(video.duration * 0.5);
      controls.length.value = '0.55';
      applyPreset('impact');
      setStatus('Przywrócono profil Impact i centralny punkt ostrości.');
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !video.paused) video.pause();
    });
    window.addEventListener('beforeunload', () => {
      stopLoop();
      video.pause();
      if (renderer) renderer.dispose();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }, { once: true });

    controls.preset.value = 'impact';
    applyPreset('impact');
    updateControlLabels();
  }
  async function copyPrompt(){
    const field=$('libraryMasterPrompt'),status=$('libraryPromptStatus');
    if(!field?.value)return;
    try{await navigator.clipboard.writeText(field.value);status.textContent='Skopiowano cały Gemini Master Prompt.';status.dataset.type='success';}
    catch(_){field.focus();field.select();let ok=false;try{ok=document.execCommand('copy')}catch{}status.textContent=ok?'Skopiowano cały Gemini Master Prompt.':'Schowek niedostępny. Zaznaczyłem tekst do ręcznego skopiowania.';status.dataset.type=ok?'success':'error';}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{void load();$('copyMasterPromptBtn')?.addEventListener('click',copyPrompt);initMotionBurstLab();},{once:true});
  else {void load();$('copyMasterPromptBtn')?.addEventListener('click',copyPrompt);initMotionBurstLab();}
})();