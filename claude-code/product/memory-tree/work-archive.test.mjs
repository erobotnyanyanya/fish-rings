import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import Database from 'better-sqlite3';
import {sharedWork} from '../../../dist/plugin/claude-code/product/memory-tree/shared-work.js';
import {startWorkbench} from './server.mjs';
import {RUNS} from './index.mjs';

function home(){mkdirSync(RUNS,{recursive:true});return mkdtempSync(join(RUNS,'work-archive-'));}
test('共享预算保留聊天名额，聊天按到达顺序，跨日与重启可核对',async()=>{
 const path=join(home(),'work.sqlite');let db=new Database(path);
 for(const table of ['learning_jobs','exploration_jobs','companion_tasks','companion_evaluations'])db.exec('CREATE TABLE '+table+'(data TEXT)');
 let now=Date.UTC(2026,0,1,15,50),s=sharedWork(db,()=>false,()=>now);
 try{
  s.configure(null);
  const activity=s.begin('activity');assert.ok(activity);assert.equal(s.begin('learning'),null);activity(true);
  now+=86400000; // Start the independent daily-limit case on a fresh accounting day.
  s.configure(4);
  const speech=s.begin('speech');assert.ok(speech);
  const first=await s.chat(),order=[];
  const second=s.chat().then(done=>{order.push(2);done(true);});
  const abort=new AbortController(),cancelled=s.chat(abort.signal);
  const fourth=s.chat().then(done=>{order.push(4);done(true);});
  assert.equal(s.state().queued.chat,3);abort.abort();await assert.rejects(cancelled);
  assert.equal(s.begin('learning'),null);first(true);await Promise.all([second,fourth]);speech(true);
  assert.deepEqual(order,[2,4]);await assert.rejects(s.chat(),/shared_budget_full/);
  now+=20*60000;assert.equal(s.state().used,0);
  s.configure(2);assert.ok(s.begin('exploration'));assert.equal(s.begin('maintenance'),null);
  db.close();db=new Database(path);s=sharedWork(db,()=>false,()=>now);
  assert.deepEqual(s.state().groups,[{kind:'exploration',state:'interrupted',count:1}]);
  const reserved=await s.chat();reserved(true);assert.equal(s.state().remaining,0);
 }finally{db.close();}
});

test('整理和学习争用同一份名额，保留的聊天名额不能被另一后台任务用掉',async()=>{
 const dataHome=home();let calls=0;
 const linkFactory=()=>({state:()=>({route:{provider:'recorder',model:'local'}}),async callBackground(){
  calls++;return {ok:true,text:JSON.stringify({version:1,candidates:[],questions:[]})};
 }});
 const app=await startWorkbench({root:join(dataHome,'owner'),dataHome,listen:false,linkFactory});
 const call=(route,b={})=>app.invoke('/api/'+route,b);
 async function waitUsed(count){
  const end=Date.now()+35000;
  do{const state=await call('library/work-state');if(state.groups.filter(g=>g.state==='done').reduce((sum,g)=>sum+g.count,0)===count)return state;await new Promise(r=>setTimeout(r,100));}while(Date.now()<end);
  assert.fail('等候两项后台作业超时');
 }
 try{
  await call('library/work-budget',{limit:1});
  const {eventId}=await call('original',{text:'合成记录：潮汐观察要记下日期。',operationId:randomUUID()});
  await call('library/settings',{enabled:true,startHour:0,endHour:24,effort:'high'});
  await call('work/enqueue',{kind:'reflect',sourceIds:[eventId],delayMinutes:0,operationId:randomUUID()});
  await call('library/enqueue',{kind:'organize',sourceIds:[eventId],effort:'high',operationId:randomUUID()});
  const queued=await call('library/work-state');assert.equal(queued.used,0);assert.equal(queued.queued.maintenance+queued.queued.learning,2);
  await call('library/work-budget',{limit:2});const first=await waitUsed(1);
  assert.equal(first.queued.maintenance+first.queued.learning,1);assert.equal(first.remaining,1);
  await call('library/work-budget',{limit:3});const both=await waitUsed(2);
  assert.deepEqual(both.groups.map(g=>g.kind),['learning','maintenance']);assert.equal(calls,1);
 }finally{await app.close();}
});

test('外部原件逐件许可，只存网址不下载；拒绝换址、可重试，重开后按字节回看',async()=>{
 const dataHome=home(),root=join(dataHome,'owner'),url='https://example.org/story',bytes=Buffer.from('<p>合成的潮汐观测</p>'.repeat(15000));
 let calls=0,mode='offline';
 const options={root,dataHome,listen:false,async readExternal(request,settings){
  calls++;assert.equal(settings.original,true);assert.deepEqual(settings.allowedOrigins,['https://example.org']);
  if(mode==='offline')throw Error('synthetic_offline');
  return {url:mode==='redirect'?'https://example.net/item':request,bytes,mime:'text/html'};
 }};
 let app=await startWorkbench(options);
 const call=(route,body={})=>app.invoke('/api/'+route,body);
 try{
  const {eventId:sourceId}=await call('original',{text:'合成的阅读记录',operationId:randomUUID()});
  await assert.rejects(call('library/external-link',{sourceId,url:'https://127.0.0.1/test'}));
  const ref=await call('library/external-link',{sourceId,url}),request={sourceId,id:ref.id,url,confirm:true};
  assert.equal(ref.media,null);assert.equal((await call('library/external-list',{sourceId})).length,1);
  await assert.rejects(call('library/external-save',{...request,confirm:false}),/media_consent/);
  await assert.rejects(call('library/external-save',{...request,url:url+'x'}),/media_consent/);
  assert.equal(calls,0);
  await assert.rejects(call('library/external-save',request),/synthetic_offline/);
  mode='redirect';await assert.rejects(call('library/external-save',request),/site_changed/);
  assert.equal((await call('library/external-list',{sourceId}))[0].media,null);
  mode='success';const {media}=await call('library/external-save',request);assert.equal(calls,3);
  await app.close();app=await startWorkbench(options);mode='offline';
  assert.equal((await call('library/external-save',request)).media,media);assert.equal(calls,3);
  const [stored]=await call('library/media-list',{sourceId});assert.equal(stored.sha256,createHash('sha256').update(bytes).digest('hex'));
  const parts=[];for(let n=0;n<stored.blocks;n++){const r=await call('library/media-read',{sourceId,id:media,n});parts.push(Buffer.from(r.data,'base64'));}
  assert.deepEqual(Buffer.concat(parts),bytes);
  const backup=await call('library/backup'),restored=await call('library/restore',{id:backup.id,manifestSha256:backup.manifestSha256,confirm:true});
  const copy=await startWorkbench({...options,root:join(restored.destination,'owner'),dataHome:restored.destination});
  try{
   assert.equal((await copy.invoke('/api/library/external-list',{sourceId}))[0].media,media);
   const chunks=[];for(let n=0;n<stored.blocks;n++)chunks.push(Buffer.from((await copy.invoke('/api/library/media-read',{sourceId,id:media,n})).data,'base64'));
   assert.deepEqual(Buffer.concat(chunks),bytes);assert.equal(calls,3);
  }finally{await copy.close();}
 }finally{await app.close();}
});
