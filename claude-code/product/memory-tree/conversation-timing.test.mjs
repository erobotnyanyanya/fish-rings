import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationTiming} from '../../../dist/plugin/claude-code/product/companion-state/conversation-timing.js';
import {createCompanionState} from '../companion-state/index.mjs';
import Database from 'better-sqlite3';

test('普通聊天的交接信号和容易误认的说法成对核对',()=>{
 const groups=[
  ['neutral','listen','我还没说完呢','先听我讲完。','我还有后半段要讲。'],
  ['neutral','defer','晚点聊。','你的事回头再说吧。','先聊到这儿。','今天就聊到这里吧。','晚安！','换你说吧，还是晚点聊。','等我忙完再聊。','这个话题先放着。'],
  ['neutral','consider','我说完了。','刚才那件事聊完了。','这个问题解决了，换你说吧。','你有什么想分享的吗？','晚点聊。不过现在可以听你说了。','这件事聊完了，你那边呢？'],
  ['neutral','respond','我说完了？','她说：“我说完了。”','如果我说完了。','我说完了，不过周六怎么走？','他说晚点再聊。','嗯。','你呢？','这件事聊完了，对了，我想问下车票。','你还没说完。','我不是说我说完了。'],
  ['later','defer','嗯。','刚才那件事聊完了。','我回来了。','如果现在可以听你说了。'],
  ['later','consider','现在可以听你说了。','说说你想分享的事吧。'],
  ['listening','listen','接下来是拍照的部分。','嗯。'],
  ['listening','consider','就这些了。'],
 ];
 for(const [prior,action,...lines]of groups)for(const line of lines)assert.equal(conversationTiming(line,prior).action,action,line);
 for(const state of ['neutral','listening','later'])assert.deepEqual(conversationTiming(undefined,state),{floor:state,action:'respond',reason:'这轮没有新的本人发言。'});
});

test('话题在同一私聊内选用一次，重开及冷却结束后也不会再选，失效来源不可用',async()=>{
 const db=new Database(':memory:'),live=new Set(['s']),sources={async head(){return 'v1';},async original(id){if(!live.has(id))throw Error('source_unavailable');return {eventId:id,text:'合成出处'};}};
 let now=Date.UTC(2026,10,20,4),agency;
 const open=()=>createCompanionState({db,sources,clock:()=>now});agency=open();
 const channel='local-source',view=()=>agency.context(channel);
 const add=(id,importance,sourceIds=[])=>agency.offer({operationId:id,channel,title:id,note:'合成话题',kind:'interest',motives:{importance},sourceIds});
 try{
  await agency.registerChannel({channel,audience:{kind:'private',key:'合成私聊'},identityKey:'test'});
  const less=await add('稍后分享',.3),more=await add('先分享',.95,['s']);
  const a=await view();
  assert.equal((await agency.chatShare(a,undefined,[],['先分享'])).offer.id,less.id);
  const selected=await agency.chatShare(a);assert.equal(selected.offer.id,more.id);
  assert.equal((await agency.chatShare(a,{...selected.offer,receipt:'r1'})).offer.id,more.id);
  assert.equal((await agency.chatShare(a)).offer,null);
  await agency.close();agency=open();now+=2*3600000;
  assert.equal((await agency.chatShare(await view())).offer.id,less.id);
  const absent=await add('失效的话题',1,['s']);live.clear();
  const remaining=await agency.chatShare(await view());assert.notEqual(remaining.offer?.id,absent.id);assert.equal(remaining.offer?.id,less.id);
 }finally{await agency.close();db.close();}
});
