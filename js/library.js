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
      if(promptStatus){promptStatus.textContent='Prompt pomocniczy do analizy referencji załadowany. Aktualny etap montażu działa przez Prompt 1 → music_blueprint → Prompt 2 + PDF w profilu CUTS ONLY: wyłącznie zwykłe cięcia, bez efektów, przejść, overlapów i luk. Raporty z gotowych editów zbieramy osobnym promptem analitycznym.';promptStatus.dataset.type='success';}
      if(catalog?.schema!=='edit-studio-library'||!Array.isArray(catalog.items))throw new Error('Nieprawidłowy katalog.');
      const total=catalog.items.length+(catalog.principles||[]).length+(catalog.references||[]).length;
      if(total!==0)throw new Error('Znaleziono stare wpisy w wyczyszczonej bibliotece.');
      if(empty)empty.textContent='Biblioteka jest pusta: 0 przepisów, 0 efektów, 0 przejść i 0 referencji. Nowe techniki dodamy dopiero po osobnych testach podglądu i eksportu.';
      if(status)status.textContent='Katalog sprawdzony: 0 pozycji.';
    } catch(error) {
      if(status){status.textContent='Nie udało się potwierdzić pustej biblioteki: '+(error.message||String(error));status.dataset.type='error';}
      if(promptStatus){promptStatus.textContent='Błąd ładowania: '+(error.message||String(error));promptStatus.dataset.type='error';}
    }
  }
  async function copyPrompt(){
    const field=$('libraryMasterPrompt'),status=$('libraryPromptStatus');
    if(!field?.value)return;
    try{await navigator.clipboard.writeText(field.value);status.textContent='Skopiowano cały Gemini Master Prompt.';status.dataset.type='success';}
    catch(_){field.focus();field.select();let ok=false;try{ok=document.execCommand('copy')}catch{}status.textContent=ok?'Skopiowano cały Gemini Master Prompt.':'Schowek niedostępny. Zaznaczyłem tekst do ręcznego skopiowania.';status.dataset.type=ok?'success':'error';}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{void load();$('copyMasterPromptBtn')?.addEventListener('click',copyPrompt);},{once:true});
  else {void load();$('copyMasterPromptBtn')?.addEventListener('click',copyPrompt);}
})();