import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {copyFile,mkdir,readFile,rename,rm,stat,writeFile} from 'node:fs/promises';
import {dirname,join,relative,resolve,sep} from 'node:path';

const CATALOG='draft-catalog.json';
const safeId=/^[a-f0-9]{24}$/u;
const revisionId=/^[a-f0-9]{40,64}$/u;
const safePath=/^草稿\/(?:主人私聊|群聊导出|归属待核实)\/[\p{L}\p{M}\p{N}][^/\\\u0000-\u001f]{0,95}\.md$/u;
const fail=code=>{throw Error(code);};
const kindFor=subject=>subject==='接入原 Markdown 草稿'?'导入':subject==='接入 DeepSeek 整理稿'?'模型整理':
 subject==='采用已确认的串联'?'采用已确认串联':subject==='保留待确认区手动稿'?'迁入手动编辑':subject==='采用 DeepSeek 整理建议'?'采用整理建议':'手动保存';

function git(dir,args){
 const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
  GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'};
 for(const key of ['GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR'])delete env[key];
 const result=spawnSync('git',['-C',dir,'-c','core.autocrlf=false','-c','core.quotepath=false',
  '-c','core.hooksPath='+join(dir,'.git','no-hooks'),'-c','user.name=Fish Rings',
  '-c','user.email=fish-rings@localhost','-c','commit.gpgsign=false',...args],
 {encoding:'utf8',maxBuffer:4*1024*1024,windowsHide:true,env});
 if(result.error||result.status!==0)fail('document_git_unavailable');
 return result.stdout;
}
const log=(dir,path,max,skip=0,base='HEAD')=>git(dir,['log','--format=%H%x09%aI%x09%s','--max-count='+max,'--skip='+skip,base,'--',path])
 .trimEnd().split(/\r?\n/u).filter(Boolean).map(line=>{
  const [revision,at,message]=line.split('\t');return {revision,at,message,kind:kindFor(message)};
 });
const textAt=(dir,revision,path)=>git(dir,['show',revision+':'+path]);
const commit=(dir,message,paths)=>git(dir,['commit','-q','-m',message,'--',...paths]);

