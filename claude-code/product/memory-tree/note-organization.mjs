import {createHash,randomUUID} from 'node:crypto';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const excerpts=text=>[...text.matchAll(/[「“《]([^」”》\n]{4,100})[」”》]/gu)].map(m=>m[1]);

// Only put a semantic line on the graph when two dated, readable statements
// provide the bridge. Matching a category only populates the related list.
function relation(left,right,cfg){
 for(const a of left.evidence)for(const b of right.evidence){
  if(!a.turnId||!b.turnId||a.sourceId===b.sourceId||a.at===b.at)continue;
  const [earlier,later]=a.at<b.at?[a,b]:[b,a];
  const [from,to]=a.at<b.at?[left.id,right.id]:[right.id,left.id];
  const quoted=excerpts(later.quote).find(q=>earlier.quote.includes(q));
  let kind,reason;
  if(cfg.doctorFollowUps&&quoted&&/[？?]|为什么|怎么|哪一|什么时候/u.test(later.quote)&&/说|提到|问过|那句|刚才/u.test(later.quote)){
   kind='follow-up';reason='后一句逐字引用了「'+quoted+'」并继续追问。';
  }else if(cfg.doctorProgress&&(later.parentId===earlier.turnId||
    quoted&&/上次|之前|先前|昨天|前次/u.test(later.quote)&&/改到|改成|延期|取消了|已经完成|后来完成/u.test(later.quote)&&/约|计划|准备|安排/u.test(earlier.quote))){
   kind='progress';reason=quoted?'后一句点名「'+quoted+'」，交代了先前安排的变化。':'后一次活动纠正指向记录中的原建议。';
  }
  if(kind)return {from,to,kind,reason,evidence:[earlier,later]};
 }
 return null;
}

