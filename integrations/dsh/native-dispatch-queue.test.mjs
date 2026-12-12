import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {nativeLink} from '../dsh-plugin/native-link.mjs';

test('只有旧上下文复查使用紧凑输出，日记和其他模型沿用原档位',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const routes=['deepseek-flash','other'].map(model=>({provider:'deepseek-official',model,reasoningEffort:'low'}));
 const link=nativeLink(db,{models:async()=>({routes})},{dispatch:async req=>[req.reasoningEffort,req.maxTokens]});
 const job={id:'x',effort:'journal',wire:{messages:[]}};
 await link.choose(routes[0]);
 assert.deepEqual(await link.callBackground({...job,contextReview:true}),['off',1200]);
 assert.deepEqual(await link.callBackground(job),['low',8192]);
 await link.choose(routes[1]);
 assert.deepEqual(await link.callBackground({...job,contextReview:true}),['low',8192]);
});

test('a private chat waits for a running review and goes before another background call',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const route={provider:'test',model:'test'};
 const calls=[],billed=[];
 let finish;
 const bridge={models:async()=>({routes:[route]}),call:async request=>{
  calls.push(request.attemptId);
  if(request.attemptId==='first')await new Promise(resolve=>{finish=resolve;});
  return {ok:true};
 }};
 const link=nativeLink(db,bridge,{dispatch:(request,send)=>{billed.push(request.attemptId);return send(request);}});
 await link.choose(route);
 const job=id=>({id,route,effort:'high',wire:{messages:[]}});
 const first=link.callBackground(job('first'));
 const second=link.callBackground(job('second'));
 const abort=new AbortController();
 const skipped=link.callBackground(job('cancel'),abort.signal);
 const chat=link.call(job('chat'));
 abort.abort();await assert.rejects(skipped);
 assert.deepEqual(billed,['first']);
 finish();await Promise.all([first,second,chat]);
 assert.deepEqual(calls,['first','chat','second']);
 assert.deepEqual(billed,calls);
});
