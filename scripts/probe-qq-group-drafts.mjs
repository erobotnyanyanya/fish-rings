import {readFileSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const name = 'fish-rings-qq-synthetic-draft-bench';
export const inject = ['llm'];
export function apply(ctx, config) {
  let bridge;
  const file = name => join(config.output, name);
  const save = (name,data,flag='wx') => writeFileSync(file(name),JSON.stringify(data,null,2),{flag});
  const timer = setTimeout(() => run().catch(() => save('draft-error.json',{error:'draft_bench_failed'})), 1500);
  ctx.effect(() => async () => { clearTimeout(timer); await bridge?.close(); });
  async function run() {
    const overlap=config.overlapDrafts===true;
    const fixture = readFileSync(new URL(overlap?'./fixtures/qq-group-overlap.json':'./fixtures/qq-group-conversations.json',import.meta.url));
    const hash = createHash('sha256').update(fixture).digest('hex');
    // This one-shot probe has no QQ transport and accepts only the checked-in synthetic conversations.
    const approvedHash=overlap?'5c97e3ef04a5cdbac9e327f159b7859a0b0918eb6a40e19423b1d07e1451d6d3':'b62622ed47553d595ba096c9712b4879bcbc80715c416240adcb55ad02c5546c';
    if(hash!==approvedHash || config.syntheticLowDrafts!==true) throw Error('test fixture required');
    const turns = JSON.parse(fixture), gate = JSON.parse(readFileSync(file(overlap?'overlap.json':'gate.json')));
    if(gate.fixtureSha256!==hash || gate.failed.length || gate.duplicateAfterReconnect || gate.wrongRoom ||
       gate.results.length!==turns.length || !gate.results.every((r,i)=>r.pass && r.id===turns[i].id)) throw Error('offline gate required');
    // Freeze four reply opportunities, including a question asking for a place.
    const sampleIds=config.extraOverlaps===true?[8270,8280]:[8110,8130,8140,8150];
    const accepted = gate.results.filter(r=>r.sent.length===1 && (!overlap||sampleIds.includes(r.id)));
    if(accepted.length!==(overlap?sampleIds.length:8)) throw Error('unexpected dispatch count');
    const ledger = {hash,attempts:[]};
    save('draft-ledger.json',ledger);
    const {startBridge} = await import(pathToFileURL(config.bridgeFile));
    bridge = await startBridge(ctx.llm,{listen:false,port:0,pairCode:randomBytes(32).toString('hex'),timeoutMs:35000});
    const {groupDraftMessages}=await import(new URL('../../dist/plugin/integrations/dsh/group-plan-recorder.js',pathToFileURL(config.bridgeFile)));
    const results=[];
    for(const r of accepted) {
      const current = turns.find(t=>t.id===r.id);
      const quotes = r.refs.map(id=>{
        if(overlap){
          if(id!==current.id-1||!r.sources.includes(id)||r.room!==current.room)throw Error('invalid overlap original');
          return current.plan;
        }
        const origin=turns.find(t=>t.id===id);
        if(!origin || origin.room!==current.room || origin.id>=current.id || !r.sources.includes(id)) throw Error('invalid original');
        return origin.text;
      });
      const messages=groupDraftMessages(r.actual,overlap?current.question:current.text,quotes);
      const attemptId=randomUUID();
      ledger.attempts.push({id:r.id,attemptId});save('draft-ledger.json',ledger,'w');
      const res=await bridge.call({attemptId,provider:'deepseek-official',model:'deepseek-flash',reasoningEffort:'low',maxTokens:256,messages,tools:[]});
      const route={provider:res.route?.provider,model:res.route?.model,reasoningEffort:res.route?.reasoningEffort};
      results.push({id:r.id,ok:res.ok,code:res.code,route,text:res.text,timing:res.timing,usage:res.usage});
      save('draft-'+r.id+'.json',results.at(-1));
      if(!res.ok || route.reasoningEffort!=='low') break;
    }
    save('draft-results.json',{fixtureSha256:hash,results});
    await bridge.close();bridge=null;
  }
}
