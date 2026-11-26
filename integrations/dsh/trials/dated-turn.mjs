import assert from 'node:assert/strict';
import {createUserMessage} from '@deepseek-ai/dsh-llm';

export async function ordinaryTurn(ctx,ordinary,id,line){
 const agent=ctx.agents.get(id);
 agent.send(createUserMessage({content:[{type:'text',text:line}],source:{kind:'user'}}),'next-turn',true);
 await agent.whenIdle();
 const receipt=ordinary.inspect({id:ordinary.state().recent[0].id});
 assert.equal(receipt.sessionId,id);assert.equal(receipt.status,'recorded',receipt.error);
 const [job]=await ordinary.waitEvaluations({sessionId:id});
 const msg=agent.session.deriveMessages().findLast(m=>m.role==='assistant');
 const reply=msg.content.filter(b=>b.type==='text').map(b=>b.text).join('');
 return {job,receipt,reply,source:msg.source};
}
