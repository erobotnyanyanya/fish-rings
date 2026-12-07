import {createHash} from 'node:crypto';
import {interpretation} from '../../../dist/plugin/claude-code/product/memory-tree/recall-reading.js';
import {organizationPages} from './organization-model.mjs';

const fail=code=>{throw Error(code);};
const unique=items=>[...new Set(items)];
const pathPattern=/^[a-z0-9-]+\/[a-z0-9-]+\.md$/;
const versionPattern=/^[a-f0-9]{64}$/;
const kinds=new Set(['reschedule','correct','split','merge','reinterpret','supplement']);
const cap=8;

function readVersion(tree,snapshotId){
 const row=tree.db.prepare('SELECT * FROM publications WHERE snapshot_id=?').get(snapshotId);
 if(!row)fail('experience_missing');
 return {row,manifest:tree.manifest(row,{allFiles:false})};
}
function readOriginals(tree,ids,handle){
 return tree.sources(ids,handle).then(rows=>rows.map(r=>({
  eventId:r.eventId,text:Buffer.from(r.payload.bytesBase64,'base64').toString('utf8'),corrected:!!r.effective?.corrected
 })));
}
export function experienceClocks(publishedAt,dates){
 const parts=[];
 if(typeof publishedAt==='string'&&publishedAt)parts.push('修订 '+publishedAt.slice(0,10));
 if(dates?.subjectDay)parts.push((dates.kind==='planned'?'原定 ':'发生 ')+dates.subjectDay);
 if(dates?.learnedDay)parts.push('得知 '+dates.learnedDay);
 return parts.join(' · ');
}
function ownerDates(value){
 if(value===undefined)return null;
 if(!value||typeof value!=='object'||!['happened','planned'].includes(value.kind))fail('experience_shape');
 for(const date of [value.subjectDay,value.learnedDay]){
  if(date===undefined)continue;
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))fail('experience_shape');
  const at=Date.parse(date+'T00:00:00Z');
  if(!Number.isFinite(at)||new Date(at).toISOString().slice(0,10)!==date)fail('experience_shape');
 }
 if(!value.subjectDay&&!value.learnedDay)return null;
 return {basis:'owner-note',kind:value.kind,...(value.subjectDay?{subjectDay:value.subjectDay}:{}),...(value.learnedDay?{learnedDay:value.learnedDay}:{})};
}
function proof(original,out){
 if(typeof out.quote!=='string'||!out.quote.trim()||out.quote.length>1500||!Number.isSafeInteger(out.start)||out.start<0)fail('experience_evidence');
 const unit=organizationPages(original).flatMap(p=>p.units).find(u=>u.ref===out.ref);
 if(!unit||unit.text.slice(out.start,out.start+out.quote.length)!==out.quote)fail('experience_evidence');
 return {sourceId:original.eventId,ref:unit.ref,start:out.start,quote:out.quote,speaker:unit.speaker};
}
function ownEvidence(tree,record,node,originals){
 if(!node.experienceBase)return null;
 // Publications form a linear sequence even when the experiences inside them branch.
 const row=node.experienceBase==='first-publication'?tree.db.prepare('SELECT * FROM publications WHERE generation=1').get():tree.db.prepare('SELECT p.* FROM publications p JOIN publications b ON p.generation=b.generation+1 WHERE b.snapshot_id=? AND p.generation<=?').get(node.experienceBase,record.row.generation);
 if(!row)fail('published_manifest_corrupt');
 const manifest=tree.manifest(row,{allFiles:false}),step=manifest.experienceChange;
 const out=step?.outputs.find(x=>x.path===node.path),source=out&&originals.find(s=>s.eventId===out.sourceId);
 if(!out||(step.base??'first-publication')!==node.experienceBase||!source)fail('published_manifest_corrupt');
 return {row,manifest,step,dates:out.dates??null,proof:proof(source,out)};
}
// A later manual edit may retain the experience's ancestry. Only the exact
// published selection can inherit its speaker, even if two people used the
// same words in the original turn.
export function selectedUserLine(tree,publication,node,originals){
 const cited=ownEvidence(tree,{row:publication},node,originals)?.proof;
 return cited?.speaker==='user'&&cited.quote===node.text;
}
async function readSide(tree,record,path,handle){
 const node=record.manifest.nodes.find(n=>n.path===path);
 if(!node||node.path==='identity/companion.md'||node.provenance?.kind==='role_card')return null;
 let originals;
 try{originals=await readOriginals(tree,node.sourceIds,handle);}catch(e){if(e.message==='source_unavailable')return null;throw e;}
 if(originals.some(s=>s.corrected))return null;
 tree.verifiedFiles(record.row,[node]);
 const previous=ownEvidence(tree,record,node,originals);
 const quotes=previous?[previous.proof]:originals.flatMap(s=>organizationPages(s).flatMap(p=>p.units.map(u=>({sourceId:s.eventId,ref:u.ref,speaker:u.speaker,quote:u.text}))));
 return {node,previous,originals,display:{snapshotId:record.row.snapshot_id,path,title:node.title,body:node.text,reading:interpretation({text:node.text,origin:node.provenance})?'guess':null,quotes,...(previous?.dates?{dates:previous.dates}:{}),hasStep:!!previous}};
}

