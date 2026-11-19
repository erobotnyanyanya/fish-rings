// Two independent invocations. Use new synthetic profiles at both ends.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {prepareSyntheticTransfer,copySyntheticTransfer,receiveSyntheticTransfer} from './verify-portable-backup.mjs';

const [mode,packageRoot,profile,hostAnchor,code,folder]=process.argv.slice(2);
if(!['send','receive'].includes(mode)||!packageRoot||!profile||!hostAnchor||existsSync(profile))throw Error('Choose a fresh synthetic profile');
if(mode==='receive'&&(!/^[a-f0-9]{64}$/.test(code)||!folder))throw Error('Pass the sender code and copied fixture');
const dataHome=resolve(profile);mkdirSync(dataHome,{recursive:false});
const req=createRequire(resolve(hostAnchor)),load=name=>import(pathToFileURL(req.resolve('@deepseek-ai/'+name)).href);
const {Context}=await load('cordis'),{HostConnectionService}=await load('dsh-client-connection'),{createUserMessage}=await load('dsh-llm');
const {activate}=await import(pathToFileURL(resolve(packageRoot,'integrations/dsh-plugin/index.mjs')).href);
const ctx=new Context();let plugin;
try{
 for(const [name,opts] of [['llm',{}],['session',{}],['system-prompt',{includeHarnessIdentity:false,personaPrefix:'合成验收伙伴'}],['tools',{}],['tool-executor-native',{}],['session-projection',{}],['agent',{}],['agent-loop',{agents:[]}]]){
  const p=await load('dsh-'+name);await ctx.plugin(p.default??p,opts);
 }
 await ctx.plugin({apply(c){new HostConnectionService(c,[],{});}});
 const handler=ctx.connection.createSharedFetchHandler('/api');
 async function invoke(path,body={}){
  const envelope={type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path,body}};
  const res=await handler.fetch(new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(envelope)}),ctx.connection.browserPeer);
  const {result}=await res.json();if(!result.ok)throw Error(result.error.message);return result.value;
 }
 async function restart(){await plugin?.close();plugin=await activate(ctx,{dataHome});}
 await restart();let result;
 if(mode==='send')result=await prepareSyntheticTransfer(invoke);
 else{
  await copySyntheticTransfer({code,folder},invoke);
  async function send(sessionId,text){
   const agent=ctx.agents.get(sessionId);
   agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);
   await agent.whenIdle();const state=await invoke('/api/ordinary/state');
   const receipt=await invoke('/api/ordinary/inspect',{id:state.recent.find(s=>s.session_id===sessionId).id});
   assert.equal(receipt.status,'recorded');return receipt;
  }
  result=await receiveSyntheticTransfer({invoke,send,restart,code});
 }
 writeFileSync(dataHome+'-result.json',JSON.stringify(result,null,2),{flag:'wx'});
 console.log(mode==='send'?'Prepared synthetic handover':'Verified synthetic handover on destination');
}finally{await plugin?.close();await ctx.fiber.dispose();}
