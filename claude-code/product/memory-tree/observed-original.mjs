import {createHash} from 'node:crypto';

// Only the local evaluator can attest that an archived source came from this chat.
export async function observedOriginal(tree,binding,channel,evaluationId,job){
 if(!job.sourceId||job.channel!==channel||!['completed','no_change'].includes(job.status))return null;
 const key=createHash('sha256').update(JSON.stringify({channel,turnKey:job.turnKey})).digest('hex');
 if(key!==evaluationId||job.bindingHash!==(await binding(channel)).hash)return null;
 let source;
 try{source=await tree.original(job.sourceId);}catch(e){if(e.message!=='source_unavailable')throw e;return null;}
 if(source.corrected)return null;
 let turn;try{turn=JSON.parse(source.text);}catch{return null;}
 if(turn?.format!=='dsh-observed-turn-v1'||turn.channel!==channel||turn.turnKey!==job.turnKey||
  turn.participant!==job.input?.participant||!Array.isArray(turn.dialogue)||turn.assistantKind!==job.input?.assistantKind||
  JSON.stringify(turn.dialogue)!==JSON.stringify(job.input.dialogue))return null;
 return {source,turn};
}
