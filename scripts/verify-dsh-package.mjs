import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const root=resolve(process.argv[2]??''),dataHome=resolve(process.argv[3]??'');
if(!process.argv[2]||!process.argv[3]||root===dataHome)throw Error('Pass package directory and a separate synthetic data directory');
const manifest=JSON.parse(readFileSync(join(root,'PACKAGE-MANIFEST.json'),'utf8'));
for(const f of manifest.files){const b=readFileSync(join(root,f.path));assert.equal(createHash('sha256').update(b).digest('hex'),f.sha256,f.path);}
// Optional runtime anchor verifies the installed Desktop's services rather
// than accidentally taking the package's isolated recorder dependencies.
const req=createRequire(process.argv[4]?resolve(process.argv[4]):join(root,'package.json'));
const {Context}=await import(pathToFileURL(req.resolve('@deepseek-ai/cordis')).href);
const {HostConnectionService}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-client-connection')).href);
const pluginModule=await import(pathToFileURL(join(root,'integrations/dsh-plugin/index.mjs')).href);
const ctx=new Context();
for(const [name,config]of [['llm',{}],['session',{}],['system-prompt',{includeHarnessIdentity:false,includeRuntimeContext:true,personaPrefix:'Synthetic package persona'}],['tools',{}],['tool-executor-native',{}],['session-projection',{}],['agent',{}],['agent-loop',{agents:[]}]]){const p=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-'+name)).href);await ctx.plugin(p.default??p,config);}
await ctx.plugin({apply(ctx){new HostConnectionService(ctx,[],{});}},{});
const persistence=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href);
await ctx.plugin(persistence,{root:join(dataHome,'session-store'),compression:'none'});
const {createUserMessage}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-llm')).href);
const handler=ctx.connection.createSharedFetchHandler('/api');
ctx.connection.rpc.intercept('/api',endpoint=>endpoint==='host/ping',async()=>({ok:true,value:'host-alive'}));
async function rpc(endpoint,payload){
 const response=await handler.fetch(new Request('http://localhost/api/fish-rings/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/'+endpoint,payload})}),ctx.connection.browserPeer);
 assert.equal(response.status,200);const envelope=await response.json();assert.equal(envelope.result.ok,true,JSON.stringify(envelope));return envelope.result.value;
}
const invoke=(path,body={})=>rpc('invoke',{path,body});
let plugin;
try{
 plugin=ctx.plugin(pluginModule,{dataHome});await plugin;
 const {html}=await rpc('page',{path:'/'});assert.match(html,/记忆树/);
 const agencyPage=await rpc('page',{path:'/agency'});assert.match(agencyPage.html,/心情与主动安排/);assert.match(agencyPage.html,/活泼主动/);assert.ok(!/<script[^>]+src=/.test(agencyPage.html));
 new vm.Script([...agencyPage.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(x=>x[1]).join('\n')); // Parse only, not a browser/UI execution.
 const state=await invoke('/api/talk/state',{workspace:'example'});assert.equal(state.link.integration,'dsh-native');
 const session=await invoke('/api/talk/session',{workspace:'example'});
 const job=await invoke('/api/talk/start',{workspace:'example',sessionId:session.id,expectedSeq:0,mode:'demo',input:'海边拍照的计划还记得吗？',operationId:randomUUID()});
 let result;const deadline=Date.now()+60000;
 do{result=await invoke('/api/talk/inspect',{workspace:'example',id:job.id});if(!['queued','understand','retrieve','respond'].includes(result.status))break;await new Promise(r=>setTimeout(r,100));}while(Date.now()<deadline);
 assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.attempts.length,2);assert.ok(result.attempts.every(a=>a.simulated));
 assert.ok(result.memories.length>0);
 const ordinary=await invoke('/api/ordinary/start',{workspace:'example'}),agent=ctx.agents.get(ordinary.sessionId),ordinaryReceipts=[];
 await invoke('/api/agency/mood',{workspace:'example',channel:ordinary.sessionId,kind:'curiosity',note:'SYNTHETIC-PACKAGE-AGENCY',confidence:'low',sourceIds:[],operationId:randomUUID()});
 for(const text of ['海边拍照的计划还记得吗？','无关合成话题：火星矿石玉米酥']){agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);await agent.whenIdle();const state=await invoke('/api/ordinary/state');ordinaryReceipts.push(await invoke('/api/ordinary/inspect',{id:state.recent[0].id}));}
 assert.ok(ordinaryReceipts.every(r=>r.status==='recorded'));assert.ok(ordinaryReceipts[0].memories.length>0);assert.equal(ordinaryReceipts[1].memories.length,0);assert.equal(ordinaryReceipts[1].retired,1);assert.ok(ordinaryReceipts.every(r=>r.checks.currentDialogueOnce&&r.checks.memoryBlocks===1));
 assert.ok(ordinaryReceipts.every(r=>r.companionState.agency.mood==='好奇'&&r.companionState.agency.style==='lively'));assert.equal((await invoke('/api/agency/state',{workspace:'own',channel:ordinary.sessionId})).view.basis.length,0);
 mkdirSync(dataHome,{recursive:true});writeFileSync(join(dataHome,'ORDINARY-PACKAGE-REPLAY.json'),JSON.stringify(ordinaryReceipts,null,2),{flag:'wx'});
 const registrations=[];vm.runInNewContext(readFileSync(join(root,'integrations/dsh-plugin/client.cjs'),'utf8'),{window:{__ModuleLoader__:{load:r=>registrations.push(r)}}});
 assert.equal(registrations.length,1);assert.equal(registrations[0].id,'dsh-fish-rings');
 const face=registrations[0].factory(name=>{assert.equal(name,'react');return {};});assert.equal(typeof face.apply,'function');
 await plugin.dispose();plugin=null;
 const withdrawn=await handler.fetch(new Request('http://localhost/api/fish-rings/page',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/page',payload:{path:'/'}})}),ctx.connection.browserPeer);assert.equal(withdrawn.status,404);
 plugin=ctx.plugin(pluginModule,{dataHome});await plugin;const restored=await invoke('/api/talk/state',{workspace:'example'});assert.ok(restored.jobs.some(j=>j.id===job.id));
 assert.equal((await invoke('/api/agency/state',{workspace:'example',channel:ordinary.sessionId})).view.mood,'好奇');
 const before=(await invoke('/api/ordinary/state')).recent.length;await invoke('/api/ordinary/open',{sessionId:ordinary.sessionId});assert.equal((await invoke('/api/ordinary/state')).recent.length,before);
 const resumed=ctx.agents.get(ordinary.sessionId);resumed.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'火星矿石玉米酥继续'}]}),'next-turn',true);await resumed.whenIdle();const resumedState=await invoke('/api/ordinary/state'),resumedReceipt=await invoke('/api/ordinary/inspect',{id:resumedState.recent[0].id});assert.equal(resumedReceipt.status,'recorded');assert.equal(resumedReceipt.wire.messages.filter(m=>m.source?.kind==='user').length,3);assert.equal(resumedReceipt.memories.length,0);
 writeFileSync(join(dataHome,'ORDINARY-PACKAGE-RESUME.json'),JSON.stringify(resumedReceipt,null,2),{flag:'wx'});
 await plugin.dispose();plugin=null;
 mkdirSync(dataHome,{recursive:true});const receipt={result:'passed',packageFilesVerified:manifest.files.length,standaloneInstall:true,nativeHostRpc:true,clientFactoryRegistered:true,fiberActivateDisposeReopen:true,hostModules:process.argv[4]?'explicit-runtime':'isolated-test-dependencies',runtime:{node:process.versions.node,electron:process.versions.electron??null,modules:process.versions.modules},listener:null,modelCalls:0,demoAttempts:2,memories:result.memories.length,ordinaryTurns:3,ordinaryMemoryCounts:[...ordinaryReceipts.map(r=>r.memories.length),resumedReceipt.memories.length],ordinaryDurableResume:true,agencyNativeWire:true,agencyPersistence:true,agencyPageSyntax:true,desktopUi:'not_run',actualProvider:'not_run'};
 writeFileSync(join(dataHome,'PACKAGE-SMOKE.json'),JSON.stringify(receipt,null,2),{flag:'wx'});console.log(JSON.stringify(receipt));
}finally{await plugin?.dispose();await ctx.fiber.dispose();}
