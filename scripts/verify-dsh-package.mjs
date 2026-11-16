import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]??''),dataHome=resolve(process.argv[3]??'');
if(!process.argv[2]||!process.argv[3]||root===dataHome)throw Error('Pass package directory and a separate synthetic data directory');
const manifest=JSON.parse(readFileSync(join(root,'PACKAGE-MANIFEST.json'),'utf8'));
for(const f of manifest.files){const b=readFileSync(join(root,f.path));assert.equal(createHash('sha256').update(b).digest('hex'),f.sha256,f.path);}
const req=createRequire(join(root,'package.json'));
const {Context}=await import(pathToFileURL(req.resolve('@deepseek-ai/cordis')).href);
const {HostConnectionService}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-client-connection')).href);
const {activate}=await import(pathToFileURL(join(root,'integrations/dsh-plugin/index.mjs')).href);
const ctx=new Context();await ctx.plugin({apply(ctx){new HostConnectionService(ctx,[],{});}},{});ctx.provide('llm',{listProviders:()=>[],listModels:async()=>[],prepareCall:async()=>{throw Error('Real model forbidden in package smoke');}});
let plugin;
try{
 plugin=await activate(ctx,{dataHome});assert.equal(plugin.app.origin,null);
 const app=plugin.app,html=app.page('/');assert.match(html,/记忆树/);
 const state=await app.invoke('/api/talk/state',{workspace:'example'});assert.equal(state.link.integration,'dsh-native');
 const session=await app.invoke('/api/talk/session',{workspace:'example'});
 const job=await app.invoke('/api/talk/start',{workspace:'example',sessionId:session.id,expectedSeq:0,mode:'demo',input:'海边拍照的计划还记得吗？',operationId:randomUUID()});
 let result;const deadline=Date.now()+60000;
 do{result=await app.invoke('/api/talk/inspect',{workspace:'example',id:job.id});if(!['queued','understand','retrieve','respond'].includes(result.status))break;await new Promise(r=>setTimeout(r,100));}while(Date.now()<deadline);
 assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.attempts.length,2);assert.ok(result.attempts.every(a=>a.simulated));
 assert.ok(result.memories.length>0);await plugin.close();plugin=null;
 mkdirSync(dataHome,{recursive:true});const receipt={result:'passed',packageFilesVerified:manifest.files.length,standaloneInstall:true,nativeHostRpc:true,listener:null,modelCalls:0,demoAttempts:2,memories:result.memories.length,engcore:'not_run',desktopUi:'not_run',actualProvider:'not_run'};
 writeFileSync(join(dataHome,'PACKAGE-SMOKE.json'),JSON.stringify(receipt,null,2),{flag:'wx'});console.log(JSON.stringify(receipt));
}finally{await plugin?.close();await ctx.fiber.dispose();}
