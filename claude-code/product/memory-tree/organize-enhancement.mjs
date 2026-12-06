import {createHash,randomUUID} from 'node:crypto';

const DAYS=['周一','周二','周三','周四','周五','周六','周日'];
const OPEN=['整理中','待预览','发布中','失败待重试'];
const hash=value=>createHash('sha256').update(value).digest('hex');

// Letta Code a3255a7 counts assistant transcript rows and consumes a snapshot
// after merge or no_changes. Fish-rings counts one finished chat round: the
// user's words plus the completed reply. Tool calls, streamed pieces and
// retries stay inside that round. Only rounds handed to note() are read;
// older chats are not scanned.
// sleep reads that same per-scope queue. It starts a batch only after N
// finished rounds are waiting. Compaction does not start a batch. Nothing to
// write advances the queue; a preview stays until confirm(); failure keeps the
// same rounds. sleep never publishes. confirm() publishes that one batch.
// A change becomes a preview candidate. Published memory changes only after
// confirm(). Until then the context projection stays the published text.
// Doctor reports three layers and does not write. Edges exist only when a
// saved quote supports them. Half-life and interest weights are not used.
// The companion is not described as having a subjective experience.

function anchors(text){
 const compact=String(text??'').replace(/\s+/gu,'');
 const found=new Set();
 for(let i=0;i<compact.length;i++)for(let n=2;n<=8&&i+n<=compact.length;n++){
  const piece=compact.slice(i,i+n);
  if(!/^[\u4e00-\u9fff]+$/u.test(piece)||DAYS.includes(piece))continue;
  found.add(piece);
 }
 return found;
}
function shares(left,right){
 const other=anchors(right);
 for(const piece of anchors(left))if(other.has(piece))return true;
 return false;
}
function namedDay(text,pattern){
 const matched=String(text??'').match(pattern);
 return matched?matched[1]:null;
}
export function correctionDay(text){
 if(typeof text!=='string'||/[？?]/u.test(text))return null;
 return namedDay(text,/(?:改成|改到|延期到)\s*(周[一二三四五六日])/u);
}
function questionText(text){
 if(typeof text!=='string'||!/(?:[？?]|吗)/u.test(text))return null;
 if(/必须带|不用带|不要带/u.test(text)&&!/要带吗|还要带吗/u.test(text))return null;
 return text;
}
function planNode(node){return node.path.startsWith('plans/')||node.topic==='计划'||node.topic?.startsWith('计划/');}
function cite(round,quote,role,nodePath){
 return {quote,role,nodePath:nodePath??null,sourceId:round.sourceId??null,at:round.observedAt??null,roundKey:round.roundKey,messageId:round.messageId??round.roundKey,speaker:round.speaker??'主人',scope:round.scope??null};
}
function bindQuote(quote,rounds,sourceId){
 const round=rounds.find(row=>typeof quote==='string'&&quote&&row.userText.includes(quote));
 if(!round||sourceId&&sourceId!==round.sourceId)throw Error('round_quote_unmatched');
 return round;
}