export async function experienceSources(tree,{cursor=null}){
 const page=await tree.originalPage(cursor);
 return {next:page.next,items:page.items.filter(s=>!s.corrected).flatMap(s=>organizationPages(s).flatMap(p=>p.units))};
}

function carriedDates(kind,parents,dates){
 if(dates||kind==='reschedule')return dates;
 const known=parents.map(p=>p.display?.dates).filter(Boolean);
 if(!known.length||known.length!==parents.length)return null;
 const first=JSON.stringify(known[0]);
 if(!known.every(item=>JSON.stringify(item)===first))return null;
 return {...known[0]};
}
export function previewExperience(tree,request){return previewChange(tree,request,null);}

// Only the ordinary conversation service supplies an attested, previously unpublished parent.
export function previewHeardPlan(tree,request,parent){return previewChange(tree,request,parent);}
function previewChange(tree,{baseSnapshotId,kind,paths,outputs},heard){
 return tree.run(async()=>{
  if(!(versionPattern.test(baseSnapshotId)||(heard&&baseSnapshotId===null))||!kinds.has(kind)||!Array.isArray(paths)||!Array.isArray(outputs)||
   (heard?(paths.length!==0||!['correct','reschedule'].includes(kind)):paths.length<1)||paths.length>cap||outputs.length<1||outputs.length>cap||paths.some(p=>typeof p!=='string'||!pathPattern.test(p))||
   unique(paths).length!==paths.length||(!heard&&(kind==='merge'?paths.length<2:paths.length!==1))||(kind==='split'?outputs.length<2:outputs.length!==1))fail('experience_shape');
  const record=baseSnapshotId?readVersion(tree,baseSnapshotId):{manifest:{nodes:[]}};
  if((tree.latest()?.snapshot_id??null)!==baseSnapshotId)fail('base_changed');
  const handle=(await tree.pin()).readHandle,parents=[];
  for(const path of paths){const side=await readSide(tree,record,path,handle);if(!side)fail('experience_missing');parents.push(side);}
  if(kind!=='reinterpret'&&parents.some(p=>p.node.provenance?.readingRoot))fail('reading_edit_via_experience');
  let origin;
  if(heard){
   const [source]=await readOriginals(tree,[heard.sourceId],handle);
   if(source.corrected)fail('source_corrected_needs_revision');
   origin=proof(source,heard);
   if(origin.speaker!=='user'||record.manifest.nodes.some(n=>n.sourceIds.includes(origin.sourceId)))fail('base_changed');
  }
  const validity=parents[0]?.node.validity;
  if(parents.some(s=>JSON.stringify(s.node.validity??null)!==JSON.stringify(validity??null)))fail('experience_window');
  const verified=[];
  for(const o of outputs){
   if(!o||typeof o.title!=='string'||!o.title.trim()||o.title.length>120||typeof o.sourceId!=='string'||o.sourceId.length>160)fail('experience_shape');
   const [original]=await readOriginals(tree,[o.sourceId],handle);
   if(original.corrected)fail('source_corrected_needs_revision');
   const selected=proof(original,o),dates=carriedDates(kind,parents,ownerDates(o.dates));
   if(dates)selected.dates=dates;
   if(kind==='reinterpret'){
    if(typeof o.reading!=='string'||!o.reading.trim()||o.reading.length>1500)fail('experience_reading');
    verified.push({title:o.title.trim(),...selected,reading:o.reading.trim()});
   }else if(kind==='supplement'){
    const body=parents[0].node.text??'';
    if(!body||body.includes(selected.quote))fail('experience_unchanged');
    verified.push({title:o.title.trim(),...selected,body:body+'\n'+selected.quote});
   }else verified.push({title:o.title.trim(),...selected});
  }
  if(unique(verified.map(o=>JSON.stringify([o.sourceId,o.ref,o.start,o.quote]))).length!==verified.length)fail('experience_evidence');
  const seed=createHash('sha256').update(JSON.stringify([baseSnapshotId,kind,paths,verified])).digest('hex').slice(0,24);
  // Keep the factual leaf when a separate stream of interpretations is first opened.
  const firstReading=kind==='reinterpret'&&!parents[0].node.provenance?.readingRoot;
  const readingRoot=kind==='reinterpret'?(parents[0].node.provenance?.readingRoot??paths[0]):null;
  const readingPath=firstReading?'readings/'+createHash('sha256').update(paths[0]).digest('hex')+'.md':null;
  if(firstReading&&record.manifest.nodes.some(n=>n.path===readingPath))fail('experience_reading_exists');
  if(kind==='reinterpret'&&!firstReading&&verified[0].reading===parents[0].node.text&&verified[0].sourceId===parents[0].node.experienceSource&&verified[0].quote===parents[0].previous?.proof.quote)fail('experience_unchanged');
  const preserved=record.manifest.nodes.filter(n=>firstReading||!paths.includes(n.path)).map(({sha256,...n})=>n);
  const outputsInfo=verified.map((o,i)=>({...o,path:(heard||['split','merge'].includes(kind))?'experiences/'+seed+'-'+(i+1)+'.md':readingPath??paths[0]}));
  const inherited=heard?[origin.sourceId]:parents.flatMap(p=>p.node.sourceIds);
  const nodes=outputsInfo.map(o=>({path:o.path,title:o.title,text:o.body??o.reading??o.quote,...(readingRoot?{provenance:{kind:'manual_interpretation',readingRoot,transformation:'推测，需与当时的原话分别核对'}}:{}),topic:parents[0]?.node.topic??'计划与约定',
   sourceIds:unique(readingRoot?[o.sourceId,...inherited]:[...inherited,o.sourceId]),...(validity?{validity}:{}),experienceBase:baseSnapshotId??'first-publication',experienceSource:o.sourceId}));
  const change={kind,base:baseSnapshotId,inputs:paths,outputs:outputsInfo,...(origin?{heardOrigin:origin}:{})};
  const draft=tree.saveDraft([...preserved,...nodes],baseSnapshotId,{experienceChange:change,editedPaths:nodes.map(n=>n.path)});
  return {...draft,kind,before:origin?[{title:'当时的计划',quotes:[origin]}]:parents.map(p=>p.display),after:outputsInfo};
 });
}

