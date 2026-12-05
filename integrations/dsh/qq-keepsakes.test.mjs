import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createUserMessage,LlmAdapter} from '@deepseek-ai/dsh-llm';
import {defineTool} from '@deepseek-ai/dsh-tools';
import {testHost} from './test-host.mjs';
import {activate} from '../dsh-plugin/index.mjs';
import {MemoryTree,RUNS} from '../../claude-code/product/memory-tree/index.mjs';

test('隔离 DSH 在 QQ 私聊与群聊留下四项陪伴记录，从记忆树打开同一条原消息',async()=>{
 mkdirSync(RUNS,{recursive:true});
 const home=mkdtempSync(join(RUNS,'qq-four-')),bridgeHome=join(home,'bridge'),dataHome=join(home,'data');
 mkdirSync(join(bridgeHome,'state'),{recursive:true});
 const owner='76543210',rooms=['private:'+owner,'group:888888'],tokens=['a'.repeat(48),'b'.repeat(48)];
 const sessions={},rows=new Map(rooms.map(room=>[room,[]])),agents=new Map(),wire=[],receipts=[],evidence=[];
 const consoleToken='synthetic-console-token-0123456789';
 writeFileSync(join(bridgeHome,'state','console-token'),consoleToken);
 let rejectRead=false;
 const http=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost'),room=url.searchParams.get('key');
  if(req.headers['x-console-token']!==consoleToken){res.writeHead(401).end();return;}
  if(rejectRead||url.pathname!=='/api/socialV2/recent'||!rooms.includes(room)||req.headers['x-agent-call']!=='1'||tokens[rooms.indexOf(room)]!==req.headers['x-agent-token']){res.writeHead(403).end();return;}
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,key:room,messages:rows.get(room)}));
 });
 await new Promise(r=>http.listen(0,'127.0.0.1',r));
 writeFileSync(join(bridgeHome,'config.json'),JSON.stringify({ownerQQ:owner,consolePort:http.address().port}));
 let seq=1000,day=0,planned,share,plugin,browser,probe;
 const sent=[],sendName='mcp__snowluma__qq_send_message';
 const ctx=await testHost();
 ctx.tools.register(defineTool({name:sendName,description:'合成私聊回执',parameters:{key:{type:'string'},messages:{type:'string'}},
  output:{schema:{type:'string'},render:(_a,v)=>[{type:'text',text:v}]},
  async execute(a){sent.push(a.messages);return 'sent';}}));
 class QqRecorder extends LlmAdapter{
  async listModels(){return [{provider:'qq-room',id:'fixture',name:'隔离 QQ 作答记录器'}];}
  async *stream(request){
   if(request.messages.length===1&&request.messages[0].role==='user'&&request.messages[0].content[0]?.text.startsWith('{')){
    wire.push(JSON.stringify(request.messages));yield {type:'text-delta',text:JSON.stringify(share)};yield {type:'finish',reason:{kind:'stop'}};return;
   }
   if(probe?.length||planned){
    assert.ok(request.tools.some(t=>t.name==='fish_rings_qq_keepsake'));
    const op=probe?.length?probe.shift():{name:'fish_rings_qq_keepsake',args:planned};
    const args=JSON.stringify(op.args),id=randomUUID(),name=op.name;planned=null;
    yield {type:'block-start',index:0,blockType:'tool-call'};
    yield {type:'tool-call-delta',index:0,id,name,argumentsDelta:args};
    yield {type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:args}};
    yield {type:'finish',reason:{kind:'tool-calls'}};return;
   }
   yield {type:'text-delta',text:'合成回执'};yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 ctx.llm.registerAdapter(['qq-room'],new QqRecorder());
 ctx.on('session/event',(_session,e)=>{if(e.type==='tool/result')receipts.push(e.data.message);});
 const configure=()=>activate(ctx,{dataHome,previewPort:0,qqOwnerRecall:{ownerQQ:owner,bridgeHome}});
 const append=(room,text,user=owner)=>{
  const line={isSelf:false,isOwner:user===owner,userId:user,sender:user===owner?'合成主人':'合成群友',messageId:String(++seq),plain:text,tail:text,time:Date.UTC(2026,9,10+day,4)+seq};
  rows.get(room).push(line);return line;
 };
 async function run(room,text,args,{user=owner,error=false,repeat=false,consoleOnly=false,preceding=[]}={}){
  const line=consoleOnly?null:repeat?rows.get(room).at(-1):append(room,text,user),agent=agents.get(room);
  const header='【会话令牌】'+tokens[rooms.indexOf(room)]+'（当前会话）\n\n【唤醒】'+room+'\n原因：有新消息\n\n【本次消息快照】\n';
  planned=args;const n=receipts.length;
  const input=consoleOnly?text:header+JSON.stringify({messages:[...preceding,{messageId:line.messageId,plain:text}]});
  agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:input}]}),'next-turn',true);
  await agent.whenIdle();assert.equal(receipts.length,n+1,text);
  const result=receipts.at(-1),body=result.content.map(c=>c.text).join('');
  if(error){assert.ok(result.isError,body);return body;}
  assert.ok(!result.isError,body);const value=JSON.parse(body);
  evidence.push({room,request:text,messageId:line.messageId,args,value});return value;
 }
 const lookup=(b={})=>plugin.app.invoke('/api/visual/qq-keepsakes',{workspace:'own',...b});
 try{
  plugin=await configure();
  for(const room of rooms){
   sessions[room]='fixture-'+randomUUID();
   agents.set(room,await ctx.agentLoop.create(sessions[room],{provider:'qq-room',model:'fixture'}));
  }
  writeFileSync(join(bridgeHome,'state','sessions.json'),JSON.stringify({sessions}));
  const privateRoom=rooms[0],failure='这次没能确认问题和今天的原答已封存。',leak='本应保密的合成原答';
  for(const fault of ['bridge','answer']){
   rejectRead=fault==='bridge';share={quote:null};
   const line=append(privateRoom,'给以后留个问题：合成'+fault+'？');
   const send=(text)=>({name:sendName,args:{key:privateRoom,messages:text}});
   probe=[send(leak),{name:'fish_rings_qq_keepsake',args:{action:'question'}},send(leak),send(failure)];
   const index=receipts.length;
   const header='【会话令牌】'+tokens[0]+'（当前会话）\n【唤醒】'+privateRoom+'\n【本次消息快照】\n';
   const agent=agents.get(privateRoom);
   agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:header+JSON.stringify({messages:[line]})}]}),'next-turn',true);
   await agent.whenIdle();
   const batch=receipts.slice(index);
   assert.equal(batch.length,4);
   assert.ok(batch[0].isError);assert.ok(batch[2].isError);assert.ok(!batch[3].isError);
   assert.deepEqual(JSON.parse(batch[1].content[0].text),{saved:false,status:'unconfirmed',replyMessages:[failure]});
   assert.deepEqual((await lookup()).items,[]);
  }
  assert.deepEqual(sent,[failure,failure]);rejectRead=false;
  const agentWithoutWake=agents.get(privateRoom),index=receipts.length;
  probe=[{name:'fish_rings_qq_keepsake',args:{action:'question'}},{name:sendName,args:{key:privateRoom,messages:leak}}];
  agentWithoutWake.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'无 QQ 来信的隔离回放'}]}),'next-turn',true);
  await agentWithoutWake.whenIdle();
  assert.equal(JSON.parse(receipts[index].content[0].text).status,'unconfirmed');
  assert.ok(receipts[index+1].isError);
  assert.deepEqual(sent,[failure,failure]);assert.deepEqual((await lookup()).items,[]);
  let privateId;
  for(const room of rooms){
   day=-1;const privateRoom=room===rooms[0],lamp=privateRoom?'蓝台灯':'绿壁灯';
   const yesterday=append(room,lamp+'今天试亮了。');
   day=0;
   const today=append(room,'今天换了它的开关。');
   share={quote:privateRoom?'我想留下那一点蓝光。':null};
   const moment=(await run(room,'把刚才试亮灯的那句存成我们的共同纪念。',{action:'moment',sourceIds:yesterday.messageId,title:lamp+'纪念'})).entry;
   assert.equal(moment.events[0].selected.quote,yesterday.plain);assert.equal(moment.events[0].reply.quote,share.quote);
   const count=wire.length;
   const replay=await run(room,rows.get(room).at(-1).plain,{action:'moment',sourceIds:yesterday.messageId,title:lamp+'纪念'},{repeat:true});
   assert.equal(replay.repeated,true);assert.equal(replay.entry.id,moment.id);assert.equal(wire.length,count);
   assert.equal(replay.replyMessages[1],privateRoom?'我也留了一句：「'+share.quote+'」':'这次我留空。');
   const blocked=await run(room,'控制台代查刚存的纪念。',{action:'find',id:moment.id},{consoleOnly:true,error:true});
   const failed=JSON.parse(blocked.slice(blocked.indexOf('{')));
   assert.deepEqual(failed,{ok:false,status:'not_queried',returnedCount:null,message:'本轮没有可核对的主人 QQ 来信，未执行查询，匹配数量未知。'});
   await run(room,'控制台代存纪念。',{action:'moment'},{consoleOnly:true,error:true});
   const empty=await run(room,'帮我查查紫色风筝。',{action:'find',query:'紫色风筝'});
   assert.deepEqual(empty,{ok:true,status:'queried',returnedCount:0,items:[]});
   const found=await run(room,'找找刚才的灯。',{action:'find',id:moment.id});
   assert.equal(found.status,'queried');assert.equal(found.returnedCount,1);
   assert.equal(moment.events[0].sources[1].userId,owner);
   const dated=await run(room,'这个说法那天就说过吗？',{action:'find',query:'试亮了'});
   assert.equal(dated.items.length,1);
   assert.deepEqual(dated.items[0].selectedSource,{role:'主人',sender:yesterday.sender,messageId:yesterday.messageId,date:'2026-10-09',quote:yesterday.plain});
   assert.equal(dated.items[0].matchedReplies,undefined);
   assert.equal(dated.replyMessages,undefined);
   const correction=(await run(room,'纠正一下，昨天试亮，今天才换开关。',{action:'correct',id:moment.id,sourceIds:yesterday.messageId+','+today.messageId,title:lamp+'的两天'})).entry;
   assert.deepEqual(correction.events[0].sources.slice(1,3).map(s=>s.text),[yesterday.plain,today.plain]);
   assert.ok(today.time-yesterday.time>=86400000);
   assert.equal((await lookup({id:moment.id})).items[0].revisions[0].id,correction.id);
   share={quote:'封存的旧答'+lamp};
   const left=await run(room,'给以后留个问题：再看到这盏灯，你先想到什么？',{action:'question',...(privateRoom?{id:moment.id}:{sourceIds:yesterday.messageId}),prompt:'下次想起这盏灯最难忘的是什么？',title:lamp+'的问题'});
   assert.ok(left.replyMessages[0].includes(privateRoom?'已封存':'再看到这盏灯，你先想到什么？'));
   assert.ok(!JSON.stringify(left).includes(share.quote));
   const question=privateRoom?(await lookup({id:left.id})).items[0]:left.entry;
   assert.equal(question.events[0].prompt,'再看到这盏灯，你先想到什么？');
   assert.equal(question.events[0].promptSource.messageId,rows.get(room).at(-1).messageId);
   assert.equal(question.events[0].selected.messageId,yesterday.messageId);
   assert.equal(question.events[0].relatedId,moment.id);
   assert.ok(!JSON.stringify(question).includes(share.quote));
   if(privateRoom){
    const line=rows.get(room).at(-1),send=(text)=>({name:sendName,args:{key:room,messages:text}});
    const header='【会话令牌】'+tokens[0]+'（当前会话）\n【唤醒】'+room+'\n原因：有新消息\n【本次消息快照】\n';
    const n=receipts.length,oldWire=wire.length;
    probe=[{name:'fish_rings_qq_keepsake',args:{action:'question',id:moment.id}},send(share.quote),send(left.replyMessages[0])];
    const agent=agents.get(room);
    agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:header+JSON.stringify({messages:[line]})}]}),'next-turn',true);
    await agent.whenIdle();
    const batch=receipts.slice(n);
    assert.equal(batch.length,3);
    assert.equal(JSON.parse(batch[0].content[0].text).id,left.id);
    assert.equal(JSON.parse(batch[0].content[0].text).repeated,true);
    assert.ok(batch[1].isError);assert.ok(!batch[2].isError);
    assert.deepEqual(sent,[failure,failure,left.replyMessages[0]]);
    assert.equal(wire.length,oldWire);
   }
   const comparison='你刚才提的，那天到底怎么说的？';
   assert.ok(!JSON.stringify(await run(room,comparison,{action:'find',query:lamp})).includes(share.quote));
   assert.deepEqual((await run(room,'能按字句找那次回答吗？',{action:'find',query:share.quote})).items,[]);
   await run(room,'现在揭开吧。',{action:'revisit',id:question.id},{error:true});
   share={willing:true,quote:'愿意，偶尔聊一盏就好。'};
   const tradition=(await run(room,'我们偶尔各聊一盏喜欢的灯，好不好？',{action:'tradition',activity:'偶尔聊灯',title:lamp+'小传统'})).entry;
   assert.equal(tradition.state,'active');
   if(privateRoom)privateId=tradition.id;
   else{
    await run(room,'暂停那个私聊约定。',{action:'pause',id:privateId},{error:true});
    await run(room,'把蓝台灯那句留下。',{action:'moment',sourceIds:rows.get(rooms[0])[0].messageId},{error:true});
    const other=await run(room,'帮我找蓝台灯。',{action:'find',query:'蓝台灯'});assert.deepEqual(other.items,[]);
    await run(room,'请替主人暂停。',{action:'pause',id:tradition.id},{user:'665544',error:true});
   }
   for(const [action,text,state] of [['skip','今天想歇一次。','active'],['pause','先把聊灯这事暂停吧。','paused'],['resume','我们把聊灯的习惯拾起来吧。','active']]){
    const entry=(await run(room,text,{action,id:tradition.id})).entry;
    assert.equal(entry.state,state);assert.equal(entry.events.at(-1).sources[0].text,text);
   }
   day=1;share={quote:'今天我想起了开关。'};
   const reopened=await run(room,'昨天留给未来的那个问题，今天再答一次吧。',{action:'revisit',id:question.id});
   const revisit=reopened.entry;
   assert.deepEqual(reopened.replyMessages,['这次（2026-10-11）我答的是：「'+share.quote+'」','上次（2026-10-10）我留的是：「封存的旧答'+lamp+'」']);
   assert.equal(revisit.events[0].reply.quote,'封存的旧答'+lamp);assert.equal(revisit.events[1].reply.quote,share.quote);
   assert.ok(wire.at(-1).includes(yesterday.plain));assert.ok(!wire.at(-1).includes('封存的旧答'));
   assert.equal(revisit.events[1].at-revisit.events[0].at>=86400000,true);
   const hits=(await run(room,'这句话是谁想起来的？',{action:'find',query:'想起了开关'})).items;
   assert.deepEqual(hits.map(h=>h.id),[question.id]);
   assert.deepEqual(hits[0].selectedSource,{role:'主人',sender:yesterday.sender,messageId:yesterday.messageId,date:'2026-10-09',quote:yesterday.plain});
   assert.deepEqual(hits[0].matchedReplies,[{speaker:'小鲸鱼',action:'revisit',date:'2026-10-11',at:revisit.events[1].at,quote:share.quote}]);
   assert.equal(hits[0].relatedReplies,undefined);
   const compared=await run(room,comparison,{action:'find',query:'想起了开关'});
   assert.equal(compared.returnedCount,1);
   assert.deepEqual(compared.items[0].matchedReplies,hits[0].matchedReplies);
   assert.deepEqual(compared.items[0].relatedReplies,[{speaker:'小鲸鱼',action:'question',date:'2026-10-10',at:revisit.events[0].at,quote:'封存的旧答'+lamp}]);
   assert.equal(compared.replyMessages,undefined);
   if(!privateRoom){
    const ask='你怎么知道我说的是「想起了开关」？';
    const receipt=await run(room,ask,{action:'find',query:'红灯罩'});
    assert.deepEqual(receipt.questionBy,{role:'主人',sender:rows.get(room).at(-1).sender,quote:ask});
    assert.equal(receipt.matchedQuery,'想起了开关');
    assert.deepEqual(receipt.items,hits);
    assert.equal(receipt.replyMessages,undefined);
    assert.equal(receipt.reading,undefined);
    const why='你当时为什么觉得那个开关是新装的？',search={action:'find',query:'新装'};
    const peer=append(room,'我家的开关还没换。','665544');
    const paraphrase=await run(room,why,search,{preceding:[peer]});
    assert.equal(paraphrase.matchedQuery,'开关');
    assert.deepEqual(paraphrase.currentGroupQuote,{role:'群友',sender:peer.sender,messageId:peer.messageId,date:'2026-10-11',quote:peer.plain});
    const mismatch=await run(room,why,search,{preceding:[{...peer,plain:'另一句'}]});
    assert.equal(mismatch.currentGroupQuote,undefined);
    assert.ok(paraphrase.items.some(item=>item.matchedReplies?.some(reply=>reply.quote===share.quote)));
    assert.equal(paraphrase.replyMessages,undefined);
   }
   const earlier=(await run(room,'上次的原答能找回来吗？',{action:'find',query:'封存的旧答'})).items;
   assert.deepEqual(earlier.map(h=>h.matchedReplies[0].quote),['封存的旧答'+lamp]);
  }
  await plugin.close();plugin=await configure();
  assert.equal((await lookup()).items.length,8);
  assert.deepEqual((await lookup({workspace:'example'})).items,[]);
  const {chromium}=await import('playwright-core');
  browser=await chromium.launch({headless:true,...(process.env.FISH_RINGS_TEST_BROWSER?{executablePath:process.env.FISH_RINGS_TEST_BROWSER}:{channel:'msedge'})});
  const page=await browser.newPage();await page.goto(plugin.app.origin+'/memory');
  await page.locator('#historyTab').click();
  for(const [lamp,room] of [['蓝台灯',rooms[0]],['绿壁灯',rooms[1]]]){
   const entry=page.locator('details.changed-memory').filter({has:page.locator('summary').filter({hasText:'纠正 · '+lamp+'的两天'})});
   await entry.locator('summary').first().click();
   const proof=evidence.find(e=>e.room===room&&e.args.action==='correct').value.entry.events[0].sources;
   for(const [i,line] of proof.entries()){
    const source=entry.locator('.source-reference').nth(i);await source.locator('summary').click();
    assert.equal(await source.locator('blockquote').innerText(),line.text);
    assert.ok((await source.innerText()).includes('QQ 消息 '+line.messageId));
   }
  }
  await browser.close();browser=null;
  share={willing:false,quote:'不想定期排，不过偶尔各聊一件挺好。'};
  const declined=(await run(rooms[1],'把烦恼排行当个小传统，你愿意吗？',{action:'tradition',activity:'烦恼排行'})).entry;
  assert.equal(declined.state,'declined');assert.equal(declined.events[0].reply.quote,share.quote);
  await run(rooms[1],'继续那个排行榜吧。',{action:'resume',id:declined.id},{error:true});
  const targetId=evidence.find(e=>e.room===rooms[0]&&e.args.action==='moment').value.entry.id;
  const [target]=(await lookup({id:targetId})).items;
  const original=target.events[0].sources.find(s=>s.messageId===target.events[0].selected.messageId);
  const root=plugin.app.root;await plugin.close();
  let tree=await MemoryTree.open(root,{dataHome}),restriction;
  try{restriction=await tree.restrict(original.sourceId);}finally{await tree.close();}
  plugin=await configure();
  assert.deepEqual((await lookup({id:target.id})).items,[]);
  assert.deepEqual((await lookup({query:'封存的旧答蓝台灯'})).items,[]);
  assert.equal((await lookup({query:'绿壁灯纪念'})).items.length,1);
  const ask='你怎么知道她指的是那一点蓝光？',findReply={action:'find',query:'红灯罩'};
  const paused=await run(rooms[0],ask,findReply);
  assert.equal(paused.status,'queried');assert.deepEqual(paused.items,[]);
  assert.deepEqual(paused,{ok:true,status:'queried',returnedCount:0,items:[]});
  assert.ok(!JSON.stringify(paused).includes(original.text));
  await plugin.close();tree=await MemoryTree.open(root,{dataHome});
  try{
   const ownerControl={principalRef:'actor-owner',scopeId:'owner-test',purpose:'control',capabilityRefs:['owner-control'],logicalSessionId:'prototype-session',decisionTick:10,recoveryEvidenceRefs:[]};
   const release=await tree.archive.call('acceptControl',ownerControl,{operationId:randomUUID(),kind:'release_restriction',targets:[],purposes:[],basisRefs:['合成主人恢复本次临时停用'],referencedControlIds:[restriction.controlId]});
   assert.equal(release.status,'accepted');
  }finally{await tree.close();}
  plugin=await configure();
  const restored=await run(rooms[0],ask,findReply);
  assert.deepEqual(restored.items.map(i=>i.id),[target.id]);
  assert.equal(restored.matchedQuery,'那一点蓝光');
  assert.equal(restored.items[0].selectedSource.messageId,original.messageId);
  assert.deepEqual((await lookup({id:target.id})).items[0],target);
  writeFileSync(join(home,'synthetic-receipts.json'),JSON.stringify({evidence,partnerRequests:wire},null,2));
  console.log('合成 QQ 回执及作答输入',join(home,'synthetic-receipts.json'));
 }finally{await browser?.close();await plugin?.close();await ctx.fiber.dispose();await new Promise(r=>http.close(r));}
});
