import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// A fresh recorder profile supplies both the ordinary conversation and the resulting diary.
export async function verifyActivitySchedule({invoke,send,restart,keepVisible=false}){
  const {sessionId:channel}=await invoke('/api/ordinary/start',{workspace:'own'});
  const call=(path,body={})=>invoke('/api/'+path,{workspace:'own',channel,...body});
  const schedule=()=>call('activity/schedule'),history=id=>call('activity/schedule-history',{id});
  const inspect=id=>call('activity/inspect',{id});
  const ids=async()=>(await call('activity/page')).items.map(job=>job.id).sort();
  async function wait(read,accept,message){
    for(let i=0;i<150;i++){
      const result=await read();
      if(accept(result))return result;
      await new Promise(done=>setTimeout(done,100));
    }
    assert.fail(message);
  }
  async function chat(rehearsal,line){
    await invoke('/api/ordinary/rehearsal',{sessionId:channel,rehearsal});
    return send(channel,line);
  }
  async function adopt(key){
    const topic=await wait(async()=>(await call('agency/interest-page')).items.find(i=>i.key===key),Boolean,'missing interest');
    await call('agency/interest-choice',{key,action:'adopt',expectedRevision:topic.choice.revision});
  }
  await chat('birdsong','想试着分辨清晨听到的鸟鸣。');await adopt('birdsong');
  await chat('spark','也想学着观察光线。');await adopt('photography');
  const first=await schedule(),bird=first.entries[0].id;
  assert.deepEqual(first.entries.map(e=>e.title),['辨认鸟鸣','摄影与光线']);
  assert.equal(first.entries[0].day,first.start);assert.ok(first.entries[1].day>first.start);
  const quote='我们下次具体比较顺光和逆光。',feedback='下次只拿侧光的原话做对照。';
  await chat('diary_plan',quote);
  const revised=await wait(schedule,p=>p.entries[0]?.title==='摄影与光线','diary did not change order');
  assert.equal(revised.entries[1].id,bird);assert.ok(revised.entries[1].day>first.start);
  const diaryMove=(await history(bird)).items.find(m=>m.cause?.diaryQuotes.some(q=>q.text===quote));
  assert.ok(diaryMove&&diaryMove.from===first.start&&diaryMove.to===revised.entries[1].day);
  const photo=revised.entries[0].id;
  const settings=(await call('agency/state')).settings;
  await call('agency/settings',{...settings,expectedRevision:settings.revision,quietStart:0,quietEnd:0});
  const begun=await call('activity/start',{id:photo,expectedRevision:(await inspect(photo)).job.revision,operationId:randomUUID()});
  assert.equal(begun.status,'running');
  const done=await wait(()=>inspect(photo),r=>r.job?.status==='completed','recorder did not finish activity');
  assert.equal(done.job.result.modelDispatched,false);
  await schedule(); // capture the open slot before feedback proposes a different next step
  await call('activity/feedback',{id:photo,kind:'adjust',note:feedback,expectedRevision:done.job.revision,operationId:randomUUID()});
  const adjusted=await schedule();
  assert.equal(adjusted.entries[0].question,feedback);assert.ok(adjusted.entries[0].day>first.start);
  assert.equal(adjusted.entries[1].id,bird);assert.ok(adjusted.entries[1].day>adjusted.entries[0].day);
  const moves=await history(bird);
  assert.ok(moves.items.some(m=>m.cause?.feedback?.note===feedback&&m.cause?.completion===done.job.result.completion));
  const cards=await ids();await restart();
  assert.deepEqual(await schedule(),adjusted);assert.deepEqual(await history(bird),moves);assert.deepEqual(await ids(),cards);
  await invoke('/api/ordinary/open',{sessionId:channel});
  const receipt=await chat('none','接下来几天想先做哪件事？');
  const wire=receipt.parts.find(p=>p.category==='memory').text;
  for(const entry of adjusted.entries)assert.ok(wire.includes(entry.day)&&wire.includes(entry.question),'missing dated activity in ordinary chat');
  if(!keepVisible){
    const far=new Date(Date.parse(first.start+'T00:00:00Z')+19*86400000).toISOString().slice(0,10);
    const rev=(await inspect(bird)).job.revision;
    const booking={id:bird,expectedRevision:rev,day:far,operationId:randomUUID()};
    const booked=await call('activity/book',booking);
    assert.deepEqual(await call('activity/book',booking),booked);
    const other=adjusted.entries.find(e=>e.id!==bird).id;
    await assert.rejects(call('activity/book',{id:other,expectedRevision:(await inspect(other)).job.revision,day:far,operationId:randomUUID()}));
    await assert.rejects(call('activity/start',{id:bird,expectedRevision:booked.revision,operationId:randomUUID()}));
    await restart();
    assert.equal((await schedule()).entries.find(e=>e.id===bird).day,far);
    assert.notEqual((await call('activity/choose')).selectedId,bird);
    assert.ok((await history(bird)).items.some(m=>m.to===far&&m.reason.includes(far)));
    await call('activity/book',{id:bird,expectedRevision:booked.revision,day:null,operationId:randomUUID()});
    assert.deepEqual(await ids(),cards);
    assert.ok((await schedule()).entries.find(e=>e.id===bird).day<far);
    await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});
    assert.deepEqual((await schedule()).entries,[]);assert.deepEqual((await history(bird)).items,[]);
  }
  return {channel,bird,diaryMove:true,feedbackMove:true,linkedResult:true,sameCard:true,restart:true,chatDates:2,hiddenChecked:!keepVisible};
}