export function evidenceProposal({officialNodes=[],rounds=[]}){
 const nodes=officialNodes.map(node=>({...node,sourceIds:[...(node.sourceIds??[])]}));
 const cited=[];
 const changed=[];
 const correction=rounds.find(round=>correctionDay(round.userText));
 const nextDay=correction?correctionDay(correction.userText):null;
 if(correction&&nextDay){
  const earlier=rounds.slice(0,rounds.indexOf(correction));
  const qualifying=nodes.filter(node=>DAYS.some(day=>day!==nextDay&&node.text.includes(day))&&earlier.some(round=>shares(node.text,round.userText)));
  if(qualifying.length===1){
   const node=qualifying[0];
   const previous=earlier.find(round=>shares(node.text,round.userText));
   const oldDay=DAYS.find(day=>day!==nextDay&&node.text.includes(day));
   const text=node.text.replace(oldDay,nextDay);
   if(text!==node.text){
    const history=cite(previous,previous.userText,'history',node.path);
    const moved=cite(correction,correction.userText,'correction',node.path);
    if(!history.sourceId||!moved.sourceId)return {noChange:false,blocked:'round_source_missing',nodes:[],cited:[],edges:[],modelCalls:0};
    cited.push(history,moved);
    changed.push({...node,text,title:node.title,sourceIds:[...new Set([...node.sourceIds,history.sourceId,moved.sourceId])],provenance:{kind:'organize_enhancement',layer:'interpretation',classification:'plan',preview:true,priorKind:node.provenance?.kind??null,cited:[history,moved],transformation:'候选解释：只按同一批交出的原话提议改期。原话仍在来源里。确认前不进入正式记忆。'}});
   }
  }
 }
 const touched=new Set(changed.map(node=>node.path));
 for(const round of rounds){
  const asked=questionText(round.userText);
  if(!asked)continue;
  if(nodes.some(node=>node.text===asked)||changed.some(node=>node.text===asked))continue;
  if(!round.sourceId)return {noChange:false,blocked:'round_source_missing',nodes:[],cited:[],edges:[],modelCalls:0};
  const path='plans/q-'+hash(asked).slice(0,12)+'.md';
  const quote=cite(round,asked,'question',path);
  cited.push(quote);
  changed.push({path,title:asked.slice(0,80),text:asked,topic:'计划',sourceIds:[round.sourceId],status:'待确认',provenance:{kind:'organize_enhancement',layer:'question',classification:'plan',status:'待确认',preview:true,cited:[quote],transformation:'候选问题：保留追问原话。这不是决定，也不是临时心情。确认前不进入正式记忆。'}});
  const plans=nodes.filter(planNode);
  const anaphoric=/^(?:那|这)/u.test(asked);
  const linked=plans.length===1&&(anaphoric||shares(plans[0].text,asked)||touched.has(plans[0].path));
  if(linked)quote.linksTo=plans[0].path;
 }
 if(!changed.length)return {noChange:true,blocked:null,nodes:[],cited:[],edges:[],modelCalls:0};
 return {noChange:false,blocked:null,nodes:changed,cited,edges:edgesFrom(changed,cited),modelCalls:0};
}
function edgesFrom(nodes,cited){
 const edges=[];
 const correction=cited.find(item=>item.role==='correction');
 const history=cited.find(item=>item.role==='history'&&correction&&item.nodePath===correction.nodePath);
 if(correction&&history)edges.push({from:'history:'+history.messageId,to:correction.nodePath,label:'改期',quote:correction.quote,messageId:correction.messageId,sourceId:correction.sourceId,reason:'改期的依据是这句原话。'});
 for(const item of cited)if(item.role==='question'&&item.linksTo)edges.push({from:item.nodePath,to:item.linksTo,label:'待确认',quote:item.quote,messageId:item.messageId,sourceId:item.sourceId,reason:'这句追问承接同一计划，还没有决定。'});
 for(const edge of edges)if(edge.from===edge.to)throw Error('organize_self_edge');
 return edges;
}
export function checkedProposal(proposal,officialNodes,rounds){
 if(proposal?.blocked)return {noChange:false,blocked:proposal.blocked,nodes:[],cited:[],edges:[],modelCalls:0};
 if(proposal?.noChange)return {noChange:true,blocked:null,nodes:[],cited:[],edges:[],modelCalls:0};
 const cited=(proposal?.cited??[]).map(item=>bindQuote(item.quote??item,rounds,item.sourceId));
 const known=new Set([...officialNodes.flatMap(node=>node.sourceIds??[]),...cited.map(item=>item.sourceId).filter(Boolean)]);
 const nodes=(proposal?.nodes??[]).map(node=>{
  if(!Array.isArray(node.sourceIds)||node.sourceIds.some(id=>!known.has(id)))throw Error('round_source_missing');
  if(typeof node.text!=='string'||!node.text.trim())throw Error('round_quote_unmatched');
  return node;
 });
 for(const item of proposal?.cited??[])if(typeof item.quote==='string'&&!rounds.some(round=>round.userText.includes(item.quote)))throw Error('round_quote_unmatched');
 return {noChange:false,blocked:null,nodes,cited:proposal.cited,edges:proposal.edges??edgesFrom(nodes,proposal.cited??[]),modelCalls:0};
}

