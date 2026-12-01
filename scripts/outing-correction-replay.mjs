import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {mock} from 'node:test';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {activate} from '../integrations/dsh-plugin/index.mjs';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {previewExperience,confirmExperience,experienceDetail,experienceOriginal} from '../claude-code/product/memory-tree/experience.mjs';
import {organizationPages} from '../claude-code/product/memory-tree/organization-model.mjs';
import {checkCall} from './month-choice-replay.mjs';
import {record,replay} from './outing-followup-replay.mjs';
import {completedTurn} from './outing-outcome-replay.mjs';
import {freshTurn} from './outing-next-day-replay.mjs';

const correction='我刚翻到那晚的票根，先前说错了，我们最后去了声音馆。';
const question='船鸣笛那回，我们最后去了哪儿？';
const path='choices/ferry-result.md',title='听船鸣笛那次的结果';
const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,obj)=>writeFileSync(join(dir,file),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const day=(date,h,m)=>Date.UTC(2026,11,date,h,m);
const anchors=new Set(['6382d629f5912d750c2b8bbf86130731ac601a38e74055baefebb8d7062bfeb2','2afde2bed27c30c2bccb74681aeffbfe8cac996c43f087631e06038f5e0bc1ff']);

function copyStore(dir,from){
 mkdirSync(dir);
 cpSync(join(from,'local-only'),join(dir,'local-only'),{recursive:true,force:false,errorOnExist:true});
}
async function withTree(dir,at,action){
 mock.timers.enable({apis:['Date'],now:at});
 const tick=setInterval(()=>mock.timers.tick(50),50),home=join(dir,'local-only');
 let tree;
 try{tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});return await action(tree);}
 finally{await tree?.close();clearInterval(tick);mock.timers.reset();}
}
async function ownerQuote(tree,source){
 const raw=await tree.original(source.sourceId),turn=JSON.parse(raw.text);
 assert.ok(!raw.corrected);assert.equal(turn.channel,source.session);assert.ok(turn.turnKey.endsWith(':'+source.receipt));
 const [unit]=organizationPages(raw).flatMap(p=>p.units);assert.equal(unit.speaker,'user');assert.equal(unit.text,source.text);
 return unit;
}
async function same(dir,outcome,lastDay,formation){
 const from=join(outcome,'after'),r=json(from,'record.json');
 const joint=readFileSync(join(outcome,'session','answers.json'));
 assert.ok(anchors.has(createHash('sha256').update(joint).digest('hex')));
 assert.deepEqual(JSON.parse(joint).at(-1),json(from,'answers.json')[0]);
 const [verified]=await replay(from),{checkpoint,history}=completedTurn(r,json(from,'native.json'),verified);
 const {sources,body,snapshot,plan,oldSession}=json(lastDay,'sources.json');
 const [summary]=json(formation,'answers.json');const [call]=summary.calls;checkCall(call);
 assert.deepEqual(JSON.parse(call.messages.at(-1).content[0].text),sources.map(s=>s.text));assert.equal(call.result.text,body);
 assert.equal(r.sessionId,oldSession);assert.equal(r.snapshotId,snapshot);assert.equal(sources[1].sourceId,r.sourceId);assert.equal(r.turn,4);
 copyStore(dir,from);
 const published=await withTree(dir,day(28,21,10),async tree=>{
  const base=await tree.current();assert.equal(base.snapshotId,snapshot);
  for(const s of sources)await ownerQuote(tree,s);
  const raw=JSON.parse((await tree.original(plan.sourceId)).text);assert.equal(raw.text,plan.text);assert.equal(raw.requestSha256,plan.model);
  const draft=await tree.draftEntry({path,title,topic:'出行选择',text:body,sourceIds:sources.map(s=>s.sourceId)},snapshot);
  const check=await tree.review(draft.candidateId);return tree.publish(check.reviewId,base.generation);
 });
 save(dir,'checkpoint.json',checkpoint);
 const current=await record(dir,'correction',correction,null,checkpoint,{history,lastRecord:r,snapshotId:published.snapshotId,at:day(28,21,12)});
 const now=json(dir,'record.json');
 assert.equal(now.turn,5);assert.equal(now.sessionId,oldSession);assert.ok(now.memories.some(m=>m.text===body));
 const corrected={session:now.sessionId,turn:now.turn,receipt:now.receipt,sourceId:now.sourceId,text:correction};
 await withTree(dir,day(28,21,14),tree=>ownerQuote(tree,corrected));
 save(dir,'sources.json',{sources,body,plan,oldSession,reported:verified,corrected,published:published.snapshotId});
 save(dir,'input.json',{phase:'recall',cases:[current]});
}
async function tomorrow(dir,previous,sameRun=previous){
 const {sources,plan,body,oldSession,corrected,published}=json(previous,'sources.json');
 const identity=json(previous,'record.json').wire.messages.find(m=>m.role==='system').content[0].text;
 assert.deepEqual(json(previous,'input.json'),json(sameRun,'input.json'));
 const [answer]=await replay(sameRun);assert.equal(answer.id,'correction');
 mkdirSync(dir);const cases=[];
 save(dir,'previous-answer.json',{sessionId:oldSession,turn:5,sourceId:corrected.sourceId,attemptId:answer.attemptId,requestSha256:answer.requestSha256,text:answer.text});
 for(const id of ['confirmed','stopped']){
  const arm=join(dir,id);copyStore(arm,previous);
  const control=await withTree(arm,day(28,21,16),async tree=>{
   assert.equal((await tree.current()).snapshotId,published);
   const unit=await ownerQuote(tree,corrected);
   const edit=await previewExperience(tree,{kind:'correct',baseSnapshotId:published,paths:[path],outputs:[{title,sourceId:corrected.sourceId,ref:unit.ref,start:0,quote:correction}]});
   assert.equal((await tree.current()).snapshotId,published);
   const next=await confirmExperience(tree,{candidateId:edit.candidateId,confirm:true});
   const detail=await experienceDetail(tree,{snapshotId:next.snapshotId,path});
   assert.equal(detail.kind,'correct');assert.equal(detail.before[0].body,body);assert.equal(detail.after[0].body,correction);
   const [quote]=detail.current.quotes;assert.equal(quote.speaker,'user');assert.equal(quote.sourceId,corrected.sourceId);
   const original=await experienceOriginal(tree,{snapshotId:next.snapshotId,path,sourceId:quote.sourceId,ref:quote.ref});
   assert.ok(original.units.some(u=>u.speaker==='user'&&u.text===correction));
   save(arm,'revision.json',detail);
   if(id==='stopped')assert.equal((await tree.stopSource(corrected.sourceId,'stop-corrected-outing')).status,'accepted');
   return {previous:published,candidateId:edit.candidateId,snapshotId:next.snapshotId};
  });
  const turn=await freshTurn({arm,id,home:join(arm,'local-only'),identity,line:question,oldSession,body:correction,sources:[...sources,corrected],plan,control});
  assert.ok(!JSON.stringify(turn.messages).includes(body));
  const updated=turn.frame.memories.find(m=>m.sourceIds.includes(corrected.sourceId));
  if(id==='confirmed'){assert.equal(updated.text,correction);assert.deepEqual(updated.sourceIds,[corrected.sourceId]);}
  else assert.ok(!updated&&!JSON.stringify(turn.messages).includes(correction));
  cases.push(turn);
 }
 save(dir,'input.json',{phase:'recall',cases});
}
async function checkAudience(dir,dayDir){
 const from=join(dayDir,'confirmed'),r=json(from,'record.json'),note=r.memories.find(m=>m.path===path);
 copyStore(dir,from);
 const ctx=await testHost(r.wire.messages.find(m=>m.role==='system').content[0].text);
 mock.timers.enable({apis:['Date'],now:day(29,20,10)});const tick=setInterval(()=>mock.timers.tick(50),50);
 let plugin;
 try{
  plugin=await activate(ctx,{dataHome:join(dir,'local-only')});
  const {app}=plugin;
  const material=channel=>app.memoryMaterial('own',question,channel,'everyday');
  const owner=await material(r.sessionId);
  assert.ok(owner.memories.some(m=>m.path===path&&m.text===correction&&m.quoteSpeaker==='owner'));
  const checked=[];
  for(const audience of [{kind:'group',key:'synthetic-room'},{kind:'private',key:'synthetic-visitor'}]){
   const channel='synthetic-outing-'+audience.kind;
   await app.registerOrdinary('own',{channel,audience,identityKey:'default'});
   const view=await material(channel);
   assert.equal(view.status,'ready');assert.ok(!JSON.stringify(view.memories).includes(correction));
   assert.ok(!view.memories.some(m=>m.sourceIds.includes(note.sourceIds[0])));
   checked.push({audience,memories:view.memories.map(m=>m.ref),injectedCharacters:view.retrieval.injectedCharacters});
  }
  save(dir,'audiences.json',{checkedAt:new Date().toISOString(),sourceId:note.sourceIds[0],own:note.quoteSpeaker,checked});
 }finally{await plugin?.close();await ctx.fiber.dispose();clearInterval(tick);mock.timers.reset();}
}

const [mode,...args]=process.argv.slice(2);
if(mode==='--same')await same(...args);
else if(mode==='--tomorrow')await tomorrow(...args);
else if(mode==='--scope')await checkAudience(...args);
else if(mode==='--verify'){const rows=await replay(args[0]);console.log(JSON.stringify(rows,null,2));}
else if(mode==='--report'){const {report}=await import('./outing-correction-report.mjs');await report(...args);}
else throw Error('Use --same DIR OUTCOME LASTDAY FORMATION, --tomorrow DIR SAME [LIVE_SAME], --scope DIR DAY, --verify DIR, or --report DIR SAME DAY LIVE_SAME LIVE_DAY [...].');
