import assert from 'node:assert/strict';

async function until(read,condition){
 const end=Date.now()+45000;
 while(Date.now()<end){
  const value=await read();
  if(condition(value))return value;
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 throw Error('等待隔离聊天的后台回执超时');
}

export async function verifyLearningIntake({invoke,send}){
 const {sessionId:channel}=await invoke('/api/ordinary/start',{workspace:'own'});
 const preview=()=>invoke('/api/library/intake-preview',{channel});
 const jobs=async()=>(await invoke('/api/library/state')).learning.jobs;
 await send(channel,'合成积压：明天要画一座灯塔。');
 const first=await until(preview,p=>p.items.some(i=>i.snippet.includes('画一座灯塔')));
 assert.equal(first.enabled,false);
 const id=first.items.find(i=>i.snippet.includes('画一座灯塔')).id;
 await invoke('/api/library/intake-watch',{channel,enabled:true});
 const origin=(await jobs()).filter(j=>j.intakeKind==='future').length;
 const selected={channel,ids:[id],confirm:true};
 assert.equal((await invoke('/api/library/intake-submit',selected)).queued,1);
 assert.equal((await invoke('/api/library/intake-submit',selected)).queued,0);
 await send(channel,'合成后续：灯塔草图已经收好。');
 const all=await until(jobs,list=>list.filter(j=>j.intakeKind==='future').length===origin+1);
 const future=all.find(j=>j.intakeKind==='future');assert.equal(future.status,'queued');
 const stopped=await invoke('/api/library/intake-watch',{channel,enabled:false});assert.equal(stopped.cancelled,1);
 const after=await jobs();assert.equal(after.find(j=>j.id===future.id).status,'cancelled');
 assert.ok(after.some(j=>j.intakeKind==='selected'&&j.status==='queued'));
 await send(channel,'合成留给页面选择：下次整理纸模型。');
 await until(preview,p=>p.items.some(i=>i.snippet.includes('整理纸模型')));
 assert.equal((await invoke('/api/library/state')).learning.settings.enabled,false);
 return {oldSelected:true,repeatAppliedOnce:true,futureQueued:true,manualPreserved:true,unsentCancelled:true,modelScheduleOff:true};
}