export function contextProjection({officialTexts=[],draftText=null}={}){
 return {entered:officialTexts.filter(text=>typeof text==='string').join('\n'),ignoredDraft:draftText??null};
}
export function structuralCheck({cited=[],edges=[],nodes=[]}={}){
 const issues=[];
 for(const item of cited){
  if(typeof item.quote!=='string'||!item.quote)issues.push({kind:'broken-citation'});
  if(item.sourceId&&item.messageId==null)issues.push({kind:'missing-locator',quote:item.quote});
 }
 for(const edge of edges){
  if(edge.from===edge.to)issues.push({kind:'self-edge'});
  if(!cited.some(item=>item.quote===edge.quote))issues.push({kind:'edge-without-quote',label:edge.label});
 }
 for(const node of nodes)if(!/^[a-z0-9-]+\/[a-z0-9-]+\.md$/u.test(node.path))issues.push({kind:'path',path:node.path});
 return {ok:!issues.length,issues,doctor:false};
}
export function projectMemory({nodes=[],cited=[]}={}){
 const current=nodes.map(node=>({id:node.path,role:'current',title:(node.text||node.title||'').split(/\r?\n/u)[0].slice(0,80),text:node.text,status:node.status??node.provenance?.status??null,topic:node.topic??null,path:node.path,
  sources:cited.filter(item=>item.nodePath===node.path).map(present)}));
 const history=cited.filter(item=>item.role==='history').map(item=>({id:'history:'+item.messageId,role:'history',title:item.quote,text:item.quote,status:null,topic:null,path:null,sources:[present(item)]}));
 const items=[...current,...history];
 const edges=[];
 const correction=cited.find(item=>item.role==='correction');
 const prior=cited.find(item=>item.role==='history'&&correction&&item.nodePath===correction.nodePath);
 const plan=current.find(item=>item.id===correction?.nodePath);
 if(correction&&prior&&plan&&plan.text.includes(correctionDay(correction.quote)||''))edges.push({from:prior&&'history:'+prior.messageId,to:plan.id,label:'改期',quote:correction.quote,messageId:correction.messageId,sourceId:correction.sourceId,speaker:correction.speaker,at:correction.at,scope:correction.scope,reason:'改期的依据是这句原话。'});
 for(const item of cited)if(item.role==='question'&&item.linksTo&&current.some(node=>node.id===item.nodePath)&&current.some(node=>node.id===item.linksTo))edges.push({from:item.nodePath,to:item.linksTo,label:'待确认',quote:item.quote,messageId:item.messageId,sourceId:item.sourceId,speaker:item.speaker,at:item.at,scope:item.scope,reason:'这句追问承接同一计划，还没有决定。'});
 const groups=new Map();
 for(const item of current){const name=item.topic??'未分组';const ids=groups.get(name)??[];ids.push(item.id);groups.set(name,ids);}
 return {items,edges,groups:[...groups].map(([topic,ids])=>({topic,ids}))};
}
function present(item){return {quote:item.quote,speaker:item.speaker??'主人',at:item.at??null,scope:item.scope??null,messageId:item.messageId??null,sourceId:item.sourceId??null};}
export async function botOrganizeReport(enhance,scope){
 if(typeof scope!=='string'||!scope)return {writes:false,modelCalls:0,说明:'未指定这段聊天，三层核对还没有做。不会回头扫旧消息。'};
 const progress=await enhance.progress(scope);
 const layers=await enhance.inspect({scope,repair:false});
 const projected=await enhance.project(scope);
 const officialEdges=projected.official.edges??[];
 const candidateEdges=projected.candidate?.edges??[];
 return {writes:false,modelCalls:0,进度:progress,三层:layers.layers,发现:layers.found,还不能确定:layers.insufficient,
  正式连线:officialEdges,候选连线:candidateEdges,候选尚未发布:projected.candidate?.preview===true,
  说明:progress.total?'只核对已经交出的完成轮。草稿不是正式记忆。同组或相似不会单独变成改期线。':'这段聊天还没有交出的完成轮。不会回头扫旧消息。'};
}
const clip=text=>typeof text==='string'?text.slice(0,80):null;
export function compactOrganizeReport(report){
 const progress=report?.进度??{};
 const rounds=Array.isArray(progress.rounds)?progress.rounds:[];
 const recent=rounds.slice(-3).map(round=>({原话:clip(round.userText),编号:round.messageId??round.roundKey??null}));
 const edge=item=>({标签:item.label??null,原话:clip(item.quote),编号:item.messageId??null});
 const stored=report?.三层?.quoteStored??{};
 const entered=report?.三层?.enteredContext??{};
 return {writes:false,modelCalls:0,记下:progress.total??0,已整理:progress.settled??0,还剩:progress.remaining??0,状态:progress.label??null,
  最近原话:recent,更早未展开:Math.max(0,rounds.length-recent.length),
  三层:{原话在库:stored.ok??null,原话:clip(stored.quote),正式记忆仍旧:(report?.三层?.officialText?.stillOld??[]).slice(0,2).map(item=>({路径:item.path??null,摘录:clip(item.text)})),回答用了未发布草稿:entered.usedUnpublishedDraft??null},
  正式连线:(report?.正式连线??[]).slice(0,4).map(edge),候选连线:(report?.候选连线??[]).slice(0,4).map(edge),候选尚未发布:report?.候选尚未发布===true,
  说明:'只带回计数和最近三句。更早的原话还在库里，这次没有整段展开。'};
}

