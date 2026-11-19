import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyTopicFeedback({invoke,send}){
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
 const picked=await send(channel,'我指的是镜头校准。');assert.deepEqual(picked.language.find(w=>w.selectedForTurn)?.meanings,['镜头校准']);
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
