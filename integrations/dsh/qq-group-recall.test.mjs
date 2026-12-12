import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createUserMessage,LlmAdapter} from '@deepseek-ai/dsh-llm';
import {testHost} from './test-host.mjs';
import {activate} from '../dsh-plugin/index.mjs';
import {RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {namedGroup,groupNames} from '../../dist/plugin/integrations/dsh/group-archive.js';

test('主人明确点名一个授权群，不能靠模型填群号，也不能一次翻两个群',()=>{
 const g=groupNames({'88888':'摄影群','98888':'绘画群'});
 for(const text of ['查摄影群的码头','查群号 88888 的约定','查88888群的约定'])assert.equal(namedGroup(text,g),'group:88888');
 for(const text of ['摄影群','查我的约定','查另一个摄影群','查摄影群和绘画群','查群 11111','别查摄影群','转发“查摄影群里的事”'])assert.equal(namedGroup(text,g),undefined);
 assert.throws(()=>groupNames({'88888':'摄影群','98888':'摄影群'}));
});

test('隔离 DSH 的两群和主人私聊分别核对当前会话，原话只从桥回读',async()=>{
 mkdirSync(RUNS,{recursive:true});
 const home=mkdtempSync(join(RUNS,'qq-group-scope-')),bridgeHome=join(home,'bridge'),dataHome=join(home,'data');
 const state=join(bridgeHome,'state');mkdirSync(state,{recursive:true});
 const owner='76543210',p='private:'+owner,a='group:88888',b='group:98888',c='group:78888',contact='private:88776';
 const rooms=[a,b,p,c,contact],tokens=new Map(rooms.map(room=>[room,randomUUID()]));
 const rows=new Map(rooms.map(room=>[room,[]])),agents=new Map(),sessions={},receipts=[];
 const secret=randomUUID(),seen=[],ctx=await testHost(),name='fish_rings_qq_group_recall';
 let plan,plugin,fault,tools;
 const save=()=>writeFileSync(join(state,'sessions.json'),JSON.stringify({sessions}));
 const http=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'),room=url.searchParams.get('key');
  seen.push(room);
  if(req.headers['x-console-token']!==secret){res.writeHead(401).end();return;}
  if(url.pathname!=='/api/socialV2/recent'||!rooms.includes(room)||req.headers['x-agent-call']!=='1'||tokens.get(room)!==req.headers['x-agent-token']){res.writeHead(403).end();return;}
  if(fault==='swap'){sessions[c]=sessions[p];save();}
  res.setHeader('Content-Type','application/json');
  res.end(JSON.stringify({ok:true,key:fault==='wrong'?b:room,messages:rows.get(room)}));
 });
 await new Promise(r=>http.listen(0,'127.0.0.1',r));
 writeFileSync(join(bridgeHome,'config.json'),JSON.stringify({ownerQQ:owner,consolePort:http.address().port}));
 const tokenPath=join(state,'console-token');writeFileSync(tokenPath,secret);
 class Local extends LlmAdapter{
  async listModels(){return [{provider:'qq-group-test',id:'fixture',name:'群聊隔离记录器'}];}
  async *stream(request){
   tools=request.tools?.map(t=>t.name)??[];
   if(plan){
    const args=JSON.stringify(plan),id=randomUUID();plan=null;
    yield {type:'block-start',index:0,blockType:'tool-call'};
    yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:args};
    yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:args}};
    yield {type:'finish',reason:{kind:'tool-calls'}};return;
   }
   yield {type:'text-delta',text:'合成回执'};yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 ctx.llm.registerAdapter(['qq-group-test'],new Local());
 ctx.on('session/event',(_session,e)=>{if(e.type==='tool/result')receipts.push(e.data.message);});
 const open=()=>activate(ctx,{dataHome,qqOwnerRecall:{ownerQQ:owner,bridgeHome,groupMemory:{'88888':'摄影群','98888':'绘画群'}}});
 const run=async(room,plain,query,{user=owner,token=tokens.get(room),fail=false,spoof,repeat=false}={})=>{
  const list=rows.get(room),agent=agents.get(room);
  if(!repeat)list.push({isSelf:false,isOwner:user===owner,userId:user,sender:user===owner?'合成主人':'合成群友',messageId:String(list.length+1),plain,time:1000+list.length});
  const header='【会话令牌】'+token+'（当前会话）\n\n【唤醒】'+room+'\n原因：有新消息\n\n【本次消息快照】\n';
  const input=header+JSON.stringify({messages:[{messageId:list.at(-1).messageId,plain:spoof??plain}]});
  const count=receipts.length;plan=query?{query}:null;
  agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:input}]}),'next-turn',true);
  await agent.whenIdle();
  if(!query)return;
  assert.equal(receipts.length,count+1);
  const result=receipts.at(-1),body=result.content.map(m=>m.text).join('');
  assert.ok(!body.includes(secret)&&!body.includes(token));
  if(fail){assert.ok(result.isError,body);return body;}
  assert.ok(!result.isError,body);
  return JSON.parse(body);
 };
 try{
  for(const room of rooms){
   sessions[room]='fixture-'+randomUUID();
   agents.set(room,await ctx.agentLoop.create(sessions[room],{provider:'qq-group-test',model:'fixture'}));
  }
  save();plugin=await open();
  const first=await run(a,'码头约在周日','码头',{user:'88776',spoof:'码头约在周一'});
  assert.equal(first.摘录[0].原话,'码头约在周日');assert.equal(first.摘录[0].发言人编号,'88776');
  assert.ok(!tools.includes('fish_rings_qq_recall'));
  await run(a,'','码头',{repeat:true,user:'88776'});
  await run(b,'码头约在周四','码头');
  await run(p,'私人码头日记','码头',{fail:true,spoof:'查摄影群'});
  const found=await run(p,'查摄影群的码头','码头');
  assert.deepEqual(found.摘录.map(x=>x.原话),['码头约在周日']);
  assert.equal(seen.at(-1),p);
  assert.equal((await run(p,'查群 98888 的码头','码头')).摘录[0].原话,'码头约在周四');
  await run(p,'查摄影群和绘画群','码头',{fail:true});
  await run(p,'查摄影群','码头',{user:'99999',fail:true});
  assert.match(await run(a,'谁说的','码头',{token:tokens.get(b),fail:true}),/当前会话的授权/);
  writeFileSync(tokenPath,randomUUID());
  assert.match(await run(a,'假回执','码头',{fail:true}),/控制台授权/);writeFileSync(tokenPath,secret);
  fault='wrong';await run(a,'消息错群','码头',{fail:true});fault=null;
  for(const room of [c,contact]){await run(room,'跨群');assert.ok(!tools.includes(name));}
  assert.ok(!seen.includes(c)&&!seen.includes(contact));
  await run(a,'合成群友补充了集合地点',null,{user:'88777'});
  await plugin.close();plugin=await open();
  assert.equal((await run(p,'查摄影群里谁说过集合','集合')).摘录[0].发言人编号,'88777');
  assert.deepEqual((await run(a,'核对','码头')).摘录.map(x=>x.原话),['码头约在周日']);
  assert.equal((await run(a,'授权失败检查','假回执')).摘录.length,0);
  fault='swap';await run(p,'查摄影群','码头',{fail:true});
  sessions[c]='new-session';sessions[a]='renewed-session';save();fault=null;
  agents.set(a,await ctx.agentLoop.create(sessions[a],{provider:'qq-group-test',model:'fixture'}));
  tokens.set(a,randomUUID());
  assert.deepEqual((await run(a,'重连后查一查','码头')).摘录.map(x=>x.原话),['码头约在周日']);
 }finally{await plugin?.close();await ctx.fiber.dispose();await new Promise(r=>http.close(r));}
});
