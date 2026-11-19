import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import {join,basename,dirname} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree,RUNS} from './index.mjs';
import {createOfflineExample} from './offline-example.mjs';
import {createKnowledge} from './knowledge.mjs';
import {createBackup} from './backup.mjs';
import {createPublicationTools} from './publication-tools.mjs';
import {visualOverview,activitySummary,readableHistoryPage} from './visual-memory.mjs';

async function publish(tree,nodes){
 const p=await tree.current(),draft=await tree.draft(nodes,p?.snapshotId??null),review=await tree.review(draft.candidateId);
 return tree.publish(review.reviewId,p?.generation??0);
}
function apply(k,preview){return k.remove({id:preview.id,previewHash:preview.previewHash,confirm:true});}

test('removal preview distinguishes a leaf, its shared original, old versions and independent copies',async t=>{
 const dataHome=mkdtempSync(join(RUNS,'growth-removal-')),example=await createOfflineExample({dataHome}),{tree,db}=example;
 t.after(()=>example.close());
 const k=createKnowledge(tree,db),backups=createBackup(tree,db,{dataHome}),exchange=createPublicationTools(tree,db,dataHome);
 const first=await tree.appendOriginal('合成记录：浅蓝伞在失物架上。'),other=await tree.appendOriginal('合成记录：黑板擦正常。');
 const leaf={path:'items/umbrella.md',title:'失物记录',topic:'拾物',text:'浅蓝伞已经找到。',sourceIds:[first.eventId]};
 const sibling={...leaf,path:'items/shelf.md',title:'存放处',text:'浅蓝伞在架上。'},unrelated={...leaf,path:'items/eraser.md',title:'黑板擦',text:'黑板擦正常。',sourceIds:[other.eventId]};
 const start=await publish(tree,[...tree.manifest(tree.latest()).nodes,leaf,sibling,unrelated]);
 const file=await exchange.exportFile({paths:[leaf.path]}),saved=readFileSync(file.location),backup=await backups.create();
 const old=await tree.beginView();
 t.after(()=>tree.release(old.viewId).catch(()=>{}));
 assert.equal((await tree.requestMaterial('浅蓝伞',{brief:true})).memories.length,2);
 const p=await k.removalPreview({paths:[leaf.path],mode:'memory'});
 assert.deepEqual(p.paths,[leaf.path]);assert.deepEqual(p.impact.shared,[{path:sibling.path,title:sibling.title}]);assert.equal(p.impact.evidenceLinks,1);
 const stale=await k.removalPreview({paths:[sibling.path],mode:'source'});
 const ids=await k.removalSources({planId:stale.id,previewHash:stale.previewHash});
 const check=await backups.retainedOriginals(backup,ids);assert.equal(check.readable,1);assert.equal(check.selected,1);
 const late=await tree.appendOriginal('备份之后才保存的钟声');
 assert.equal((await backups.retainedOriginals(backup,[late.eventId])).readable,0);
 await assert.rejects(backups.retainedOriginals({...backup,manifestSha256:'bad'},ids),/backup_manifest/);
 await assert.rejects(k.removalSources({planId:p.id,previewHash:'changed'}),/knowledge_stale/);
 await apply(k,p);await assert.rejects(apply(k,stale),/knowledge_stale/);
 const hit=await tree.requestMaterial('浅蓝伞',{brief:true});assert.deepEqual(hit.memories.map(n=>n.path),[sibling.path]);
 assert.equal((await tree.read(old.viewId,leaf.path)).status,'ready');assert.ok((await exchange.history({generation:start.generation})).entries.some(n=>n.path===leaf.path));
 const q=await k.removalPreview({paths:[sibling.path],mode:'source'});await apply(k,q);await apply(k,q);
 assert.equal(tree.db.prepare('SELECT 1 FROM recall_documents WHERE path=?').get(sibling.path),undefined);
 assert.equal(tree.db.prepare('SELECT 1 FROM recall_terms WHERE path=?').get(sibling.path),undefined);
 // Rebuilding the disposable index, cannot put stopped text back.
 tree.db.exec('DELETE FROM recall_version');
 await tree.requestMaterial('浅蓝伞',{brief:true});
 assert.equal(tree.db.prepare('SELECT 1 FROM recall_documents WHERE path=?').get(sibling.path),undefined);
 const oldManifest=readFileSync(join(backups.state().location,backup.id,'MANIFEST.json'));
 const delta=await backups.create({baseId:backup.id,baseManifestSha256:backup.manifestSha256});
 assert.equal((await backups.checkStopped(backup,k.stoppedByRemoval)).readable,1);
 const afterStop=await backups.checkStopped(delta,k.stoppedByRemoval);assert.equal(afterStop.readable,0);assert.equal(afterStop.restricted,1);
 assert.equal(createBackup(tree,db,{dataHome}).history().backups.find(b=>b.id===backup.id).lastCheck.readable,1);
 assert.deepEqual(readFileSync(join(backups.state().location,backup.id,'MANIFEST.json')),oldManifest);
 assert.equal((await tree.requestMaterial('浅蓝伞',{brief:true})).memories.length,0);
 await assert.rejects(tree.validateRequest(hit.snapshotId,hit.controlHead),/stale/);await assert.rejects(tree.original(first.eventId),/source_unavailable/);
 assert.equal((await tree.read(old.viewId,leaf.path)).status,'restricted');
 assert.ok(!(await exchange.history({generation:start.generation})).entries.some(n=>n.path===leaf.path||n.path===sibling.path));
 const visible=await visualOverview(tree,{includeHistory:false});assert.ok(visible.items.some(n=>n.path===unrelated.path));assert.ok(!visible.links.some(e=>[e.from,e.to].includes(sibling.path)));await tree.release(visible.viewId);
 assert.deepEqual(readFileSync(file.location),saved);
 const restored=await backups.restore({id:backup.id,manifestSha256:backup.manifestSha256,confirm:true});
 const copy=await MemoryTree.open(join(restored.destination,basename(tree.root)),{dataHome:restored.destination});
 const copyDb=new Database(join(copy.root,'workbench.sqlite'));
 try{
  assert.deepEqual((await copy.requestMaterial('浅蓝伞',{brief:true})).memories.map(n=>n.path).sort(),[leaf.path,sibling.path].sort());
  const backupsAgain=createBackup(copy,copyDb,{dataHome:restored.destination}),second=await backupsAgain.create();
  const again=await backupsAgain.restore({id:second.id,manifestSha256:second.manifestSha256,confirm:true});
  const history=join(again.destination,'restore-history'),files=readdirSync(history);assert.equal(files.length,1);
  assert.deepEqual(readFileSync(join(history,files[0])),readFileSync(join(restored.destination,'RESTORE-RECEIPT.json')));
  assert.equal(JSON.parse(readFileSync(join(again.destination,'RESTORE-RECEIPT.json'))).id,second.id);
 }finally{copyDb.close();await copy.close();}
});

