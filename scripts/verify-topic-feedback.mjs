import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyRepairFollowup({invoke,send,restart}){
 const start=()=>invoke('/api/ordinary/start',{workspace:'own'});
 const {sessionId:channel}=await start(),{sessionId:other}=await start();
 const state=(c=channel)=>invoke('/api/agency/repair',{workspace:'own',channel:c});
 const lines=['你误会我为什么改时间了。','这件误会先放一放。','我们接着谈刚才的误会。','这次误会已经说清楚了。'];
 async function phase(index,step){
  await send(channel,lines[index]);
  for(let i=0;i<80;i++){
   const s=await state();
   if(s?.phase===step){assert.deepEqual(s.steps.map(e=>e.quote),lines.slice(0,index+1));return s;}
   await new Promise(r=>setTimeout(r,100));
  }
  throw Error('当前误会未切换到 '+step);
 }
 await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'repair'});
 await phase(0,'open');assert.equal(await state(other),null);
 const next=await send(channel,'聊聊窗边的小船。');assert.equal(next.companionState.repair.topic,lines[0]);
 if(restart){await restart();await invoke('/api/ordinary/open',{sessionId:channel});}
 assert.equal((await state()).phase,'open');await phase(1,'pause');
 const paused=await send(channel,'聊聊今天的风。');assert.equal(paused.companionState.repair.phase,'pause');assert.ok(!paused.companionState.repair.topic);
 await phase(2,'resume');await phase(3,'close');
 const history=await invoke('/api/agency/repair-history',{workspace:'own',channel});assert.deepEqual(history.items[0].steps.map(e=>e.quote),lines);
 const foreign=await invoke('/api/agency/repair-history',{workspace:'own',channel:other});assert.equal(foreign.items.length,0);
 const after=await send(channel,'换一本书。');assert.equal(after.companionState.repair,null);
 const day=await invoke('/api/agency/diary',{workspace:'own',channel});
 assert.ok(day.entries.some(e=>JSON.stringify(e).includes(lines[3])));
 await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});assert.equal(await state(),null);
 return {fourSteps:true,otherChatIsolated:true,pausedTopicHidden:true,closed:true,restarted:!!restart};
}

export async function verifyTopicFeedback({invoke,send,explicitQuestion=true}){
 const {sessionId:channel}=await invoke('/api/ordinary/start',{workspace:'own'});
 const options={channel,workspace:'own'};
 const offer=title=>invoke('/api/agency/offer',{...options,title,note:'核对本地演练中的两个安排',kind:'followup',sourceIds:[],operationId:randomUUID()});
 const later=await offer('松塔试拍'),other=await offer('松塔选片');
 await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'topic_later'});
 const first=await send(channel,'松塔试拍晚两小时聊。');
 assert.ok(first.topicChoices.some(g=>g.id===later.id));
 let state;
 for(let i=0;i<80;i++){
  state=await invoke('/api/agency/state',options);
  if(state.intents.find(i=>i.id===later.id)?.topicHoldUntil)break;
  await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(state.intents.find(i=>i.id===later.id)?.topicHoldUntil>Date.now());
 assert.ok(state.history.some(e=>e.intentId===later.id&&e.note==='松塔试拍晚两小时聊。'));
 const queued=await send(channel,'聊点别的。');
 assert.ok(!queued.companionState.agency.goals.some(i=>i.id===later.id));
 assert.ok(queued.companionState.agency.goals.some(i=>i.id===other.id));
 assert.ok(!queued.parts.find(p=>p.category==='memory').text.includes('松塔试拍'));
 await invoke('/api/agency/change',{...options,id:later.id,action:'resume'});
 await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'none'});
 const resumed=await send(channel,'继续聊。');assert.ok(resumed.companionState.agency.goals.some(i=>i.id===later.id));
 const source=await invoke('/api/original',{text:'合成小堤可以指码头集合，也可以指镜头校准。',operationId:randomUUID()});
 for(const meaning of ['码头集合','镜头校准'])await invoke('/api/library/learn',{channel,term:'合成小堤',meaning,sourceIds:[source.eventId],basis:[{ref:'S1-0',quote:meaning}],confirm:true});
 const ambiguous=await send(channel,'说说合成小堤');assert.equal(ambiguous.language.find(w=>w.term==='合成小堤')?.ambiguous,true);
 if(explicitQuestion)assert.equal(ambiguous.askedWord.term,'合成小堤');
 const chosen=explicitQuestion?ambiguous.askedWord.meanings[1]:'镜头校准';
 const picked=await send(channel,explicitQuestion?'第二个。':'我指的是镜头校准。');assert.deepEqual(picked.language.find(w=>w.selectedForTurn)?.meanings,[chosen]);
 if(explicitQuestion)assert.ok(picked.parts.some(p=>p.role==='assistant'&&p.text.includes('是哪种意思')&&p.text.includes(chosen)));
 const reset=await send(channel,'再说说合成小堤');assert.equal(reset.language.find(w=>w.term==='合成小堤')?.ambiguous,true);
 const {sessionId:second}=await invoke('/api/ordinary/start',{workspace:'own'});
 const isolated=await send(second,'我指的是镜头校准。');assert.ok(!isolated.language.some(w=>w.selectedForTurn));
 // Session idle precedes completion of the independent post-turn evaluation.
 let jobs=[];
 for(let i=0;i<100;i++){
  jobs=(await invoke('/api/evaluation/state',options)).jobs;
  if(jobs.length===6&&jobs.every(j=>['completed','no_change'].includes(j.status)))break;
  await new Promise(r=>setTimeout(r,100));
 }
 assert.equal(jobs.length,6);
 assert.ok(jobs.every(j=>['completed','no_change'].includes(j.status)));
 const journal=await invoke('/api/agency/diary',options);
 assert.ok(journal.day&&journal.entries.some(e=>e.origin==='聊天原话'));
 assert.ok(journal.entries.some(e=>e.section==='next'&&e.text.includes('松塔选片')));
 assert.equal((await invoke('/api/agency/diary',{...options,day:journal.day})).total,journal.total);
 const shuffled=await invoke('/api/agency/diary',{...options,random:true});assert.equal(shuffled.day,journal.day);
 await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});
 assert.equal((await invoke('/api/agency/diary',{...options,day:journal.day})).total,0);
 return {diaryByDate:true,diaryRandom:true,pausedDiaryHidden:true,postponedOne:true,similarPlanKept:true,originalVisible:true,resumed:true,wordChoiceOneTurn:true,chatIsolated:true};
}
