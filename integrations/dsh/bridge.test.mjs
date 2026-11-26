import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Context} from '@deepseek-ai/cordis';
import * as Llm from '@deepseek-ai/dsh-llm';
import {startBridge} from '../dsh-cognition-plugin/index.mjs';

test('read-only receipt polling distinguishes absent and in-flight work and never calls the model again',async()=>{
 let count=0,started,finish;const running=new Promise(r=>started=r),gate=new Promise(r=>finish=r);
 const llm={prepareCall:async config=>({config,async *stream(){count++;started();await gate;yield {type:'text-delta',text:'recorded'};yield {type:'finish',reason:'stop'};}})};
 const bridge=await startBridge(llm,{port:0,pairCode:'b'.repeat(64),listen:false});
 const key={attemptId:randomUUID(),receiptKey:'f'.repeat(64)};
 try{
  assert.deepEqual(bridge.lookup(key),{state:'unavailable'});
  const answer=bridge.call({...key,provider:'local',model:'recorder',maxTokens:512,messages:[{role:'user',content:[{type:'text',text:'synthetic'}]}]});
  await running;assert.deepEqual(bridge.lookup(key),{state:'pending'});finish();await answer;
  assert.deepEqual(bridge.lookup({...key,receiptKey:'0'.repeat(64)}),{state:'unavailable'});
  assert.equal(bridge.lookup(key).response.text,'recorded');assert.equal(bridge.lookup(key).state,'received');assert.equal(count,1);
 }finally{finish();await bridge.close();}
});
test('同一请求绑定一张原图，缺图、换图或文字模型都不会静默发送',async()=>{
 let streams=0,ref;
 const attachments={async saveImage({data,name}){ref={attachmentId:data.toString('hex'),name};return ref;}};
 const llm={prepareCall:async config=>({config,inputModalities:config.model==='visual'?['text','image']:['text'],async *stream(wire){
  streams++;assert.deepEqual(wire.messages.at(-1).content.at(-1),{type:'image',attachment:ref});
  yield {type:'text-delta',text:'ok'};yield {type:'finish',reason:'stop'};
 }})};
 const bridge=await startBridge(llm,{listen:false,pairCode:'a'.repeat(64),attachments});
 const req={attemptId:randomUUID(),provider:'local',model:'visual',maxTokens:256,messages:[{role:'user',content:[{type:'text',text:'这张呢？'}]}]};
 try{
  await assert.rejects(bridge.callWithImage(req),/invalid_request/);
  const png=Buffer.from([1]),a=await bridge.callWithImage(req,png);
  assert.equal(a.photo.attachment.name,'photo.png');assert.deepEqual(await bridge.callWithImage(req,png),a);
  await assert.rejects(bridge.callWithImage(req,Buffer.from([2])),/attempt_conflict/);
  assert.equal((await bridge.callWithImage({...req,attemptId:randomUUID(),model:'text'},png)).code,'model_text_only');
  assert.equal(streams,1);
 }finally{await bridge.close();}
});
test('超时后只补回用量，两次查询都保持原来的失败结果',async()=>{
 let release,drained,calls=0;const gate=new Promise(r=>release=r),done=new Promise(r=>drained=r);
 const llm={prepareCall:async config=>({config,async *stream(){try{calls++;yield {type:'usage',usage:{inputTokens:13}};await gate;yield {type:'text-delta',text:'late text'};yield {type:'usage',usage:{outputTokens:3,cacheReadTokens:-1}};}finally{drained();}}})};
 const bridge=await startBridge(llm,{listen:false,pairCode:'a'.repeat(64),timeoutMs:100});
 const key={attemptId:randomUUID(),receiptKey:'1'.repeat(64)};
 try{
  const result=await bridge.call({...key,provider:'local',model:'receipt',maxTokens:128,messages:[{role:'user',content:[{type:'text',text:'本地验收'}]}]});
  assert.equal(result.code,'model_timeout');assert.deepEqual(result.usage,{inputTokens:13});release();await done;
  for(let i=0;i<2;i++){const r=bridge.lookup(key).response;assert.deepEqual(r.usage,{inputTokens:13,outputTokens:3});assert.equal(r.code,'model_timeout');assert.ok(!JSON.stringify(r).includes('late text'));}
  assert.equal(calls,1);
 }finally{release();await bridge.close();}
});
test('high-output allowance is explicit and bounded; ordinary bridge keeps its smaller default',async()=>{
 let calls=0;const llm={prepareCall:async config=>({config,async *stream(){calls++;yield {type:'text-delta',text:'done'};yield {type:'finish',reason:'stop'};}})},args={port:0,pairCode:'d'.repeat(64),listen:false};
 const normal=await startBridge(llm,args),high=await startBridge(llm,{...args,maxOutputTokens:8192});
 const request={attemptId:randomUUID(),provider:'p',model:'m',reasoningEffort:'high',maxTokens:8192,messages:[{role:'user',content:[{type:'text',text:'synthetic organization'}]}],tools:[]};
 try{await assert.rejects(normal.call(request),/invalid_request/);assert.equal(calls,0);assert.equal((await high.call(request)).ok,true);assert.equal(calls,1);await assert.rejects(high.call({...request,attemptId:randomUUID(),maxTokens:8193}),/invalid_request/);await assert.rejects(startBridge(llm,{...args,maxOutputTokens:Infinity}),/invalid_link_config/);}finally{await normal.close();await high.close();}
});