export async function confirmExperience(tree,{candidateId,confirm}){
 if(confirm!==true||!versionPattern.test(candidateId))fail('experience_confirm');
 const receipt=()=>tree.run(()=>{
  const row=tree.db.prepare("SELECT * FROM publications WHERE json_extract(publication_info,'$.action')='experience' AND json_extract(publication_info,'$.taskId')=?").get(candidateId);
  if(!row)return null;
  const m=tree.manifest(row,{allFiles:false});
  if(m.candidateId!==candidateId||!m.experienceChange)fail('published_manifest_corrupt');
  return {snapshotId:row.snapshot_id,generation:row.generation};
 });
 const done=await receipt();if(done)return done;
 const generation=await tree.run(()=>{
  const c=tree.candidate(candidateId);if(!c.experienceChange)fail('experience_confirm');
  return c.baseSnapshotId?readVersion(tree,c.baseSnapshotId).row.generation:0;
 });
 try{
  const check=await tree.review(candidateId);
  const result=await tree.publish(check.reviewId,generation,{action:'experience',taskId:candidateId});
  return {snapshotId:result.snapshotId,generation:result.generation};
 }catch(e){if(!['base_changed','publication_conflict'].includes(e.message))throw e;const other=await receipt();if(other)return other;throw e;}
}

