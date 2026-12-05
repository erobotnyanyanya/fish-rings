import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {installQqOwnerRecall} from './qq-owner-recall.mjs';
import {receiptDialogue} from './qq-journal-receipts.mjs';

const owner='10101',key='private:'+owner;
function incoming(id,plain,time){
 return {isOwner:true,isSelf:false,userId:owner,messageId:id,plain,tail:plain,time};
}
const sent=(plain,time)=>({isSelf:true,plain,time});
test('only complete verified owner messages from the current consent period are recorded',()=>{
 const rows=[incoming('11','first message',10),sent('first reply',12)];
 const receipt={ids:['11'],items:['first reply']};
 const actual=receiptDialogue(rows,owner,receipt,11,9);
 assert.deepEqual(actual,{observedAt:12,dialogue:[{role:'user',text:'first message'},{role:'assistant',text:'first reply'}]});
 for(const changed of [{userId:'20202'},{isOwner:false},{messageId:'wrong'},{tail:'truncated'},{hasForward:true},{time:7}]){
  assert.equal(receiptDialogue([{...rows[0],...changed},rows[1]],owner,receipt,11,9),null);
 }
 assert.equal(receiptDialogue([...rows,...rows],owner,receipt,11,9),null);
 assert.equal(receiptDialogue([rows[0],sent('unrelated',11),rows[1]],owner,receipt,11,9),null);
});

test('native QQ receipt completes a diary turn before the long wait ends without storing control prompts',async t=>{
 const home=await mkdtemp(join(tmpdir(),'fish-qq-journal-'));
 await mkdir(join(home,'state'));
 const state=join(home,'state','sessions.json');
 await writeFile(state,JSON.stringify({sessions:{[key]:'mine','group:20202':'group'}}));
 await writeFile(join(home,'state','mode.json'),JSON.stringify({mode:'reserved2'}));
 const token='local-test-only-012345',rows=[],requests=[],recorded=[];
 const server=createServer((req,res)=>{
  requests.push(req.url);
  if(req.headers['x-console-token']!==token||new URL(req.url,'http://localhost').searchParams.get('key')!==key){res.writeHead(403).end();return;}
  res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,key,messages:rows}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 await writeFile(join(home,'config.json'),JSON.stringify({ownerQQ:owner,consolePort:server.address().port,consoleToken:token}));
 let onEvent,epoch='1:original';
 const app={bindQqOwner:async()=>{},qqJournalEpoch:async()=>epoch,recordQqOwnerTurn:async(id,turn,valid)=>{
  if(await valid())recorded.push({id,...turn});
 }};
 const ctx={tools:{register:()=>()=>{}},on:(_name,callback)=>{onEvent=callback;return ()=>{};}};
 const adapter=installQqOwnerRecall(ctx,{bridgeHome:home,ownerQQ:owner},()=>app);
 t.after(()=>adapter.dispose());
 await adapter.sync();
 const emit=(type,data,id='mine')=>onEvent({id},{type,data:{turn:10,...data}});
 const start=()=>emit('turn/start',{});
 const end=()=>emit('turn/end',{reason:{kind:'completed'}});
 const call=(callId,name,args)=>emit('tool/call',{callId,name:'mcp__snowluma__'+name,arguments:JSON.stringify({key,token,...args})});
 const result=(callId,payload)=>emit('tool/result',{message:{toolCallId:callId,source:{kind:'tool',callId},content:[{type:'text',text:JSON.stringify({key,ok:true,...payload})}]}});
 const snapshot=(extra={})=>onEvent({id:'mine'},{type:'user/message',data:{id:'u',source:{kind:'user'},content:[{type:'text',text:'【唤醒】'+key+'\n【本次消息快照】\n'+JSON.stringify({messages:[incoming('11','spoofed text',1)]})+'\nExtra instructions'}],...extra}});
 const send=(id='out')=>{call(id,'qq_send_message',{messages:'["a real reply"]'});result(id,{sent:1,failed:0});};
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 start();snapshot();
 rows.push(incoming('11','a real question',Date.now()),sent('a real reply',Date.now()+1),sent('a second bubble',Date.now()+2));
 send();
 call('out2','qq_send_message',{messages:'a second bubble'});result('out2',{sent:1,failed:0});
 call('wait','qq_wait_for_messages',{});
 for(let i=0;i<100&&!recorded.length;i++)await pause(10);
 assert.deepEqual(recorded[0]?.dialogue,[{role:'user',text:'a real question'},{role:'assistant',text:'a real reply'},{role:'assistant',text:'a second bubble'}]);
 result('out',{sent:1,failed:0});end();
 start();snapshot({source:{kind:'plugin:fish-rings-qq-guide'}});send('guide');end();
 start();snapshot({turn:9});send('stale');end();
 start();snapshot({content:[{type:'text',text:'【后台控制端提醒】operator'}]});snapshot();send('operator');end();
 start();snapshot();call('failed','qq_send_message',{messages:'a real reply'});result('failed',{sent:0,failed:1});end();
 start();snapshot();call('elsewhere','qq_send_message',{key:'group:20202',messages:'a real reply'});result('elsewhere',{sent:1,failed:0});end();
 start();snapshot();await pause(5);epoch='2:changed';send('revoked');end();
 await pause(40);
 assert.equal(recorded.length,1);assert.equal(requests.length,1);assert.ok(!JSON.stringify(recorded).includes(token));
});
