import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePublicReply} from './ordinary-reply.mjs';
import {supportTimeline} from './support-timeline.mjs';
import {receiptDialogue,receiptPrompt} from './support-receipt-speakers.mjs';

const joint='“我看到了”是谁先说的？咱俩谁说过？',who='那句“我看到了”，咱俩谁说过？';
const msg=(role,text,id)=>({role,id,content:[{type:'text',text}]});
const pair=(u,a,p)=>[msg('user',u,p+'u'),msg('assistant',a,p+'a')];
function scene(swap=false,q=joint){
 const first=swap?['嗯。','我看到了。']:['我看到了。','嗯。'];
 const second=swap?['我看到了。','嗯。']:['嗯。','我看到了。'];
 const chat=[...pair('还在做什么？','我想讲木夹的事。','a'),...pair(...first,'b'),...pair('线呢？','收好了。','c'),...pair(...second,'d'),msg('user',q,'q')];
 return {chat,frame:{workspace:'own',currentDialogue:[{role:'user',text:q}]}};
}
const evidence=s=>supportTimeline(s.frame,s.chat);
const send=(s,text,call=()=>assert.fail('有据的草稿不需要重写'))=>generatePublicReply(s.frame,s.chat,call,{text});
test('同一句话属于两人，发言次序与发言者名单各有消息号；只修失据部分',async()=>{
 for(const swap of [false,true]){
  const s=scene(swap),e=evidence(s),ordered=swap?'我':'你';
  assert.deepEqual(e.speakers.map(r=>r.id),swap?['ba','du']:['bu','da']);assert.equal(e.firstSpeaker.id,e.speakers[0].id);
  const a=ordered+'先说的。',b='我们都有说过。';assert.equal((await send(s,a+b)).text,a+b);
  const bad=await send(s,(swap?'你':'我')+'先说的。'+b,async()=>({text:a}));
  assert.equal(bad.text,a+b);assert.equal(bad.supportTimeline.speakers.origin,'retained');
  const noWitness=await send(s,a+'咱俩亲眼看到了。',async()=>({text:b}));
  assert.equal(noWitness.text,a+b);assert.equal(noWitness.supportTimeline.firstSpeaker.origin,'retained');
 }
});
test('保住点名一人的原话，也保住补写中属实的半句；引号中的第一人称不算亲见',async()=>{
 const s=scene(false,who),draft='“我看到了”是主人说的。';
 const r=await send(s,draft+'我亲眼看到了。',async()=>({text:'我也说过。'}));assert.equal(r.text,draft+'我也说过。');
 assert.equal(r.supportTimeline.speakers.parts.user.origin,'retained');
 let n=0;
 const fixed=await send(s,'你看到了，我看到了。',async()=>({text:++n===1?'你说过这句话。':'我也说过。'}));
 assert.equal(fixed.text,'你说过这句话。我也说过。');
 assert.equal(fixed.supportTimeline.speakers.parts.user.origin,'rewritten');
 const both='你说过，我也说过。';assert.equal((await send(s,both)).text,both);
 for(const text of ['这是你先说的，我们都有说过。','你和我都说过了这句话。','主人和我都说过了这句话。'])assert.equal((await send(s,text)).text,text);
 const reported='你说过你看到了，我也说过我看到了。';assert.equal((await send(s,reported)).text,reported);
});
test('原话不计转引、私记或被要求的照读；撤去出处不发旧稿',async()=>{
 for(const quoted of ['你说过：“我看到了。”','我亲眼看到了。']){
  const s=scene();s.chat[7]=msg('assistant',quoted,'da');
  assert.deepEqual(evidence(s).speakers.map(r=>r.role),['user']);
 }
 const echo=scene();echo.chat[6]=msg('user','把这句话重复一遍。','du');
 assert.deepEqual(evidence(echo).speakers.map(r=>r.role),['user']);
 echo.chat[6]=msg('user','这件事不用重复。','du');assert.equal(evidence(echo).speakers.length,2);
 const hidden=scene();hidden.chat[2].source={kind:'recorder-note'};
 assert.equal(evidence(hidden).firstSpeaker,null);assert.deepEqual(evidence(hidden).speakers.map(r=>r.role),['assistant']);
 const moved=scene();const r=await send(moved,'主人先说的。咱俩都看到了。',async()=>{moved.chat[7]=msg('assistant','嗯。','da');return {text:'我们都说过。'};});
 assert.equal(r.withheld,true);assert.equal(r.text,'');
});
test('近邻已指明原句就直接回；过了别的问答则问哪句；点明以后承接原问题',()=>{
 for(const [q,slot] of [['谁先说的？','firstSpeaker'],['咱俩谁说过？','speakers']]){
  const s=scene(false,q);assert.equal(evidence(s),null);
  s.chat.splice(-1,0,...pair(who,'我们都说过。','z'));assert.deepEqual(evidence(s).slots,[slot]);
  s.chat.splice(-1,0,...pair('铅笔收好了吗？','收好了。','y'));assert.deepEqual(evidence(s).slots,['phrase']);
  s.chat.splice(-1,0,...pair(q,'你指的是哪句话？','x'));
  const pick='我问的是“我看到了”这句话。';
  s.chat[s.chat.length-1]=msg('user',pick,'q');s.frame.currentDialogue[0].text=pick;
  assert.deepEqual(evidence(s).slots,[slot]);assert.equal(evidence(s).firstSpeaker.id,'bu');
  s.chat[s.chat.length-2]=msg('assistant','嗯。','xa');assert.equal(evidence(s),null);
 }
 const other=scene(false,'谁先说的？');other.chat.splice(-1,0,...pair(who,'我们都说过。','z'),...pair('我指的是“下雨了”这句话。','好。','y'));
 assert.equal(evidence(other),null);
});

