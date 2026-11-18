import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyLearningReceipts(root,home){
 const module=p=>import(pathToFileURL(join(root,p)).href);
 const product='claude-code/product/memory-tree/';
 const {MemoryTree}=await module(product+'index.mjs'),{createMaintenance}=await module(product+'maintenance.mjs');
 const {createKnowledge}=await module(product+'knowledge.mjs'),{createLearningJobs}=await module(product+'learning-jobs.mjs');
 const {startBridge}=await module('integrations/dsh-cognition-plugin/index.mjs'),{nativeLink}=await module('integrations/dsh-plugin/index.mjs');
 const DB=createRequire(join(realpathSync(root),'package.json'))('better-sqlite3');
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(home,'owner/workbench.sqlite'));
 let modelCalls=0;
 const llm={listProviders:()=>[{id:'local'}],listModels:async()=>[{id:'recorder'}],prepareCall:async config=>({config,async *stream(){
  modelCalls++;yield {type:'text-delta',text:JSON.stringify({version:1,candidates:[],questions:[]})};
  yield {type:'usage',usage:{inputTokens:40,outputTokens:8}};yield {type:'finish',reason:'stop'};
 }})};
 const bridge=await startBridge(llm,{listen:false,pairCode:'1'.repeat(64),maxOutputTokens:8192});
 const native=nativeLink(db,bridge);
 await native.choose({provider:'local',model:'recorder',reasoningEffort:'low'});
 const link={...native,async callBackground(a,s){await native.callBackground(a,s);throw Error('synthetic_dropped_reply');}};
 const jobs=createLearningJobs(tree,db,{knowledge:createKnowledge(tree,db),maintenance:createMaintenance(tree,db),link});
 try{
  const source=await tree.appendOriginal('合成验收：准备看春季星图。');
  const enqueue=()=>jobs.enqueue({operationId:randomUUID(),sourceIds:[source.eventId],effort:'max'});
  jobs.configure({enabled:true,effort:'max',startHour:0,endHour:24});
  const first=await enqueue();await jobs.tick();assert.equal(modelCalls,1);
  await assert.rejects(jobs.retry(first.id),/learning_delivery_unknown/);
  const receipt=await jobs.recoverReceipt(first.id);assert.equal(receipt.recovered,true);
  await jobs.tick();assert.equal(modelCalls,1);const j=await jobs.inspect(first.id);
  assert.equal(j.status,'ready');assert.equal(j.callReceipts.length,1);assert.equal(j.callReceipts[0].usage.outputTokens,8);
  assert.ok(j.callReceipts[0].recovered);assert.ok(!JSON.stringify(j.callReceipts).includes('receiptKey'));
  const second=await enqueue();await jobs.tick();assert.equal(modelCalls,2);
  assert.equal((await jobs.inspect(second.id)).callReceipts[0].usage,null);
  jobs.configure({enabled:false,effort:'max',startHour:0,endHour:24});
  assert.ok(!await tree.current());
  return {droppedAfterReturn:true,recoveredWithoutResend:true,oneKnownUsage:true,otherUsageUnknown:true,localCalls:2,providerCalls:0};
 }finally{await jobs.close();await bridge.close();db.close();await tree.close();}
}