test('an incomplete restore cannot become a usable library, including same-length damage outside SQLite',async t=>{
 const dataHome=mkdtempSync(join(RUNS,'growth-backup-')),x=await createOfflineExample({dataHome});t.after(()=>x.close());
 const backups=createBackup(x.tree,x.db,{dataHome}),large=Buffer.alloc(1024*1024+37,67);writeFileSync(join(dataHome,'attachment.fixture'),large);
 const b=await backups.create(),root=backups.state().location;const p=backups.preview(b.id);assert.equal(p.manifestSha256,b.manifestSha256);
 large[0]++;writeFileSync(join(root,b.id,'data','attachment.fixture'),large);
 const before=new Set(readdirSync(dirname(dataHome)));
 assert.throws(()=>backups.preview(b.id),/backup_corrupt/);
 await assert.rejects(backups.restore({id:b.id,manifestSha256:b.manifestSha256,confirm:true}),/backup_corrupt/);
 const created=readdirSync(dirname(dataHome)).filter(n=>!before.has(n)&&n.startsWith('fish-rings-restored-'));
 // Other tests can restore sibling directories concurrently. Check this attempt
 // via its copied sentinel instead of claiming every sibling belongs to it.
 const ours=created.filter(n=>existsSync(join(dirname(dataHome),n,'attachment.fixture')));
 assert.ok(ours.length>0&&ours.every(n=>n.endsWith('.incomplete')&&!existsSync(join(dirname(dataHome),n,'RESTORE-RECEIPT.json'))));
 assert.notEqual(readFileSync(join(dataHome,'attachment.fixture'))[0],large[0]);
});

test('bulk history shares immutable bytes only inside a read and verifies the file named by each commit',async t=>{
 const root=mkdtempSync(join(RUNS,'growth-history-')),tree=await MemoryTree.create(root);t.after(()=>tree.close());
 const one=await tree.appendOriginal('合成依据甲'),two=await tree.appendOriginal('合成依据乙');
 const nodes=Array.from({length:100},(_,i)=>({path:'notes/n'+i+'.md',title:'合成 '+i,topic:'示例',text:'记录 '+i,sourceIds:[i===0?one.eventId:two.eventId]}));
 await publish(tree,nodes);await publish(tree,nodes.map((n,i)=>i===0?{...n,text:'已经更正排期'}:n));
 const v=await tree.beginView(),read=()=>readableHistoryPage(tree,{viewId:v.viewId,limit:2});
 assert.equal((await read()).history[0].changes.length,1);
 const counts=await activitySummary(tree,v.viewId);assert.deepEqual(counts.map(x=>x.count),[1,100]);
 const p=tree.latest(),manifest=tree.manifest(p,{allFiles:false}),shared=new Map();shared.bytes=0;
 tree.verifiedFiles(p,manifest.nodes,shared);const altered=manifest.nodes.map((n,i)=>i===1?{...n,sha256:'wrong'}:n);
 assert.throws(()=>tree.verifiedFiles(p,altered,shared),/published_content_corrupt/);
 const alsoMissing=manifest.nodes.map((n,i)=>i===1?{...n,path:'notes/missing.md'}:n);
 assert.throws(()=>tree.verifiedFiles(p,alsoMissing,shared),/published_content_corrupt/);
 await tree.restrict(one.eventId);assert.deepEqual((await activitySummary(tree,v.viewId)).map(x=>x.count),[99]);
 assert.equal((await read()).history[0].changes.length,99);await tree.release(v.viewId);
});