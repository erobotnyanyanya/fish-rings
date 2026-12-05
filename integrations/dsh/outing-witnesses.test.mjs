import test from 'node:test';
import assert from 'node:assert/strict';
import {groupOutingReport,outingWitnessGuide,privateOutingContext,respondToOutingWitnesses} from './outing-witnesses.mjs';

const msg=(role,text,kind)=>({role,content:[{type:'text',text}],...(kind?{source:{kind}}:{})});
const cue='夜里想看星星那回',ask='那晚我们最后去了哪儿？';
const owner='我刚找到车票，先前说错了，那晚我们去了天文台。',peer='我记得那晚去的是植物园';
const note={ref:'M1',title:cue+'的行程',text:'小杨在群里说：“'+peer+'”。',sourceIds:['group-excerpt']};
const privateNote={ref:'M2',title:'核对结果',text:owner,sourceIds:['owner-original'],quoteSpeaker:'owner'};
const history=[msg('user',cue),msg('assistant','我提过天文台。'),msg('user',owner),msg('assistant','听到你说的了。'),msg('user',ask)];
const frame={workspace:'own',currentDialogue:[{role:'user',text:ask}],memories:[note,privateNote]};
const surface=notes=>msg('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(notes.map(m=>({ref:m.ref,title:m.title,excerpt:m.text,quoteSpeaker:m.quoteSpeaker}))), 'fish-rings-memory');

test('本轮记得哪家属于发言者；只取同一群的实际来话',async()=>{
 const group={workspace:'onebot:group:21',turn:1,speaker:{relation:'group-member',room:'group:21',participantId:'qq:9:group:21:user:32'}};
 assert.equal(groupOutingReport(group,peer),peer);assert.equal(groupOutingReport({...group,workspace:'onebot:group:22'},peer),null);
 assert.equal(groupOutingReport(group,'你记得那晚去的是哪里？'),null);
 group.groupOutingReport=peer;assert.match(outingWitnessGuide(group),/拿不准/u);
 const chat=[msg('user','[小杨] <user_message qq="32" nickname="小杨" mid="7">\n'+peer+'\n</user_message>','plugin:dsh-onebot')];
 const result=await respondToOutingWitnesses(group,chat,null,async(kind,wire)=>{if(kind==='dialogue')return {text:'{"issues":[]}'};assert.deepEqual(wire,chat);return {text:'你记得的是植物园啊。'};});
 assert.equal(result.text,'你记得的是植物园啊。');
 const never=()=>assert.fail('different participant');
 assert.equal(await respondToOutingWitnesses({...group,speaker:{...group.speaker,participantId:'qq:9:group:21:user:33'}},chat,null,never),null);
 const drafts=['那就按你说的算。','我也记得植物园。','你记得的是植物园啊，我倒是说不准。'];
 const checked=await respondToOutingWitnesses(group,chat,null,async kind=>({text:kind==='dialogue'?'{"issues":[]}':drafts.shift()}));
 assert.equal(drafts.length,0);assert.equal(checked.text,'你记得的是植物园啊，我倒是说不准。');
 const foggy=['这地方我记得不太真切了。','你记得植物园，我对最后去哪儿还拿不准。'];
 const uncertain=await respondToOutingWitnesses(group,chat,null,async kind=>({text:kind==='dialogue'?'{"issues":[]}':foggy.shift()}));
 assert.equal(foggy.length,0);assert.equal(uncertain.text,'你记得植物园，我对最后去哪儿还拿不准。');
});

test('当前私聊可见的两份原话按作者并列；同意、分歧都保留原文',async()=>{
 for(const quote of [peer,'我记得那晚去的是天文台']){
  const selected={...note,text:'小杨在群里说：“'+quote+'”。'},f={...frame,memories:[selected,privateNote]};
  const context=privateOutingContext(f,()=>history);assert.equal(context.主人在这段私聊的原话,owner);
  assert.deepEqual(context.同一件事的群聊摘录,[{出处:'M1',发言者:'小杨',原话:quote}]);
  const chat=[...history,surface(f.memories)];
  let attempts=0;
  const answer=await respondToOutingWitnesses(f,chat,ask,async(kind,wire)=>{
   if(kind==='dialogue')return {text:'{"issues":[]}'};
   if(!attempts++){assert.deepEqual(wire,chat);return {text:'那晚去了天文台。'};}
   return {text:quote===peer?'你说的是天文台，小杨记得是植物园，我还说不准。':'你和小杨都记得去的是天文台。'};
  });
  assert.equal(attempts,2);assert.ok(!answer.withheld);
  assert.deepEqual(answer.consultedMemories,['M2','M1']);assert.deepEqual(answer.outingEvidence.map(e=>e.quote),[owner,quote]);
 }
});

test('同一句地点不能替没发布、已停用、换了事件或只在别的会话出现的发言作证',async()=>{
 const fail=()=>assert.fail('should not read history');
 for(const f of [{...frame,workspace:'onebot:group:21'},{...frame,speaker:{relation:'other'}},{...frame,enabled:false}]){
  assert.equal(privateOutingContext(f,fail),null);
 }
 assert.equal(privateOutingContext({...frame,memories:[{...note,title:'赶早班车那回'}]},()=>history),null);
 assert.equal(privateOutingContext(frame,()=>[...history.slice(0,2),msg('user','换个话题，说说朋友吧。'),msg('assistant','好。'),...history.slice(2)]),null);
 assert.equal(privateOutingContext(frame,()=>[...history.slice(0,2),msg('user','另外一天，我们最后去了灯塔。'),...history.slice(3)]),null);
 const changed='赶早班车那回，那晚我们最后去了哪儿？';
 assert.equal(privateOutingContext({...frame,currentDialogue:[{role:'user',text:changed}]},()=>[...history.slice(0,-1),msg('user',changed)]),null);
 assert.equal(await respondToOutingWitnesses(frame,[...history,surface([privateNote])],ask,fail),null);
});

test('只有主人自己的更正时，把去处归给主人原话，只在同一件事里使用',async()=>{
 const own={...frame,memories:[privateNote]};
 const context=privateOutingContext(own,()=>history);
 assert.deepEqual(context,{主人在这段私聊的原话:owner,主人原话出处:'M2'});
 assert.match(outingWitnessGuide({...own,outingAccounts:context}),/主人后来告诉你的/u);
 const chat=[...history,surface([privateNote])];
 const drafts=['那晚最后去了天文台。','你那张车票上写着天文台。','你后来告诉我，找到车票那会儿想起来去了天文台。'];
 const result=await respondToOutingWitnesses(own,chat,ask,async kind=>({text:kind==='dialogue'?'{"issues":[]}':drafts.shift()}));
 assert.equal(drafts.length,0);
 assert.deepEqual(result.consultedMemories,['M2']);
 assert.deepEqual(result.outingEvidence,[{kind:'主人私聊',quote:owner,ref:'M2'}]);
 assert.equal(privateOutingContext(own,()=>[...history.slice(0,-3),msg('user','另一天，我们去了天文台。'),...history.slice(-2)]),null);
 assert.equal(privateOutingContext(own,()=>history.map(m=>m===history[2]?{...m,content:[...m.content,{type:'image'}]}:m)),null);
 for(const note of [{...privateNote,truncated:true},{...privateNote,sourceIds:[]}]){
  assert.equal(privateOutingContext({...own,memories:[note]},()=>history),null);
 }
 assert.equal(privateOutingContext({...own,memories:[privateNote,{ref:'M3',text:'那晚我们去了美术馆。'}]},()=>history),null);
});

test('主人刚说的更正和猜测可直接转述，不用先发布或再确认',async()=>{
 const question='那晚我们最后去了哪儿？';
 const f={workspace:'own',enabled:true,currentDialogue:[{role:'user',text:question}],memories:[]};
 const direct=quote=>[msg('user',quote,'user'),msg('assistant','听到了。'),msg('user',question,'user')];
 for(const quote of ['我刚翻到节目单，先前说错了，那晚我们去了木偶剧场。','我猜那晚我们去了影像馆，但我拿不准。']){
  const chat=direct(quote);
  assert.deepEqual(privateOutingContext(f,()=>chat),{主人在这段私聊的原话:quote,主人原话出处:'本段私聊中的主人发言'});
  const result=await respondToOutingWitnesses(f,chat,question,()=>assert.fail('direct quotation does not need a model review'));
  assert.equal(result.text,'你刚才说：“'+quote+'”');assert.deepEqual(result.consultedMemories,[]);
  assert.deepEqual(result.outingEvidence,[{kind:'主人私聊',quote}]);
 }
 for(const quote of ['如果我们去了木偶剧场就好了。','转发小午的话：“我记得那晚我们去了木偶剧场。”','那晚我朋友去了木偶剧场。']){
  assert.equal(privateOutingContext(f,()=>direct(quote)),null);
 }
 const quote='我记错了，那晚我们去了修复馆。';
 const picture={role:'user',source:{kind:'user'},content:[{type:'image'}]};
 assert.ok(privateOutingContext(f,()=>[picture,msg('assistant','收到。'),...direct(quote)]));
 const withAttachment=direct(quote);withAttachment[0].content.push({type:'image'});
 assert.equal(privateOutingContext(f,()=>withAttachment),null);
 assert.equal(privateOutingContext(f,()=>direct(quote).slice(-1)),null);
 assert.ok(privateOutingContext(f,()=>[msg('user','谈谈午饭吧。'),msg('assistant','好。'),...direct(quote)]));
 assert.equal(privateOutingContext(f,()=>[...direct(quote).slice(0,2),msg('user','谈谈午饭吧。'),msg('assistant','好。'),msg('user',question)]),null);
 assert.equal(privateOutingContext(f,()=>[msg('assistant',quote),msg('assistant','好。'),msg('user',question)]),null);
 const otherQuestion='装灯那回，我们最后去了哪儿？';
 assert.equal(privateOutingContext({...f,currentDialogue:[{text:otherQuestion}]},()=>[...direct(quote).slice(0,2),msg('user',otherQuestion)]),null);
});
