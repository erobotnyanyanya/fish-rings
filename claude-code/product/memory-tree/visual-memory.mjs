import {randomUUID} from 'node:crypto';
import {browseEntries} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';

// Current control checks apply to every historical node too. The graph only
// represents topic membership and shared readable sources, never guessed links.
export async function visualOverview(tree,options={}){
 const view=await tree.beginView();
 if(view.status==='empty')return {status:'empty',viewId:null,items:[],topics:[],links:[],history:[],total:0};
 try{
  const entries=await tree.entries(view.viewId),browse=browseEntries(entries,{query:options.query??'',topic:options.topic??'',offset:options.offset??0,includeOriginals:true,limit:50});
  if(options.related===true&&options.query?.trim()){
   const filtered=entries.filter(e=>!browse.topic||e.topic===browse.topic||e.topic?.startsWith(browse.topic+'/'));
   const match=relatedEntries(filtered,browse.query,{offset:browse.offset});
   browse.items=match.items;browse.total=match.total;
   browse.nextOffset=match.nextOffset;browse.coverage.method=match.method;browse.coverage.pageSize=50;
  }
  const selected=entries.filter(e=>browse.items.some(x=>x.path===e.path));
  const links=[];
  for(let a=0;a<selected.length;a++)for(let b=a+1;b<selected.length;b++){
   const shared=selected[a].originals.filter(o=>selected[b].originals.some(x=>x.eventId===o.eventId));
   if(shared.length)links.push({from:selected[a].path,to:selected[b].path,kind:'shared_source',count:shared.length});
  }
  const history=options.includeHistory===false?[]:await readableHistory(tree);
  return {...browse,status:'ready',viewId:view.viewId,generation:view.generation,snapshotId:view.snapshotId,links,history,graphLimit:50,
   items:browse.items.map(x=>({...x,characterCount:selected.find(e=>e.path===x.path)?.body?.length??0,kind:selected.find(e=>e.path===x.path)?.identityProfile?'identity':'memory'}))};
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
 async function visible(p){
  if(!p)return new Map();const id=randomUUID();tree.views.set(id,{p,manifest:tree.manifest(p),handle});
  try{const result=new Map();for(const n of tree.views.get(id).manifest.nodes){const r=await tree.readEntry(id,n.path);if(r.status==='ready')result.set(n.path,{title:r.title,body:r.body,topic:r.topic,originals:r.originals});}return result;}
  finally{tree.views.delete(id);}
 }
 const result=[];let current=await visible(rows[0]);
 for(let i=0;i<Math.min(rows.length,limit);i++){
  const previous=await visible(rows[i+1]),changes=[];
  for(const [path,node] of current){const old=previous.get(path);if(!old||JSON.stringify(old)!==JSON.stringify(node))changes.push({path,title:node.title,kind:old?'updated':'added',before:old?.body??null,after:node.body,originals:node.originals});}
  // This timestamp belongs to the immutable Git version, which may have been
  // prepared before publication. Never present it as a separately recorded send/publish time.
  if(changes.length)result.push({generation:rows[i].generation,commit:rows[i].commit_sha,publishedAt:tree.git(['show','-s','--format=%cI',rows[i].commit_sha]),timeBasis:'git-version-created',changes});
  current=previous;
 }
 return page?{history:result,nextOffset:rows.length>limit?offset+limit:null}:result;
});}
