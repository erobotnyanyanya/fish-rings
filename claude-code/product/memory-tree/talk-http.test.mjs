import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {startWorkbench} from './server.mjs';
import {RUNS} from './index.mjs';

test('conversation HTTP API launches without blocking polling, requires token, isolates example, previews and publishes once',async t=>{
 mkdirSync(RUNS,{recursive:true});const root=mkdtempSync(join(RUNS,'talk-http-')),app=await startWorkbench({root});t.after(()=>app.close());
 const html=await(await fetch(app.origin+'/talk')).text(),token=html.match(/const token='([a-f0-9]+)'/)[1],trace=[];assert.match(html,/本地演练/);assert.ok(!html.includes('__TOKEN__'));
 async function api(action,b={},expected=200){const r=await fetch(app.origin+'/api/talk/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({workspace:'example',...b})}),v=await r.json();assert.equal(r.status,expected,JSON.stringify(v));trace.push({action,v});return v;}
 assert.equal((await fetch(app.origin+'/api/talk/state',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
 const s=await api('session'),b={sessionId:s.id,expectedSeq:0,input:'今天想去看海，带上相机。',mode:'demo',operationId:randomUUID()},j=await api('start',b),same=await api('start',b);assert.equal(j.id,same.id);
 let result;const deadline=Date.now()+30000;do{result=await api('inspect',{id:j.id});if(!['queued','understand','retrieve','respond'].includes(result.status))break;await pause(120);}while(Date.now()<deadline);
 assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.attempts.length,2);
 const own=await api('state',{workspace:'own'});assert.equal(own.jobs.length,0);await api('inspect',{workspace:'own',id:j.id},400);
 const preview=await api('preview',{id:j.id});await api('publish',{id:j.id,previewHash:preview.hash,confirm:false},400);
 const p=await api('publish',{id:j.id,previewHash:preview.hash,confirm:true}),again=await api('publish',{id:j.id,previewHash:preview.hash,confirm:true});assert.deepEqual(p.publication,again.publication);assert.equal(again.repeated,true);
 const link=await api('link-prepare');assert.ok(link.installPath.startsWith(root));assert.equal(JSON.stringify(link).includes('pairCode'),false);assert.ok(readFileSync(join(link.installPath,'cordis.patch.yml'),'utf8').includes('pairCode:'));assert.equal((await api('state')).link.route,null);
 writeFileSync(join(root,'TALK-HTTP.json'),JSON.stringify(trace,null,2));
});
