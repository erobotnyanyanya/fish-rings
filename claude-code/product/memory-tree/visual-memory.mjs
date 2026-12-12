import {randomUUID} from 'node:crypto';
import {browseEntries,normalizeTopic,isDiagnosticEntry} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';
import {browseGroup,groupKey} from './browse-groups.mjs';
import {evidencedLinks} from './visual-links.mjs';
import {publishedPlans} from './plan-graph.mjs';
import {contentPreviewLinks} from './content-preview.mjs';
import {importedSourceParts,importedSummaryScope} from './topic-summary-plan.mjs';

// Current control checks apply to every historical node too. The graph only
// represents topic membership and shared readable sources, never guessed links.
export async function visualOverview(tree,options={},{getTopicPreview=null,getEventPreview=null,getOriginalTopics=null,projectTopics=null,getVolumes=null,contentPreview=false,ownerSession=null}={}){
 const focus=contentPreview&&options.contentFocus===true;
 const graphLimit=focus?2000:options.graphLimit??50;if(![50,250,1000,2000].includes(graphLimit))throw Error('invalid_input');
 const {view,entries:sourceEntries}=await tree.openEntries();
 if(view.status==='empty')return {status:'empty',viewId:null,items:[],topics:[],links:[],history:[],total:0};
 try{
  const entries=sourceEntries.filter(e=>!isDiagnosticEntry(e));
  const baseTopics=contentPreview?await getOriginalTopics?.()??new Map():new Map();
  const archived=projectTopics?projectTopics(entries,baseTopics):baseTopics;
  const categoryFor=entry=>{
   const row=archived.get(entry.path);
   return row&&entry.status==='ready'&&entry.originals.some(o=>o.eventId===row.sourceId)?row:null;
  };
  const displayEntries=entries.map(e=>{const r=categoryFor(e);return r?{...e,topic:r.topic}:e;});
  const groups=new Map(),lookup=new Map(),topic=options.topic?normalizeTopic(options.topic):'';
  for(const e of displayEntries){
   const savedTopic=normalizeTopic(e.topic);
   if(topic&&savedTopic!==topic&&!savedTopic.startsWith(topic+'/'))continue;
   const origin=importedSummaryScope(e);
   const speaker=origin==='qq'&&e.status==='ready'&&e.originals[0]?importedSourceParts(e,origin).speaker:null;
   const sourceGroup=origin==='owner'?{family:'私聊',name:'主人私聊',method:'旧记忆来源'}:
    origin==='qq'?{family:'群聊导出',name:speaker??'未识别署名',method:'旧记忆来源'}:
    origin==='emotion'?{family:'归属待核实',name:'其他导出',method:'旧记忆来源'}:null;
   const legacy=sourceGroup&&e.topic===origin?{family:'原话来源',name:origin==='qq'?'群聊导出':sourceGroup.name,method:'旧记忆来源'}:null;
   const stored=categoryFor(e);
   const group=options.sourceGroups===true&&sourceGroup?sourceGroup:stored?
    {family:origin==='owner'?'主人私聊':origin==='qq'?'群聊导出':'归属待核实',name:stored.topic,method:'原话归档'}:
    legacy??browseGroup(e),key=groupKey(group);
   lookup.set(e.path,key);
   const row=groups.get(key)??{...group,key,count:0};row.count++;row.samples??=[];if(row.samples.length<3)row.samples.push(e.title);groups.set(key,row);
  }
  const pool=options.group?displayEntries.filter(e=>lookup.get(e.path)===options.group):displayEntries;
  const browse=browseEntries(pool,{query:options.query??'',topic:options.topic??'',offset:options.offset??0,includeOriginals:true,limit:50},{resultLimit:graphLimit});
  if(options.related===true&&options.query?.trim()){
   const filtered=pool.filter(e=>!browse.topic||e.topic===browse.topic||e.topic?.startsWith(browse.topic+'/'));
   const match=relatedEntries(filtered,browse.query,{offset:browse.offset},{resultLimit:graphLimit});
   browse.items=match.items;browse.total=match.total;
   browse.nextOffset=match.nextOffset;browse.coverage.method=match.method;browse.coverage.pageSize=graphLimit;
  }
  const paths=new Set(browse.items.map(e=>e.path)),selected=entries.filter(e=>paths.has(e.path));
  // Common export boilerplate stays common even when a search narrows the screen.
  const linkedPool=entries;
  const links=paths.size?evidencedLinks(linkedPool.filter(e=>e.status==='ready'),{similar:!focus&&options.similarLinks===true,incident:paths}):[];
  const preview=await getTopicPreview?.(view.snapshotId,selected,!focus&&options.topicPreview!==false);
  const content=contentPreview&&options.contentPreview!==false&&paths.size>1?contentPreviewLinks(linkedPool,paths):[];
  const events=contentPreview&&options.contentPreview!==false?await getEventPreview?.(view.snapshotId,paths)??[]:[];
  const proposed=[...events,...content,...(preview?.links??[])];
  if(proposed.length){
   const key=edge=>[edge.from,edge.to].sort().join('\0');
   const expected=new Set(proposed.map(key));
   for(let i=links.length-1;i>=0;i--)if(links[i].kind==='similar_words'&&expected.has(key(links[i])))links.splice(i,1);
   const seen=new Set(links.map(key));
   for(const edge of proposed){const id=key(edge);if(!seen.has(id)){links.push(edge);seen.add(id);}}
  }
  for(let i=links.length-1;i>=0;i--){
   const a=archived.get(links[i].from),b=archived.get(links[i].to);
   if(a&&b&&a.scope!==b.scope)links.splice(i,1);
  }
  if(focus){
   const gold=links.filter(e=>['preview_content','reviewed_relation'].includes(e.kind)&&paths.has(e.from)&&paths.has(e.to));
   const endpoints=new Set(gold.flatMap(e=>[e.from,e.to]));
   links.splice(0,links.length,...gold);
   browse.items=browse.items.filter(e=>endpoints.has(e.path));
   browse.total=browse.items.length;
   browse.nextOffset=null;
  }
  const titles=new Map(linkedPool.map(e=>[e.path,e.title]));
  for(const edge of links){edge.fromTitle=titles.get(edge.from);edge.toTitle=titles.get(edge.to);edge.fromGroup=lookup.get(edge.from);edge.toGroup=lookup.get(edge.to);}
  const history=options.includeHistory===false?[]:await readableHistory(tree,{viewId:view.viewId});
  const selectedByPath=new Map(selected.map(e=>[e.path,e]));
  // Build both maps from this read handle. Do not fetch another full tree
  // (or the pending batch) when switching the graph to the archive layout.
  let plans;
  if(contentPreview&&!focus&&options.planMode==='radial')plans=publishedPlans(selected);
  if(contentPreview&&options.planMode==='archiveGraph'&&['all','owner'].includes(options.archiveScope)){
   const scope=options.planSession||ownerSession;
   if(scope||options.archiveScope==='all')plans=publishedPlans(entries,{scope});
  }
  return {...browse,...(options.volumeMode&&getVolumes?{volumes:getVolumes(entries,baseTopics,options)}:{}),status:'ready',viewId:view.viewId,generation:view.generation,snapshotId:view.snapshotId,links,plans,contentPreview,topicPreviewHash:preview?.hash,history,graphLimit,groups:[...groups.values()].sort((a,b)=>a.family.localeCompare(b.family,'zh-CN')||b.count-a.count),group:options.group??'',
   diagnosticsHidden:sourceEntries.length-entries.length,
   items:browse.items.map(x=>{
    const entry=selectedByPath.get(x.path),source=entry?.provenance,origin=entry&&importedSummaryScope(entry);
    let graphTitle=x.title;
    if(origin==='owner')graphTitle=graphTitle.replace(/^(?:和主人|与主人|主人)\s*[:：]\s*/u,'');
    if(origin==='qq'&&entry.status==='ready'&&entry.originals[0]){
     const speaker=importedSourceParts(entry,origin).speaker;
     if(speaker){
      const prefix=graphTitle.match(/^([^：:]{1,40})\s*[:：]\s*/u);
      if(prefix?.[1].trim().normalize('NFC')===speaker)graphTitle=graphTitle.slice(prefix[0].length);
     }
    }
    if(origin)graphTitle=graphTitle.replace(/^(.{6,50})\s+\1(?=\s|$)/u,'$1');
    return {...x,graphTitle:graphTitle||x.title,browseGroupKey:lookup.get(x.path),characterCount:entry?.body?.length??0,kind:entry?.identityProfile?'identity':'memory',
     fileBytes:entry?.status==='ready'&&typeof entry.text==='string'?Buffer.byteLength(entry.text,'utf8'):null,
     imported:source?.originalChat===false||source?.type==='manual-import'||source?.sourceKind==='external-exported-memory-not-original-chat'};
   })};
 }catch(e){await tree.release(view.viewId);throw e;}
}

