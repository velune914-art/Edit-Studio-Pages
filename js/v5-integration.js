
/* EDIT STUDIO v5.0 integrated runtime patch */
let canonicalPlan = null;
const promptSnapshotManager = window.EDIT_STUDIO_PROMPT_SNAPSHOT.createManager();
let promptCreationToken = 0;
let esSourceCutMapCache = null;
let esSourceCutMapCacheKey = '';
let esSourceCutMapCacheFile = null;
let compiledPlan = null;
let trackingFramesByClip = new Map();
let trackingWarnings = [];
let esSourceWidth = 0;
let esSourceHeight = 0;
let compositionWarnings = [];
let compositionProbeCanvas = null;
let compositionProbeContext = null;
let renderDiagnostics = null;
let lastRenderReport = null;
let previewAudioContext = null;
let previewAudioSource = null;
let previewAudioGain = null;
let previewAudioStartAt = 0;
let lastAudioLimiterGainDb = 0;
let previewAudioTimelineStart = 0;
let previewFrameBusy = false;
// Mobile preview uses a bounded low-resolution frame cache, separate from export frames.
let previewFrameBlobs = new Map();
let previewFrameBytes = 0;
let previewFrameReady = false;
let previewFramePromise = null;
let previewFrameVersion = 0;
let previewFrameStride = 2;
let previewMode = true;
const PREVIEW_FRAME_MAX_BYTES = 48 * 1024 * 1024;
const PREVIEW_FRAME_MAX_WIDTH = 360;
const PREVIEW_TARGET_FPS = 20;
let previewFrameIndices = [];
let previewCacheFallback = false;
let previewSeekRaf = 0;
let previewSeekBusy = false;
let previewSeekPending = null;

const ES_FIELD_STATUS = {
  source_observations: 'advisory',
  music_analysis: 'advisory',
  audio_measurements: 'executable_readonly',
  director_decisions: 'advisory',
  render_plan: 'executable',
  validation_report: 'advisory'
};

function esClone(value) { return JSON.parse(JSON.stringify(value)); }
function esFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) esFreeze(value[key]);
  return value;
}
function esFinite(v) { return typeof v === 'number' && Number.isFinite(v); }
function esPrettyErrors(validation) {
  return (validation?.errors || []).map(e => typeof e === 'string' ? e : ((e.path ? e.path + ': ' : '') + e.message));
}
function esPrettyWarnings(validation) {
  return (validation?.warnings || []).map(w => typeof w === 'string' ? w : ((w.path ? w.path + ': ' : '') + w.message));
}

async function getLocalAudioMeasurements(onProgress = null) {
  if (!audioFile) throw new Error('Najpierw wybierz lokalny plik audio.');
  const a = await ensureAudioDiagnostics(onProgress);
  if (!decodedAudioCache || !Number.isInteger(decodedAudioCache.sampleRate)) {
    throw new Error('Nie udało się potwierdzić lokalnych pomiarów audio.');
  }
  const out = {
    analysed_duration: Number(a.analysedDuration || Math.min(decodedAudioCache.duration, 120)),
    source_sample_rate: Number(decodedAudioCache.sampleRate),
    beats: Array.isArray(a.beats) ? a.beats.map(Number).filter(Number.isFinite).sort((x, y) => x - y) : [],
    half_beats: Array.isArray(a.halfBeats) ? a.halfBeats.map(Number).filter(Number.isFinite).sort((x, y) => x - y) : [],
    transients: Array.isArray(a.strongTransients) ? a.strongTransients.map(x => ({ time: Number(x.time), strength: Number(x.strength) })).filter(x => esFinite(x.time) && esFinite(x.strength)).sort((x, y) => x.time - y.time) : [],
    energy_curve: Array.isArray(a.energyCurve) ? a.energyCurve.map(x => ({ time: Number(x.time), mean: Number(x.mean), peak: Number(x.peak) })).filter(x => esFinite(x.time) && esFinite(x.mean) && esFinite(x.peak)).sort((x, y) => x.time - y.time) : []
  };
  if (esFinite(a.bpm) && a.bpm > 0) out.bpm = a.bpm;
  if (esFinite(a.tempoConfidence)) out.tempo_confidence = a.tempoConfidence;
  if (esFinite(a.beatPeriod) && a.beatPeriod > 0) out.beat_period = a.beatPeriod;
  if (esFinite(a.beatPhase) && a.beatPhase >= 0) out.beat_phase = a.beatPhase;
  return out;
}

function esCanonicalRoot(renderPlan, audioMeasurements, extras = {}) {
  return {
    schema: 'edit-studio-plan',
    version: 5,
    field_status: { ...ES_FIELD_STATUS },
    source_observations: extras.source_observations || { scenes: [] },
    music_analysis: extras.music_analysis || {},
    audio_measurements: audioMeasurements,
    director_decisions: extras.director_decisions || {
      version: 1,
      narrative: { structure: [], duration_target: Number(renderPlan.output.duration) },
      shots: [],
      notes: []
    },
    render_plan: renderPlan
  };
}

function esNormalizeLegacyV4(input, audioMeasurements) {
  const p = esClone(input);
  const oldOutput = p.output || {};
  const oldClips = Array.isArray(p.clips) ? p.clips : [];
  if (!oldClips.length) throw new Error('Plan v4 nie zawiera żadnych klipów.');
  const output = {
    width: [720, 1080].includes(Number(oldOutput.width)) ? Number(oldOutput.width) : 720,
    height: [720, 1080].includes(Number(oldOutput.width)) ? Number(oldOutput.height) || Math.round(Number(oldOutput.width) * 16 / 9) : 1280,
    fps: [30, 60].includes(Number(oldOutput.fps)) ? Number(oldOutput.fps) : 30,
    duration: Math.max(Number(oldOutput.duration) || 0, ...oldClips.map(c => Number(c.timeline_end) || 0)),
    audio_sample_rate: Number(audioMeasurements.source_sample_rate),
    fit: ['cover', 'contain'].includes(oldOutput.fit) ? oldOutput.fit : 'cover',
    fastStart: false
  };
  output.height = output.width === 1080 ? 1920 : 1280;
  const clips = oldClips.map((c, i) => {
    const clip = {
      id: String(c.id || ('legacy_clip_' + (i + 1))),
      source_start: Number(c.source_start),
      source_end: Number(c.source_end),
      timeline_start: Number(c.timeline_start),
      timeline_end: Number(c.timeline_end),
      layer: Number(c.layer) === 1 ? 1 : 0,
      fit: ['cover', 'contain'].includes(c.fit) ? c.fit : output.fit,
      effects: Array.isArray(c.effects) ? esClone(c.effects) : []
    };
    // v3.2/v4 center-point tracking (x/y/zoom) is not convertible to BBox without inventing width/height.
    if (c.camera_tracking && c.camera_tracking.enabled !== false) {
      legacyTrackingNotes.push('Klip ' + clip.id + ': stary tracking x/y/zoom został wyłączony przy migracji. Brakuje BBox x/y/w/h; nie dopisano wymyślonych wymiarów.');
    }
    if (c.camera_tracking) clip.camera_tracking = { enabled: false };
    return clip;
  });
  // Assign two separate layers deterministically for legacy overlapping clips, retaining chronological stacking.
  const ordered = clips.slice().sort((a, b) => a.timeline_start - b.timeline_start || a.timeline_end - b.timeline_end || a.id.localeCompare(b.id));
  const assigned = [];
  for (const clip of ordered) {
    const active = assigned.filter(prev => prev.timeline_start < clip.timeline_end - 1e-6 && clip.timeline_start < prev.timeline_end - 1e-6);
    if (active.length > 1) throw new Error('Migracja v4: więcej niż dwa klipy nakładają się równocześnie w okolicy ' + clip.id + '. Plan wymaga ręcznego rozdzielenia warstw.');
    if (active.length === 1) clip.layer = active[0].layer === 0 ? 1 : 0;
    else clip.layer = Number(clip.layer) === 1 ? 1 : 0;
    assigned.push(clip);
  }
  const transitions = (Array.isArray(p.transitions) ? p.transitions : []).map(t => {
    const out = {
      from_clip: String(t.from_clip), to_clip: String(t.to_clip), type: String(t.type),
      start: Number(t.start), duration: Number(t.duration)
    };
    if (t.params && typeof t.params === 'object' && !Array.isArray(t.params)) out.params = esClone(t.params);
    return out;
  });
  const gaps = [];
  // Preserve v4's implicit black uncovered ranges by making them explicit v5 black gaps.
  const intervals = clips.map(c => [c.timeline_start, c.timeline_end]).sort((a, b) => a[0] - b[0]);
  let covered = 0;
  for (const [start, end] of intervals) {
    if (start > covered + 1e-6) gaps.push({ start: covered, duration: start - covered, fill: 'black' });
    covered = Math.max(covered, end);
  }
  if (output.duration > covered + 1e-6) gaps.push({ start: covered, duration: output.duration - covered, fill: 'black' });
  const oldMusic = p.music || {};
  const music = {
    source_start: Number.isFinite(Number(oldMusic.source_start)) ? Number(oldMusic.source_start) : 0,
    source_end: Number.isFinite(Number(oldMusic.source_end)) ? Number(oldMusic.source_end) : Number(audioDuration || audioMeasurements.analysed_duration),
    offset: Number.isFinite(Number(oldMusic.offset)) ? Number(oldMusic.offset) : 0,
    volume: Number.isFinite(Number(oldMusic.volume)) ? Math.max(0, Math.min(1, Number(oldMusic.volume))) : 0.95,
    fade_in: Number.isFinite(Number(oldMusic.fade_in)) ? Math.max(0, Number(oldMusic.fade_in)) : 0,
    fade_out: Number.isFinite(Number(oldMusic.fade_out)) ? Math.max(0, Number(oldMusic.fade_out)) : 0,
    sync_to_beats: Boolean(oldMusic.sync_to_beats)
  };
  const notes = [];
  if (Array.isArray(p.notes)) notes.push(...p.notes.map(String));
  if (p.project?.style_direction) notes.push('Legacy style direction: ' + String(p.project.style_direction));
  notes.push('Plan v4 zmigrowany jawnie do render_plan v5. Nieznane/nieprzenoszalne pola zachowano w notatkach lub zgłoszono.');
  notes.push(...legacyTrackingNotes);
  const renderPlan = { output, clips, transitions, gaps, music };
  const director = {
    version: 1,
    narrative: { structure: ['hook', 'build', 'climax', 'payoff', 'ending'], duration_target: output.duration, rationale: 'Struktura narracyjna odziedziczona z planu legacy; wymaga oceny użytkownika.' },
    shots: [],
    notes
  };
  return esCanonicalRoot(renderPlan, audioMeasurements, {
    source_observations: { scenes: [] },
    music_analysis: {},
    director_decisions: director
  });
}
let legacyTrackingNotes = [];

function esIsCompleteObservationObject(value, scene) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.id !== 'string' || !value.id.trim() || typeof value.type !== 'string' || !value.type.trim()) return false;
  if (!Array.isArray(value.bbox_keyframes) || !value.bbox_keyframes.length) return false;
  return value.bbox_keyframes.every(k => {
    const b = k?.bbox;
    return esFinite(k?.source_time) && k.source_time >= Number(scene.source_start) && k.source_time <= Number(scene.source_end) &&
      b && [b.x,b.y,b.w,b.h].every(esFinite) && b.x >= 0 && b.y >= 0 && b.w > 0 && b.h > 0 && b.x + b.w <= 1 + 1e-6 && b.y + b.h <= 1 + 1e-6 &&
      esFinite(k.confidence) && k.confidence >= 0 && k.confidence <= 1;
  });
}

// Import-only adapter for advisory observations. It never invents BBox data or
// modifies the executable render_plan. Every repair is retained in the report.
function esNormalizeV5AdvisoryObservations(plan) {
  const changes = [], warnings = [];
  const block = plan?.source_observations;
  if (!block || typeof block !== 'object' || Array.isArray(block) || !Array.isArray(block.scenes)) return { changes, warnings };
  block.scenes.forEach((scene, index) => {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return;
    const path = `source_observations.scenes[${index}]`;
    if (!Array.isArray(scene.objects)) {
      const single = scene.objects;
      const keySubjects = Array.isArray(scene.key_subjects) ? scene.key_subjects : [];
      if (single && esIsCompleteObservationObject(single, scene)) {
        scene.objects = [esClone(single)];
        changes.push({ path: path + '.objects', action: 'wrapped_single_valid_object', detail: 'Pojedynczy obiekt z kompletnymi BBox keyframes opakowano w tablicę.' });
        warnings.push(`Scena ${index + 1}: pojedynczy obiekt z kompletnym BBox został opakowany w tablicę objects.`);
      } else if (keySubjects.length && keySubjects.every(item => esIsCompleteObservationObject(item, scene))) {
        if ('objects' in scene) scene.objects_legacy = esClone(single);
        scene.objects = esClone(keySubjects);
        changes.push({ path: path + '.objects', action: 'mapped_key_subjects_with_valid_bbox', detail: 'key_subjects zawierało kompletne obiekty i prawdziwe BBox keyframes; przeniesiono je do objects.' });
        warnings.push(`Scena ${index + 1}: kompletne obiekty z key_subjects przeniesiono do objects.`);
      } else {
        if ('objects' in scene) scene.objects_legacy = esClone(single);
        scene.objects = [];
        changes.push({ path: path + '.objects', action: 'created_empty_array', detail: 'Brak kompletnej tablicy obiektów; dodano [] bez tworzenia fikcyjnych obiektów ani BBox.' });
        warnings.push(`Scena ${index + 1}: brakowało poprawnej tablicy objects, więc ustawiono []. key_subjects zachowano, ale nie zamieniono ich na tracking bez kompletnych BBox.`);
      }
    }
    if ('motion' in scene) {
      const raw = scene.motion;
      if (esFinite(raw) && raw >= 0 && raw <= 1) {
        // Already conforms to the v5 numeric metric.
      } else if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw)) && Number(raw) >= 0 && Number(raw) <= 1) {
        scene.motion = Number(raw);
        changes.push({ path: path + '.motion', action: 'coerced_numeric_string', detail: 'Tekstowa liczba w zakresie 0..1 została zamieniona na number.' });
        warnings.push(`Scena ${index + 1}: tekstową wartość motion zamieniono na liczbę z zakresu 0..1.`);
      } else {
        if (typeof raw === 'string') {
          if ('motion_description' in scene) scene.motion_original = raw;
          else scene.motion_description = raw;
        } else {
          if ('motion_original' in scene) scene.motion_description = String(raw);
          else scene.motion_original = esClone(raw);
        }
        delete scene.motion;
        changes.push({ path: path + '.motion', action: 'preserved_as_advisory_description', detail: 'Nienumeryczna lub poza zakresem wartość motion została zachowana osobno; pole metryczne motion usunięto z kanonicznej kopii.' });
        warnings.push(`Scena ${index + 1}: opisową wartość motion zachowano osobno; metryka motion w v5 musi być liczbą 0..1.`);
      }
    }
  });
  return { changes, warnings };
}

