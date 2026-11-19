// DSH loads a classic script which registers a lazy CJS factory. The page
// does not provide Node's require/exports; require comes from DSH at import time.
window.__ModuleLoader__.load({id:'dsh-fish-rings',factory(require){
'use strict';
const exports={};
const React=require('react');
const h=React.createElement;
exports.inject=['slots','connection','layout','uiWorkspace'];
exports.apply=function(ctx){
 function Icon(){return h('svg',{viewBox:'0 0 24 24',width:20,height:20,'aria-hidden':true,fill:'none',stroke:'currentColor',strokeWidth:1.5},...[9,6,3].map(r=>h('circle',{key:r,cx:12,cy:12,r})));}
 function Panel(){
  const frame=React.useRef(null),epoch=React.useRef(0),pending=React.useRef(0);
  const [html,setHtml]=React.useState(''),[error,setError]=React.useState(''),[path,setPath]=React.useState('/');
  React.useEffect(()=>{
   const ticket=++epoch.current,controller=new AbortController();setError('');setHtml('');
   ctx.connection.rpc.call('/api','fish-rings/page',{path},controller.signal).then(r=>{if(ticket!==epoch.current)return;if(!r.ok)throw Error(r.error.message);setHtml(r.value.html);}).catch(e=>{if(!controller.signal.aborted)setError(e.message||'记忆插件未准备好。');});
   return()=>{controller.abort();epoch.current++;};
  },[path]);
  React.useEffect(()=>{
   const nonce=html.match(/const token='([a-f0-9]+)'/)?.[1];if(!nonce)return;
   let live=true;
   const receive=async e=>{
    if(e.source!==frame.current?.contentWindow||e.data?.nonce!==nonce)return;
    const m=e.data;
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
   window.addEventListener('message',receive);return()=>{live=false;window.removeEventListener('message',receive);};
  },[html]);
  if(error)return h('section',{style:{padding:32}},h('h2',null,'鱼的年轮暂时没有打开'),h('p',null,error),h('button',{onClick:()=>setPath(p=>p==='/'?'/memory':'/')},'重新打开'));
  if(!html)return h('p',{role:'status',style:{padding:32}},'正在打开记忆树…');
  // The page handles form submissions in JavaScript. CSP form-action 'none'
  // still blocks native navigation, and connect-src 'none' keeps data on host RPC.
  return h('iframe',{ref:frame,title:'鱼的年轮记忆管理',srcDoc:html,sandbox:'allow-scripts allow-forms',style:{width:'100%',height:'100%',minHeight:600,border:0,display:'block'}});
 }
 ctx.effect(()=>ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'fish-rings'},Panel)));
 ctx.effect(()=>ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'fish-rings',order:25,label:'鱼的年轮'},Icon)));
};
return exports;
}});
