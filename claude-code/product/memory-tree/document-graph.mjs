import {ORIGINAL_SCOPES} from './original-topics.mjs';
import {groupKey} from './browse-groups.mjs';

const key=(a,b)=>[a,b].sort().join('\0');

export function createDocumentGraph(workspace,originalTopics,documentRefinement,wholeReview){
 async function overview({archiveScope='all',showTopics=true,showStrong=true}={}){
  if(!['all','owner','qq','emotion'].includes(archiveScope))throw Error('invalid_input');
  const catalog=await workspace.catalog();
  if(!catalog)return {ready:false,items:[],links:[],groups:[]};
  const sizes=await workspace.sizes();
  const documents=catalog.documents.filter(d=>archiveScope==='all'||d.scope===archiveScope);
  const selected=new Map(documents.map(d=>[d.id,d]));
  const rows=await workspace.graphSources(catalog.items.filter(row=>selected.has(row.documentId)));
  const originalRows=new Map(rows.map(row=>[row.sourceId,row]));
  const examples=new Map();
  for(const row of rows)if(!examples.has(row.documentId))examples.set(row.documentId,row);
  const groups=new Map();
  const addGroup=(family,name)=>{
   const id=groupKey({family,name}),group=groups.get(id)??{family,name,key:id,count:0};
   group.count++;groups.set(id,group);return id;
  };
  const items=documents.map(doc=>{
   const family=ORIGINAL_SCOPES[doc.scope],name=doc.scope==='owner'?doc.label.split('/')[0]:family;
   const first=examples.get(doc.id);
   return {path:doc.id,title:doc.label,graphTitle:first?.title||doc.label.split('/').at(-1),
    firstSource:first&&{sourceId:first.sourceId,path:first.path},at:first?.at,topic:family+'/'+name,
    browseGroupKey:addGroup(family,name),fileBytes:sizes?.get(doc.id)??null,kind:'memory',filePath:doc.path,scope:doc.scope,count:doc.count};
  });
  const links=[],pairs=new Set();
  if(showStrong){
   for(const event of await documentRefinement.reviewedEvents(catalog.id)){
    const doc=selected.get(event.documentId);
    if(!doc||doc.scope!==event.scope||!['owner','qq'].includes(event.scope)||event.sources.length<2)continue;
    const refs=event.sources.map(ref=>({...ref,row:originalRows.get(ref.sourceId)}));
    if(new Set(refs.map(ref=>ref.sourceId)).size!==refs.length||
       refs.some(({row})=>!row||row.documentId!==doc.id||row.scope!==doc.scope))continue;
    const reviewId=event.id,from='event/'+reviewId+'/a',to='event/'+reviewId+'/b';
    const family=ORIGINAL_SCOPES[doc.scope];
    for(const [path,end] of [[from,'A'],[to,'B']]){
     const ref=end==='A'?refs[0]:refs.at(-1);
     items.push({path,title:event.title,graphTitle:ref.row.title||ref.quote,at:ref.row.at,
      firstSource:{id:doc.id,path:ref.row.path,sourceId:ref.sourceId,quote:ref.quote},
      browseGroupKey:addGroup(family,'串联预览'),kind:'event_evidence',scope:doc.scope});
    }
    const sources=refs.map(({row,quote})=>({id:doc.id,path:row.path,sourceId:row.sourceId,quote}));
    links.push({from,to,reviewId,title:event.title,kind:'preview_content',reason:event.summary,
     proof:{from,to,reviewId,title:event.title},scopedLabel:family,refs:sources,count:1});
    for(const end of [from,to]){
     links.push({from:doc.id,to:end,kind:'archive_source',title:event.title,scopedLabel:family,
      reason:'这份档案收录了本次串联的原话。',refs:sources,
      proof:{from:doc.id,to:end,title:event.title},eventId:reviewId,count:1});
    }
   }
  }
  if(wholeReview&&(showStrong||showTopics)&&documents.length>1){
   let offset=0,hash;
   const suggestions=new Map();
   while(offset!==null){
    const page=await wholeReview.status({section:'relations',offset});
    if(page.status!=='preview'||!page.previewHash||(hash&&page.previewHash!==hash)){suggestions.clear();break;}
    hash=page.previewHash;
    for(const r of page.items){
     if(r.kind==='same_topic'?!showTopics:!showStrong)continue;
     const refs=[r.fromPath,r.toPath].map(path=>{
      for(const basis of r.basis){
       const row=originalRows.get(basis.sourceId);
       if(row?.path===path&&row.scope===r.scope&&selected.get(row.documentId)?.scope===r.scope&&basis.quote)
        return {id:row.documentId,sourceId:row.sourceId,path,quote:basis.quote};
      }
     });
     if(refs.some(s=>!s)||refs[0].id===refs[1].id)continue;
     const [from,to]=refs.map(s=>s.id),pair=key(from,to);
     if(!suggestions.has(pair))suggestions.set(pair,{from,to,kind:'archive_suggestion',title:'跨档案整理建议',
      scopedLabel:ORIGINAL_SCOPES[r.scope],proof:{from,to,previewHash:hash},suggestions:[],count:0});
     const edge=suggestions.get(pair);
     edge.suggestions.push({kind:r.kind,reason:r.reason,refs});edge.count++;
    }
    offset=page.next;
   }
   for(const [pair,edge] of suggestions){pairs.add(pair);links.push(edge);}
  }
  const reviewCount=links.length;
  if(showTopics){
   const archive=await originalTopics.projection(),ties=new Map();
   for(const row of originalRows.values()){
    const topic=archive.get(row.path)?.topic??row.topic;
    if(['待细分','未分类'].includes(topic))continue;
    const k=row.scope+'\0'+topic;
    const members=ties.get(k)??new Map();
    if(!members.has(row.documentId))members.set(row.documentId,row);
    ties.set(k,members);
   }
   const degree=new Map();
   const source=row=>({id:row.documentId,path:row.path,sourceId:row.sourceId});
   for(const [k,members] of ties){
    const topic=k.split('\0')[1],rows=[...members.values()];
    for(let i=1;i<rows.length&&links.length-reviewCount<40;i++){
     const a=rows[i-1],b=rows[i],pair=key(a.documentId,b.documentId);
     if(pairs.has(pair)||(degree.get(a.documentId)??0)>=3||(degree.get(b.documentId)??0)>=3)continue;
     pairs.add(pair);
     links.push({from:a.documentId,to:b.documentId,kind:'preview_topic',topic,
      reason:'两份稿件都引用了归档到「'+topic+'」的原话。',left:source(a),right:source(b),count:1});
     for(const r of [a,b])degree.set(r.documentId,(degree.get(r.documentId)??0)+1);
    }
   }
  }
  return {ready:true,bundleId:catalog.id,refined:true,items,links,groups:[...groups.values()],total:documents.length};
 }
 async function proof({from,to,previewHash,archiveScope='all',showTopics=true,showStrong=true}){
  const graph=await overview({archiveScope,showTopics,showStrong});
  const edge=graph.links.find(e=>key(e.from,e.to)===key(from,to));
  if(!edge||edge.proof?.previewHash!==previewHash)throw Error('source_unavailable');
  const readSide=async ({quote,...row})=>{
   const source=await workspace.original({bundleId:graph.bundleId,...row});
   if(quote&&!source.text.includes(quote))throw Error('source_unavailable');
   return {...source,documentId:row.id,...(quote?{quote}:{})};
  };
  if(edge.suggestions){
   const suggestions=await Promise.all(edge.suggestions.map(async ({kind,reason,refs})=>({kind,reason,sides:await Promise.all(refs.map(readSide))})));
   return {kind:edge.kind,title:edge.title,scopedLabel:edge.scopedLabel,suggestions};
  }
  const sides=await Promise.all((edge.refs??[edge.left,edge.right]).map(readSide));
  const eventId=edge.reviewId??edge.eventId;
  const drafted=eventId?await workspace.hasEvent({bundleId:graph.bundleId,id:edge.refs[0].id},eventId):false;
  return {reason:edge.reason,kind:edge.kind,title:edge.title,scopedLabel:edge.scopedLabel,drafted,sides};
 }
 return {overview,proof};
}
