import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,mkdirSync,existsSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
import {Context} from '@deepseek-ai/cordis';
import {HostConnectionService} from '@deepseek-ai/dsh-client-connection';
import * as Llm from '@deepseek-ai/dsh-llm';
import {activate} from '../dsh-plugin/index.mjs';
import {RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {testHost} from './test-host.mjs';

test('a second DSH profile receives a self-contained older backup with newer stop decisions',async()=>{
 const {prepareSyntheticTransfer,copySyntheticTransfer,receiveSyntheticTransfer}=await import('../../scripts/verify-portable-backup.mjs');
 const root=mkdtempSync(join(RUNS,'portable-host-'));
 async function profile(name,run){
  const ctx=await testHost(),dataHome=join(root,name);let plugin;
  const handler=ctx.connection.createSharedFetchHandler('/api');
  async function invoke(path,body={}){
   const payload={type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path,body}};
   const r=await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),ctx.connection.browserPeer);
   const envelope=(await r.json()).result;
   if(!envelope.ok)throw Error(envelope.error.message);return envelope.value;
  }
  async function send(sessionId,text){
   const agent=ctx.agents.get(sessionId);agent.send(Llm.createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);
   await agent.whenIdle();const state=await invoke('/api/ordinary/state');
   const rec=await invoke('/api/ordinary/inspect',{id:state.recent.find(r=>r.session_id===sessionId).id});
   assert.equal(rec.status,'recorded');return rec;
  }
  async function restart(){await plugin?.close();plugin=await activate(ctx,{dataHome});}
  try{await restart();return await run({invoke,send,restart});}finally{await plugin?.close();await ctx.fiber.dispose();}
 }
 const pack=await profile('sender',({invoke})=>prepareSyntheticTransfer(invoke));
 await profile('recipient',async host=>{
  await copySyntheticTransfer(pack,host.invoke,{testDamage:true});
  assert.ok((await receiveSyntheticTransfer({...host,code:pack.code})).switchedBack);
 });
});

test('client script registers a lazy DSH factory without Node globals, then uses shared React and owned slots',()=>{
 const registrations=[],required=[],slots=[],components=[],cleaned=[],effects=[];
 const context=vm.createContext({window:{__ModuleLoader__:{load:r=>registrations.push(r)}}});
 new vm.Script(readFileSync(new URL('../dsh-plugin/client.cjs',import.meta.url),'utf8')).runInContext(context);
 assert.equal(registrations.length,1);assert.equal(registrations[0].id,'dsh-fish-rings');assert.equal(required.length,0);
 const hookValues=['<html></html>','','/talk'];
 const face=registrations[0].factory(name=>{required.push(name);assert.equal(name,'react');return {
  createElement:(tag,props,...children)=>({tag,props,children}),useRef:current=>({current}),useEffect(){},useState:()=>[hookValues.shift(),()=>{}]
 };});
 assert.deepEqual(required,['react']);assert.equal(typeof face.apply,'function');
 face.apply({effect:fn=>effects.push(fn()),slots:{inject:(_name,fn)=>fn(),register:(definition,component)=>{slots.push(definition);components.push(component);return()=>cleaned.push(definition.name);}}});
 assert.deepEqual(slots.map(s=>[s.name,s.key??s.id]),[['main','fish-rings'],['sidebar.panellist','fish-rings']]);
 const panel=components[0](),frame=panel.children.at(-1);assert.equal(frame.tag,'iframe');
 assert.deepEqual(frame.props.sandbox.split(' ').sort(),['allow-forms','allow-scripts']);
 for(const dispose of effects.reverse())dispose();assert.deepEqual(cleaned,['sidebar.panellist','main']);
});