// Import adapter for a common Gemini v5-shaped dialect which uses descriptive names
// (sections.name, clips.start/end, transition *_clip_id, effect params at root).
// It converts only known aliases to the canonical MASTER v5 contract. Advisory source
// descriptions are retained under music_analysis.anchors.imported_metadata / notes.
function esNormalizeGeminiDialectV5(plan, audioMeasurements) {
  const changes = [], warnings = [];
  const record = (path, action, detail) => changes.push({ path, action, detail });
  const rp = plan?.render_plan;
  if (!rp || typeof rp !== 'object' || Array.isArray(rp)) return { changes, warnings };

  // 1) Scene actions: the MASTER contract expects string[], while Gemini often writes prose.
  const scenes = Array.isArray(plan.source_observations?.scenes) ? plan.source_observations.scenes : [];
  scenes.forEach((scene, i) => {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) return;
    if (typeof scene.actions === 'string') {
      const raw = scene.actions.trim();
      scene.actions = raw ? [raw] : [];
      record(`source_observations.scenes[${i}].actions`, 'wrapped_prose_in_string_array', 'Opis akcji zachowano jako jeden element tablicy actions.');
    }
  });

  // 2) Music sections: descriptive name/energy/description -> canonical enum + metadata.
  if (plan.music_analysis && typeof plan.music_analysis === 'object' && !Array.isArray(plan.music_analysis)) {
    const ma = plan.music_analysis;
    const anchors = ma.anchors && typeof ma.anchors === 'object' && !Array.isArray(ma.anchors) ? ma.anchors : {};
    if (Array.isArray(ma.anchors)) {
      anchors.suggested = esClone(ma.anchors);
      record('music_analysis.anchors', 'moved_anchor_array_to_anchors_suggested', 'Tablicę anchorów Gemini przeniesiono do anchors.suggested, ponieważ kanoniczne music_analysis.anchors musi być obiektem.');
    }
    const sectionNotes = [];
    const typeMap = {
      intro_hook: 'intro', intro: 'intro', opening: 'intro',
      groove_build: 'build', build: 'build', verse: 'verse',
      peak_climax: 'drop', climax: 'drop', peak: 'drop', drop: 'drop',
      outro_decay: 'outro', outro: 'outro', decay: 'outro',
      breakdown: 'breakdown', chorus: 'chorus', bridge: 'bridge'
    };
    if (Array.isArray(ma.sections)) {
      const duration = Number(audioMeasurements?.analysed_duration);
      const canonical = [];
      ma.sections.forEach((section, i) => {
        if (!section || typeof section !== 'object' || Array.isArray(section)) return;
        const rawName = typeof section.name === 'string' ? section.name : (typeof section.type === 'string' ? section.type : 'other');
        const normalizedName = String(rawName).trim().toLowerCase().replace(/[\s-]+/g, '_');
        const type = typeMap[normalizedName] || (['intro','build','drop','breakdown','outro','verse','chorus','bridge','other'].includes(normalizedName) ? normalizedName : 'other');
        const start = Number(section.start), rawEnd = Number(section.end);
        if (!Number.isFinite(start) || !Number.isFinite(rawEnd) || start < 0 || rawEnd <= start) {
          sectionNotes.push({ index: i, original: esClone(section), status: 'not_mapped_invalid_range' });
          record(`music_analysis.sections[${i}]`, 'preserved_invalid_section_as_metadata', 'Sekcja bez poprawnego zakresu nie została przekazana walidatorowi; oryginał zachowano w metadanych.');
          return;
        }
        let end = rawEnd;
        let clipped = false;
        if (Number.isFinite(duration) && duration > 0 && end > duration) { end = duration; clipped = true; }
        if (end <= start) {
          sectionNotes.push({ index: i, original: esClone(section), status: 'outside_local_audio_range' });
          record(`music_analysis.sections[${i}]`, 'preserved_out_of_range_section_as_metadata', 'Sekcja wypadająca całkowicie poza lokalnym audio została zachowana poza aktywną mapą sekcji.');
          warnings.push(`Sekcja muzyczna ${i + 1} wypada poza zmierzoną długość audio i pozostaje wyłącznie w metadanych.`);
          return;
        }
        canonical.push({ type, start, end });
        const meta = {};
        if (rawName) meta.name = rawName;
        if ('energy' in section) meta.energy = esClone(section.energy);
        if ('description' in section) meta.description = esClone(section.description);
        if (clipped) meta.original_end = rawEnd;
        if (Object.keys(meta).length) sectionNotes.push({ index: i, type, ...meta });
        if ('name' in section || 'energy' in section || 'description' in section || clipped) {
          record(`music_analysis.sections[${i}]`, 'mapped_descriptive_section', `Sekcję ${rawName} znormalizowano do type=${type}; dodatkowe opisy zachowano w anchors.imported_section_metadata.`);
        }
        if (clipped) warnings.push(`Koniec sekcji muzycznej ${i + 1} został ograniczony do długości lokalnego audio; pierwotny koniec zachowano w metadanych.`);
      });
      ma.sections = canonical;
    }
    if (Array.isArray(ma.suggested_anchors)) {
      anchors.suggested = esClone(ma.suggested_anchors);
      delete ma.suggested_anchors;
      record('music_analysis.suggested_anchors', 'moved_to_music_analysis_anchors', 'Sugestie Gemini przeniesiono do advisory anchors.suggested.');
    }
    if (sectionNotes.length) anchors.imported_section_metadata = sectionNotes;
    if (Object.keys(anchors).length) ma.anchors = anchors;
  }

  // 3) Clip aliases and effect parameters.
  const output = rp.output && typeof rp.output === 'object' ? rp.output : {};
  const outputFit = output.fit === 'contain' ? 'contain' : 'cover';
  if (Array.isArray(rp.clips)) {
    rp.clips.forEach((clip, i) => {
      if (!clip || typeof clip !== 'object' || Array.isArray(clip)) return;
      const p = `render_plan.clips[${i}]`;
      if (!('timeline_start' in clip) && Number.isFinite(Number(clip.start))) {
        clip.timeline_start = Number(clip.start); delete clip.start;
        record(p + '.start', 'mapped_to_timeline_start', 'Alternatywne pole start przeniesiono do timeline_start.');
      }
      if (!('timeline_end' in clip) && Number.isFinite(Number(clip.end))) {
        clip.timeline_end = Number(clip.end); delete clip.end;
        record(p + '.end', 'mapped_to_timeline_end', 'Alternatywne pole end przeniesiono do timeline_end.');
      }
      if (!('fit' in clip)) { clip.fit = clip.fit || outputFit; record(p + '.fit', 'inherited_output_fit', 'Brakujący fit klipu odziedziczono z output.fit.'); }
      if (!Array.isArray(clip.effects)) clip.effects = [];
      clip.effects = clip.effects.map((effect, j) => {
        if (!effect || typeof effect !== 'object' || Array.isArray(effect)) return effect;
        const ep = `${p}.effects[${j}]`;
        const params = effect.params && typeof effect.params === 'object' && !Array.isArray(effect.params) ? { ...effect.params } : {};
        const type = effect.type;
        const move = (from, to) => {
          if (from in effect && !(to in params)) {
            params[to] = effect[from]; delete effect[from];
            record(ep + '.' + from, 'moved_to_params_' + to, 'Parametr efektu przeniesiono do params.');
          }
          if (from !== to && from in params && !(to in params)) {
            params[to] = params[from]; delete params[from];
            record(ep + '.params.' + from, 'renamed_params_' + from + '_to_' + to, 'Alias parametru wewnątrz params znormalizowano.');
          }
        };
        move('from', 'from'); move('to', 'to');
        if (type === 'flash') move('intensity', 'opacity');
        else if (type === 'shake') move('intensity', 'intensity');
        else if (type === 'vignette') move('intensity', 'amount');
        else if (type === 'zoom') move('intensity', 'amount');
        else move('intensity', 'amount');
        if (['contrast','saturation','brightness','blur','glitch','monochrome'].includes(type)) move('value', 'amount');
        // Any other effect-specific root settings are moved to params, not discarded.
        for (const key of Object.keys(effect)) {
          if (!['type','start','end','params'].includes(key)) {
            if (!(key in params)) params[key] = effect[key];
            delete effect[key];
            record(ep + '.' + key, 'moved_to_params_' + key, 'Dodatkowy parametr efektu zachowano w params.');
          }
        }
        if (Object.keys(params).length) effect.params = params;
        return effect;
      });
    });
  }

  // 4) Transition aliases.
  if (Array.isArray(rp.transitions)) {
    rp.transitions.forEach((transition, i) => {
      if (!transition || typeof transition !== 'object' || Array.isArray(transition)) return;
      const p = `render_plan.transitions[${i}]`;
      if (!('from_clip' in transition) && 'from_clip_id' in transition) {
        transition.from_clip = transition.from_clip_id; delete transition.from_clip_id;
        record(p + '.from_clip_id', 'mapped_to_from_clip', 'Referencję klipu źródłowego przejścia znormalizowano.');
      }
      if (!('to_clip' in transition) && 'to_clip_id' in transition) {
        transition.to_clip = transition.to_clip_id; delete transition.to_clip_id;
        record(p + '.to_clip_id', 'mapped_to_to_clip', 'Referencję klipu docelowego przejścia znormalizowano.');
      }
    });
  }

  // 4b) The executable renderer requires each explicit transition to cover the
  // complete overlap. Repair only deterministic excess overlap; preserve the edits
  // and record all timeline/source/effect changes in import_normalization.
  const overlapNormalization = ES_V5.normalizeTransitionOverlaps(plan);
  changes.push(...overlapNormalization.changes);
  warnings.push(...overlapNormalization.warnings);

  // 5) Legacy string ending -> canonical v5 object; compute the actual tail, never invent one.
  if (typeof output.ending === 'string') {
    const rawEnding = output.ending;
    const validTypes = ['hold_last_frame','fade_out','outro','intentional_black'];
    const type = validTypes.includes(rawEnding) ? rawEnding : 'fade_out';
    const clipEnd = (Array.isArray(rp.clips) ? rp.clips : []).reduce((m,c) => Math.max(m, Number(c?.timeline_end ?? c?.end) || 0), 0);
    const gapEnd = (Array.isArray(rp.gaps) ? rp.gaps : []).reduce((m,g) => Math.max(m, (Number(g?.start)||0) + (Number(g?.duration)||0)), 0);
    const contentEnd = Math.max(clipEnd, gapEnd);
    const tail = Math.max(0, (Number(output.duration)||0) - contentEnd);
    if (type === 'outro') {
      const last = (Array.isArray(rp.clips) ? rp.clips : []).slice().sort((a,b)=>(Number(b?.timeline_end??b?.end)||0)-(Number(a?.timeline_end??a?.end)||0))[0];
      output.ending = { type, duration: 0, ...(last?.id ? { outro_clip_id: last.id } : {}) };
    } else output.ending = { type, duration: tail, params: { apply_video: true, apply_audio: true } };
    record('render_plan.output.ending', 'converted_string_to_v5_ending_object', 'Tekstowy ending=' + rawEnding + ' zamieniono na obiekt v5 z rzeczywistym ogonem ' + tail.toFixed(6) + ' s.');
    if (type === 'fade_out' && tail <= 1e-3) {
      delete output.ending;
      record('render_plan.output.ending', 'removed_zero_duration_fade', 'Fade_out bez ogona timeline ma czas 0 s, więc został usunięty jako operacja bez efektu.');
      warnings.push('Tekstowy ending fade_out miał czas 0 s i został usunięty jako operacja bez efektu.');
    }
  }

  // 5b) Recompute object-form ending duration from the final executable timeline.
  // This is a derived value: contentEnd is the maximum clip end or explicit gap end.
  if (output.ending && typeof output.ending === 'object' && !Array.isArray(output.ending) &&
      output.ending.type !== 'outro' && typeof output.duration === 'number' && Number.isFinite(output.duration)) {
    const clipEnd = (Array.isArray(rp.clips) ? rp.clips : []).reduce((m,c) => Math.max(m, Number(c?.timeline_end ?? c?.end) || 0), 0);
    const gapEnd = (Array.isArray(rp.gaps) ? rp.gaps : []).reduce((m,g) => Math.max(m, (Number(g?.start)||0) + (Number(g?.duration)||0)), 0);
    const contentEnd = Math.max(clipEnd, gapEnd);
    const tail = Math.max(0, output.duration - contentEnd);
    const previous = output.ending.duration;
    if (typeof previous !== 'number' || !Number.isFinite(previous) || Math.abs(previous - tail) > 1e-6) {
      output.ending.duration = tail;
      record('render_plan.output.ending.duration', 'recomputed_ending_duration_from_timeline',
        'Ending duration przeliczono z ' + String(previous) + ' s na ' + tail.toFixed(6) + ' s na podstawie output.duration - content_end.');
      warnings.push('Ending duration automatycznie dopasowano do rzeczywistego końca klipów i gaps (' + tail.toFixed(3) + ' s).');
    }
  }
  // 6) Director shot aliases. Map scenes to clips by actual source-range intersection.
  const sceneMap = new Map(scenes.filter(s => s && typeof s.id === 'string').map(s => [s.id, s]));
  const clips = Array.isArray(rp.clips) ? rp.clips : [];
  const findRenderClips = (scene, anchorTime) => {
    if (scene && Number.isFinite(Number(scene.source_start)) && Number.isFinite(Number(scene.source_end))) {
      const lo = Math.min(Number(scene.source_start), Number(scene.source_end));
      const hi = Math.max(Number(scene.source_start), Number(scene.source_end));
      const matches = clips.map(c => {
        const a = Math.min(Number(c.source_start), Number(c.source_end));
        const b = Math.max(Number(c.source_start), Number(c.source_end));
        return { c, overlap: Math.max(0, Math.min(hi,b)-Math.max(lo,a)) };
      }).filter(x => x.overlap > 1e-6).sort((a,b) => b.overlap-a.overlap);
      if (matches.length) return [matches[0].c.id];
    }
    if (Number.isFinite(Number(anchorTime))) {
      const t = Number(anchorTime);
      const active = clips.filter(c => Number(c.timeline_start ?? c.start) <= t + 1e-6 && Number(c.timeline_end ?? c.end) > t - 1e-6).sort((a,b)=>(Number(b.layer)||0)-(Number(a.layer)||0));
      if (active.length) return [active[0].id];
      const nearest = clips.slice().sort((a,b)=>Math.min(Math.abs(t-(Number(a.timeline_start??a.start)||0)),Math.abs(t-(Number(a.timeline_end??a.end)||0)))-Math.min(Math.abs(t-(Number(b.timeline_start??b.start)||0)),Math.abs(t-(Number(b.timeline_end??b.end)||0))))[0];
      if (nearest?.id) return [nearest.id];
    }
    return [];
  };
  const director = plan.director_decisions;
  if (director && typeof director === 'object' && !Array.isArray(director) && Array.isArray(director.shots)) {
    const preservedShotFields = [];
    const orphanedShots = [];
    const validClipIds = new Set(clips.filter(c => c && typeof c.id === 'string').map(c => c.id));
    const validSceneIds = new Set(sceneMap.keys());
    const normalizedShots = [];

    director.shots.forEach((shot, i) => {
      if (!shot || typeof shot !== 'object' || Array.isArray(shot)) {
        normalizedShots.push(shot);
        return;
      }

      const original = esClone(shot);
      if (!('observation_id' in shot) && typeof shot.scene_id === 'string') shot.observation_id = shot.scene_id;
      if (!('rationale' in shot) && typeof shot.intent === 'string') shot.rationale = shot.intent;

      const observationId = shot.observation_id || shot.scene_id;
      const rawRefs = Array.isArray(shot.render_clip_ids) ? shot.render_clip_ids : [];
      const validRefs = [...new Set(rawRefs.filter(id => typeof id === 'string' && validClipIds.has(id)))];
      const invalidRefs = rawRefs.filter(id => typeof id !== 'string' || !validClipIds.has(id));
      let resolvedRefs = validRefs;

      // If Gemini supplied only stale IDs (or no IDs), map the source scene to a clip that exists.
      if (!resolvedRefs.length) {
        resolvedRefs = findRenderClips(sceneMap.get(observationId), shot.anchor_time)
          .filter(id => validClipIds.has(id));
      }

      const sceneExists = typeof observationId === 'string' && validSceneIds.has(observationId);
      if (!sceneExists || !resolvedRefs.length) {
        const reason = !sceneExists
          ? 'Brak pasującej sceny source_observations.'
          : 'Scena nie ma odpowiadającego jej klipu w końcowym render_plan (np. czarny ogon endingu).';
        orphanedShots.push({ index: i, original, reason });
        record('director_decisions.shots[' + i + ']', 'archived_unresolvable_advisory_shot',
          'Wpis advisory nie wskazywał istniejącej sceny/klipu; zachowano go w director_decisions.notes, zamiast blokować renderowanie.');
        warnings.push('Ujęcie reżyserskie ' + (i + 1) + ' przeniesiono do notatek: ' + reason);
        return;
      }

      shot.render_clip_ids = resolvedRefs;
      if (invalidRefs.length) {
        record('director_decisions.shots[' + i + '].render_clip_ids', 'removed_dangling_render_clip_refs',
          'Usunięto nieistniejące ID klipów: ' + invalidRefs.map(String).join(', ') + '. Pozostawiono: ' + resolvedRefs.join(', ') + '.');
        warnings.push('Ujęcie reżyserskie ' + (i + 1) + ': usunięto odwołania do nieistniejących klipów.');
      } else if (!rawRefs.length || resolvedRefs.some(id => !rawRefs.includes(id))) {
        record('director_decisions.shots[' + i + '].render_clip_ids', 'mapped_gemini_shot_to_existing_v5_references',
          'Referencje sceny dopasowano do istniejących klipów: ' + resolvedRefs.join(', ') + '.');
      }

      for (const key of ['id','scene_id','anchor_time','intent']) delete shot[key];
      preservedShotFields.push({ index: i, original });
      normalizedShots.push(shot);
    });

    director.shots = normalizedShots;
    if (preservedShotFields.length) {
      director.notes = Array.isArray(director.notes) ? director.notes : [];
      director.notes.push('Metadane oryginalnych wpisów director_decisions.shots zachowano przez importer: ' + JSON.stringify(preservedShotFields));
    }
    if (orphanedShots.length) {
      director.notes = Array.isArray(director.notes) ? director.notes : [];
      director.notes.push('Importer zachował odłączone ujęcia advisory (nie są wykonywane przez renderer): ' + JSON.stringify(orphanedShots));
    }
  }

  return { changes, warnings };
}

function esPrepareImportedPlan(input, audioMeasurements) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Plan musi być obiektem JSON.');
  legacyTrackingNotes = [];
  if (input.version === 4 || (Array.isArray(input.clips) && input.output && !input.render_plan)) {
    const migrated = esNormalizeLegacyV4(input, audioMeasurements);
    return { plan: migrated, migrated: true, warnings: ['Wykonano jawny adapter JSON v4 → v5. Stare camera_tracking x/y/zoom wyłączono, ponieważ nie ma wiarygodnych wymiarów BBox.'] };
  }
  if (input.version !== 5 || !input.render_plan) throw new Error('Obsługiwane są plany EDIT STUDIO v5 oraz jawnie migrowane plany v4.');
  let copied = esClone(input);
  // Local audio measurements are read-only and authoritative; never accept Gemini-supplied values here.
  copied.audio_measurements = audioMeasurements;
  if (!copied.field_status) copied.field_status = { ...ES_FIELD_STATUS };
  if (!copied.source_observations) copied.source_observations = { scenes: [] };
  if (!copied.music_analysis) copied.music_analysis = {};
  if (!copied.director_decisions) copied.director_decisions = { version: 1, narrative: { structure: [], duration_target: Number(copied.render_plan?.output?.duration) || 1 }, shots: [], notes: [] };
  if (copied.validation_report) delete copied.validation_report; // Imported QA is advisory and never trusted as local evidence.
  const schemaNormalization = ES_V5.normalizePlan(copied, { profile: window.EDIT_STUDIO_TWO_STAGE_MODE === true ? 'create_edit_high_impact' : 'create_edit_clean' });
  copied = schemaNormalization.plan;
  const advisoryNormalization = esNormalizeV5AdvisoryObservations(copied);
  const dialectNormalization = esNormalizeGeminiDialectV5(copied, audioMeasurements);
  const allChanges = [...schemaNormalization.changes, ...advisoryNormalization.changes, ...dialectNormalization.changes];
  const allWarnings = [...schemaNormalization.warnings, ...advisoryNormalization.warnings, ...dialectNormalization.warnings];
  if (allChanges.length) {
    copied.validation_report = { technical: { import_normalization: allChanges } };
  }
  return {
    plan: copied,
    migrated: false,
    warnings: [
      'Lokalne audio_measurements zostały zastąpione analizą rzeczywistego pliku audio.',
      'Importowany validation_report nie jest traktowany jako dowód QA.',
      ...allWarnings
    ]
  };
}

function esValidateCreateEditPolicy(p) {
  const errors = [];
  const rp = p?.render_plan;
  if (!rp || typeof rp !== 'object') return errors;
  const highImpactProfile = window.EDIT_STUDIO_TWO_STAGE_MODE === true;

  if (!highImpactProfile && Array.isArray(rp.transitions) && rp.transitions.length) {
    errors.push('render_plan.transitions: Profil clean-cut dopuszcza wyłącznie zwykłe cięcia; transitions musi być [].');
  }
  if (!highImpactProfile && Array.isArray(rp.gaps) && rp.gaps.length) {
    errors.push('render_plan.gaps: Profil clean-cut nie dopuszcza przerw; gaps musi być [].');
  }

  const clips = Array.isArray(rp.clips) ? rp.clips : [];
  clips.forEach((clip, i) => {
    if (!highImpactProfile && Array.isArray(clip?.effects) && clip.effects.length) {
      errors.push('render_plan.clips[' + i + '].effects: Efekty są wyłączone w profilu clean-cut.');
    }
    if (clip?.camera_tracking?.enabled) {
      errors.push('render_plan.clips[' + i + '].camera_tracking: Tracking pozostaje wyłączony w tym profilu.');
    }
  });

  for (let i = 0; i < clips.length; i++) for (let j = i + 1; j < clips.length; j++) {
    const a = clips[i], b = clips[j];
    if (![a?.timeline_start, a?.timeline_end, b?.timeline_start, b?.timeline_end].every(Number.isFinite)) continue;
    const overlap = Math.min(a.timeline_end, b.timeline_end) - Math.max(a.timeline_start, b.timeline_start);
    if (overlap <= 1e-6) continue;
    if (!highImpactProfile) {
      errors.push('render_plan.clips: Klipy ' + (a.id || i + 1) + ' i ' + (b.id || j + 1) + ' nakładają się o ' + overlap.toFixed(3) + ' s; profil clean-cut wymaga styku bez overlapu.');
      continue;
    }
    const hasTransition = (Array.isArray(rp.transitions) ? rp.transitions : []).some(transition =>
      (String(transition?.from_clip) === String(a.id) && String(transition?.to_clip) === String(b.id)) ||
      (String(transition?.from_clip) === String(b.id) && String(transition?.to_clip) === String(a.id))
    );
    if (!hasTransition) {
      errors.push('render_plan.clips: Overlap klipów ' + (a.id || i + 1) + ' i ' + (b.id || j + 1) + ' nie ma jawnego transition V5.');
    }
  }
  return errors;
}

function validatePlan(p) {
  const result = ES_V5.validatePlan(p, {
    videoDuration: esFinite(videoDuration) && videoDuration > 0 ? videoDuration : null,
    audioDuration: esFinite(audioDuration) && audioDuration > 0 ? audioDuration : null
  });
  const errors = [...esPrettyErrors(result), ...esValidateCreateEditPolicy(p)];
  return { errors, warnings: esPrettyWarnings(result), raw: result };
}

function esBuildSchedule(timeline, renderPlan) {
  const fps = timeline.fps;
  const totalFrames = timeline.totalFrames;
  // compiledPlan must never hold references into the mutable imported plan. Freeze only private snapshots.
  const clipById = new Map(renderPlan.clips.map(c => [c.id, esClone(c)]));
  const transitionCopies = esClone(renderPlan.transitions || []);
  const schedule = new Array(totalFrames);
  let spanIndex = 0;
  for (let frame = 0; frame < totalFrames; frame++) {
    const t = frame / fps;
    while (spanIndex < timeline.spans.length && frame >= timeline.spans[spanIndex].frameEndExclusive) spanIndex++;
    const span = timeline.spans[spanIndex];
    if (!span || frame < span.frameStart || frame >= span.frameEndExclusive) {
      schedule[frame] = { t, kind: 'black', active: [], transition: null, frameIndex: frame };
      continue;
    }    if (span.kind === 'gap') {
      if (span.fill === 'black') schedule[frame] = { t, kind: 'black', active: [], transition: null, frameIndex: frame, span };
      else if (span.fill === 'hold_last_frame') schedule[frame] = { t, kind: 'hold', active: [], transition: null, frameIndex: frame, holdFrame: Math.max(0, span.frameStart - 1), span };
      else {
        const clip = clipById.get(span.sourceClipId);
        schedule[frame] = { t, kind: 'clip', active: clip ? [{ clip, sourceTime: span.sourceTime }] : [], transition: null, frameIndex: frame, freezeGap: true, span };
      }
      continue;
    }
    if (span.kind === 'ending_black') {
      schedule[frame] = { t, kind: 'black', active: [], transition: null, frameIndex: frame, ending: span };
      continue;
    }
    if (span.kind === 'ending_hold') {
      const p = span.frameCount <= 1 ? 1 : (frame - span.frameStart) / Math.max(1, span.frameCount - 1);
      schedule[frame] = {
        t, kind: 'hold', active: [], transition: null, frameIndex: frame,
        holdFrame: Math.max(0, span.frameStart - 1),
        fadeAlpha: span.endingType === 'fade_out' && span.applyVideo ? Math.max(0, Math.min(1, p)) : 0,
        ending: span
      };
      continue;
    }
    const active = span.clips.map(entry => {
      const clip = clipById.get(entry.id);
      return clip ? { clip, sourceTime: ES_V5.getSourceTime(clip, t - clip.timeline_start) } : null;
    }).filter(Boolean);
    let transition = null;
    if (span.kind === 'transition' && span.transition) {
      transition = transitionCopies.find(tr => tr.from_clip === span.transition.fromClip && tr.to_clip === span.transition.toClip) ||
        transitionCopies.find(tr => tr.from_clip === span.transition.toClip && tr.to_clip === span.transition.fromClip) || null;
    }
    schedule[frame] = { t, kind: span.kind, active, transition, frameIndex: frame, span };
  }
  return schedule;
}

async function compileCanonicalPlan(candidate) {
  if (!candidate?.render_plan) throw new Error('Brak canonical render_plan v5.');
  // Re-run the import-safe timing normalizer when compiling saved/reopened projects.
  // Already-canonical plans are unchanged; legacy saved plans receive the same repair.
  const overlapNormalization = ES_V5.normalizeTransitionOverlaps(candidate);
  if (overlapNormalization.changes.length) {
    candidate.validation_report = candidate.validation_report && typeof candidate.validation_report === 'object'
      ? candidate.validation_report : {};
    candidate.validation_report.technical = candidate.validation_report.technical && typeof candidate.validation_report.technical === 'object'
      ? candidate.validation_report.technical : {};
    const previous = Array.isArray(candidate.validation_report.technical.import_normalization)
      ? candidate.validation_report.technical.import_normalization : [];
    candidate.validation_report.technical.import_normalization = [...previous, ...overlapNormalization.changes];
  }
  const rawValidation = ES_V5.validatePlan(candidate, {
    videoDuration: esFinite(videoDuration) && videoDuration > 0 ? videoDuration : null,
    audioDuration: esFinite(audioDuration) && audioDuration > 0 ? audioDuration : null
  });
  const policyErrors = esValidateCreateEditPolicy(candidate);
  if (rawValidation.errors.length || policyErrors.length) {
    const error = new Error('Plan v5 nie przeszedł walidacji.');
    error.validation = rawValidation;
    error.policyErrors = policyErrors;
    throw error;
  }
  const timeline = ES_V5.compileTimeline(candidate, {
    videoDuration: esFinite(videoDuration) && videoDuration > 0 ? videoDuration : null,
    audioDuration: esFinite(audioDuration) && audioDuration > 0 ? audioDuration : null
  });
  let tracking = { errors: [], warnings: [], tracks: [] };
  const sourceWidth = videoTrack ? await videoTrack.getDisplayWidth() : 0;
  const sourceHeight = videoTrack ? await videoTrack.getDisplayHeight() : 0;
  esSourceWidth = Number(sourceWidth) || 0; esSourceHeight = Number(sourceHeight) || 0;
  if (candidate.render_plan.clips.some(c => c.camera_tracking?.enabled)) {
    tracking = ES_TRACKING.compilePlanTracking(candidate, sourceWidth, sourceHeight, 0.42, 0.06);
    if (tracking.errors.length) {
      const error = new Error('Tracking BBox/Crop nie przeszedł walidacji lub ograniczeń ruchu.');
      error.trackingErrors = tracking.errors;
      throw error;
    }
  }
  clearPreviewFrames();
  const schedule = esBuildSchedule(timeline, candidate.render_plan);
  const trackMap = new Map();
  for (const track of tracking.tracks) {
    const frames = new Map();
    for (const f of track.frames) frames.set(f.frame, f);
    trackMap.set(track.clip_id, frames);
  }
  const result = {
    schema: 'edit-studio-compiled-plan',
    version: 5,
    timeline,
    schedule,
    tracking: tracking.tracks,
    warnings: [...overlapNormalization.warnings, ...esPrettyWarnings(rawValidation), ...timeline.warnings.map(w => w.message || String(w)), ...(tracking.warnings || [])],
    compiledAt: new Date().toISOString()
  };
  compiledPlan = esFreeze(result);
  trackingFramesByClip = trackMap;
  trackingWarnings = (tracking.warnings || []).slice();
  canonicalPlan = candidate;
  plan = canonicalPlan.render_plan;
  return { validation: rawValidation, timeline, tracking, compiledPlan };
}