test('单问先后时原回合保留两条发言的真实角色；两种顺序看到相同的教学示例',async()=>{
 const query='那句“我看到了”，谁先说的？';
 let example;
 for(const swap of [false,true]){
  const s=scene(swap,query),e=evidence(s),who=swap?'我':'你';
  let called=0;
  const r=await send(s,(swap?'你':'我')+'先说的。',async(kind,messages)=>{
   called++;
   const turns=messages.map(m=>({role:m.role,text:m.content[0].text}));
   assert.deepEqual(turns.slice(-3,-1),s.chat.slice(2,4).map(m=>({role:m.role,text:m.content[0].text})));
   assert.equal(turns.at(-1).role,'user');
   const initial=receiptPrompt(e);
   if(example)assert.deepEqual(initial.slice(0,-3),example);else example=initial.slice(0,-3);
   assert.deepEqual(initial,messages);
   return {text:who+'先说的。'};
  });
  assert.equal(called,1);assert.equal(r.text,who+'先说的。');assert.equal(r.supportTimeline.firstSpeaker.origin,'rewritten');
  const prompts=[];
  const second=await generatePublicReply(s.frame,s.chat,async(kind,messages)=>{
   prompts.push(messages);return {text:(prompts.length===1?(swap?'你':'我'):who)+'先说的。'};
  });
  assert.equal(prompts.length,2);assert.equal(second.text,who+'先说的。');
  assert.deepEqual(prompts[0],receiptDialogue(s.chat,query));
  assert.deepEqual(prompts[1],receiptPrompt(e));
  const failed=[];
  const third=await generatePublicReply(s.frame,s.chat,async(kind,messages)=>{
   failed.push(messages);return {text:(failed.length<3?(swap?'你':'我'):who)+'先说的。'};
  });
  assert.equal(failed.length,3);assert.equal(third.text,who+'先说的。');
  assert.ok(failed[2].at(-1).content[0].text.includes('最早的原话，'+(swap?'小鲸鱼':'主人')+'说'));
 }
});

test('合问时只重放原回合各一次；转述另一人说过可与首位合答并保留原逗号',async()=>{
 const s=scene();
 const p=receiptPrompt(evidence(s)).slice(1,-1).map(m=>[m.role,m.content[0].text]);
 assert.deepEqual(p,[['user','我看到了。'],['assistant','嗯。'],['user','嗯。'],['assistant','我看到了。']]);
 for(const text of ['主人最早说过“我看到了”，小鲸鱼也说过。','你先说了“我看到了”，我说过这句话。'])assert.equal((await send(s,text)).text,text);
 const brief='是主人。我们两个都有说过“我看到了”。';
 assert.equal((await send(s,brief)).text,brief);
 const swapped=await send(scene(true),brief,async()=>({text:'是我先说的。'}));
 assert.equal(swapped.text,'是我先说的。我们两个都有说过“我看到了”。');
 for(const swap of [false,true]){
  const simple=scene(swap,'之前那句“我看到了”，谁先说的？'),right=swap?'我':'主人';
  const draft='“我看到了”这句话，是'+right+'先说的。';assert.equal((await send(simple,draft)).text,draft);
  const spoken=right+'是先说的。';assert.equal((await send(simple,spoken)).text,spoken);
  const flipped=await send(simple,(swap?'主人':'我')+'是先说的。',async()=>({text:spoken}));assert.equal(flipped.text,spoken);
 }
 s.chat[3]=msg('assistant','我看到了。','ba');
 assert.equal(receiptPrompt(evidence(s)).slice(1,-1).length,2);
});

test('原回合的另一条被隐藏或临发变化时，不把旧角色上下文带出去',async()=>{
 const s=scene();s.chat[3].source={kind:'recorder-note'};
 assert.equal(receiptDialogue(s.chat,joint),null);
 const e=evidence(s);assert.equal(e.firstSpeaker.id,'bu');assert.ok(!e.exchanges);
 assert.ok(!receiptPrompt(e,'firstSpeaker').some(m=>m.role==='assistant'));
 const changed=scene(true);
 const r=await send(changed,'你先说的。我们都说过。',async()=>{changed.chat[2]=msg('user','另外再说。','bu');return {text:'我先说的。'};});
 assert.equal(r.withheld,true);assert.equal(r.text,'');
});
