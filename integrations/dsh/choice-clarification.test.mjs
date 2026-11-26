import test from 'node:test';
import assert from 'node:assert/strict';
import {choiceClarification,matchClarifiedChoice} from './choice-clarification.mjs';
import {generatePublicReply} from './ordinary-reply.mjs';

const question='上次你本来想去哪家，后来为什么改了？';
const reply='你说的是哪一回呀？给我个小提示就好。';
const hint='书页里夹了张小纸条那回';
const message=(role,text,kind)=>({role,content:[{type:'text',text}],...(kind?{source:{kind}}:{})});
const notes=[
 {ref:'M1',title:'小馆',text:'先选旧书馆，惦记夹着便笺的二手书。后来因闭馆改选声音馆。',sourceIds:['s1']},
 {ref:'M2',title:'小馆',text:'先选声音馆，想听渡船汽笛，后来提议去旧书馆。',sourceIds:['s2']}
];
const hit={ref:'M1',cue:'书页里夹了张小纸条',quote:'夹着便笺的二手书'};
const callResult=value=>({text:JSON.stringify(value)});
const history=[message('user',question,'user'),message('assistant',reply,'model')];

test('首问指不到某一回时，问句里也不能编出两段往事供主人挑',async()=>{
 const frame={workspace:'own',memories:notes,currentDialogue:[{role:'user',text:question}]};
 const surface=message('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(notes),'fish-rings-memory');
 const results=['{"cues":[]}','你说的是最热闹的那回，还是后来那次？','{"issues":[]}',reply,'{"issues":[]}'];
 const answer=await generatePublicReply(frame,[message('system','小鲸鱼'),surface,history[0]],async()=>({text:results.shift()}));
 assert.equal(answer.text,reply);assert.deepEqual(answer.consultedMemories,[]);assert.equal(results.length,0);
});

test('线索只接同一聊天里紧邻的求提示，不把陈述、已换话题或插入的发言算作追问',()=>{
 const context=message('user','仅供本轮读取','fish-rings-memory');
 const now=message('user',hint,'user');
 for(const wire of [[...history,now,context],[...history,context,now]]){
  assert.deepEqual(choiceClarification(()=>wire,hint,true),{question,clarification:reply,hint});
 }
 for(const earlier of [[],[...history,message('user','换个话题','user')],
  [history[0],message('assistant','那次的细节我还记得，后来改选了。')],
  [message('user','你想不想去书店？','user'),history[1]]]){
  assert.equal(choiceClarification(()=>earlier,hint),null);
 }
 assert.equal(choiceClarification(()=>[...history,now],'船鸣笛那回',true),null);
 assert.equal(choiceClarification(()=>assert.fail(),'我今天想聊晚饭。'),null);
 assert.equal(choiceClarification(()=>assert.fail(),'我先不聊书页里夹了张小纸条那回'),null);
});

test('语义指认必须唯一，每个命中都能在当前人的线索和当前可见笔记中逐字定位',async()=>{
 const unique={alternatives:[]};
 const match=async(items,...answers)=>matchClarifiedChoice(items,hint,async(kind,wire)=>{
  assert.equal(kind,'dialogue');
  const payload=JSON.parse(wire[1].content[0].text);
  if(payload.候选){assert.equal(payload.提示,hint);assert.deepEqual(payload.候选.map(n=>n.编号),items.map(n=>n.ref));}
  else{assert.equal(payload.主人提示,hint);assert.deepEqual(payload.剩下的笔记.map(n=>n.编号),items.filter(n=>n.ref!=='M1').map(n=>n.ref));}
  return callResult(answers.shift());
 });
 for(const order of [notes,notes.toReversed()])assert.deepEqual(await match(order,hit,unique),{note:notes[0],cue:hit.cue,quote:hit.quote});
 for(const row of [{...hit,cue:'原来是便笺'},{...hit,quote:'私人日记内容'},{ref:'M7'},null]){
  assert.equal(await match(notes,row,unique),null);
 }
 assert.equal(await match(notes,hit,null),null);
 assert.equal(await match(notes,hit,{alternatives:[{ref:'M2',quote:'也提到同一个细节'}]}),null);
 assert.equal(await match([notes[0],{...notes[0],ref:'M2'}],hit,unique),null);
 assert.equal(await match([notes[1]],hit,unique),null);
});

test('普通私聊带着同一条真实追问接住补充，只用本轮授权的那条笔记写答复',async()=>{
 const frame={workspace:'own',memories:notes,currentDialogue:[{role:'user',text:hint}]};
 const memory=message('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(notes),'fish-rings-memory');
 const chat=[message('system','合成身份'),...history,message('user',hint,'user'),memory];
 const seen=[];
 const answer=await generatePublicReply(frame,chat,async(kind,wire)=>{
  seen.push(kind);
  if(seen.length<=2)return callResult(seen.length===1?hit:{alternatives:[]});
  if(kind==='low'){
   assert.deepEqual(wire.slice(-3).map(m=>m.content[0].text),[question,reply,hint]);
   assert.equal(JSON.parse(wire[1].content[0].text).保存的片段,notes[0].text);
   assert.ok(!JSON.stringify(wire).includes(notes[1].text));return {text:'我先选旧书馆，后来听到闭馆消息，就决定改选声音馆。'};
  }
  return callResult({issues:[]});
 });
 assert.deepEqual(seen,['dialogue','dialogue','low','dialogue']);
 assert.deepEqual(answer.consultedMemories,['M1']);assert.equal(answer.matchedClue.quote,hit.quote);
 const unavailable=message('user','鱼的年轮 · 本轮相关记忆\n[]','fish-rings-memory');
 for(const f of [frame,{...frame,workspace:'onebot:group:71'},{...frame,speaker:{name:'另一人'}}]){
  const stop=Error('first request');
  await assert.rejects(generatePublicReply(f,[...chat.slice(0,-1),unavailable],async(kind,wire)=>{
   assert.equal(kind,'low');assert.ok(!JSON.stringify(wire).includes(notes[0].text));throw stop;
  }),err=>err===stop);
 }
});
