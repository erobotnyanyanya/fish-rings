import {randomUUID} from 'node:crypto';
import {browseEntries} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';
import {visibleLinks} from './visual-links.mjs';

// Current control checks apply to every historical node too. The graph only
// represents topic membership and shared readable sources, never guessed links.
export async function visualOverview(tree,options={}){
 const graphLimit=options.graphLimit??50;if(![50,250,1000,2000].includes(graphLimit))throw Error('invalid_input');
 const {view,entries}=await tree.openEntries();
 if(view.status==='empty')return {status:'empty',viewId:null,items:[],topics:[],links:[],history:[],total:0};
 try{
  const browse=browseEntries(entries,{query:options.query??'',topic:options.topic??'',offset:options.offset??0,includeOriginals:true,limit:50},{resultLimit:graphLimit});
  if(options.related===true&&options.query?.trim()){
   const filtered=entries.filter(e=>!browse.topic||e.topic===browse.topic||e.topic?.startsWith(browse.topic+'/'));
   const match=relatedEntries(filtered,browse.query,{offset:browse.offset},{resultLimit:graphLimit});
   browse.items=match.items;browse.total=match.total;
   browse.nextOffset=match.nextOffset;browse.coverage.method=match.method;browse.coverage.pageSize=graphLimit;
  }
  const paths=new Set(browse.items.map(e=>e.path)),selected=entries.filter(e=>paths.has(e.path));
  const links=visibleLinks(selected.filter(e=>e.status==='ready'),{similar:options.similarLinks===true});
  const history=options.includeHistory===false?[]:await readableHistory(tree,{viewId:view.viewId});
  const selectedByPath=new Map(selected.map(e=>[e.path,e]));
  return {...browse,status:'ready',viewId:view.viewId,generation:view.generation,snapshotId:view.snapshotId,links,history,graphLimit,
   items:browse.items.map(x=>({...x,characterCount:selectedByPath.get(x.path)?.body?.length??0,kind:selectedByPath.get(x.path)?.identityProfile?'identity':'memory'}))};
 }catch(e){await tree.release(view.viewId);throw e;}
}

export function readableHistoryPage(tree,{viewId,offset=0,limit=3}={}){
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('invalid_input');
 return readableHistory(tree,{viewId,offset,limit,page:true});
}
export function readableHistory(tree,{viewId,offset=0,limit=20,page=false}={}){return tree.run(async()=>{
 const view=viewId?tree.views.get(viewId):null;if(viewId&&!view)throw Error('view_expired');
 const rows=tree.db.prepare('SELECT * FROM publications WHERE generation<=? ORDER BY generation DESC LIMIT ? OFFSET ?').all(view?.p.generation??Number.MAX_SAFE_INTEGER,limit+1,offset);
 const handle=(await tree.pin()).readHandle;
 const projection=rows.some(p=>JSON.parse(p.manifest_json).nodes.length>50)?await tree.sourceProjection(handle):null;
 async function visible(p){
  if(!p)return new Map();const id=randomUUID();tree.views.set(id,{p,manifest:tree.manifest(p),handle});
  try{const result=new Map(),m=tree.views.get(id).manifest;for(const n of m.nodes){const r=await tree.readEntry(id,n.path,m.verifiedFiles,projection);if(r.status==='ready')result.set(n.path,{title:r.title,body:r.body,topic:r.topic,originals:r.originals});}return result;}
  finally{tree.views.delete(id);}
 }
 const result=[];let current=await visible(rows[0]);
 for(let i=0;i<Math.min(rows.length,limit);i++){
  const previous=await visible(rows[i+1]),changes=[];
  for(const [path,node] of current){const old=previous.get(path);if(!old||JSON.stringify(old)!==JSON.stringify(node))changes.push({path,title:node.title,kind:old?'updated':'added',before:old?.body??null,after:node.body,originals:node.originals});}
  for(const [path,node] of previous)if(!current.has(path)){
   // A missing path is a deletion only if absent from the actual manifest.
   // A source restriction must never be exposed as a removed historical body.
   const actual=JSON.parse(rows[i].manifest_json).nodes;if(!actual.some(n=>n.path===path))changes.push({path,title:node.title,kind:'removed',before:node.body,after:null,originals:node.originals});
  }
  // This timestamp belongs to the immutable Git version, which may have been
  // prepared before publication. Never present it as a separately recorded send/publish time.
  if(changes.length)result.push({generation:rows[i].generation,commit:rows[i].commit_sha,publishedAt:tree.git(['show','-s','--format=%cI',rows[i].commit_sha]),timeBasis:'git-version-created',changes});
  current=previous;
 }
 return page?{history:result,nextOffset:rows.length>limit?offset+limit:null}:result;
});}
