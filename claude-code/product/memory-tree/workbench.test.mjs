import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {startWorkbench} from './server.mjs';
import {RUNS} from './index.mjs';
mkdirSync(RUNS,{recursive:true});
async function client(root){const app=await startWorkbench({root});const html=await(await fetch(app.origin)).text();const token=html.match(/const token='([a-f0-9]+)'/)[1];assert.ok(!html.includes('__TOKEN__'));const trace=[];
 async function call(route,body={},status=200){const r=await fetch(app.origin+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify(body)}),data=await r.json();trace.push({route,body,status:r.status,data});assert.equal(r.status,status,JSON.stringify(data));return data;}
 return {...app,call,token,trace};}
async function create(t){const root=mkdtempSync(join(RUNS,'http-test-')),c=await client(root);t.after(async()=>{await c.close();writeFileSync(join(root,'HTTP-RESULTS.json'),JSON.stringify(c.trace,null,2));});return c;}
const source=(c,text)=>c.call('original',{text,operationId:randomUUID()});
async function draft(c,title,text,ids,path=null){const s=await c.call('state');return c.call('draft',{title,text,sourceIds:ids,path,baseSnapshotId:s.current?.snapshotId??null,expectedDraftId:s.draft?.candidateId??null});}
async function publish(c,d){await c.call('check',{candidateId:d.candidateId});return c.call('publish',{candidateId:d.candidateId});}
test('workbench stores exact originals, separates draft/check/publish, retains other leaves and resumes saved drafts',async t=>{
 let c=await create(t);const text='周六去看海。\r\n  原话：e\u0301 🐚 <script>保留原文</script>';
 const a=await source(c,text);let s=await c.call('state');assert.equal(s.originals.items[0].text,text);assert.equal(s.current,null);
 const d=await draft(c,'看海计划','周六去看海。',[a.eventId]);assert.equal((await c.call('state')).current,null);await c.call('publish',{candidateId:d.candidateId},400);
 await c.call('check',{candidateId:d.candidateId});assert.equal((await c.call('state')).current,null);await c.call('publish',{candidateId:d.candidateId});
 const b=await source(c,'希望一起带上相机。');await publish(c,await draft(c,'准备物品','带上相机。',[b.eventId]));s=await c.call('state');assert.equal(s.entries.length,2);assert.equal(s.entries.find(x=>x.path===d.path).originals[0].text,text);
 const next=await draft(c,'看海计划（修订）','周六带相机去看海。',[a.eventId,b.eventId],d.path);await c.close();c=await client(c.root);t.after(()=>c.close());
 s=await c.call('state');assert.equal(s.draft.candidateId,next.candidateId);assert.equal(s.current.generation,2);await publish(c,next);s=await c.call('state');assert.equal(s.entries.length,2);assert.equal(s.current.generation,3);assert.equal(s.draft,null);
 writeFileSync(join(c.root,'HTTP-AFTER-RESTART.json'),JSON.stringify(c.trace,null,2));
});
test('correction pauses old understanding; source remains, revised leaf publishes and restart reads it',async t=>{
 const c=await create(t),a=await source(c,'周六出发。'),d=await draft(c,'行程','周六出发。',[a.eventId]);await publish(c,d);
 const replacement=await c.call('correct',{originalId:a.eventId,text:'更正：周日出发。',operationId:randomUUID()});let s=await c.call('state');assert.equal(s.entries[0].status,'needs_revision');assert.equal(s.entries[0].body,undefined);assert.equal(s.originals.items[0].text,'周六出发。');assert.equal(s.originals.items[0].corrected,true);
 const bad=await draft(c,'过期理解','仍然周六。',[a.eventId],d.path);const error=await c.call('check',{candidateId:bad.candidateId},400);assert.equal(error.code,'source_corrected_needs_revision');
 await publish(c,await draft(c,'行程','周日出发。',[replacement.eventId],d.path));s=await c.call('state');assert.equal(s.entries[0].body,'周日出发。');assert.equal(s.entries[0].status,'ready');
});
test('stale tab cannot replace newer draft/publication; changed drafts need a new check',async t=>{
 const c=await create(t),a=await source(c,'同时打开两个页面。'),d=await draft(c,'A','草稿 A',[a.eventId]);await c.call('check',{candidateId:d.candidateId});
 const newer=await draft(c,'B','草稿 B',[a.eventId],d.path);await c.call('publish',{candidateId:d.candidateId},400);await c.call('publish',{candidateId:newer.candidateId},400);
 await c.call('draft',{title:'旧页面',text:'不能覆盖',sourceIds:[a.eventId],path:d.path,baseSnapshotId:null,expectedDraftId:d.candidateId},400);
 await publish(c,newer);await c.call('draft',{title:'旧底本',text:'不能覆盖',sourceIds:[a.eventId],path:d.path,baseSnapshotId:null,expectedDraftId:null},400);
 assert.equal((await c.call('state')).entries[0].body,'草稿 B');
});
test('workbench does not expose restriction or files, rejects external origin and oversized requests',async t=>{
 const c=await create(t);
 let r=await fetch(c.origin+'/api/original',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});assert.equal(r.status,403);
 r=await fetch(c.origin+'/api/state',{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':c.token,Origin:'https://example.invalid'},body:'{}'});assert.equal(r.status,403);
 r=await fetch(c.origin+'/archive.sqlite');assert.equal(r.status,404);r=await fetch(c.origin+'/api/restrict');assert.equal(r.status,404);
 await c.call('restrict',{},400);r=await fetch(c.origin+'/api/original',{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':c.token},body:JSON.stringify({text:'x'.repeat(140000)})});assert.equal(r.status,413);assert.equal((await c.call('state')).originals.items.length,0);
});
test('original paging retains all sources without repeating or skipping them',async t=>{
 const c=await create(t),ids=[];for(let i=0;i<33;i++)ids.push((await source(c,'分页合成原话 '+i)).eventId);
 const s=await c.call('state');assert.equal(s.originals.items.length,30);assert.ok(s.originals.next);
 const next=await c.call('originals/page',{next:s.originals.next});assert.equal(next.next,null);assert.deepEqual([...s.originals.items,...next.items].map(x=>x.eventId),ids);
});
test('normal exit closes owned service; reopened workbench retains published memory',async t=>{
 const c=await create(t),a=await source(c,'退出后还能继续。');await publish(c,await draft(c,'继续使用','关闭后再打开。',[a.eventId]));
 const ended=new Promise(resolve=>c.server.once('close',resolve));await c.call('close');await ended;await c.close();
 const second=await client(c.root);
 t.after(()=>second.close());assert.equal((await second.call('state')).entries[0].body,'关闭后再打开。');
});
