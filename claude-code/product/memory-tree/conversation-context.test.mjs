import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {contextWindows,contextBatch,judgeContext} from './conversation-context.mjs';
import {createVolumes} from './topic-volumes.mjs';

const start=Date.parse('2026-05-02T09:00:00Z'),channel='owner-test';
const dock=['约好周六去码头拍照','相机先放在家里','还是上次那件事，改到周日'];
function imported(lines){
 return lines.map((quote,i)=>{
  const text='和主人：标题\n'+quote+'\n她回：我猜是去打球\n周五再去';
  return {path:i+'.md',status:'ready',topic:'owner',title:'标题',body:text,text,originals:[{eventId:'id'+i,text}],
   provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',exchangeChecksum:'demo',originalTimestamp:new Date(start+i*60000).toISOString()}};
 });
}
const segment=lines=>contextWindows(imported(lines),channel);
const link=[0,0,2,'rescheduled','码头拍照','改到周日'];
const accept=()=>({links:[link]});
test('先按批次和原始时间恢复顺序，不用重复词；中间原话和两头都能定位',async()=>{
 const batch=contextWindows(imported(dock).reverse(),channel);
 assert.deepEqual(batch[0].rows.map(r=>r.text),dock);
 const requests=[];
 const answer=await judgeContext(batch,req=>{requests.push(req);return accept();});
 assert.equal(answer.get(batch[0].id).length,1);assert.equal(requests.length,2);
 assert.deepEqual(requests[0].items,[[0,dock]]);
 assert.doesNotMatch(JSON.stringify(requests),/打球|周五|标题|\.md|owner-test/);
});
test('双向核对修复结果与纠正，不能只靠上一句或 Bot 的猜测',async()=>{
 for(const [a,b,kind,x,y] of [
  ['刚才去修坏掉的投影仪','终于恢复了','result','投影仪','恢复了'],
  ['刚才看到一艘渡轮','我说错了，是拖船','clarifies','渡轮','拖船'],
  ['大桥那边有落日','两边的云都映成红色','detail','落日','云都映成红色']
 ]){
  const batch=segment([a,b]);
  assert.equal((await judgeContext(batch,()=>({links:[[0,0,1,kind,x,y]]}))).size,1);
  assert.equal((await judgeContext(batch,()=>({links:[[0,0,1,kind,'打球',y]]}))).size,0);
 }
});
test('中间遇到跨导出、跨人、问句、群聊、停用、订正、重复时刻或超时都断开',async()=>{
 for(const breakAt of [e=>e.provenance.exchangeChecksum='other',e=>e.topic='qq',e=>e.status='disabled',
  e=>e.originals[0].corrected=true,e=>e.provenance.originalTimestamp=new Date(start).toISOString(),
  e=>{e.originals[0].text=e.body='和主人：标题\n相机要带吗？';}]){
  const entries=imported(dock);breakAt(entries[1]);
  assert.equal(contextWindows(entries,channel).some(w=>w.rows.length===3),false);
 }
 const entries=imported(dock);
 assert.equal(contextWindows([entries[0],entries[2]],channel,[],entries).length,0);
 entries[2].provenance.originalTimestamp=new Date(start+241000).toISOString();
 assert.equal(contextWindows(entries,channel)[0].rows.length,2);
 assert.equal((await judgeContext(segment(['小林约好周六去码头拍照','记得提前出发','小陈说改到周日']),accept)).size,0);
});
test('两个约定、已排除的两端、无关话题和否定改期不能连；复核拒绝时保留疑问',async()=>{
 for(const texts of [[dock[0],'还约好周六去看球',dock[2]],[dock[0],dock[1],'没改到周日'],[dock[0],'换个话题聊吧',dock[2]]]){
  const a=segment(texts);
  if(a[0]?.rows.length===3)assert.equal((await judgeContext(a,accept)).size,0);
 }
 const batch=segment(dock);
 assert.equal((await judgeContext(batch,accept,new Set(['0.md\0'+'2.md']))).size,0);
 let n=0;
 assert.equal((await judgeContext(batch,()=>n++?{links:[]}:accept())).size,0);
 assert.equal((await judgeContext(batch,()=>({links:[link,[0,1,2,'rescheduled','相机','改到周日']]}))).size,0);
});
test('只用当前私聊有连续轮号、来源和原话的记录，跳过缺轮和其他会话',()=>{
 const turns=dock.map((q,i)=>({scope:channel,idx:i+1,observed_at:start+i*1000,round_key:'t'+i,source_id:'m'+i}));
 const entries=dock.map((quote,i)=>({path:i+'.md',body:quote,status:'ready',
  provenance:{kind:'organize_enhancement',classification:'owner_statement',layer:'quote',
   cited:[{quote,scope:channel,roundKey:'t'+i,sourceId:'m'+i,role:'original'}]},
  originals:[{eventId:'m'+i,text:JSON.stringify({format:'dsh-observed-turn-v1',channel,turnKey:'t'+i,dialogue:[{role:'user',text:quote}]})}]}));
 assert.equal(contextWindows(entries,channel,turns)[0].rows.length,3);
 assert.equal(contextWindows(entries,'other',turns).length,0);
 turns[1].source_id='missing';assert.equal(contextWindows(entries,channel,turns).length,0);
 assert.equal(contextWindows(entries,channel,[turns[0],turns[2]]).length,0);
});
test('大批量分段受字数限制，空判断不复读，第二次只看初选通过的组',async()=>{
 const windows=contextWindows(imported(Array.from({length:90},(_,i)=>'今天在港口散步'+i)),channel);
 const batch=contextBatch(windows,new Set());
 assert.ok(batch.length<=12&&batch.reduce((s,w)=>s+w.rows.length,0)<=48);
 assert.equal(contextBatch(windows,new Set(windows.map(w=>w.id))).length,0);
 const huge=contextWindows(imported(Array.from({length:5},(_,i)=>'码头'.repeat(153)+i)),channel);
 assert.ok(contextBatch(huge,new Set()).flatMap(w=>w.rows).reduce((s,r)=>s+r.text.length,0)<=900);
 const count=[];
 await judgeContext([...segment(dock),...segment(['我在河边散步','看到一轮明月'])],req=>{count.push(req.items.length);return accept();});
 assert.deepEqual(count,[2,1]);
});
test('复核后可点线看中间原话，重启不重复，查历史不调模型，换人或撤回来源后原线失效',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE event_preview(slot INTEGER PRIMARY KEY,data TEXT)');
 const entries=imported(dock);let calls=0,who=channel,expire=false;
 const tree={head:async()=>1,openEntries:async()=>({entries,view:{status:'ready',viewId:'v',snapshotId:'s'}}),
  validateRequest:async()=>{if(expire)throw Error('request_stale');},release:async()=>{}};
 const open=()=>createVolumes(tree,db,{projection:async()=>new Map()},{owner:()=>who,allowed:async c=>c===who,ask:async()=>{calls++;return accept();}});
 const v=open(),prior=v.overview(entries,new Map(),{});
 assert.equal(prior.contextRows,3);assert.equal(prior.contextPending,1);
 assert.deepEqual((await v.read({bundleId:prior.bundleId,contextPath:'0.md'})).rows.map(s=>s.quote),dock);
 assert.equal(calls,0);await assert.rejects(v.review('other','context'),/organize_scope/);
 expire=true;await assert.rejects(v.review(channel,'context'),/request_stale/);assert.equal(calls,0);expire=false;
 assert.deepEqual(await v.review(channel,'context'),{checked:1,lines:3,found:1});
 const restarted=open();
 assert.equal((await restarted.review(channel,'context')).checked,0);assert.equal(calls,2);
 const graph=restarted.overview(entries,new Map(),{});
 assert.equal(graph.suggestions,1);assert.equal(graph.pairs,0);assert.equal(graph.contextPending,0);
 const edge=graph.links.find(e=>e.kind==='archive_suggestion');
 assert.deepEqual((await restarted.read({bundleId:graph.bundleId,...edge})).sides.map(r=>r.quote),dock);
 assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM volume_context_checks').all()),/周日|码头|\.md|owner-test/);
 who='another';assert.equal(restarted.overview(entries,new Map(),{}).suggestions,0);who=channel;
 entries[1].status='disabled';await assert.rejects(restarted.read({bundleId:graph.bundleId,...edge}),/view_expired/);
 assert.equal(restarted.overview(entries,new Map(),{}).suggestions,0);
});
