
'use strict';
const $ = id => document.getElementById(id);
const canvas = $('stageCanvas');
const ctx = canvas.getContext('2d',{alpha:false});
function configureCanvasQuality(){
  if(!ctx)return;
  ctx.imageSmoothingEnabled=true;
  try{ctx.imageSmoothingQuality='high'}catch(_){}
}
configureCanvasQuality();
ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
const musicAudio = $('musicAudio');
const MEDIABUNNY_URL = 'https://esm.sh/mediabunny@1.66.7';
let MB = null, mediaInput = null, videoTrack = null, videoSink = null;
let videoFile=null,audioFile=null,referenceVideoFile=null,videoUrl=null,audioUrl=null,videoDuration=0,audioDuration=0,videoFirstTimestamp=0,videoReady=false,audioReady=false;
let geminiMasterPromptText='',geminiDirectorAlgorithmText='',geminiLibraryJsonText='',geminiLibraryData=null,geminiDocsReady=false,geminiDocsError='';
const ES_GEMINI_PROMPT_VERSION='EDIT-DIRECTOR-v3.2-COMPACT-MOSAIC';
let generatedPromptText='',generatedPromptSignature='',pdfMakePromise=null,pdfMakeReady=false;
const geminiDocsPromise=Promise.all([
 fetch('./prompts/GEMINI_MASTER_PROMPT_PL.txt',{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('Master Prompt HTTP '+r.status);return r.text()}),
 fetch('./prompts/EDIT_DIRECTOR_ALGORITHM_PL.txt',{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('Algorytm reżysera HTTP '+r.status);return r.text()}),
 fetch('./data/edit-library.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('Biblioteka HTTP '+r.status);return r.text()})
]).then(([master,algorithm,library])=>{
 geminiMasterPromptText=master;
 geminiDirectorAlgorithmText=algorithm;
 const parsed=JSON.parse(library);
 if(parsed?.schema!=='edit-studio-library'||!Array.isArray(parsed.items))throw new Error('Nieprawidłowa biblioteka JSON.');
 if(parsed.items.length!==57)throw new Error('Oczekiwano 57 pozycji biblioteki, otrzymano '+parsed.items.length+'.');
 const ids=parsed.items.map(item=>item.id);
 if(new Set(ids).size!==ids.length)throw new Error('Biblioteka zawiera powtórzone identyfikatory.');
 geminiLibraryData=parsed;
 geminiLibraryJsonText=JSON.stringify(parsed,null,2);
}).catch(error=>{geminiDocsError=error.message||String(error)}).finally(()=>{
 geminiDocsReady=!geminiDocsError;
 updateReadyState();
 updateGeminiPackageState();
});
let sourceVideoWidth=0,sourceVideoHeight=0,sourceVideoFps=0,sourceVideoBitrate=0,sourceVideoStatsEstimated=false;
const tileSourceAssets = new Map();
let tileSourceGeneration=0;
window.EDIT_STUDIO_TILE_SOURCES = tileSourceAssets;
const TILE_MOSAIC_DEVICE_LIMIT = Number(navigator.deviceMemory)>0 && Number(navigator.deviceMemory)<=3 ? 2 : 4;
window.EDIT_STUDIO_TILE_LIMIT = TILE_MOSAIC_DEVICE_LIMIT;
let plan=null,previewTime=0,previewPlaying=false,previewRaf=0,previewStartClock=0,previewStartTime=0,previewDrawBusy=false,previewToken=0;
let activeSavedProjectId=null;
let audioDiagnostics=null,decodedAudioCache=null,outputBlobUrl=null,rendering=false,renderCancelled=false;
const frameCache = new Map();
const sourceFrameBlobs = new Map();
let sourceFrameBlobBytes = 0;
const CACHE_LIMIT = 8;
const SOURCE_CACHE_BUDGET = 120 * 1024 * 1024;
const IMPLEMENTED_TRANSITIONS = {
 crossfade:{name:'Crossfade',desc:'Płynne przenikanie dwóch ujęć z kontrolowaną przezroczystością.'},
 flash:{name:'Flash Cut',desc:'Crossfade z krótkim błyskiem dokładnie w środku przejścia.'},
 whip_left:{name:'Whip Pan Left',desc:'Wyjście i wejście z szybką translacją poziomą i lekkim zoomem.'},
 whip_right:{name:'Whip Pan Right',desc:'Wyjście i wejście z szybką translacją poziomą i lekkim zoomem.'},
 whip_up:{name:'Whip Pan Up',desc:'Wyjście i wejście z pionowym ruchem kamery.'},
 whip_down:{name:'Whip Pan Down',desc:'Wyjście i wejście z pionowym ruchem kamery.'},
 zoom:{name:'Zoom Transition',desc:'Dynamiczne oddalenie poprzedniego ujęcia i przybliżenie następnego.'},
 spin:{name:'Spin Transition',desc:'Krótki obrót obrazu połączony z przenikaniem.'},
 glitch:{name:'RGB Glitch Transition',desc:'Przenikanie z kolorowym rozdzieleniem kanałów RGB i poziomym zakłóceniem.'}
};
const IMPLEMENTED_EFFECTS = {
 zoom:{name:'Animated Zoom',desc:'Animowane przybliżanie lub oddalanie kadru.',params:'from, to, easing'},
 shake:{name:'Impact Shake',desc:'Deterministyczne drganie kamery z obwiednią intensywności.',params:'intensity, frequency'},
 blur:{name:'Gaussian Blur',desc:'Krótkie rozmycie obrazu przez filtr canvas.',params:'amount'},
 flash:{name:'Flash Overlay',desc:'Biały lub kolorowy błysk z animowaną przezroczystością.',params:'color, opacity'},
 glitch:{name:'RGB Split',desc:'Kolorowe kopie obrazu przesunięte względem kanału bazowego.',params:'amount'},
 monochrome:{name:'Monochrome',desc:'Animowane przejście obrazu do czerni i bieli.',params:'amount'},
 saturation:{name:'Saturation',desc:'Regulacja nasycenia barw; pulse:true łagodnie wraca do neutralnego koloru na obu końcach zakresu.',params:'amount, pulse (true/false)'},
 vignette:{name:'Vignette',desc:'Przyciemnienie krawędzi kadru.',params:'amount'},
 contrast:{name:'Contrast',desc:'Animowana regulacja kontrastu.',params:'amount'},
 brightness:{name:'Brightness',desc:'Regulacja jasności; pulse:true tworzy krótki akcent z miękkim wejściem i powrotem do neutralnej ekspozycji.',params:'amount, pulse (true/false)'},
 rotate:{name:'Rotation',desc:'Obrót kadru z interpolacją.',params:'from, to, easing'},
 speed_ramp:{name:'Speed Ramp',desc:'Nieliniowe mapowanie czasu klipu na czas źródłowy.',params:'points: [{at, speed}]'},
  tile_mosaic:{name:'Dynamic Tile Mosaic Composite',desc:'Siatka 2–4 kafelków. Minimalnie używaj version:1, replace_base:true i tiles; każdy tile wymaga tylko id, source_id, source_start, source_end, rect. Keyframes i easing są opcjonalne i domyślnie pomijane.',params:'params:{version:1,replace_base:true,tiles:[{id,source_id,source_start,source_end,rect}]}; nie dodawaj keyframes/easing bez realnej potrzeby'},
};
function formatTime(s){s=Number(s);if(!Number.isFinite(s)||s<0)s=0;const m=Math.floor(s/60),sec=(s%60).toFixed(2).padStart(5,'0');return String(m).padStart(2,'0')+':'+sec}
function fmtSize(n){if(!n)return '—';const u=['B','KB','MB','GB'];let i=0,v=n;while(v>=1024&&i<u.length-1){v/=1024;i++}return v.toFixed(i?1:0)+' '+u[i]}
function fileSignature(file){
 if(!file)return null;
 return {name:file.name,size:file.size,lastModified:file.lastModified,type:file.type};
}
function getPromptInputSignature(){
 const extra=[...tileSourceAssets.entries()].filter(([id,source])=>id!=='source_main'&&source?.file).map(([id,source])=>({
  id,file:fileSignature(source.file),duration:Number(source.duration)||0,width:Number(source.width)||0,height:Number(source.height)||0
 }));
 return JSON.stringify({
  promptVersion:ES_GEMINI_PROMPT_VERSION,video:fileSignature(videoFile),audio:fileSignature(audioFile),reference:fileSignature(referenceVideoFile),
  videoDuration,audioDuration,sourceVideoWidth,sourceVideoHeight,sourceVideoFps,sourceVideoStatsEstimated,
  sampleRate:decodedAudioCache?.sampleRate||null,audioDiagnostics,
  resolution:$('resolution')?.value,fps:$('fps')?.value,fit:$('fit')?.value,
  cameraTracking:$('cameraTracking')?.checked,snapBeats:$('snapBeats')?.checked,extra
 });
}
function resetPreparedPrompt(){
 generatedPromptText='';
 generatedPromptSignature='';
 const field=$('promptBox');
 if(field)field.value='';
 updateGeminiPackageState();
}

function setStatus(id,msg,kind=''){const el=$(id);el.textContent=msg;el.className=kind?'message '+kind:'status'}
function setEngineState(text,state=''){ $('engineStatus').textContent=text; $('engineLed').className='led'+(state?' '+state:''); $('decoderMeta').textContent=text; }
function switchTab(name){document.querySelectorAll('.nav button').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.id==='tab-'+name))}
document.querySelectorAll('.nav button').forEach(b=>b.addEventListener('click',()=>switchTab(b.dataset.tab)));
function sleep(ms=0){return new Promise(r=>setTimeout(r,ms))}
function safeName(s){return String(s||'edit-studio').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'edit-studio'}
async function ensureMediabunny(){if(MB)return MB;setEngineState('ŁADOWANIE SILNIKA','loading');try{MB=await import(MEDIABUNNY_URL);if(!MB.Input||!MB.CanvasSink||!MB.Output)throw new Error('Moduł nie udostępnia wymaganych funkcji.');setEngineState('MEDIABUNNY GOTOWY','ok');return MB}catch(e){setEngineState('BRAK SILNIKA','');throw new Error('Nie udało się załadować bezpłatnego silnika Mediabunny. Włącz internet i otwórz stronę w aktualnym Chrome. Pliki nie są wysyłane na serwer. Szczegóły: '+(e.message||e))}}
async function loadVideoEngine(file){
 const lib=await ensureMediabunny();setEngineState('DEKODOWANIE FILMU','loading');
 mediaInput=new lib.Input({formats:lib.ALL_FORMATS,source:new lib.BlobSource(file)});
 videoTrack=await mediaInput.getPrimaryVideoTrack();if(!videoTrack)throw new Error('W pliku nie znaleziono ścieżki wideo.');
 const canDecode=await videoTrack.canDecode();if(!canDecode)throw new Error('Przeglądarka nie ma dekodera zgodnego z tym filmem. Spróbuj MP4 H.264.');
 const endTimestamp=await videoTrack.computeDuration();const firstTimestamp=await videoTrack.getFirstTimestamp();videoFirstTimestamp=Number.isFinite(Number(firstTimestamp))?Number(firstTimestamp):0;
 const relativeDuration=Number(endTimestamp)-videoFirstTimestamp;if(Number.isFinite(relativeDuration)&&relativeDuration>0)videoDuration=relativeDuration;
 sourceVideoWidth=Number(await videoTrack.getDisplayWidth())||0;sourceVideoHeight=Number(await videoTrack.getDisplayHeight())||0;sourceVideoFps=0;sourceVideoBitrate=0;sourceVideoStatsEstimated=false;
 // Estimate bitrate from a short packet sample; estimate FPS from actual frame timestamps.
 const statsJobs=[];
 if(typeof videoTrack.computePacketStats==='function')statsJobs.push(videoTrack.computePacketStats(180).then(v=>({kind:'packets',value:v})).catch(()=>null));
 if(typeof videoTrack.computeFrameRateMetrics==='function')statsJobs.push(videoTrack.computeFrameRateMetrics({targetPacketCount:180}).then(v=>({kind:'fps',value:v})).catch(()=>null));
 const statsResults=await Promise.all(statsJobs);
 for(const item of statsResults){
   if(!item?.value)continue;
   if(item.kind==='packets'&&Number.isFinite(item.value.averageBitrate)&&item.value.averageBitrate>0)sourceVideoBitrate=item.value.averageBitrate;
   if(item.kind==='fps'&&Number.isFinite(item.value.bestGuessFrameRate)&&item.value.bestGuessFrameRate>1)sourceVideoFps=item.value.bestGuessFrameRate;
   if(item.kind==='packets'&&!sourceVideoFps&&Number.isFinite(item.value.averagePacketRate)&&item.value.averagePacketRate>1)sourceVideoFps=item.value.averagePacketRate;
 }
 sourceVideoStatsEstimated=sourceVideoFps>0||sourceVideoBitrate>0;
 videoSink=new lib.CanvasSink(videoTrack,{width:Math.min(1280,Math.max(1,sourceVideoWidth||1280)),poolSize:2});
 tileSourceAssets.set('source_main',{id:'source_main',file:videoFile,input:mediaInput,track:videoTrack,sink:videoSink,duration:videoDuration,firstTimestamp:videoFirstTimestamp,width:sourceVideoWidth,height:sourceVideoHeight});
 renderTileSourceList();
 frameCache.clear();sourceFrameBlobs.clear();sourceFrameBlobBytes=0;setEngineState('DEKODER GOTOWY','ok');videoReady=true;
 $('previewState').textContent='Dekoder klatek gotowy';$('videoMeta').textContent=formatTime(videoDuration);$('decoderMeta').textContent='CanvasSink / uporządkowane dekodowanie';
 updateSourceQualitySummary();drawPlaceholder('FILM ZAŁADOWANY · CZEKA NA PLAN');updateReadyState();
 if(window.EDIT_STUDIO_V5_MEDIA_READY)await window.EDIT_STUDIO_V5_MEDIA_READY();
}
function clearAdditionalTileSources(){
  for(const [id,source] of [...tileSourceAssets.entries()]){
    if(id==='source_main')continue;
    try{source.input?.dispose?.()}catch(_){}
    const prefix=id+'::';
    for(const [key,value] of [...frameCache.entries()])if(key.startsWith(prefix)){try{value?.close?.()}catch(_){}frameCache.delete(key)}
    for(const key of [...sourceFramePromises.keys()])if(key.startsWith(prefix))sourceFramePromises.delete(key);
    sourceDecodeQueues.delete(id+'::'+String(source.cacheKey||''));
    tileSourceAssets.delete(id);
  }
  renderTileSourceList();
}
function renderTileSourceList(){
  const host=$('tileSourcesList');if(!host)return;
  host.replaceChildren();
  const sources=[...tileSourceAssets.values()];
  if(!sources.length){host.textContent='Najpierw wczytaj główny film.';return;}
  for(const source of sources){
    const row=document.createElement('div');row.className='tile-source-row';
    const name=document.createElement('strong');name.textContent=source.id==='source_main'?'Główny film · source_main':'Dodatkowy film · '+source.id;
    const meta=document.createElement('span');
    meta.textContent=(source.file?.name||'film')+' · '+formatTime(source.duration||0)+' · '+(source.width||'?')+'×'+(source.height||'?');
    row.append(name,meta);host.append(row);
  }
  updateGeminiPackageState();
}
async function importAdditionalTileSources(files){
  if(!videoReady||!tileSourceAssets.has('source_main'))throw new Error('Najpierw wczytaj główny film źródłowy.');
  const inputFiles=Array.from(files||[]);if(!inputFiles.length)return;
  const maxExtra=(Number(window.EDIT_STUDIO_TILE_LIMIT)||4)-1;
  clearAdditionalTileSources();
  const accepted=inputFiles.slice(0,maxExtra),lib=await ensureMediabunny(),failures=[];
  for(let i=0;i<accepted.length;i++){
    const file=accepted[i],id='tile_src_'+String(i+1).padStart(2,'0');let input=null;
    try{
      input=new lib.Input({formats:lib.ALL_FORMATS,source:new lib.BlobSource(file)});
      const track=await input.getPrimaryVideoTrack();
      if(!track)throw new Error('Nie znaleziono ścieżki wideo.');
      if(!(await track.canDecode()))throw new Error('Przeglądarka nie ma zgodnego dekodera.');
      const [endValue,firstValue,widthValue,heightValue]=await Promise.all([track.computeDuration(),track.getFirstTimestamp(),track.getDisplayWidth(),track.getDisplayHeight()]);
      const firstTimestamp=Number.isFinite(Number(firstValue))?Number(firstValue):0,duration=Number(endValue)-firstTimestamp;
      if(!(Number.isFinite(duration)&&duration>0))throw new Error('Nieprawidłowa długość filmu.');
      const width=Number(widthValue)||0,height=Number(heightValue)||0,sink=new lib.CanvasSink(track,{width:Math.min(1280,Math.max(1,width||1280)),poolSize:1});
      tileSourceAssets.set(id,{id,cacheKey:++tileSourceGeneration,file,input,track,sink,duration,firstTimestamp,width,height});
    }catch(error){try{input?.dispose?.()}catch(_){}failures.push(file.name+': '+(error.message||error));}
  }
  renderTileSourceList();
  const skipped=Math.max(0,inputFiles.length-accepted.length),messages=[];
  if(skipped)messages.push('Pominięto '+skipped+' pliki. Limit: 3 dodatkowe filmy.');
  if(failures.length)messages.push(failures.join(' '));
  if(TILE_MOSAIC_DEVICE_LIMIT<4)messages.push('Limit sprzętowy tego urządzenia: maksymalnie '+TILE_MOSAIC_DEVICE_LIMIT+' kafelki w mozaice.');
  if(!messages.length)messages.push('Dodano '+accepted.length+' dodatkowych źródeł. Dostępne identyfikatory są widoczne na liście.');
  $('tileSourcesStatus').textContent=messages.join(' ');
  $('tileSourcesStatus').className='message '+(failures.length||skipped?'warn':'good');
  if(window.EDIT_STUDIO_V5_TILE_SOURCES_READY)await window.EDIT_STUDIO_V5_TILE_SOURCES_READY();
}
function updateReadyState(){const ok=!!(videoFile&&audioFile&&videoReady&&audioReady);$('makePromptBtn').disabled=!(ok&&geminiDocsReady);$('audioAnalyseBtn').disabled=!(audioFile&&audioReady);$('previewState').textContent=ok?'Materiały gotowe':videoFile?'Dodaj muzykę':audioFile?'Dodaj film':'Oczekiwanie na materiały'}
function updateReadyPlan(){const ok=!!(videoFile&&audioFile&&videoSink&&plan&&plan.clips?.length);$('exportBtn').disabled=!ok;$('planMeta').textContent=plan?plan.clips.length+' ujęć':'Brak';$('clipCount').textContent=plan?plan.clips.length+' klipów':'0 klipów';$('timeTotal').textContent=formatTime(getDuration());$('scrubber').max=Math.max(.01,getDuration());$('scrubber').value=Math.min(previewTime,getDuration()||0)}
function drawPlaceholder(text){ctx.fillStyle='#05070b';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.strokeStyle='#293347';ctx.lineWidth=3;ctx.strokeRect(canvas.width*.12,canvas.height*.12,canvas.width*.76,canvas.height*.76);ctx.textAlign='center';ctx.fillStyle='#9ca9be';ctx.font='bold 25px system-ui';ctx.fillText('EDIT STUDIO',canvas.width/2,canvas.height/2-18);ctx.font='16px system-ui';ctx.fillText(text,canvas.width/2,canvas.height/2+20);}
$('chooseVideoBtn').addEventListener('click',()=>$('videoInput').click());
$('chooseTileSourcesBtn').addEventListener('click',()=>{if(!videoReady){$('tileSourcesStatus').textContent='Najpierw wczytaj główny film.';$('tileSourcesStatus').className='message warn';return}$('tileSourcesInput').click()});
$('tileSourcesInput').addEventListener('change',async e=>{try{await importAdditionalTileSources(e.target.files)}catch(error){$('tileSourcesStatus').textContent='Nie udało się dodać filmów: '+(error.message||error);$('tileSourcesStatus').className='message bad'}finally{resetPreparedPrompt();e.target.value=''}});

