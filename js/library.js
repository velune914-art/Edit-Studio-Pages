(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const STORE_KEY = 'editStudioLibrarySavedV1';
  const CATEGORIES = [
    { key: 'all', label: 'Wszystko' },
    { key: 'edit_recipe', label: 'Przepisy montażowe' },
    { key: 'transition', label: 'Przejścia' },
    { key: 'effect', label: 'Efekty' }
  ];
  let library = null;
  let activeKind = 'all';
  let activeItemId = null;
  let searchText = '';
  let savedIds = loadSaved();

  function loadSaved() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return new Set(Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : []);
    } catch (_) { return new Set(); }
  }
  function persistSaved() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify([...savedIds])); }
    catch (error) { setMessage('Nie udało się zapisać kolekcji na tym urządzeniu: ' + error.message, 'error'); }
  }
  function setMessage(message, type = '') {
    const host = $('libraryStatus');
    if (!host) return;
    host.textContent = message;
    host.dataset.type = type;
  }
  function supportLabel(value) {
    return ({
      ready: 'Gotowe w silniku',
      ready_limited: 'Gotowe · ograniczenia opisane',
      approximate: 'Możliwe przybliżenie istniejącymi efektami',
      recipe: 'Przepis montażowy',
      recipe_partial: 'Przepis · część wymaga rozbudowy',
      new_engine_required: 'Wymaga rozbudowy silnika'
    })[value] || 'Opis koncepcyjny';
  }
  function kindLabel(kind) {
    return ({ edit_recipe: 'PRZEPIS MONTAŻOWY', transition: 'PRZEJŚCIE', effect: 'EFEKT' })[kind] || 'TECHNIKA';
  }
  function allItems() { return Array.isArray(library?.items) ? library.items : []; }
  function visibleItems() {
    const q = searchText.trim().toLocaleLowerCase('pl');
    return allItems().filter(item => {
      if (activeKind !== 'all' && item.kind !== activeKind) return false;
      if (!q) return true;
      const haystack = [
        item.name, item.summary, item.goal, item.category, item.kind,
        ...(item.bestFor || []), ...(item.use ? [item.use] : []),
        ...(item.avoid || []), ...(item.structure || []),
        ...(item.requirements || []), ...(item.transitions || []), ...(item.effects || []),
        item.reference_id || '', item.reference_time_label || '', JSON.stringify(item.reference_analysis || {})
      ].join(' ').toLocaleLowerCase('pl');
      return haystack.includes(q);
    });
  }
  function make(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value !== undefined && value !== null) el.textContent = String(value);
    return el;
  }
  function renderFilters() {
    const host = $('libraryFilters');
    if (!host) return;
    host.replaceChildren();
    for (const category of CATEGORIES) {
      const button = make('button', 'library-chip' + (activeKind === category.key ? ' active' : ''), category.label);
      button.type = 'button';
      button.addEventListener('click', () => {
        activeKind = category.key;
        renderFilters();
        renderCards();
      });
      host.append(button);
    }
  }
  function renderCards() {
    const host = $('libraryGrid');
    if (!host) return;
    host.replaceChildren();
    const items = visibleItems();
    $('libraryCount').textContent = items.length + ' / ' + allItems().length + ' pozycji';
    if (!items.length) {
      host.append(make('div', 'library-empty', 'Brak wyników. Zmień wyszukiwanie lub kategorię.'));
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const card = make('button', 'library-card' + (activeItemId === item.id ? ' selected' : ''));
      card.type = 'button';
      card.setAttribute('aria-pressed', String(activeItemId === item.id));
      const top = make('div', 'library-card-top');
      top.append(
        make('span', 'library-type', kindLabel(item.kind)),
        make('span', 'library-level', item.level || '—')
      );
      const title = make('strong', 'library-card-title', item.name);
      const desc = make('span', 'library-card-summary', item.summary);
      const bottom = make('div', 'library-card-bottom');
      bottom.append(make('span', 'library-support', supportLabel(item.support)));
      if (savedIds.has(item.id)) bottom.append(make('span', 'library-saved-mark', 'ZAPISANE'));
      card.append(top, title, desc, bottom);
      card.addEventListener('click', () => {
        activeItemId = item.id;
        renderCards();
        renderDetail();
      });
      fragment.append(card);
    }
    host.append(fragment);
  }
  function appendList(host, title, values) {
    if (!Array.isArray(values) || !values.length) return;
    host.append(make('h4', 'library-detail-heading', title));
    const ul = make('ul', 'library-detail-list');
    for (const value of values) ul.append(make('li', '', value));
    host.append(ul);
  }
  function appendParagraph(host, title, value) {
    if (!value) return;
    host.append(make('h4', 'library-detail-heading', title));
    host.append(make('p', 'library-detail-copy', value));
  }
  function renderSpec(item) {
    const spec = {
      id: item.id,
      kind: item.kind,
      support: item.support,
      reference_id: item.reference_id || null,
      reference_spec_v1: item.reference_spec_v1 || null
    };
    if (item.example_v5) spec.example_v5 = item.example_v5;
    if (item.ending) spec.ending = item.ending;
    if (item.kind === 'transition') {
      spec.transition = item.parameters || null;
      spec.requirements = item.requirements || [];
    } else if (item.kind === 'effect') {
      spec.effect = item.parameters || null;
      spec.limits = item.limits || null;
    } else {
      spec.recommendedTransitions = item.transitions || [];
      spec.recommendedEffects = item.effects || [];
      spec.sequence = item.structure || [];
      spec.rhythm = item.rhythm || '';
    }
    return spec;
  }
  function itemAsGeminiText(item) {
    const sections = [
      item.name + ' [' + item.id + ']',
      'Rodzaj: ' + kindLabel(item.kind),
      'Dostępność: ' + supportLabel(item.support),
      'Opis: ' + (item.summary || ''),
      item.goal ? 'Cel: ' + item.goal : '',
      item.visual ? 'Wygląd i ruch: ' + item.visual : '',
      item.use ? 'Kiedy używać: ' + item.use : '',
      item.bestFor?.length ? 'Najlepsze dla: ' + item.bestFor.join(', ') : '',
      item.avoid?.length ? 'Unikaj, gdy: ' + item.avoid.join('; ') : '',
      item.structure?.length ? 'Struktura: ' + item.structure.map((x, i) => (i + 1) + '. ' + x).join('\n') : '',
      item.rhythm ? 'Rytm: ' + item.rhythm : '',
      item.restraint ? 'Zasada umiaru: ' + item.restraint : '',
      item.requirements?.length ? 'Warunki: ' + item.requirements.join('; ') : '',
      item.gemini ? 'Instrukcja dla reżysera AI: ' + item.gemini : '',
      item.reference_id ? 'Źródło referencyjne: ' + item.reference_id + ' · ' + (item.reference_time_label || '') + ' · pewność: ' + (item.reference_confidence || 'nieokreślona') : '',
      item.reference_analysis ? 'Pełna analiza referencji: ' + JSON.stringify(item.reference_analysis, null, 2) : '',
      item.example_v5 ? 'Przykładowy efekt w v5: ' + JSON.stringify(item.example_v5, null, 2) : '',
      item.ending ? 'Sugerowany ending: ' + JSON.stringify(item.ending) : '',
      'Specyfikacja techniczna: ' + JSON.stringify(renderSpec(item))
    ];
    return sections.filter(Boolean).join('\n\n');
  }
  function appendReferenceAnalysis(host, item) {
    const ref = item.reference_analysis;
    if (!ref || typeof ref !== 'object') return;
    host.append(make('h4', 'library-detail-heading', 'Analiza filmu referencyjnego'));
    const timing = [item.reference_id, item.reference_time_label].filter(Boolean).join(' · ');
    appendParagraph(host, 'ID i timecode', timing);
    if (item.reference_confidence) appendParagraph(host, 'Pewność obserwacji', item.reference_confidence);
    const labels = {
      observation: 'Co widać',
      technical_inference: 'Wniosek techniczny',
      before: 'Przed efektem',
      during: 'W trakcie',
      after: 'Po efekcie',
      motion: 'Ruch i kierunek',
      geometry: 'Skala, pozycja i geometria',
      layers: 'Warstwy i przezroczystość',
      blur_color_exposure: 'Blur, kolor i ekspozycja',
      masking: 'Maska / zasłonięcie',
      duration: 'Czas trwania',
      easing_keyframes: 'Easing / keyframes',
      music_sync: 'Synchronizacja z muzyką',
      source_requirements: 'Wymagania źródłowe',
      use_when: 'Kiedy używać',
      avoid_when: 'Kiedy unikać',
      reproduce: 'Jak odtworzyć',
      parameters: 'Parametry do testowania',
      confidence: 'Poziom pewności'
    };
    for (const [key, label] of Object.entries(labels)) {
      if (ref[key]) appendParagraph(host, label, ref[key]);
    }
  }
  function renderDetail() {
    const host = $('libraryDetail');
    if (!host) return;
    window.EDIT_STUDIO_LIBRARY_PREVIEW?.destroy();
    host.replaceChildren();
    const item = allItems().find(x => x.id === activeItemId);
    if (!item) {
      host.append(make('div', 'library-detail-placeholder', 'Wybierz pozycję z biblioteki, aby zobaczyć pełny opis, warunki użycia i parametry dla Gemini.'));
      return;
    }
    host.append(make('div', 'library-detail-kicker', kindLabel(item.kind) + ' · ' + (item.category || '')));
    host.append(make('h3', 'library-detail-title', item.name));
    host.append(make('p', 'library-detail-copy', item.summary || ''));
    const status = make('div', 'library-detail-status', supportLabel(item.support));
    host.append(status);
    if (window.EDIT_STUDIO_LIBRARY_PREVIEW) window.EDIT_STUDIO_LIBRARY_PREVIEW.mount(host, item);
    appendParagraph(host, 'Cel', item.goal);
    appendParagraph(host, 'Jak wygląda / działa', item.visual);
    appendParagraph(host, 'Kiedy używać', item.use);
    appendList(host, 'Najlepsze zastosowania', item.bestFor);
    appendList(host, 'Kiedy unikać', item.avoid);
    appendList(host, 'Przebieg montażu', item.structure);
    appendParagraph(host, 'Rytm i timing', item.rhythm);
    appendParagraph(host, 'Umiar', item.restraint);
    appendList(host, 'Warunki techniczne', item.requirements);
    appendReferenceAnalysis(host, item);
    appendParagraph(host, 'Ważne dla Gemini', item.gemini || item.implementation);
    const specTitle = make('h4', 'library-detail-heading', 'Specyfikacja dla EDIT STUDIO');
    const pre = make('pre', 'library-spec-code', JSON.stringify(renderSpec(item), null, 2));
    host.append(specTitle, pre);
    const actions = make('div', 'library-detail-actions');
    const save = make('button', 'library-action primary', savedIds.has(item.id) ? 'Usuń z kolekcji' : 'Zapisz w mojej kolekcji');
    save.type = 'button';
    save.addEventListener('click', () => {
      if (savedIds.has(item.id)) savedIds.delete(item.id); else savedIds.add(item.id);
      persistSaved();
      renderCards();
      renderDetail();
      updateSavedCount();
      setMessage(savedIds.has(item.id) ? 'Dodano do Twojej kolekcji.' : 'Usunięto z Twojej kolekcji.', 'success');
    });
    const copy = make('button', 'library-action', 'Kopiuj opis dla Gemini');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(itemAsGeminiText(item));
        setMessage('Skopiowano pełny opis i specyfikację techniczną.', 'success');
      } catch (_) {
        const area = document.createElement('textarea');
        area.value = itemAsGeminiText(item);
        area.style.position = 'fixed'; area.style.opacity = '0';
        document.body.append(area); area.select();
        const ok = document.execCommand('copy'); area.remove();
        setMessage(ok ? 'Skopiowano opis dla Gemini.' : 'Schowek jest niedostępny w tej przeglądarce.', ok ? 'success' : 'error');
      }
    });
    actions.append(save, copy);
    host.append(actions);
  }
  function updateSavedCount() {
    const count = $('librarySavedCount');
    if (count) count.textContent = String(savedIds.size);
  }
  function init() {
    const search = $('librarySearch');
    if (search) search.addEventListener('input', () => { searchText = search.value || ''; renderCards(); });
    renderFilters();
    fetch('./data/edit-library.json', { cache: 'no-cache' })
      .then(response => { if (!response.ok) throw new Error('HTTP ' + response.status); return response.json(); })
      .then(data => {
        if (data?.schema !== 'edit-studio-library' || !Array.isArray(data.items)) throw new Error('Nieprawidłowy katalog.');
        library = data;
        $('libraryPrinciples')?.replaceChildren(...(data.principles || []).map(p => {
          const card = make('div', 'library-principle');
          card.append(make('strong', '', p.title), make('p', '', p.description));
          return card;
        }));
        renderCards();
        activeItemId = data.items[0]?.id || null;
        renderCards();
        renderDetail();
        updateSavedCount();
        setMessage('Wczytano ' + data.items.length + ' pozycji. Biblioteka działa lokalnie w przeglądarce.', 'success');
      })
      .catch(error => {
        setMessage('Nie udało się wczytać biblioteki: ' + error.message, 'error');
        $('libraryGrid')?.replaceChildren(make('div', 'library-empty', 'Odśwież stronę. Jeśli problem wróci, zgłoś błąd ładowania katalogu.'));
      });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();