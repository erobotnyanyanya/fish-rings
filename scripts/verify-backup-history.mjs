import assert from 'node:assert/strict';
import {realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyBackupHistory(root,home){
 const module=name=>import(pathToFileURL(join(root,'claude-code/product',name)).href);
 const {MemoryTree}=await module('memory-tree/index.mjs');
 const {createKnowledge}=await module('memory-tree/knowledge.mjs');
 const {createBackup}=await module('memory-tree/backup.mjs');
 const {createMaintenance}=await module('memory-tree/maintenance.mjs');
 const {createLearningJobs}=await module('memory-tree/learning-jobs.mjs');
 const {createContinuity}=await module('companion-state/continuity.mjs');
 const DB=createRequire(join(realpathSync(root),'package.json'))('better-sqlite3');
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(home,'owner/workbench.sqlite'));
 const knowledge=createKnowledge(tree,db),maintenance=createMaintenance(tree,db),backup=createBackup(tree,db,{dataHome:home});
 const jobs=createLearningJobs(tree,db,{knowledge,maintenance,link:{state:()=>({})}});
 try{
  const raw='合成验收：周日出发前把时间对准，再拍灯塔。';
  const source=await tree.appendOriginal(raw),path='memories/clock.md';
  const draft=await tree.draft([{path,title:'合成灯塔时间',topic:'摄影安排',text:'出发前先对时。',sourceIds:[source.eventId]}],null);
  const review=await tree.review(draft.candidateId);await tree.publish(review.reviewId,0);
  createContinuity(db).register({channel:'backup-check',audience:{kind:'private',key:'隔离验收'},identityKey:'recorder'});
  await knowledge.learn({channel:'backup-check',term:'对时',meaning:'出发前核对时间',sourceIds:[source.eventId],basis:[{ref:'S1-0',quote:'把时间对准'}],confirm:true});
  await knowledge.request({paths:[path]});await jobs.enqueue({sourceIds:[source.eventId],operationId:'clock-job'});
  const plan=await knowledge.removalPreview({paths:[path],mode:'source'});assert.deepEqual(plan.impact.references,{meanings:1,proposals:1,jobs:1});
  const first=await backup.create();
  for(let i=1;i<31;i++)await backup.create();
  const page=backup.state();assert.equal(page.backups.length,30);assert.ok(!page.backups.some(b=>b.id===first.id));
  const older=backup.history(page.nextBefore);assert.deepEqual(older.backups.map(b=>b.id),[first.id]);assert.equal(older.nextBefore,null);
  assert.equal(backup.preview(first.id).manifestSha256,first.manifestSha256);
  const archived=await backup.inspectArchive({id:first.id,manifestSha256:first.manifestSha256,query:'合成灯塔时间',confirm:true});
  assert.ok(archived.items[0].originals.includes(raw));
  assert.equal((await tree.original(source.eventId)).text,raw);
  return {actualBackups:31,firstReopened:true,quoteVerified:true,references:plan.impact.references,previewKeptOriginal:true};
 }finally{await jobs.close();db.close();await tree.close();}
}
