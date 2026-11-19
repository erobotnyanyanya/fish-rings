import {createHash} from 'node:crypto';
import {observedOriginal} from './observed-original.mjs';
import {experienceDetail,previewExperience,previewHeardPlan,confirmExperience} from './experience.mjs';
import {organizationPages} from './organization-model.mjs';
import {factStatus} from './fact-window.mjs';

const uncertain=/[?？]|要不要|要不然|或许|也许|没定|不确定|如果|假如|可能|考虑|要是|假设|例如|比如|举例|不要改|别改|不改|没有改|没改|不用改|不必改|不是要改|要改吗|的话|要不|另一件事|另一个计划|别人说|他说[：:“「]|她说[：:“「]|转述/;
export function changeKind(line){
 if(typeof line!=='string'||line.length>400||uncertain.test(line))return null;
 if(/(?:不是)(?:下|这|本)?(?:周|星期|礼拜)[一二三四五六日天][，, ]+(?:而)?是(?:下|这|本)?(?:周|星期|礼拜)[一二三四五六日天]/u.test(line))return 'correct';
 if(/(?:我)?(?:记错了|说错了|弄错了)|更正(?:一下)?[，,:： ]|纠正(?:一下)?[，,:： ]|(?:(?:时间|地点|日子)写错了)/u.test(line)&&/(?:应该|应为|其实|正确|而是|是|改为|改成).{1,100}/u.test(line))return 'correct';
 if(/(?:改到|挪到|推迟到|提前到|延期到|改成|改为|调整到)\s*(?:下下|这|下|本)?(?:周[一二三四五六日天末]|星期[一二三四五六日天]|礼拜[一二三四五六日天]|明天|后天|今天|下月|\d{1,4}[月日号点时:/-]|(?:早|中|晚)上|下午|上午)/u.test(line))return 'reschedule';
 return null;
}
function plan(line){
 if(typeof line!=='string'||line.length>450||uncertain.test(line)||changeKind(line)||/取消|已经结束|不打算|不计划|不去了|没打算|原本.*但是|本来.*但是/.test(line))return false;
 return /(?:约好|约定|原定|定在|计划|打算|安排在|说好).{1,110}/u.test(line)||/(?:周[一二三四五六日天末]|明天|后天|星期[一二三四五六日天]).{0,14}(?:去|一起|参加|看展|开会|拍照|见面|打球|聚餐|排练|培训|取件).{0,80}/u.test(line);
}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const need=()=>{throw Error('ordinary_change_stale');};
const limit=12;
export function createConversationChanges(tree,db,binding){
 db.exec('CREATE TABLE IF NOT EXISTS ordinary_change_reviews(receipt TEXT PRIMARY KEY,candidate TEXT NOT NULL,choice TEXT NOT NULL,published TEXT)');
 async function bound(channel){
  const b=await binding(channel);
  if(b.audience?.kind!=='private'||b.audience.key!=='local-owner')need();
  return b.hash;
 }
 async function heard(channel,id){
  const row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(id);
  if(!row)return null;
  const ob=await observedOriginal(tree,binding,channel,id,JSON.parse(row.data));
  if(!ob||ob.turn.synthetic||ob.turn.assistantKind!=='recorder_ack'||ob.turn.dialogue.length!==2||ob.turn.dialogue[0].role!=='user')return null;
  const unit=organizationPages(ob.source)[0]?.units[0];
  if(!unit||unit.speaker!=='user'||unit.text!==ob.turn.dialogue[0].text)return null;
  return {sourceId:ob.source.eventId,ref:unit.ref,start:0,quote:unit.text,speaker:'user'};
 }
 async function catalog(){
  return tree.run(()=>{const row=tree.latest();if(!row)return {base:null,nodes:[]};
   return {base:row.snapshot_id,nodes:tree.manifest(row,{allFiles:false}).nodes};});
 }
 async function publishedQuote(base,n,channel){
  if(!factStatus(n.validity,tree.clock()).current)return null;
  // Observations from a different conversation never become options through a publication.
  for(const id of n.sourceIds){
   let src;try{src=await tree.original(id);}catch(e){if(e.message==='source_unavailable')return null;throw e;}
   if(src.corrected)return null;
   let doc;try{doc=JSON.parse(src.text);}catch{continue;}
   if(doc?.format==='dsh-observed-turn-v1'){
    const key=digest({channel,turnKey:doc.turnKey});
    if(doc.channel!==channel||!(await heard(channel,key)))return null;
   }
  }
  let detail;try{detail=await experienceDetail(tree,{snapshotId:base,path:n.path});}catch(e){if(e.message==='experience_missing')return null;throw e;}
  return detail.current.quotes.find(q=>q.speaker!=='assistant'&&(n.experienceSource?q.sourceId===n.experienceSource:plan(q.quote)))??null;
 }
 async function propose({channel,line}){
  const kind=changeKind(line);if(!kind)return null;
  const bindingHash=await bound(channel),head=await tree.head(),{base,nodes}=await catalog(),options=[],labels=[],cited=new Set();
  const covered=new Set(nodes.flatMap(n=>n.sourceIds));
  const recent=db.prepare("SELECT id FROM companion_evaluations WHERE json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 33").all(channel);
  let overflow=recent.length>32;
  for(const row of recent.slice(0,32)){
   const q=await heard(channel,row.id);
   if(q&&!covered.has(q.sourceId)&&plan(q.quote)){options.push({job:row.id});labels.push(q.quote);cited.add(q.sourceId);}
   if(options.length===limit){overflow=true;break;}
  }
  const leaves=nodes.filter(n=>n.path!=='identity/companion.md'&&n.provenance?.kind!=='role_card'&&(n.experienceSource||plan(n.text)||plan(n.title)));
  if(leaves.length>32)overflow=true;
  for(const n of leaves.slice(0,32)){
   if(options.length===limit){overflow=true;break;}
   const q=await publishedQuote(base,n,channel);
   if(q){options.push({path:n.path});labels.push(n.experienceSource?n.title:q.quote);for(const id of n.sourceIds)cited.add(id);}
  }
  if(head!==await tree.head()||base!==((await tree.current())?.snapshotId??null))need();
  return {hint:{kind,bindingHash,head,base,options,overflow,lineHash:digest(line)},labels,cited:[...cited]};
 }
 async function review({channel,receipt,hint,jobId,choice,selectedCandidate,candidateId,confirm}){
  if(!hint||hint.bindingHash!==await bound(channel))need();
  const saved=db.prepare('SELECT * FROM ordinary_change_reviews WHERE receipt=?').get(receipt);
  if(confirm===true&&saved?.candidate===candidateId){
   if(saved.published)return JSON.parse(saved.published);
   // Publication and the UI receipt live in separate databases. Recover a committed save after a restart.
   const committed=await tree.run(()=>tree.db.prepare("SELECT snapshot_id AS snapshotId,generation FROM publications WHERE json_extract(publication_info,'$.action')='experience' AND json_extract(publication_info,'$.taskId')=?").get(candidateId));
   if(committed){db.prepare('UPDATE ordinary_change_reviews SET published=? WHERE receipt=?').run(JSON.stringify(committed),receipt);return committed;}
  }
  if(saved?.published&&choice===undefined&&confirm!==true)return {published:true,publication:JSON.parse(saved.published)};
  if(hint.head!==await tree.head()||hint.base!==((await tree.current())?.snapshotId??null))need();
  const now=await heard(channel,jobId);
  if(!now||digest(now.quote)!==hint.lineHash||changeKind(now.quote)!==hint.kind)need();
  const {nodes}=await catalog(),options=[];
  for(const [i,ref] of hint.options.entries()){
   const n=ref.path&&nodes.find(n=>n.path===ref.path);
   const q=ref.job?await heard(channel,ref.job):n&&await publishedQuote(hint.base,n,channel);
   if(!q)need();
   options.push({choice:i,title:n?.title??q.quote,quote:q});
  }
  if(hint.head!==await tree.head()||hint.bindingHash!==await bound(channel))need();
  if(choice===undefined&&confirm!==true)return {kind:hint.kind,options,now,overflow:hint.overflow,published:!!saved?.published};
  if(saved?.published)need();
  if(confirm===true){
   if(!saved||saved.candidate!==candidateId||!options[Number(saved.choice)])need();
   const result=await confirmExperience(tree,{candidateId,confirm:true});
   db.prepare('UPDATE ordinary_change_reviews SET published=? WHERE receipt=? AND candidate=?').run(JSON.stringify(result),receipt,candidateId);
   return result;
  }
  if(!Number.isInteger(choice)||!options[choice])need();
  const ref=hint.options[choice],old=options[choice];
  if(selectedCandidate){
   if(saved?.candidate!==selectedCandidate||Number(saved.choice)!==choice)need();
   return {candidateId:selectedCandidate,kind:hint.kind,before:old.quote,after:now};
  }
  const topic=old.title.split(' · ')[0].replace(/(?:下下|这|下|本)?(?:周[一二三四五六日天末]|星期[一二三四五六日天]|礼拜[一二三四五六日天]|今天|明天|后天)|(?:我原定|我计划|我们计划)|[。！]$/gu,'').trim();
  const title=((topic||'原计划')+' · '+now.quote).slice(0,120);
  const req={baseSnapshotId:hint.base,kind:hint.kind,paths:ref.path?[ref.path]:[],outputs:[{...now,title}]};
  const draft=ref.job?await previewHeardPlan(tree,req,old.quote):await previewExperience(tree,req);
  db.prepare('INSERT INTO ordinary_change_reviews VALUES(?,?,?,NULL) ON CONFLICT(receipt) DO UPDATE SET candidate=excluded.candidate,choice=excluded.choice WHERE published IS NULL').run(receipt,draft.candidateId,String(choice));
  return {candidateId:draft.candidateId,kind:hint.kind,before:old.quote,after:now};
 }
 return {propose,review};
}
