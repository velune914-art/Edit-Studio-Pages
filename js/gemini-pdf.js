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

  function riskTitle(code) {
    const labels = {
      REPEATED_SOURCE_RANGE: 'Powtarzające się zakresy źródłowe',
      VERY_SHORT_SHOT: 'Bardzo krótkie ujęcie',
      LONG_SHOT_WITHOUT_ACTION: 'Długie ujęcie bez opisanej akcji',
      NARRATIVE_RHYTHM_RISK: 'Możliwe ryzyko rytmu narracji',
      UNUSED_OBSERVATION: 'Scena bez wykorzystania w montażu',
      MUSIC_ANCHOR_UNCLEAR: 'Niejasne odniesienie do muzyki',
      LIMITED_SOURCE_COVERAGE: 'Wykorzystano mały fragment materiału',
      SHOT_ORDER_RISK: 'Możliwe ryzyko kolejności ujęć',
      DURATION_TARGET_MISMATCH: 'Długość różni się od celu reżyserskiego'
    };
    return labels[code] || 'Uwaga lokalnego recenzenta AI';
  }

  function riskDescription(item) {
    const code = item?.code;
    const descriptions = {
      REPEATED_SOURCE_RANGE: 'Model zauważył, że te same zakresy źródłowe są używane ponownie. Powtórzenie może być celowe, ale warto sprawdzić, czy wnosi wartość.',
      VERY_SHORT_SHOT: 'Jedno z ujęć jest bardzo krótkie. Sprawdź, czy akcja pozostaje czytelna w podglądzie.',
      LONG_SHOT_WITHOUT_ACTION: 'Opis długiego ujęcia nie zawiera wyraźnej akcji. Może to być świadoma pauza, więc nie zmieniaj go automatycznie.',
      NARRATIVE_RHYTHM_RISK: 'Na podstawie samych metadanych model nie jest pewien, czy rytm ujęć wspiera zamierzony rozwój filmu.',
      UNUSED_OBSERVATION: 'W analizie znajduje się scena, do której nie odwołuje się żadne ujęcie reżyserskie.',
      MUSIC_ANCHOR_UNCLEAR: 'Opisane kotwice muzyczne nie tworzą oczywistego odniesienia do wybranego montażu.',
      LIMITED_SOURCE_COVERAGE: 'Montaż korzysta z ograniczonego fragmentu materiału źródłowego.',
      SHOT_ORDER_RISK: 'Powiązania między opisami scen a kolejnością klipów mogą wymagać dodatkowego sprawdzenia.',
      DURATION_TARGET_MISMATCH: 'Rzeczywista długość montażu różni się od zadeklarowanego celu reżyserskiego.'
    };
    return descriptions[code] || 'To jest sugestia pomocnicza, a nie błąd walidatora.';
  }

  function buildAiReview(aiReview) {
    if (!aiReview || !Array.isArray(aiReview.risks) || !aiReview.risks.length) {
      return [
        { text: 'Lokalna recenzja AI', style: 'sectionTitle' },
        { text: 'Nie wykonano recenzji lokalnym modelem. Plan Doctor i walidator V5 działają niezależnie od modelu.', style: 'bodySmall' }
      ];
    }
    const risks = aiReview.risks.slice(0, 12).map(item => ({
      margin: [0, 3, 0, 5],
      table: {
        widths: ['*'],
        body: [[{
          fillColor: item.severity === 'high' ? '#fff1f2' : item.severity === 'medium' ? '#fff8e8' : '#effaf5',
          margin: 7,
          stack: [
            { text: riskTitle(item.code), bold: true, fontSize: 9, color: '#162033' },
            { text: riskDescription(item), fontSize: 8, color: '#49566b', margin: [0, 3, 0, 0] },
            { text: safeText(item.path, 'Bez wskazanej ścieżki') + (Array.isArray(item.clip_ids) && item.clip_ids.length ? ' · ' + item.clip_ids.join(', ') : ''), fontSize: 7, color: '#69758a', margin: [0, 4, 0, 0] }
          ]
        }]]
      },
      layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 }
    }));
    return [{ text: 'Lokalna recenzja AI', style: 'sectionTitle' },
      { text: 'To pomocnicza ocena metadanych planu. Model nie oglądał źródłowego filmu ani audio, a jego uwagi nie są błędami walidatora.', style: 'bodySmall', margin: [0, 0, 0, 5] },
      ...risks];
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

  function buildDocument(context) {
    const media = context.media || {};
    const output = context.output || {};
    const plan = context.plan;
    const normalization = Array.isArray(context.normalization) ? context.normalization.slice(0, 24) : [];
    const promptForPdf = wrapPromptForPdf(context.prompt);
    const content = [
      { text: 'EDIT STUDIO', style: 'brand' },
      { text: 'PAKIET MONTAŻOWY DLA GEMINI', style: 'title' },
      { text: safeText(context.projectName, 'Projekt bez nazwy'), style: 'subtitle' },
      { text: 'Wygenerowano: ' + formatDate(context.generatedAt), style: 'muted', margin: [0, 0, 0, 12] },
      {
        table: {
          widths: ['*'],
          body: [[{
            fillColor: '#edf2ff',
            margin: 11,
            stack: [
              { text: 'POLECENIE WYKONAWCZE DLA GEMINI · TRYB CREATE_EDIT', bold: true, fontSize: 10, color: '#38336f' },
              { text: 'Wykonaj montaż na podstawie dołączonych materiałów. Ten PDF jest poleceniem, nie tylko opisem projektu. Nie pytaj użytkownika, co ma zostać zrobione. Nie streszczaj plików, nie proponuj opcji i nie kończ pytaniem. Przeanalizuj materiały i zwróć od razu jeden kompletny, importowalny JSON EDIT STUDIO V5, bez markdownu i bez komentarzy.', fontSize: 8.5, color: '#293652', margin: [0, 5, 0, 0] },
              { text: 'Jeżeli dokument zawiera tylko nazwę projektu, użyj jej jako nazwy i kontynuuj pracę. Jeżeli dołączono kilka filmów, użyj głównego pliku wskazanego w manifeście materiałów. Obecny renderer V5 obsługuje jeden główny film oraz jedno wejście audio. Wejściem audio może być MP3/M4A/WAV albo MP4/MOV z muzyką, użyty wyłącznie jako kontener dźwięku. Dodatkowe filmy nie mogą tworzyć kolejnych źródeł obrazu na timeline.', fontSize: 8, color: '#49566f', margin: [0, 5, 0, 0] }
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
        ol: [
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
              { text: 'PDF nie zawiera filmu ani muzyki. Te pliki dodaj osobno w Gemini. Renderer V5 przyjmuje jeden główny film oraz jedno wejście audio. Wejściem audio może być MP3/M4A/WAV albo MP4/MOV zawierający soundtrack; w tym drugim wariancie obraz tego pliku jest ignorowany. Renderer nie składa dwóch obrazów wideo w jednym timeline.', fontSize: 8, color: '#394565', margin: [0, 3, 0, 0] }
            ]
          }]]
        },
        layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 }
      },
      { text: '03  /  REGUŁY MONTAŻU', style: 'sectionTitle', margin: [0, 17, 0, 7] },
      {
        ul: [
          'Struktura narracyjna ma wynikać z celu i materiału, a nie ze stałego szablonu.',
          'Podstawowy profil używa czystych cięć: bez efektów, stylizowanych przejść, overlapów, gaps i camera trackingu.',
          'Pierwszy klip zaczyna się w 0 s, klipy stykają się bez luk, a output.duration kończy się razem z ostatnim klipem.',
          'Czasy źródłowe muszą mieścić się w prawdziwych plikach. EDIT STUDIO wykonuje lokalną analizę audio i kontrolę planu.',
          'Plan Doctor może automatycznie normalizować wyłącznie znane, jednoznaczne warianty. Każdy plan nadal przechodzi walidację i kompilację V5.'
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

    content.push(...buildAiReview(context.aiReview));
    content.push(
      { text: '05  /  PROMPT DLA GEMINI', style: 'sectionTitle', pageBreak: 'before', margin: [0, 0, 0, 8] },
      { text: 'Skopiuj pełną treść poniżej. Nie pomijaj fragmentów kontraktu V5.', style: 'bodySmall', margin: [0, 0, 0, 9] },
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
        title: 'EDIT STUDIO - pakiet montażowy dla Gemini',
        author: 'EDIT STUDIO',
        subject: 'Instrukcja, ustawienia i prompt do utworzenia montażu wideo',
        keywords: 'EDIT STUDIO, Gemini, V5, video editing'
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
      const pdfMake = await ensurePdfMake();
      const freshContext = window.EDIT_STUDIO_GET_PDF_CONTEXT?.();
      if (!freshContext || freshContext.prompt !== context.prompt || freshContext.generatedAt !== context.generatedAt) {
        throw new Error('Materiały lub ustawienia zmieniły się podczas przygotowywania PDF. Wygeneruj prompt ponownie.');
      }
      const doc = buildDocument(context);
      if (!Array.isArray(doc.content) || doc.content.length === 0) {
        throw new Error('Generator nie przygotował treści dokumentu. PDF nie został pobrany.');
      }
      if (!containsText(doc.content, wrapPromptForPdf(context.prompt))) {
        throw new Error('Wygenerowany dokument nie zawiera aktualnego promptu. PDF nie został pobrany.');
      }
      const filename = fileName(context.projectName) + '-PAKIET-GEMINI.pdf';
      await pdfMake.createPdf(doc).download(filename);
      setStatus('PDF został wygenerowany i przekazany do pobrania. Pliki wideo i audio dodaj osobno w Gemini.', 'good');
    } catch (error) {
      setStatus('Nie udało się wygenerować PDF: ' + (error?.message || String(error)), 'bad');
    } finally {
      if (button) { button.disabled = !(window.EDIT_STUDIO_IS_PROMPT_FRESH?.() === true); button.textContent = '↓ Pobierz pakiet PDF'; }
    }
  }

  function init() {
    const button = $('downloadGeminiPdfBtn');
    if (!button) return;
    button.addEventListener('click', downloadPdf);
    button.disabled = !String($('promptBox')?.value || '').trim();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else init();

  window.EDIT_STUDIO_DOWNLOAD_GEMINI_PDF = downloadPdf;
})();
