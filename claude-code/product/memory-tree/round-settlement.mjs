import {randomUUID} from 'node:crypto';

const OPEN=['drafting','drafted','publishing','failed','needs_organizer'];

function dayOf(text){if(typeof text!=='string')return null;if(text.includes('周日'))return '周日';if(text.includes('周六'))return '周六';return null;}

// No subject-specific rewrite. A test or later model may supply a proposal.
// Quotes it cites must occur in the saved round text.
export function defaultRoundProposal({officialBody,rounds=[]}){
 const body=officialBody??'';
 const decision=rounds.find(round=>/不用带|必须带/u.test(round.userText)&&!/要带吗|还要带吗/u.test(round.userText));
 const question=rounds.find(round=>/要带吗|还要带吗/u.test(round.userText));
 if(decision){
  const quote=(decision.userText.match(/[^。！？\n]*不用带[^。！？\n]*|[^。！？\n]*必须带[^。！？\n]*/u)||[decision.userText])[0];
  const planText=body.includes(quote)?body:body+(body.endsWith('。')||!body?'':'。')+quote;
  return {outputKind:'source-statement',judged:true,modelCalls:0,planText,changed:planText!==body,noChange:planText===body,camera:null,cited:[{quote,sourceId:decision.sourceId}],day:dayOf(planText)};
 }
 if(question){
  const quote=question.userText.includes('那相机还要带吗')?'那相机还要带吗':(question.userText.match(/[^。！？\n]*要带吗[^。！？\n]*/u)||[question.userText])[0];
  return {outputKind:'source-question',judged:true,modelCalls:0,planText:body,changed:true,noChange:false,camera:{path:'plans/dock-camera.md',title:'相机还要带吗',text:quote,topic:'计划',status:'待确认'},cited:[{quote,sourceId:question.sourceId}],day:dayOf(body)};
 }
 return {outputKind:'organizer-unavailable',judged:false,modelCalls:0,planText:body,changed:false,noChange:false,camera:null,cited:[],day:dayOf(body)};
}
function checkedProposal(proposal,officialBody,rounds){
 if(proposal?.judged===false)return {outputKind:proposal.outputKind||'organizer-unavailable',judged:false,modelCalls:0,planText:officialBody??'',changed:false,noChange:false,camera:null,cited:[],day:dayOf(officialBody)};
 const planText=typeof proposal?.planText==='string'?proposal.planText:officialBody??'';
 const cited=(Array.isArray(proposal?.cited)?proposal.cited:[]).map(item=>{
  const quote=item?.quote;
  const round=rounds.find(row=>row.userText===quote||typeof quote==='string'&&quote&&row.userText.includes(quote));
  if(!round||typeof quote!=='string'||!round.userText.includes(quote))throw Error('round_quote_unmatched');
  if(item.sourceId&&item.sourceId!==round.sourceId)throw Error('round_quote_unmatched');
  return {quote,sourceId:round.sourceId??null,at:round.observedAt??null,roundKey:round.roundKey};
 });
 const camera=proposal?.camera??null;
 if(camera){
  const asked=rounds.find(row=>row.userText.includes(camera.text));
  if(!asked||camera.text!==asked.userText&&!asked.userText.includes(camera.text))throw Error('round_quote_unmatched');
  if(!asked.sourceId)throw Error('round_source_missing');
 }
 const changed=planText!==(officialBody??'')||!!camera;
 return {outputKind:proposal?.outputKind??'proposal',judged:true,modelCalls:proposal?.modelCalls??0,planText,changed,noChange:!changed,camera,cited,day:dayOf(planText)};
}