$('chooseAudioBtn').addEventListener('click',()=>$('audioInput').click());
$('chooseReferenceVideoBtn').addEventListener('click',()=>$('referenceVideoInput').click());
$('referenceVideoInput').addEventListener('change',e=>{
 const f=e.target.files?.[0];if(!f)return;
 referenceVideoFile=f;
 resetPreparedPrompt();
 $('referenceVideoName').textContent=f.name+' · '+fmtSize(f.size);
 $('referenceVideoBox').classList.add('ready');
 updateGeminiPackageState();
 e.target.value='';
});
$('videoInput').addEventListener('change',async e=>{const f=e.target.files?.[0];if(!f)return;stopPreview();clearAdditionalTileSources();try{mediaInput?.dispose?.()}catch(_){}mediaInput=null;tileSourceAssets.clear();videoFile=f;resetPreparedPrompt();videoReady=false;plan=null;videoDuration=0;updateGeminiPackageState();videoSink=null;videoTrack=null;sourceVideoWidth=0;sourceVideoHeight=0;sourceVideoFps=0;sourceVideoBitrate=0;sourceVideoStatsEstimated=false;updateSourceQualitySummary();frameCache.clear();sourceFrameBlobs.clear();sourceFrameBlobBytes=0;if(videoUrl)URL.revokeObjectURL(videoUrl);videoUrl=URL.createObjectURL(f);$('videoName').textContent=f.name+' · '+fmtSize(f.size);$('videoBox').classList.add('ready');$('planBox').value='';renderClipList();renderTimeline();updateReadyPlan();$('mediaMessage').textContent='Film wybrany. Przygotowuję dekoder klatek…';const meta=$('metadataVideo');meta.src=videoUrl;meta.load();meta.onloadedmetadata=()=>{if(Number.isFinite(meta.duration)){videoDuration=meta.duration;$('videoMeta').textContent=formatTime(videoDuration);updateReadyState()}};try{await loadVideoEngine(f);$('mediaMessage').textContent='Film załadowany. Plik pozostaje lokalnie w przeglądarce.';$('mediaMessage').className='message good'}catch(err){setEngineState('BŁĄD DEKODERA','');videoReady=false;$('mediaMessage').textContent=err.message;$('mediaMessage').className='message bad';setStatus('planMessage',err.message,'bad')}updateReadyState();updateGeminiPackageState();e.target.value=''});
$('audioInput').addEventListener('change',e=>{const f=e.target.files?.[0];if(!f)return;audioFile=f;resetPreparedPrompt();audioReady=false;audioDiagnostics=null;decodedAudioCache=null;if(audioUrl)URL.revokeObjectURL(audioUrl);audioUrl=URL.createObjectURL(f);musicAudio.src=audioUrl;musicAudio.load();$('audioName').textContent=f.name+' · '+fmtSize(f.size);$('audioBox').classList.add('ready');musicAudio.onloadedmetadata=()=>{audioDuration=musicAudio.duration||0;audioReady=audioDuration>0;$('audioMeta').textContent=formatTime(audioDuration);updateReadyState();updateGeminiPackageState();if(window.EDIT_STUDIO_V5_AUDIO_READY)window.EDIT_STUDIO_V5_AUDIO_READY();if(audioReady&&!audioDiagnostics)void analyseAudio()};musicAudio.onerror=()=>{setStatus('planMessage','Nie udało się odczytać audio. Wybierz MP3, M4A, WAV lub inny format obsługiwany przez przeglądarkę.','bad')};$('mediaMessage').textContent='Muzyka wybrana. Możesz odsłuchać ją w odtwarzaczu.';$('mediaMessage').className='message good';updateReadyState();e.target.value=''});
async function checkDevice(){
 try{
  const lib=await ensureMediabunny(),width=Number(plan?.output?.width||$('resolution').value||720),height=Number(plan?.output?.height||Math.round(width*16/9)),fps=Number(plan?.output?.fps||$('fps').value||30),sampleRate=Number(plan?.output?.audio_sample_rate||48000);
  const v=typeof VideoEncoder!=='undefined',a=typeof AudioEncoder!=='undefined';let mp4='nieznane',webm='nieznane';
  if(v&&a){
   const mp4Codec=esAvcCodecCandidates(width,fps)[0],mp4VideoBitrate=getExportVideoBitrate(width,fps,'mp4');
   try{const [vs,as]=await Promise.all([VideoEncoder.isConfigSupported({codec:mp4Codec,width,height,bitrate:mp4VideoBitrate,framerate:fps}),AudioEncoder.isConfigSupported({codec:'mp4a.40.2',sampleRate,numberOfChannels:2,bitrate:getExportAudioBitrate('mp4')})]);mp4=vs.supported&&as.supported?'H.264 '+mp4Codec+' + AAC dostępne':'H.264/AAC niedostępne'}catch(e){mp4='test MP4 nieudany'}
   try{const [vs,as]=await Promise.all([VideoEncoder.isConfigSupported({codec:'vp8',width,height,bitrate:getExportVideoBitrate(width,fps,'webm'),framerate:fps}),AudioEncoder.isConfigSupported({codec:'opus',sampleRate,numberOfChannels:2,bitrate:getExportAudioBitrate('webm')})]);webm=vs.supported&&as.supported?'VP8 + Opus dostępne':'VP8/Opus niedostępne'}catch(e){webm='test WebM nieudany'}
  }
  const msg='Profil '+width+'×'+height+' @ '+fps+' FPS · '+(getExportVideoBitrate(width,fps,'mp4')/1000000).toFixed(1)+' Mb/s. Silnik: '+(lib?'gotowy':'brak')+'. WebCodecs: '+(v?'VideoEncoder':'brak VideoEncoder')+' / '+(a?'AudioEncoder':'brak AudioEncoder')+'. MP4: '+mp4+'. WebM: '+webm+'.';
  $('mediaMessage').textContent=msg;$('mediaMessage').className='message '+(v&&a?'good':'warn');setStatus('exportStatus',msg,v&&a?'good':'warn');updateSourceQualitySummary();
 }catch(e){$('mediaMessage').textContent=e.message;$('mediaMessage').className='message bad'}
}
$('deviceCheckBtn').addEventListener('click',checkDevice);
async function decodeAudioFile(file){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw new Error('Web Audio nie jest dostępne w tej przeglądarce.');const ac=new AC();try{const data=await file.arrayBuffer();return await ac.decodeAudioData(data)}finally{await ac.close().catch(()=>{})}}
function fftInPlace(re,im){
 const n=re.length;let j=0;
 for(let i=1;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){let tr=re[i];re[i]=re[j];re[j]=tr;tr=im[i];im[i]=im[j];im[j]=tr}}
 for(let len=2;len<=n;len<<=1){const ang=-2*Math.PI/len,wlenR=Math.cos(ang),wlenI=Math.sin(ang),half=len>>1;
  for(let i=0;i<n;i+=len){let wr=1,wi=0;for(let k=0;k<half;k++){const uR=re[i+k],uI=im[i+k],vR=re[i+k+half]*wr-im[i+k+half]*wi,vI=re[i+k+half]*wr+im[i+k+half]*wi;re[i+k]=uR+vR;im[i+k]=uI+vI;re[i+k+half]=uR-vR;im[i+k+half]=uI-vI;const nr=wr*wlenR-wi*wlenI;wi=wr*wlenI+wi*wlenR;wr=nr}}
 }
}
function makeBeatAnalysis(buffer){
 const maxDuration=Math.min(buffer.duration||0,120),sr=buffer.sampleRate,stride=Math.max(1,Math.round(sr/11025)),analysisRate=sr/stride;
 const sourceLength=Math.min(buffer.length,Math.floor(maxDuration*sr)),monoLength=Math.ceil(sourceLength/stride),mono=new Float32Array(monoLength),channels=buffer.numberOfChannels;
 const data=[];for(let c=0;c<channels;c++)data.push(buffer.getChannelData(c));
 for(let i=0,j=0;i<sourceLength;i+=stride,j++){let v=0;for(let c=0;c<channels;c++)v+=data[c][i]||0;mono[j]=v/channels}
 const N=1024,hop=256,half=N>>1,frames=Math.max(1,Math.floor((mono.length-N)/hop)+1),hann=new Float32Array(N);
 for(let i=0;i<N;i++)hann[i]=.5-.5*Math.cos(2*Math.PI*i/(N-1));
 const re=new Float32Array(N),im=new Float32Array(N),prev=new Float32Array(half+1),flux=new Float32Array(frames),rms=new Float32Array(frames);
 for(let f=0;f<frames;f++){
  const off=f*hop;let energy=0;
  for(let i=0;i<N;i++){const v=mono[off+i]||0;re[i]=v*hann[i];im[i]=0;energy+=v*v}
  rms[f]=Math.sqrt(energy/N);fftInPlace(re,im);let sum=0;
  for(let k=2;k<=half;k++){const mag=Math.hypot(re[k],im[k]);const d=Math.max(0,mag-prev[k]);const weight=k<18?1.18:k<120?1.0:.82;sum+=d*weight;prev[k]=mag}
  flux[f]=sum;
 }
 // Local adaptive peak picking, followed by a minimum-spacing pass.
 const peaks=[],globalMax=Math.max(...Array.from(flux).filter(Number.isFinite),.000001),localRadius=Math.max(4,Math.round(0.32*analysisRate/hop));
 for(let i=2;i<frames-2;i++){
  let local=0,n=0;for(let j=Math.max(0,i-localRadius);j<=Math.min(frames-1,i+localRadius);j++){local+=flux[j];n++}local/=Math.max(1,n);
  if(flux[i]>=flux[i-1]&&flux[i]>flux[i+1]&&flux[i]>local*1.42&&flux[i]>globalMax*.035){peaks.push({frame:i,time:(i*hop+N/2)/analysisRate,strength:flux[i]/globalMax})}
 }
 const spaced=[];for(const p of peaks.sort((a,b)=>b.strength-a.strength)){if(spaced.every(q=>Math.abs(q.time-p.time)>.105))spaced.push(p);if(spaced.length>=90)break}spaced.sort((a,b)=>a.time-b.time);
 // Estimate tempo using autocorrelation of the onset envelope over a practical BPM range.
 const frameRate=analysisRate/hop;let best={bpm:0,lag:0,score:0},scores=[];
 for(let bpm=65;bpm<=185;bpm+=.5){const lag=Math.max(2,Math.round(frameRate*60/bpm));let xy=0,xx=0,yy=0;for(let i=lag;i<frames;i++){const a=flux[i],b=flux[i-lag];xy+=a*b;xx+=a*a;yy+=b*b}const score=xy/Math.sqrt(Math.max(1e-12,xx*yy));scores.push(score);if(score>best.score)best={bpm,lag,score}}
 // Prefer a stable interval between detected attacks when the pattern is consistent.
 const intervals=[];for(let i=1;i<spaced.length;i++){const d=spaced[i].time-spaced[i-1].time;if(d>=.32&&d<=.96)intervals.push(d)}
 const median=a=>{if(!a.length)return null;const z=[...a].sort((x,y)=>x-y);return z[Math.floor(z.length/2)]};
 const medInterval=median(intervals),mad=medInterval===null?Infinity:median(intervals.map(x=>Math.abs(x-medInterval))),peakConsistency=medInterval?Math.max(0,1-(mad||0)/Math.max(.001,medInterval*.2)):0;
 let period=best.bpm?60/best.bpm:null;
 // A mean of a stable interval train avoids the alternating +/- frame-quantisation bias of the median.
 const stableIntervals=medInterval===null?[]:intervals.filter(x=>Math.abs(x-medInterval)<=Math.max(.045,medInterval*.085));
 const intervalMean=stableIntervals.length?stableIntervals.reduce((a,b)=>a+b,0)/stableIntervals.length:null;
 if(intervalMean!==null&&stableIntervals.length>=5&&mad<Math.min(.085,medInterval*.16))period=intervalMean;
 if(!period||period<.32||period>.96)period=best.bpm?60/best.bpm:null;
 const bpm=period?60/period:0;
 // Align phase against the detected attacks (rather than a coarse FFT frame boundary).
 let phase=0,phaseScore=-1;if(period){const phaseSteps=Math.max(80,Math.ceil(period/.004));for(let j=0;j<phaseSteps;j++){const ph=j*period/phaseSteps;let score=0;for(const pk of spaced){const wrapped=((pk.time-ph+period/2)%period+period)%period-period/2;const d=Math.abs(wrapped);if(d<.13)score+=pk.strength*Math.exp(-.5*(d/.055)*(d/.055))}if(score>phaseScore){phaseScore=score;phase=ph}}}
 const beats=[];if(period&&bpm>=62&&bpm<=190){let t=phase;while(t<maxDuration&&beats.length<320){let corrected=t,nearest=null,dist=.055;for(const pk of spaced){const d=Math.abs(pk.time-t);if(d<dist){dist=d;nearest=pk.time}}if(nearest!==null)corrected=nearest;beats.push(Number(corrected.toFixed(3)));t+=period}}
 const halfBeats=[];if(period&&bpm>=62&&bpm<=190){let t=phase;while(t<maxDuration&&halfBeats.length<640){halfBeats.push(Number(t.toFixed(3)));t+=period/2}}
 const transients=spaced.sort((a,b)=>b.strength-a.strength).slice(0,90).sort((a,b)=>a.time-b.time).map(p=>({time:Number(p.time.toFixed(3)),strength:Number(Math.min(1,p.strength).toFixed(3))}));
 let maxRms=.00001;for(const val of rms)if(val>maxRms)maxRms=val;const bucketCount=Math.min(24,Math.ceil(maxDuration/2)),buckets=[];
 for(let j=0;j<bucketCount;j++){const a=Math.floor(j*rms.length/bucketCount),z=Math.max(a+1,Math.floor((j+1)*rms.length/bucketCount));let sum=0;for(let k=a;k<z;k++)sum+=rms[k];buckets.push({time:Number((j*maxDuration/bucketCount).toFixed(2)),energy:Number((sum/(z-a)/maxRms).toFixed(3))})}
 // Short energy curve (0.5 s bins) gives Gemini section-level dynamics without sending raw audio features.
 const energyCurve=[],binSeconds=.5,binFrames=Math.max(1,Math.round(binSeconds*frameRate));
 for(let start=0;start<rms.length;start+=binFrames){const end=Math.min(rms.length,start+binFrames);let sum=0,peak=0;for(let k=start;k<end;k++){sum+=rms[k];peak=Math.max(peak,rms[k])}energyCurve.push({time:Number((start/frameRate).toFixed(2)),mean:Number((sum/Math.max(1,end-start)/maxRms).toFixed(3)),peak:Number((peak/maxRms).toFixed(3))})}
 const confidence=Math.max(0,Math.min(1,Math.max((best.score-.025)/.22,peakConsistency*.78)));
 return{duration:buffer.duration,analysedDuration:maxDuration,sampleRate:sr,analysisRate:Number(analysisRate.toFixed(1)),bpm:confidence>.12&&bpm?Number(bpm.toFixed(1)):null,tempoConfidence:Number(confidence.toFixed(2)),beatPeriod:confidence>.12&&period?Number(period.toFixed(4)):null,beatPhase:confidence>.12&&period?Number(phase.toFixed(3)):null,beats,halfBeats,strongTransients:transients,buckets,energyCurve,frameRate:Number(frameRate.toFixed(2))};
}
async function analyseAudio(){
 if(!audioFile)return;
 try{
  setStatus('planMessage','Analizuję rytm muzyki (ataki, tempo i siatkę beatów)…','');$('audioAnalyseBtn').disabled=true;
  const b=decodedAudioCache||await decodeAudioFile(audioFile);decodedAudioCache=b;
  audioDiagnostics=makeBeatAnalysis(b);
  const bpm=audioDiagnostics.bpm?audioDiagnostics.bpm+' BPM':'niepewne tempo';
  $('audioAnalysisSummary').textContent='Analiza gotowa: '+bpm+' · pewność '+Math.round(audioDiagnostics.tempoConfidence*100)+'% · '+audioDiagnostics.beats.length+' punktów siatki rytmu · '+audioDiagnostics.strongTransients.length+' mocnych ataków. Analiza obejmuje pierwsze '+audioDiagnostics.analysedDuration.toFixed(1)+' s utworu.';
  setStatus('planMessage','Analiza muzyki gotowa. Siatka rytmu i ataki zostaną przekazane Gemini oraz wykorzystane do korekty cięć.','good');
  if(window.EDIT_STUDIO_SESSION_AUDIO_ANALYSED)window.EDIT_STUDIO_SESSION_AUDIO_ANALYSED();
 }catch(e){audioDiagnostics=null;$('audioAnalysisSummary').textContent='Nie udało się przeanalizować muzyki: '+e.message;setStatus('planMessage','Analiza muzyki nie powiodła się: '+e.message,'warn')}
 finally{$('audioAnalyseBtn').disabled=!audioFile;updateGeminiPackageState()}
}
$('audioAnalyseBtn').addEventListener('click',analyseAudio);
function currentTransitionList(){return Object.entries(IMPLEMENTED_TRANSITIONS).map(([k,v])=>'- '+k+': '+v.desc).join('\n')}
function currentEffectList(){return Object.entries(IMPLEMENTED_EFFECTS).map(([k,v])=>'- '+k+': '+v.desc+' Parametry: '+v.params+'.').join('\n')}
async function createPrompt(){
 resetPreparedPrompt();
 if(!videoFile||!audioFile){setStatus('planMessage','Najpierw dodaj film oraz muzykę.','warn');return}
 if(!audioDiagnostics) await analyseAudio();
 if(!decodedAudioCache || !Number.isInteger(decodedAudioCache.sampleRate)){
  setStatus('planMessage','Nie udało się potwierdzić sample rate audio. Ponownie wybierz plik lub sprawdź jego dekodowanie.','bad');
  return;
 }
 const w=Number($('resolution').value),h=Math.round(w*16/9),fps=Number($('fps').value),trackingEnabled=$('cameraTracking').checked;
 const analysis=audioDiagnostics||{};
 const audioRate=decodedAudioCache.sampleRate;
 const beatInfo={
  analysed_duration:analysis.analysedDuration,
  source_sample_rate:audioRate,
  bpm:analysis.bpm,
  tempo_confidence:analysis.tempoConfidence,
  beat_period:analysis.beatPeriod,
  beat_phase:analysis.beatPhase,
  beats:analysis.beats||[],
  half_beats:analysis.halfBeats||[],
  transients:analysis.strongTransients||[],
  energy_curve:analysis.energyCurve||[]
 };
 const availableTileSources=[...tileSourceAssets.values()].map(source=>({source_id:source.id,file:source.file?.name||'video',duration_seconds:Number(source.duration.toFixed(3)),width:source.width,height:source.height}));
  const tileSourcesPrompt=JSON.stringify(availableTileSources,null,2);
  const effects="AKTYWNE, KONTROLOWANE EFEKTY — NIE ZOSTAWIAJ CAŁEGO PLANU BEZ STYLIZACJI. Dla editu 15–30 s zaplanuj zwykle 3–6 zastosowań efektów, co najmniej 2 różne typy; dla 8–15 s zwykle 2–4 efekty. Nie dodawaj ich do każdego klipu. Wybierz wyłącznie funkcje z listy i dopasuj parametry do źródła.\n"+currentEffectList();
 const transitions="AKTYWNE, CELOWE PRZEJŚCIA — nie używaj wyłącznie clean cut. Przy 3+ sensownych klipach zaplanuj zwykle 2–4 stylizowane przejścia; przy 2 klipach co najmniej jedno, jeśli pomaga. Clean cut zostaw tam, gdzie jest lepszy. Każde stylizowane transition wymaga prawdziwego overlapu na warstwach 0/1.\n"+currentTransitionList();
 const tracking=trackingEnabled?`
CAMERA TRACKING v5.0 JEST WŁĄCZONY:
- Możesz włączyć tracking tylko dla obiektów rzeczywiście widocznych w źródłowym filmie.
- Najpierw utwórz source_observations.scenes[].objects[] z unikalnym id, type i bbox_keyframes.
- Każdy bbox_keyframe ma source_time, bbox:{x,y,w,h} i confidence. Współrzędne BBox są znormalizowane 0..1 względem oryginalnej klatki.
- W clip.camera_tracking użyj dokładnie: {enabled:true,target_id:"object_id",screen_anchor:{x:0.5,y:0.43},max_pan_per_sec:...,max_zoom_rate_per_sec:...,max_zoom:...,keyframes:[{source_time:...,bbox:{x:...,y:...,w:...,h:...},confidence:...}]}.
- target_id musi wskazywać obiekt z source_observations. Keyframes muszą leżeć w zakresie źródłowym klipu i być uporządkowane.
- Jeśli położenia obiektu nie da się ustalić wiarygodnie, ustaw enabled:false albo pomiń tracking. Nie wymyślaj BBox.`:
`CAMERA TRACKING JEST WYŁĄCZONY:
Nie dodawaj camera_tracking do klipów. Nie dodawaj sztucznych BBox ani identyfikatorów obiektów tylko po to, aby wypełnić schemat.`;
 const example={
  clips:[
   {id:"clip_01",src:[1.2,4.25],at:[0,3.05],fx:[{type:"zoom",from:1,to:1.07}]},
   {id:"clip_02",src:[5.1,8.75],at:[2.85,6.5]}
  ],
  transitions:[{from:"clip_01",to:"clip_02",type:"flash"}]
 };
 const referenceInfo=referenceVideoFile?referenceVideoFile.name+' · '+fmtSize(referenceVideoFile.size):'nie dołączono';
 const prompt=`EDIT STUDIO DYNAMIC PROMPT: ${ES_GEMINI_PROMPT_VERSION}\n\nJESTEŚ REŻYSEREM MONTAŻU, MONTAŻYSTĄ MUZYCZNYM, COLOR EDITOREM I KONTROLEREM JAKOŚCI. Projektujesz kompletny, spójny TikTok edit dla EDIT STUDIO v5.0. Otrzymasz film do editu, muzykę, opcjonalny film referencyjny oraz jeden PDF EDIT_STUDIO_GEMINI_PAKIET.pdf zawierający ten dynamiczny prompt, pełny Master Prompt i pełną bibliotekę JSON. Użytkownik dołączy osobno wszystkie wymienione pliki wideo i audio.

CEL:
Stwórz najlepszy możliwy edit dla tego konkretnego filmu i muzyki. Przeczytaj w tym samym PDF pełny rozdział EDIT DIRECTOR ALGORITHM v3.1. Jest on nadrzędnym, obowiązkowym procesem decyzyjnym: zrozum materiał i emocję, wymyśl koncepcję, zaprojektuj rytm, następnie dobierz efekty i przejścia, a na końcu sprawdź renderability i czytelność. Biblioteka jest katalogiem rzeczywiście dostępnych narzędzi. Wybierz kilka technik, które tworzą rozpoznawalny styl tego konkretnego filmu: zwykle 3–6 efektów (co najmniej 2 różne typy) i 2–4 stylizowane przejścia dla 15–30 s, gdy są co najmniej 3 sensowne klipy. Nie wybieraj efektu tylko dlatego, że istnieje, ale nie zostawiaj wszystkiego pustego. Zapisz użyte techniki bezpośrednio w krótkim render_plan jako fx i transitions. Dodatkowy raport technique_decisions nie jest potrzebny w odpowiedzi.

MATERIAŁY:
- Film do editu (jedyne podstawowe źródło ujęć): ${videoFile.name}, czas ${videoDuration.toFixed(3)} s, source_id=source_main.
- Audio / muzyka: ${audioFile.name}, czas ${audioDuration.toFixed(3)} s.
- Film referencyjny (opcjonalny): ${referenceInfo}. Jeśli jest dołączony, analizuj go wyłącznie jako inspirację stylistyczną i techniczną. Nie używaj jego klatek ani czasów jako źródła klipów w render_plan.
- Dostępne lokalne źródła do renderowania: ${tileSourcesPrompt}
- Nie zakładaj istnienia dodatkowych filmów. Używaj wyłącznie źródeł z powyższej listy.
- Rzeczywisty sample rate z lokalnego dekodera: ${audioRate} Hz.
- Wyjście: ${w}x${h}, 9:16, ${fps} FPS.
- Snap do beatów po imporcie: ${$('snapBeats').checked?'włączony':'wyłączony'}.

LOKALNA ANALIZA AUDIO:
Poniższe dane zostały obliczone z dostarczonego pliku audio. Nie wymyślaj beatów i nie traktuj siatki jako obowiązkowego cięcia:
${JSON.stringify(beatInfo,null,2)}

OBOWIĄZKOWA PROCEDURA REŻYSERSKA — NIE POMIJAJ ETAPÓW:
1. SPRAWDŹ ZAŁĄCZNIKI. Główny film i osobne audio muszą być dostępne. Film referencyjny, jeśli istnieje, jest wyłącznie inspiracją. Jeżeli nie możesz obejrzeć filmu lub przesłuchać audio, nie udawaj analizy i nie twórz wykonywalnego planu.
2. OBEJRZYJ FILM CHRONOLOGICZNIE. Rozpoznaj rzeczywiste sceny, bohaterów, akcje, ważne gesty, reakcje, punkty szczytowe i naturalne granice ujęć. Zapisz precyzyjne source_start/source_end. Nie dziel na równe odcinki i nie wymyślaj zdarzeń. Rozpoznaj cięcia obecne już w pliku tylko po to, aby poznać granice materiału źródłowego. Nie kopiuj automatycznie tych cięć do nowego editu.
3. WRÓĆ DO NAJLEPSZYCH MOMENTÓW. Obejrzyj kandydatów dokładniej. Sprawdź początek akcji, moment szczytowy i reakcję. Odrzuć powtórki, puste lub nieczytelne fragmenty. Dla każdego wybranego ujęcia musi istnieć konkretny dowód wizualny.
4. PRZESŁUCHAJ CAŁY OSOBNY PLIK MUZYKI. Określ frazy, strukturę, motywy, zmiany instrumentacji/wokalu, charakter, nastrój, pauzy i zakończenie. Lokalny BPM, transjenty i energy_curve to tylko pomiary techniczne, nie zastępują słuchania i rozumienia muzyki.
5. POŁĄCZ OBRAZ Z DŹWIĘKIEM. Wybierz kilka naprawdę mocnych dopasowań. Opisz, co dokładnie widać i co dokładnie słychać. Nie dopasowuj każdego beatu do cięcia. Nie umieszczaj najlepszego ujęcia na dropie, jeśli emocjonalnie lub wizualnie nie pasuje.
6. WYMYŚL JEDNĄ KONCEPCJĘ. Jedno zdanie ma wyjaśnić temat, emocję i ideę montażu. Dobierz formę do materiału: narracyjną, portretową, akcyjną, atmosferyczną, performance lub kontrastową. Nie wciskaj filmu w gotowy szablon.
7. WYBIERZ TYLKO NAJMOCNIEJSZE UJĘCIA. Każdy klip ma wnosić nową informację, akcję, emocję lub celowy akcent. Ustawiaj sceny logicznie, zachowuj ciągłość ruchu i spojrzeń, nie powtarzaj tej samej informacji. Pozwól ważnym gestom dokończyć się na ekranie.
8. DOPASUJ DŁUGOŚĆ KLIPÓW. W krótkim edicie 15–30 s rozważ najpierw 5–9 mocnych klipów, ale nie traktuj tego jako limitu. Większość ujęć powinna mieć czas potrzebny do odczytania obrazu. Nie dodawaj mikroujęć tylko dla tempa.
9. ZAPROJEKTUJ WIZUALNY STYL. Użyj aktywnie kilku pasujących efektów i stylizowanych przejść zgodnie z regułami powyżej. W 15–30 s zwykle 3–6 zastosowań efektów (co najmniej 2 różne typy) oraz 2–4 stylizowane przejścia, jeśli są co najmniej 3 sensowne klipy. Stwórz przynajmniej jeden hero moment. Nie nakładaj efektu na każdy klip i nie stosuj przejść wszędzie. Możesz zejść poniżej celu tylko z konkretnym uzasadnieniem źródłowym; brak stylizacji nie może być automatycznym wyborem. Każdy stylizowany transition musi mieć prawdziwy overlap warstw 0/1.
10. WYKONAJ CZTERY AUDYTY: (A) historia i czytelność ujęć; (B) rzeczywiste dopasowanie do przesłuchanej muzyki; (C) styl: czy wybrano kilka celowych efektów/przejść, istnieje hero moment, a montaż nie jest surowym rzędem podobnych klipów; (D) czasy/ID/timeline/zgodność JSON i możliwości renderera. Jeżeli nie możesz potwierdzić ważnego momentu, zgłoś NEEDS_REVIEW. Nie deklaruj finalnego render QA, jeśli plik nie został wygenerowany i obejrzany.

ZASADY JAKOŚCI:
- Pierwszy kadr natychmiast pokazuje temat albo stawia ciekawe pytanie.
- Każdy kolejny klip musi mieć jasno określony powód obecności.
- Kulminacja obrazu musi pasować do emocji muzyki, nie tylko do głośności lub dropu.
- Rytm ma falować: ruch, mocny moment, oddech, rozwój, payoff. Nie stosuj identycznej długości klipów.
- Match on Action i Match Cut realizuj wyborem odpowiednich klatek.
- Zachowaj czytelność obiektu, twarzy i akcji w 9:16.
- Nie wymyślaj scen, BBox, sample rate, BPM, FPS ani timestampów.
- Nie twierdź, że Optical Flow, rotoskopia lub funkcje new_engine_required są wykonywalne.
- Prostych 6–8 świetnych ujęć nie rozcieńczaj 15 przeciętnymi przebitkami.
- Film przesłany do montażu jest bazą materiałową, a nie gotowym montażem do skopiowania. Nie zachowuj automatycznie jego kolejności, długości ujęć ani istniejących punktów cięcia. Zbuduj nową oś timeline dopasowaną do muzyki. Wybieraj najlepsze fragmenty, przycinaj wewnątrz ujęć, pomijaj słabe lub powtarzalne części. Zachowuj chronologię tylko wtedy, gdy jest potrzebna dla zrozumienia akcji.

REGUŁA PRZEJŚĆ DLA TEGO MONTAŻU:
${transitions}

REGUŁA EFEKTÓW DLA TEGO MONTAŻU:
${effects}

${tracking}

FORMAT WYJŚCIOWY — JEDEN KRÓTKI JSON:
Zwróć dokładnie JEDEN kompletny obiekt JSON w JEDNEJ odpowiedzi. Bez Markdownu, opisów, komentarzy, checklisty, bloków kodu, nagłówka ani tekstu po JSON. NIGDY nie dziel go na „część 1/2” ani kontynuację. Jeśli odpowiedź robi się za długa, zmniejsz liczbę klipów i usuń pola opcjonalne, ale zawsze zwróć kompletny JSON.

UŻYJ WYŁĄCZNIE TEGO UKŁADU:
{
 "clips":[
  {"id":"clip_01","src":[1.2,4.25],"at":[0,3.05],"fx":[{"type":"zoom","from":1,"to":1.07}]},
  {"id":"clip_02","src":[5.1,8.75],"at":[2.85,6.5]}
 ],
 "transitions":[{"from":"clip_01","to":"clip_02","type":"flash"}]
}

ZASADY SKRÓTU:
- Preferuj 4–7 mocnych klipów; dodaj więcej tylko wtedy, gdy historia naprawdę tego wymaga. Każdy klip: id, src:[source_start,source_end], at:[timeline_start,timeline_end]. Czasy są w sekundach.
- fx jest opcjonalną tablicą. Dodawaj tylko celowe efekty i minimalne potrzebne parametry. Bez at efekt obejmuje cały klip; at:[start,end] oznacza czas lokalny klipu.
- transitions jest opcjonalne. Wpisuj wyłącznie {from,to,type}; nie wpisuj start ani duration. Aplikacja wyznaczy je z overlapu. Nie nakładaj trzech klipów naraz.
- Jeśli zadanie wyraźnie wymaga pokazania siatki, użyj najwyżej jednego efektu tile_mosaic w fx: {"type":"tile_mosaic","params":{"version":1,"replace_base":true,"tiles":[...]}}. Nie dodawaj go automatycznie do zwykłego editu.
- Każdy tile ma obowiązkowo tylko: id, source_id, source_start, source_end, rect:{x,y,w,h}. Używaj wyłącznie source_id z lokalnej listy źródeł podanej wyżej. source_main może być użyte wielokrotnie dla różnych prawdziwych fragmentów. Dodatkowe tile_src_* tylko wtedy, gdy faktycznie są dostępne.
- Dla krótkiego JSON pomijaj opcjonalne crop, fit, opacity, rotation, scale, z, background, border_color i border_width, jeśli nie są potrzebne.
- Domyślnie NIE dodawaj tile.keyframes. Statyczny układ kafelków wystarczy. Jeśli animacja jest naprawdę konieczna, użyj maksymalnie dwóch punktów: {at:0,rect:{...}} i {at:1,rect:{...}}. Nie dodawaj pola easing do keyframes, kafelka ani params.
- Jeżeli easing jest absolutnie konieczny, używaj wyłącznie: linear, easeIn, easeInOut, easeOutCubic. Nie wymyślaj nazw typu easeOut, smooth, elastic ani innych.
- Nie zwracaj layer, fit, output, gaps, ustawień audio, source_observations, music_analysis, audio_measurements, director_decisions, shots, technique_decisions, validation_report, field_status, BBox ani kopii biblioteki. Aplikacja uzupełni je lokalnie.
- Nie przepisuj analizy filmu/muzyki do JSON. Dokładność i prawdziwe timestampy są ważniejsze niż liczba klipów.
- Jeśli nie możesz potwierdzić czasu lub sceny, nie zgaduj. Zwróć tylko NEEDS_REVIEW zamiast uszkodzonego albo wymyślonego planu.
OSTATNI QUALITY PASS:
Sprawdź pełną mapę źródeł, czy żaden klip nie wychodzi poza przypisaną scenę/obserwację, zróżnicowanie długości ujęć, efekty, przejścia, overlap, warstwy, parametry, wszystkie ID, source sample rate, audio source range i ending. Dla typowego editu 15–30 s zweryfikuj obecność 3–6 efektów i 2–4 stylizowanych przejść, chyba że materiał daje konkretny powód do mniejszej liczby. Jeśli nie możesz potwierdzić wymaganej danej, nie fabrykuj jej. Popraw plan przed zwróceniem.`;
 $('promptBox').value=prompt;
 generatedPromptText=prompt;
 generatedPromptSignature=getPromptInputSignature();
 setStatus('planMessage','Prompt gotowy. Gemini ma zwrócić jeden krótki JSON; pełną analizę wykonuje wewnętrznie.','good');
 updateGeminiPackageState();
 if(window.EDIT_STUDIO_SESSION_SAVE)window.EDIT_STUDIO_SESSION_SAVE();
}
$('makePromptBtn').addEventListener('click',createPrompt);


