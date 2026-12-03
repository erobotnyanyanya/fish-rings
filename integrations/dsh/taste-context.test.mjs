import test from 'node:test';
import assert from 'node:assert/strict';
import {choiceTimingText,datedOutcomeIssues,decisionSources,earlierChoiceTiming,tasteContext} from '../../claude-code/product/companion-state/decision-sources.mjs';
import {calendarDay} from '../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {checkRelationshipReply} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import {generatePublicReply} from './ordinary-reply.mjs';

test('只给同一条可见来信标记隔日；改写过的消息、同一天和倒拨的时钟留空',()=>{
 const before=Date.UTC(2027,0,3,15,59),after=before+120000;
 const prior={sourceId:'u2',text:'咱俩一起挑一样，你怎么选？'};
 const event={type:'user/message',time:before,surfaceOp:'append',data:{id:'u2',source:{kind:'user'},content:[{type:'text',text:prior.text}]}};
 const when=(p,events,now)=>earlierChoiceTiming(p,()=>events,now,calendarDay);
 const timing=when(prior,[event],after);
 assert.deepEqual(timing,{sourceId:'u2',days:1});
 assert.match(choiceTimingText(timing),/昨天/u);
 assert.equal(when(prior,[event],before+1000),null);
 assert.equal(when(prior,[event],before-1000),null);
 assert.equal(when({...prior,sourceId:'missing'},[event],after),null);
 assert.equal(when({...prior,text:'这次一起选，你怎么选？'},[event],after),null);
 assert.equal(when(prior,[event,{...event,surfaceOp:{op:'replace'}}],after),null);
 assert.equal(when(prior,[{...event,data:{...event.data,source:{kind:'fish-rings-memory'}}}],after),null);
 assert.equal(earlierChoiceTiming({sourceId:'u2',text:'今天我先离开。'},()=>assert.fail('unrelated history'),after,calendarDay),null);
});

test('追问前半句说了新情况，出处按原句的位置点回去',async()=>{
 const lines=[{role:'user',sourceId:'u3',text:'两样都在。我得先走了，你自己怎么选？'}];
 const refs=await decisionSources(lines,'那我自己先听。',async wire=>{
  const rows=JSON.parse(wire[1].content[0].text).原句;
  assert.deepEqual(rows.map(x=>x.原话),['两样都在。','我得先走了']);
  return '{"links":[{"words":"自己","sentence":2},{"words":"并没说过","sentence":1}]}';
 },true);
 assert.equal(refs[0].sourceId,'u3');assert.equal(refs[0].quote,'我得先走了');
 assert.equal(refs[0].offset,lines[0].text.indexOf(refs[0].quote));
});

test('昨天的提议、主人报告的结果和小鲸鱼自己的见闻分开',()=>{
 assert.equal(datedOutcomeIssues('昨天是顺着你那句“想安静”翻的字典。',[]).length,1);
 assert.equal(datedOutcomeIssues('昨天陪你翻字典很合适。',[]).length,1);
 assert.equal(datedOutcomeIssues('昨天翻字典是图两个人各看各的安静。',[]).length,1);
 assert.equal(datedOutcomeIssues('昨天翻字典是顺着你说想安静。',[]).length,1);
 assert.equal(datedOutcomeIssues('昨天是你说想安静，才一起翻的字典。',[]).length,1);
 assert.equal(datedOutcomeIssues('没听完总觉得悬着。',[]).length,1);
 assert.deepEqual(datedOutcomeIssues('昨天说想一起翻字典，今天我也还想去。',[]),[]);
 const reported=[{speaker:'主人',quote:'昨天一起翻了字典。'}];
 assert.equal(datedOutcomeIssues('铅笔写的身高也亲眼见着了。',reported).length,1);
 assert.deepEqual(datedOutcomeIssues('听你说昨天一起翻过字典了。我也想亲眼看看那页。',reported),[]);
 assert.deepEqual(datedOutcomeIssues('我亲眼看见了。',[{speaker:'小鲸鱼',quote:'我看见了。'}]),[]);
});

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
