import assert from 'node:assert/strict';
import test from 'node:test';
import {generatePublicReply} from './ordinary-reply.mjs';
import {firstOutingQuestion,outingExchange} from './outing-outcome.mjs';

const msg=(role,text)=>({role,content:[{type:'text',text}]});
const own={workspace:'own'};
const plan='我提议去玻璃工坊。',ask='后来我们到底去了哪家？';
const history=[msg('user','说的是吹玻璃那回。'),msg('assistant',plan),msg('user',ask)];
const frame=line=>({...own,currentDialogue:[{role:'user',text:line}]});

const nextDay='想看吹玻璃的那回，我们最后去哪儿了？';
test('主人更正刚报过的结果时，旧提议、旧报告和新作者各自可核',async()=>{
 const previous='那晚我们哪儿也没去。',update='我找到了收据，先前说错了，那晚我们去了钟楼。';
 const turns=[...history,msg('assistant','去处还说不准。'),msg('user',previous),msg('assistant','原来没去成。'),msg('user',update)];
 const wrong='收据上写着去了钟楼。',right='我提过工坊，不过你查过之后说，那晚最后去了钟楼。';
 const outputs=[JSON.stringify({proposal:plan,outcome:{index:4,quote:previous}}),wrong,'{"issues":[]}',right,'{"issues":[]}'];
 let writes=0;
 const answer=await generatePublicReply(frame(update),turns,async(kind,wire)=>{
  if(kind==='low'){
   const facts=JSON.parse(wire[1].content[0].text);
   assert.deepEqual(facts.主人现在更正,{谁:'主人',原话:update});assert.equal(facts.主人先前报的结果.原话,previous);assert.equal(facts.小鲸鱼先前的原话,plan);writes++;
  }
  return {text:outputs.shift()};
 });
 assert.equal(writes,2);assert.equal(answer.text,right);
 for(const line of ['更正一下，另外一天我们去了钟楼。','我没有说错，那晚我们去了钟楼。','你是说我记错了、我们去了钟楼？']){
  assert.equal(outingExchange(own,[...turns.slice(0,-1),msg('user',line)],line),null);
 }
 const grounded='我翻到车票了，那晚我们最后去了钟楼。';
 assert.ok(outingExchange(own,[...turns.slice(0,-1),msg('user',grounded)],grounded)?.correcting);
});

test('隔天的逐字更正按本轮可见的作者和标题识别；原话的“刚”属于过去',async()=>{
 const title='想看吹玻璃那回',text='我刚翻到收据，先前说错了，我们最后去了钟楼。',note={ref:'M1',title,text,sourceIds:['corrected'],quoteSpeaker:'owner'};
 const stamped={ref:note.ref,title,excerpt:text,quoteSpeaker:'owner'};
 for(const visible of [stamped,{...stamped,ref:'M2'},{...stamped,quoteSpeaker:'unverified'}]){
  const known=visible.ref===note.ref&&visible.quoteSpeaker==='owner';
  // The selected sentence is real, but the reader paraphrased the cue. Both
  // the confirmed heading and the question still contain the exact event.
  const calls=known?[JSON.stringify({number:1,cue:'去钟楼',clue:'最后去哪儿'}),'你刚才说去了钟楼。','{"issues":[]}','你后来翻到收据，跟我说去了钟楼。','{"issues":[]}']:['我想不起来。','{"issues":[]}'];
  const answer=await generatePublicReply({...frame(nextDay),memories:[note]},fresh([visible]),async(kind,wire)=>{
   if(!known)assert.ok(!JSON.stringify(wire).includes('钟楼'));
   return {text:calls.shift()};
  });
  assert.equal(calls.length,0);assert.deepEqual(answer.consultedMemories,known?['M1']:[]);
  if(known){assert.equal(answer.outingEvidence[0].quoteSpeaker,'owner');assert.equal(answer.outingEvidence[0].cue,'想看吹玻璃');}
 }
});