export function noteOrganization(db,tree,maintenance,map){
 db.exec(`CREATE TABLE IF NOT EXISTS note_organization(scope TEXT NOT NULL,channel TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(scope,channel));
 CREATE TABLE IF NOT EXISTS note_organization_history(scope TEXT NOT NULL,channel TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,
 PRIMARY KEY(scope,channel,id));
 CREATE TABLE IF NOT EXISTS note_steps(scope TEXT NOT NULL,channel TEXT NOT NULL,steps INTEGER NOT NULL DEFAULT 0,last_seq INTEGER NOT NULL DEFAULT -1,
 compacted INTEGER NOT NULL DEFAULT 0,ready INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(scope,channel));`);
 const receipt=db.prepare('SELECT data FROM note_organization WHERE scope=? AND channel=?');
 const stepRow=db.prepare('SELECT * FROM note_steps WHERE scope=? AND channel=?');
 db.exec('CREATE TABLE IF NOT EXISTS note_processed_sources(scope TEXT NOT NULL,channel TEXT NOT NULL,source_id TEXT NOT NULL,PRIMARY KEY(scope,channel,source_id))');
 const processed=db.prepare('INSERT OR IGNORE INTO note_processed_sources VALUES(?,?,?)');
 const recent=db.prepare("SELECT json_extract(data,'$.sourceId') AS id FROM companion_evaluations WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.sourceId') IS NOT NULL ORDER BY rowid DESC LIMIT 12");
 const pendingSources=db.prepare("SELECT json_extract(e.data,'$.sourceId') AS id FROM companion_evaluations e WHERE json_extract(e.data,'$.channel')=? AND json_extract(e.data,'$.sourceId') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM note_processed_sources p WHERE p.scope=? AND p.channel=? AND p.source_id=json_extract(e.data,'$.sourceId')) ORDER BY e.rowid");
 const tails=new Map();
 function serial(scope,channel,fn){
  const key=JSON.stringify([scope,channel]),prior=tails.get(key)??Promise.resolve();
  const task=prior.catch(()=>{}).then(fn);tails.set(key,task);
  return task.finally(()=>{if(tails.get(key)===task)tails.delete(key);});
 }
 async function view(ctx,stored,runId){
  const {scope,channel,guard,canCite}=ctx;
  await guard();const head=await tree.head();
  let doc=stored;
  if(!doc){
   const row=runId?db.prepare('SELECT data FROM note_organization_history WHERE scope=? AND channel=? AND id=?').get(scope,channel,runId):receipt.get(scope,channel);
   if(runId&&!row)throw Error('source_unavailable');
   doc=row?JSON.parse(row.data):null;
  }
  const base=await map.act(scope,{action:'note-map'},guard,canCite,runId?doc?.selected:undefined);
  const items=[];
  for(const item of base.items){
   const evidence=(await Promise.all(item.sourceIds.map(id=>map.evidence(scope,channel,id)))).flat();
   items.push({...item,title:item.text.split(/\r?\n/u)[0].slice(0,64),origin:'companion',evidence});
  }
  for(const id of doc?.recent??[]){
   if(items.some(n=>n.sourceIds.includes(id))||!await canCite(id))continue;
   const evidence=await map.evidence(scope,channel,id);
   if(!evidence.length)continue;
   const lead=evidence.find(s=>s.speaker==='主人')??evidence[0];
   items.push({id,text:lead.quote,title:lead.quote.slice(0,64),group:null,reason:null,joined:false,sourceIds:[id],origin:doc.origin,evidence});
  }
  const current=new Map(items.map(i=>[i.id,hash([i.id,i.group,i.reason,i.sourceIds,i.evidence])]));
  const valid=e=>current.has(e.from)&&current.get(e.from)===e.hashFrom&&current.get(e.to)===e.hashTo;
  const expose=e=>{const {hashFrom,hashTo,...rest}=e;return rest;};
  const byId=new Map(items.map(i=>[i.id,i]));
  const links=base.links.map(e=>({...e,kind:'companion',origin:'companion',
   evidence:[byId.get(e.from).evidence[0],byId.get(e.to).evidence[0]]}));
  links.push(...(doc?.links??[]).filter(valid).map(expose));
  await guard();
  if(await tree.head()!==head)throw Error('request_stale');
  const history=db.prepare("SELECT id,json_extract(data,'$.origin') AS origin,json_extract(data,'$.trigger') AS trigger,json_extract(data,'$.steps') AS steps,json_extract(data,'$.at') AS at FROM note_organization_history WHERE scope=? AND channel=? ORDER BY rowid DESC LIMIT 30").all(scope,channel);
  return {items,links,history,related:(doc?.related??[]).filter(valid).map(expose),
   lastRun:doc?{origin:doc.origin,trigger:doc.trigger??null,steps:doc.steps??null,threshold:doc.threshold??null,at:doc.at,id:doc.id,check:doc.check,jobs:doc.jobs.filter(j=>j.sourceIds.every(id=>items.some(i=>i.sourceIds.includes(id))))}:null};
 }
 async function run(ctx,origin,boundary){
  const {scope,channel,guard,canCite}=ctx;await guard();
  const current=await maintenance.settings(),head=await tree.head(),snapshot=(await tree.current())?.snapshotId??null;
  const rows=boundary?pendingSources.all(channel,scope,channel):recent.all(channel);
  // Previous turns can supply the other end of a later update or question.
  // Only newly consumed turns should generate another draft.
  const freshIds=new Set(rows.map(r=>r.id));
  const contextIds=boundary?[...freshIds,...recent.all(channel).map(r=>r.id)]:[...freshIds];
  const stored={origin,at:Date.now(),trigger:boundary?.trigger??'manual',steps:boundary?.steps??null,
   threshold:boundary?.threshold??null,recent:[...new Set(contextIds)],links:[],related:[],jobs:[],check:null};
  const available=[];for(const id of stored.recent)if(await canCite(id))available.push(id);
  stored.recent=available;
  const graph=await view(ctx,stored);
  const keys=new Map(graph.items.map(i=>[i.id,hash([i.id,i.group,i.reason,i.sourceIds,i.evidence])]));
  stored.selected={choices:graph.items.filter(i=>i.origin==='companion').map(({id,group,reason,sourceIds})=>({id,group,reason,sourceIds})),
   links:graph.links.map(({from,to,reason})=>({from,to,reason}))};
  stored.id=hash([scope,channel,origin,boundary?.seq??randomUUID(),head,snapshot,[...keys],graph.links,current.doctorProgress,current.doctorFollowUps,current.doctorRelated]);
  if(origin==='doctor'){
   const checked=await maintenance.doctor();
   stored.check={id:checked.id,integrity:checked.integrity};
   if(checked.integrity!=='ok')throw Error('publication_corrupt');
  }
  const groups=new Map();
  for(const item of graph.items){
   if(boundary&&item.origin!=='companion'&&!freshIds.has(item.id))continue;
   const name=item.group??'近期对话',ids=groups.get(name)??new Set();
   for(const id of item.sourceIds)ids.add(id);
   groups.set(name,ids);
  }
  for(const [name,ids] of groups){
   const all=[...ids];
   for(let at=0;at<all.length;at+=20){
    await guard();
    const sourceIds=all.slice(at,at+20);
    const selected=graph.items.filter(i=>i.group===name&&sourceIds.includes(i.id));
    const suggestions={group:name,choices:selected.map(i=>({id:i.id,reason:i.reason})),
     links:stored.selected.links.filter(e=>selected.some(i=>i.id===e.from||i.id===e.to))};
    const operationId=hash([scope,channel,head,snapshot,sourceIds,suggestions]);
    const job=await maintenance.prepare({mode:'excerpt',sourceIds,operationId},suggestions);
    stored.jobs.push({id:job.id,group:name,count:sourceIds.length,sourceIds});
   }
  }
  const companionPairs=new Set(stored.selected.links.map(e=>JSON.stringify([e.from,e.to].sort())));
  const similarityCounts=new Map();
  for(const [index,left] of graph.items.entries())for(const right of graph.items.slice(index+1)){
   const edge=relation(left,right,current);
   if(edge){stored.links.push({...edge,origin,hashFrom:keys.get(edge.from),hashTo:keys.get(edge.to)});}
   else if(current.doctorRelated&&!companionPairs.has(JSON.stringify([left.id,right.id].sort()))&&left.group&&left.group===right.group&&
     (similarityCounts.get(left.id)??0)<3&&(similarityCounts.get(right.id)??0)<3){
    for(const id of [left.id,right.id])similarityCounts.set(id,(similarityCounts.get(id)??0)+1);
    stored.related.push({from:left.id,to:right.id,kind:'similar',origin,reason:'同属「'+left.group+'」，尚无可核对的事件经过。',hashFrom:keys.get(left.id),hashTo:keys.get(right.id)});
   }
  }
  await guard();
  if(await tree.head()!==head||((await tree.current())?.snapshotId??null)!==snapshot)throw Error('request_stale');
  for(const id of stored.recent)if(!await canCite(id))throw Error('request_stale');
  const payload=JSON.stringify(stored);
  db.transaction(()=>{
   db.prepare('INSERT OR IGNORE INTO note_organization_history VALUES(?,?,?,?)').run(scope,channel,stored.id,payload);
   db.prepare('INSERT OR REPLACE INTO note_organization VALUES(?,?,?)').run(scope,channel,payload);
   if(boundary){
    for(const id of stored.recent)if(freshIds.has(id))processed.run(scope,channel,id);
    db.prepare('UPDATE note_steps SET steps=0,compacted=0,ready=0 WHERE scope=? AND channel=?').run(scope,channel);
   }
  })();
  return view(ctx,stored);
 }
 async function observe(ctx,event){
  const {scope,channel,guard}=ctx;
  await guard();const cfg=await maintenance.settings();
  if(!cfg.autoOrganize||!Number.isSafeInteger(event.seq))return;
  const current=stepRow.get(scope,channel);
  const previousSeq=current?.last_seq??-1;
  if(event.seq<previousSeq||event.seq===previousSeq&&!current.ready)return;
  const replay=event.seq===previousSeq;
  // The setting is complete replies, including when round settlement is off.
  // Tool steps stay in the transcript but do not add another round.
  if(event.type==='step/end'){
   db.prepare('INSERT OR REPLACE INTO note_steps(scope,channel,steps,last_seq,compacted,ready) VALUES(?,?,?,?,?,?)')
    .run(scope,channel,current?.steps??0,event.seq,Number(!!current?.compacted),Number(!!current?.ready));
   return;
  }
  const countCompletedTurn=event.type==='turn/end'&&event.data?.reason?.kind==='completed';
  const prior={steps:current?.steps??0,last:current?.last_seq??-1,compacted:!!current?.compacted,ready:!!current?.ready};
  const steps=prior.steps+(!replay&&countCompletedTurn?1:0);
  const compacted=prior.compacted||event.type==='compaction/end'&&!event.data?.error&&cfg.dreamOnCompaction;
  const boundary=countCompletedTurn||event.type==='compaction/end'&&!event.data?.error&&event.data?.turn===null;
  const ready=prior.ready||boundary&&(steps>=cfg.dreamSteps||compacted);
  const saveSteps=(value,seq,done,armed)=>db.prepare('INSERT OR REPLACE INTO note_steps(scope,channel,steps,last_seq,compacted,ready) VALUES(?,?,?,?,?,?)')
   .run(scope,channel,value,seq,Number(done),Number(armed));
  saveSteps(steps,event.seq,compacted,ready);
  if(!ready||!boundary)return;
  try{await run(ctx,'dream',{seq:event.seq,steps,threshold:cfg.dreamSteps,trigger:compacted?'compaction':'steps'});}
  catch(error){
   saveSteps(prior.steps,prior.last<0?event.seq:prior.last,prior.compacted,ready);
   throw error;
  }
 }
 return {view,change:(ctx,input)=>serial(ctx.scope,ctx.channel,()=>map.act(ctx.scope,input,ctx.guard,ctx.canCite)),run:(ctx,origin)=>serial(ctx.scope,ctx.channel,()=>run(ctx,origin)),
  observe:(ctx,event)=>serial(ctx.scope,ctx.channel,()=>observe(ctx,event)),drain:()=>Promise.allSettled([...tails.values()])};
}
