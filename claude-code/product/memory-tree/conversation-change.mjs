import {datedPhotoRecall, datedRequest} from './dated-recall.mjs';
import {createHash} from 'node:crypto';
import {clarifyTraditionLookback,sharedMoments,traditionLookback,traditionTopic} from './shared-moments.mjs';
import {calendarDay} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {observedOriginal} from './observed-original.mjs';
import {historySubject} from '../../../dist/plugin/claude-code/product/memory-tree/recall-reading.js';
import {experienceDetail,previewExperience,previewHeardPlan,confirmExperience} from './experience.mjs';
import {organizationPages} from './organization-model.mjs';
import {rankLocalPlans} from './local-perception.mjs';
import {factStatus} from './fact-window.mjs';

import {looksBack,planIntent,planCues,planMatch,planLine,ownerPlanLine,freshPlan,matchingOwner,ownerPeers,recallGap,recallGapText,unmarkedPlan} from '../../../dist/plugin/claude-code/product/memory-tree/plan-language.js';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const need=()=>{throw Error('ordinary_change_stale');};
const limit=12;
export function createConversationChanges(tree,db,binding,ownerPlans=null,invite){
 db.exec('CREATE TABLE IF NOT EXISTS ordinary_change_reviews(receipt TEXT PRIMARY KEY,candidate TEXT NOT NULL,choice TEXT NOT NULL,published TEXT)');
 async function bound(channel){
  const b=await binding(channel);
  if(b.audience?.kind!=='private'||b.audience.key!=='local-owner')need();
  return b.hash;
 }
 // Both ends must still belong to this owner and this companion at every read.
 async function sameOwner(current,origin){
  if(!ownerPlans?.active(current)||!ownerPlans.active(origin))return false;
  const a=await binding(current),b=await binding(origin);
  return matchingOwner(a,b);
 }
 async function heard(channel,id,viewer=channel,allowModel=false){
  const row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(id);
  if(!row)return null;
  const job=JSON.parse(row.data),across=viewer!==channel;
  if((across||allowModel)&&(!(await sameOwner(viewer,channel))||!ownerPlans.attests(channel,job.turnKey,id,allowModel)))return null;
  const ob=await observedOriginal(tree,binding,channel,id,job,{captured:allowModel});
  if(!ob||ob.turn.participant||ob.turn.synthetic||!(ob.turn.assistantKind==='recorder_ack'||allowModel&&ob.turn.assistantKind==='model_reply')||ob.turn.dialogue.length!==2||ob.turn.dialogue[0].role!=='user')return null;
  const unit=organizationPages(ob.source)[0]?.units[0];
  if(!unit||unit.speaker!=='user'||unit.text!==ob.turn.dialogue[0].text)return null;
  return {sourceId:ob.source.eventId,ref:unit.ref,start:0,quote:unit.text,speaker:'user',observedAt:job.observedAt??job.createdAt,...(across?{otherChat:true}:{})};
 }
 async function datedRecall({channel,line,at,correctionSource,review=false}){
  let request=datedRequest(line,review?at-86400000:at);
  if(!ownerPlans?.active(channel)||!request)return null;
  if(review)request={...request,kind:'question'};
  const head=await tree.head(),who=await binding(channel);
  if(!matchingOwner(who,who))return null;
  const peers=JSON.stringify([channel,...ownerPeers(db,channel,who)]);
  const result=await datedPhotoRecall({line,at,correctionSource,request,
   list:(from,until)=>db.prepare(`SELECT id,json_extract(data,'$.channel') AS channel,json_extract(data,'$.turnKey') AS turnKey FROM companion_evaluations
    WHERE json_extract(data,'$.channel') IN (SELECT value FROM json_each(?))
    AND json_extract(data,'$.createdAt')>=? AND json_extract(data,'$.createdAt')<?
    ORDER BY json_extract(data,'$.createdAt') DESC,rowid DESC LIMIT 129`).all(peers,from,until),
   read:async candidate=>{
    if(!await sameOwner(channel,candidate.channel))return null;
    await ownerPlans.settle(candidate.channel,candidate.turnKey,{originalOnly:true});
    if(!ownerPlans.attests(candidate.channel,candidate.turnKey,candidate.id,true))return null;
    const original=await heard(candidate.channel,candidate.id,channel,true);
    const witnessIds=request.family==='event'&&ownerPlans.datedWitnesses(candidate.channel,candidate.turnKey);
    return original&&{...original,channel:candidate.channel,...(witnessIds?{witnessIds}:{})};
   }
  });
  if(head!==await tree.head()||(await binding(channel)).hash!==who.hash||!ownerPlans.active(channel))need();
  return result;
 }
 const moments=ownerPlans&&sharedMoments(db,{original:(channel,job,viewer)=>heard(channel,job,viewer,true),allows:sameOwner,invite});
 async function momentSave(input){
  if(!moments)need();
  return moments.save(input);
 }
 async function momentList({channel,id}){
  if(!moments)return {items:[]};
  const who=await binding(channel);
  return moments.list({channel,id,peers:[channel,...ownerPeers(db,channel,who)]});
 }
 async function momentInvite(input){
  if(!moments)need();
  return moments.invitePartner(input);
 }
 async function momentQuestion(input){
  if(!moments)need();
  return moments.futureQuestion(input);
 }
 async function traditionAction(input){
  if(!moments)need();
  return moments.traditionAction(input);
 }
 async function traditionCue({channel,line,at=Date.now(),clarificationOf}){
  if(!moments||typeof line!=='string'||line.length>240)return null;
  const request=clarifyTraditionLookback(clarificationOf,line)??traditionLookback(line,at);
  if(!request&&(/不想|不必|不再|先别|停止|暂停|跳过|先不|没心情/u.test(line)||!/[？?]|想|聊|分享|推荐|给你|一起/u.test(line)))return null;
  const who=await binding(channel);
  const peers=[channel,...ownerPeers(db,channel,who)];
  if(request)return moments.recalledChoice(channel,peers,request);
  const {items}=await moments.list({channel,peers,activeTraditions:true});
  const named=items.filter(item=>line.includes(item.tradition.activity));
  const matches=named.length?named:items.filter(item=>traditionTopic(item.tradition.activity,line));
  if(matches.length!==1)return null;
  const {id,owner,tradition}=matches[0],last=tradition.events[0];
  if(!named.length&&last?.action==='skip'&&calendarDay(last.at)===calendarDay(Date.now()))return null;
  return {momentId:id,sourceId:owner.sourceId,activity:tradition.activity,choice:tradition.choice.quote,
   attempt:tradition.choice.attempt,lastEventId:last?.id??null,
   occasions:tradition.events.filter(e=>e.action==='join'||e.action==='skip').slice(0,2).map(({action,note,at})=>({action,note,at}))};
 }
 async function catalog(){
  return tree.run(()=>{const row=tree.latest();if(!row)return {base:null,nodes:[]};
   return {base:row.snapshot_id,nodes:tree.manifest(row,{allFiles:false}).nodes};});
 }
 async function publishedQuote(base,n,channel,across=false){
  if(!factStatus(n.validity,tree.clock()).current)return null;
  // Check inherited observations, including the old plan after a cross-chat correction.
  const checked=new Map();
  for(const id of n.sourceIds){
   const owner=db.prepare("SELECT id,json_extract(data,'$.channel') AS channel FROM companion_evaluations WHERE json_extract(data,'$.sourceId')=? LIMIT 1").get(id);
   if(owner){
    const q=await heard(owner.channel,owner.id,channel);
    if(!q||q.sourceId!==id)return null;
    checked.set(id,q);
   }else{
    if(across)return null;
    let src;try{src=await tree.original(id);}catch(e){if(e.message==='source_unavailable')return null;throw e;}
    if(src.corrected)return null;
    let doc;try{doc=JSON.parse(src.text);}catch{continue;}
    if(doc?.format==='dsh-observed-turn-v1')return null;
   }
  }
  if(!across&&checked.size&&[...checked.values()].every(q=>q.otherChat))return null;
  let detail;try{detail=await experienceDetail(tree,{snapshotId:base,path:n.path});}catch(e){if(e.message==='experience_missing')return null;throw e;}
  const q=detail.current.quotes.find(q=>q.speaker!=='assistant'&&(n.experienceSource?q.sourceId===n.experienceSource:planLine(q.quote)));
  return q?{...checked.get(q.sourceId),...q}:null;
 }
 async function propose({channel,line}){
  const kind=planIntent(line);if(!kind)return null;
  const bindingHash=await bound(channel),head=await tree.head(),{base,nodes}=await catalog(),options=[],labels=[],cited=new Set();
  const covered=new Set(nodes.flatMap(n=>n.sourceIds));
  const recent=db.prepare("SELECT id FROM companion_evaluations WHERE json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 33").all(channel);
  const across=!!ownerPlans&&(looksBack(line)||kind==='recall'||/(?:上次|那次|之前|去年|几个月前)/u.test(line));
  const cues=looksBack(line)||kind==='recall'||across?planCues(line):[];
  let overflow=!across&&recent.length>32,scan={sawPlan:false,disconnected:false,strong:0};
  for(const row of across?[]:recent.slice(0,32)){
   const q=await heard(channel,row.id);
   if(q&&!covered.has(q.sourceId)&&planLine(q.quote)&&(!cues.length||planMatch(q.quote,cues)>0)){options.push({job:row.id});labels.push(q.quote);cited.add(q.sourceId);}
   if(options.length===limit){overflow=true;break;}
  }
  if(across){
   const who=await binding(channel);
   const peers=matchingOwner(who,who)?[channel,...ownerPeers(db,channel,who)]:[];
   const model=process.env.FISH_RINGS_RECALL_MODEL, candidates=await ownerPlans.find(peers,cues,!!model),weak=[];
   scan={sawPlan:!!candidates.sawPlan,disconnected:!!candidates.disconnected,strong:candidates.filter(c=>!c.weak).length};
   for(const {channel:origin,id:key,contextKey,trail,weak:isWeak} of candidates){
    await ownerPlans.settle(origin,key);
    const job=digest({channel:origin,turnKey:key}),q=await heard(origin,job,channel);
    if(!q||covered.has(q.sourceId)||cited.has(q.sourceId)||!ownerPlans.attests(origin,key,job)||!ownerPlanLine(q.quote))continue;
    const ref=origin===channel?{job}:{job,origin};let context=null;
    if(isWeak){weak.push({ref,q});continue;}
    if(trail?.length){
     const jobs=[],quotes=[];
     for(const k of trail){
      await ownerPlans.settle(origin,k);
      const j=digest({channel:origin,turnKey:k});
      const quote=ownerPlans.attests(origin,k,j)&&await heard(origin,j,channel);
      if(!quote)break;jobs.push(j);quotes.push(quote);
     }
     if(jobs.length!==trail.length)continue;ref.trail=jobs;for(const quote of quotes)cited.add(quote.sourceId);
    }
    if(contextKey){
     await ownerPlans.settle(origin,contextKey);
     ref.contextJob=digest({channel:origin,turnKey:contextKey});
     if(!ownerPlans.attests(origin,contextKey,ref.contextJob))continue;
     context=await heard(origin,ref.contextJob,channel);
     if(!context||!planMatch(context.quote,cues))continue;
    }
    if(options.length>=limit){overflow=true;break;}
    options.push(ref);labels.push((origin===channel?'':'另一段自己的聊天 · ')+q.quote+(context?'（随后说：'+context.quote+'）':''));
    cited.add(q.sourceId);if(context)cited.add(context.sourceId);
   }
   if(weak.length&&options.length<limit){
    let scores=[];try{scores=await rankLocalPlans(model,cues.length?cues.join(' '):line,weak.map(x=>x.q.quote));}catch{}
    const floor=model.split(':')[0]==='embeddinggemma'?0.32:0.68;
    const ranked=weak.map((x,i)=>({...x,score:scores[i]})).filter(x=>x.score>=floor).sort((a,b)=>b.score-a.score);
    for(const {ref,q} of ranked.filter(x=>x.score>=ranked[0].score-0.07).slice(0,3)){
     if(options.length===limit){overflow=true;break;}
     const current=await heard(ref.origin??channel,ref.job,channel);
     if(!current||current.sourceId!==q.sourceId)continue;
     options.push({...ref,semantic:true});labels.push('意思可能相近，待核对 · '+q.quote);cited.add(q.sourceId);
    }
   }
  }
  const leaves=nodes.filter(n=>n.path!=='identity/companion.md'&&n.provenance?.kind!=='role_card'&&(n.experienceSource||planLine(n.text)||planLine(n.title)));
  if(leaves.length>32)overflow=true;
  for(const n of leaves.slice(0,32)){
   if(options.length===limit){overflow=true;break;}
   const q=await publishedQuote(base,n,channel,across);
   if(q&&(!cues.length||planMatch(q.quote,cues)>0)){options.push({path:n.path});labels.push(n.experienceSource?n.title:q.quote);for(const id of n.sourceIds)cited.add(id);}
  }
  const gap=kind==='recall'?recallGap({cues:cues.length,matched:options.length,sawPlan:scan.sawPlan,disconnected:scan.disconnected,dropped:scan.strong>0&&!options.some(o=>o.job),published:leaves.some(n=>n.experienceSource||planLine(n.text)||planLine(n.title))}):null;
  if(head!==await tree.head()||base!==((await tree.current())?.snapshotId??null)||bindingHash!==await bound(channel))need();
  for(const ref of options)if(ref.origin&&!(await sameOwner(channel,ref.origin)))need();
  return {hint:{kind,bindingHash,head,base,options,overflow,across,lineHash:digest(line),gap},labels,cited:[...cited]};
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
  if(!now||digest(now.quote)!==hint.lineHash||planIntent(now.quote)!==hint.kind)need();
  const {nodes}=await catalog(),options=[];
  for(const [i,ref] of hint.options.entries()){
   const n=ref.path&&nodes.find(n=>n.path===ref.path);
   const q=ref.job?await heard(ref.origin??channel,ref.job,channel):n&&await publishedQuote(hint.base,n,channel,hint.across);
   if(!q)need();
   const context=ref.contextJob?await heard(ref.origin??channel,ref.contextJob,channel):null;
   if(ref.contextJob&&!context)need();
   const trail=[];for(const job of ref.trail??[]){const step=await heard(ref.origin??channel,job,channel);if(!step)need();trail.push(step);}
   options.push({choice:i,title:n?.title??q.quote,quote:q,...(context?{context}:{}),...(trail.length?{trail}:{}),...(ref.semantic?{reason:'意思接近，是否同一件事需要本人确认'}:{})});
  }
  if(hint.head!==await tree.head()||hint.bindingHash!==await bound(channel))need();
  if(choice===undefined&&confirm!==true)return {kind:hint.kind,options,now,overflow:hint.overflow,published:!!saved?.published,gap:hint.gap??null,gapText:recallGapText(hint.gap)};
  if(hint.kind==='recall'){
   if(confirm===true||!Number.isInteger(choice)||!options[choice])need();
   return {kind:'recall',before:options[choice].quote,context:options[choice].context,trail:options[choice].trail,after:now};
  }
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
 async function searchOwnerWords({channel,query,before=Number.MAX_SAFE_INTEGER}){
  if(typeof query!=='string'||!query.trim()||query.length>160||!Number.isSafeInteger(before)||before<1)throw Error('ordinary_invalid');
  const who=await binding(channel);
  if(!ownerPlans?.active(channel)||!matchingOwner(who,who))throw Error('source_unavailable');
  const head=await tree.head(),page=ownerPlans.phrasePage([channel,...ownerPeers(db,channel,who)],query.trim(),before),items=[];
  for(const hit of page.items){
   const jobId=digest({channel:hit.channel,turnKey:hit.id});
   const row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(jobId);
   if(!row||!await sameOwner(channel,hit.channel)||!ownerPlans.attests(hit.channel,hit.id,jobId))continue;
   const job=JSON.parse(row.data),checked=await observedOriginal(tree,binding,hit.channel,jobId,job);
   if(!checked||checked.turn.synthetic||checked.turn.participant)continue;
   const line=checked.turn.dialogue[0].text,offset=line.indexOf(query.trim());
   if(offset<0)continue;
   items.push({id:jobId,sourceId:checked.source.eventId,quote:line,observedAt:job.createdAt,otherChat:hit.channel!==channel});
  }
  if(head!==await tree.head()||(await binding(channel)).hash!==who.hash||!ownerPlans.active(channel))need();
  return {items,next:page.next};
 }
 async function ownerTimeline({channel,query}){
  const items=[],head=await tree.head(),seen=new Set();
  const anchor=db.prepare('SELECT data FROM companion_evaluations WHERE id=?');
  const following=db.prepare("SELECT id,data FROM companion_evaluations WHERE json_extract(data,'$.channel')=? AND json_extract(data,'$.previousPrivateTurnKey')=? LIMIT 2");
  let before,omittedContext=false;
  for(let page=0;page<4;page++){
   const result=await searchOwnerWords({channel,query,before});
   for(const line of result.items){
    if(seen.has(line.sourceId)||historySubject(line.quote))continue;
    const prior=JSON.parse(anchor.get(line.id).data);
    const next=following.all(prior.channel,prior.turnKey);
    if(next.length===1){
     const job=JSON.parse(next[0].data);
     if(!seen.has(job.sourceId)&&await sameOwner(channel,job.channel)&&ownerPlans.attests(job.channel,job.turnKey,next[0].id)){
      const checked=await observedOriginal(tree,binding,job.channel,next[0].id,job);
      const words=checked?.turn.dialogue[0]?.text;
      if(!checked?.turn.synthetic&&!checked?.turn.participant&&typeof words==='string'&&!words.includes(query)&&/^(?:不对|说错了|其实|后来|现在|已经|好多了|好些了)/u.test(words)){
       if(items.length>=3)omittedContext=true;
       else{
        items.push({sourceId:job.sourceId,observedAt:job.createdAt,otherChat:line.otherChat,start:0,quote:words.slice(0,300),nearby:true,after:line.sourceId});
        seen.add(job.sourceId);
       }
      }
     }
    }
    if(items.length===4)return finish(true);
    seen.add(line.sourceId);
    const offset=line.quote.indexOf(query),start=Math.max(0,offset-65);
    items.push({sourceId:line.sourceId,observedAt:line.observedAt,otherChat:line.otherChat,start,quote:line.quote.slice(start,start+300)});
   }
   before=result.next;
   if(!before)break;
  }
  return finish(!!before);
  async function finish(more){
   if(head!==await tree.head()||!ownerPlans.active(channel))need();
   return {items:items.reverse().sort((a,b)=>a.observedAt-b.observedAt),more:more||omittedContext};
  }
 }
 async function overlap({channel,line}){
  if(typeof line!=='string'||planIntent(line)||freshPlan(line)||looksBack(line)||!ownerPlanLine(line))return null;
  const cues=planCues(line);
  if(!cues.length)return null;
  const recent=db.prepare("SELECT id FROM companion_evaluations WHERE json_extract(data,'$.channel')=? ORDER BY rowid DESC LIMIT 33").all(channel);
  const quotes=[];
  for(const row of recent.slice(0,32)){
   const q=await heard(channel,row.id);
   if(q&&planLine(q.quote))quotes.push(q.quote);
  }
  const {nodes}=await catalog();
  for(const n of nodes.slice(0,32)){
   if(n.path==='identity/companion.md'||n.provenance?.kind==='role_card')continue;
   if(planLine(n.text))quotes.push(n.text);
   else if(planLine(n.title))quotes.push(n.title);
  }
  const text=unmarkedPlan(line,quotes);
  return text?{说明:text}:null;
 }
 return {propose,review,overlap,searchOwnerWords,ownerTimeline,datedRecall,momentSave,momentList,momentInvite,momentQuestion,traditionAction,traditionCue};
}
