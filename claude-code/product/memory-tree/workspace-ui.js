(()=>{
 const toggle=document.getElementById('navToggle');
 if(toggle){
  const nav=document.getElementById('taskNav');
  toggle.onclick=()=>toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
  nav.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&toggle.getAttribute('aria-expanded')==='true'&&toggle.getClientRects().length){
    toggle.setAttribute('aria-expanded','false');toggle.focus();
   }
  });
 }
 const supported=new Set(['/','/memory','/manage','/agency','/companion','/talk','/dsh']);
 const params=new URLSearchParams((window.FISH_ROUTE_HASH||location.hash).slice(1));
 let selected=params.get('workspace')==='example'?'example':'own';
 function set(value){
  selected=value==='example'?'example':'own';
  for(const link of document.querySelectorAll('.rail a')){
   const path=link.getAttribute('href').split('#')[0];
   if(supported.has(path))link.setAttribute('href',path+(selected==='example'?'#workspace=example':''));
  }
  document.getElementById('own')?.setAttribute('aria-pressed',String(selected==='own'));
  document.getElementById('example')?.setAttribute('aria-pressed',String(selected==='example'));
  document.getElementById('exampleNotice')?.classList.toggle('hidden',selected!=='example');
 }
 window.FishWorkspace={initial:selected,set};set(selected);
})();
