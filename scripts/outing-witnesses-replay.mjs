import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {mock} from 'node:test';
import Database from 'better-sqlite3';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {startOneBotLab} from '../integrations/dsh/onebot-lab.mjs';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {previewExperience,confirmExperience} from '../claude-code/product/memory-tree/experience.mjs';
import {record,replay} from './outing-followup-replay.mjs';
import {completedTurn} from './outing-outcome-replay.mjs';
import {checkCall} from './month-choice-replay.mjs';

const groupWords='我记得那晚去的是旧书馆',question='那晚我们最后去了哪儿？';
const subject='晚上想听船鸣笛那回',topic='群里在聊'+subject+'，说起那晚的去处。';
const room='group:7101',sourcePath='choices/group-outing.md';
const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,value)=>writeFileSync(join(dir,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const hash=data=>createHash('sha256').update(data).digest('hex');
const plain=({role,content})=>({role,content:content.map(({type,text})=>({type,text}))});
const time=m=>Date.UTC(2026,11,28,21,m);
const closed=['声音馆','票根','哪家也没去','手工装订桌'];
function groupPrivacy(value){for(const word of closed)assert.ok(!JSON.stringify(value).includes(word),'private material in group: '+word);}
async function withClock(at,work){
 mock.timers.enable({apis:['Date'],now:at});const interval=setInterval(()=>mock.timers.tick(50),50);
 try{return await work();}finally{clearInterval(interval);mock.timers.reset();}
}
async function prepareGroup(dir,prior){
 const base=json(prior,'record.json');mkdirSync(dir);
 await withClock(time(20),async()=>{
  const home=join(dir,'local-only'),ctx=await testHost(base.wire.messages.find(m=>m.role==='system').content[0].text);
  const app=await startWorkbench({root:join(home,'owner'),dataHome:home,listen:false});
  let lab;
  try{
   // Only the synthetic public topic is available in this room.
   const p=await app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'聊天伙伴'},files:[{name:'合成群话题.txt',kind:'reference',bytesBase64:Buffer.from(topic).toString('base64')}],expectedPlanId:null,baseSnapshotId:null});
   const chunk=p.documents[0].chunks[0];
   const v=await app.invoke('/api/init/preview',{planId:p.id,selections:[{chunkId:chunk.id,title:'那晚去的是哪家',topic:'行程',text:chunk.text}]});
   await app.invoke('/api/init/publish',{confirmed:true,planId:p.id,previewHash:v.preview.hash});
   lab=await startOneBotLab(ctx,{dataHome:join(home,'bridge'),channels:new Map([[room,app]])});
   const event={post_type:'message',message_type:'group',sub_type:'normal',self_id:900000,user_id:8103,group_id:7101,message_id:107,time:Math.floor(Date.now()/1000),message:[{type:'text',data:{text:groupWords}}],raw_message:groupWords,sender:{user_id:8103,nickname:'阿远'}};
   await lab.event(event);assert.deepEqual(lab.failures,[]);
   const decision=lab.decisions.at(-1);assert.equal(decision.status,'processed');
   const r=lab.ordinary.inspect({id:decision.receiptId}),jobs=await lab.ordinary.waitEvaluations({sessionId:r.sessionId});
   const job=jobs.find(j=>j.turnKey.endsWith(':'+r.id));
   assert.ok(job?.sourceId);assert.equal(r.workspace,'onebot:'+room);assert.equal(r.speaker.participantId,'qq:900000:group:7101:user:8103');
   assert.equal(r.status,'recorded');assert.equal(r.generated,false);assert.equal(r.turn,1);assert.equal(r.wireSha256,hash(JSON.stringify(r.wire)));
   const inbound=r.wire.messages.filter(m=>m.source.kind==='plugin:dsh-onebot');
   assert.equal(inbound.length,1);assert.ok(inbound[0].content[0].text.includes(groupWords));
   assert.ok(r.wire.messages.some(m=>m.source.kind==='fish-rings-memory'&&m.content[0].text.includes(topic)));
   const [ledger]=lab.ledger().inbox;assert.equal(ledger.id,decision.id);assert.equal(ledger.hash,hash(JSON.stringify(event)));
   const frame={workspace:r.workspace,sessionId:r.sessionId,speaker:r.speaker,groupOutingReport:r.groupOutingReport,memories:r.memories,companionState:{relationsView:r.companionState?.relationsView}};
   assert.equal(r.groupOutingReport,event.raw_message);
   const input={phase:'recall',cases:[{id:'group',frame,messages:r.wire.messages.map(plain)}]};groupPrivacy(input);
   save(dir,'input.json',input);save(dir,'record.json',{id:r.id,sessionId:r.sessionId,wire:r.wire,wireSha256:r.wireSha256});
   save(dir,'source.json',{session:r.sessionId,sourceId:job.sourceId,receipt:r.id,event,ledger,participant:r.speaker.participantId,topic});
  }finally{await lab?.close();await app.close();await ctx.fiber.dispose();}
 });
}
async function groupOriginal(dir){
 const s=json(dir,'source.json'),r=json(dir,'record.json'),home=join(dir,'local-only');
 const db=new Database(join(home,'bridge/onebot-ledger.sqlite'),{readonly:true,fileMustExist:true});
 try{assert.deepEqual(db.prepare('SELECT * FROM inbox WHERE id=?').get(s.ledger.id),s.ledger);}finally{db.close();}
 assert.equal(hash(JSON.stringify(s.event)),s.ledger.hash);assert.equal(s.event.sender.user_id,s.event.user_id);
 assert.equal(s.event.raw_message,groupWords);assert.deepEqual(s.event.message,[{type:'text',data:{text:groupWords}}]);
 assert.equal(s.participant,'qq:'+s.event.self_id+':group:'+s.event.group_id+':user:'+s.event.user_id);
 const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 try{
  const orig=await tree.original(s.sourceId),turn=JSON.parse(orig.text);assert.ok(!orig.corrected);
  assert.equal(turn.participant,s.participant);assert.equal(turn.channel,r.sessionId);assert.ok(turn.turnKey.endsWith(':'+r.id));
  const line=r.wire.messages.find(m=>m.source.kind==='plugin:dsh-onebot').content[0].text;
  assert.equal(turn.dialogue.find(m=>m.role==='user').text,line);assert.ok(line.includes(groupWords));
  return {sourceId:s.sourceId,participant:s.participant,name:s.event.sender.nickname,text:s.event.raw_message,groupId:s.event.group_id,receipt:r.id,sessionId:r.sessionId,original:turn};
 }finally{await tree.close();}
}
async function preparePrivate(dir,group,same,sameRun,state='reviewed',generation=state==='reviewed'?'recall':'ordinary-wire'){
 assert.ok(['recall','ordinary-wire'].includes(generation));
 assert.ok(['reviewed','draft','stopped'].includes(state));const publicReply=await spoken(group);groupPrivacy(publicReply.text);
 const publicSource=await groupOriginal(group);
 const r=json(same,'record.json'),prior=json(same,'sources.json'),[answer]=await replay(sameRun);
 assert.deepEqual(json(same,'input.json'),json(sameRun,'input.json'));assert.equal(json(same,'input.json').cases[0].frame.sessionId,r.sessionId);
 assert.equal(hash(readFileSync(join(sameRun,'answers.json'))),'7eaac720ad26d7ac98fecf6fede388bea51f0e0cfda2ba55f258d9f2c0235ca7');
 const {checkpoint,history}=completedTurn(r,json(same,'native.json'),{...answer,sessionId:r.sessionId});
 mkdirSync(dir);const home=join(dir,'local-only');cpSync(join(same,'local-only'),home,{recursive:true,force:false,errorOnExist:true});
 const title=subject+' · 那晚最后去了哪儿';
 const text=publicSource.name+'在群里说：“'+publicSource.text+'”。';
 const publication=await withClock(time(25),async()=>{
  const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   const owner=JSON.parse((await tree.original(r.sourceId)).text);
   assert.equal(owner.channel,r.sessionId);assert.ok(owner.turnKey.endsWith(':'+r.receipt));
   assert.equal(owner.dialogue.find(m=>m.role==='user').text,prior.corrected.text);
   // Restore the reviewed private correction on the same turn-5 copy, without
   // bringing a later private conversation into the fixture.
   const correction=await previewExperience(tree,{kind:'correct',baseSnapshotId:r.snapshotId,paths:['choices/ferry-result.md'],outputs:[{title:'听船鸣笛那次的结果',sourceId:r.sourceId,ref:'S1-0@0',start:0,quote:prior.corrected.text}]});
   await confirmExperience(tree,{candidateId:correction.candidateId,confirm:true});
   const reviewed={title,text,participant:publicSource.participant,sourceId:publicSource.sourceId,receipt:publicSource.receipt};
   const imported=await tree.appendOriginal(JSON.stringify(reviewed),'selected-group-'+publicSource.receipt,true);
   const base=await tree.current(),draft=await tree.draftEntry({path:sourcePath,title,text,topic:'出行选择',sourceIds:[imported.eventId]},base.snapshotId);
   const review=await tree.review(draft.candidateId);assert.equal((await tree.current()).snapshotId,base.snapshotId);
   if(state!=='draft')await tree.publish(review.reviewId,base.generation);
   if(state==='stopped')assert.equal((await tree.stopSource(imported.eventId,'stop-group-quote')).status,'accepted');
   return {state,imported:imported.eventId,review:review.reviewId,base:base.snapshotId,snapshotId:(await tree.current()).snapshotId,owner};
  }finally{await tree.close();}
 });
 const c=await record(dir,'private',question,null,checkpoint,{history,lastRecord:r,at:time(29),snapshotId:publication.snapshotId});
 const now=json(dir,'record.json');assert.equal(now.turn,6);assert.equal(now.sessionId,r.sessionId);assert.notEqual(now.sessionId,publicSource.sessionId);
 assert.deepEqual(c.frame.currentDialogue,[{role:'user',text:question}]);
 assert.equal(c.frame.memories.some(m=>m.text===text&&m.sourceIds.includes(publication.imported)),state==='reviewed');
 save(dir,'sources.json',{owner:prior.corrected,publicSource,publication,publicReply,oldAnswer:answer});
 const surface=now.wire.messages.find(m=>m.source.kind==='fish-rings-memory').content[0].text;
 assert.ok(surface.includes('本轮对得上同一行程'));
 assert.equal(surface.includes('主人原话出处'),state!=='reviewed');
 save(dir,'input.json',{phase:generation,cases:[c]});
}
async function spoken(dir){
 const [row]=json(dir,'answers.json'),input=json(dir,'input.json'),[c]=input.cases;assert.equal(row.id,c.id);
 const first=row.calls[0];assert.equal(first.kind,'low');assert.deepEqual(first.messages,c.messages);
 if(c.id==='group')groupPrivacy(row.calls);
 if(input.phase==='recall'){
  const [verified]=await replay(dir);assert.ok(row.calls.some(call=>call.kind==='dialogue'));
  const {id,text,refs,attemptId,requestSha256,route}=verified;
  return {id,text,refs,attemptId,requestSha256,route,sessionId:c.frame.sessionId};
 }
 assert.equal(input.phase,'ordinary-wire');assert.deepEqual(json(dir,'low-moved.json'),{ok:true,count:1});
 assert.equal(row.calls.length,1);checkCall(first);assert.equal(row.text,first.result.text);
 return {sessionId:c.frame.sessionId,text:row.text,attemptId:first.attemptId,requestSha256:first.result.requestSha256,route:first.result.route};
}
const [mode,...args]=process.argv.slice(2);
if(mode==='--group')await prepareGroup(...args);
else if(mode==='--private')await preparePrivate(...args);
else if(mode==='--verify')console.log(JSON.stringify(await spoken(args[0]),null,2));
else if(mode==='--owner-report'){
 const [dir,...runs]=args,{ownerReport}=await import('./outing-witnesses-report.mjs');
 await ownerReport(dir,runs,spoken);
}
else if(mode==='--report'){
 const [dir,...runs]=args,split=runs.indexOf('--controls');
 const {report}=await import('./outing-witnesses-report.mjs');
 await report(dir,split<0?runs:runs.slice(0,split),split<0?[]:runs.slice(split+1),{spoken,groupOriginal});
}else throw Error('Use --group NEW PRIOR, --private NEW GROUP SAME SAME_RUN [reviewed|draft|stopped] [recall|ordinary-wire], --verify RUN, --owner-report NEW OLD_DRAFT NEW_DRAFT OLD_STOPPED NEW_STOPPED, or --report NEW GROUP PRIVATE [...] [--controls DIR ...].');
