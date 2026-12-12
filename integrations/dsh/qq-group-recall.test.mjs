import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createUserMessage,LlmAdapter} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import Database from 'better-sqlite3';
import {confirmedGroupReply} from './qq-group-recall.mjs';
import {testHost} from './test-host.mjs';
import {activate} from '../dsh-plugin/index.mjs';
import {RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {groupArchive,namedGroup,groupNames} from '../../dist/plugin/integrations/dsh/group-archive.js';

test('旧表只认群成员，未核实的自发消息不记。回读须匹配一份完整、未截断的同群回执',t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE qq_group_quotes(space,room,mid,uid,sender,at,body,PRIMARY KEY(space,room,mid)); INSERT INTO qq_group_quotes VALUES('s','a','1','22','小鲸鱼',1,'旧原话')");
 const archive=groupArchive(db);
 assert.equal(archive.find('s','a','旧').摘录[0].来源,'群成员');
 const anchor={isSelf:false},one={isSelf:true,plain:'先看潮汐',time:11,messageId:'2',userId:'23'},two={...one,plain:'再选渡轮',messageId:'3'};
 const match=(rows,items=[one.plain,two.plain],secrets=[])=>confirmedGroupReply(rows,[anchor],'a',{items,started:10},secrets);
 assert.equal(archive.write('s','a',[one]),0);
 assert.deepEqual(match([anchor,one,two]),[one,two]);
 for(const row of [{key:'b'},{time:9},{hasMedia:true},{isSelf:false},{tail:'截断'},{messageId:'3'}]){
  assert.deepEqual(match([anchor,{...one,...row},two]),[]);
 }
 assert.deepEqual(match([one,two,anchor]),[]);
 assert.deepEqual(match([anchor,one],undefined),[]);
 assert.deepEqual(match([anchor,one,two],undefined,['渡轮']),[]);
 assert.deepEqual(match([anchor,one,{...one,messageId:'8'}],[one.plain]),[]);
});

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
 let plan,plugin,fault,tools,day=0;
 const sendName='mcp__snowluma__qq_send_message';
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
    const tool=plan.key?sendName:name,args=JSON.stringify(plan),id=randomUUID();plan=null;
    yield {type:'block-start',index:0,blockType:'tool-call'};
    yield {type:'tool-call-delta',index:0,id,name:tool,argumentsDelta:args};
    yield {type:'block-end',index:0,block:{type:'tool-call',id,name:tool,arguments:args}};
    yield {type:'finish',reason:{kind:'tool-calls'}};return;
   }
   yield {type:'text-delta',text:'合成回执'};yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 ctx.llm.registerAdapter(['qq-group-test'],new Local());
 ctx.tools.register(defineTool({
  name:sendName,description:'只写入本地合成群消息队列',
  parameters:{key:{type:'string',required:true},text:{type:'string',required:true}},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute({key,text}){
   const list=rows.get(key);
   if(fault!=='missing')list.push({key,isSelf:true,userId:'7101',sender:'小鲸鱼',messageId:String(list.length+1),
    time:Date.now(),plain:text,tail:text});
   return JSON.stringify({key,ok:true,sent:fault==='failed'?0:1,failed:fault==='failed'?1:0});
  }
 }));
 ctx.on('session/event',(_session,e)=>{if(e.type==='tool/result')receipts.push(e.data.message);});
 const open=()=>activate(ctx,{dataHome,qqOwnerRecall:{ownerQQ:owner,bridgeHome,groupMemory:{'88888':'摄影群','98888':'绘画群'}}});
 const run=async(room,plain,query,{user=owner,token=tokens.get(room),fail=false,spoof,repeat=false}={})=>{
  const list=rows.get(room),agent=agents.get(room);
  if(!repeat)list.push({isSelf:false,isOwner:user===owner,userId:user,sender:user===owner?'合成主人':'合成群友',messageId:String(list.length+1),plain,time:Date.now()+day*86400000});
  const header='【会话令牌】'+token+'（当前会话）\n\n【唤醒】'+room+'\n原因：有新消息\n\n【本次消息快照】\n';
  const input=header+JSON.stringify({messages:[{messageId:list.at(-1).messageId,plain:spoof??plain}]});
  const count=receipts.length;plan=typeof query==='string'?{query}:query;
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
  const sentence='我想在渡轮上看晚霞。';
  await run(a,'你最想做什么？',{key:a,text:sentence});
  const delivered=rows.get(a).at(-1);
  fault='failed';await run(a,'再想想？',{key:a,text:'渡轮发送失败的草稿'});
  fault='missing';await run(a,'还有呢？',{key:a,text:'渡轮未回读的草稿'});fault=null;
  await plugin.close();
  day=1;
  for(const room of [a,p]){
   sessions[room]='next-day-'+randomUUID();tokens.set(room,randomUUID());
   agents.set(room,await ctx.agentLoop.create(sessions[room],{provider:'qq-group-test',model:'fixture'}));
  }
  save();plugin=await open();
  const yesterday=(await run(p,'查摄影群里昨天说过的渡轮','渡轮')).摘录;
  assert.deepEqual(yesterday.map(q=>[q.原话,q.来源,q.消息编号,q.时间]),[[sentence,'小鲸鱼已发送',delivered.messageId,delivered.time]]);
  assert.deepEqual((await run(a,'昨天你说过什么？','渡轮')).摘录,yesterday);
  assert.deepEqual((await run(b,'昨天你说过什么？','渡轮')).摘录,[]);
  await run(p,'昨天你说过什么？','渡轮',{fail:true});
 }finally{await plugin?.close();await ctx.fiber.dispose();await new Promise(r=>http.close(r));}
});
