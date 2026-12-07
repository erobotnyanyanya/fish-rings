import type Database from 'better-sqlite3';
import {planMatch} from '../../claude-code/product/memory-tree/plan-language.js';
type TextRow={data:string};
type Candidate={id:string;channel:string;line:string};
type RecordedInput={id:string;role:string;source?:{kind:string};content:{type:string;text?:string}[]};
type Capture={status:string;jobId?:string;workspace:string;request?:{
 channel:string;turnKey:string;input?:{assistantKind:string;rehearsal:string;dialogue:{role:string;text:string}[]}
}};
type Receipt={status:string;workspace:string;enabled:boolean;rehearsal:string;userIds:string[];generated?:boolean;modelReply?:string;datedCorrection?:boolean;ownerTimeline?:{family?:string;items:{sourceId:string}[]};wire?:{messages:RecordedInput[]}};

// Look only at enrolled recorder turns. The general DSH session store is never opened here.
export function ownerPlanHistory(db:Database.Database,looksLikePlan:(line:string)=>boolean){
 const active="b.workspace='own' AND b.enabled=1 AND NOT EXISTS(SELECT 1 FROM archived_bindings a WHERE a.id=b.id) AND NOT EXISTS(SELECT 1 FROM stopped_chat_sessions s WHERE s.id=b.id)";
 const allowed=db.prepare('SELECT 1 FROM bindings b WHERE b.id=? AND '+active);
 const search=db.prepare<[string,number],Candidate & {cursor:number;previous:string|null}>(`SELECT t.rowid AS cursor,t.id,t.session_id AS channel,
  json_extract(t.data,'$.request.previousPrivateTurnKey') AS previous,
  json_extract(t.data,'$.request.input.dialogue[0].text') AS line
  FROM ordinary_completed_turns t JOIN bindings b ON b.id=t.session_id
  WHERE t.session_id IN (SELECT value FROM json_each(?)) AND ${active}
   AND json_extract(t.data,'$.workspace')='own'
   AND json_extract(t.data,'$.status') IN ('accepted','pending')
   AND json_extract(t.data,'$.request.input.assistantKind')='recorder_ack'
  AND t.rowid<? ORDER BY t.rowid DESC LIMIT 256`);
 const turn=db.prepare<[string,string],TextRow>('SELECT t.data FROM ordinary_completed_turns t JOIN bindings b ON b.id=t.session_id WHERE t.id=? AND t.session_id=? AND '+active);
 const receipt=db.prepare<[string,string],TextRow>('SELECT data FROM receipts WHERE id=? AND session_id=? ORDER BY seq DESC LIMIT 1');
 function attests(channel:string,key:string,job:string,allowModel=false){
  const row=turn.get(key,channel);if(!row)return false;
  const t:Capture=JSON.parse(row.data),req=t.request;
  if(t.status!=='accepted'||t.jobId!==job||t.workspace!=='own'||req?.channel!==channel||req.turnKey!==key||
   !req.input||req.input.rehearsal!=='none'||req.input.dialogue?.length!==2)return false;
  const r=receipt.get(key.split(':').at(-1)??'',channel);if(!r)return false;
  const f:Receipt=JSON.parse(r.data),user=f.wire?.messages?.findLast(m=>m.id===f.userIds?.at(-1));
  const recordedKind=req.input.assistantKind==='recorder_ack'&&!f.generated ||
   allowModel&&req.input.assistantKind==='model_reply'&&f.generated===true&&f.modelReply===req.input.dialogue[1].text;
  return recordedKind&&f.status==='recorded'&&f.workspace==='own'&&f.enabled&&f.rehearsal==='none'&&user?.role==='user'&&user.source?.kind==='user'&&
   req.input.dialogue[0].role==='user'&&req.input.dialogue[1].role==='assistant'&&
   user.content.every(b=>b.type==='text')&&user.content.map(b=>b.text).join('\n')===req.input.dialogue[0].text;
 }
 async function find(peers:string[],cues:string[],includeUnmatched=false){
  const sessions=JSON.stringify(peers), matches:{id:string;channel:string;score:number;contextKey?:string;trail?:string[];weak?:boolean}[]=[];
  const adjacent=new Map<string,{key:string;channel:string;score:number;trail:string[]}>();
  let weakCount=0,sawPlan=false,disconnected=false;
  let before=Number.MAX_SAFE_INTEGER;
  while(peers.length){
   const rows=search.all(sessions,before);
   for(const row of rows){
    if(typeof row.line!=='string')continue;
    const score=planMatch(row.line,cues),context=adjacent.get(row.id);
    adjacent.delete(row.id);
    if(looksLikePlan(row.line)){
     sawPlan=true;
     if(!cues.length||score>0)matches.push({id:row.id,channel:row.channel,score});
     else if(context?.channel===row.channel)matches.push({id:row.id,channel:row.channel,score:context.score,contextKey:context.key,trail:context.trail});
     else if(includeUnmatched&&weakCount<64){matches.push({id:row.id,channel:row.channel,score:0,weak:true});weakCount++;}
    }else if(score&&row.previous&&/^(?:那次|那一回|那个计划|那天我们|我记得那次|我之前说的那次|我说的那一回|我说的那次|上次那个|上次那件|还是上次|结果|后来因为)/u.test(row.line)&&!/[?？“「]|他说|她说|另外|另一件|不过话说/u.test(row.line)){
     adjacent.set(row.previous,{key:row.id,channel:row.channel,score,trail:[]});
    }else if(context?.channel===row.channel&&row.previous&&context.trail.length<5&&/^(?:嗯[嗯，。！ ]*$|好[的。，！ ]*$|是的[。！ ]*$|没错[。！ ]*$|那次|那个计划|接着刚才|我再补充|我记得那次|我之前说的那次|我说的那一回|我当时|还是那件事)/u.test(row.line)&&!/[?？“「]|另|他说|她说|新计划|新话题|不过/u.test(row.line)){
     adjacent.set(row.previous,{...context,trail:[row.id,...context.trail]});
    }else if(score)disconnected=true;
   }
   if(rows.length<256)break;
   before=rows[rows.length-1].cursor;
   await new Promise<void>(resolve=>setImmediate(resolve));
  }
  const found=matches.sort((a,b)=>b.score-a.score);
  return Object.assign(found,{sawPlan,disconnected});
 }
 const findLines=db.prepare<[string,number],Candidate & {cursor:number}>(`SELECT t.rowid AS cursor,t.id,t.session_id AS channel,
   json_extract(t.data,'$.request.input.dialogue[0].text') AS line FROM ordinary_completed_turns t
   JOIN bindings b ON b.id=t.session_id WHERE t.session_id IN (SELECT value FROM json_each(?)) AND t.rowid<?
   AND ${active} AND json_extract(t.data,'$.workspace')='own' AND json_extract(t.data,'$.status')='accepted'
   AND json_extract(t.data,'$.request.input.assistantKind')='recorder_ack' ORDER BY t.rowid DESC LIMIT 41`);
 function phrasePage(peers:string[],query:string,before:number){
  const rows=findLines.all(JSON.stringify(peers),before),window=rows.slice(0,40);
  return {items:window.filter(row=>typeof row.line==='string'&&row.line.includes(query)).map(({id,channel})=>({id,channel})),
    next:rows.length>40?window[39].cursor:null};
 }
 function datedWitnesses(channel:string,key:string){
  const row=receipt.get(key.split(':').at(-1)??'',channel);
  if(!row)return;
  const f:Receipt=JSON.parse(row.data);
  if(f.datedCorrection&&f.ownerTimeline?.family==='event'&&f.ownerTimeline.items.length===2)return f.ownerTimeline.items.map(item=>item.sourceId);
 }
 return {phrasePage,active:(channel:string)=>!!allowed.get(channel),attests,find,datedWitnesses};
}
