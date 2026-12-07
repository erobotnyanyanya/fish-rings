import {createHash,randomUUID} from 'node:crypto';
import {browseEntries,normalizeTopic} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';
import {interpretation,savedDocument} from '../../../dist/plugin/claude-code/product/memory-tree/recall-reading.js';
import {unresolvedDays} from '../../../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {catalogSection,compareSources,exposureComparison} from '../../../dist/plugin/claude-code/product/memory-tree/memory-lenses.js';
import {attributeDialogue} from './observed-original.mjs';
import {organizationRequest,reviewOrganization,duplicateCandidates} from './organization-model.mjs';

const json=JSON.stringify;
const hash=x=>createHash('sha256').update(json(x)).digest('hex');
const fail=code=>{throw Error(code);};
const bounded=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>n)fail('maintenance_invalid');return v;};
const COMMANDS={
 '/init':{label:'初始身份',url:'/init'},'/memory':{label:'记忆总览',url:'/'},
 '/mood':{label:'心情与主动安排',url:'/agency'},'/initiative':{label:'主动安排',url:'/agency'},
 '/palace':{label:'关联地图',url:'/#map'},'/memfs':{label:'记忆目录',tab:'files'},
 '/doctor':{label:'检查记忆',tab:'doctor'},'/sleep':{label:'整理经历',tab:'organize'},
 '/dream':{label:'用两条记忆试想一种可能',tab:'imagine'},
 '/reflect':{label:'记录有出处的理解（人工）',tab:'organize',mode:'interpretation'},
 '/sleeptime':{label:'整理提醒',tab:'settings'},'/mods':{label:'功能状态',tab:'settings'},
 '/recompile':{label:'重建记忆目录',tab:'files'},'/compact':{label:'收起旧对话',tab:'context'},
};
export function resolveCommand(input){
 bounded(input,200);const command=input.trim().toLowerCase();const canonical=command==='/relfect'?'/reflect':command;
 if(!COMMANDS[canonical])fail('maintenance_unknown_command');
 return {command:canonical,...COMMANDS[canonical],...(canonical!==command?{alias:command}:{})};
}