function compileTimeline(fps, duration) {
  if (!compiledPlan || compiledPlan.timeline.fps !== fps || Math.abs(compiledPlan.timeline.duration - duration) > 1e-6) {
    if (!canonicalPlan) throw new Error('Najpierw zaimportuj i skompiluj plan JSON v5.');
    throw new Error('Ustawienia zmieniły się po kompilacji. Ponownie skompiluj plan przed eksportem.');
  }
  return compiledPlan.schedule;
}

function getDuration() {
  return canonicalPlan?.render_plan?.output?.duration || (plan?.output?.duration || 0);
}

function updateReadyPlan() {
  const ok = !!(videoFile && audioFile && videoSink && canonicalPlan && compiledPlan && plan?.clips?.length);
  $('exportBtn').disabled = !ok;
  $('planMeta').textContent = canonicalPlan ? ('v5 · ' + (plan?.clips?.length || 0) + ' ujęć · ' + (compiledPlan ? 'compiled' : 'niecompiled')) : 'Brak';
  if ($('cameraTracking')) {
    const containMode = plan?.output?.fit === 'contain';
    $('cameraTracking').checked = containMode ? false : Boolean(plan?.clips?.some(c => c.camera_tracking?.enabled));
    $('cameraTracking').disabled = containMode;
    $('cameraTracking').title = containMode ? 'W trybie Pokaż cały obraz tracking kadru jest pomijany, aby niczego nie przycinać.' : '';
  }
  $('clipCount').textContent = plan ? plan.clips.length + ' klipów' : '0 klipów';
  $('timeTotal').textContent = formatTime(getDuration());
  $('scrubber').max = Math.max(0.01, getDuration());
  $('scrubber').value = Math.min(previewTime, getDuration() || 0);
}

async function parsePlan() {
  if (!videoFile || !audioFile || !videoSink) {
    setStatus('planMessage', 'Najpierw wybierz lokalny film i muzykę oraz poczekaj na gotowy dekoder.', 'warn');
    return;
  }
  try {
    updateProgress?.(0, 'Odczyt lokalnej analizy audio…');
    const audioMeasurements = await getLocalAudioMeasurements();
    const input = extractJSON($('planBox').value);
    const prepared = esPrepareImportedPlan(input, audioMeasurements);
    const check = ES_V5.validatePlan(prepared.plan, { videoDuration, audioDuration });
    if (check.errors.length) {
      const messages = esPrettyErrors(check);
      setStatus('planMessage', messages.slice(0, 8).join(' | ') + (messages.length > 8 ? ' · +' + (messages.length - 8) + ' błędów' : ''), 'bad');
      window.EDIT_STUDIO_CANONICAL_PLAN_READY = false;
      window.dispatchEvent(new CustomEvent('EDIT_STUDIO_PLAN_INVALID'));
      showV5Diagnostics({ status: 'FAIL', errors: messages, warnings: esPrettyWarnings(check) });
      return;
    }
    const result = await compileCanonicalPlan(prepared.plan);
    $('projectName').value = prepared.plan.director_decisions?.narrative?.theme || prepared.plan.project?.title || $('projectName').value || 'EDIT STUDIO';
    $('resolution').value = String(plan.output.width);
    $('fps').value = String(plan.output.fps);
    $('fit').value = plan.output.fit;
    $('cameraTracking').checked = plan.clips.some(c => c.camera_tracking?.enabled);
    $('snapBeats').checked = false;
    $('snapBeats').disabled = true;
    setExportCanvas(plan.output.width, plan.output.height);
    previewTime = 0;
    renderClipList(); renderTimeline(); updateReadyPlan();
    await drawAt(0);
    const warnings = [...prepared.warnings, ...compiledPlan.warnings];
    const doctorChanges = prepared.plan?.validation_report?.technical?.import_normalization || [];
    const doctorSummary = doctorChanges.length
      ? ' Plan Doctor poprawił automatycznie ' + doctorChanges.length + ' znanych niezgodności.'
      : ' Plan Doctor nie wykonał dodatkowych zmian.';
    const msg = (prepared.migrated ? 'Plan v4 zmigrowany do v5. ' : 'Plan v5 zaimportowany. ') +
      plan.clips.length + ' klipów, ' + (plan.transitions || []).length + ' przejść, ' + formatTime(getDuration()) +
      '. compiledPlan: ' + compiledPlan.timeline.totalFrames + ' klatek.' + doctorSummary +
      (result.tracking.tracks.length ? ' Tracking BBox: ' + result.tracking.tracks.length + ' klipów.' : ' Brak aktywnego trackingu BBox.');
    setStatus('planMessage', msg + (warnings.length ? ' Ostrzeżenia: ' + warnings.slice(0, 5).join(' ') : ''), warnings.length ? 'warn' : 'good');
    $('exportStatus').textContent = 'Plan v5 skompilowany. Final file QA: NOT CHECKED do czasu wygenerowania i odczytu pliku.';
    $('stageHint').style.display = 'none';
    window.EDIT_STUDIO_CANONICAL_PLAN_READY = true;
    window.dispatchEvent(new CustomEvent('EDIT_STUDIO_PLAN_READY', { detail: { clips: plan.clips.length, duration: getDuration() } }));
    showV5Diagnostics({ status: 'VALID', errors: [], warnings });
  } catch (e) {
    window.EDIT_STUDIO_CANONICAL_PLAN_READY = false;
    window.dispatchEvent(new CustomEvent('EDIT_STUDIO_PLAN_INVALID'));
    const validationDetails = e.validation ? esPrettyErrors(e.validation).join(' | ') : '';
    const policyDetails = Array.isArray(e.policyErrors) ? e.policyErrors.join(' | ') : '';
    const trackingDetails = Array.isArray(e.trackingErrors) ? e.trackingErrors.map(x => x.message).join(' | ') : '';
    const details = [validationDetails, policyDetails, trackingDetails, (!validationDetails && !policyDetails && !trackingDetails) ? e.message : '']
      .filter(Boolean).join(' | ');
    setStatus('planMessage', details || 'Nie udało się przygotować planu.', 'bad');
    showV5Diagnostics({ status: 'FAIL', errors: [details || e.message], warnings: [] });
  }
}

// Public hooks used by the local autosave layer when restoring a saved draft.
window.EDIT_STUDIO_IMPORT_PLAN_TEXT = async function (text) {
  $('planBox').value = String(text || '');
  if (!$('planBox').value.trim()) return false;
  await parsePlan();
  return window.EDIT_STUDIO_CANONICAL_PLAN_READY === true;
};

function getPromptInputSignature() {
  const fileKey = file => file ? [
    String(file.name || ''),
    Number(file.size) || 0,
    Number(file.lastModified) || 0,
    String(file.type || '')
  ] : null;
  const value = id => String($(id)?.value ?? '');
  return JSON.stringify({
    video: fileKey(videoFile),
    audio: fileKey(audioFile),
    videoDuration: Number(videoDuration) || 0,
    audioDuration: Number(audioDuration) || 0,
    projectName: value('projectName').trim(),
    resolution: value('resolution'),
    fps: value('fps'),
    fit: value('fit') || 'cover',
    clipDensity: value('clipDensity') || 'auto',
    cameraTracking: !!$('cameraTracking')?.checked,
    snapBeats: !!$('snapBeats')?.checked
  });
}

function updatePreparedPromptButtons() {
  const fresh = promptSnapshotManager.isFresh(getPromptInputSignature(), $('promptBox')?.value || '');
  if ($('copyPromptBtn')) $('copyPromptBtn').disabled = !fresh;
  if ($('openGeminiBtn')) $('openGeminiBtn').disabled = !fresh;
  if ($('downloadGeminiPdfBtn')) $('downloadGeminiPdfBtn').disabled = !fresh;
  return fresh;
}

function invalidatePreparedPrompt(reason, options = {}) {
  promptCreationToken += 1;
  promptSnapshotManager.invalidate();
  const box = $('promptBox');
  if (box && options.clearPrompt !== false) box.value = '';
  updatePreparedPromptButtons();
  if (reason && !options.silent) setStatus('planMessage', reason, 'warn');
}

function bindPromptFreshnessGuards() {
  const invalidateIds = [
    'videoInput', 'audioInput', 'projectName', 'resolution',
    'fps', 'fit', 'clipDensity', 'cameraTracking', 'snapBeats'
  ];
  for (const id of invalidateIds) {
    const node = $(id);
    if (!node || node.dataset.promptFreshnessBound === 'true') continue;
    node.dataset.promptFreshnessBound = 'true';
    const invalidate = () => invalidatePreparedPrompt(
      'Dane wejściowe zmieniły się. Przygotuj nowy prompt przed pobraniem PDF.',
      { clearPrompt: true }
    );
    node.addEventListener('change', invalidate);
    if (id === 'projectName') node.addEventListener('input', invalidate);
  }

  const promptBox = $('promptBox');
  if (promptBox && promptBox.dataset.promptFreshnessBound !== 'true') {
    promptBox.dataset.promptFreshnessBound = 'true';
    promptBox.addEventListener('input', () => invalidatePreparedPrompt(
      'Treść promptu została zmieniona ręcznie. Przygotuj prompt ponownie.',
      { clearPrompt: false }
    ));
  }
  if ($('openGeminiBtn')) $('openGeminiBtn').disabled = true;
  updatePreparedPromptButtons();
}

bindPromptFreshnessGuards();

function esGetSourceCutMapKey() {
  const file = videoFile;
  return JSON.stringify({
    name: String(file?.name || ''),
    size: Number(file?.size) || 0,
    lastModified: Number(file?.lastModified) || 0,
    type: String(file?.type || ''),
    duration: Number(videoDuration) || 0
  });
}

async function esGetSourceCutMap(signal = null, onProgress = null) {
  const key = esGetSourceCutMapKey();
  if (esSourceCutMapCache && esSourceCutMapCacheFile === videoFile && esSourceCutMapCacheKey === key) return esSourceCutMapCache;

  const analyzer = window.EDIT_STUDIO_SOURCE_CUT_MAP;
  if (!analyzer || typeof analyzer.analyzeSourceCuts !== 'function' ||
      typeof videoTrack === 'undefined' || !videoTrack ||
      typeof MB === 'undefined' || !MB) {
    return {
      status: 'unavailable',
      note: 'Lokalna mapa zmian ujęć nie była dostępna w tej sesji.'
    };
  }

  setStatus('planMessage', 'Analizuję istniejące cięcia filmu lokalnie…', '');
  try {
    const result = await analyzer.analyzeSourceCuts({
      videoTrack,
      firstTimestamp: Number(videoFirstTimestamp) || 0,
      duration: Number(videoDuration) || 0,
      MediaBunny: MB,
      signal,
      options: { sampleHz: 4, maxSamples: 360, width: 64, maxPromptCuts: 120 },
      onProgress: progress => {
        const message = 'Mapa cięć filmu: ' + progress.processed + '/' + progress.total + ' próbek…';
        setStatus('planMessage', message, '');
        if (typeof onProgress === 'function') onProgress(progress);
      }
    });
    esSourceCutMapCache = result;
    esSourceCutMapCacheFile = videoFile;
    esSourceCutMapCacheKey = key;
    return result;
  } catch (error) {
    const unavailable = {
      status: 'unavailable',
      note: 'Lokalna mapa zmian ujęć nie powstała: ' + (error?.message || String(error))
    };
    esSourceCutMapCache = unavailable;
    esSourceCutMapCacheFile = videoFile;
    esSourceCutMapCacheKey = key;
    return unavailable;
  }
}
 
