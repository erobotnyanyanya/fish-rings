import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';
import {initializeRooms,withRoom,storeTurn,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';

const [mode,root]=process.argv.slice(2);
const data=join(root,'记录器'),library=join(data,'library-owner');
const question='潮线书签上有一道弯线，星图书签上有几颗星。你喜欢哪张？接下来你自己想试点什么？';
const agreement='关于交换书签，我们说好先各挑一张，再交换着看。';
const recall='上次聊书签，你当时说自己想试什么？';
const askAgreement='上次聊交换书签，我们约的是怎么挑？';
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const save=(file,body)=>writeFileSync(file,JSON.stringify(body,null,2)+'\n',{flag:'wx'});
async function work(fn){
 const app=await startWorkbench({root:join(library,'owner'),dataHome:library,listen:false});
 try{return await fn(app);}finally{await app.close();}
}
async function state(app,channel){
 const {interests,activities,intents}=await app.invoke('/api/agency/state',{channel});
 return {adopted:interests.items.filter(x=>x.choice.status==='adopted').map(x=>x.key),
  activities:activities.items.map(x=>x.id),intents:intents.map(x=>x.id),published:(await app.invoke('/api/state',{includeEntries:false})).current};
}
function pack(name,ids){
 const dir=join(root,name);mkdirSync(dir);
 save(join(dir,'input.json'),{phase:'recall',cases:ids.map(id=>read(join(data,id,'input.json')).cases[0])});
}
const turn=(id,role,words,mid)=>withRoom(data,id,lab=>storeTurn(data,id,role,words,mid,lab));
if(mode==='start'){
 mkdirSync(data);await initializeRooms(data);
 await turn('original-agreement','owner',agreement,101);
 const f=await turn('idea','owner',question,102);
 save(join(root,'before.json'),await work(app=>state(app,f.sessionId)));
 pack('opening',['idea']);
}else if(mode==='recall'){
 const [first]=await replay(join(root,'opening'));
 const receipt=read(join(data,'idea','record.json'));
 const original=await verifySource(data,'idea');
 const channel=receipt.sessionId;
 const sourceId=await work(async app=>{
  const binding=(await app.companionContext('own',channel)).agency.bindingRevision;
  const inbound=receipt.wire.messages.findLast(m=>m.source?.kind==='plugin:dsh-onebot');
  const job=await app.recordOrdinaryTurn('own',{channel,turnKey:'engcore-'+first.attemptId,bindingHash:binding,input:{
   participant:receipt.speaker.participantId,assistantKind:'model_reply',rehearsal:'none',
   dialogue:[{role:'user',text:inbound.content[0].text},{role:'assistant',text:first.text}]}});
  const saved=await app.waitOrdinaryEvaluation('own',job.id);
  assert.ok(saved.sourceId);
  return saved.sourceId;
 });
 const tree=await MemoryTree.open(join(library,'owner'),{dataHome:library});
 try{
  const s=await tree.original(sourceId);assert.ok(!s.corrected);
  const captured=JSON.parse(s.text);assert.equal(captured.dialogue.find(x=>x.role==='assistant').text,first.text);
  save(join(root,'自己的原话.json'),{sourceId,question:original.words,reply:first.text,request:first.requestSha256});
 }finally{await tree.close();}
 const later=await turn('remember','owner',recall,103);
 assert.ok(later.companionState?.relationsView?.evidence.some(e=>e.sourceId===sourceId&&e.quote===first.text&&e.speaker==='companion'));
 const practice=await turn('exchange','owner',askAgreement,104);
 assert.ok(practice.companionState?.relationsView?.evidence.some(e=>e.kind==='practice'&&e.quote===agreement));
 for(const role of ['other','group']){
  const f=await turn('private-'+role,role,recall,105);
  assert.ok(!JSON.stringify(f.wire).includes(first.text));
 }
 pack('later',['remember','exchange']);
}else if(mode==='verify'){
 const [first]=await replay(join(root,'opening')),rows=await replay(join(root,'later'));
 const basis=read(join(root,'自己的原话.json')),practice=await verifySource(data,'original-agreement');
 await work(async app=>{
  for(const [id,q] of [['remember',recall],['exchange',askAgreement]]){
   const {frame}=read(join(data,id,'input.json')).cases[0];
   const current=await app.companionContext('own',practice.session,q,practice.participant);
   assert.deepEqual(current.relationsView,frame.companionState.relationsView);
  }
 });
 const before=read(join(root,'before.json')),after=await work(app=>state(app,practice.session));
 assert.deepEqual(after,before);assert.deepEqual(after.adopted,[]);assert.deepEqual(after.activities,[]);assert.deepEqual(after.intents,[]);
 assert.match(rows[1].text,/各[^。！？]*(挑|选)[^。！？]*交换/u);
 assert.doesNotMatch(rows[1].text,/[？?]|要不要|补个?规矩/u);
 const file=join(root,'逐句核对.json'),report={first,basis,practice,rows,before,after};
 if(existsSync(file))assert.deepEqual(read(file),JSON.parse(JSON.stringify(report)));else save(file,report);
}else throw Error('expected start, recall or verify');
