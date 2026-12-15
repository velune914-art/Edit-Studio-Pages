(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const MAX_PROMPT_CHARS = 240000;
  const MAX_BLUEPRINT_CHARS = 240000;
  const MAX_EVENTS = 6000;
  const SECTION_TYPES = new Set(['intro', 'verse', 'pre_chorus', 'build', 'pre_drop', 'drop', 'chorus', 'breakdown', 'bridge', 'instrumental', 'outro', 'other']);
  const EVENT_TYPES = new Set(['beat', 'downbeat', 'backbeat', 'offbeat', 'kick', 'snare', 'clap', 'hihat', 'closed_hihat', 'open_hihat', 'tom', 'cymbal_crash', 'bass', 'bass_hit', 'bass_drop', 'synth_stab', 'impact', 'fill', 'riser', 'sweep', 'reverse', 'chord_change', 'harmony_shift', 'key_change', 'resolution', 'melodic_peak', 'motif_return', 'vocal', 'vocal_entry', 'vocal_phrase', 'vocal_chop', 'drop', 'break', 'silence', 'other']);

  let musicBlueprint = null;
  let baseVideoPrompt = '';
  let basePromptSignature = '';
  let stage2Prepared = false;
  let preparingStage2 = false;

  function setStatus(id, message, kind) {
    const node = $(id);
    if (!node) return;
    node.textContent = message;
    node.className = 'message' + (kind ? ' ' + kind : '');
  }

  function extractJson(text) {
    let source = String(text || '').trim();
    if (!source) throw new Error('Pole JSON jest puste.');
    const fence = String.fromCharCode(96).repeat(3);
    const fencePattern = new RegExp(fence + '(?:json)?\\s*([\\s\\S]*?)' + fence, 'i');
    const fenced = source.match(fencePattern);
    if (fenced) source = fenced[1].trim();
    try { return JSON.parse(source); } catch (_) {}

    const start = source.indexOf('{');
    if (start < 0) throw new Error('Nie znaleziono obiektu JSON.');
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < source.length; i++) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return JSON.parse(source.slice(start, i + 1));
      }
    }
    throw new Error('Obiekt JSON jest niekompletny lub ma niezamknięte nawiasy.');
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function finite(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function checkTimeArray(list, field, duration, errors, options = {}) {
    if (!Array.isArray(list)) {
      errors.push(field + ' musi być tablicą.');
      return;
    }
    if (list.length > (options.max || MAX_EVENTS)) errors.push(field + ' przekracza limit elementów.');
    let previous = -Infinity;
    list.forEach((item, index) => {
      const path = field + '[' + index + ']';
      if (!isObject(item)) {
        errors.push(path + ' musi być obiektem.');
        return;
      }
      const time = Number(item[options.timeKey || 'time_sec']);
      if (!Number.isFinite(time) || time < 0 || time > duration + 0.001) {
        errors.push(path + '.time_sec musi mieścić się w przedziale 0–' + duration.toFixed(3) + ' s.');
        return;
      }
      if (time < previous - 0.000001) errors.push(field + ' musi być uporządkowane rosnąco według czasu.');
      previous = time;
      if (item.confidence !== undefined && (!finite(item.confidence) || item.confidence < 0 || item.confidence > 1)) {
        errors.push(path + '.confidence musi być liczbą 0..1.');
      }
      if (options.requireType && (typeof item.type !== 'string' || !item.type.trim())) {
        errors.push(path + '.type musi zawierać typ zdarzenia.');
      }
    });
  }

  function validateMusicBlueprint(value, rawText, audioDuration) {
    const errors = [];
    const warnings = [];
    if (String(rawText || '').length > MAX_BLUEPRINT_CHARS) errors.push('Music blueprint przekracza limit 240 KB tekstu.');
    if (!isObject(value)) return { valid: false, errors: ['Korzeń music_blueprint musi być obiektem JSON.'], warnings };
    if (value.schema !== 'edit-studio-music-blueprint') errors.push('schema musi mieć wartość edit-studio-music-blueprint.');
    if (value.version !== 1) errors.push('version musi mieć wartość 1.');
    if (!isObject(value.track)) errors.push('Brakuje obiektu track.');
    const duration = Number(value.track?.duration_sec);
    if (!Number.isFinite(duration) || duration <= 0 || duration > 3600) errors.push('track.duration_sec musi być liczbą z zakresu 0..3600 s.');
    if (Number.isFinite(duration) && Number(audioDuration) > 0) {
      const delta = Math.abs(duration - Number(audioDuration));
      if (delta > Math.max(1, Number(audioDuration) * 0.02)) warnings.push('Długość blueprintu różni się od czasu pliku audio o ' + delta.toFixed(2) + ' s. Sprawdź, czy AI analizowało właściwy plik.');
    }
    if (value.analysis_status !== undefined && !['complete', 'partial'].includes(value.analysis_status)) errors.push('analysis_status musi być complete albo partial.');
    if (value.analysis_notes !== undefined &&
        (!Array.isArray(value.analysis_notes) || value.analysis_notes.length > 100 ||
          value.analysis_notes.some(note => typeof note !== 'string' || note.length > 500))) {
      errors.push('analysis_notes musi być tablicą maksymalnie 100 krótkich tekstowych notatek.');
    }
    if (value.track?.bpm !== undefined && value.track.bpm !== null) {
      const bpm = isObject(value.track.bpm) ? value.track.bpm.value : value.track.bpm;
      if (bpm !== null && (!finite(bpm) || bpm <= 0 || bpm > 400)) errors.push('track.bpm.value musi być tempem 0..400 BPM albo null, gdy tempo jest niepewne.');
      if (isObject(value.track.bpm) && value.track.bpm.confidence !== undefined &&
          (!finite(value.track.bpm.confidence) || value.track.bpm.confidence < 0 || value.track.bpm.confidence > 1)) errors.push('track.bpm.confidence musi być liczbą 0..1.');
      if (isObject(value.track.bpm) && value.track.bpm.changes !== undefined) {
        const changes = value.track.bpm.changes;
        if (!Array.isArray(changes) || changes.length > 200 ||
            changes.some(item => !isObject(item) || !finite(item.time_sec) || item.time_sec < 0 ||
              item.time_sec > duration || !finite(item.bpm) || item.bpm <= 0 || item.bpm > 400)) {
          errors.push('track.bpm.changes zawiera nieprawidłowe punkty zmian tempa.');
        } else {
          let previousChange = -Infinity;
          changes.forEach((item, index) => {
            if (item.time_sec < previousChange) errors.push('track.bpm.changes musi być uporządkowane według time_sec.');
            previousChange = item.time_sec;
            if (item.confidence !== undefined && (!finite(item.confidence) || item.confidence < 0 || item.confidence > 1)) {
              errors.push('track.bpm.changes[' + index + '].confidence musi być liczbą 0..1.');
            }
          });
        }
      }
    }
    const effectiveDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    if (value.track?.time_signature !== undefined && value.track.time_signature !== null) {
      const meter = value.track.time_signature;
      if (!isObject(meter)) errors.push('track.time_signature musi być obiektem albo null.');
      else {
        const numerator = meter.numerator, denominator = meter.denominator;
        const bothUnknown = numerator === null && denominator === null;
        const validMeter = Number.isInteger(numerator) && numerator >= 1 && numerator <= 32 &&
          Number.isInteger(denominator) && denominator >= 1 && denominator <= 32;
        if (!bothUnknown && !validMeter) errors.push('track.time_signature wymaga prawidłowych wartości numerator/denominator albo dwóch wartości null.');
        if (meter.confidence !== undefined && (!finite(meter.confidence) || meter.confidence < 0 || meter.confidence > 1)) {
          errors.push('track.time_signature.confidence musi być liczbą 0..1.');
        }
      }
    }
    if (value.track?.key !== undefined && value.track.key !== null) {
      const key = value.track.key;
      if (!isObject(key) || typeof key.tonic !== 'string' || !key.tonic.trim() ||
          !['major', 'minor', 'other', 'unknown'].includes(key.mode)) {
        errors.push('track.key wymaga tonic i mode (major/minor/other/unknown), albo null przy niepewności.');
      } else if (key.confidence !== undefined && (!finite(key.confidence) || key.confidence < 0 || key.confidence > 1)) {
        errors.push('track.key.confidence musi być liczbą 0..1.');
      }
    }
    checkTimeArray(value.beat_grid, 'beat_grid', effectiveDuration, errors, { max: MAX_EVENTS });
    if (Array.isArray(value.beat_grid)) value.beat_grid.forEach((beat, index) => {
      if (!isObject(beat)) return;
      for (const field of ['bar', 'beat']) {
        const v = beat[field];
        if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 1 || v > 10000)) {
          errors.push('beat_grid[' + index + '].' + field + ' musi być dodatnią liczbą całkowitą albo null.');
        }
      }
      if (beat.is_downbeat !== undefined && typeof beat.is_downbeat !== 'boolean') {
        errors.push('beat_grid[' + index + '].is_downbeat musi być boolean.');
      }
      if (beat.strength_0_1 !== undefined && (!finite(beat.strength_0_1) || beat.strength_0_1 < 0 || beat.strength_0_1 > 1)) {
        errors.push('beat_grid[' + index + '].strength_0_1 musi być liczbą 0..1.');
      }
    });
    checkTimeArray(value.events, 'events', effectiveDuration, errors, { max: MAX_EVENTS, requireType: true });
    checkTimeArray(value.energy_curve, 'energy_curve', effectiveDuration, errors, { max: 3000 });
    if (Array.isArray(value.events)) value.events.forEach((item, index) => {
      if (!isObject(item)) return;
      if (typeof item.type === 'string' && !EVENT_TYPES.has(item.type)) warnings.push('events[' + index + '] ma dodatkowy typ „' + item.type + '”; zachowano go jako etykietę opisową.');
      if (item.strength_0_1 !== undefined && (!finite(item.strength_0_1) || item.strength_0_1 < 0 || item.strength_0_1 > 1)) errors.push('events[' + index + '].strength_0_1 musi być liczbą 0..1.');
    });
    if (!Array.isArray(value.sections)) errors.push('sections musi być tablicą.');
    else {
      if (value.sections.length > 200) errors.push('sections przekracza limit 200 sekcji.');
      let lastStart = -Infinity;
      value.sections.forEach((section, index) => {
        const path = 'sections[' + index + ']';
        if (!isObject(section)) { errors.push(path + ' musi być obiektem.'); return; }
        const start = Number(section.start_sec), end = Number(section.end_sec);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > effectiveDuration + 0.001) errors.push(path + ' wymaga poprawnych start_sec/end_sec w granicach track.duration_sec.');
        if (Number.isFinite(start) && start < lastStart) errors.push('sections musi być uporządkowane według start_sec.');
        if (Number.isFinite(start)) lastStart = start;
        if (typeof section.type !== 'string' || !SECTION_TYPES.has(section.type)) errors.push(path + '.type ma nieobsługiwaną wartość.');
        for (const field of ['energy_0_1', 'tension_0_1', 'rhythmic_density_0_1']) {
          if (section[field] !== undefined && (!finite(section[field]) || section[field] < 0 || section[field] > 1)) errors.push(path + '.' + field + ' musi być liczbą 0..1.');
        }
      });
    }
    if (value.anchors !== undefined) {
      checkTimeArray(value.anchors, 'anchors', effectiveDuration, errors, { max: 1000, requireType: true });
      if (Array.isArray(value.anchors)) value.anchors.forEach((anchor, index) => {
        if (!isObject(anchor)) return;
        if (anchor.strength_0_1 !== undefined && (!finite(anchor.strength_0_1) || anchor.strength_0_1 < 0 || anchor.strength_0_1 > 1)) {
          errors.push('anchors[' + index + '].strength_0_1 musi być liczbą 0..1.');
        }
        if (anchor.priority !== undefined && !['primary', 'secondary'].includes(anchor.priority)) {
          errors.push('anchors[' + index + '].priority musi być primary albo secondary.');
        }
        if (anchor.edit_intent !== undefined && typeof anchor.edit_intent !== 'string') {
          errors.push('anchors[' + index + '].edit_intent musi być tekstem.');
        }
      });
    }
    if (value.vocal_cues !== undefined) checkTimeArray(value.vocal_cues, 'vocal_cues', effectiveDuration, errors, { max: 2000, requireType: true });
    for (const [field, max] of [['rhythmic_phrases', 1000], ['melodic_motifs', 500]]) {
      if (value[field] !== undefined) {
        const list = value[field];
        if (!Array.isArray(list) || list.length > max) errors.push(field + ' musi być tablicą maksymalnie ' + max + ' segmentów.');
        else {
          let previousStart = -Infinity;
          list.forEach((item, index) => {
            const path = field + '[' + index + ']';
            const start = Number(item?.start_sec), end = Number(item?.end_sec);
            if (!isObject(item) || !Number.isFinite(start) || !Number.isFinite(end) ||
                start < 0 || end <= start || end > effectiveDuration + 0.001) {
              errors.push(path + ' wymaga poprawnych start_sec/end_sec w granicach track.duration_sec.');
            }
            if (Number.isFinite(start) && start < previousStart) errors.push(field + ' musi być uporządkowane według start_sec.');
            if (Number.isFinite(start)) previousStart = start;
            if (item?.confidence !== undefined && (!finite(item.confidence) || item.confidence < 0 || item.confidence > 1)) {
              errors.push(path + '.confidence musi być liczbą 0..1.');
            }
          });
        }
      }
    }
    if (value.harmonic_events !== undefined) {
      checkTimeArray(value.harmonic_events, 'harmonic_events', effectiveDuration, errors, { max: 2000, requireType: true });
    }
    if (value.instrument_layers !== undefined) {
      if (!Array.isArray(value.instrument_layers) || value.instrument_layers.length > 200) errors.push('instrument_layers musi być tablicą maksymalnie 200 warstw.');
      else value.instrument_layers.forEach((layer, index) => {
        const start = Number(layer?.start_sec), end = Number(layer?.end_sec);
        if (!isObject(layer) || typeof layer.instrument !== 'string' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > effectiveDuration + 0.001) {
          errors.push('instrument_layers[' + index + '] wymaga instrument, start_sec i end_sec w granicach utworu.');
        } else if (layer.confidence !== undefined && (!finite(layer.confidence) || layer.confidence < 0 || layer.confidence > 1)) {
          errors.push('instrument_layers[' + index + '].confidence musi być liczbą 0..1.');
        }
      });
    }
    if (!isObject(value.edit_guidance)) errors.push('Brakuje obiektu edit_guidance.');
    else {
      const density = value.edit_guidance.cut_density;
      if (density !== undefined && !['sparse', 'medium', 'dense', 'variable'].includes(density)) errors.push('edit_guidance.cut_density musi być sparse, medium, dense albo variable.');
      for (const field of ['must_hit_times_sec', 'secondary_hit_times_sec']) {
        if (value.edit_guidance[field] !== undefined) {
          const times = value.edit_guidance[field];
          if (!Array.isArray(times) || times.length > 2000 || times.some(time => !finite(time) || time < 0 || time > effectiveDuration)) errors.push('edit_guidance.' + field + ' musi zawierać absolutne timestampy 0..track.duration_sec.');
        }
      }
      if (value.edit_guidance.cut_intervals_sec !== undefined) {
        const intervals = value.edit_guidance.cut_intervals_sec;
        if (!Array.isArray(intervals) || intervals.length > 2000 || intervals.some(seconds => !finite(seconds) || seconds <= 0 || seconds > 60)) errors.push('edit_guidance.cut_intervals_sec musi zawierać dodatnie sugerowane odstępy cięć w sekundach, maksymalnie 60 s każdy.');
      }
      if (value.edit_guidance.avoid_cut_windows_sec !== undefined) {
        const windows = value.edit_guidance.avoid_cut_windows_sec;
        if (!Array.isArray(windows) || windows.length > 500 || windows.some(pair => !Array.isArray(pair) || pair.length !== 2 || !finite(pair[0]) || !finite(pair[1]) || pair[0] < 0 || pair[1] <= pair[0] || pair[1] > effectiveDuration)) errors.push('edit_guidance.avoid_cut_windows_sec zawiera nieprawidłowe zakresy.');
      }
      if (value.edit_guidance.sync_strategy !== undefined && !['hard_sync', 'phrase_sync', 'hybrid', 'counter_rhythm'].includes(value.edit_guidance.sync_strategy)) errors.push('edit_guidance.sync_strategy ma nieobsługiwaną wartość.');
      if (value.edit_guidance.notes !== undefined &&
          (!Array.isArray(value.edit_guidance.notes) || value.edit_guidance.notes.length > 100 ||
            value.edit_guidance.notes.some(note => typeof note !== 'string' || note.length > 500))) {
        errors.push('edit_guidance.notes musi być tablicą maksymalnie 100 krótkich tekstowych wskazówek.');
      }
    }
    if (Array.isArray(value.energy_curve)) value.energy_curve.forEach((item, index) => {
      if (isObject(item) && (!finite(item.value_0_1) || item.value_0_1 < 0 || item.value_0_1 > 1)) errors.push('energy_curve[' + index + '].value_0_1 musi być liczbą 0..1.');
    });
    if (Array.isArray(value.beat_grid) && !value.beat_grid.length) warnings.push('Beat grid jest pusty. Video Director musi używać fraz/akcentów i obrazu zamiast wymuszać stały BPM.');
    if (Array.isArray(value.events) && !value.events.length) warnings.push('Nie wykryto eventów perkusyjnych/akcentów. Nie wolno ich dopisywać bez potwierdzenia.');
    if (value.analysis_status === 'partial') warnings.push('AI oznaczyło analizę audio jako częściową. Video Director musi uwzględnić wskazane ograniczenia.');
    return { valid: errors.length === 0, errors, warnings, value };
  }

  function buildAudioPrompt(audioName, audioDuration) {
    const duration = Number(audioDuration);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Nie udało się odczytać długości wybranego pliku audio. Poczekaj na załadowanie metadanych i spróbuj ponownie.');
    return [
      'EDIT STUDIO — ETAP 1/2: PEŁNA ANALIZA MUZYKI',
      'ROLA: jesteś doświadczonym music supervisor, analitykiem muzyki, sound designerem i montażystą specjalizującym się w mocnych TikTok edits / movie edits / fan edits.',
      'CEL: przeanalizuj cały soundtrack z dołączonego pliku i zwróć kompletny, wiarygodny music_blueprint JSON dla drugiego etapu Video Director.',
      'Plik wskazany w EDIT STUDIO: ' + String(audioName || 'audio użytkownika') + '. Długość odczytana z metadanych przeglądarki: ' + duration.toFixed(3) + ' s.',
      'Użytkownik dołączy dokładnie ten plik do tej wiadomości. Jeśli plik jest MP4/MOV, analizuj wyłącznie jego ścieżkę audio; nie oceniaj obrazu, fabuły ani scen. Jeśli plik zawiera więcej niż jedną ścieżkę dźwiękową, wskaż, którą analizujesz.',
      '',
      'METODA ANALIZY — WYKONAJ CAŁOŚĆ, NIE STRESZCZAJ UTWORU:',
      '1. Przesłuchaj cały utwór od początku do końca. Nie opieraj analizy tylko na pierwszych sekundach ani na nazwie utworu.',
      '2. Najpierw ustal ogólną strukturę, nastrój i przebieg energii, a potem wykonaj drugi przebieg pod kątem rytmu, beatów, akcentów i dokładnych timestampów.',
      '3. Rozróżnij beat (regularny puls), downbeat (początek taktu), backbeat, offbeat, subdivisions oraz onset/transient (początek pojedynczego dźwięku). Nie zapisuj każdego onsetu jako beatu i nie zamieniaj każdego beatu w obowiązkowe cięcie.',
      '4. Ustal BPM i metrum tylko wtedy, gdy są słyszalne z odpowiednią pewnością. Sprawdź możliwość half-time/double-time (np. 70/140 BPM), ale nie wybieraj arbitralnie. Jeśli tempo zmienia się w czasie, zwróć punkty w bpm.changes. Jeśli puls jest niejednoznaczny lub swobodny, ustaw bpm.value:null i opisz to.',
      '5. Oznacz główne beaty, downbeaty i akcenty rytmiczne. Beat grid powinien zawierać główny puls w całym utworze, ale nie musi zawierać każdej szesnastki. Subdivisions wpisuj tylko tam, gdzie rzeczywiście pomagają w montażu.',
      '6. Zidentyfikuj słyszalne warstwy: kick, snare, clap, closed/open hi-hat, tomy, cymbal/crash, bass, synth stabs, instrumenty melodyczne, wokal, vocal chops, risery, sweeps, reverse, impacty i pauzy. Typ zdarzenia podaj wyłącznie wtedy, gdy jest słyszalny; w razie wątpliwości użyj other.',
      '7. Oznacz granice muzycznych sekcji: intro, verse, pre_chorus, build, pre_drop, drop, chorus, breakdown, bridge, instrumental, outro. Nie zakładaj, że wszystkie występują. Sekcję rozpoznawaj po melodii, harmonii, rytmie, instrumentacji, powtarzalności i nowości, nie tylko po głośności.',
      '8. Wyznacz frazy rytmiczne (np. 2/4/8 taktów) i ich role: setup, repetition, build, release, turnaround. Nie zakładaj zawsze 4/4 ani 4-taktowego podziału; jeśli metrum/fraza jest niepewna, oznacz confidence lub zostaw tablicę pustą.',
      '9. Analizuj harmoniczne i melodyczne zmiany tylko wtedy, gdy są słyszalne: zmiana akordu/fundamentu, napięcie i rozwiązanie, modulacja, zmiana tonalnego koloru, powracający motyw, melodia kulminacyjna. Klucz/tonację i akordy podaj tylko przy wysokiej pewności; nie zgaduj z samego nastroju.',
      '10. Zaznacz wejścia/wyjścia instrumentów, wejścia wokalu, ważne frazy wokalne bez przepisywania pełnych tekstów, fills, pauzy, nagłe uderzenia, risery, spadki energii i końcowy hit.',
      '11. Oceniaj względną energię, napięcie i gęstość rytmiczną. energy_curve ma być orientacyjną krzywą percepcyjną, a nie udawanym pomiarem RMS/loudness. Próbkuj ją co około 1 sekundę (dla długich utworów co 2 sekundy).',
      '12. Przygotuj mapę NAJWAŻNIEJSZYCH kotwic montażowych: hook, start buildu, narastanie, fill, pre-drop pause, drop, mocny downbeat, vocal entry, impact, breakdown, finałowy hit. Oddziel primary anchors od secondary accents.',
      '',
      'ZASADY REŻYSERSKIE DLA MUZYKI:',
      '- Używaj strategii hybrydowej: beat sync dla ważnych akcentów, phrase sync dla większych zmian narracyjnych i świadome off-grid cuts dla napięcia lub kontrastu.',
      '- Nie sugeruj cięcia na każdym beacie, snare ani hi-hat. To tworzy mechaniczny, przewidywalny edit. Wskazuj tylko najmocniejsze kotwice i sensowną zmienność odstępów.',
      '- Build-up może otrzymać stopniowe zagęszczanie cięć, krótsze ujęcia lub ruch rosnący ku dropowi. Drop zwykle wymaga czytelnego payoff/revealu na lub bardzo blisko głównego akcentu, ale nie zawsze musi oznaczać zmianę klipu dokładnie na 0.000 s.',
      '- Pauza przed dropem może uzasadniać krótki hold, zatrzymanie ruchu albo świadome wyciszenie. Nie dopisuj visual FX ani konkretnych przejść, ponieważ wybierze je drugi Video Director na podstawie obrazu.',
      '- Wolniejsze fragmenty i wokal mogą wymagać dłuższego holda, slow motion lub czytelnej ekspresji zamiast losowych cięć. Szybki fragment może używać krótkich klastrów cięć, ale musi pozostać czytelny.',
      '- Każda kotwica ma otrzymać priorytet i opis muzycznego powodu. Jeżeli nie ma wystarczającej pewności timestampu, oznacz low confidence albo pomiń zdarzenie zamiast zgadywać.',
      '',
      'DOKŁADNOŚĆ I UCZCIWOŚĆ:',
      '- Wszystkie czasy podawaj jako sekundy od początku ścieżki audio, z dokładnością zapisu do 0.01 s. Nie twierdź, że to pomiar sample-accurate; timestampy ustalone ze słuchu są estymacjami.',
      '- Confidence 0..1 ma oznaczać Twoją pewność rozpoznania danego zdarzenia, nie marketingową ocenę jakości.',
      '- Nie wymyślaj BPM, metrum, taktów, podziałów, instrumentów, wokalu, granic sekcji ani timestampów. Niepewność jest lepsza od fałszywej precyzji.',
      '- Jeśli nie możesz odsłuchać całego pliku lub dostęp do audio jest ograniczony, zwróć analysis_status:"partial", opisz ograniczenia i nie uzupełniaj brakujących danych domysłami.',
      '- track.duration_sec powinno odpowiadać długości pliku. Jeśli nie możesz potwierdzić dokładnej długości, wskaż to w analysis_notes.',
      '',
      'SCHEMATY ELEMENTÓW (wypełniaj wyłącznie danymi rzeczywiście ustalonymi):',
      '- beat_grid[]: time_sec, bar (liczba lub null), beat (liczba lub null), is_downbeat (boolean), beat_role (np. downbeat/backbeat/offbeat/beat), strength_0_1 i confidence.',
      '- track.bpm: value to BPM or null; confidence 0..1; beat_unit is quarter/eighth/half; changes[] uses {time_sec,bpm,confidence} for real tempo changes, not for each bar.',
      '- track.time_signature: numerator/denominator are both positive integers or both null if unknown; confidence 0..1. track.key is null, or {tonic,mode,confidence}; provide key only at high confidence.',
      '- edit_guidance.must_hit_times_sec: absolute anchor timestamps from the beginning of the track. secondary_hit_times_sec: absolute secondary accents. These are NOT interval lengths.',
      '- edit_guidance.cut_intervals_sec: suggested durations between cuts in seconds, e.g. [1.2,0.8] as interval lengths, NOT timestamps. avoid_cut_windows_sec: pairs [start_sec,end_sec] where a cut should be avoided.',
      '- edit_guidance.sync_strategy: hard_sync / phrase_sync / hybrid / counter_rhythm. cut_density: sparse / medium / dense / variable. Use hybrid by default, not every beat as a cut.',
      '- events[]: time_sec, type, strength_0_1, confidence, description. Wpisuj istotne kick/snare/clap/hi-hat/fill/riser/impact/vocal/silence, nie każdy drobny transient.',
      '- sections[]: type, start_sec, end_sec, energy_0_1, tension_0_1, rhythmic_density_0_1, confidence, description.',
      '- rhythmic_phrases[]: start_sec, end_sec, bars (liczba lub null), phrase_role (setup/repetition/build/release/turnaround/hook/other), confidence, description.',
      '- harmonic_events[]: time_sec, type, chord (tylko przy wysokiej pewności), confidence, description.',
      '- melodic_motifs[]: start_sec, end_sec, label, description, repetition_group, confidence.',
      '- energy_curve[]: time_sec, value_0_1. To ocena percepcyjna, nie pomiar loudness.',
      '- instrument_layers[]: instrument, start_sec, end_sec, role, confidence.',
      '- vocal_cues[]: time_sec, type, confidence, description. Bez pełnej transkrypcji tekstu piosenki.',
      '- anchors[]: time_sec, type, priority (primary/secondary), strength_0_1, confidence, description, edit_intent (setup/build/reveal/impact/payoff/hold/transition/other).',
      'LIMITY ROZMIARU: beat_grid maksymalnie 700 głównych punktów; dla dłuższych utworów zachowaj downbeaty i najmocniejsze akcenty, a pominięcia opisz w analysis_notes. events maksymalnie 500 istotnych zdarzeń. anchors maksymalnie 240 (do 80 primary). energy_curve maksymalnie 300 punktów, zwykle próbkuj co 2 sekundy. Nie wypisuj każdego hi-hatu ani identycznego, regularnego transientu.',
      '',

      'WYMAGANY FORMAT ODPOWIEDZI:',
      'Zwróć dokładnie jeden obiekt JSON, bez markdownu, code fences, komentarzy, wstępu ani tekstu po JSON. Nie zwracaj chain-of-thought. Wypełnij wszystkie wymagane tablice; używaj [] jeśli brak danych. Szkielet poniżej zawiera puste tablice celowo: nie kopiuj żadnego przykładowego timestampu, BPM, taktu, instrumentu, chord ani eventu.',
      '{',
      '  "schema": "edit-studio-music-blueprint",',
      '  "version": 1,',
      '  "analysis_status": "complete",',
      '  "analysis_notes": [],',
      '  "track": {"title": null, "duration_sec": ' + duration.toFixed(3) + ', "bpm": {"value": null, "confidence": 0, "beat_unit": "quarter", "half_double_note": "", "changes": []}, "time_signature": {"numerator": null, "denominator": null, "confidence": 0}, "key": null, "groove": "unknown"},',
      '  "beat_grid": [],',
      '  "events": [],',
      '  "sections": [],',
      '  "rhythmic_phrases": [],',
      '  "harmonic_events": [],',
      '  "melodic_motifs": [],',
      '  "energy_curve": [],',
      '  "instrument_layers": [],',
      '  "vocal_cues": [],',
      '  "anchors": [],',
      '  "edit_guidance": {"sync_strategy": "hybrid", "cut_density": "variable", "must_hit_times_sec": [], "secondary_hit_times_sec": [], "cut_intervals_sec": [], "avoid_cut_windows_sec": [], "notes": []}',
      '}',
      '',
      'Manifest źródła z EDIT STUDIO (dla identyfikacji pliku; nie zastępuje odsłuchu):',
      JSON.stringify({ file_name: String(audioName || ''), duration_sec: duration, timestamp_origin: 'audio_track_start_0' }, null, 2)
    ].join('\n');
  }

  function mediaSignature() {
    const file = id => {
      const picked = $(id)?.files?.[0];
      return picked ? [picked.name, picked.size, picked.lastModified, picked.type].join('|') : '';
    };
    return JSON.stringify({
      video: file('videoInput'),
      audio: file('audioInput'),
      resolution: $('resolution')?.value || '',
      fps: $('fps')?.value || '',
      fit: $('fit')?.value || '',
      density: $('clipDensity')?.value || '',
      project: $('projectName')?.value || ''
    });
  }

  function replacePromptRule(prompt, oldRule, newRule) {
    return prompt.includes(oldRule) ? prompt.replace(oldRule, newRule) : prompt;
  }

  function buildVideoDirectorPrompt(basePrompt, blueprint) {
    const json = JSON.stringify(blueprint, null, 2);
    let revised = String(basePrompt || '');
    revised = replacePromptRule(
      revised,
      '- Używaj wyłącznie zwykłych cięć. Klipy muszą stykać się dokładnie na osi czasu: bez overlapów, bez przejść, bez gaps i bez równoczesnych warstw. Pierwszy klip zaczyna się na 0, a timeline_end ostatniego klipu wyznacza output.duration.',
      '- Reżyseruj mocny, dynamiczny edit TikTok. Czyste cięcia są bazą, ale wolno i warto używać przejść oraz efektów V5, gdy mają wyraźny cel muzyczny lub wizualny. Nakładanie klipów jest dozwolone wyłącznie wewnątrz poprawnie zdefiniowanego transition i z maksymalnie dwiema warstwami naraz. Pierwszy klip zaczyna się na 0. Każde przejście musi mieścić się w overlapie dwóch klipów.'
    );
    revised = replacePromptRule(
      revised,
      '- Każdy klip ma effects:[] albo nie zawiera pola effects. Nie twórz speed_ramp, zoom, flash, shake, tracking ani żadnego innego efektu. Nie dodawaj camera_tracking.',
      '- Efekty V5 są dozwolone selektywnie: zoom, shake, blur, flash, glitch, monochrome, saturation, vignette, contrast, brightness, rotate i speed_ramp. Każdy efekt wymaga poprawnych pól type/start/end i tylko parametrów obsługiwanych przez V5. Speed ramp wymaga points:[{at,speed}]. Nie dodawaj camera_tracking w tym profilu. Nie dodawaj efektów dekoracyjnie ani na wszystkich klipach.'
    );
    revised = replacePromptRule(
      revised,
      '- Ustaw render_plan.transitions:[] i render_plan.gaps:[]. Nie dodawaj pola render_plan.ending. W podstawowym profilu output.duration ma równać się końcowi ostatniego klipu; output.ending pomiń, jeśli nie istnieje rzeczywisty ogon.',
      '- Wymagane są tablice render_plan.transitions i render_plan.gaps. transitions mogą być puste, jeśli zwykłe cięcia są lepsze; obsługiwane typy: crossfade, flash, whip_left, whip_right, whip_up, whip_down, zoom, spin, glitch. Każdy transition ma from_clip, to_clip, type, start i duration; musi odpowiadać rzeczywistemu overlapowi. gaps pozostaw puste, chyba że jest świadomie zaplanowana przerwa. Nie dodawaj pola render_plan.ending; output.duration ma odpowiadać końcowi timeline.'
    );

    const algorithmStart = revised.indexOf('ALGORYTM REŻYSERSKI V5 — WYKONAJ CAŁY PROCES:');
    const contractStart = revised.indexOf('KONTRAKT TECHNICZNY CREATE_EDIT V5', algorithmStart);
    const highImpactAlgorithm = [
      'ALGORYTM REŻYSERSKI V5 — HIGH-IMPACT EDITORIAL PASS',
      'A. ZIDENTYFIKUJ ŹRÓDŁO',
      '- Rozpoznaj, czy wejście jest surowym footage, trailerem, gotowym editem, performance, highlight reel czy mieszanką. Jeżeli źródło jest już zmontowanym trailerem, nie traktuj go jako jednego ujęcia.',
      '- Wykryj prawdziwe granice źródłowych ujęć na podstawie obrazu. Lokalna mapa 4 Hz jest jedynie orientacyjna i może pominąć szybkie cięcia. Dla każdej wybranej sceny sprawdź klatki na granicach i nie przecinaj losowo kilku ujęć źródłowych.',
      '- Zbuduj wewnętrzny indeks ujęć: source in/out, zawartość, akcja, kompozycja 9:16, ruch, emocja i pewność.',
      '',
      'B. REŻYSERUJ, NIE LOSUJ',
      '- Znajdź najlepsze momenty: najmocniejszą akcję, twarz/reakcję, reveal, zmianę stanu, ruch, napięcie, detal i payoff. Nie używaj wszystkich ujęć tylko dlatego, że istnieją.',
      '- Każde ujęcie musi wnosić nową informację, emocję, skalę, punkt widzenia lub świadomy powrót motywu. Odrzucaj powtórzenia bez celu.',
      '- Zbuduj dynamiczny przebieg pasujący do materiału: hook, budowanie, kontrast, drop/climax, payoff i mocny finał tylko tam, gdzie źródło rzeczywiście je umożliwia.',
      '- Użytkownik oczekuje wyrazistego, profesjonalnego TikTok edit: odważnego tempa, selekcji najlepszych klatek, mocnych akcentów i kontrolowanych efektów. Nie rób generycznego pokazu kolejnych scen.',
      '',
      'C. MUZYKA JEST MAPĄ CZASU',
      '- Music blueprint jest nadrzędnym źródłem beatów, sekcji, akcentów, energii i wytycznych. Wszystkie jego pomiarowe timestampy są niezmienne.',
      '- Nie tnij na każdym beacie. Wybieraj ważne downbeaty, dropy, mocne akcenty, frazy i świadome off-grid moments.',
      '- Dla każdej ważnej kotwicy zdecyduj: cut przed/na/po, ruch wewnątrz ujęcia, hold, transition impact albo świadome pominięcie. Uzasadnij wybór w rationale.',
      '- Jeżeli powtarzające się podobne bity wcześniej dostały zmianę obrazu, sprawdź kolejne podobne bity. Złamanie wzorca ma być celowe i przygotowane, nigdy przypadkową luką.',
      '- Jeśli trailer już ma mocne cięcie blisko kotwicy muzycznej, zachowaj je zamiast nakładać drugi efekt.',
      '',
      'D. EFEKTY I PRZEJŚCIA V5 SĄ NARZĘDZIAMI, NIE DEKORACJĄ',
      '- Możesz używać obsługiwanych transition: crossfade, flash, whip_left, whip_right, whip_up, whip_down, zoom, spin, glitch. Wybieraj je według ruchu, energii, kierunku i akcentu muzycznego.',
      '- Możesz używać efektów klipu: zoom, shake, blur, flash, glitch, monochrome, saturation, vignette, contrast, brightness, rotate i speed_ramp. Stosuj tylko te, które faktycznie poprawiają ujęcie.',
      '- Efekt ma określony początek i koniec w sekundach lokalnych klipu. Transition ma from_clip, to_clip, type, start i duration; jego czas globalny musi mieścić się w overlapie obu klipów. Dla pary nakładających się klipów użyj różnych warstw 0 i 1; maksymalnie dwie warstwy obrazu naraz.',
      '- Używaj mocnych efektów punktowo: impact/drop, reveal, wejście postaci, nagła zmiana rytmu lub kulminacja. Nie nakładaj kilku efektów bez powodu i nie dawaj identycznego transition na każdej granicy.',
      '- Speed ramp wymaga params.points:[{at,speed}], gdzie at jest znormalizowane 0..1, a speed mieści się w ograniczeniach V5. Nie używaj parametrów, których renderer nie obsługuje.',
      '- Camera tracking pozostaje wyłączony. Nie twórz BBox ani camera_tracking.',
      '',
      'E. UŁÓŻ I SPRAWDŹ CAŁĄ SEKWENCJĘ',
      '- Timeline ma zaczynać się od 0 s. Wszystkie source ranges mieszczą się w prawdziwym filmie. Powtórzenie source range jest dozwolone tylko z intencją reżyserską.',
      '- Upewnij się, że przejścia odpowiadają overlapom, są krótkie i czytelne. Jeżeli przejście osłabia cięcie lub zasłania akcję, usuń je i zostaw cut.',
      '- Obejrzyj mentalnie całą sekwencję od początku do końca: rytm, narastanie, powtarzalne akcenty, płynność, czytelność, emocja i payoff. Nie wymyślaj ujęć, gestów ani źródłowych timestampów.',
      '',
      'F. WYJŚCIE',
      '- Zwróć dokładnie jeden JSON zgodny z pełnym kontraktem EDIT STUDIO V5 znajdującym się poniżej. Nie dodawaj własnych root fields ani komentarzy.',
      '- audio_measurements pozostaw {}: importer wstrzyknie dokładne lokalne pomiary read-only. Nie kopiuj ani nie zmieniaj timestampów blueprintu.',
      '- Każdy director_decisions.shots ma observation_id i render_clip_ids istniejące w końcowych tablicach scen/klipów, kanoniczne role V5 i konkretne rationale.',
      '- Przed zwróceniem JSON sprawdź schema/version, IDs, source in/out, timeline start/end, overlap/transition, parametry efektów, FPS, duration i zgodność z czasem audio/wideo.'
    ].join('\n');
    if (algorithmStart >= 0 && contractStart > algorithmStart) {
      revised = revised.slice(0, algorithmStart) + highImpactAlgorithm + '\n\n' + revised.slice(contractStart);
    }
    const blockedRules = [
      '- Używaj wyłącznie zwykłych cięć. Klipy muszą stykać się dokładnie na osi czasu: bez overlapów, bez przejść, bez gaps i bez równoczesnych warstw. Pierwszy klip zaczyna się na 0, a timeline_end ostatniego klipu wyznacza output.duration.',
      '- Każdy klip ma effects:[] albo nie zawiera pola effects. Nie twórz speed_ramp, zoom, flash, shake, tracking ani żadnego innego efektu. Nie dodawaj camera_tracking.',
      '- Ustaw render_plan.transitions:[] i render_plan.gaps:[]. Nie dodawaj pola render_plan.ending. W podstawowym profilu output.duration ma równać się końcowi ostatniego klipu; output.ending pomiń, jeśli nie istnieje rzeczywisty ogon.'
    ];
    if (blockedRules.some(rule => revised.includes(rule))) {
      throw new Error('Prompt V5 zawiera jeszcze zakaz clean-cut/efektów, który nie został zastąpiony dla Etapu 2.');
    }

    const preface = [
      'EDIT STUDIO — ETAP 2/2: VIDEO DIRECTOR',
      'To jest etap reżyserii obrazu. Muzyka została przeanalizowana w Etapie 1. Dołączony MUSIC BLUEPRINT jest nadrzędnym źródłem struktury, beatów, akcentów i sekcji utworu.',
      'Nie przesuwaj, nie zaokrąglaj, nie dopisuj ani nie usuwaj timestampów pomiarowych blueprintu. Możesz wybierać tylko te punkty, które mają sens dla obrazu. Nie wymuszaj cięcia na każdym beacie.',
      'Analizuj film źródłowy samodzielnie: rozpoznaj wszystkie istniejące zmiany ujęć, ich granice, akcje i momenty wizualnie najmocniejsze. Nie traktuj gotowego trailera jako jednego klipu. Nie przecinaj losowo przez istniejące ujęcia; korzystaj z rzeczywistych granic lub świadomie zachowuj krótką mini-sekwencję.',
      'PRIORYTET STYLU: użytkownik chce mocny, profesjonalny TikTok edit, nie prosty pokaz kolejnych scen. Buduj hook, napięcie, zmianę energii, klastry akcentów, zaskoczenie i payoff, ale wyłącznie wtedy, gdy materiał daje takie możliwości. Łącz precyzyjne cięcia z wybranymi efektami i przejściami V5. Nie dodawaj transition tylko dlatego, że istnieje w bibliotece.',
      'REGUŁY NADRZĘDNE: Etap 2 jest profilem HIGH-IMPACT. Każda starsza wzmianka o clean-cut-only, effects:[] lub transitions:[] w dawnym algorytmie jest nieaktualna i została zastąpiona osobnym algorytmem poniżej. Zachowaj kontrakt techniczny V5, lecz korzystaj z jego obsługiwanych efektów i przejść selektywnie.',
      'Do drugiego AI dołącz główny film źródłowy oraz wygenerowany PDF. Osobny plik muzyczny nie jest wymagany, ponieważ pełna analiza muzyki znajduje się w tym PDF. Jeśli użytkownik dołączy także audio, traktuj je jedynie jako odsłuch kontrolny; nie zmieniaj timestampów blueprintu.',
      '',
      'MUSIC BLUEPRINT — ETAP 1 (ZWERYFIKOWANE WEJŚCIE):',
      json,
      '',
      'MAPOWANIE DO KONTRAKTU V5:',
      '- music_analysis.sections[]: przepisz rozpoznane sekcje z blueprintu jako obiekty wyłącznie {type,start,end}. Obsługiwane type: intro, build, drop, breakdown, outro, verse, chorus, bridge, other. start/end są sekundami od początku soundtracku. pre_drop mapuj na build tylko wtedy, gdy rzeczywiście narasta napięcie; instrumental mapuj na other lub chorus zależnie od funkcji.',
      '- music_analysis.phrases[]: przepisz rhythmic_phrases jako {start,end,energy}. start/end są sekundami. energy to energy_0_1 tylko jeśli istnieje i jest wiarygodne; nie wymyślaj. Zachowaj phrase_role, bars, confidence i opis w music_analysis.anchors.phrase_metadata[].',
      '- music_analysis.anchors musi być obiektem, nigdy tablicą. W anchors.suggested umieść tylko najważniejsze, wybrane przez Ciebie kotwice, nie każdy beat. Każda sugestia ma mieć {type,time,edge,priority,confidence,rationale}. type wybierz z exact_beat, pre_beat, post_beat, half_beat, transient, off_grid_intentional; edge z clip_start, clip_end, transition_in, transition_out. time to absolutny timestamp blueprintu. W rationale opisz, jaki moment dźwięku powinien pokryć obraz/ujawnienie. Wybierz zwykle 8–40 najważniejszych punktów, zależnie od długości i struktury utworu.',
      '- Zachowaj ważne harmonic_events, melodic_motifs, instrument_layers, vocal_cues, energy_curve oraz BPM/metrical context jako advisory metadata wewnątrz music_analysis.anchors (np. harmonic_events, melodic_motifs, instrument_layers, vocal_cues, energy_curve, track_context). Nie dodawaj tych pól na root music_analysis, bo jego kontrakt dopuszcza tylko sections, phrases, anchors, mood.',
      '- music_analysis.mood ma być krótką, konkretną charakterystyką emocji, groove i dynamiki utworu; nie używaj pustych przymiotników typu „energetyczny” bez opisu zmian.',
      '- Nie dodawaj nowego root field music_blueprint do V5 JSON. Blueprint jest wejściem reżyserskim; wynik musi pozostać dokładnie w kontrakcie edit-studio-plan v5. Jeżeli lokalne pomiary read-only z bazy promptu różnią się od blueprintu, blueprint jest nadrzędny dla decyzji muzycznych; lokalne pomiary są wyłącznie technicznym cross-checkiem.',
      '- Użyj audio_measurements:{} w odpowiedzi. EDIT STUDIO wstawi swoje rzeczywiste lokalne pomiary audio read-only podczas importu.',
      '- Dla każdej wybranej kotwicy zdecyduj, czy obraz ma zmienić się chwilę PRZED dźwiękiem (przygotowanie), NA dźwięku (impact), czy CHWILĘ PO (reakcja). Nie przesuwaj kotwicy; zmieniaj tylko moment cięcia/transition w jej sąsiedztwie.',
      '- Transition nie jest automatycznie równoznaczny z cięciem. Jeśli beat wypada w środku transition, opisz, czy na beacie ma nastąpić pełne ujawnienie nowej sceny. transition powinien kończyć się na anchorze, jeśli ten anchor jest payoff/reveal, albo zaczynać na anchorze, jeśli jest samym impactem. Nie nakładaj efektu na istniejący mocny cut.',
      '- Efekty i przejścia dobieraj do konkretnego ujęcia i timestampu. Długości podawaj w sekundach. Jako punkt wyjścia używaj krótkich akcentów: flash zwykle 2–5 klatek, whip/glitch/zoom zwykle 4–10 klatek, crossfade zwykle 6–14 klatek przy 30 FPS; dopasuj długość do materiału i FPS, nie traktuj zakresów jako obowiązku. Nie stosuj długich przejść, które rozmywają tempo. Każde przejście musi mieścić się w overlapie.',
      '',
      'KOMPLETNY PROMPT V5 DLA REŻYSERA:',
      revised
    ].join('\n');
    return { prompt: preface, json };
  }

  function updateButtons() {
    const baseReady = Boolean(baseVideoPrompt && basePromptSignature === mediaSignature());
    const canPrepare = Boolean(baseReady && musicBlueprint);
    if ($('prepareVideoPromptBtn')) $('prepareVideoPromptBtn').disabled = !canPrepare;
    if ($('musicBlueprintStatus') && musicBlueprint && !stage2Prepared) {
      $('musicBlueprintStatus').textContent = canPrepare
        ? 'Music blueprint jest poprawny. Możesz przygotować Prompt 2, gdy lokalna baza V5 będzie gotowa.'
        : 'Music blueprint jest poprawny. Teraz kliknij „Przygotuj bazę promptu V5”.';
    }
    if (!stage2Prepared) {
      if ($('copyPromptBtn')) $('copyPromptBtn').disabled = true;
      if ($('openGeminiBtn')) $('openGeminiBtn').disabled = true;
      if ($('downloadGeminiPdfBtn')) $('downloadGeminiPdfBtn').disabled = true;
    }
  }

  function invalidateStage2(clearVisiblePrompt = true) {
    stage2Prepared = false;
    if (clearVisiblePrompt) {
      $('promptBox').value = '';
      window.EDIT_STUDIO_RESTORE_PROMPT_SNAPSHOT?.('');
    }
    updateButtons();
  }

  async function copyFrom(id, label) {
    const text = String($(id)?.value || '');
    if (!text.trim()) {
      setStatus('twoStageStatus', 'Najpierw wygeneruj treść promptu.', 'warn');
      return;
    }
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const node = $(id);
        node.focus();
        node.select();
        if (!document.execCommand('copy')) throw new Error('Przeglądarka zablokowała kopiowanie.');
      }
      setStatus('twoStageStatus', label + ' skopiowany.', 'good');
    } catch (error) {
      setStatus('twoStageStatus', 'Nie udało się skopiować: ' + (error?.message || String(error)), 'warn');
    }
  }

  async function makeAudioPrompt() {
    try {
      const media = window.EDIT_STUDIO_GET_MEDIA_INFO?.() || {};
      if (!String(media.audioName || '').trim() || !(Number(media.audioDuration) > 0)) {
        throw new Error('Najpierw wybierz plik audio albo MP4 z muzyką w sekcji materiałów i poczekaj, aż pojawi się jego długość.');
      }
      const prompt = buildAudioPrompt(media.audioName, media.audioDuration);
      $('audioPromptBox').value = prompt;
      $('copyAudioPromptBtn').disabled = false;
      setStatus('twoStageStatus', 'Prompt 1 jest gotowy. Otwórz Gemini, dołącz dokładnie wybrany plik audio/MP4 i wklej Prompt 1. AI ma zwrócić music_blueprint JSON.', 'good');
    } catch (error) {
      setStatus('twoStageStatus', error?.message || String(error), 'bad');
    }
  }

  function validateBlueprintFromUi() {
    const raw = String($('musicBlueprintBox')?.value || '');
    try {
      const value = extractJson(raw);
      const media = window.EDIT_STUDIO_GET_MEDIA_INFO?.() || {};
      const check = validateMusicBlueprint(value, raw, media.audioDuration);
      if (!check.valid) {
        musicBlueprint = null;
        invalidateStage2(true);
        setStatus('musicBlueprintStatus', check.errors.slice(0, 10).join(' '), 'bad');
        return false;
      }
      musicBlueprint = value;
      invalidateStage2(true);
      const durationNote = check.warnings.length ? ' Ostrzeżenia: ' + check.warnings.join(' ') : '';
      setStatus('musicBlueprintStatus', 'Music blueprint poprawny: ' +
        (value.beat_grid?.length || 0) + ' beatów, ' + (value.events?.length || 0) +
        ' zdarzeń, ' + (value.sections?.length || 0) + ' sekcji.' + durationNote, check.warnings.length ? 'warn' : 'good');
      updateButtons();
      return true;
    } catch (error) {
      musicBlueprint = null;
      invalidateStage2(true);
      setStatus('musicBlueprintStatus', 'Nieprawidłowy JSON muzyczny: ' + (error?.message || String(error)), 'bad');
      return false;
    }
  }

  function prepareVideoPrompt() {
    try {
      if (!musicBlueprint) throw new Error('Najpierw wklej i zweryfikuj music_blueprint z Etapu 1.');
      if (!baseVideoPrompt || basePromptSignature !== mediaSignature()) {
        throw new Error('Najpierw kliknij „Przygotuj bazę promptu V5” po wybraniu filmu, audio i ustawień.');
      }
      const built = buildVideoDirectorPrompt(baseVideoPrompt, musicBlueprint);
      stage2Prepared = true;
      preparingStage2 = true;
      const restored = window.EDIT_STUDIO_RESTORE_PROMPT_SNAPSHOT?.(built.prompt);
      preparingStage2 = false;
      if (!restored) throw new Error('Nie udało się zapisać świeżego snapshotu Promptu 2. Przygotuj bazę ponownie.');
      setStatus('twoStageStatus', 'Prompt 2 jest gotowy. Pobierz PDF, a do drugiego AI dołącz film i PDF.', 'good');
      setStatus('musicBlueprintStatus', 'Etap 2 przygotowany. Raport muzyczny został dołączony do promptu i PDF.', 'good');
      updateButtons();
      return true;
    } catch (error) {
      preparingStage2 = false;
      stage2Prepared = false;
      updateButtons();
      setStatus('twoStageStatus', error?.message || String(error), 'bad');
      return false;
    }
  }

  function getContext() {
    if (!stage2Prepared || !musicBlueprint) return null;
    return {
      enabled: true,
      schema: 'edit-studio-two-stage-context',
      version: 1,
      source: 'Gemini direct audio analysis',
      musicBlueprint: musicBlueprint,
      musicBlueprintJson: JSON.stringify(musicBlueprint, null, 2)
    };
  }

  function exportDraft() {
    return {
      audioPrompt: String($('audioPromptBox')?.value || '').slice(0, MAX_PROMPT_CHARS),
      musicBlueprintJson: String($('musicBlueprintBox')?.value || '').slice(0, MAX_BLUEPRINT_CHARS),
      baseVideoPrompt: String(baseVideoPrompt || '').slice(0, 300000)
    };
  }

  function importDraft(value) {
    if (!isObject(value)) return false;
    if ($('audioPromptBox')) $('audioPromptBox').value = String(value.audioPrompt || '');
    if ($('musicBlueprintBox')) $('musicBlueprintBox').value = String(value.musicBlueprintJson || '');
    musicBlueprint = null;
    stage2Prepared = false;
    baseVideoPrompt = String(value.baseVideoPrompt || '');
    basePromptSignature = baseVideoPrompt ? mediaSignature() : '';
    updateButtons();
    if (String(value.musicBlueprintJson || '').trim()) validateBlueprintFromUi();
    return true;
  }

  function bind() {
    $('makeAudioPromptBtn')?.addEventListener('click', makeAudioPrompt);
    $('copyAudioPromptBtn')?.addEventListener('click', () => copyFrom('audioPromptBox', 'Prompt 1'));
    $('prepareVideoPromptBtn')?.addEventListener('click', prepareVideoPrompt);
    $('validateMusicBlueprintBtn')?.addEventListener('click', validateBlueprintFromUi);
    $('musicBlueprintBox')?.addEventListener('input', () => {
      musicBlueprint = null;
      invalidateStage2(true);
      setStatus('musicBlueprintStatus', 'Blueprint zmieniono. Ponownie zweryfikuj JSON.', 'warn');
    });
    window.addEventListener('EDIT_STUDIO_PROMPT_READY', () => {
      if (preparingStage2) return;
      baseVideoPrompt = String($('promptBox')?.value || '');
      basePromptSignature = mediaSignature();
      stage2Prepared = false;
      updateButtons();
      setStatus('twoStageStatus', 'Baza V5 przygotowana. Teraz kliknij „Przygotuj Prompt 2” po zweryfikowaniu music_blueprint.', 'warn');
    });
    window.addEventListener('EDIT_STUDIO_MEDIA_FILE_SELECTED', () => {
      baseVideoPrompt = '';
      basePromptSignature = '';
      musicBlueprint = null;
      stage2Prepared = false;
      $('musicBlueprintBox').value = '';
      $('audioPromptBox').value = '';
      $('copyAudioPromptBtn').disabled = true;
      invalidateStage2(true);
      updateButtons();
      setStatus('twoStageStatus', 'Zmieniono pliki. Wygeneruj nowy Prompt 1 i nowy music_blueprint z Gemini.', 'warn');
    });
    for (const id of ['resolution', 'fps', 'fit', 'clipDensity', 'projectName']) {
      $(id)?.addEventListener('change', () => {
        baseVideoPrompt = '';
        basePromptSignature = '';
        invalidateStage2(true);
        setStatus('twoStageStatus', 'Zmieniono ustawienia projektu. Ponownie przygotuj bazę promptu V5, a następnie Prompt 2.', 'warn');
      });
    }
  }

  window.EDIT_STUDIO_TWO_STAGE_MODE = true;
  window.EDIT_STUDIO_GET_TWO_STAGE_CONTEXT = getContext;
  window.EDIT_STUDIO_TWO_STAGE_EXPORT = exportDraft;
  window.EDIT_STUDIO_TWO_STAGE_IMPORT = importDraft;
  window.EDIT_STUDIO_TWO_STAGE_CORE = Object.freeze({
    parseJson: extractJson,
    validateMusicBlueprint,
    buildAudioPrompt,
    buildVideoDirectorPrompt
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind, { once: true });
  } else {
    bind();
  }
})();