async function esGetSourceCutMapForPrompt(button, timeoutMs = 10000) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  let timedOut = false;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      timedOut = true;
      controller?.abort();
      const note = 'Skan filmu przekroczył limit ' + Math.round(timeoutMs / 1000) +
        ' s. Pomijam mapę lokalną; Gemini nadal dostanie polecenie sprawdzenia istniejących cięć bezpośrednio w załączonym filmie.';
      setStatus('planMessage', note, 'warn');
      if (button) button.textContent = 'Kończę prompt bez mapy cięć…';
      resolve({ status: 'unavailable', note });
    }, timeoutMs);
  });
  try {
    const scan = esGetSourceCutMap(controller?.signal || null, progress => {
      if (!button) return;
      const pct = Math.round((Number(progress?.ratio) || 0) * 100);
      button.textContent = 'Analiza filmu ' + pct + '%';
    });
    const result = await Promise.race([scan, timeout]);
    return timedOut ? result : result;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function esFormatSourceCutMap(map) {
  if (!map || map.status !== 'complete') {
    return 'STATUS: UNAVAILABLE. ' + String(map?.note || 'Brak lokalnej mapy. Gemini musi samodzielnie ocenić, czy film zawiera już istniejące cięcia. Nie zgaduj granic ujęć.');
  }
  const times = Array.isArray(map.candidates)
    ? map.candidates.map(item => Number(item.time).toFixed(2) + 's [' +
        String(item.confidence || 'medium') + '; ' + String(item.review_note || 'review_manually') + ']'
      ).join(', ')
    : '';
  return [
    'STATUS: COMPLETE · ADVISORY',
    'Film: ' + Number(map.duration).toFixed(3) + ' s; próbki: ' + map.sample_count +
      '; częstotliwość: ' + Number(map.sample_hz).toFixed(2) + ' Hz; dokładność orientacyjna około ±' +
      Number(map.sample_interval).toFixed(3) + ' s.',
    'Kandydaci granic ujęć (sekundy od początku głównego filmu): ' +
      (times || 'nie wykryto wyraźnych zmian powyżej progu.'),
    map.truncated ? 'Lista ograniczona do pierwszych ' + map.candidates.length + ' kandydatów; łączna liczba: ' + map.candidate_count + '.' : '',
    'To automatyczne kandydaty zmian obrazu, nie potwierdzone granice klatka-po-klatce. Mogą obejmować błysk lub gwałtowny ruch kamery; bardzo krótkie ujęcia mogą zostać pominięte. Zweryfikuj kluczowe punkty i NIE ignoruj mapy, jeśli źródło jest już zmontowanym trailerem/edicie.'
  ].filter(Boolean).join('\n');
}

function esGetClipDensityInstruction(value) {
  const instructions = {
    auto: 'AUTO: sam zdecyduj o gęstości i liczbie ujęć na podstawie filmu, muzyki, obietnicy i czytelności. Nie przyjmuj z góry liczby klipów.',
    few: 'MAŁO: preferuj mniej, mocniejszych ujęć, dłuższe holdy i selekcję bez wypełniacza. Nie rozciągaj ujęć, które nie mają wartości.',
    medium: 'ŚREDNIO: zachowaj zrównoważoną mieszankę dłuższych ujęć, regularnych zmian i krótkich akcentów tam, gdzie uzasadnia je muzyka.',
    many: 'DUŻO: preferuj gęstszy montaż oraz klastry kilku krótkich, różnych ujęć wokół mocnych serii akcentów. Nadal nie tnij na każdy beat i nie poświęcaj czytelności.'
  };
  return instructions[value] || instructions.auto;
}

async function esLoadDirectorAlgorithm() {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  try {
    const response = await Promise.race([
      fetch('./prompts/EDIT_DIRECTOR_ALGORITHM_V5_CANDIDATE_PL.txt', {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {})
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller?.abort();
          reject(new Error('Ładowanie algorytmu V5 trwa zbyt długo. Sprawdź połączenie z internetem i odśwież stronę.'));
        }, 15000);
      })
    ]);
    if (!response.ok) throw new Error('Nie udało się załadować algorytmu reżyserskiego V5 (HTTP ' + response.status + ').');
    const algorithm = (await response.text()).trim();
  const required = [
    '1. ODCZYTAJ JUŻ ISTNIEJĄCY MONTAŻ ŹRÓDŁA',
    '3. ODSŁUCHAJ MUZYKĘ JAK MONTAŻYSTA',
    '4. ZBUDUJ MAPĘ OCZEKIWANIA I WZORCÓW',
    '5. DECYDUJ, KIEDY CIĄĆ WZGLĘDEM DŹWIĘKU',
    '6. GŁOS, ŚPIEW I DIALOG',
    '7. PREFERENCJA GĘSTOŚCI UŻYTKOWNIKA',
    '10. KOMPILACJA DO ISTNIEJĄCEGO JSON V5'
  ];
  const missing = required.filter(token => !algorithm.includes(token));
    if (missing.length) throw new Error('Algorytm reżyserski V5 jest niekompletny: ' + missing.join(', '));
    return algorithm;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('Przerwano pobieranie algorytmu V5. Sprawdź połączenie z internetem.');
    }
    throw error;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function createPrompt() {
  if (!videoFile || !audioFile || !videoReady || !audioReady) {
    setStatus('planMessage', 'Najpierw dodaj film i audio oraz poczekaj na gotowość obu dekoderów.', 'warn');
    return;
  }
  const button = $('makePromptBtn');
  const audioButton = $('audioAnalyseBtn');
  const originalLabel = button?.textContent || '✦ Przygotuj prompt';
  const signatureAtStart = getPromptInputSignature();
  invalidatePreparedPrompt('', { clearPrompt: true, silent: true });
  const generationToken = promptCreationToken;
  const twoStageActive = window.EDIT_STUDIO_TWO_STAGE_MODE === true;
  if (button) { button.disabled = true; button.textContent = twoStageActive ? 'Przygotowuję bazę V5…' : 'Dekoduję muzykę…'; }
  if (audioButton) audioButton.disabled = true;
  try {
    let measurements;
    if (twoStageActive) {
      setStatus('planMessage', 'Etap 1/3: muzykę analizujesz osobno w Gemini, używając Promptu 1. Teraz zapisuję bazę V5 dla reżysera wideo; nie wykonuję ponownej analizy muzyki lokalnie.', 'warn');
      if ($('audioAnalysisSummary')) $('audioAnalysisSummary').textContent = 'Pomiary audio zostaną wstrzyknięte lokalnie przy imporcie JSON V5.';
      measurements = {
        status: 'DEFERRED_TO_LOCAL_PLAN_IMPORT',
        analysed_duration: Number(audioDuration) || 0,
        source_sample_rate: null,
        note: 'Music blueprint from Stage 1 is the editorial source. Actual read-only local measurements are injected by EDIT STUDIO when the V5 plan is imported.'
      };
    } else {
      setStatus('planMessage', 'Etap 1/3: dekoduję plik audio i analizuję rytm muzyki…', 'warn');
      measurements = await getLocalAudioMeasurements(progress => {
        const labels = {
          decode: 'Dekodowanie całego pliku audio',
          downsample: 'Przygotowanie próbki audio',
          fft: 'Analiza widma i ataków',
          peaks: 'Wykrywanie transjentów',
          tempo: 'Szukanie tempa',
          phase: 'Dopasowanie fazy rytmu',
          complete: 'Analiza muzyki zakończona'
        };
        const pct = Math.round((Number(progress?.progress) || 0) * 100);
        const isDecode = progress?.phase === 'decode' && pct < 100;
        if (button) button.textContent = isDecode ? 'Dekoduję muzykę…' : 'Analiza audio ' + pct + '%';
        const message = (labels[progress?.phase] || 'Analiza muzyki') +
          (isDecode ? '. To zależy od długości i formatu pliku.' : ' · ' + pct + '%');
        if ($('audioAnalysisSummary')) $('audioAnalysisSummary').textContent = message;
        setStatus('planMessage', 'Etap 1/3: ' + message, 'warn');
      });
    }

    if (generationToken !== promptCreationToken || signatureAtStart !== getPromptInputSignature()) {
      throw new Error('Materiały lub ustawienia zmieniły się podczas analizy audio. Kliknij ponownie „Przygotuj prompt”.');
    }

    if (button) button.textContent = 'Analizuję cięcia filmu…';
    setStatus('planMessage', 'Etap 2/3: sprawdzam istniejące cięcia filmu. Ten skan jest opcjonalny i ma limit 10 sekund…', 'warn');
    const [directorAlgorithm, sourceCutMap] = await Promise.all([
      esLoadDirectorAlgorithm(),
      esGetSourceCutMapForPrompt(button, 10000)
    ]);
    if (generationToken !== promptCreationToken || signatureAtStart !== getPromptInputSignature()) {
      throw new Error('Materiały lub ustawienia zmieniły się podczas analizy filmu. Kliknij ponownie „Przygotuj prompt”.');
    }
    if (button) button.textContent = 'Buduję prompt Gemini…';
    setStatus('planMessage', 'Etap 3/3: składam prompt i zapisuję dokładny snapshot dla PDF…', 'warn');
    if (generationToken !== promptCreationToken || signatureAtStart !== getPromptInputSignature()) {
      throw new Error('Materiały lub ustawienia zmieniły się podczas przygotowywania promptu. Kliknij ponownie „Przygotuj prompt”.');
    }
    const width = Number($('resolution').value) || 720;
    const height = width === 1080 ? 1920 : 1280;
    const fps = Number($('fps').value) || 30;
    const clipDensity = $('clipDensity')?.value || 'auto';
    const densityInstruction = esGetClipDensityInstruction(clipDensity);
    const sourceCutMapText = esFormatSourceCutMap(sourceCutMap);
    const tracking = false; // Camera tracking is disabled in the default CREATE_EDIT profile.
    const audioSampleRateField = Number.isFinite(measurements.source_sample_rate) ? '"audio_sample_rate":' + measurements.source_sample_rate + ',' : '';
    const prompt = `PRIORYTET 0 — WYKONAJ ZADANIE TERAZ
Ten prompt i załączony PDF są kompletnym poleceniem CREATE_EDIT. Sam fakt dołączenia materiałów wideo/audio oraz dokumentu projektu oznacza, że użytkownik chce gotowy plan montażu dla EDIT STUDIO. Nie pytaj „co mam zrobić?”, nie proś o wybór, nie przedstawiaj streszczenia załączników, nie proponuj menu opcji ani nie kończ odpowiedzi pytaniem. Przeanalizuj materiały i od razu zwróć JEDEN kompletny, importowalny JSON V5. Poza JSON-em nie zwracaj żadnego tekstu.

DOKUMENT PROJEKTU:
Nazwa projektu: ${$('projectName').value || 'TikTok Edit'}.
Jeżeli PDF zawiera opis lub brief, potraktuj go jako instrukcję kreatywną. Jeżeli zawiera tylko tytuł (np. „TikTok Edit 01”), użyj go jako nazwy projektu i kontynuuj montaż. Sam tytuł nie jest powodem do zadawania pytań.

REGUŁA WIELU ZAŁĄCZNIKÓW:
Bieżący renderer EDIT STUDIO V5 obsługuje dokładnie JEDEN główny plik źródłowy wideo oraz JEDEN osobny plik wejściowy audio. Plik audio może być MP3/M4A/WAV albo MP4/MOV użytym wyłącznie jako kontener soundtracku. Głównym źródłem wideo jest plik wskazany poniżej jako „Film”, a audio to ścieżka dźwiękowa z pliku wskazanego jako „Audio”. Jeśli „Audio” jest plikiem wideo, użyj wyłącznie jego dźwięku i całkowicie pomiń jego klatki. Jeśli Gemini widzi dodatkowe filmy, traktuj je jako materiał referencyjny, chyba że jeden z nich jest jawnie wskazany jako „Audio” lub wyraźnie służy wyłącznie jako kontener soundtracku. Wtedy jego ścieżka dźwiękowa może być źródłem music, ale jego obraz nadal nie jest źródłem klipów. Nie twórz timestampów źródłowych z dodatkowych plików i nie udawaj, że V5 potrafi łączyć kilka źródeł wideo. Jeśli PDF wyraźnie wskazuje inny plik jako główny, zastosuj wskazanie PDF tylko wtedy, gdy jest zgodne z materiałami zadeklarowanymi poniżej. Nie pytaj użytkownika o wybór. W razie braku instrukcji użyj pliku „Film”.

DANE MATERIAŁÓW:
Film: ${videoFile.name}, długość ${videoDuration.toFixed(3)} s.
Audio: ${audioFile.name}, długość ${audioDuration.toFixed(3)} s.\n\nTWARDY LIMIT CZASU ŹRÓDŁOWEGO — OBOWIĄZUJE BEZWZGLĘDNIE:\nFilm źródłowy trwa dokładnie ${videoDuration.toFixed(3)} s. Wszystkie source_start i source_end w source_observations.scenes ORAZ render_plan.clips muszą być czasami względnymi od początku tego jednego pliku Film. Każdy zakres musi spełniać: 0 ≤ source_start < source_end ≤ ${videoDuration.toFixed(3)} s. Żaden source_start ani source_end nie może przekraczać ${videoDuration.toFixed(3)} s. Nie używaj czasu z pliku Audio, dodatkowego filmu, PDF ani innego materiału jako czasu źródłowego klipu. output.duration jest długością montażu i NIE jest długością filmu źródłowego. Przed zwróceniem JSON sprawdź numerycznie każdy zakres sceny i każdego klipu względem tego limitu. Jeśli nie możesz potwierdzić zakresu w granicach filmu, pomiń go; nigdy nie zgaduj ani nie przekraczaj limitu.
Output: ${width}x${height}, ${fps} FPS.
Urządzenie docelowe: Xiaomi Redmi 14C. Projekt lokalny, bez API renderującego.
 
PREFERENCJA GĘSTOŚCI MONTAŻU (MIĘKKI CEL, NIE QUOTA):
${densityInstruction}
Nie wymuszaj konkretnej liczby klipów, identycznych długości ani pustych przebitek. Jeżeli wybrana preferencja szkodzi rytmowi, czytelności lub sile edita, zachowaj jakość i krótko uzasadnij kompromis.

LOKALNA MAPA KANDYDATÓW ZMIAN UJĘCIA (ADVISORY, NIE JEST CZĘŚCIĄ JSON):
${sourceCutMapText}
Traktuj to jako indeks istniejącego montażu źródła. Nie ignoruj go, szczególnie w gotowym trailerze/edicie. Zweryfikuj najważniejsze granice w obrazie; nie zakładaj, że wszystkie są dokładne. Unikaj nieświadomego łączenia kilku źródłowych ujęć w jeden wybrany klip.

LOKALNE POMIARY AUDIO (READ-ONLY):
${JSON.stringify(measurements, null, 2)}
Nie zmieniaj, nie poprawiaj i nie dopisuj żadnych wartości audio_measurements. Aplikacja wstawi rzeczywiste lokalne pomiary po imporcie. Używaj ich timestampów wyłącznie do propozycji anchorów w music_analysis/director_decisions.

ALGORYTM REŻYSERSKI V5 — WYKONAJ CAŁY PROCES:
${directorAlgorithm}

KONTRAKT TECHNICZNY CREATE_EDIT V5 (NADRZĘDNY DLA WYKONYWANIA):
- Dobierz strukturę narracyjną do celu, gatunku i zawartości materiału. Nie wymuszaj stałego schematu faz; użyj tylko etapów, które rzeczywiście pasują do danego filmu.
- Używaj wyłącznie zwykłych cięć. Klipy muszą stykać się dokładnie na osi czasu: bez overlapów, bez przejść, bez gaps i bez równoczesnych warstw. Pierwszy klip zaczyna się na 0, a timeline_end ostatniego klipu wyznacza output.duration.
- Wszystkie przedziały są [start,end). source_start/source_end to czas w źródłowym filmie. source_end < source_start = reverse. source_start === source_end = freeze.
- Każda pozycja source_observations.scenes musi zawierać id, source_start, source_end, objects oraz actions. W podstawowym profilu clean-cut wpisuj objects:[]; nie twórz BBox ani key_subjects, ponieważ tracking jest wyłączony.
- Pole scene.motion, jeśli występuje, jest wyłącznie liczbą 0..1. Opisowe ruchy kamery zapisuj w camera_motion, a akcje w actions jako tablicę tekstów; nie wpisuj tekstu do motion.
- music_analysis służy wyłącznie do interpretacji sekcji/fraz/anchorów/nastroju. Nie wpisuj tam bpm, beat_period ani lokalnych timestampów; źródłem tych pomiarów jest wyłącznie audio_measurements wstawiane lokalnie przez aplikację. music_analysis.anchors musi być obiektem; listę proponowanych anchorów umieszczaj w anchors.suggested, a nie bezpośrednio w anchors.
- Każdy element music_analysis.sections musi mieć WYŁĄCZNIE pola type, start, end. type musi być jednym z: intro, build, drop, breakdown, outro, verse, chorus, bridge, other. Nie używaj pól name, energy ani description w obiekcie sekcji; dodatkowy opis możesz umieścić w music_analysis.anchors.
- Każdy render_plan.clips[] musi używać timeline_start i timeline_end (nigdy start/end na poziomie klipu), oraz id, source_start, source_end, layer, fit, effects.
- Każdy render_plan.transitions[] musi używać from_clip i to_clip (nigdy from_clip_id/to_clip_id), a także type, start, duration.
- Każdy klip ma effects:[] albo nie zawiera pola effects. Nie twórz speed_ramp, zoom, flash, shake, tracking ani żadnego innego efektu. Nie dodawaj camera_tracking.
- Każdy director_decisions.shots[] musi zawierać observation_id istniejącej sceny, render_clip_ids zawierające WYŁĄCZNIE ID klipów obecnych w końcowym render_plan.clips, role i rationale.
- role musi być jedną z kanonicznych wartości V5: hook, establish, build, anticipation, climax, payoff, ending, outro, accent, scale, progression, focus lub climax_hold. Nie twórz nowych aliasów bez potrzeby. Nieznane etykiety zachowuj jako advisory; nie blokują importu wykonywalnego render_plan. Po każdej zmianie render_plan.clips ponownie sprawdź wszystkie referencje. Nie używaj alternatywnych pól scene_id, anchor_time ani intent. Nie twórz wpisu shots dla samego ogona fade/black/hold, jeśli nie ma dla niego rzeczywistego klipu; opisz taki ending w director_decisions.notes.
- Jeśli render_plan.output.ending występuje, musi być obiektem {type,duration}; nie wpisuj samego tekstu "fade_out". Oblicz content_end jako maksimum timeline_end wszystkich klipów oraz start+duration wszystkich jawnych gaps. Ustaw ending.duration = max(0, output.duration - content_end), z tolerancją najwyżej 1/FPS. Po każdej zmianie klipów, gaps lub output.duration przelicz ending.duration ponownie. Nie usuwaj istniejącego klipu końcowego wyłącznie po to, aby utworzyć sztuczny ogon ending.
- Ustaw render_plan.transitions:[] i render_plan.gaps:[]. Nie dodawaj pola render_plan.ending. W podstawowym profilu output.duration ma równać się końcowi ostatniego klipu; output.ending pomiń, jeśli nie istnieje rzeczywisty ogon.
- Muzyka: source_start/source_end są bezwzględnymi sekundami pliku audio; offset może być ujemny tylko gdy origin = source_start+offset >= 0; volume 0..1; fade_in/out w sekundach wyjścia.
- Nie włączaj 1080p/60 jako gwarantowanej jakości. Użyj wskazanego profilu.
${tracking ? `- Camera tracking: używaj tylko prawdziwych BBox x/y/w/h znormalizowanych do [0,1], z confidence 0..1. target_id musi wskazywać id obiektu w source_observations. Nie zgaduj wymiarów. fit musi być cover. Jeśli nie możesz pewnie wyznaczyć BBox, ustaw enabled:false.` : '- Camera tracking jest wyłączony. Nie dodawaj aktywnego camera_tracking.'}

WYMAGANY KORZEŃ:
{
  "schema":"edit-studio-plan",
  "version":5,
  "field_status":{"source_observations":"advisory","music_analysis":"advisory","audio_measurements":"executable_readonly","director_decisions":"advisory","render_plan":"executable","validation_report":"advisory"},
  "source_observations":{"scenes":[]},
  "music_analysis":{"sections":[]},
  "audio_measurements":{},
  "director_decisions":{"version":1,"narrative":{"structure":[],"duration_target":12},"shots":[]},
  "render_plan":{"output":{"width":${width},"height":${height},"fps":${fps},"duration":12,${audioSampleRateField}"fit":"cover","fastStart":false},"clips":[],"transitions":[],"gaps":[],"music":{"source_start":0,"source_end":12,"offset":0,"volume":0.95,"fade_in":0,"fade_out":0}}
}

PRZYKŁAD STRUKTURY OBSERWACJI:
{"id":"scene_01","source_start":0.0,"source_end":2.0,"motion":0.35,"camera_motion":"slow push-in","actions":["postać obraca się w stronę kamery"],"objects":[]}

Nie zwracaj przykładowego planu ani fikcyjnych danych. Wstaw faktycznie wybrane ujęcia i rzeczywiste czasy źródłowe. Nie generuj efektów, przejść, overlapów, tracking ani gaps. Sprawdź wszystkie referencje ID, zakresy źródłowe, długość audio/wideo oraz zgodność output.duration z końcem ostatniego klipu przed zwróceniem JSON.`;
    $('promptBox').value = prompt;
    if (generationToken !== promptCreationToken || signatureAtStart !== getPromptInputSignature()) {
      invalidatePreparedPrompt('Dane zmieniły się przed zapisaniem promptu. Przygotuj go ponownie.', { clearPrompt: true });
      return;
    }
    promptSnapshotManager.capture(getPromptInputSignature(), prompt, buildPdfContext(prompt));
    updatePreparedPromptButtons();
    window.dispatchEvent(new CustomEvent('EDIT_STUDIO_PROMPT_READY'));
    setStatus('planMessage', 'Prompt Gemini V5 przygotowany: algorytm reżyserski V5, mapa źródłowych cięć, preferencja gęstości i lokalne pomiary audio.', 'good');
  } catch (e) {
    if (generationToken !== promptCreationToken) return;
    invalidatePreparedPrompt('', { clearPrompt: true, silent: true });
    setStatus('planMessage', 'Nie udało się przygotować promptu: ' + e.message, 'bad');
  } finally {
    if (button) {
      button.textContent = originalLabel;
      button.disabled = !(videoFile && audioFile && videoReady && audioReady);
    }
    if (audioButton) audioButton.disabled = !(audioFile && audioReady);
  }
}


function buildPdfContext(prompt) {
  const rp = canonicalPlan?.render_plan || null;
  const normalization = canonicalPlan?.validation_report?.technical?.import_normalization || [];
  const shotsByClip = new Map();
  for (const shot of (canonicalPlan?.director_decisions?.shots || [])) {
    for (const clipId of (shot.render_clip_ids || [])) {
      if (!shotsByClip.has(clipId)) shotsByClip.set(clipId, []);
      shotsByClip.get(clipId).push({
        role: String(shot.role || ''),
        rationale: String(shot.rationale || '').slice(0, 180),
        scene: String(shot.observation_id || '')
      });
    }
  }
  const clipsForPdf = (rp?.clips || []).slice(0, 48).map(clip => ({
    id: String(clip.id || ''),
    sourceStart: Number(clip.source_start) || 0,
    sourceEnd: Number(clip.source_end) || 0,
    timelineStart: Number(clip.timeline_start) || 0,
    timelineEnd: Number(clip.timeline_end) || 0,
    layer: Number(clip.layer) || 0,
    fit: String(clip.fit || 'cover'),
    director: shotsByClip.get(clip.id) || []
  }));
  const resolution = Number($('resolution')?.value) || 720;
  return {
    projectName: String($('projectName')?.value || 'EDIT STUDIO'),
    generatedAt: new Date().toISOString(),
    prompt: String(prompt || '').trim(),
    media: {
      videoName: videoFile?.name || 'Nie wybrano',
      videoDuration: Number(videoDuration) || 0,
      audioName: audioFile?.name || 'Nie wybrano',
      audioDuration: Number(audioDuration) || 0
    },
    output: {
      width: resolution,
      height: resolution === 1080 ? 1920 : 1280,
      fps: Number($('fps')?.value) || 30,
      fit: $('fit')?.value || 'cover',
      clipDensity: String($('clipDensity')?.value || 'auto'),
      duration: Number(rp?.output?.duration) || 0
    },
    plan: rp ? {
      clips: Array.isArray(rp.clips) ? rp.clips.length : 0,
      transitions: Array.isArray(rp.transitions) ? rp.transitions.length : 0,
      gaps: Array.isArray(rp.gaps) ? rp.gaps.length : 0,
      duration: Number(rp.output?.duration) || 0,
      musicMood: String(canonicalPlan?.music_analysis?.mood || ''),
      music: rp?.music ? {
        sourceStart: Number(rp.music.source_start) || 0,
        sourceEnd: Number(rp.music.source_end) || 0,
        offset: Number(rp.music.offset) || 0,
        volume: Number(rp.music.volume) || 0,
        fadeIn: Number(rp.music.fade_in) || 0,
        fadeOut: Number(rp.music.fade_out) || 0
      } : null,
      structure: Array.isArray(canonicalPlan?.director_decisions?.narrative?.structure)
        ? canonicalPlan.director_decisions.narrative.structure.slice(0, 8) : [],
      clipDetails: clipsForPdf,
      totalFrames: Number(compiledPlan?.timeline?.totalFrames) || 0,
      warnings: Array.isArray(compiledPlan?.warnings) ? compiledPlan.warnings.slice(0, 15).map(w => String(w?.message || w).slice(0, 200)) : []
    } : null,
    normalization,
    twoStage: window.EDIT_STUDIO_GET_TWO_STAGE_CONTEXT?.() || null
  };
}
window.EDIT_STUDIO_GET_MEDIA_INFO = function () {
  return {
    videoDuration: Number(videoDuration) || 0,
    audioDuration: Number(audioDuration) || 0,
    videoName: String(videoFile?.name || ''),
    audioName: String(audioFile?.name || '')
  };
};
window.EDIT_STUDIO_GET_PDF_CONTEXT = function () {
  return promptSnapshotManager.getContext(getPromptInputSignature(), $('promptBox')?.value || '');
};
window.EDIT_STUDIO_GET_FRESH_PROMPT = function () {
  return promptSnapshotManager.getPrompt(getPromptInputSignature(), $('promptBox')?.value || '');
};
window.EDIT_STUDIO_IS_PROMPT_FRESH = function () {
  return promptSnapshotManager.isFresh(getPromptInputSignature(), $('promptBox')?.value || '');
};
window.EDIT_STUDIO_RESTORE_PROMPT_SNAPSHOT = function (value) {
  const prompt = String(value || '').trim();
  $('promptBox').value = prompt;
  if (!prompt || !videoFile || !audioFile) {
    promptSnapshotManager.invalidate();
    updatePreparedPromptButtons();
    return false;
  }
  promptSnapshotManager.capture(getPromptInputSignature(), prompt, buildPdfContext(prompt));
  updatePreparedPromptButtons();
  window.dispatchEvent(new CustomEvent('EDIT_STUDIO_PROMPT_READY'));
  return true;
};

function cameraTrackingAt() { return null; } // Legacy centre-point tracker is not used by v5.

function esTrackingFrame(clip, t) {
  const track = trackingFramesByClip.get(clip.id);
  if (!track) return null;
  const frame = Math.max(0, Math.floor(t * (plan?.output?.fps || 30) + 1e-8));
  return track.get(frame) || null;
}

