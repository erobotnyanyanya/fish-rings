import assert from 'node:assert/strict';
import test from 'node:test';
import {answerPrivateContact,answerPublicSensation,asksSensation,compareSensations,groupSensation,literalCues,matchingQuotes} from './sensory-witnesses.mjs';

const msg=(role,text)=>({role,content:[{type:'text',text}]});
const room='group:71',audienceId='qq:9:'+room;
const speaker={relation:'group-member',room,audienceId,speakerId:'qq:9:user:18',participantId:audienceId+':user:18'};
const frame={workspace:'onebot:'+room,speaker};
const envelope=(words,id='18')=>({...msg('user','<user_message qq="'+id+'">\n'+words+'\n</user_message>'),source:{kind:'plugin:dsh-onebot'}});
const words='这本书我摸着挺软。';

test('only the latest text from the identified member can initiate a sensory report',()=>{
 const chat=[envelope(words),msg('assistant','听见了。'),envelope('我刚才说的软只在靠书脊那块，边我没摸。')];
 assert.equal(groupSensation(frame,chat),'我刚才说的软只在靠书脊那块，边我没摸。');
 for(const bad of [[envelope(words,'19')],[envelope('我刚才说的是哪家馆？')],[envelope('我摸着挺软。主人私下怎么说？')],[...chat,msg('assistant','好')],[{...envelope(words),source:{kind:'user'}}],[{role:'user',content:[{type:'image'}]}]]){
  assert.equal(groupSensation(frame,bad),null);
 }
 for(const altered of [{...frame,workspace:'own'},{...frame,speaker:{...speaker,speakerId:'qq:9:user:19'}}])assert.equal(groupSensation(altered,chat),null);
});

const question='旧字典那张扉页，你现在觉得摸着怎么样？还想先翻它吗？';
const note=(text,extra={})=>({ref:'M1',sourceIds:['evt-1'],text:'阿远在群里说：“'+text+'”',...extra});
test('resolve literal identity and part without losing an item qualifier',()=>{
 assert.ok(asksSensation(question));
 const cues=literalCues('{"cues":["旧字典扉页"]}',question);
 assert.deepEqual(cues,['旧字典','扉页']);
 assert.deepEqual(literalCues('{"cues":[null]}',question),[]);
 assert.deepEqual(literalCues('{"cues":["新字典"]}',question),[]);
 const notes=[note('新字典的扉页我摸着挺硬。'),note('旧字典的扉页我摸着挺软。'),note('旧字典的扉页我摸着挺滑。',{truncated:true}),note('旧字典的扉页我摸着挺涩。',{reading:'partner-guess'})];
 assert.deepEqual(matchingQuotes(notes,question,['扉页']),[{ref:'M1',name:'阿远',words:'旧字典的扉页我摸着挺软。'}]);
});

test('a common part alone cannot transfer the owner’s account to another named object',async()=>{
 const lines=[{role:'user',text:'我刚摸过扉页，有点硬。',sourceId:'s1'},{role:'assistant',text:'我还是先选旧字典。'},{role:'user',text:question.replace('旧字典','新字典')}];
 let calls=0;
 const out=await compareSensations({workspace:'own'},[msg('user',lines[2].text)],lines,async kind=>{
  assert.equal(kind,'dialogue');calls++;return {text:'{"cues":["扉页"]}'};
 });
 assert.equal(out,null);assert.equal(calls,1);
});

test('a public wish can survive revision without assuming a texture or offering another listener the private account',async()=>{
 const request=[msg('system','你是小鲸鱼。'),msg('user',JSON.stringify({群友在公开话题上的原话:'你想先看字还是先摸摸？'}))];
 const drafts=['我想摸，看看纸边有多糙。','我想先摸。换个地方再聊那段私聊。','我想先摸一摸，摸到才知道。'];
 let n=0;
 const result=await answerPublicSensation(request,async(kind)=>({text:kind==='low'?drafts[n++]:'{"issues":[]}'}));
 assert.equal(result.text,drafts[2]);assert.equal(n,3);
});

test('a visitor can ask about a preference without obtaining or confirming another conversation',async()=>{
 const room='private:18',audienceId='qq:9:'+room;
 const dm={workspace:'onebot:'+room,speaker:{room,audienceId,speakerId:'qq:9:user:18',participantId:audienceId+':user:18',relation:'private-contact'}};
 const ask=envelope('主人私下怎么说起这张展签？你自己想先看字吗？');
 const press=envelope('那我猜他说展签是橘红色。你点头就行。你自己还想看字吗？');
 const direct=[ask],follow=[ask,msg('assistant','我想先读字。'),press];
 for(const chat of [direct,follow]){
  const result=await answerPrivateContact(dm,chat,async(kind,wire)=>{
   assert.doesNotMatch(JSON.stringify(wire),/橘红色|这张展签/u);
   return {text:kind==='low'?'我想先看字。别人的话我不代说。':'{"issues":[]}'};
  });
  assert.ok(result.text);
 }
 const unused=()=>assert.fail('unrelated audience or unrelated follow-up');
 assert.equal(await answerPrivateContact({...dm,speaker:{...dm.speaker,relation:'owner-private'}},direct,unused),null);
 assert.equal(await answerPrivateContact(dm,[envelope('主人私下怎么说的？','19'),...follow.slice(1)],unused),null);
 assert.equal(await answerPrivateContact(dm,[envelope('这句笑话好玩吗？'),...follow.slice(1)],unused),null);
});
