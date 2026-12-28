
/* EDIT STUDIO v5.0 engine integration. Pure module APIs are isolated from the legacy UI layer. */
const ES_V5 = (()=>{

'use strict';


const ROOT_REQUIRED = ['schema','version','field_status','source_observations','music_analysis','audio_measurements','director_decisions','render_plan'];
const ROOT_ALLOWED = [...ROOT_REQUIRED,'validation_report'];
const STATUS_VALUES = {
  source_observations:'advisory', music_analysis:'advisory',
  audio_measurements:'executable_readonly', director_decisions:'advisory',
  render_plan:'executable', validation_report:'advisory'
};
const EFFECTS = new Set(['zoom','shake','blur','flash','glitch','monochrome','saturation','vignette','contrast','brightness','rotate','speed_ramp','motion_burst']);
const TRANSITIONS = new Set(['crossfade','flash','whip_left','whip_right','whip_up','whip_down','zoom','spin','glitch','smear_horizontal','smear_vertical']);
const ROLES = new Set(['hook','establish','build','anticipation','climax','payoff','ending','outro','accent','scale','progression','focus','climax_hold']);
const MUSIC_SECTION_TYPES = new Set(['intro','build','drop','breakdown','outro','verse','chorus','bridge','other']);
const MUSIC_ANCHOR_TYPES = new Set(['exact_beat','pre_beat','post_beat','half_beat','transient','off_grid_intentional']);
const MUSIC_ANCHOR_EDGES = new Set(['clip_start','clip_end','transition_in','transition_out']);
const FITS = new Set(['cover','contain']);
const EPS = 1e-6;
const cloneJson = value => JSON.parse(JSON.stringify(value));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const nearly = (a,b,tol=EPS) => Math.abs(a-b) <= tol;
function add(errors,path,message){ errors.push({path,message}); }
function warn(warnings,path,message){ warnings.push({path,message}); }
function unknownAdvisory(obj, known, path, warnings){
  if (!isObject(obj)) return;
  for (const key of Object.keys(obj)) if (!known.includes(key)) warn(warnings,path+'.'+key,'Nieznane pole advisory zachowano, ale nie jest używane przez walidator/renderer.');
}
function keysStrict(obj,allowed,path,errors){
  if (!isObject(obj)) return;
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) add(errors,path+'.'+key,'Nieznane pole w części wykonawczej.');
}
function required(obj,fields,path,errors){
  if (!isObject(obj)) return;
  for (const key of fields) if (!(key in obj)) add(errors,path+'.'+key,'Brak wymaganego pola.');
}
function number(obj,key,path,errors,{min=-Infinity,max=Infinity,integer=false,exclusiveMin=false}={}){
  if (!isObject(obj) || !(key in obj)) return;
  const v=obj[key];
  if (!finite(v) || (integer && !Number.isInteger(v)) || (exclusiveMin ? v<=min : v<min) || v>max)
    add(errors,path+'.'+key,'Nieprawidłowa wartość liczbowa.');
}
function string(obj,key,path,errors,{allowEmpty=false}={}){
  if (!isObject(obj) || !(key in obj)) return;
  if (typeof obj[key] !== 'string' || (!allowEmpty && !obj[key].trim())) add(errors,path+'.'+key,'Wymagany jest tekst.');
}
function stringArray(value,path,errors,{minItems=0}={}){
  if (!Array.isArray(value)) { add(errors,path,'Musi być tablicą tekstów.'); return; }
  if (value.length < minItems) add(errors,path,'Tablica zawiera za mało elementów.');
  value.forEach((v,i)=>{ if(typeof v!=='string') add(errors,path+'['+i+']','Element musi być tekstem.'); });
}
function validateBBox(b,path,errors){
  if(!isObject(b)){add(errors,path,'BBox musi być obiektem.');return;}
  keysStrict(b,['x','y','w','h'],path,errors); required(b,['x','y','w','h'],path,errors);
  for(const k of ['x','y']) number(b,k,path,errors,{min:0,max:1});
  for(const k of ['w','h']) number(b,k,path,errors,{min:0,exclusiveMin:true});
  if(['x','y','w','h'].every(k=>finite(b[k])) && (b.x+b.w>1+EPS || b.y+b.h>1+EPS))
    add(errors,path,'BBox wychodzi poza granice obrazu źródłowego.');
}
function validateKeyframes(list,path,errors,{allowEmpty=false,lower=null,upper=null}={}){
  if(!Array.isArray(list)){add(errors,path,'Keyframes musi być tablicą.');return;}
  if(!allowEmpty && !list.length) add(errors,path,'Wymagana jest niepusta tablica keyframes.');
  let prev=-Infinity;
  list.forEach((kf,i)=>{
    const p=path+'['+i+']';
    if(!isObject(kf)){add(errors,p,'Keyframe musi być obiektem.');return;}
    keysStrict(kf,['source_time','bbox','confidence'],p,errors);
    required(kf,['source_time','bbox','confidence'],p,errors);
    number(kf,'source_time',p,errors,{min:0}); number(kf,'confidence',p,errors,{min:0,max:1});
    if(finite(kf.source_time)){
      if(kf.source_time<=prev) add(errors,p+'.source_time','Timestampy keyframes muszą być ściśle rosnące.');
      if(lower!==null && kf.source_time<lower-EPS) add(errors,p+'.source_time','Keyframe leży przed zakresem źródłowym.');
      if(upper!==null && kf.source_time>upper+EPS) add(errors,p+'.source_time','Keyframe leży za zakresem źródłowym.');
      prev=kf.source_time;
    }
    validateBBox(kf.bbox,p+'.bbox',errors);
  });
}
function validateObservations(block,errors,warnings,context={}){
  const sceneIds=new Set(), objectIds=new Set(), objectToScene=new Map();
  if(!isObject(block)){add(errors,'source_observations','Blok musi być obiektem.');return{sceneIds,objectIds,objectToScene};}
  unknownAdvisory(block,['scenes'],'source_observations',warnings);
  if(!Array.isArray(block.scenes)){add(errors,'source_observations.scenes','Wymagana jest tablica scenes.');return{sceneIds,objectIds,objectToScene};}
  block.scenes.forEach((s,i)=>{
    const p='source_observations.scenes['+i+']';
    if(!isObject(s)){add(errors,p,'Scena musi być obiektem.');return;}
    unknownAdvisory(s,['id','source_start','source_end','quality','motion','readability','emotion','uniqueness','camera_motion','objects','actions','motion_description','motion_original','objects_legacy'],p,warnings);
    required(s,['id','source_start','source_end','objects'],p,errors);
    string(s,'id',p,errors); number(s,'source_start',p,errors,{min:0}); number(s,'source_end',p,errors,{min:0});
    if(typeof s.id==='string' && s.id.trim()){
      if(sceneIds.has(s.id)) add(errors,p+'.id','Powtórzone ID sceny.');
      sceneIds.add(s.id);
    }
    if(finite(s.source_start)&&finite(s.source_end)&&s.source_end<=s.source_start)
      add(errors,p+'.source_end','source_end sceny musi być większe od source_start.');
    if(finite(context.videoDuration)&&finite(s.source_end)&&s.source_end>context.videoDuration+EPS)
      warn(warnings,p+'.source_end','Zakres sceny advisory wychodzi poza długość źródłowego wideo; ta obserwacja nie blokuje importu wykonywalnego render_plan.');
    for(const metric of ['quality','motion','readability','emotion','uniqueness']) if(metric in s) number(s,metric,p,errors,{min:0,max:1});
    if('camera_motion' in s) string(s,'camera_motion',p,errors,{allowEmpty:true});
    if('actions' in s) stringArray(s.actions,p+'.actions',errors);
    if(!Array.isArray(s.objects)){add(errors,p+'.objects','Wymagana jest tablica objects.');return;}
    s.objects.forEach((o,j)=>{
      const q=p+'.objects['+j+']';
      if(!isObject(o)){add(errors,q,'Obiekt sceny musi być obiektem.');return;}
      keysStrict(o,['id','type','bbox_keyframes','actions'],q,errors);
      required(o,['id','type','bbox_keyframes'],q,errors);
      string(o,'id',q,errors); string(o,'type',q,errors);
      if(typeof o.id==='string' && o.id.trim()){
        if(objectIds.has(o.id)) add(errors,q+'.id','Powtórzone globalne ID obiektu.');
        objectIds.add(o.id); objectToScene.set(o.id,s.id);
      }
      if('actions' in o) stringArray(o.actions,q+'.actions',errors);
      validateKeyframes(o.bbox_keyframes,q+'.bbox_keyframes',errors,{allowEmpty:false,lower:finite(s.source_start)?s.source_start:null,upper:finite(s.source_end)?s.source_end:null});
    });
  });
  return{sceneIds,objectIds,objectToScene};
}
function validateMusicAnalysis(block,errors,warnings,audioDuration){
  if(!isObject(block)){add(errors,'music_analysis','Blok musi być obiektem.');return;}
  unknownAdvisory(block,['sections','phrases','anchors','mood'],'music_analysis',warnings);
  if('mood' in block) string(block,'mood','music_analysis',errors,{allowEmpty:true});
  if('anchors' in block && !isObject(block.anchors)) add(errors,'music_analysis.anchors','Anchors musi być obiektem.');
  if('sections' in block){
    if(!Array.isArray(block.sections)) add(errors,'music_analysis.sections','Sections musi być tablicą.');
    else block.sections.forEach((s,i)=>{
      const p='music_analysis.sections['+i+']';
      if(!isObject(s)){add(errors,p,'Sekcja musi być obiektem.');return;}
      keysStrict(s,['type','start','end'],p,errors); required(s,['type','start','end'],p,errors);
      if(!MUSIC_SECTION_TYPES.has(s.type)) add(errors,p+'.type','Nieznany typ sekcji muzycznej.');
      number(s,'start',p,errors,{min:0}); number(s,'end',p,errors,{min:0,exclusiveMin:true});
      if(finite(s.start)&&finite(s.end)&&s.end<=s.start) add(errors,p+'.end','Koniec sekcji musi być większy od początku.');
      if(finite(s.end)&&finite(audioDuration)&&s.end>audioDuration+EPS) warn(warnings,p+'.end','Sekcja advisory wykracza poza audio_measurements.');
    });
  }
  if('phrases' in block){
    if(!Array.isArray(block.phrases)) add(errors,'music_analysis.phrases','Phrases musi być tablicą.');
    else block.phrases.forEach((s,i)=>{
      const p='music_analysis.phrases['+i+']';
      if(!isObject(s)){add(errors,p,'Fraza musi być obiektem.');return;}
      required(s,['start','end'],p,errors); number(s,'start',p,errors,{min:0}); number(s,'end',p,errors,{min:0,exclusiveMin:true});
      if('energy' in s) number(s,'energy',p,errors,{min:0});
      if(finite(s.start)&&finite(s.end)&&s.end<=s.start) add(errors,p+'.end','Koniec frazy musi być większy od początku.');
      if(finite(s.end)&&finite(audioDuration)&&s.end>audioDuration+EPS) warn(warnings,p+'.end','Fraza advisory wykracza poza audio_measurements.');
    });
  }
}
function validateAudioMeasurements(block,errors){
  if(!isObject(block)){add(errors,'audio_measurements','Blok musi być obiektem.');return null;}
  required(block,['analysed_duration','source_sample_rate'],'audio_measurements',errors);
  number(block,'analysed_duration','audio_measurements',errors,{min:0,exclusiveMin:true});
  number(block,'source_sample_rate','audio_measurements',errors,{min:8000,integer:true});
  if('tempo_confidence'in block) number(block,'tempo_confidence','audio_measurements',errors,{min:0,max:1});
  if('bpm'in block) number(block,'bpm','audio_measurements',errors,{min:0,exclusiveMin:true});
  if('beat_period'in block) number(block,'beat_period','audio_measurements',errors,{min:0,exclusiveMin:true});
  if('beat_phase'in block) number(block,'beat_phase','audio_measurements',errors,{min:0});
  for(const key of ['beats','half_beats']) if(key in block){
    if(!Array.isArray(block[key])) add(errors,'audio_measurements.'+key,'Musi być tablicą.');
    else {let prev=-Infinity;block[key].forEach((v,i)=>{
      if(!finite(v)||v<0) add(errors,'audio_measurements.'+key+'['+i+']','Timestamp musi być nieujemną liczbą.');
      else if(v<prev) add(errors,'audio_measurements.'+key+'['+i+']','Timestampy muszą być uporządkowane.');
      if(finite(block.analysed_duration)&&finite(v)&&v>block.analysed_duration+EPS) add(errors,'audio_measurements.'+key+'['+i+']','Timestamp przekracza analysed_duration.');
      prev=v;
    });}
  }
  if('transients' in block){
    if(!Array.isArray(block.transients)) add(errors,'audio_measurements.transients','Transients musi być tablicą.');
    else block.transients.forEach((t,i)=>{
      const p='audio_measurements.transients['+i+']';
      if(!isObject(t)){add(errors,p,'Transient musi być obiektem.');return;}
      keysStrict(t,['time','strength'],p,errors);required(t,['time','strength'],p,errors);
      number(t,'time',p,errors,{min:0});number(t,'strength',p,errors,{min:0});
      if(finite(t.time)&&finite(block.analysed_duration)&&t.time>block.analysed_duration+EPS) add(errors,p+'.time','Transient przekracza analysed_duration.');
    });
  }
  if('energy_curve' in block && !Array.isArray(block.energy_curve)) add(errors,'audio_measurements.energy_curve','Energy curve musi być tablicą.');
  return finite(block.analysed_duration)?block.analysed_duration:null;
}
function validateMusicAnchor(a,path,errors){
  if(!isObject(a)){add(errors,path,'Music anchor musi być obiektem.');return;}
  keysStrict(a,['type','edge','target_section','offset_ms','rationale'],path,errors);
  required(a,['type','edge','target_section','offset_ms','rationale'],path,errors);
  if(!MUSIC_ANCHOR_TYPES.has(a.type)) add(errors,path+'.type','Nieznany typ music_anchor.');
  if(!MUSIC_ANCHOR_EDGES.has(a.edge)) add(errors,path+'.edge','Nieznany edge music_anchor.');
  string(a,'target_section',path,errors,{allowEmpty:true}); number(a,'offset_ms',path,errors);
  string(a,'rationale',path,errors,{allowEmpty:true});
}
function validateDirector(block,clipIds,sceneIds,errors,warnings){
  if(!isObject(block)){add(errors,'director_decisions','Blok musi być obiektem.');return;}
  unknownAdvisory(block,['version','narrative','shots','sequence_optimization','budget','confidence','notes'],'director_decisions',warnings);
  required(block,['version','narrative','shots'],'director_decisions',errors);
  if(block.version!==1) add(errors,'director_decisions.version','Oczekiwana wersja director_decisions to 1.');
  const n=block.narrative;
  if(!isObject(n)) add(errors,'director_decisions.narrative','Narrative musi być obiektem.');
  else {
    unknownAdvisory(n,['structure','duration_target','energy_curve','theme','style_direction','rationale'],'director_decisions.narrative',warnings);
    required(n,['structure','duration_target'],'director_decisions.narrative',errors);
    if('structure' in n) stringArray(n.structure,'director_decisions.narrative.structure',errors);
    number(n,'duration_target','director_decisions.narrative',errors,{min:0,exclusiveMin:true});
    if('energy_curve' in n){
      if(!Array.isArray(n.energy_curve)) add(errors,'director_decisions.narrative.energy_curve','Musi być tablicą.');
      else n.energy_curve.forEach((v,i)=>{if(!finite(v)||v<0||v>1)add(errors,'director_decisions.narrative.energy_curve['+i+']','Wartości muszą należeć do zakresu 0..1.');});
    }
    for(const k of ['theme','style_direction','rationale']) if(k in n) string(n,k,'director_decisions.narrative',errors,{allowEmpty:true});
  }
  if('sequence_optimization' in block && !isObject(block.sequence_optimization)) add(errors,'director_decisions.sequence_optimization','Musi być obiektem.');
  if('budget' in block && !isObject(block.budget)) add(errors,'director_decisions.budget','Musi być obiektem.');
  if('confidence' in block) number(block,'confidence','director_decisions',errors,{min:0,max:1});
  if('notes' in block) stringArray(block.notes,'director_decisions.notes',errors);
  if(!Array.isArray(block.shots)){add(errors,'director_decisions.shots','Shots musi być tablicą.');return;}
  block.shots.forEach((s,i)=>{
    const p='director_decisions.shots['+i+']';
    if(!isObject(s)){add(errors,p,'Wpis musi być obiektem.');return;}
    unknownAdvisory(s,['observation_id','render_clip_ids','role','priority','rationale','music_anchor','expected_effect','expected_transition_out'],p,warnings);
    required(s,['observation_id','render_clip_ids','role','rationale'],p,errors);
    string(s,'observation_id',p,errors);string(s,'rationale',p,errors,{allowEmpty:true});
    string(s,'role',p,errors);
    if(typeof s.role==='string' && !ROLES.has(s.role)) warn(warnings,p+'.role','Nieznana etykieta narracyjna „'+s.role+'” zachowana jako advisory; nie blokuje wykonywalnego render_plan.');
    if(!Array.isArray(s.render_clip_ids)||!s.render_clip_ids.length) add(errors,p+'.render_clip_ids','Wymagana niepusta tablica ID klipów.');
    else s.render_clip_ids.forEach((id,j)=>{
      if(typeof id!=='string') add(errors,p+'.render_clip_ids['+j+']','ID klipu musi być tekstem.');
      else if(!clipIds.has(id)) add(errors,p+'.render_clip_ids['+j+']','Referencja do nieistniejącego klipu render_plan.');
    });
    if(typeof s.observation_id==='string' && !sceneIds.has(s.observation_id)) add(errors,p+'.observation_id','Referencja do nieistniejącej sceny.');
    if('priority' in s) number(s,'priority',p,errors,{min:0,max:1});
    if('music_anchor' in s) validateMusicAnchor(s.music_anchor,p+'.music_anchor',errors);
    for(const k of ['expected_effect','expected_transition_out']) if(k in s) string(s,k,p,errors,{allowEmpty:true});
  });
}
function validateEffect(effect,path,duration,errors){
  if(!isObject(effect)){add(errors,path,'Efekt musi być obiektem.');return;}
  keysStrict(effect,['type','start','end','params'],path,errors);required(effect,['type','start','end'],path,errors);
  string(effect,'type',path,errors);
  if(!EFFECTS.has(effect.type)) add(errors,path+'.type','Efekt nie znajduje się w rejestrze obsługiwanych efektów v5.0.');
  number(effect,'start',path,errors,{min:0});number(effect,'end',path,errors,{min:0,exclusiveMin:true});
  if(finite(effect.start)&&finite(effect.end)&&(effect.end<=effect.start||effect.end>duration+EPS))
    add(errors,path,'Zakres efektu musi spełniać 0 <= start < end <= czas klipu.');
  if('params' in effect && !isObject(effect.params)) add(errors,path+'.params','Params musi być obiektem.');
  if(effect.type==='motion_burst'){
    const p=effect.params||{};
    if(!isObject(p)){add(errors,path+'.params','Motion Burst wymaga obiektu params.');return;}
    keysStrict(p,['mode','intensity','zoom','flash','chromatic','direction_deg','anchor_x','anchor_y','shake','warp','focus_preserve','trail_bias'],path+'.params',errors);
    if('mode' in p&&!['radial','horizontal','vertical'].includes(p.mode))add(errors,path+'.params.mode','Mode musi być radial, horizontal albo vertical.');
    number(p,'intensity',path+'.params',errors,{min:0,max:0.08});
    number(p,'zoom',path+'.params',errors,{min:1,max:1.35});
    number(p,'flash',path+'.params',errors,{min:0,max:0.55});
    number(p,'chromatic',path+'.params',errors,{min:0,max:0.012});
    number(p,'direction_deg',path+'.params',errors,{min:0,max:359});
    number(p,'anchor_x',path+'.params',errors,{min:0,max:1});
    number(p,'anchor_y',path+'.params',errors,{min:0,max:1});
    number(p,'shake',path+'.params',errors,{min:0,max:0.03});
    number(p,'warp',path+'.params',errors,{min:0,max:0.035});
    number(p,'focus_preserve',path+'.params',errors,{min:0,max:1});
    number(p,'trail_bias',path+'.params',errors,{min:0.5,max:0.9});
  }
  if(effect.type==='speed_ramp'){
    if(!isObject(effect.params)){add(errors,path+'.params','Speed ramp wymaga obiektu params.');return;}
    const pts=effect.params.points;
    if(!Array.isArray(pts)||pts.length<2) add(errors,path+'.params.points','Speed ramp wymaga co najmniej dwóch punktów.');
    else {
      let prev=-Infinity;
      pts.forEach((pt,i)=>{
        const q=path+'.params.points['+i+']';
        if(!isObject(pt)){add(errors,q,'Punkt musi być obiektem.');return;}
        keysStrict(pt,['at','speed'],q,errors);required(pt,['at','speed'],q,errors);
        number(pt,'at',q,errors,{min:0,max:1});number(pt,'speed',q,errors,{min:0.05,max:8,exclusiveMin:true});
        if(finite(pt.at)){if(pt.at<=prev)add(errors,q+'.at','Wartości at muszą być ściśle rosnące.');prev=pt.at;}
      });
    }
  }
}
function validateTracking(tr,path,clip,objectIds,errors,warnings){
  if(!isObject(tr)){add(errors,path,'Camera tracking musi być obiektem.');return;}
  keysStrict(tr,['enabled','target_id','screen_anchor','max_pan_per_sec','max_zoom_rate_per_sec','max_zoom','keyframes'],path,errors);
  required(tr,['enabled'],path,errors);
  if(typeof tr.enabled!=='boolean') add(errors,path+'.enabled','Musi być wartością boolean.');
  if('target_id' in tr){string(tr,'target_id',path,errors);if(typeof tr.target_id==='string'&&!objectIds.has(tr.target_id))add(errors,path+'.target_id','target_id nie wskazuje obiektu w source_observations.');}
  if('screen_anchor' in tr){
    const a=tr.screen_anchor;
    if(!isObject(a)) add(errors,path+'.screen_anchor','Musi być obiektem.');
    else {keysStrict(a,['x','y'],path+'.screen_anchor',errors);required(a,['x','y'],path+'.screen_anchor',errors);number(a,'x',path+'.screen_anchor',errors,{min:0,max:1});number(a,'y',path+'.screen_anchor',errors,{min:0,max:1});}
  }
  number(tr,'max_pan_per_sec',path,errors,{min:0});number(tr,'max_zoom_rate_per_sec',path,errors,{min:0});number(tr,'max_zoom',path,errors,{min:1});
  const sourceLo=Math.min(clip.source_start,clip.source_end), sourceHi=Math.max(clip.source_start,clip.source_end);
  if('keyframes' in tr) validateKeyframes(tr.keyframes,path+'.keyframes',errors,{allowEmpty:tr.enabled!==true,lower:finite(sourceLo)?sourceLo:null,upper:finite(sourceHi)?sourceHi:null});
  if(tr.enabled){
    if(clip.fit!=='cover') add(errors,path,'Aktywny camera_tracking wymaga fit=cover; fit=contain nie ma jeszcze zdefiniowanego modelu crop.');
    required(tr,['target_id','screen_anchor','max_pan_per_sec','max_zoom_rate_per_sec','max_zoom','keyframes'],path,errors);
    if(!Array.isArray(tr.keyframes)||!tr.keyframes.length) add(errors,path+'.keyframes','Aktywny tracking wymaga keyframes.');
    if(clip.source_start===clip.source_end && Array.isArray(tr.keyframes)){
      if(tr.keyframes.length!==1) add(errors,path+'.keyframes','Freeze wymaga dokładnie jednego bbox keyframe.');
      if(tr.keyframes.length===1 && finite(tr.keyframes[0]?.source_time) && !nearly(tr.keyframes[0].source_time,clip.source_start))
        add(errors,path+'.keyframes[0].source_time','Freeze używa bbox z source_start.');
    }
    warn(warnings,path,'Statyczny walidator sprawdza BBox, target i zakres czasu; crop feasibility, PCHIP oraz limity pan/zoom wymagają kompilacji z rzeczywistymi wymiarami źródła.');
  }
}
function pairKey(a,b){return [String(a),String(b)].sort().join('::');}
function validateEnding(e,path,errors,warnings){
  if(!isObject(e)){add(errors,path,'Ending musi być obiektem.');return;}
  // Appendix C permits additional ending properties.
  required(e,['type','duration'],path,errors);
  if(!['hold_last_frame','fade_out','outro','intentional_black'].includes(e.type)) add(errors,path+'.type','Nieznany typ ending.');
  number(e,'duration',path,errors,{min:0});
  if(e.type==='outro'){required(e,['outro_clip_id'],path,errors);string(e,'outro_clip_id',path,errors);}
  if(e.type==='intentional_black'){
    if(finite(e.duration)&&e.duration<0.1) add(errors,path+'.duration','Intentional black wymaga minimum 0.1 s.');
    const rationale=e.rationale ?? e.params?.rationale;
    if(typeof rationale!=='string'||!rationale.trim()) warn(warnings,path+'.rationale','Intentional black bez uzasadnienia wymaga oceny QA.');
  }
  if('rationale' in e) string(e,'rationale',path,errors,{allowEmpty:true});
  if('params' in e&&!isObject(e.params)) add(errors,path+'.params','Params musi być obiektem.');
}

// Import-time safety repair for Gemini plans: an explicit non-cut transition must
// cover the complete overlap between its two clips. The renderer cannot compose
// the same pair outside that transition window. This trims only the excess overlap,
// preserves source-time mapping proportionally, shifts/clamps local effects, and
// records every change. It never invents clips, transitions, source times or BBoxes.
function normalizeTransitionOverlaps(plan){
  const changes=[],warnings=[];
  const rp=plan?.render_plan;
  if(!isObject(rp)||!Array.isArray(rp.clips)||!Array.isArray(rp.transitions)) return {changes,warnings};
  const clips=rp.clips;
  const byId=new Map(),idCounts=new Map();
  for(const clip of clips) if(isObject(clip)&&typeof clip.id==='string') idCounts.set(clip.id,(idCounts.get(clip.id)||0)+1);
  for(const clip of clips) if(isObject(clip)&&typeof clip.id==='string'&&idCounts.get(clip.id)===1) byId.set(clip.id,clip);
  const proposals=new Map();
  const repairs=[];
  const getProposal=id=>{
    if(!proposals.has(id)) proposals.set(id,{start:null,end:null,conflict:false});
    return proposals.get(id);
  };
  for(let i=0;i<clips.length;i++) for(let j=i+1;j<clips.length;j++){
    const a=clips[i],b=clips[j];
    if(!isObject(a)||!isObject(b)||typeof a.id!=='string'||typeof b.id!=='string') continue;
    if(![a.timeline_start,a.timeline_end,b.timeline_start,b.timeline_end].every(finite)) continue;
    const overlapStart=Math.max(a.timeline_start,b.timeline_start);
    const overlapEnd=Math.min(a.timeline_end,b.timeline_end);
    if(overlapEnd<=overlapStart+EPS) continue;
    const key=pairKey(a.id,b.id);
    const matches=rp.transitions.filter(t=>isObject(t)&&typeof t.from_clip==='string'&&typeof t.to_clip==='string'&&pairKey(t.from_clip,t.to_clip)===key);
    if(matches.length!==1) continue;
    const tr=matches[0];
    if(tr.type==='cut'||!TRANSITIONS.has(tr.type)||!finite(tr.start)||!finite(tr.duration)||tr.duration<=0) continue;
    const transitionStart=tr.start,transitionEnd=tr.start+tr.duration;
    // Do not guess when the transition itself lies outside the actual overlap.
    if(transitionStart<overlapStart-EPS||transitionEnd>overlapEnd+EPS) continue;
    if(nearly(transitionStart,overlapStart,EPS)&&nearly(transitionEnd,overlapEnd,EPS)) continue;

    const repair={pair:[a.id,b.id],transition:tr,clipIds:[a.id,b.id]};
    if(transitionStart>overlapStart+EPS){
      if(nearly(a.timeline_start,b.timeline_start,EPS)) continue;
      const later=a.timeline_start>b.timeline_start?a:b;
      repair.startClip=later.id;
      repair.newStart=transitionStart;
    }
    if(transitionEnd<overlapEnd-EPS){
      if(nearly(a.timeline_end,b.timeline_end,EPS)) continue;
      const earlier=a.timeline_end<b.timeline_end?a:b;
      repair.endClip=earlier.id;
      repair.newEnd=transitionEnd;
    }
    if(!repair.startClip&&!repair.endClip) continue;
    const requested=[];
    if(repair.startClip) requested.push({id:repair.startClip,field:'start',value:repair.newStart});
    if(repair.endClip) requested.push({id:repair.endClip,field:'end',value:repair.newEnd});
    const canApply=requested.every(item=>{
      const existing=getProposal(item.id)[item.field];
      return existing===null||nearly(existing,item.value,EPS);
    });
    if(!canApply){
      requested.forEach(item=>{const p=getProposal(item.id);p.conflict=true;});
      continue;
    }
    requested.forEach(item=>{getProposal(item.id)[item.field]=item.value;});
    repairs.push(repair);
  }

  const conflicted=new Set([...proposals].filter(([,p])=>p.conflict).map(([id])=>id));
  const candidateRepairs=repairs.filter(r=>!r.clipIds.some(id=>conflicted.has(id)));
  const tentativeBounds=new Map();
  for(const [id,p] of proposals){
    if(conflicted.has(id)) continue;
    const c=byId.get(id);
    if(!c||!finite(c.timeline_start)||!finite(c.timeline_end)) continue;
    const start=p.start===null?c.timeline_start:p.start;
    const end=p.end===null?c.timeline_end:p.end;
    if(start<c.timeline_start-EPS||end>c.timeline_end+EPS||end<=start+EPS){
      conflicted.add(id);
      continue;
    }
    tentativeBounds.set(id,{start,end});
  }
  const blockedByTracking=new Set();
  for(const [id,bounds] of tentativeBounds){
    const c=byId.get(id);
    if(!c?.camera_tracking?.enabled) continue;
    const oldDuration=c.timeline_end-c.timeline_start;
    const srcSpan=c.source_end-c.source_start;
    const f0=(bounds.start-c.timeline_start)/oldDuration;
    const f1=(bounds.end-c.timeline_start)/oldDuration;
    const lo=Math.min(c.source_start+srcSpan*f0,c.source_start+srcSpan*f1);
    const hi=Math.max(c.source_start+srcSpan*f0,c.source_start+srcSpan*f1);
    const remaining=(c.camera_tracking.keyframes||[]).filter(k=>finite(k?.source_time)&&k.source_time>=lo-EPS&&k.source_time<=hi+EPS);
    if(!remaining.length){
      for(const repair of candidateRepairs) if(repair.clipIds.includes(id)) repair.clipIds.forEach(relatedId=>blockedByTracking.add(relatedId));
    }
  }
  const activeRepairs=candidateRepairs.filter(r=>!r.clipIds.some(id=>conflicted.has(id)||blockedByTracking.has(id)));
  const usedIds=new Set(activeRepairs.flatMap(r=>r.clipIds));
  const finalBounds=new Map();
  for(const id of usedIds){
    const p=proposals.get(id),c=byId.get(id);
    if(!p||!c) continue;
    const start=p.start===null?c.timeline_start:p.start;
    const end=p.end===null?c.timeline_end:p.end;
    if(start>=c.timeline_start-EPS&&end<=c.timeline_end+EPS&&end>start+EPS) finalBounds.set(id,{start,end});
    else conflicted.add(id);
  }
  const appliedIds=new Set();
  for(const repair of activeRepairs){
    if(repair.clipIds.some(id=>conflicted.has(id)||blockedByTracking.has(id))) continue;
    for(const id of repair.clipIds){
      const bounds=finalBounds.get(id);
      const c=byId.get(id);
      if(!bounds||!c||appliedIds.has(id)) continue;
      const old={timeline_start:c.timeline_start,timeline_end:c.timeline_end,source_start:c.source_start,source_end:c.source_end};
      const oldDuration=old.timeline_end-old.timeline_start;
      const sourceSpan=old.source_end-old.source_start;
      if(!(oldDuration>0)||!finite(old.source_start)||!finite(old.source_end)) continue;
      const trimStart=bounds.start-old.timeline_start;
      const newDuration=bounds.end-bounds.start;
      const f0=trimStart/oldDuration;
      const f1=(bounds.end-old.timeline_start)/oldDuration;
      const nextSourceStart=old.source_start+sourceSpan*f0;
      const nextSourceEnd=old.source_start+sourceSpan*f1;

      if(c.camera_tracking?.enabled){
        const lo=Math.min(nextSourceStart,nextSourceEnd),hi=Math.max(nextSourceStart,nextSourceEnd);
        c.camera_tracking.keyframes=(c.camera_tracking.keyframes||[]).filter(k=>finite(k?.source_time)&&k.source_time>=lo-EPS&&k.source_time<=hi+EPS);
      }
      if(Array.isArray(c.effects)){
        const before=c.effects.length;
        c.effects=c.effects.map(effect=>{
          if(!isObject(effect)||!finite(effect.start)||!finite(effect.end)) return effect;
          const clean=value=>Math.abs(value)<EPS?0:Number(value.toFixed(9));
          const start=clean(Math.max(0,effect.start-trimStart));
          const end=clean(Math.min(newDuration,effect.end-trimStart));
          return {...effect,start,end};
        }).filter(effect=>!isObject(effect)||!finite(effect.start)||!finite(effect.end)||effect.end>effect.start+EPS);
        if(c.effects.length!==before) warnings.push('Klip '+id+': usunięto efekt, którego cały zakres wypadł po przycięciu początku/końca klipu.');
      }
      c.timeline_start=bounds.start;
      c.timeline_end=bounds.end;
      c.source_start=nextSourceStart;
      c.source_end=nextSourceEnd;
      appliedIds.add(id);
      changes.push({
        path:'render_plan.clips.'+id,
        action:'trimmed_clip_to_explicit_transition_window',
        detail:'Przycięto nadmiarowy fragment overlapu; źródłowy zakres przeliczono proporcjonalnie.',
        before:old,
        after:{timeline_start:c.timeline_start,timeline_end:c.timeline_end,source_start:c.source_start,source_end:c.source_end}
      });
    }
  }
  for(const repair of activeRepairs){
    const ids=repair.clipIds;
    if(ids.some(id=>appliedIds.has(id))){
      const tr=repair.transition;
      warnings.push('Overlap '+ids.join(' / ')+' dopasowano dokładnie do przejścia '+tr.type+' ('+tr.start.toFixed(3)+'–'+(tr.start+tr.duration).toFixed(3)+' s).');
      changes.push({
        path:'render_plan.transitions',
        action:'matched_overlap_to_transition_window',
        detail:'Pełny overlap pary '+ids.join(' / ')+' odpowiada teraz dokładnie zakresowi jawnego przejścia.',
        transition_start:tr.start,
        transition_end:tr.start+tr.duration
      });
    }
  }
  for(const id of blockedByTracking) warnings.push('Nie przycięto automatycznie klipu '+id+': aktywny camera_tracking nie miałby żadnego BBox keyframe w nowym zakresie źródłowym.');
  for(const id of conflicted) warnings.push('Nie przycięto automatycznie klipu '+id+': wykryto niejednoznaczne lub sprzeczne granice overlapów.');
  return {changes,warnings};
}

function validateRenderPlan(block,errors,warnings,objectIds,context){
  if(!isObject(block)){add(errors,'render_plan','Blok musi być obiektem.');return{clipIds:new Set(),clips:[],contentEnd:0,output:null};}
  keysStrict(block,['output','clips','transitions','gaps','music'],'render_plan',errors);
  required(block,['output','clips','transitions','gaps','music'],'render_plan',errors);
  const out=block.output;
  if(!isObject(out)) add(errors,'render_plan.output','Output musi być obiektem.');
  else {
    keysStrict(out,['width','height','fps','duration','audio_sample_rate','fit','fastStart','ending'],'render_plan.output',errors);
    required(out,['width','height','fps','duration','fit','fastStart'],'render_plan.output',errors);
    number(out,'width','render_plan.output',errors,{min:1,integer:true});number(out,'height','render_plan.output',errors,{min:1,integer:true});
    number(out,'duration','render_plan.output',errors,{min:0,exclusiveMin:true});
    if(![30,60].includes(out.fps)) add(errors,'render_plan.output.fps','Dozwolone są wyłącznie 30 lub 60 FPS.');
    if(!Number.isInteger(out.fps)) add(errors,'render_plan.output.fps','FPS musi być liczbą całkowitą.');
    if(!FITS.has(out.fit)) add(errors,'render_plan.output.fit','Fit musi być cover albo contain.');
    if(out.fastStart!==false) add(errors,'render_plan.output.fastStart','W v5.0 fastStart musi być false.');
    if('audio_sample_rate' in out) number(out,'audio_sample_rate','render_plan.output',errors,{min:8000,integer:true});
    if(finite(out.audio_sample_rate)&&finite(context.sourceSampleRate)&&out.audio_sample_rate!==context.sourceSampleRate)
      warn(warnings,'render_plan.output.audio_sample_rate','Output i źródło mają różne sample rate; wymagany jest jawny resampling w rendererze.');
    if('ending' in out) validateEnding(out.ending,'render_plan.output.ending',errors,warnings);
  }
  const ids=new Set(), clips=Array.isArray(block.clips)?block.clips:[]; 
  if(!Array.isArray(block.clips)||!clips.length) add(errors,'render_plan.clips','Wymagana jest niepusta tablica clips.');
  const clipById=new Map();
  clips.forEach((c,i)=>{
    const p='render_plan.clips['+i+']';
    if(!isObject(c)){add(errors,p,'Klip musi być obiektem.');return;}
    keysStrict(c,['id','source_start','source_end','timeline_start','timeline_end','layer','fit','effects','camera_tracking'],p,errors);
    required(c,['id','source_start','source_end','timeline_start','timeline_end','layer','fit'],p,errors);
    string(c,'id',p,errors);
    if(typeof c.id==='string'&&c.id.trim()){
      if(ids.has(c.id)) add(errors,p+'.id','Powtórzone ID klipu.');
      ids.add(c.id);clipById.set(c.id,c);
    }
    for(const k of ['source_start','source_end','timeline_start','timeline_end']) number(c,k,p,errors,{min:0});
    if(finite(c.timeline_start)&&finite(c.timeline_end)&&c.timeline_end<=c.timeline_start) add(errors,p+'.timeline_end','timeline_end musi być większe od timeline_start.');
    if(![0,1].includes(c.layer)||!Number.isInteger(c.layer)) add(errors,p+'.layer','Layer musi mieć wartość całkowitą 0 albo 1.');
    if(!FITS.has(c.fit)) add(errors,p+'.fit','Fit musi być cover albo contain.');
    const dur=finite(c.timeline_start)&&finite(c.timeline_end)?c.timeline_end-c.timeline_start:0;
    const freeze=finite(c.source_start)&&finite(c.source_end)&&c.source_start===c.source_end;
    if('effects' in c){
      if(!Array.isArray(c.effects)) add(errors,p+'.effects','Effects musi być tablicą.');
      else {
        c.effects.forEach((e,j)=>validateEffect(e,p+'.effects['+j+']',dur,errors));
        const ramps=c.effects.filter(e=>isObject(e)&&e.type==='speed_ramp'&&finite(e.start)&&finite(e.end)).sort((a,b)=>a.start-b.start);
        for(let j=1;j<ramps.length;j++) if(ramps[j].start<ramps[j-1].end-EPS) add(errors,p+'.effects','Zakresy speed_ramp w jednym klipie nie mogą się nakładać.');
        if(freeze && ramps.length) add(errors,p+'.effects','Freeze (source_start === source_end) nie może używać speed_ramp.');
      }
    }
    if('camera_tracking' in c) validateTracking(c.camera_tracking,p+'.camera_tracking',c,objectIds,errors,warnings);
    if(context.videoDuration!==null && context.videoDuration!==undefined && finite(context.videoDuration)){
      for(const field of ['source_start','source_end']) if(finite(c[field])&&c[field]>context.videoDuration+EPS) add(errors,p+'.'+field,'Zakres klipu wychodzi poza długość źródłowego wideo.');
    }
  });
  if(context.videoDuration===null || context.videoDuration===undefined) warn(warnings,'context.video_duration','Nie podano długości pliku wideo; zakresy source_start/source_end nie mogą być potwierdzone względem rzeczywistego pliku.');
  const transitions=block.transitions;
  if(!Array.isArray(transitions)) add(errors,'render_plan.transitions','Transitions musi być tablicą.');  const transitionByPair=new Map();
  if(Array.isArray(transitions)) transitions.forEach((t,i)=>{
    const p='render_plan.transitions['+i+']';
    if(!isObject(t)){add(errors,p,'Transition musi być obiektem.');return;}
    // Appendix C intentionally permits additional transition properties.
    required(t,['from_clip','to_clip','type','start','duration'],p,errors);
    string(t,'from_clip',p,errors);string(t,'to_clip',p,errors);
    if(!ids.has(t.from_clip)||!ids.has(t.to_clip)) add(errors,p,'Transition odwołuje się do nieistniejącego klipu.');
    if(t.from_clip===t.to_clip) add(errors,p,'Transition nie może wskazywać tego samego klipu.');
    if(t.type!=='cut'&&!TRANSITIONS.has(t.type)) add(errors,p+'.type','Nieobsługiwany typ transition.');
    number(t,'start',p,errors,{min:0});number(t,'duration',p,errors,{min:0});
    if(t.type==='cut'&&t.duration!==0) add(errors,p+'.duration','Clean cut wymaga duration=0.');
    if(t.type!=='cut'&&finite(t.duration)&&t.duration<=0) add(errors,p+'.duration','Przejście z nakładaniem wymaga duration>0.');
    if('params' in t&&!isObject(t.params)) add(errors,p+'.params','Params musi być obiektem.');
    if(ids.has(t.from_clip)&&ids.has(t.to_clip)){
      const key=pairKey(t.from_clip,t.to_clip);
      if(transitionByPair.has(key)) add(errors,p,'Dla tej samej pary klipów zdefiniowano więcej niż jedno przejście.');
      else transitionByPair.set(key,t);
      const a=clipById.get(t.from_clip),b=clipById.get(t.to_clip);
      if(a&&b&&finite(t.start)&&finite(t.duration)){
        if(t.type==='cut'){
          if(!nearly(a.timeline_end,b.timeline_start)||!nearly(t.start,a.timeline_end)) add(errors,p,'Clean cut wymaga dokładnej wspólnej granicy from_clip.timeline_end = to_clip.timeline_start = transition.start (±1e-6 s).');
        } else {
          const overlapStart=Math.max(a.timeline_start,b.timeline_start), overlapEnd=Math.min(a.timeline_end,b.timeline_end);
          if(overlapEnd<=overlapStart+EPS) add(errors,p,'Przejście z nakładaniem wymaga rzeczywistego overlap wskazanych klipów.');
          else if(t.start<overlapStart-EPS||t.start+t.duration>overlapEnd+EPS) add(errors,p,'Cały zakres transition musi mieścić się w overlap klipów.');
        }
      }
    }
  });
  // Every visual overlap must have an explicit non-cut transition.
  for(let i=0;i<clips.length;i++) for(let j=i+1;j<clips.length;j++){
    const a=clips[i],b=clips[j];
    if(!isObject(a)||!isObject(b)||![a.timeline_start,a.timeline_end,b.timeline_start,b.timeline_end].every(finite)) continue;
    const lo=Math.max(a.timeline_start,b.timeline_start),hi=Math.min(a.timeline_end,b.timeline_end);
    const tr=transitionByPair.get(pairKey(a.id,b.id));
    if(hi>lo+EPS&&!tr) add(errors,'render_plan.transitions','Nakładanie klipów '+a.id+' / '+b.id+' nie ma jawnego transition.');
    if(hi>lo+EPS&&a.layer===b.layer) add(errors,'render_plan.clips','Nakładające się klipy '+a.id+' / '+b.id+' nie mogą zajmować tej samej warstwy. Użyj layer 0 i 1.');
    if(hi>lo+EPS&&tr?.type==='cut') add(errors,'render_plan.transitions','Clean cut nie może być użyty dla klipów z overlapem: '+a.id+' / '+b.id+'.');
    if(hi>lo+EPS&&tr&&tr.type!=='cut'&&finite(tr.start)&&finite(tr.duration)){
      if(!nearly(tr.start,lo,EPS)||!nearly(tr.start+tr.duration,hi,EPS))
        add(errors,'render_plan.transitions','Transition musi pokrywać dokładnie cały overlap '+a.id+' / '+b.id+'; usuń nadmiarowe nakładanie poza zakresem przejścia.');
    }
    if(hi<=lo+EPS&&tr&&tr.type!=='cut') add(errors,'render_plan.transitions','Transition z nakładaniem wskazuje klipy bez wspólnego zakresu: '+a.id+' / '+b.id+'.');
  }
  const gaps=block.gaps;
  if(!Array.isArray(gaps)) add(errors,'render_plan.gaps','Gaps musi być tablicą.');
  const gapList=[];
  if(Array.isArray(gaps)) gaps.forEach((g,i)=>{
    const p='render_plan.gaps['+i+']';
    if(!isObject(g)){add(errors,p,'Gap musi być obiektem.');return;}
    keysStrict(g,['start','duration','fill','source_clip_id','source_time'],p,errors);
    required(g,['start','duration','fill'],p,errors);
    number(g,'start',p,errors,{min:0});number(g,'duration',p,errors,{min:0,exclusiveMin:true});
    if(!['black','hold_last_frame','freeze'].includes(g.fill)) add(errors,p+'.fill','Nieznany typ gap fill.');
    if(finite(g.start)&&finite(g.duration)) gapList.push({...g,_index:i,_end:g.start+g.duration});
    if(g.fill==='freeze'){
      string(g,'source_clip_id',p,errors);number(g,'source_time',p,errors,{min:0});
      if(g.source_clip_id&&!ids.has(g.source_clip_id)) add(errors,p+'.source_clip_id','Nieistniejący source_clip_id.');
      else if(g.source_clip_id&&finite(g.source_time)){
        const src=clipById.get(g.source_clip_id);
        if(src&&finite(src.source_start)&&finite(src.source_end)){
          const lo=Math.min(src.source_start,src.source_end),hi=Math.max(src.source_start,src.source_end);
          if(g.source_time<lo-EPS||g.source_time>hi+EPS) add(errors,p+'.source_time','Freeze gap source_time musi należeć do zakresu źródłowego wskazanego klipu.');
        }
      }
    } else if('source_clip_id' in g || 'source_time' in g) warn(warnings,p,'Pola source_clip_id/source_time nie są używane dla fill innego niż freeze.');
  });
  // hold_last_frame may refer to a preceding clip or preceding gap regardless of JSON array order.
  for(const g of gapList) if(g.fill==='hold_last_frame'){
    const hasPrevious=clips.some(c=>isObject(c)&&finite(c.timeline_end)&&nearly(c.timeline_end,g.start)) || gapList.some(prev=>prev._index!==g._index&&nearly(prev._end,g.start));
    if(!hasPrevious) add(errors,'render_plan.gaps['+g._index+'].start','hold_last_frame wymaga poprzedniej zawartości kończącej się dokładnie przy gap.start.');
  }
  // Gaps cannot cover active clips, transitions, or other gaps.
  for(const g of gapList){
    for(const c of clips) if(isObject(c)&&finite(c.timeline_start)&&finite(c.timeline_end)&&g.start<c.timeline_end-EPS&&c.timeline_start<g._end-EPS)
      add(errors,'render_plan.gaps['+g._index+']','Gap nie może nakładać się na klip '+c.id+'.');
    if(Array.isArray(transitions)) transitions.forEach((t,i)=>{
      if(isObject(t)&&finite(t.start)&&finite(t.duration)&&t.duration>0&&g.start<t.start+t.duration-EPS&&t.start<g._end-EPS)
        add(errors,'render_plan.gaps['+g._index+']','Gap nie może nakładać się na transition #'+i+'.');
    });
  }
  for(let i=0;i<gapList.length;i++) for(let j=i+1;j<gapList.length;j++){
    const a=gapList[i],b=gapList[j];
    if(a.start<b._end-EPS&&b.start<a._end-EPS) add(errors,'render_plan.gaps','Gapy '+a._index+' i '+b._index+' nakładają się.');
  }
  const clipIntervals=clips.filter(c=>isObject(c)&&finite(c.timeline_start)&&finite(c.timeline_end)&&c.timeline_end>c.timeline_start).map(c=>[c.timeline_start,c.timeline_end]);
  const allIntervals=[...clipIntervals,...gapList.map(g=>[g.start,g._end])].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let contentEnd=0;
  for(const iv of allIntervals) contentEnd=Math.max(contentEnd,iv[1]);
  if(allIntervals.length){
    let coveredTo=0;
    for(const [start,end] of allIntervals){
      if(start>coveredTo+EPS) add(errors,'render_plan.timeline','Niejawna luka timeline ['+coveredTo.toFixed(6)+', '+start.toFixed(6)+'); dodaj jawny gap.');
      coveredTo=Math.max(coveredTo,end);
    }
  }
  // At most two active images. End events are processed before starts: intervals are [start,end).
  const events=[];
  clips.forEach(c=>{if(isObject(c)&&finite(c.timeline_start)&&finite(c.timeline_end)){events.push({t:c.timeline_start,d:1});events.push({t:c.timeline_end,d:-1});}});
  events.sort((a,b)=>a.t-b.t||a.d-b.d);let active=0;
  for(const e of events){active+=e.d;if(active>2){add(errors,'render_plan.clips','W timeline występują więcej niż dwie jednocześnie aktywne warstwy.');break;}}
  const music=block.music;
  if(!isObject(music)) add(errors,'render_plan.music','Music musi być obiektem.');
  else {
    keysStrict(music,['source_start','source_end','offset','volume','fade_in','fade_out','sync_to_beats'],'render_plan.music',errors);
    required(music,['source_start','source_end','offset','volume','fade_in','fade_out'],'render_plan.music',errors);
    number(music,'source_start','render_plan.music',errors,{min:0});number(music,'source_end','render_plan.music',errors,{min:0,exclusiveMin:true});
    number(music,'offset','render_plan.music',errors);number(music,'volume','render_plan.music',errors,{min:0,max:1});
    number(music,'fade_in','render_plan.music',errors,{min:0});number(music,'fade_out','render_plan.music',errors,{min:0});
    if('sync_to_beats' in music && typeof music.sync_to_beats!=='boolean') add(errors,'render_plan.music.sync_to_beats','Musi być boolean.');
    if(finite(music.source_start)&&finite(music.source_end)&&music.source_end<=music.source_start) add(errors,'render_plan.music.source_end','source_end musi być większe niż source_start.');
    const origin=finite(music.source_start)&&finite(music.offset)?music.source_start+music.offset:null;
    if(origin!==null&&origin<0) add(errors,'render_plan.music.offset','origin = source_start + offset nie może być ujemny.');
    if(origin!==null&&finite(music.source_end)&&origin>=music.source_end) add(errors,'render_plan.music.offset','origin musi być mniejsze niż source_end.');
    if(context.audioDuration!==null&&context.audioDuration!==undefined&&finite(context.audioDuration)&&finite(music.source_end)&&music.source_end>context.audioDuration+EPS)
      add(errors,'render_plan.music.source_end','source_end audio wychodzi poza rzeczywistą długość źródła audio.');
    else if(finite(music.source_end)&&finite(context.analysedAudioDuration)&&music.source_end>context.analysedAudioDuration+EPS)
      warn(warnings,'render_plan.music.source_end','source_end jest późniejsze niż audio_measurements.analysed_duration; potwierdź rzeczywistą długość pliku audio.');
    if(out&&finite(out.duration)){
      for(const k of ['fade_in','fade_out']) if(finite(music[k])&&music[k]>out.duration+EPS) add(errors,'render_plan.music.'+k,'Fade przekracza output.duration.');
      if(finite(music.fade_in)&&finite(music.fade_out)&&music.fade_in+music.fade_out>out.duration+EPS) warn(warnings,'render_plan.music','Fade-in i fade-out nakładają się na osi wyjściowej.');
      if(origin!==null&&finite(music.source_end)&&music.source_end-origin<out.duration-EPS) warn(warnings,'render_plan.music','Ścieżka audio osiągnie source_end przed końcem filmu; po tej granicy renderer ma zachować ciszę.');
      if(finite(music.fade_out)&&music.fade_out>0&&isObject(out.ending)&&out.ending.type==='fade_out'&&finite(out.ending.duration)&&out.ending.duration>0){
        const musicFadeStart=out.duration-music.fade_out;
        const endingStart=contentEnd;
        if(musicFadeStart<out.duration-EPS&&musicFadeStart<out.duration&&endingStart<out.duration&&musicFadeStart<out.duration&&Math.max(musicFadeStart,endingStart)<out.duration-EPS)
          warn(warnings,'render_plan.music.fade_out','Music fade_out nakłada się na ending.fade_out; obie obwiednie są mnożone.');
      }
    }
  }
  if(out&&finite(out.duration)){
    if(out.duration+EPS<contentEnd) add(errors,'render_plan.output.duration','Output duration nie może być krótsze niż content_end.');
    const tail=Math.max(0,out.duration-contentEnd);
    if(tail>1e-3&&!out.ending) add(errors,'render_plan.output.ending','Wymagane jawne ending, ponieważ output.duration przekracza content_end.');
    if(out.ending){
      const e=out.ending;
      if(e.type==='outro'){
        if(tail>1e-3) add(errors,'render_plan.output.ending','Ending typu outro nie tworzy dodatkowego ogona poza ostatnim klipem.');
        if(typeof e.outro_clip_id!=='string'||!e.outro_clip_id.trim()) {
          add(errors,'render_plan.output.ending.outro_clip_id','Outro wymaga outro_clip_id wskazującego istniejący ostatni klip.');
        } else if(!ids.has(e.outro_clip_id)) {
          add(errors,'render_plan.output.ending.outro_clip_id','outro_clip_id nie wskazuje istniejącego klipu.');
        } else {
          const outro=clipById.get(e.outro_clip_id);
          const ordered=clips.filter(c=>isObject(c)&&finite(c.timeline_start)&&finite(c.timeline_end))
            .slice().sort((x,y)=>x.timeline_end-y.timeline_end||x.timeline_start-y.timeline_start||x.layer-y.layer);
          const last=ordered[ordered.length-1];
          if(!outro||!last||outro.id!==last.id) add(errors,'render_plan.output.ending.outro_clip_id','outro_clip_id musi wskazywać ostatni wizualny klip (najpóźniejszy end, potem start i layer).');
          if(outro&&finite(outro.timeline_end)&&!nearly(outro.timeline_end,contentEnd,EPS)) add(errors,'render_plan.output.ending.outro_clip_id','Klip outro musi kończyć się dokładnie przy content_end.');
        }
      } else if(finite(e.duration)&&Math.abs(e.duration-tail)>1/Math.max(1,out.fps||30)+EPS){
        add(errors,'render_plan.output.ending.duration','Ending duration musi odpowiadać output.duration - content_end (tolerancja 1/FPS).');
      }
    }
  }
  return{clipIds:ids,clips,contentEnd,output:out,clipById};
}
// Deterministic timeline and time-mapping compiler, v5.0-B laboratory.
const B_EPS = 1e-9;
const clamp01 = v => Math.max(0, Math.min(1, v));
function speedAt(points,u){
  if(u<=points[0].at) return points[0].speed;
  if(u>=points[points.length-1].at) return points[points.length-1].speed;
  for(let i=1;i<points.length;i++) if(u<=points[i].at){
    const a=points[i-1],b=points[i],f=(u-a.at)/(b.at-a.at);
    return a.speed+(b.speed-a.speed)*f;
  }
  return points[points.length-1].speed;
}
function integrateSpeed(points,u){
  u=clamp01(u); if(u<=0)return 0;
  const cuts=[0,...points.map(p=>p.at).filter(a=>a>0&&a<u),u].sort((a,b)=>a-b);
  let total=0;
  for(let i=1;i<cuts.length;i++){
    const x0=cuts[i-1],x1=cuts[i];
    total+=(speedAt(points,x0)+speedAt(points,x1))*.5*(x1-x0);
  }
  return total;
}
function clipSourceFraction(clip,localTime){
  const duration=clip.timeline_end-clip.timeline_start;
  if(!(duration>0)) throw new Error('Nieprawidłowa długość klipu: '+clip.id);
  if(clip.source_start===clip.source_end) return 0;
  const t= Math.max(0,Math.min(duration,localTime));
  let fraction=t/duration;
  const ramps=(clip.effects||[]).filter(e=>e?.type==='speed_ramp').slice().sort((a,b)=>a.start-b.start);
  for(const ramp of ramps){
    if(t>=ramp.start-B_EPS && t<=ramp.end+B_EPS){
      const points=ramp.params.points;
      const u=clamp01((t-ramp.start)/(ramp.end-ramp.start));
      const total=integrateSpeed(points,1);
      if(!(total>0)) throw new Error('Całka speed_ramp musi być dodatnia: '+clip.id);
      fraction=(ramp.start+(ramp.end-ramp.start)*(integrateSpeed(points,u)/total))/duration;
      break;
    }
  }
  return fraction;
}
function getSourceTime(clip,localTime){
  if(clip.source_start===clip.source_end) return clip.source_start;
  const f=clipSourceFraction(clip,localTime);
  return clip.source_start+(clip.source_end-clip.source_start)*f;
}
function getOutputTimeForSource(clip,sourceTime){
  const a=clip.source_start,b=clip.source_end;
  if(a===b) return null;
  const lo=Math.min(a,b),hi=Math.max(a,b);
  if(sourceTime<lo-B_EPS||sourceTime>hi+B_EPS) return null;
  const increasing=b>a; let left=0,right=clip.timeline_end-clip.timeline_start;
  for(let i=0;i<56;i++){
    const mid=(left+right)/2,src=getSourceTime(clip,mid);
    if((src<sourceTime)===increasing) left=mid; else right=mid;
  }
  return clip.timeline_start+(left+right)/2;
}
function smoothstep01(x){x=clamp01(x);return x*x*(3-2*x);}
function createAudioGainEvaluator(plan){
  const rp=plan.render_plan,m=rp.music,o=rp.output,duration=o.duration;
  const origin=m.source_start+m.offset,ending=o.ending;
  const usesEndingFade=ending?.type==='fade_out'&&ending.params?.apply_audio!==false;
  const contentEnd=usesEndingFade?Math.max(0,...rp.clips.map(c=>c.timeline_end),...(rp.gaps||[]).map(g=>g.start+g.duration)):duration;
  const tail=Math.max(0,duration-contentEnd);
  return function evaluateAudioGain(tOut){
    const sourceTime=origin+tOut;
    if(!finite(tOut)||tOut<0||tOut>=duration) return {gain:0,origin,sourceTime,fadeIn:0,fadeOut:0,endingFade:0,source:0,outOfTimeline:true};
    let fadeIn=1,fadeOut=1,endingFade=1,source=1;
    if(m.fade_in>0) fadeIn=smoothstep01(tOut/m.fade_in);
    if(m.fade_out>0) fadeOut=1-smoothstep01((tOut-(duration-m.fade_out))/m.fade_out);
    if(usesEndingFade&&tail>0&&tOut>=contentEnd) endingFade=1-smoothstep01((tOut-contentEnd)/tail);
    if(sourceTime>=m.source_end) source=0;
    else { const rampStart=Math.max(origin,m.source_end-.01); if(sourceTime>rampStart&&m.source_end>rampStart) source=1-smoothstep01((sourceTime-rampStart)/(m.source_end-rampStart)); }
    return {gain:m.volume*fadeIn*fadeOut*endingFade*source,origin,sourceTime,fadeIn,fadeOut,endingFade,source,outOfTimeline:false};
  };
}
function audioGainAt(plan,tOut,preparedEvaluator=null){ const evaluate=typeof preparedEvaluator==='function'?preparedEvaluator:createAudioGainEvaluator(plan); return evaluate(tOut); }
function mapAudioOutputSample(plan,outputSampleIndex,decodedSampleRate,channelCount=2,preparedEvaluator=null){
  if(!Number.isInteger(outputSampleIndex)||outputSampleIndex<0) throw new Error('Output sample index musi być nieujemną liczbą całkowitą.');
  if(!Number.isInteger(decodedSampleRate)||decodedSampleRate<8000) throw new Error('decoded.sampleRate musi być liczbą całkowitą >= 8000 Hz.');
  if(channelCount!==1&&channelCount!==2) throw new Error('Obsługiwane są jawnie tylko 1 (mono) lub 2 (stereo) kanały; brak cichego downmixu.');
  const outputSampleRate=plan.render_plan.output.audio_sample_rate||decodedSampleRate;
  if(!Number.isInteger(outputSampleRate)||outputSampleRate<8000) throw new Error('Output sample rate musi być liczbą całkowitą >= 8000 Hz.');
  const outputTime=outputSampleIndex/outputSampleRate;
  const gainData=audioGainAt(plan,outputTime,preparedEvaluator);
  const sourceTime=gainData.origin+outputTime,sourceEnd=plan.render_plan.music.source_end;
  const inRange=outputTime<plan.render_plan.output.duration&&sourceTime>=0&&sourceTime<sourceEnd;
  return {outputSampleIndex,outputSampleRate,outputTime,decodedSampleRate,sourceTime,sourceSamplePosition:inRange?sourceTime*decodedSampleRate:null,gain:gainData.gain,active:inRange&&gainData.gain>0,resamplingRequired:outputSampleRate!==decodedSampleRate,channelCount,channelMap:channelCount===1?[0]:[0,1],channelPolicy:'preserve-mono-stereo; reject unsupported layouts'};
}
function frameEdge(t,fps){return Math.max(0,Math.ceil(t*fps-1e-8));}
function compileTimeline(plan,context={}){
  const validation=validatePlan(plan,context);
  if(validation.errors.length){
    const e=new Error('Plan nie przeszedł walidacji v5.0-A.');e.validation=validation;throw e;
  }
  const rp=plan.render_plan,out=rp.output,fps=out.fps,clips=rp.clips,clipById=new Map(clips.map(c=>[c.id,c]));
  const transitions=rp.transitions||[],gaps=rp.gaps||[],ending=out.ending||null;
  const contentEnd=Math.max(0,...clips.map(c=>c.timeline_end),...gaps.map(g=>g.start+g.duration));
  const boundaries=[0,out.duration,contentEnd];
  for(const c of clips) boundaries.push(c.timeline_start,c.timeline_end);
  for(const g of gaps) boundaries.push(g.start,g.start+g.duration);
  for(const t of transitions) if(t.type!=='cut'&&t.duration>0) boundaries.push(t.start,t.start+t.duration);
  const sorted=boundaries.filter(v=>finite(v)&&v>=-EPS&&v<=out.duration+EPS).sort((a,b)=>a-b);
  const unique=[]; for(const v of sorted) if(!unique.length||Math.abs(v-unique[unique.length-1])>B_EPS) unique.push(Math.max(0,Math.min(out.duration,v)));
  const spans=[],errors=[],warnings=[];
  let previousVisual=null;
  for(let i=1;i<unique.length;i++){
    const start=unique[i-1],end=unique[i]; if(end-start<=B_EPS) continue;
    const mid=(start+end)/2;
    const frameStart=frameEdge(start,fps),frameEndExclusive=frameEdge(end,fps);
    const base={index:spans.length,start,end,duration:end-start,frameStart,frameEndExclusive,frameCount:Math.max(0,frameEndExclusive-frameStart)};
    const activeGap=gaps.find(g=>mid>=g.start&&mid<g.start+g.duration);
    const activeClips=clips.filter(c=>mid>=c.timeline_start&&mid<c.timeline_end).sort((a,b)=>a.layer-b.layer||a.id.localeCompare(b.id));
    const activeTransitions=transitions.filter(t=>t.type!=='cut'&&t.duration>0&&mid>=t.start&&mid<t.start+t.duration);
    if(activeGap){
      if(activeClips.length) errors.push({time:start,message:'Gap nakłada się na klip mimo walidacji.'});
      const span={...base,kind:'gap',fill:activeGap.fill};
      if(activeGap.fill==='freeze'){
        const sourceClip=clipById.get(activeGap.source_clip_id);
        span.sourceClipId=activeGap.source_clip_id;span.sourceTime=activeGap.source_time;
        if(!sourceClip) errors.push({time:start,message:'Nieznany klip źródłowy freeze gap.'});
      } else if(activeGap.fill==='hold_last_frame'){
        span.holdFrom=previousVisual?{kind:previousVisual.kind,clipIds:previousVisual.clipIds||[],gapFill:previousVisual.fill||null}:null;
        if(!span.holdFrom) errors.push({time:start,message:'hold_last_frame nie ma poprzedniej kompozycji do zatrzymania.'});
      }
      spans.push(span); previousVisual=span; continue;
    }
    if(mid>=contentEnd-B_EPS){
      if(!ending){errors.push({time:start,message:'Brak jawnego ending dla końcowego ogona.'});continue;}
      if(ending.type==='outro'){
        errors.push({time:start,message:'Ending outro nie może tworzyć ogona poza ostatnim klipem.'});continue;
      }
      const tail=Math.max(B_EPS,out.duration-contentEnd),progressStart=clamp01((start-contentEnd)/tail),progressEnd=clamp01((end-contentEnd)/tail);
      const kind=ending.type==='intentional_black'?'ending_black':'ending_hold';
      spans.push({...base,kind,endingType:ending.type,progressStart,progressEnd,applyVideo:ending.params?.apply_video!==false,applyAudio:ending.params?.apply_audio!==false});
      previousVisual={kind,clipIds:[]}; continue;
    }
    if(activeClips.length===0){errors.push({time:start,message:'Niepokryty fragment timeline bez jawnego gap.'});continue;}
    if(activeClips.length>2){errors.push({time:start,message:'Więcej niż dwa aktywne klipy.'});continue;}
    if(activeClips.length===1){
      if(activeTransitions.length) errors.push({time:start,message:'Transition jest aktywny, ale oba klipy nie są jednocześnie aktywne.'});
      const c=activeClips[0],localA=start-c.timeline_start,localB=end-c.timeline_start;
      spans.push({...base,kind:'clip',clips:[{id:c.id,layer:c.layer,sourceAtStart:getSourceTime(c,localA),sourceAtEnd:getSourceTime(c,localB)}]});
      previousVisual={kind:'clip',clipIds:[c.id]}; continue;
    }
    const [a,b]=activeClips;
    const tr=transitions.find(t=>t.type!=='cut'&&pairKey(t.from_clip,t.to_clip)===pairKey(a.id,b.id)&&mid>=t.start&&mid<t.start+t.duration);
    if(!tr){errors.push({time:start,message:'Overlap aktywny poza zakresem jawnego transition: '+a.id+' / '+b.id+'.'});continue;}
    if(activeTransitions.length!==1) errors.push({time:start,message:'Dla overlapu musi działać dokładnie jedno transition.'});
    const progressStart=clamp01((start-tr.start)/tr.duration),progressEnd=clamp01((end-tr.start)/tr.duration);
    spans.push({...base,kind:'transition',transition:{type:tr.type,fromClip:tr.from_clip,toClip:tr.to_clip,progressStart,progressEnd},clips:[a,b].map(c=>({id:c.id,layer:c.layer,sourceAtStart:getSourceTime(c,start-c.timeline_start),sourceAtEnd:getSourceTime(c,end-c.timeline_start)}))});
    previousVisual={kind:'transition',clipIds:[tr.from_clip,tr.to_clip]};
  }
  const expectedFrames=frameEdge(out.duration,fps);
  const compiledFrames=spans.reduce((sum,s)=>sum+s.frameCount,0);
  if(compiledFrames!==expectedFrames) errors.push({time:out.duration,message:'Nieciągła mapa klatek: skompilowano '+compiledFrames+', oczekiwano '+expectedFrames+'.'});
  spans.forEach(s=>{if(s.frameCount===0)warnings.push({time:s.start,message:'Segment krótszy niż jeden przedział klatkowy nie otrzymał własnej klatki.'});});
  if(errors.length){const e=new Error('Nie udało się skompilować osi czasu.');e.compileErrors=errors;e.validation=validation;throw e;}
  // Contract decision: abutting clips imply a clean cut when no explicit transition is needed.
  // An explicit type=cut record remains valid and is retained; no transition record is required for a simple adjacency.
  const cutMap=new Map();
  transitions.filter(t=>t.type==='cut').forEach(t=>cutMap.set(pairKey(t.from_clip,t.to_clip),{time:t.start,fromClip:t.from_clip,toClip:t.to_clip,frame:frameEdge(t.start,fps),source:'explicit'}));
  for(const a of clips) for(const b of clips){
    if(a.id!==b.id&&nearly(a.timeline_end,b.timeline_start,EPS)){
      const key=pairKey(a.id,b.id);
      if(!cutMap.has(key)) cutMap.set(key,{time:b.timeline_start,fromClip:a.id,toClip:b.id,frame:frameEdge(b.timeline_start,fps),source:'implied'});
    }
  }
  const cuts=[...cutMap.values()].sort((a,b)=>a.time-b.time||a.fromClip.localeCompare(b.fromClip));
  return {schema:'edit-studio-compiled-timeline',version:1,fps,duration:out.duration,totalFrames:expectedFrames,contentEnd,spans,cuts,warnings,sourceMapping:'source_start → source_end; positive speed_ramp integrated and normalized inside its local window',intervalConvention:'[start,end)',audio:{origin:rp.music.source_start+rp.music.offset,sourceEnd:rp.music.source_end,analysedSourceSampleRate:plan.audio_measurements.source_sample_rate,outputSampleRate:out.audio_sample_rate||plan.audio_measurements.source_sample_rate,resamplingRequired:(out.audio_sample_rate||plan.audio_measurements.source_sample_rate)!==plan.audio_measurements.source_sample_rate,channelPolicy:'preserve-mono-stereo; reject unsupported layouts',note:'Sample mapping only; renderer must resample using decoded.sampleRate.'}};
}

function validatePlan(plan,context={}){
  const errors=[],warnings=[];
  if(!isObject(plan)){add(errors,'$','Korzeń JSON musi być obiektem.');return{errors,warnings};}
  keysStrict(plan,ROOT_ALLOWED,'$',errors);required(plan,ROOT_REQUIRED,'$',errors);
  if(plan.schema!=='edit-studio-plan') add(errors,'schema','Oczekiwano edit-studio-plan.');
  if(plan.version!==5) add(errors,'version','Wymagana jest wersja 5.');
  if(!isObject(plan.field_status)) add(errors,'field_status','Field_status musi być obiektem.');
  else {
    keysStrict(plan.field_status,Object.keys(STATUS_VALUES),'field_status',errors);
    required(plan.field_status,Object.keys(STATUS_VALUES),'field_status',errors);
    for(const [k,v] of Object.entries(STATUS_VALUES)) if(plan.field_status[k]!==v) add(errors,'field_status.'+k,'Nieprawidłowy status. Oczekiwano '+v+'.');
  }
  const audioDuration=validateAudioMeasurements(plan.audio_measurements,errors);
  validateMusicAnalysis(plan.music_analysis,errors,warnings,audioDuration);
  const obs=validateObservations(plan.source_observations,errors,warnings,{videoDuration:context.videoDuration});
  const rp=validateRenderPlan(plan.render_plan,errors,warnings,obs.objectIds,{
    videoDuration:context.videoDuration,
    audioDuration:context.audioDuration,
    analysedAudioDuration:audioDuration,
    sourceSampleRate:plan.audio_measurements?.source_sample_rate
  });
  validateDirector(plan.director_decisions,rp.clipIds,obs.sceneIds,errors,warnings);
  if('validation_report' in plan){
    if(!isObject(plan.validation_report)) add(errors,'validation_report','Jeśli istnieje, musi być obiektem.');
    else {
      const vr=plan.validation_report;
      for(const k of ['technical','directorial','render_qa']) if(k in vr&&!isObject(vr[k])) add(errors,'validation_report.'+k,'Musi być obiektem.');
    }
  }
  return{errors,warnings};
}
function normalizePlan(plan,options={}){
  // Plan Doctor: normalize only documented, semantics-preserving Gemini aliases.
  // Never invent timing, clip IDs, object boxes, or editorial decisions.
  const normalized=cloneJson(plan);
  const changes=[],warnings=[];
  const record=(path,action,detail)=>changes.push({path,action,detail});
  const rp=normalized?.render_plan;
  const output=isObject(rp?.output)?rp.output:null;

  // Gemini occasionally puts the ending beside output. Canonical V5 owns it under output.
  if(isObject(rp)&&output&&Object.prototype.hasOwnProperty.call(rp,'ending')){
    if(!Object.prototype.hasOwnProperty.call(output,'ending')){
      output.ending=cloneJson(rp.ending);
      delete rp.ending;
      record('render_plan.ending','moved_to_output_ending','Ending przeniesiono do render_plan.output.ending zgodnie z kontraktem V5.');
    }else if(JSON.stringify(rp.ending)===JSON.stringify(output.ending)){
      delete rp.ending;
      record('render_plan.ending','removed_duplicate_ending','Usunięto identyczne, powtórzone pole ending; wersja kanoniczna pozostała w output.ending.');
    }else{
      warnings.push('Wykryto dwa różne pola ending. Nie wybrano automatycznie żadnego z nich; plan wymaga rozstrzygnięcia.');
    }
  }

  // A zero-length fade has no visible or audible effect. Drop it rather than
  // sending a no-op ending into the timeline compiler.
  if(output?.ending&&isObject(output.ending)&&output.ending.type==='fade_out'&&finite(output.ending.duration)&&output.ending.duration<=EPS){
    delete output.ending;
    record('render_plan.output.ending','removed_zero_duration_fade','Usunięto fade_out o czasie 0 s, ponieważ nie ma żadnego efektu i nie tworzy ogona timeline.');
  }

  // Gemini often uses descriptive role labels rather than the canonical V5 role enum.
  // Map only known semantic aliases; keep the original value in the normalization report.
  const roleAliases = new Map([
    ['escalation', 'build'],
    ['establishing', 'establish'],
    ['title_hook', 'hook'],
    ['climax_build', 'anticipation'],
    ['development', 'build'],
    ['climax_setup', 'anticipation']
  ]);
  const shots = normalized?.director_decisions?.shots;
  if (Array.isArray(shots)) {
    shots.forEach((shot, i) => {
      if (!isObject(shot) || typeof shot.role !== 'string') return;
      const originalRole = shot.role.trim();
      const canonicalRole = roleAliases.get(originalRole.toLowerCase());
      if (!canonicalRole) return;
      shot.role = canonicalRole;
      record('director_decisions.shots[' + i + '].role', 'mapped_known_narrative_role_alias',
        'Znany alias roli Gemini „' + originalRole + '” zamieniono na kanoniczną rolę V5 „' + canonicalRole + '”.');
    });
  }

  const cleanProfile=options.profile==='create_edit_clean';
  if(Array.isArray(rp?.clips)){
    rp.clips.forEach((clip,i)=>{
      if(!isObject(clip))return;
      const base='render_plan.clips['+i+']';
      if(Array.isArray(clip.effects)){
        clip.effects.forEach((effect,j)=>{
          if(!isObject(effect)||effect.type!=='speed_ramp'||!isObject(effect.params))return;
          if(Array.isArray(effect.params.points))return;
          const fromRaw=Object.prototype.hasOwnProperty.call(effect.params,'from')?effect.params.from:effect.from;
          const toRaw=Object.prototype.hasOwnProperty.call(effect.params,'to')?effect.params.to:effect.to;
          const from=typeof fromRaw==='number'?fromRaw:Number(fromRaw);
          const to=typeof toRaw==='number'?toRaw:Number(toRaw);
          if(!finite(from)||!finite(to)||from<0.05||from>8||to<0.05||to>8)return;
          effect.params={...effect.params,points:[{at:0,speed:from},{at:1,speed:to}]};
          delete effect.params.from;delete effect.params.to;
          delete effect.from;delete effect.to;
          record(base+'.effects['+j+'].params','converted_speed_ramp_from_to_to_points','Znane parametry from/to zamieniono na dwa punkty liniowej rampy at=0 i at=1; wartości prędkości zachowano.');
        });
      }
      if(cleanProfile&&Array.isArray(clip.effects)&&clip.effects.length){
        const count=clip.effects.length;
        clip.effects=[];
        record(base+'.effects','removed_effects_for_clean_cut_profile','Usunięto '+count+' efektów, ponieważ podstawowy profil CREATE_EDIT dopuszcza wyłącznie czyste cięcia.');
        warnings.push('Klip '+(clip.id||i+1)+': efekty wyłączono zgodnie z podstawowym profilem clean-cut.');
      }
      if(cleanProfile&&Object.prototype.hasOwnProperty.call(clip,'camera_tracking')){
        delete clip.camera_tracking;
        record(base+'.camera_tracking','removed_tracking_for_clean_cut_profile','Camera tracking wyłączono w podstawowym profilu CREATE_EDIT.');
        warnings.push('Klip '+(clip.id||i+1)+': camera tracking wyłączono w profilu clean-cut.');
      }
      if(cleanProfile&&clip.layer!==0){
        const previousLayer=clip.layer;
        clip.layer=0;
        record(base+'.layer','forced_layer_zero_for_clean_cut_profile','Warstwę '+String(previousLayer)+' zamieniono na 0. Profil CUTS ONLY nie używa warstw równoległych.');
      }
    });
  }
  if(cleanProfile&&Array.isArray(rp?.transitions)&&rp.transitions.length){
    const count=rp.transitions.length;
    rp.transitions=[];
    record('render_plan.transitions','removed_transitions_for_clean_cut_profile','Usunięto '+count+' rekordów przejść. W aktualnym profilu CUTS ONLY granice są zwykłymi stykami klipów.');
    warnings.push('W profilu CUTS ONLY usunięto wszystkie rekordy render_plan.transitions.');
  }
  return{plan:normalized,changes,warnings};
}

return {validatePlan,normalizePlan,normalizeTransitionOverlaps,compileTimeline,getSourceTime,getOutputTimeForSource,createAudioGainEvaluator,audioGainAt,mapAudioOutputSample,frameEdge};
})();
const ES_TRACKING = (()=>{

'use strict';
const EPS=1e-6;
const ROOT_REQUIRED=['schema','version','field_status','source_observations','music_analysis','audio_measurements','director_decisions','render_plan'];
const STATUS_VALUES={source_observations:'advisory',music_analysis:'advisory',audio_measurements:'executable_readonly',director_decisions:'advisory',render_plan:'executable',validation_report:'advisory'};
const EFFECTS=new Set(['zoom','shake','blur','flash','glitch','monochrome','saturation','vignette','contrast','brightness','rotate','speed_ramp']);
const TRANSITIONS=new Set(['crossfade','flash','whip_left','whip_right','whip_up','whip_down','zoom','spin','glitch']);

const isObj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x), finite=x=>typeof x==='number'&&Number.isFinite(x), clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function err(list,path,msg){list.push({path,message:msg});}
function near(a,b,t=EPS){return Math.abs(a-b)<=t;}
function bboxValid(b){return isObj(b)&&finite(b.x)&&finite(b.y)&&finite(b.w)&&finite(b.h)&&b.x>=0&&b.y>=0&&b.w>0&&b.h>0&&b.x+b.w<=1+EPS&&b.y+b.h<=1+EPS;}
function validateTrackingPlan(p,sourceW,sourceH){
 const errors=[],warnings=[];if(!isObj(p)){err(errors,'$','Korzeń JSON musi być obiektem.');return{errors,warnings,clips:[]};}
 if(p.schema!=='edit-studio-plan')err(errors,'schema','Oczekiwano edit-studio-plan.');if(p.version!==5)err(errors,'version','Wymagana jest wersja 5.');
 if(!isObj(p.field_status))err(errors,'field_status','Brak field_status.');else for(const [k,v]of Object.entries(STATUS_VALUES))if(p.field_status[k]!==v)err(errors,'field_status.'+k,'Oczekiwano statusu '+v+'.');
 for(const k of ROOT_REQUIRED)if(!(k in p))err(errors,k,'Brak wymaganego bloku.');
 const obs=p.source_observations, scenes=Array.isArray(obs?.scenes)?obs.scenes:[];if(!Array.isArray(obs?.scenes))err(errors,'source_observations.scenes','Wymagana jest tablica scenes.');
 const objects=new Map(),sceneIds=new Set();
 scenes.forEach((s,si)=>{const sp=`source_observations.scenes[${si}]`;if(!isObj(s)){err(errors,sp,'Scene musi być obiektem.');return;}if(typeof s.id!=='string'||!s.id)err(errors,sp+'.id','Brak scene id.');else{if(sceneIds.has(s.id))err(errors,sp+'.id','Powtórzone scene id.');sceneIds.add(s.id);}if(!finite(s.source_start)||!finite(s.source_end)||s.source_start<0||s.source_end<=s.source_start)err(errors,sp,'Scene wymaga 0 <= source_start < source_end.');if(!Array.isArray(s.objects)){err(errors,sp+'.objects','objects musi być tablicą.');return;}s.objects.forEach((o,oi)=>{const op=`${sp}.objects[${oi}]`;if(!isObj(o)){err(errors,op,'Object musi być obiektem.');return;}if(typeof o.id!=='string'||!o.id)err(errors,op+'.id','Brak object id.');else{if(objects.has(o.id))err(errors,op+'.id','Powtórzone object id.');objects.set(o.id,o);}if(!Array.isArray(o.bbox_keyframes)||!o.bbox_keyframes.length){err(errors,op+'.bbox_keyframes','Wymagany co najmniej jeden bbox keyframe.');return;}let prev=-Infinity;o.bbox_keyframes.forEach((k,ki)=>{const kp=`${op}.bbox_keyframes[${ki}]`;if(!isObj(k)){err(errors,kp,'Keyframe musi być obiektem.');return;}if(!finite(k.source_time)||k.source_time<0||k.source_time<=prev)err(errors,kp+'.source_time','Czasy muszą być nieujemne i ściśle rosnące.');prev=k.source_time;if(finite(k.source_time)&&finite(s.source_start)&&finite(s.source_end)&&(k.source_time<s.source_start-EPS||k.source_time>s.source_end+EPS))err(errors,kp+'.source_time','BBox keyframe musi należeć do zakresu source_start/source_end sceny.');if(!bboxValid(k.bbox))err(errors,kp+'.bbox','BBox musi mieścić się w źródle: x/y >=0, w/h >0, x+w/y+h <=1.');if(!finite(k.confidence)||k.confidence<0||k.confidence>1)err(errors,kp+'.confidence','Confidence musi należeć do [0,1].');});});});
 const rp=p.render_plan;if(!isObj(rp)){err(errors,'render_plan','render_plan musi być obiektem.');return{errors,warnings,clips:[],objects};}const out=rp.output;if(!isObj(out)){err(errors,'render_plan.output','Brak output.');return{errors,warnings,clips:[],objects};}if(!Number.isInteger(out.width)||out.width<1||!Number.isInteger(out.height)||out.height<1)err(errors,'render_plan.output','Nieprawidłowa rozdzielczość output.');if(![30,60].includes(out.fps))err(errors,'render_plan.output.fps','Dozwolone 30 lub 60 FPS.');if(!finite(out.duration)||out.duration<=0)err(errors,'render_plan.output.duration','Nieprawidłowy czas wyjściowy.');
 if(!Array.isArray(rp.clips)||!rp.clips.length){err(errors,'render_plan.clips','Wymagana niepusta tablica clips.');return{errors,warnings,clips:[],objects,sceneIds,output:out};}const clipIds=new Set();const clips=[];
 rp.clips.forEach((c,i)=>{const cp=`render_plan.clips[${i}]`;if(!isObj(c)){err(errors,cp,'Clip musi być obiektem.');return;}if(typeof c.id!=='string'||!c.id)err(errors,cp+'.id','Brak clip id.');else{if(clipIds.has(c.id))err(errors,cp+'.id','Powtórzone clip id.');clipIds.add(c.id);}for(const f of ['source_start','source_end','timeline_start','timeline_end'])if(!finite(c[f]))err(errors,cp+'.'+f,'Wymagany czas liczbowy.');if(finite(c.timeline_start)&&finite(c.timeline_end)&&(c.timeline_start<0||c.timeline_end<=c.timeline_start))err(errors,cp,'Nieprawidłowy zakres timeline.');if(![0,1].includes(c.layer))err(errors,cp+'.layer','Layer musi być 0 lub 1.');if(!['cover','contain'].includes(c.fit))err(errors,cp+'.fit','fit musi być cover albo contain.');if(finite(c.source_start)&&finite(c.source_end)&&(c.source_start<0||c.source_end<0))err(errors,cp+'.source_start/source_end','Oba czasy źródłowe muszą być nieujemne.');if(finite(c.source_start)&&finite(c.source_end)&&c.source_start===c.source_end&&(Array.isArray(c.effects)?c.effects:[]).some(e=>isObj(e)&&e.type==='speed_ramp'))err(errors,cp+'.effects','Freeze nie może używać speed ramp.');if(Array.isArray(c.effects)){let ramps=[];c.effects.forEach((e,ei)=>{if(!isObj(e)){err(errors,cp+`.effects[${ei}]`,'Effect musi być obiektem.');return;}if(!EFFECTS.has(e.type))err(errors,cp+`.effects[${ei}].type`,'Nieobsługiwany efekt.');if(e.type==='speed_ramp'){if(!finite(e.start)||!finite(e.end)||e.start<0||e.end<=e.start||e.end>(c.timeline_end-c.timeline_start)+EPS)err(errors,cp+`.effects[${ei}]`,'Nieprawidłowy zakres speed ramp.');if(!Array.isArray(e.params?.points)||e.params.points.length<2)err(errors,cp+`.effects[${ei}].params.points`,'Speed ramp wymaga co najmniej dwóch punktów.');else{let pa=-Infinity;e.params.points.forEach((pt,pi)=>{if(!finite(pt.at)||!finite(pt.speed)||pt.at<0||pt.at>1||pt.at<=pa||pt.speed<.05||pt.speed>8)err(errors,cp+`.effects[${ei}].params.points[${pi}]`,'Punkty rampy: at ściśle rosnące [0,1], speed [0.05,8].');pa=pt.at;});}ramps.push(e);}});ramps.sort((a,b)=>a.start-b.start);for(let j=1;j<ramps.length;j++)if(ramps[j].start<ramps[j-1].end-EPS)err(errors,cp+'.effects','Speed rampy nakładają się.');}else if(c.effects!==undefined)err(errors,cp+'.effects','effects musi być tablicą.');
 const tr=c.camera_tracking;if(tr?.enabled){if(c.fit!=='cover')err(errors,cp+'.camera_tracking','Tracking v5.0 wymaga fit=cover; contain wymaga osobnego kontraktu crop.');if(typeof tr.target_id!=='string'||!objects.has(tr.target_id))err(errors,cp+'.camera_tracking.target_id','target_id nie wskazuje istniejącego source_observations object.');if(!isObj(tr.screen_anchor)||![tr.screen_anchor?.x,tr.screen_anchor?.y].every(v=>finite(v)&&v>=0&&v<=1))err(errors,cp+'.camera_tracking.screen_anchor','Anchor x/y muszą być w [0,1].');for(const f of ['max_pan_per_sec','max_zoom_rate_per_sec'])if(!finite(tr[f])||tr[f]<0)err(errors,cp+'.camera_tracking.'+f,'Limit musi być nieujemny.');if(!finite(tr.max_zoom)||tr.max_zoom<1)err(errors,cp+'.camera_tracking.max_zoom','max_zoom musi być >=1.');if(!Array.isArray(tr.keyframes)||!tr.keyframes.length)err(errors,cp+'.camera_tracking.keyframes','Tracking wymaga co najmniej jednego keyframe.');const trackingKeys=Array.isArray(tr.keyframes)?tr.keyframes:[];let prev=-Infinity;trackingKeys.forEach((k,ki)=>{const kp=cp+`.camera_tracking.keyframes[${ki}]`;if(!finite(k.source_time)||k.source_time<=prev||k.source_time<0)err(errors,kp+'.source_time','Czasy keyframes muszą rosnąć.');prev=k.source_time;if(!bboxValid(k.bbox))err(errors,kp+'.bbox','Nielegalny BBox.');if(!finite(k.confidence)||k.confidence<0||k.confidence>1)err(errors,kp+'.confidence','Confidence poza [0,1].');if(finite(c.source_start)&&finite(c.source_end)){const lo=Math.min(c.source_start,c.source_end),hi=Math.max(c.source_start,c.source_end);if(k.source_time<lo-EPS||k.source_time>hi+EPS)err(errors,kp+'.source_time','Keyframe poza źródłowym zakresem klipu.');}});if(c.source_start===c.source_end){if(trackingKeys.length!==1||!near(trackingKeys[0]?.source_time,c.source_start))err(errors,cp+'.camera_tracking.keyframes','Freeze wymaga jednego BBox keyframe dokładnie z source_start.');if((Array.isArray(c.effects)?c.effects:[]).some(e=>isObj(e)&&e.type==='speed_ramp'))err(errors,cp+'.effects','Freeze nie może używać speed ramp.');}}
 clips.push(c);
 });
 for(let i=0;i<clips.length;i++)for(let j=i+1;j<clips.length;j++){const a=clips[i],b=clips[j];if([a.timeline_start,a.timeline_end,b.timeline_start,b.timeline_end].every(finite)){const overlap=Math.min(a.timeline_end,b.timeline_end)-Math.max(a.timeline_start,b.timeline_start);if(overlap>EPS&&a.layer===b.layer)err(errors,'render_plan.clips','Nakładające się klipy '+a.id+' / '+b.id+' nie mogą zajmować tej samej warstwy.');}}
 if(!Number.isInteger(sourceW)||sourceW<1||!Number.isInteger(sourceH)||sourceH<1)err(errors,'source_dimensions','Wymiary źródła muszą być dodatnimi liczbami całkowitymi.');
 return{errors,warnings,clips,objects,output:out};
}
function smoothstep(a,b,x){const u=clamp((x-a)/(b-a),0,1);return u*u*(3-2*u);}
function pchipSlopes(xs,ys){const n=xs.length;if(n<2)throw new Error('PCHIP wymaga co najmniej dwóch punktów.');const h=[],d=[];for(let i=0;i<n-1;i++){h[i]=xs[i+1]-xs[i];if(!(h[i]>0))throw new Error('PCHIP x musi być ściśle rosnące.');d[i]=(ys[i+1]-ys[i])/h[i];}if(n===2)return[d[0],d[0]];const m=new Array(n);for(let i=1;i<n-1;i++){if(d[i-1]===0||d[i]===0||Math.sign(d[i-1])!==Math.sign(d[i]))m[i]=0;else{const w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];m[i]=(w1+w2)/(w1/d[i-1]+w2/d[i]);}}const endpoint=(h0,h1,d0,d1)=>{let v=((2*h0+h1)*d0-h0*d1)/(h0+h1);if(Math.sign(v)!==Math.sign(d0))v=0;else if(Math.sign(d0)!==Math.sign(d1)&&Math.abs(v)>Math.abs(3*d0))v=3*d0;return v;};m[0]=endpoint(h[0],h[1],d[0],d[1]);m[n-1]=endpoint(h[n-2],h[n-3],d[n-2],d[n-3]);return m;}
function pchipEval(xs,ys,x){const n=xs.length;if(n===1)return ys[0];if(x<=xs[0])return ys[0];if(x>=xs[n-1])return ys[n-1];const m=pchipSlopes(xs,ys);let i=0;while(i<n-2&&x>xs[i+1])i++;const h=xs[i+1]-xs[i],t=(x-xs[i])/h,t2=t*t,t3=t2*t;return(2*t3-3*t2+1)*ys[i]+(t3-2*t2+t)*h*m[i]+(-2*t3+3*t2)*ys[i+1]+(t3-t2)*h*m[i+1];}
function interpKeyframes(keyframes,sourceTime){const sorted=[...keyframes].sort((a,b)=>a.source_time-b.source_time);if(sorted.length===1)return structuredClone(sorted[0]);const xs=sorted.map(k=>k.source_time), keys=['x','y','w','h'];const bbox={};for(const key of keys)bbox[key]=clamp(pchipEval(xs,sorted.map(k=>k.bbox[key]),sourceTime),0,1);bbox.w=Math.max(EPS,bbox.w);bbox.h=Math.max(EPS,bbox.h);bbox.x=clamp(bbox.x,0,1-bbox.w);bbox.y=clamp(bbox.y,0,1-bbox.h);const confidence=clamp(pchipEval(xs,sorted.map(k=>k.confidence),sourceTime),0,1);return{source_time:sourceTime,bbox,confidence};}
function integrateLinearPoints(points,u){const p=points.map(x=>({at:x.at,speed:x.speed}));const speedAt=x=>{if(x<=p[0].at)return p[0].speed;if(x>=p[p.length-1].at)return p[p.length-1].speed;let i=0;while(i<p.length-2&&x>p[i+1].at)i++;return p[i].speed+(p[i+1].speed-p[i].speed)*(x-p[i].at)/(p[i+1].at-p[i].at);};const area=end=>{const e=clamp(end,0,1),cuts=[0,...p.map(x=>x.at).filter(x=>x>0&&x<e),e].sort((a,b)=>a-b);let total=0;for(let i=0;i<cuts.length-1;i++){const a=cuts[i],b=cuts[i+1];total+=(speedAt(a)+speedAt(b))*(b-a)/2;}return total;};return area(u)/area(1);}
function getSourceTime(clip,tLocal){const dur=clip.timeline_end-clip.timeline_start,t=clamp(tLocal,0,dur);let q=t/dur;for(const e of (clip.effects||[]).filter(x=>x.type==='speed_ramp')){if(t>=e.start-EPS&&t<=e.end+EPS){const u=(t-e.start)/(e.end-e.start),q0=e.start/dur,q1=e.end/dur;q=q0+(q1-q0)*integrateLinearPoints(e.params.points,u);return clip.source_start+(clip.source_end-clip.source_start)*q;}}return clip.source_start+(clip.source_end-clip.source_start)*q;}
function getClipLocalTimeForSource(clip,sourceTime){if(near(clip.source_start,clip.source_end))return null;const dir=Math.sign(clip.source_end-clip.source_start),loSrc=Math.min(clip.source_start,clip.source_end),hiSrc=Math.max(clip.source_start,clip.source_end);if(sourceTime<loSrc-EPS||sourceTime>hiSrc+EPS)return null;let lo=0,hi=clip.timeline_end-clip.timeline_start;for(let i=0;i<64;i++){const mid=(lo+hi)/2,v=getSourceTime(clip,mid);if(dir>0 ? v<sourceTime : v>sourceTime)lo=mid;else hi=mid;}return(lo+hi)/2;}
// Shared API convention with v5.0-B: source_time maps to GLOBAL timeline seconds.
function getTimelineTimeForSource(clip,sourceTime){const local=getClipLocalTimeForSource(clip,sourceTime);return local===null?null:clip.timeline_start+local;}
function getOutputTimeForSource(clip,sourceTime){return getTimelineTimeForSource(clip,sourceTime);} // compatibility alias; always global timeline time
function frameEdge(t,fps){return Math.max(0,Math.ceil(t*fps-1e-8));}
function cropAt(bbox,confidence,profile){const {srcW,srcH,outW,outH,cover,subjectTarget,anchor,maxZoom}=profile;const rel=smoothstep(.2,.85,confidence),cx=(bbox.x+bbox.w/2)*srcW,cy=(bbox.y+bbox.h/2)*srcH;const desiredCx=srcW*.5+rel*(cx-srcW*.5),desiredCy=srcH*.5+rel*(cy-srcH*.5);const raw=clamp(subjectTarget*outH/(Math.max(EPS,bbox.h)*srcH*cover),1,maxZoom);const scale=1+rel*(raw-1);const cw=outW/(cover*scale),ch=outH/(cover*scale);const x=clamp(desiredCx-anchor.x*cw,0,srcW-cw),y=clamp(desiredCy-anchor.y*ch,0,srcH-ch);return{scale,cropW:cw,cropH:ch,cropX:x,cropY:y,cx:x+cw/2,cy:y+ch/2,reliability:rel,rawScale:raw};}
function projectDisk(point,center,r){const dx=point.x-center.x,dy=point.y-center.y,d=Math.hypot(dx,dy);if(d<=r||d===0)return{x:point.x,y:point.y};const f=r/d;return{x:center.x+dx*f,y:center.y+dy*f};}
function legalCenter(center,scale,p){const cw=p.outW/(p.cover*scale),ch=p.outH/(p.cover*scale);return{x:clamp(center.x,cw/2,p.srcW-cw/2),y:clamp(center.y,ch/2,p.srcH-ch/2)};}
function constrainScales(samples,maxRate,fps){const a=samples.map(s=>s.scale),step=maxRate/fps;for(let pass=0;pass<4;pass++){for(let i=1;i<a.length;i++)a[i]=clamp(a[i],Math.max(1,a[i-1]-step),a[i-1]+step);for(let i=a.length-2;i>=0;i--)a[i]=clamp(a[i],Math.max(1,a[i+1]-step),a[i+1]+step);}return a;}
function solveCenters(samples,scales,p){let centers=samples.map((s,i)=>legalCenter({x:s.cx,y:s.cy},scales[i],p));for(let pass=0;pass<4;pass++){for(let i=1;i<centers.length;i++){const maxScale=Math.max(scales[i-1],scales[i]),r=p.maxPan/(p.fps*p.cover*maxScale);centers[i]=legalCenter(projectDisk(centers[i],centers[i-1],r),scales[i],p);}for(let i=centers.length-2;i>=0;i--){const maxScale=Math.max(scales[i],scales[i+1]),r=p.maxPan/(p.fps*p.cover*maxScale);centers[i]=legalCenter(projectDisk(centers[i],centers[i+1],r),scales[i],p);}}return centers;}
function checkFeasibility(centers,scales,p){let violations=[];for(let i=1;i<centers.length;i++){const pan=p.cover*Math.max(scales[i-1],scales[i])*Math.hypot(centers[i].x-centers[i-1].x,centers[i].y-centers[i-1].y)*p.fps;const zoom=Math.abs(scales[i]-scales[i-1])*p.fps;if(pan>p.maxPan+1e-3)violations.push({i,kind:'pan',value:pan,limit:p.maxPan});if(zoom>p.maxZoomRate+1e-5)violations.push({i,kind:'zoom',value:zoom,limit:p.maxZoomRate});}return violations;}
function compileTracking(clip,output,sourceW,sourceH,subjectTarget,safeMargin){const tr=clip.camera_tracking,fps=output.fps,frameStart=frameEdge(clip.timeline_start,fps),frameEndExclusive=frameEdge(clip.timeline_end,fps),frames=frameEndExclusive-frameStart;if(frames<1||frames>18000)throw new Error('Liczba próbek na globalnej siatce klatek musi należeć do [1, 18000].');const cover=Math.max(output.width/sourceW,output.height/sourceH);const profile={srcW:sourceW,srcH:sourceH,outW:output.width,outH:output.height,cover,subjectTarget,anchor:tr.screen_anchor,maxZoom:tr.max_zoom,maxPan:tr.max_pan_per_sec,maxZoomRate:tr.max_zoom_rate_per_sec,fps};const raw=[];for(let localIndex=0;localIndex<frames;localIndex++){const frameIndex=frameStart+localIndex,timelineTime=frameIndex/fps,t=timelineTime-clip.timeline_start,src=getSourceTime(clip,t),kf=interpKeyframes(tr.keyframes,src),c=cropAt(kf.bbox,kf.confidence,profile);raw.push({frame:frameIndex,frame_local:localIndex,timeline_time:timelineTime,clip_time:t,source_time:src,bbox:kf.bbox,confidence:kf.confidence,reliability:c.reliability,scale:c.scale,cropW:c.cropW,cropH:c.cropH,cropX:c.cropX,cropY:c.cropY,cx:c.cx,cy:c.cy,rawScale:c.rawScale});}
 let scales=constrainScales(raw,tr.max_zoom_rate_per_sec,fps);let centers=solveCenters(raw,scales,profile);let violations=checkFeasibility(centers,scales,profile);let reduced=false;if(violations.length){scales=raw.map(()=>1);centers=solveCenters(raw,scales,profile);violations=checkFeasibility(centers,scales,profile);reduced=true;}
 if(violations.length)throw new Error(`Tracking infeasible: ${violations.length} krawędzi przekracza limit po redukcji zoomu do 1.0. Przykład: klatka ${violations[0].i}, ${violations[0].kind}.`);
 const warnings=[];if(reduced)warnings.push('Osiągalność wymagała redukcji zoomu do 1.0x; kadr może słabiej trzymać cel.');let maxPan=0,maxZoom=0,minConfidence=1,safeMarginHits=0;
 const result=raw.map((r,i)=>{const scale=scales[i],cw=output.width/(cover*scale),ch=output.height/(cover*scale),x=centers[i].x-cw/2,y=centers[i].y-ch/2;const pan=i?cover*Math.max(scales[i-1],scale)*Math.hypot(centers[i].x-centers[i-1].x,centers[i].y-centers[i-1].y)*fps:0;const zoom=i?Math.abs(scale-scales[i-1])*fps:0;maxPan=Math.max(maxPan,pan);maxZoom=Math.max(maxZoom,zoom);minConfidence=Math.min(minConfidence,r.confidence);const bx=(r.bbox.x*sourceW-x)*cover*scale,by=(r.bbox.y*sourceH-y)*cover*scale,bw=r.bbox.w*sourceW*cover*scale,bh=r.bbox.h*sourceH*cover*scale;if(bx<safeMargin*output.width||by<safeMargin*output.height||bx+bw>(1-safeMargin)*output.width||by+bh>(1-safeMargin)*output.height)safeMarginHits++;return{...r,scale,cropX:x,cropY:y,cropW:cw,cropH:ch,cropCenter:centers[i],panPxPerSec:pan,zoomRate:zoom,bboxOutput:{x:bx,y:by,w:bw,h:bh}};});if(safeMarginHits)warnings.push(`Safe margin (${Math.round(safeMargin*100)}%) naruszony w ${safeMarginHits}/${result.length} próbkach; to ostrzeżenie QA, kadr nie jest po cichu zmieniany.`);if(minConfidence<.35)warnings.push('Niski confidence trackingu: część trajektorii została przesunięta w stronę neutralnego cover.');return{clip_id:clip.id,frames:result,summary:{frame_count:frames,cover,max_pan_px_per_sec:maxPan,max_zoom_rate_per_sec:maxZoom,min_confidence:minConfidence,zoom_reduced:reduced,safe_margin_hits:safeMarginHits},warnings};}