function drawOneFrame(source, clip, t, alpha = 1, transitionMod = null, sourceTime = null) {
  const w = canvas.width, h = canvas.height, local = getLocal(clip, t);
  let scale = 1, x = 0, y = 0, rot = 0, blur = 0, sat = 1, gray = 0, contrast = 1, brightness = 1, glitch = 0, flash = 0, vignette = 0;
  const zoom = findEffect(clip, 'zoom', t); if (zoom) { const q = easing(zoom.p, zoom.effect.params?.easing || 'easeOutCubic'); scale = Number(zoom.effect.params?.from ?? 1) + (Number(zoom.effect.params?.to ?? 1) - Number(zoom.effect.params?.from ?? 1)) * q; }
  const shake = findEffect(clip, 'shake', t); if (shake) { const env = Math.sin(Math.PI * shake.p), intensity = Math.max(0, Math.min(60, Number(shake.effect.params?.intensity) || 10)) * env, frequency = Math.max(8, Number(shake.effect.params?.frequency) || 34); x += Math.sin(t * frequency * 2.7 + clip.id.length) * intensity; y += Math.cos(t * frequency * 2.1 + clip.id.length) * intensity * .78; }
  const b = findEffect(clip, 'blur', t); if (b) blur = Math.max(0, Math.min(24, Number(b.effect.params?.amount) || 5)) * Math.sin(Math.PI * b.p);
  const s = findEffect(clip, 'saturation', t); if (s) { const rawAmount = Number(s.effect.params?.amount); const amount = Math.max(0, Math.min(3, Number.isFinite(rawAmount) ? rawAmount : 1.5)); sat = s.effect.params?.pulse === true ? 1 + (amount - 1) * Math.sin(Math.PI * s.p) : amount; }
  const m = findEffect(clip, 'monochrome', t); if (m) { const gv = Number(m.effect.params?.amount); gray = Math.max(0, Math.min(1, Number.isFinite(gv) ? gv : 1)); }
  const c = findEffect(clip, 'contrast', t); if (c) contrast = Math.max(.3, Math.min(3, Number(c.effect.params?.amount) || 1.2));
  const br = findEffect(clip, 'brightness', t); if (br) { const rawAmount = Number(br.effect.params?.amount); const amount = Math.max(.2, Math.min(2.5, Number.isFinite(rawAmount) ? rawAmount : 1.1)); brightness = br.effect.params?.pulse === true ? 1 + (amount - 1) * Math.sin(Math.PI * br.p) : amount; }
  const g = findEffect(clip, 'glitch', t); if (g) glitch = Math.max(0, Math.min(40, Number(g.effect.params?.amount) || 10)) * Math.sin(Math.PI * g.p);
  const f = findEffect(clip, 'flash', t); if (f) flash = Math.max(0, Math.min(1, Number(f.effect.params?.opacity) || .65)) * Math.sin(Math.PI * f.p);
  const v = findEffect(clip, 'vignette', t); if (v) vignette = Math.max(0, Math.min(.9, Number(v.effect.params?.amount) || .55));
  const r = findEffect(clip, 'rotate', t); if (r) { const p = easing(r.p, r.effect.params?.easing || 'easeInOut'), rf = Number(r.effect.params?.from) || 0, rt = Number(r.effect.params?.to) || 0; rot = rf + (rt - rf) * p; }
  if (transitionMod) { x += transitionMod.x || 0; y += transitionMod.y || 0; scale *= transitionMod.scale || 1; rot += transitionMod.rotation || 0; glitch = Math.max(glitch, transitionMod.glitch || 0); }
  const sw = source.width || source.videoWidth, sh = source.height || source.videoHeight;
  const effectiveFit = plan?.output?.fit === 'contain' ? 'contain' : 'cover';
  const tracking = effectiveFit === 'cover' ? esTrackingFrame(clip, t) : null;
  let rect = tracking ? { x: 0, y: 0, w, h } : getCanvasFitRect(source, w, h, effectiveFit);
  let crop = null;
  if (tracking && videoTrack && sw && sh) {
    const sourceW = esSourceWidth || sw;
    const sourceH = esSourceHeight || sh;
    const scaleX = sw / sourceW, scaleY = sh / sourceH;
    crop = { sx: tracking.cropX * scaleX, sy: tracking.cropY * scaleY, sWidth: tracking.cropW * scaleX, sHeight: tracking.cropH * scaleY };
  }
  const paint = (dx = 0) => {
    if (crop) ctx.drawImage(source, crop.sx, crop.sy, crop.sWidth, crop.sHeight, rect.x + dx, rect.y, rect.w, rect.h);
    else ctx.drawImage(source, rect.x + dx, rect.y, rect.w, rect.h);
  };
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha * (transitionMod?.alpha ?? 1)));
  ctx.translate(w / 2 + x, h / 2 + y); ctx.rotate(rot); ctx.scale(scale, scale); ctx.translate(-w / 2, -h / 2);
  ctx.filter = `blur(${blur.toFixed(2)}px) saturate(${sat.toFixed(2)}) grayscale(${gray.toFixed(2)}) contrast(${contrast.toFixed(2)}) brightness(${brightness.toFixed(2)})`;
  paint(0); ctx.filter = 'none';
  if (glitch > .5) { const baseAlpha = ctx.globalAlpha; ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = baseAlpha * Math.min(.55, glitch / 30); ctx.filter = 'sepia(1) saturate(8) hue-rotate(285deg) contrast(1.25)'; paint(glitch); ctx.filter = 'sepia(1) saturate(8) hue-rotate(145deg) contrast(1.25)'; paint(-glitch); ctx.filter = 'none'; ctx.globalAlpha = baseAlpha; ctx.globalCompositeOperation = 'source-over'; }
  ctx.restore();
  if (vignette) { const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .15, w / 2, h / 2, Math.max(w, h) * .72); grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,' + vignette + ')'); ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h); }
  if (flash) { ctx.save(); ctx.globalAlpha = flash; ctx.fillStyle = f.effect.params?.color || '#fff'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
}

async function composeFrameAt(t, instruction = null, drawToken = null, recursionDepth = 0) {
  const isStale = () => drawToken !== null && drawToken !== previewToken;
  const w = canvas.width, h = canvas.height;
  ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h);
  if (!plan?.clips?.length || !compiledPlan) return;
  const idx = Math.max(0, Math.min(compiledPlan.schedule.length - 1, Math.floor(t * compiledPlan.timeline.fps + 1e-8)));
  const frame = instruction || compiledPlan.schedule[idx];
  if (!frame) return;
  if (frame.kind === 'black') return;
  if (frame.kind === 'hold') {
    if (recursionDepth > 64) throw new Error('Zbyt wiele kolejnych odcinków hold_last_frame.');
    const holdIndex = Math.max(0, Math.min(compiledPlan.schedule.length - 1, frame.holdFrame ?? (idx - 1)));
    if (holdIndex === idx) return;
    await composeFrameAt(holdIndex / compiledPlan.timeline.fps, compiledPlan.schedule[holdIndex], drawToken, recursionDepth + 1);
    if (isStale()) return;
    if (frame.fadeAlpha > 0) { ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, frame.fadeAlpha)); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
    return;
  }
  const active = frame.active || [];
  if (!active.length) return;
  if (active.length === 1) {
    const { clip, sourceTime } = active[0]; const source = await getSourceCanvas(sourceTime); if (isStale()) return;
    drawOneFrame(source, clip, t, 1, null, sourceTime); return;
  }
  if (active.length > 2) throw new Error('Kompozytor obsługuje maksymalnie dwie aktywne warstwy.');
  const aEntry = active[0], bEntry = active[1], a = aEntry.clip, bClip = bEntry.clip;
  const tr = frame.transition || null;
  if (!tr) throw new Error('Overlap w compiledPlan nie ma jawnego transition.');
  const p = easing((t - Number(tr.start)) / Math.max(.000001, Number(tr.duration)), tr.params?.easing || 'easeInOut');
  const outEntry = String(tr.from_clip) === String(a.id) ? aEntry : bEntry;
  const inEntry = outEntry === aEntry ? bEntry : aEntry;
  const type = tr.type;
  const [outSource, inSource] = await Promise.all([getSourceCanvas(outEntry.sourceTime), getSourceCanvas(inEntry.sourceTime)]);
  if (isStale()) return;
  const modOut = transitionTransforms(type, p, 'out', w, h, tr.params || {}), modIn = transitionTransforms(type, p, 'in', w, h, tr.params || {});
  if (type === 'glitch') { modOut.glitch = (1 - p) * Math.max(3, Number(tr.params?.amount) || 14); modIn.glitch = p * Math.max(3, Number(tr.params?.amount) || 14); modIn.x += (p < .5 ? 1 : -1) * Math.sin(p * Math.PI * 18) * 3; }
  else if (type === 'flash' || type === 'crossfade') { modOut.alpha = 1 - p; modIn.alpha = p; }
  drawOneFrame(outSource, outEntry.clip, t, 1, modOut, outEntry.sourceTime);
  drawOneFrame(inSource, inEntry.clip, t, 1, modIn, inEntry.sourceTime);
  if (type === 'flash') { const opacity = (Number(tr.params?.opacity) || .7) * Math.sin(Math.PI * p); ctx.save(); ctx.globalAlpha = opacity; ctx.fillStyle = tr.params?.color || '#fff'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
}

function drawTrackingReticle() {
  return; // Tracking is rendered into the actual crop; do not overlay debug graphics in preview only.
  if (!$('cameraTracking').checked || !plan?.clips?.length || !compiledPlan) return;
  const frameIndex = Math.floor(previewTime * compiledPlan.timeline.fps);
  const active = compiledPlan.schedule[frameIndex]?.active || [];
  const entry = active.find(x => x.clip.camera_tracking?.enabled);
  if (!entry) return;
  const anchor = entry.clip.camera_tracking.screen_anchor || { x: .5, y: .43 };
  const x = anchor.x * canvas.width, y = anchor.y * canvas.height, r = Math.max(9, canvas.width * .018);
  ctx.save(); ctx.lineWidth = Math.max(2, canvas.width / 360); ctx.strokeStyle = '#69e0cf'; ctx.shadowColor = '#071c1a'; ctx.shadowBlur = canvas.width * .012;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x-r*1.7,y);ctx.lineTo(x-r*.55,y);ctx.moveTo(x+r*.55,y);ctx.lineTo(x+r*1.7,y);ctx.moveTo(x,y-r*1.7);ctx.lineTo(x,y-r*.55);ctx.moveTo(x,y+r*.55);ctx.lineTo(x,y+r*1.7);ctx.stroke();
  ctx.shadowBlur = 0; ctx.fillStyle = '#69e0cf'; ctx.font = 'bold ' + Math.max(10, canvas.width * .017) + 'px system-ui'; ctx.fillText('TRACK · ' + String(entry.clip.camera_tracking.target_id || 'OBIEKT').toUpperCase(), Math.min(canvas.width - 100, x + r * 2), Math.max(14, y - r * 1.8)); ctx.restore();
}

function compileTimeline(fps, duration) {
  if (!compiledPlan) throw new Error('Brak immutable compiledPlan.');
  return compiledPlan.schedule;
}

async function stopPreview() {
  previewToken++; previewPlaying = false; cancelAnimationFrame(previewRaf); previewDrawBusy = false;
  if (previewAudioSource) { try { previewAudioSource.stop(); } catch {} try { previewAudioSource.disconnect(); } catch {} previewAudioSource = null; }
  if (previewAudioGain) { try { previewAudioGain.disconnect(); } catch {} previewAudioGain = null; }
  if (previewAudioContext) { const ac = previewAudioContext; previewAudioContext = null; try { await ac.close(); } catch {} }
  musicAudio.pause(); $('playBtn').textContent = '▶ Odtwórz';
}

async function startPreviewAudioAt(t) {
  if (!canonicalPlan || !audioFile) return;
  const buffer = decodedAudioCache || await decodeAudioFile(audioFile);
  decodedAudioCache = buffer;
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  previewAudioContext = ac;
  await ac.resume().catch(() => {});
  const source = ac.createBufferSource(), gain = ac.createGain();
  source.buffer = buffer; source.connect(gain); gain.connect(ac.destination);
  const music = canonicalPlan.render_plan.music;
  const origin = music.source_start + music.offset;
  const sourcePosition = origin + t;
  const playDuration = Math.max(0, Math.min(getDuration() - t, music.source_end - sourcePosition));
  if (playDuration <= 0 || sourcePosition < 0 || sourcePosition >= buffer.duration) { await ac.close().catch(() => {}); previewAudioContext = null; return; }
  const count = 1024, curve = new Float32Array(count), gainEvaluator = ES_V5.createAudioGainEvaluator(canonicalPlan);
  for (let i = 0; i < count; i++) curve[i] = gainEvaluator(t + (playDuration * i / (count - 1))).gain;
  gain.gain.setValueCurveAtTime(curve, ac.currentTime, playDuration);
  source.start(0, sourcePosition, Math.min(playDuration, buffer.duration - sourcePosition));
  previewAudioSource = source; previewAudioGain = gain;
}

async function startPreview() {
  if (!canonicalPlan || !compiledPlan || !videoSink) { setStatus('planMessage', 'Najpierw wczytaj poprawny plan v5.', 'warn'); return; }
  await stopPreview();
  try {
    previewPlaying = true; previewStartTime = previewTime; previewStartClock = performance.now();
    await startPreviewAudioAt(previewTime);
    $('playBtn').textContent = 'Ⅱ Pauza';
    const tick = async now => {
      if (!previewPlaying) return;
      const t = previewStartTime + (now - previewStartClock) / 1000;
      if (t >= getDuration()) { previewTime = getDuration(); previewPlaying = false; $('playBtn').textContent = '▶ Odtwórz'; const lastFrame = compiledPlan.schedule[Math.max(0, compiledPlan.schedule.length - 1)]; await composeFrameAt(lastFrame?.t ?? Math.max(0, getDuration() - 1 / compiledPlan.timeline.fps), lastFrame); await stopPreview(); updateTimeLabels(); return; }
      previewTime = t; $('scrubber').value = t; updateTimeLabels();
      if (!previewDrawBusy) {
        previewDrawBusy = true;
        try { const frameIndex = Math.min(compiledPlan.schedule.length - 1, Math.floor(t * compiledPlan.timeline.fps)); await composeFrameAt(t, compiledPlan.schedule[frameIndex], previewToken); drawTrackingReticle(); $('stageHint').style.display = 'none'; }
        catch (e) { setStatus('planMessage', 'Podgląd: ' + e.message, 'bad'); await stopPreview(); }
        finally { previewDrawBusy = false; }
      }
      previewRaf = requestAnimationFrame(tick);
    };
    previewRaf = requestAnimationFrame(tick);
  } catch (e) { await stopPreview(); setStatus('planMessage', 'Nie udało się uruchomić podglądu: ' + e.message, 'bad'); }
}

async function seekPreview(t) {
  if (!canonicalPlan || !compiledPlan) return;
  await stopPreview();
  previewTime = Math.max(0, Math.min(getDuration(), Number(t) || 0));
  $('scrubber').value = previewTime; updateTimeLabels();
  const frameIndex = Math.max(0, Math.min(compiledPlan.schedule.length - 1, Math.floor(previewTime * compiledPlan.timeline.fps)));
  await composeFrameAt(previewTime, compiledPlan.schedule[frameIndex]);
  drawTrackingReticle(); $('stageHint').style.display = 'none';
}

async function makeAudioSegment(buffer, canonical) {
  const rp = canonical.render_plan, outputRate = Number(rp.output.audio_sample_rate || buffer.sampleRate);
  const channels = Number(buffer.numberOfChannels);
  if (channels !== 1 && channels !== 2) throw new Error('Eksport audio obsługuje jawnie mono lub stereo. Nie wykonuję cichego downmixu kanałów wielokanałowych.');
  if (!Number.isInteger(outputRate) || outputRate < 8000 || outputRate > 192000) throw new Error('Nieprawidłowa wyjściowa częstotliwość próbkowania: ' + outputRate);
  const duration = Number(rp.output.duration), length = Math.max(1, Math.ceil(duration * outputRate));
  const gainEvaluator = ES_V5.createAudioGainEvaluator(canonical);
  const AC = window.AudioContext || window.webkitAudioContext;
  const out = typeof AudioBuffer !== 'undefined' ? new AudioBuffer({ numberOfChannels: channels, length, sampleRate: outputRate }) : new AC().createBuffer(channels, length, outputRate);
  const sources = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch));
  const destinations = Array.from({ length: channels }, (_, ch) => out.getChannelData(ch));
  const sourceRate = buffer.sampleRate;
  const rateRatio = outputRate / sourceRate;
  const needResample = outputRate !== sourceRate;
  const radius = 8;
  const weights = new Float64Array(radius * 2);
  const cutoff = Math.min(1, rateRatio) * 0.94;
  const sinc = x => Math.abs(x) < 1e-8 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
  for (let i = 0; i < length; i++) {
    if (i % 8192 === 0) {
      if (renderCancelled) { const e = new Error('Eksport anulowany podczas przygotowania audio.'); e.cancelled = true; throw e; }
      if (i > 0) { updateProgress(.01 + .01 * (i / length), 'Przygotowuję audio i resampling: ' + Math.round(100 * i / length) + '%…'); await sleep(0); }
    }
    const mapping = ES_V5.mapAudioOutputSample(canonical, i, sourceRate, channels, gainEvaluator);
    const pos = mapping.sourceSamplePosition;
    if (pos === null || !mapping.active || pos < 0 || pos >= buffer.length) continue;
    const gain = mapping.gain;
    if (!needResample) {
      const ix = Math.floor(pos), frac = pos - ix;
      for (let ch = 0; ch < channels; ch++) {
        const src = sources[ch];
        const a = src[ix] || 0, b = src[Math.min(src.length - 1, ix + 1)] || 0;
        destinations[ch][i] = (a + (b - a) * frac) * gain;
      }
    } else {
      const center = Math.floor(pos);
      weights.fill(0);
      for (let k = -radius + 1; k <= radius; k++) {
        const d = pos - (center + k), u = d / radius;
        if (Math.abs(u) >= 1) { weights[k + radius - 1] = 0; continue; }
        const win = 0.5 + 0.5 * Math.cos(Math.PI * u);
        const wt = cutoff * sinc(d * cutoff) * win;
        weights[k + radius - 1] = wt;
      }
      for (let ch = 0; ch < channels; ch++) {
        const src = sources[ch]; let sample = 0, weightSum = 0, wi = 0;
        for (let k = -radius + 1; k <= radius; k++, wi++) {
          const ix = center + k, wt = weights[wi];
          if (ix >= 0 && ix < src.length) { sample += src[ix] * wt; weightSum += wt; }
        }
        destinations[ch][i] = (Math.abs(weightSum) > 1e-10 ? sample / weightSum : 0) * gain;
      }
    }
  }
  const headroom = esApplyAudioPeakHeadroom(destinations, -3.0);
  lastAudioLimiterGainDb = headroom.gainReductionDb;
  return out;
}

function getExportVideoBitrate(width,fps,format='mp4'){
 const is1080=Number(width)>=1080,is60=Number(fps)>=50;
 const mp4=is1080?(is60?22000000:16000000):(is60?13000000:9000000);
 if(format==='webm')return Math.round(mp4*1.12);
 return mp4;
}
function getExportAudioBitrate(format='mp4'){return format==='mp4'?256000:192000;}
function estimateCropQuality(sourceW,sourceH,outW,outH,fit){
 if(!(sourceW>0&&sourceH>0&&outW>0&&outH>0))return null;
 const sx=outW/sourceW,sy=outH/sourceH;
 if(fit==='contain'){
   const scale=Math.min(sx,sy);return{scale,visibleFraction:1,contentWidth:sourceW*scale,contentHeight:sourceH*scale,fit:'contain'};
 }
 const scale=Math.max(sx,sy),cropW=Math.min(sourceW,outW/scale),cropH=Math.min(sourceH,outH/scale);
 return{scale,visibleFraction:(cropW*cropH)/(sourceW*sourceH),contentWidth:outW,contentHeight:outH,fit:'cover'};
}
function updateSourceQualitySummary(){
 const el=$('sourceQualitySummary');if(!el)return;
 if(!sourceVideoWidth||!sourceVideoHeight){el.textContent='Kontrola jakości źródła pojawi się po wybraniu filmu.';el.className='message';return;}
 const outW=Number(plan?.output?.width||$('resolution').value||720),outH=Number(plan?.output?.height||Math.round(outW*16/9)),fps=Number(plan?.output?.fps||$('fps').value||30),fit=plan?.output?.fit||$('fit').value||'cover';
 const ratio=estimateCropQuality(sourceVideoWidth,sourceVideoHeight,outW,outH,fit),warnings=[],info=[];
 info.push('Źródło: '+sourceVideoWidth+'×'+sourceVideoHeight+(sourceVideoFps?' · około '+sourceVideoFps.toFixed(1)+' FPS (próbka)':' · FPS nieustalone')+(sourceVideoBitrate?' · około '+(sourceVideoBitrate/1000000).toFixed(2)+' Mb/s (próbka)':''));
 info.push('Eksport: '+outW+'×'+outH+' · '+fps+' FPS · '+(fit==='contain'?'pełny kadr':'wypełnienie 9:16'));
 if(sourceVideoFps>0&&fps>sourceVideoFps*1.12)warnings.push('Źródło ma około '+sourceVideoFps.toFixed(1)+' FPS. Eksport '+fps+' FPS będzie powielał część klatek; nie tworzy to prawdziwego slow-motion ani nowych klatek.');
 if(sourceVideoFps>0&&fps<sourceVideoFps*.72)warnings.push('Źródło ma wyższe FPS niż eksport. Część oryginalnych klatek zostanie pominięta.');
 if(ratio&&ratio.scale>1.35)warnings.push('Ten kadr wymaga około '+ratio.scale.toFixed(2)+'× powiększenia źródła. Wyższy bitrate nie odzyska szczegółów, których nie ma w oryginale.');
 if(ratio&&fit==='cover'&&ratio.visibleFraction<.6)warnings.push('Przy cover zostanie użyte około '+Math.round(ratio.visibleFraction*100)+'% powierzchni oryginalnego kadru. Sprawdź, czy ważne elementy nie wypadają poza pionowy kadr.');
 if(sourceVideoBitrate>0&&sourceVideoBitrate<2500000)warnings.push('Źródło jest mocno skompresowane (poniżej 2,5 Mb/s). Eksport zachowa możliwie dużo dostępnych detali, ale nie odtworzy utraconej jakości.');
 const profileBitrate=getExportVideoBitrate(outW,fps,'mp4');
 info.push('Docelowy bitrate obrazu MP4: '+(profileBitrate/1000000).toFixed(1)+' Mb/s.');
 el.textContent=info.join(' | ')+(warnings.length?' OSTRZEŻENIA: '+warnings.join(' '):' Profil źródła i eksportu są zgodne.');
 el.className='message '+(warnings.length?'warn':'good');
}

function esAvcCodecCandidates(width, fps) {
  // H.264 level must match the macroblock rate; a fixed Level 3.0 string can reject even the 720p/30 baseline.
  if (width >= 1080 && fps >= 60) return ['avc1.64002A', 'avc1.4D402A', 'avc1.640028']; // Level 4.2 first.
  if (width >= 1080) return ['avc1.640028', 'avc1.4D4028', 'avc1.42E028']; // Level 4.0.
  if (fps >= 60) return ['avc1.42E020', 'avc1.4D4020', 'avc1.640020']; // Level 3.2.
  return ['avc1.42E01F', 'avc1.4D401F', 'avc1.64001F']; // Level 3.1.
}

async function probeCodec(format, width, height, fps, sampleRate = 48000, channels = 2) {
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') return null;
  const candidates = format === 'mp4'
    ? esAvcCodecCandidates(width, fps).map(vc => ({ format: 'mp4', video: 'avc', audio: 'aac', vc, ac: 'mp4a.40.2' }))
    : [{ format: 'webm', video: 'vp8', audio: 'opus', vc: 'vp8', ac: 'opus' }];
  for (const candidate of candidates) {
    try {
      const [v, a] = await Promise.all([
        VideoEncoder.isConfigSupported({ codec: candidate.vc, width, height, bitrate: getExportVideoBitrate(width, fps, candidate.format), framerate: fps }),
        AudioEncoder.isConfigSupported({ codec: candidate.ac, sampleRate, numberOfChannels: channels, bitrate: getExportAudioBitrate(candidate.format) })
      ]);
      if (v.supported && a.supported) return candidate;
    } catch { /* Try the next AVC profile/level or let the caller use the narrow WebM fallback. */ }
  }
  return null;
}