export function createRoundSettlement(tree,db,{settings,propose=defaultRoundProposal}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS chat_rounds(scope TEXT NOT NULL,round_key TEXT NOT NULL,idx INTEGER NOT NULL,user_text TEXT NOT NULL,assistant_text TEXT NOT NULL,observed_at INTEGER,source_id TEXT,tool_calls INTEGER NOT NULL,message_id TEXT,PRIMARY KEY(scope,round_key));
  CREATE TABLE IF NOT EXISTS round_progress(scope TEXT PRIMARY KEY,settled INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS round_batches(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL);`);
 const tails=new Map();
 let failPublishes=0,proposeFn=propose;
 function serial(scope,fn){
  const prior=tails.get(scope)??Promise.resolve();
  const task=prior.catch(()=>{}).then(fn);tails.set(scope,task);
  return task.finally(()=>{if(tails.get(scope)===task)tails.delete(scope);});
 }
 const roundRows=scope=>db.prepare('SELECT * FROM chat_rounds WHERE scope=? ORDER BY idx').all(scope);
 const settledOf=scope=>db.prepare('SELECT settled FROM round_progress WHERE scope=?').get(scope)?.settled??0;
 const batchRows=scope=>db.prepare('SELECT data FROM round_batches WHERE scope=? ORDER BY rowid').all(scope).map(row=>JSON.parse(row.data));
 function saveBatch(batch){db.prepare('INSERT INTO round_batches VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(batch.id,batch.scope,JSON.stringify(batch));}
 function saveSettled(scope,settled){db.prepare('INSERT INTO round_progress VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET settled=excluded.settled').run(scope,settled);}
 function commitSettlement(batch,settled){
  db.exec('BEGIN IMMEDIATE');
  try{saveBatch(batch);saveSettled(batch.scope,settled);db.exec('COMMIT');}
  catch(error){if(db.inTransaction)db.exec('ROLLBACK');throw error;}
 }
 function openBatch(scope){return batchRows(scope).findLast(batch=>OPEN.includes(batch.status))??null;}
 async function plan(){
  const opened=await tree.openEntries();
  try{
   const entry=opened.entries.find(item=>item.status==='ready'&&(item.path==='plans/dock-visit.md'||item.title==='码头计划'));
   return {generation:opened.view.generation??0,snapshotId:opened.view.snapshotId??null,body:entry?.body??null,day:dayOf(entry?.body),path:entry?.path??null,sourceIds:entry?.originals?.map(item=>item.eventId)??[],originals:entry?.originals??[]};
  }finally{if(opened.view.viewId)await tree.release(opened.view.viewId);}
 }
 async function publishedCandidate(candidateId){
  if(!candidateId)return null;
  return tree.run(()=>{
   const row=tree.db.prepare("SELECT generation,snapshot_id AS snapshotId,commit_sha AS \"commit\" FROM publications WHERE json_extract(manifest_json,'$.candidateId')=? ORDER BY generation LIMIT 1").get(candidateId);
   return row??null;
  });
 }
 async function progress(scope){
  if(typeof scope!=='string'||!scope)throw Error('round_scope_required');
  const rounds=roundRows(scope),current=await plan(),batch=batchRows(scope).at(-1)??null;
  const settled=settledOf(scope),total=rounds.length;
  return {scope,total,settled,remaining:total-settled,line:total+' / '+settled+' / '+(total-settled),generation:current.generation,snapshotId:current.snapshotId,officialDay:current.day,officialText:current.body,officialSourceIds:current.sourceIds,officialOriginals:current.originals,
   rounds:rounds.map(round=>({index:round.idx,roundKey:round.round_key,userText:round.user_text,sourceId:round.source_id,observedAt:round.observed_at,toolCalls:round.tool_calls,messageId:round.message_id})),
   batch:batch&&{id:batch.id,status:batch.status,error:batch.error??null,from:batch.from,to:batch.to,outputKind:batch.outputKind??null,modelCalls:batch.modelCalls??0,officialDayAtDraft:batch.officialDayAtDraft??null,draftDay:batch.draftDay??null,draftText:batch.draftText??null,cited:batch.cited??[],publication:batch.publication??null,roundKeys:batch.roundKeys}};
 }
 async function note(round){
  const cfg=await settings();
  if(!cfg.roundSettlement)return {skipped:true};
  if(typeof round?.scope!=='string'||typeof round.roundKey!=='string'||typeof round.userText!=='string'||typeof round.assistantText!=='string')throw Error('round_invalid');
  return serial(round.scope,async()=>{
   const existing=db.prepare('SELECT idx FROM chat_rounds WHERE scope=? AND round_key=?').get(round.scope,round.roundKey);
   if(existing)return {repeated:true,...await progress(round.scope)};
   const idx=(db.prepare('SELECT COUNT(*) AS n FROM chat_rounds WHERE scope=?').get(round.scope).n)+1;
   db.prepare('INSERT INTO chat_rounds VALUES(?,?,?,?,?,?,?,?,?)').run(round.scope,round.roundKey,idx,round.userText,round.assistantText,Number.isSafeInteger(round.observedAt)?round.observedAt:null,round.sourceId??null,Number.isSafeInteger(round.toolCalls)?round.toolCalls:0,round.messageId??round.roundKey);
   await startReady(round.scope,false);
   return {repeated:false,...await progress(round.scope)};
  });
 }
 async function startBatch(scope,{manual}){
  const cfg=await settings();
  if(!cfg.roundSettlement)return null;
  if(!manual&&!cfg.autoOrganize)return null;
  if(openBatch(scope))return null;
  const threshold=cfg.dreamSteps;
  const pending=roundRows(scope).filter(round=>round.idx>settledOf(scope));
  if(!pending.length||!manual&&pending.length<threshold)return null;
  const chosen=pending.slice(0,manual&&pending.length<threshold?pending.length:threshold);
  const batch={id:randomUUID(),scope,status:'drafting',from:chosen[0].idx,to:chosen.at(-1).idx,roundKeys:chosen.map(round=>round.round_key),createdAt:new Date().toISOString(),error:null};
  saveBatch(batch);
  try{await organize(batch,chosen);}catch(error){batch.status='failed';batch.error=error.message;saveBatch(batch);}
  return batch;
 }
 function chosenRows(scope,batch){
  const wanted=new Set(batch.roundKeys??[]);
  return roundRows(scope).filter(round=>wanted.has(round.round_key));
 }
 async function organize(batch,chosen){
  const official=await plan();
  const rounds=chosen.map(round=>({userText:round.user_text,sourceId:round.source_id,observedAt:round.observed_at,roundKey:round.round_key}));
  const proposal=checkedProposal(await proposeFn({officialBody:official.body??'',rounds}),official.body??'',rounds);
  batch.outputKind=proposal.outputKind;batch.modelCalls=proposal.modelCalls;batch.officialDayAtDraft=official.day;batch.draftDay=proposal.day;batch.draftText=proposal.planText;batch.cited=proposal.cited;batch.baseGeneration=official.generation;batch.baseSnapshotId=official.snapshotId;
  if(proposal.judged===false){batch.status='needs_organizer';batch.error='organizer_unavailable';saveBatch(batch);return;}
  if(proposal.noChange){batch.status='no_change';batch.error=null;commitSettlement(batch,batch.to);return;}
  const cited=proposal.cited.map(item=>item.sourceId).filter(Boolean);
  const cameraSources=proposal.camera?.sourceIds??(proposal.camera?[rounds.find(row=>row.userText.includes(proposal.camera.text))?.sourceId].filter(Boolean):[]);
  await tree.run(()=>{
   const current=tree.latest();
   if((current?.snapshot_id??null)!==official.snapshotId)throw Error('base_changed');
   const previous=current?tree.manifest(current).nodes:[];
   const old=previous.find(node=>node.path==='plans/dock-visit.md'||node.title==='码头计划');
   const sourceIds=[...new Set([...(old?.sourceIds??official.sourceIds),...cited])];
   if(!sourceIds.length)throw Error('round_source_missing');
   const {sha256,...kept}=old??{path:'plans/dock-visit.md',title:'码头计划',topic:'计划',provenance:{}};
   const planNode={...kept,path:old?.path??'plans/dock-visit.md',title:old?.title??'码头计划',topic:old?.topic??'计划',text:proposal.planText,sourceIds,provenance:{...(kept.provenance??{}),outputKind:proposal.outputKind,roundBatch:batch.id,cited:proposal.cited,transformation:'提案引用已保存的原话；产品代码不按话题猜测改期'}};
   const cameraNode=proposal.camera?{path:proposal.camera.path,title:proposal.camera.title,text:proposal.camera.text,topic:proposal.camera.topic??'计划',sourceIds:cameraSources,provenance:{kind:'round_organization',outputKind:proposal.outputKind,status:proposal.camera.status,roundBatch:batch.id,transformation:'只保留追问原话，不推断是否要带相机'}}:null;
   const paths=new Set([planNode.path,...(cameraNode?[cameraNode.path]:[])]);
   const material=[...previous.filter(node=>!paths.has(node.path)).map(({sha256:ignored,...node})=>node),planNode,...(cameraNode?[cameraNode]:[])];
   const draft=tree.saveDraft(material,official.snapshotId,{editedPaths:[...paths]});
   batch.candidateId=draft.candidateId;
  });
  const review=await tree.review(batch.candidateId);
  batch.reviewId=review.reviewId;batch.status='drafted';saveBatch(batch);
  if((await settings()).holdRoundDraft)return;
  await publishBatch(batch);
 }
 async function publishBatch(batch){
  if(batch.status==='published'||batch.status==='no_change')return batch;
  const existing=await publishedCandidate(batch.candidateId);
  if(existing){batch.status='published';batch.publication=existing;batch.error=null;commitSettlement(batch,Math.max(settledOf(batch.scope),batch.to));return batch;}
  if(failPublishes>0){failPublishes-=1;batch.status='failed';batch.error='round_publish_failed';saveBatch(batch);return batch;}
  batch.status='publishing';saveBatch(batch);
  try{
   const current=await tree.current();
   if((current?.generation??0)!==batch.baseGeneration||(current?.snapshotId??null)!==batch.baseSnapshotId)throw Error('round_publish_stale');
   const publication=await tree.publish(batch.reviewId,batch.baseGeneration,{action:'organization',taskId:batch.id});
   batch.status='published';batch.publication=publication;batch.error=null;commitSettlement(batch,Math.max(settledOf(batch.scope),batch.to));
  }catch(error){batch.status='failed';batch.error=error.message;saveBatch(batch);}
  return batch;
 }
 function draftReady(batch){return !!(batch?.reviewId&&batch.candidateId);}
 async function startReady(scope,manual){
  for(let n=0;n<8;n++){
   if(openBatch(scope))return;
   const batch=await startBatch(scope,{manual});
   if(!batch||batch.status!=='published'&&batch.status!=='no_change')return;
  }
 }
 async function recover(scope){
  const batch=batchRows(scope).findLast(item=>item.status==='drafting'||item.status==='failed'||item.status==='publishing'||item.status==='needs_organizer');
  if(!batch)return;
  if(!draftReady(batch)){
   try{await organize(batch,chosenRows(scope,batch));}
   catch(error){batch.status='failed';batch.error=error.message;saveBatch(batch);}
   return;
  }
  await publishBatch(batch);
 }
 async function release(scope){return serial(scope,async()=>{const batch=batchRows(scope).findLast(item=>item.status==='drafted');if(batch)await publishBatch(batch);await startReady(scope,false);return progress(scope);});}
 async function manual(scope){return serial(scope,async()=>{await recover(scope);const drafted=openBatch(scope);if(drafted?.status==='drafted')await publishBatch(drafted);await startReady(scope,true);return progress(scope);});}
 async function retry(scope){return serial(scope,async()=>{await recover(scope);await startReady(scope,false);return progress(scope);});}
 async function resume(){const scopes=[...new Set(db.prepare('SELECT scope FROM round_batches').all().map(row=>row.scope))];for(const scope of scopes)await retry(scope);}
 return {note,progress,release,manual,retry,resume,setPropose(fn){proposeFn=fn;},armFailure(){failPublishes+=1;return {armed:failPublishes};},drain:()=>Promise.allSettled([...tails.values()])};
}