function updateGeminiPackageState(){
 const host=$('geminiPackageChecklist'),button=$('shareGeminiBtn');
 if(!host||!button)return;
 const extraSources=[...tileSourceAssets.values()].filter(x=>x.id!=='source_main'&&x.file);
 const promptCurrent=!!(generatedPromptText&&generatedPromptSignature===getPromptInputSignature());
 const lines=[
  (videoReady?'✓':'○')+' 1. Film do editu: '+(videoFile?videoFile.name+' · '+fmtSize(videoFile.size):'wymagany'),
  (audioReady?'✓':'○')+' 1. Muzyka: '+(audioFile?audioFile.name+' · '+fmtSize(audioFile.size):'wymagana'),
  (promptCurrent?'✓':'○')+' 2. Prompt: '+(promptCurrent?'wygenerowany dla aktualnych plików i ustawień':'kliknij „Generuj prompt” po wczytaniu materiałów'),
  (geminiDocsReady?'✓':'…')+' 3. PDF: '+(geminiDocsReady?'algorytm reżysera, Master Prompt i kompletna biblioteka '+geminiLibraryData.items.length+' pozycji gotowe':geminiDocsError||'wczytywanie dokumentacji…'),
  referenceVideoFile?'Opcjonalny film referencyjny: '+referenceVideoFile.name:'Film referencyjny: pominięty',
  extraSources.length?'Opcjonalne źródła mozaiki: '+extraSources.length:'Dodatkowe filmy do mozaiki: nie są wymagane'
 ];
 host.textContent=lines.join('\n');
 const ready=!!(videoFile&&audioFile&&videoReady&&audioReady&&audioDiagnostics&&decodedAudioCache&&geminiDocsReady&&promptCurrent);
 button.disabled=!ready;
}
function loadPdfScript(src){
 return new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src=src;script.async=true;
  script.onload=()=>resolve();
  script.onerror=()=>{script.remove();reject(new Error('Nie udało się załadować biblioteki PDF z '+new URL(src).hostname));};
  document.head.append(script);
 });
}
const PDFMAKE_REQUIRED_FONTS=['Roboto-Regular.ttf','Roboto-Medium.ttf','Roboto-Italic.ttf','Roboto-MediumItalic.ttf'];
function hasPdfMakeRuntime(){
 return typeof window.pdfMake?.createPdf==='function'&&typeof window.pdfMake?.addVirtualFileSystem==='function';
}
async function loadPdfFonts(root){
 const pdfMake=window.pdfMake;
 if(!hasPdfMakeRuntime())throw new Error('Silnik pdfMake nie udostępnia addVirtualFileSystem().');
 const originalAddVfs=pdfMake.addVirtualFileSystem;
 let registered=false;
 pdfMake.addVirtualFileSystem=function(vfs){
  const valid=!!vfs&&PDFMAKE_REQUIRED_FONTS.every(name=>typeof vfs[name]==='string'&&vfs[name].length>1000);
  if(valid)registered=true;
  return originalAddVfs.call(this,vfs);
 };
 try{
  await loadPdfScript(root+'vfs_fonts.js');
 }finally{
  if(window.pdfMake===pdfMake)pdfMake.addVirtualFileSystem=originalAddVfs;
 }
 if(!registered)throw new Error('Plik vfs_fonts.js nie zarejestrował kompletu czcionek Roboto.');
}
async function ensurePdfMake(){
 if(pdfMakeReady&&hasPdfMakeRuntime())return window.pdfMake;
 if(pdfMakePromise)return pdfMakePromise;
 pdfMakePromise=(async()=>{
  const roots=[
   'https://cdn.jsdelivr.net/npm/pdfmake@0.2.23/build/',
   'https://unpkg.com/pdfmake@0.2.23/build/'
  ];
  const errors=[];
  for(const root of roots){
   try{
    if(!hasPdfMakeRuntime())await loadPdfScript(root+'pdfmake.min.js');
    if(!hasPdfMakeRuntime())throw new Error('Nieprawidłowy build pdfMake: brak createPdf() lub addVirtualFileSystem().');
    await loadPdfFonts(root);
    pdfMakeReady=true;
    return window.pdfMake;
   }catch(error){
    errors.push(new URL(root).hostname+': '+(error?.message||String(error)));
   }
  }
  throw new Error('Nie udało się uruchomić generatora PDF. Sprawdź internet i spróbuj ponownie. '+errors.join(' | '));
 })();
 try{return await pdfMakePromise;}catch(error){pdfMakePromise=null;pdfMakeReady=false;throw error;}
}
function pdfPlainValue(value){
 if(value===null||value===undefined)return '';
 if(typeof value==='string')return value;
 if(Array.isArray(value))return value.map(pdfPlainValue).join('\n');
 if(typeof value==='object')return JSON.stringify(value,null,2);
 return String(value);
}
function addLibraryItemToPdf(content,item,index){
 const label={
  goal:'Cel',visual:'Wygląd i działanie',use:'Kiedy używać',bestFor:'Najlepsze zastosowania',
  avoid:'Kiedy unikać',structure:'Przebieg montażu',rhythm:'Rytm i timing',
  restraint:'Zasada umiaru',requirements:'Warunki techniczne',gemini:'Instrukcja dla reżysera AI',
  implementation:'Sposób implementacji',limits:'Ograniczenia',parameters:'Parametry',
  transitions:'Sugerowane przejścia',effects:'Sugerowane efekty',
  reference_id:'Identyfikator referencji',reference_time_label:'Timecode referencji',
  reference_confidence:'Pewność analizy',reference_analysis:'Analiza filmu referencyjnego',
  reference_spec_v1:'Specyfikacja referencyjna v1',example_v5:'Przykład konfiguracji v5',
  ending:'Zakończenie'
 };
 const kind=item.kind==='effect'?'EFEKT':item.kind==='transition'?'PRZEJŚCIE':'PRZEPIS MONTAŻOWY';
 const support={
  ready:'Gotowe w silniku',ready_limited:'Gotowe z ograniczeniami',
  approximate:'Możliwe przybliżenie',recipe:'Przepis montażowy',
  recipe_partial:'Przepis częściowo wykonalny',new_engine_required:'Wymaga rozbudowy silnika'
 }[item.support]||item.support||'Nieokreślone';
 content.push({text:String(index+1).padStart(2,'0')+'. '+(item.name||item.id),style:'itemTitle'});
 content.push({text:[kind,support,item.level||'',item.category||'',item.id||''].filter(Boolean).join(' · '),style:'itemMeta'});
 if(item.summary)content.push({text:item.summary,style:'summaryText',margin:[0,0,0,5]});
 for(const [key,value] of Object.entries(item)){
  if(['id','name','kind','support','level','category','summary'].includes(key)||value===null||value===undefined||value==='')continue;
  const heading=label[key]||key.replace(/_/g,' ');
  content.push({text:heading,style:'itemSubhead'});
  if(Array.isArray(value)){
   if(value.length)content.push({ul:value.map(entry=>({text:pdfPlainValue(entry)})),style:'bodyText',margin:[0,0,0,5]});
  }else if(typeof value==='object'){
   content.push({text:JSON.stringify(value,null,2),style:'codeText',margin:[0,0,0,5]});
  }else{
   content.push({text:String(value),style:'bodyText',margin:[0,0,0,5]});
  }
 }
 content.push({text:'',margin:[0,0,0,5]});
}
function buildGeminiPdfDefinition(extraSources){
 const content=[
  {text:'EDIT STUDIO',style:'brand'},
  {text:'KOMPLETNY PAKIET REŻYSERSKI DLA GEMINI',style:'coverTitle'},
  {text:'EDIT DIRECTOR v3.1 · NOWY MONTAŻ, EFEKTY I PRZEJŚCIA',style:'coverSubtitle'},
  {text:'Wygenerowano: '+new Date().toLocaleString('pl-PL'),style:'metaText'},
  {text:'WORKFLOW',style:'sectionTitle'},
  {ol:[
   'Najpierw dołącz w Gemini ten PDF.',
   'Następnie dołącz ręcznie główny film do editu: '+videoFile.name+'.',
   'Dołącz ręcznie muzykę: '+audioFile.name+'.',
   referenceVideoFile?'Opcjonalnie dołącz film referencyjny '+referenceVideoFile.name+'. To inspiracja stylu, nigdy źródło klipów render_plan.':'Film referencyjny jest opcjonalny. Nie trzeba go dodawać.',
   extraSources.length?'Dołącz dodatkowe źródła tylko wtedy, gdy są potrzebne do tile_mosaic: '+extraSources.map(x=>x.id+' / '+x.file.name).join('; ')+'.':'Nie dodawaj dodatkowych filmów do mozaiki. Nie są wymagane.',
   'Poproś Gemini o jeden poprawny JSON EDIT STUDIO v5. Wklej go w polu odpowiedzi i kliknij „Wczytaj plan”.'
  ],style:'bodyText'},
  {text:'CO ZAWIERA TEN PDF',style:'sectionTitle'},
  {ul:[
   'Dynamiczny prompt wygenerowany po wczytaniu aktualnego filmu, muzyki i lokalnych pomiarów audio.',
   'Pełny EDIT DIRECTOR ALGORITHM: rozpoznanie scen, ocena ujęć, opowieść, rytm, wybór technik i końcowy audyt.',
   'Pełny Gemini Master Prompt z trybami ANALYZE_REFERENCE i CREATE_EDIT.',
   'Wszystkie '+geminiLibraryData.items.length+' pozycji biblioteki z opisami, statusem, warunkami użycia i ograniczeniami.',
   'Pełny źródłowy JSON biblioteki jako załącznik techniczny.'
  ],style:'bodyText'},
  {text:'Ważne: film i audio nie znajdują się wewnątrz PDF. EDIT STUDIO nie wysyła plików na serwer. Użytkownik dołącza je samodzielnie w Gemini.',style:'importantNote'},
  {text:'01 · DYNAMICZNY PROMPT DLA TEGO MATERIAŁU',style:'sectionTitle',pageBreak:'before'},
  {text:generatedPromptText,style:'longText'},
  {text:'02 · ALGORYTM REŻYSERA EDIT STUDIO',style:'sectionTitle',pageBreak:'before'},
  {text:geminiDirectorAlgorithmText,style:'longText'},
  {text:'03 · GEMINI MASTER PROMPT',style:'sectionTitle',pageBreak:'before'},
  {text:geminiMasterPromptText,style:'longText'},
  {text:'04 · BIBLIOTEKA MONTAŻOWA · OPIS WSZYSTKICH POZYCJI',style:'sectionTitle',pageBreak:'before'}
 ];
 for(const principle of (geminiLibraryData.principles||[])){
  content.push({text:principle.title||'Zasada',style:'subsectionTitle'});
  content.push({text:principle.description||'',style:'bodyText',margin:[0,0,0,6]});
 }
 geminiLibraryData.items.forEach((item,index)=>addLibraryItemToPdf(content,item,index));
 if(Array.isArray(geminiLibraryData.references)&&geminiLibraryData.references.length){
  content.push({text:'ŹRÓDŁA I DALSZA LEKTURA',style:'sectionTitle',pageBreak:'before'});
  for(const source of geminiLibraryData.references){
   content.push({text:(source.publisher||'Źródło')+' · '+(source.title||''),style:'itemTitle'});
   if(source.relevance)content.push({text:source.relevance,style:'bodyText'});
   if(source.url)content.push({text:source.url,style:'linkText'});
  }
 }
 content.push(
  {text:'05 · PEŁNY JSON BIBLIOTEKI',style:'sectionTitle',pageBreak:'before'},
  {text:geminiLibraryJsonText,style:'jsonText'}
 );
 return{
  pageSize:'A4',pageMargins:[40,46,40,44],compress:true,
  content,
  defaultStyle:{font:'Roboto',fontSize:8.5,lineHeight:1.28,color:'#202534'},
  styles:{
   brand:{fontSize:12,bold:true,color:'#6250b5',characterSpacing:1.5,margin:[0,0,0,15]},
   coverTitle:{fontSize:22,bold:true,color:'#161d2d',lineHeight:1.12,margin:[0,0,0,8]},
   coverSubtitle:{fontSize:13,color:'#59647a',margin:[0,0,0,6]},
   metaText:{fontSize:8,color:'#737d8e',margin:[0,0,0,14]},
   sectionTitle:{fontSize:15,bold:true,color:'#252e43',margin:[0,0,0,10]},
   subsectionTitle:{fontSize:11,bold:true,color:'#474064',margin:[0,8,0,4]},
   itemTitle:{fontSize:10.5,bold:true,color:'#252e43',margin:[0,9,0,3]},
   itemMeta:{fontSize:7.4,bold:true,color:'#6250a0',margin:[0,0,0,3]},
   itemSubhead:{fontSize:8,bold:true,color:'#46516a',margin:[0,5,0,2]},
   summaryText:{fontSize:8.6,bold:true,color:'#30394d'},
   bodyText:{fontSize:8.2,lineHeight:1.22},
   longText:{fontSize:7.4,lineHeight:1.2},
   codeText:{fontSize:7.1,lineHeight:1.15,color:'#30394d'},
   jsonText:{fontSize:6.2,lineHeight:1.08,color:'#202534'},
   linkText:{fontSize:7.5,color:'#4b61a8',margin:[0,0,0,6]},
   importantNote:{fontSize:8.6,bold:true,color:'#7b5420',margin:[0,10,0,12]}
  },
  footer:(currentPage,pageCount)=>({text:'EDIT STUDIO · PAKIET DLA GEMINI · '+currentPage+' / '+pageCount,alignment:'center',fontSize:7,color:'#778094',margin:[0,18,0,0]})
 };
}
async function generateGeminiPdf(){
 const status=$('geminiPackageStatus'),button=$('shareGeminiBtn');
 const promptCurrent=!!(generatedPromptText&&generatedPromptSignature===getPromptInputSignature());
 if(!videoFile||!audioFile||!videoReady||!audioReady){status.textContent='Najpierw wczytaj główny film i muzykę.';status.className='message warn';return;}
 if(!promptCurrent){status.textContent='Najpierw kliknij „Generuj prompt”. Po każdej zmianie filmu, muzyki lub ustawień wygeneruj prompt ponownie.';status.className='message warn';updateGeminiPackageState();return;}
 if(!geminiDocsReady){status.textContent='Nie można przygotować PDF: '+(geminiDocsError||'dokumentacja jeszcze się wczytuje.');status.className='message bad';return;}
 button.disabled=true;button.textContent='PRZYGOTOWUJĘ PDF…';
 status.textContent='Składam kompletny dokument: prompt, algorytm reżysera, Master Prompt i '+geminiLibraryData.items.length+' pozycji biblioteki…';
 status.className='message';
 try{
  const pdfMake=await ensurePdfMake();
  if(generatedPromptSignature!==getPromptInputSignature())throw new Error('Materiały lub ustawienia zmieniły się podczas przygotowania. Wygeneruj prompt ponownie.');
  const extraSources=[...tileSourceAssets.values()].filter(x=>x.id!=='source_main'&&x.file);
  const definition=buildGeminiPdfDefinition(extraSources);
  const blob=await new Promise((resolve,reject)=>{
   try{pdfMake.createPdf(definition).getBlob(result=>result?.size?resolve(result):reject(new Error('Generator zwrócił pusty plik PDF.')));}
   catch(error){reject(error);}
  });
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=safeName($('projectName')?.value||'EDIT-STUDIO')+'-PAKIET-GEMINI.pdf';
  link.style.display='none';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),60000);
  status.textContent='Wygenerowano kompletny PDF ('+fmtSize(blob.size)+') i przekazano go przeglądarce do pobrania. Pliki wideo i audio dołącz osobno w Gemini.';
  status.className='message good';
 }catch(error){
  status.textContent='Nie udało się wygenerować PDF: '+(error.message||String(error));
  status.className='message bad';
 }finally{
  button.textContent='↓ POBIERZ GOTOWY PDF DLA GEMINI';
  updateGeminiPackageState();
 }
}
$('shareGeminiBtn').addEventListener('click',generateGeminiPdf);

