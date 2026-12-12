import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {assess,candidateReview,ownerStatement,shortlist} from './semantic-candidates.mjs';
import {volumes,createVolumes} from './topic-volumes.mjs';

const channel='trial-owner',subject='北港码头拍照';
const before='约好周六去北港码头拍照',after='北港码头拍照改到周日再去';
function imported(path,quote,topic='owner'){
 const text='和主人：旧标题\n'+quote+'\n她回：我猜要带相机\n后来改成周五';
 return {path,body:text,title:text,text,status:'ready',topic,originals:[{eventId:path,text}],
  provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',originalChat:false}};
}
function fresh(){return [imported('a',before),imported('b',after)];}
const match=({items})=>({links:items.map(([i,a])=>[i,a.includes('周六')?0:1,'rescheduled',subject,subject])});
function fixture(t){
 const db=new Database(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE event_preview(slot INTEGER PRIMARY KEY,data TEXT)');
 const entries=fresh(),calls=[];
 let bound=channel,stale=false,releases=0;
 const tree={head:async()=>1,openEntries:async()=>({entries,view:{viewId:'view',status:'ready',snapshotId:'snap'}}),
  validateRequest:async(id,head)=>{assert.equal(id,'snap');assert.equal(head,1);if(stale)throw Error('request_stale');},
  release:async()=>releases++};
 const config={owner:()=>bound,allowed:async c=>c===channel,ask:async request=>{calls.push(request.items);return match(request);}};
 const review=candidateReview(tree,db,config);
 return {db,tree,config,review,entries,calls,bind:c=>bound=c,expire:()=>stale=true,releases:()=>releases};
}

test('只取主人原句，排除回复及续行、群聊、提及、问句、故障与敏感内容',()=>{
 assert.equal(ownerStatement(imported('a',before),channel).text,before);
 for(const value of ['','@同学 北港码头拍照改到周日','相机要带上吗？','验证码发到手机号了','⚠️ agent 处理出错：请求超时','她回：北港码头拍照改到周日','如果北港码头拍照改到周日'])
  assert.equal(ownerStatement(imported('a',value),channel),undefined);
 assert.equal(ownerStatement(imported('a',before,'qq'),channel),undefined);
 const e=imported('a',before);e.originals[0].corrected=true;assert.equal(ownerStatement(e,channel),undefined);
});
test('聊天引用要求本人、同一轮、同一会话和原文一致',()=>{
 const turn={format:'dsh-observed-turn-v1',channel,turnKey:'k',dialogue:[{role:'user',text:before},{role:'assistant',text:after}]};
 const c={sourceId:'m',scope:channel,role:'original',quote:before,roundKey:'k'};
 const e={status:'ready',path:'x',body:before,originals:[{eventId:'m',text:JSON.stringify(turn)}],
  provenance:{kind:'organize_enhancement',layer:'quote',classification:'owner_statement',cited:[c]}};
 assert.equal(ownerStatement(e,channel).text,before);
 e.originals[0].text=JSON.stringify({...turn,synthetic:true});assert.equal(ownerStatement(e,channel),undefined);
 e.originals[0].text=JSON.stringify(turn);
 assert.equal(ownerStatement(e,'group'),undefined);
 e.provenance.classification='plan';e.body='周六去北港码头拍照';
 assert.equal(ownerStatement(e,channel).text,before);
 c.roundKey='other';assert.equal(ownerStatement(e,channel),undefined);
 c.roundKey='k';e.body=after;c.quote=after;e.provenance.classification='owner_statement';
 assert.equal(ownerStatement(e,channel),undefined);
});
test('反向复核后只显示虚线，保留两端逐字出处，不重复消费，停用或撤回授权后隐藏',async t=>{
 const {review,entries,calls,db,bind}=fixture(t);
 assert.deepEqual(await review.review(channel),{checked:1,found:1});
 assert.deepEqual(calls,[[[0,before,after]],[[0,after,before]]]);
 assert.deepEqual(await review.review(channel),{checked:0,found:0});assert.equal(calls.length,2);
 assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM volume_checks').all()),/北港|trial-owner/);
 const graph=()=>volumes(entries,new Map(),new Map(),{},review.read(entries));
 const v=graph(),edge=v.graph.links.find(l=>l.kind==='archive_suggestion');
 assert.equal(v.graph.suggestions,1);assert.equal(v.graph.pairs,0);
 assert.deepEqual(v.read({bundleId:v.graph.bundleId,...edge}).sides.map(s=>s.quote),[before,after]);
 assert.equal(volumes(entries,new Map(),new Map(),{archiveScope:'qq'},review.read(entries)).graph.suggestions,0);
 bind('other');assert.deepEqual(review.read(entries),[]);bind(channel);
 entries[1].status='disabled';assert.deepEqual(review.read(entries),[]);
 assert.throws(()=>graph().read({bundleId:v.graph.bundleId,...edge}),/view_expired/);
 entries[1].status='ready';entries[1].originals[0].text+='。';assert.deepEqual(review.read(entries),[]);
 entries[1]=fresh()[1];db.prepare('INSERT INTO event_preview VALUES(1,?)').run(JSON.stringify({excluded:['a\0b']}));
 assert.deepEqual(review.read(entries),[]);
});
test('无依据、不同人、不同计划、编造引文及两次不同判断不画线',async()=>{
 const batch=(a,b)=>shortlist([imported('a',a),imported('b',b)].map(e=>ownerStatement(e,channel)),new Set(),new Set());
 for(const [a,b] of [['小林约周六去北港码头拍照','小王的北港码头拍照改到周日'],[before,'另一场北港码头拍照改到周日'],[before,'北港码头拍照后来还是周六']]){
  const rows=batch(a,b);assert.equal(rows.length,1);assert.deepEqual(await assess(rows,match),[]);
 }
 for(const answer of [{links:[]},{links:[[0,0,'rescheduled',subject,subject]]},{links:[[0,1,'rescheduled','另一码头',subject]]},{links:[[0,1,'continues',subject,subject]]}]){
  let n=0;assert.deepEqual(await assess(batch(before,after),q=>n++?answer:match(q)),[]);
 }
});
test('只凭引用相同的称呼或同一来源不能成为候选，已确认或排除的不重做',async t=>{
 const {review,entries,calls,db}=fixture(t);
 entries[1].originals[0].eventId='a';assert.equal((await review.review(channel)).checked,0);
 entries[1]=fresh()[1];db.prepare('INSERT INTO event_preview VALUES(1,?)').run(JSON.stringify({excluded:['a\0b']}));
 assert.equal((await review.review(channel)).checked,0);
 db.exec('DELETE FROM event_preview');entries.push({provenance:{kind:'confirmed_draft_event',witnesses:[{path:'a'},{path:'b'}]}});
 assert.equal((await review.review(channel)).checked,0);assert.equal(calls.length,0);
});
test('换库、撤权、格式错误都不能留下错误进度，随后可重试',async t=>{
 for(const why of ['bind','stale','bad']){
  const f=fixture(t);let calls=0;
  const c=candidateReview(f.tree,f.db,{...f.config,ask:q=>{
   calls++;if(why==='bind')f.bind('other');if(why==='stale')f.expire();return why==='bad'?{}:match(q);
  }});
  await assert.rejects(c.review('wrong'),/organize_scope/);
  await assert.rejects(c.review(channel),/organize_scope|request_stale|organize_format/);
  assert.equal(calls,1);assert.equal(f.releases(),1);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM volume_checks').get().n,0);
  if(why==='bad')assert.equal((await f.review.review(channel)).found,1);
 }
});
test('连续中文对象被拆开也能找回，双向复核后才标注纠正、后续或结果',async()=>{
 for(const [a,b,anchor,type] of [
  ['我把渡轮的照片放到港口相册','其实港口相册拍到的是拖船','港口相册','clarifies'],
  ['刚才重启了西楼打印机','西楼打印机重启后恢复正常','西楼打印机','result'],
  ['我在准备海岛音乐节海报','后来我完成了海岛音乐节海报','海岛音乐节海报','continues']
 ]){
  const batch=shortlist([imported('a',a),imported('b',b)].map(e=>ownerStatement(e,channel)),new Set(),new Set());
  assert.equal(batch.length,1);
  assert.deepEqual(await assess(batch,()=>({links:[]})),[]);
  const result=await assess(batch,({items})=>({links:items.map(([i,t])=>[i,t===a?0:1,type,anchor,anchor])}));
  assert.equal(result.length,1);assert.equal(result[0].type,type);
 }
});
test('同时点击两次也只执行一批',async t=>{
 const {tree,db,config,calls}=fixture(t);
 const v=createVolumes(tree,db,{},config);
 const results=await Promise.allSettled([v.review(channel,'relations'),v.review(channel,'relations')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(calls.length,2);
});
