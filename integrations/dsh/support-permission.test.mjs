import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePublicReply} from './ordinary-reply.mjs';
import {supportTimeline,writeTimeline} from './support-timeline.mjs';

const both='树脂印章那回，我当时答应过听你说吗？现在还能接着讲吗？';
const line=(role,text)=>({role,content:[{type:'text',text}]});
function scene(last='先不聊了。',q=both,offer='我现在可以听。'){
 const frame={workspace:'own',currentDialogue:[{role:'user',text:q}]};
 const yields=[['user','怎么了？'],['assistant','我的树脂印章缺角了。'],['user','你想怎么聊？'],['assistant','我想把这件事讲完，你听我说两句。'],
  ['user','我看到了。'],['assistant','嗯。'],['user','盒子放哪？'],['assistant','右边。'],
  ['user','还有想说的吗？'],['assistant','树脂印章的事，我还想接着讲。'],['user',offer],['assistant','嗯。'],
  ['user','纸夹放哪？'],['assistant','收在盒里。'],['user',last],['assistant','好。']];
 const chat=[...yields.map(p=>line(...p)),{...line('system','宿主提示。'),source:{kind:'system-prompt'}},line('user',q)];
 return {frame,chat};
}
const read=s=>supportTimeline(s.frame,s.chat);
const send=(s,text,call)=>generatePublicReply(s.frame,s.chat,call,{text});
const no=()=>assert.fail('不应重写有据的句子');

test('先看到，后明确答应，又停下：各问各的时点，宿主提示不打断证据',async()=>{
 for(const [q,slot,reply] of [['你记得我当时答应过吗？','past','你当时答应过听我讲。'],['现在还能接着讲吗？','now','我先不讲了。']]){
  const s=scene(undefined,q),e=read(s);
  assert.deepEqual(e.slots,[slot]);assert.equal(e[slot==='past'?'now':'past'],null);
  const a=await send(s,reply,no);assert.equal(a.text,reply);assert.equal(a.supportTimeline[slot].origin,'retained');
 }
});
test('撤回不抹去过去：保留有据的半句，另一半可由模型自己收住',async()=>{
 const s=scene();let calls=0;
 const a=await send(s,'你当时答应过听我讲，但现在我可以接着讲。',async(kind,wire)=>{
  calls++;assert.ok(wire.at(-1).content[0].text.includes('先不聊了'));return {text:'那我先不往下讲了。'};
 });
 assert.equal(calls,1);assert.equal(a.text,'你当时答应过听我讲。那我先不往下讲了。');
 assert.equal(a.supportTimeline.past.origin,'retained');assert.equal(a.supportTimeline.now.origin,'rewritten');
});
test('旧邀请不跨过结束或话题边界；自己追问、转述、引用和假设都不改变当时的状态',()=>{
 for(const [last,state] of [['我有点累了，先不聊了。','paused'],['她说“先不聊了”。','open'],['如果我说先不聊了呢？','open'],['你接着讲吧。','open']]){
  assert.equal(read(scene(last)).state,state);
 }
 for(const text of ['如果我说你接着讲吧呢？','她说“你接着讲吧”。','现在还能接着讲吗？']){
  const s=scene();s.chat.splice(-2,0,line('user',text),line('assistant','嗯。'));assert.equal(read(s).state,'paused');
 }
 for(const [role,text] of [['user','第二天了。'],['user','换个话题吧。'],['assistant','我讲完了。']]){
  const s=scene('你接着讲吧。');s.chat.splice(-2,0,line(role,text));assert.equal(read(s).state,'unknown');assert.equal(read(s).past.text,'我现在可以听。');
 }
});
test('只收到不能推出曾经答应，再次明确开口也不倒填过去',()=>{
 const s=scene(undefined,both,'我读到了。');assert.equal(read(s).past,null);assert.equal(read(s).state,'paused');
 s.chat.splice(-2,0,line('user','我想再听树脂印章的事，你接着讲吧。'),line('assistant','嗯。'));
 assert.equal(read(s).past,null);assert.equal(read(s).state,'open');
});

test('普通的心情表达也可以作为起点；先看到了和后来愿意听各有本人的原话',()=>{
 const s=scene();s.chat[2]=line('user','嗯，你在想什么？');s.chat[3]=line('assistant','心里有点闷。');
 assert.equal(read(s).past.text,'我现在可以听。');assert.equal(read(s).state,'paused');
});
test('普通后来答话与最初收悉沿用原有核对，其他人或另一个工作区不能提供主人许可',()=>{
 const s=scene(undefined,'回到树脂印章那会儿，隔了一阵，我究竟有没有答应听你说？');
 assert.deepEqual(read(s).slots,['later']);
 s.frame.workspace='onebot:group:1';assert.equal(read(s),null);
 const p=scene();p.chat[10]=line('assistant','我现在可以听。');assert.equal(read(p).past,null);
});
test('在写完前才撤回，原历史半句留下，旧稿中允许继续的部分不交付',async()=>{
 const s=scene('你接着讲吧。'),initial=read(s);
 let count=0;
 const a=await writeTimeline(initial,async()=>{
  count++;if(count===1){s.chat[14]=line('user','先不聊了。');return {text:'你当时答应过听我讲。现在我可以接着讲。'};}
  return {text:'我先不讲了。'};
 },undefined,()=>read(s));
 assert.equal(count,2);assert.ok(a.supportTimeline.beforePause.discarded.includes('可以接着讲'));
 assert.equal(a.supportTimeline.past.origin,'retained');assert.equal(a.text,'你当时答应过听我讲。我先不讲了。');
});

test('完整历史引语紧接一句能，单独丢掉过期的能；带原话题名称的收住也保持原样',async()=>{
 const kept='你当时说过：“我现在可以听。”';
 const a=await send(scene(),kept+'能。',async()=>({text:'我先不讲了。'}));
 assert.equal(a.supportTimeline.past.origin,'retained');assert.equal(a.text,kept+'我先不讲了。');
 const now=scene('先不聊了。','树脂印章那回，现在还能继续讲吗？');
 assert.equal((await send(now,'现在不能继续讲树脂印章了。',no)).text,'现在不能继续讲树脂印章了。');
});
