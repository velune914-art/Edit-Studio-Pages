(() => {
  'use strict';

  const PDFMAKE_VERSION = '0.3.16';
  const PDFMAKE_BASE = 'https://cdn.jsdelivr.net/npm/pdfmake@' + PDFMAKE_VERSION + '/build/';
  let loadPromise = null;

  const $ = id => document.getElementById(id);
  const setStatus = (message, type = '') => {
    const node = $('geminiPdfStatus');
    if (!node) return;
    node.textContent = message;
    node.className = 'message' + (type ? ' ' + type : '');
  };

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-edit-studio-pdf="' + src + '"]');
      if (existing?.dataset.loaded === 'true') return resolve();
      if (existing) {
        existing.addEventListener('load', resolve, { once: true });
        existing.addEventListener('error', () => reject(new Error('Nie udało się pobrać biblioteki PDF: ' + src)), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.dataset.editStudioPdf = src;
      script.onload = () => { script.dataset.loaded = 'true'; resolve(); };
      script.onerror = () => { script.remove(); reject(new Error('Nie udało się pobrać biblioteki PDF. Sprawdź połączenie z internetem i spróbuj ponownie.')); };
      document.head.appendChild(script);
    });
  }

  async function ensurePdfMake() {
    if (window.pdfMake?.createPdf) return window.pdfMake;
    if (!loadPromise) {
      loadPromise = (async () => {
        await loadScript(PDFMAKE_BASE + 'pdfmake.min.js');
        if (!window.pdfMake?.createPdf) throw new Error('Biblioteka pdfmake nie udostępniła funkcji createPdf.');
        // vfs_fonts must load after pdfmake in the browser build (0.3.x).
        await loadScript(PDFMAKE_BASE + 'vfs_fonts.js');
        if (!window.pdfMake?.createPdf) throw new Error('Nie udało się uruchomić silnika PDF.');
        return window.pdfMake;
      })().catch(error => {
        loadPromise = null;
        throw error;
      });
    }
    return loadPromise;
  }

  function safeText(value, fallback = '—') {
    if (value === undefined || value === null || value === '') return fallback;
    return String(value);
  }

  function formatDuration(seconds) {
    const n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return '—';
    const mm = Math.floor(n / 60);
    const ss = (n % 60).toFixed(2).padStart(5, '0');
    return mm + ':' + ss;
  }

  function formatDate(value) {
    const date = value ? new Date(value) : new Date();
    if (Number.isNaN(date.getTime())) return new Date().toLocaleString('pl-PL');
    return date.toLocaleString('pl-PL', { dateStyle: 'long', timeStyle: 'short' });
  }

  function fileName(value) {
    return String(value || 'EDIT_STUDIO')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'EDIT_STUDIO';
  }

  function verifyGeminiPacket(context) {
    const prompt = String(context?.prompt || '');
    const media = context?.media || {};
    const output = context?.output || {};
    const twoStage = context?.twoStage?.enabled === true ? context.twoStage : null;
    const requiredSections = [
      'PRIORYTET 0 — WYKONAJ ZADANIE TERAZ',
      'DANE MATERIAŁÓW:',
      'TWARDY LIMIT CZASU ŹRÓDŁOWEGO',
      'PREFERENCJA GĘSTOŚCI MONTAŻU',
      'LOKALNA MAPA KANDYDATÓW ZMIAN UJĘCIA',
      'LOKALNE POMIARY AUDIO (READ-ONLY)',
      'ALGORYTM REŻYSERSKI V6',
      'EDIT STUDIO — ALGORITHM MODULE V6',
      'PEŁNY ALGORYTM REŻYSERSKI V6 I KONTRAKT WYKONAWCZY V5 — ZACHOWAJ OBA:',
      'KONTRAKT TECHNICZNY CREATE_EDIT V5',
      'WYMAGANY KORZEŃ:'
    ];
    const missing = requiredSections.filter(section => !prompt.includes(section));
    if (twoStage) {
      if (!prompt.includes('EDIT STUDIO — ETAP 2/2: VIDEO DIRECTOR')) missing.push('ETAP 2/2 VIDEO DIRECTOR');
      const blueprintJson = String(twoStage.musicBlueprintJson || '');
      if (!blueprintJson || !prompt.includes(blueprintJson)) missing.push('pełny music_blueprint z Etapu 1');
      if (twoStage.musicBlueprint?.schema !== 'edit-studio-music-blueprint' || twoStage.musicBlueprint?.version !== 1) missing.push('poprawny schemat music_blueprint');
    }
    const missingMedia = [];
    if (!String(media.videoName || '').trim()) missingMedia.push('nazwa filmu');
    if (!String(media.audioName || '').trim()) missingMedia.push('nazwa audio');
    if (!(Number(media.videoDuration) > 0)) missingMedia.push('długość filmu');
    if (!(Number(media.audioDuration) > 0)) missingMedia.push('długość audio');
    const invalidOutput = ![output.width, output.height, output.fps].every(value =>
      Number.isFinite(Number(value)) && Number(value) > 0
    );
    if (!prompt.trim()) throw new Error('Prompt Gemini jest pusty. Wygeneruj go ponownie.');
    if (missing.length || missingMedia.length || invalidOutput) {
      const details = [];
      if (missing.length) details.push('sekcje promptu: ' + missing.join(', '));
      if (missingMedia.length) details.push('manifest: ' + missingMedia.join(', '));
      if (invalidOutput) details.push('ustawienia wyjściowe');
      throw new Error('Pakiet Gemini jest niekompletny (' + details.join('; ') + '). PDF nie został pobrany.');
    }
    return true;
  }

  function containsText(node, needle, seen = new Set()) {
    if (typeof node === 'string') return node.includes(needle);
    if (!node || typeof node !== 'object' || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) return node.some(value => containsText(value, needle, seen));
    return Object.values(node).some(value => containsText(value, needle, seen));
  }

  // Add only whitespace break opportunities so long prompt lines fit the PDF page.
  // JSON lines are wrapped after commas outside quoted strings, keeping their meaning intact.
  function wrapPromptForPdf(value, maxLineLength = 112) {
    const sourceLines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
    const wrapLine = line => {
      if (line.length <= maxLineLength) return [line];
      const output = [];
      let start = 0;
      while (line.length - start > maxLineLength) {
        let inString = false;
        let escaped = false;
        let lastSpace = -1;
        let lastComma = -1;
        const limit = Math.min(line.length - 1, start + maxLineLength);
        for (let i = start; i <= limit; i += 1) {
          const char = line[i];
          if (!inString) {
            if (/\s/.test(char)) lastSpace = i;
            if (char === ',') lastComma = i + 1;
          }
          if (char === '\\' && inString && !escaped) {
            escaped = true;
            continue;
          }
          if (char === '"' && !escaped) inString = !inString;
          escaped = false;
        }
        const breakAt = lastSpace > start ? lastSpace : lastComma > start ? lastComma : -1;
        if (breakAt < 0) break;
        output.push(line.slice(start, breakAt).trimEnd());
        start = breakAt;
        while (start < line.length && /\s/.test(line[start])) start += 1;
      }
      output.push(line.slice(start));
      return output;
    };
    return sourceLines.flatMap(wrapLine).join('\n');
  }

  function formatDensity(value) {
    const labels = {
      auto: 'Auto · wybór Gemini',
      few: 'Mało · dłuższe, mocniejsze ujęcia',
      medium: 'Średnio · zrównoważone tempo',
      many: 'Dużo · gęstszy montaż i krótkie klastry'
    };
    return labels[value] || labels.auto;
  }

  function buildDocument(context) {
    const media = context.media || {};
    const output = context.output || {};
    const plan = context.plan;
    const twoStage = context.twoStage?.enabled === true ? context.twoStage : null;
    const normalization = Array.isArray(context.normalization) ? context.normalization.slice(0, 24) : [];
    const promptForPdf = wrapPromptForPdf(context.prompt);
    const content = [
      { text: 'EDIT STUDIO', style: 'brand' },
      { text: twoStage ? 'PAKIET DLA VIDEO DIRECTOR · ETAP 2/2' : 'PAKIET MONTAŻOWY DLA GEMINI', style: 'title' },
      { text: safeText(context.projectName, 'Projekt bez nazwy'), style: 'subtitle' },
      { text: 'Wygenerowano: ' + formatDate(context.generatedAt), style: 'muted', margin: [0, 0, 0, 12] },
      {
        table: {
          widths: ['*'],
          body: [[{
            fillColor: '#edf2ff',
            margin: 11,
            stack: [
              { text: twoStage ? 'POLECENIE WYKONAWCZE · VIDEO DIRECTOR · ETAP 2/2' : 'POLECENIE WYKONAWCZE DLA GEMINI · TRYB CREATE_EDIT', bold: true, fontSize: 10, color: '#38336f' },
              { text: twoStage ? 'Wykonaj wyłącznie Etap 2: obejrzyj główny film, użyj muzycznego blueprintu z Etapu 1 i zwróć jeden kompletny, importowalny JSON EDIT STUDIO V5. Nie przeprowadzaj ponownie analizy audio i nie zmieniaj timestampów blueprintu. Nie pytaj użytkownika ani nie streszczaj załączników.' : 'Wykonaj montaż na podstawie dołączonych materiałów. Ten PDF jest poleceniem, nie tylko opisem projektu. Nie pytaj użytkownika, co ma zostać zrobione. Nie streszczaj plików, nie proponuj opcji i nie kończ pytaniem. Przeanalizuj materiały i zwróć od razu jeden kompletny, importowalny JSON EDIT STUDIO V5, bez markdownu i bez komentarzy.', fontSize: 8.5, color: '#293652', margin: [0, 5, 0, 0] },
              { text: 'Jeżeli dokument zawiera tylko nazwę projektu, użyj jej jako nazwy i kontynuuj pracę. Jeżeli dołączono kilka filmów, użyj głównego pliku wskazanego w manifeście materiałów. Obecny renderer V5 obsługuje jeden główny film oraz jedno wejście audio. Wejściem audio może być MP3/M4A/WAV albo MP4/MOV z muzyką, użyty wyłącznie jako kontener dźwięku. Dodatkowe filmy nie mogą tworzyć kolejnych źródeł obrazu na timeline.', fontSize: 8, color: '#49566f', margin: [0, 5, 0, 0] }
              ,{ text: twoStage ? 'Dalsze strony zawierają pełny Prompt 2 w profilu CUTS ONLY, muzyczny blueprint, algorytm reżyserski V6 i kontrakt JSON V5. Używaj wyłącznie zwykłych cięć: effects:[], transitions:[], gaps:[], layer:0 i zero overlapów.' : 'Pełny dynamiczny prompt na dalszych stronach zawiera algorytm reżyserski V6, lokalne kandydaty zmian ujęć, rzeczywiste pomiary audio w trybie read-only, wybraną gęstość montażu i kompletny kontrakt JSON V5. Jeżeli mapa zmian ujęć jest niedostępna, prompt jawnie to zaznacza. Nie dołączaj starego Master Promptu, który mógłby wprowadzić sprzeczne reguły.', fontSize: 8, color: '#49566f', margin: [0, 5, 0, 0] }
            ]
          }]]
        },
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 },
        margin: [0, 0, 0, 13]
      },
      { text: '01  /  TWOJE MATERIAŁY', style: 'sectionTitle' },
      {
        table: {
          widths: [105, '*'],
          body: [
            [{ text: 'Film źródłowy', bold: true }, safeText(media.videoName)],
            [{ text: 'Długość filmu', bold: true }, formatDuration(media.videoDuration)],
            [{ text: 'Muzyka / audio', bold: true }, safeText(media.audioName)],
            [{ text: 'Długość audio', bold: true }, formatDuration(media.audioDuration)],
            [{ text: 'Format wyjściowy', bold: true }, safeText(output.width, '720') + ' × ' + safeText(output.height, '1280') + ' · ' + safeText(output.fps, '30') + ' FPS'],
            [{ text: 'Kadrowanie', bold: true }, output.fit === 'contain' ? 'Pokaż cały obraz' : 'Wypełnij 9:16'],
            [{ text: 'Gęstość montażu', bold: true }, formatDensity(output.clipDensity)],
            [{ text: 'Docelowe urządzenie', bold: true }, 'Xiaomi Redmi 14C · profil bazowy 720p / 30 FPS']
          ]
        },
        layout: {
          fillColor: row => row % 2 === 0 ? '#f3f6fa' : null,
          hLineColor: () => '#dce3ed',
          vLineColor: () => '#dce3ed',
          paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6
        },
        fontSize: 8
      },
      { text: '02  /  JAK UŻYĆ PAKIETU', style: 'sectionTitle', margin: [0, 18, 0, 7] },
      {
        ol: twoStage ? [
          'Otwórz wybrane AI Video Director i dołącz główny film źródłowy oraz ten PDF. PDF zawiera analizę muzyki z Etapu 1; osobny plik muzyczny nie jest wymagany.',
          'Skopiuj pełny Prompt 2 z dalszych stron PDF do rozmowy, jeśli asystent nie odczyta polecenia z dokumentu automatycznie.',
          'AI ma obejrzeć oryginalny film, zidentyfikować istniejące cięcia, wybrać najmocniejsze ujęcia i dopasować je do niezmienionych timestampów music_blueprint. Ma zwrócić dokładnie jeden JSON V5 bez markdownu i komentarzy.',
          'Wróć do EDIT STUDIO, wklej wynik do pola „Odpowiedź AI Video Director · JSON planu V5” i wybierz „Zweryfikuj i wczytaj JSON V5”.',
          'Plan Doctor sprawdzi kontrakt, a następnie możesz obejrzeć podgląd, oś montażową i uruchomić renderowanie.'
        ] : [
          'Otwórz Gemini i dołącz główny film źródłowy oraz osobne wejście audio wskazane w manifeście. Audio może być osobnym plikiem dźwiękowym albo drugim MP4/MOV, którego używasz tylko jako źródła soundtracku. Dołącz również ten PDF.',
          'Nie musisz dopisywać pytania ani opisywać zadania: polecenie wykonawcze znajduje się na pierwszej stronie PDF. Dla dodatkowego zabezpieczenia możesz wkleić pełny prompt z dalszej części dokumentu.',
          'Gemini ma od razu przeanalizować pliki i zwrócić dokładnie jeden kompletny obiekt JSON V5. Nie ma podsumowywać załączników ani prosić o wybór.',
          'Wróć do EDIT STUDIO, wklej odpowiedź w pole „Odpowiedź Gemini / JSON planu” i wybierz „Wczytaj plan”.',
          'Sprawdź podgląd, oś montażową i synchronizację. Dopiero potem uruchom „Generuj gotowy edit”.'
        ],
        fontSize: 9,
        color: '#253149',
        margin: [0, 0, 0, 10],
        markerColor: '#7059c9'
      },
      {
        table: {
          widths: ['*'],
          body: [[{
            fillColor: '#edf2ff',
            margin: 9,
            stack: [
              { text: 'WAŻNE', bold: true, color: '#3c3a78', fontSize: 9 },
              { text: twoStage ? 'PDF nie zawiera binarnego filmu. Dołącz film źródłowy osobno do AI Video Director. Raport muzyczny został osadzony w Prompt 2. Przy lokalnym renderowaniu EDIT STUDIO nadal użyje osobno wybranego pliku audio.' : 'PDF nie zawiera filmu ani muzyki. Te pliki dodaj osobno w Gemini. Renderer V5 przyjmuje jeden główny film oraz jedno wejście audio. Wejściem audio może być MP3/M4A/WAV albo MP4/MOV zawierający soundtrack; w tym drugim wariancie obraz tego pliku jest ignorowany. Renderer nie składa dwóch obrazów wideo w jednym timeline.', fontSize: 8, color: '#394565', margin: [0, 3, 0, 0] }
            ]
          }]]
        },
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 }
      },
      { text: '03  /  REGUŁY MONTAŻU', style: 'sectionTitle', margin: [0, 17, 0, 7] },
      {
        ul: [
          'Struktura narracyjna ma wynikać z celu i materiału, a nie ze stałego szablonu.',
          twoStage ? 'Etap 2 działa wyłącznie w profilu CUTS ONLY: zwykłe cięcia, effects:[], transitions:[], gaps:[], layer:0 i zero overlapów. Nie twórz efektów ani stylizowanych przejść.' : 'Podstawowy profil używa czystych cięć: bez efektów, stylizowanych przejść, overlapów, gaps i camera trackingu.',
          'Pierwszy klip zaczyna się w 0 s, klipy stykają się bez luk, a output.duration kończy się razem z ostatnim klipem.',
          'Czasy źródłowe muszą mieścić się w prawdziwych plikach. EDIT STUDIO wykonuje lokalną analizę audio i kontrolę planu.',
          'Mapa cięć filmu jest orientacyjną listą kandydatów, nie pewną prawdą. Gemini ma sprawdzić granice w obrazie, zwłaszcza w trailerze lub gotowym edicie.',
          'Pomiary audio w promptcie są lokalne i read-only. Nie wolno ich wymyślać ani zastępować własnymi estymacjami.',
          'Pełny dynamiczny prompt dalej w PDF zawiera algorytm reżyserski V6 i kompletny kontrakt JSON V5.',
          'Deterministyczny Plan Doctor może normalizować wyłącznie znane, jednoznaczne warianty. Każdy plan nadal przechodzi walidację i kompilację V5.'
        ],
        fontSize: 8.5,
        color: '#344055',
        margin: [0, 0, 0, 10],
        markerColor: '#7059c9'
      }
    ];

    if (plan) {
      content.push(
        { text: '04  /  ZAIMPORTOWANY PLAN', style: 'sectionTitle', margin: [0, 17, 0, 7] },
        {
          table: {
            widths: [130, '*'],
            body: [
              [{ text: 'Liczba klipów', bold: true }, String(plan.clips)],
              [{ text: 'Długość planu', bold: true }, formatDuration(plan.duration)],
              [{ text: 'Klatki wyjściowe', bold: true }, String(plan.totalFrames || '—')],
              [{ text: 'Przejścia', bold: true }, String(plan.transitions)],
              [{ text: 'Przerwy', bold: true }, String(plan.gaps)],
              [{ text: 'Motyw muzyczny', bold: true }, safeText(plan.musicMood, 'Nie określono')],
              [{ text: 'Struktura', bold: true }, Array.isArray(plan.structure) && plan.structure.length ? plan.structure.join(' → ') : 'Dobierana do materiału']
            ]
          },
          layout: {
            fillColor: row => row % 2 === 0 ? '#f3f6fa' : null,
            hLineColor: () => '#dce3ed', vLineColor: () => '#dce3ed',
            paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6
          },
          fontSize: 8
        }
      );

      if (plan.music) {
        content.push(
          { text: 'Ustawienia ścieżki audio', style: 'subheading', margin: [0, 11, 0, 5] },
          {
            table: {
              widths: [105, '*'],
              body: [
                [{ text: 'Zakres źródłowy', bold: true }, formatDuration(plan.music.sourceStart) + ' – ' + formatDuration(plan.music.sourceEnd)],
                [{ text: 'Offset', bold: true }, Number(plan.music.offset || 0).toFixed(3) + ' s'],
                [{ text: 'Głośność', bold: true }, Math.round(Number(plan.music.volume || 0) * 100) + '%'],
                [{ text: 'Fade in / out', bold: true }, Number(plan.music.fadeIn || 0).toFixed(2) + ' s / ' + Number(plan.music.fadeOut || 0).toFixed(2) + ' s']
              ]
            },
            layout: {
              fillColor: row => row % 2 === 0 ? '#f3f6fa' : null,
              hLineColor: () => '#dce3ed', vLineColor: () => '#dce3ed',
              paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 5, paddingBottom: () => 5
            },
            fontSize: 7.5
          }
        );
      }

      if (Array.isArray(plan.clipDetails) && plan.clipDetails.length) {
        const timelineRows = [[
          { text: 'Klip', bold: true, color: '#ffffff' },
          { text: 'Źródło', bold: true, color: '#ffffff' },
          { text: 'Timeline', bold: true, color: '#ffffff' },
          { text: 'Rola', bold: true, color: '#ffffff' },
          { text: 'Scena', bold: true, color: '#ffffff' }
        ]];
        for (const clip of plan.clipDetails.slice(0, 48)) {
          const director = Array.isArray(clip.director) ? clip.director[0] : null;
          timelineRows.push([
            safeText(clip.id),
            formatDuration(clip.sourceStart) + ' – ' + formatDuration(clip.sourceEnd),
            formatDuration(clip.timelineStart) + ' – ' + formatDuration(clip.timelineEnd),
            safeText(director?.role, '—'),
            safeText(director?.scene, '—')
          ]);
        }
        content.push(
          { text: 'Oś montażowa / wybrane ujęcia', style: 'subheading', margin: [0, 12, 0, 6] },
          {
            table: {
              headerRows: 1,
              dontBreakRows: true,
              widths: [42, 91, 91, 85, '*'],
              body: timelineRows
            },
            layout: {
              fillColor: row => row === 0 ? '#4f438f' : (row % 2 === 0 ? '#f3f6fa' : null),
              hLineColor: () => '#dce3ed', vLineColor: () => '#dce3ed',
              paddingLeft: () => 5, paddingRight: () => 5, paddingTop: () => 4, paddingBottom: () => 4
            },
            fontSize: 7
          }
        );
      }

      if (Array.isArray(plan.warnings) && plan.warnings.length) {
        content.push(
          { text: 'Uwagi techniczne kompilatora', style: 'subheading', margin: [0, 12, 0, 5] },
          { ul: plan.warnings.slice(0, 12), fontSize: 7.5, color: '#5e687a', margin: [0, 0, 0, 6] }
        );
      }
    }

    if (normalization.length) {
      content.push(
        { text: 'DZIENNIK AUTOMATYCZNYCH NORMALIZACJI', style: 'subheading', margin: [0, 12, 0, 5] },
        ...normalization.map(item => ({
          text: [
            { text: safeText(item.path) + '  ', bold: true, color: '#23324b' },
            { text: safeText(item.detail, safeText(item.action)) }
          ],
          fontSize: 7.5,
          margin: [0, 2, 0, 3]
        }))
      );
    }

    content.push(
      { text: twoStage ? '05  /  PROMPT 2 DLA VIDEO DIRECTOR' : '05  /  PROMPT DLA GEMINI', style: 'sectionTitle', pageBreak: 'before', margin: [0, 0, 0, 8] },
      { text: 'Skopiuj pełną treść poniżej. Nie pomijaj fragmentów kontraktu V5 ani muzycznego blueprintu.', style: 'bodySmall', margin: [0, 0, 0, 9] },
      {
        table: {
          // A fixed width prevents pdfmake's table auto-sizing from expanding past the A4 page.
          widths: [510],
          body: [[{
            text: promptForPdf,
            fontSize: 7.1,
            lineHeight: 1.13,
            color: '#182238',
            margin: [8, 8, 8, 8]
          }]]
        },
        layout: {
          fillColor: () => '#f4f6fa',
          hLineColor: () => '#d9e0ea',
          vLineColor: () => '#d9e0ea',
          paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0
        }
      },
      { text: 'KONIEC PAKIETU · EDIT STUDIO', style: 'muted', alignment: 'center', margin: [0, 14, 0, 0] }
    );

    return {
      content,
      info: {
        title: twoStage ? 'EDIT STUDIO - Video Director Etap 2' : 'EDIT STUDIO - pakiet montażowy dla Gemini',
        author: 'EDIT STUDIO',
        subject: twoStage ? 'Muzyczny blueprint i prompt reżyserski V5' : 'Instrukcja, ustawienia i prompt do utworzenia montażu wideo',
        keywords: twoStage ? 'EDIT STUDIO, Video Director, music blueprint, V5' : 'EDIT STUDIO, Gemini, V5, video editing'
      },
      pageSize: 'A4',
      pageMargins: [42, 48, 42, 52],
      defaultStyle: {
        font: 'Roboto',
        fontSize: 9,
        color: '#243149',
        lineHeight: 1.22
      },
      styles: {
        brand: { fontSize: 9, bold: true, color: '#6f5bc5', characterSpacing: 1.4, margin: [0, 0, 0, 8] },
        title: { fontSize: 23, bold: true, color: '#17233a', margin: [0, 0, 0, 5] },
        subtitle: { fontSize: 13, color: '#52617a', margin: [0, 0, 0, 5] },
        sectionTitle: { fontSize: 11, bold: true, color: '#5948a3', margin: [0, 0, 0, 8] },
        subheading: { fontSize: 9, bold: true, color: '#273653' },
        bodySmall: { fontSize: 8, color: '#64718a', lineHeight: 1.2 },
        muted: { fontSize: 7.5, color: '#7b879a' }
      },
      header: (currentPage, pageCount) => currentPage === 1 ? null : ({
        text: 'EDIT STUDIO  /  PAKIET DLA GEMINI',
        fontSize: 7,
        color: '#8994a7',
        margin: [42, 20, 42, 0],
        alignment: 'right'
      }),
      footer: (currentPage, pageCount) => ({
        columns: [
          { text: safeText(context.projectName, 'EDIT STUDIO'), alignment: 'left' },
          { text: currentPage + ' / ' + pageCount, alignment: 'right' }
        ],
        fontSize: 7,
        color: '#8994a7',
        margin: [42, 0, 42, 18]
      })
    };
  }

  async function downloadPdf() {
    const button = $('downloadGeminiPdfBtn');
    if (button?.disabled) return;
    try {
      if (button) { button.disabled = true; button.textContent = 'Przygotowuję PDF…'; }
      setStatus('Ładowanie silnika PDF. Pierwsze użycie pobierze bibliotekę i czcionki z CDN…', 'warn');
      const context = window.EDIT_STUDIO_GET_PDF_CONTEXT?.();
      if (!context?.prompt) throw new Error('Brak aktualnego promptu. Najpierw kliknij „Przygotuj prompt”.');
      verifyGeminiPacket(context);
      const pdfMake = await ensurePdfMake();
      const freshContext = window.EDIT_STUDIO_GET_PDF_CONTEXT?.();
      if (!freshContext || freshContext.prompt !== context.prompt || freshContext.generatedAt !== context.generatedAt) {
        throw new Error('Materiały lub ustawienia zmieniły się podczas przygotowywania PDF. Wygeneruj prompt ponownie.');
      }
      verifyGeminiPacket(freshContext);
      const doc = buildDocument(freshContext);
      if (!Array.isArray(doc.content) || doc.content.length === 0) {
        throw new Error('Generator nie przygotował treści dokumentu. PDF nie został pobrany.');
      }
      if (!containsText(doc.content, wrapPromptForPdf(context.prompt))) {
        throw new Error('Wygenerowany dokument nie zawiera aktualnego promptu. PDF nie został pobrany.');
      }
      const filename = fileName(freshContext.projectName) + (freshContext.twoStage?.enabled ? '-VIDEO-DIRECTOR-ETAP-2.pdf' : '-PAKIET-GEMINI.pdf');
      await pdfMake.createPdf(doc).download(filename);
      setStatus(freshContext.twoStage?.enabled ? 'PDF dla Etapu 2 został wygenerowany. Do drugiego AI dołącz główny film i ten PDF.' : 'PDF został wygenerowany i przekazany do pobrania. Pliki wideo i audio dodaj osobno w Gemini.', 'good');
    } catch (error) {
      setStatus('Nie udało się wygenerować PDF: ' + (error?.message || String(error)), 'bad');
    } finally {
      if (button) { button.disabled = !(window.EDIT_STUDIO_IS_PROMPT_FRESH?.() === true); button.textContent = '↓ Pobierz pakiet PDF'; }
    }
  }

  async function downloadReferencePromptPdf() {
    const button = $('downloadReferencePromptPdf');
    const status = $('referencePromptPdfStatus');
    if (!button || button.disabled) return;
    const setReferenceStatus = (message, type = '') => {
      if (!status) return;
      status.textContent = message;
      status.className = 'library-status' + (type ? ' ' + type : '');
    };
    try {
      button.disabled = true;
      button.textContent = 'Przygotowuję PDF…';
      setReferenceStatus('Pobieram prompt analityczny i przygotowuję dokument PDF…', 'warn');
      const response = await fetch('./prompts/EDIT_STUDIO_REFERENCE_EDIT_ANALYSIS_PROMPT_PL.txt?v=2026-12-24.1', { cache: 'no-store' });
      if (!response.ok) throw new Error('Nie udało się pobrać pliku promptu (HTTP ' + response.status + ').');
      const source = await response.text();
      if (!source.includes('Wersja 1.8') || !source.includes('WERSJA 1.8 — KONTROLA GRANIC, PRECYZJI CZASOWEJ I NIEZALEŻNOŚCI DOWODÓW') || !source.includes('estimated_repetitions') || !source.includes('visual_sampling_interval_sec') || !source.includes('time_range_sec') || !source.includes('metadata_source') || !source.includes('cut_before') || !source.includes('60%') || !source.includes('edit-studio-reference-analysis') || !source.includes('CUTS ONLY') || !source.includes('Wersja 1.8') || !source.includes('audio_layers') || !source.includes('audio_visual_responses') || !source.includes('comparison_tracks') || !source.includes('source_candidates') || !source.includes('audio_context.confidence') || !source.includes('root uncertainties') || !source.includes('AUTOKONTROLA MATEMATYCZNA PRZED WYGENEROWANIEM JSON') || !source.includes('WERSJA 1.6 — BAZA ZASAD ŹRÓDŁOWYCH I AUDYTOWYCH (HISTORYCZNA)') || !source.includes('WERSJA 1.7 — EVIDENCE-FIRST, SOURCE-AWARE I POST-INGESTION AUDIT') || !source.includes('"version": 2') || !source.includes('media.inspection') || !source.includes('pairwise_analysis') || !source.includes('post_ingestion_audit') || !source.includes('KOMPAKTOWY FORMAT ODPOWIEDZI')) {
        throw new Error('Plik promptu ma nieprawidłową zawartość.');
      }
      const pdfMake = await ensurePdfMake();
      const sectionNames = new Set([
        'WERSJA 1.8 — KONTROLA GRANIC, PRECYZJI CZASOWEJ I NIEZALEŻNOŚCI DOWODÓW',
        'WERSJA 1.8 — REGUŁY NADRZĘDNE I OSTATECZNE',
        'A. PRAWDZIWA ROZDZIELCZOŚĆ INSPEKCJI',
        'B. OBOWIĄZKOWA KONTROLA WNĘTRZA KAŻDEGO SHOTU',
        'C. AUDIO MUSI POZOSTAĆ NIEZALEŻNE OD OBRAZU',
        'D. ZNACZENIE PÓL, KTÓRE BYŁY MYLONE',
        'E. KOŃCOWY AUDYT PRZED ZWRÓCENIEM JSON',
        'ROLA','CEL BADANIA','PLIKI I ZAKRES','METODA — WYKONAJ TRZY PRZEBIEGI W TEJ KOLEJNOŚCI',
        'PRZEBIEG 0 — AUDIO PRZED OGLĄDEM OBRAZU',
        'PRZEBIEG A — MAPA CAŁEGO EDITA','PRZEBIEG B — KAŻDY KLIP I KAŻDE CIĘCIE',
        'ANALIZA MUZYKI — NIE MYL BEATU Z KAŻDYM DŹWIĘKIEM',
        'MAPA WARSTW AUDIO, DYNAMIKI I WIARYGODNOŚCI',
        'REAKCJA OBRAZU NA MUZYKĘ — TAKŻE WTEDY, GDY NIE MA CIĘCIA',
        'DLA KAŻDEGO CIĘCIA OBLICZ RELACJĘ DO DŹWIĘKU','CO DOKŁADNIE ZMIERZYĆ',
        'OPIS KAŻDEGO KLIPU','WNIOSKI DLA ALGORYTMU',
        'WYMAGANY FORMAT ODPOWIEDZI — JEDEN JSON','SCHEMAT:','FORMATY WIELOŚCIEŻKOWE, SPLIT-SCREEN I PORÓWNANIA WERSJI','WERSJA 1.6 — BAZA ZASAD ŹRÓDŁOWYCH I AUDYTOWYCH (HISTORYCZNA)','WERSJA 1.7 — EVIDENCE-FIRST, SOURCE-AWARE I POST-INGESTION AUDIT','WERSJA 1.7 — DELEGACJA OBLICZEŃ — NIE GENERUJ POZORNIE POPRAWNEJ MATEMATYKI','WERSJA 1.7 — DELEGACJA MATEMATYKI I KONTROLE SCHEMATU (NADAL OBOWIĄZUJĄCE)','ZASADY ROZSTRZYGAJĄCE — GRANICE, EVENT OWNERSHIP, GRID I MATEMATYKA',
        'Uwaga o wiarygodności pomiarów: analysis_status=complete nie oznacza automatycznie, że beat grid, warstwy audio i wszystkie granice są kompletne. Każdy podsystem ma własne confidence/status. Nie zamieniaj braku pomiaru na pozornie precyzyjną liczbę.',
        'DOPUSZCZALNE WARTOŚCI I ZASADY WYPEŁNIANIA',
        'AUTOKONTROLA MATEMATYCZNA PRZED WYGENEROWANIEM JSON',
        'KONTROLA JAKOŚCI PRZED ODPOWIEDZIĄ','ŹRÓDŁA I GRANICE WNIOSKOWANIA'
      ]);
      const body = [
        { text: 'EDIT STUDIO', style: 'brand' },
        { text: 'Analiza gotowego edita', style: 'title' },
        { text: 'PROMPT DLA GEMINI · CUTS ONLY · WERSJA 1.8 · TEMPORAL PRECISION + EVIDENCE-FIRST', style: 'subtitle' },
        { text: 'Jak użyć dokumentu', style: 'section' },
        { text: 'Wersja 1.8 wymaga ponownego sprawdzenia wnętrza każdego ujęcia, gęstszej kontroli krótkich fragmentów, przedziałów niepewności granic oraz rozróżnienia FPS pliku od faktycznego próbkowania klatek. Gemini ma najpierw oznaczyć audio niezależnie od obrazu. Statystyki, nearest-event, event ownership i relacje beat/cut nadal wylicza niezależny audyt.', margin: [0, 0, 0, 7] },
        { text: '1. Dołącz gotowy edit i ten PDF do nowego czatu Gemini.', margin: [0, 0, 0, 3] },
        { text: '2. Jeśli masz pod ręką oryginalny materiał/klipy, dołącz je razem z finalnym editem. Gemini samo wyszuka realne alternatywy i dopasuje źródłowe zakresy. Nie musisz niczego oznaczać, opisywać ani wskazywać, które klipy mogły być lepsze. Jeśli nie masz źródeł, wystarczy finalny edit.', margin: [0, 0, 0, 3] },
        { text: '3. Gemini ma przeanalizować cały film, ponownie sprawdzić wnętrze ujęć złożonych oraz krótko trwające fragmenty, i zwrócić dokładnie jeden JSON. Nie ma tworzyć nowego edita ani planu renderowania.', margin: [0, 0, 0, 3] },
        { text: '4. Skopiuj cały JSON v2 i prześlij go z powrotem do ChatGPT. Po ingestii zostaną niezależnie przeliczone wszystkie pola matematyczne. Jeśli dołączyłeś tylko finalny edit, Gemini nie może zgadywać źródłowych czasów ani alternatyw.', margin: [0, 0, 0, 12] },
        { text: 'PROMPT DLA GEMINI', style: 'section', pageBreak: 'before' }
      ];
      let inSchema = false;
      const lines = source.replace(/\r\n?/g, '\n').split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (i < 2 || !line.trim()) continue;
        if (line === 'SCHEMAT:') inSchema = true;
        if (sectionNames.has(line)) {
          body.push({ text: line, style: 'section', margin: [0, 8, 0, 4] });
          if (line === 'DOPUSZCZALNE WARTOŚCI I ZASADY WYPEŁNIANIA' || line === 'ZASADY ROZSTRZYGAJĄCE — GRANICE, EVENT OWNERSHIP, GRID I MATEMATYKA') inSchema = false;
          continue;
        }
        if (inSchema) {
          body.push({ text: line, style: 'code', preserveLeadingSpaces: true, margin: [7, 0, 0, 0] });
          continue;
        }
        if (line.startsWith('- ')) {
          body.push({ text: [{ text: '• ', bold: true, color: '#23677d' }, line.slice(2)], margin: [0, 1, 0, 1] });
          continue;
        }
        body.push({ text: line, margin: [0, 1.5, 0, 1.5] });
      }
      const docDefinition = {
        pageSize: 'A4',
        pageMargins: [43, 48, 43, 48],
        defaultStyle: { font: 'Roboto', fontSize: 8.5, color: '#28313d', lineHeight: 1.15 },
        content: body,
        styles: {
          brand: { fontSize: 9, bold: true, color: '#28758c', margin: [0, 0, 0, 7], characterSpacing: 1 },
          title: { fontSize: 23, bold: true, color: '#17233a', margin: [0, 0, 0, 4] },
          subtitle: { fontSize: 11, color: '#28758c', margin: [0, 0, 0, 18] },
          section: { fontSize: 10.5, bold: true, color: '#1d657f', margin: [0, 8, 0, 4] },
          code: { font: 'Roboto', fontSize: 6.7, color: '#36404d', lineHeight: 1.03 }
        },
        header: (currentPage) => currentPage === 1 ? null : ({
          text: 'EDIT STUDIO  /  RESEARCH PROTOCOL',
          fontSize: 7, color: '#8994a7', alignment: 'right', margin: [43, 18, 43, 0]
        }),
        footer: (currentPage, pageCount) => ({
          columns: [
            { text: 'EDIT STUDIO · analiza referencyjna · CUTS ONLY', alignment: 'left' },
            { text: currentPage + ' / ' + pageCount, alignment: 'right' }
          ],
          fontSize: 7, color: '#8994a7', margin: [43, 0, 43, 18]
        })
      };
      await pdfMake.createPdf(docDefinition).download('EDIT_STUDIO_REFERENCE_EDIT_ANALYSIS_PROMPT_PL_v1.8.pdf');
      setReferenceStatus('PDF został wygenerowany i pobrany. Dołącz go z finalnym editem; oryginalne klipy/alternatywne ujęcia oraz czysty soundtrack dołącz dodatkowo, jeśli są dostępne.', 'good');
    } catch (error) {
      setReferenceStatus('Nie udało się wygenerować PDF: ' + (error?.message || String(error)), 'bad');
    } finally {
      button.disabled = false;
      button.textContent = 'Pobierz PDF · analiza referencyjna';
    }
  }


  async function downloadEffectAnalysisPromptPdf() {
    const button = $('downloadEffectAnalysisPromptPdf');
    const status = $('effectAnalysisPromptPdfStatus');
    if (!button || button.disabled) return;
    const setEffectStatus = (message, type = '') => {
      if (!status) return;
      status.textContent = message;
      status.className = 'library-status' + (type ? ' ' + type : '');
    };
    try {
      button.disabled = true;
      button.textContent = 'Przygotowuję PDF…';
      setEffectStatus('Pobieram protokół analizy efektów i przygotowuję dokument PDF…', 'warn');
      const response = await fetch('./prompts/EDIT_STUDIO_EFFECT_ANALYSIS_PROMPT_PL.txt?v=2026-12-24.1', { cache: 'no-store' });
      if (!response.ok) throw new Error('Nie udało się pobrać protokołu (HTTP ' + response.status + ').');
      const source = await response.text();
      const required = [
        'Wersja 1.0',
        'schema": "edit-studio-effect-analysis"',
        'JSON_TEMPLATE_BEGIN',
        'JSON_TEMPLATE_END',
        'ETAP D — SPECYFIKACJA TECHNICZNA DO IMPLEMENTACJI',
        'RELACJA Z AUDIO — TYLKO OBSERWACJA, NIE ALGORYTM',
        'Nie twórz algorytmu wyboru klipów',
        'technical_spec',
        'occurrences',
        'soundtrack_alignment'
      ];
      const missing = required.filter(token => !source.includes(token));
      if (missing.length) throw new Error('Protokół jest niekompletny: ' + missing.join(', '));
      const pdfMake = await ensurePdfMake();
      const body = [
        { text: 'EDIT STUDIO', style: 'brand' },
        { text: 'Reverse-engineering efektów', style: 'title' },
        { text: 'PROMPT DLA GEMINI · EFFECT ANALYSIS V1.0 · WIELE EDITÓW, JEDEN SOUNDTRACK', style: 'subtitle' },
        { text: 'Jak użyć dokumentu', style: 'section' },
        { text: 'Dołącz do jednego nowego czatu Gemini wszystkie przykładowe edity wykorzystujące ten sam dźwięk oraz ten PDF. Jeżeli masz także czysty film źródłowy, możesz go dołączyć, ale nie jest wymagany.', margin: [0, 0, 0, 4] },
        { text: 'Gemini ma przeanalizować każdy edit osobno, rozpoznać wspólny soundtrack i jego offset, a następnie opisać wszystkie widoczne efekty w formie jednej, technicznej specyfikacji JSON.', margin: [0, 0, 0, 4] },
        { text: 'Raport prześlij z powrotem do ChatGPT. Efekty będziemy implementować pojedynczo, zapisywać w Bibliotece i testować na innym filmie. Algorytm montażowy powstanie dopiero po zbudowaniu biblioteki.', margin: [0, 0, 0, 10] },
        { text: 'PROMPT DLA GEMINI', style: 'section', pageBreak: 'before' }
      ];
      const headings = new Set([
        'CEL','NAJWAŻNIEJSZE ROZRÓŻNIENIE','MATERIAŁY I ZAŁOŻENIA',
        'METODA ANALIZY — WYKONAJ WSZYSTKIE ETAPY',
        'ETAP A — INWENTARYZACJA KAŻDEGO FILMU',
        'ETAP B — WYKRYWANIE I KLASYFIKACJA',
        'ETAP C — TIMELINE KAŻDEGO WYSTĄPIENIA',
        'ETAP D — SPECYFIKACJA TECHNICZNA DO IMPLEMENTACJI',
        'JEDNOSTKI I KONWENCJE','ETAP E — POWTARZALNOŚĆ I RÓŻNICE',
        'RELACJA Z AUDIO — TYLKO OBSERWACJA, NIE ALGORYTM',
        'WYMAGANY FORMAT ODPOWIEDZI','DOZWOLONE STATUSY I WARTOŚCI',
        'KONTROLA JAKOŚCI PRZED ZWRÓCENIEM JSON','OGRANICZENIE'
      ]);
      let inJson = false;
      const lines = source.replace(/\r\n?/g, '\n').split('\n');
      for (const line of lines) {
        if (line === 'JSON_TEMPLATE_BEGIN') { inJson = true; continue; }
        if (line === 'JSON_TEMPLATE_END') { inJson = false; continue; }
        if (!line.trim()) { body.push({ text: ' ', margin: [0, 1, 0, 1] }); continue; }
        if (inJson) {
          body.push({ text: line, style: 'code', preserveLeadingSpaces: true });
        } else if (headings.has(line)) {
          body.push({ text: line, style: 'section', margin: [0, 8, 0, 4] });
        } else if (line.startsWith('- ')) {
          body.push({ text: [{ text: '• ', bold: true, color: '#23677d' }, line.slice(2)], margin: [0, 1, 0, 1] });
        } else {
          body.push({ text: line, margin: [0, 1.5, 0, 1.5] });
        }
      }
      const docDefinition = {
        pageSize: 'A4',
        pageMargins: [43, 48, 43, 48],
        defaultStyle: { font: 'Roboto', fontSize: 8.5, color: '#28313d', lineHeight: 1.15 },
        content: body,
        styles: {
          brand: { fontSize: 9, bold: true, color: '#28758c', margin: [0, 0, 0, 7], characterSpacing: 1 },
          title: { fontSize: 23, bold: true, color: '#17233a', margin: [0, 0, 0, 4] },
          subtitle: { fontSize: 10, color: '#28758c', margin: [0, 0, 0, 18] },
          section: { fontSize: 10.5, bold: true, color: '#1d657f', margin: [0, 8, 0, 4] },
          code: { font: 'Roboto', fontSize: 6.7, color: '#36404d', lineHeight: 1.03 }
        },
        header: (currentPage) => currentPage === 1 ? null : ({
          text: 'EDIT STUDIO  /  EFFECT ANALYSIS PROTOCOL',
          fontSize: 7, color: '#8994a7', alignment: 'right', margin: [43, 18, 43, 0]
        }),
        footer: (currentPage, pageCount) => ({
          columns: [
            { text: 'EDIT STUDIO · analiza efektów · wersja 1.0', alignment: 'left' },
            { text: currentPage + ' / ' + pageCount, alignment: 'right' }
          ],
          fontSize: 7, color: '#8994a7', margin: [43, 0, 43, 18]
        })
      };
      await pdfMake.createPdf(docDefinition).download('EDIT_STUDIO_EFFECT_ANALYSIS_PROMPT_PL_v1.0.pdf');
      setEffectStatus('PDF został wygenerowany. Dołącz go do Gemini razem ze wszystkimi editami, które używają tego samego dźwięku.', 'good');
    } catch (error) {
      setEffectStatus('Nie udało się wygenerować PDF: ' + (error?.message || String(error)), 'bad');
    } finally {
      button.disabled = false;
      button.textContent = 'Pobierz PDF · analiza efektów v1.0';
    }
  }

  function init() {
    const button = $('downloadGeminiPdfBtn');
    if (button) {
      button.addEventListener('click', downloadPdf);
      button.disabled = !String($('promptBox')?.value || '').trim();
    }
    $('downloadReferencePromptPdf')?.addEventListener('click', downloadReferencePromptPdf);
    $('downloadEffectAnalysisPromptPdf')?.addEventListener('click', downloadEffectAnalysisPromptPdf);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else init();

  window.EDIT_STUDIO_DOWNLOAD_GEMINI_PDF = downloadPdf;
  window.EDIT_STUDIO_DOWNLOAD_REFERENCE_PROMPT_PDF = downloadReferencePromptPdf;
  window.EDIT_STUDIO_DOWNLOAD_EFFECT_ANALYSIS_PROMPT_PDF = downloadEffectAnalysisPromptPdf;
})();
