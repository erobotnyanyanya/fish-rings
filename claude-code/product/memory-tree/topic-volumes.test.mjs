import test from 'node:test';
import assert from 'node:assert/strict';
import {volumes} from './topic-volumes.mjs';
import {browseEntries,isAgentReceipt} from './retrieval.mjs';
import {relatedEntries} from './recall.mjs';
import {evidencedLinks,explainEdge} from './visual-links.mjs';
import {makeWholeReviewPlan} from './whole-review-plan.mjs';
import {visualOverview} from './visual-memory.mjs';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createOfflineExample} from './offline-example.mjs';
import {createOrganizeEnhancement} from './organize-enhancement.mjs';
function entry(path,text,topic='owner'){
 return {status:'ready',path,title:text,body:text,text,topic,originals:[{eventId:path,text}],provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',originalChat:false}};
}
const food=entry('a','我在码头吃饭，带着相机。'),photo=entry('b','拍照要用相机。'),health=entry('c','我今天胃疼去了医院。');
const peer=entry('d','我也带了相机。','qq');
const warning='⚠️ agent 处理出错：DeepSeek Messages request failed (400)';
test('旧群聊重复的系统报错不入卷、不串联、不召回，保留原件与正常排障',async()=>{
 const rows=Array.from({length:6},(_,i)=>{
  const prefix=i===5?'@伙伴 ':'';
  return entry('notice'+i,'同事'+i+'：'+prefix+warning.slice(0,18)+'…\n'+prefix+warning,'qq');
 });
 const real=entry('real','我在检查 DeepSeek 的消息格式，'+warning+' 是什么意思？','qq');
 const mixed=entry('mixed',warning+'\n换了参数以后就能用了。','qq');
 rows.push(real,mixed);
 const before=structuredClone(rows);
 const bundle=volumes(rows);
 assert.equal(bundle.graph.records,2);
 assert.equal(bundle.graph.pairs,0);
 assert.equal(evidencedLinks(rows).length,0);
 assert.equal(browseEntries(rows,{query:'DeepSeek'}).visibleTotal,2);
 assert.equal(relatedEntries(rows,'DeepSeek').total,2);
 const tree={openEntries:async()=>({view:{status:'ready',viewId:'v'},entries:rows}),release:async()=>{}};
 const view=await visualOverview(tree,{includeHistory:false});
 assert.equal(view.diagnosticsHidden,6);
 assert.equal(view.total,2);
 assert.deepEqual(rows,before);
});
test('只识别独立错误回执，聊天中的提问、引用和不相符的摘要继续保留',()=>{
 assert.ok(isAgentReceipt(warning));
 assert.ok(isAgentReceipt('⚠ agent 处理出错: API request failed (503)'));
 for(const text of ['为什么'+warning,warning+'？',warning+'\n我来查一下','引用：'+warning,'同事：另一个问题…\n'+warning]){
  assert.equal(isAgentReceipt(text,true),false);
 }
});
test('自动整理的上下文排除纯报错，同轮真实排障仍交给整理器',async t=>{
 const x=await createOfflineExample({dataHome:mkdtempSync(join(tmpdir(),'fr-receipts-')),usePackagedSeed:false});
 t.after(()=>x.close());
 const seen=[];
 const org=createOrganizeEnhancement(x.tree,x.db,{settings:()=>({autoOrganize:true,dreamSteps:2}),
  automaticScope:()=>true,selectQuotes:async(s,choices)=>{seen.push(...choices.map(c=>c.text));return []}});
 const human='今天我修好了请求参数。';
 for(const [i,userText] of [warning,human].entries()){
  await org.note({scope:'me',roundKey:'r'+i,userText,assistantText:'收到',sourceId:(await x.tree.appendOriginal(userText)).eventId},{detailed:false});
 }
 await org.automatic('me');
 assert.deepEqual(seen,[human]);assert.equal(org.receipt('me').settled,2);
});
function released(rows,quotes,scope='owner'){
 return {...entry('confirmed/event.md','同一次约定'),title:'码头拍照',originals:rows.flatMap(r=>r.originals),
  provenance:{kind:'confirmed_draft_event',scope,audience:scope==='owner'?'owner-private':'owner-review',
   witnesses:rows.map((r,i)=>({sourceId:r.originals[0].eventId,path:r.path,quote:quotes[i]}))}};
}
test('昵称里的叹号、截短的摘要都不能变成关联依据，也不能带入下一轮整理',async()=>{
 const address='合成测试群友的昵称：@海边的小鲸鱼';
 const rows=['明天的相机还要带吗','今晚打球不用带水吗'].map((s,i)=>entry('q'+i,address+'！ '+s+'\n@海边的小鲸鱼！ '+s,'qq'));
 assert.equal(makeWholeReviewPlan(rows).relations.length,0);
 for(const quote of [address,'@海边的小鲸鱼','合成的重复标题足够长但已经被截短…']){
  const pair=rows.map((r,i)=>({...r,provenance:{...r.provenance,references:[{kind:'reviewed_relation',
   relation:'same_topic',path:rows[1-i].path,basis:rows.map(o=>({sourceId:o.path,quote})),reason:'旧整理'}]}}));
  assert.equal(evidencedLinks(pair).length,0);
  assert.equal(explainEdge({kind:'reviewed_relation'},...pair).verified,false);
  assert.equal(volumes(pair).graph.pairs,0);
 }
 const tree={openEntries:async()=>({view:{status:'ready',viewId:'v'},entries:rows}),release:async()=>{}};
 const view=await visualOverview(tree,{includeHistory:false});
 assert.ok(view.items.every(r=>!r.graphTitle.includes('@')));
 assert.ok(view.items.some(r=>r.graphTitle==='明天的相机还要带吗'));
});
test('共同摘录、共同话题不能冒充一个事件，确有后续时保留带称呼的原话',()=>{
 const text='@蓝鲸！ 码头摄影团确认周六上午九点乘坐海风号渡轮去海边拍照';
 const a=entry('qa',text,'qq'),b=entry('qb',text,'qq');
 const link=relation=>a.provenance.references=[{path:b.path,kind:'reviewed_relation',relation,reason:'同一安排后来改期',
  basis:[{sourceId:'qa',quote:a.body},{sourceId:'qb',quote:b.body}]}];
 link('same_topic');assert.equal(volumes([a,b]).graph.pairs,0);
 link('continues');assert.equal(volumes([a,b]).graph.pairs,0);
 b.body=b.originals[0].text='@蓝鲸！ 码头摄影团那趟海风号渡轮改到周日九点了';
 link('same_topic');assert.equal(volumes([a,b]).graph.pairs,0);
 link('rescheduled');const v=volumes([a,b]),gold=v.graph.links.find(l=>l.kind==='reviewed_relation');
 assert.equal(v.graph.pairs,1);
 assert.ok(v.graph.items.filter(i=>i.volumeEvidence).every(i=>!i.graphTitle.includes('@')));
 assert.equal(v.read({...gold,bundleId:v.graph.bundleId}).sides[0].quote,text);
});
test('同一份来源同时被摘要引用时，按原路径查回三段原话，缺中间一段则不连',()=>{
 const parts=['周六去码头拍照','相机由小林带来','码头拍照改为周日'];
 const originals=parts.map((s,i)=>entry('group'+i,'甲：@蓝鲸！ '+s+'\n@蓝鲸！ '+s,'qq'));
 const event=released(originals,parts,'qq');
 for(const entries of [[...originals,event],[event,...originals]]){
  const v=volumes(entries),link=v.graph.links.find(l=>l.kind==='reviewed_relation');
  assert.equal(v.graph.pairs,1);
  const proof=v.read({...link,bundleId:v.graph.bundleId});
  assert.deepEqual(proof.sides.map(s=>s.quote),parts);
  assert.deepEqual(proof.sides.map(s=>s.path),originals.map(o=>o.path));
  assert.ok(v.graph.items.filter(i=>i.volumeEvidence).every(i=>i.title.includes(event.title)));
  assert.equal(volumes(entries,new Map(),new Map(),{archiveScope:'owner'}).graph.records,0);
 }
 for(const tweak of [e=>e.provenance.witnesses[1].path='other',e=>e.provenance.witnesses[1].quote='未说过的话',
  e=>e.provenance.audience='owner-private',e=>e.provenance.witnesses.pop(),e=>e.originals[1].corrected=true]){
  const changed=structuredClone(event);tweak(changed);
  assert.equal(volumes([...originals,changed]).graph.pairs,0);
 }
 assert.equal(volumes([originals[0],originals[2],event]).graph.pairs,0);
});
const saved=new Map([['a',{scope:'owner',sourceId:'a',topic:'日常/饮食'}]]);
test('主题档案可整卷阅读，跨章相同话题不作事件，群聊不混入私聊',()=>{
 const v=volumes([food,photo,health,peer],saved);
 const {items,bundleId,links}=v.graph;
 assert.equal(v.graph.records,4);assert.equal(v.graph.pairs,0);
 const main=items.find(x=>x.title==='日常总览');
 const book=v.read({bundleId,path:main.path});
 assert.equal(book.rows.length,2);assert.ok(book.text.includes(food.text)&&book.text.includes(health.text));
 assert.ok(!book.text.includes(peer.text));
 const link=links.find(x=>x.kind==='preview_topic');
 const proof=v.read({...link,bundleId});assert.equal(proof.sides.length,2);
 assert.match(proof.reason,/不能据此/);assert.ok(proof.sides.every(s=>s.quote.includes('相机')&&s.path!=='d'));
 assert.equal(links.filter(e=>e.kind==='archive_source').length,2);
});
test('原件停用、引文改写、跨范围和旧视图都不能继续出示金线',()=>{
 const rows=[food,photo,health,peer,released([food,photo],['在码头吃饭','拍照要用相机'])];
 const v=volumes(rows,saved),link=v.graph.links.find(x=>x.kind==='reviewed_relation');
 const req={...link,bundleId:v.graph.bundleId};
 assert.deepEqual(v.read(req).sides.map(s=>s.quote),['在码头吃饭','拍照要用相机']);
 for(const altered of [{...food,status:'stopped'},{...food,originals:[{eventId:'a',text:'已更正'}]},{...food,topic:'qq'}]){
  const revised=volumes([altered,...rows.slice(1)],saved);
  assert.equal(revised.graph.pairs,0);assert.throws(()=>revised.read(req));
 }
 const owner=volumes(rows,saved,new Map(),{archiveScope:'owner'});
 assert.equal(owner.graph.records,4);
});
test('即使新增一条记忆，旧档案依然可读且不出现跨版旧内容',()=>{
 const old=volumes([food,photo,health],saved),current=volumes([food,photo,health,entry('later','刚吃饭呢')],saved);
 const path=old.graph.items.find(x=>x.title==='日常总览').path;
 assert.throws(()=>current.read({bundleId:old.graph.bundleId,path}),/view_expired/);
 assert.equal(current.read({bundleId:current.graph.bundleId,path}).rows.length,3);
});

test('在私聊中重读有上下文的补充，只写入被选择的原句，不重算轮次或重复发布',async t=>{
 const x=await createOfflineExample({dataHome:mkdtempSync(join(tmpdir(),'fr-reread-')),usePackagedSeed:false});
 t.after(()=>x.close());
 let first=true;const seen=[];
 const org=createOrganizeEnhancement(x.tree,x.db,{settings:()=>({autoOrganize:true,dreamSteps:3}),
  automaticScope:s=>s==='me',selectQuotes:async(s,choices)=>{
   seen.push(choices.map(c=>c.text));return first?[]:[{index:1,topic:'设备'},{index:2,topic:'设备'},{index:3,topic:'设备'}];
  }});
 const rows=['昨天还在修那台电脑吗？','是','电源已经换好了'];
 for(const [i,userText] of rows.entries()){
  await org.note({scope:'me',roundKey:'r'+i,userText,assistantText:'收到',sourceId:(await x.tree.appendOriginal(userText)).eventId},{detailed:false});
 }
 await org.automatic('me');first=false;
 await assert.rejects(org.revisit('other',0,3),/organize_scope/);
 const result=await org.revisit('me',0,3);
 assert.equal(result.added,1);assert.deepEqual(seen.at(-1),rows);
 const current=await x.tree.current();
 assert.equal((await org.revisit('me',0,3)).repeated,true);
 assert.equal((await x.tree.current()).generation,current.generation);
 assert.equal(org.receipt('me').settled,3);
 assert.ok((await org.project('me')).formalTexts.includes(rows[2]));
});
