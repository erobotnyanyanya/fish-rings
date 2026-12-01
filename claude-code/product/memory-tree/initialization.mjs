import {randomUUID,createHash} from 'node:crypto';
import {normalizeTopic} from './retrieval.mjs';
import {communicationPortrait,styles} from './communication-portrait.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const kinds=new Set(['role_card','old_chat','old_memory','reference','owner_words']);
export const KIND_LABELS={role_card:'角色卡/设定',old_chat:'指定的旧聊天',old_memory:'旧记忆/总结',reference:'参考资料',owner_words:'本人原话（交流画像专用）'};
function text(x,max,required=true){if(typeof x!=='string'||x.length>max||(required&&!x.trim()))throw Error('init_invalid');return x;}
export function identityFields(value){if(!value||typeof value!=='object')throw Error('init_invalid');return {name:text(value.name,80),role:text(value.role,1200),relationship:text(value.relationship??'',1200,false),principles:text(value.principles??'',4000,false),voice:text(value.voice??'',4000,false)};}
function document(file,index){
 const name=text(file.name,160);if(/[\\/\u0000-\u001f]/.test(name)||!/^.+\.(txt|md)$/i.test(name)||!kinds.has(file.kind))throw Error('init_file');
 if(typeof file.bytesBase64!=='string'||file.bytesBase64.length>88000)throw Error('init_file');
 const bytes=Buffer.from(file.bytesBase64,'base64');if(!bytes.length||bytes.length>65536||bytes.toString('base64')!==file.bytesBase64)throw Error('init_file');
 let content;try{content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{throw Error('init_encoding');}if(content.includes('\0')||!content.trim())throw Error('init_encoding');
 const range=file.range;
 if(range!==undefined&&(!range||![range.startByte,range.endByte,range.fileBytes].every(Number.isSafeInteger)||
  range.startByte<0||range.endByte-range.startByte!==bytes.length||range.fileBytes<range.endByte))throw Error('init_file');
 const sourceRange=range?{range:{startByte:range.startByte,endByte:range.endByte,fileBytes:range.fileBytes}}:{};
 const id='document-'+index,lines=content.match(/[^\n]*\n|[^\n]+$/g)??[],chunks=[];let start=0,offset=0,block='';
 const flush=()=>{if(block.trim()){const from=content.slice(0,start).split('\n').length,to=content.slice(0,start+block.length-1).split('\n').length;chunks.push({id:id+':'+start+':'+(start+block.length),start,end:start+block.length,startLine:from,endLine:to,text:block});}block='';};
 for(const line of lines){if(!line.trim()){flush();offset+=line.length;continue;}if(block&&(block.length+line.length>1400||/^#{1,6}\s/.test(line))){flush();}if(!block)start=offset;
  for(let at=0;at<line.length;at+=1400){const part=line.slice(at,at+1400);if(block.length+part.length>1400){flush();start=offset+at;}block+=part;}offset+=line.length;}
 flush();if(chunks.length>(range?4096:160))throw Error('init_file');
 return {id,name,kind:file.kind,...sourceRange,bytesBase64:file.bytesBase64,sha256:hash(bytes),bytes:bytes.length,content,chunks};
}
export function createInitializer(tree,db,portraitModel=null){
 db.exec('CREATE TABLE IF NOT EXISTS initialization_plans(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS initialization_current(slot INTEGER PRIMARY KEY CHECK(slot=1), plan_id TEXT NOT NULL)');
 const put=p=>db.prepare('INSERT INTO initialization_plans VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(p.id,JSON.stringify(p));
 const get=id=>{const r=db.prepare('SELECT data FROM initialization_plans WHERE id=?').get(text(id,80));if(!r)throw Error('init_missing');return JSON.parse(r.data);};
 const currentId=()=>db.prepare('SELECT plan_id FROM initialization_current WHERE slot=1').get()?.plan_id??null;
 async function available(p){for(const eventId of Object.values(p.imported??{})){const r=await tree.original(eventId);if(r.corrected)throw Error('source_corrected_needs_revision');}}
 function display(p){return {id:p.id,identity:p.identity,baseSnapshotId:p.baseSnapshotId,documents:p.documents.map(({content,...d})=>d),preview:p.preview??null,receipt:p.receipt??null,status:p.receipt?'published':p.preview?'preview':'prepared',modelCalled:p.preview?.portrait?.modelCalled??false};}
 function profileText(fields){return ['# 初始身份（主人填写）','名称：'+fields.name,'角色：'+fields.role,'关系起点：'+fields.relationship,'核心原则：'+fields.principles,'表达偏好：'+fields.voice].join('\n\n');}
 async function portrait(profile,scene,withEvidence=false){
  const planId=profile?.profile?.communicationPlanIds?.[scene];
  if(profile?.status!=='ready'||!planId)return [];
  const row=db.prepare('SELECT data FROM initialization_plans WHERE id=?').get(planId);
  if(!row)return [];
  const plan=JSON.parse(row.data),items=[];
  for(const item of plan.preview?.portrait?.items??[]){
   const sourceId=plan.imported?.['portrait:'+item.id];
   if(!sourceId||!Object.hasOwn(styles,item.id))continue;
   try{const source=await tree.original(sourceId);if(source.corrected||source.text!==item.quote)continue;}
   catch(e){if(e.message==='source_unavailable')continue;throw e;}
   items.push(withEvidence?{...item,sourceId,scene}:item.id);
  }
  return items;
 }
 async function state(){const profile=await tree.publishedProfile(),id=currentId();if(!id)return {profile,plan:null};const p=get(id);const receipt=p.preview?await tree.initializationReceipt(p.id,p.preview.hash):null;if(receipt&&!p.receipt){p.receipt=receipt;put(p);}if(p.receipt)return {profile,portrait:[...await portrait(profile,'discussion',true),...await portrait(profile,'qq',true)],plan:{id:p.id,status:'published',receipt:p.receipt,modelCalled:p.preview?.portrait?.modelCalled??false}};
  try{await available(p);return {profile,portrait:await portrait(profile,true),plan:display(p)};}catch{return {profile,plan:{id:p.id,status:'unavailable',message:'已导入来源当前不可用，旧任务内容不再展示。'}};}}
 async function prepare(b){
  const identity=identityFields(b.identity);if(!Array.isArray(b.files)||b.files.length>4)throw Error('init_file');
  if((b.expectedPlanId??null)!==currentId())throw Error('init_stale');
  const documents=b.files.map(document),base=await tree.current();if((base?.snapshotId??null)!==(b.baseSnapshotId??null))throw Error('base_changed');
  const old=await tree.publishedProfile();if(old.status!=='ready'&&old.status!=='empty')throw Error('source_unavailable');
  const p={id:randomUUID(),identity,documents,profileId:old.status==='ready'?old.profile.id:randomUUID(),baseSnapshotId:base?.snapshotId??null,baseGeneration:base?.generation??0,imported:{},createdAt:new Date().toISOString()};
  db.transaction(()=>{put(p);db.prepare('INSERT INTO initialization_current VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET plan_id=excluded.plan_id').run(p.id);})();return display(p);
 }
 async function preview(b){const p=get(b.planId);if(p.id!==currentId()||p.receipt)throw Error('init_stale');if(p.lockedPreview)throw Error('init_locked');await available(p);
  if(!Array.isArray(b.selections)||b.selections.length>40)throw Error('init_invalid');const used=new Set(),items=[];
  for(const selected of b.selections){const doc=p.documents.find(d=>d.chunks.some(c=>c.id===selected.chunkId)),chunk=doc?.chunks.find(c=>c.id===selected.chunkId);if(!doc||!chunk||used.has(chunk.id))throw Error('init_invalid');used.add(chunk.id);
   items.push({chunkId:chunk.id,documentId:doc.id,title:text(selected.title,150),text:text(selected.text,8000),topic:normalizeTopic(selected.topic),source:{name:doc.name,kind:doc.kind,sha256:doc.sha256,...(doc.range?{range:doc.range}:{}),startLine:chunk.startLine,endLine:chunk.endLine,start:chunk.start,end:chunk.end},transformation:selected.text===chunk.text?'原文摘录':'人工编辑，尚未核实事实'});
  }
  const scene=b.portraitScene??'discussion';
  if(!['discussion','qq'].includes(scene))throw Error('init_invalid');
  const own=items.filter(i=>i.source.kind==='owner_words').map(item=>{
   const doc=p.documents.find(d=>d.id===item.documentId);
   const labelled=/^\s*(?:[-*>]\s*)?(?:主人|用户|我|user|owner|小鲸鱼|助手|assistant|同事|朋友)\s*[：:]/imu.test(doc.content);
   return {...item,labelled};
  });
  if(b.portraitMode!==undefined&&!['local','model','clear'].includes(b.portraitMode))throw Error('init_invalid');
  if(own.some(i=>i.transformation!=='原文摘录'))throw Error('portrait_original');
  if(b.portraitMode==='clear'&&own.length)throw Error('init_invalid');
  if(b.portraitMode==='model'&&(!own.length||!portraitModel))throw Error('portrait_route');
  const derived=own.length?await communicationPortrait(own,b.portraitMode==='model'?portraitModel:null):b.portraitMode==='clear'?{mode:'clear',items:[],modelCalled:false}:null;
  const latest=get(p.id);
  if(p.id!==currentId()||latest.lockedPreview||latest.receipt||latest.preview?.hash!==p.preview?.hash)throw Error('init_stale');
  const artifact={identity:p.identity,items,baseSnapshotId:p.baseSnapshotId,profileId:p.profileId,selectedDocumentCount:new Set(items.map(i=>i.documentId)).size,ignoredDocumentCount:p.documents.length-new Set(items.map(i=>i.documentId)).size,...(derived?{portrait:{...derived,scene}}:{})};
  p.preview={...artifact,hash:hash(JSON.stringify(artifact)),mode:derived?'communication-'+derived.mode:'manual-selection-no-model'};put(p);return display(p);
 }
 async function publish(b){
  if(b.confirmed!==true)throw Error('init_confirmation');const p=get(b.planId);if(!p.preview||p.preview.hash!==b.previewHash)throw Error('init_stale');
  const existing=await tree.initializationReceipt(p.id,p.preview.hash);if(existing){p.receipt=existing;put(p);return {status:'published',receipt:existing,duplicate:true};}
  if(p.id!==currentId())throw Error('init_stale');await available(p);const current=await tree.current();if((current?.snapshotId??null)!==p.baseSnapshotId)throw Error('base_changed');
  p.lockedPreview=p.preview.hash;put(p);
  const save=async(key,body)=>{if(!p.imported[key]){const r=await tree.appendOriginal(body,'init:'+p.id+':'+key,true);p.imported[key]=r.eventId;put(p);}return p.imported[key];};
  const identityBody=profileText(p.identity),identitySource=await save('identity',identityBody),nodes=[{path:'identity/companion.md',title:'初始身份：'+p.identity.name,text:identityBody,topic:'身份/起点',sourceIds:[identitySource]}];
  for(const doc of p.documents.filter(d=>d.kind!=='owner_words'&&p.preview.items.some(i=>i.documentId===d.id))){const eventId=await save(doc.id,doc.content);
   for(const item of p.preview.items.filter(i=>i.documentId===doc.id)){nodes.push({path:'imports/'+p.id+'-'+hash(item.chunkId).slice(0,12)+'.md',title:item.title,text:item.text,topic:item.topic,sourceIds:[eventId],provenance:{type:'manual-import',...item.source,transformation:item.transformation,notVerifiedExperience:true}});}
  }
  for(const item of p.preview.portrait?.items??[])await save('portrait:'+item.id,item.quote);
  const old=await tree.publishedProfile();
  const communicationPlanIds={...old.profile?.communicationPlanIds};
  if(p.preview.portrait){
   if(p.preview.portrait.items.length)communicationPlanIds[p.preview.portrait.scene]=p.id;
   else delete communicationPlanIds[p.preview.portrait.scene];
  }
  const profile={...(Object.keys(communicationPlanIds).length?{communicationPlanIds}:{}),id:p.profileId,fields:p.identity,sourceEventId:identitySource,origin:'owner-confirmed-initialization',modelProvider:null};
  if(!p.candidateId){const d=await tree.draftInitialization(nodes,p.baseSnapshotId,profile,{planId:p.id,previewHash:p.preview.hash});p.candidateId=d.candidateId;put(p);}
  const reviewed=await tree.review(p.candidateId);p.reviewId=reviewed.reviewId;put(p);
  const receipt=await tree.publish(reviewed.reviewId,p.baseGeneration,{action:'identity',taskId:p.id});p.receipt=receipt;put(p);return {status:'published',receipt,duplicate:false};
 }
 return {state,prepare,preview,publish,async advice(scene){return (await portrait(await tree.publishedProfile(),scene)).map(id=>styles[id][0]);}};
}
