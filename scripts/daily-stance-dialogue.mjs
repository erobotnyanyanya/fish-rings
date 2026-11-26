import assert from 'node:assert/strict';
import {generatePublicReply} from '../integrations/dsh/ordinary-reply.mjs';

const message=(role,text)=>({role,content:[{type:'text',text}]});
// One synthetic private conversation. Only the completed model answer from
// this session is admitted to the next turn as the companion's own words.
export async function dailyConversation(cases,call,completed){
 const history=[];
 for(const {id,workspace,system,surface,words} of cases){
  const current={role:'user',text:words};
  const chat=[message('system',system),...history.map(m=>message(m.role,m.text)),message('user',surface),message('user',words)];
  const answer=await generatePublicReply({workspace,publicDialogue:history,currentDialogue:[current]},chat,call);
  assert.ok(!answer.withheld&&answer.text?.trim(),'unverified daily reply: '+id);
  await completed({id,text:answer.text,refs:answer.decisionSources??[]});
  history.push(current,{role:'assistant',text:answer.text});
 }
}
