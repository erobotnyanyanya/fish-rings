import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {startWorkbench} from './server.mjs';
import {RUNS} from './index.mjs';

test('offline milestone blocks forged real starts and old real retries while preserving their receipts and saved route',async()=>{
 mkdirSync(RUNS,{recursive:true});const root=mkdtempSync(join(RUNS,'offline-gate-'));let calls=0;
 const app=await startWorkbench({root:join(root,'owner'),dataHome:root,listen:false,linkFactory:()=>({state:()=>({route:{provider:'synthetic-provider',model:'synthetic-model'}}),call:async()=>{calls++;throw Error('must not dispatch');}})});
 try{
  const before=await app.invoke('/api/talk/state',{});assert.equal(before.link.offlineOnly,true);
  await assert.rejects(app.invoke('/api/talk/start',{mode:'dsh',input:'must remain local'}),/offline_only/);
  assert.deepEqual((await app.invoke('/api/talk/state',{})).jobs,before.jobs);
  // A saved pre-upgrade real job is historical data, never permission to retry.
  const db=new Database(join(root,'owner','workbench.sqlite'));
  const historical={id:'historical-dsh-job',sessionId:'old-session',mode:'dsh',status:'failed',createdAt:'2026-11-16T00:00:00Z',error:'call_unknown'};
  db.prepare('INSERT INTO cognition_jobs VALUES(?,?)').run(historical.id,JSON.stringify(historical));
  await assert.rejects(app.invoke('/api/talk/retry',{id:historical.id}),/offline_only/);
  assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM cognition_jobs WHERE id=?').get(historical.id).data),historical);db.close();
  assert.equal(calls,0);assert.equal((await app.invoke('/api/talk/state',{})).link.route.model,'synthetic-model');
 }finally{await app.close();}
});
