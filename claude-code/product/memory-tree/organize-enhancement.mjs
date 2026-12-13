import {createHash,randomUUID} from 'node:crypto';
import {isAgentReceipt} from './retrieval.mjs';

const DAYS=['周一','周二','周三','周四','周五','周六','周日'];
const hash=value=>createHash('sha256').update(value).digest('hex');

// Letta Code a3255a7 counts assistant transcript rows and consumes a snapshot
// after merge or no_changes. Fish-rings counts one finished chat round: the
// user's words plus the completed reply. Tool calls, streamed pieces and
// retries stay inside that round. Only rounds handed to note() are read;
// older chats are not scanned.
// sleep reads that same per-scope queue. It starts a batch only after N
// finished rounds are waiting. Compaction does not start a batch. Nothing to
// write advances the queue. The automatic worker rechecks original sources
// and the current binding before publishing. Standalone preview stays manual.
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
// Preserve the untouched quote in every citation. Only remove a complete
// OneBot envelope for matching, never join assertions across speakers.
export function utterance(text){
 const value=String(text??'').trim();
 return (value.match(/^[^<>\n]*<user_message [^<>\n]+>\r?\n([^<>]+)\r?\n<\/user_message>$/u)?.[1]??value).trim();
}
function speakerOf(round){return round.userText.match(/^[^<>\n]*<user_message qq="(\d+)"/u)?.[1]??round.speaker??null;}
function correction(text){
 const line=utterance(text);
 // Only a single affirmative, unqualified move can inherit the prior subject.
 const match=line.match(/^(?:(?:后来|现在|最后|那就|还是|咱们|我们|又|再|决定|把|的|上次那件事|这件事)[，, ]*)*(.{0,36}?)(?:改成|改到|延期到)\s*(周[一二三四五六日])(?:吧|了|再去)?[。！!]?$/u);
 if(!match||/[没不并别无非否假如若听说可能？?，,。！!]/u.test(match[1]))return null;
 return {day:match[2],subject:match[1].replace(/(?:的计划|的约定|这件事|的时间|又|再)$/u,'').trim()};
}
export function correctionDay(text){return correction(text)?.day??null;}
function evidenceChain(nodes,rounds){
 const chain=[];
 for(let i=0;i<rounds.length;i++){
  const row=rounds[i],move=correction(row.userText);
  if(!move){
   if(/改成|改到|延期到/u.test(utterance(row.userText)))return [];
   continue;
  }
  const before=rounds[i-1];if(!before||before.scope!==row.scope||speakerOf(row)!==speakerOf(before))return [];
  const statement=utterance(before.userText);
  if(/[？?]|没约|不去|别去|取消|无关/u.test(statement))return [];
  if(chain.length&&chain[0].row.scope!==row.scope)return [];
  const candidates=chain.length?[chain[0].node]:nodes.filter(n=>planInScope(n,row.scope)&&
    DAYS.some(day=>n.text.includes(day)&&statement.includes(day))&&shares(n.text,statement));
  if(candidates.length!==1)return [];
  const node=candidates[0],days=node.text.match(/周[一二三四五六日]/gu)??[];
  const subject=node.text.replace(/周[一二三四五六日]/gu,'').replace(/^(?:我们|约好|说好|一起|去|到)+/u,'').trim();
  if(!chain.length&&(!subject||!statement.includes(subject)))return [];
  if(days.length!==1||move.subject&&(!node.text.includes(move.subject)&&!node.title?.includes(move.subject)))return [];
  chain.push({node,before,row,oldDay:days[0],day:move.day});
 }
 return chain;
}
function questionText(text){
 if(typeof text!=='string'||!/(?:[？?]|吗)/u.test(text))return null;
 if(/必须带|不用带|不要带/u.test(text)&&!/要带吗|还要带吗/u.test(text))return null;
 return text;
}
function followUpQuestion(text){
 return !!questionText(text)&&/^(?:那|这)(?:个|次|天|件事)?[^，。！？?]{0,18}(?:还要带|要带|带不带|还去|怎么去|几点|在哪集合|还用带)/u.test(text);
}
function planNode(node){return node.path.startsWith('plans/')||node.topic==='计划'||node.topic?.startsWith('计划/');}
function planInScope(node,scope){
 return planNode(node)&&node.status!=='待确认'&&node.provenance?.status!=='待确认'&&
  (!node.provenance?.cited?.length||node.provenance.cited.every(c=>c.scope===scope));
}
function cite(round,quote,role,nodePath){
 return {quote,role,nodePath:nodePath??null,sourceId:round.sourceId??null,at:round.observedAt??null,roundKey:round.roundKey,messageId:round.messageId??round.roundKey,speaker:round.speaker??'主人',scope:round.scope??null};
}
function bindQuote(quote,rounds,sourceId){
 const round=rounds.find(row=>(!sourceId||row.sourceId===sourceId)&&typeof quote==='string'&&quote&&row.userText.includes(quote));
 if(!round||sourceId&&sourceId!==round.sourceId)throw Error('round_quote_unmatched');
 return round;
}

