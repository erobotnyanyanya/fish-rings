import {createHash} from 'node:crypto';

// A file can contain a copy of a real dialogue envelope. Its own archive ID
// must also have a matching local capture before a speaker can be attributed.
export function attributeDialogue(db,source){
 if(!source.text.includes('dsh-observed-turn-v1'))return source;
 let turn;try{turn=JSON.parse(source.text);}catch{return source;}
 if(turn?.format!=='dsh-observed-turn-v1')return source;
 let verified=false;
 if(!source.corrected&&typeof turn.channel==='string'&&typeof turn.turnKey==='string'&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='companion_evaluations'").get()){
  const key=createHash('sha256').update(JSON.stringify({channel:turn.channel,turnKey:turn.turnKey})).digest('hex');
  const row=db.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(key);
  if(row){const job=JSON.parse(row.data);verified=job.sourceId===source.eventId&&['completed','no_change'].includes(job.status)&&job.channel===turn.channel&&job.turnKey===turn.turnKey&&
   job.createdAt===turn.capturedAt&&job.input?.synthetic===turn.synthetic&&job.input.assistantKind===turn.assistantKind&&job.input.participant===turn.participant&&JSON.stringify(job.input.dialogue)===JSON.stringify(turn.dialogue);}
 }
 return {...source,reportedDialogue:!verified};
}

// Only the local evaluator can attest that an archived source came from this chat.
export async function observedOriginal(tree,binding,channel,evaluationId,job,{captured=false}={}){
 if(!job.sourceId||job.channel!==channel||(!captured&&!['completed','no_change'].includes(job.status)))return null;
 const key=createHash('sha256').update(JSON.stringify({channel,turnKey:job.turnKey})).digest('hex');
 if(key!==evaluationId||job.bindingHash!==(await binding(channel)).hash)return null;
 let source;
 try{source=await tree.original(job.sourceId);}catch(e){if(e.message!=='source_unavailable')throw e;return null;}
 if(source.corrected)return null;
 let turn;try{turn=JSON.parse(source.text);}catch{return null;}
 if(captured&&(job.mode==='qq-owner-model'||turn?.capturedAt!==job.createdAt||turn?.synthetic!==false||job.input?.synthetic!==false))return null;
 if(turn?.format!=='dsh-observed-turn-v1'||turn.channel!==channel||turn.turnKey!==job.turnKey||
  turn.participant!==job.input?.participant||!Array.isArray(turn.dialogue)||turn.assistantKind!==job.input?.assistantKind||
  JSON.stringify(turn.dialogue)!==JSON.stringify(job.input.dialogue))return null;
 return {source,turn};
}
