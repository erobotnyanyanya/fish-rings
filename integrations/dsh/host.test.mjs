import test from 'node:test';
import assert from 'node:assert/strict';
import {receiveDsh,dshStatus} from './client.mjs';
import {loopVersion,supportedDshVersions} from './compatibility.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
test('isolated DSH callbacks preserve literal braces and markup; no interpolation or tool dispatch',async()=>{
 const text='{{time}} <script>literal only</script>',r=await receiveDsh(null,{parts:[{id:'literal',slot:'section',order:1,text}],conversation:[{role:'user',content:'current'}]});const actual=loopVersion(import.meta.resolve('@deepseek-ai/dsh-agent-loop'));
 assert.ok(supportedDshVersions.includes(actual));assert.equal(dshStatus().version,actual);assert.equal(r.hostVersion,actual);
 assert.equal(r.messages[0].text,text);assert.equal(r.checks.toolsEmpty,true);assert.equal(r.isolation.unexpectedIoAttempts,0);
});
test('invalid inputs do not dispatch the actual host',async()=>{await assert.rejects(receiveDsh(null,{parts:[],conversation:[]}),/dsh_invalid/);});
test('paired host evidence: clearing a persistent callback retains old memory, fresh request reconstruction removes it',async()=>{
 const {Context}=await import('@deepseek-ai/cordis'),llm=await import('@deepseek-ai/dsh-llm'),ctx=new Context(),calls=[];let memory='OLD-MEMORY-SYNTHETIC-ONLY';
 try{
  for(const [name,config]of [['llm',{}],['session',{}],['system-prompt',{includeHarnessIdentity:false,includeRuntimeContext:true,personaPrefix:''}],['tools',{}],['tool-executor-native',{}],['session-projection',{}],['agent',{}],['agent-loop',{agents:[]}]]){const p=await import('@deepseek-ai/dsh-'+name);await ctx.plugin(p.default??p,config);}
  class Capture extends llm.LlmAdapter{async *stream(options){calls.push(JSON.parse(JSON.stringify(options.messages)));yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'[synthetic acknowledgement]'};yield {type:'block-end',index:0,block:{type:'text',text:'[synthetic acknowledgement]'}};yield {type:'finish',reason:'stop'};}}
  ctx.llm.registerAdapter(['fish-local-recorder'],new Capture());ctx.systemPrompt.section({name:'test-persona',order:1,interpolate:false,text:'Synthetic identity'});ctx.systemPrompt.context({name:'test-memory',order:2,interpolate:false,text:()=>memory});
  const agent=await ctx.agentLoop.create('persistent-'+randomUUID(),{provider:'fish-local-recorder',model:'capture-only'});
  for(const content of ['first','second']){if(content==='second')memory='';agent.send(llm.createUserMessage({content:[{type:'text',text:content}],source:{kind:'user'}}),'next-turn',true);await agent.whenIdle();}
  assert.equal(calls.length,2);assert.ok(JSON.stringify(calls[1]).includes('OLD-MEMORY-SYNTHETIC-ONLY'));
  const fresh=await receiveDsh(null,{parts:[{id:'test-persona',slot:'section',order:1,text:'Synthetic identity'}],conversation:[{role:'user',content:'first'},{role:'user',content:'second'}]});assert.ok(!JSON.stringify(fresh.wire).includes('OLD-MEMORY-SYNTHETIC-ONLY'));assert.equal(fresh.messages.filter(m=>m.category==='conversation').length,2);
  const dir=join(import.meta.dirname,'runs');mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'retention-pair-'+randomUUID()+'.json'),JSON.stringify({persistentCalls:calls,fresh},null,2));
 }finally{await ctx.fiber.dispose();}
});
