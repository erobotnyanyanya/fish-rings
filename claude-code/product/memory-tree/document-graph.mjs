import {ORIGINAL_SCOPES} from './original-topics.mjs';
import {groupKey} from './browse-groups.mjs';

const key=(a,b)=>[a,b].sort().join('\0');

export function createDocumentGraph(workspace,originalTopics,documentRefinement){
 async function overview({archiveScope='all',showTopics=true,showStrong=true}={}){
  if(!['all','owner','qq','emotion'].includes(archiveScope))throw Error('invalid_input');
  const catalog=await workspace.catalog();
  if(!catalog)return {ready:false,items:[],links:[],groups:[]};
  const sizes=await workspace.sizes();
  const documents=catalog.documents.filter(d=>archiveScope==='all'||d.scope===archiveScope);
  const selected=new Map(documents.map(d=>[d.id,d]));
  const originalRows=new Map(catalog.items.map(row=>[row.sourceId,row]));
  const groups=new Map();
  const addGroup=(family,name)=>{
   const id=groupKey({family,name}),group=groups.get(id)??{family,name,key:id,count:0};
   group.count++;groups.set(id,group);return id;
  };
  const items=documents.map(doc=>{
   const family=ORIGINAL_SCOPES[doc.scope],name=doc.scope==='owner'?doc.label.split('/')[0]:family;
   return {path:doc.id,title:doc.label,graphTitle:doc.label.split('/').at(-1),topic:family+'/'+name,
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
     items.push({path,title:event.title+' · '+end,graphTitle:event.label+' · '+end,
      browseGroupKey:addGroup(family,'串联预览'),kind:'event_evidence',scope:doc.scope});
    }
    links.push({from,to,reviewId,title:event.title,kind:'preview_content',reason:event.summary,
     proof:{from,to,reviewId,title:event.title},scopedLabel:family,refs:refs.map(({row,quote})=>({id:doc.id,path:row.path,sourceId:row.sourceId,quote})),count:1});
   }
  }
  const reviewCount=links.length;
  if(showTopics){
   const archive=await originalTopics.projection(),ties=new Map();
   for(const row of catalog.items){
    if(!selected.has(row.documentId))continue;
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
 async function proof({from,to,archiveScope='all',showTopics=true,showStrong=true}){
  const graph=await overview({archiveScope,showTopics,showStrong});
  const edge=graph.links.find(e=>key(e.from,e.to)===key(from,to));
  if(!edge)throw Error('source_unavailable');
  const sides=await Promise.all((edge.refs??[edge.left,edge.right]).map(async ({quote,...row})=>{
   const source=await workspace.original({bundleId:graph.bundleId,...row});
   if(quote&&!source.text.includes(quote))throw Error('source_unavailable');
   return quote?{...source,quote}:source;
  }));
  const drafted=edge.reviewId?await workspace.hasEvent({bundleId:graph.bundleId,id:edge.refs[0].id},edge.reviewId):false;
  return {reason:edge.reason,kind:edge.kind,title:edge.title,scopedLabel:edge.scopedLabel,drafted,sides};
 }
 return {overview,proof};
}
