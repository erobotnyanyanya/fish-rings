import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export async function verifyBackupDifferences(root,home,{testDamage=false}={}){
 const module=name=>import(pathToFileURL(join(root,'claude-code/product/memory-tree',name)).href);
 const {MemoryTree}=await module('index.mjs'),{createBackup}=await module('backup.mjs');
 const DB=createRequire(join(realpathSync(root),'claude-code/product/memory-tree/backup.mjs'))('better-sqlite3');
 const tree=await MemoryTree.create(join(home,'owner'),{dataHome:home}),db=new DB(join(tree.root,'workbench.sqlite'));
 const backup=createBackup(tree,db,{dataHome:home}),notes=join(home,'notes');
 try{
  mkdirSync(notes);
  const stable=Buffer.alloc(1024*1024,0x32);
  writeFileSync(join(notes,'stable.bin'),stable);
  writeFileSync(join(notes,'schedule.txt'),'day 1');writeFileSync(join(notes,'old.txt'),'old');
  const raw='合成验收：周六去灯塔核对潮汐。',source=await tree.appendOriginal(raw);
  const draft=await tree.draft([{path:'memories/tide.md',title:'合成潮汐',topic:'计划',text:'周六核对潮汐。',sourceIds:[source.eventId]}],null);
  const review=await tree.review(draft.candidateId);await tree.publish(review.reviewId,0);
  const full=await backup.create(),base={baseId:full.id,baseManifestSha256:full.manifestSha256};
  const loc=backup.state().location,manifest=join(loc,full.id,'MANIFEST.json');
  const original=readFileSync(manifest),wireHash=data=>createHash('sha256').update(data).digest('hex');
  assert.equal(wireHash(original),full.manifestSha256);
  writeFileSync(join(notes,'schedule.txt'),'day 2');
  unlinkSync(join(notes,'old.txt'));writeFileSync(join(notes,'new.txt'),'new');
  const diff=await backup.create(base),folder=join(loc,diff.id),files=JSON.parse(readFileSync(join(folder,'MANIFEST.json'))).files;
  const file=name=>files.find(f=>f.path==='notes/'+name);
  assert.equal(file('stable.bin').fromBase,true);assert.ok(!existsSync(join(folder,'data/notes/stable.bin')));
  assert.ok(!file('schedule.txt').fromBase);assert.ok(!file('new.txt').fromBase);assert.equal(file('old.txt'),undefined);
  assert.equal(files.filter(f=>f.fromBase).length,diff.reusedFiles);
  assert.equal(files.filter(f=>!f.fromBase).reduce((n,f)=>n+f.bytes,0),diff.storedBytes);assert.ok(diff.bytes-diff.storedBytes>=stable.length);
  await assert.rejects(backup.create({baseId:diff.id,baseManifestSha256:diff.manifestSha256}),/backup_base/);
  await assert.rejects(backup.create({baseId:full.id,baseManifestSha256:'0'.repeat(64)}),/backup_base/);
  const view=backup.preview(diff.id),result=await backup.restore({...view,confirm:true});
  assert.equal(result.activated,false);assert.equal(view.baseId,full.id);
  assert.deepEqual(readFileSync(join(result.destination,'notes/stable.bin')),stable);
  assert.equal(readFileSync(join(result.destination,'notes/schedule.txt'),'utf8'),'day 2');
  assert.equal(readFileSync(join(result.destination,'notes/new.txt'),'utf8'),'new');
  assert.equal(existsSync(join(result.destination,'notes/old.txt')),false);
  assert.equal(readFileSync(join(loc,full.id,'data/notes/schedule.txt'),'utf8'),'day 1');
  assert.equal(readFileSync(join(loc,full.id,'data/notes/old.txt'),'utf8'),'old');
  const past=await backup.inspectArchive({...view,query:'合成潮汐',confirm:true});
  assert.ok(past.items.some(n=>n.originals.includes(raw)));
  if(testDamage){
   const parent=join(loc,full.id),apart=parent+'-detached';
   renameSync(parent,apart);
   try{
    assert.equal(backup.state().backups.find(b=>b.id===diff.id).available,false);
    assert.throws(()=>backup.preview(diff.id),/backup_unavailable/);
    await assert.rejects(backup.restore({...view,confirm:true}),/backup_unavailable/);
   }finally{renameSync(apart,parent);}
   const inherited=join(parent,'data/notes/stable.bin'),wrong=Buffer.from(stable);wrong[0]^=1;
   writeFileSync(inherited,wrong);
   try{
    assert.throws(()=>backup.preview(diff.id),/backup_corrupt/);
    await assert.rejects(backup.create(base),/backup_corrupt/);
   }finally{writeFileSync(inherited,stable);}
   assert.equal(backup.state().backups.length,2);
  }
  assert.deepEqual(readFileSync(manifest),original);assert.equal(backup.preview(full.id).manifestSha256,full.manifestSha256);
  return {kind:'full-relative',missingFileStayedMissing:true,oldBackupVerified:true,readBack:true,
   noNestedBase:true,restored:true,reusedFiles:diff.reusedFiles,storedBytes:diff.storedBytes,logicalBytes:diff.bytes};
 }finally{db.close();await tree.close();}
}