export function createDocumentWorkspace(tree,topicDocuments,refinement,dataHome){
 const dir=join(dataHome,'Markdown-记忆草稿');
 let initialization,tail=Promise.resolve();
 const at=relativePath=>join(dir,...relativePath.split('/'));
 async function exists(path){
  return stat(path).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;});
 }
 async function initialize(){
  if(await exists(dir)){
   const current=JSON.parse(textAt(dir,'HEAD',CATALOG));
   if(current.format!==1)fail('document_git_unavailable');
   return current;
  }
  const base=await topicDocuments.originalCatalog();
  if(!base)return null;
  const staging=join(dataHome,'fish-document-seed-'+randomUUID());
  await mkdir(staging);
  try{
   git(staging,['init','-q','-b','drafts']);
   const catalog={...base,format:1};
   const expected=new Map((await readFile(join(dataHome,'pending-topic-drafts',base.id,'SHA256SUMS.txt'),'utf8'))
    .trimEnd().split(/\r?\n/u).map(line=>[line.slice(66),line.slice(0,64)]));
   const inputs=[];
   const {createHash}=await import('node:crypto');
   for(const card of base.documents){
    if(!safeId.test(card.id)||!safePath.test(card.path))fail('topic_documents_invalid');
    const file=join(staging,...card.path.split('/'));
    await mkdir(dirname(file),{recursive:true});
    const archived=join(dataHome,'pending-topic-drafts',base.id,...card.path.split('/'));
    const bytes=await readFile(archived);
    if(createHash('sha256').update(bytes).digest('hex')!==expected.get(card.path))fail('topic_documents_invalid');
    await copyFile(archived,file);
    inputs.push({card,file});
   }
   await writeFile(join(staging,CATALOG),JSON.stringify(catalog)+'\n','utf8');
   git(staging,['add','--','.']);
   git(staging,['commit','-q','-m','接入原 Markdown 草稿']);
   const model=await refinement.sizes();
   const stagedChanges=[],manualChanges=[];
   for(const {card,file} of inputs){
    const ref={bundleId:base.id,id:card.id};
    if(model?.has(card.id)){
     const revised=await refinement.legacyRead(ref);
     if(revised.text!==await readFile(file,'utf8')){
      await writeFile(file,revised.text,'utf8');stagedChanges.push(card.path);
     }
     if(revised.baseChanged)manualChanges.push({card,file,text:(await topicDocuments.read(ref)).text});
    }else{
     const old=await topicDocuments.read(ref);
     if(old.revision>1)manualChanges.push({card,file,text:old.text});
    }
   }
   if(stagedChanges.length)commit(staging,'接入 DeepSeek 整理稿',stagedChanges);
   for(const row of manualChanges)await writeFile(row.file,row.text,'utf8');
   if(manualChanges.length)commit(staging,'保留待确认区手动稿',manualChanges.map(row=>row.card.path));
   if((await topicDocuments.active())?.id!==base.id)fail('request_stale');
   await rename(staging,dir);
   return catalog;
  }finally{
   const name=relative(resolve(dataHome),resolve(staging));
   if(name.startsWith('fish-document-seed-')&&!name.includes(sep))await rm(staging,{recursive:true,force:true});
  }
 }
 function catalog(){
  return initialization??=(initialize().finally(()=>{initialization=null;}));
 }
 async function status(){
  const index=await catalog();
  if(!index)return {status:'empty'};
  const counts={owner:0,qq:0,emotion:0};
  for(const doc of index.documents)counts[doc.scope]+=doc.count;
  return {status:'preview',id:index.id,documents:index.documents,originals:index.originals,counts};
 }
 async function snapshot(revision){
  const index=await catalog();if(!index)fail('source_unavailable');
  if(revision!==undefined&&!revisionId.test(revision))fail('invalid_input');
  const head=revision??git(dir,['rev-parse','HEAD']).trim();
  if(revision)git(dir,['merge-base','--is-ancestor',head,'HEAD']);
  const files=index.documents.map(card=>{
   const [latest]=log(dir,card.path,1,0,head);
   return {card,sources:index.items.filter(row=>row.documentId===card.id),
    text:textAt(dir,head,card.path),revision:latest.revision};
  });
  return {head,id:index.id,count:index.originals,files};
 }
 async function locate({bundleId,id}){
  if(!safeId.test(id??''))fail('invalid_input');
  const index=await catalog(),card=index?.id===bundleId&&index.documents.find(row=>row.id===id);
  if(!card)fail('source_unavailable');
  return {card,sources:index.items.filter(row=>row.documentId===id)};
 }
 function withOriginalTimes(sources){
  const publication=tree.latest();
  if(!publication)return sources;
  const notes=new Map(tree.manifest(publication,{allFiles:false}).nodes.map(note=>[note.path,note]));
  return sources.map(row=>{
   const note=notes.get(row.path);
   const at=note?.sourceIds.length===1&&note.sourceIds[0]===row.sourceId?note.provenance?.originalTimestamp:null;
   return typeof at==='string'||typeof at==='number'?{...row,at}:row;
  });
 }
 async function checkSources(sources,includeTimes=false){
  return tree.run(async()=>{
   const current=await tree.sourceProjection((await tree.pin()).readHandle);
   if(sources.some(row=>{const source=current.get(row.sourceId);return !source||source.effective?.corrected;}))
    fail('source_unavailable');
   return includeTimes?withOriginalTimes(sources):sources;
  });
 }
 async function graphSources(rows){
  if(!rows.length)return [];
  return tree.run(async()=>{
   const current=await tree.sourceProjection((await tree.pin()).readHandle);
   return withOriginalTimes(rows.filter(row=>{
    const source=current.get(row.sourceId);
    return source&&!source.effective?.corrected;
   }));
  });
 }
 async function sizes(){
  const index=await catalog();
  if(!index)return null;
  return new Map(await Promise.all(index.documents.map(async row=>[row.id,(await stat(at(row.path))).size])));
 }
 async function read(ref){
  const {card,sources}=await locate(ref);
  const timed=await checkSources(sources,true);
  const [head]=log(dir,card.path,1);
  return {card,sources:timed,text:textAt(dir,head.revision,card.path),revision:head.revision,at:head.at};
 }
 async function original({bundleId,id,path,sourceId}){
  const {sources}=await locate({bundleId,id});
  const row=sources.find(s=>s.path===path&&s.sourceId===sourceId);
  if(!row)fail('source_unavailable');
  const raw=await tree.original(sourceId);
  if(raw.corrected)fail('source_unavailable');
  const [timed]=await tree.run(()=>withOriginalTimes([row]));
  return {path,sourceId,title:row.title,text:raw.text,speaker:row.speaker||null,...(timed.at===undefined?{}:{at:timed.at})};
 }
 async function hasEvent({bundleId,id},reviewId){
  const {card}=await locate({bundleId,id});
  return textAt(dir,'HEAD',card.path).split(/\r?\n/u).includes('<!-- fish-rings-event:'+reviewId+' -->');
 }
 async function history({bundleId,id,offset=0}){
  if(!Number.isSafeInteger(offset)||offset<0)fail('invalid_input');
  const {card,sources}=await locate({bundleId,id});await checkSources(sources);
  const rows=log(dir,card.path,21,offset);
  return {items:rows.slice(0,20),next:rows.length>20?offset+20:null};
 }
 async function change({bundleId,id,revision}){
  if(!revisionId.test(revision??''))fail('invalid_input');
  const {card,sources}=await locate({bundleId,id});await checkSources(sources);
  const previous=git(dir,['log','--format=%H','HEAD','--',card.path]).trim().split(/\r?\n/u);
  const index=previous.indexOf(revision);
  if(index<0)fail('source_unavailable');
  return {before:previous[index+1]?textAt(dir,previous[index+1],card.path):null,after:textAt(dir,revision,card.path),revision};
 }
 function save({bundleId,id,revision,text},message='保存 Markdown 草稿'){
  const task=tail.then(async()=>{
   if(!revisionId.test(revision??'')||typeof text!=='string'||!text.trim()||text.length>180000)fail('invalid_input');
   const {card,sources}=await locate({bundleId,id});await checkSources(sources);
   const [head]=log(dir,card.path,1);
   if(head.revision!==revision)fail('topic_documents_changed');
   const body=textAt(dir,head.revision,card.path),target=at(card.path);
   if(await readFile(target,'utf8')!==body)fail('document_workspace_modified');
   if(body===text)return {...head,unchanged:true};
   const temporary=target+'.writing-'+randomUUID();
   await writeFile(temporary,text,{flag:'wx'});
   try{
    await rename(temporary,target);
    try{commit(dir,message,[card.path]);}
    catch(error){
     await writeFile(target,body,'utf8');
     git(dir,['reset','-q','HEAD','--',card.path]);
     throw error;
    }
   }finally{await rm(temporary,{force:true});}
   return log(dir,card.path,1)[0];
  });
  tail=task.catch(()=>{});return task;
 }
 async function revision(){return await catalog()?git(dir,['rev-parse','HEAD']).trim():null;}
 return {catalog,status,snapshot,sizes,graphSources,read,original,hasEvent,history,change,save,revision};
}