// A product-layer coordinator. No model calls, kernel edits, or filesystem scans.
// Durable jobs bind a full source selection, a publication and current controls.
// The publication's candidateId is the recovery receipt; a crash between the two
// SQLite commits cannot silently publish twice or advance a processed watermark.
export function displayOriginal(o){
 // Presentation only: keep the sealed original's exact bytes in `text`.
 if(o.reportedDialogue)return {...o,displayText:o.text};
 try{const v=JSON.parse(o.text);if(v.format==='dsh-observed-turn-v1'&&Array.isArray(v.dialogue)&&v.dialogue.length&&v.dialogue.every(m=>['user','assistant'].includes(m.role)&&typeof m.text==='string'))return {...o,displayText:v.dialogue.map(m=>(m.role==='user'?'你：':v.assistantKind==='recorder_ack'?'记录器回执：':'伙伴：')+m.text).join('\n'),suggestedText:v.dialogue.filter(m=>m.role==='user'||v.assistantKind!=='recorder_ack').map(m=>(m.role==='user'?'用户原话：':'伙伴当时的回应（不作为事实证明）：')+m.text).join('\n')};}catch{}
 return {...o,displayText:o.text};
}
export function createMaintenance(tree,db,{fault=()=>{}}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS maintenance_jobs(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS maintenance_settings(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS maintenance_catalog(slot INTEGER PRIMARY KEY CHECK(slot=1),data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS maintenance_checks(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS organization_attempts(id TEXT PRIMARY KEY,job_id TEXT NOT NULL,operation_id TEXT NOT NULL UNIQUE,data TEXT NOT NULL);`);
 let tail=Promise.resolve();const serial=fn=>(...args)=>{const p=tail.then(()=>fn(...args));tail=p.catch(()=>{});return p;};
 const settings=()=>({remind:true,threshold:10,automaticModel:false,autoOrganize:true,dreamSteps:10,dreamOnCompaction:true,
  doctorProgress:true,doctorFollowUps:true,doctorRelated:true,...JSON.parse(db.prepare('SELECT data FROM maintenance_settings WHERE slot=1').get()?.data??'{}')});
 const save=j=>db.prepare('INSERT INTO maintenance_jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(j.id,json(j));
 const job=id=>{const r=db.prepare('SELECT data FROM maintenance_jobs WHERE id=?').get(bounded(id,80));if(!r)fail('maintenance_missing');return JSON.parse(r.data);};
 const receipt=j=>tree.run(()=>{if(!j.candidateId)return null;const p=tree.db.prepare("SELECT * FROM publications WHERE json_extract(manifest_json,'$.candidateId')=? ORDER BY generation LIMIT 1").get(j.candidateId);if(!p)return null;tree.manifest(p);return {snapshotId:p.snapshot_id,generation:p.generation,commit:p.commit_sha};});
 async function guard(j){
  const current=await tree.current();if((current?.snapshotId??null)!==j.baseSnapshotId||await tree.head()!==j.controlHead)fail('maintenance_stale');
  for(const id of j.sourceIds){const s=await tree.original(id);if(s.corrected)fail('source_corrected_needs_revision');}
 }
 async function snapshot(){
  const current=await tree.current(),controlHead=await tree.head(),v=await tree.beginView();let entries=[];
  try{if(v.status==='ready')entries=await tree.entries(v.viewId);}finally{if(v.viewId)await tree.release(v.viewId);}
  const originals=[];let cursor=null,complete=false;
  for(let i=0;i<100;i++){const page=await tree.originalPage(cursor);originals.push(...page.items);cursor=page.next;if(!cursor){complete=true;break;}}
  const after=await tree.current();if((current?.snapshotId??null)!==(after?.snapshotId??null)||await tree.head()!==controlHead)fail('maintenance_stale');
  const covered=new Set(entries.filter(n=>n.status==='ready').flatMap(n=>n.originals.map(o=>o.eventId)));
  // Origin classification survives later edits and identity revisions. Reading
  // these internal IDs grants no content access; originals still use current controls.
  const origins=await tree.run(()=>({identities:tree.db.prepare("SELECT json_extract(manifest_json,'$.profile.sourceEventId') AS id FROM publications").all(),
   roles:tree.db.prepare("SELECT n.value AS node FROM publications p,json_each(p.manifest_json,'$.nodes') n WHERE json_extract(n.value,'$.provenance.kind')='role_card'").all()}));
  const identitySources=new Set(origins.identities.map(x=>x.id).filter(Boolean));
  const roleSources=new Set(origins.roles.flatMap(x=>JSON.parse(x.node).sourceIds));
  return {snapshotId:current?.snapshotId??null,generation:current?.generation??0,controlHead,entries,originals,complete,identitySources,roleSources,
   pending:originals.filter(o=>!o.corrected&&!covered.has(o.eventId)&&!identitySources.has(o.eventId))};
 }
 async function state(){const s=await snapshot(),cfg=settings();return {snapshotId:s.snapshotId,generation:s.generation,complete:s.complete,
  originals:s.originals.map(o=>({...displayOriginal(attributeDialogue(db,o)),organized:!s.pending.some(p=>p.eventId===o.eventId),organizable:!s.identitySources.has(o.eventId)})),pending:s.pending.length,
  reminder:cfg.remind&&s.pending.length>=cfg.threshold,settings:cfg,
  jobs:db.prepare('SELECT id,data FROM maintenance_jobs ORDER BY rowid DESC LIMIT 20').all().map(r=>{const j=JSON.parse(r.data);return {id:j.id,createdAt:j.createdAt,status:j.status,mode:j.mode};}),
  commands:Object.entries(COMMANDS).map(([command,v])=>({command,...v})),
  modules:[{name:'原话与记忆树',status:'可用',detail:'本机原型；逐条来源、版本及控制检查'},
   {name:'整理与体检',status:'本地可用',detail:'摘录 / 人工理解；语义深检查尚未接模型'},
   {name:'DSH 记忆插件',status:'本地集成已验证',detail:'原生侧栏与宿主通信；ENGCORE 桌面组合待核'},
   {name:'后台整理与反思准备',status:'本地可用',detail:'指定原话、持久队列、失败恢复、人工核对；后台模型反思未接入'},
   {name:'语音',status:'本机按需朗读',detail:'在对话与理解中试听本轮回答，需要设备提供本地语音。'},
   {name:'试想与对照',status:'本地可用',detail:'选两条记忆，核对共同来源，或改变一个条件作假设。'},
   {name:'心情与主动安排',status:'状态与本地草稿可用',detail:'按对话保存心情与依据；活泼主动、约定/兴趣/探索提议、安静时段与预算。按当轮来源回看依据，真实渠道需分别验证'}]};}
 function importedFishSources(ids){
  const selected=new Set(ids);
  return tree.run(()=>{
   const current=tree.latest();
   const known=new Set();
   if(current)for(const n of tree.manifest(current).nodes){
    if(n.provenance?.dataset==='fish-memory')for(const id of n.sourceIds)if(selected.has(id))known.add(id);
   }
   return known;
  });
 }
 async function prepare(b,organization){
  const mode=b.mode??'excerpt';if(!['excerpt','interpretation'].includes(mode)||!Array.isArray(b.sourceIds)||!b.sourceIds.length||b.sourceIds.length>20||new Set(b.sourceIds).size!==b.sourceIds.length)fail('maintenance_invalid');
  if(b.sectionIndex!==undefined&&(b.sourceIds.length!==1||!Number.isSafeInteger(b.sectionIndex)||b.sectionIndex<0))fail('maintenance_invalid');
  if(b.operationId!==undefined){
   bounded(b.operationId,100);const prior=db.prepare("SELECT data FROM maintenance_jobs WHERE json_extract(data,'$.operationId')=?").get(b.operationId);
   if(prior){const j=JSON.parse(prior.data);if(j.mode!==mode||j.sectionIndex!==b.sectionIndex||json(j.sourceIds)!==json(b.sourceIds))fail('maintenance_invalid');return inspect(j.id);}
  }
  const s=await snapshot();const sources=b.sourceIds.map(id=>{const o=s.originals.find(o=>o.eventId===id);if(!o||o.corrected)fail('source_unavailable');if(s.identitySources.has(id))fail('maintenance_identity_source');return attributeDialogue(db,o);});
  const fishSourceIds=b.sectionIndex===undefined?new Set():await importedFishSources(b.sourceIds);
  if(b.sectionIndex!==undefined)organizationRequest(sources,b.sectionIndex,fishSourceIds);
  const id=randomUUID();const j={id,status:'prepared',mode,sectionIndex:b.sectionIndex,...(fishSourceIds.size?{fishSourceIds:[...fishSourceIds]}:{}),createdAt:new Date().toISOString(),baseSnapshotId:s.snapshotId,generation:s.generation,controlHead:s.controlHead,sourceIds:b.sourceIds,roleSourceIds:b.sourceIds.filter(id=>s.roleSources.has(id)),
   nodes:b.sectionIndex!==undefined?[]:sources.map((o,i)=>({path:'experiences/'+id+'-'+i+'.md',title:(displayOriginal(o).suggestedText??o.text).split(/\r?\n/).find(x=>x.trim())?.slice(0,70)||'待整理经历',text:displayOriginal(o).suggestedText??o.text,topic:'待整理',sourceIds:[o.eventId],provenance:{kind:'source_excerpt',transformation:'原话摘录，未经模型提炼，不证明内容属实',maintenanceJob:id}}))};
  if(organization){
   j.organization=organization;
   for(const node of j.nodes)node.topic=organization.group;
  }
  if(b.operationId!==undefined)j.operationId=b.operationId;
  await guard(j);save(j);return {...j,sources};
 }
 async function inspect(id){const j=job(id),p=await receipt(j);if(p)return {id:j.id,status:'published',publication:p};await guard(j);return {...j,sources:(await Promise.all(j.sourceIds.map(id=>tree.original(id)))).map(s=>displayOriginal(attributeDialogue(db,s)))};}
 async function modelRequest(id){const j=job(id);await guard(j);if(await receipt(j)||j.status==='publishing')fail('maintenance_locked');const request=organizationRequest((await Promise.all(j.sourceIds.map(id=>tree.original(id)))).map(s=>attributeDialogue(db,s)),j.sectionIndex,new Set(j.fishSourceIds));request.requestHash=hash([j.id,j.editRevision??0,request.requestHash]);request.jobRevision=j.editRevision??0;await guard(j);return request;}
 async function stageProposal(b){
  const j=job(b.id);await guard(j);if(await receipt(j)||j.status==='publishing')fail('maintenance_locked');
  bounded(b.operationId,100);const raw=typeof b.output==='string'?b.output:json(b.output);bounded(raw,100000);const signature=hash({jobId:j.id,requestHash:b.requestHash,raw}),key=j.id+':'+b.operationId;
  const prior=db.prepare('SELECT data FROM organization_attempts WHERE operation_id=?').get(key);let a=prior?JSON.parse(prior.data):null;
  if(a&&a.signature!==signature)fail('organization_operation_conflict');
  if(a?.status==='applied')return inspect(j.id);
  if(a?.status==='rejected')return {...await inspect(j.id),organizationAttempt:{id:a.id,status:a.status,error:a.error}};
  const request=await modelRequest(j.id);if(b.requestHash!==request.requestHash)fail('maintenance_stale');
  const saveAttempt=value=>db.prepare('INSERT INTO organization_attempts VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(value.id,j.id,key,json(value));
  if(!a){a={id:randomUUID(),jobId:j.id,operationId:b.operationId,signature,requestHash:request.requestHash,request,raw,status:'received',receivedAt:new Date().toISOString(),transport:'recorded-output',modelCalls:0};saveAttempt(a);}
  fault('after-organization-received');let reviewed;
  try{reviewed=reviewOrganization(a.raw,request);for(const c of reviewed.accepted)normalizeTopic(c.topic);}catch(e){a.status='rejected';a.error=e.message;saveAttempt(a);return {...await inspect(j.id),organizationAttempt:{id:a.id,status:a.status,error:a.error}};}
  const nodes=reviewed.accepted.map((c,i)=>({path:'experiences/'+j.id+'-'+i+'.md',title:c.title,topic:normalizeTopic(c.topic),text:({report:'原话整理（仍需核对）：',interpretation:'一种可能的理解：',plan:'计划（尚未确认完成）：'})[c.kind]+c.text,sourceIds:c.sourceIds,
   provenance:{kind:c.sourceIds.some(id=>j.roleSourceIds?.includes(id))?'role_card':'model_interpretation',transformation:'结构化候选；仅逐字核验引用，含义仍待主人核对',maintenanceJob:j.id,organizationAttempt:a.id,classification:c.kind,subject:c.subject,time:c.time,evidence:c.basis}}));
  await guard(j);j.nodes=nodes;j.status='prepared';j.editRevision=(j.editRevision??0)+1;j.organization={attemptId:a.id,status:'ready',review:reviewed};delete j.candidateId;delete j.reviewId;delete j.previewHash;delete j.duplicates;
  a.status='applied';a.review=reviewed;
  db.exec('BEGIN IMMEDIATE');try{save(j);saveAttempt(a);fault('before-organization-commit');db.exec('COMMIT');}catch(e){if(db.inTransaction)db.exec('ROLLBACK');throw e;}
  return inspect(j.id);
 }
 async function preview(b){
  const j=job(b.id);if(await receipt(j)||j.status==='publishing')fail('maintenance_locked');await guard(j);
  if(!Array.isArray(b.nodes)||!b.nodes.length||b.nodes.length>20)fail('maintenance_invalid');
  const nodes=b.nodes.map((n,i)=>{bounded(n.title,150);bounded(n.text,65536);if(!Array.isArray(n.sourceIds)||!n.sourceIds.length||n.sourceIds.some(id=>!j.sourceIds.includes(id))||new Set(n.sourceIds).size!==n.sourceIds.length)fail('maintenance_invalid');
   const staged=j.nodes.find(old=>old.path===n.path),same=staged?.provenance?.organizationAttempt&&['title','text','topic'].every(k=>staged[k]===n[k])&&json(staged.sourceIds)===json(n.sourceIds);
   return {path:'experiences/'+j.id+'-'+i+'.md',title:n.title,text:n.text,topic:normalizeTopic(n.topic),sourceIds:n.sourceIds,provenance:same?staged.provenance:{kind:n.sourceIds.some(id=>j.roleSourceIds?.includes(id))?'role_card':'manual_interpretation',transformation:'人工整理；只核来源完整性，事实与推断由发布人核对',maintenanceJob:j.id,...(staged?.provenance?.organizationAttempt?{editedFromOrganization:staged.provenance.organizationAttempt}:{})}};});
  const {candidate,duplicates}=await tree.run(()=>{
   const p=tree.latest(),previous=p?tree.manifest(p).nodes:[];
   const paths=nodes.map(n=>n.path);
   if(previous.some(n=>paths.includes(n.path)))fail('maintenance_stale');
   const material=[...previous.map(({sha256,...n})=>n),...nodes];
   const candidate=tree.saveDraft(material,j.baseSnapshotId,{editedPaths:paths});
   return {candidate,duplicates:duplicateCandidates(nodes,previous.filter(n=>n.sourceIds.every(id=>j.sourceIds.includes(id))))};
  });
  const review=await tree.review(candidate.candidateId);await guard(j);
  j.nodes=nodes;j.editRevision=(j.editRevision??0)+1;j.duplicates=duplicates;j.candidateId=candidate.candidateId;j.reviewId=review.reviewId;j.status='previewed';j.previewHash=hash({candidateId:j.candidateId,reviewId:j.reviewId,controlHead:j.controlHead});save(j);
  return {...j,sources:(await Promise.all(j.sourceIds.map(id=>tree.original(id)))).map(displayOriginal),checks:{sources:'passed',structure:'passed',meaning:'human_review_required',modelUsed:false,structuredProposal:!!j.organization,duplicates:j.duplicates}};
 }
 async function publish(b){
  const j=job(b.id);if(b.confirm!==true||b.previewHash!==j.previewHash||!j.reviewId)fail('maintenance_confirmation');
  const old=await receipt(j);if(old)return {status:'published',publication:old,repeated:true};await guard(j);
  j.status='publishing';save(j);const p=await tree.publish(j.reviewId,j.generation,{action:'organization',taskId:j.id});
  j.status='published';save(j);return {status:'published',publication:p,repeated:false};
 }
 async function withCatalog(b,fn){
  const controlHead=await tree.head(),view=await tree.beginView();
  if(!view.viewId)fail('source_unavailable');
  try{
   if(view.snapshotId!==b.snapshotId||controlHead!==b.controlHead)fail('maintenance_stale');
   const read=async path=>{
    const entry=await tree.read(view.viewId,path);
    if(entry.status!=='ready')fail('source_unavailable');
    return {...entry,path};
   };
   const result=await fn(read);
   await tree.validateRequest(view.snapshotId,controlHead);return result;
  }finally{await tree.release(view.viewId);}
 }
 function sourcePage(b){
  const source=b.source??-1,offset=b.offset??0;
  if(typeof b.path!=='string'||!Number.isSafeInteger(source)||source< -1||!Number.isSafeInteger(offset)||offset<0)fail('maintenance_invalid');
  return withCatalog(b,async read=>{
   const entry=await read(b.path),body=source===-1?entry.body:entry.originals[source]?.text;
   if(typeof body!=='string'||offset>body.length)fail('maintenance_invalid');
   const text=body.slice(offset,offset+1000);
   return {text,nextOffset:offset+text.length<body.length?offset+text.length:null};
  });
 }
 function compare(b){
  if(typeof b.left!=='string'||typeof b.right!=='string'||b.left===b.right)fail('maintenance_invalid');
  const condition=b.condition===undefined?null:bounded(b.condition,300).trim();
  return withCatalog(b,async read=>{
   const left=await read(b.left),right=await read(b.right);
   const evidence=compareSources(left,right);
   if(condition===null)return evidence;
   return {kind:'hypothetical',condition,evidence,questions:[
    '如果'+condition+'，与「'+left.title+'」相比，需要改变什么？',
    '「'+right.title+'」里有什么做法可以借用，又有哪些条件不同？'
   ]};
  });
 }
 function unsettledDays(entry){
  const pieces=[entry.title,entry.body,...(entry.originals??[]).map(item=>item?.text)].filter(part=>typeof part==='string');
  if(/改成|改到|改为|挪到|推迟到|提前到|延期到/.test(pieces.join('\n')))return [];
  const fromBody=unresolvedDays(entry.body);
  if(fromBody.length)return fromBody;
  const fromTitle=unresolvedDays(entry.title??'');
  if(fromTitle.length)return fromTitle;
  for(const item of entry.originals??[]){const days=unresolvedDays(item?.text);if(days.length)return days;}
  return [];
 }
 async function doctor({query='',expectedSourceId='',expectedQuote=''}={}){
  if(typeof query!=='string'||typeof expectedQuote!=='string'||expectedQuote.length>600||(expectedQuote.trim()&&(!expectedSourceId||!query.trim())))fail('maintenance_invalid');
  if(typeof query!=='string'||query.length>200||typeof expectedSourceId!=='string')fail('maintenance_invalid');
  const s=await snapshot(),issues=[];let integrity='ok';
  try{await tree.run(()=>{if(tree.db.pragma('integrity_check',{simple:true})!=='ok')fail('publication_corrupt');tree.git(['fsck','--no-reflogs']);});}catch{integrity='failed';issues.push({kind:'storage',message:'发布索引或记忆版本校验未通过，保留现场后检查。'});}
  for(const n of s.entries)if(n.status==='needs_revision')issues.push({kind:'corrected',path:n.path,message:'来源已更正，这条旧理解需要修订。'});
  const ready=s.entries.filter(n=>n.status==='ready'),groups=new Map();for(const n of ready){const h=hash({body:n.body,sourceIds:n.originals.map(o=>o.eventId).sort()});if(groups.has(h))issues.push({kind:'duplicate',paths:[groups.get(h),n.path],message:'相同来源与文字重复整理，未自动删除。'});else groups.set(h,n.path);const listed=unsettledDays(n);if(listed.length)issues.push({kind:'days',path:n.path,message:'这条约好了'+listed.join('、')+'，没有改期原话。这次不选哪一天算数。'});}
  let replay=null;
  if(query.trim()){
   const expected=s.originals.find(o=>o.eventId===expectedSourceId);if(expectedSourceId&&!expected)fail('source_unavailable');
   const matches=browseEntries(ready,{query,includeOriginals:true,limit:50});
   const related=relatedEntries(ready,query,{includeOriginals:true,limit:50});
   const byPath=new Map(ready.map(n=>[n.path,n]));
   const hitSources=new Map(related.items.map(hit=>[hit.path,byPath.get(hit.path).originals.map(o=>o.eventId)]));
   const times=new Map();
   if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='companion_evaluations' AND type='table'").get()){
    const date=db.prepare("SELECT json_extract(data,'$.createdAt') AS at FROM companion_evaluations WHERE json_extract(data,'$.sourceId')=? AND json_extract(data,'$.status') IN ('completed','no_change') ORDER BY rowid LIMIT 1");
    for(const id of new Set([...hitSources.values()].flat())){
     const at=date.get(id)?.at;
     if(typeof at==='number')times.set(id,at);
    }
   }
   const exposure=exposureComparison(related.items,hitSources,times,tree.clock());
   const relatedRank=expected&&!expected.corrected?related.items.findIndex(m=>byPath.get(m.path).originals.some(o=>o.eventId===expectedSourceId)):-1;
   let quoteCheck=null;
   if(expectedQuote.trim()){
    const document=savedDocument(expected.text);
    const offset=document&&!expected.corrected?document.text.indexOf(expectedQuote):-1;
    const summaries=ready.filter(n=>n.originals.some(o=>o.eventId===expectedSourceId)&&n.body.includes(expectedQuote));
    quoteCheck={status:expected.corrected?'corrected':!document?'unattributed':offset>=0?'in_original':summaries.length?'only_in_reading':'absent',offset,
     inGuess:summaries.some(n=>interpretation({text:n.body,origin:n.provenance})),quote:expectedQuote};
   }
   const raw=s.originals.filter(o=>!o.corrected&&o.text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
   const found=expected&&matches.items.some(m=>ready.find(n=>n.path===m.path)?.originals.some(o=>o.eventId===expectedSourceId));
   replay={query,expectedSourceId:expected?.eventId??null,status:expected?(expected.corrected?'source_corrected':found?'found':raw.some(o=>o.eventId===expectedSourceId)?'source_present_not_in_results':'not_recalled'):'unscored',
    matched:matches.items.map(n=>({path:n.path,title:n.title})),rawMatches:raw.map(o=>({eventId:o.eventId,text:o.text})),expectedText:expected?.text??null,
    related:{rank:relatedRank>=0?relatedRank+1:null,limit:50,matched:related.items.length},exposure,quoteCheck,
    basis:'期望来源由使用者独立选择；不由待测摘要生成标准答案。未命中不等于没有保存。'};
  }
  const report={id:randomUUID(),createdAt:new Date().toISOString(),snapshotId:s.snapshotId,controlHead:s.controlHead,integrity,coverage:s.complete?'complete-visible-window':'partial',
   readableMemories:ready.length,readableOriginals:s.originals.length,pending:s.pending.length,issues,replay,
   untested:['语义失真和错误归人的模型深检查','真实多用户权限与灾难备份恢复','模糊语义召回与回答忠实度']};
  if(((await tree.current())?.snapshotId??null)!==s.snapshotId||await tree.head()!==s.controlHead)fail('maintenance_stale');
  // The diagnostic history needs counts, never an extra copy of quotes or the query.
  const summary={id:report.id,createdAt:report.createdAt,snapshotId:s.snapshotId,controlHead:s.controlHead,integrity,coverage:report.coverage,issues:issues.length,
   replay:replay?{status:replay.status,relatedRank:replay.related.rank,quoteStatus:replay.quoteCheck?.status??null}:null};
  db.prepare('INSERT INTO maintenance_checks VALUES(?,?)').run(report.id,json(summary));return report;
 }
 async function files(rebuild=false){const s=await snapshot(),nodes=s.entries.filter(n=>n.status==='ready').map(n=>({path:n.path,title:n.title,topic:n.topic,section:catalogSection(n),sourceCount:n.originals.length}));
  const signature=hash({snapshotId:s.snapshotId,controlHead:s.controlHead,nodes});const old=db.prepare('SELECT data FROM maintenance_catalog WHERE slot=1').get();let cache=old?JSON.parse(old.data):null;
  if(rebuild){cache={signature,createdAt:new Date().toISOString(),count:nodes.length};db.prepare('INSERT INTO maintenance_catalog VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(json(cache));}
  const safe=s=>s.replace(/[\r\n\[\]<>]/g,' ');return {nodes,snapshotId:s.snapshotId,controlHead:s.controlHead,generation:s.generation,recompiled:rebuild,cache:cache?.signature===signature?'current':'needs_rebuild',rebuiltAt:cache?.signature===signature?cache.createdAt:null,
   markdown:'# MEMORY\n\n'+nodes.map(n=>'- ['+safe(n.title)+']('+n.path+') — '+safe(n.topic)).join('\n')+'\n',
   note:'目录由当前可读版本生成；重建只刷新目录校验记录，不改原话、身份或发布内容。'};
 }
 function configure(b){
  const v=settings();
  for(const key of ['remind','autoOrganize','dreamOnCompaction','doctorProgress','doctorFollowUps','doctorRelated']){
   if(b[key]!==undefined){if(typeof b[key]!=='boolean')fail('maintenance_invalid');v[key]=b[key];}
  }
  for(const key of ['threshold','dreamSteps']){
   if(b[key]!==undefined){if(!Number.isSafeInteger(b[key])||b[key]<1||b[key]>1000)fail('maintenance_invalid');v[key]=b[key];}
  }
  if(!Object.keys(b).some(k=>k!=='automaticModel'&&Object.hasOwn(v,k)))fail('maintenance_invalid');
  db.prepare('INSERT INTO maintenance_settings VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET data=excluded.data').run(json(v));return v;
 }
 return Object.fromEntries(Object.entries({settings,state,importedFishSources,prepare,inspect,modelRequest,stageProposal,preview,publish,doctor,files,sourcePage,compare,configure}).map(([k,fn])=>[k,serial(fn)]));
}
