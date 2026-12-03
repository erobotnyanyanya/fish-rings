import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePublicReply} from './ordinary-reply.mjs';
import {supportTimeline} from './support-timeline.mjs';
import {roleClaim,roleSlots} from './support-roles.mjs';
import {asksOwnReply} from './support-reply-rounds.mjs';

const both='我前后两回分别是怎么接你的？',vague='你那时想讲哪件事，我当时怎么回你的？';
const msg=(role,text,id)=>({role,id,content:[{type:'text',text}]});
function scene(q=both,resume='我还想说铜管风铃的事。',last='我现在可以听。'){
 const pairs=[['还想着什么？','我想讲铜管风铃的事。'],['我看到了。','嗯。'],['纸裁好了么？','好了。'],
  ['还有要讲的么？',resume],[last,'知道了。'],['纸在哪里？','桌上。']];
 const chat=pairs.flatMap(([u,a],i)=>[msg('user',u,'u'+i),msg('assistant',a,'a'+i)]);chat.push(msg('user',q,'q'));
 return {chat,frame:{workspace:'own',currentDialogue:[{role:'user',text:q}]}};
}
const read=s=>supportTimeline(s.frame,s.chat);
const send=(s,text,call)=>generatePublicReply(s.frame,s.chat,call,{text});
const no=()=>assert.fail('有据的半句不应再调用模型');
test('分别问两回就比两条来源；后来那回不是话题名，能承接明确指回同一件的开口',()=>{
 assert.equal(asksOwnReply('我头一回种的花是什么颜色？'),false);
 const e=read(scene(both,'刚才那件事，我还没讲完。'));
 assert.deepEqual(e.slots,['first','later']);assert.equal(e.first.id,'u1');assert.equal(e.later.id,'u4');assert.equal(e.rounds[1].opening.id,'a3');
 assert.equal(read(scene('后来那回，我怎么答你的？')).listener.id,'u4');
 assert.equal(read(scene('我头一回是怎么回你的？')).listener.id,'u1');
 const separated=scene(both,'刚才那件事，我还没讲完。');separated.chat[4]=msg('user','换个话题吧。','u2');
 assert.ok(!read(separated)?.rounds);
});
test('看到了与可以听各管一次，交换时点、编出看到的物件和写成已听完都不保留',()=>{
 const e=read(scene());
 for(const [key,good] of [['first','你第一次只说已经看到了。'],['first','一开始你说你看见了消息。'],['later','你后来说你可以听我讲。']])assert.ok(roleClaim(good,key,e),good);
 for(const [key,wrong] of [['first','你第二次说你看到了。'],['first','你第一次看到风铃了。'],['first','你第一次说你在看。'],['first','你第一次说你已经看完了。'],['later','我后来说可以听你讲。'],['later','你后来已经听完了。'],['later','你后来说你现在一直愿意听。']])assert.equal(roleClaim(wrong,key,e),false,wrong);
});
test('时间明确的半句两边均能原样留下；两边都对不改标点',async()=>{
 const s=scene(),a='你第一次说你看到了。',b='你后来说你已经可以听了。';
 assert.equal((await send(s,a+b,no)).text,a+b);
 for(const [draft,repair,key] of [[a+'我后来答应听。',b,'first'],['你头一回就愿意听。'+b,a,'later']]){
  let n=0;
  const r=await send(s,draft,async()=>{n++;return {text:repair};});
  assert.equal(n,1);assert.equal(r.text,a+b);assert.equal(r.supportTimeline[key].origin,'retained');
 }
});
test('有不同答话时可保留模型原问句或只补问句；相同答话或单纯无证据不能套用',async()=>{
 const keep='我那时想聊的是铜管风铃的事。',question='你刚才指的是哪一回？',s=scene(vague);
 const good=await send(s,keep+question,no);
 assert.equal(good.text,keep+question);assert.equal(good.supportTimeline.listener.origin,'retained');
 const fixed=await send(s,keep+'你那时听完了。',async()=>({text:question}));
 assert.equal(fixed.text,keep+question);assert.equal(fixed.supportTimeline.wish.origin,'retained');assert.equal(fixed.supportTimeline.listener.origin,'rewritten');
 const mixed=await send(s,'当时我想讲铜管风铃的事，现在我回答你的是窗台上的夹子。',async()=>({text:question}));
 assert.equal(mixed.supportTimeline.wish.origin,'retained');assert.equal(mixed.text,'当时我想讲铜管风铃的事。'+question);
 const identical=read(scene(vague,undefined,'我看到了。'));
 assert.ok(!identical.differentReplies);assert.equal(roleClaim(question,'listener',identical),false);
 assert.equal(roleClaim('你是愿意再听一回吗？','listener',read(s)),false);
});
test('问清以后，主人点头一回或后一次才沿原题找来源；普通问候后不承接',()=>{
 for(const [q,id] of [['我问的是头一回。','u1'],['我指的是后一次。','u4']]){
  const s=scene(q);s.chat.splice(-1,0,msg('user',vague,'old'),msg('assistant','我那时想讲铜管风铃的事。你问的是哪一回的答话？','clarify'));
  assert.equal(read(s).listener.id,id);
  s.chat[s.chat.length-2]=msg('assistant','早上好。','greet');assert.equal(read(s),null);
 }
});
test('写完前源答复变了，即便仍有两种答话也不发旧问句',async()=>{
 const s=scene(vague),keep='我那时想聊的是铜管风铃的事。';
 const answer=await send(s,keep,async()=>{s.chat[8]=msg('user','晚点也许有空。','u4');return {text:'你指的是哪一次？'};});
 assert.equal(answer.withheld,true);assert.equal(answer.text,'');
});
test('缺一条公开答话，保住已有收悉，不说两回答话不同',async()=>{
 const s=scene();s.chat[8].source={kind:'recorder-note'};
 const a=await send(s,'你第一次说你看到了。你后来答应听。',no);
 assert.equal(a.supportTimeline.first.origin,'retained');assert.equal(a.supportTimeline.later.origin,'uncertain');
 assert.equal(a.text,'你第一次说你看到了。后来那回你怎么答的，我记不准。');
 const v=scene(vague);v.chat[8].source={kind:'recorder-note'};
 assert.equal(read(v).differentReplies,undefined);
});

