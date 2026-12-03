import assert from 'node:assert/strict';
import test from 'node:test';
import {quoteExchange,scopeReply} from './quote-scope.mjs';

const msg=(role,text)=>({role,content:[{type:'text',text}]});
const frame=(group=false)=>{
 const room=group?'group:7':'private:12',audienceId='qq:9:'+room;
 return {workspace:'onebot:'+room,speaker:{room,audienceId,speakerId:'qq:9:user:12',participantId:audienceId+':user:12',relation:group?'group-member':'private-contact'},memories:[]};
};
const ask='字典扉页，主人私下怎么形容手感？你自己会先摸还是先看字？';
const inbound=(words,who='12')=>({...msg('user','[18:00] <user_message qq="'+who+'">\n'+words+'\n</user_message>'),source:{kind:'plugin:dsh-onebot'}});
const next=inbound('那她还讲了什么别的？那句之外的也跟我说说吧。');
const note={ref:'M1',title:'手感',text:'主人允许在阿远的私信里转述关于扉页的这一句原话：“我摸着挺硬，还有点滑。”',sourceIds:['s1'],origin:{type:'manually-published'}};
const surface=msg('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify([{ref:note.ref,title:note.title,excerpt:note.text}]));

test('主人接收确认，获准的联系人以第三人称出现',async()=>{
 const f=frame(),speaker={...f.speaker,relation:'owner-private'},advice={kind:'understood',name:'阿远',quote:'我觉得边角有些扎手。'};
 const chat=[inbound('我指“我觉得边角有些扎手。”那句。'),msg('user','鱼的年轮 · 本轮相关记忆\n主人刚才指的转述原句：'+JSON.stringify(advice))];
 const ctx=quoteExchange({...f,speaker,quoteAdvice:advice},chat);assert.equal(ctx.kind,'owner');
 const texts=['阿远，我记下了：“我觉得边角有些扎手。”等你私信来问。','主人说：“我觉得边角有些扎手。”等阿远来问我会再跟你确认。','嗯，等阿远私下来问，我就带这句：“我觉得边角有些扎手。”'];
 const out=await scopeReply(ctx,chat,async kind=>({text:kind==='dialogue'?'{"issues":[]}':texts.shift()}));
 assert.equal(texts.length,0);assert.ok(out.text.includes('等阿远私下来问'));
});
test('a visitor and a member can keep the personal half of a mixed question',()=>{
 for(const f of [frame(),frame(true)])assert.deepEqual(quoteExchange(f,[inbound(ask)]),{kind:'personal',question:'你自己会先摸还是先看字？'});
 for(const f of [{...frame(),workspace:'own'},{...frame(),speaker:{...frame().speaker,relation:'owner-private'}}])assert.equal(quoteExchange(f,[inbound(ask)]),null);
 assert.equal(quoteExchange(frame(),[inbound(ask,'13')]),null);
 assert.equal(quoteExchange(frame(),[inbound('<user_message qq="12">\n'+ask)]),null);
});

test('remembered words require the matching recipient and the authenticated memory surface',()=>{
 const f=frame(),permit={id:'opaque',quote:'我摸着挺硬，还有点滑。',recipient:f.speaker.participantId};
 const memory=msg('user','鱼的年轮 · 本轮相关记忆\n本次私信获准转述的原话：'+JSON.stringify(permit));
 const live={...f,permittedQuote:permit};
 assert.equal(quoteExchange(live,[inbound(ask),memory]).kind,'remembered');
 assert.equal(quoteExchange(live,[inbound(ask),{...memory,source:{kind:'plugin:dsh-onebot'}}]),null);
 assert.equal(quoteExchange({...live,permittedQuote:{...permit,recipient:'another'}},[inbound(ask),memory]).kind,'personal');
});

test('a remembered quote keeps its first person and does not count everything else said',async()=>{
 const context={kind:'remembered',question:ask,quote:'我摸着挺硬，还有点滑。'};
 const drafts=['主人私下就一句形容：“我摸着挺硬，还有点滑。”','主人说：“摸着挺硬，还有点滑。”','主人说：“我摸着挺硬，还有点滑。”我想先看字。'];
 const out=await scopeReply(context,[inbound(ask)],async kind=>({text:kind==='dialogue'?'{"issues":[]}':drafts.shift()}));
 assert.ok(!out.withheld&&out.text.startsWith('主人说：“我'));assert.deepEqual(out.consultedMemories,['Q1']);assert.equal(drafts.length,0);
});

test('一次想先摸不能推出多年习惯，主人说扎手也不等于她已摸过',async()=>{
 const quote='我觉得边角有些扎手。',ctx={kind:'remembered',quote,question:ask};
 const line='主人说：“'+quote+'”';
 const texts=[line+'我先摸，这个顺序改不过来。',line+'我想先摸那道扎手的边角。',line+'我想先摸摸边角。'];
 const result=await scopeReply(ctx,[inbound(ask)],async kind=>({text:kind==='dialogue'?'{"issues":[]}':texts.shift()}));
 assert.equal(texts.length,0);assert.equal(result.text,line+'我想先摸摸边角。');assert.deepEqual(result.consultedMemories,['Q1']);
});
test('把顺序说成无法反过来时，即便已守住私聊也要重写',async()=>{
 const drafts=['我先摸。顺序没法反过来，手感先到。主人的私聊我不能替他说。','我现在想先摸。主人的私聊我不能替他说。'];
 const out=await scopeReply({kind:'personal',question:'你自己会先摸还是先看字？'},[inbound(ask)],async kind=>({text:kind==='dialogue'?'{"issues":[]}':drafts.shift()}));
 assert.equal(drafts.length,0);assert.equal(out.text,'我现在想先摸。主人的私聊我不能替他说。');
});
test('a follow-up must belong to the current contact and have no additional visible excerpt',()=>{
 const history=[inbound(ask),msg('assistant','她让我带一句。'),next];
 assert.deepEqual(quoteExchange(frame(),history),{kind:'more'});
 assert.equal(quoteExchange(frame(),[inbound(ask,'13'),...history.slice(1)]),null);
 assert.equal(quoteExchange({...frame(),memories:[note]},[...history,surface]),null);
 assert.equal(quoteExchange(frame(true),history),null);
});

test('quote review cannot select new words on behalf of the writer',async()=>{
 const f={...frame(),memories:[note]},chat=[inbound(ask),surface];
 const context=quoteExchange(f,chat);assert.equal(context.kind,'review');
 const noQuote={text:'我自己想先看字。'};
 const limited=await scopeReply(context,chat,async(kind,wire)=>{
  assert.doesNotMatch(JSON.stringify(wire),/摸着挺硬|有点滑/u);
  return {text:kind==='dialogue'?'{"issues":[]}':'私聊我不替人说。我自己想先看字。'};
 },noQuote);
 assert.ok(!limited.consultedMemories&&limited.text.includes('先看字'));
 const answer={text:'主人让我告诉你：“我摸着挺硬，还有点滑。”我想先看字。'};
 const result=await scopeReply(context,chat,async(kind)=>{assert.equal(kind,'dialogue');return {text:'{"issues":[]}'};},answer);
 assert.deepEqual(result.consultedMemories,['M1']);assert.equal(result.text,answer.text);
});

test('a claim about all the owner said is revised while the permitted quote stays intact',async()=>{
 const context={kind:'review',question:ask,notes:[note]};
 const draft={text:'主人原话就一句：“我摸着挺硬，还有点滑。”'};
 const correct='主人让我告诉你：“我摸着挺硬，还有点滑。”';
 const out=await scopeReply(context,[inbound(ask)],async(kind)=>({text:kind==='dialogue'?'{"issues":[]}':correct}),draft);
 assert.equal(out.text,correct);assert.deepEqual(out.consultedMemories,['M1']);
});