// The calendar needs counts, not all the historical bodies in the browser.
function publicationTime(tree,p){
 if(p.publication_info){const receipt=JSON.parse(p.publication_info);return {publishedAt:receipt.at,timeBasis:'publication',receipt};}
 return {publishedAt:tree.git(['show','-s','--format=%cI',p.commit_sha]),timeBasis:'git-version-created',receipt:null};
}
export function activitySummary(tree,viewId){return tree.run(async()=>{
 const view=tree.views.get(viewId);if(!view)throw Error('view_expired');
 const sources=await tree.sourceProjection((await tree.pin()).readHandle);
 const snapshots=tree.db.prepare('SELECT * FROM publications WHERE generation<=? ORDER BY generation').iterate(view.p.generation);
 const history=[];let previous=new Map();
 for(const [p,manifest] of tree.manifests(snapshots)){
  const nodes=manifest.nodes,actual=new Set(nodes.map(n=>n.path)),current=new Map();let count=0;
  for(const n of nodes){
   if(!n.sourceIds.every(id=>sources.has(id)&&!sources.get(id).effective?.corrected))continue;
   const signature=JSON.stringify([n.title,n.topic??'未分类',n.text,n.sourceIds,n.validity??null,n.provenance??null]);
   current.set(n.path,signature);if(previous.get(n.path)!==signature)count++;
  }
  for(const path of previous.keys())if(!actual.has(path))count++;
  if(count)history.push({count,generation:p.generation,offset:view.p.generation-p.generation,...publicationTime(tree,p)});
  previous=current;
 }
 return history.reverse();
});}
export function readableHistoryPage(tree,{viewId,offset=0,limit=3}={}){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('invalid_input');
 return readableHistory(tree,{viewId,offset,limit,page:true});
}
export function readableHistory(tree,{viewId,offset=0,limit=20,page=false}={}){return tree.run(async()=>{
 const view=viewId?tree.views.get(viewId):null;if(viewId&&!view)throw Error('view_expired');
 const rows=tree.db.prepare('SELECT * FROM publications WHERE generation<=? ORDER BY generation DESC LIMIT ? OFFSET ?').all(view?.p.generation??Number.MAX_SAFE_INTEGER,limit+1,offset);
 const manifests=new Map(tree.manifests(rows)),handle=(await tree.pin()).readHandle;
 const projection=rows.some(p=>manifests.get(p).nodes.length>50)?await tree.sourceProjection(handle):null;
 // Share verified Git objects only inside this read. A new page must test
 // the current file bytes and current source restrictions again.
 const shared=new Map();shared.bytes=0;
 async function visible(p){
  if(!p)return new Map();
  const id=randomUUID(),m=manifests.get(p),files=tree.verifiedFiles(p,m.nodes,shared);
  tree.views.set(id,{p,manifest:m,handle});
  try{const result=new Map();for(const n of m.nodes){const r=await tree.readEntry(id,n.path,files,projection);if(r.status==='ready')result.set(n.path,{title:r.title,body:r.body,topic:r.topic,originals:r.originals,validity:r.validity??null,provenance:r.provenance??null});}return result;}
  finally{tree.views.delete(id);}
 }
 const result=[];let current=await visible(rows[0]);
 for(let i=0;i<Math.min(rows.length,limit);i++){
  const previous=await visible(rows[i+1]),changes=[];
  for(const [path,node] of current){const old=previous.get(path);if(!old||JSON.stringify(old)!==JSON.stringify(node))changes.push({path,title:node.title,kind:old?'updated':'added',before:old?.body??null,after:node.body,beforeTopic:old?.topic??null,afterTopic:node.topic,beforeValidity:old?.validity??null,afterValidity:node.validity,originals:node.originals});}
  const actual=new Set(manifests.get(rows[i]).nodes.map(n=>n.path));
  for(const [path,node] of previous)if(!current.has(path)){
   // A missing path is a deletion only if absent from the actual manifest.
   // A source restriction must never be exposed as a removed historical body.
   if(!actual.has(path))changes.push({path,title:node.title,kind:'removed',before:node.body,after:null,originals:node.originals});
  }
  // This timestamp belongs to the immutable Git version, which may have been
  // prepared before publication. Never present it as a separately recorded send/publish time.
  if(changes.length)result.push({generation:rows[i].generation,commit:rows[i].commit_sha,...publicationTime(tree,rows[i]),changes});
  current=previous;
 }
 return page?{history:result,nextOffset:rows.length>limit?offset+limit:null}:result;
});}
