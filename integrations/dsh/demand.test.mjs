import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createUserMessage} from '@deepseek-ai/dsh-llm';
import {testHost} from './test-host.mjs';
import {activate} from '../dsh-plugin/index.mjs';
import {RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {registerMemoryTools,memoryContext} from './ordinary-memory.mjs';

test('重要事项中另搜一次仍核对原话，资料摘录保留文档身份',async()=>{
 const {projectReadings,savedDocument}=await import('../../dist/plugin/claude-code/product/memory-tree/recall-reading.js');
 const m={path:'sample',title:'旧判断',topic:'回顾',text:'推理内容',sourceIds:['a'],origin:{kind:'manual_interpretation'}};
 const docs=await projectReadings([m],'verify',async()=>savedDocument('一份合成笔记'),100);
 assert.equal(docs.memories[0].reading,'document-quote');assert.equal(docs.memories[0].text,'一份合成笔记');assert.ok(!JSON.stringify(docs).includes(m.title));
 const foreign=await projectReadings([{...m,sourceIds:['a','b']}],'everyday',async id=>id==='a'?savedDocument('可读') : savedDocument('{"format":"dsh-observed-turn-v1"}'),100);
 assert.equal(foreign.memories.length,0);assert.equal(foreign.unavailable,1);
 const defs=new Map(),agent={id:'reader'},f={workspace:'own',sessionId:agent.id,reading:'verify',snapshotId:'s',controlHead:'h',memories:[]};
 const app={validateMemory:async()=>true,memoryMaterial:async(_w,_q,_c,reading)=>{assert.equal(reading,'verify');return {status:'ready',snapshotId:'s',controlHead:'h',memories:docs.memories};}};
 const off=registerMemoryTools({tools:{register(t){defs.set(t.name,t);return ()=>defs.delete(t.name);}}},{frames:new Map([[agent.id,f]]),getBinding:()=>({workspace:'own',enabled:true}),app,save:()=>{},isClosed:()=>false});
 try{await defs.get('fish_memory_search').execute({query:'切回普通回忆'},{agent,signal:new AbortController().signal});assert.equal(f.memories[0].reading,'document-quote');}finally{off();}
});

test('只有明确要求核对才启用快捷入口，普通表达交给模型',async()=>{
 const {readingRequest}=await import('../../dist/plugin/claude-code/product/memory-tree/recall-reading.js');
 for(const line of ['这件事很重要','要据此决定是否回家','不要核对原话','核对原话太费劲了','她说“核对原话”。','你觉得那天我怎么了？'])assert.equal(readingRequest(line).mode,'everyday',line);
 for(const [line,query] of [['核对原话',''],['请核对原话：昨天','昨天'],['/核对 拍照','拍照']])assert.deepEqual(readingRequest(line),{mode:'verify',query});
});
test('同时请求核对和换词搜索时，本轮后续工具仍然只读原文',async()=>{
 const defs=new Map(),agent={id:'owner'},f={sessionId:agent.id,workspace:'own',reading:'everyday',snapshotId:'s',controlHead:'h',memories:[],expansions:[{text:'旧猜测'}]};
 const modes=[],app={validateMemory:async()=>true,memoryMaterial:async(_w,_q,_id,reading)=>{modes.push(reading);return {status:'ready',snapshotId:'s',controlHead:'h',memories:[]};}};
 const off=registerMemoryTools({tools:{register(t){defs.set(t.name,t);return ()=>defs.delete(t.name);}}},{frames:new Map([[agent.id,f]]),getBinding:()=>({workspace:'own',enabled:true}),app,save:()=>{},isClosed:()=>false});
 try{
  const search=args=>defs.get('fish_memory_search').execute(args,{agent,signal:new AbortController().signal});
  await Promise.all([search({query:'第一次',originalsOnly:true}),search({query:'换个词',originalsOnly:false})]);
  assert.deepEqual(modes,['verify','verify']);assert.deepEqual(f.expansions,[]);assert.equal(f.readingRequestedBy,'model');
 }finally{off();}
});
test('a second query cannot switch a running turn to a different vocabulary revision',async()=>{
 const defs=new Map(),ctx={tools:{register(d){defs.set(d.name,d);return ()=>defs.delete(d.name);}}},agent={id:'isolation'};
 const frame={workspace:'own',snapshotId:'s',controlHead:'h',languageRevision:'first',memories:[],memoryCalls:0};
 const app={validateMemory:async()=>true,memoryMaterial:async()=>({status:'ready',snapshotId:'s',controlHead:'h',languageRevision:'second',memories:[{path:'wrong'}]})};
 const close=registerMemoryTools(ctx,{getBinding:()=>({enabled:true,workspace:'own'}),frames:new Map([[agent.id,frame]]),app,save:()=>{},isClosed:()=>false});
 try{const tool=defs.get('fish_memory_search');await assert.rejects(tool.execute({query:'合成查询'},{agent,signal:new AbortController().signal}),/request_stale/);assert.deepEqual(frame.memories,[]);assert.equal(frame.languageRevision,'first');}finally{close();}
});
test('memory readers cap repeated tool work, refuse foreign references, and invalidate a changed source before exposing text',async()=>{
 const defs=new Map(),frames=new Map(),ctx={tools:{register(d){defs.set(d.name,d);return ()=>defs.delete(d.name);}}},agent={id:'a'},exec={agent,signal:new AbortController().signal};
 const frame={workspace:'own',snapshotId:'s',controlHead:'h',memories:[{ref:'M1',path:'allowed',title:'海边',text:'海边',sourceIds:['o']}],memoryCalls:0},saved=[];frames.set('a',frame);let changed=false,reads=0;
 const app={async validateMemory(){if(changed)throw Error('request_stale');},async readMemory(_w,b){assert.equal(b.path,'allowed');reads++;return {text:'x'.repeat(1000),nextOffset:1000};},async memoryMaterial(){return {status:'ready',snapshotId:'s',controlHead:'h',memories:[]};}};
 const close=registerMemoryTools(ctx,{getBinding:()=>({enabled:true,workspace:'own'}),frames,app,save:(f,s)=>saved.push(s),isClosed:()=>false});
 await assert.rejects(defs.get('fish_memory_read').execute({ref:'../../private'},exec),/source_unavailable/);assert.equal(reads,0);
 await defs.get('fish_memory_read').execute({ref:'M1'},exec);await defs.get('fish_memory_read').execute({ref:'M1'},exec);assert.equal(reads,1,'same slice not loaded twice');
 changed=true;await assert.rejects(defs.get('fish_memory_read').execute({ref:'M1',offset:1000},exec),/request_stale/);assert.equal(reads,1);changed=false;
 await defs.get('fish_memory_search').execute({query:'new topic'},exec);assert.equal(frame.expansions.length,0);
 await defs.get('fish_memory_search').execute({query:'new topic'},exec);await defs.get('fish_memory_search').execute({query:'new topic'},exec);
 await assert.rejects(defs.get('fish_memory_search').execute({query:'new topic'},exec),/ordinary_memory_budget/);
 assert.ok(memoryContext(frame).length<=9000);close();assert.equal(defs.size,0);
});

test('ordinary native loop expands originals on demand once, retires them next turn, and never grants unbound chats a reader',async()=>{
 const ctx=await testHost();mkdirSync(RUNS,{recursive:true});const dataHome=mkdtempSync(join(RUNS,'p018-demand-'));let plugin;
 const send=async(a,text)=>{a.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);await a.whenIdle();};
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,s=await o.start(),a=ctx.agents.get(s.sessionId);
  o.setMemoryProbe({sessionId:s.sessionId,enabled:true});await send(a,'海边拍照的计划还记得吗？');
  const records=o.state().recent.map(r=>o.inspect({id:r.id}));const read=records.find(r=>r.expansions?.length);
  assert.ok(read,JSON.stringify(records));assert.equal(read.status,'recorded');assert.equal(read.memoryCalls,1);assert.equal(read.expansions[0].kind,'original-quote');assert.equal(read.checks.memoryBlocks,1);
  assert.ok(read.contextBudget.characters<=9000);assert.equal(read.parts.filter(p=>p.category==='identity').length,1);
  const toolResult=read.wire.messages.filter(m=>m.role==='tool');assert.ok(toolResult.length);assert.ok(toolResult.every(m=>!JSON.stringify(m).includes(read.expansions[0].text)),'original lives only in replaceable block');
  await send(a,'火星矿石玉米酥');const next=o.inspect({id:o.state().recent[0].id});assert.equal(next.status,'recorded');assert.equal(next.memories.length,0);assert.equal(next.expansions.length,0);
  assert.ok(!JSON.stringify(next.wire).includes(read.expansions[0].text));assert.equal(next.memoryCalls,0);
  const h=await ctx.agents.create({sessionId:'not-bound',agentOptions:{provider:'fish-rings-local-recorder',model:'inspect-only'}});
  const selection={provider:'fish-rings-local-recorder',model:'inspect-only'},set=await ctx.tools.resolve({agent:h.agent,modelSelection:selection,signal:new AbortController().signal});
  assert.ok(!ctx.tools.schemas(h.agent,set).some(t=>t.name==='fish_memory_read'));await set.dispose();await h.dispose();
  writeFileSync(join(dataHome,'NATIVE-DEMAND.json'),JSON.stringify({read,next},null,2));
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
