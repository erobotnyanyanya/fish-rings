// Local product slice. Pins the separately documented seal-v18-derived core repair.
// No model, real chat, host integration, or automatic publication policy.
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {mkdirSync,existsSync,readFileSync,writeFileSync,openSync,writeSync,fsyncSync,closeSync,renameSync,statSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {join,resolve,relative,isAbsolute} from 'node:path';
import Database from 'better-sqlite3';
import {factWindow,factStatus} from './fact-window.mjs';
import {normalizeTopic,browseOptions,browseEntries} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';
import {explainEdge} from './visual-links.mjs';
import {indexedCandidates,recallDelta,stopIndexSources} from './recall-index.mjs';
import {selectedUserLine} from './experience.mjs';

function observedDialogue(original){
 if(!original?.text.trimStart().startsWith('{'))return false;
 try{
  const turn=JSON.parse(original.text);
  return turn?.format==='dsh-observed-turn-v1'&&Array.isArray(turn.dialogue);
 }catch{return false;}
}

// Limit each Git request by both item count and estimated response bytes.
function* chunks(items,estimate){
 let batch=[],bytes=0;
 for(const item of items){
  const size=estimate(item);
  if(batch.length&&(batch.length>=1024||bytes+size>8*1024*1024)){yield batch;batch=[];bytes=0;}
  batch.push(item);bytes+=size;
 }
 if(batch.length)yield batch;
}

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
    this.recordTrace('receive',frame,this.pending.get(frame.requestId)?.command);
    const p=this.pending.get(frame.requestId);if(p&&frame.result){clearTimeout(p.timer);this.pending.delete(frame.requestId);p.resolve(frame.result);}
   }
  });
  this.proc.stderr.on('data',b=>writeFileSync(join(root,'archive-stderr.log'),b,{flag:'a'}));
  this.proc.on('error',e=>{for(const x of this.pending.values()){clearTimeout(x.timer);x.reject(e);}this.pending.clear();});
 }
 recordTrace(direction,frame,command=frame.command){
  // Keep only protocol metadata. Reads of one page may return megabytes
  // of already archived messages. No request bodies, quotes or file paths.
  const tag=v=>typeof v==='string'&&/^[a-zA-Z_0-9.-]{1,64}$/.test(v)?v:undefined;
  const line=JSON.stringify({direction,requestId:tag(frame.requestId),command:tag(command),
   status:tag(frame.result?.status),code:tag(frame.result?.code)})+'\n';
  try{
   // A single rolling diagnostic file also stays inside the existing
   // erasure/restore boundary. Never roll the database or Git history.
   const bytes=statSync(this.trace,{throwIfNoEntry:false})?.size??0;
   writeFileSync(this.trace,line,{flag:bytes+Buffer.byteLength(line)>4*1024*1024?'w':'a'});
   this.traceBusy=false;
  }catch(error){
   if(!['EBUSY','EPERM','EACCES','ENOSPC','EROFS'].includes(error.code))throw error;
   if(!this.traceBusy)process.emitWarning('诊断日志暂被占用，跳过占用期间的日志。记忆库仍照常读写。',{code:'FISH_TRACE_BUSY'});
   this.traceBusy=true;
  }
 }
 call(command,trustedContext,input){
  const requestId=randomUUID(),frame={protocol:'E0-AI-01',requestId,command,trustedContext,input};
  this.recordTrace('send',frame);
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(requestId);reject(new Error('archive_timeout'));this.proc.kill();},15000);this.pending.set(requestId,{resolve,reject,timer,command});this.proc.stdin.write(JSON.stringify(frame)+'\n');});
 }
 async close(){if(this.proc.exitCode!==null||this.proc.signalCode!==null)return;try{await this.call('close',{},{});}finally{this.proc.stdin.end();await this.exit;}}
}