test('native plugin uses real DSH RPC, owner-only panel, no listener, durable data and unload cleanup',async()=>{
 mkdirSync(RUNS,{recursive:true});const dataHome=mkdtempSync(join(RUNS,'native-dsh-')),ctx=await testHost();let plugin;
 let calls=0;
 class Adapter extends Llm.LlmAdapter{async listModels(){return[{provider:'p',id:'m',name:'test-model'}];}async *stream(){calls++;yield {type:'text-delta',text:'{}'};yield {type:'finish',reason:{kind:'stop'}};}}
 ctx.llm.registerAdapter(['p'],new Adapter());
 const trace=[],handler=ctx.connection.createSharedFetchHandler('/api');
 // Model the host-owned Gateway reservation that the old miniature host missed.
 const gateway=ctx.connection.rpc.intercept('/api',e=>e==='host/ping',async()=>({ok:true,value:'host-alive'}));
 async function hostPing(){const r=await handler.fetch(new Request('http://localhost/api/host/ping',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'host/ping',payload:{}})}),ctx.connection.browserPeer);assert.equal((await r.json()).result.value,'host-alive');}
 async function rpc(endpoint,payload,peer=ctx.connection.browserPeer){
  const r=await handler.fetch(new Request('http://localhost/api/fish-rings/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/'+endpoint,payload})}),peer);
  const text=await r.text();let body;try{body=JSON.parse(text);}catch{body={text};}return {status:r.status,body};
 }
 try{
  plugin=await activate(ctx,{dataHome});assert.equal(plugin.app.origin,null);assert.equal(plugin.bridge.origin,null);
  await hostPing();
  const page=await rpc('page',{path:'/'});assert.equal(page.status,200);assert.equal(page.body.result.ok,true);
  const html=page.body.result.value.html;assert.ok(html.includes('记忆树'));
  assert.ok(html.includes("form-action 'none'"));assert.ok(html.includes("connect-src 'none'"));assert.ok(!/<script[^>]+src=/.test(html));assert.ok(!/<link[^>]+href=/.test(html));
  const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];for(const [i,s]of scripts.entries())new vm.Script(s[1],{filename:'panel-script-'+i+'.js'});
  const deny=await rpc('page',{path:'/'},{...ctx.connection.browserPeer,principal:{kind:'guest'}});assert.equal(deny.status,403);
  const invoke=(path,body={})=>rpc('invoke',{path:'/api/'+path,body});
  const own=await invoke('visual/state');assert.equal(own.body.result.value.status,'empty');
  const fixture=await invoke('visual/state',{workspace:'example'});assert.equal(fixture.body.result.value.items.length,3);
  const state=await invoke('talk/state');assert.equal(state.body.result.value.link.integration,'dsh-native');
  const models=await invoke('talk/link-models');assert.ok(models.body.result.value.routes.some(r=>r.model==='m'));
  await invoke('talk/link-choose',{provider:'p',model:'m'});assert.equal(calls,0);
  assert.equal((await invoke('close')).body.result.ok,false);
  trace.push({pageScriptCount:scripts.length,denied:deny.body.result,own:own.body.result,fixtureCount:3,calls});
  await plugin.close();plugin=null;
  const withdrawn=await rpc('page',{path:'/'});assert.equal(withdrawn.status,404);
  await hostPing();
  assert.ok(existsSync(join(dataHome,'owner','archive.sqlite')));
  plugin=await activate(ctx,{dataHome});
  const reopened=await invoke('talk/state');assert.equal(reopened.body.result.value.link.route.model,'m');
  writeFileSync(join(dataHome,'NATIVE-PLUGIN-RESULTS.json'),JSON.stringify(trace,null,2));
 }finally{await plugin?.close();await gateway();await ctx.fiber.dispose();}
});

test('panel routes validate envelopes and roll back a partial registration without removing host routes',async()=>{
 const {registerPanelRoutes}=await import('./panel-routes.mjs');const ctx=await testHost(),handler=ctx.connection.createSharedFetchHandler('/api');let calls=0;
 const dispose=registerPanelRoutes(ctx,async()=>{calls++;return {ok:true,value:'ok'};});
 const invoke=(text,headers={'Content-Type':'application/json'},peer=ctx.connection.browserPeer)=>handler.fetch(new Request('http://localhost/api/fish-rings/page',{method:'POST',headers,body:text}),peer);
 try{
  assert.equal((await invoke('{')).status,400);
  assert.equal((await invoke('{}',{'Content-Type':'text/plain'})).status,415);
  assert.equal((await invoke('x'.repeat(1000001))).status,413);
  assert.equal((await invoke(JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{}}))).status,400);
  const valid=JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/page',payload:{}});
  assert.equal((await invoke(valid,undefined,{...ctx.connection.browserPeer,principal:{kind:'guest'}})).status,403);assert.equal(calls,0);
  assert.equal((await invoke(valid)).status,200);assert.equal(calls,1);
  await dispose();const occupied=ctx.connection.fetch.register({path:'/api/fish-rings/invoke',methods:['POST'],requestBody:'buffered',fetch:async()=>new Response('existing')});
  assert.throws(()=>registerPanelRoutes(ctx,async()=>({ok:true,value:null})),/already registered/);
  assert.equal((await invoke(valid)).status,404);
  assert.equal(await (await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST'}),ctx.connection.browserPeer)).text(),'existing');await occupied();
 }finally{await dispose();await ctx.fiber.dispose();}
});
