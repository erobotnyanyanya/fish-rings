import assert from 'node:assert/strict';

export async function verifyDiaryActivity({invoke,send}){
 const {sessionId:channel}=await invoke('/api/ordinary/start',{workspace:'own'});
 const scope={workspace:'own',channel};
 const call=(path,body={})=>invoke(path,{...scope,...body});
 const interests=()=>call('/api/agency/interest-page');
 const jobs=async()=>(await call('/api/activity/page')).items;
 await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'diary_plan'});
 await send(channel,'我们一起比较顺光和逆光。');
 let journal;
 for(let i=0;i<100;i++){
  journal=await call('/api/agency/diary');
  if(journal.summary?.next)break;
  await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(journal.entries.some(e=>e.section==='next'&&e.evidence.some(q=>q.text==='我们一起比较顺光和逆光。')));
 const before=await jobs();assert.equal(before.length,0);
 const interest=(await interests()).items.find(i=>i.key==='photography');
 await call('/api/agency/interest-choice',{key:interest.key,action:'adopt',expectedRevision:interest.choice.revision});
 const [planned]=await jobs();
 assert.equal(planned.plan.planningMethod,'diary-next-v1');assert.equal(planned.plan.question,journal.summary.next);
 const detail=await call('/api/activity/inspect',{id:planned.id});
 assert.ok(detail.diary.evidence.some(q=>q.speaker==='你'&&q.text==='我们一起比较顺光和逆光。'));
 await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'none'});
 const record=await send(channel,'那个小问题，接下来想怎么试？');
 assert.ok(record.parts.find(p=>p.category==='memory').text.includes(planned.plan.question));
 assert.equal((await jobs()).length,1);
 await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});
 assert.ok((await call('/api/activity/inspect',{id:planned.id})).contentUnavailable);
 assert.ok(!(await jobs()).some(j=>j.plan?.question===planned.plan.question));
 return {adoptionRequired:true,diaryQuestion:true,exactQuote:true,ordinaryReceivedPlan:true,oneActivity:true,pausedOriginHidden:true};
}