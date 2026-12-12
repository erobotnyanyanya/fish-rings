import test from 'node:test';
import assert from 'node:assert/strict';
import {volumes} from './topic-volumes.mjs';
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
const events=[{scope:'owner',summary:'同一次约定',sources:[{sourceId:'a',quote:'在码头吃饭'},{sourceId:'b',quote:'拍照要用相机'}]}];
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
 const rows=[food,photo,health,peer];
 const v=volumes(rows,saved,new Map(),events),link=v.graph.links.find(x=>x.kind==='reviewed_relation');
 const req={...link,bundleId:v.graph.bundleId};
 assert.deepEqual(v.read(req).sides.map(s=>s.quote),['在码头吃饭','拍照要用相机']);
 for(const altered of [{...food,status:'stopped'},{...food,originals:[{eventId:'a',text:'已更正'}]},{...food,topic:'qq'}]){
  const revised=volumes([altered,...rows.slice(1)],saved,new Map(),events);
  assert.equal(revised.graph.pairs,0);assert.throws(()=>revised.read(req));
 }
 const owner=volumes(rows,saved,new Map(),events,{archiveScope:'owner'});
 assert.equal(owner.graph.records,3);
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
