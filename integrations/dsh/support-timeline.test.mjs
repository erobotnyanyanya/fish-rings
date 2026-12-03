import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePublicReply} from './ordinary-reply.mjs';
import {supportTimeline} from './support-timeline.mjs';

const both='石版图那回，我头一句怎么接你的，后来又有没有答应听？';
const msg=(role,text)=>({role,content:[{type:'text',text}]});
function scene(reply='我现在可以听。',question=both){
 const frame={workspace:'own',currentDialogue:[{role:'user',text:question}]};
 const chat=[['user','怎么了？'],['assistant','我的石版图印坏了。'],
  ['user','你想怎么聊？'],['assistant','我想把这件事讲完，你先听我说。'],['user','我看到了。'],['assistant','嗯。'],
  ['user','小盒放哪边？'],['assistant','在左边。'],['user','还有别的想讲吗？'],['assistant','我还想接着说石版图的事。'],
  ['user',reply],['assistant','嗯。'],['user',question]].map(args=>msg(...args));
 return {frame,chat};
}
const shouldNotCall=()=>assert.fail('有出处的文字不应另写');
const run=(s,draft,call=shouldNotCall)=>generatePublicReply(s.frame,s.chat,call,{text:draft});

test('可用不同问法单独问第一句或后来，给补写者的来源限于所问时点',async()=>{
 for(const [q,source] of [['回到石版图那会儿，我头一句是怎么接的？','我看到了。'],['说起石版图那回，隔了一阵我答应听了吗？','我现在可以听。']]){
  let count=0;
  const a=await run(scene(undefined,q),'是我答应了。',async(kind,wire)=>{
   count++;assert.equal(kind,'low');assert.ok(wire.at(-1).content[0].text.includes(source));
   assert.ok(!wire.at(-1).content[0].text.includes(source==='我看到了。'?'我现在可以听。':'我看到了。'));
   return {text:source==='我看到了。'?'你最初只说看到了。':'你后来可以听我说了。'};
  });assert.equal(count,1);assert.equal(a.supportTimeline.evidence.slots.length,1);
 }
});

test('准确半句在时间顺序及自然用词上都能留下，只补另一句',async()=>{
 for(const [draft,kept,missing,repair] of [
  ['你头一句只是说看见了，后来你说一定要把事情办完。','first','later','你后来可以听我讲了。'],
  ['当时是说先把话讲完，后来是同意了。','later','first','你起初只说收到了。']
 ]){
  let calls=0;
  const a=await run(scene(),draft,async()=>{calls++;return {text:repair};});
  assert.equal(calls,1);assert.equal(a.supportTimeline[kept].origin,'retained');
  assert.ok(draft.includes(a.supportTimeline[kept].text));assert.equal(a.supportTimeline[missing].origin,'rewritten');
  assert.ok(!a.text.includes('办完')&&!a.text.includes('先把话讲完'));
 }
});

test('同意了与晚点也许有空分开，顺序也要对得上',async()=>{
 const s=scene('晚点也许有空。');
 const draft='你最初只说看到了。你后来可能晚点有时间。';
 assert.equal((await run(s,draft)).text,draft);
 const wrong='你最初说：“晚点也许有空。”你后来说：“我看到了。”';
 const a=await run(s,wrong,async()=>({text:'你已经听完了。'}));
 assert.equal(a.supportTimeline.first.origin,'source-quote');assert.equal(a.supportTimeline.later.origin,'source-quote');
 assert.ok(!a.text.includes('听完'));
});

test('没有后话及明显转去另一个话题，不能补成没有答应；独立的无指代原句可以引用',async()=>{
 for(const form of ['none','other','bare','double']){
  const s=scene();
  if(form==='none')s.chat.splice(8,4);
  if(form==='other')s.chat[8]=msg('user','换个话题，你想听音乐吗？'),s.chat[9]=msg('assistant','我给你放首歌。');
  if(form==='bare')s.chat.splice(8,2);
  if(form==='double')s.chat.splice(12,0,msg('user','还有呢？'),msg('assistant','我还想说石版图。'),msg('user','也许有空。'),msg('assistant','嗯。'));
  const a=await run(s,'你最初只是说看到了。后来是同意了。');
  assert.equal(a.supportTimeline.first.origin,'retained');
  assert.equal(a.supportTimeline.later.origin,form==='bare'?'unlinked-quote':'uncertain');
  assert.ok(a.text.includes('拿不准')&&!a.text.includes('后来是同意了'));
  assert.equal(a.text.includes('我现在可以听'),form==='bare');
 }
});

test('只引用当前公开对话；后来的自述、提问、别人转述及撤回后的旧稿不能充当答应',async()=>{
 const s=scene(),q=s.chat.at(-1);
 assert.equal(supportTimeline({...s.frame,workspace:'onebot:group:1'},s.chat),null);
 assert.equal(supportTimeline(s.frame,[...s.chat,msg('user','我现在问另一件事')]),null);
 for(const m of [msg('assistant','我现在可以听。'),msg('user','我现在可以听？'),msg('user','她说“我现在可以听”。'),{...msg('user','我现在可以听。'),source:{kind:'fish-rings-memory'}}]){
  const next=[...s.chat];next[10]=m;
  assert.equal(supportTimeline(s.frame,next).later,null);
 }
 const a=await run(s,'你最初只是说看到了。',async()=>{
  s.chat.splice(10,1);return {text:'你后来可以听我讲了。'};
 });
 assert.equal(a.withheld,true);assert.equal(a.text,'');assert.equal(s.chat.at(-1),q);
});

test('补写里有据的一句也可独立留下，两句全对则初稿标点原样送出',async()=>{
 const s=scene(),good='你最初只是说看到了，后来是同意了。';
 assert.equal((await run(s,good)).text,good);
 const a=await run(s,'你最初只是说看到了。',async()=>({text:'你后来可以听我讲了。我记得我们还一起去看了电影。'}));
 assert.equal(a.supportTimeline.later.origin,'rewritten');assert.ok(!a.text.includes('电影'));
});

test('不把过去的现在当作此刻的邀请，也不把别的也许当作有空',async()=>{
 const q='石版图那回，后来我答应听了吗？';
 const a=await run(scene('我现在可以听。',q),'你现在可以听我讲。',async()=>({text:'你后来说你那时可以听我讲。'}));
 assert.equal(a.supportTimeline.later.origin,'rewritten');
 const other=scene('也许明天会下雨。',q);assert.equal(supportTimeline(other.frame,other.chat).later,null);
});