function esProbeComposition(frame, t) {
  if (frame?.kind === 'black' || frame?.ending?.endingType === 'intentional_black' || (frame?.fadeAlpha || 0) > .98) return;
  if (frame?.transition?.type === 'flash' || (frame?.active || []).some(x => (x.clip.effects || []).some(e => e.type === 'flash' && t >= x.clip.timeline_start + e.start && t <= x.clip.timeline_start + e.end))) return;
  try {
    if (!compositionProbeCanvas) {
      compositionProbeCanvas = document.createElement('canvas'); compositionProbeCanvas.width = 64; compositionProbeCanvas.height = 36;
      compositionProbeContext = compositionProbeCanvas.getContext('2d', { willReadFrequently: true });
    }
    compositionProbeContext.drawImage(canvas, 0, 0, 64, 36);
    const data = compositionProbeContext.getImageData(0, 0, 64, 36).data;
    let sum = 0, sum2 = 0;
    for (let i = 0; i < data.length; i += 4) {
      const l = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
      sum += l; sum2 += l * l;
    }
    const n = data.length / 4, mean = sum / n, variance = Math.max(0, sum2 / n - mean * mean);
    if (mean < 2.2 && variance < 3.5) compositionWarnings.push('Podejrzanie czarna klatka kompozycji w ' + t.toFixed(3) + ' s (mean=' + mean.toFixed(2) + ').');
  } catch (e) { compositionWarnings.push('Composition probe NOT CHECKED przy ' + t.toFixed(3) + ' s: ' + e.message); }
}

function updateProgress(p, label) { $('progressFill').style.width = (Math.max(0, Math.min(1, p)) * 100).toFixed(1) + '%'; if (label) $('exportStatus').textContent = label; }

async function encodeTimeline(lib, codec, width, height, fps, duration, frameCount, audioSegment, frameSchedule) {
  const ext = codec.format, target = new lib.BufferTarget();
  const format = ext === 'mp4' ? new lib.Mp4OutputFormat({ fastStart: false }) : new lib.WebMOutputFormat();
  const output = new lib.Output({ format, target });
  const videoBitrate = getExportVideoBitrate(width, fps, codec.format);
  const audioBitrate = getExportAudioBitrate(codec.format);
  const videoSource = new lib.CanvasSource(canvas, {
    codec: codec.video,
    fullCodecString: codec.format === 'mp4' ? codec.vc : undefined,
    quality: new lib.Quality({ bitrate: videoBitrate }),
    bitrateMode: 'variable',
    latencyMode: 'quality',
    keyFrameInterval: 2,
    contentHint: 'motion'
  });
  const audioSource = new lib.AudioBufferSource({ codec: codec.audio, quality: new lib.Quality({ bitrate: audioBitrate }) });
  let stage = 'codec_init', finalized = false;
  const cleanup = ES_EXPORT.createCleanup({ output, videoSource, audioSource, get finalized() { return finalized; }, clearSourceCaches, setRendering: v => { rendering = v; } });
  try {
    output.addVideoTrack(videoSource, { frameRate: fps }); output.addAudioTrack(audioSource);
    output.setMetadataTags({ title: $('projectName').value || 'EDIT STUDIO', artist: 'EDIT STUDIO' });
    stage = 'codec_init'; await output.start();
    stage = 'audio_add'; const at = performance.now(); await audioSource.add(audioSegment); renderDiagnostics?.recordStage('audio', performance.now() - at); audioSource.close();
    const frameDur = 1 / fps;
    for (let i = 0; i < frameCount; i++) {
      if (renderCancelled) { const e = new Error('Renderowanie anulowane przez użytkownika.'); e.cancelled = true; throw e; }
      const t = i * frameDur, frame = frameSchedule[i];
      stage = 'compose'; const composeStart = performance.now(); await composeFrameAt(t, frame); const composeMs = performance.now() - composeStart; renderDiagnostics?.recordStage('composition', composeMs);
      if (i % Math.max(1, Math.round(fps * .5)) === 0) esProbeComposition(frame, t);
      stage = 'video_add'; const encodeStart = performance.now(); await videoSource.add(t, Math.min(frameDur, duration - t), { keyFrame: i % (fps * 2) === 0 }); const encodeMs = performance.now() - encodeStart;
      renderDiagnostics?.recordStage('video_encode', encodeMs); renderDiagnostics?.recordFrame(composeMs + encodeMs);
      if (i % 6 === 0) { const pct = (i + 1) / frameCount; const elapsed = (performance.now() - renderStartedAt) / 1000; updateProgress(.15 + .78 * pct, 'Render ' + ext.toUpperCase() + ': ' + (i + 1) + '/' + frameCount + ' klatek · ' + ((i + 1) / Math.max(.001, elapsed)).toFixed(1) + ' kl./s'); await sleep(0); }
    }
    stage = 'finalize'; const finalizeStart = performance.now(); videoSource.close(); updateProgress(.96, 'Finalizuję plik ' + ext.toUpperCase() + '…'); await output.finalize(); finalized = true; renderDiagnostics?.recordStage('finalize', performance.now() - finalizeStart);
    stage = 'buffer'; const bufferStart = performance.now(); const buffer = target.buffer; if (!(buffer instanceof ArrayBuffer) || !buffer.byteLength) throw new Error('Po finalize BufferTarget.buffer nie zawiera niepustego ArrayBuffer.'); renderDiagnostics?.recordStage('buffer', performance.now() - bufferStart);
    return { buffer, ext, mime: ext === 'mp4' ? 'video/mp4' : 'video/webm', finalized, renderSeconds: (performance.now() - renderStartedAt) / 1000 };
  } catch (error) {
    const stageMap = { compose: 'compose', video_add: 'video_add', audio_add: 'audio_add', codec_init: 'codec_init', finalize: 'finalize' };
    error.renderStage = stage;
    error.v5Classification = ES_EXPORT.classifyError(stageMap[stage] || 'unknown', error);
    renderDiagnostics?.recordError(stage, error);
    await cleanup();
    throw error;
  }
}


// Final pre-encode headroom. This is a linear gain safety stage, not a QA bypass.
// It preserves the mix/dynamics and lowers the complete program only when needed.
function esApplyAudioPeakHeadroom(channels, targetDbfs = -3.0) {
  const target = Math.pow(10, Number(targetDbfs) / 20);
  let peakBefore = 0;
  for (const channel of channels || []) {
    if (!channel || typeof channel.length !== 'number') continue;
    for (let i = 0; i < channel.length; i++) {
      const value = Math.abs(Number(channel[i]) || 0);
      if (value > peakBefore) peakBefore = value;
    }
  }
  const gain = peakBefore > target && peakBefore > 0 ? target / peakBefore : 1;
  if (gain < 1) {
    for (const channel of channels || []) {
      if (!channel || typeof channel.length !== 'number') continue;
      for (let i = 0; i < channel.length; i++) channel[i] *= gain;
    }
  }
  return {
    peakBefore,
    peakAfter: peakBefore * gain,
    targetDbfs: Number(targetDbfs),
    gain,
    gainReductionDb: gain < 1 ? -20 * Math.log10(gain) : 0
  };
}

// Compare only samples that fall inside the presentation timeline [0, duration).
// Negative AAC priming packets and padding beyond the end are container/codec timing,
// not samples the player presents to the viewer.
function esMeasurePresentedAVDrift(videoPackets, audioPackets, videoOrigin, duration, fps) {
  const normalize = packets => (Array.isArray(packets) ? packets : [])
    .filter(p => Number.isFinite(Number(p.timestamp)) && Number.isFinite(Number(p.duration)) && Number(p.duration) > 0)
    .map(p => ({ start: Number(p.timestamp) - videoOrigin, end: Number(p.timestamp) - videoOrigin + Number(p.duration) }))
    .sort((a,b) => a.start-b.start);
  const video = normalize(videoPackets), audio = normalize(audioPackets);
  const visibleSpan = packets => {
    const visible = packets.map(p => ({ start: Math.max(0,p.start), end: Math.min(duration,p.end) })).filter(p => p.end > p.start);
    if (!visible.length) return null;
    return { start: visible[0].start, end: visible[visible.length-1].end };
  };
  const videoSpan = visibleSpan(video), audioSpan = visibleSpan(audio);
  const audioRawStart = audio.length ? audio[0].start : null;
  const audioRawEnd = audio.length ? audio[audio.length-1].end : null;
  const maxAudioPacketDurationMs = audio.length ? Math.max(...audio.map(p => p.end-p.start))*1000 : 0;
  const toleranceMs = Math.max(1000/Math.max(1,Number(fps)||30),maxAudioPacketDurationMs+2);
  if (!videoSpan || !audioSpan) {
    return {
      avDriftMs: null, avDriftToleranceMs: toleranceMs,
      audioPrimingMs: audioRawStart !== null ? Math.max(0,-audioRawStart)*1000 : null,
      audioPaddingMs: audioRawEnd !== null ? Math.max(0,audioRawEnd-duration)*1000 : null,
      videoPresentationStart: videoSpan?.start ?? null,
      videoPresentationEnd: videoSpan?.end ?? null,
      audioPresentationStart: audioSpan?.start ?? null,
      audioPresentationEnd: audioSpan?.end ?? null
    };
  }
  const startOffset = Math.abs(audioSpan.start-videoSpan.start);
  const endOffset = Math.abs(audioSpan.end-videoSpan.end);
  const videoLength = videoSpan.end-videoSpan.start;
  const audioLength = audioSpan.end-audioSpan.start;
  return {
    avDriftMs: Math.max(startOffset,endOffset,Math.abs(audioLength-videoLength))*1000,
    avDriftToleranceMs: toleranceMs,
    audioPrimingMs: audioRawStart !== null ? Math.max(0,-audioRawStart)*1000 : 0,
    audioPaddingMs: audioRawEnd !== null ? Math.max(0,audioRawEnd-duration)*1000 : 0,
    videoPresentationStart: videoSpan.start,
    videoPresentationEnd: videoSpan.end,
    audioPresentationStart: audioSpan.start,
    audioPresentationEnd: audioSpan.end
  };
}

async function verifyFinalizedBlob(lib, blob, expected) {
  const evidence = {
    bufferBytes: blob.size, container: expected.ext, mime: blob.type,
    extension: '.' + expected.ext, duration: null, frameCount: null,
    hasVideo: false, hasAudio: false, containerParsed: null,
    videoSamplesDecoded: null, audioSamplesDecoded: null, lastFramePresent: null,
    ptsMonotonic: null, durationMatch: null, avDriftMs: null, avDriftToleranceMs: null,
    audioPrimingMs: null, audioPaddingMs: null,
    audioPresentationStart: null, audioPresentationEnd: null,
    audioPeakDbfs: null, audioSilenceSegments: null, cropWarnings: null,
    evidenceSource: 'verified_external_parser'
  };
  let input = null;
  try {
    input = new lib.Input({ formats: lib.ALL_FORMATS, source: new lib.BlobSource(blob) });
    const format = await input.getFormat();
    const formatName = String(format?.name || format?.constructor?.name || format || '').toLowerCase();
    evidence.containerParsed = /mp4|webm|matroska/.test(formatName);
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    evidence.hasVideo = Boolean(video); evidence.hasAudio = Boolean(audio);
    if (!video || !audio) throw new Error('Parser nie znalazł wymaganych ścieżek video i audio.');
    const [canVideo, canAudio] = await Promise.all([video.canDecode(), audio.canDecode()]);
    if (!canVideo || !canAudio) throw new Error('Reader zgłosił brak możliwości dekodowania ścieżki video/audio.');
    const [videoFirst, videoDurationRaw, audioFirst, audioDurationRaw] = await Promise.all([
      video.getFirstTimestamp(), video.computeDuration(), audio.getFirstTimestamp(), audio.computeDuration()
    ]);
    const videoDuration = Number(videoDurationRaw) - Number(videoFirst || 0);
    const audioDuration = Number(audioDurationRaw) - Number(audioFirst || 0);
    evidence.duration = videoDuration;
    evidence.durationMatch = Number.isFinite(videoDuration) && Math.abs(videoDuration - expected.duration) <= Math.max(1 / expected.fps, .02);
    const canvasSink = new lib.CanvasSink(video, { width: 64, poolSize: 1 });
    const sampleTimes = [0, expected.duration * .5, Math.max(0, videoDuration - 1e-4)];
    const decodedFrames = [];
    for (const offset of sampleTimes) {
      const frame = await canvasSink.getCanvas(Number(videoFirst || 0) + Math.max(0, Math.min(videoDuration - 1e-4, offset)));
      decodedFrames.push(Boolean(frame?.canvas));
    }
    evidence.videoSamplesDecoded = decodedFrames.filter(Boolean).length === 3;
    evidence.lastFramePresent = decodedFrames[2] === true;
    const packetTimestamps = { video: [], audio: [] }, packetDurations = { video: [], audio: [] };
    if (typeof lib.EncodedPacketSink === 'function') {
      const vPackets = new lib.EncodedPacketSink(video), aPackets = new lib.EncodedPacketSink(audio);
      for await (const packet of vPackets.packets()) {
        if (Number.isFinite(Number(packet.timestamp))) packetTimestamps.video.push(Number(packet.timestamp));
        if (Number.isFinite(Number(packet.duration))) packetDurations.video.push(Number(packet.duration));
      }
      for await (const packet of aPackets.packets()) {
        if (Number.isFinite(Number(packet.timestamp))) packetTimestamps.audio.push(Number(packet.timestamp));
        if (Number.isFinite(Number(packet.duration))) packetDurations.audio.push(Number(packet.duration));
      }
      evidence.frameCount = packetTimestamps.video.length;
      evidence.frameCountMatch = evidence.frameCount === expected.frameCount;
      if (!evidence.frameCountMatch) evidence.videoSamplesDecoded = false;
      const vPairs = packetTimestamps.video.map((timestamp, i) => ({ timestamp, duration: packetDurations.video[i] || 0 })).sort((a, b) => a.timestamp - b.timestamp);
      const aPairs = packetTimestamps.audio.map((timestamp, i) => ({ timestamp, duration: packetDurations.audio[i] || 0 })).sort((a, b) => a.timestamp - b.timestamp);
      const hasVideoPts = vPairs.length > 0, hasAudioPts = aPairs.length > 0;
      evidence.ptsMonotonic = hasVideoPts && hasAudioPts &&
        vPairs.every((v, i) => i === 0 || v.timestamp > vPairs[i - 1].timestamp) &&
        aPairs.every((v, i) => i === 0 || v.timestamp > aPairs[i - 1].timestamp);
      if (hasVideoPts && hasAudioPts) {
        const presentation = esMeasurePresentedAVDrift(
          vPairs, aPairs, Number(videoFirst || 0), expected.duration, expected.fps
        );
        evidence.avDriftMs = presentation.avDriftMs;
        evidence.avDriftToleranceMs = presentation.avDriftToleranceMs;
        evidence.audioPrimingMs = presentation.audioPrimingMs;
        evidence.audioPaddingMs = presentation.audioPaddingMs;
        evidence.audioPresentationStart = presentation.audioPresentationStart;
        evidence.audioPresentationEnd = presentation.audioPresentationEnd;
      }
    }
    const audioSink = new lib.AudioBufferSink(audio);
    const audioWindows = []; let peak = 0, anyAudio = false;
    for await (const chunk of audioSink.buffers(0, expected.duration)) {
      const buffer = chunk?.buffer;
      if (!buffer) continue;
      const chunkStart = Number.isFinite(Number(chunk.timestamp)) ? Number(chunk.timestamp) : 0;
      const sampleRate = Number(buffer.sampleRate) || Number(audio.sampleRate) || 48000;
      const firstSample = Math.max(0, Math.min(buffer.length, Math.ceil((0 - chunkStart) * sampleRate)));
      const endSample = Math.max(firstSample, Math.min(buffer.length, Math.ceil((expected.duration - chunkStart) * sampleRate)));
      if (endSample <= firstSample) continue;
      anyAudio = true;
      const channels = Math.min(2, buffer.numberOfChannels);
      let sum = 0, n = 0;
      for (let ch = 0; ch < channels; ch++) {
        const data = buffer.getChannelData(ch);
        for (let i = firstSample; i < endSample; i++) { const v = Math.abs(data[i]); if (v > peak) peak = v; sum += data[i] * data[i]; n++; }
      }
      const visibleStart = Math.max(0, chunkStart + firstSample / sampleRate);
      const visibleEnd = Math.min(expected.duration, chunkStart + endSample / sampleRate);
      audioWindows.push({ start: visibleStart, end: visibleEnd, rms: Math.sqrt(sum / Math.max(1, n)) });
    }
    evidence.audioSamplesDecoded = anyAudio;
    evidence.audioPeakDbfs = peak > 0 ? 20 * Math.log10(peak) : -120;
    evidence.audioHeadroomReductionDb = Number(lastAudioLimiterGainDb) || 0;
    const silence = []; let silenceStart = null;
    for (const w of audioWindows) {
      const quiet = w.rms < 0.000316;
      if (quiet && silenceStart === null) silenceStart = w.start;
      if (!quiet && silenceStart !== null) { if (w.start - silenceStart >= .5) silence.push({ start: Math.max(0, silenceStart), end: w.start }); silenceStart = null; }
    }
    if (silenceStart !== null && audioWindows.length) { const end = audioWindows[audioWindows.length - 1].end; if (end - silenceStart >= .5) silence.push({ start: Math.max(0, silenceStart), end: Math.min(expected.duration, end) }); }
    evidence.audioSilenceSegments = silence;
    evidence.cropWarnings = [...trackingWarnings, ...compositionWarnings];
    if (!evidence.containerParsed) throw new Error('Nie udało się jednoznacznie rozpoznać kontenera końcowego.');
    if (!evidence.ptsMonotonic || !Number.isFinite(evidence.avDriftMs)) throw new Error('Parser nie udostępnił wystarczających danych PTS do potwierdzenia synchronizacji A/V.');
    return evidence;
  } catch (e) {
    evidence.parserError = e.message || String(e);
    return evidence;
  } finally {
    try { input?.dispose?.(); } catch {}
  }
}

function showV5Diagnostics(result) {
  const host = $('v5Status');
  if (!host) return;
  const status = result.status || 'NOT_CHECKED';
  const errors = result.errors || [], warnings = result.warnings || [];
  host.innerHTML = '';
  const line = document.createElement('div'); line.className = 'message ' + (status === 'VALID' || status === 'PASS' ? 'good' : status === 'FAIL' ? 'bad' : 'warn');
  line.textContent = 'EDIT STUDIO v5.0 · ' + status + (result.qaStatus ? ' · Final QA: ' + result.qaStatus : ''); host.append(line);
  for (const message of errors.slice(0, 8)) { const d = document.createElement('div'); d.className = 'tiny'; d.style.color = '#ffb6c0'; d.textContent = 'BŁĄD · ' + message; host.append(d); }
  for (const message of warnings.slice(0, 8)) { const d = document.createElement('div'); d.className = 'tiny'; d.textContent = 'UWAGA · ' + message; host.append(d); }
  if (!errors.length && !warnings.length) { const d = document.createElement('div'); d.className = 'tiny'; d.textContent = 'Brak błędów i ostrzeżeń na tym etapie.'; host.append(d); }
}

async function runPostFinalizeQA(lib, result, duration, fps, frameCount) {
  const blob = new Blob([result.buffer], { type: result.mime });
  const evidence = await verifyFinalizedBlob(lib, blob, { ext: result.ext, duration, fps, frameCount });
  const qa = ES_EXPORT.validateFinalizedFile(evidence);
  return { blob, evidence, qa };
}

