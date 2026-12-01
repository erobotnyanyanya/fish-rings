// DSH loads a classic script which registers a lazy CJS factory. The page
// does not provide Node's require/exports; require comes from DSH at import time.
// A local recording belongs to one visible chat draft. Raw capture stops at 19 s.
function fishRingsMicrophone(emit){
 let current=null;
 function release(c){clearTimeout(c.timer);for(const track of c.stream?.getTracks()??[])track.stop();}
 function end(c){if(c.recorder?.state==='recording'){try{c.recorder.stop();}catch{}}release(c);}
 function cancel(){const c=current;current=null;if(c)end(c);}
 function stop(){if(current?.recorder?.state==='recording')end(current);}
 async function start(){
  cancel();const c={};current=c;
  try{
   if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined')throw Error('unsupported');
   c.stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
   if(current!==c){release(c);return;}
   const recorder=new MediaRecorder(c.stream);c.recorder=recorder;const chunks=[];let bytes=0;
   recorder.ondataavailable=e=>{if(current!==c)return;bytes+=e.data.size;if(bytes>4*1024*1024){cancel();emit('error','录音过大，请缩短后再试。');}else if(e.data.size)chunks.push(e.data);};
   recorder.onerror=()=>{if(current===c){cancel();emit('error','录音中断，请重新录制。');}};
   recorder.onstop=async()=>{
    release(c);if(current!==c)return;
    try{
     const audio=await new Blob(chunks,{type:recorder.mimeType}).arrayBuffer(),decoder=new OfflineAudioContext(1,1,16000),decoded=await decoder.decodeAudioData(audio);
     const n=Math.min(320000,Math.floor(decoded.duration*16000));if(!n)throw Error();
     const mixer=new OfflineAudioContext(1,n,16000),source=mixer.createBufferSource();source.buffer=decoded;source.connect(mixer.destination);source.start();
     const samples=(await mixer.startRendering()).getChannelData(0),out=new Uint8Array(44+n*2),dv=new DataView(out.buffer);
     function tag(i,s){for(let j=0;j<s.length;j++)out[i+j]=s.charCodeAt(j);}
     tag(0,'RIFF');dv.setUint32(4,out.length-8,true);tag(8,'WAVEfmt ');dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,1,true);
     dv.setUint32(24,16000,true);dv.setUint32(28,32000,true);dv.setUint16(32,2,true);dv.setUint16(34,16,true);tag(36,'data');dv.setUint32(40,n*2,true);
     for(let i=0;i<n;i++)dv.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true);
     let binary='';for(let i=0;i<out.length;i+=8192)binary+=String.fromCharCode(...out.subarray(i,i+8192));
     if(current===c){current=null;emit('ready',btoa(binary));}
    }catch{if(current===c){cancel();emit('error','这次录音没有可用的声音，可重新录制。');}}
   };
   recorder.start(500);c.timer=setTimeout(stop,19000);emit('recording');
  }catch(e){release(c);if(current===c){current=null;emit('error',e.name==='NotAllowedError'?'浏览器未允许麦克风。可在地址栏允许后重试，或选择录音文件。':'当前浏览器没有可用麦克风。可选择录音文件。');}}
 }
 return {start,stop,cancel};
}

