(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const MEDIABUNNY_URL = 'https://esm.sh/mediabunny@1.66.7';
  const MAX_TEST_SECONDS = 15;
  const MAX_OUTPUT_MB = 135;
  const VIDEO_BITRATE_4K = 65000000;
  const VIDEO_BITRATE_1080 = 18000000;
  const AUDIO_BITRATE = 192000;

  let libraryPromise = null;
  let selectedFile = null;
  let inspection = null;
  let activeConversion = null;
  let busy = false;
  let renderInProgress = false;
  let cancelRequested = false;
  let outputUrl = null;

  function setStatus(message, kind) {
    const node = $('vcStatus');
    if (!node) return;
    node.className = 'message vc-status' + (kind ? ' ' + kind : '');
    node.textContent = message;
  }

  function setProgress(value, message) {
    const fill = $('vcProgressFill');
    const label = $('vcProgressLabel');
    if (fill) fill.style.width = (Math.max(0, Math.min(1, value)) * 100).toFixed(1) + '%';
    if (label && message) label.textContent = message;
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function safeFileBase(name) {
    return String(name || 'video')
      .replace(/\.[^.]+$/, '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'video';
  }

  function getSettings() {
    return {
      longEdge: $('vcResolution')?.value === '1080' ? 1920 : 3840,
      fps: Number($('vcFps')?.value) || 120,
      maxSeconds: Math.min(MAX_TEST_SECONDS, Math.max(5, Number($('vcDuration')?.value) || 10))
    };
  }

  function outputDimensions(width, height, longEdge) {
    if (!(width > 0 && height > 0)) throw new Error('Nie udało się odczytać wymiarów źródłowego filmu.');
    const ratio = longEdge / Math.max(width, height);
    return {
      width: Math.max(2, Math.round(width * ratio / 2) * 2),
      height: Math.max(2, Math.round(height * ratio / 2) * 2)
    };
  }

  function loadLibrary() {
    if (!libraryPromise) {
      libraryPromise = import(MEDIABUNNY_URL).then(lib => {
        if (!lib.Input || !lib.BlobSource || !lib.Conversion?.init || !lib.Output || !lib.BufferTarget || !lib.Mp4OutputFormat || !lib.Quality) {
          throw new Error('Załadowany silnik Mediabunny nie udostępnia wymaganych funkcji konwersji.');
        }
        return lib;
      }).catch(error => {
        libraryPromise = null;
        throw new Error('Nie udało się załadować silnika wideo. Sprawdź połączenie z internetem i otwórz stronę w aktualnym Chrome. Szczegóły: ' + (error.message || error));
      });
    }
    return libraryPromise;
  }

  function setBusy(value) {
    busy = value;
    if ($('vcPickBtn')) $('vcPickBtn').disabled = value;
    if ($('vcFileInput')) $('vcFileInput').disabled = value;
    if ($('vcCheckBtn')) $('vcCheckBtn').disabled = value || !selectedFile;
    if ($('vcRenderBtn')) $('vcRenderBtn').disabled = value || !inspection;
    if ($('vcCancelBtn')) $('vcCancelBtn').disabled = !value || !renderInProgress;
    if ($('vcResolution')) $('vcResolution').disabled = value;
    if ($('vcFps')) $('vcFps').disabled = value;
    if ($('vcDuration')) $('vcDuration').disabled = value;
  }

  function clearOutput() {
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = null;
    const box = $('vcDownloadBox');
    const link = $('vcDownloadLink');
    if (box) box.hidden = true;
    if (link) link.removeAttribute('href');
  }

  function resetInspection() {
    inspection = null;
    setBusy(busy);
    if ($('vcRenderBtn')) $('vcRenderBtn').disabled = true;
    if ($('vcSourceInfo')) $('vcSourceInfo').textContent = 'Sprawdź plik, aby odczytać jego parametry.';
    if ($('vcOutputInfo')) $('vcOutputInfo').textContent = 'Docelowo: 4K · 120 FPS · MP4 H.264';
  }

  async function inspectFile() {
    if (busy) return;
    if (!selectedFile) {
      setStatus('Najpierw wybierz film z urządzenia.', 'warn');
      return;
    }

    clearOutput();
    resetInspection();
    setBusy(true);
    setProgress(0, 'Sprawdzam źródło i enkoder…');
    setStatus('Odczytuję parametry pliku lokalnie w przeglądarce…', '');

    try {
      const lib = await loadLibrary();
      const input = new lib.Input({
        formats: lib.ALL_FORMATS,
        source: new lib.BlobSource(selectedFile)
      });
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) throw new Error('W tym pliku nie znaleziono ścieżki wideo.');

      const canDecodeVideo = await videoTrack.canDecode();
      if (!canDecodeVideo) throw new Error('Chrome nie potrafi zdekodować tego formatu wideo. Spróbuj pliku MP4 H.264.');

      const dimensions = await Promise.all([
        videoTrack.getDisplayWidth(),
        videoTrack.getDisplayHeight(),
        videoTrack.getFirstTimestamp(),
        videoTrack.computeDuration()
      ]);
      const sourceWidth = Number(dimensions[0]);
      const sourceHeight = Number(dimensions[1]);
      const sourceStart = Number(dimensions[2]) || 0;
      const sourceEnd = Number(dimensions[3]);
      const sourceDuration = sourceEnd - sourceStart;

      if (!(sourceDuration > 0 && Number.isFinite(sourceDuration))) throw new Error('Nie udało się odczytać czasu trwania filmu.');

      let sourceFps = null;
      try {
        const metrics = await videoTrack.computeFrameRateMetrics();
        sourceFps = Number(metrics?.bestGuessFrameRate) || null;
      } catch (_) {}

      const settings = getSettings();
      const target = outputDimensions(sourceWidth, sourceHeight, settings.longEdge);
      const renderDuration = Math.min(sourceDuration, settings.maxSeconds, MAX_TEST_SECONDS);
      const frameCount = Math.ceil(renderDuration * settings.fps);
      if (frameCount > MAX_TEST_SECONDS * 120) throw new Error('Test przekracza bezpieczny limit liczby klatek.');

      const videoBitrate = settings.longEdge === 3840 ? VIDEO_BITRATE_4K : VIDEO_BITRATE_1080;
      const estimatedMB = renderDuration * (videoBitrate + AUDIO_BITRATE) / 8 / 1000000;
      if (estimatedMB > MAX_OUTPUT_MB) {
        throw new Error('Szacowany plik wyjściowy (' + estimatedMB.toFixed(1) + ' MB) przekracza limit bezpieczeństwa ' + MAX_OUTPUT_MB + ' MB.');
      }

      if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
        throw new Error('Ta przeglądarka nie udostępnia WebCodecs VideoEncoder. Aktualny Chrome jest wymagany do tego testu.');
      }

      const codecConfig = {
        codec: 'avc1.64003E',
        width: target.width,
        height: target.height,
        bitrate: videoBitrate,
        framerate: settings.fps,
        hardwareAcceleration: 'prefer-hardware',
        latencyMode: 'quality'
      };
      const videoSupport = await VideoEncoder.isConfigSupported(codecConfig);
      if (!videoSupport.supported) {
        throw new Error('Urządzenie/przeglądarka nie potwierdziły enkodowania H.264 High Level 6.2 dla ' +
          target.width + '×' + target.height + ' przy ' + settings.fps +
          ' FPS. Nie uruchamiam ciężkiego renderu, który mógłby zawiesić telefon.');
      }

      const audioTrack = await input.getPrimaryAudioTrack();
      let audioEnabled = false;
      if (audioTrack) {
        const canDecodeAudio = await audioTrack.canDecode();
        if (!canDecodeAudio) throw new Error('Film ma ścieżkę audio, ale Chrome nie potrafi jej zdekodować.');
        if (typeof AudioEncoder === 'undefined' || typeof AudioEncoder.isConfigSupported !== 'function') {
          throw new Error('Przeglądarka nie udostępnia enkodera audio AAC wymaganego przez MP4.');
        }
        const audioSupport = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          sampleRate: 48000,
          numberOfChannels: 2,
          bitrate: AUDIO_BITRATE
        });
        if (!audioSupport.supported) throw new Error('Enkoder AAC nie jest dostępny. Nie tworzę pliku MP4 bez dźwięku.');
        audioEnabled = true;
      }

      inspection = {
        lib, input, videoTrack, audioTrack, audioEnabled,
        sourceWidth, sourceHeight, sourceDuration, sourceFps, sourceStart,
        targetWidth: target.width, targetHeight: target.height,
        fps: settings.fps, bitrate: videoBitrate,
        renderDuration, frameCount, estimatedMB
      };

      const fpsText = sourceFps ? ' · ok. ' + sourceFps.toFixed(1) + ' FPS źródła' : '';
      $('vcSourceInfo').textContent = sourceWidth + '×' + sourceHeight + fpsText +
        ' · ' + sourceDuration.toFixed(2) + ' s · ' + formatSize(selectedFile.size);
      $('vcOutputInfo').textContent = target.width + '×' + target.height + ' · ' +
        settings.fps + ' FPS · fragment ' + renderDuration.toFixed(1) +
        ' s · MP4 H.264' + (audioEnabled ? ' + AAC' : ' · bez audio');
      setProgress(1, 'Kontrola enkodera zakończona.');
      setStatus('Urządzenie zgłosiło obsługę wybranego profilu. Render obejmie pierwsze ' +
        renderDuration.toFixed(1) + ' s. To nadal test możliwości; rzeczywisty render może się nie powieść przy braku pamięci lub limitach sprzętowych.', 'good');
      $('vcRenderBtn').disabled = false;
    } catch (error) {
      inspection = null;
      setProgress(0, 'Brak gotowości do renderu.');
      setStatus(error.message || 'Nie udało się sprawdzić pliku.', 'bad');
    } finally {
      setBusy(false);
    }
  }

  async function renderFile() {
    if (busy) return;
    if (!inspection) {
      setStatus('Najpierw kliknij „Sprawdź obsługę 4K / 120 FPS”.', 'warn');
      return;
    }

    clearOutput();
    renderInProgress = true;
    setBusy(true);
    cancelRequested = false;
    setProgress(0, 'Przygotowuję MP4…');
    setStatus('Rozpoczynam konwersję lokalną. Nie zamykaj karty i nie przełączaj aplikacji.', 'warn');

    let conversion = null;
    let output = null;
    try {
      const data = inspection;
      const lib = data.lib;
      const target = new lib.BufferTarget();
      output = new lib.Output({
        format: new lib.Mp4OutputFormat({ fastStart: false }),
        target
      });

      conversion = await lib.Conversion.init({
        input: data.input,
        output,
        trim: { start: data.sourceStart, end: data.sourceStart + data.renderDuration },
        video: {
          codec: 'avc',
          quality: new lib.Quality({ bitrate: data.bitrate }),
          width: data.targetWidth,
          height: data.targetHeight,
          fit: 'contain',
          frameRate: data.fps,
          forceTranscode: true,
          hardwareAcceleration: 'prefer-hardware'
        },
        audio: data.audioEnabled ? {
          codec: 'aac',
          quality: new lib.Quality({ bitrate: AUDIO_BITRATE }),
          forceTranscode: true
        } : { discard: true }
      });

      if (!conversion.isValid) {
        const discarded = Array.isArray(conversion.discardedTracks)
          ? conversion.discardedTracks.map(item => item.reason || item.track?.type || 'nieobsługiwana ścieżka').join(', ')
          : 'nieobsługiwana ścieżka';
        throw new Error('Konfiguracja konwersji została odrzucona przez silnik: ' + discarded);
      }

      activeConversion = conversion;
      if (cancelRequested) {
        await conversion.cancel();
        throw new Error('Renderowanie anulowane.');
      }
      conversion.onProgress = progress => {
        if (cancelRequested) return;
        const pct = Math.max(0, Math.min(1, Number(progress) || 0));
        setProgress(pct, 'Render 4K / ' + data.fps + ' FPS: ' + (pct * 100).toFixed(0) + '%');
      };

      await conversion.execute();
      if (cancelRequested) throw new Error('Renderowanie anulowane.');
      const buffer = target.buffer;
      if (!buffer || !buffer.byteLength) throw new Error('Enkoder nie zwrócił danych MP4.');

      const blob = new Blob([buffer], { type: 'video/mp4' });
      if (!blob.size) throw new Error('Wynikowy plik jest pusty.');
      outputUrl = URL.createObjectURL(blob);
      const link = $('vcDownloadLink');
      link.href = outputUrl;
      link.download = safeFileBase(selectedFile.name) + '-4K-' + data.fps + 'FPS.mp4';
      $('vcDownloadInfo').textContent = formatSize(blob.size) + ' · MP4 H.264' +
        (data.audioEnabled ? ' + AAC' : ' · bez audio') + ' · ' +
        data.targetWidth + '×' + data.targetHeight + ' · ' +
        data.fps + ' FPS · ' + data.renderDuration.toFixed(1) + ' s';
      $('vcDownloadBox').hidden = false;
      setProgress(1, 'Gotowe. Plik MP4 jest przygotowany do pobrania.');
      setStatus('Render zakończony. Pobierz plik i sprawdź go w galerii lub odtwarzaczu. To jest rzeczywisty eksport MP4, a nie sam podgląd.', 'good');
    } catch (error) {
      if (cancelRequested) {
        setStatus('Renderowanie zostało przerwane. Możesz wybrać plik ponownie i spróbować krótszego fragmentu.', 'warn');
        setProgress(0, 'Render anulowany.');
      } else {
        setStatus('Nie udało się wyrenderować filmu: ' + (error.message || error), 'bad');
        setProgress(0, 'Render nie został ukończony.');
      }
      if (outputUrl) {
        URL.revokeObjectURL(outputUrl);
        outputUrl = null;
      }
    } finally {
      activeConversion = null;
      renderInProgress = false;
      busy = false;
      setBusy(false);
    }
  }

  async function cancelRender() {
    if (!busy || !renderInProgress) return;
    cancelRequested = true;
    $('vcCancelBtn').disabled = true;
    setStatus('Wysyłam polecenie przerwania renderu…', 'warn');
    if (!activeConversion) return;
    try {
      await activeConversion.cancel();
    } catch (_) {}
  }

  function chooseFile(file) {
    if (busy) return;
    selectedFile = file || null;
    resetInspection();
    clearOutput();
    if (!selectedFile) {
      $('vcFileName').textContent = 'Nie wybrano filmu';
      setStatus('Wybierz film, aby rozpocząć test.', '');
      return;
    }
    $('vcFileName').textContent = selectedFile.name + ' · ' + formatSize(selectedFile.size);
    setStatus('Film wybrany. Kliknij „Sprawdź obsługę 4K / 120 FPS”. Plik pozostaje na Twoim urządzeniu.', 'good');
    $('vcCheckBtn').disabled = false;
  }

  function init() {
    if (!$('videoConverterCard')) return;
    $('vcPickBtn').addEventListener('click', () => $('vcFileInput').click());
    $('vcFileInput').addEventListener('change', event => chooseFile(event.target.files?.[0] || null));
    $('vcCheckBtn').addEventListener('click', inspectFile);
    $('vcRenderBtn').addEventListener('click', renderFile);
    $('vcCancelBtn').addEventListener('click', cancelRender);

    ['vcResolution', 'vcFps', 'vcDuration'].forEach(id => {
      $(id).addEventListener('change', () => {
        if (!selectedFile || busy) return;
        resetInspection();
        clearOutput();
        setStatus('Ustawienia zmieniono. Ponownie sprawdź obsługę urządzenia.', 'warn');
        $('vcCheckBtn').disabled = false;
      });
    });

    window.addEventListener('beforeunload', () => {
      if (outputUrl) URL.revokeObjectURL(outputUrl);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }

  window.EDIT_STUDIO_VIDEO_CONVERTER = {
    maxTestSeconds: MAX_TEST_SECONDS,
    outputDimensions,
    getBusy: () => busy
  };
})();