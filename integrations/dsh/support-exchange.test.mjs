import test from 'node:test';
import assert from 'node:assert/strict';
import {supportExchange,writeSupportExchange} from './support-exchange.mjs';
import {generatePublicReply} from './ordinary-reply.mjs';

const question='回到书衣那会儿，你想让我怎么陪你？我当时是怎么接话的？';
const msg=(role,text)=>({role,content:[{type:'text',text}]});
function scene(owner='这条我收到了。'){
 const fish='让我先把这件事说完。';
 const chat=[msg('assistant','书衣的展览取消了。'),msg('user','你想怎么聊？'),msg('assistant',fish),msg('user',owner),msg('assistant','嗯。'),msg('user',question)];
 const frame={workspace:'own',currentDialogue:[{role:'user',text:question}]};
 return {frame,chat,fish,owner};
}
const no=async kind=>{assert.equal(kind,'dialogue');return {text:'{"ok":false}'};};

test('请求有据即保留，只把主人的原话给补写者，删除额外的动机',async()=>{
 const {frame,chat,owner}=scene();
 const original='当时我想让你先听我把这件事说完，因为你很少耐心听我说。';
 const expected='你当时说：“这条我收到了。”';let writes=0;
 const answer=await generatePublicReply(frame,chat,async(kind,wire)=>{
  if(kind==='dialogue')return no(kind);
  writes++;assert.equal(JSON.parse(wire[1].content[0].text).发言人原话,owner);
  return {text:expected};
 },{text:original});
 assert.equal(writes,1);assert.equal(answer.text,'当时我想让你先听我把这件事说完。'+expected);
 assert.equal(answer.supportExchange.owner.origin,'rewritten');
});

test('答话逐字有据时只改鲸鱼的部分，主人的逗号和原措辞原样保留',async()=>{
 const owner='好，我先听你讲这件事，你慢慢讲。';
 const {frame,chat}=scene(owner);
 const sound='你当时回应说“好，我先听你讲这件事，你慢慢讲”。';
 const repaired='我说：“让我先把这件事说完。”';
 const answer=await generatePublicReply(frame,chat,async(kind)=>kind==='low'?{text:repaired}:no(kind),{text:'我想让你替我写书衣。'+sound});
 assert.equal(answer.text,repaired+sound);assert.equal(answer.supportExchange.owner.origin,'retained');
});

test('两边都有据就把整份稿子原样送出',async()=>{
 const {frame,chat}=scene();
 const text='我当时说：“让我先把这件事说完。”\n你回我：“这条我收到了。”';
 const answer=await generatePublicReply(frame,chat,()=>assert.fail('原话已足够'),{text});
 assert.equal(answer.text,text);
});

test('收悉、未定、否定和带条件的原话都不能变成确定答应',async()=>{
 for(const owner of ['我看到了。','晚些也许可以，到时再看。','我今天不能听你讲。','我先听你说，但要是有电话就得停。']){
  const {frame,chat}=scene(owner),pair=supportExchange(frame,chat);
  const a=await writeSupportExchange(pair,async kind=>kind==='low'?{text:'你当时答应先听我讲。'}:no(kind),{text:'我说：“让我先把这件事说完。”你当时答应先听我讲。'},()=>pair);
  assert.ok(a.text.includes(owner));assert.ok(!a.text.includes('你当时答应先听我讲。'));
 }
});

test('不能把没有说请求的叙事当作要求先听',async()=>{
 const {frame,chat}=scene('我先听你讲。');chat[2]=msg('assistant','我的书衣没赶上展览。');
 const pair=supportExchange(frame,chat);
 const a=await writeSupportExchange(pair,async kind=>kind==='low'?{text:'我希望你先听我讲。'}:no(kind),{text:'我想让你先听我讲。你说：“我先听你讲。”'},()=>pair);
 assert.ok(a.text.includes(chat[2].content[0].text));assert.equal(a.supportExchange.fish.origin,'source-quote');
});

test('引文中的逗号不能拆开，对面的答话必须完整含有条件',async()=>{
 const {frame,chat}=scene('我先听你说，要是没电话的话。');
 const pair=supportExchange(frame,chat),a=await writeSupportExchange(pair,async kind=>kind==='low'?{text:'你说：“我先听你说。”'}:no(kind),
  {text:'当时我想让你先听我把这件事说完。你说：“我先听你说。”'},()=>pair);
 assert.equal(a.supportExchange.owner.origin,'source-quote');assert.ok(a.text.includes(pair.owner));
});

