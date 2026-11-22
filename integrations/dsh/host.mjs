import {createHash,randomUUID} from 'node:crypto';
import {Context} from '@deepseek-ai/cordis';
import Llm,{LlmAdapter,createUserMessage,createAssistantMessage,createSystemMessage} from '@deepseek-ai/dsh-llm';
import Session from '@deepseek-ai/dsh-session';
import Prompt from '@deepseek-ai/dsh-system-prompt';
import Tools from '@deepseek-ai/dsh-tools';
import * as Executor from '@deepseek-ai/dsh-tool-executor-native';
import Projections from '@deepseek-ai/dsh-session-projection';
import Agents from '@deepseek-ai/dsh-agent';
import Loop from '@deepseek-ai/dsh-agent-loop';

import {loopVersion} from './compatibility.mjs';

const DSH_VERSION=loopVersion(import.meta.resolve('@deepseek-ai/dsh-agent-loop'));
const ACK='[本地记录器：输入已记录，未调用真实模型，未生成伙伴回复]';
const copy=x=>JSON.parse(JSON.stringify(x));
const sha=x=>createHash('sha256').update(x).digest('hex');

// Actual Cordis + DSH registry, projection, agent loop and LLM dispatch. No home
// loader, model provider, QQ, shell/filesystem tools, or installed plugins mount.
export async function assembleDsh({parts,conversation}){
 if(!Array.isArray(parts)||parts.length>10||!Array.isArray(conversation)||!conversation.length||conversation.length>12||conversation.at(-1).role!=='user')throw Error('dsh_invalid');
 const names=new Set();
 for(const p of parts){if(!p||typeof p.id!=='string'||names.has(p.id)||!['section','context'].includes(p.slot)||typeof p.text!=='string'||p.text.length>16000||!Number.isFinite(p.order))throw Error('dsh_invalid');names.add(p.id);}
 for(const m of conversation)if(!m||!['user','assistant'].includes(m.role)||typeof m.content!=='string'||m.content.length>4000)throw Error('dsh_invalid');
 const ctx=new Context(),calls=[],callbacks=[],disposers=[];let capture;
 try{
  for(const [plugin,config] of [[Llm,{}],[Session,{}],[Prompt,{includeHarnessIdentity:false,includeRuntimeContext:true,personaPrefix:'',personaSuffix:''}],[Tools,{}],[Executor,{}],[Projections,{}],[Agents,{}],[Loop,{agents:[]}]])await ctx.plugin(plugin,config);
  class Recorder extends LlmAdapter {
   async *stream(options){
    if(options.provider!=='fish-local-recorder'||options.model!=='capture-only'||options.tools?.length)throw Error('dsh_unexpected_route_or_tools');
    const wire=copy({provider:options.provider,model:options.model,messages:options.messages,tools:options.tools??[],...(options.systemPrompt!==undefined?{systemPrompt:options.systemPrompt}:{})});
    calls.push(wire);if(calls.length!==1)throw Error('dsh_extra_dispatch');capture=wire;
    yield {type:'block-start',index:0,blockType:'text'};
    yield {type:'text-delta',index:0,text:ACK};
    yield {type:'block-end',index:0,block:{type:'text',text:ACK}};
    yield {type:'finish',reason:'stop'};
   }
  }
  ctx.llm.registerAdapter(['fish-local-recorder'],new Recorder());
  for(const p of parts){const text=p.text;disposers.push(ctx.systemPrompt[p.slot]({name:p.id,order:p.order,interpolate:false,text:()=>{callbacks.push({name:p.id,slot:p.slot,sha256:sha(text)});return text;}}));}
  const agent=await ctx.agentLoop.create('fish-isolated-'+randomUUID(),{provider:'fish-local-recorder',model:'capture-only'});
  // A fresh physical host session per request prevents retained runtime-context
  // snapshots from leaking old/restricted memory into later requests. Only the
  // explicitly supplied bounded conversation is seeded, with manual provenance.
  agent.session.append('system/message',{turn:0,step:0,message:createSystemMessage('')},{surfaceOp:'append'});
  for(const m of conversation.slice(0,-1)){
   const content=[{type:'text',text:m.content}];
   if(m.role==='user')agent.session.append('user/message',createUserMessage({content,source:{kind:'user'}}),{surfaceOp:'append'});
   else {const source=m.modelSource?{provider:m.modelSource.provider,model:m.modelSource.model}:{provider:'fish-manual-history',model:'user-supplied-simulation'};
    if(typeof source.provider!=='string'||source.provider.length>200||typeof source.model!=='string'||source.model.length>200)throw Error('dsh_invalid');
    agent.session.append('assistant/message',{turn:0,step:0,message:createAssistantMessage({content,source}),stream:[]},{surfaceOp:'append'});}
  }
  agent.send(createUserMessage({content:[{type:'text',text:conversation.at(-1).content}],source:{kind:'user'}}),'next-turn',true);
  await agent.whenIdle();
  const events=copy(agent.session.snapshotEvents()),end=events.findLast(e=>e.type==='turn/end');
  if(!capture||end?.data.reason.kind!=='completed')throw Error('dsh_dispatch_failed: '+JSON.stringify(end?.data.reason??{}));
  const expectedSystem=parts.filter(p=>p.slot==='section').sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id)).map(p=>p.text).join('\n\n');
  const system=capture.messages.filter(m=>m.role==='system').map(m=>m.content.map(b=>b.text??'').join('')).join('\n\n');
  if(system!==expectedSystem)throw Error('dsh_system_mismatch');
  const dialogue=capture.messages.filter(m=>m.source.kind==='user'||m.role==='assistant').map(m=>({role:m.role,content:m.content.map(b=>b.text??'').join('')}));
  if(JSON.stringify(dialogue)!==JSON.stringify(conversation.map(({role,content})=>({role,content}))))throw Error('dsh_conversation_mismatch');
  const sections=capture.messages.filter(m=>m.source.kind==='runtime-context').flatMap(m=>m.source.sections??[]);
  const expected=parts.filter(p=>p.slot==='context'&&p.text).sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id)).map(p=>({name:p.id,text:p.text}));
  if(JSON.stringify(sections)!==JSON.stringify(expected))throw Error('dsh_memory_mismatch');
  const encoded=JSON.stringify(capture);
  return {provider:'local-dsh-recorder',hostVersion:DSH_VERSION,received:true,networkUsed:false,generated:false,wire:capture,wireSha256:sha(encoded),utf8Bytes:Buffer.byteLength(encoded),characters:encoded.length,
   checks:{actualHostDispatch:true,dispatchCount:calls.length,systemMatches:true,memoryMatches:true,conversationMatches:true,toolsEmpty:true,freshHostSession:true},callbacks,
   messages:capture.messages.map((m,index)=>({index,role:m.role,source:m.source.kind,category:m.role==='system'?'identity':m.source.kind==='runtime-context'?'memory':'conversation',text:m.content.map(b=>b.text??'').join('')})),
   events,syntheticAcknowledgement:ACK,scope:'Actual DSH core adapter boundary; no desktop plugin loader or provider HTTP serializer'};
 }finally{for(const dispose of disposers.reverse())dispose();await ctx.fiber.dispose();}
}
