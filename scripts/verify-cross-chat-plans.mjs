import assert from 'node:assert/strict';

// All messages enter through the host's ordinary chat, including the two similar plans.
export async function verifyCrossChatPlans({invoke,send,nextDay}){
 const start=async(workspace='own')=>(await invoke('/api/ordinary/start',{workspace})).sessionId;
 const a=await start(),b=await start(),demo=await start('example');
 const east='我们约好周六去东湾拍候鸟。',west='我们约好周六去西湾拍候鸟。',excluded='我们约好周六去北湾拍候鸟。';
 const changed='还是上次那件事，周日再去吧。';
 const open=(id,args={})=>invoke('/api/ordinary/plan-change',{id,...args});
 await send(a,east);await send(demo,excluded);
 await nextDay?.();
 const today=await start(),initial=(await invoke('/api/library/catalog',{})).snapshotId;
 const first=await send(today,changed),one=await open(first.id);
 const hit=one.options.find(x=>x.quote.quote===east);assert.ok(hit?.quote.otherChat);
 assert.ok(!one.options.some(x=>x.quote.quote===excluded));assert.equal(one.kind,'reschedule');assert.equal(one.now.quote,changed);
 if(nextDay)assert.notEqual(new Date(hit.quote.observedAt).toDateString(),new Date(one.now.observedAt).toDateString());
 await send(b,west);
 const second=await send(today,changed),two=await open(second.id);
 const left=two.options.find(x=>x.quote.quote===east),right=two.options.find(x=>x.quote.quote===west);
 assert.ok(left?.quote.otherChat&&right?.quote.otherChat);assert.notEqual(left.choice,right.choice);
 const panel=await open(second.id,{choice:right.choice});assert.equal(panel.before.quote,west);assert.equal(panel.after.quote,changed);
 assert.equal((await invoke('/api/library/catalog',{})).snapshotId,initial);
 await invoke('/api/ordinary/enable',{sessionId:b,enabled:false});
 await assert.rejects(open(second.id,{confirm:true,candidateId:panel.candidateId}));
 const retry=await send(today,changed),remaining=await open(retry.id);
 assert.ok(!remaining.options.some(x=>x.quote.quote===west));
 const pick=remaining.options.find(x=>x.quote.quote===east);
 const preview=await open(retry.id,{choice:pick.choice}),request={confirm:true,candidateId:preview.candidateId};
 assert.equal(preview.before.quote,east);assert.equal(preview.after.quote,changed);
 const committed=await open(retry.id,request);assert.deepEqual(await open(retry.id,request),committed);
 const leaf=(await invoke('/api/library/catalog',{query:'东湾'})).items.find(n=>n.path.startsWith('experiences/'));
 const history=await invoke('/api/library/experience-detail',{snapshotId:committed.snapshotId,path:leaf.path});
 assert.equal(history.before[0].quotes[0].quote,east);assert.equal(history.after[0].quotes[0].quote,changed);
 const newPlan=await send(today,'我们周日再去吧。');assert.ok(!newPlan.changeHint);
 return {ordinarySessions:true,unpublishedPlan:true,ambiguous:true,sidesMatch:true,exampleExcluded:true,pausedOriginExcluded:true,history:true,noImplicitSave:true};
}