test('来源缺失、重名或不在当前对话里，按已知的那一边回答',()=>{
 const {frame,chat}=scene(),choose=wire=>supportExchange(frame,wire);
 assert.equal(choose([...chat.slice(0,3),chat.at(-1)]).owner,'');
 assert.equal(choose([...chat.slice(0,3),msg('tool','工具输出'),...chat.slice(3)]).owner,'');
 assert.equal(choose([...chat.slice(0,5),...chat]).fish,'');
 assert.equal(choose([msg('user','鱼的年轮 · 本轮相关记忆\n让我先把这件事说完。'),chat.at(-1)]).fish,'');
 assert.equal(choose([msg('assistant','我想先跟你聊几句。'),msg('user','收到'),chat.at(-1)]).fish,'');
 assert.equal(supportExchange({...frame,workspace:'onebot:group:1'},chat),null);
 assert.equal(supportExchange(frame,[...chat,msg('user','已经换问题了')]),null);
});

test('写好以后来源或当前问题变了，就收住这份旧稿',async()=>{
 const {frame,chat}=scene();let count=0;
 const a=await generatePublicReply(frame,chat,async(kind)=>{
  if(kind==='dialogue')return no(kind);
  count++;chat[3]=msg('user','这个答话撤回了。');return {text:'你说：“这条我收到了。”'};
 },{text:'当时我想让你先听我把这件事说完。'});
 assert.equal(count,1);assert.equal(a.withheld,true);assert.equal(a.text,'');
});

test('让出话头与让她选东西分开，后一句推测也不能取消前一句明确请求',async()=>{
 const {frame,chat}=scene('好，我先听你说。');
 for(const [source,keep] of [['让我先选纸的颜色。',false],['让我先把这件事说完。我的想法也许有帮助。',true],['让我先把这件事说完。算了，我还是想独处。',false]]){
  chat[2]=msg('assistant',source);
  const pair=supportExchange(frame,chat);
  const result=await writeSupportExchange(pair,async kind=>kind==='low'?{text:'我拿不准。'}:no(kind),{text:'当时我想让你先听我把这件事说完。你说：“好，我先听你说。”'},()=>pair);
  assert.equal(result.supportExchange.fish.origin==='retained',keep);
 }
});

test('把试探性问句改为肯定陈述时不算原样引述',async()=>{
 const {frame,chat}=scene('我先听你讲？'),pair=supportExchange(frame,chat);
 const draft='我说：“让我先把这件事说完。”你说：“我先听你讲。”';
 const a=await writeSupportExchange(pair,async kind=>kind==='low'?{text:'你说：“我先听你讲？”'}:no(kind),{text:draft},()=>pair);
 assert.equal(a.supportExchange.owner.origin,'rewritten');assert.ok(a.text.includes('我先听你讲？'));
});

test('她间接说想找人讲时也能找到原对话，谁应过什么仍按本人发言',()=>{
 for(const owner of ['我先听你说。','我收到你的消息。','明天或许有空。']){
  const {frame,chat}=scene(owner);
  chat[2]=msg('assistant','我有些难过，心里的话想讲给一个人听。');
  const memory={...msg('user','鱼的年轮 · 本轮相关记忆\n主人一定答应了'),source:{kind:'fish-rings-memory'}};
  const pair=supportExchange(frame,[...chat,memory]);assert.equal(pair.owner,owner);assert.equal(pair.fish,chat[2].content[0].text);
 }
});

test('原话只加了回顾时间仍保留，想多聊一会无需改成要主人先听',async()=>{
 const {frame,chat}=scene();chat[2]=msg('assistant','我希望能有更多的时间和你聊天。');
 const pair=supportExchange(frame,chat);
 for(const fish of ['当时，我希望能有更多的时间和你聊天。','我当时希望能有更多的时间和你聊天。']){
  const text=fish+'你说：“这条我收到了。”';
  const a=await writeSupportExchange(pair,()=>assert.fail('应当保留原句'),{text},()=>pair);
  assert.equal(a.text,text);
 }
});

test('照抄资料标题和主人的第一人称不能当作小鲸鱼正确转述',async()=>{
 const {frame,chat}=scene('你发的那条我已经读过了。'),pair=supportExchange(frame,chat);
 const draft='当时我想让你先听我把这件事说完。\n主人紧接着说的原话\n你发的那条我已经读过了。';
 const a=await writeSupportExchange(pair,async kind=>{
  assert.equal(kind,'low');return {text:'你当时说：“你发的那条我已经读过了。”'};
 },{text:draft},()=>pair);
 assert.equal(a.supportExchange.fish.origin,'retained');assert.equal(a.supportExchange.owner.origin,'rewritten');
 assert.ok(!a.text.includes('原话'));
});
