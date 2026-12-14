
/* EDIT STUDIO v5.0: native live preview, based on LYRIC LAB's stable hybrid preview.
   Live playback uses one browser <video> element + musicAudio.currentTime as master clock.
   CanvasSink/Canvas are reserved for offline export. No frame-by-frame canvas decode in preview. */
(() => {
  'use strict';
  const stage = document.querySelector('.stage');
  const canvas = document.getElementById('stageCanvas');
  const videoA = document.getElementById('metadataVideo');
  const music = document.getElementById('musicAudio');
  if (!stage || !canvas || !videoA || !music) return;

  let videoB = null;
  let overlay = null;
  let liveRaf = 0;
  let liveSeekTimer = 0;
  let liveSeekToken = 0;
  let lastUiPaint = 0;
  let lastAudioGain = -1;
  let lastMissingVideoRetry = 0;
  let currentOrigin = 0;
  let currentAudioGainEvaluator = null;
  let lastCompositionKey = '';
  let currentVisualTime = 0;
  let manualAudioFallbackStart = 0;
  let manualAudioFallbackBase = 0;
  let reverseSeekAt = 0;
  let activeVideos = [];
  let mosaicFrameBusy=false, mosaicPendingTime=null, lastMosaicDrawAt=0;
  let mosaicFrameSamples=[], mosaicFrameCount=0, lastMosaicPerformancePaint=0;
  let destroyed = false;

  function installElements() {
    videoA.classList.remove('hiddenmedia');
    videoA.classList.add('edit-live-video');
    videoA.muted = true;
    videoA.defaultMuted = true;
    videoA.volume = 0;
    videoA.playsInline = true;
    videoA.setAttribute('playsinline', '');
    videoA.preload = 'metadata';
    if (videoA.parentElement !== stage) stage.insertBefore(videoA, canvas);
    canvas.classList.add('edit-export-canvas');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'editLiveOverlay';
      stage.appendChild(overlay);
    }
    if (!videoB) {
      videoB = document.createElement('video');
      videoB.id = 'editLiveVideoB';
      videoB.className = 'edit-live-video';
      videoB.muted = true;
      videoB.defaultMuted = true;
      videoB.volume = 0;
      videoB.playsInline = true;
      videoB.setAttribute('playsinline', '');
      videoB.preload = 'metadata';
      videoB.style.opacity = '0';
      stage.insertBefore(videoB, overlay);
    }
    stage.dataset.previewMode = 'native-video';
    const note = document.querySelector('.preview-note-native');
    if (!note) {
      const p = document.createElement('p');
      p.className = 'notice preview-note-native';
      p.textContent = 'Podgląd na żywo korzysta z dekodera wideo przeglądarki. Canvas uruchamia się dopiero podczas eksportu.';
      const wrap = stage.closest('.previewwrap');
      if (wrap) wrap.insertAdjacentElement('afterend', p);
    }
  }

  function getOrigin() {
    const m = plan?.music || canonicalPlan?.render_plan?.music || {};
    return Math.max(0, Number(m.source_start || 0) + Number(m.offset || 0));
  }

  function clampTime(t) {
    const duration = Math.max(0, Number(getDuration()) || 0);
    return Math.max(0, Math.min(duration, Number(t) || 0));
  }

  function getSourceTimeSafe(clip, t) {
    try {
      if (typeof getSourceTime === 'function') return Number(getSourceTime(clip, t));
    } catch (_) {}
    const start = Number(clip.source_start) || 0;
    const end = Number(clip.source_end);
    const span = Math.max(.001, Number(clip.timeline_end) - Number(clip.timeline_start));
    const p = Math.max(0, Math.min(1, (t - Number(clip.timeline_start)) / span));
    return start + (Number.isFinite(end) ? end - start : 0) * p;
  }

  function activeClipsAt(t) {
    return (plan?.clips || []).filter(c => Number(c.timeline_start) <= t + 1e-5 && Number(c.timeline_end) > t - 1e-5)
      .sort((a,b) => Number(a.layer || 0) - Number(b.layer || 0) || Number(a.timeline_start) - Number(b.timeline_start));
  }

  function transitionFor(a, b, t) {
    try {
      if (typeof transitionBetween === 'function') return transitionBetween(a, b, t) || transitionBetween(b, a, t);
    } catch (_) {}
    return (plan?.transitions || []).find(tr =>
      ((String(tr.from_clip) === String(a.id) && String(tr.to_clip) === String(b.id)) ||
       (String(tr.from_clip) === String(b.id) && String(tr.to_clip) === String(a.id))) &&
      t >= Number(tr.start) - 1e-4 && t <= Number(tr.start) + Number(tr.duration) + 1e-4
    ) || null;
  }

  function getEffect(clip, type, t) {
    try { if (typeof findEffect === 'function') return findEffect(clip, type, t); } catch (_) {}
    const local = Math.max(0, t - Number(clip.timeline_start));
    for (const effect of clip.effects || []) {
      if (effect.type !== type) continue;
      const start = Number(effect.start) || 0, end = Number(effect.end) || 0;
      if (local >= start && local <= end && end > start) return { effect, p: Math.max(0, Math.min(1, (local-start)/(end-start))) };
    }
    return null;
  }

  function ease(p, type='linear') {
    p = Math.max(0, Math.min(1, p));
    if (type === 'easeOutCubic') return 1 - Math.pow(1-p,3);
    if (type === 'easeInOut') return p < .5 ? 4*p*p*p : 1 - Math.pow(-2*p+2,3)/2;
    if (type === 'easeIn') return p*p;
    return p;
  }

  function cssEffects(video, clip, t, transitionProgress=null, transitionType='') {
    let scale = 1, tx = 0, ty = 0, rotate = 0;
    let blur = 0, saturation = 1, grayscale = 0, contrast = 1, brightness = 1;
    let flash = 0, vignette = 0, glitch = 0;
    const zoom = getEffect(clip, 'zoom', t);
    if (zoom) {
      const p = ease(zoom.p, zoom.effect.params?.easing || 'easeOutCubic');
      scale = Number(zoom.effect.params?.from ?? 1) + (Number(zoom.effect.params?.to ?? 1) - Number(zoom.effect.params?.from ?? 1)) * p;
    }
    const shake = getEffect(clip, 'shake', t);
    if (shake) {
      const env = Math.sin(Math.PI * shake.p);
      const intensity = Math.max(0, Math.min(60, Number(shake.effect.params?.intensity) || 10)) * env;
      const frequency = Math.max(8, Number(shake.effect.params?.frequency) || 34);
      const pxScale = Math.min(stage.clientWidth / 720, stage.clientHeight / 1280);
      tx += Math.sin(t * frequency * 2.7 + String(clip.id).length) * intensity * pxScale;
      ty += Math.cos(t * frequency * 2.1 + String(clip.id).length) * intensity * .78 * pxScale;
    }
    const b = getEffect(clip, 'blur', t); if (b) blur = Math.max(0, Math.min(24, Number(b.effect.params?.amount) || 5)) * Math.sin(Math.PI*b.p);
    const s = getEffect(clip, 'saturation', t); if (s) saturation = Math.max(0, Math.min(3, Number(s.effect.params?.amount) || 1.5));
    const m = getEffect(clip, 'monochrome', t); if (m) grayscale = Math.max(0, Math.min(1, Number(m.effect.params?.amount ?? 1))); 
    const c = getEffect(clip, 'contrast', t); if (c) contrast = Math.max(.3, Math.min(3, Number(c.effect.params?.amount) || 1.2));
    const br = getEffect(clip, 'brightness', t); if (br) brightness = Math.max(.2, Math.min(2.5, Number(br.effect.params?.amount) || 1.1));
    const g = getEffect(clip, 'glitch', t); if (g) glitch = Math.max(0, Math.min(40, Number(g.effect.params?.amount) || 10)) * Math.sin(Math.PI*g.p);
    const f = getEffect(clip, 'flash', t); if (f) flash = Math.max(0, Math.min(1, Number(f.effect.params?.opacity) || .65)) * Math.sin(Math.PI*f.p);
    const v = getEffect(clip, 'vignette', t); if (v) vignette = Math.max(0, Math.min(.9, Number(v.effect.params?.amount) || .55));
    const r = getEffect(clip, 'rotate', t);
    if (r) {
      const p = ease(r.p, r.effect.params?.easing || 'easeInOut');
      rotate = (Number(r.effect.params?.from) || 0) + ((Number(r.effect.params?.to) || 0) - (Number(r.effect.params?.from) || 0)) * p;
    }
    if (transitionProgress !== null) {
      const p = transitionProgress;
      if (transitionType === 'whip_left') tx += (1-p) * stage.clientWidth * -.28;
      if (transitionType === 'whip_right') tx += (1-p) * stage.clientWidth * .28;
      if (transitionType === 'whip_up') ty += (1-p) * stage.clientHeight * -.28;
      if (transitionType === 'whip_down') ty += (1-p) * stage.clientHeight * .28;
      if (transitionType === 'zoom') scale *= transitionType === 'zoom' ? (1 + .18*(1-p)) : 1;
      if (transitionType === 'spin') rotate += (1-p)*24;
      if (transitionType === 'glitch') glitch = Math.max(glitch, 12*Math.sin(Math.PI*p));
    }

    const effectiveFit = plan?.output?.fit === 'contain' ? 'contain' : 'cover';
    const track = effectiveFit === 'cover' && typeof esTrackingFrame === 'function' ? esTrackingFrame(clip, t) : null;
    if (track && video.videoWidth && video.videoHeight) {
      const baseW = Number(esSourceWidth) || video.videoWidth;
      const baseH = Number(esSourceHeight) || video.videoHeight;
      const sx = video.videoWidth / baseW, sy = video.videoHeight / baseH;
      const cropX = Number(track.cropX) * sx, cropY = Number(track.cropY) * sy;
      const cropW = Math.max(1, Number(track.cropW) * sx), cropH = Math.max(1, Number(track.cropH) * sy);
      const fitX = stage.clientWidth / cropW, fitY = stage.clientHeight / cropH;
      video.style.width = (video.videoWidth * fitX) + 'px';
      video.style.height = (video.videoHeight * fitY) + 'px';
      video.style.left = (-cropX * fitX) + 'px';
      video.style.top = (-cropY * fitY) + 'px';
      video.style.objectFit = 'fill';
    } else {
      video.style.width = '100%'; video.style.height = '100%';
      video.style.left = '0'; video.style.top = '0';
      video.style.objectFit = effectiveFit;
    }
    video.style.transform = `translate3d(${tx}px,${ty}px,0) scale(${scale}) rotate(${rotate}deg)`;
    video.style.filter = `blur(${blur.toFixed(2)}px) saturate(${saturation.toFixed(2)}) grayscale(${grayscale.toFixed(2)}) contrast(${contrast.toFixed(2)}) brightness(${brightness.toFixed(2)})`;
    video.style.opacity = '1';
    return {flash, vignette, glitch};
  }

  function mapAudioGain(t) {
    try {
      if (currentAudioGainEvaluator) {
        const result = currentAudioGainEvaluator(t);
        if (result && Number.isFinite(Number(result.gain))) return Math.max(0, Math.min(1, Number(result.gain)));
      }
    } catch (_) {}
    const m = plan?.music || {};
    const duration = getDuration();
    let gain = Math.max(0, Math.min(1, Number(m.volume ?? .95)));
    const sourceTime = currentOrigin + t;
    const sourceEnd = Number(m.source_end);
    if (Number.isFinite(sourceEnd) && sourceTime >= sourceEnd) return 0;
    const fadeIn = Math.max(0, Number(m.fade_in) || 0);
    const fadeOut = Math.max(0, Number(m.fade_out) || 0);
    const smooth = x => { x = Math.max(0, Math.min(1, x)); return x*x*(3-2*x); };
    if (fadeIn > 0) gain *= smooth(t / fadeIn);
    if (fadeOut > 0) gain *= 1 - smooth((t - (duration - fadeOut)) / fadeOut);
    return Math.max(0, Math.min(1, gain));
  }

  function setOverlay(flash=0, vignette=0, forceBlack=false, fadeBlack=0) {
    if (forceBlack) {
      overlay.style.background = '#000'; overlay.style.opacity = '1'; return;
    }
    const layers = [];
    if (vignette > .001) layers.push(`radial-gradient(ellipse at center,rgba(0,0,0,0) 28%,rgba(0,0,0,${Math.max(0,Math.min(.9,vignette))}) 100%)`);
    if (flash > .001) layers.push(`rgba(255,255,255,${Math.max(0,Math.min(1,flash))})`);
    if (fadeBlack > .001) layers.push(`rgba(0,0,0,${Math.max(0,Math.min(1,fadeBlack))})`);
    overlay.style.background = layers.length ? layers.join(',') : 'transparent';
    overlay.style.opacity = '1';
  }

  function ensureSecondary() {
    if (!videoB) {
      videoB = document.createElement('video');
      videoB.id = 'editLiveVideoB'; videoB.className = 'edit-live-video';
      videoB.muted = true; videoB.defaultMuted = true; videoB.volume = 0;
      videoB.playsInline = true; videoB.setAttribute('playsinline',''); videoB.preload = 'metadata';
      stage.insertBefore(videoB, overlay);
    }
    return videoB;
  }

  function waitForMediaReady(v, timeout=10000) {
    if (v.readyState >= 2 && v.videoWidth > 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const clean = () => { clearTimeout(timer); v.removeEventListener('loadeddata', ready); v.removeEventListener('canplay', ready); v.removeEventListener('error', fail); };
      const finish = (fn, value) => { if (settled) return; settled=true; clean(); fn(value); };
      const ready = () => finish(resolve);
      const fail = () => finish(reject, new Error('Przeglądarka nie zdekodowała pierwszej klatki wideo.'));
      const timer = setTimeout(() => finish(reject, new Error('Wideo nie udostępniło klatki w limicie czasu.')), timeout);
      v.addEventListener('loadeddata', ready); v.addEventListener('canplay', ready); v.addEventListener('error', fail);
    });
  }

  function seekVideo(v, sourceTime, token) {
    const offset = Number(videoFirstTimestamp) || 0;
    const duration = Number(v.duration) || Number(videoDuration) || 0;
    let target = Math.max(0, offset + Number(sourceTime || 0));
    if (duration > 0) target = Math.min(target, Math.max(0, duration - .04));
    if (v.readyState >= 2 && Math.abs((Number(v.currentTime)||0) - target) < .055) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let settled = false;
      const clean = () => { clearTimeout(timer); v.removeEventListener('seeked', onSeeked); v.removeEventListener('error', onError); };
      const finish = (fn, value) => { if (settled) return; settled=true; clean(); fn(value); };
      const onSeeked = () => finish(resolve);
      const onError = () => finish(reject, new Error('Nie udało się przejść do wybranego fragmentu filmu.'));
      const timer = setTimeout(() => finish(resolve), 1800);
      v.addEventListener('seeked', onSeeked, {once:true}); v.addEventListener('error', onError, {once:true});
      try { v.currentTime = target; } catch (e) { finish(reject,e); }
    });
  }

  function rateForClip(clip, t) {
    const next = Math.min(Number(clip.timeline_end) - .001, t + .12);
    const dt = Math.max(.02, next - t);
    const a = getSourceTimeSafe(clip, t), b = getSourceTimeSafe(clip, next);
    return (b-a)/dt;
  }

  async function configureVideo(v, clip, t, shouldPlay, forceSeek=false) {
    if (!v || !clip) return;
    const id = String(clip.id);
    const newClip = v.dataset.clipId !== id;
    if (newClip) {
      v.pause(); v.dataset.clipId = id;
      if (videoUrl && v.src !== videoUrl) { v.src = videoUrl; v.load(); }
      await waitForMediaReady(v).catch(() => {});
    }
    const sourceTime = getSourceTimeSafe(clip,t);
    const reverse = Number(clip.source_end) < Number(clip.source_start);
    const freeze = Math.abs(Number(clip.source_end) - Number(clip.source_start)) < 1e-7;
    const rate = rateForClip(clip,t);
    if (newClip || forceSeek || reverse || freeze) {
      v.pause();
      if (newClip || forceSeek || Math.abs((Number(v.currentTime)||0) - ((Number(videoFirstTimestamp)||0)+sourceTime)) > .08) await seekVideo(v,sourceTime,liveSeekToken);
    }
    if (!reverse && !freeze) {
      const safeRate = Math.max(.1, Math.min(4, Number.isFinite(rate) ? Math.abs(rate) : 1));
      try { v.playbackRate = safeRate; } catch (_) { v.playbackRate = 1; }
    } else v.pause();
    if (shouldPlay && !reverse && !freeze) {
      try { await v.play(); } catch (_) { /* A later frame tick retries after the media element is ready. */ }
    } else v.pause();
    v.style.visibility = 'visible';
  }

  function getVideoForClip(clip, reserved=new Set()) {
    const id = String(clip.id);
    for (const v of [videoA, videoB]) if (v && v.dataset.clipId === id && !reserved.has(v)) return v;
    for (const v of [videoA, videoB]) if (v && !reserved.has(v)) return v;
    return videoA;
  }

  function applyGapOrEnding(t) {
    const gap = (plan?.gaps || []).find(g => t >= Number(g.start)-1e-5 && t < Number(g.start)+Number(g.duration)-1e-5);
    if (gap) {
      if (gap.fill === 'black') { videoA.pause(); if(videoB)videoB.pause(); videoA.style.opacity='0'; if(videoB)videoB.style.opacity='0'; setOverlay(0,0,true); return true; }
      if (gap.fill === 'freeze') {
        const clip = (plan.clips||[]).find(c => String(c.id)===String(gap.source_clip_id));
        if (clip) {
          const v = getVideoForClip(clip); configureVideo(v,clip,t,false,true);
          v.style.opacity='1'; if(v===videoA&&videoB)videoB.style.opacity='0'; if(v===videoB)videoA.style.opacity='0'; setOverlay(); return true;
        }
      }
      videoA.pause(); if(videoB)videoB.pause(); setOverlay(); return true;
    }
    const output = plan?.output || {};
    const ending = output.ending;
    if (ending && typeof ending === 'object') {
      const contentEnd = Math.max(0,...(plan.clips||[]).map(c=>Number(c.timeline_end)||0),...(plan.gaps||[]).map(g=>Number(g.start)+Number(g.duration)||0));
      if (t >= contentEnd) {
        const last = [...(plan.clips||[])].sort((a,b)=>Number(b.timeline_end)-Number(a.timeline_end))[0];
        if (ending.type === 'intentional_black') { videoA.pause(); if(videoB)videoB.pause(); videoA.style.opacity='0'; if(videoB)videoB.style.opacity='0'; setOverlay(0,0,true); return true; }
        if (last && (ending.type === 'hold_last_frame' || ending.type === 'fade_out')) {
          const v = getVideoForClip(last); const holdT = Math.max(Number(last.timeline_start),Number(last.timeline_end)-.001);
          configureVideo(v,last,holdT,false,true);
          v.style.opacity='1'; if(v===videoA&&videoB)videoB.style.opacity='0'; if(v===videoB)videoA.style.opacity='0';
          const duration = Math.max(.001,Number(ending.duration)||.001);
          const alpha = ending.type === 'fade_out' ? Math.max(0,Math.min(1,(t-contentEnd)/duration)) : 0;
          setOverlay(0,0,false,alpha); return true;
        }
      }
    }
    return false;
  }

  function toggleMosaicCanvas(show) {
    if (show) {
      if (typeof setPreviewCanvas === 'function') setPreviewCanvas();
      canvas.classList.remove('edit-export-canvas');
      canvas.classList.add('edit-mosaic-preview-canvas');
      stage.dataset.previewMode='tile-mosaic';
    } else {
      canvas.classList.remove('edit-mosaic-preview-canvas');
      canvas.classList.add('edit-export-canvas');
      if(stage.dataset.previewMode==='tile-mosaic')stage.dataset.previewMode='native-video';
    }
  }

  async function drawMosaicCanvasFrame(t) {
    mosaicPendingTime=Number(t)||0;
    if(mosaicFrameBusy)return;
    mosaicFrameBusy=true;
    toggleMosaicCanvas(true);
    try {
      while(mosaicPendingTime!==null) {
        const requested=mosaicPendingTime;
        mosaicPendingTime=null;
        if(typeof window.composeFrameAt!=='function')throw new Error('Kompozytor kafelków nie został załadowany.');
        const frameStarted=performance.now();
        await window.composeFrameAt(requested);
        const frameEnded=performance.now();
        lastMosaicDrawAt=frameEnded;
        mosaicFrameSamples.push(frameEnded-frameStarted);
        if(mosaicFrameSamples.length>20)mosaicFrameSamples.shift();
        mosaicFrameCount++;
        if(frameEnded-lastMosaicPerformancePaint>1000){
          lastMosaicPerformancePaint=frameEnded;
          const average=mosaicFrameSamples.reduce((sum,value)=>sum+value,0)/Math.max(1,mosaicFrameSamples.length);
          const fps=1000/Math.max(1,average);
          $('previewState').textContent='Mozaika · '+fps.toFixed(1)+' kl./s · '+average.toFixed(0)+' ms/kl. · '+canvas.width+'×'+canvas.height;
        }
      }
    } finally {
      mosaicFrameBusy=false;
      if(mosaicPendingTime!==null)void drawMosaicCanvasFrame(mosaicPendingTime);
    }
  }

  async function applyLiveFrame(t, shouldPlay=false, forceSeek=false) {
    if (!plan?.clips?.length || !videoUrl) return;
    const active = activeClipsAt(t);
    if (!active.length) { toggleMosaicCanvas(false); applyGapOrEnding(t); return; }
    setOverlay();
    if(active.length===1) {
      const clip=active[0];
      const mosaicEffect=window.ES_TILE_MOSAIC?.activeEffect(clip,t);
      if(mosaicEffect) {
        lastCompositionKey='mosaic:'+String(clip.id);
        for(const v of [videoA,videoB]){if(v){v.pause();v.style.opacity='0';}}
        activeVideos=[];
        await drawMosaicCanvasFrame(t);
        setOverlay(0,0,false,0);
        return;
      }
    }
    toggleMosaicCanvas(false);
    if (active.length === 1) {
      const clip = active[0];
      const reserved = new Set();
      const v = getVideoForClip(clip,reserved); reserved.add(v);
      const hidden = v === videoA ? videoB : videoA;
      if (hidden) { hidden.pause(); hidden.style.opacity='0'; }
      await configureVideo(v,clip,t,shouldPlay,forceSeek);
      const effects = cssEffects(v,clip,t);
      v.style.opacity='1'; v.style.zIndex='2';
      if (hidden) hidden.style.zIndex='1';
      setOverlay(effects.flash,effects.vignette,false,0);
      activeVideos = [v];
      return;
    }
    const a = active[0], b = active[1];
    const transition = transitionFor(a,b,t);
    const from = transition ? active.find(c=>String(c.id)===String(transition.from_clip)) || a : a;
    const to = transition ? active.find(c=>String(c.id)===String(transition.to_clip)) || b : b;
    const outVideo = getVideoForClip(from,new Set());
    const inVideo = getVideoForClip(to,new Set([outVideo]));
    await Promise.all([configureVideo(outVideo,from,t,shouldPlay,forceSeek),configureVideo(inVideo,to,t,shouldPlay,forceSeek)]);
    const duration = Math.max(.001,Number(transition?.duration)||0.2);
    const p = transition ? Math.max(0,Math.min(1,(t-Number(transition.start))/duration)) : .5;
    const outFx = cssEffects(outVideo,from,t,p,transition?.type||'crossfade');
    const inFx = cssEffects(inVideo,to,t,p,transition?.type||'crossfade');
    outVideo.style.opacity = String(1-p); inVideo.style.opacity = String(p);
    outVideo.style.zIndex='1'; inVideo.style.zIndex='2';
    setOverlay(Math.max(outFx.flash,inFx.flash),Math.max(outFx.vignette,inFx.vignette));
    activeVideos = [outVideo,inVideo];
  }

  function updatePlaybackFrame(t) {
    const now = performance.now();
    previewTime = clampTime(t);

    // Keep the expensive-to-read UI controls calmer, but never throttle motion/effect updates.
    if (now - lastUiPaint >= 66) {
      lastUiPaint = now;
      if ($('scrubber')) $('scrubber').value = previewTime;
      if (typeof updateTimeLabels === 'function') updateTimeLabels();
    }

    const active = activeClipsAt(previewTime);
    const mosaicClip=active.length===1?active[0]:null;
    const mosaicEffect=mosaicClip?window.ES_TILE_MOSAIC?.activeEffect(mosaicClip,previewTime):null;
    if(mosaicEffect) {
      const mosaicKey='mosaic:'+String(mosaicClip.id);
      if(mosaicKey!==lastCompositionKey) {
        lastCompositionKey=mosaicKey;
        void applyLiveFrame(previewTime,true,false).catch(error=>setStatus('planMessage','Podgląd mozaiki: '+(error?.message||error),'warn'));
      } else if(now-lastMosaicDrawAt>=50) {
        void drawMosaicCanvasFrame(previewTime).catch(error=>setStatus('planMessage','Podgląd mozaiki: '+(error?.message||error),'warn'));
      }
      return;
    }
    if(String(lastCompositionKey).startsWith('mosaic:')) {
      toggleMosaicCanvas(false);
      lastCompositionKey='';
    }
    const key = active.map(c => String(c.id)).join('|') || 'gap';
    const changed = key !== lastCompositionKey;
    if (changed) {
      lastCompositionKey = key;
      // Source changes may require an asynchronous seek; do not block the frame clock.
      void applyLiveFrame(previewTime, true, false).catch(error => {
        setStatus('planMessage', 'Podgląd: ' + (error?.message || error), 'warn');
      });
    } else {
      for (const clip of active) {
        const v = [videoA, videoB].find(el => el && el.dataset.clipId === String(clip.id));
        if (!v) {
          // Retry media preparation sparingly instead of starting overlapping async seeks every frame.
          if (now - lastMissingVideoRetry > 140) {
            lastMissingVideoRetry = now;
            void applyLiveFrame(previewTime, true, true).catch(error => {
              setStatus('planMessage', 'Podgląd: ' + (error?.message || error), 'warn');
            });
          }
          break;
        }
        const reverse = Number(clip.source_end) < Number(clip.source_start);
        const freeze = Math.abs(Number(clip.source_end) - Number(clip.source_start)) < 1e-7;
        if (reverse) {
          if (now - reverseSeekAt > 110 && !v.seeking) {
            reverseSeekAt = now;
            v.pause();
            void seekVideo(v, getSourceTimeSafe(clip, previewTime), liveSeekToken).catch(() => {});
          }
        } else if (freeze) {
          if (!v.paused) v.pause();
        } else {
          const rate = Math.abs(rateForClip(clip, previewTime));
          const safeRate = Math.max(.1, Math.min(4, Number.isFinite(rate) ? rate : 1));
          const expected = (Number(videoFirstTimestamp) || 0) + getSourceTimeSafe(clip, previewTime);
          const drift = (Number(v.currentTime) || 0) - expected;
          // Keep the music element as the master clock, but don't rewrite playbackRate on
          // every animation frame. Frequent rate changes can disturb mobile video decoding.
          if (now - (v._lastRateAdjustAt || 0) >= 100) {
            v._lastRateAdjustAt = now;
            const adjust = Math.max(.985, Math.min(1.015, 1 - drift * .03));
            const targetRate = Math.max(.1, Math.min(4, safeRate * adjust));
            if (Math.abs((Number(v.playbackRate) || 1) - targetRate) > .008) {
              try { v.playbackRate = targetRate; } catch (_) {}
            }
          }
          if (Math.abs(drift) > .55 && !v.seeking && now - (v._lastSync || 0) > 500) {
            v._lastSync = now;
            void seekVideo(v, getSourceTimeSafe(clip, previewTime), liveSeekToken).catch(() => {});
          }
          if (previewPlaying && v.paused && v.readyState >= 2) v.play().catch(() => {});
        }
      }

      if (active.length === 2 && activeVideos.length === 2) {
        const transition = transitionFor(active[0], active[1], previewTime);
        const duration = Math.max(.001, Number(transition?.duration) || .2);
        const p = transition ? Math.max(0, Math.min(1, (previewTime - Number(transition.start)) / duration)) : .5;
        const from = transition ? active.find(c => String(c.id) === String(transition.from_clip)) || active[0] : active[0];
        const to = transition ? active.find(c => String(c.id) === String(transition.to_clip)) || active[1] : active[1];
        const outVideo = activeVideos.find(v => v.dataset.clipId === String(from.id)) || activeVideos[0];
        const inVideo = activeVideos.find(v => v.dataset.clipId === String(to.id)) || activeVideos[1];
        const outFx = cssEffects(outVideo, from, previewTime, p, transition?.type || 'crossfade');
        const inFx = cssEffects(inVideo, to, previewTime, p, transition?.type || 'crossfade');
        outVideo.style.opacity = String(1 - p);
        inVideo.style.opacity = String(p);
        setOverlay(Math.max(outFx.flash, inFx.flash), Math.max(outFx.vignette, inFx.vignette));
      } else {
        const main = activeVideos[0];
        if (main) {
          const clip = active.find(c => String(c.id) === String(main.dataset.clipId));
          if (clip) {
            const fx = cssEffects(main, clip, previewTime);
            setOverlay(fx.flash, fx.vignette);
          }
        }
      }
    }
  }

  function stopNativePreview() {
    previewPlaying = false;
    toggleMosaicCanvas(false);
    mosaicPendingTime=null;
    lastCompositionKey='';
    cancelAnimationFrame(liveRaf); liveRaf=0;
    if (previewRaf) cancelAnimationFrame(previewRaf);
    previewRaf = 0;
    clearTimeout(liveSeekTimer); liveSeekTimer=0;
    if (music && !music.paused) music.pause();
    for (const v of [videoA,videoB]) if (v && !v.paused) v.pause();
    if (typeof previewAudioSource !== 'undefined' && previewAudioSource) { try { previewAudioSource.stop(); } catch (_) {} try { previewAudioSource.disconnect(); } catch (_) {} previewAudioSource=null; }
    if (typeof previewAudioGain !== 'undefined' && previewAudioGain) { try { previewAudioGain.disconnect(); } catch (_) {} previewAudioGain=null; }
    if (typeof previewAudioContext !== 'undefined' && previewAudioContext) { const ac=previewAudioContext; previewAudioContext=null; ac.close().catch(()=>{}); }
    $('playBtn').textContent='▶ Odtwórz';
  }

  async function startNativePreview() {
    if (!plan?.clips?.length || !videoUrl || !audioFile) {
      setStatus('planMessage','Najpierw wybierz film, muzykę i wczytaj poprawny plan.','warn'); return;
    }
    stopNativePreview();
    try {
      currentOrigin = getOrigin();
      currentAudioGainEvaluator = null;
      try { if (canonicalPlan && ES_V5?.createAudioGainEvaluator) currentAudioGainEvaluator = ES_V5.createAudioGainEvaluator(canonicalPlan); } catch (_) {}
      previewTime = clampTime(previewTime);
      const initialT = previewTime;
      await applyLiveFrame(initialT,false,true);
      const audioTarget = Math.max(0,Math.min(Math.max(0,(Number(music.duration)||audioDuration)-.04),currentOrigin+initialT));
      if (Math.abs((Number(music.currentTime)||0)-audioTarget)>.03) {
        await new Promise(resolve=>{
          let done=false; const finish=()=>{if(done)return;done=true;clearTimeout(timer);music.removeEventListener('seeked',finish);resolve();};
          const timer=setTimeout(finish,700); music.addEventListener('seeked',finish,{once:true});
          try { music.currentTime=audioTarget; } catch (_) { finish(); }
        });
      }
      music.volume = mapAudioGain(initialT);
      await music.play();
      previewPlaying=true;
      for (const v of activeVideos) if (v && v.readyState>=2 && v.paused) v.play().catch(()=>{});
      $('playBtn').textContent='Ⅱ Pauza';
      const tick = async () => {
        if (!previewPlaying) return;
        if (music.paused) { stopNativePreview(); return; }
        let t = (Number(music.currentTime)||0) - currentOrigin;
        if (!Number.isFinite(t) || t < 0) t = previewTime;
        if (t >= getDuration()-1e-3) {
          previewTime=clampTime(getDuration());
          void applyLiveFrame(previewTime,false,false).catch(()=>{});
          stopNativePreview(); updateTimeLabels(); return;
        }
        const gain=mapAudioGain(t);
        if (Math.abs(gain-lastAudioGain)>.008) { music.volume=gain; lastAudioGain=gain; }
        updatePlaybackFrame(t);
        liveRaf=requestAnimationFrame(tick);
      };
      liveRaf=requestAnimationFrame(tick);
      $('previewState').textContent='Podgląd na żywo · dekoder przeglądarki';
    } catch (error) {
      stopNativePreview();
      setStatus('planMessage','Nie udało się uruchomić podglądu: '+(error?.message||error),'bad');
    }
  }

  function seekNativePreview(t, immediate=false) {
    stopNativePreview();
    previewTime=clampTime(t);
    if ($('scrubber')) $('scrubber').value=previewTime;
    if (typeof updateTimeLabels==='function') updateTimeLabels();
    currentOrigin=getOrigin();
    if (music && Number.isFinite(Number(music.duration))) {
      try { music.currentTime=Math.max(0,Math.min(music.duration-.02,currentOrigin+previewTime)); } catch (_) {}
    }
    clearTimeout(liveSeekTimer);
    const token=++liveSeekToken;
    const doSeek=async()=>{
      if(token!==liveSeekToken) return;
      try { await applyLiveFrame(previewTime,false,true); } catch(e) { setStatus('planMessage','Podgląd: '+e.message,'warn'); }
      if(token===liveSeekToken) $('stageHint').style.display='none';
    };
    if(immediate) doSeek(); else liveSeekTimer=setTimeout(doSeek,65);
  }

  function liveDrawAt(t) { return new Promise(resolve=>{ seekNativePreview(t,true); requestAnimationFrame(()=>resolve()); }); }

  window.stopPreview = stopNativePreview;
  window.startPreview = startNativePreview;
  window.seekPreview = seekNativePreview;
  window.drawAt = liveDrawAt;
  const playButton = $('playBtn');
  if (playButton) {
    playButton.addEventListener('click', () => {
      // Existing first handler calls the global start/stop functions. This listener only guards rapid taps.
      if (playButton.dataset.nativeGuard === 'busy') return;
      playButton.dataset.nativeGuard = 'busy';
      setTimeout(()=>{playButton.dataset.nativeGuard='';},250);
    }, {capture:true});
  }
  // The existing input handler calls seekPreview; it is debounced by seekNativePreview.
  document.addEventListener('visibilitychange',()=>{ if(document.hidden && previewPlaying) stopNativePreview(); });
  window.addEventListener('beforeunload',()=>{ destroyed=true; stopNativePreview(); });
  installElements();
  $('previewState').textContent='Podgląd natywny · gotowy';
})();