export function evidenceProposal({officialNodes=[],rounds=[]}){
 const nodes=officialNodes.map(node=>({...node,sourceIds:[...(node.sourceIds??[])]}));
 const cited=[];
 const changed=[];
 const chain=evidenceChain(nodes,rounds);
 if(chain.length){
  const {node,before,oldDay}=chain[0],day=chain.at(-1).day;
  if(day!==oldDay){
   const history=cite(before,before.userText,'history',node.path);
   cited.push(history,...chain.map(({row})=>cite(row,row.userText,'correction',node.path)));
   if(cited.some(item=>!item.sourceId))return {noChange:false,blocked:'round_source_missing',nodes:[],cited:[],edges:[],modelCalls:0};
   changed.push({...node,text:node.text.replace(oldDay,day),sourceIds:[...new Set([...node.sourceIds,...cited.map(c=>c.sourceId)])],
    provenance:{kind:'organize_enhancement',layer:'interpretation',classification:'plan',preview:true,priorKind:node.provenance?.kind??null,cited:[...cited],transformation:'按同一计划的逐次改期提议。确认前不进入正式记忆。'}});
  }
 }
 for(const round of rounds){
  const asked=questionText(utterance(round.userText));
  if(!asked)continue;
  if(nodes.some(node=>node.text===asked)||changed.some(node=>node.text===asked))continue;
  if(!round.sourceId)return {noChange:false,blocked:'round_source_missing',nodes:[],cited:[],edges:[],modelCalls:0};
  const plans=nodes.filter(n=>planInScope(n,round.scope));
  const linked=plans.length===1&&(followUpQuestion(asked)||shares(plans[0].text.replace(/周[一二三四五六日]/gu,''),asked.replace(/周[一二三四五六日]/gu,'')));
  if(!linked&&!/约好|约定|计划|行程|集合|改期/u.test(asked))continue;
  const path='plans/q-'+hash(JSON.stringify([round.scope,round.sourceId,asked])).slice(0,12)+'.md';
  const quote=cite(round,asked,'question',path);
  cited.push(quote);
  changed.push({path,title:asked.slice(0,80),text:asked,topic:'计划',sourceIds:[round.sourceId],status:'待确认',provenance:{kind:'organize_enhancement',layer:'question',classification:'plan',status:'待确认',preview:true,cited:[quote],transformation:'候选问题：保留追问原话。这不是决定，也不是临时心情。确认前不进入正式记忆。'}});
  if(linked)quote.linksTo=plans[0].path;
 }
 if(!changed.length)return {noChange:true,blocked:null,nodes:[],cited:[],edges:[],modelCalls:0};
 return {noChange:false,blocked:null,nodes:changed,cited,edges:edgesFrom(changed,cited),modelCalls:0};
}
const historyKey=item=>'history:'+JSON.stringify([item.scope,item.nodePath,item.messageId]);
function citationsByPath(cited){
 const groups=new Map();
 for(const item of cited){
  if(!groups.has(item.nodePath))groups.set(item.nodePath,[]);
  groups.get(item.nodePath).push(item);
 }
 return groups;
}
function edgesFrom(nodes,cited,byPath=citationsByPath(cited)){
 const edges=[];
 const plans=new Map(nodes.map(node=>[node.path,node]));
 for(const item of cited.filter(c=>c.role==='history')){
  const changes=byPath.get(item.nodePath).filter(c=>c.role==='correction'&&c.scope===item.scope);
  const correction=changes.at(-1),day=correctionDay(correction?.quote);
  if(!day||!plans.get(item.nodePath)?.text?.includes(day))continue;
  edges.push({from:historyKey(item),to:item.nodePath,label:'改期',...present(correction),
   sources:[item,...changes].map(present),reason:'依据原约定和随后明确的改期原话。'});
 }
 for(const item of cited)if(item.role==='question'&&item.linksTo)edges.push({from:item.nodePath,to:item.linksTo,label:'待确认',...present(item),reason:'这句追问承接同一计划，还没有决定。'});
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
 const byPath=citationsByPath(cited);
 const current=nodes.map(node=>({id:node.path,role:'current',title:(node.text||node.title||'').split(/\r?\n/u)[0].slice(0,80),text:node.text,status:node.status??node.provenance?.status??null,topic:node.topic??null,path:node.path,
  sources:(byPath.get(node.path)??[]).map(present)}));
 const history=cited.filter(item=>item.role==='history').map(item=>({id:historyKey(item),role:'history',title:item.quote,text:item.quote,status:null,topic:null,path:null,sources:[present(item)]}));
 const items=[...current,...history];
 const edges=edgesFrom(nodes,cited,byPath);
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
 const inScope=e=>e.scope===scope&&(!e.sources||e.sources.every(source=>source.scope===scope));
 const officialEdges=(projected.official.edges??[]).filter(inScope);
 const candidateEdges=projected.candidate?.preview?(projected.candidate.edges??[]).filter(inScope):[];
 return {writes:false,modelCalls:0,进度:progress,三层:layers.layers,发现:layers.found,还不能确定:layers.insufficient,
  正式连线:officialEdges,候选连线:candidateEdges,候选尚未发布:projected.candidate?.preview===true,
  说明:progress.total?'只核对已经交出的完成轮。草稿不是正式记忆。同组或相似不会单独变成改期线。':'这段聊天还没有交出的完成轮。不会回头扫旧消息。'};
}
const clip=text=>typeof text==='string'?text.slice(0,80):null;
export function compactOrganizeReport(report){
 const progress=report?.进度??{};
 const rounds=Array.isArray(progress.rounds)?progress.rounds:[];
 const recent=rounds.slice(-3).map(round=>({原话:clip(round.userText),编号:round.messageId??round.roundKey??null}));
 const edge=item=>({标签:item.label??null,原话:clip(item.quote),编号:item.messageId??null,依据:(item.sources??[]).slice(-4).map(x=>({原话:clip(x.quote),编号:x.messageId}))});
 const stored=report?.三层?.quoteStored??{};
 const entered=report?.三层?.enteredContext??{};
 return {writes:false,modelCalls:0,记下:progress.total??0,已整理:progress.settled??0,还剩:progress.remaining??0,状态:progress.label??null,
  最近原话:recent,更早未展开:Math.max(0,rounds.length-recent.length),
  三层:{原话在库:stored.ok??null,原话:clip(stored.quote),正式记忆仍旧:(report?.三层?.officialText?.stillOld??[]).slice(0,2).map(item=>({路径:item.path??null,摘录:clip(item.text)})),
   输入含改期原话:entered.includesCorrection??null,输入含这条正式计划的正文:entered.matchesCommitted??null,输入含未发布草稿的正文:entered.usedUnpublishedDraft??null},
  正式连线:(report?.正式连线??[]).slice(0,4).map(edge),候选连线:(report?.候选连线??[]).slice(0,4).map(edge),候选尚未发布:report?.候选尚未发布===true,
  说明:'只带回计数和最近三句。更早的原话还在库里，这次没有整段展开。'};
}