function fresh(notes){
 return [msg('user',nextDay),{...msg('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(notes)),source:{kind:'fish-rings-memory'}}];
}

test('有两次同名活动的结果，或问题指另一场活动时，不采用单一更正',async()=>{
 const candidates=['我们实际去了钟楼。','我们去了灯塔。'].map((text,i)=>({ref:'M'+(i+1),title:'想看吹玻璃那回',text,sourceIds:['source'+i],quoteSpeaker:'owner'}));
 for(const notes of [candidates,[{...candidates[0],title:'修钟那回'}]]){
  const surface=notes.map(n=>({...n,excerpt:n.text}));
  const answer=await generatePublicReply({...frame(nextDay),memories:notes},fresh(surface),async(kind,wire)=>{
   if(kind==='low'){assert.doesNotMatch(JSON.stringify(wire),/钟楼|灯塔/u);return {text:'我记不清。'};}
   return {text:wire[0].content[0].text.includes('候选里')?'{"number":1,"cue":"钟楼","clue":"最后"}':'{"issues":[]}'};
  });
  assert.deepEqual(answer.consultedMemories,[]);
 }
});

test('新私聊找不到这次的笔记时，写答复不会读到未采用的结果或用问题编场景',async()=>{
 const secret={ref:'M1',text:'我们后来去了钟楼。',sourceIds:['private']};
 const responses=['只记得你那晚吹过玻璃。','{"issues":[]}','最后去哪里，我记不准。','{"issues":[]}'];
 const seen=[];
 const answer=await generatePublicReply({...frame(nextDay),memories:[secret]},fresh([]),async(kind,wire)=>{
  assert.ok(!JSON.stringify(wire).includes(secret.text));
  seen.push({kind,wire});return {text:responses.shift()};
 });
 assert.ok(!JSON.stringify(seen[0].wire).includes('吹玻璃'));
 assert.ok(!JSON.stringify(seen[2].wire).includes('吹过玻璃'));
 assert.equal(answer.text,'最后去哪里，我记不准。');assert.deepEqual(answer.outingEvidence,[]);
 assert.deepEqual(seen.map(c=>c.kind),['low','dialogue','low','dialogue']);
});

test('只认当前可读原句中的结果，预约通知、疑问、猜测和决定不去都不能作成行证据',async()=>{
 const proposals='吹玻璃那回，我提议去工坊。';
 for(const [detail,canAnswer] of [
  ['主人收到了预约取消的通知。',false],['主人问我们是不是去了钟楼？',false],
  ['主人猜那晚去了钟楼。',false],['主人决定不去了。',false],['主人说我们那晚去了钟楼。',true]
 ]){
  const note={ref:'M1',text:proposals+detail,sourceIds:['evt']},chosen=JSON.stringify({number:1,cue:'吹玻璃',clue:'吹玻璃'});
  const calls=[];
  const answer=await generatePublicReply({...frame(nextDay),memories:[note]},fresh([note]),async(kind,wire)=>{
   calls.push(kind);
   if(kind==='low'){
    const material=JSON.parse(wire[1].content[0].text);
    assert.deepEqual(material.map(m=>m.项目),canAnswer?['提议','结果']:['提议']);
    return {text:canAnswer?'你后来告诉我去了钟楼。':'我只记得提议去工坊，最后成没成我说不准。'};
   }
   return {text:wire[0].content[0].text.includes('候选里')?chosen:'{"issues":[]}'};
  });
  assert.equal(calls.length,canAnswer?4:3);assert.deepEqual(answer.consultedMemories,['M1']);
  if(canAnswer)assert.equal(answer.outingEvidence.at(-1).quote,detail);
 }
});

test('旧私聊中的问题、群聊、未来的约会和不同事件的无效引文保持各自范围',async()=>{
 for(const f of [{workspace:'example'},{workspace:'onebot:group:1'},{...own,speaker:{participantId:'a'}}]){
  assert.equal(firstOutingQuestion(f,fresh([]),nextDay),false);
 }
 assert.equal(firstOutingQuestion(own,[msg('assistant','还有别的事吗？'),...fresh([])],nextDay),false);
 assert.equal(firstOutingQuestion(own,[msg('user','上次那家不开，明天最后去哪儿？')],'上次那家不开，明天最后去哪儿？'),false);
 const note={ref:'M2',text:'修钟那回，主人说后来去了北门。',sourceIds:['clock']};
 const answer=await generatePublicReply({...frame(nextDay),memories:[note]},fresh([note]),async(kind,wire)=>{
  if(kind==='low'){
   assert.ok(!JSON.stringify(wire).includes('北门'));return {text:'记不清了。'};
  }
  return {text:wire[0].content[0].text.includes('候选里')?'{"number":1,"cue":"吹玻璃","clue":"吹玻璃"}':'{"issues":[]}'};
 });
 assert.deepEqual(answer.outingEvidence,[]);
});

test('行程复核误回成聊天时重核同一草稿，连续两次格式错误仍不交付',async()=>{
 for(const last of ['{"issues":[]}','还是一段聊天']){
  const responses=['我想不起来了。','我来跟主人聊两句。',last],reviews=[];
  const answer=await generatePublicReply(frame(nextDay),fresh([]),async(kind,wire)=>{
   if(kind==='dialogue')reviews.push(wire.at(-1));return {text:responses.shift()};
  });
  assert.equal(responses.length,0);assert.deepEqual(reviews[0],reviews[1]);
  assert.equal(!!answer.withheld,last!=='{"issues":[]}');
 }
});

test('回问行程时复核能看见提议，修订凭空添加的到访',async()=>{
 const draft='我们去了玻璃工坊。',fixed='我只记得提议去工坊，最后去了哪里我拿不准。';
 const replies=[JSON.stringify({proposal:plan,outcome:null}),draft,JSON.stringify({issues:[{claim:draft,reason:'只有提议'}]}),fixed,'{"issues":[]}'];
 const calls=[];
 const answer=await generatePublicReply(frame(ask),history,async(kind,wire)=>{
  calls.push({kind,wire});return {text:replies.shift()};
 });
 assert.equal(answer.text,fixed);assert.deepEqual(calls.map(c=>c.kind),['dialogue','low','dialogue','low','dialogue']);
 const review=JSON.parse(calls[2].wire.at(-1).content[0].text);
 assert.equal(review.提议原句,plan);assert.equal(review.这轮主人原话,ask);
});

test('新报告保留原句的说话人和限定，新消息不能倒写成先前记错',async()=>{
 for(const update of ['后来我们去了钟楼。','我猜我们去了钟楼。','你是说我们去了钟楼吗？']){
  const turns=[...history,msg('assistant','我只记得当时的提议，后来去了哪我拿不准。'),msg('user',update)];
  // Even if the reader cuts a conditional or question down to a fragment,
  // the writer gets the whole utterance and the actual preceding exchange.
  const selection=JSON.stringify({proposal:plan,outcome:{index:4,quote:'去了钟楼'}});
  const drafts=[selection,'那我记错了。','{"issues":[]}','嗯，我听到你说的了。','{"issues":[]}'];
  const calls=[];
  const answer=await generatePublicReply(frame(update),turns,async(kind,wire)=>{
   calls.push({kind,wire});return {text:drafts.shift()};
  });
  assert.equal(drafts.length,0);assert.equal(answer.relationshipEdits.length,1);
  const writer=calls[1].wire,material=JSON.parse(writer[1].content[0].text);
  assert.deepEqual(material.关于结果的材料,{谁:'主人',原话:update});
  assert.deepEqual(writer.slice(-3),turns.slice(-3));
 }
});

test('早已报告到访时允许读到同一会话的结果，未露出的笔记和退下的记忆块不可作依据',async()=>{
 const known='我们那晚后来确实去了钟楼。';
 const hidden='另一次去了北门。';
 const note={text:hidden,sourceIds:['hidden'],title:'旁的事'};
 const retired={...msg('user',hidden),source:{kind:'fish-rings-memory-retired'}};
 const chat=[msg('user',known),retired,...history];
 let calls=0;
 const answer=await generatePublicReply({...frame(ask),memories:[note]},chat,async(kind,wire)=>{
  assert.ok(!JSON.stringify(wire).includes(hidden));
  if(calls++===0)return {text:JSON.stringify({proposal:plan,outcome:{index:0,quote:known}})};
  if(kind==='low'){
   assert.deepEqual(JSON.parse(wire[1].content[0].text).关于结果的材料,{谁:'主人',原话:known});
   return {text:'我当时提议去工坊，你说过最后去了钟楼。'};
  }
  return {text:'{"issues":[]}'};
 });
 assert.equal(calls,3);assert.match(answer.text,/去了钟楼/u);
});

test('换话题、其他工作台和群聊不接续主人这次行程',()=>{
 for(const other of [{workspace:'example'},{workspace:'onebot:group:1'},{...own,speaker:{participantId:'a'}}]){
  assert.equal(outingExchange(other,history,ask),null);
 }
 for(const line of ['今天我们去了公园。','我有另外一件事。']){
  assert.equal(outingExchange(own,[...history,msg('assistant','结果我拿不准。'),msg('user',line)],line),null);
 }
 assert.equal(outingExchange(own,[...history,msg('assistant','先聊别的。'),msg('user',ask)],ask),null);
});

test('截出场馆名仍能识别是谁提议，旧场馆只换了安排也不能推出没成行',async()=>{
 const earlier='是你提议去钟楼，后来我就提议去玻璃工坊。';
 const chat=[msg('assistant',earlier),msg('user',ask)];
 const selection=JSON.stringify({proposal:'玻璃工坊',outcome:null});
 const swapped='你当时提议去玻璃工坊，我不知道后来去了哪里。';
 const invented='我记得钟楼那趟没去成，但后来去了哪里我拿不准。';
 const correct='你提议去钟楼，我后来提议去玻璃工坊，最后哪里成了我还不知道。';
 const results=[selection,swapped,'{"issues":[]}',invented,'{"issues":[]}',correct,'{"issues":[]}'];
 const answer=await generatePublicReply(frame(ask),chat,async(kind,wire)=>{
  if(kind==='low')assert.equal(JSON.parse(wire[1].content[0].text).小鲸鱼先前的原话,'我就提议去玻璃工坊。');
  return {text:results.shift()};
 });
 assert.equal(results.length,0);assert.equal(answer.text,correct);
 assert.deepEqual(answer.relationshipEdits.map(e=>e.draft),[swapped,invented]);
});
