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
const ctx=new Context();await ctx.plugin({apply(ctx){new HostConnectionService(ctx,[],{});}},{});ctx.provide('llm',{listProviders:()=>[],listModels:async()=>[],prepareCall:async()=>{throw Error('Real model forbidden in package smoke');}});
const handler=ctx.connection.createSharedFetchHandler('/api');
async function rpc(endpoint,payload){
 const response=await handler.fetch(new Request('http://localhost/api/fish-rings/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/'+endpoint,payload})}),ctx.connection.browserPeer);
 assert.equal(response.status,200);const envelope=await response.json();assert.equal(envelope.result.ok,true,JSON.stringify(envelope));return envelope.result.value;
}
const invoke=(path,body={})=>rpc('invoke',{path,body});
let plugin;
try{
 plugin=ctx.plugin(pluginModule,{dataHome});await plugin;
 const {html}=await rpc('page',{path:'/'});assert.match(html,/记忆树/);
 const state=await invoke('/api/talk/state',{workspace:'example'});assert.equal(state.link.integration,'dsh-native');
 const session=await invoke('/api/talk/session',{workspace:'example'});
 const job=await invoke('/api/talk/start',{workspace:'example',sessionId:session.id,expectedSeq:0,mode:'demo',input:'海边拍照的计划还记得吗？',operationId:randomUUID()});
 let result;const deadline=Date.now()+60000;
 do{result=await invoke('/api/talk/inspect',{workspace:'example',id:job.id});if(!['queued','understand','retrieve','respond'].includes(result.status))break;await new Promise(r=>setTimeout(r,100));}while(Date.now()<deadline);
 assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.attempts.length,2);assert.ok(result.attempts.every(a=>a.simulated));
 assert.ok(result.memories.length>0);
 const registrations=[];vm.runInNewContext(readFileSync(join(root,'integrations/dsh-plugin/client.cjs'),'utf8'),{window:{__ModuleLoader__:{load:r=>registrations.push(r)}}});
 assert.equal(registrations.length,1);assert.equal(registrations[0].id,'dsh-fish-rings');
 const face=registrations[0].factory(name=>{assert.equal(name,'react');return {};});assert.equal(typeof face.apply,'function');
 await plugin.dispose();plugin=null;
 const withdrawn=await handler.fetch(new Request('http://localhost/api/fish-rings/page',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/page',payload:{path:'/'}})}),ctx.connection.browserPeer);assert.equal(withdrawn.status,404);
 plugin=ctx.plugin(pluginModule,{dataHome});await plugin;const restored=await invoke('/api/talk/state',{workspace:'example'});assert.ok(restored.jobs.some(j=>j.id===job.id));await plugin.dispose();plugin=null;
 mkdirSync(dataHome,{recursive:true});const receipt={result:'passed',packageFilesVerified:manifest.files.length,standaloneInstall:true,nativeHostRpc:true,clientFactoryRegistered:true,fiberActivateDisposeReopen:true,hostModules:process.argv[4]?'explicit-runtime':'isolated-test-dependencies',runtime:{node:process.versions.node,electron:process.versions.electron??null,modules:process.versions.modules},listener:null,modelCalls:0,demoAttempts:2,memories:result.memories.length,desktopUi:'not_run',actualProvider:'not_run'};
 writeFileSync(join(dataHome,'PACKAGE-SMOKE.json'),JSON.stringify(receipt,null,2),{flag:'wx'});console.log(JSON.stringify(receipt));
}finally{await plugin?.dispose();await ctx.fiber.dispose();}