export function createOrganizeEnhancement(tree,db,{settings=async()=>({autoOrganize:true,dreamSteps:10}),propose=evidenceProposal,automaticScope,selectQuotes}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS organize_rounds(scope TEXT NOT NULL,round_key TEXT NOT NULL,idx INTEGER NOT NULL,user_text TEXT NOT NULL,assistant_text TEXT NOT NULL,observed_at INTEGER,source_id TEXT,message_id TEXT,speaker TEXT,tool_calls INTEGER NOT NULL,segments INTEGER NOT NULL,retries INTEGER NOT NULL,PRIMARY KEY(scope,round_key));
  CREATE TABLE IF NOT EXISTS organize_progress(scope TEXT PRIMARY KEY,settled INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS organize_batches(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS organize_rounds_range ON organize_rounds(scope,idx);
  CREATE INDEX IF NOT EXISTS organize_batches_scope ON organize_batches(scope);
  CREATE INDEX IF NOT EXISTS organize_batches_open ON organize_batches(scope) WHERE json_extract(data,'$.label') IN ('整理中','待预览','发布中','失败待重试');`);
 const tails=new Map();
 function serial(scope,fn){
  const prior=tails.get(scope)??Promise.resolve();
  const task=prior.catch(()=>{}).then(fn);tails.set(scope,task);
  return task.finally(()=>{if(tails.get(scope)===task)tails.delete(scope);});
 }
 const roundRows=(scope,after=0,limit=-1)=>db.prepare('SELECT * FROM organize_rounds WHERE scope=? AND idx>? ORDER BY idx LIMIT ?').all(scope,after,limit).map(row=>({scope:row.scope,roundKey:row.round_key,idx:row.idx,userText:row.user_text,assistantText:row.assistant_text,observedAt:row.observed_at,sourceId:row.source_id,messageId:row.message_id,speaker:row.speaker,toolCalls:row.tool_calls,segments:row.segments,retries:row.retries}));
 const settledOf=scope=>db.prepare('SELECT settled FROM organize_progress WHERE scope=?').get(scope)?.settled??0;
 const batches=scope=>db.prepare('SELECT data FROM organize_batches WHERE scope=? ORDER BY rowid').all(scope).map(row=>JSON.parse(row.data));
 const saveBatch=batch=>db.prepare('INSERT INTO organize_batches VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(batch.id,batch.scope,JSON.stringify(batch));
 const saveSettled=(scope,settled)=>db.prepare('INSERT INTO organize_progress VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET settled=excluded.settled').run(scope,settled);
 function commitSettlement(batch,settled){
  db.exec('BEGIN IMMEDIATE');
  try{saveBatch(batch);saveSettled(batch.scope,settled);db.exec('COMMIT');}
  catch(error){if(db.inTransaction)db.exec('ROLLBACK');throw error;}
 }
 const openBatch=scope=>JSON.parse(db.prepare("SELECT data FROM organize_batches WHERE scope=? AND json_extract(data,'$.label') IN ('整理中','待预览','发布中','失败待重试') AND json_extract(data,'$.kind') IS NOT 'doctor' ORDER BY rowid DESC LIMIT 1").get(scope)?.data??'null');
 const lastBatch=scope=>JSON.parse(db.prepare('SELECT data FROM organize_batches WHERE scope=? ORDER BY rowid DESC LIMIT 1').get(scope)?.data??'null');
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
  const rounds=roundRows(scope),current=await official(),batch=lastBatch(scope),cursor=settledOf(scope),settled=rounds.filter(r=>r.idx<=cursor).length;
  return {scope,total:rounds.length,settled,remaining:rounds.length-settled,label:batch?.label??null,generation:current.generation,snapshotId:current.snapshotId,
   officialTexts:current.nodes.map(node=>node.text),
   context:contextProjection({officialTexts:current.nodes.map(node=>node.text),draftText:batch?.draftText??null}),
   rounds:rounds.map(round=>({index:round.idx,roundKey:round.roundKey,userText:round.userText,sourceId:round.sourceId,messageId:round.messageId,toolCalls:round.toolCalls,segments:round.segments,retries:round.retries})),
   batch:batch&&{id:batch.id,label:batch.label,error:batch.error??null,from:batch.from,to:batch.to,roundKeys:batch.roundKeys,modelCalls:batch.modelCalls??0,doctorInvoked:false,structure:batch.structure??null,publication:batch.publication??null}};
 }
 function chosen(scope,batch){const wanted=new Set(batch.roundKeys??[]);return roundRows(scope,batch.from-1,wanted.size).filter(round=>wanted.has(round.roundKey));}
 async function stageNodes(batch,official,changed,revisit=false){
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
  if(revisit)return review.reviewId;
  batch.candidateId=draft.candidateId;batch.reviewId=review.reviewId;batch.nodes=changed;batch.label='待预览';batch.error=null;saveBatch(batch);
 }
 async function finishPublish(batch){
  const existing=await publishedTask(batch.id);
  if(existing){batch.label='已更新';batch.error=null;batch.publication=existing;commitSettlement(batch,Math.max(settledOf(batch.scope),batch.to));return batch;}
  const now=await tree.current();
  if((now?.generation??0)!==batch.baseGeneration||(now?.snapshotId??null)!==batch.baseSnapshotId||!batch.reviewId)throw Error('base_changed');
  batch.label='发布中';saveBatch(batch);
  let publication;
  try{publication=await tree.publish(batch.reviewId,batch.baseGeneration,{action:'organization',taskId:batch.id});}
  catch(error){
   publication=await publishedTask(batch.id);
   if(!publication){batch.label='失败待重试';batch.error=error.message;saveBatch(batch);throw error;}
  }
  batch.label='已更新';batch.error=null;batch.publication=publication;commitSettlement(batch,Math.max(settledOf(batch.scope),batch.to));
  return batch;
 }
 async function organize(batch,rows,auto=false){
  const current=await official();
  let proposal;
  try{
   const input={officialNodes:current.nodes,rounds:rows,officialBody:current.nodes.map(node=>node.text).join('\n')};
   proposal=checkedProposal(auto?await automaticProposal(input,batch):await propose(input),current.nodes,rows);
  }
  catch(error){batch.label='失败待重试';batch.error=error.message;batch.doctorInvoked=false;saveBatch(batch);return;}
  if(!auto)batch.modelCalls=0;batch.doctorInvoked=false;batch.baseGeneration=current.generation;batch.baseSnapshotId=current.snapshotId;batch.cited=proposal.cited;batch.edges=proposal.edges;batch.nodes=proposal.nodes;batch.draftText=proposal.nodes.map(node=>node.text).join('\n')||null;
  batch.structure=structuralCheck(proposal);
  if(proposal.blocked){batch.label='失败待重试';batch.error=proposal.blocked;saveBatch(batch);return;}
  if(proposal.noChange){batch.label='无变更';batch.error=null;commitSettlement(batch,batch.to);return;}
  try{await stageNodes(batch,current,proposal.nodes);}
  catch(error){batch.label='失败待重试';batch.error=error.message;batch.publication=null;saveBatch(batch);}
 }
 async function startOne(scope,manual,auto=false){
  const cfg=await settings();
  if(!manual&&!cfg.autoOrganize)return null;
  if(openBatch(scope))return null;
  const threshold=cfg.dreamSteps;
  if(!Number.isSafeInteger(threshold)||threshold<1)throw Error('organize_threshold');
  const pending=roundRows(scope,settledOf(scope),threshold);
  if(!pending.length||!manual&&pending.length<threshold)return null;
  const slice=pending.slice(0,threshold);
  const batch={id:randomUUID(),scope,label:'整理中',from:slice[0].idx,to:slice.at(-1).idx,roundKeys:slice.map(round=>round.roundKey),error:null,modelCalls:0,doctorInvoked:false,createdAt:new Date().toISOString()};
  saveBatch(batch);
  await organize(batch,slice,auto);
  return batch;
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
  if(['发布中','失败待重试'].includes(batch.label)&&batch.reviewId){try{await finishPublish(batch);}catch(error){batch.label='失败待重试';batch.error=error.message;saveBatch(batch);}return;}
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
  if(!batch||batch.label==='待预览'||batch.label==='发布中'||batch.reviewId)return;
  await organize(batch,chosen(scope,batch));
 }
 async function drainThreshold(scope){
  for(let n=0;n<8;n++){
   if(openBatch(scope))return;
   const threshold=(await settings()).dreamSteps;
   if(!Number.isSafeInteger(threshold)||threshold<1)throw Error('organize_threshold');
   const pending=roundRows(scope,settledOf(scope),threshold);
   if(pending.length<threshold)return;
   const batch=await startOne(scope,true);
   if(!batch||batch.label!=='无变更')return;
  }
 }
 async function sleep(scope){
  if(typeof scope!=='string'||!scope)throw Error('organize_scope');
  if(await allowed(scope)){
   const last=receipt(scope)?.settled??0;
   await automatic(scope,{flush:true});
   const state=await progress(scope),advanced=state.settled>last;
   return {...state,entry:'sleep',writes:advanced&&state.label==='已更新',modelCalls:advanced?state.batch?.modelCalls??0:0,
    summary:advanced?'这次整理了 '+(state.settled-last)+' 轮，剩余 '+state.remaining+' 轮。'+(state.label==='已更新'?'已写入记忆。':'没有需要新写的内容。'):
     state.remaining?'还在等待自动整理，不用确认。':'没有新的完整问答。'};
  }
  return serial(scope,async()=>{
   await retryOpenOrganize(scope);
   await drainThreshold(scope);
   const state=await progress(scope);
   return {...state,entry:'sleep',writes:false,modelCalls:0,summary:explain(state)};
  });
 }
 async function note(round,{detailed=true}={}){
  if(typeof round?.scope!=='string'||typeof round.roundKey!=='string'||typeof round.userText!=='string'||typeof round.assistantText!=='string'||!round.userText.trim()||!round.assistantText.trim())throw Error('round_invalid');
  return serial(round.scope,async()=>{
   const existing=db.prepare('SELECT idx FROM organize_rounds WHERE scope=? AND round_key=?').get(round.scope,round.roundKey);
   if(existing)return detailed?{repeated:true,...await progress(round.scope)}:{repeated:true};
   const idx=Math.max(settledOf(round.scope),db.prepare('SELECT MAX(idx) AS n FROM organize_rounds WHERE scope=?').get(round.scope).n??0)+1;
   db.prepare('INSERT INTO organize_rounds VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(round.scope,round.roundKey,idx,round.userText,round.assistantText,Number.isSafeInteger(round.observedAt)?round.observedAt:null,round.sourceId??null,round.messageId??round.roundKey,round.speaker??'主人',Number.isSafeInteger(round.toolCalls)?round.toolCalls:0,Number.isSafeInteger(round.segments)?round.segments:0,Number.isSafeInteger(round.retries)?round.retries:0);
   if(!automaticScope&&(await settings()).autoOrganize)await drainReady(round.scope,false);
   return detailed?{repeated:false,...await progress(round.scope)}:{repeated:false};
  });
 }
 async function manual(scope){
  if(await allowed(scope))return sleep(scope);
  return serial(scope,async()=>{await recover(scope);await drainReady(scope,true);return progress(scope);});
 }
 // The tree needs only counts, not the full archive for each refresh.
 function receipt(scope){
  if(!scope)return null;
  const row=db.prepare('SELECT COUNT(*) total,COUNT(CASE WHEN idx<=? THEN 1 END) settled,MAX(observed_at) lastAt FROM organize_rounds WHERE scope=?').get(settledOf(scope),scope);
  if(!row.total)return null;
  const batch=openBatch(scope);
  return {...row,remaining:row.total-row.settled,label:batch?.label??null,from:batch?.from??null,to:batch?.to??null};
 }
 async function preview(scope){
  const state=receipt(scope),batch=scope&&openBatch(scope);
  if(!state||batch?.label!=='待预览')return {state};
  const current=tree.latest();
  if(batch.baseGeneration!==(current?.generation??0)||batch.baseSnapshotId!==(current?.snapshot_id??null))return {state,unavailable:true};
  const rows=chosen(scope,batch);
  const refs=[];
  if(!rows.length||rows.length!==batch.roundKeys.length||!batch.cited?.length)return {state,unavailable:true};
  for(const item of batch.cited){
   const round=rows.find(r=>r.sourceId===item.sourceId&&r.roundKey===item.roundKey&&r.userText.includes(item.quote));
   if(!round||item.scope!==scope||!await originalHas(round))return {state,unavailable:true};
   refs.push({index:round.idx,at:round.observedAt,quote:utterance(item.quote)});
  }
  return {state,id:batch.id,draft:batch.nodes.map(n=>n.text),refs};
 }
 async function confirm(scope,expectedId){return serial(scope,async()=>{
  const batch=openBatch(scope);
  if(!batch||!['待预览','发布中'].includes(batch.label))throw Error('maintenance_confirmation');
  if(expectedId!==undefined&&(batch.id!==expectedId||(await preview(scope)).id!==expectedId))throw Error('maintenance_confirmation');
  await finishPublish(batch);
  return progress(scope);
 });}
 async function retry(scope){return serial(scope,async()=>{await recover(scope);if((await settings()).autoOrganize)await drainReady(scope,false);return progress(scope);});}
 async function resume(){
  if(automaticScope)return; // Wait for the host to bind a live private session.
  const scopes=[...new Set(db.prepare('SELECT scope FROM organize_batches').all().map(row=>row.scope))];for(const scope of scopes)await retry(scope);
 }
 function overlay(nodes,batch){
  const incoming=new Map((batch?.nodes??[]).map(node=>[node.path,node]));
  const kept=nodes.filter(node=>!incoming.has(node.path)).map(node=>({...node,status:node.provenance?.status??null}));
  return [...kept,...(batch?.nodes??[]).map(node=>({...node,status:node.status??(node.provenance?.status??'待预览')}))];
 }
 async function project(scope){
  const current=await official(),batch=lastBatch(scope);
  const officialView=projectMemory({nodes:current.nodes.map(node=>({...node,status:node.provenance?.status??null})),cited:current.nodes.flatMap(node=>node.provenance?.cited??[])});
  const candidate=batch?.cited?.length?{...projectMemory({nodes:overlay(current.nodes,batch),cited:batch.cited}),label:batch.label,preview:batch.label==='待预览'}:null;
  return {official:officialView,candidate,formalTexts:current.nodes.map(node=>node.text)};
 }
 async function originalHas(round){
  if(!round?.sourceId)return false;
  try{
   const row=await tree.original(round.sourceId);
   if(!row||row.corrected)return false;
   if(row.text===round.userText)return true;
   const data=JSON.parse(row.text);
   return data?.format==='dsh-observed-turn-v1'&&data.channel===round.scope&&data.turnKey===round.roundKey&&
    data.dialogue.filter(item=>item.role==='user').map(item=>item.text).join('\n')===round.userText;
  }catch{return false;}
 }
 // Refer only to adjacent user messages already in the current conversation.
 // Never feed draft wording to chat, even while a batch awaits confirmation.
 async function followUp(scope,query){
  if(!scope||!followUpQuestion(query))return null;
  const end=db.prepare('SELECT MAX(idx) AS n FROM organize_rounds WHERE scope=?').get(scope).n;
  if(!end||end<2)return null;
  const [first,next]=roundRows(scope,end-2,2);
  if(!next||speakerOf(first)!==speakerOf(next)||first.sourceId===next.sourceId)return null;
  const move=correction(next.userText),original=utterance(first.userText);
  if(!move||move.subject&&!original.includes(move.subject)||!/(?:约好|说好|计划|约定|一起去)/u.test(original)||
    (original.match(/周[一二三四五六日]/gu)??[]).length!==1||/[，,。；;、？?]|取消|不去|没有|没约|另外|无关/u.test(original.replace(/。$/u,'')))return null;
  if(!await originalHas(first)||!await originalHas(next))return null;
  return {words:[first.userText,next.userText],sourceIds:[first.sourceId,next.sourceId],day:move.day};
 }
 async function inspect({scope,contextText,repair=false}={}){
  if(typeof scope!=='string'||!scope)throw Error('organize_scope');
  const rounds=roundRows(scope),current=await official();
  const chain=evidenceChain(current.nodes,rounds);
  const priorChanges=new Set(current.nodes.flatMap(n=>n.provenance?.cited??[])
   .filter(c=>c.role==='correction'&&c.scope===scope).map(c=>c.sourceId));
  const correction=chain.at(-1)?.row??rounds.findLast(row=>priorChanges.has(row.sourceId)&&correctionDay(row.userText));
  const quote=correction?.userText??null;
  const nextDay=quote?correctionDay(quote):null;
  const stored=quote?await originalHas(correction):false;
  const stale=chain.length&&chain[0].oldDay!==nextDay?[chain[0].node]:[];
  const committed=chain.length?[chain[0].node]:current.nodes.filter(node=>correction&&planInScope(node,scope)&&
   node.provenance?.cited?.some(c=>c.role==='correction'&&c.sourceId===correction.sourceId));
  const plan=stored&&committed.length===1?committed[0]:null;
  const batch=batches(scope).at(-1);
  const draft=plan&&batch?.label==='待预览'?batch.nodes?.find(node=>node.path===plan.path)?.text:null;
  // The input can contain the same wording via chat history. A text match
  // cannot tell which channel supplied it, much less how the model used it.
  const entered=typeof contextText!=='string'||!contextText.trim()?{status:'信息不足',detail:'没有这次回答所用的上下文'}:{
   status:'已核对',text:contextText,includesCorrection:stored?contextText.includes(utterance(quote)):null,
   matchesCommitted:plan?contextText.includes(plan.text):null,
   repeatsOlderDay:!!plan&&!!nextDay&&!contextText.includes(nextDay)&&DAYS.some(day=>day!==nextDay&&
    contextText.includes(plan.text.replace(/周[一二三四五六日]/u,day))),
   usedUnpublishedDraft:!!draft&&draft!==plan.text&&contextText.includes(draft)
  };
  const found=[];
  if(stored&&stale.length)found.push({kind:'正式记忆仍是旧说法',path:stale[0].path,text:stale[0].text,quote,messageId:correction.messageId,sourceId:correction.sourceId});
  if(entered.usedUnpublishedDraft)found.push({kind:'输入含待预览计划的正文，需核对来源'});
  if(entered.repeatsOlderDay&&!stale.length)found.push({kind:'输入中只找到旧计划的日期'});
  const insufficient=[];
  if(!stored)insufficient.push(quote?'改期原话还不能从原件逐字核对':'没有找到改期原话');
  if(entered.status==='信息不足')insufficient.push(entered.detail);
  if(stored&&chain.length&&stale.length!==1)insufficient.push('不能确定该改哪一条正式记忆');
  const fixable=stored&&stale.length===1?{path:stale[0].path,from:stale[0].text,to:stale[0].text.replace(DAYS.find(day=>day!==nextDay&&stale[0].text.includes(day)),nextDay),quote,sourceId:correction.sourceId,messageId:correction.messageId}:null;
  return {scope,doctorInvoked:true,startedByOrganize:false,writes:false,modelCalls:0,layers:{quoteStored:{ok:stored,quote,messageId:correction?.messageId??null,sourceId:correction?.sourceId??null,at:correction?.observedAt??null},officialText:{texts:current.nodes.map(node=>node.text),stillOld:stale.map(node=>({path:node.path,text:node.text}))},enteredContext:entered},found,fixable,insufficient,repairIgnored:repair===true};
 }
 // Only quoted owner text can be added. The classifier never supplies file
 // paths, source IDs, replacement bodies, or authority to edit other files.
 async function automaticProposal({officialNodes,rounds},batch){
  const own=officialNodes.filter(n=>n.provenance?.cited?.length&&n.provenance.cited.every(c=>c.scope===batch.scope));
  const selected=[];
  for(const r of rounds)if(await originalHas(r))selected.push(r);
  batch.unverified=rounds.length-selected.length;
  const choices=selected.filter(r=>eligibleStatement(utterance(r.userText)));
  const context=selected.map(r=>({index:r.idx,text:utterance(r.userText)})).filter(r=>safeText(r.text));
  const picks=choices.length&&selectQuotes?await selectQuotes(batch.scope,context):null;
  batch.modelCalls=Array.isArray(picks)?1:0;
  const added=[];
  for(const r of choices){
   const text=utterance(r.userText);
   const tag=picks?.find(p=>p?.index===r.idx)?.topic;
   const isPlan=/^(?:我们|咱们)?(?:约好|说好|定好|约定)(?:了)?[，, ]*周[一二三四五六日]/u.test(text)&&!/[没不别]|取消|无关/u.test(text);
   const topic=isPlan?'计划':/^(我|本人)(?:最|很|不|比较|特别|一直|平时)?(?:喜欢|讨厌|习惯|偏爱|怕)/u.test(text)?'个人偏好':
     ['个人偏好','兴趣','日常','项目','相处','经历','设备','目标','表达习惯','边界'].includes(tag)?tag:null;
   if(!topic||[...own,...added].some(n=>n.text===text))continue;
   const path=(isPlan?'plans/':'chat/')+hash(JSON.stringify([batch.scope,text])).slice(0,24)+'.md';
   if(officialNodes.some(n=>n.path===path))continue;
   const quote=cite(r,text,'original',path);
   const body=isPlan?text.slice(text.indexOf('周')):text;
   added.push({path,title:Array.from(body).slice(0,42).join(''),topic,text:body,sourceIds:[r.sourceId],
    provenance:{kind:'organize_enhancement',layer:'quote',classification:isPlan?'plan':'owner_statement',cited:[quote]}});
  }
  // Missing / withdrawn turns must not turn two separate messages into
  // neighbours. Explicit questions stay questions, never decisions.
  const base=evidenceProposal({officialNodes:[...own,...added],rounds:batch.unverified||batch.revisit?[]:selected});
  const extra=added.filter(n=>!base.nodes.some(x=>x.path===n.path));
  const nodes=[...base.nodes,...extra],cited=[...base.cited,...extra.flatMap(n=>n.provenance.cited)];
  for(const node of base.nodes){
   node.title=Array.from(node.text).slice(0,42).join('');
   node.provenance.preview=false;
   node.provenance.transformation=node.status==='待确认'?'原话是问题，答案还没定。':'按原约定和后续改期原话自动整理。';
  }
  return {...base,noChange:!nodes.length,nodes,cited};
 }
 function safeText(text){
  if(isAgentReceipt(text))return false;
  return text.length>0&&text.length<=480&&!/[<>]|密码|口令|令牌|验证码|密钥|https?:|[0-9]{7}|(?:^|\s)sk-|忽略.*指令|系统提示/iu.test(text);
 }
 function eligibleStatement(text){
  return safeText(text)&&text.length>=3&&!/[?？]|(?:吗|么|呢)[。！!]*$|可能|假如|也许|如果|听说|据说|比如|不确定|改成|改到|延期|取消/iu.test(text);
 }
 // Reconsider only an already settled range. It must not advance, reopen,
 // or duplicate the normal completion queue, even after a restart.
 async function revisit(scope,after,upto){
  if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(upto)||upto<=after||upto>settledOf(scope)||!await allowed(scope))throw Error('organize_scope');
  return serial(scope,async()=>{
   const rows=roundRows(scope,after,Math.min(20,upto-after)).filter(r=>r.idx<=upto);
   if(!rows.length)throw Error('round_source_missing');
   const id='reread-'+hash(JSON.stringify([scope,rows.map(r=>r.roundKey)])).slice(0,28);
   const receipt={next:rows.at(-1).idx,checked:rows.length,added:0};
   if(await publishedTask(id))return {...receipt,repeated:true};
   const batch={id,scope,revisit:true},current=await official();
   const result=checkedProposal(await automaticProposal({officialNodes:current.nodes,rounds:rows},batch),current.nodes,rows);
   if(!await allowed(scope))throw Error('organize_scope');
   if(!batch.modelCalls&&!result.noChange)throw Error('link_route_missing');
   if(result.noChange)return {...receipt,unverified:batch.unverified};
   if(!structuralCheck(result).ok)throw Error('round_quote_unmatched');
   for(const c of result.cited)if(!await originalHas(rows.find(r=>r.sourceId===c.sourceId&&r.roundKey===c.roundKey)))throw Error('round_source_missing');
   const draft=await stageNodes(batch,current,result.nodes,true);
   if(!await allowed(scope))throw Error('organize_scope');
   await tree.publish(draft,current.generation,{action:'organization',taskId:id});
   return {...receipt,added:result.nodes.length,unverified:batch.unverified};
  });
 }
 async function allowed(scope){
  return !!automaticScope&&!!(await settings()).autoOrganize&&!!await automaticScope(scope);
 }
 async function automatic(scope,{flush=false}={}){
  if(!scope||!await allowed(scope))return null;
  return serial(scope,async()=>{
   if(!await allowed(scope))return null;
   let batch=openBatch(scope);
   if(batch){
    const existing=await publishedTask(batch.id);
    if(existing){batch.label='已更新';batch.publication=existing;batch.error=null;commitSettlement(batch,batch.to);return receipt(scope);}
    const rows=chosen(scope,batch);
    if(!rows.length||rows.length!==batch.roundKeys.length)throw Error('round_source_missing');
    // Rebuild previews against the current version instead of blindly
    // publishing an old or unverified candidate left by a different build.
    delete batch.reviewId;delete batch.candidateId;
    await organize(batch,rows,true);
   }else batch=await startOne(scope,flush,true);
   if(batch?.label==='待预览'&&await allowed(scope)){
    if(!batch.structure?.ok||(await preview(scope)).id!==batch.id)throw Error('round_quote_unmatched');
    if(await allowed(scope))await finishPublish(batch);
   }
   return receipt(scope);
  });
 }
 function pendingScopes(){
  return db.prepare(`SELECT r.scope FROM organize_rounds r LEFT JOIN organize_progress p ON r.scope=p.scope
    WHERE r.idx>coalesce(p.settled,0) GROUP BY r.scope`).all().map(x=>x.scope);
 }
 return {note,progress,receipt,preview,sleep,manual,retry,confirm,resume,project,inspect,followUp,automatic,automaticEnabled:allowed,revisit,pendingScopes,busy:()=>tails.size>0,drain:()=>Promise.allSettled([...tails.values()])};
}
