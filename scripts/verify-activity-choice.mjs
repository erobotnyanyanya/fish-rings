import assert from 'node:assert/strict';

// Real post-turn capture, interest adoption and receipt reads, using only the local recorder.
export async function verifyActivityChoice({invoke,send}) {
  const {sessionId:channel} = await invoke('/api/ordinary/start',{workspace:'own'});
  const scope = {workspace:'own',channel};
  const call = (path,body={}) => invoke(path,{...scope,...body});
  async function capture(rehearsal,line) {
    await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal});
    return send(channel,line);
  }
  async function until(read,accept) {
    for(let i=0;i<100;i++){
      const value=await read();
      if(accept(value))return value;
      await new Promise(done=>setTimeout(done,100));
    }
    assert.fail('local evaluation did not produce expected state');
  }
  async function adopt(key) {
    const topic=await until(async()=>(await call('/api/agency/interest-page')).items.find(i=>i.key===key),Boolean);
    await call('/api/agency/interest-choice',{key,action:'adopt',expectedRevision:topic.choice.revision});
  }
  await capture('birdsong','想试着分辨清晨听到的鸟鸣。'); await adopt('birdsong');
  await capture('spark','也想学着观察光线。'); await adopt('photography');
  const first=await call('/api/activity/choose');
  assert.equal(first.ordered.length,2);assert.ok(first.tied);
  assert.equal(first.ordered[0].title,'辨认鸟鸣');
  const quote='我们下次具体比较顺光和逆光。';
  await capture('diary_plan',quote);
  const next=await until(()=>call('/api/activity/choose'),v=>v.ordered[0]?.diaryQuotes.some(q=>q.text===quote));
  assert.equal(next.ordered.length,2);assert.equal(next.ordered[0].title,'摄影与光线');
  assert.notEqual(next.selectedId,first.selectedId);
  const detail=await call('/api/activity/inspect',{id:next.selectedId});
  assert.deepEqual(detail.comparison,next);assert.equal(detail.attempts.length,0);
  assert.equal(detail.comparison.ordered[1].title,'辨认鸟鸣');
  await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal:'none'});
  const wire=await send(channel,'你接下来想先做哪件事？');
  const memory=wire.parts.find(p=>p.category==='memory').text;
  assert.ok(memory.includes(next.ordered[0].question)&&memory.includes('"preferred":true'));
  await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});
  assert.ok((await call('/api/activity/inspect',{id:next.selectedId})).contentUnavailable);
  return {compared:2,newDiaryChangedPick:true,sourceQuote:true,alternativeVisible:true,previewAttempts:0,ordinaryReceivedPick:true,pausedDiaryHidden:true};
}
