import assert from 'node:assert/strict';

// The originals used for every step come from the ordinary DSH turn recorder.
export async function verifyExperience({invoke,send}){
 const {sessionId}=await invoke('/api/ordinary/start',{workspace:'own'});
 async function record(text){
  await send(sessionId,text);const end=Date.now()+30000;
  do{
   let cursor=null;
   do{const page=await invoke('/api/library/experience-sources',{cursor});
    const u=page.items.find(v=>v.speaker==='user'&&v.text===text);if(u)return u;
    cursor=page.next;
   }while(cursor);
   await new Promise(r=>setTimeout(r,200));
  }while(Date.now()<end);throw Error('缺少本地记录器接收的原话');
 }
 const current=async()=>(await invoke('/api/library/catalog')).snapshotId;
 const path='verify/cedar.md',other='verify/willow.md';
 async function add(p,title,text){
  const u=await record(text),d=await invoke('/api/draft',{baseSnapshotId:await current(),path:p,title,text,topic:'合成出行',sourceIds:[u.sourceId]});
  await invoke('/api/check',{candidateId:d.candidateId});await invoke('/api/publish',{candidateId:d.candidateId});return u;
 }
 const a=await add(path,'杉木钟出行','周六从杉木钟出发。'),unrelated=await add(other,'柳木钟出行','周六从柳木钟出发。');
 async function result(title,text){const u=await record(text);return {title,sourceId:u.sourceId,ref:u.ref,start:0,quote:text};}
 async function change(kind,paths,outputs){
  const p=await invoke('/api/library/experience-preview',{baseSnapshotId:await current(),kind,paths,outputs});
  const q={candidateId:p.candidateId,confirm:true},v=await invoke('/api/library/experience-confirm',q);
  assert.deepEqual(await invoke('/api/library/experience-confirm',q),v);
  return {outputs:p.after,snapshotId:v.snapshotId};
 }
 const detail=(v,p)=>invoke('/api/library/experience-detail',{snapshotId:v.snapshotId,path:p});
 const b=await result('杉木钟改期','还是那件事，改到周日。'),v2=await change('reschedule',[path],[b]);
 const c=await result('杉木钟纠正','刚才说错了，集合在南门。'),v3=await change('correct',[path],[c]);
 const d=await result('第一队测光','第一队早些去测光。'),e=await result('第二队签到','第二队在南门签到。');
 const split=await change('split',[path],[d,e]),branches=split.outputs.map(n=>n.path);
 const f=await result('青铜灯塔会合','两队合回一队，去青铜灯塔会合。'),merged=await change('merge',branches,[f]);
 const m=await detail(merged,merged.outputs[0].path);
 assert.deepEqual(m.before.map(n=>n.quotes[0].quote),[d.quote,e.quote]);assert.equal(m.after[0].quotes[0].quote,f.quote);
 for(const branch of m.before){const s=await detail(branch,branch.path);assert.equal(s.kind,'split');assert.equal(s.before[0].quotes[0].quote,c.quote);}
 assert.deepEqual((await detail(v3,path)).before[0].quotes.map(q=>q.quote),[b.quote]);
 assert.deepEqual((await detail(v2,path)).before[0].quotes.map(q=>q.quote),[a.text]);
 const side=await detail(merged,other);assert.equal(side.kind,'origin');assert.equal(side.current.quotes[0].quote,unrelated.text);
 const fresh=await invoke('/api/ordinary/start',{workspace:'own'}),receipt=await send(fresh.sessionId,f.title);
 const hit=receipt.memories.find(n=>n.path===merged.outputs[0].path);
 assert.equal(hit?.text,f.quote);assert.deepEqual(hit.sourceIds,[f.sourceId]);
 const wire=JSON.stringify(receipt.wire);assert.ok(wire.includes(f.quote));
 for(const old of [a.text,b.quote,c.quote,d.quote,e.quote])assert.ok(!wire.includes(old));
 return {recordedQuotes:7,changes:4,bothBranches:true,unrelatedSeparate:true,latestOnlyOnWire:true,retryOnce:true};
}
