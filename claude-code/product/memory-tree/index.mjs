// Local product slice. Pins the separately documented seal-v18-derived core repair.
// No model, real chat, host integration, or automatic publication policy.
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {mkdirSync,existsSync,readFileSync,writeFileSync,openSync,writeSync,fsyncSync,closeSync} from 'node:fs';
import {join,resolve,relative,isAbsolute} from 'node:path';
import Database from 'better-sqlite3';
import {normalizeTopic,browseOptions,browseEntries} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';

export const PROJECT=resolve(import.meta.dirname,'../..');
export const CORE=join(PROJECT,'dist/acceptance-entry.js');
export const RUNS=join(import.meta.dirname,'runs');
const FIXTURE=JSON.parse(readFileSync(join(PROJECT,'../common-input/fixtures/fixture-data.json'),'utf8'));
const hash=x=>createHash('sha256').update(x).digest('hex');
const coreSeal=JSON.parse(readFileSync(join(PROJECT,'../baseline/core-build.json'),'utf8'));
if(coreSeal.implementationRevision!=='2f68785d45de0f7cc74d39d7fd321f738ec533b9beb0071f456f1ec331b10a63')throw new Error('unexpected_core_baseline');
for(const f of coreSeal.builtFiles)if(hash(readFileSync(join(PROJECT,f.path)))!==f.sha256)throw new Error('core_baseline_changed');
const context=(purpose,refs)=>({principalRef:'actor-owner',scopeId:'owner-test',purpose,capabilityRefs:refs,logicalSessionId:'prototype-session',decisionTick:10,recoveryEvidenceRefs:[]});
const ARCHIVE=context('archive',['owner-save']),READ=context('history',['owner-read']),INSPECT=context('diagnostic',['owner-inspect']),CONTROL=context('control',['owner-control']);
function fail(code){throw new Error(code);}
function persistNew(path,text){const fd=openSync(path,'wx');try{writeFileSync(fd,text,'utf8');fsyncSync(fd);}finally{closeSync(fd);}}
function inside(root,path){const r=relative(root,path);return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..\\')&&!r.startsWith('../');}

class Archive {
 constructor(root){
  this.pending=new Map();this.trace=join(root,'archive-trace.jsonl');this.buffer='';
  this.proc=spawn(process.execPath,[CORE],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  this.exit=new Promise(resolve=>this.proc.once('exit',(code,signal)=>{for(const x of this.pending.values()){clearTimeout(x.timer);x.reject(new Error('archive_exited'));}this.pending.clear();resolve({code,signal});}));
  this.proc.stdout.setEncoding('utf8');this.proc.stdout.on('data',chunk=>{
   this.buffer+=chunk;let n;
   while((n=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,n);this.buffer=this.buffer.slice(n+1);if(!line.trim())continue;
    let frame;try{frame=JSON.parse(line);}catch{this.proc.kill();continue;}
    writeFileSync(this.trace,JSON.stringify({direction:'receive',frame})+'\n',{flag:'a'});
    const p=this.pending.get(frame.requestId);if(p&&frame.result){clearTimeout(p.timer);this.pending.delete(frame.requestId);p.resolve(frame.result);}
   }
  });
  this.proc.stderr.on('data',b=>writeFileSync(join(root,'archive-stderr.log'),b,{flag:'a'}));
  this.proc.on('error',e=>{for(const x of this.pending.values()){clearTimeout(x.timer);x.reject(e);}this.pending.clear();});
 }
 call(command,trustedContext,input){
  const requestId=randomUUID(),frame={protocol:'E0-AI-01',requestId,command,trustedContext,input};
  writeFileSync(this.trace,JSON.stringify({direction:'send',frame})+'\n',{flag:'a'});
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(requestId);reject(new Error('archive_timeout'));this.proc.kill();},15000);this.pending.set(requestId,{resolve,reject,timer});this.proc.stdin.write(JSON.stringify(frame)+'\n');});
 }
 async close(){if(this.proc.exitCode!==null||this.proc.signalCode!==null)return;try{await this.call('close',{},{});}finally{this.proc.stdin.end();await this.exit;}}
}