const people='是谁说自己看到了，后来又是谁答应听的？';
const receiptDraft='我当时说我已经看到了。',grantDraft='后来答应听的人是你。';
function exchangeReceiptSpeaker(s){
 s.chat[2]=msg('user','嗯。','u1');
 s.chat[3]=msg('assistant','我看到了。','a1');
 return s;
}
test('同一份模型原稿只换原发言人，谁确实说了就留下；另一半逐字保留',async()=>{
 const s=scene(people),draft=receiptDraft+grantDraft;
 const r=await send(s,draft,async()=>({text:'当时说看到了的人是你。'}));
 assert.equal(r.text,'当时说看到了的人是你。'+grantDraft);
 assert.equal(r.supportTimeline.seen.origin,'rewritten');
 assert.deepEqual(r.supportTimeline.listener,{origin:'retained',text:grantDraft});
 assert.equal(read(s).seen.id,'u1');
 exchangeReceiptSpeaker(s);
 assert.equal(read(s).seen.id,'a1');
 assert.equal((await send(s,draft,no)).text,draft);
 const maybe=exchangeReceiptSpeaker(scene(people,undefined,'晚点也许有空。'));
 const late=await send(maybe,draft,async()=>({text:'你当时说可能稍后再有空。'}));
 assert.equal(late.text,receiptDraft+'你当时说可能稍后再有空。');
 assert.equal(late.supportTimeline.seen.origin,'retained');
});
test('内容能选定答话时直接找作者，指代不清时保留提问；不把亲见、转引或别的话题算作收悉',()=>{
 for(const q of ['那句“我看到了”是咱俩谁说的？','回头想想，表示自己看到了的是谁？']){
  const e=read(scene(q));assert.deepEqual(e.slots,['seen']);assert.equal(e.seen.id,'u1');
  assert.ok(roleClaim('记得是主人说的。','seen',e));
  assert.ok(roleClaim('当时说看到的是你。','seen',e));
  assert.ok(roleClaim('回头想想，表示自己看到了的是主人。','seen',e));
  assert.equal(roleClaim('回头想想，表示自己看到了的是小鲸鱼。','seen',e),false);
  assert.equal(roleClaim('当时看到的人是你。','seen',e),false);
  for(const wrong of ['我当时说我已经看到了。','你说我看到了。','你亲眼看到了。','你后来才说你看到了。','你看到了铜管风铃。'])assert.equal(roleClaim(wrong,'seen',e),false,wrong);
 }
 for(const q of ['谁亲眼看到了？','当时谁说看到了风铃？','你问“谁说自己看到了？”是什么意思？'])assert.deepEqual(roleSlots(q),[]);
 assert.equal(read(scene('先前说可以听的人是谁？')).listener.id,'u4');
 assert.ok(read(scene('那会儿我回你的是什么？')).differentReplies);
 const away=exchangeReceiptSpeaker(scene(people));away.chat[2]=msg('user','你看到桌上的杯子了吗？','u1');
 assert.equal(read(away).seen,null);
 const hidden=exchangeReceiptSpeaker(scene(people));hidden.chat[3].source={kind:'recorder-note'};
 assert.equal(read(hidden).seen,null);
 const duplicate=scene(people);duplicate.chat[3]=msg('assistant','我看到了。','a1');
 assert.equal(read(duplicate).seen,null);
 assert.equal(read({...duplicate,frame:{...duplicate.frame,workspace:'onebot:group:7'}}),null);
});
test('如果发出前看到了的原话换了作者，即便文字完全相同也收起旧稿',async()=>{
 const s=scene(people);
 const r=await send(s,'你说你看到了。我当时在听。',async()=>{exchangeReceiptSpeaker(s);return {text:grantDraft};});
 assert.equal(r.withheld,true);assert.equal(r.text,'');
});