// Resolve the cited turn again on every click, including requests for later pages.
export function experienceOriginal(tree,{snapshotId,path,sourceId,ref,page}){
 return tree.run(async()=>{
  if(!versionPattern.test(snapshotId)||typeof path!=='string'||!pathPattern.test(path))fail('experience_missing');
  const record=readVersion(tree,snapshotId),handle=(await tree.pin()).readHandle;
  const side=await readSide(tree,record,path,handle);
  if(!side||!side.display.quotes.some(q=>q.sourceId===sourceId&&q.ref===ref))fail('experience_missing');
  const pages=organizationPages(side.originals.find(s=>s.eventId===sourceId));
  const at=page??pages.findIndex(p=>p.units.some(u=>u.ref===ref));
  if(!Number.isSafeInteger(at)||at<0||at>=pages.length)fail('experience_missing');
  return {page:at,pages:pages.length,units:pages[at].units.map(({speaker,text})=>({speaker,text}))};
 });
}

function pathsNow(tree,record,path,guard=new Set()){
 if(guard.has(path)||guard.size>8)return [];
 guard.add(path);
 if(record.manifest.nodes.some(n=>n.path===path))return [path];
 const rows=tree.db.prepare('SELECT * FROM publications WHERE generation<=? ORDER BY generation DESC').all(record.row.generation);
 for(const row of rows){
  const change=tree.manifest(row,{allFiles:false}).experienceChange;
  if(!change?.inputs?.includes(path))continue;
  return [...new Set((change.outputs??[]).flatMap(out=>pathsNow(tree,record,out.path,guard)))];
 }
 return [];
}
export function experienceDetail(tree,{snapshotId,path}){
 return tree.run(async()=>{
  if(!versionPattern.test(snapshotId)||typeof path!=='string'||!pathPattern.test(path))fail('experience_missing');
  const record=readVersion(tree,snapshotId),handle=(await tree.pin()).readHandle;
  if(!record.manifest.nodes.some(n=>n.path===path)){
   const to=pathsNow(tree,record,path);
   if(to.length)return {kind:'redirect',from:path,to,generation:record.row.generation,publishedAt:JSON.parse(record.row.publication_info).at};
  }
  const side=await readSide(tree,record,path,handle);
  if(!side)fail('experience_missing');
  if(!side.previous)return {kind:'origin',current:side.display,before:[],after:[]};
  const {row,manifest,step}=side.previous,base=step.base?readVersion(tree,step.base):null;
  const before=[],after=[];
  if(step.heardOrigin){
   const original=side.originals.find(s=>s.eventId===step.heardOrigin.sourceId);
   if(!original)fail('published_manifest_corrupt');
   before.push({title:'当时的计划',quotes:[proof(original,step.heardOrigin)],hasStep:false});
  }
  for(const p of step.inputs){const s=await readSide(tree,base,p,handle);if(s)before.push(s.display);}
  for(const o of step.outputs){const s=await readSide(tree,{row,manifest},o.path,handle);if(s)after.push(s.display);}
  const publishedAt=JSON.parse(row.publication_info).at;
  const dates=after.find(item=>item.dates)?.dates??side.display.dates??null;
  return {kind:step.kind,generation:row.generation,publishedAt,clocks:experienceClocks(publishedAt,dates),current:side.display,before,after};
 });
}