export class MemoryTree {
 static async create(root,options){return this.start(root,true,options);}
 static async open(root,options){return this.start(root,false,options);}
 static async start(root,create,{dataHome=RUNS}={}){
  if(typeof dataHome!=='string'||!isAbsolute(dataHome))fail('invalid_data_home');
  dataHome=resolve(dataHome);root=resolve(root);if(!inside(dataHome,root)||root===dataHome)fail('synthetic_run_directory_required');
  const marker=join(root,'prototype.json');
  if(create&&existsSync(marker))fail('already_exists');
  if(!create&&!existsSync(marker))fail('not_initialized');
  mkdirSync(root,{recursive:true});
  if(create&&(existsSync(join(root,'archive.sqlite'))||existsSync(join(root,'publication.sqlite'))))fail('existing_data_not_overwritten');
  for(const d of ['candidates','reviews','empty-hooks'])mkdirSync(join(root,d),{recursive:true});
  const tree=new MemoryTree(root);tree.archive=new Archive(root);
  try{
   const result=await tree.archive.call(create?'create':'open',{},create?{databasePath:join(root,'archive.sqlite'),storeId:'tree-prototype',streamId:'tree-originals',schemaVersion:1,fixtureAuthority:{capabilities:FIXTURE.capabilities,sourceBindings:FIXTURE.sourceBindings,behaviorPolicies:FIXTURE.behaviorPolicies}}:{databasePath:join(root,'archive.sqlite')});
   if(result.status!==(create?'created':'opened'))fail('archive_'+result.status);
   tree.db=new Database(join(root,'publication.sqlite'),{fileMustExist:!create});tree.db.pragma('journal_mode=DELETE');tree.db.pragma('synchronous=EXTRA');
   if(create){tree.db.exec('CREATE TABLE publications(generation INTEGER PRIMARY KEY, snapshot_id TEXT UNIQUE NOT NULL, commit_sha TEXT NOT NULL, manifest_json TEXT NOT NULL, manifest_sha TEXT NOT NULL)');tree.git(['init','--bare',tree.repo]);persistNew(marker,JSON.stringify({format:1,syntheticOnly:true,coreSeal:coreSeal.label}));}
   else if(tree.db.pragma('integrity_check',{simple:true})!=='ok')fail('publication_corrupt');
   const p=tree.latest();if(p)tree.manifest(p); // Existing corrupt publication is never EMPTY.
   return tree;
  }catch(e){await tree.archive.close();tree.db?.close();throw e;}
 }
 constructor(root){this.root=root;this.repo=join(root,'memory.git');this.tail=Promise.resolve();this.views=new Map();this.fault=null;}
 run(fn){const p=this.tail.then(()=>{if(this.closed)fail('closed');return fn();});this.tail=p.catch(()=>{});return p;}
 git(args,input){
  const r=spawnSync('git',['-c','core.fsync=all','-c','commit.gpgsign=false','-c','core.hooksPath='+join(this.root,'empty-hooks'),'--git-dir='+this.repo,...args],{input,encoding:'utf8',windowsHide:true,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'Memfs synthetic prototype',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Memfs synthetic prototype',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}});
  if(r.error||r.status!==0)throw new Error('git_failed: '+(r.error?.message??r.stderr));return r.stdout.trimEnd();
 }
 latest(){return this.db.prepare('SELECT * FROM publications ORDER BY generation DESC LIMIT 1').get()??null;}
 manifest(p){const text=this.git(['show',p.commit_sha+':manifest.json']);if(hash(text)!==p.manifest_sha||text!==p.manifest_json)fail('published_manifest_corrupt');const m=JSON.parse(text);if(m.format!==1||m.namespace!=='owner-test')fail('unsupported_publication');for(const n of m.nodes){const body=this.git(['show',p.commit_sha+':MEMORY/'+n.path]);if(hash(body)!==n.sha256)fail('published_content_corrupt');}return m;}
 async head(){const r=await this.archive.call('inspectStatus',INSPECT,{scopeId:'owner-test',purpose:'diagnostic'});if(r.status!=='status')fail('diagnostic_unavailable');return r.store.heads.controlHead;}
 async pin(){const r=await this.archive.call('pinRead',READ,{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}});if(r.status!=='pinned')fail('read_unavailable');return r;}
 async sources(ids,handle){const result=[];for(const id of ids){const r=await this.archive.call('readById',READ,{readHandle:handle,eventId:id});if(r.status!=='record')fail('source_unavailable');result.push(r);}return result;}
 appendOriginal(text,key=randomUUID(),manualImport=false){return this.run(async()=>{
  const record={schemaVersion:1,kind:'original',writer:manualImport?'local-import':'synthetic-owner',speaker:manualImport?'source-not-attributed':'synthetic-owner',subjects:null,formation:{mode:'statement',basisRefs:[],unknownDimensions:['subjects']},payload:{encoding:'utf-8',bytesBase64:Buffer.from(text,'utf8').toString('base64')},displayTime:{text:manualImport?'Manual local import; any original timestamps remain in payload.':'synthetic demonstration; not a real conversation'}};
  const r=await this.archive.call('appendOriginal',ARCHIVE,{record,localOperationId:key});if(!['saved','duplicate'].includes(r.status))fail('save_'+r.status);return r;
 });}
 current(){return this.run(()=>{const p=this.latest();return p?{snapshotId:p.snapshot_id,generation:p.generation}:null;});}
 original(eventId){return this.run(async()=>{const pinned=await this.pin(),[r]=await this.sources([eventId],pinned.readHandle);return {eventId:r.eventId,text:Buffer.from(r.payload.bytesBase64,'base64').toString('utf8'),corrected:!!r.effective?.corrected};});}
 originalPage(page=null){return this.run(async()=>{
  const pinned=page??{readHandle:(await this.pin()).readHandle,cursor:null};
  const r=await this.archive.call('readPage',READ,{readHandle:pinned.readHandle,cursor:pinned.cursor,pageSize:'30'});
  if(r.status!=='page')fail('read_unavailable');
  return {items:r.items.filter(x=>x.kind==='original').map(x=>({eventId:x.eventId,text:Buffer.from(x.payload.bytesBase64,'base64').toString('utf8'),corrected:!!x.effective?.corrected})),next:r.done?null:{readHandle:pinned.readHandle,cursor:r.nextCursor}};
 });}
 draft(nodes,baseSnapshotId){return this.run(()=>this.saveDraft(nodes,baseSnapshotId));}
 saveDraft(nodes,baseSnapshotId,extra={}){
  if((this.latest()?.snapshot_id??null)!==baseSnapshotId)fail('base_changed');if(!Array.isArray(nodes)||!nodes.length)fail('empty_candidate');
  const names=new Set();for(const n of nodes){if(!/^[a-z0-9-]+\/[a-z0-9-]+\.md$/.test(n.path)||names.has(n.path))fail('invalid_memory_path');names.add(n.path);if(typeof n.title!=='string'||typeof n.text!=='string'||!n.title.trim()||!n.text.trim()||!Array.isArray(n.sourceIds)||!n.sourceIds.length||n.sourceIds.some(x=>typeof x!=='string'))fail('invalid_node');}
  const latest=this.latest(),profile=extra.profile??(latest?this.manifest(latest).profile:null);
  const data={format:1,baseSnapshotId,nodes:nodes.map(n=>({...structuredClone(n),topic:normalizeTopic(n.topic)})),...(profile?{profile}:{}),...(extra.initialization?{initialization:extra.initialization}:{})},text=JSON.stringify(data),id=hash(text);const file=join(this.root,'candidates',id+'.json');if(!existsSync(file))persistNew(file,text);return {candidateId:id,baseSnapshotId};
 }
 // Editing one leaf retains every other leaf. The base check prevents a stale tab
 // from overwriting a newer publication; review still checks all sources.
 draftEntry(node,baseSnapshotId){return this.run(async()=>{
  const current=this.latest();if((current?.snapshot_id??null)!==baseSnapshotId)fail('base_changed');
  const nodes=current?this.manifest(current).nodes:[];
  const previous=nodes.find(n=>n.path===node.path);
  if(current&&this.manifest(current).profile&&node.path==='identity/companion.md')fail('identity_edit_via_init');
  if(previous)await this.sources(previous.sourceIds,(await this.pin()).readHandle);
  if(previous?.provenance&&JSON.stringify(previous.sourceIds)===JSON.stringify(node.sourceIds))node={...node,provenance:{...previous.provenance,transformation:previous.text===node.text?previous.provenance.transformation:'人工编辑，尚未核实事实'}};
  const draft=this.saveDraft([...nodes.filter(n=>n.path!==node.path).map(({sha256,...n})=>n),node],baseSnapshotId);
  return {...draft,path:node.path};
 });}
 loadDraft(candidateId,path){return this.run(async()=>{
  const c=this.candidate(candidateId),n=c.nodes.find(n=>n.path===path);if(!n)fail('missing_draft');
  await this.sources(n.sourceIds,(await this.pin()).readHandle);
  return {candidateId,baseSnapshotId:c.baseSnapshotId,node:n};
 });}
 draftInitialization(nodes,baseSnapshotId,profile,initialization){return this.run(async()=>{
  const current=this.latest();if((current?.snapshot_id??null)!==baseSnapshotId)fail('base_changed');
  const existing=current?this.manifest(current).nodes:[],paths=new Set(nodes.map(n=>n.path));
  const pinned=await this.pin();for(const old of existing.filter(n=>paths.has(n.path)))await this.sources(old.sourceIds,pinned.readHandle);
  return this.saveDraft([...existing.filter(n=>!paths.has(n.path)).map(({sha256,...n})=>n),...nodes],baseSnapshotId,{profile,initialization});
 });}
 initializationReceipt(planId,previewHash){return this.run(()=>{
  const p=this.db.prepare("SELECT * FROM publications WHERE json_extract(manifest_json,'$.initialization.planId')=? AND json_extract(manifest_json,'$.initialization.previewHash')=? ORDER BY generation ASC LIMIT 1").get(planId,previewHash);
  if(!p)return null;this.manifest(p);return {snapshotId:p.snapshot_id,generation:p.generation,commit:p.commit_sha};
 });}
 publishedProfile(){return this.run(async()=>{
  const p=this.latest();if(!p)return {status:'empty'};const profile=this.manifest(p).profile;if(!profile)return {status:'empty'};
  let sources;try{sources=await this.sources([profile.sourceEventId],(await this.pin()).readHandle);}catch(e){if(e.message==='source_unavailable')return {status:'unavailable'};throw e;}
  if(sources[0].effective?.corrected)return {status:'needs_revision'};
  return {status:'ready',profile,snapshotId:p.snapshot_id,generation:p.generation};
 });}
 // One coordinated publication/control view for the offline host. Identity and
 // memories cannot accidentally come from different publication generations.
 requestMaterial(query='',{related=false,brief=false}={}){return this.run(async()=>{
  browseOptions({query});const p=this.latest();if(!p)return {status:'identity_required'};
  const manifest=this.manifest(p),profile=manifest.profile;if(!profile)return {status:'identity_required'};
  const controlHead=await this.head(),pinned=await this.pin();let identitySources;
  try{identitySources=await this.sources([profile.sourceEventId],pinned.readHandle);}catch(e){if(e.message==='source_unavailable')return {status:'identity_unavailable'};throw e;}
  if(identitySources.some(s=>s.effective?.corrected))return {status:'identity_unavailable'};
  const cacheKey=JSON.stringify([p.snapshot_id,controlHead]);
  if(this.recallCache?.key!==cacheKey)this.recallCache={key:cacheKey,items:new Map()};
  const queryKey=JSON.stringify([query,related,brief]),cached=this.recallCache.items.get(queryKey);
  if(cached){if(await this.head()!==controlHead)fail('request_stale');return structuredClone(cached);}
  const viewId=randomUUID();this.views.set(viewId,{p,manifest,handle:pinned.readHandle});
  try{
   const readable=[];let roleCardsSkipped=0;
   for(const n of manifest.nodes){if(n.path==='identity/companion.md')continue;const r=await this.readEntry(viewId,n.path);if(r.status!=='ready')continue;
    if(r.provenance?.kind==='role_card'){roleCardsSkipped++;continue;}readable.push({path:n.path,...r});}
   const matches=query.trim()?(related?relatedEntries(readable,query,{includeOriginals:true}):browseEntries(readable,{query,includeOriginals:false,limit:50})):{items:[],total:0},found=matches.items;
   const memories=[];let used=0,omitted=matches.total-found.length;
   for(const match of found){const n=readable.find(x=>x.path===match.path);if(memories.length>=4||(!brief&&(n.body.length>4000||used+n.body.length>8000))){omitted++;continue;}
    // A literal excerpt is never labelled a model summary. Long memories stay
    // discoverable; body and originals can be paged through the current view.
    const pos=brief?Math.max(0,n.body.toLowerCase().indexOf(query.toLowerCase())-60):0;
    const excerpt=brief?n.body.slice(pos,pos+300):n.body;
    used+=excerpt.length;memories.push({path:n.path,title:n.title,topic:n.topic,text:excerpt,sourceIds:n.originals.map(o=>o.eventId),...(brief?{ref:'M'+(memories.length+1),excerpt:true,offset:pos,truncated:pos>0||excerpt.length<n.body.length}:{}),origin:n.provenance??{type:'manually-published'},status:'owner-reviewed-not-fact-proof',...(match.recall?{recall:match.recall}:{})});}
   if(await this.head()!==controlHead)fail('request_stale');
   const result={status:'ready',snapshotId:p.snapshot_id,generation:p.generation,controlHead,profile,memories,retrieval:{query,method:related?'related-lexical-v1; separate sources; no semantic proof':'literal title/topic/body; no model',mode:brief?'bounded-excerpts':'legacy-bodies',injectedCharacters:used,omittedForBudget:omitted,roleCardsSkipped,emptyQuerySelectsNone:!query.trim()}};
   this.recallCache.items.set(queryKey,structuredClone(result));if(this.recallCache.items.size>8)this.recallCache.items.delete(this.recallCache.items.keys().next().value);
   return result;
  }finally{this.views.delete(viewId);}
 });}
 validateRequest(snapshotId,controlHead){return this.run(async()=>{
  if(this.latest()?.snapshot_id!==snapshotId||await this.head()!==controlHead)fail('request_stale');
  return true;
 });}
 readMaterial({snapshotId,controlHead,path,source=-1,offset=0}){return this.run(async()=>{
  const p=this.latest();if(p?.snapshot_id!==snapshotId||await this.head()!==controlHead)fail('request_stale');
  if(typeof path!=='string'||!Number.isInteger(source)||source< -1||!Number.isInteger(offset)||offset<0)fail('invalid_input');
  const manifest=this.manifest(p),pinned=await this.pin(),viewId=randomUUID();
  this.views.set(viewId,{p,manifest,handle:pinned.readHandle});
  try{
   const n=await this.readEntry(viewId,path);
   if(n.status!=='ready'||n.identityProfile||n.provenance?.kind==='role_card')fail('source_unavailable');
   const body=source===-1?n.body:n.originals[source]?.text;if(typeof body!=='string'||offset>body.length)fail('invalid_input');
   const text=body.slice(offset,offset+1000),nextOffset=offset+text.length<body.length?offset+text.length:null;
   if(await this.head()!==controlHead)fail('request_stale');
   return {text,source,offset,nextOffset,sourceCount:n.originals.length,kind:source===-1?'reviewed-memory':'original-quote'};
  }finally{this.views.delete(viewId);}
 });}
 candidate(id){if(!/^[a-f0-9]{64}$/.test(id))fail('invalid_candidate_id');const text=readFileSync(join(this.root,'candidates',id+'.json'),'utf8');if(hash(text)!==id)fail('candidate_changed');return JSON.parse(text);}
 treeObject(files){const dirs=new Map(),entries=[];for(const [name,text] of files){const slash=name.indexOf('/');if(slash>=0){const dir=name.slice(0,slash);if(!dirs.has(dir))dirs.set(dir,[]);dirs.get(dir).push([name.slice(slash+1),text]);}else entries.push('100644 blob '+this.git(['hash-object','-w','--stdin'],text)+'\t'+name);}
  for(const [dir,children] of dirs)entries.push('040000 tree '+this.treeObject(children)+'\t'+dir);return this.git(['mktree'],entries.sort().join('\n')+'\n');}
 review(candidateId){return this.run(async()=>{
  const c=this.candidate(candidateId);if((this.latest()?.snapshot_id??null)!==c.baseSnapshotId)fail('base_changed');const pinned=await this.pin();
  for(const n of c.nodes){const sources=await this.sources(n.sourceIds,pinned.readHandle);if(sources.some(s=>s.effective?.corrected))fail('source_corrected_needs_revision');}
  if(c.profile){const s=await this.sources([c.profile.sourceEventId],pinned.readHandle);if(s.some(x=>x.effective?.corrected))fail('source_corrected_needs_revision');}
  const nodes=c.nodes.map(n=>{const markdown='# '+n.title+'\n\n'+n.text+'\n\n主题：'+normalizeTopic(n.topic)+'\n\n原件引用：'+n.sourceIds.join('、');return {...n,markdown,sha256:hash(markdown)};});
  const manifest={format:1,builder:'memory-tree-v0',namespace:'owner-test',candidateId,nodes:nodes.map(({markdown,...n})=>n),...(c.profile?{profile:c.profile}:{}),...(c.initialization?{initialization:c.initialization}:{})},manifestText=JSON.stringify(manifest);
  const tree=this.treeObject([...nodes.map(n=>['MEMORY/'+n.path,n.markdown]),['manifest.json',manifestText]]);const current=this.latest();const commit=this.git(['commit-tree',tree,...(current?['-p',current.commit_sha]:[]),'-m','Synthetic reviewed candidate '+candidateId]);this.git(['update-ref','refs/heads/candidates',commit]);
  this.fault?.('afterCandidateCommit');
  const review={candidateId,baseSnapshotId:c.baseSnapshotId,commit,manifestText,manifestSha:hash(manifestText),controlHead:await this.head(),reviewMode:'explicit synthetic structural review; no factual NLP judgment'};
  const id=randomUUID();persistNew(join(this.root,'reviews',id+'.json'),JSON.stringify(review));return {reviewId:id,candidateId,commit,published:false};
 });}
 publish(reviewId,expectedGeneration){return this.run(async()=>{
  if(!/^[a-f0-9-]{36}$/.test(reviewId))fail('invalid_review_id');const review=JSON.parse(readFileSync(join(this.root,'reviews',reviewId+'.json'),'utf8')),c=this.candidate(review.candidateId),current=this.latest();
  if((current?.generation??0)!==expectedGeneration||(current?.snapshot_id??null)!==c.baseSnapshotId)fail('publication_conflict');
  if(await this.head()!==review.controlHead)fail('review_stale');const pinned=await this.pin();for(const n of c.nodes){const s=await this.sources(n.sourceIds,pinned.readHandle);if(s.some(s=>s.effective?.corrected))fail('source_corrected_needs_revision');}
  if(c.profile){const s=await this.sources([c.profile.sourceEventId],pinned.readHandle);if(s.some(x=>x.effective?.corrected))fail('source_corrected_needs_revision');}
  const manifestText=this.git(['show',review.commit+':manifest.json']);if(manifestText!==review.manifestText||hash(manifestText)!==review.manifestSha||JSON.parse(manifestText).candidateId!==review.candidateId)fail('review_artifact_changed');
  const id=hash(JSON.stringify(['owner-test',review.commit,'memory-tree-v0',review.manifestSha]));const row={snapshot_id:id,commit_sha:review.commit,manifest_json:manifestText,manifest_sha:review.manifestSha};this.manifest(row);
  // Single coordinator owns every archive/control operation. No await follows this last control check
  // before the publication transaction, so a later queued control is ordered after publication.
  if(await this.head()!==review.controlHead)fail('review_stale');this.git(['update-ref','refs/memfs/published/'+id,review.commit]);
  this.fault?.('beforePublication');this.db.exec('BEGIN IMMEDIATE');try{const now=this.latest();if((now?.generation??0)!==expectedGeneration)fail('publication_conflict');this.db.prepare('INSERT INTO publications VALUES(?,?,?,?,?)').run(expectedGeneration+1,id,review.commit,manifestText,review.manifestSha);this.fault?.('beforePublicationCommit');this.db.exec('COMMIT');}catch(e){if(this.db.inTransaction)this.db.exec('ROLLBACK');throw e;}
  return {snapshotId:id,generation:expectedGeneration+1,commit:review.commit};
 });}
 beginView(){return this.run(async()=>{const p=this.latest();if(!p)return {status:'empty'};const manifest=this.manifest(p),pinned=await this.pin(),id=randomUUID();this.views.set(id,{p,manifest,handle:pinned.readHandle});return {status:'ready',viewId:id,snapshotId:p.snapshot_id,generation:p.generation};});}
 entries(viewId){return this.run(async()=>{
  const v=this.views.get(viewId);if(!v)fail('unknown_view');const entries=[];
  for(const n of v.manifest.nodes){const r=await this.readEntry(viewId,n.path);if(r.status==='ready'||r.status==='needs_revision')entries.push({path:n.path,...r});}
  return entries;
 });}
 read(viewId,path){return this.run(()=>this.readEntry(viewId,path));}
 browse(viewId,options={}){return this.run(async()=>{
  browseOptions(options);const v=this.views.get(viewId);if(!v)fail('unknown_view');const entries=[];
  for(const n of v.manifest.nodes){const r=await this.readEntry(viewId,n.path);if(r.status==='ready'||r.status==='needs_revision')entries.push({path:n.path,...r});}
  return {...browseEntries(entries,options),snapshotId:v.p.snapshot_id,generation:v.p.generation};
 });}
 async readEntry(viewId,path){
  const v=this.views.get(viewId);if(!v)fail('unknown_view');const n=v.manifest.nodes.find(x=>x.path===path);if(!n)return {status:'not_found'};
  let sources;try{sources=await this.sources(n.sourceIds,v.handle);}catch(e){if(e.message==='source_unavailable')return {status:'restricted',message:'当前权限不允许使用这条记忆。'};throw e;}
  const original=sources.map(s=>({eventId:s.eventId,text:Buffer.from(s.payload.bytesBase64,'base64').toString('utf8'),corrected:!!s.effective?.corrected}));
  if(sources.some(s=>s.effective?.corrected))return {status:'needs_revision',title:n.title,topic:normalizeTopic(n.topic),message:'这条记忆的来源已更正，请修订后再使用。',originals:original,snapshotId:v.p.snapshot_id,...(n.provenance?{provenance:n.provenance}:{})};
  const text=this.git(['show',v.p.commit_sha+':MEMORY/'+path]);if(hash(text)!==n.sha256)fail('published_content_corrupt');return {status:'ready',title:n.title,topic:normalizeTopic(n.topic),text,body:n.text,originals:original,snapshotId:v.p.snapshot_id,...(n.provenance?{provenance:n.provenance}:{}),...(v.manifest.profile&&path==='identity/companion.md'?{identityProfile:true}:{})};
 }
 correct(originalId,replacementId){return this.run(async()=>{const r=await this.archive.call('acceptControl',CONTROL,{operationId:randomUUID(),kind:'correct',targets:[{type:'record',id:originalId}],purposes:['history'],basisRefs:[],replacementRefs:[replacementId]});if(r.status!=='accepted')fail('correction_'+r.status);return r;});}
 restrict(originalId){return this.run(async()=>{const r=await this.archive.call('acceptControl',CONTROL,{operationId:randomUUID(),kind:'restrict_use',targets:[{type:'record',id:originalId}],purposes:['history'],basisRefs:[],applicability:{type:'unbounded'}});if(r.status!=='accepted')fail('restriction_'+r.status);return r;});}
 release(viewId){return this.run(()=>this.views.delete(viewId));}
 close(){if(this.closed)return Promise.resolve();return this.run(async()=>{this.closed=true;this.views.clear();await this.archive.close();this.db.close();});}
}
