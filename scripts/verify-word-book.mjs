import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

export async function verifyWordBook(root,home){
 const mod=name=>import(pathToFileURL(join(root,'claude-code/product',name)).href);
 const {MemoryTree}=await mod('memory-tree/index.mjs'),{createKnowledge}=await mod('memory-tree/knowledge.mjs');
 const {createContinuity}=await mod('companion-state/continuity.mjs');
 const DB=createRequire(join(realpathSync(root),'claude-code/product/memory-tree/knowledge.mjs'))('better-sqlite3');
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(tree.root,'workbench.sqlite'));
 try{
  const k=createKnowledge(tree,db),continuity=createContinuity(db),owner='word-book-owner',group='word-book-group';
  for(const id of [owner,group])continuity.register({channel:id,audience:{kind:id===owner?'private':'group',key:id===owner?'词簿验收主人':'词簿验收群'},identityKey:'recorder'});
  const from=await tree.appendOriginal('合成验收：蓝标最初指海边摄影集合，复核后指灯塔集合。');
  const hide=await tree.appendOriginal('合成验收：暂存词只供本次核对。');
  const record=(term,meaning,source=from,quote='灯塔集合',channel=owner)=>k.learn({channel,term,meaning,sourceIds:[source.eventId],basis:[{ref:'S1-0',quote}],confirm:true});
  const old=await record('蓝标','海边摄影集合',from,'海边摄影集合');
  const revised=await k.correctWord({channel:owner,id:old.id,operationId:randomUUID(),expectedRevision:1,meaning:'灯塔集合',sourceIds:[from.eventId],basis:[{ref:'S1-0',quote:'灯塔集合'}],confirm:true});
  const second=await record('ＡＢＣ','合成缩写');
  const foreign=await record('蓝标','群里另有用法',from,'灯塔集合',group);
  await record('暂存词','暂存词',hide,'暂存词');await tree.restrict(hide.eventId);
  // Pre-existing active rows exercise catalogue size independently of model training.
  const seed=db.prepare('SELECT scope,data FROM language_meanings WHERE id=?').get(second.id);
  const insert=db.prepare('INSERT INTO language_meanings VALUES(?,?,?,?)');
  db.transaction(()=>{for(let i=0;i<212;i++){const id=randomUUID(),term='合成编号'+String(i).padStart(3,'0');
   insert.run(id,seed.scope,term,JSON.stringify({...JSON.parse(seed.data),id,term,meaning:'编号释义'+i}));}})();
  const one=await k.wordPage({channel:owner});assert.equal(one.words.length,50);assert.ok(one.next);
  await record('后来才加的词','翻页中的新词');
  const ids=one.words.map(x=>x.id);let cursor=one.next,pages=1;
  while(cursor){const more=await k.wordPage({channel:owner,after:cursor});ids.push(...more.words.map(x=>x.id));cursor=more.next;pages++;}
  assert.equal(ids.length,214);assert.equal(new Set(ids).size,214);assert.equal(pages,5);
  assert.ok(ids.includes(revised.id)&&!ids.includes(old.id)&&!ids.includes(foreign.id));
  assert.deepEqual((await k.wordPage({channel:owner,filter:'灯塔'})).words.map(w=>w.id),[revised.id]);
  assert.equal((await k.wordPage({channel:owner,filter:'蓝标'})).words[0].hasHistory,true);
  assert.equal((await k.wordPage({channel:owner,filter:'ab'})).words[0].id,second.id);
  assert.equal((await k.wordPage({channel:owner,filter:'暂存词'})).words.length,0);
  assert.equal((await k.wordPage({channel:group,filter:'海边摄影集合'})).words.length,0);
  await assert.rejects(k.wordPage({channel:group,after:one.next}),/knowledge_stale/);
  assert.deepEqual(await k.languageContext(owner,'今天灯塔集合'),[]);
  assert.deepEqual((await k.languageContext(owner,'蓝标')).map(w=>w.meanings),[['灯塔集合']]);
  return {originalVisible:214,pages,olderTerm:true,normalized:true,meaningSearch:true,chatStillRequiresTerm:true,restrictedHidden:true,scopeIsolated:true,stableDuringInsert:true};
 }finally{db.close();await tree.close();}
}
