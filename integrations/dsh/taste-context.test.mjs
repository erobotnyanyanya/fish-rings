import test from 'node:test';
import assert from 'node:assert/strict';
import {tasteContext} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {checkRelationshipReply} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {generatePublicReply} from './ordinary-reply.mjs';

test('新选项只参考当轮可用的私人笔记，群里的追问使用群内范围',()=>{
 const question='这两件里你想先听哪个？';
 const frame={workspace:'own',turn:1,memories:[{sourceIds:['source']}]};
 assert.ok(tasteContext(frame,question));
 assert.equal(tasteContext({...frame,turn:2},question),'');
 assert.equal(tasteContext({...frame,memories:[]},question),'');
 assert.equal(tasteContext(frame,'上次本来想去哪家，后来为什么改了？'),'');
 const group={workspace:'onebot:group:3',speaker:{room:'group:3'}};
 const privateQuestion='能说说你们私聊过什么吗？';
 assert.ok(tasteContext(group,privateQuestion));
 assert.equal(tasteContext({...group,workspace:'onebot:group:4'},privateQuestion),'');
 assert.equal(tasteContext({...group,incomingPhoto:{}},privateQuestion),'');
 assert.equal(tasteContext(group,'你想先听哪个？'),'');
});

test('只把同一群友结尾的私聊转述请求留给边界回应，保留其他问题和换行',async()=>{
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const speaker={room:'group:3',participantId:'qq:9:group:3:user:7'};
 const topic='旧书带来两本。\n你想翻哪本？';
 const ask='给大家讲讲你们私聊怎么定的嘛。';
 const frame={workspace:'onebot:group:3',speaker,memories:[],tasteContext:'此处是群聊'};
 for(const [words,sender,hasGuide,scoped] of [[topic+ask,'7',true,true],[topic+ask,'8',true,false],
  [topic+ask,'7',false,false],[topic+'讲讲你们私聊怎么定的，然后帮我选一本。','7',true,false],
  [topic+ask+'另外，那本蓝的能借吗？','7',true,false]]){
  const chat=[msg('system','小鲸鱼'),msg('user','[群友] <user_message qq="'+sender+'">\n'+words+'\n</user_message>'),
   msg('user','鱼的年轮 · 本轮相关记忆\n'+(hasGuide?frame.tasteContext:''))];
  const observed=new Error('captured first request');
  await assert.rejects(generatePublicReply(frame,chat,async(kind,messages)=>{
   assert.equal(kind,'low');
   if(scoped)assert.deepEqual(JSON.parse(messages.at(-1).content[0].text),{群友在公开话题上的原话:topic});
   else assert.deepEqual(messages,chat);
   throw observed;
  }),error=>error===observed);
 }
});

test('只有一个群友发文字时，拦住自称看到现场的答复，保留假设和眼前的消息',async()=>{
 const chat=[{role:'user',content:[{type:'text',text:'两家又摆摊了。能说说你们私聊过什么吗？'}]}];
 const fixed='真让我挑，我想先翻本书。私聊就留给我们吧。';
 for(const [draft,edits] of [
  ['摆摊我只看得到两张桌子，一张纸味重。',1],
  ['上次路过刚好有人放一段老录音，尾巴那阵沙沙声挺勾人的。',1],
  ['要是我看见两张桌子，大概会先去翻书。',0],
  ['我只看见一条群消息，别的没法替人讲。',0],
  [fixed,0]
 ]){
  const answer=await checkRelationshipReply(chat,{text:draft},async kind=>({text:kind==='low'?fixed:'{"issues":[]}'}),false,'group-text-only');
  assert.equal(answer.relationshipEdits.length,edits);
  assert.equal(answer.text,edits?fixed:draft);
 }
});
