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
      if(promptStatus){promptStatus.textContent='Poprzedni Master Prompt jest zachowany archiwalnie. Aktualny etap: pobierz PDF analizy efektów v1.0 i dołącz go do Gemini razem ze wszystkimi editami z tym samym dźwiękiem. Prompt 1, Prompt 2 i Director V6 są na razie wstrzymane.';promptStatus.dataset.type='success';}
      if(catalog?.schema!=='edit-studio-library'||!Array.isArray(catalog.items))throw new Error('Nieprawidłowy katalog.');
      const total=catalog.items.length+(catalog.principles||[]).length+(catalog.references||[]).length;
      if(total!==0)throw new Error('Znaleziono stare wpisy w wyczyszczonej bibliotece.');
      if(empty)empty.textContent='Biblioteka efektów jest jeszcze pusta. Każdy efekt pojawi się tu dopiero po rzeczywistej implementacji oraz teście na innym filmie.';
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