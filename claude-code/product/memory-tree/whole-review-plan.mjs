import {createHash} from 'node:crypto';
import {recallQueryTerms} from './recall.mjs';
import {relationLines,isDiagnosticEntry} from './retrieval.mjs';
import {corroboratedCategory,topics} from './semantic-review.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const stop=new Set(['主人','管理员','大肥鱼','这个','那个','不是','还是','已经']);
export const isImportedMemory=n=>n.provenance?.kind==='portable_import'&&!n.identityProfile&&n.path!=='identity/companion.md';
export const importScope=n=>JSON.stringify([n.provenance.exportLibrary??null,n.provenance.semanticReview?.importTopic??n.topic]);
export const pairKey=(a,b)=>JSON.stringify([a,b].sort());

function terms(text){
 return [...recallQueryTerms(text)].filter(t=>!stop.has(t)&&!/^\d+$/u.test(t));
}

function record(entry){
 const lines=[],seen=new Set();
 for(const original of entry.originals){
  const sourceSha256=hash(original.text);
  // Labels added by the old exporter aren't evidence about the subject.
  const parts=relationLines(original.text).flatMap(line=>line.split(/[。！？!?；;]+/u));
  for(const part of parts){
   const quote=part.trim().replace(/^和主人[：:]\s*/u,'');
   if(!quote||quote.length>320||/^(?:她回|他回|助手|机器人)[：:]/u.test(quote)||seen.has(quote))continue;
   if(!entry.body.includes(quote))continue;
   seen.add(quote);
   lines.push({sourceId:original.eventId,sourceSha256,quote,speaker:'source'});
  }
 }
 const matches=new Map();
 for(const basis of lines){
  for(const key of Object.keys(topics)){
   if(!matches.has(key)&&corroboratedCategory({topic:key,quote:basis.quote},basis.quote))matches.set(key,basis);
  }
 }
 const [best]=matches;
 const category=matches.size===1?{path:entry.path,topic:topics[best[0]],basis:[best[1]]}:null;
 return {entry,lines,category,scope:importScope(entry),terms:terms(lines.map(l=>l.quote).join(' ').slice(0,1500))};
}

export function makeWholeReviewPlan(entries,{withBatches=false}={}){
 const imported=entries.filter(isImportedMemory);
 const records=imported.filter(n=>n.status==='ready'&&!isDiagnosticEntry(n)&&n.originals.length&&n.originals.length<=20).map(record);
 const categories=[],matches=new Map(),edges=new Map();
 for(const item of records){
  if(item.category&&item.category.topic!==item.entry.topic)categories.push(item.category);
  for(const basis of item.lines){
   if(basis.quote.length<12||terms(basis.quote).length<4)continue;
   const key=JSON.stringify([item.scope,basis.quote]),group=matches.get(key)??[];
   group.push({entry:item.entry,basis});
   matches.set(key,group);
  }
 }
 for(const group of matches.values()){
  if(group.length<2||group.length>8)continue;
  const [first,...rest]=group;
  for(const {entry,basis} of rest){
   const key=pairKey(first.entry.path,entry.path);
   if(first.basis.sourceId===basis.sourceId||edges.has(key)||hasLink(first.entry,entry))continue;
   edges.set(key,{from:first.entry.path,to:entry.path,kind:'same_topic',
    reason:'两条记忆保留了同一段有具体内容的文字。',basis:[first.basis,basis]});
  }
 }
 return {total:imported.length,eligible:records.length,categories,relations:[...edges.values()],
  batches:withBatches?contentBatches(records):[]};
}

export function hasLink(a,b){
 return [a,b].some((entry,index)=>entry.provenance?.references?.some(r=>
  ['reviewed_relation','imported_reference'].includes(r.kind)&&r.path===[b,a][index].path));
}

function contentBatches(records){
 const groups=new Map(),batches=[];
 for(const item of records){
  const group=groups.get(item.scope)??[];
  group.push(item);
  groups.set(item.scope,group);
 }
 for(const group of groups.values()){
  const frequency=new Map();
  for(const item of group)for(const term of item.terms)frequency.set(term,(frequency.get(term)??0)+1);
  const anchor=item=>item.terms.filter(t=>frequency.get(t)>1)
   .sort((a,b)=>frequency.get(a)-frequency.get(b)||a.localeCompare(b))[0]??'';
  const ordered=group.map(item=>({...item,anchor:anchor(item)})).sort((a,b)=>
   (a.category?.topic??'').localeCompare(b.category?.topic??'')||a.anchor.localeCompare(b.anchor));
  let paths=[],sources=new Set(),characters=0;
  for(const {entry} of ordered){
   const newSources=[...new Set(entry.originals.map(s=>s.eventId))].filter(id=>!sources.has(id));
   const size=entry.originals.reduce((n,s)=>n+Math.min(3000,s.text.length),0);
   if(paths.length&&(paths.length===16||sources.size+newSources.length>20||characters+size>15500)){
    batches.push(paths);paths=[];sources=new Set();characters=0;
   }
   paths.push(entry.path);
   for(const s of entry.originals)sources.add(s.eventId);
   characters+=size;
  }
  if(paths.length)batches.push(paths);
 }
 return batches;
}
