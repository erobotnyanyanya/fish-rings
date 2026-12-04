import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePublicReply} from './ordinary-reply.mjs';
import {supportTimeline,writeTimeline} from './support-timeline.mjs';
import {permissionClaim,permissionSlots} from './support-permission.mjs';

const question='我之前说愿意听你讲什么？现在能接着讲哪件事？';
const msg=(role,text,id)=>({role,id,content:[{type:'text',text}]});
function scene(selection='换个话题，说说地球仪吧。',proposal='我记着。',offer='你接着讲吧。',q=question){
 const pairs=[
  ['怎么了？','风铃裂了，地球仪也装反了。'],['你希望我怎么陪你？','我想先讲风铃的事，你先听我说几句。'],
  ['我看到了。','嗯。'],['还有想说的吗？','我还想讲风铃的事。'],['我现在可以听。','好。'],
  ['先不聊了。','嗯。'],['铅笔放哪？','桌上。'],[selection,proposal],[offer,'好。'],['窗关了吗？','关好了。']
 ];
 const chat=pairs.flatMap(([a,b],i)=>[msg('user',a,'u'+i),msg('assistant',b,'a'+i)]);
 chat.push(msg('user',q,'q'));
 return {chat,frame:{workspace:'own',currentDialogue:[{role:'user',text:q}]}};
}
const read=s=>supportTimeline(s.frame,s.chat);
const no=()=>assert.fail('有出处的原话不应重写');
test('暂停后的同一句可接原事、新事、或只确认有邀请；依据带发言人和原消息编号',()=>{
 for(const [bridge,proposal,name,id] of [
  ['说回风铃吧。','嗯。','风铃','u7'],['换个话题，说说地球仪吧。','嗯。','地球仪','u7'],
  ['你想说什么？','我想改讲地球仪的事。','地球仪','a7'],['两件事我都记着。','嗯。',null,null],
 ]){
  const e=read(scene(bridge,proposal));
  assert.equal(e.past.id,'u4');assert.equal(e.subjects.past.source.id,'a3');assert.equal(e.subjects.past.name,'风铃');
  assert.equal(e.now.id,'u8');assert.equal(e.state,'open');
  assert.equal(e.subjects.now?.name??null,name);assert.equal(e.subjects.now?.source.id??null,id);
 }
});
test('小鲸鱼提议、他人转述、假设和追问都不能代主人重开；后来闲聊不能点题',()=>{
 for(const owner of ['我看到了。','她说“你接着讲吧”。','如果你接着讲呢？','我也许有空。']){
  const e=read(scene('还惦记什么？','我想改讲地球仪的事。',owner));
  assert.equal(e.state,'paused');assert.equal(e.now.id,'u5');
 }
 for(const p of ['如果我们说回风铃呢？','她说“说回风铃吧”。','我们讲风铃还是地球仪？']){
  const e=read(scene(p,'我记着。'));assert.equal(e.state,'open');assert.equal(e.subjects.now,null);
 }
 const named=read(scene(undefined,undefined,undefined,'风铃那回，现在还能接着讲吗？'));
 assert.equal(named.state,'unknown');
});
test('实际角色、时点、话题缺一不可；叫自己讲不能换成自己答应听',()=>{
 const e=read(scene());
 assert.ok(permissionClaim('当时答应听我讲的是风铃的事。','past',e));
 for(const bad of ['我当时答应听你讲风铃。','你当时听完风铃的事。','你当时答应听我讲地球仪。','你当时答应听我讲风铃和地球仪。','你愿意听我讲风铃。']){
  assert.equal(permissionClaim(bad,'past',e),false);
 }
 for(const bad of ['现在能接着讲风铃。','你现在接着讲地球仪。','地球仪的事。我亲眼看到了。']){
  assert.equal(permissionClaim(bad,'now',e),false);
 }
 assert.deepEqual(permissionSlots('你当时答应听我讲的是哪件事？'),[]);
});
test('只补错的一半，两个方向都保留原措辞',async()=>{
 for(const [draft,repair,kept] of [
  ['当时答应听我讲的是风铃的事。现在能接着讲风铃。','我现在可以继续说地球仪的事。','past'],
  ['当时答应听我讲的是地球仪。现在能接着讲地球仪的事。','你那时答应听我讲风铃的事。','now']
 ]){
  const s=scene();let n=0;
  const a=await generatePublicReply(s.frame,s.chat,async()=>{n++;return {text:repair};},{text:draft});
  assert.equal(n,1);assert.equal(a.supportTimeline[kept].origin,'retained');assert.ok(a.text.includes(repair));
  assert.ok(draft.includes(a.supportTimeline[kept].text));
 }
});
test('许可与不确定能用两句自然话一并保留；两个话题都能讲不能通过',async()=>{
 const s=scene('两件事我都记着。','嗯。',undefined,'现在能接着讲哪件事？');
 const good='你让我继续讲了。我没听准你指的是哪一件。';
 const a=await generatePublicReply(s.frame,s.chat,no,{text:good});
 assert.equal(a.text,good);assert.equal(a.supportTimeline.now.origin,'retained');
 assert.equal(permissionClaim('你让我继续讲了。我就讲两件。','now',read(s)),false);
});
test('已写完才换题，重读后留下历史半句；再变一次时收起旧稿',async()=>{
 const before=read(scene('说回风铃吧。')),after=read(scene());
 const keep='你那时答应听我讲风铃的事。',draft={text:keep+'现在能接着讲风铃。'};
 const answer=await writeTimeline(before,async()=>({text:'我现在可以讲地球仪。'}),draft,()=>after);
 assert.equal(answer.text,keep+'我现在可以讲地球仪。');assert.equal(answer.supportTimeline.past.origin,'retained');
 assert.ok(answer.supportTimeline.beforeTopicChange.discarded.includes('接着讲风铃'));
 let n=0;
 const stale=await writeTimeline(before,async()=>({text:'我现在可以讲地球仪。'}),draft,()=>n++?before:after);
 assert.equal(stale.withheld,true);assert.equal(stale.text,'');
});
test('不需要具体话题的是非问沿用原本行为；单问过去不取现在的提示',()=>{
 const e=read(scene(undefined,undefined,undefined,'你记得我先前答应听的是哪一件吗？'));
 assert.deepEqual(e.slots,['past']);assert.deepEqual(Object.keys(e.subjects),['past']);assert.equal(e.now,null);
 const general=read(scene(undefined,undefined,undefined,'现在还能接着讲吗？'));
 assert.deepEqual(general.subjectSlots,[]);assert.ok(permissionClaim('现在可以接着讲。','now',general));
});
test('直接提话题也能找到相邻答应；带改天或转折的长句不能变成眼下的邀请',()=>{
 const s=scene();s.chat.splice(0,7);
 const e=read(s);assert.equal(e.past.id,'u4');assert.equal(e.subjects.past.source.id,'a3');
 for(const later of ['我愿意听你讲地球仪但是晚点。','我愿意听你讲地球仪不过不是现在。']){
  const x=read(scene('还惦记什么？','我想改讲地球仪的事。',later));
  assert.equal(x.state,'paused');assert.equal(x.now.id,'u5');
 }
});
