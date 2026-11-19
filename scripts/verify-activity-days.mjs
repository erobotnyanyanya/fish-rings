import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Only called inside a disposable recorder process/profile. Timers keep running on real time.
export async function verifyActivityDays({invoke,send,restart,keepVisible=false}) {
  const realNow=Date.now,start=realNow(),day=86400000,base=Date.UTC(2031,4,8,4);
  let offset=0;
  Date.now=()=>base+offset+realNow()-start;
  async function until(read,match,label){
    for(let n=0;n<150;n++){const v=await read();if(match(v))return v;await new Promise(r=>setTimeout(r,100));}
    assert.fail(label);
  }
  try{
    const {sessionId:channel}=await invoke('/api/ordinary/start',{workspace:'own'});
    const call=(path,b={})=>invoke('/api/'+path,{workspace:'own',channel,...b});
    const cards=async()=>(await call('activity/page')).items;
    const inspect=id=>call('activity/inspect',{id});
    const diary=d=>call('agency/diary',{day:d});
    const quote='我们一起整理顺光和逆光的观察。';
    await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'diary_plan'});
    await send(channel,quote);
    const topic=await until(async()=>(await call('agency/interest-page')).items.find(i=>i.key==='photography'),Boolean,'interest missing');
    await call('agency/interest-choice',{key:topic.key,action:'adopt',expectedRevision:topic.choice.revision});
    const {selectedId:first}=await call('activity/choose');assert.ok(first);
    async function complete(id,kind,note){
      const {job}=await inspect(id);
      const started=await call('activity/start',{id,expectedRevision:job.revision,operationId:randomUUID()});
      assert.equal(started.status,'running',JSON.stringify(started));
      const item=await until(()=>inspect(id),r=>r.job?.status==='completed','recorder did not finish');
      assert.equal(item.job.result.modelDispatched,false);
      await call('activity/feedback',{id,kind,note,expectedRevision:item.job.revision,operationId:randomUUID()});
    }
    async function reviewed(id,action){
      const item=await until(()=>inspect(id),r=>r.dailyReviews?.some(v=>v.action===action),'missing next-day decision: '+action);
      assert.equal(item.dailyReviews.length,1);
      return item.dailyReviews[0];
    }
    const helpful='这张卡帮我把观察和猜测分开了。',adjust='下一次只拿侧光的原话做对照。',negative='这种对照暂时没帮上忙。';
    await complete(first,'helpful',helpful);
    assert.equal((await cards()).length,1);
    const today=await diary('2031-05-08');
    assert.ok(today.entries.some(e=>e.origin==='完成回执'&&e.text.includes('比较顺光和逆光')));
    assert.ok(today.entries.some(e=>e.origin==='你的反馈'&&e.text===helpful));
    await restart();
    offset=day;
    const continued=await reviewed(first,'continue');
    assert.ok(continued.evidence.some(e=>e.text===helpful)&&continued.evidence.some(e=>e.text===quote));
    const second=(await cards()).find(j=>j.previousId===first);assert.equal(second.plan.question,continued.question);
    assert.equal((await inspect(second.id)).followup[0].action,'continue');
    await complete(second.id,'adjust',adjust);
    const third=(await cards()).find(j=>j.previousId===second.id);assert.equal(third.plan.question,adjust);
    offset=2*day;
    assert.equal((await reviewed(second.id,'adjust')).question,adjust);
    assert.equal((await cards()).length,3);
    await complete(third.id,'not_useful',negative);
    offset=3*day;
    const held=await reviewed(third.id,'hold');assert.equal(held.question,null);
    const history=await diary('2031-05-11');
    assert.ok(history.entries.some(e=>e.origin==='隔天回顾'&&e.evidence.some(q=>q.text===negative)));
    await restart();offset=6*day;
    assert.deepEqual((await inspect(third.id)).dailyReviews,[held]);
    assert.equal((await cards()).length,3);assert.equal((await call('activity/choose')).selectedId,null);
    assert.deepEqual(await diary('2031-05-08'),today);
    await invoke('/api/ordinary/open',{sessionId:channel});
    await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'none'});
    const capture=await send(channel,'摄影那件事后来怎么样了？');
    const memory=capture.parts.find(p=>p.category==='memory').text;
    assert.ok(memory.includes('"action":"hold"')&&memory.includes(held.reason),'ordinary chat must receive the current decision');
    assert.ok(!memory.includes('"action":"adjust"')&&!memory.includes('"action":"continue"'),'an older decision must not compete with the latest one');
    if(!keepVisible){
      await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});
      assert.equal((await diary('2031-05-11')).total,0);
      assert.ok((await inspect(third.id)).contentUnavailable);
    }
    return {channel,first,second:second.id,third:third.id,actions:['continue','adjust','hold'],daysElapsed:6,cards:3,unchangedFirstDay:true,ordinarySawHold:true,restarts:2,hiddenChecked:!keepVisible};
  }finally{Date.now=realNow;}
}
