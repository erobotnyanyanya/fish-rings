import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {realpathSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyChannelDirectory(root,home){
 const mod=name=>import(pathToFileURL(join(root,'claude-code/product',name)).href);
 const {MemoryTree}=await mod('memory-tree/index.mjs'),{createKnowledge}=await mod('memory-tree/knowledge.mjs');
 const {createContinuity,registeredChannels}=await mod('companion-state/continuity.mjs');
 const DB=createRequire(join(realpathSync(root),'claude-code/product/memory-tree/knowledge.mjs'))('better-sqlite3');
 const t=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(t.root,'workbench.sqlite'));
 try{
  const channels=createContinuity(db),knowledge=createKnowledge(t,db),name='合成海边组';
  const add=(channel,key,kind)=>channels.register({channel,audience:{key,kind},identityKey:'testwhale'});
  const person='dsh-early-private',group='dsh-early-group';
  add(person,name,'private');add(group,name,'group');
  const raw=await t.appendOriginal('合成核对，群里说蓝旗指灯塔，私聊说蓝旗指小船。');
  for(const [channel,meaning] of [[person,'小船'],[group,'灯塔']]){
   await knowledge.learn({channel,term:'蓝旗',meaning,sourceIds:[raw.eventId],basis:[{ref:'S1-0',quote:meaning}],confirm:true});
  }
  db.transaction(()=>{for(let i=0;i<128;i++)add('new-chat-'+i,'合成测试窗口'+i,'private');})();
  const recent=registeredChannels(db,{selected:group},100);
  assert.equal(recent.channels.length,100);assert.ok(!recent.channels.some(c=>c.id===group));assert.equal(recent.selected.id,group);
  const first=registeredChannels(db,{}),ids=first.channels.map(c=>c.id);let pages=1,cursor=first.next;
  assert.equal(ids.length,25);add('arrived-later','之后登记的聊天','private');
  while(cursor){const p=registeredChannels(db,{after:cursor});ids.push(...p.channels.map(c=>c.id));pages++;cursor=p.next;}
  assert.equal(pages,6);assert.equal(ids.length,130);assert.equal(new Set(ids).size,130);
  assert.ok(ids.includes(person)&&ids.includes(group)&&!ids.includes('arrived-later'));
  const found=registeredChannels(db,{query:'海边'});assert.deepEqual(found.channels.map(c=>c.id),[group,person]);
  assert.deepEqual(Object.keys(found.channels[0]).sort(),['audience','id']);
  assert.equal(registeredChannels(db,{query:'ＤＳＨ－ＥＡＲＬＹ－ＧＲＯＵＰ'}).channels[0].id,group);
  assert.deepEqual(registeredChannels(db,{query:'灯塔'}).channels,[]);
  assert.deepEqual(registeredChannels(db,{query:'绝无此名'}).channels,[]);
  assert.throws(()=>registeredChannels(db,{after:'unknown'}),/continuity_missing/);
  assert.equal(registeredChannels(db,{selected:'unknown'}).selected,null);
  assert.equal((await knowledge.wordPage({channel:group})).words[0].meaning,'灯塔');
  assert.equal((await knowledge.wordPage({channel:person})).words[0].meaning,'小船');
  return {registeredBefore:130,pages,oldChoiceRetained:true,sameNameSeparated:true,stableDuringInsert:true,
   searchNamesOnly:true,fullWidthIdMatched:true};
 }finally{db.close();await t.close();}
}