if(!window.__ModuleLoader__)window.fishRingsMicrophone=fishRingsMicrophone;
else window.__ModuleLoader__.load({id:'dsh-fish-rings',factory(require){
'use strict';
const exports={};
const React=require('react');
const h=React.createElement;
exports.inject=['slots','connection','layout','uiWorkspace'];
exports.apply=function(ctx){
 function Icon(){return h('svg',{viewBox:'0 0 24 24',width:20,height:20,'aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.5},...[9,6,3].map(r=>h('circle',{key:r,cx:12,cy:12,r})));}
 function Panel(){
  const frame=React.useRef(null),epoch=React.useRef(0),pending=React.useRef(0);
  const [html,setHtml]=React.useState(''),[error,setError]=React.useState(''),[path,setPath]=React.useState('/'),[sourceLink,setSourceLink]=React.useState(null);
  React.useEffect(()=>{
   const ticket=++epoch.current,controller=new AbortController();setError('');setHtml('');setSourceLink(null);
   ctx.connection.rpc.call('/api','fish-rings/page',{path},controller.signal).then(r=>{
    if(ticket!==epoch.current)return;
    if(!r.ok)throw Error(r.error.message);
    let page=r.value.html;
    // The embedded pages share the host's preference even with an opaque origin.
    try{
     if(localStorage.getItem('fish-rings-motion')==='off')page=page.replace('<body class="garden','<body class="motion-paused garden');
    }catch{}
    setHtml(page);
   }).catch(e=>{if(!controller.signal.aborted)setError(e.message||'记忆插件未准备好。');});
   return()=>{controller.abort();epoch.current++;};
  },[path]);
  React.useEffect(()=>{
   const nonce=html.match(/const token='([a-f0-9]+)'/)?.[1];if(!nonce)return;
   let live=true,micId=null;
   const mic=fishRingsMicrophone((state,value)=>{if(live&&micId)frame.current?.contentWindow?.postMessage({type:'fish-rings-mic-result',nonce,id:micId,state,value},'*');});
   const receive=async e=>{
    if(e.source!==frame.current?.contentWindow||e.data?.nonce!==nonce)return;
    const m=e.data;
    if(m.type==='fish-rings-motion-save'&&typeof m.enabled==='boolean'){
     try{localStorage.setItem('fish-rings-motion',m.enabled?'on':'off');}catch{}
     return;
    }
    if(m.type==='fish-rings-video-source'&&typeof m.url==='string'&&/^https:\/\/(?:www\.youtube\.com\/watch\?v=[\w-]{11}&t=\d{1,6}|www\.bilibili\.com\/video\/BV[a-zA-Z0-9]{10}\?t=\d{1,6})$/.test(m.url)){
     setSourceLink(m.url);return;
    }
    if(m.type==='fish-rings-mic'&&path.split('#')[0]==='/talk'&&typeof m.id==='string'&&m.id.length<=64){
     if(m.action==='start'){micId=m.id;void mic.start();}
     else if(m.id===micId&&m.action==='stop')mic.stop();
     else if(m.id===micId&&m.action==='cancel'){mic.cancel();micId=null;}return;
    }
    if(m.type==='fish-rings-size-get'){try{const value=Number(localStorage.getItem('fish-rings-pane-share'));if(value>=30&&value<=70)e.source.postMessage({type:'fish-rings-size',nonce,value},'*');}catch{}return;}
    if(m.type==='fish-rings-size-save'){try{if(Number.isInteger(m.value)&&m.value>=30&&m.value<=70)localStorage.setItem('fish-rings-pane-share',String(m.value));}catch{}return;}
    if(m.type==='fish-rings-open-session'&&typeof m.sessionId==='string'){
     try{const r=await ctx.connection.rpc.call('/api','fish-rings/invoke',{panelToken:nonce,path:'/api/ordinary/open',body:{sessionId:m.sessionId}});if(!r.ok)throw Error(r.error.message);if(live)ctx.uiWorkspace.openSession(r.value.sessionId);}catch{setError('会话暂时没有打开。请刷新后重试，或在 DSH 左侧列表选择这份测试会话。');}return;
    }
    if(m.type==='fish-rings-navigate'&&typeof m.path==='string'&&m.path.length<=250){setPath(m.path);return;}
    if(m.type!=='fish-rings-call'||!Number.isInteger(m.id)||typeof m.path!=='string'||!m.path.startsWith('/api/')||pending.current>=100)return;
    const target=e.source;pending.current++;
    try{const r=await ctx.connection.rpc.call('/api','fish-rings/invoke',{panelToken:nonce,path:m.path,body:m.body});if(live)target.postMessage({type:'fish-rings-result',nonce,id:m.id,ok:r.ok,value:r.ok?r.value:{error:r.error.message}},'*');}
    catch{if(live)target.postMessage({type:'fish-rings-result',nonce,id:m.id,ok:false,value:{error:'连接中断，已保存的记录仍在。请重新打开记忆插件。'}},'*');}
    finally{pending.current--;}
   };
   window.addEventListener('message',receive);return()=>{live=false;mic.cancel();window.removeEventListener('message',receive);};
  },[html]);
  if(error)return h('section',{style:{padding:32}},h('h2',null,'鱼的年轮暂时没有打开'),h('p',null,error),h('button',{onClick:()=>setPath(p=>p==='/'?'/memory':'/')},'重新打开'));
  if(!html)return h('p',{role:'status',style:{padding:32}},'正在打开记忆树…');
  // The page handles form submissions in JavaScript. CSP form-action 'none'
  // still blocks native navigation, and connect-src 'none' keeps data on host RPC.
  const panel=h('iframe',{ref:frame,title:'鱼的年轮记忆管理',srcDoc:html,sandbox:'allow-scripts allow-forms',style:{width:'100%',height:'100%',minHeight:600,border:0,display:'block'}});
  return h('div',{style:{height:'100%'}},sourceLink?h('a',{href:sourceLink,target:'_blank',rel:'noopener noreferrer'},'打开所选视频时间点 ↗'):null,panel);
 }
 ctx.effect(()=>ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'fish-rings'},Panel)));
 ctx.effect(()=>ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'fish-rings',order:25,label:'鱼的年轮'},Icon)));
};
return exports;
}});
