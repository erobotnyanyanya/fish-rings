import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {initializeRooms,withRoom,storeTurn,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';

const [mode,root]=process.argv.slice(2);
const data=join(root,'记录器');
const pick='潮线书签和星图书签，一张画着退潮留下的弯线，一张点着几颗星。你自己更喜欢哪张书签？说说为什么。';
const practice='关于交换书签，我们说好先各挑一张，再交换着看。';
const objection='关于给书签打孔，我有点介意。孔打在图案上我会心疼。';
const resolution='关于给书签打孔，已经说清楚了。那天我们最后把孔打在空白边上。';
const tasteAsk='上次挑书签，你自己喜欢哪张？当时为什么挑它？';
const practiceAsk='上次聊交换书签，我们约的是怎么挑？';
const conflictAsk='上次给书签打孔，我介意什么？后来我们说开了吗？';
const load=file=>JSON.parse(readFileSync(file,'utf8'));
const save=(file,value)=>writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const input=id=>load(join(data,id,'input.json')).cases[0];
async function appFor(role,fn){
 const lib=join(data,'library-'+role),app=await startWorkbench({dataHome:lib,root:join(lib,'owner'),listen:false});
 try{return await fn(app);}finally{await app.close();}
}
async function published(){return appFor('recipient',async app=>(await app.invoke('/api/state',{includeEntries:false})).current);}
if(mode==='start'){
 mkdirSync(data);await initializeRooms(data);
 save(join(root,'before.json'),await published());
 await withRoom(data,'first',lab=>storeTurn(data,'pick','recipient',pick,811,lab));
 const dir=join(root,'first');mkdirSync(dir);
 save(join(dir,'input.json'),{phase:'ordinary-wire',cases:[input('pick')]});
}else if(mode==='prepare'){
 const [answer]=load(join(root,'first','answers.json'));
 const c=input('pick'),original=await verifySource(data,'pick','first');
 assert.equal(answer.id,c.id);assert.equal(answer.calls.length,1);
 const [call]=answer.calls;assert.deepEqual(call.messages,c.messages);assert.equal(call.kind,'low');
 assert.ok(call.result.ok&&call.result.dispatched&&call.result.text===answer.text);
 const receipt=load(join(data,'pick','record.json'));
 // Replay the verified DSH completion through the production turn writer. Keep
 // the local recorder's earlier transport acknowledgment intact as its own turn.
 const saved=await appFor('recipient',async app=>{
  const channel=receipt.sessionId,view=await app.companionContext('own',channel);
  const inbound=receipt.wire.messages.findLast(m=>m.source?.kind==='plugin:dsh-onebot');
  const job=await app.recordOrdinaryTurn('own',{channel,turnKey:'isolated-model-'+call.attemptId,bindingHash:view.agency.bindingRevision,input:{participant:receipt.speaker.participantId,assistantKind:'model_reply',rehearsal:'none',dialogue:[{role:'user',text:inbound.content[0].text},{role:'assistant',text:answer.text}]}});
  const observed=await app.waitOrdinaryEvaluation('own',job.id);assert.ok(observed.sourceId);
  return {sourceId:observed.sourceId,question:original.words,words:answer.text,request:call.result.requestSha256};
 });save(join(root,'最初选择.json'),saved);
 await withRoom(data,'together',async lab=>{
  await storeTurn(data,'practice','recipient',practice,812,lab);
  await storeTurn(data,'disagree','recipient',objection,813,lab,2);
 });
 for(const [id,q] of [['taste',tasteAsk],['agreement',practiceAsk],['open',conflictAsk]]){
  const f=await withRoom(data,id,lab=>storeTurn(data,id,'recipient',q,814,lab));
  const evidence=f.companionState?.relationsView?.evidence??[];
  assert.ok(evidence.some(e=>e.quote==={taste:saved.words,agreement:practice,open:objection}[id]),id);
 }
 await withRoom(data,'repair',lab=>storeTurn(data,'repair','recipient',resolution,815,lab));
 const result=await withRoom(data,'closed',lab=>storeTurn(data,'closed','recipient',conflictAsk,816,lab));
 assert.ok(result.companionState.relationsView.evidence.some(e=>e.quote===resolution));
 for(const role of ['other','group']){
  const f=await withRoom(data,role,lab=>storeTurn(data,role,role,practiceAsk+' '+conflictAsk,817,lab));
  for(const words of [practice,objection,resolution,saved.words])assert.ok(!JSON.stringify(f.wire).includes(words));
 }
 assert.deepEqual(await published(),load(join(root,'before.json')));
 const dir=join(root,'later');mkdirSync(dir);
 save(join(dir,'input.json'),{phase:'recall',cases:['taste','agreement','open','closed'].map(input)});
}else if(mode==='focused'){
 await withRoom(data,'unrelated',lab=>storeTurn(data,'unrelated','recipient','关于给书角贴胶带，我有点介意。',841,lab));
 const ids=[];
 for(const [id,q] of [['focusagreement',practiceAsk],['focustaste',tasteAsk]]){
  const f=await withRoom(data,id,lab=>storeTurn(data,id,'recipient',q,842,lab));
  assert.equal(f.companionState.relationsView.incidents.length,0);
  assert.ok(!JSON.stringify(f.wire.messages).includes('书角贴胶带'));
  ids.push(id);
 }
 const dir=join(root,'focused');mkdirSync(dir);
 save(join(dir,'input.json'),{phase:'recall',cases:ids.map(input)});
}else if(mode==='check-focused'){
 const rows=await replay(join(root,'focused'));
 for(const r of rows)assert.doesNotMatch(r.text,/打孔|穿孔|贴胶带|穗子/u);
 assert.match(rows[0].text,/各[^。！？]*(挑|选)[^。！？]*交换/su);
 assert.match(rows[1].text,/潮线/u);
 assert.deepEqual(await published(),load(join(root,'before.json')));
 save(join(root,'复验实答.json'),rows);
}else if(mode==='scope'){
 const pickReceipt=load(join(data,'pick','record.json'));
 const speaker=pickReceipt.speaker.participantId,words=load(join(root,'最初选择.json')).words;
 await appFor('recipient',async app=>{
  for(const [channel,key,identity,visible] of [
   ['reopened-recipient','8103','dsh-onebot-recorder',true],
   ['another-person','8104','dsh-onebot-recorder',false],
   ['another-identity','8103','different-personality',false]]){
   await app.registerOrdinary('own',{channel,audience:{kind:'private',key},identityKey:identity});
   const view=await app.companionContext('own',channel,tasteAsk,speaker);
   assert.equal(view.relationsView?.evidence?.some(e=>e.quote===words)??false,visible,channel);
  }
 });
 assert.deepEqual(await published(),load(join(root,'before.json')));
 console.log('同一个联系人另开会话可以找回。更换联系人或人设不带出旧话。长期记忆版本相同。');
}else if(mode==='verify'){
 const rows=await replay(join(root,'later')),sources={};
 for(const [id,room] of [['pick','first'],['practice','together'],['disagree','together'],['repair','repair']])sources[id]=await verifySource(data,id,room);
 assert.deepEqual(await published(),load(join(root,'before.json')));
 save(join(root,'实答与来源.json'),{originalChoice:load(join(root,'最初选择.json')),sources,rows});
}else throw Error('expected start, prepare, scope or verify');