for(const controlId of ['resolution','fps','fit','cameraTracking','snapBeats']){
 $(controlId)?.addEventListener('change',updateGeminiPackageState);
}
function extractJSON(text){let s=String(text||'').trim();const fence=s.match(/```(?:json)?\s*([\s\S]*?)```/i);if(fence)s=fence[1].trim();try{return JSON.parse(s)}catch{}const first=s.indexOf('{'),last=s.lastIndexOf('}');if(first>=0&&last>first)return JSON.parse(s.slice(first,last+1));throw new Error('Nie znaleziono poprawnego JSON. Poproś Gemini o zwrócenie jednego obiektu JSON.')}
function validatePlan(p){
 const errors=[],warnings=[];
 if(!p||typeof p!=='object'||Array.isArray(p))return{errors:['Odpowiedź nie jest obiektem JSON.'],warnings:[]};
 if(p.schema&&p.schema!=='edit-studio-plan')warnings.push('Pole schema ma inną nazwę niż edit-studio-plan.');
 if(!Array.isArray(p.clips)||!p.clips.length){errors.push('Brakuje tablicy clips z ujęciami.');return{errors,warnings}}
 if(!Array.isArray(p.transitions))p.transitions=[];
 const ids=new Set(),validClips=[];
 for(let i=0;i<p.clips.length;i++){
  const c=p.clips[i];
  if(!c||typeof c!=='object'||Array.isArray(c)){errors.push('Nieprawidłowy klip nr '+(i+1));continue}
  if(!c.id)c.id='clip_'+(i+1);
  const id=String(c.id);
  if(ids.has(id))errors.push('Powtórzony identyfikator klipu: '+id);
  ids.add(id);
  const values=['source_start','source_end','timeline_start','timeline_end'].map(k=>Number(c[k]));
  if(values.some(v=>!Number.isFinite(v))){errors.push('Klip '+id+': wszystkie czasy muszą być liczbami.');continue}
  const [ss,se,ts,te]=values;
  if(Math.min(ss,se)<0||Math.max(ss,se)>videoDuration+.05)errors.push('Klip '+id+': zakres źródłowy wykracza poza film.');
  if(ts<0||te<=ts)errors.push('Klip '+id+': błędny zakres timeline.');
  if(te-ts>90)errors.push('Klip '+id+': długość klipu przekracza 90 sekund.');
  if(c.effects!==undefined&&!Array.isArray(c.effects)){errors.push('Klip '+id+': effects musi być tablicą.');c.effects=[];}
  if(!Array.isArray(c.effects))c.effects=[];
  for(const e of c.effects){
   if(!e||typeof e!=='object'||Array.isArray(e)){errors.push('Klip '+id+': znaleziono pusty lub nieprawidłowy efekt.');continue}
   if(!IMPLEMENTED_EFFECTS[e.type]){warnings.push('Efekt '+(e.type||'?')+' w klipie '+id+' nie jest obsługiwany i zostanie pominięty.');continue}
   const dur=te-ts,es=e.start===undefined?0:Number(e.start),ee=e.end===undefined?dur:Number(e.end);
   if(!Number.isFinite(es)||!Number.isFinite(ee)||es<0||ee<=es||ee>dur+.05)errors.push('Klip '+id+': nieprawidłowy lokalny zakres efektu '+e.type+'.');
   if(e.type==='speed_ramp'){
    const pts=e.params?.points;
    if(!Array.isArray(pts)||pts.length<2||pts.some(x=>!x||!Number.isFinite(Number(x.at))||!Number.isFinite(Number(x.speed))))errors.push('Klip '+id+': speed_ramp wymaga co najmniej dwóch poprawnych punktów {at,speed}.');
   }
  }
  if(c.camera_tracking!==undefined&&c.camera_tracking!==null){
   const tr=c.camera_tracking;
   if(typeof tr!=='object'||!Array.isArray(tr.keyframes)){errors.push('Klip '+id+': camera_tracking wymaga tablicy keyframes.');}
   else{
    if(tr.enabled!==false&&tr.keyframes.length<2)warnings.push('Klip '+id+': tracking ma mniej niż 2 punkty; prowadzenie kadru może być niewidoczne.');
    if(tr.keyframes.length>30)warnings.push('Klip '+id+': tracking ma ponad 30 punktów; nadmiar może spowolnić obliczenia.');
    for(const k of tr.keyframes){const kt=Number(k.source_time),x=Number(k.x),y=Number(k.y),z=k.zoom===undefined?1.15:Number(k.zoom);if(!Number.isFinite(kt)||!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>1||y<0||y>1||!Number.isFinite(z)||z<1||z>3)errors.push('Klip '+id+': camera_tracking ma nieprawidłowy punkt {source_time,x,y,zoom}.');else if(kt<Math.min(ss,se)-.1||kt>Math.max(ss,se)+.1)warnings.push('Klip '+id+': punkt śledzenia '+kt.toFixed(2)+' s jest poza wyciętym zakresem źródłowym.');}
    const anchor=tr.screen_anchor;if(anchor&&(!Number.isFinite(Number(anchor.x))||!Number.isFinite(Number(anchor.y))||Number(anchor.x)<0||Number(anchor.x)>1||Number(anchor.y)<0||Number(anchor.y)>1))errors.push('Klip '+id+': screen_anchor musi mieć współrzędne 0..1.');
   }
  }
  if(Number.isFinite(ss)&&Number.isFinite(se)&&Number.isFinite(ts)&&Number.isFinite(te)&&te>ts&&ts>=0)validClips.push(c);
 }
 for(const t of p.transitions){
  if(!t||typeof t!=='object'||Array.isArray(t)){errors.push('Znaleziono nieprawidłowe przejście.');continue}
  if(!ids.has(String(t.from_clip))||!ids.has(String(t.to_clip))){errors.push('Przejście odwołuje się do nieistniejącego klipu.');continue}
  if(!IMPLEMENTED_TRANSITIONS[t.type])warnings.push('Przejście '+t.type+' nie jest obsługiwane; renderer użyje crossfade.');
  const a=validClips.find(c=>String(c.id)===String(t.from_clip)),b=validClips.find(c=>String(c.id)===String(t.to_clip));
  const st=Number(t.start),d=Number(t.duration);
  if(!Number.isFinite(st)||!Number.isFinite(d)||d<=0){errors.push('Przejście ma nieprawidłowy czas lub długość.');continue}
  if(a&&b){const lo=Math.max(Number(a.timeline_start),Number(b.timeline_start)),hi=Math.min(Number(a.timeline_end),Number(b.timeline_end));if(hi<=lo||st<lo-.001||st+d>hi+.001)errors.push('Przejście '+t.type+' musi mieścić się w czasie nakładania klipów '+a.id+' i '+b.id+'.');}
 }
 p.output=p.output&&typeof p.output==='object'?p.output:{};
 const requestedWidth=Number(p.output.width)||Number($('resolution').value)||720;
 p.output.width=[720,1080].includes(requestedWidth)?requestedWidth:Number($('resolution').value)||720;
 if(p.output.width!==requestedWidth)warnings.push('Obsługiwane rozdzielczości wyjściowe to 720p i 1080p; zastosowano '+p.output.width+'p.');
 const requestedHeight=Number(p.output.height)||Math.round(p.output.width*16/9);
 p.output.height=Math.round(p.output.width*16/9);
 if(requestedHeight!==p.output.height)warnings.push('Format projektu został dopasowany do pionowego 9:16.');
 const requestedFps=Number(p.output.fps)||Number($('fps').value)||30;
 p.output.fps=[30,60].includes(requestedFps)?requestedFps:Number($('fps').value)||30;
 if(p.output.fps!==requestedFps)warnings.push('Obsługiwane wartości FPS to 30 i 60; zastosowano '+p.output.fps+'.');
 const clipEnd=validClips.reduce((m,c)=>Math.max(m,Number(c.timeline_end)||0),0);
 const declaredDuration=Number(p.output.duration);
 p.output.duration=Math.max(clipEnd,Number.isFinite(declaredDuration)&&declaredDuration>0?declaredDuration:0);
 p.output.fit=['cover','contain'].includes(p.output.fit)?p.output.fit:$('fit').value;
 if(p.output.duration>90)errors.push('Długość projektu przekracza limit 90 sekund.');
 p.music=p.music&&typeof p.music==='object'?p.music:{};
 p.music.source_start=Number.isFinite(Number(p.music.source_start))?Number(p.music.source_start):0;
 p.music.source_end=Number.isFinite(Number(p.music.source_end))?Number(p.music.source_end):Math.min(audioDuration,p.music.source_start+p.output.duration);
 p.music.volume=Number.isFinite(Number(p.music.volume))?Math.max(0,Math.min(1,Number(p.music.volume))):.95;
 p.music.offset=Number.isFinite(Number(p.music.offset))?Number(p.music.offset):0;
 if(p.music.source_start<0||p.music.source_start>=audioDuration)errors.push('music.source_start wykracza poza długość audio.');
 if(p.music.source_end<=p.music.source_start)errors.push('music.source_end musi być późniejsze niż music.source_start.');
 if(p.music.source_end>audioDuration+.001)warnings.push('Zakres muzyki wychodzi poza plik; końcówka projektu będzie ciszą.');
 if(p.clips.length>80)errors.push('Limit wynosi 80 klipów.');
 // Sweep-line overlap count. End events are processed before starts at the same timestamp.
 const events=[];
 for(const c of validClips){events.push({t:Number(c.timeline_start),d:1},{t:Number(c.timeline_end),d:-1});}
 events.sort((a,b)=>a.t-b.t||a.d-b.d);
 let active=0,maxActive=0;
 for(const e of events){active+=e.d;maxActive=Math.max(maxActive,active)}
 if(maxActive>2)errors.push('Plan ma '+maxActive+' aktywne klipy jednocześnie. Aktualny kompozytor obsługuje maksymalnie dwie warstwy obrazu naraz.');
 if(p.output.duration>Math.max(0,audioDuration-p.music.source_start-p.music.offset)+.1)warnings.push('Plan jest dłuższy niż pozostała muzyka. Końcówka może być bez dźwięku.');
 return{errors,warnings};
}
function nearestValue(value,values){let best=null,dist=Infinity;for(const v of values||[]){const d=Math.abs(v-value);if(d<dist){dist=d;best=v}}return best===null?null:{value:best,distance:dist}}
function alignPlanToMusic(p,diagnostics){
 if(!$('snapBeats').checked||!diagnostics?.beats?.length)return{count:0,maxShift:0};
 const origin=Math.max(0,(Number(p.music?.source_start)||0)+(Number(p.music?.offset)||0)),beatTimeline=diagnostics.beats.map(t=>t-origin).filter(t=>t>=0&&t<=Number(p.output?.duration||90)+1),halfBeatTimeline=(diagnostics.halfBeats||[]).map(t=>t-origin).filter(t=>t>=0&&t<=Number(p.output?.duration||90)+1),strongTimeline=(diagnostics.strongTransients||[]).map(x=>x.time-origin).filter(t=>t>=0&&t<=Number(p.output?.duration||90)+1),targets=[...new Set([...beatTimeline,...strongTimeline])].sort((a,b)=>a-b);
 let count=0,maxShift=0;const tolerance=.085;
 // Transitions: align the visual impact/center, while keeping the transition inside the clip overlap.
 for(const tr of (p.transitions||[])){const a=p.clips.find(c=>String(c.id)===String(tr.from_clip)),b=p.clips.find(c=>String(c.id)===String(tr.to_clip));if(!a||!b)continue;const d=Number(tr.duration),lo=Math.max(Number(a.timeline_start),Number(b.timeline_start)),hi=Math.min(Number(a.timeline_end),Number(b.timeline_end));if(!(hi>lo&&d<=hi-lo))continue;const center=Number(tr.start)+d/2,near=nearestValue(center,targets);if(!near||near.distance>tolerance)continue;const newStart=Math.max(lo,Math.min(hi-d,near.value-d/2)),shift=newStart-Number(tr.start);if(Math.abs(shift)>.004){tr.start=Number(newStart.toFixed(3));tr._beatAligned=true;count++;maxShift=Math.max(maxShift,Math.abs(shift))}}
 // Hard cuts between adjacent non-overlapping clips: move the shared boundary together.
 const ordered=[...p.clips].sort((a,b)=>Number(a.timeline_start)-Number(b.timeline_start));
 for(let i=1;i<ordered.length;i++){const a=ordered[i-1],b=ordered[i];const hasTransition=(p.transitions||[]).some(t=>(String(t.from_clip)===String(a.id)&&String(t.to_clip)===String(b.id))||(String(t.from_clip)===String(b.id)&&String(t.to_clip)===String(a.id)));if(hasTransition)continue;const boundary=Number(b.timeline_start);if(Math.abs(Number(a.timeline_end)-boundary)>.14)continue;const near=nearestValue(boundary,[...beatTimeline,...halfBeatTimeline]);if(!near||near.distance>tolerance)continue;const target=near.value;if(target<=Number(a.timeline_start)+.18||target>=Number(b.timeline_end)-.18)continue;const shift=target-boundary;if(Math.abs(shift)>.004){a.timeline_end=Number(target.toFixed(3));b.timeline_start=Number(target.toFixed(3));count++;maxShift=Math.max(maxShift,Math.abs(shift))}}
 p.output.duration=Math.max(...p.clips.map(c=>Number(c.timeline_end)||0),Number(p.output.duration)||0);
 return{count,maxShift};
}
function assessPlanQuality(p,diagnostics){
 const warnings=[],clips=[...(p.clips||[])].sort((a,b)=>Number(a.timeline_start)-Number(b.timeline_start)),duration=Math.max(Number(p.output?.duration)||0,...clips.map(c=>Number(c.timeline_end)||0));
 if(!clips.length)return{warnings,beatRatio:0,tracked:0};
 if(Number(clips[0].timeline_start)>.06)warnings.push('Edit zaczyna się pustą przerwą; pierwszy klip powinien wejść od 0 s.');
 const lengths=clips.map(c=>Math.max(0,Number(c.timeline_end)-Number(c.timeline_start))),mean=lengths.reduce((a,b)=>a+b,0)/Math.max(1,lengths.length),variance=lengths.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,lengths.length),cv=mean?Math.sqrt(variance)/mean:0;
 if(lengths.length>=6&&cv<.16)warnings.push('Prawie wszystkie ujęcia mają podobną długość; rytm montażu może być monotonny.');
 // A small number of long, meaningful shots is valid; clip count alone is not a quality defect.
 const transitions=p.transitions||[];if(duration>5&&transitions.length>duration*1.4)warnings.push('Dużo przejść względem długości filmu; część warto zastąpić czystym cięciem.');
 let cuts=[];for(const tr of (p.transitions||[]))cuts.push(Number(tr.start)+Number(tr.duration)/2);for(let i=1;i<clips.length;i++){const a=clips[i-1],b=clips[i];const linked=(p.transitions||[]).some(tr=>(String(tr.from_clip)===String(a.id)&&String(tr.to_clip)===String(b.id))||(String(tr.from_clip)===String(b.id)&&String(tr.to_clip)===String(a.id)));if(!linked&&Math.abs(Number(a.timeline_end)-Number(b.timeline_start))<.16)cuts.push(Number(b.timeline_start));}
 const grid=[...(diagnostics?.beats||[]),...(diagnostics?.halfBeats||[]),...(diagnostics?.strongTransients||[]).filter(x=>Number(x.strength)>.42).map(x=>Number(x.time))].map(Number).filter(Number.isFinite);
 const aligned=cuts.filter(t=>{const n=nearestValue(t,grid);return n&&n.distance<=.075}).length,beatRatio=cuts.length?aligned/cuts.length:0;
 // Off-beat cuts are valid when motivated by action, phrasing, or narrative. Beat proximity is informational only.
 const tracked=clips.filter(c=>c.camera_tracking?.enabled&&c.camera_tracking.keyframes?.length>=2).length;
 if($('cameraTracking').checked&&tracked===0)warnings.push('Gemini nie zwróciło punktów śledzenia kamery. Włącz tracking w promptcie i poproś o camera_tracking.keyframes.');
 return{warnings,beatRatio,tracked,cuts:cuts.length};
}
function parsePlan(){if(!videoFile||!audioFile){setStatus('planMessage','Najpierw dodaj film oraz muzykę.','warn');return}try{const p=extractJSON($('planBox').value);let result=validatePlan(p);if(result.errors.length){setStatus('planMessage',result.errors.join(' '),'bad');return}const sync=alignPlanToMusic(p,audioDiagnostics);result=validatePlan(p);if(result.errors.length){setStatus('planMessage','Korekta rytmu utworzyła nieprawidłowy plan: '+result.errors.join(' '),'bad');return}plan=p;plan.project=plan.project||{};plan.project.title=plan.project.title||$('projectName').value;$('projectName').value=plan.project.title;$('resolution').value=String(plan.output.width);$('fps').value=String(plan.output.fps);$('fit').value=plan.output.fit;setExportCanvas(plan.output.width,plan.output.height);previewTime=0;renderClipList();renderTimeline();updateReadyPlan();drawAt(0);let msg='Plan poprawny: '+plan.clips.length+' klipów, '+plan.transitions.length+' przejść, '+formatTime(getDuration())+'.';if(sync.count)msg+=' Dopasowano '+sync.count+' cięć/przejść do rytmu (maks. korekta '+Math.round(sync.maxShift*1000)+' ms).';const quality=assessPlanQuality(plan,audioDiagnostics),tracked=quality.tracked;msg+=' Śledzenie kamery: '+tracked+'/'+plan.clips.length+' ujęć.';if(quality.cuts)msg+=' Cięcia w pobliżu siatki: '+Math.round(quality.beatRatio*100)+'% (informacyjnie, nie jest to ocena jakości).';const allWarnings=[...result.warnings,...quality.warnings];if(allWarnings.length)msg+=' Kontrola jakości: '+allWarnings.join(' ');updateSourceQualitySummary();setStatus('planMessage',msg,allWarnings.length?'warn':'good');$('exportStatus').textContent='Plan gotowy do podglądu i eksportu.';$('stageHint').style.display='none'}catch(e){setStatus('planMessage','Błąd JSON: '+e.message,'bad')}}
$('parsePlanBtn').addEventListener('click',parsePlan);
$('clearPlanBtn').addEventListener('click',()=>{$('planBox').value='';plan=null;renderClipList();renderTimeline();updateReadyPlan();drawPlaceholder('OCZEKIWANIE NA PLAN GEMINI');setStatus('planMessage','Wyczyszczono plan.','')});
function getDuration(){if(!plan?.clips?.length)return 0;return Math.max(Number(plan.output?.duration)||0,...plan.clips.map(c=>Number(c.timeline_end)||0))}
function renderClipList(){const el=$('clipList');if(!plan?.clips?.length){el.innerHTML='<div class="empty">Po wklejeniu planu pojawią się wybrane fragmenty.</div>';return}el.innerHTML='';[...plan.clips].sort((a,b)=>a.timeline_start-b.timeline_start).forEach((c,i)=>{const row=document.createElement('div');row.className='cliprow';const num=document.createElement('div');num.className='clipnum';num.textContent=String(i+1).padStart(2,'0');const middle=document.createElement('div');const title=document.createElement('strong');title.textContent=c.id+' · '+formatTime(c.timeline_start)+'–'+formatTime(c.timeline_end);const sub=document.createElement('small');sub.textContent='Źródło '+formatTime(c.source_start)+' → '+formatTime(c.source_end)+' · '+(c.effects||[]).length+' efektów · '+(c.camera_tracking?.enabled&&c.camera_tracking.keyframes?.length?'TRACK '+c.camera_tracking.keyframes.length+' pkt':'kadr statyczny');middle.append(title,sub);const tag=document.createElement('em');tag.textContent=c.source_start===c.source_end?'FREEZE':c.source_end<c.source_start?'REVERSE':'KLIP';row.append(num,middle,tag);row.addEventListener('click',()=>seekPreview(Number(c.timeline_start)));el.append(row)})}
function renderTimeline(){const host=$('timelineView');if(!plan?.clips?.length){host.innerHTML='<div class="empty">Oś czasu pojawi się tutaj po wczytaniu planu.</div>';return}host.innerHTML='';const duration=getDuration()||1;const list=[...plan.clips].sort((a,b)=>a.timeline_start-b.timeline_start);for(const c of list){const row=document.createElement('div');row.className='tl-row';const label=document.createElement('div');label.className='tl-label';label.textContent=c.id;const track=document.createElement('div');track.className='tl-track';const bar=document.createElement('div');bar.className='tl-clip';bar.style.left=(Math.max(0,c.timeline_start)/duration*100)+'%';bar.style.width=(Math.max(.5,(c.timeline_end-c.timeline_start)/duration*100))+'%';const name=document.createElement('span');name.textContent=formatTime(c.timeline_start)+' '+(c.source_end<c.source_start?'↶':c.source_start===c.source_end?'❄':'▶');bar.append(name);track.append(bar);track.addEventListener('click',e=>{const r=track.getBoundingClientRect();const t=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*duration;seekPreview(t)});row.append(label,track);host.append(row)}$('timelineRuler').innerHTML='<span>0 s</span><span>'+duration.toFixed(1)+' s</span>'}
function updateTimeLabels(){$('timeCurrent').textContent=formatTime(previewTime);$('timeTotal').textContent=formatTime(getDuration());if(!previewPlaying)$('scrubber').value=previewTime}
function easing(t,name='linear'){t=Math.max(0,Math.min(1,t));if(name==='easeIn')return t*t;if(name==='easeOut')return 1-(1-t)*(1-t);if(name==='easeInCubic')return t*t*t;if(name==='easeOutCubic')return 1-Math.pow(1-t,3);if(name==='easeInOut'||name==='easeInOutQuad')return t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;if(name==='smooth')return t*t*(3-2*t);return t}
function getLocal(clip,t){return Math.max(0,Math.min(Number(clip.timeline_end)-Number(clip.timeline_start),t-Number(clip.timeline_start)))}
function integrateSpeedPoints(points,p){const pts=(Array.isArray(points)&&points.length>=2?points:[{at:0,speed:1},{at:1,speed:1}]).map(x=>({at:Math.max(0,Math.min(1,Number(x.at))),speed:Math.max(.05,Math.min(8,Number(x.speed)||1))})).sort((a,b)=>a.at-b.at);if(pts[0].at>0)pts.unshift({at:0,speed:pts[0].speed});if(pts[pts.length-1].at<1)pts.push({at:1,speed:pts[pts.length-1].speed});let totalArea=0;for(let i=0;i<pts.length-1;i++){const a=pts[i],b=pts[i+1];totalArea+=Math.max(0,b.at-a.at)*(a.speed+b.speed)*.5}let partial=0;for(let i=0;i<pts.length-1;i++){const a=pts[i],b=pts[i+1],dx=b.at-a.at;if(dx<=0)continue;if(p>=b.at){partial+=dx*(a.speed+b.speed)*.5;continue}if(p>a.at){const q=Math.max(0,Math.min(1,(p-a.at)/dx)),speedAtP=a.speed+(b.speed-a.speed)*q;partial+=dx*q*(a.speed+speedAtP)*.5}break}return totalArea>0?Math.max(0,Math.min(1,partial/totalArea)):p}
function getSourceTime(clip,t){const dur=Number(clip.timeline_end)-Number(clip.timeline_start);if(dur<=0)return Number(clip.source_start)||0;if(Number(clip.source_start)===Number(clip.source_end))return Number(clip.source_start);let p=Math.max(0,Math.min(1,(t-Number(clip.timeline_start))/dur));const ramp=(clip.effects||[]).find(e=>e.type==='speed_ramp');if(ramp)p=integrateSpeedPoints(ramp.params?.points,p);return Number(clip.source_start)+p*(Number(clip.source_end)-Number(clip.source_start))}
function effectProgress(effect,local,duration){const s=Number.isFinite(Number(effect.start))?Number(effect.start):0,e=Number.isFinite(Number(effect.end))?Number(effect.end):duration;if(local<s||local>e)return null;return Math.max(0,Math.min(1,(local-s)/Math.max(.001,e-s)))}
function findEffect(clip,type,t){const local=getLocal(clip,t),duration=Number(clip.timeline_end)-Number(clip.timeline_start);let found=null;for(const e of (clip.effects||[])){if(e.type===type){const p=effectProgress(e,local,duration);if(p!==null)found={effect:e,p}}}return found}
function transitionBetween(a,b,t){return (plan?.transitions||[]).find(x=>String(x.from_clip)===String(a.id)&&String(x.to_clip)===String(b.id)&&t>=Number(x.start)-1e-6&&t<=Number(x.start)+Number(x.duration)+1e-6)||null}
function getCanvasFitRect(source,w,h,fit){const sw=source.width||source.videoWidth,sh=source.height||source.videoHeight;const scale=fit==='contain'?Math.min(w/sw,h/sh):Math.max(w/sw,h/sh);const dw=sw*scale,dh=sh*scale;return{x:(w-dw)/2,y:(h-dh)/2,w:dw,h:dh}}
function frameKey(t){return Math.max(0,Math.min(Math.max(0,videoDuration-.001),Number(t)||0)).toFixed(3)}
function canvasToBlobSafe(source,type='image/webp',quality=.9){return new Promise((resolve,reject)=>{try{if(source.convertToBlob){source.convertToBlob({type,quality}).then(resolve,reject);return}source.toBlob(blob=>blob?resolve(blob):reject(new Error('Nie udało się skompresować klatki źródłowej.')),type,quality)}catch(e){reject(e)}})}
async function predecodeSourceFrames(frameSchedule){
 if(!videoSink?.canvasesAtTimestamps)throw new Error('Dekoder nie obsługuje szybkiego, uporządkowanego dekodowania klatek.');
 const unique=new Map();for(const frame of frameSchedule)for(const item of frame.active||[]){const t=Number(item.sourceTime);if(Number.isFinite(t)){const key=frameKey(t);unique.set(key,Number(key))}}
 const times=[...unique.values()].sort((a,b)=>a-b);if(!times.length)throw new Error('Plan nie zawiera klatek do wyrenderowania.');
 if(times.length>1800)throw new Error('Plan wymaga '+times.length+' unikalnych klatek źródłowych. Dla telefonu skróć edit lub wybierz 30 FPS.');
 sourceFrameBlobs.clear();sourceFrameBlobBytes=0;frameCache.clear();
 const absolute=times.map(t=>videoFirstTimestamp+t);let index=0,missing=0;
 for await(const wrapped of videoSink.canvasesAtTimestamps(absolute)){
  if(renderCancelled)throw new Error('Renderowanie anulowane podczas przygotowania klatek.');
  const key=frameKey(times[index]);index++;
  if(!wrapped?.canvas){missing++;continue}
  let blob;try{blob=await canvasToBlobSafe(wrapped.canvas,'image/webp',.9)}catch{blob=await canvasToBlobSafe(wrapped.canvas,'image/jpeg',.92)}
  sourceFrameBlobBytes+=blob.size;sourceFrameBlobs.set(key,blob);
  if(sourceFrameBlobBytes>SOURCE_CACHE_BUDGET)throw new Error('Bufor klatek przekroczył 120 MB. Skróć edit, użyj 720p/30 FPS lub mniej ujęć.');
  if(index%12===0){updateProgress(.025+.12*index/times.length,'Przygotowuję źródłowe klatki: '+index+'/'+times.length+' · '+fmtSize(sourceFrameBlobBytes));await sleep(0)}
 }
 if(missing>Math.max(2,Math.floor(times.length*.02)))throw new Error('Dekoder nie zwrócił '+missing+' z '+times.length+' wymaganych klatek. Spróbuj przekonwertować źródło do MP4 H.264.');
 if(index!==times.length)throw new Error('Niekompletne przygotowanie klatek ('+index+'/'+times.length+').');
 updateProgress(.15,'Klatki przygotowane: '+times.length+' unikalnych obrazów · '+fmtSize(sourceFrameBlobBytes));
 return{count:times.length,bytes:sourceFrameBlobBytes};
}
async function getSourceCanvas(sourceTime){
 if(!videoSink)throw new Error('Dekoder filmu nie jest gotowy.');const key=frameKey(sourceTime);
 if(frameCache.has(key)){const val=frameCache.get(key);frameCache.delete(key);frameCache.set(key,val);return val}
 let frame=null;const blob=sourceFrameBlobs.get(key);
 if(blob&&typeof createImageBitmap==='function'){frame=await createImageBitmap(blob)}
 else{const wrapped=await videoSink.getCanvas(videoFirstTimestamp+Number(key));if(!wrapped?.canvas)throw new Error('Nie udało się pobrać klatki źródłowej '+formatTime(sourceTime));const source=wrapped.canvas;const clone=document.createElement('canvas');clone.width=source.width||source.videoWidth;clone.height=source.height||source.videoHeight;clone.getContext('2d',{alpha:false}).drawImage(source,0,0,clone.width,clone.height);frame=clone}
 frameCache.set(key,frame);while(frameCache.size>CACHE_LIMIT){const first=frameCache.keys().next().value,old=frameCache.get(first);frameCache.delete(first);if(old&&typeof old.close==='function')old.close()}return frame;
}
function clearSourceCaches(){for(const value of frameCache.values())if(value&&typeof value.close==='function')value.close();frameCache.clear();sourceFrameBlobs.clear();sourceFrameBlobBytes=0}
function transitionTransforms(type,p,side,w,h,params={}){const sign=side==='out'?-1:1,amp=Math.max(.2,Math.min(1.5,Number(params.amount)||.8));if(type==='whip_left')return{x:(side==='out'?-p:(1-p))*w*amp,y:0,scale:1+Math.sin(Math.PI*p)*.07,rotation:0,alpha:1};if(type==='whip_right')return{x:(side==='out'?p:-(1-p))*w*amp,y:0,scale:1+Math.sin(Math.PI*p)*.07,rotation:0,alpha:1};if(type==='whip_up')return{x:0,y:(side==='out'?-p:(1-p))*h*amp,scale:1+Math.sin(Math.PI*p)*.05,rotation:0,alpha:1};if(type==='whip_down')return{x:0,y:(side==='out'?p:-(1-p))*h*amp,scale:1+Math.sin(Math.PI*p)*.05,rotation:0,alpha:1};if(type==='zoom')return{x:0,y:0,scale:side==='out'?1+.42*p:.58+.42*p,rotation:0,alpha:side==='out'?1-p:p};if(type==='spin')return{x:0,y:0,scale:side==='out'?1+.25*p:.75+.25*p,rotation:(side==='out'?-1:1)*(side==='out'?p:1-p)*.42,alpha:side==='out'?1-p:p};return{x:0,y:0,scale:1,rotation:0,alpha:side==='out'?1-p:p}}
function cameraTrackingAt(clip,sourceTime){
 const tr=clip.camera_tracking;if(!tr||tr.enabled===false||!Array.isArray(tr.keyframes)||tr.keyframes.length<2)return null;
 const keys=tr.keyframes.map(k=>({time:Number(k.source_time),x:Number(k.x),y:Number(k.y),zoom:Number(k.zoom)||1.15,confidence:Number(k.confidence??1)})).filter(k=>[k.time,k.x,k.y,k.zoom].every(Number.isFinite)).sort((a,b)=>a.time-b.time);
 if(keys.length<2)return null;let i=0;while(i<keys.length-2&&sourceTime>keys[i+1].time)i++;
 const a=keys[i],b=keys[i+1],p0=keys[Math.max(0,i-1)],p3=keys[Math.min(keys.length-1,i+2)],q=b.time===a.time?0:Math.max(0,Math.min(1,(sourceTime-a.time)/(b.time-a.time)));
 const catmull=(v0,v1,v2,v3,t)=>{const t2=t*t,t3=t2*t;return .5*((2*v1)+(-v0+v2)*t+(2*v0-5*v1+4*v2-v3)*t2+(-v0+3*v1-3*v2+v3)*t3)};
 const smoothValue=k=>{const val=catmull(p0[k],a[k],b[k],p3[k],q);const pad=k==='zoom'?.12:.035;return Math.max(Math.min(a[k],b[k])-pad,Math.min(Math.max(a[k],b[k])+pad,val))};
 const conf=Math.max(0,Math.min(1,a.confidence+(b.confidence-a.confidence)*q)),reliability=Math.max(0,Math.min(1,(conf-.2)/.65)),anchor=tr.screen_anchor||{x:.5,y:.43};
 const targetX=.5+(smoothValue('x')-.5)*reliability,targetY=.5+(smoothValue('y')-.5)*reliability,zoom=1+(smoothValue('zoom')-1)*reliability;
 return{x:Math.max(.02,Math.min(.98,targetX)),y:Math.max(.02,Math.min(.98,targetY)),zoom:Math.max(1,Math.min(2.6,zoom)),confidence:conf,anchorX:Math.max(.1,Math.min(.9,Number(anchor.x)||.5)),anchorY:Math.max(.1,Math.min(.9,Number(anchor.y)||.43))};
}
function drawOneFrame(source,clip,t,alpha=1,transitionMod=null,sourceTime=null){
 const w=canvas.width,h=canvas.height,local=getLocal(clip,t),dur=Number(clip.timeline_end)-Number(clip.timeline_start);let scale=1,x=0,y=0,rot=0,blur=0,sat=1,gray=0,contrast=1,brightness=1,glitch=0,flash=0,vignette=0;
 const zoom=findEffect(clip,'zoom',t);if(zoom){const q=easing(zoom.p,zoom.effect.params?.easing||'easeOutCubic');scale=Number(zoom.effect.params?.from??1)+(Number(zoom.effect.params?.to??1)-Number(zoom.effect.params?.from??1))*q}
 const shake=findEffect(clip,'shake',t);if(shake){const env=Math.sin(Math.PI*shake.p),intensity=Math.max(0,Math.min(60,Number(shake.effect.params?.intensity)||10))*env,frequency=Math.max(8,Number(shake.effect.params?.frequency)||34);x+=Math.sin(t*frequency*2.7+clip.id.length)*intensity;y+=Math.cos(t*frequency*2.1+clip.id.length)*intensity*.78}
 const b=findEffect(clip,'blur',t);if(b)blur=Math.max(0,Math.min(24,Number(b.effect.params?.amount)||5))*Math.sin(Math.PI*b.p);const s=findEffect(clip,'saturation',t);if(s)sat=Math.max(0,Math.min(3,Number(s.effect.params?.amount)||1.5));const m=findEffect(clip,'monochrome',t);if(m){const gv=Number(m.effect.params?.amount);gray=Math.max(0,Math.min(1,Number.isFinite(gv)?gv:1))}const c=findEffect(clip,'contrast',t);if(c)contrast=Math.max(.3,Math.min(3,Number(c.effect.params?.amount)||1.2));const br=findEffect(clip,'brightness',t);if(br)brightness=Math.max(.2,Math.min(2.5,Number(br.effect.params?.amount)||1.1));const g=findEffect(clip,'glitch',t);if(g)glitch=Math.max(0,Math.min(40,Number(g.effect.params?.amount)||10))*Math.sin(Math.PI*g.p);const f=findEffect(clip,'flash',t);if(f)flash=Math.max(0,Math.min(1,Number(f.effect.params?.opacity)||.65))*Math.sin(Math.PI*f.p);const v=findEffect(clip,'vignette',t);if(v)vignette=Math.max(0,Math.min(.9,Number(v.effect.params?.amount)||.55));const r=findEffect(clip,'rotate',t);if(r){const p=easing(r.p,r.effect.params?.easing||'easeInOut'),rf=Number(r.effect.params?.from)||0,rt=Number(r.effect.params?.to)||0;rot=rf+(rt-rf)*p}
 if(transitionMod){x+=transitionMod.x||0;y+=transitionMod.y||0;scale*=transitionMod.scale||1;rot+=transitionMod.rotation||0;glitch=Math.max(glitch,transitionMod.glitch||0)}
 const sw=source.width||source.videoWidth,sh=source.height||source.videoHeight,tracking=cameraTrackingAt(clip,Number.isFinite(sourceTime)?sourceTime:getSourceTime(clip,t));let rect=getCanvasFitRect(source,w,h,tracking?'cover':(clip.fit||plan?.output?.fit||$('fit').value));
 if(tracking&&sw&&sh){const base=Math.max(w/sw,h/sh),z=tracking.zoom,dw=sw*base*z,dh=sh*base*z;let dx=tracking.anchorX*w-tracking.x*dw,dy=tracking.anchorY*h-tracking.y*dh;dx=Math.max(w-dw,Math.min(0,dx));dy=Math.max(h-dh,Math.min(0,dy));rect={x:dx,y:dy,w:dw,h:dh}}
 ctx.save();ctx.globalAlpha=Math.max(0,Math.min(1,alpha*(transitionMod?.alpha??1)));ctx.translate(w/2+x,h/2+y);ctx.rotate(rot);ctx.scale(scale,scale);ctx.translate(-w/2,-h/2);ctx.filter=`blur(${blur.toFixed(2)}px) saturate(${sat.toFixed(2)}) grayscale(${gray.toFixed(2)}) contrast(${contrast.toFixed(2)}) brightness(${brightness.toFixed(2)})`;ctx.drawImage(source,rect.x,rect.y,rect.w,rect.h);ctx.filter='none';if(glitch>.5){const baseAlpha=ctx.globalAlpha;ctx.globalCompositeOperation='screen';ctx.globalAlpha=baseAlpha*Math.min(.55,glitch/30);ctx.filter='sepia(1) saturate(8) hue-rotate(285deg) contrast(1.25)';ctx.drawImage(source,rect.x+glitch,rect.y,rect.w,rect.h);ctx.filter='sepia(1) saturate(8) hue-rotate(145deg) contrast(1.25)';ctx.drawImage(source,rect.x-glitch,rect.y,rect.w,rect.h);ctx.filter='none';ctx.globalAlpha=baseAlpha;ctx.globalCompositeOperation='source-over'}ctx.restore();
 if(vignette){const grad=ctx.createRadialGradient(w/2,h/2,Math.min(w,h)*.15,w/2,h/2,Math.max(w,h)*.72);grad.addColorStop(0,'rgba(0,0,0,0)');grad.addColorStop(1,'rgba(0,0,0,'+vignette+')');ctx.fillStyle=grad;ctx.fillRect(0,0,w,h)}if(flash){ctx.save();ctx.globalAlpha=flash;ctx.fillStyle=f.effect.params?.color||'#fff';ctx.fillRect(0,0,w,h);ctx.restore()}
}
function compileTimeline(fps,duration){const totalFrames=Math.ceil(duration*fps),sorted=[...plan.clips].sort((a,b)=>(Number(a.layer)||0)-(Number(b.layer)||0)||Number(a.timeline_start)-Number(b.timeline_start)),schedule=new Array(totalFrames);for(let i=0;i<totalFrames;i++){const t=Math.min(duration-1e-6,i/fps),active=sorted.filter(c=>Number(c.timeline_start)<=t+1e-6&&Number(c.timeline_end)>t-1e-6).map(clip=>({clip,sourceTime:getSourceTime(clip,t)}));if(active.length>2)throw new Error('Kompilator osi czasu wykrył więcej niż dwie aktywne warstwy w klatce '+i+'.');const tr=active.length===2?(transitionBetween(active[0].clip,active[1].clip,t)||transitionBetween(active[1].clip,active[0].clip,t)):null;schedule[i]={t,active,transition:tr};}return schedule}
async function composeFrameAt(t,instruction=null,drawToken=null){const isStale=()=>drawToken!==null&&drawToken!==previewToken;const w=canvas.width,h=canvas.height;ctx.fillStyle='#05070b';ctx.fillRect(0,0,w,h);if(!plan?.clips?.length)return;const frame=instruction||{t,active:plan.clips.filter(c=>Number(c.timeline_start)<=t+1e-6&&Number(c.timeline_end)>t-1e-6).sort((a,b)=>(Number(a.layer)||0)-(Number(b.layer)||0)||Number(a.timeline_start)-Number(b.timeline_start)).map(clip=>({clip,sourceTime:getSourceTime(clip,t)}))};const active=frame.active;if(!active.length)return;if(active.length===1){const {clip,sourceTime}=active[0],source=await getSourceCanvas(sourceTime);if(isStale())return;drawOneFrame(source,clip,t,1,null,sourceTime);return}if(active.length>2)throw new Error('Kompozytor obsługuje maksymalnie dwie aktywne warstwy.');const aEntry=active[0],bEntry=active[1],a=aEntry.clip,b=bEntry.clip,tr=frame.transition||transitionBetween(a,b,t)||transitionBetween(b,a,t);let p=0,type='crossfade',outEntry=aEntry,inEntry=bEntry;if(tr){type=tr.type;outEntry=String(tr.from_clip)===String(a.id)?aEntry:bEntry;inEntry=outEntry===aEntry?bEntry:aEntry;p=easing((t-Number(tr.start))/Number(tr.duration),tr.params?.easing||'easeInOut')}else{const st=Math.max(Number(a.timeline_start),Number(b.timeline_start)),en=Math.min(Number(a.timeline_end),Number(b.timeline_end));p=easing((t-st)/Math.max(.001,en-st),'easeInOut')}const outClip=outEntry.clip,inClip=inEntry.clip;const [outSource,inSource]=await Promise.all([getSourceCanvas(outEntry.sourceTime),getSourceCanvas(inEntry.sourceTime)]);if(isStale())return;const modOut=transitionTransforms(type,p,'out',w,h,tr?.params||{}),modIn=transitionTransforms(type,p,'in',w,h,tr?.params||{});if(type==='glitch'){modOut.glitch=(1-p)*Math.max(3,Number(tr?.params?.amount)||14);modIn.glitch=p*Math.max(3,Number(tr?.params?.amount)||14);modIn.x+=(p<.5?1:-1)*Math.sin(p*Math.PI*18)*3}else if(type==='flash'){modOut.alpha=1-p;modIn.alpha=p}else if(type==='crossfade'){modOut.alpha=1-p;modIn.alpha=p}drawOneFrame(outSource,outClip,t,1,modOut,outEntry.sourceTime);drawOneFrame(inSource,inClip,t,1,modIn,inEntry.sourceTime);if(type==='flash'){const opacity=(Number(tr?.params?.opacity)||.7)*Math.sin(Math.PI*p);ctx.save();ctx.globalAlpha=opacity;ctx.fillStyle=tr?.params?.color||'#fff';ctx.fillRect(0,0,w,h);ctx.restore()}}
function drawTrackingReticle(){
 if(!$('cameraTracking').checked||!plan?.clips?.length)return;
 const active=plan.clips.filter(c=>Number(c.timeline_start)<=previewTime+1e-6&&Number(c.timeline_end)>previewTime-1e-6).sort((a,b)=>(Number(b.layer)||0)-(Number(a.layer)||0)||Number(b.timeline_start)-Number(a.timeline_start));
 const clip=active.find(c=>c.camera_tracking?.enabled&&c.camera_tracking.keyframes?.length>=2);if(!clip)return;
 const tr=clip.camera_tracking,anchor=tr.screen_anchor||{x:.5,y:.43},x=Math.max(0,Math.min(1,Number(anchor.x)||.5))*canvas.width,y=Math.max(0,Math.min(1,Number(anchor.y)||.43))*canvas.height,r=Math.max(9,canvas.width*.018);
 ctx.save();ctx.lineWidth=Math.max(2,canvas.width/360);ctx.strokeStyle='#69e0cf';ctx.fillStyle='#69e0cf';ctx.shadowColor='#071c1a';ctx.shadowBlur=canvas.width*.012;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.stroke();ctx.beginPath();ctx.moveTo(x-r*1.7,y);ctx.lineTo(x-r*.55,y);ctx.moveTo(x+r*.55,y);ctx.lineTo(x+r*1.7,y);ctx.moveTo(x,y-r*1.7);ctx.lineTo(x,y-r*.55);ctx.moveTo(x,y+r*.55);ctx.lineTo(x,y+r*1.7);ctx.stroke();ctx.beginPath();ctx.arc(x,y,Math.max(2,r*.18),0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;ctx.font='bold '+Math.max(10,canvas.width*.017)+'px system-ui';ctx.textAlign='left';ctx.fillText('TRACK · '+String(tr.target||'OBIEKT').toUpperCase(),Math.min(canvas.width-90,x+r*2),Math.max(14,y-r*1.8));ctx.restore();
}
async function drawAt(t){const token=++previewToken;try{await composeFrameAt(t,null,token);if(token!==previewToken)return;previewTime=t;drawTrackingReticle();updateTimeLabels();$('stageHint').style.display='none'}catch(e){if(token===previewToken)setStatus('planMessage','Podgląd: '+e.message,'bad')}}
function stopPreview(){previewToken++;previewPlaying=false;cancelAnimationFrame(previewRaf);musicAudio.pause();$('playBtn').textContent='▶ Odtwórz';previewDrawBusy=false;}
async function seekPreview(t){if(!plan)return;stopPreview();previewTime=Math.max(0,Math.min(getDuration(),t));$('scrubber').value=previewTime;updateTimeLabels();await drawAt(previewTime)}
$('scrubber').addEventListener('input',e=>seekPreview(Number(e.target.value)));
async function startPreview(){if(!plan||!videoSink)return;try{stopPreview();previewPlaying=true;previewStartTime=previewTime;previewStartClock=performance.now();const musicTime=Math.max(0,Number(plan.music?.source_start||0)+Number(plan.music?.offset||0)+previewTime);if(audioFile){musicAudio.volume=Math.max(0,Math.min(1,Number(plan.music?.volume??.95)));musicAudio.currentTime=Math.min(Math.max(0,musicTime),Math.max(0,audioDuration-.05));await musicAudio.play().catch(()=>{})}$('playBtn').textContent='Ⅱ Pauza';const tick=async now=>{if(!previewPlaying)return;const t=previewStartTime+(now-previewStartClock)/1000;if(audioFile){const expected=Math.max(0,Number(plan.music?.source_start||0)+Number(plan.music?.offset||0)+t);if(!musicAudio.paused&&Math.abs(musicAudio.currentTime-expected)>.16){try{musicAudio.currentTime=Math.min(expected,Math.max(0,audioDuration-.05))}catch{}}}if(t>=getDuration()){previewTime=getDuration();previewPlaying=false;musicAudio.pause();$('playBtn').textContent='▶ Odtwórz';await drawAt(previewTime);return}previewTime=t;$('scrubber').value=t;updateTimeLabels();if(!previewDrawBusy){previewDrawBusy=true;try{await composeFrameAt(t,null,previewToken);drawTrackingReticle();$('stageHint').style.display='none'}catch(e){stopPreview();setStatus('planMessage','Podgląd: '+e.message,'bad')}finally{previewDrawBusy=false}}previewRaf=requestAnimationFrame(tick)};previewRaf=requestAnimationFrame(tick)}catch(e){stopPreview();setStatus('planMessage',e.message,'bad')}}
$('playBtn').addEventListener('click',()=>{if(!plan){setStatus('planMessage','Najpierw wczytaj plan Gemini.','warn');return}if(previewPlaying)stopPreview();else startPreview()});$('stopBtn').addEventListener('click',()=>{stopPreview();seekPreview(0)});$('toStartBtn').addEventListener('click',()=>seekPreview(0));
function setExportCanvas(width=Number($('resolution').value),height=null){const w=Number(width)||720;canvas.width=w;canvas.height=Number(height)||Math.round(w*16/9);configureCanvasQuality()}$('resolution').addEventListener('change',()=>{if(plan){plan.output.width=Number($('resolution').value);plan.output.height=Math.round(plan.output.width*16/9)}setExportCanvas();if(plan)drawAt(previewTime)});$('fps').addEventListener('change',()=>{if(plan)plan.output.fps=Number($('fps').value)});$('fit').addEventListener('change',()=>{if(plan){plan.output.fit=$('fit').value;drawAt(previewTime)}});
function makeAudioSegment(buffer,start,duration,volume,sourceEnd){const sr=buffer.sampleRate,channels=Math.min(2,buffer.numberOfChannels),length=Math.max(1,Math.ceil(duration*sr));let out;if(typeof AudioBuffer!=='undefined'){out=new AudioBuffer({numberOfChannels:channels,length,sampleRate:sr})}else{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw new Error('Nie można utworzyć ścieżki audio w tej przeglądarce.');const ac=new AC();out=ac.createBuffer(channels,length,sr);ac.close().catch(()=>{})}const offset=Math.max(0,Math.floor(start*sr)),requested=Math.max(0,Math.min(duration,Number.isFinite(sourceEnd)?sourceEnd-start:duration)),copyFrames=Math.max(0,Math.min(length,Math.floor(requested*sr)));for(let c=0;c<channels;c++){const src=buffer.getChannelData(Math.min(c,buffer.numberOfChannels-1)),dst=out.getChannelData(c),available=Math.max(0,Math.min(copyFrames,src.length-offset));for(let i=0;i<available;i++)dst[i]=src[offset+i]*volume}return out}
async function probeCodec(format,width,height,fps,sampleRate=48000){if(typeof VideoEncoder==='undefined'||typeof AudioEncoder==='undefined')return null;const candidates=format==='mp4'?[{format:'mp4',video:'avc',audio:'aac',vc:'avc1.42E01E',ac:'mp4a.40.2'}]:[{format:'webm',video:'vp8',audio:'opus',vc:'vp8',ac:'opus'}];for(const c of candidates){try{const [v,a]=await Promise.all([VideoEncoder.isConfigSupported({codec:c.vc,width,height,bitrate:format==='mp4'?8500000:7000000,framerate:fps}),AudioEncoder.isConfigSupported({codec:c.ac,sampleRate,numberOfChannels:2,bitrate:160000})]);if(v.supported&&a.supported)return c}catch(e){}}return null}
function updateProgress(p,label){$('progressFill').style.width=(Math.max(0,Math.min(1,p))*100).toFixed(1)+'%';if(label)$('exportStatus').textContent=label}
async function encodeTimeline(lib,codec,width,height,fps,duration,frameCount,audioSegment,frameSchedule){
 const ext=codec.format,target=new lib.BufferTarget(),format=ext==='mp4'?new lib.Mp4OutputFormat({fastStart:false}):new lib.WebMOutputFormat(),output=new lib.Output({format,target});
 const videoBitrate=width>=1080?14000000:8500000;
 const videoSource=new lib.CanvasSource(canvas,{codec:codec.video,quality:new lib.Quality({bitrate:videoBitrate})});
 const audioSource=new lib.AudioBufferSource({codec:codec.audio,quality:new lib.Quality({bitrate:192000})});let stage='output setup',started=performance.now();
 try{
  output.addVideoTrack(videoSource,{frameRate:fps});output.addAudioTrack(audioSource);output.setMetadataTags({title:$('projectName').value||'EDIT STUDIO',artist:'EDIT STUDIO'});
  stage='output start';await output.start();stage='audio encoding';await audioSource.add(audioSegment);audioSource.close();const frameDur=1/fps;
  for(let i=0;i<frameCount;i++){
   if(renderCancelled)throw new Error('Renderowanie anulowane.');const t=Math.min(duration-1e-6,i*frameDur);stage='frame composition';await composeFrameAt(t,frameSchedule[i]);stage='video encoding';await videoSource.add(i*frameDur,Math.min(frameDur,duration-i*frameDur),{keyFrame:i%(fps*2)===0});
   if(i%6===0){const pct=(i+1)/frameCount;const elapsed=(performance.now()-started)/1000,rate=(i+1)/Math.max(.001,elapsed);updateProgress(.15+.83*pct,'Render '+ext.toUpperCase()+': '+(i+1)+'/'+frameCount+' klatek · '+rate.toFixed(1)+' kl./s · '+formatTime(t)+'/'+formatTime(duration));await sleep(0)}
  }
  stage='finalize';videoSource.close();updateProgress(.985,'Finalizuję plik '+ext.toUpperCase()+'…');await output.finalize();const buffer=target.buffer;if(!buffer||!buffer.byteLength)throw new Error('Enkoder nie zwrócił żadnych danych.');return{buffer,ext,mime:ext==='mp4'?'video/mp4':'video/webm',renderSeconds:(performance.now()-started)/1000};
 }catch(error){try{await output.cancel()}catch{}error.renderStage=stage;throw error}
}
async function startExport(){
 if(rendering)return;const exportStarted=performance.now();
 if(!plan||!videoFile||!audioFile||!videoSink){setStatus('exportStatus','Dodaj film, muzykę i wczytaj plan.','warn');return}
 stopPreview();rendering=true;renderCancelled=false;$('exportBtn').disabled=true;$('cancelExportBtn').disabled=false;$('exportBtn').textContent='PRZYGOTOWANIE…';$('downloadBox').style.display='none';updateProgress(0,'Przygotowuję silnik i enkoder…');
 try{
  const lib=await ensureMediabunny();
  const fps=Number(plan.output?.fps)||Number($('fps').value),width=Number(plan.output?.width)||Number($('resolution').value),height=Math.round(width*16/9),duration=getDuration(),frameCount=Math.ceil(duration*fps);
  if(!duration||duration>90)throw new Error('Długość projektu musi wynosić od 0 do 90 sekund. Dla telefonu zalecam 10–25 sekund.');
  if(frameCount>5400)throw new Error('Projekt ma zbyt dużo klatek dla bezpiecznego eksportu mobilnego.');
  const estimateVideoBitrate=getExportVideoBitrate(width,fps,'mp4');
  const estimatedMB=duration*(estimateVideoBitrate+getExportAudioBitrate('mp4'))/8/1000000;
  if(estimatedMB>120)throw new Error('Szacowany plik przekracza 120 MB ('+estimatedMB.toFixed(1)+' MB). Wybierz 720p/30 FPS albo skróć edit.');
  $('resolution').value=String(width);$('fps').value=String(fps);setExportCanvas(width,height);
  updateProgress(.01,'Kompiluję oś czasu…');const frameSchedule=compileTimeline(fps,duration);
  updateProgress(.02,'Analizuję wybrany fragment muzyki…');const decoded=decodedAudioCache||await decodeAudioFile(audioFile);decodedAudioCache=decoded;
  const musicStart=Math.max(0,(Number(plan.music?.source_start)||0)+(Number(plan.music?.offset)||0));
  const requestedMusicEnd=Number.isFinite(Number(plan.music?.source_end))?Number(plan.music.source_end):musicStart+duration;
  const volume=Math.max(0,Math.min(1,Number(plan.music?.volume??.95)));
  const audioSegment=makeAudioSegment(decoded,musicStart,duration,volume,requestedMusicEnd);
  const candidates=[];
  const mp4=await probeCodec('mp4',width,height,fps,decoded.sampleRate);if(mp4)candidates.push(mp4);
  const webm=await probeCodec('webm',width,height,fps,decoded.sampleRate);if(webm)candidates.push(webm);
  if(!candidates.length)throw new Error('Urządzenie nie udostępnia obsługiwanego enkodera WebCodecs dla MP4 ani WebM. Zaktualizuj Chrome i sprawdź „Sprawdź urządzenie i silnik”.');
  updateProgress(.025,'Dekoduję klatki źródłowe w kolejności czasowej…');const predecoded=await predecodeSourceFrames(frameSchedule);
  let result=null,lastError=null;
  for(let i=0;i<candidates.length;i++){
   const candidate=candidates[i];
   try{updateProgress(.02,'Uruchamiam koder '+candidate.format.toUpperCase()+'…');result=await encodeTimeline(lib,candidate,width,height,fps,duration,frameCount,audioSegment,frameSchedule);break}
   catch(err){lastError=err;console.error('Encoder attempt failed',candidate.format,err);const canFallback=candidate.format==='mp4'&&candidates.some(x=>x.format==='webm')&&err.renderStage!=='frame decoding'&&!renderCancelled;if(!canFallback)throw err;setStatus('exportStatus','MP4 nie uruchomił się poprawnie. Ponawiam render w WebM.','warn');await sleep(150)}
  }
  if(!result)throw lastError||new Error('Nie udało się utworzyć pliku.');result.totalSeconds=(performance.now()-exportStarted)/1000;
  if(outputBlobUrl)URL.revokeObjectURL(outputBlobUrl);const blob=new Blob([result.buffer],{type:result.mime});outputBlobUrl=URL.createObjectURL(blob);
  $('downloadLink').href=outputBlobUrl;$('downloadLink').download=safeName($('projectName').value)+'.'+result.ext;
  $('downloadInfo').textContent=fmtSize(blob.size)+' · '+result.mime+' · '+formatTime(duration)+' · '+frameCount+' klatek';$('downloadBox').style.display='block';
  updateProgress(1,'Gotowe. '+frameCount+' klatek zakodowano. Render trwał '+(result.totalSeconds||result.renderSeconds||0).toFixed(1)+' s.');setStatus('planMessage','Eksport zakończony: '+result.ext.toUpperCase()+', '+frameCount+' klatek, '+predecoded.count+' przygotowanych klatek źródłowych, '+(result.totalSeconds||result.renderSeconds||0).toFixed(1)+' s całkowitego renderowania. Sprawdź cały film i dźwięk przed publikacją.','good');
 }catch(e){setStatus('exportStatus','Nie udało się wyeksportować filmu: '+e.message+(e.renderStage?' [etap: '+e.renderStage+']':''),'bad');console.error(e)}
 finally{clearSourceCaches();rendering=false;$('exportBtn').disabled=!(plan&&videoSink&&audioFile);$('exportBtn').textContent='▶ GENERUJ GOTOWY EDIT';$('cancelExportBtn').disabled=true}
}
$('cancelExportBtn').addEventListener('click',()=>{if(rendering){renderCancelled=true;$('cancelExportBtn').disabled=true;setStatus('exportStatus','Przerywanie renderowania…','warn')}});
$('exportBtn').addEventListener('click',startExport);
$('saveProjectBtn').addEventListener('click',()=>{
 if(!plan){setStatus('exportStatus','Najpierw wczytaj i zatwierdź plan montażu.','warn');return}
 try{
  const arr=JSON.parse(localStorage.getItem('editStudioProjectsV3')||'[]');
  let projectPlan=plan;
  if(typeof canonicalPlan!=='undefined'&&canonicalPlan)projectPlan=canonicalPlan;
  projectPlan=JSON.parse(JSON.stringify(projectPlan));
  const name=$('projectName').value.trim()||'Bez nazwy';
  const date=new Date().toISOString();
  let updated=false;
  if(activeSavedProjectId!==null){
   const index=arr.findIndex(item=>String(item.id)===String(activeSavedProjectId));
   if(index>=0){arr[index]={...arr[index],name,date,plan:projectPlan};updated=true;}
  }
  if(!updated){activeSavedProjectId=Date.now();arr.unshift({id:activeSavedProjectId,name,date,plan:projectPlan});}
  localStorage.setItem('editStudioProjectsV3',JSON.stringify(arr.slice(0,30)));
  $('saveProjectBtn').textContent=updated?'Zapisz zmiany':'Zapisz plan';
  renderSavedProjects();
  setStatus('exportStatus',updated?'Zapisano zmiany w tym samym projekcie.':'Zapisano nowy projekt.','good');
 }catch(e){setStatus('exportStatus','Nie udało się zapisać projektu: '+e.message,'bad')}
});
$('downloadProjectBtn').addEventListener('click',()=>{if(!plan){setStatus('exportStatus','Brak planu do eksportu.','warn');return}downloadBlob(new Blob([JSON.stringify(plan,null,2)],{type:'application/json'}),safeName($('projectName').value)+'-plan.json')});$('exportPlanBtn').addEventListener('click',()=>$('downloadProjectBtn').click());
function downloadBlob(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}
function renderSavedProjects(){
 let arr=[];try{arr=JSON.parse(localStorage.getItem('editStudioProjectsV3')||'[]')}catch{}
 const host=$('savedProjects');host.replaceChildren();
 if(!arr.length){host.innerHTML='<div class="empty">Nie ma jeszcze zapisanych projektów.</div>';return}
 arr.forEach(item=>{
  const row=document.createElement('div');row.className='projectrow';
  const info=document.createElement('div');
  const title=document.createElement('strong');title.textContent=item.name||'Bez nazwy';
  const meta=document.createElement('small');
  const savedPlan=item.plan?.render_plan||item.plan;
  const clipCount=savedPlan?.clips?.length||0;
  meta.textContent=(item.date?new Date(item.date).toLocaleString('pl-PL'):'Zapisany projekt')+' · '+clipCount+' ujęć';
  info.append(title,meta);
  const actions=document.createElement('div');actions.className='actions';
  const load=document.createElement('button');load.className='btn';load.textContent='Edytuj';
  load.addEventListener('click',async()=>{
   activeSavedProjectId=item.id;
   $('saveProjectBtn').textContent='Zapisz zmiany';
   $('projectName').value=item.name||'EDIT STUDIO';
   let sourcePlan=JSON.parse(JSON.stringify(item.plan||{}));
   if(sourcePlan?.clips&&sourcePlan?.output&&!sourcePlan?.render_plan){
    sourcePlan={schema:'edit-studio-plan',version:5,render_plan:sourcePlan};
   }
   $('planBox').value=JSON.stringify(sourcePlan,null,2);
   switchTab('studio');
   if(videoReady&&audioReady&&videoSink){
    try{await parsePlan();setStatus('planMessage','Projekt wczytany do edycji. Zmień JSON i kliknij „Wczytaj plan Gemini”, a potem „Zapisz zmiany”.','good');}
    catch(error){setStatus('planMessage','Projekt wczytano do pola edycji, ale nie udało się go skompilować: '+(error.message||error),'warn');}
   }else{
    setStatus('planMessage','Plan wczytano do edycji. Wybierz film i muzykę, a następnie kliknij „Wczytaj plan Gemini”. Pliki zapisane lokalnie zostaną przywrócone automatycznie.','warn');
   }
  });
  const del=document.createElement('button');del.className='btn ghost';del.textContent='Usuń';
  del.addEventListener('click',()=>{
   const next=arr.filter(x=>String(x.id)!==String(item.id));
   localStorage.setItem('editStudioProjectsV3',JSON.stringify(next));
   if(String(activeSavedProjectId)===String(item.id)){activeSavedProjectId=null;$('saveProjectBtn').textContent='Zapisz plan';}
   renderSavedProjects();
  });
  actions.append(load,del);row.append(info,actions);host.append(row);
 });
}

window.EDIT_STUDIO_RESET_ALL = async function(){
 if(rendering){
  renderCancelled=true;
  $('exportStatus').textContent='Kończę anulowanie eksportu przed czyszczeniem projektu…';
  const until=Date.now()+30000;
  while(rendering&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,80));
  if(rendering)throw new Error('Eksport nadal pracuje. Poczekaj, aż się zatrzyma, i ponów czyszczenie.');
 }
 try{if(typeof window.stopPreview==='function')window.stopPreview();}catch(_){}
 try{musicAudio.pause();}catch(_){}
 const disposed=new Set();
 for(const source of tileSourceAssets.values()){
  if(source?.input&&!disposed.has(source.input)){try{source.input.dispose?.()}catch(_){}disposed.add(source.input);}
 }
 if(mediaInput&&!disposed.has(mediaInput)){try{mediaInput.dispose?.()}catch(_){}}
 tileSourceAssets.clear();tileSourceGeneration++;
 if(typeof clearSourceCaches==='function')clearSourceCaches();
 if(window.EDIT_STUDIO_V5_RESET)window.EDIT_STUDIO_V5_RESET();
 if(videoUrl)URL.revokeObjectURL(videoUrl);
 if(audioUrl)URL.revokeObjectURL(audioUrl);
 if(outputBlobUrl)URL.revokeObjectURL(outputBlobUrl);
 videoUrl=null;audioUrl=null;outputBlobUrl=null;
 videoFile=null;audioFile=null;referenceVideoFile=null;
 mediaInput=null;videoTrack=null;videoSink=null;
 videoDuration=0;audioDuration=0;videoFirstTimestamp=0;
 videoReady=false;audioReady=false;
 sourceVideoWidth=0;sourceVideoHeight=0;sourceVideoFps=0;sourceVideoBitrate=0;sourceVideoStatsEstimated=false;
 audioDiagnostics=null;decodedAudioCache=null;
 generatedPromptText='';generatedPromptSignature='';
 activeSavedProjectId=null;plan=null;previewTime=0;previewPlaying=false;renderCancelled=false;
 for(const id of ['videoInput','audioInput','referenceVideoInput','tileSourcesInput'])if($(id))$(id).value='';
 for(const id of ['videoName','audioName','referenceVideoName'])if($(id))$(id).textContent=id==='videoName'?'Nie wybrano filmu':id==='audioName'?'Nie wybrano muzyki':'Nie wybrano filmu referencyjnego';
 for(const id of ['videoBox','audioBox','referenceVideoBox'])$(id)?.classList.remove('ready');
 for(const id of ['videoMeta','audioMeta'])if($(id))$(id).textContent='—';
 $('decoderMeta').textContent='Nieaktywny';
 $('planBox').value='';$('promptBox').value='';
 $('projectName').value='TikTok Edit 01';
 $('resolution').value='720';$('fps').value='30';$('fit').value='cover';
 $('cameraTracking').checked=false;$('snapBeats').checked=false;
 musicAudio.removeAttribute('src');musicAudio.load();
 const metadata=$('metadataVideo');metadata.pause();metadata.removeAttribute('src');metadata.load();
 $('audioAnalysisSummary').textContent='Analiza rytmu nie została jeszcze wykonana.';
 $('mediaMessage').textContent='Wszystko wyczyszczone. Wybierz nowy film i muzykę.';
 $('mediaMessage').className='message';
 $('sourceQualitySummary').textContent='Kontrola jakości źródła pojawi się po wybraniu filmu.';
 $('tileSourcesList').textContent='Najpierw wczytaj główny film.';
 $('tileSourcesStatus').textContent='Dodatkowe filmy są opcjonalne.';
 $('tileSourcesStatus').className='message';
 $('planMessage').textContent='Projekt wyczyszczony. Możesz zacząć od nowa.';
 $('planMessage').className='status';
 $('exportStatus').textContent='Dodaj materiały i wczytaj nowy plan.';
 $('progressFill').style.width='0%';
 $('downloadBox').style.display='none';$('downloadLink').removeAttribute('href');$('downloadInfo').textContent='';
 $('stageHint').style.display='block';
 if(typeof setEngineState==='function')setEngineState('OCZEKIWANIE NA FILM','');
 if(typeof drawPlaceholder==='function')drawPlaceholder('DODAJ FILM I MUZYKĘ');
 if(typeof setExportCanvas==='function')setExportCanvas(720,1280);
 if(typeof renderClipList==='function')renderClipList();
 if(typeof renderTimeline==='function')renderTimeline();
 if(typeof updateReadyState==='function')updateReadyState();
 if(typeof updateReadyPlan==='function')updateReadyPlan();
 if(typeof updateGeminiPackageState==='function')updateGeminiPackageState();
 localStorage.removeItem('editStudioProjectsV3');
 if(typeof renderSavedProjects==='function')renderSavedProjects();
 $('saveProjectBtn').textContent='Zapisz plan';
};

function downloadCleanup(){clearAdditionalTileSources();if(videoUrl)URL.revokeObjectURL(videoUrl);if(audioUrl)URL.revokeObjectURL(audioUrl);if(outputBlobUrl)URL.revokeObjectURL(outputBlobUrl)}window.addEventListener('beforeunload',downloadCleanup);
setExportCanvas(720,1280);renderSavedProjects();drawPlaceholder('DODAJ FILM I WCZYTAJ PLAN GEMINI');

updateGeminiPackageState();
