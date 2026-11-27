import assert from 'node:assert/strict';
import test from 'node:test';
import {generatePublicReply} from './ordinary-reply.mjs';
import {outingExchange} from './outing-outcome.mjs';

const msg=(role,text)=>({role,content:[{type:'text',text}]});
const own={workspace:'own'};
const plan='我提议去玻璃工坊。',ask='后来我们到底去了哪家？';
const history=[msg('user','说的是吹玻璃那回。'),msg('assistant',plan),msg('user',ask)];
const frame=line=>({...own,currentDialogue:[{role:'user',text:line}]});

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