let renderStartedAt = 0;
async function startExport() {
  if (rendering) return;
  if (!canonicalPlan || !compiledPlan || !videoFile || !audioFile || !videoSink) { setStatus('exportStatus', 'Dodaj film, muzykę i poprawny plan v5.', 'warn'); return; }
  await stopPreview();
  rendering = true; renderCancelled = false; renderStartedAt = performance.now();
  $('exportBtn').disabled = true; $('cancelExportBtn').disabled = false; $('exportBtn').textContent = 'PRZYGOTOWANIE…'; $('downloadBox').style.display = 'none';
  if (outputBlobUrl) { URL.revokeObjectURL(outputBlobUrl); outputBlobUrl = null; }
  renderDiagnostics = ES_DIAG.createDiagnostics();
  lastRenderReport = null; compositionWarnings = []; lastAudioLimiterGainDb = 0;
  updateProgress(0, 'Preflight wejść, planu i enkodera…');
  try {
    const lib = await ensureMediabunny();
    if (!compiledPlan || compiledPlan.timeline.fps !== plan.output.fps || Math.abs(compiledPlan.timeline.duration - plan.output.duration) > 1e-6) await compileCanonicalPlan(canonicalPlan);
    const fps = Number(plan.output.fps), width = Number(plan.output.width), height = Number(plan.output.height), duration = Number(plan.output.duration), frameCount = compiledPlan.timeline.totalFrames;
    if (!duration || duration > 90) throw new Error('Projekt musi mieć dodatni czas do 90 sekund.');
    if (frameCount > 5400) throw new Error('Projekt przekracza lokalny limit 5400 klatek.');
    if (width !== 720 && width !== 1080) throw new Error('Wspierane wymiary wyjściowe: 720x1280 lub 1080x1920.');
    if (height !== Math.round(width * 16 / 9)) throw new Error('Output nie ma proporcji 9:16.');
    if (fps === 60 && width === 1080) { /* allowed only as experimental runtime profile; hardware validation still not implied */ }
    previewMode = false; $('resolution').value = String(width); $('fps').value = String(fps); setExportCanvas(width, height);
    const decoded = decodedAudioCache || await decodeAudioFile(audioFile); decodedAudioCache = decoded;
    if (decoded.numberOfChannels !== 1 && decoded.numberOfChannels !== 2) throw new Error('Obsługiwane są wyłącznie pliki mono/stereo. Nie wykonuję automatycznego downmixu.');
    const sourceRate = decoded.sampleRate, outputRate = Number(plan.output.audio_sample_rate || sourceRate);
    if (!Number.isInteger(outputRate) || outputRate < 8000) throw new Error('Nieprawidłowy output.audio_sample_rate.');
    const audioStart = performance.now(); const audioSegment = await makeAudioSegment(decoded, canonicalPlan); renderDiagnostics.recordStage('audio', performance.now() - audioStart);
    const mp4 = await probeCodec('mp4', width, height, fps, outputRate, decoded.numberOfChannels);
    const webm = await probeCodec('webm', width, height, fps, outputRate, decoded.numberOfChannels);
    if (!mp4 && !webm) throw new Error('Brak wspieranej konfiguracji WebCodecs dla MP4/H.264+Aac i WebM/VP8+Opus.');
    updateProgress(.02, 'Kompilacja klatek zakończona: ' + frameCount + ' klatek. Dekoduję źródłowe obrazy…');
    const predecodeStart = performance.now(); const predecoded = await predecodeSourceFrames(compiledPlan.schedule); renderDiagnostics.recordStage('predecode', performance.now() - predecodeStart);
    let result = null, lastError = null;
    const candidates = mp4 ? [mp4, ...(webm ? [webm] : [])] : [webm];
    for (let i = 0; i < candidates.length; i++) {
      try {
        updateProgress(.15, 'Kodowanie ' + candidates[i].format.toUpperCase() + '…');
        result = await encodeTimeline(lib, candidates[i], width, height, fps, duration, frameCount, audioSegment, compiledPlan.schedule);
        break;
      } catch (error) {
        lastError = error;
        const classification = error.v5Classification || ES_EXPORT.classifyError(error.renderStage || 'unknown', error);
        const canFallback = candidates[i].format === 'mp4' && webm && ES_EXPORT.shouldFallback(classification, { webmSupported: true, target: 'mp4' });
        if (!canFallback) throw error;
        rendering = true; $('cancelExportBtn').disabled = false;
        updateProgress(.2, 'Potwierdzony błąd MP4 (' + classification.class + '). Przywracam klatki źródłowe i ponawiam jako WebM…');
        const fallbackPredecodeStart = performance.now();
        await predecodeSourceFrames(compiledPlan.schedule);
        renderDiagnostics.recordStage('predecode', performance.now() - fallbackPredecodeStart);
      }
    }
    if (!result) throw lastError || new Error('Nie utworzono pliku wyjściowego.');
    updateProgress(.97, 'Otwieram plik przez parser, dekoduję próbki obrazu i audio, sprawdzam PTS/A-V…');
    const qaStart = performance.now();
    const verification = await runPostFinalizeQA(lib, result, duration, fps, frameCount);
    renderDiagnostics.recordStage('buffer', performance.now() - qaStart);
    const qa = verification.qa, blob = verification.blob, evidence = verification.evidence;
    const report = {
      file_ok: qa.status === 'PASS', duration_match: evidence.durationMatch === true,
      tracks_ok: evidence.hasVideo === true && evidence.hasAudio === true,
      last_frame_present: evidence.lastFramePresent === true,
      audio_peak_dbfs: evidence.audioPeakDbfs,
      audio_headroom_reduction_db: evidence.audioHeadroomReductionDb,
      audio_encoder_priming_ms: evidence.audioPrimingMs,
      audio_encoder_padding_ms: evidence.audioPaddingMs,
      audio_silence_segments: evidence.audioSilenceSegments,
      crop_warnings: evidence.cropWarnings,
      av_drift_ms: evidence.avDriftMs,
      warnings: [...qa.warnings, ...qa.notChecked, ...(evidence.parserError ? [evidence.parserError] : [])],
      score: qa.status === 'PASS' ? Math.max(0, 100 - evidence.cropWarnings.length * 2 - evidence.audioSilenceSegments.length) : 0
    };
    canonicalPlan.validation_report = { render_qa: report };
    renderDiagnostics.setCounters({ cacheEntries: frameCache.size, blobBytes: sourceFrameBlobBytes, encodedFrames: frameCount, outputBytes: blob.size });
    const diagnostics = renderDiagnostics.snapshot({ profile: width + 'x' + height + '@' + fps, format: result.ext, qa_status: qa.status, frame_count: frameCount, source_file: videoFile.name, audio_file: audioFile.name });
    lastRenderReport = { schema: 'edit-studio-render-report', version: 1, qa: report, parser_evidence: evidence, diagnostics };
    $('v5ReportBtn').disabled = false;
    if (qa.status !== 'PASS') {
      updateProgress(1, 'Plik powstał, ale kontrola końcowa nie pozwala go pobrać. QA: ' + qa.status + '.');
      const details = [...qa.errors, ...qa.notChecked].slice(0, 7).join(' | ');
      setStatus('exportStatus', 'Final file QA: ' + qa.status + '. Pobieranie pozostaje zablokowane. ' + details, 'bad');
      showV5Diagnostics({ status: qa.status, qaStatus: qa.status, errors: qa.errors, warnings: [...qa.warnings, ...qa.notChecked] });
      return;
    }
    if (outputBlobUrl) URL.revokeObjectURL(outputBlobUrl);
    outputBlobUrl = URL.createObjectURL(blob);
    $('downloadLink').href = outputBlobUrl; $('downloadLink').download = safeName($('projectName').value) + '.' + result.ext;
    $('downloadInfo').textContent = fmtSize(blob.size) + ' · ' + result.mime + ' · ' + formatTime(duration) + ' · ' + frameCount + ' klatek · QA PASS';
    $('downloadBox').style.display = 'block';
    updateProgress(1, 'Gotowe. Plik przeszedł parser/dekoder QA. Render: ' + (result.renderSeconds || 0).toFixed(1) + ' s.');
    setStatus('planMessage', 'Eksport ' + result.ext.toUpperCase() + ' zakończony. Final QA PASS: kontener, ścieżki, próbki, ostatnia klatka, PTS, A/V i audio.' + (lastAudioLimiterGainDb > 0 ? ' Zastosowano bezpieczny zapas audio: -' + lastAudioLimiterGainDb.toFixed(2) + ' dB.' : '') + ' To nie jest jeszcze test wydajności Redmi 14C.', 'good');
    setStatus('exportStatus', 'Final file QA: PASS. Plik jest dostępny do pobrania.', 'good');
    showV5Diagnostics({ status: 'PASS', qaStatus: 'PASS', errors: [], warnings: [...qa.warnings, ...qa.notChecked] });
  } catch (e) {
    const cls = e.v5Classification?.class || (e.cancelled ? 'cancel' : 'unknown');
    const msg = 'Eksport przerwany [' + cls + ']: ' + e.message + (e.renderStage ? ' · etap: ' + e.renderStage : '');
    setStatus('exportStatus', msg, 'bad');
    renderDiagnostics?.recordError(e.renderStage || 'unknown', e);
    if (outputBlobUrl) { URL.revokeObjectURL(outputBlobUrl); outputBlobUrl = null; }
    $('downloadBox').style.display = 'none';
    showV5Diagnostics({ status: 'FAIL', errors: [msg], warnings: [] });
  } finally {
    clearSourceCaches(); rendering = false;
    $('exportBtn').disabled = !(canonicalPlan && compiledPlan && videoSink && audioFile);
    $('exportBtn').textContent = '▶ GENERUJ GOTOWY EDIT'; $('cancelExportBtn').disabled = true;
    previewMode = true;
    setPreviewCanvas();
    if (canonicalPlan && compiledPlan && videoSink) { try { await drawAt(previewTime); } catch {} }
    if (renderDiagnostics && !lastRenderReport) {
      const diagnostics = renderDiagnostics.snapshot({ qa_status: 'NOT_CHECKED' });
      lastRenderReport = { schema: 'edit-studio-render-report', version: 1, qa: { status: 'NOT_CHECKED' }, diagnostics };
      $('v5ReportBtn').disabled = false;
    }
  }
}

function downloadFullPlan() {
  if (!canonicalPlan) { setStatus('exportStatus', 'Brak planu v5.', 'warn'); return; }
  downloadBlob(new Blob([JSON.stringify(canonicalPlan, null, 2)], { type: 'application/json' }), safeName($('projectName').value) + '-plan-v5.json');
}
function saveV5Project() {
  if (!canonicalPlan) { setStatus('exportStatus', 'Najpierw wczytaj plan v5.', 'warn'); return; }
  try {
    const arr = JSON.parse(localStorage.getItem('editStudioProjectsV5') || '[]');
    arr.unshift({ id: Date.now(), name: $('projectName').value.trim() || 'EDIT STUDIO', date: new Date().toISOString(), plan: canonicalPlan });
    localStorage.setItem('editStudioProjectsV5', JSON.stringify(arr.slice(0, 30)));
    renderSavedProjects(); setStatus('exportStatus', 'Zapisano pełny plan v5 w pamięci przeglądarki. Media pozostają lokalne i wymagają ponownego wyboru po odświeżeniu.', 'good');
  } catch (e) { setStatus('exportStatus', 'Nie udało się zapisać projektu: ' + e.message, 'bad'); }
}
function renderSavedProjects() {
  const host = $('savedProjects'); if (!host) return;
  let arr = []; try { arr = JSON.parse(localStorage.getItem('editStudioProjectsV5') || '[]'); } catch {}
  host.innerHTML = '';
  if (!arr.length) { host.innerHTML = '<div class="empty">Brak zapisanych planów v5. Oryginalne projekty v3 mogą nadal być zapisane osobno.</div>'; return; }
  arr.forEach(item => {
    const row = document.createElement('div'); row.className = 'projectrow';
    const info = document.createElement('div'), title = document.createElement('strong'), meta = document.createElement('small');
    title.textContent = item.name; meta.textContent = new Date(item.date).toLocaleString('pl-PL') + ' · ' + (item.plan?.render_plan?.clips?.length || 0) + ' klipów · JSON v5'; info.append(title, meta);
    const actions = document.createElement('div'); actions.className = 'actions';
    const load = document.createElement('button'); load.className = 'btn'; load.textContent = 'Wczytaj';
    load.addEventListener('click', async () => {
      try {
        const local = await getLocalAudioMeasurements().catch(() => item.plan.audio_measurements);
        const p = esClone(item.plan); if (local) p.audio_measurements = local;
        if (p.validation_report) delete p.validation_report;
        window.EDIT_STUDIO_V5_KEEP_PLAN = true;
        const compiled = await compileCanonicalPlan(p);
        $('planBox').value = JSON.stringify(p, null, 2); $('projectName').value = item.name;
        $('resolution').value = String(plan.output.width); $('fps').value = String(plan.output.fps); $('fit').value = plan.output.fit;
        setExportCanvas(plan.output.width, plan.output.height); renderClipList(); renderTimeline(); updateReadyPlan(); switchTab('studio'); await seekPreview(0);
        setStatus('planMessage', 'Wczytano kompletny plan v5. ' + compiled.timeline.totalFrames + ' klatek w compiledPlan. Wybierz lokalne media, jeśli nie są aktywne.', 'good');
      } catch (e) { setStatus('planMessage', 'Nie udało się wczytać projektu: ' + e.message, 'bad'); }
    });
    const del = document.createElement('button'); del.className = 'btn ghost'; del.textContent = 'Usuń'; del.addEventListener('click', () => { const next = arr.filter(x => x.id !== item.id); localStorage.setItem('editStudioProjectsV5', JSON.stringify(next)); renderSavedProjects(); });
    actions.append(load, del); row.append(info, actions); host.append(row);
  });
}

