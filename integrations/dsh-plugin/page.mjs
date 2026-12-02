// The DSH panel has an opaque iframe origin and no network access. Its only
// transport is a nonce-bound parent channel, backed by owner-admitted DSH RPC.
export function embeddedPage(app,route){
 if(typeof route!=='string'||route.length>250)throw Error('unknown_route');
 const [path,fragment='']=route.split('#');let html=app.page(path);
 const nonce=html.match(/const token='([a-f0-9]+)'/)?.[1];if(!nonce)throw Error('page_token_missing');
 html=html.replace(/<script\b[^>]*src="\/microphone-host\.js"[^>]*><\/script>/g,'');
 const safe=s=>s.replace(/<\/script/gi,'<\\/script');
 html=html.replace(/<link\b[^>]*href="\/([^"]+)"[^>]*>/g,(_,asset)=>'<style nonce="'+nonce+'">'+app.asset(asset).replace(/<\/style/gi,'<\\/style')+'</style>');
 html=html.replace(/<script\b[^>]*src="\/([^"]+)"[^>]*><\/script>/g,(_,asset)=>'<script nonce="'+nonce+'">'+safe(app.asset(asset))+'</script>');
 const boot='('+panelBootstrap.toString()+')('+JSON.stringify(nonce)+','+JSON.stringify(fragment)+');';
 const csp='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-'+nonce+'\'; style-src \'nonce-'+nonce+'\'; connect-src \'none\'; img-src data: blob:; media-src blob:; base-uri \'none\'; form-action \'none\'">';
 html=html.replace('<head>','<head>'+csp+'<script nonce="'+nonce+'">'+safe(boot)+'</script>');
 return html.replace(/<body\b([^>]*)>/,'<body$1 data-fish-hosted="true">').replace('DSH 记忆插件 · 本地预览','DSH 内的记忆插件');
}
function panelBootstrap(nonce,fragment){
 // A panel opened over LAN HTTP still has getRandomValues, but lacks randomUUID.
 if(!crypto.randomUUID)crypto.randomUUID=()=>{
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
 };
 window.fishVideoSource=url=>parent.postMessage({type:'fish-rings-video-source',nonce,url},'*');
 window.fishMicrophoneBridge=emit=>{
  let id=null;
  const send=action=>{if(id)parent.postMessage({type:'fish-rings-mic',nonce,id,action},'*');};
  addEventListener('message',e=>{const m=e.data;if(e.source===parent&&m?.nonce===nonce&&m.type==='fish-rings-mic-result'&&id&&m.id===id)emit(m.state,m.value);});
  return {start(){id=crypto.randomUUID();send('start');},stop(){send('stop');},cancel(){send('cancel');id=null;}};
 };
 window.fishOpenSession=sessionId=>parent.postMessage({type:'fish-rings-open-session',nonce,sessionId},'*');
 const pending=new Map();let next=0;window.FISH_ROUTE_HASH=fragment?'#'+fragment:'';window.fishNavigate=path=>parent.postMessage({type:'fish-rings-navigate',nonce,path},'*');
 window.fetch=(path,options={})=>new Promise((resolve,reject)=>{
  if(typeof path!=='string'||!path.startsWith('/api/')||options.method!=='POST'){reject(Error('panel_route_denied'));return;}
  let body;try{body=JSON.parse(options.body);}catch{reject(Error('invalid_body'));return;}
  const id=++next,timer=setTimeout(()=>{pending.delete(id);reject(Error('操作等待过久，请检查插件状态。'));},120000);
  pending.set(id,{resolve,reject,timer});parent.postMessage({type:'fish-rings-call',nonce,id,path,body},'*');
 });
 addEventListener('message',e=>{
  if(e.source!==parent||e.data?.nonce!==nonce||e.data?.type!=='fish-rings-result')return;
  const item=pending.get(e.data.id);if(!item)return;clearTimeout(item.timer);pending.delete(e.data.id);
  item.resolve(new Response(JSON.stringify(e.data.value),{status:e.data.ok?200:400,headers:{'Content-Type':'application/json'}}));
 });
 addEventListener('click',e=>{const link=e.target.closest('a');if(!link)return;const href=link.getAttribute('href');
  if(href?.startsWith('/')&&!href.startsWith('//')){e.preventDefault();parent.postMessage({type:'fish-rings-navigate',nonce,path:href},'*');}
 },true);
 addEventListener('pagehide',()=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('panel_closed'));}pending.clear();},{once:true});
}