export function createOrganizeEnhancement(tree,db,{settings=async()=>({autoOrganize:true,dreamSteps:10}),propose=evidenceProposal}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS organize_rounds(scope TEXT NOT NULL,round_key TEXT NOT NULL,idx INTEGER NOT NULL,user_text TEXT NOT NULL,assistant_text TEXT NOT NULL,observed_at INTEGER,source_id TEXT,message_id TEXT,speaker TEXT,tool_calls INTEGER NOT NULL,segments INTEGER NOT NULL,retries INTEGER NOT NULL,PRIMARY KEY(scope,round_key));
  CREATE TABLE IF NOT EXISTS organize_progress(scope TEXT PRIMARY KEY,settled INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS organize_batches(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL);`);
 const tails=new Map();
 function serial(scope,fn){
  const prior=tails.get(scope)??Promise.resolve();
  const task=prior.catch(()=>{}).then(fn);tails.set(scope,task);
  return task.finally(()=>{if(tails.get(scope)===task)tails.delete(scope);});
 }
 const roundRows=scope=>db.prepare('SELECT * FROM organize_rounds WHERE scope=? ORDER BY idx').all(scope).map(row=>({scope:row.scope,roundKey:row.round_key,idx:row.idx,userText:row.user_text,assistantText:row.assistant_text,observedAt:row.observed_at,sourceId:row.source_id,messageId:row.message_id,speaker:row.speaker,toolCalls:row.tool_calls,segments:row.segments,retries:row.retries}));
 const settledOf=scope=>db.prepare('SELECT settled FROM organize_progress WHERE scope=?').get(scope)?.settled??0;
 const batches=scope=>db.prepare('SELECT data FROM organize_batches WHERE scope=? ORDER BY rowid').all(scope).map(row=>JSON.parse(row.data));
 const saveBatch=batch=>db.prepare('INSERT INTO organize_batches VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(batch.id,batch.scope,JSON.stringify(batch));
 const saveSettled=(scope,settled)=>db.prepare('INSERT INTO organize_progress VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET settled=excluded.settled').run(scope,settled);
 function commitSettlement(batch,settled){
  db.exec('BEGIN IMMEDIATE');
  try{saveBatch(batch);saveSettled(batch.scope,settled);db.exec('COMMIT');}
  catch(error){if(db.inTransaction)db.exec('ROLLBACK');throw error;}
 }
 const openBatch=scope=>batches(scope).filter(batch=>batch.kind!=='doctor'&&OPEN.includes(batch.label)).at(-1)??null;
 async function official(){
  const opened=await tree.openEntries();
  try{
   if(!opened.view?.viewId)return {generation:0,snapshotId:null,nodes:[]};
   return {generation:opened.view.generation??0,snapshotId:opened.view.snapshotId??null,nodes:opened.entries.filter(entry=>entry.status==='ready'&&entry.path!=='identity/companion.md').map(entry=>({path:entry.path,title:entry.title,topic:entry.topic,text:entry.body,sourceIds:entry.originals.map(item=>item.eventId),provenance:entry.provenance??null,status:entry.provenance?.status??null}))};
  }finally{if(opened.view?.viewId)await tree.release(opened.view.viewId);}
 }
 async function publishedTask(taskId){
  return tree.run(()=>tree.db.prepare("SELECT generation,snapshot_id AS snapshotId,commit_sha AS \"commit\" FROM publications WHERE json_extract(publication_info,'$.taskId')=? ORDER BY generation LIMIT 1").get(taskId)??null);
 }
 async function progress(scope){
  if(typeof scope!=='string'||!scope)throw Error('organize_scope');
  const rounds=roundRows(scope),current=await official(),batch=batches(scope).at(-1)??null,settled=settledOf(scope);
  return {scope,total:rounds.length,settled,remaining:rounds.length-settled,label:batch?.label??null,generation:current.generation,snapshotId:current.snapshotId,
   officialTexts:current.nodes.map(node=>node.text),
   context:contextProjection({officialTexts:current.nodes.map(node=>node.text),draftText:batch?.draftText??null}),
   rounds:rounds.map(round=>({index:round.idx,roundKey:round.roundKey,userText:round.userText,sourceId:round.sourceId,messageId:round.messageId,toolCalls:round.toolCalls,segments:round.segments,retries:round.retries})),
   batch:batch&&{id:batch.id,label:batch.label,error:batch.error??null,from:batch.from,to:batch.to,roundKeys:batch.roundKeys,modelCalls:batch.modelCalls??0,doctorInvoked:false,structure:batch.structure??null,publication:batch.publication??null}};
 }
 function chosen(scope,batch){const wanted=new Set(batch.roundKeys??[]);return roundRows(scope).filter(round=>wanted.has(round.roundKey));}
 async function stageNodes(batch,official,changed){
  const now=await tree.current();
  if((now?.generation??0)!==official.generation||(now?.snapshotId??null)!==official.snapshotId)throw Error('base_changed');
  const draft=await tree.run(()=>{
   const current=tree.latest();
   if((current?.snapshot_id??null)!==official.snapshotId)throw Error('base_changed');
   const previous=current?tree.manifest(current).nodes:[];
   const paths=new Set(changed.map(node=>node.path));
   if(previous.some(node=>paths.has(node.path)&&node.path==='identity/companion.md'))throw Error('identity_edit_via_init');
   const material=[...previous.filter(node=>!paths.has(node.path)).map(({sha256,...node})=>node),...changed.map(({status,...node})=>node)];
   return tree.saveDraft(material,official.snapshotId,{editedPaths:[...paths]});
  });
  const review=await tree.review(draft.candidateId);
  batch.candidateId=draft.candidateId;batch.reviewId=review.reviewId;batch.nodes=changed;batch.label='待预览';batch.error=null;saveBatch(batch);
 }
 async function finishPublish(batch){
  const existing=await publishedTask(batch.id);
  if(existing){batch.label='已更新';batch.error=null;batch.publication=existing;commitSettlement(batch,Math.max(settledOf(batch.scope),batch.to));return batch;}
  const now=await tree.current();
  if((now?.generation??0)!==batch.baseGeneration||(now?.snapshotId??null)!==batch.baseSnapshotId||!batch.reviewId)throw Error('base_changed');
  batch.label='发布中';saveBatch(batch);
  const publication=await tree.publish(batch.reviewId,batch.baseGeneration,{action:'organization',taskId:batch.id});
  batch.label='已更新';batch.error=null;batch.publication=publication;commitSettlement(batch,Math.max(settledOf(batch.scope),batch.to));
  return batch;
 }
 async function organize(batch,rows){
  const current=await official();
  let proposal;
  try{proposal=checkedProposal(await propose({officialNodes:current.nodes,rounds:rows,officialBody:current.nodes.map(node=>node.text).join('\n')}),current.nodes,rows);}
  catch(error){batch.label='失败待重试';batch.error=error.message;batch.doctorInvoked=false;saveBatch(batch);return;}
  batch.modelCalls=0;batch.doctorInvoked=false;batch.baseGeneration=current.generation;batch.baseSnapshotId=current.snapshotId;batch.cited=proposal.cited;batch.edges=proposal.edges;batch.nodes=proposal.nodes;batch.draftText=proposal.nodes.map(node=>node.text).join('\n')||null;
  batch.structure=structuralCheck(proposal);
  if(proposal.blocked){batch.label='失败待重试';batch.error=proposal.blocked;saveBatch(batch);return;}
  if(proposal.noChange){batch.label='无变更';batch.error=null;commitSettlement(batch,batch.to);return;}
  try{await stageNodes(batch,current,proposal.nodes);}
  catch(error){batch.label='失败待重试';batch.error=error.message;batch.publication=null;saveBatch(batch);}
 }
 async function startOne(scope,manual){
  const cfg=await settings();
  if(!manual&&!cfg.autoOrganize)return null;
  if(openBatch(scope))return null;
  const threshold=cfg.dreamSteps;
  if(!Number.isSafeInteger(threshold)||threshold<1)throw Error('organize_threshold');
  const pending=roundRows(scope).filter(round=>round.idx>settledOf(scope));
  if(!pending.length||!manual&&pending.length<threshold)return null;
  const slice=pending.slice(0,threshold);
  const batch={id:randomUUID(),scope,label:'整理中',from:slice[0].idx,to:slice.at(-1).idx,roundKeys:slice.map(round=>round.roundKey),error:null,modelCalls:0,doctorInvoked:false,createdAt:new Date().toISOString()};
  saveBatch(batch);
  await organize(batch,slice);
  return batches(scope).find(item=>item.id===batch.id)??batch;
 }
 async function drainReady(scope,manual){
  for(let n=0;n<8;n++){
   if(openBatch(scope))return;
   const batch=await startOne(scope,manual);
   if(!batch||batch.label!=='已更新'&&batch.label!=='无变更')return;
  }
 }
 async function recover(scope){
  const batch=openBatch(scope);
  if(!batch||batch.label==='待预览')return;
  const existing=await publishedTask(batch.id);
  if(existing){batch.label='已更新';batch.error=null;batch.publication=existing;batch.doctorInvoked=false;commitSettlement(batch,Math.max(settledOf(scope),batch.to));return;}
  if(batch.label==='发布中'&&batch.reviewId){try{await finishPublish(batch);}catch(error){batch.label='失败待重试';batch.error=error.message;saveBatch(batch);}return;}
  await organize(batch,chosen(scope,batch));
 }
 function explain(state){
  const head=`这段聊天记下 ${state.total??0} 轮，整理过 ${state.settled??0} 轮，还剩 ${state.remaining??0} 轮。`;
  if(state.label==='待预览')return head+'已经按原话做成候选，正式记忆还没改。核对后再确认。';
  if(state.label==='发布中')return head+'这批还停在确认过程中。这次整理没有写入正式记忆。';
  if(state.label==='无变更')return head+'这批没有需要新写的内容，进度已经向前。';
  if(state.label==='失败待重试')return head+'这次没有写入。进度留在这批，可以再整理。';
  if(state.label==='已更新')return head+'这批已经确认加入正式记忆。';
  if(state.remaining)return head+'还没到设定的轮数，整理尚未开始。';
  return head+'没有新的完成轮次。';
 }
 async function retryOpenOrganize(scope){
  const batch=openBatch(scope);
  if(!batch||batch.label==='待预览'||batch.label==='发布中')return;
  await organize(batch,chosen(scope,batch));
 }
 async function drainThreshold(scope){
  for(let n=0;n<8;n++){
   if(openBatch(scope))return;
   const threshold=(await settings()).dreamSteps;
   if(!Number.isSafeInteger(threshold)||threshold<1)throw Error('organize_threshold');
   const pending=roundRows(scope).filter(round=>round.idx>settledOf(scope));
   if(pending.length<threshold)return;
   const batch=await startOne(scope,true);
   if(!batch||batch.label!=='无变更')return;
  }
 }
 async function sleep(scope){
  if(typeof scope!=='string'||!scope)throw Error('organize_scope');
  return serial(scope,async()=>{
   await retryOpenOrganize(scope);
   await drainThreshold(scope);
   const state=await progress(scope);
   return {...state,entry:'sleep',writes:false,modelCalls:0,summary:explain(state)};
  });
 }
 async function note(round){
  if(typeof round?.scope!=='string'||typeof round.roundKey!=='string'||typeof round.userText!=='string'||typeof round.assistantText!=='string'||!round.userText.trim()||!round.assistantText.trim())throw Error('round_invalid');
  return serial(round.scope,async()=>{
   const existing=db.prepare('SELECT idx FROM organize_rounds WHERE scope=? AND round_key=?').get(round.scope,round.roundKey);
   if(existing)return {repeated:true,...await progress(round.scope)};
   const idx=db.prepare('SELECT COUNT(*) AS n FROM organize_rounds WHERE scope=?').get(round.scope).n+1;
   db.prepare('INSERT INTO organize_rounds VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(round.scope,round.roundKey,idx,round.userText,round.assistantText,Number.isSafeInteger(round.observedAt)?round.observedAt:null,round.sourceId??null,round.messageId??round.roundKey,round.speaker??'主人',Number.isSafeInteger(round.toolCalls)?round.toolCalls:0,Number.isSafeInteger(round.segments)?round.segments:0,Number.isSafeInteger(round.retries)?round.retries:0);
   if((await settings()).autoOrganize)await drainReady(round.scope,false);
   return {repeated:false,...await progress(round.scope)};
  });
 }
 async function manual(scope){return serial(scope,async()=>{await recover(scope);await drainReady(scope,true);return progress(scope);});}
 async function confirm(scope){return serial(scope,async()=>{const batch=batches(scope).findLast(item=>item.label==='待预览'||item.label==='发布中');if(!batch)throw Error('maintenance_confirmation');await finishPublish(batch);return progress(scope);});}
 async function retry(scope){return serial(scope,async()=>{await recover(scope);if((await settings()).autoOrganize)await drainReady(scope,false);return progress(scope);});}
 async function resume(){const scopes=[...new Set(db.prepare('SELECT scope FROM organize_batches').all().map(row=>row.scope))];for(const scope of scopes)await retry(scope);}
 function overlay(nodes,batch){
  const incoming=new Map((batch?.nodes??[]).map(node=>[node.path,node]));
  const kept=nodes.filter(node=>!incoming.has(node.path)).map(node=>({...node,status:node.provenance?.status??null}));
  return [...kept,...(batch?.nodes??[]).map(node=>({...node,status:node.status??(node.provenance?.status??'待预览')}))];
 }
 async function project(scope){
  const current=await official(),batch=batches(scope).at(-1)??null;
  const officialView=projectMemory({nodes:current.nodes.map(node=>({...node,status:node.provenance?.status??null})),cited:current.nodes.flatMap(node=>node.provenance?.cited??[])});
  const candidate=batch?.cited?.length?{...projectMemory({nodes:overlay(current.nodes,batch),cited:batch.cited}),label:batch.label,preview:batch.label==='待预览'}:null;
  return {official:officialView,candidate,formalTexts:current.nodes.map(node=>node.text)};
 }
 async function originalHas(sourceId,quote){
  if(!sourceId)return false;
  try{const row=await tree.original(sourceId);return !!row&&!row.corrected&&row.text.includes(quote);}catch{return false;}
 }
 async function inspect({scope,contextText,repair=false}={}){
  if(typeof scope!=='string'||!scope)throw Error('organize_scope');
  const rounds=roundRows(scope),current=await official();
  const correction=rounds.find(round=>correctionDay(round.userText));
  const quote=correction?.userText??null;
  const nextDay=quote?correctionDay(quote):null;
  const stored=quote?await originalHas(correction.sourceId,quote):false;
  const earlier=correction?rounds.slice(0,rounds.indexOf(correction)): [];
  const stale=nextDay?current.nodes.filter(node=>DAYS.some(day=>day!==nextDay&&node.text.includes(day))&&earlier.some(round=>shares(node.text,round.userText))):[];
  const officialText=current.nodes.map(node=>node.text).join('\n');
  const draft=batches(scope).findLast(batch=>typeof batch.draftText==='string')?.draftText??null;
  const entered=typeof contextText!=='string'?{status:'信息不足',detail:'没有这次回答所用的上下文'}:{status:'已核对',text:contextText,matchesCommitted:current.nodes.some(node=>contextText.includes(node.text)),repeatsOlderDay:!!nextDay&&DAYS.some(day=>day!==nextDay&&contextText.includes(day)&&!contextText.includes(nextDay)),usedUnpublishedDraft:!!draft&&draft!==officialText&&contextText.includes(draft)};
  const found=[];
  if(stored&&stale.length)found.push({kind:'正式记忆仍是旧说法',path:stale[0].path,text:stale[0].text,quote,messageId:correction.messageId,sourceId:correction.sourceId});
  if(entered.status==='已核对'&&entered.usedUnpublishedDraft)found.push({kind:'回答用了尚未提交的草稿'});
  if(entered.status==='已核对'&&entered.repeatsOlderDay&&!stale.length)found.push({kind:'回答没有使用已提交的新说法'});
  const insufficient=[];
  if(!stored)insufficient.push(quote?'改期原话还不能从原件逐字核对':'没有找到改期原话');
  if(entered.status==='信息不足')insufficient.push(entered.detail);
  if(stored&&stale.length!==1)insufficient.push('不能确定该改哪一条正式记忆');
  const fixable=stored&&stale.length===1?{path:stale[0].path,from:stale[0].text,to:stale[0].text.replace(DAYS.find(day=>day!==nextDay&&stale[0].text.includes(day)),nextDay),quote,sourceId:correction.sourceId,messageId:correction.messageId}:null;
  return {scope,doctorInvoked:true,startedByOrganize:false,writes:false,modelCalls:0,layers:{quoteStored:{ok:stored,quote,messageId:correction?.messageId??null,sourceId:correction?.sourceId??null,at:correction?.observedAt??null},officialText:{texts:current.nodes.map(node=>node.text),stillOld:stale.map(node=>({path:node.path,text:node.text}))},enteredContext:entered},found,fixable,insufficient,repairIgnored:repair===true};
 }
 return {note,progress,sleep,manual,retry,confirm,resume,project,inspect,drain:()=>Promise.allSettled([...tails.values()])};
}