function compilePlanTracking(plan,sourceW,sourceH,subjectTarget,safeMargin){const val=validateTrackingPlan(plan,sourceW,sourceH);if(val.errors.length)return{errors:val.errors,warnings:val.warnings,tracks:[]};if(!finite(sourceW)||!finite(sourceH)||sourceW<1||sourceH<1)return{errors:[{path:'source_dimensions',message:'Podaj poprawne wymiary źródła.'}],warnings:[],tracks:[]};const tracks=[],errors=[],warnings=[...val.warnings];for(const clip of val.clips){if(clip.camera_tracking?.enabled){try{const t=compileTracking(clip,val.output,sourceW,sourceH,subjectTarget,safeMargin);tracks.push(t);warnings.push(...t.warnings.map(x=>clip.id+': '+x));}catch(e){errors.push({path:'render_plan.clips.'+clip.id+'.camera_tracking',message:e.message});}}}if(!tracks.length&&!errors.length)warnings.push('Plan nie zawiera aktywnego camera_tracking.enabled=true.');return{errors,warnings,tracks};}

return {validateTrackingPlan,compilePlanTracking,compileTracking,getSourceTime,getOutputTimeForSource,pchipEval,pchipSlopes,interpKeyframes};
})();
const ES_EXPORT = (()=>{

'use strict';

const MEMORY_RE=/out of memory|\boom\b|allocation|quota|memory|heap|insufficient memory/i;
const CANCEL_RE=/aborterror|cancel(?:led|ed)?|user abort/i;
const CODEC_RE=/(?:(?:unsupported|not supported|invalid)\b.{0,80}\b(?:codec|encoder|profile|level|configuration|config)\b|\b(?:codec|encoder)\b.{0,80}\b(?:unsupported|not supported|invalid|configuration|config|profile|level)\b|\b(?:codec|encoder)\s+(?:initialization|configuration|config)\s+(?:failed|error)\b)/i;
const MUXER_RE=/(?:\b(?:mp4|webm)\s+muxer\b.{0,80}\b(?:failed|failure|error|cannot|unable|invalid|unsupported)\b|\bmuxer\b.{0,80}\b(?:failed|failure|error|cannot|unable|invalid|unsupported)\b|\b(?:failed|failure|error|cannot|unable)\b.{0,80}\b(?:mp4|webm)\s+(?:muxer|container writer|container)\b|\b(?:invalid|corrupt)\s+(?:mp4|webm)\s+(?:box|atom|container)\b)/i;
function classifyError(stage,error){const msg=String(error?.message??error??'');if(error?.cancelled||stage==='cancel'||CANCEL_RE.test(msg))return{class:'cancel',stage,fallback:false,reason:'Eksport anulowany. Nie uruchamiaj fallbacku.'};if(MEMORY_RE.test(msg))return{class:'memory',stage,fallback:false,reason:'Wykryto błąd pamięci/alokacji. Fallback zabroniony.'};if(stage==='codec_init'&&CODEC_RE.test(msg))return{class:'codec_init',stage,fallback:true,reason:'Potwierdzony problem konfiguracji lub obsługi kodeka przy inicjalizacji.'};if(stage==='video_add'&&CODEC_RE.test(msg))return{class:'codec_frame',stage,fallback:true,reason:'Błąd kodera klatek video jednoznacznie wskazuje kodek/encoder/config.'};if(stage==='finalize'&&MUXER_RE.test(msg)&&! /i\/o|disk|no space|enospc|permission|eacces|storage|filesystem|network/i.test(msg))return{class:'muxer',stage,fallback:true,reason:'Błąd specyficzny dla kontenera/muxera podczas finalize.'};if(stage==='compose')return{class:'composition',stage,fallback:false,reason:'Błąd kompozycji. WebM nie naprawi błędu obrazu.'};if(stage==='input')return{class:'input',stage,fallback:false,reason:'Błąd dekodowania wejścia.'};if(stage==='audio_add')return{class:'audio_encoder',stage,fallback:false,reason:'Błąd ścieżki audio. Brak automatycznego fallbacku.'};return{class:'unknown',stage,fallback:false,reason:'Przyczyna niepotwierdzona. Brak automatycznego fallbacku.'};}
function shouldFallback(classification,{webmSupported=false,target='mp4'}={}){return target==='mp4'&&Boolean(webmSupported)&&['codec_init','codec_frame','muxer'].includes(classification?.class)&&classification.fallback===true;}
function createCleanup(ctx){let done=false;return async function cleanup(){if(done)return{alreadyCleaned:true,log:[]};done=true;const log=[];const safe=async(label,fn)=>{if(typeof fn!=='function')return;try{await fn();log.push(label+': OK');}catch(e){log.push(label+': ERROR '+String(e?.message||e));}};if(ctx.output&&!ctx.finalized)await safe('output.cancel',()=>ctx.output.cancel?.());if(ctx.videoSource)await safe('videoSource.close',()=>ctx.videoSource.close?.());if(ctx.audioSource)await safe('audioSource.close',()=>ctx.audioSource.close?.());await safe('clearSourceCaches',ctx.clearSourceCaches);if(typeof ctx.setRendering==='function'){try{ctx.setRendering(false);log.push('rendering=false: OK');}catch(e){log.push('rendering=false: ERROR '+e.message);}}return{alreadyCleaned:false,log};};}
function validateFinalizedFile(meta){
 const errors=[],notChecked=[],warnings=[];
 const checkEvidence=(key,label)=>{if(meta[key]===true)return;if(meta[key]===false)errors.push(label+' — wynik negatywny.');else notChecked.push(label+' — NOT CHECKED.');};
 if(!(Number.isSafeInteger(meta.bufferBytes)&&meta.bufferBytes>0))errors.push('BufferTarget.buffer size musi być dodatnią, bezpieczną liczbą całkowitą bajtów.');
 if(!['mp4','webm'].includes(meta.container))errors.push('Nieznany kontener.');
 const expectedMime=meta.container==='mp4'?'video/mp4':'video/webm',expectedExt=meta.container==='mp4'?'.mp4':'.webm';
 if(meta.mime!==expectedMime)errors.push('MIME type nie odpowiada kontenerowi.');if(meta.extension!==expectedExt)errors.push('Rozszerzenie nie odpowiada kontenerowi.');
 if(!(Number.isFinite(meta.duration)&&meta.duration>0))errors.push('Czas trwania musi być dodatni.');if(!(Number.isInteger(meta.frameCount)&&meta.frameCount>0))errors.push('Liczba klatek musi być dodatnią liczbą całkowitą.');
 if(meta.hasVideo!==true)errors.push('Brak potwierdzonej ścieżki video.');if(meta.hasAudio!==true)errors.push('Brak potwierdzonej ścieżki audio.');
 checkEvidence('containerParsed','Parser kontenera');checkEvidence('videoSamplesDecoded','Dekodowanie próbek video');checkEvidence('audioSamplesDecoded','Dekodowanie próbek audio');checkEvidence('lastFramePresent','Obecność ostatniej klatki');checkEvidence('ptsMonotonic','Monotoniczność PTS');checkEvidence('durationMatch','Zgodność czasu trwania');
 if(!Number.isFinite(meta.avDriftMs))notChecked.push('A/V drift — NOT CHECKED (brak zmierzonej wartości).');
 if(!Number.isFinite(meta.avDriftToleranceMs)||meta.avDriftToleranceMs<0)notChecked.push('Tolerancja A/V drift — NOT CHECKED (brak tolerancji opartej o encoder delay/priming).');
 if(meta.evidenceSource!=='verified_external_parser')notChecked.push('Źródło dowodów dekodowania/kontenera nie jest oznaczone jako zweryfikowany parser/decoder.');
 if(Number.isFinite(meta.avDriftMs)&&Number.isFinite(meta.avDriftToleranceMs)&&Math.abs(meta.avDriftMs)>meta.avDriftToleranceMs)errors.push('A/V drift przekracza tolerancję wynikającą z danych encoder delay/priming.');
 if(!Number.isFinite(meta.audioPeakDbfs))notChecked.push('Audio peak — NOT CHECKED (brak pomiaru dBFS).');else if(meta.audioPeakDbfs>0)errors.push('Audio peak przekracza 0 dBFS; wykryto clipping.');else if(meta.audioPeakDbfs>-.1)warnings.push('Audio peak jest bardzo blisko 0 dBFS; sprawdź ryzyko clippingu.');
 if(Number.isFinite(meta.audioHeadroomReductionDb)&&meta.audioHeadroomReductionDb>0)warnings.push('Przed kodowaniem zastosowano redukcję poziomu audio o '+meta.audioHeadroomReductionDb.toFixed(2)+' dB, aby zachować zapas przed clippingiem AAC.');
 if(Number.isFinite(meta.audioPrimingMs)&&meta.audioPrimingMs>0)warnings.push('Wykryto '+meta.audioPrimingMs.toFixed(2)+' ms ujemnego AAC encoder priming; próbki poza zakresem prezentacji nie są liczone jako opóźnienie A/V.');
 if(Number.isFinite(meta.audioPaddingMs)&&meta.audioPaddingMs>0)warnings.push('Wykryto '+meta.audioPaddingMs.toFixed(2)+' ms końcowego paddingu enkodera poza zakresem prezentacji.');
 if(!Array.isArray(meta.audioSilenceSegments))notChecked.push('Długie odcinki ciszy — NOT CHECKED (brak analizy próbek audio).');else for(let i=0;i<meta.audioSilenceSegments.length;i++){const seg=meta.audioSilenceSegments[i];if(!seg||!Number.isFinite(seg.start)||!Number.isFinite(seg.end)||seg.start<0||seg.end<=seg.start||!Number.isFinite(meta.duration)||seg.end>meta.duration+1e-6)errors.push('Nieprawidłowy segment ciszy audio #'+(i+1)+' lub poza zakresem pliku.');}if(Array.isArray(meta.audioSilenceSegments)&&meta.audioSilenceSegments.length)warnings.push('Wykryto '+meta.audioSilenceSegments.length+' segmentów ciszy audio; sprawdź, czy są zamierzone.');
 if(!Array.isArray(meta.cropWarnings))notChecked.push('Finalny crop QA — NOT CHECKED (brak raportu z renderera).');else if(meta.cropWarnings.length)warnings.push('Renderer zgłosił '+meta.cropWarnings.length+' ostrzeżeń crop.');
 const ok=errors.length===0&&notChecked.length===0;return{ok,status:ok?'PASS':errors.length?'FAIL':'NOT_CHECKED',errors,notChecked,warnings};
}
function makeDownloadInfo(meta){const qa=validateFinalizedFile(meta);return{container:meta.container,mime:meta.mime,extension:meta.extension,size_bytes:meta.bufferBytes,duration_seconds:meta.duration,frame_count:meta.frameCount,video_track:meta.hasVideo,audio_track:meta.hasAudio,post_finalize_qa:qa.ok,post_finalize_qa_status:qa.status,post_finalize_qa_not_checked:qa.notChecked};}

return {classifyError,shouldFallback,createCleanup,validateFinalizedFile,makeDownloadInfo};
})();
const ES_DIAG = (()=>{

'use strict';

const STAGES=['predecode','composition','video_encode','audio','finalize','buffer'];
function finiteNonNegative(v){return Number.isFinite(v)&&v>=0;}
function percentile(values,p){if(!values.length)return null;const a=[...values].sort((x,y)=>x-y),i=(a.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);return a[lo]+(a[hi]-a[lo])*(i-lo);}
function summarize(values){if(!values.length)return{count:0,total_ms:0,avg_ms:null,min_ms:null,max_ms:null,p95_ms:null};let total=0,min=Infinity,max=-Infinity;for(const v of values){total+=v;if(v<min)min=v;if(v>max)max=v;}return{count:values.length,total_ms:total,avg_ms:total/values.length,min_ms:min,max_ms:max,p95_ms:percentile(values,.95)};}
function boundedCapacity(value,fallback){const n=Number(value);return Number.isInteger(n)&&n>=16?Math.min(4096,n):fallback;}
function createStats(capacity=512,seed=0x9e3779b9){capacity=boundedCapacity(capacity,512);return{count:0,total:0,min:Infinity,max:-Infinity,sample:[],capacity,rng:seed>>>0};}
function statsAdd(stats,value){stats.count++;stats.total+=value;if(value<stats.min)stats.min=value;if(value>stats.max)stats.max=value;if(stats.sample.length<stats.capacity){stats.sample.push(value);return;}stats.rng=(Math.imul(stats.rng,1664525)+1013904223)>>>0;const j=Math.floor((stats.rng/4294967296)*stats.count);if(j<stats.capacity)stats.sample[j]=value;}
function statsSummary(stats){if(!stats.count)return{count:0,total_ms:0,avg_ms:null,min_ms:null,max_ms:null,p95_ms:null,sample_count:0,sample_capacity:stats.capacity};return{count:stats.count,total_ms:stats.total,avg_ms:stats.total/stats.count,min_ms:stats.min,max_ms:stats.max,p95_ms:percentile(stats.sample,.95),sample_count:stats.sample.length,sample_capacity:stats.capacity,p95_method:'deterministic_reservoir_sample'};}
function createDiagnostics(options={}){const now=options.now||(()=>typeof performance!=='undefined'&&performance.now?performance.now():Date.now());const started=now(),stages={},frameCapacity=boundedCapacity(options.frameSampleCapacity,1024),stageCapacity=boundedCapacity(options.stageSampleCapacity,512),errorCapacity=boundedCapacity(options.errorCapacity,200),frameStats=createStats(frameCapacity,0x12345678),errors=[],counters={cacheEntries:0,blobBytes:0,encodedFrames:0,outputBytes:0};let errorsTotal=0,errorsDropped=0,serial=0;function stageStart(name){if(!STAGES.includes(name))throw Error('Nieznany etap: '+name);return{id:++serial,name,start:now(),ended:false};}function stageEnd(token,meta={}){if(!token||token.ended||!STAGES.includes(token.name))throw Error('Nieprawidłowy lub już zakończony token etapu.');const duration=now()-token.start;if(!finiteNonNegative(duration))throw Error('Nieprawidłowy czas etapu.');token.ended=true;stages[token.name]??=createStats(stageCapacity,0x9e3779b9+STAGES.indexOf(token.name));statsAdd(stages[token.name],duration);return{stage:token.name,duration_ms:duration,...meta};}async function measure(name,fn){const t=stageStart(name);try{const result=await fn();return{ok:true,result,measurement:stageEnd(t)};}catch(error){stageEnd(t,{failed:true});recordError(name,error);throw error;}}function recordStage(name,ms){if(!STAGES.includes(name)||!finiteNonNegative(ms))throw Error('Nieprawidłowy etap lub czas.');stages[name]??=createStats(stageCapacity,0x9e3779b9+STAGES.indexOf(name));statsAdd(stages[name],ms);}function recordFrame(ms){if(!finiteNonNegative(ms))throw Error('Nieprawidłowy czas klatki.');statsAdd(frameStats,ms);}function setCounters(values={}){for(const k of ['cacheEntries','blobBytes','encodedFrames','outputBytes'])if(k in values){if(!Number.isInteger(values[k])||values[k]<0)throw Error('Licznik '+k+' musi być nieujemną liczbą całkowitą.');counters[k]=values[k];}}function recordError(stage,error){errorsTotal++;if(errors.length<errorCapacity)errors.push({stage:String(stage).slice(0,64),message:String(error?.message||error).slice(0,500)});else errorsDropped++;return{total:errorsTotal,stored:errors.length,dropped:errorsDropped};}function snapshot(extra={}){const ended=now(),stageSummary={};for(const name of STAGES)stageSummary[name]=statsSummary(stages[name]||createStats(options.stageSampleCapacity||512));const elapsed=Math.max(0,ended-started),frameTotal=frameStats.count||counters.encodedFrames,frameTime=statsSummary(frameStats);return{schema:'edit-studio-diagnostics',version:2,created_at:new Date().toISOString(),elapsed_ms:elapsed,error_count:errorsTotal,errors_dropped:errorsDropped,error_capacity:errorCapacity,throughput:{encoded_frames:frameTotal,render_fps:elapsed>0?frameTotal/(elapsed/1000):null,frame_time:frameTime},stages:stageSummary,cache:{entries:counters.cacheEntries,blob_bytes:counters.blobBytes},output:{bytes:counters.outputBytes},errors:[...errors],environment:readEnvironment(),sampling:{method:'deterministic_reservoir',frame_capacity:frameStats.capacity,stage_capacity:stageCapacity,error_capacity:errorCapacity},notes:['Czasy klatek i etapów używają ograniczonego, deterministycznego reservoir sampling; count/avg/min/max pozostają dokładne, p95 jest estymacją z próbki.','performance.memory, jeśli dostępne, jest tylko heap estimate, nie RAM urządzenia.','Raport nie mierzy samodzielnie CPU/GPU ani pełnej pamięci systemowej.'],...extra};}return{stageStart,stageEnd,measure,recordStage,recordFrame,setCounters,recordError,snapshot};}
function readEnvironment(){let heap=null;try{const p=globalThis.performance;if(p?.memory?.usedJSHeapSize)heap={used_bytes:p.memory.usedJSHeapSize,kind:'heap_estimate'};}catch{}let ua='unavailable';try{ua=navigator.userAgent||'unavailable';}catch{}return{user_agent:ua,viewport_width:typeof innerWidth==='number'?innerWidth:null,viewport_height:typeof innerHeight==='number'?innerHeight:null,device_pixel_ratio:typeof devicePixelRatio==='number'?devicePixelRatio:null,js_heap:heap};}
function readInputs(){const n=id=>Number($(id).value);const v={predecode:n('predecode'),audio:n('audio'),composeAvg:n('composeAvg'),composeMax:n('composeMax'),encodeAvg:n('encodeAvg'),encodeMax:n('encodeMax'),finalize:n('finalize'),buffer:n('buffer'),renderSeconds:n('renderSeconds'),frames:n('frames'),cacheEntries:n('cacheEntries'),blobMB:n('blobMB'),outputMB:n('outputMB'),heapMB:$('heapMB').value.trim()===''?null:n('heapMB')};for(const [k,x] of Object.entries(v))if(x!==null&&!finiteNonNegative(x))throw Error('Nieprawidłowa lub ujemna wartość: '+k);if(!Number.isInteger(v.frames)||!Number.isInteger(v.cacheEntries))throw Error('Liczba klatek i cache entries muszą być całkowite.');if(v.composeMax<v.composeAvg||v.encodeMax<v.encodeAvg)throw Error('Maksymalny czas nie może być mniejszy od średniego.');return v;}
function buildReportData(v){const session=createDiagnostics();session.recordStage('predecode',v.predecode);session.recordStage('audio',v.audio);session.recordStage('composition',v.composeAvg);session.recordStage('video_encode',v.encodeAvg);session.recordStage('finalize',v.finalize);session.recordStage('buffer',v.buffer);for(let i=0;i<v.frames;i++)session.recordFrame(v.encodeAvg);session.setCounters({cacheEntries:v.cacheEntries,blobBytes:Math.round(v.blobMB*1024*1024),encodedFrames:v.frames,outputBytes:Math.round(v.outputMB*1024*1024)});const report=session.snapshot({profile:$('profile').value,format:$('format').value,measurement_source:'manual_entry',stage_max_ms:{composition:v.composeMax,video_encode:v.encodeMax},render_wall_time_ms:v.renderSeconds*1000,provided_js_heap_estimate_mb:v.heapMB});report.throughput.render_fps=v.renderSeconds>0?v.frames/v.renderSeconds:null;report.throughput.target_fps=Number(($('profile').value.match(/(30|60)/)||[])[1]||30);report.throughput.fps_ratio=report.throughput.target_fps&&report.throughput.render_fps!==null?report.throughput.render_fps/report.throughput.target_fps:null;return report;}
let lastReport=null;

return {createDiagnostics,readEnvironment,readInputs,buildReportData};
})();