test('configured DSH adapter receives exact bounded messages once; pairing rejects browser origins; no tools/history injected',async()=>{
 const ctx=new Context();await ctx.plugin(Llm.default??Llm,{});const calls=[];
 class Adapter extends Llm.LlmAdapter{
  async listModels(){return [{provider:'existing-route',id:'existing-model',name:'Configured fake model'}];}
  async *stream(options){calls.push(options);yield {type:'text-delta',index:0,text:'{"reply":"fixture"}'};yield {type:'usage',usage:{inputTokens:20,cacheReadTokens:10,outputTokens:8}};yield {type:'finish',reason:{kind:'stop'}};}
 }
 ctx.llm.registerAdapter(['existing-route'],new Adapter());const pairCode='a'.repeat(64),bridge=await startBridge(ctx.llm,{port:0,pairCode});
 const post=(path,body,headers={})=>fetch(bridge.origin+path,{method:'POST',headers:{Authorization:'Bearer '+pairCode,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 try{
  const routes=await(await post('/models',{})).json();assert.ok(routes.routes.some(r=>r.model==='existing-model'));
  const b={attemptId:randomUUID(),provider:'existing-route',model:'existing-model',maxTokens:1024,messages:[Llm.createUserMessage({content:[{type:'text',text:'Only explicitly supplied input'}],source:{kind:'user'}})],tools:[]};
  const a=await(await post('/call',b)).json(),same=await(await post('/call',b)).json();assert.equal(a.ok,true,JSON.stringify(a));assert.deepEqual(a,same);assert.equal(calls.length,1);assert.deepEqual(calls[0].messages,b.messages);assert.deepEqual(calls[0].tools,[]);assert.equal(a.usage.inputTokens,20);assert.equal(a.usage.cacheReadTokens,10);
  assert.equal((await post('/call',b,{Origin:'http://malicious.invalid'})).status,403);assert.equal((await post('/models',{}, {Authorization:'Bearer wrong'})).status,403);
  assert.equal((await post('/call',{...b,model:'different'})).status,400);assert.equal(calls.length,1);
 }finally{await bridge.close();await ctx.fiber.dispose();}
});
test('non-cooperative adapter times out without freeing the dispatch slot for a second charge',async()=>{
 let calls=0;const llm={prepareCall:async config=>({config,async *stream(){calls++;await new Promise(()=>{});}})},pairCode='c'.repeat(64),bridge=await startBridge(llm,{port:0,pairCode,timeoutMs:100});
 const body=()=>({attemptId:randomUUID(),provider:'p',model:'m',maxTokens:128,messages:[{role:'user',content:[{type:'text',text:'test'}]}]});
 const post=()=>fetch(bridge.origin+'/call',{method:'POST',headers:{Authorization:'Bearer '+pairCode,'Content-Type':'application/json'},body:JSON.stringify(body())});
 try{const a=await(await post()).json();assert.equal(a.code,'model_timeout');const b=await(await post()).json();assert.equal(b.code,'link_busy');assert.equal(calls,1);}finally{await bridge.close();}
});
test('one-shot system parts survive DSH snapshot semantics, assistant history is typed, and mid-history prompts are rejected before dispatch',async()=>{
 const ctx=new Context();await ctx.plugin(Llm.default??Llm,{});const calls=[];
 class Adapter extends Llm.LlmAdapter{
  async listModels(){return [{provider:'configured',id:'model',name:'Bounded adapter'}];}
  async *stream(options){calls.push(options);assert.equal(options.system,'RULES\n\nPERSONA\n\nMEMORIES');assert.deepEqual(options.messages.map(m=>m.role),['user','assistant','user']);assert.equal(options.messages[1].source.kind,'model');assert.equal(options.messages[1].source.replayState,undefined);yield {type:'text-delta',text:'{"ok":true}'};yield {type:'finish',reason:{kind:'stop'}};}
 }
 ctx.llm.registerAdapter(['configured'],new Adapter());const bridge=await startBridge(ctx.llm,{port:0,pairCode:'d'.repeat(64),listen:false});
 const message=(role,text)=>({role,content:[{type:'text',text}]});
 const b={attemptId:randomUUID(),provider:'configured',model:'model',maxTokens:128,tools:[],messages:[message('system','RULES'),message('system','PERSONA'),message('system','MEMORIES'),message('user','First'),message('assistant','Prior answer'),message('user','Current')]};
 try{const r=await bridge.call(b);assert.equal(r.ok,true,JSON.stringify(r));assert.equal(calls.length,1);assert.deepEqual(await bridge.call(b),r);await assert.rejects(bridge.call({...b,attemptId:randomUUID(),messages:[message('user','Question'),message('system','Late override')]}),/invalid_request/);assert.equal(calls.length,1);}finally{await bridge.close();await ctx.fiber.dispose();}
});
test('bridge reports timeout as unknown spending, discards reasoning, and never retries the provider',async()=>{
 let calls=0;const llm={prepareCall:async config=>({config,async *stream({signal}){calls++;yield {type:'reasoning-delta',text:'PRIVATE-REASONING'};yield {type:'usage',usage:{inputTokens:12}};await new Promise(r=>signal.addEventListener('abort',r,{once:true}));signal.throwIfAborted();}})};
 const pairCode='b'.repeat(64),bridge=await startBridge(llm,{port:0,pairCode,timeoutMs:100});
 try{const r=await(await fetch(bridge.origin+'/call',{method:'POST',headers:{Authorization:'Bearer '+pairCode,'Content-Type':'application/json'},body:JSON.stringify({attemptId:randomUUID(),provider:'p',model:'m',maxTokens:128,messages:[{role:'user',content:[{type:'text',text:'test'}]}]})})).json();assert.equal(r.ok,false);assert.equal(r.dispatched,true);assert.equal(r.code,'model_timeout');assert.equal(r.usage.inputTokens,12);assert.equal(calls,1);assert.ok(!JSON.stringify(r).includes('PRIVATE-REASONING'));}finally{await bridge.close();}
});
