import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePublicReply} from './ordinary-reply.mjs';
import {supportTimeline} from './support-timeline.mjs';
import {roleClaim,roleSlots} from './support-roles.mjs';

const both='还记得当时谁想讲什么，谁答应听？';
const line=(role,text,id)=>({role,id,content:[{type:'text',text}]});
function scene(question=both,owner='我现在可以听。'){
 const rows=[['user','你想从什么说起？'],['assistant','我想跟你讲讲竹节笔筒的事。'],['user',owner],['assistant','嗯。'],
  ['user','水杯放稳了吗？'],['assistant','放稳了。'],['user',question]];
 return {frame:{workspace:'own',currentDialogue:[{role:'user',text:question}]},chat:rows.map(([r,t],i)=>line(r,t,i+1))};
}
const read=s=>supportTimeline(s.frame,s.chat);
const send=(s,text,f)=>generatePublicReply(s.frame,s.chat,f,{text});
const no=()=>assert.fail('完整的有据回答应当留在原处');

test('愿讲的具体事和愿听的人可以分别追问，主语开头不被误当作话题名',()=>{
 for(const [q,keys] of [['你那会儿想讲哪件事？',['wish']],['我们俩之前谁说可以听你讲？',['listener']],[both,['wish','listener']]]){
  const e=read(scene(q));assert.deepEqual(e.slots,keys);assert.equal(e.subject,'竹节笔筒');assert.equal(e.wish.id,2);assert.equal(e.listener.id,3);
 }
 for(const q of ['谁当时答应听我讲？','他俩当时谁答应听？','先前谁答应听音乐？','我今天想聊聊竹节笔筒。'])assert.deepEqual(roleSlots(q),[]);
});
test('只问本人想讲哪件时保留简短题名，合问或另问是谁时需要说话人',async()=>{
 const a=scene('你那会儿想讲哪件事？');
 assert.equal((await send(a,'讲竹节笔筒的事。',no)).text,'讲竹节笔筒的事。');
 assert.equal(roleClaim('竹节笔筒的事。','wish',read(scene())),false);
 assert.equal(roleClaim('竹节笔筒的事。','wish',read(scene('当时谁想讲哪件事？'))),false);
});
test('可以用自己的话转述；半句换了说话人、心愿变经历或改变时间都过不了',async()=>{
 const s=scene(),e=read(s),a='那会儿是我想讲竹节笔筒的事。那时答应听的人是你。';
 const result=await send(s,a,no);assert.equal(result.text,a);assert.equal(result.supportTimeline.wish.origin,'retained');assert.equal(result.supportTimeline.listener.origin,'retained');
 for(const t of ['主人想讲竹节笔筒。','我当时讲完竹节笔筒的事。','我那时想讲水杯的事。','我想讲竹节笔筒，因为你很伤心。'])assert.equal(roleClaim(t,'wish',e),false);
 for(const t of ['当时是我答应听的。','你当时听完了。','那时答应听水杯的是你。','你现在可以听了。','你那时想听我讲竹节笔筒。'])assert.equal(roleClaim(t,'listener',e),false);
});
test('只补一边；单独读到或晚点可能有空，照引和转述需要原话支持',async()=>{
 const s=scene(),a='我那时想聊的是竹节笔筒的事。',b='那时答应听的人是你。';
 for(const [text,replacement,slot] of [[a+'我答应听。',b,'wish'],['我想讲水杯的事。'+b,a,'listener']]){
  let n=0;
  const r=await send(s,text,async()=>{n++;return {text:replacement};});
  assert.equal(n,1);assert.equal(r.text,a+b);assert.equal(r.supportTimeline[slot].origin,'retained');
 }
 for(const owner of ['我看到了。','晚点也许有空。']){
  const e=read(scene(both,owner));
  assert.equal(roleClaim(b,'listener',e),false);assert.ok(roleClaim('你当时说：“'+owner+'”','listener',e));
  assert.equal(roleClaim('你当时说：“我现在可以听。”','listener',e),false);
 }
});
test('把过去的合意分开说也要留已有的半句；撤去紧邻出处时旧稿收起',async()=>{
 const q='我当时答应听你讲哪件事？',s=scene(q);
 const keep='我那时想聊的是竹节笔筒的事。';
 let calls=0;const a=await send(s,keep+'我答应听。',async()=>{calls++;return {text:'那时答应听的人是你。'};});
 assert.equal(calls,1);assert.equal(a.supportTimeline.past.parts.wish.origin,'retained');assert.equal(a.text,keep+'那时答应听的人是你。');
 const changed=scene();
 const b=await send(changed,keep+'我答应听。',async()=>{changed.chat[2]=line('user','我只看到了。',3);return {text:'那时答应听的人是你。'};});
 assert.equal(b.withheld,true);assert.equal(b.text,'');
});
test('多个不同题目不凭最后一句选；角色不明的记录和回问的回答不充当原始自述',()=>{
 const s=scene();
 s.chat.splice(-1,0,line('user','再聊点什么？',7),line('assistant','我想聊聊拼布的事。',8),line('user','我现在可以听。',9),line('assistant','好。',10));
 assert.equal(read(s).wish,null);assert.equal(read(s).listener,null);
 const p=scene();p.chat.splice(-1,0,line('user','你那会儿想讲哪件事？',7),line('assistant','我想聊聊拼布的事。',8));
 assert.equal(read(p).subject,'竹节笔筒');
 p.chat[1].source={kind:'model',provider:'fish-rings-local-recorder'};
 assert.equal(read(p).wish,null);
 p.frame.workspace='onebot:group:3';assert.equal(read(p),null);
});
test('同一个愿望说两回，后一次答应不能盖掉第一句，没选哪次也能留下愿望',()=>{
 for(const [q,expected] of [[both,null],['当时谁想讲什么，我最初怎么回？','我看到了。'],['当时谁想讲什么，我最后一次怎么回？','我现在可以听。']]){
  const s=scene(q,'我看到了。');
  s.chat.splice(-1,0,line('user','还有想讲的吗？',7),line('assistant','我还想讲竹节笔筒的事。',8),line('user','我现在可以听。',9),line('assistant','嗯。',10));
  const e=read(s);assert.equal(e.subject,'竹节笔筒');assert.ok(e.wish.text.includes('竹节笔筒'));assert.equal(e.listener?.text??null,expected);
 }
});