function esInstallOverrides() {
  const versionLabel = document.querySelector('.brand small'); if (versionLabel) versionLabel.textContent = 'LOCAL NON-LINEAR EDIT ENGINE · v5.0';
  document.title = 'EDIT STUDIO v5.0 · SMOOTHNESS QUALITY FIX';
  const notice = document.querySelector('.message.warn');
  if (notice && notice.textContent.includes('Redmi 13C')) notice.textContent = 'Profil bazowy do testów Redmi 14C: 720p / 30 FPS. 1080p i 60 FPS pozostają warunkowe do czasu potwierdzenia na urządzeniu.';
  const exportCard = $('exportBtn')?.closest('.card');
  if (exportCard && !$('v5Status')) {
    const panel = document.createElement('div'); panel.className = 'divider'; exportCard.append(panel);
    const head = document.createElement('div'); head.className = 'cardhead'; head.innerHTML = '<h3>Kontrola EDIT STUDIO v5.0</h3><span class="tiny">A · B · C · D · E</span>'; exportCard.append(head);
    const status = document.createElement('div'); status.id = 'v5Status'; status.innerHTML = '<div class="message warn">Plan, kompilacja i final QA: NOT CHECKED.</div>'; exportCard.append(status);
    const btns = document.createElement('div'); btns.className = 'actions';
    const report = document.createElement('button'); report.id = 'v5ReportBtn'; report.className = 'btn ghost'; report.textContent = 'Pobierz raport QA'; report.disabled = true;
    report.addEventListener('click', () => { if (lastRenderReport) downloadBlob(new Blob([JSON.stringify(lastRenderReport, null, 2)], { type: 'application/json' }), safeName($('projectName').value) + '-render-qa.json'); });
    const planBtn = document.createElement('button'); planBtn.className = 'btn ghost'; planBtn.textContent = 'Pobierz pełny JSON v5'; planBtn.addEventListener('click', downloadFullPlan);
    btns.append(report, planBtn); exportCard.append(btns);
    const note = document.createElement('div'); note.className = 'notice'; note.textContent = 'Download filmu zostaje udostępniony dopiero po odczycie kontenera i dekodowaniu rzeczywistych próbek. Brak dowodów = NOT CHECKED. Testy Redmi 14C wykonuje się dopiero po ukończeniu całej aplikacji.'; exportCard.append(note);
    // Keep the A-R device acceptance tests visible, persistent and explicitly untested until the real phone run.
    const details = document.createElement('details'); details.style.marginTop = '12px';
    const summary = document.createElement('summary'); summary.textContent = 'Końcowa checklista Redmi 14C · testy A–R (18 scenariuszy)'; summary.style.cursor = 'pointer'; summary.style.fontSize = '11px'; summary.style.fontWeight = '750'; details.append(summary);
    const intro = document.createElement('p'); intro.className = 'tiny'; intro.textContent = 'Domyślnie wszystkie pozycje mają NOT_RUN. Zaznaczenie wyniku następuje dopiero po rzeczywistym teście na telefonie. Te pola nie zmieniają statusu QA eksportu.'; details.append(intro);
    const device = document.createElement('div'); device.className = 'two';
    const deviceFields = [['ram','RAM urządzenia'],['android','Android'],['chrome','Chrome']];
    for (const [key,labelText] of deviceFields) { const f = document.createElement('div'); f.className = 'field'; const l = document.createElement('label'); l.textContent = labelText; const input = document.createElement('input'); input.id = 'v5Device_' + key; input.placeholder = 'Do uzupełnienia na telefonie'; input.style.width = '100%'; input.style.minWidth = '0'; input.style.border = '1px solid #2c394e'; input.style.borderRadius = '10px'; input.style.background = '#0c121c'; input.style.color = 'var(--text)'; input.style.padding = '9px'; f.append(l,input); device.append(f); }
    details.append(device);
    const tests = [
      ['A','720p/30 · 5 s · bez efektów','Baseline: poprawny plik, rozdzielczość, FPS i ścieżki.'],
      ['B','720p/30 · speed ramp + tracking','Deterministyczny crop; limity pan i zoom.'],
      ['C','720p/30 · 15 s · glitch + blur','Brak crash; pomiar czasu i pamięci.'],
      ['D','1080p/30 · 10 s','Gotowy plik przechodzi końcowy QA.'],
      ['E','1080p/60 · 10 s','Działa albo zwraca czytelny błąd bez uszkodzonego pliku.'],
      ['F','Wymuszony błąd kodeka MP4','WebM wyłącznie dla potwierdzonego codec_init/codec_frame/muxer.'],
      ['G','Anulowanie eksportu','UI wraca, cache zwolniony, cleanup idempotentny.'],
      ['H','Reverse i freeze','Reverse monotoniczny; freeze trzyma jedną klatkę i crop.'],
      ['I','Gap: black / hold / freeze','Każdy typ wypełnia dokładnie żądany zakres.'],
      ['J','Fade out','Ostatnia klatka i audio fade zgodne z planem.'],
      ['K','Pan po przekątnej na limicie','Pan nie przekracza limitu + tolerancja.'],
      ['L','Zoom na limicie','Zmiana scale/s nie przekracza limitu + tolerancja.'],
      ['M','source_end < output.duration','Cisza po source_end jest identyczna w preview i eksporcie.'],
      ['N','Fade in / fade out','Parity obwiedni preview/export do 50 ms.'],
      ['O','off_grid_intentional','Brak false error; rationale wymagane.'],
      ['P','intentional_black','Rationale i minimalny czas zgodne z planem.'],
      ['Q','OOM w videoSource.add','Klasa memory; bez fallbacku.'],
      ['R','Błąd composeFrameAt','Klasa composition; bez fallbacku.']
    ];
    let saved = {}; try { saved = JSON.parse(localStorage.getItem('editStudioDeviceTestsAR') || '{}'); } catch {}
    const table = document.createElement('div'); table.style.display = 'grid'; table.style.gap = '7px';
    for (const [id,labelText,criterion] of tests) {
      const row = document.createElement('div'); row.className = 'projectrow'; row.style.alignItems = 'center';
      const info = document.createElement('div'); const strong = document.createElement('strong'); strong.textContent = id + ' · ' + labelText; const small = document.createElement('small'); small.textContent = criterion; info.append(strong,small);
      const select = document.createElement('select'); select.id = 'v5DeviceTest_' + id; select.style.maxWidth = '116px'; select.style.padding = '8px'; select.style.borderRadius = '9px'; select.style.background = '#0c121c'; select.style.color = 'var(--text)'; select.style.border = '1px solid #2c394e';
      for (const [value,textLabel] of [['NOT_RUN','NOT RUN'],['PASS','PASS'],['FAIL','FAIL'],['BLOCKED','BLOCKED']]) { const opt = document.createElement('option'); opt.value = value; opt.textContent = textLabel; select.append(opt); }
      select.value = saved[id] || 'NOT_RUN'; select.addEventListener('change', () => { const current = {}; for (const [testId] of tests) current[testId] = $('v5DeviceTest_' + testId).value; try { localStorage.setItem('editStudioDeviceTestsAR', JSON.stringify(current)); } catch {} }); row.append(info,select); table.append(row);
    }
    details.append(table);
    const downloadTests = document.createElement('button'); downloadTests.className = 'btn ghost full'; downloadTests.style.marginTop = '9px'; downloadTests.textContent = 'Pobierz wyniki testów Redmi A–R (JSON)';
    downloadTests.addEventListener('click', () => { const results = {}; for (const [testId] of tests) results[testId] = $('v5DeviceTest_' + testId)?.value || 'NOT_RUN'; const metadata = {}; for (const [key] of deviceFields) metadata[key] = $('v5Device_' + key)?.value || null; downloadBlob(new Blob([JSON.stringify({ schema:'edit-studio-device-tests', version:1, device:'Xiaomi Redmi 14C', metadata, tests:results, exported_at:new Date().toISOString(), note:'Wyniki należy uzupełnić po realnym teście urządzeniowym.' }, null, 2)], { type:'application/json' }), 'EDIT-STUDIO-Redmi-14C-tests-A-R.json'); });
    details.append(downloadTests); exportCard.append(details);
  }
  // Intercept controls whose original listener captured v3.2 functions.
  $('videoInput')?.addEventListener('change', () => { clearPreviewFrames(); }, true);
  $('makePromptBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); createPrompt(); }, true);
  $('parsePlanBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); parsePlan(); }, true);
  $('exportBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); startExport(); }, true);
  $('saveProjectBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); saveV5Project(); }, true);
  $('downloadProjectBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); downloadFullPlan(); }, true);
  $('exportPlanBtn')?.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); downloadFullPlan(); }, true);
  $('clearPlanBtn')?.addEventListener('click', e => {
    e.preventDefault(); e.stopImmediatePropagation(); canonicalPlan = null; compiledPlan = null; plan = null; window.EDIT_STUDIO_CANONICAL_PLAN_READY = false; trackingFramesByClip.clear(); $('planBox').value = ''; $('downloadBox').style.display = 'none'; renderClipList(); renderTimeline(); updateReadyPlan(); drawPlaceholder('OCZEKIWANIE NA PLAN GEMINI'); showV5Diagnostics({ status: 'NOT_CHECKED', errors: [], warnings: [] }); window.dispatchEvent(new CustomEvent('EDIT_STUDIO_PLAN_INVALID')); setStatus('planMessage', 'Wyczyszczono plan v5.', '');
  }, true);
  $('resolution')?.addEventListener('change', e => { if (!canonicalPlan) return; e.preventDefault(); e.stopImmediatePropagation(); plan.output.width = Number($('resolution').value); plan.output.height = plan.output.width === 1080 ? 1920 : 1280; refreshCurrentCompilation(); }, true);
  $('resolution')?.addEventListener('change', () => updateSourceQualitySummary());
  $('fps')?.addEventListener('change', async e => {
    e.preventDefault(); e.stopImmediatePropagation();
    if (!canonicalPlan) { setStatus('planMessage', 'Najpierw wczytaj plan montażu. Potem wybór FPS zostanie zastosowany do eksportu.', 'warn'); return; }
    plan.output.fps = Number($('fps').value);
    const ok = await refreshCurrentCompilation();
    updateSourceQualitySummary();
    if (ok) setStatus('planMessage', 'Ustawiono ' + plan.output.fps + ' FPS dla gotowego eksportu. Podgląd na żywo nie pokazuje różnicy 30/60 FPS.', 'good');
  }, true);
  $('fit')?.addEventListener('change', async e => {
    e.preventDefault(); e.stopImmediatePropagation();
    if (!canonicalPlan) { setStatus('planMessage', 'Najpierw wczytaj plan montażu. Potem wybierz sposób dopasowania kadru.', 'warn'); return; }
    plan.output.fit = $('fit').value;
    const ok = await refreshCurrentCompilation();
    updateSourceQualitySummary();
    if (ok) {
      const message = plan.output.fit === 'contain'
        ? 'Włączono Pokaż cały obraz: żaden fragment filmu nie powinien być obcięty. Przy innych proporcjach pojawią się czarne pasy. Tracking kadru jest pomijany.'
        : 'Włączono Wypełnij 9:16: obraz wypełnia ekran, ale boki lub góra/dół mogą zostać przycięte.';
      setStatus('planMessage', message, 'good');
    }
  }, true);
  $('cameraTracking')?.addEventListener('change', () => { if (!canonicalPlan) return; if (!$('cameraTracking').checked) { for (const clip of plan.clips) if (clip.camera_tracking) clip.camera_tracking.enabled = false; refreshCurrentCompilation(); } else setStatus('planMessage', 'Tracking można włączyć tylko po imporcie planu v5 z prawdziwymi BBox keyframes.', 'warn'); }, true);
  window.EDIT_STUDIO_V5_AUDIO_READY = async function () {
    if (!canonicalPlan) return;
    try { const audioMeasurements = await getLocalAudioMeasurements(); const next = esClone(canonicalPlan); next.audio_measurements = audioMeasurements; await compileCanonicalPlan(next); renderClipList(); renderTimeline(); updateReadyPlan(); if (videoSink) await drawAt(previewTime); }
    catch (e) { compiledPlan = null; updateReadyPlan(); setStatus('planMessage', 'Plan wymaga ponownej walidacji po zmianie muzyki: ' + e.message, 'bad'); }
  };
  renderSavedProjects(); updateReadyPlan();
}

async function refreshCurrentCompilation() {
  if (!canonicalPlan) return false;
  try {
    await compileCanonicalPlan(canonicalPlan);
    setExportCanvas(plan.output.width, plan.output.height);
    renderClipList(); renderTimeline(); updateReadyPlan();
    await drawAt(previewTime);
    return true;
  } catch (e) {
    compiledPlan = null; updateReadyPlan();
    setStatus('planMessage', 'Zmiana ustawień unieważniła plan: ' + e.message, 'bad');
    return false;
  }
}

// The base decoder calls this hook after the real local video track is ready.
window.EDIT_STUDIO_V5_MEDIA_READY = async function () {
  if (!canonicalPlan) return;
  try { await compileCanonicalPlan(canonicalPlan); renderClipList(); renderTimeline(); updateReadyPlan(); await drawAt(0); }
  catch (e) { compiledPlan = null; updateReadyPlan(); setStatus('planMessage', 'Plan nie pasuje do nowego filmu: ' + e.message, 'bad'); }
};


// FIX3: smooth mobile preview, cached 360px frames at <=20 FPS, no clearing to black while decode is pending.
function clearPreviewFrames() {
  previewFrameVersion++;
  previewFrameBlobs.clear();
  previewFrameBytes = 0;
  previewFrameReady = false;
  previewFramePromise = null;
  previewFrameStride = Math.max(1, Math.ceil((compiledPlan?.timeline?.fps || 30) / PREVIEW_TARGET_FPS));
  previewFrameIndices = [];
  previewCacheFallback = false;
  for (const value of frameCache.values()) if (value && typeof value.close === 'function') { try { value.close(); } catch {} }
  frameCache.clear();
}

function setPreviewCanvas() {
  if (rendering) return;  const w = PREVIEW_FRAME_MAX_WIDTH;
  const h = Math.round(w * 16 / 9);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  configureCanvasQuality();
}

async function previewBlobToFrame(blob) {
  if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    if (img.decode) await img.decode();
    else await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
    const cctx = c.getContext('2d', { alpha: false });
    cctx.drawImage(img, 0, 0);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

function getPreviewSampleIndex(rawIndex) {
  if (!previewFrameIndices.length) return rawIndex;
  let low = 0, high = previewFrameIndices.length - 1, answer = previewFrameIndices[0];
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (previewFrameIndices[mid] <= rawIndex) { answer = previewFrameIndices[mid]; low = mid + 1; }
    else high = mid - 1;
  }
  return answer;
}

function enablePreviewDecodeFallback(reason) {
  clearPreviewFrames();
  previewCacheFallback = true;
  const schedule = compiledPlan?.schedule || [];
  const fps = compiledPlan?.timeline?.fps || 30;
  const duration = compiledPlan?.timeline?.duration || 0;
  const fallbackFps = 10;
  const count = Math.max(1, Math.ceil(duration * fallbackFps));
  for (let i = 0; i < count; i++) {
    const index = Math.min(schedule.length - 1, Math.round(i * fps / fallbackFps));
    if (previewFrameIndices[previewFrameIndices.length - 1] !== index) previewFrameIndices.push(index);
  }
  if (schedule.length && previewFrameIndices[previewFrameIndices.length - 1] !== schedule.length - 1) previewFrameIndices.push(schedule.length - 1);
  previewFrameStride = Math.max(1, Math.ceil(fps / fallbackFps));
  $('previewState').textContent = 'Tryb oszczędny · dekodowanie na żądanie · maks. 10 FPS';
  setStatus('planMessage', 'Nie udało się przygotować cache podglądu. Włączam tryb oszczędny (maks. 10 FPS): ' + reason, 'warn');
}

async function preparePreviewFrames() {
  if (previewFrameReady && previewFrameBlobs.size) return { count: previewFrameBlobs.size, bytes: previewFrameBytes };
  if (previewFramePromise) return await previewFramePromise;
  if (!compiledPlan || !videoSink?.canvasesAtTimestamps) throw new Error('Dekoder nie udostępnia uporządkowanego dekodowania klatek dla podglądu.');
  const version = previewFrameVersion;
  previewFrameStride = Math.max(1, Math.ceil(compiledPlan.timeline.fps / PREVIEW_TARGET_FPS));
  previewFramePromise = (async () => {
    previewFrameBlobs.clear(); previewFrameBytes = 0; previewFrameReady = false;
    const unique = new Map();
    const schedule = compiledPlan.schedule;
    const totalFrames = schedule.length, timelineFps = compiledPlan.timeline.fps;
    const sampleCount = Math.max(1, Math.ceil(compiledPlan.timeline.duration * PREVIEW_TARGET_FPS));
    previewFrameIndices = [];
    for (let i = 0; i < sampleCount; i++) {
      const frameIndex = Math.min(totalFrames - 1, Math.round(i * timelineFps / PREVIEW_TARGET_FPS));
      if (previewFrameIndices[previewFrameIndices.length - 1] !== frameIndex) previewFrameIndices.push(frameIndex);
    }
    if (previewFrameIndices[previewFrameIndices.length - 1] !== totalFrames - 1) previewFrameIndices.push(totalFrames - 1);
    for (const frameIndex of previewFrameIndices) {
      const frame = schedule[frameIndex];
      for (const item of frame?.active || []) {
        const t = Number(item.sourceTime);
        if (Number.isFinite(t) && t >= 0 && t < videoDuration) unique.set(frameKey(t), Number(frameKey(t)));
      }
    }
    // Include held-frame sources so pauses/gaps can render without random decoder seeks.
    for (const i of previewFrameIndices) {
      const f = schedule[i];
      if (f?.kind === 'hold' && Number.isInteger(f.holdFrame)) {
        const heldIndex = getPreviewSampleIndex(Math.max(0, Math.min(totalFrames - 1, f.holdFrame)));
        for (const item of schedule[heldIndex]?.active || []) {
          const t = Number(item.sourceTime);
          if (Number.isFinite(t) && t >= 0 && t < videoDuration) unique.set(frameKey(t), Number(frameKey(t)));
        }
      }
    }
    const times = [...unique.values()].sort((a, b) => a - b);
    if (!times.length) throw new Error('Nie znaleziono żadnych klatek źródłowych do podglądu.');
    const absolute = times.map(t => videoFirstTimestamp + t);
    let index = 0, missing = 0;
    $('previewState').textContent = 'Przygotowuję lekki podgląd 360p / maks. 20 FPS…';
    for await (const wrapped of videoSink.canvasesAtTimestamps(absolute)) {
      if (version !== previewFrameVersion) return { count: 0, bytes: 0, cancelled: true };
      if (!wrapped?.canvas) { index++; missing++; continue; }
      const source = wrapped.canvas;
      const sw = source.width || source.videoWidth, sh = source.height || source.videoHeight;
      if (!sw || !sh) { index++; missing++; continue; }
      const factor = Math.min(1, PREVIEW_FRAME_MAX_WIDTH / sw, 640 / sh);
      const tw = Math.max(1, Math.round(sw * factor)), th = Math.max(1, Math.round(sh * factor));
      const small = document.createElement('canvas'); small.width = tw; small.height = th;
      const sctx = small.getContext('2d', { alpha: false });
      sctx.imageSmoothingEnabled = true; sctx.imageSmoothingQuality = 'low';
      sctx.drawImage(source, 0, 0, tw, th);
      const blob = await canvasToBlobSafe(small, 'image/webp', 0.68);
      const key = frameKey(times[index]);
      index++;
      if (version !== previewFrameVersion) return { count: 0, bytes: 0, cancelled: true };
      if (previewFrameBytes + blob.size > PREVIEW_FRAME_MAX_BYTES) {
        throw new Error('Pamięć lekkiego podglądu przekroczyłaby 48 MB. Skróć montaż lub zmniejsz liczbę różnych ujęć.');
      }
      previewFrameBlobs.set(key, blob); previewFrameBytes += blob.size;
      if (index % 8 === 0) {
        $('previewState').textContent = 'Podgląd: ' + index + '/' + times.length + ' klatek · ' + fmtSize(previewFrameBytes);
        await sleep(0);
      }
    }
    if (version !== previewFrameVersion) return { count: 0, bytes: 0, cancelled: true };
    if (missing > Math.max(2, Math.floor(times.length * .02)) || index !== times.length) {
      previewFrameBlobs.clear(); previewFrameBytes = 0;
      throw new Error('Dekoder zwrócił niekompletny zestaw klatek podglądu (' + (index - missing) + '/' + times.length + ').');
    }
    previewFrameReady = true;
    $('previewState').textContent = 'Lekki podgląd gotowy · do ' + PREVIEW_TARGET_FPS + ' FPS · ' + times.length + ' klatek · ' + fmtSize(previewFrameBytes);
    return { count: times.length, bytes: previewFrameBytes };
  })();
  try { return await previewFramePromise; }
  finally { if (version === previewFrameVersion) previewFramePromise = null; }
}

async function getSourceCanvas(sourceTime) {
  if (!videoSink) throw new Error('Dekoder filmu nie jest gotowy.');
  const key = frameKey(sourceTime);
  if (frameCache.has(key)) {
    const val = frameCache.get(key); frameCache.delete(key); frameCache.set(key, val); return val;
  }
  const previewBlob = previewMode ? previewFrameBlobs.get(key) : null;
  const exportBlob = !previewMode ? sourceFrameBlobs.get(key) : null;
  const blob = previewBlob || exportBlob || sourceFrameBlobs.get(key) || previewFrameBlobs.get(key);
  let frame = null;
  if (blob) frame = await previewBlobToFrame(blob);
  else {
    const wrapped = await videoSink.getCanvas(videoFirstTimestamp + Number(key));
    if (!wrapped?.canvas) throw new Error('Nie udało się pobrać klatki źródłowej ' + formatTime(sourceTime));
    const source = wrapped.canvas;
    const clone = document.createElement('canvas');
    clone.width = source.width || source.videoWidth; clone.height = source.height || source.videoHeight;
    const cctx = clone.getContext('2d', { alpha: false });
    cctx.drawImage(source, 0, 0, clone.width, clone.height); frame = clone;
  }
  frameCache.set(key, frame);
  while (frameCache.size > CACHE_LIMIT) {
    const first = frameCache.keys().next().value, old = frameCache.get(first);
    frameCache.delete(first); if (old && typeof old.close === 'function') { try { old.close(); } catch {} }
  }
  return frame;
}

async function composeFrameAt(t, instruction = null, drawToken = null, recursionDepth = 0) {
  const isStale = () => drawToken !== null && drawToken !== previewToken;
  const w = canvas.width, h = canvas.height;
  if (!plan?.clips?.length || !compiledPlan) {
    if (!isStale()) { ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h); }
    return;
  }
  const rawIndex = Math.max(0, Math.min(compiledPlan.schedule.length - 1, Math.floor(t * compiledPlan.timeline.fps + 1e-8)));
  const sampledIndex = previewMode && drawToken !== null
    ? getPreviewSampleIndex(rawIndex)
    : rawIndex;
  const frame = previewMode && drawToken !== null ? compiledPlan.schedule[sampledIndex] : (instruction || compiledPlan.schedule[rawIndex]);
  if (!frame) return;
  if (frame.kind === 'black') {
    if (!isStale()) { ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h); }
    return;
  }
  if (frame.kind === 'hold') {
    if (recursionDepth > 64) throw new Error('Zbyt wiele kolejnych odcinków hold_last_frame.');
    const rawHold = Math.max(0, Math.min(compiledPlan.schedule.length - 1, frame.holdFrame ?? (sampledIndex - 1)));
    const holdIndex = previewMode && drawToken !== null ? getPreviewSampleIndex(rawHold) : rawHold;
    if (holdIndex === sampledIndex) return;
    await composeFrameAt(holdIndex / compiledPlan.timeline.fps, compiledPlan.schedule[holdIndex], drawToken, recursionDepth + 1);
    if (isStale()) return;
    if (frame.fadeAlpha > 0) { ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, frame.fadeAlpha)); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
    return;
  }
  const active = frame.active || [];
  if (!active.length) {
    if (!isStale()) { ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h); }
    return;
  }
  if (active.length > 2) throw new Error('Kompozytor obsługuje maksymalnie dwie aktywne warstwy.');
  // Crucial: decode source frames first, then clear and repaint. A slow decoder no longer flashes black.
  if (active.length === 1) {
    const { clip, sourceTime } = active[0];
    const source = await getSourceCanvas(sourceTime);
    if (isStale()) return;
    ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h);
    drawOneFrame(source, clip, t, 1, null, sourceTime);
    return;
  }
  const aEntry = active[0], bEntry = active[1];
  const tr = frame.transition;
  if (!tr) throw new Error('Overlap w compiledPlan nie ma jawnego transition.');
  const p = easing((t - Number(tr.start)) / Math.max(.000001, Number(tr.duration)), tr.params?.easing || 'easeInOut');
  const outEntry = String(tr.from_clip) === String(aEntry.clip.id) ? aEntry : bEntry;
  const inEntry = outEntry === aEntry ? bEntry : aEntry;
  const [outSource, inSource] = await Promise.all([getSourceCanvas(outEntry.sourceTime), getSourceCanvas(inEntry.sourceTime)]);
  if (isStale()) return;
  ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, w, h);
  const type = tr.type;
  const modOut = transitionTransforms(type, p, 'out', w, h, tr.params || {}), modIn = transitionTransforms(type, p, 'in', w, h, tr.params || {});
  if (type === 'glitch') { modOut.glitch = (1 - p) * Math.max(3, Number(tr.params?.amount) || 14); modIn.glitch = p * Math.max(3, Number(tr.params?.amount) || 14); modIn.x += (p < .5 ? 1 : -1) * Math.sin(p * Math.PI * 18) * 3; }
  else if (type === 'flash' || type === 'crossfade') { modOut.alpha = 1 - p; modIn.alpha = p; }
  drawOneFrame(outSource, outEntry.clip, t, 1, modOut, outEntry.sourceTime);
  drawOneFrame(inSource, inEntry.clip, t, 1, modIn, inEntry.sourceTime);
  if (type === 'flash') { const opacity = (Number(tr.params?.opacity) || .7) * Math.sin(Math.PI * p); ctx.save(); ctx.globalAlpha = opacity; ctx.fillStyle = tr.params?.color || '#fff'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
}

async function drawAt(t) {
  if (!rendering) { previewMode = true; setPreviewCanvas(); }
  const token = ++previewToken;
  try {
    const safeTime = Math.max(0, Math.min(getDuration(), Number(t) || 0));
    const frameIndex = Math.max(0, Math.min((compiledPlan?.schedule?.length || 1) - 1, Math.floor(safeTime * (compiledPlan?.timeline?.fps || 30))));
    await composeFrameAt(safeTime, compiledPlan?.schedule?.[frameIndex] || null, token);
    if (token !== previewToken) return;
    previewTime = safeTime; updateTimeLabels(); $('scrubber').value = safeTime; $('stageHint').style.display = 'none';
  } catch (e) { if (token === previewToken) setStatus('planMessage', 'Podgląd: ' + e.message, 'bad'); }
}

async function stopPreview() {
  previewToken++; previewPlaying = false; cancelAnimationFrame(previewRaf); previewDrawBusy = false;
  if (previewAudioSource) { try { previewAudioSource.stop(); } catch {} try { previewAudioSource.disconnect(); } catch {} previewAudioSource = null; }
  if (previewAudioGain) { try { previewAudioGain.disconnect(); } catch {} previewAudioGain = null; }
  if (previewAudioContext) { const ac = previewAudioContext; previewAudioContext = null; try { await ac.close(); } catch {} }
  musicAudio.pause(); $('playBtn').textContent = '▶ Odtwórz';
}

async function startPreview() {
  if (!canonicalPlan || !compiledPlan || !videoSink) { setStatus('planMessage', 'Najpierw wczytaj poprawny plan v5.', 'warn'); return; }
  await stopPreview();
  try {
    previewMode = true; setPreviewCanvas();
    $('previewState').textContent = 'Przygotowuję lekki podgląd 360p…';
    if (!previewCacheFallback) {
      try {
        const prepared = await preparePreviewFrames();
        if (prepared.cancelled) return;
        previewCacheFallback = false;
      } catch (e) { enablePreviewDecodeFallback(e.message); }
    }
    previewPlaying = true; previewStartTime = previewTime; previewStartClock = performance.now();
    await startPreviewAudioAt(previewTime);
    $('playBtn').textContent = 'Ⅱ Pauza';
    let lastRenderedIndex = -1;
    const token = previewToken;
    const tick = now => {
      if (!previewPlaying || token !== previewToken) return;
      const t = previewStartTime + (now - previewStartClock) / 1000;
      if (t >= getDuration()) {
        previewTime = getDuration(); previewPlaying = false; $('playBtn').textContent = '▶ Odtwórz';
        const lastIndex = compiledPlan.schedule.length - 1;
        composeFrameAt(compiledPlan.schedule[lastIndex]?.t ?? Math.max(0, getDuration() - 1 / compiledPlan.timeline.fps), compiledPlan.schedule[lastIndex], token).finally(() => { stopPreview(); updateTimeLabels(); });
        return;
      }
      previewTime = t; $('scrubber').value = t; updateTimeLabels();
      const rawIndex = Math.min(compiledPlan.schedule.length - 1, Math.floor(t * compiledPlan.timeline.fps));
      const renderIndex = getPreviewSampleIndex(rawIndex);
      if (renderIndex !== lastRenderedIndex && !previewDrawBusy) {
        previewDrawBusy = true;
        composeFrameAt(t, compiledPlan.schedule[renderIndex], token)
          .then(() => { lastRenderedIndex = renderIndex; $('stageHint').style.display = 'none'; })
          .catch(e => { setStatus('planMessage', 'Podgląd: ' + e.message, 'bad'); stopPreview(); })
          .finally(() => { previewDrawBusy = false; });
      }
      previewRaf = requestAnimationFrame(tick);
    };
    previewRaf = requestAnimationFrame(tick);
  } catch (e) {
    await stopPreview();
    setStatus('planMessage', 'Nie udało się przygotować lekkiego podglądu: ' + e.message, 'bad');
    $('previewState').textContent = 'Podgląd niedostępny';
  }
}

async function seekPreview(t) {
  if (!canonicalPlan || !compiledPlan) return;
  if (previewPlaying || previewAudioContext || previewAudioSource) await stopPreview();
  else { previewToken++; cancelAnimationFrame(previewRaf); }
  previewMode = true; setPreviewCanvas();
  if (!previewFrameReady && !previewFramePromise && !previewCacheFallback) {
    try { await preparePreviewFrames(); }
    catch (e) { enablePreviewDecodeFallback(e.message); }
  }
  previewTime = Math.max(0, Math.min(getDuration(), Number(t) || 0));
  $('scrubber').value = previewTime; updateTimeLabels();
  const token = previewToken;
  const frameIndex = Math.max(0, Math.min(compiledPlan.schedule.length - 1, Math.floor(previewTime * compiledPlan.timeline.fps)));
  await composeFrameAt(previewTime, compiledPlan.schedule[frameIndex], token);
  if (token === previewToken) $('stageHint').style.display = 'none';
}

function queuePreviewSeek(value) {
  previewSeekPending = Math.max(0, Math.min(getDuration(), Number(value) || 0));
  if (previewSeekBusy || previewSeekRaf) return;
  previewSeekRaf = requestAnimationFrame(async () => {
    previewSeekRaf = 0;
    const requested = previewSeekPending;
    previewSeekBusy = true;
    try { await seekPreview(requested); }
    finally {
      previewSeekBusy = false;
      if (previewSeekPending !== requested) queuePreviewSeek(previewSeekPending);
    }
  });
}

// Capture phase prevents the legacy v3 listener from launching a decode on every slider event.
$('scrubber')?.addEventListener('input', e => {
  e.preventDefault(); e.stopImmediatePropagation(); queuePreviewSeek(e.target.value);
}, true);

esInstallOverrides();
previewMode = true; setPreviewCanvas(); drawPlaceholder('DODAJ FILM I WCZYTAJ PLAN GEMINI');