export class MemoryTree {
 static async create(root,options){return this.start(root,true,options);}
 static async open(root,options){return this.start(root,false,options);}
 static async start(root,create,{dataHome=RUNS,waitForPreviousWriter=false}={}){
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
   const input=create?{databasePath:join(root,'archive.sqlite'),storeId:'tree-prototype',streamId:'tree-originals',schemaVersion:1,fixtureAuthority:{capabilities:FIXTURE.capabilities,sourceBindings:FIXTURE.sourceBindings,behaviorPolicies:FIXTURE.behaviorPolicies}}:{databasePath:join(root,'archive.sqlite')};
   const command=create?'create':'open';
   let result=await tree.archive.call(command,{},input);
   if(!create&&waitForPreviousWriter){
    const deadline=performance.now()+5000;
    while(result.status==='error'&&result.code==='second_writer_rejected'&&result.knownCommitState==='known_not_committed'&&performance.now()<deadline){
     await new Promise(resolve=>setTimeout(resolve,150));
     result=await tree.archive.call(command,{},input);
    }
   }
   if(result.status!==(create?'created':'opened'))fail('archive_'+result.status);
   tree.db=new Database(join(root,'publication.sqlite'),{fileMustExist:!create});tree.db.pragma('journal_mode=DELETE');tree.db.pragma('synchronous=EXTRA');
   if(create){tree.db.exec('CREATE TABLE publications(generation INTEGER PRIMARY KEY, snapshot_id TEXT UNIQUE NOT NULL, commit_sha TEXT NOT NULL, manifest_json TEXT NOT NULL, manifest_sha TEXT NOT NULL)');tree.git(['init','--bare',tree.repo]);persistNew(marker,JSON.stringify({format:1,syntheticOnly:true,coreSeal:coreSeal.label}));}
   else if(tree.db.pragma('integrity_check',{simple:true})!=='ok')fail('publication_corrupt');
   if(!tree.db.pragma('table_info(publications)').some(c=>c.name==='publication_info'))tree.db.exec('ALTER TABLE publications ADD COLUMN publication_info TEXT');
   tree.db.exec('CREATE TABLE IF NOT EXISTS erased_operations(source TEXT PRIMARY KEY,operation_hash TEXT NOT NULL UNIQUE)');
   const p=tree.latest();if(p)tree.manifest(p); // Existing corrupt publication is never EMPTY.
   return tree;
  }catch(e){await tree.archive.close();tree.db?.close();throw e;}
 }
 constructor(root){this.root=root;this.repo=join(root,'memory.git');this.tail=Promise.resolve();this.views=new Map();this.clock=Date.now;this.fault=null;}
 run(fn){const p=this.tail.then(()=>{if(this.closed)fail('closed');return fn();});this.tail=p.catch(()=>{});return p;}
 git(args,input,{raw=false}={}){
  const r=spawnSync('git',['-c','core.longpaths=true','-c','core.fsync=all','-c','commit.gpgsign=false','-c','core.hooksPath='+join(this.root,'empty-hooks'),'--git-dir=memory.git',...args],{cwd:this.root,input,encoding:raw?undefined:'utf8',maxBuffer:64*1024*1024,windowsHide:true,env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_AUTHOR_NAME:'Memfs synthetic prototype',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Memfs synthetic prototype',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}});
  if(r.error||r.status!==0)throw new Error('git_failed: '+(r.error?.message??r.stderr));return raw?r.stdout:r.stdout.trimEnd();
 }
 gitBlobs(refs){
  if(!refs.length)return [];
  const bytes=this.git(['cat-file','--batch'],refs.join('\n')+'\n',{raw:true}),values=[];
  let pos=0;
  for(const ref of refs){
   const end=bytes.indexOf(10,pos);
   if(end<0)fail('published_content_corrupt');
   const header=bytes.subarray(pos,end).toString('ascii').match(/^([a-f0-9]+) blob (\d+)$/);
   if(!header||(/^[a-f0-9]+$/.test(ref)&&ref!==header[1]))fail('published_content_corrupt');
   const size=Number(header[2]);pos=end+1;
   if(pos+size>=bytes.length||bytes[pos+size]!==10)fail('published_content_corrupt');
   values.push(bytes.subarray(pos,pos+size).toString('utf8').trimEnd());pos+=size+1;
  }
  if(pos!==bytes.length)fail('published_content_corrupt');
  return values;
 }
 verifiedFiles(p,nodes,shared=null){
  const files=new Map(),byPath=new Map();
  // Read the committed directory once for bulk lookups. An object in Git
  // only counts if this particular commit actually names it at the right path.
  if(nodes.length>=96){
   const listing=this.git(['ls-tree','-r','-z',p.commit_sha,'--','MEMORY/']);
   for(const entry of listing.split('\0')){
    const match=/^100644 blob ([a-f0-9]+)\tMEMORY\/(.+)$/.exec(entry);
    if(match)byPath.set(match[2],match[1]);
   }
  }
  for(const batch of chunks(nodes,n=>Buffer.byteLength(n.text??'')+Buffer.byteLength(n.title??'')+2048)){
   const pending=[];
   for(const n of batch){
    const ref=nodes.length>=96?byPath.get(n.path):p.commit_sha+':MEMORY/'+n.path;
    if(!ref)fail('published_content_corrupt');
    const cached=shared?.get(ref);
    if(cached){
     if(cached.digest!==n.sha256)fail('published_content_corrupt');
     files.set(n.path,cached.text);
    }else pending.push({n,ref});
   }
   const texts=this.gitBlobs(pending.map(item=>item.ref));
   for(const [i,{n,ref}] of pending.entries()){
    const text=texts[i],digest=hash(text);
    if(digest!==n.sha256)fail('published_content_corrupt');
    files.set(n.path,text);
    if(shared&&shared.size<8192&&shared.bytes+Buffer.byteLength(text)<=8*1024*1024){
     shared.set(ref,{digest,text});shared.bytes+=Buffer.byteLength(text);
    }
   }
  }
  return files;
 }
 latest(){return this.db.prepare('SELECT * FROM publications ORDER BY generation DESC LIMIT 1').get()??null;}
 parseManifest(p,text){
  if(hash(text)!==p.manifest_sha||text!==p.manifest_json)fail('published_manifest_corrupt');
  const m=JSON.parse(text);if(m.format!==1||m.namespace!=='owner-test')fail('unsupported_publication');return m;
 }
 manifest(p,{allFiles=true}={}){
  const m=this.parseManifest(p,this.git(['show',p.commit_sha+':manifest.json']));
  if(allFiles)Object.defineProperty(m,'verifiedFiles',{value:this.verifiedFiles(p,m.nodes)});
  return m;
 }
 *manifests(rows){
  for(const batch of chunks(rows,p=>Buffer.byteLength(p.manifest_json))){
   const texts=this.gitBlobs(batch.map(p=>p.commit_sha+':manifest.json'));
   for(const [i,p] of batch.entries())yield [p,this.parseManifest(p,texts[i])];
  }
 }
 async head(){const r=await this.archive.call('inspectStatus',INSPECT,{scopeId:'owner-test',purpose:'diagnostic'});if(r.status!=='status')fail('diagnostic_unavailable');return r.store.heads.controlHead;}
 async pin(){const r=await this.archive.call('pinRead',READ,{scopeId:'owner-test',purpose:'history',query:{stream:'archive',order:'logSeq-asc'}});if(r.status!=='pinned')fail('read_unavailable');return r;}
 async sources(ids,handle,projection=null){const result=[];for(const id of ids){const r=projection?projection.get(id):await this.archive.call('readById',READ,{readHandle:handle,eventId:id});if(!r||!projection&&r.status!=='record')fail('source_unavailable');result.push(r);}return result;}
 async archiveAvailability(ids){
  const {readHandle}=await this.pin();
  let readable=0,restricted=0;
  for(const eventId of ids){
   const result=await this.archive.call('readById',READ,{readHandle,eventId});
   if(result.status==='record'&&result.kind==='original')readable++;
   else if(result.status==='restricted'&&result.code==='restricted_by_control')restricted++;
   else if(!((result.status==='rejected'&&result.code==='not_authorized')||result.status==='not_found'))fail('backup_read_unverified');
  }
  return {readable,restricted};
 }
 async sourceProjection(handle){
  const head=await this.head(),records=new Map();let cursor=null;
  do{const r=await this.archive.call('readPage',READ,{readHandle:handle,cursor,pageSize:'128'});if(r.status!=='page')fail('read_unavailable');for(const item of r.items)records.set(item.eventId,item);cursor=r.done?null:r.nextCursor;}while(cursor!==null);
  if(await this.head()!==head)fail('request_stale');return records;
 }
 appendOriginal(text,key=randomUUID(),origin=false){return this.run(async()=>{
  if(this.db.prepare('SELECT 1 FROM erased_operations WHERE operation_hash=?').get(hash(key)))fail('source_erased');
  const manualImport=origin===true,companion=origin==='qq-companion'||origin==='dsh-companion';
  const record={schemaVersion:1,kind:'original',writer:companion?origin:manualImport?'local-import':'synthetic-owner',speaker:companion?origin:manualImport?'source-not-attributed':'synthetic-owner',subjects:null,formation:{mode:'statement',basisRefs:[],unknownDimensions:['subjects']},payload:{encoding:'utf-8',bytesBase64:Buffer.from(text,'utf8').toString('base64')},displayTime:{text:companion?(origin==='qq-companion'?'QQ owner-private companion note':'DSH private companion note'):manualImport?'Manual local import; any original timestamps remain in payload.':'synthetic demonstration; not a real conversation'}};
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
 draftRemoval(nodes,baseSnapshotId,removalId){return this.run(()=>this.saveDraft(nodes,baseSnapshotId,{removalId}));}
 saveDraft(nodes,baseSnapshotId,extra={}){
  if((this.latest()?.snapshot_id??null)!==baseSnapshotId)fail('base_changed');if(!Array.isArray(nodes)||(!nodes.length&&!extra.removalId))fail('empty_candidate');
  const names=new Set();for(const n of nodes){if(!/^[a-z0-9-]+\/[a-z0-9-]+\.md$/.test(n.path)||names.has(n.path))fail('invalid_memory_path');names.add(n.path);if(typeof n.title!=='string'||typeof n.text!=='string'||!n.title.trim()||!n.text.trim()||!Array.isArray(n.sourceIds)||!n.sourceIds.length||n.sourceIds.some(x=>typeof x!=='string'))fail('invalid_node');}
  const latest=this.latest(),profile=extra.profile??(latest?this.manifest(latest).profile:null);
  const data={format:1,baseSnapshotId,nodes:nodes.map(n=>({...structuredClone(n),topic:normalizeTopic(n.topic),...(n.validity?{validity:factWindow(n.validity)}:{})})),...(profile?{profile}:{}),...(extra.initialization?{initialization:extra.initialization}:{}),...(extra.experienceChange?{experienceChange:extra.experienceChange}:{}),...(extra.leafRevision?{leafRevision:extra.leafRevision}:{}),...(extra.editedPaths?{editedPaths:extra.editedPaths}:{})},text=JSON.stringify(data),id=hash(text);const file=join(this.root,'candidates',id+'.json');if(!existsSync(file))persistNew(file,text);return {candidateId:id,baseSnapshotId};
 }
 // Editing one leaf retains every other leaf. The base check prevents a stale tab
 // from overwriting a newer publication; review still checks all sources.
 draftEntry(node,baseSnapshotId){return this.run(async()=>{
  const current=this.latest();if((current?.snapshot_id??null)!==baseSnapshotId)fail('base_changed');
  const nodes=current?this.manifest(current).nodes:[];
  const previous=nodes.find(n=>n.path===node.path);
  if(current&&this.manifest(current).profile&&node.path==='identity/companion.md')fail('identity_edit_via_init');
  if(previous)await this.sources(previous.sourceIds,(await this.pin()).readHandle);
  if(previous?.provenance?.readingRoot&&(previous.text!==node.text||JSON.stringify(previous.sourceIds)!==JSON.stringify(node.sourceIds)))fail('reading_edit_via_experience');
  if(previous?.provenance?.classification==='interpretation'&&JSON.stringify(previous.sourceIds)!==JSON.stringify(node.sourceIds))fail('reading_edit_via_experience');
  if(previous?.experienceBase&&previous.sourceIds.every(id=>node.sourceIds.includes(id)))node={...node,experienceBase:previous.experienceBase,experienceSource:previous.experienceSource};
  if(previous?.validity&&!Object.hasOwn(node,'validity'))node={...node,validity:previous.validity};
  if(previous?.provenance&&JSON.stringify(previous.sourceIds)===JSON.stringify(node.sourceIds))node={...node,provenance:{...previous.provenance,transformation:previous.text===node.text?previous.provenance.transformation:'人工编辑，尚未核实事实'}};
  const draft=this.saveDraft([...nodes.filter(n=>n.path!==node.path).map(({sha256,...n})=>n),node],baseSnapshotId,{editedPaths:[node.path]});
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
 requestMaterial(query='',{related=false,brief=false,injection={},retrieval={}}={}){return this.run(async()=>{
  const candidateLimit=retrieval?.maxCandidates??128;
  if(!retrieval||typeof retrieval!=='object'||Array.isArray(retrieval)||!Number.isSafeInteger(candidateLimit)||candidateLimit<1||candidateLimit>128)fail('invalid_input');
  const maxCharacters=injection?.maxCharacters??(brief?1200:8000),maxMemories=injection?.maxMemories??4;
  if(!injection||typeof injection!=='object'||Array.isArray(injection)||!Number.isSafeInteger(maxCharacters)||maxCharacters<0||maxCharacters>(brief?1200:8000)||!Number.isSafeInteger(maxMemories)||maxMemories<0||maxMemories>4)fail('invalid_input');
  browseOptions({query});const p=this.latest();if(!p)return {status:'identity_required'};
  const manifest=this.manifest(p,{allFiles:false}),profile=manifest.profile;if(!profile)return {status:'identity_required'};
  const controlHead=await this.head(),pinned=await this.pin();let identitySources;
  try{identitySources=await this.sources([profile.sourceEventId],pinned.readHandle);}catch(e){if(e.message==='source_unavailable')return {status:'identity_unavailable'};throw e;}
  if(identitySources.some(s=>s.effective?.corrected))return {status:'identity_unavailable'};
  const cacheKey=JSON.stringify([p.snapshot_id,controlHead]);
  if(this.recallCache?.key!==cacheKey)this.recallCache={key:cacheKey,items:new Map()};
  const queryKey=JSON.stringify([query,related,brief,maxCharacters,maxMemories,candidateLimit]),cached=this.recallCache.items.get(queryKey);
  const now=this.clock();
  if(cached&&now>=cached.at&&(cached.result.validUntil==null||now<cached.result.validUntil)){if(await this.head()!==controlHead)fail('request_stale');if(cached.result.validUntil==null||this.clock()<cached.result.validUntil)return structuredClone(cached.result);fail('request_stale');}
  const viewId=randomUUID();this.views.set(viewId,{p,manifest,handle:pinned.readHandle});
  try{
   const readable=[];let roleCardsSkipped=0,validUntil=null;
   const paths=new Set(indexedCandidates(this.db,p.snapshot_id,manifest,query,{limit:candidateLimit})),selected=manifest.nodes.filter(n=>paths.has(n.path)),files=this.verifiedFiles(p,selected);
   for(const n of selected){if(n.path==='identity/companion.md')continue;const r=await this.readEntry(viewId,n.path,files);if(r.status!=='ready')continue;
    if(r.provenance?.kind==='role_card'){roleCardsSkipped++;continue;}
    const validity=factStatus(n.validity,now);if(validity.next!==null)validUntil=Math.min(validUntil??Infinity,validity.next);
    if(!validity.current)continue;
    if(n.experienceBase&&!n.provenance?.readingRoot){
     r.originals=r.originals.filter(o=>o.eventId===n.experienceSource);
     if(r.originals.length===1&&observedDialogue(r.originals[0]))r.dialogueExcerpt=true;
    }
    readable.push({path:n.path,...r});}
   const matches=query.trim()?(related?relatedEntries(readable,query,{includeOriginals:true}):browseEntries(readable,{query,includeOriginals:false,limit:50})):{items:[],total:0},found=matches.items;
   const memories=[];let used=0,omitted=matches.total-found.length;
   for(const match of found){const n=readable.find(x=>x.path===match.path);
    // A literal excerpt is never labelled a model summary. Long memories stay
    // discoverable; body and originals can be paged through the current view.
    const pos=brief?Math.max(0,n.body.toLowerCase().indexOf(query.toLowerCase())-60):0;
    const excerpt=brief?n.body.slice(pos,pos+300):n.body;
    // Injection limits do not reduce candidate retrieval or bypass authority.
    // Keep exact excerpts whole, then omit those exceeding this turn's budget.
    if(memories.length>=maxMemories||(!brief&&n.body.length>4000)||used+excerpt.length>maxCharacters){omitted++;continue;}
    const quote={};
    if(n.dialogueExcerpt){
     quote.dialogueExcerpt=true;
     if(!selectedUserLine(this,p,selected.find(node=>node.path===n.path),n.originals))quote.unattributedExcerpt=true;
    }
    used+=excerpt.length;memories.push({path:n.path,title:n.title,topic:n.topic,text:excerpt,sourceIds:n.originals.map(o=>o.eventId),...quote,...(brief?{ref:'M'+(memories.length+1),excerpt:true,offset:pos,truncated:pos>0||excerpt.length<n.body.length}:{}),origin:n.provenance??{type:'manually-published'},status:'owner-reviewed-not-fact-proof',...(match.recall?{recall:match.recall}:{})});}
   if(await this.head()!==controlHead)fail('request_stale');
   const result={status:'ready',snapshotId:p.snapshot_id,generation:p.generation,controlHead,validUntil,profile,memories,retrieval:{query,method:related?'indexed-related-lexical-v2; current authority per candidate':'indexed literal title/topic/body; no model',candidateLimit,candidatesChecked:selected.length,matched:matches.total,partial:selected.length>=candidateLimit,mode:brief?'bounded-excerpts':'legacy-bodies',injectionBudget:{unit:'UTF-16 characters, not tokens',maxCharacters,maxMemories},injectedCharacters:used,omittedForBudget:omitted,roleCardsSkipped,emptyQuerySelectsNone:!query.trim()}};
   if(validUntil!==null&&this.clock()>=validUntil)fail('request_stale');
   this.recallCache.items.set(queryKey,{at:now,result:structuredClone(result)});if(this.recallCache.items.size>8)this.recallCache.items.delete(this.recallCache.items.keys().next().value);
   return result;
  }finally{this.views.delete(viewId);}
 });}
 // Read only direct publication references and shared originals. Use the same
 // visibility, time and revision checks as ordinary recall before examining a pair.
 chatNeighbors({snapshotId,controlHead,path,visited=[],validUntil=null}){
  return this.run(async()=>{
   const p=this.latest(),now=this.clock();
   if(!p||p.snapshot_id!==snapshotId||await this.head()!==controlHead||(validUntil!=null&&now>=validUntil))fail('request_stale');
   const manifest=this.manifest(p,{allFiles:false}),start=manifest.nodes.find(n=>n.path===path);
   const eligible=n=>n&&n.path!=='identity/companion.md'&&n.provenance?.kind!=='role_card'&&factStatus(n.validity,now).current;
   if(!eligible(start))fail('source_unavailable');
   const reviews=(n,target)=>n.provenance?.references?.some(r=>r.kind==='reviewed_relation'&&r.relation!=='same_topic'&&r.path===target);
   const sourceIds=new Set(start.sourceIds);
   const neighbors=[];
   for(const n of manifest.nodes){
    if(n.path===path||visited.includes(n.path)||!eligible(n))continue;
    const reviewed=reviews(start,n.path)||reviews(n,path);
    if(reviewed||n.sourceIds.some(id=>sourceIds.has(id)))neighbors.push({node:n,reviewed});
   }
   const candidates=neighbors.sort((a,b)=>Number(b.reviewed)-Number(a.reviewed)||a.node.path.localeCompare(b.node.path)).slice(0,32);
   const id=randomUUID(),pinned=await this.pin(),files=this.verifiedFiles(p,[start,...candidates.map(c=>c.node)]);
   this.views.set(id,{p,manifest,handle:pinned.readHandle});
   const entry=async n=>{
    const r=await this.readEntry(id,n.path,files);
    if(r.status!=='ready')return null;
    if(n.experienceBase&&!n.provenance?.readingRoot)r.originals=r.originals.filter(o=>o.eventId===n.experienceSource);
    return {...r,path:n.path};
   };
   try{
    const left=await entry(start);if(!left)fail('source_unavailable');
    const result=[];
    for(const {node,reviewed} of candidates){
     const right=await entry(node);if(!right)continue;
     const from=left.path,to=right.path;
     let proof=reviewed?explainEdge({kind:'reviewed_relation',from,to},left,right):null;
     if(!proof?.verified&&left.originals.some(a=>right.originals.some(b=>b.eventId===a.eventId)))proof=explainEdge({kind:'shared_source',from,to},left,right);
     if(!proof?.verified)continue;
     const deadlines=[start,node].map(n=>factStatus(n.validity,now).next).filter(n=>n!=null);
     result.push({path:to,kind:proof.kind,sides:proof.sides.map(s=>({sourceId:s.sourceId,quote:s.quote})),
      sourceIds:[...new Set([...left.originals,...right.originals].map(o=>o.eventId))],validUntil:deadlines.length?Math.min(...deadlines):null});
    }
    if(await this.head()!==controlHead)fail('request_stale');return result;
   }finally{this.views.delete(id);}
  });
 }
 validateRequest(snapshotId,controlHead,validUntil=null){return this.run(async()=>{
  if(this.latest()?.snapshot_id!==snapshotId||await this.head()!==controlHead||(validUntil!=null&&this.clock()>=validUntil))fail('request_stale');
  return true;
 });}
 readMaterial({snapshotId,controlHead,path,source=-1,offset=0,identifySource=false}){return this.run(async()=>{
  const p=this.latest();if(p?.snapshot_id!==snapshotId||await this.head()!==controlHead)fail('request_stale');
  if(typeof path!=='string'||!Number.isInteger(source)||source< -1||!Number.isInteger(offset)||offset<0)fail('invalid_input');
  const manifest=this.manifest(p),pinned=await this.pin(),viewId=randomUUID();
  this.views.set(viewId,{p,manifest,handle:pinned.readHandle});
  try{
   const n=await this.readEntry(viewId,path);
   if(n.status!=='ready'||n.identityProfile||n.provenance?.kind==='role_card'||!factStatus(n.validity,this.clock()).current)fail('source_unavailable');
   const entry=manifest.nodes.find(m=>m.path===path);
   if(entry?.experienceBase&&!entry.provenance?.readingRoot)n.originals=n.originals.filter(o=>o.eventId===entry.experienceSource);
   const body=source===-1?n.body:n.originals[source]?.text;if(typeof body!=='string'||offset>body.length)fail('invalid_input');
   const text=body.slice(offset,offset+1000),nextOffset=offset+text.length<body.length?offset+text.length:null;
   if(await this.head()!==controlHead)fail('request_stale');
   if(!factStatus(n.validity,this.clock()).current)fail('request_stale');
   return {text,source,offset,nextOffset,sourceCount:n.originals.length,...(identifySource&&source>=0?{sourceId:n.originals[source].eventId}:{}),kind:source===-1?'reviewed-memory':'original-quote'};
  }finally{this.views.delete(viewId);}
 });}
 candidate(id){if(!/^[a-f0-9]{64}$/.test(id))fail('invalid_candidate_id');const text=readFileSync(join(this.root,'candidates',id+'.json'),'utf8');if(hash(text)!==id)fail('candidate_changed');return JSON.parse(text);}
 blob(text){
  if((this.objectFormat??=this.git(['rev-parse','--show-object-format']))!=='sha1')return this.git(['hash-object','-w','--stdin'],text);
  const bytes=Buffer.from(text),object=Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),oid=createHash('sha1').update(object).digest('hex'),dir=join(this.repo,'objects',oid.slice(0,2)),path=join(dir,oid.slice(2));
  if(!existsSync(path)){mkdirSync(dir,{recursive:true});const temp=path+'.'+randomUUID()+'.tmp';persistNew(temp,deflateSync(object));renameSync(temp,path);}return oid;
 }
 treeObject(files){const dirs=new Map(),entries=[];for(const [name,text] of files){const slash=name.indexOf('/');if(slash>=0){const dir=name.slice(0,slash);if(!dirs.has(dir))dirs.set(dir,[]);dirs.get(dir).push([name.slice(slash+1),text]);}else entries.push('100644 blob '+this.blob(text)+'\t'+name);}
  for(const [dir,children] of dirs)entries.push('040000 tree '+this.treeObject(children)+'\t'+dir);return this.git(['mktree'],entries.sort().join('\n')+'\n');}
 // An untouched leaf from the immutable base may be carried verbatim. Its
 // source controls still apply to every read, even after a later publication.
 async checkCandidateSources(candidate){
  let checked=candidate.nodes;
  if(candidate.baseSnapshotId&&Array.isArray(candidate.editedPaths)){
   const base=this.latest();if(base?.snapshot_id!==candidate.baseSnapshotId)fail('base_changed');
   const prior=new Map(this.manifest(base,{allFiles:false}).nodes.map(({sha256,...node})=>[node.path,JSON.stringify(node)]));
   const edited=new Set(candidate.editedPaths);
   checked=checked.filter(n=>edited.has(n.path)||prior.get(n.path)!==JSON.stringify(n));
  }
  const pinned=await this.pin(),projection=checked.length>50?await this.sourceProjection(pinned.readHandle):null;
  for(const node of checked){
   const sources=await this.sources(node.sourceIds,pinned.readHandle,projection);
   if(sources.some(s=>s.effective?.corrected))fail('source_corrected_needs_revision');
  }
  if(candidate.profile){
   const s=await this.sources([candidate.profile.sourceEventId],pinned.readHandle);
   if(s.some(x=>x.effective?.corrected))fail('source_corrected_needs_revision');
  }
 }
 review(candidateId){return this.run(async()=>{
  const c=this.candidate(candidateId);if((this.latest()?.snapshot_id??null)!==c.baseSnapshotId)fail('base_changed');await this.checkCandidateSources(c);
  const nodes=c.nodes.map(n=>{const markdown='# '+n.title+'\n\n'+n.text+'\n\n主题：'+normalizeTopic(n.topic)+'\n\n原件引用：'+n.sourceIds.join('、');return {...n,markdown,sha256:hash(markdown)};});
  const base=this.latest(),delta=base?recallDelta(base.snapshot_id,this.manifest(base,{allFiles:false}).nodes,nodes):null;
  const manifest={...(delta?{recallDelta:delta}:{}),format:1,builder:'memory-tree-v0',namespace:'owner-test',candidateId,nodes:nodes.map(({markdown,...n})=>n),...(c.profile?{profile:c.profile}:{}),...(c.initialization?{initialization:c.initialization}:{}),...(c.experienceChange?{experienceChange:c.experienceChange}:{}),...(c.leafRevision?{leafRevision:c.leafRevision}:{})},manifestText=JSON.stringify(manifest);
  const tree=this.treeObject([...nodes.map(n=>['MEMORY/'+n.path,n.markdown]),['manifest.json',manifestText]]);const current=this.latest();const commit=this.git(['commit-tree',tree,...(current?['-p',current.commit_sha]:[]),'-m','Synthetic reviewed candidate '+candidateId]);this.git(['update-ref','refs/heads/candidates',commit]);
  this.fault?.('afterCandidateCommit');
  const review={candidateId,baseSnapshotId:c.baseSnapshotId,commit,manifestText,manifestSha:hash(manifestText),controlHead:await this.head(),reviewMode:'explicit synthetic structural review; no factual NLP judgment'};
  const id=randomUUID();persistNew(join(this.root,'reviews',id+'.json'),JSON.stringify(review));return {reviewId:id,candidateId,commit,published:false};
 });}
 publish(reviewId,expectedGeneration,origin={action:'review',taskId:null}){return this.run(async()=>{
  if(!['review','entry','identity','organization','knowledge','removal','dialogue','exchange','validity','experience'].includes(origin.action)||(origin.taskId!=null&&(typeof origin.taskId!=='string'||origin.taskId.length>160)))fail('invalid_publication_origin');

  if(!/^[a-f0-9-]{36}$/.test(reviewId))fail('invalid_review_id');const review=JSON.parse(readFileSync(join(this.root,'reviews',reviewId+'.json'),'utf8')),c=this.candidate(review.candidateId),current=this.latest();
  if((current?.generation??0)!==expectedGeneration||(current?.snapshot_id??null)!==c.baseSnapshotId)fail('publication_conflict');
  if(await this.head()!==review.controlHead)fail('review_stale');await this.checkCandidateSources(c);
  const manifestText=this.git(['show',review.commit+':manifest.json']);if(manifestText!==review.manifestText||hash(manifestText)!==review.manifestSha||JSON.parse(manifestText).candidateId!==review.candidateId)fail('review_artifact_changed');
  const id=hash(JSON.stringify(['owner-test',review.commit,'memory-tree-v0',review.manifestSha]));const row={snapshot_id:id,commit_sha:review.commit,manifest_json:manifestText,manifest_sha:review.manifestSha};this.manifest(row);
  // Single coordinator owns every archive/control operation. No await follows this last control check
  // before the publication transaction, so a later queued control is ordered after publication.
  if(await this.head()!==review.controlHead)fail('review_stale');this.git(['update-ref','refs/memfs/published/'+id,review.commit]);
  this.fault?.('beforePublication');this.db.exec('BEGIN IMMEDIATE');try{const now=this.latest();if((now?.generation??0)!==expectedGeneration)fail('publication_conflict');const info={at:new Date(this.clock()).toISOString(),actor:ARCHIVE.principalRef,action:origin.action,taskId:origin.taskId??null,reviewId,previous:current?.snapshot_id??null};this.db.prepare('INSERT INTO publications(generation,snapshot_id,commit_sha,manifest_json,manifest_sha,publication_info) VALUES(?,?,?,?,?,?)').run(expectedGeneration+1,id,review.commit,manifestText,review.manifestSha,JSON.stringify(info));this.fault?.('beforePublicationCommit');this.db.exec('COMMIT');}catch(e){if(this.db.inTransaction)this.db.exec('ROLLBACK');throw e;}
  return {snapshotId:id,generation:expectedGeneration+1,commit:review.commit};
 });}
 beginView(){return this.run(async()=>{const p=this.latest();if(!p)return {status:'empty'};const manifest=this.manifest(p),pinned=await this.pin(),id=randomUUID();this.views.set(id,{p,manifest,handle:pinned.readHandle});return {status:'ready',viewId:id,snapshotId:p.snapshot_id,generation:p.generation};});}
 openEntries(snapshotId=null){return this.run(async()=>{
  const p=snapshotId===null?this.latest():this.db.prepare('SELECT * FROM publications WHERE snapshot_id=?').get(snapshotId);if(!p)return {view:{status:'empty'},entries:[]};
  const manifest=this.manifest(p),pinned=await this.pin(),id=randomUUID();this.views.set(id,{p,manifest,handle:pinned.readHandle});
  // Reuse only within this single coordinated read. Later requests still
  // verify their blobs and current source controls again.
  try{return {view:{status:'ready',viewId:id,snapshotId:p.snapshot_id,generation:p.generation},entries:await this.collectEntries(id,manifest.verifiedFiles)};}
  catch(e){this.views.delete(id);throw e;}
 });}
 entries(viewId){return this.run(async()=>{
  const v=this.views.get(viewId);if(!v)fail('unknown_view');return this.collectEntries(viewId,this.verifiedFiles(v.p,v.manifest.nodes));
 });}
 async collectEntries(viewId,files){
  const v=this.views.get(viewId);if(!v)fail('unknown_view');const entries=[],projection=v.manifest.nodes.length>50?await this.sourceProjection(v.handle):null;
  for(const n of v.manifest.nodes){const r=await this.readEntry(viewId,n.path,files,projection);if(r.status==='ready'||r.status==='needs_revision')entries.push({path:n.path,...r});}
  return entries;
 }
 read(viewId,path){return this.run(()=>this.readEntry(viewId,path));}
 browse(viewId,options={}){return this.run(async()=>{
  browseOptions(options);const v=this.views.get(viewId);if(!v)fail('unknown_view');const entries=[],files=this.verifiedFiles(v.p,v.manifest.nodes),projection=v.manifest.nodes.length>50?await this.sourceProjection(v.handle):null;
  for(const n of v.manifest.nodes){const r=await this.readEntry(viewId,n.path,files,projection);if(r.status==='ready'||r.status==='needs_revision')entries.push({path:n.path,...r});}
  return {...browseEntries(entries,options),snapshotId:v.p.snapshot_id,generation:v.p.generation};
 });}
 async readEntry(viewId,path,verifiedFiles=null,projection=null){
  const v=this.views.get(viewId);if(!v)fail('unknown_view');v.byPath??=new Map(v.manifest.nodes.map(n=>[n.path,n]));const n=v.byPath.get(path);if(!n)return {status:'not_found'};
  let sources;try{sources=projection?n.sourceIds.map(id=>{const s=projection.get(id);if(!s)fail('source_unavailable');return s;}):await this.sources(n.sourceIds,v.handle);}catch(e){if(e.message==='source_unavailable')return {status:'restricted',message:'当前权限不允许使用这条记忆。'};throw e;}
  const original=sources.map(s=>({eventId:s.eventId,text:Buffer.from(s.payload.bytesBase64,'base64').toString('utf8'),corrected:!!s.effective?.corrected}));
  if(sources.some(s=>s.effective?.corrected))return {status:'needs_revision',title:n.title,topic:normalizeTopic(n.topic),message:'这条记忆的来源已更正，请修订后再使用。',originals:original,snapshotId:v.p.snapshot_id,...(n.provenance?{provenance:n.provenance}:{})};
  const text=verifiedFiles?.get(path)??this.git(['show',v.p.commit_sha+':MEMORY/'+path]);if(hash(text)!==n.sha256)fail('published_content_corrupt');return {status:'ready',title:n.title,topic:normalizeTopic(n.topic),text,body:n.text,originals:original,...(n.validity?{validity:n.validity}:{}),snapshotId:v.p.snapshot_id,...(n.provenance?{provenance:n.provenance}:{}),...(v.manifest.profile&&path==='identity/companion.md'?{identityProfile:true}:{})};
 }
 correct(originalId,replacementId){return this.run(async()=>{const r=await this.archive.call('acceptControl',CONTROL,{operationId:randomUUID(),kind:'correct',targets:[{type:'record',id:originalId}],purposes:['history'],basisRefs:[],replacementRefs:[replacementId]});if(r.status!=='accepted')fail('correction_'+r.status);return r;});}
 stopSource(originalId,operationId){return this.archive.call('acceptControl',CONTROL,{operationId,kind:'restrict_use',targets:[{type:'record',id:originalId}],purposes:['history'],basisRefs:[],applicability:{type:'unbounded'}});}
 restrict(originalId,operationId=randomUUID()){return this.run(async()=>{const r=await this.stopSource(originalId,operationId);if(!['accepted','duplicate'].includes(r.status))fail('restriction_'+r.status);stopIndexSources(this.db,[originalId]);this.recallCache=null;return r;});}
 async inheritStops(stops){
  if(!stops.length)return;
  return this.run(async()=>{
   const status=await this.archive.call('inspectStatus',INSPECT,{scopeId:'owner-test',purpose:'diagnostic'});
   if(status.status!=='status'||status.scope?.underGap!==false||status.scope.blocked!==null)fail('library_stop_sync');
   const confirmed=[];
   for(const {source,operation} of stops){
    if(this.db.prepare('SELECT 1 FROM erased_operations WHERE source=?').get(source))continue;
    const result=await this.stopSource(source,operation);
    // Sources created after this snapshot can be absent. Keep their IDs in
    // the register for the next switch. Reuse each original operation ID.
    if(result.status==='needs_resolution'&&result.code==='target_not_located')continue;
    if(!['accepted','duplicate'].includes(result.status))fail('library_stop_sync');
    const {readHandle}=await this.pin();
    const read=await this.archive.call('readById',READ,{readHandle,eventId:source});
    if(read.status!=='restricted'||read.code!=='restricted_by_control')fail('library_stop_sync');
    confirmed.push(source);
   }
   stopIndexSources(this.db,confirmed);this.recallCache=null;
  });
 }
 release(viewId){return this.run(()=>this.views.delete(viewId));}
 close(){if(this.closed)return Promise.resolve();return this.run(async()=>{this.closed=true;this.views.clear();await this.archive.close();this.db.close();});}
}
