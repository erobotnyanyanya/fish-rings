import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {chmodSync,cpSync,mkdirSync,readFileSync,readdirSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyDailyBackup(packageRoot,run){
 const product=join(resolve(packageRoot),'claude-code/product/memory-tree');
 const load=name=>import(pathToFileURL(join(product,name+'.mjs')).href);
 const {MemoryTree}=await load('index'),{createBackup}=await load('backup'),{createDailyBackup}=await load('daily-backup');
 const {createKnowledge}=await load('knowledge');
 const {libraryRegister}=await import(pathToFileURL(join(resolve(packageRoot),'integrations/dsh-plugin/libraries.mjs')).href);
 const DB=createRequire(join(realpathSync(product),'backup.mjs'))('better-sqlite3');
 mkdirSync(run,{recursive:true});
 const home=join(run,'profile'),drive=join(run,'test-drive');mkdirSync(drive);
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(home,'owner/workbench.sqlite'));
 const registry=libraryRegister(home),store=registry.dailyPlan(home),knowledge=createKnowledge(tree,db);
 const backup=createBackup(tree,db,{dataHome:home,transfer:registry.transfer});
 let time=new Date(2040,1,5,2,55),idle=true,attempts=0;
 const service=()=>createDailyBackup({store,backup:{dailySnapshot(...args){attempts++;return backup.dailySnapshot(...args);}},idle:()=>idle,clock:()=>time});
 let plan=service();
 try{
  const quote='合成原话：去海岛核对灯塔图纸。',source=await tree.appendOriginal(quote);
  const draft=await tree.draft([{path:'memories/island.md',title:'合成海岛图纸',topic:'合成验收',text:'海岛上有新图纸。',sourceIds:[source.eventId]}],null);
  const review=await tree.review(draft.candidateId);await tree.publish(review.reviewId,0);
  const immutable=join(home,'read-only-note.txt');writeFileSync(immutable,'synthetic immutable note');chmodSync(immutable,0o444);
  await plan.run();assert.equal(attempts,0);assert.equal(plan.state().enabled,false);
  await assert.rejects(plan.configure({enabled:true,hour:3,folder:drive}),/backup_confirmation/);
  await assert.rejects(plan.configure({enabled:true,hour:3,folder:home,confirm:true}),/backup_destination/);
  await plan.configure({enabled:true,hour:3,folder:drive,confirm:true});
  await plan.run();assert.equal(attempts,0);
  time=new Date(2040,1,5,3,1);idle=false;await plan.run();assert.equal(attempts,0);
  idle=true;await Promise.all([plan.run(),plan.run()]);
  assert.equal(plan.state().issue,null);assert.ok(!readdirSync(backup.state().location).some(s=>s.startsWith('.daily-')));
  const first=plan.state().last;assert.equal(attempts,1);assert.equal(first.stopped,0);
  assert.equal(readFileSync(join(dirname(first.folder),'核对码.txt'),'utf8').trim(),first.code);
  const firstManifest=readFileSync(join(first.folder,'MANIFEST.json'));
  await service().run();assert.equal(attempts,1);
  // Model a stop after publication but before the success receipt was persisted.
  const config=store.get();store.put({...config,last:null});plan=service();await plan.run();
  assert.equal(plan.state().last.code,first.code);assert.equal(attempts,1);
  const removal=await knowledge.removalPreview({paths:['memories/island.md'],mode:'source'});
  await knowledge.remove({id:removal.id,previewHash:removal.previewHash,confirm:true});
  time=new Date(2040,1,6,4);const saved=drive+'-detached';
  assert.equal(dirname(drive),run);assert.equal(dirname(saved),run);renameSync(drive,saved);mkdirSync(drive);
  await plan.run();assert.equal(plan.state().issue,'unavailable');assert.equal(attempts,1);
  assert.deepEqual(readdirSync(drive),[]);
  const other=drive+'-other';assert.equal(dirname(other),run);renameSync(drive,other);renameSync(saved,drive);
  await plan.run();assert.equal(attempts,1);
  time=new Date(2040,1,6,4,11);await plan.run();
  const second=plan.state().last;assert.notEqual(second.code,first.code);assert.equal(second.stopped,1);assert.equal(attempts,2);
  assert.deepEqual(readFileSync(join(first.folder,'MANIFEST.json')),firstManifest);
  const inbox=backup.portable.locations().inbox;
  for(const p of [first,second]){cpSync(p.folder,join(inbox,p.code),{recursive:true});assert.equal(backup.portable.preview({code:p.code}).stopped,p.stopped);}
  const imported=backup.portable.accept({code:second.code,confirm:true});
  const restored=await backup.restore({...imported,confirm:true});
  assert.equal(registry.dailyPlan(restored.destination).get(),null);
  const old=backup.portable.accept({code:first.code,confirm:true});
  const oldView=await backup.inspectArchive({...old,query:'合成海岛图纸',confirm:true});
  assert.ok(oldView.items.some(n=>n.originals.includes(quote)));
  await plan.configure({enabled:false,confirm:true});
  time=new Date(2040,1,7,4);await service().run();assert.equal(attempts,2);
  // An incomplete final day is preserved and reported, never promoted or replaced.
  await plan.configure({enabled:true,hour:3,folder:drive,confirm:true});
  const bad=join(drive,store.get().shelf,'2040-02-07');mkdirSync(bad);writeFileSync(join(bad,'核对码.txt'),'damaged');
  await plan.run();assert.equal(plan.state().issue,'damaged');assert.equal(attempts,2);
  assert.equal(readFileSync(join(bad,'核对码.txt'),'utf8'),'damaged');assert.equal(basename(second.folder),second.code);
  return {scheduledCopies:attempts,waitedUntilDue:true,yieldedToChat:true,recoveredReceipt:true,
   wrongDriveUntouched:true,retried:true,stopCutoffRetained:true,earlierArchiveReadable:true,
   restoredPlanOff:true,pauseSurvivedRestart:true,damagedDayPreserved:true,modelCalls:0};
 }finally{registry.close();db.close();await tree.close();}
}
