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

test('client script registers a lazy DSH factory without Node globals, then uses shared React and owned slots',()=>{
 const registrations=[],required=[],slots=[],cleaned=[],effects=[];
 const context=vm.createContext({window:{__ModuleLoader__:{load:r=>registrations.push(r)}}});
 new vm.Script(readFileSync(new URL('../dsh-plugin/client.cjs',import.meta.url),'utf8')).runInContext(context);
 assert.equal(registrations.length,1);assert.equal(registrations[0].id,'dsh-fish-rings');assert.equal(required.length,0);
 const face=registrations[0].factory(name=>{required.push(name);assert.equal(name,'react');return {createElement(){}};});
 assert.deepEqual(required,['react']);assert.equal(typeof face.apply,'function');
 face.apply({effect:fn=>effects.push(fn()),slots:{inject:(_name,fn)=>fn(),register:definition=>{slots.push(definition);return()=>cleaned.push(definition.name);}}});
 assert.deepEqual(slots.map(s=>[s.name,s.key??s.id]),[['main','fish-rings'],['sidebar.panellist','fish-rings']]);
 for(const dispose of effects.reverse())dispose();assert.deepEqual(cleaned,['sidebar.panellist','main']);
});

test('native plugin uses real DSH RPC, owner-only panel, no listener, durable data and unload cleanup',async()=>{
 mkdirSync(RUNS,{recursive:true});const dataHome=mkdtempSync(join(RUNS,'native-dsh-')),ctx=new Context();let plugin;
 await ctx.plugin({apply(ctx){new HostConnectionService(ctx,[],{});}},{});await ctx.plugin(Llm.default??Llm,{});
 let calls=0;
 class Adapter extends Llm.LlmAdapter{async listModels(){return[{provider:'p',id:'m',name:'test-model'}];}async *stream(){calls++;yield {type:'text-delta',text:'{}'};yield {type:'finish',reason:{kind:'stop'}};}}
 ctx.llm.registerAdapter(['p'],new Adapter());
 const trace=[],handler=ctx.connection.createSharedFetchHandler('/api');
 async function rpc(endpoint,payload,peer=ctx.connection.browserPeer){
  const r=await handler.fetch(new Request('http://localhost/api/fish-rings/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/'+endpoint,payload})}),peer);
  const text=await r.text();let body;try{body=JSON.parse(text);}catch{body={text};}return {status:r.status,body};
 }
 try{
  plugin=await activate(ctx,{dataHome});assert.equal(plugin.app.origin,null);assert.equal(plugin.bridge.origin,null);
  const page=await rpc('page',{path:'/'});assert.equal(page.status,200);assert.equal(page.body.result.ok,true);
  const html=page.body.result.value.html;assert.ok(html.includes('记忆树'));assert.ok(!/<script[^>]+src=/.test(html));assert.ok(!/<link[^>]+href=/.test(html));
  const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];for(const [i,s]of scripts.entries())new vm.Script(s[1],{filename:'panel-script-'+i+'.js'});
  const deny=await rpc('page',{path:'/'},{...ctx.connection.browserPeer,principal:{kind:'guest'}});assert.equal(deny.body.result.ok,false);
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
  assert.ok(existsSync(join(dataHome,'owner','archive.sqlite')));
  plugin=await activate(ctx,{dataHome});
  const reopened=await invoke('talk/state');assert.equal(reopened.body.result.value.link.route.model,'m');
  writeFileSync(join(dataHome,'NATIVE-PLUGIN-RESULTS.json'),JSON.stringify(trace,null,2));
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
