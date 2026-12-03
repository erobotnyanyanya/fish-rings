import test from 'node:test';import assert from 'node:assert/strict';
import {gzipSync,deflateSync,brotliCompressSync} from 'node:zlib';
import {decodePublicBody} from './public-reader.mjs';

test('公开网页先解压再读取正文，保留媒体原始字节并限制解压大小',async()=>{
 const source=Buffer.from('锔补白瓷杯。'.repeat(30));
 for(const [encoding,compress] of [['gzip',gzipSync],['deflate',deflateSync],['br',brotliCompressSync]]){
  const wire=compress(source);
  assert.deepEqual(await decodePublicBody(wire,encoding,source.length),source);
  await assert.rejects(decodePublicBody(wire,encoding,source.length-1),/explore_too_large/);
 }
 assert.deepEqual(await decodePublicBody(source,undefined,source.length),source);
 await assert.rejects(decodePublicBody(source,'unsupported',source.length),/explore_unsupported_encoding/);
 await assert.rejects(decodePublicBody(source,'gzip',source.length),/explore_invalid_encoding/);
});
import {copyFileSync,existsSync,mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';import {join} from 'node:path';import {randomUUID} from 'node:crypto';
import {createCompanionState} from '../companion-state/index.mjs';
import {createLearningIntake} from './learning-intake.mjs';
import {createPostTurn} from '../companion-state/post-turn.mjs';
import {createLanguageDiscovery} from './language-discovery.mjs';
import Database from 'better-sqlite3';import {MemoryTree,RUNS} from './index.mjs';import {createKnowledge} from './knowledge.mjs';import {createBackup} from './backup.mjs';import {createMaintenance} from './maintenance.mjs';import {createLearningJobs} from './learning-jobs.mjs';import {createContinuity} from '../companion-state/continuity.mjs';import {readableHistory} from './visual-memory.mjs';import {visibleLinks} from './visual-links.mjs';import {publicIPv4,publicURL,readPublicPage} from './public-reader.mjs';import {createExploration} from './exploration.mjs';import {indexedCandidates,recallDelta} from './recall-index.mjs';import {startWorkbench,backgroundCycle} from './server.mjs';import {embeddedPage} from '../../../integrations/dsh-plugin/page.mjs';
test('daily backups survive a missing drive and a lost receipt and keep separate restorable days',async()=>{
 const {verifyDailyBackup}=await import('../../../scripts/verify-daily-backup.mjs');
 const {fileURLToPath}=await import('node:url');
 const result=await verifyDailyBackup(fileURLToPath(new URL('../../../',import.meta.url)),mkdtempSync(join(RUNS,'daily-backup-')));
 assert.equal(result.scheduledCopies,2);
});
test('the chat picker retains older explicit selections and distinguishes same-name groups and private chats',async()=>{
 const {verifyChannelDirectory}=await import('../../../scripts/verify-channel-directory.mjs');
 const {fileURLToPath}=await import('node:url');
 const check=await verifyChannelDirectory(fileURLToPath(new URL('../../../',import.meta.url)),mkdtempSync(join(RUNS,'older-channels-')));
 assert.equal(check.registeredBefore,130);
});
test('older words remain searchable with visible citations while ordinary chat matches only actual terms',async()=>{
 const {verifyWordBook}=await import('../../../scripts/verify-word-book.mjs');
 const {fileURLToPath}=await import('node:url');
 const result=await verifyWordBook(fileURLToPath(new URL('../../../',import.meta.url)),mkdtempSync(join(RUNS,'word-book-')));
 assert.equal(result.pages,5);
});
test('a differential backup reads unchanged bytes from a verified full base and restores only that date',async()=>{
 const {verifyBackupDifferences}=await import('../../../scripts/verify-backup-differences.mjs');
 const {fileURLToPath}=await import('node:url');
 const root=fileURLToPath(new URL('../../../',import.meta.url));
 const check=await verifyBackupDifferences(root,mkdtempSync(join(RUNS,'difference-')),{testDamage:true});
 assert.ok(check.reusedFiles>0);assert.ok(check.restored);
});
test('a deep backup destination preserves committed WAL rows in a standalone SQLite snapshot',async t=>{
 const f=await fixture(t),backup=createBackup(f.tree,f.db,{dataHome:f.dataHome});
 const name='p'.repeat(Math.max(1,220-f.dataHome.length-8))+'.sqlite';
 const live=new Database(join(f.dataHome,name));
 try{
  live.pragma('journal_mode=WAL');live.pragma('wal_autocheckpoint=0');
  live.exec("CREATE TABLE receipt(value TEXT); INSERT INTO receipt VALUES('已提交的合成留言')");
  assert.ok(existsSync(join(f.dataHome,name+'-wal')));
  const saved=await backup.create();
  const stored=join(backup.state().location,saved.id,'data',name);
  assert.ok(stored.length>=260);
  assert.ok(!existsSync(stored+'-wal'));
  const inspection=join(f.dataHome,'check-snapshot.db');
  copyFileSync(stored,inspection);
  const reader=new Database(inspection,{readonly:true,fileMustExist:true});
  try{assert.equal(reader.prepare('SELECT value FROM receipt').pluck().get(),'已提交的合成留言');}
  finally{reader.close();}
  assert.equal(backup.preview(saved.id).manifestSha256,saved.manifestSha256);
 }finally{live.close();}
});
test('background work yields to chat, resumes the next worker and survives a failed sibling',async()=>{
 let idle=true,release,started;
 const order=[],errors=[];
 const first=new Promise(r=>started=r);
 const cycle=backgroundCycle([async()=>{order.push('a');started();await new Promise(r=>release=r);},
  ()=>{order.push('b');throw Error('test');},()=>{order.push('c');idle=false;}],
  ()=>idle,(index)=>errors.push(index));
 const pending=cycle.tick();await first;
 assert.equal(cycle.tick(),pending);
 idle=false;release();await pending;assert.deepEqual(order,['a']);
 idle=true;await cycle.tick();assert.deepEqual(order,['a','b','c']);assert.deepEqual(errors,[1]);
 cycle.stop();idle=true;await cycle.tick();assert.equal(cycle.busy(),false);assert.equal(order.length,3);
});
async function fixture(t){const dataHome=mkdtempSync(join(RUNS,'library-services-')),root=join(dataHome,'owner'),tree=await MemoryTree.create(root,{dataHome}),db=new Database(join(root,'workbench.sqlite'));t.after(async()=>{db.close();await tree.close();});const a=await tree.appendOriginal('周日去海边拍照，带三脚架。'),b=await tree.appendOriginal('周日去海边观察潮汐，与拍照是两件事。');const nodes=[{path:'memories/photo.md',title:'海边摄影',text:'周日去海边拍照，带三脚架。',topic:'待分类',sourceIds:[a.eventId]},{path:'memories/tide.md',title:'潮汐观察',text:'周日去海边观察潮汐，与拍照是两件事。',topic:'待分类',sourceIds:[b.eventId]}];const d=await tree.draft(nodes,null),r=await tree.review(d.candidateId);await tree.publish(r.reviewId,0);return {tree,db,dataHome,root,a,b,nodes,knowledge:createKnowledge(tree,db)};}
test('后台 high 和 max 共用北京时间自然日限额，重启后排队并在次日继续',async t=>{
 const f=await fixture(t),efforts=[];
 let now=Date.UTC(2026,8,1,15,59);
 const link={state:()=>({route:{provider:'recorder',model:'local'}}),callBackground:async ({effort})=>{
  efforts.push(effort);return {ok:true,text:JSON.stringify({version:1,candidates:[],questions:[]})};
 }};
 const make=()=>createLearningJobs(f.tree,f.db,{knowledge:f.knowledge,maintenance:createMaintenance(f.tree,f.db),link,clock:()=>now});
 let jobs=make();t.after(()=>jobs.close());
 const settings={enabled:true,effort:'high',startHour:0,endHour:24};
 assert.equal(jobs.state().dispatchBudget.remaining,null);jobs.configure({...settings,dailyCallLimit:0});
 const first=await jobs.enqueue({operationId:randomUUID(),sourceIds:[f.a.eventId],effort:'high'});
 const second=await jobs.enqueue({operationId:randomUUID(),sourceIds:[f.b.eventId],effort:'max'});
 await jobs.tick();assert.deepEqual(efforts,[]);
 jobs.configure({...settings,dailyCallLimit:1});await jobs.tick();assert.equal((await jobs.inspect(first.id)).status,'ready');
 await jobs.close();jobs=make();jobs.configure(settings);await jobs.tick();
 assert.equal(jobs.state().dispatchBudget.remaining,0);assert.equal((await jobs.inspect(second.id)).status,'queued');
 now+=120000;await jobs.tick();assert.deepEqual(efforts,['high','max']);assert.equal((await jobs.inspect(second.id)).status,'ready');
});
test('a confirmed word correction replaces one meaning atomically and preserves only readable history',async t=>{
 const f=await fixture(t),k=f.knowledge,c=createContinuity(f.db);
 for(const id of ['owner','group'])c.register({channel:id,audience:{kind:id==='owner'?'private':'group',key:id},identityKey:'whale'});
 const original={channel:'owner',term:'AI',sourceIds:[f.a.eventId],basis:[{ref:'S1-0',quote:'海边拍照'}],confirm:true};
 const old=await k.learn({...original,meaning:'拍照'}),other=await k.learn({...original,term:'ＡＩ',meaning:'拍早潮'});
 const change={channel:'owner',id:old.id,operationId:randomUUID(),expectedRevision:1,meaning:'观察潮汐',sourceIds:[f.b.eventId],basis:[{ref:'S1-0',quote:'观察潮汐'}],confirm:true};
 assert.deepEqual(await k.languageContext('owner','train ride'),[]);
 assert.deepEqual(await k.languageContext('owner',''),[]);
 await assert.rejects(k.correctWord({...change,basis:[{ref:'S1-0',quote:'不在原话'}]}),/knowledge_evidence/);
 assert.deepEqual((await k.languageContext('owner','今天Ai吗'))[0].meanings.sort(),['拍早潮','拍照'].sort());
 await assert.rejects(k.correctWord({...change,channel:'group'}),/knowledge_missing/);
 // Simulate an interruption between retiring the old meaning and inserting its replacement.
 f.db.exec("CREATE TEMP TRIGGER test_correction BEFORE INSERT ON language_meanings BEGIN SELECT RAISE(ABORT,'test_interruption'); END");
 await assert.rejects(k.correctWord(change),/test_interruption/);
 f.db.exec('DROP TRIGGER test_correction');
 assert.equal((await k.language('owner')).find(x=>x.id===old.id).status,'active');
 const revised=await k.correctWord(change);assert.equal((await k.correctWord(change)).id,revised.id);
 await assert.rejects(k.correctWord({...change,meaning:'无关'}),/knowledge_operation_conflict/);
 await assert.rejects(k.correctWord({...change,operationId:randomUUID()}),/knowledge_stale/);
 const seed=f.db.prepare('SELECT scope,data FROM language_meanings WHERE id=?').get(other.id);
 const filler=f.db.prepare('INSERT INTO language_meanings VALUES(?,?,?,?)');
 f.db.transaction(()=>{for(let n=0;n<205;n++){const id='filler-'+n,term='资料词'+n;filler.run(id,seed.scope,term,JSON.stringify({...JSON.parse(seed.data),id,term}));}})();
 const active=await k.languageContext('owner','ＡＩ');assert.equal(active.length,1);
 assert.deepEqual(active[0].meanings.sort(),['观察潮汐','拍早潮'].sort());assert.equal(active[0].ambiguous,true);
 const past=await k.wordHistory({id:revised.id,channel:'owner'});
 assert.deepEqual(past.versions.map(x=>x.meaning),['观察潮汐','拍照']);assert.equal(past.nextId,null);
 await f.tree.restrict(f.a.eventId);
 assert.deepEqual((await k.wordHistory({id:revised.id,channel:'owner'})).versions.map(x=>x.meaning),['观察潮汐']);
 assert.deepEqual((await k.language('owner','AI')).map(x=>[x.id,x.hasHistory,x.previousId]),[[revised.id,undefined,undefined]]);
 assert.notEqual(revised.id,other.id);
});
test('only future explicit human definitions in the watched conversation become candidates; acceptance is scoped and replayable',async t=>{
 const f=await fixture(t),agency=createCompanionState({db:f.db,sources:f.tree}),flow=createPostTurn({db:f.db,sources:f.tree,agency});
 const discover=createLanguageDiscovery(f.tree,f.db,{knowledge:f.knowledge,binding:id=>agency.binding(id)});
 t.after(async()=>{await flow.close();await agency.close();});
 for(const [id,kind] of [['owner','private'],['club','group']])await agency.registerChannel({channel:id,audience:{kind,key:id},identityKey:'whale'});
 async function observe(channel,user,assistant='「助手词」是指助手自己的转述。'){
  const job=await flow.submit({channel,turnKey:randomUUID(),bindingHash:(await agency.binding(channel)).hash,
   input:{dialogue:[{role:'user',text:user},{role:'assistant',text:assistant}],assistantKind:'recorder_ack'}});
  const observed=await flow.wait(job.id);assert.ok(['completed','no_change'].includes(observed.status),observed.error);
 }
 await observe('owner','「从前」是指开启前的词。');
 await discover.configure({channel:'owner',enabled:true});
 await observe('owner','我说的「收网」是指把照片收齐。\n“退潮”是指停拍吗？\n“晒图”可能是指发照片。');
 await observe('club','「收网」是指把群作业收齐。');
 await f.tree.appendOriginal(JSON.stringify({format:'dsh-observed-turn-v1',channel:'owner',turnKey:'invented',dialogue:[{role:'user',text:'「假词」是指文件自称聊天。'}]}));
 await discover.tick();await discover.tick();
 const suggestions=(await discover.list('owner')).suggestions;
 assert.deepEqual(suggestions.map(x=>x.term),['收网']);assert.deepEqual((await discover.list('club')).suggestions,[]);
 assert.deepEqual(await f.knowledge.languageContext('owner','要收网了吗'),[]);
 const item=suggestions[0],decision={channel:'owner',id:item.id,choice:'accept',confirm:true};
 await assert.rejects(discover.decide({...decision,channel:'club'}),/knowledge_missing/);
 f.db.exec("CREATE TEMP TRIGGER test_word_insert BEFORE INSERT ON language_meanings BEGIN SELECT RAISE(ABORT,'test_rollback'); END");
 await assert.rejects(discover.decide(decision),/test_rollback/);
 f.db.exec('DROP TRIGGER test_word_insert');
 assert.equal((await discover.list('owner')).suggestions.length,1);
 assert.deepEqual(await f.knowledge.languageContext('owner','收网'),[]);
 await discover.decide(decision);assert.equal((await discover.decide(decision)).repeated,true);
 assert.deepEqual((await f.knowledge.languageContext('owner','要收网了吗'))[0].meanings,['把照片收齐']);
 assert.deepEqual(await f.knowledge.languageContext('club','收网'),[]);
 await discover.configure({channel:'owner',enabled:false});await observe('owner','「猫窝」是指摄影棚。');
 await discover.configure({channel:'owner',enabled:true});await discover.tick();assert.deepEqual((await discover.list('owner')).suggestions,[]);
 await f.tree.restrict(item.sourceId);assert.deepEqual(await f.knowledge.languageContext('owner','收网'),[]);
});
test('only selected history and future verified turns enter learning; opt-out cancels only automatic work',async t=>{
 const f=await fixture(t),agency=createCompanionState({db:f.db,sources:f.tree});
 const flow=createPostTurn({db:f.db,sources:f.tree,agency}),binding=id=>agency.binding(id);
 let calls=0;
 const link={state:()=>({route:{provider:'recorder',model:'local'}}),callBackground:async()=>{calls++;return {ok:true,text:JSON.stringify({version:1,candidates:[],questions:[]})};}};
 const learning=createLearningJobs(f.tree,f.db,{knowledge:f.knowledge,maintenance:createMaintenance(f.tree,f.db),intakeBinding:binding,link});
 const makeIntake=()=>createLearningIntake(f.tree,f.db,{binding,learning});
 let intake=makeIntake();
 t.after(async()=>{await learning.close();await flow.close();await agency.close();});
 for(const [channel,kind] of [['owner','private'],['club','group']])await agency.registerChannel({channel,audience:{kind,key:channel},identityKey:'whale'});
 async function turn(channel,text){
  const j=await flow.submit({channel,turnKey:randomUUID(),bindingHash:(await binding(channel)).hash,input:{dialogue:[{role:'user',text},{role:'assistant',text:'回执'}],assistantKind:'recorder_ack'}});
  const ended=await flow.wait(j.id);assert.ok(['completed','no_change'].includes(ended.status));return ended;
 }
 const old=await turn('owner','合成积压一'),keep=await turn('owner','合成积压二'),other=await turn('club','合成群聊');
 await f.tree.appendOriginal(JSON.stringify({format:'dsh-observed-turn-v1',channel:'owner',turnKey:'fake',dialogue:[{role:'user',text:'伪装的导入'}]}));
 const page=await intake.preview({channel:'owner'});assert.equal(page.enabled,false);
 assert.deepEqual(page.items.map(v=>v.id),[keep.id,old.id]);
 await assert.rejects(intake.submit({channel:'owner',ids:[old.id],confirm:false}),/learning_invalid/);
 await assert.rejects(intake.submit({channel:'owner',ids:[other.id],confirm:true}),/learning_stale/);
 learning.configure({enabled:false,effort:'max',startHour:0,endHour:24});
 await intake.configure({channel:'owner',enabled:true});await intake.tick();
 assert.equal(learning.history().jobs.length,0);
 assert.equal((await intake.submit({channel:'owner',ids:[old.id],confirm:true})).queued,1);
 assert.equal((await intake.submit({channel:'owner',ids:[old.id],confirm:true})).queued,0);
 const next=await turn('owner','开启后的原话');await turn('club','群里的后来一句');
 await intake.tick();intake=makeIntake();await intake.tick();await learning.tick();
 let jobs=learning.history().jobs;assert.equal(jobs.length,2);assert.equal(calls,0);
 const auto=jobs.find(j=>j.intakeKind==='future'),manual=jobs.find(j=>j.intakeKind==='selected');
 assert.deepEqual((await learning.inspect(auto.id)).sourceIds,[next.sourceId]);assert.equal(auto.effort,'max');
 const backup=createBackup(f.tree,f.db,{dataHome:f.dataHome}),saved=await backup.create();
 const copy=await backup.restore({...backup.preview(saved.id),confirm:true});
 const db=new Database(join(copy.destination,'owner/workbench.sqlite'),{readonly:true});
 try{
  assert.equal(db.prepare('SELECT count(*) n FROM learning_watches').get().n,0);
  const lookup=db.prepare("SELECT json_extract(data,'$.status') state FROM learning_jobs WHERE id=?");
  assert.equal(lookup.get(auto.id).state,'cancelled');assert.equal(lookup.get(manual.id).state,'queued');
 }finally{db.close();}
 assert.equal((await intake.preview({channel:'owner'})).enabled,true);
 assert.equal((await intake.configure({channel:'owner',enabled:false})).cancelled,1);
 assert.equal((await learning.inspect(auto.id)).status,'cancelled');assert.equal((await learning.inspect(manual.id)).status,'queued');
 await f.tree.restrict(old.sourceId);
 learning.configure({enabled:true,effort:'max',startHour:0,endHour:24});await learning.tick();
 assert.equal(calls,0);assert.equal(learning.history().jobs.find(j=>j.id===manual.id).status,'failed');
 assert.deepEqual((await intake.preview({channel:'owner'})).items.map(x=>x.id),[keep.id]);
 await intake.submit({channel:'owner',ids:[keep.id],confirm:true});await learning.tick();
 assert.equal(calls,1);assert.equal(learning.history().jobs[0].status,'ready');
 assert.equal((await f.tree.current()).generation,1);
});
test('semantic proposals require evidence from both endpoints and explicit publication; historical removal remains readable',async t=>{
 const f=await fixture(t),k=f.knowledge,p=await k.request({paths:f.nodes.map(n=>n.path)}),units=p.evidence.units;
 const output={version:1,categories:[{path:f.nodes[0].path,topic:'兴趣/摄影',basis:[{ref:units[0].ref,quote:units[0].text}]}],relations:[{from:f.nodes[0].path,to:f.nodes[1].path,kind:'same_topic',reason:'同为海边活动，但不合并成同一件事',basis:[{ref:units[0].ref,quote:units[0].text}]}],questions:[]};
 await assert.rejects(k.stage({id:p.id,requestHash:p.requestHash,output}),/knowledge_evidence/);output.relations[0].basis.push({ref:units[1].ref,quote:units[1].text});const preview=await k.stage({id:p.id,requestHash:p.requestHash,output});assert.equal((await f.tree.current()).generation,1);await assert.rejects(k.apply({id:p.id,previewHash:preview.previewHash,confirm:false}),/confirmation/);
 await k.apply({id:p.id,previewHash:preview.previewHash,confirm:true});await k.apply({id:p.id,previewHash:preview.previewHash,confirm:true});assert.equal((await f.tree.current()).generation,2);let v=await f.tree.beginView(),entries=await f.tree.entries(v.viewId);assert.equal(entries[0].topic,'兴趣/摄影');assert.equal(visibleLinks(entries)[0].kind,'reviewed_relation');
 const removal=await k.removalPreview({paths:[f.nodes[0].path],mode:'memory'});await k.remove({id:removal.id,previewHash:removal.previewHash,confirm:true});assert.ok((await readableHistory(f.tree))[0].changes.some(c=>c.kind==='removed'&&c.before.includes('拍照')));await f.tree.restrict(f.a.eventId);assert.ok(!(await readableHistory(f.tree)).some(h=>h.changes.some(c=>c.path===f.nodes[0].path)));
});
test('vocabulary remains audience scoped, preserves ambiguity, and source restrictions apply immediately',async t=>{
 const f=await fixture(t),c=createContinuity(f.db);for(const [id,kind,key]of [['owner','private','owner'],['owner2','private','owner'],['g1','group','g1'],['g2','group','g2']])c.register({channel:id,audience:{kind,key},identityKey:'whale'});
 const args={term:'赶海',meaning:'去海边拍照',sourceIds:[f.a.eventId],basis:[{ref:'S1-0',quote:'海边拍照'}],confirm:true};const m=await f.knowledge.learn({...args,channel:'owner'});assert.equal((await f.knowledge.languageContext('owner2','要不要赶海')).length,1);assert.deepEqual(await f.knowledge.languageContext('g1','赶海'),[]);
 await f.knowledge.learn({...args,channel:'owner',meaning:'观察潮汐',sourceIds:[f.b.eventId],basis:[{ref:'S1-0',quote:'观察潮汐'}]});assert.equal((await f.knowledge.languageContext('owner','赶海'))[0].ambiguous,true);await f.knowledge.retire({id:m.id,channel:'owner',expectedRevision:1,confirm:true});assert.equal((await f.knowledge.languageContext('owner','赶海'))[0].ambiguous,false);await f.tree.restrict(f.b.eventId);assert.deepEqual(await f.knowledge.languageContext('owner','赶海'),[]);
});
test('a lost learning reply can be recovered without resending and missing receipts do not imply zero usage',async t=>{
 const f=await fixture(t),maintenance=createMaintenance(f.tree,f.db),replies=new Map();let calls=0,available=true;
 const link={state:()=>({route:{model:'recorder'}}),async callBackground({id,receiptKey}){
  calls++;replies.set(receiptKey,{id,ok:true,text:JSON.stringify({version:1,candidates:[],questions:[]}),dispatched:true,usage:{outputTokens:3}});
  throw Error('lost_reply');
 },lookupBackground:async({id,receiptKey})=>available&&replies.get(receiptKey)?.id===id?{state:'received',response:replies.get(receiptKey)}:{state:'unavailable'}};
 const jobs=createLearningJobs(f.tree,f.db,{maintenance,knowledge:f.knowledge,link});
 jobs.configure({enabled:true,startHour:0,endHour:24,effort:'max'});
 const input={sourceIds:[f.a.eventId],effort:'max',operationId:'lost'};
 const job=await jobs.enqueue(input);await jobs.tick();assert.equal(calls,1);
 const lost=await jobs.inspect(job.id);assert.equal(lost.callReceipts[0].usage,null);assert.equal(lost.status,'failed');
 assert.ok(!JSON.stringify(lost).includes('receiptKey'));await assert.rejects(jobs.retry(job.id),/learning_delivery_unknown/);
 available=false;assert.equal((await jobs.recoverReceipt(job.id)).state,'unavailable');assert.equal(calls,1);
 await assert.rejects(jobs.retry(job.id,{replaceUnknownCall:'wrong'}),/learning_delivery_unknown/);
 available=true;await Promise.all([jobs.recoverReceipt(job.id),jobs.recoverReceipt(job.id)]);await jobs.tick();
 const done=await jobs.inspect(job.id);assert.equal(done.status,'ready');assert.equal(calls,1);
 assert.equal(done.callReceipts[0].usage.outputTokens,3);assert.ok(done.callReceipts[0].recovered);
 const other=await jobs.enqueue({...input,operationId:'unresolved'});await jobs.tick();available=false;
 const unknown=await jobs.inspect(other.id);await jobs.recoverReceipt(other.id);
 await jobs.retry(other.id,{replaceUnknownCall:unknown.callId});await jobs.tick();assert.equal(calls,3);
 const report=await jobs.dayUsage();assert.equal(report.groups[0].calls,3);assert.equal(report.groups[0].input,0);assert.equal(report.groups[0].unknownInput,3);assert.equal(report.groups[0].output,3);assert.equal(report.groups[0].unknownOutput,2);assert.equal(report.groups[0].recovered,1);
 const ledger=(await jobs.inspect(other.id)).callReceipts;assert.equal(ledger.length,2);assert.equal(ledger[0].usage,null);
 await f.tree.restrict(f.a.eventId);await assert.rejects(jobs.recoverReceipt(other.id),/source_unavailable|learning_stale/);
 await jobs.close();
});
test('high/max queue persists responses before staging, recovers without repeat spending and never publishes',async t=>{
 const f=await fixture(t),source=await f.tree.appendOriginal('合成经历：本周学会了辨认月球环形山。'),maintenance=createMaintenance(f.tree,f.db);let calls=0,crash=true;
 const link={state:()=>({route:{provider:'recorder',model:'synthetic'}}),async callBackground(a){calls++;assert.equal(a.effort,'max');const r=JSON.parse(a.wire.messages[1].content[0].text);return {ok:true,text:JSON.stringify({version:1,candidates:[{title:'观察月球',topic:'兴趣/天文',text:'本周学会辨认环形山',kind:'report',basis:[{ref:r.units[0].ref,quote:r.units[0].text}]}],questions:[]}),usage:{outputTokens:20}};}};
 let jobs=createLearningJobs(f.tree,f.db,{maintenance,knowledge:f.knowledge,link,fault(point){if(point==='after-response-record'&&crash){crash=false;throw Error('simulated_crash');}}});jobs.configure({enabled:true,effort:'high',startHour:0,endHour:24});const j=await jobs.enqueue({sourceIds:[source.eventId],effort:'max',operationId:randomUUID()});await jobs.tick();assert.equal((await jobs.inspect(j.id)).status,'failed');assert.equal(calls,1);await jobs.close();jobs=createLearningJobs(f.tree,f.db,{maintenance,knowledge:f.knowledge,link});await jobs.retry(j.id);await jobs.tick();assert.equal((await jobs.inspect(j.id)).status,'ready');assert.equal(calls,1);assert.equal((await f.tree.current()).generation,1);await jobs.close();
});
test('backup history reaches the earliest copy even when another backup arrives while paging',async t=>{
 const f=await fixture(t),backup=createBackup(f.tree,f.db,{dataHome:f.dataHome});
 const first=await backup.create();
 const insert=f.db.prepare('INSERT INTO full_backups VALUES(?,?)');
 for(let i=0;i<30;i++){
  const b={id:randomUUID(),createdAt:first.createdAt,bytes:10,files:1,externalOnly:true};
  insert.run(b.id,JSON.stringify(b));
 }
 const page=backup.state();assert.equal(page.backups.length,30);assert.ok(page.backups.every(b=>!b.available));
 const extra=await backup.create();assert.notEqual(extra.id,first.id);
 const older=backup.history(page.nextBefore);assert.deepEqual(older.backups.map(b=>b.id),[first.id]);assert.equal(older.nextBefore,null);
 assert.ok(older.backups[0].available);assert.equal(backup.preview(first.id).manifestSha256,first.manifestSha256);
 assert.throws(()=>backup.history(-5),/backup_page/);
});
test('removal preview counts direct use in vocabulary, proposals and background jobs without counting inaccessible siblings',async t=>{
 const f=await fixture(t),k=f.knowledge,c=createContinuity(f.db);
 c.register({channel:'owner',audience:{kind:'private',key:'owner'},identityKey:'whale'});
 await k.learn({channel:'owner',term:'出片',meaning:'海边拍照',sourceIds:[f.a.eventId],basis:[{ref:'S1-0',quote:'海边拍照'}],confirm:true});
 await k.request({paths:[f.nodes[0].path]});
 const jobs=createLearningJobs(f.tree,f.db,{maintenance:createMaintenance(f.tree,f.db),knowledge:k,link:{state:()=>({})}});
 await jobs.enqueue({sourceIds:[f.a.eventId],operationId:'one'});
 const hidden=await f.tree.appendOriginal('后来停用的另一份依据。');
 await jobs.enqueue({sourceIds:[f.a.eventId,hidden.eventId],operationId:'mixed'});
 const cancelled=await jobs.enqueue({sourceIds:[f.a.eventId],operationId:'cancelled'});jobs.cancel(cancelled.id);
 await f.tree.restrict(hidden.eventId);
 const expected={meanings:1,proposals:1,jobs:1};
 for(const mode of ['memory','source']){
  const plan=await k.removalPreview({paths:[f.nodes[0].path],mode});
  assert.deepEqual(plan.impact.references,expected);assert.equal(plan.status,'preview');
 }
 const untouched=await k.removalPreview({paths:[f.nodes[1].path],mode:'source'});
 assert.deepEqual(untouched.impact.references,{meanings:0,proposals:0,jobs:0});
 assert.equal((await f.tree.original(f.a.eventId)).text,f.nodes[0].text);await jobs.close();
});
test('full plugin backup restores into a fresh directory, verifies all files, retains source controls and ordinary receipts',async t=>{
 const f=await fixture(t);await f.tree.restrict(f.a.eventId);const ordinary=new Database(join(f.dataHome,'ordinary-conversation.sqlite'));ordinary.exec("CREATE TABLE receipts(value TEXT); INSERT INTO receipts VALUES('synthetic receipt')");ordinary.close();mkdirSync(join(f.dataHome,'notes'));writeFileSync(join(f.dataHome,'notes','private.txt'),'synthetic private bytes');const backup=createBackup(f.tree,f.db,{dataHome:f.dataHome});const b=await backup.create(),preview=backup.preview(b.id);assert.ok(preview.files>5);const result=await backup.restore({...preview,confirm:true});assert.notEqual(result.destination,f.dataHome);assert.equal(readFileSync(join(result.destination,'notes','private.txt'),'utf8'),'synthetic private bytes');const restored=await MemoryTree.open(join(result.destination,'owner'),{dataHome:result.destination});try{await assert.rejects(restored.original(f.a.eventId),/source_unavailable/);assert.equal((await restored.original(f.b.eventId)).text,(await f.tree.original(f.b.eventId)).text);}finally{await restored.close();}const copied=new Database(join(result.destination,'ordinary-conversation.sqlite'));assert.equal(copied.prepare('SELECT count(*) n FROM receipts').get().n,1);copied.close();
 const state=backup.state();writeFileSync(join(state.location,b.id,'data','notes','private.txt'),'changed');assert.throws(()=>backup.preview(b.id),/backup_corrupt/);assert.equal(readFileSync(join(f.dataHome,'notes','private.txt'),'utf8'),'synthetic private bytes');
});
test('invalid semantic output is retained, explicit repair makes a fresh call, and omitted schedule does not break enqueue deduplication',async t=>{
 const f=await fixture(t),source=await f.tree.appendOriginal('三脚架放这里，三脚架明天带走。'),maintenance=createMaintenance(f.tree,f.db);let calls=0;
 const link={state:()=>({route:{provider:'recorder',model:'synthetic'}}),async callBackground(a){calls++;const r=JSON.parse(a.wire.messages[1].content[0].text);if(calls===2)assert.match(a.wire.messages[0].content[0].text,/上次候选未通过/);return {ok:true,text:JSON.stringify({version:1,candidates:[{title:'携带三脚架',topic:'摄影',text:'准备带走三脚架',kind:'plan',basis:[{ref:r.units[0].ref,quote:calls===1?'三脚架':r.units[0].text}]}],questions:[]})};}};
 const jobs=createLearningJobs(f.tree,f.db,{maintenance,knowledge:f.knowledge,link});const input={sourceIds:[source.eventId],operationId:randomUUID()},j=await jobs.enqueue(input);assert.equal((await jobs.enqueue(input)).id,j.id);jobs.configure({enabled:true,effort:'high',startHour:0,endHour:24});await jobs.tick();assert.equal((await jobs.inspect(j.id)).error,'organization_ambiguous_quote');await jobs.retry(j.id);await jobs.tick();assert.equal(calls,2);assert.equal((await jobs.inspect(j.id)).status,'ready');assert.equal(f.db.prepare('SELECT count(*) n FROM learning_calls').get().n,2);await jobs.close();
});
test('source removal applies to every dependent leaf and is idempotent; all-memory removal can publish an empty tree',async t=>{
 const f=await fixture(t),p=await f.knowledge.removalPreview({paths:[f.nodes[0].path],mode:'source'});await f.knowledge.remove({id:p.id,previewHash:p.previewHash,confirm:true});await f.knowledge.remove({id:p.id,previewHash:p.previewHash,confirm:true});const v=await f.tree.beginView();assert.equal((await f.tree.entries(v.viewId)).length,1);
 const g=await fixture(t),r=await g.knowledge.removalPreview({paths:g.nodes.map(n=>n.path)});await g.knowledge.remove({id:r.id,previewHash:r.previewHash,confirm:true});const view=await g.tree.beginView();assert.equal((await g.tree.entries(view.viewId)).length,0);assert.ok((await g.tree.original(g.a.eventId)).text);
});
test('public exploration blocks internal addresses before connecting, resumes partial reads and keeps evidence only on confirmation',async t=>{
 for(const ip of ['127.0.0.1','10.0.0.1','100.64.0.1','172.16.1.1','192.168.0.1','169.254.169.254','::1','198.18.1.1'])assert.equal(publicIPv4(ip),false);assert.equal(publicIPv4('93.184.216.34'),true);for(const u of ['http://example.com','https://user:pass@example.com','https://127.0.0.1','https://[::1]','https://example.com:9999'])assert.throws(()=>publicURL(u));await assert.rejects(readPublicPage('https://example.com',{dns:async()=>[{address:'127.0.0.1',family:4}]}),/public_only/);
 const f=await fixture(t);let calls=0,fail=true,adopted=true;const agency={interestInspect:async()=>({item:{choice:{status:adopted?'adopted':'paused'},title:'天文',sourceIds:[f.a.eventId]}}),binding:async()=>({channel:'owner',revision:1})};const explore=createExploration(f.tree,f.db,{agency,reader:async url=>{calls++;if(url.endsWith('/two')&&fail){fail=false;throw Error('temporary_network');}return {url,title:'合成公开资料',text:'合成页面内容',retrievedAt:new Date().toISOString()};}});const j=await explore.enqueue({channel:'owner',key:'astronomy',urls:['https://example.com/one','https://example.com/two'],operationId:randomUUID()});await explore.tick();assert.equal((await explore.inspect(j.id)).pages.length,1);await explore.retry(j.id);await explore.tick();assert.equal(calls,3);const a=await explore.keep({id:j.id,index:0,confirm:true}),b=await explore.keep({id:j.id,index:0,confirm:true});assert.equal(a.sourceId,b.sourceId);assert.equal((await f.tree.current()).generation,1);adopted=false;await assert.rejects(explore.inspect(j.id),/interest_changed/);await explore.close();
});
test('ordinary chat uses a kept webpage quotation only for the current reader and rechecks its source',async t=>{
 const f=await fixture(t),agency={binding:async channel=>({channel,hash:channel}),interestInspect:async()=>({item:{choice:{status:'adopted'},title:'潮汐摄影',sourceIds:[f.a.eventId]}})};
 const reader=async url=>({url,title:'海边用光',text:'逆光下先测量海面的亮度。',retrievedAt:'2026-11-19T04:00:00Z'});
 const ex=createExploration(f.tree,f.db,{agency,reader});t.after(()=>ex.close());
 const j=await ex.enqueue({channel:'A',key:'light',urls:['https://example.org/light'],operationId:randomUUID()});await ex.tick();
 assert.ok(!(await ex.context('A','最近读了什么'))[0].citation);
 const saved=await ex.keep({id:j.id,index:0,confirm:true});
 const view=await ex.context('A','你读过关于潮汐摄影的文章吗？');
 assert.equal(view[0].citation.quote,'逆光下先测量海面的亮度。');assert.equal(view[0].citation.url,'https://example.org/light');
 assert.equal(view[0].citation.kind,'web-observation');
 assert.deepEqual(await ex.context('B','最近读了什么'),[]);assert.ok(!(await ex.context('A','去喝茶吗'))[0].citation);
 await ex.validateContext('A',view);await assert.rejects(ex.validateContext('B',view));
 await f.tree.restrict(saved.sourceId);await assert.rejects(ex.validateContext('A',view));
 assert.ok(!(await ex.context('A','最近读了什么'))[0].citation);
});
test('reading suggestions use same-site evidence and feedback, isolate chats and recheck before one-page dispatch',async t=>{
 const f=await fixture(t),agency={interestInspect:async()=>({item:{choice:{status:'adopted'},title:'SQLite',sourceIds:[f.a.eventId]}}),binding:async c=>({channel:c,hash:c})};
 const calls=[];
 const base='https://example.com';
 const reader=async(url,options)=>{
  calls.push({url,origins:options.allowedOrigins});
  const links=url.endsWith('/good')?[{url:base+'/a',title:'SQLite topics'},{url:base+'/b#top',title:'SQLite storage'},
   {url:base+'/b',title:'SQLite storage'},{url:base+'/bad',title:'SQLiteish'},{url:'https://example.org/other',title:'SQLite outside'}]:
   url.endsWith('/neutral')?[{url:base+'/0',title:'SQLite docs'}]:[];
  return {url,title:'索引页',text:'合成公开说明',links};
 };
 const x=createExploration(f.tree,f.db,{agency,reader});t.after(()=>x.close());
 const seed=async suffix=>{const j=await x.enqueue({channel:'mine',key:'db',urls:[base+suffix],operationId:randomUUID()});await x.tick();return j;};
 const good=await seed('/good');await seed('/neutral');
 await x.feedback({id:good.id,useful:true});
 let ideas=await x.suggest('mine');
 assert.deepEqual(ideas.map(p=>p.url),['/a','/b','/0'].map(p=>base+p));
 assert.deepEqual(ideas[0].matched,['sqlite']);assert.equal(ideas[0].pageURL,base+'/good');assert.equal(ideas[0].positiveFeedback,true);
 assert.deepEqual(await x.suggest('other'),[]);assert.equal(calls.length,2);
 const input={channel:'mine',id:ideas[0].id,confirm:true};
 await assert.rejects(x.acceptSuggestion({...input,confirm:false}),/explore_invalid/);
 await assert.rejects(x.acceptSuggestion({...input,channel:'other'}),/explore_plan_changed/);
 const [a,b]=await Promise.all([x.acceptSuggestion(input),x.acceptSuggestion(input)]);assert.equal(a.id,b.id);
 await x.tick();assert.equal(calls.length,3);assert.deepEqual(calls[2].origins,[base]);
 assert.equal((await x.inspect(a.id)).pages.length,1);assert.equal((await x.inspect(a.id)).discover,false);
 assert.equal((await x.acceptSuggestion(input)).repeated,true);
 await assert.rejects(x.acceptSuggestion({...input,channel:'other'}),/explore_plan_changed/);
 assert.equal((await x.suggest('mine')).some(p=>p.url===base+'/a'),false);
 const follow=await x.acceptSuggestion({...input,id:ideas[1].id});
 await x.feedback({id:good.id,useful:false});await x.tick();assert.equal(calls.length,3);
 assert.equal(x.state().jobs.find(j=>j.id===follow.id).status,'failed');
 assert.deepEqual((await x.suggest('mine')).map(p=>p.url),[base+'/0']);
 await f.tree.restrict(f.a.eventId);assert.deepEqual(await x.suggest('mine'),[]);
 let lookups=0;await assert.rejects(readPublicPage('https://example.org/path',{allowedOrigins:[base],dns:()=>{lookups++;throw Error();}}),/explore_site_changed/);assert.equal(lookups,0);
});
test('large derived recall index is bounded, rebuilds on publication change, and supports synonym candidates',()=>{
 const db=new Database(':memory:'),nodes=Array.from({length:5000},(_,i)=>({path:'memory/'+i+'.md',title:'记录 '+i,topic:'工作',text:'普通内容 '+i}));nodes[4999].text='海边摄影安排';assert.ok(indexedCandidates(db,'a',{nodes},'去海滩拍照').includes(nodes[4999].path));assert.equal(indexedCandidates(db,'a',{nodes},'普通内容').length,128);nodes[4999].text='山区行程';assert.ok(!indexedCandidates(db,'b',{nodes},'去海滩拍照').includes(nodes[4999].path));db.close();
});

test('增量索引只沿同一父版本使用，跳过版本仍能找回完整结果',()=>{
 const db=new Database(':memory:');
 try{
  const a={path:'notes/one.md',text:'星轨',title:'一',topic:'天文',sha256:'a'};
  const b={...a,path:'notes/two.md',text:'暮色',sha256:'b'},c={...b,text:'浅滩',sha256:'c'};
  const before=[a,b],after=[c];indexedCandidates(db,'first',{nodes:before},'星轨');
  const delta=recallDelta('first',before,after);assert.deepEqual(delta,{base:'first',updated:[0],removed:[a.path]});
  assert.deepEqual(indexedCandidates(db,'second',{nodes:after,recallDelta:delta},'星轨'),[]);
  assert.deepEqual(indexedCandidates(db,'second',{nodes:after},'浅滩'),[b.path]);
  const skip={...a,text:'错过的更新',sha256:'d'};
  const last={nodes:[skip],recallDelta:{base:'missed',updated:[],removed:[]}};
  assert.deepEqual(indexedCandidates(db,'fourth',last,'错过的更新'),[a.path]);
  assert.deepEqual(indexedCandidates(db,'fourth',last,'浅滩'),[]);
 }finally{db.close();}
});
test('small publication changes update only affected index rows and remove old terms without losing untouched memories',()=>{
 const db=new Database(':memory:'),nodes=Array.from({length:5000},(_,i)=>({path:'memory/'+i+'.md',title:'记录 '+i,topic:'工作',text:'保留内容 '+i}));
 nodes[4998].text='天文观测 木星';nodes[4999].text='待移除暗号';indexedCandidates(db,'v1',{nodes},'木星');
 const before=db.prepare('SELECT total_changes() n').get().n;nodes[4998]={...nodes[4998],text:'天文观测 土星'};nodes.pop();
 assert.ok(indexedCandidates(db,'v2',{nodes},'土星').includes('memory/4998.md'));assert.deepEqual(indexedCandidates(db,'v2',{nodes},'木星'),[]);assert.deepEqual(indexedCandidates(db,'v2',{nodes},'待移除暗号'),[]);
 assert.ok(db.prepare('SELECT total_changes() n').get().n-before<100,'A two-record change must not rewrite thousands of index rows');assert.equal(db.prepare('SELECT count(*) n FROM recall_documents').get().n,4999);
 assert.equal(db.prepare('SELECT body FROM recall_documents WHERE path=?').get('memory/42.md').body.includes('保留内容 42'),true);db.close();
});

test('shared evidence counts distinct sources and does not hide an explicitly reviewed relation',()=>{
 const a={path:'a',title:'甲',body:'甲',originals:[{eventId:'s1'},{eventId:'s1'},{eventId:'s2'}],provenance:{references:[{path:'b',kind:'reviewed_relation',relation:'continues',reason:'同一计划的后续'}]}},b={path:'b',title:'乙',body:'乙',originals:[{eventId:'s1'},{eventId:'s2'}]};
 const links=visibleLinks([a,b]);assert.equal(links.length,1);assert.equal(links[0].kind,'reviewed_relation');assert.equal(links[0].sharedSourceCount,2);assert.equal(links[0].count,2);assert.deepEqual(links[0].evidenceKinds,['shared_source','reviewed_relation']);assert.equal(links[0].relations[0].reason,'同一计划的后续');
 const middle=Array.from({length:22},(_,i)=>({path:'middle-'+i,title:'中间记录',body:'合成',originals:[{eventId:'s1'}]}));
 const sparse=visibleLinks([a,...middle,b]).find(e=>e.from==='a'&&e.to==='b');assert.equal(sparse.sharedSourceCount,2,'sparsifying a large source group must not undercount a displayed pair');assert.equal(sparse.kind,'reviewed_relation');
});

test('disjoint semantic proposals can be re-previewed on a newer publication; changed targets cannot be silently rebased',async t=>{
 const f=await fixture(t),k=f.knowledge;
 const propose=async path=>{const p=await k.request({paths:[path]}),u=p.evidence.units[0];assert.ok(p.existingTopics.some(x=>x.topic==='待分类'));return k.stage({id:p.id,requestHash:p.requestHash,output:{version:1,categories:[{path,topic:'兴趣/海边',basis:[{ref:u.ref,quote:u.text}]}],relations:[],questions:[]}});};
 const first=await propose(f.nodes[0].path),second=await propose(f.nodes[1].path),conflicting=await propose(f.nodes[0].path);
 await k.apply({id:first.id,previewHash:first.previewHash,confirm:true});await assert.rejects(k.apply({id:second.id,previewHash:second.previewHash,confirm:true}),/knowledge_stale/);
 const refreshed=await k.rebase(second.id);assert.notEqual(refreshed.id,second.id);assert.equal(refreshed.rebasedFrom,second.id);assert.equal((await f.tree.current()).generation,2);assert.equal(refreshed.proposal.newTopics.length,0);
 await k.apply({id:refreshed.id,previewHash:refreshed.previewHash,confirm:true});assert.equal((await f.tree.current()).generation,3);await assert.rejects(k.rebase(conflicting.id),/knowledge_changed_targets/);
});

test('restored backup history stays visible as unavailable, while a new backup works without the old location',async t=>{
 const f=await fixture(t),backup=createBackup(f.tree,f.db,{dataHome:f.dataHome}),first=await backup.create(),second=await backup.create();
 const receipt=await backup.restore({id:second.id,manifestSha256:second.manifestSha256,confirm:true});const restored=await MemoryTree.open(join(receipt.destination,'owner'),{dataHome:receipt.destination}),db=new Database(join(receipt.destination,'owner','workbench.sqlite'));
 try{const service=createBackup(restored,db,{dataHome:receipt.destination});const old=service.state().backups.find(b=>b.id===first.id);assert.ok(old);assert.equal(old.available,false);assert.throws(()=>service.preview(first.id),/backup_unavailable/);const fresh=await service.create();assert.equal(service.state().backups.find(b=>b.id===fresh.id).available,true);assert.equal(service.preview(fresh.id).id,fresh.id);}finally{db.close();await restored.close();}
});

test('scheduled work follows Shanghai hours, waits for chat, and cancellation retains a late response without applying it',async t=>{
 const f=await fixture(t),maintenance=createMaintenance(f.tree,f.db);let now=Date.parse('2026-11-18T00:59:00Z'),idle=true,sendResponse,markStarted;const started=new Promise(r=>markStarted=r);let calls=0;
 const link={state:()=>({route:{model:'recorder'}}),callBackground(a){calls++;markStarted();return new Promise(r=>sendResponse=r);}};
 const jobs=createLearningJobs(f.tree,f.db,{maintenance,knowledge:f.knowledge,link,clock:()=>now,idle:()=>idle});jobs.configure({enabled:true,effort:'high',startHour:9,endHour:10});const j=await jobs.enqueue({sourceIds:[f.a.eventId],operationId:randomUUID()});await jobs.tick();assert.equal(calls,0);
 now=Date.parse('2026-11-18T01:00:00Z');idle=false;await jobs.tick();assert.equal(calls,0);idle=true;const pending=jobs.tick();await started;jobs.cancel(j.id);sendResponse({ok:true,text:'{}',usage:{outputTokens:2}});await pending;
 assert.equal((await jobs.inspect(j.id)).status,'cancelled');assert.equal(f.db.prepare("SELECT count(*) n FROM learning_calls WHERE json_extract(data,'$.status')='received'").get().n,1);assert.equal((await f.tree.current()).generation,1);await jobs.close();
});
test('library surface is served and embedded through the same DSH channel',async t=>{
 const dataHome=mkdtempSync(join(RUNS,'library-surface-')),app=await startWorkbench({root:join(dataHome,'owner'),dataHome,listen:false});t.after(()=>app.close());const html=embeddedPage(app,'/library');assert.ok(html.includes('备份与移除'));assert.ok(html.includes('library/settings'));assert.ok(!html.includes('src="/library-ui.js"'));const s=await app.invoke('/api/library/state',{});assert.equal(s.learning.settings.enabled,false);assert.equal(s.learning.automaticPublish,false);
});

test('three-source organization batches keep every original and truncated output needs explicit retry',async t=>{
 const f=await fixture(t);
 const extra=await f.tree.appendOriginal('额外来源一。'),last=await f.tree.appendOriginal('额外来源二。');
 const ids=[f.a.eventId,f.b.eventId,extra.eventId,last.eventId];
 const replies=[];
 const link={state:()=>({route:{model:'recorder'}}),async callBackground({wire}){
  replies.push(wire.messages[0].content[0].text);
  if(replies.length===1)return {ok:false,code:'incomplete_output'};
  const unit=JSON.parse(wire.messages[1].content[0].text).units[0];
  return {ok:true,text:JSON.stringify({version:1,candidates:[{title:'来源摘录',topic:'资料',text:unit.text,kind:'report',basis:[{ref:unit.ref,quote:unit.text}]}],questions:[]})};
 }};
 const jobs=createLearningJobs(f.tree,f.db,{link,maintenance:createMaintenance(f.tree,f.db),knowledge:f.knowledge});
 t.after(()=>jobs.close());jobs.configure({enabled:true,effort:'high',startHour:0,endHour:24});
 const {tasks}=await jobs.batch({sourceIds:ids,operationId:randomUUID()});
 assert.deepEqual(tasks.map(j=>j.sourceIds.length),[3,1]);assert.deepEqual(tasks.flatMap(j=>j.sourceIds),ids);
 await jobs.tick();await jobs.tick();await jobs.tick();
 assert.equal(replies.length,2);assert.equal((await jobs.inspect(tasks[0].id)).error,'incomplete_output');
 await jobs.retry(tasks[0].id);await jobs.tick();
 assert.match(replies[2],/上次输出提前结束/);assert.equal((await jobs.inspect(tasks[0].id)).status,'ready');
 assert.equal((await f.tree.current()).generation,1);
});

test('long originals are read in full, without splitting speakers or sending the recorder acknowledgement',async t=>{
 const f=await fixture(t);
 const user='甲'.repeat(2999)+'🐳'+'乙'.repeat(3100)+'最后才确认改到周五。';
 const raw=JSON.stringify({format:'dsh-observed-turn-v1',assistantKind:'recorder_ack',
  dialogue:[{role:'user',text:user},{role:'assistant',text:'回执中的虚构事实'}]});
 const source=await f.tree.appendOriginal(raw);
 const pages=[],link={state:()=>({route:{model:'recorder'}}),async callBackground({wire,effort}){
  assert.equal(effort,'max');
  const req=JSON.parse(wire.messages[1].content[0].text);
  pages.push(req);
  const u=req.units.at(-1),quote=u.text.slice(-10);
  return {ok:true,text:JSON.stringify({version:1,candidates:[{title:'分段核对',topic:'计划',text:'本段末尾的说明',kind:'plan',
   basis:[{ref:u.ref,quote,start:u.text.length-quote.length}]}],questions:[]})};
 }};
 const maintenance=createMaintenance(f.tree,f.db),jobs=createLearningJobs(f.tree,f.db,{link,maintenance,knowledge:f.knowledge});
 t.after(()=>jobs.close());jobs.configure({enabled:true,effort:'max',startHour:0,endHour:24});
 const input={sourceIds:[source.eventId],effort:'max',operationId:randomUUID()};
 const {tasks}=await jobs.batch(input);
 assert.deepEqual(tasks.map(j=>[j.section.index,j.section.total]),[[0,2],[1,2]]);
 assert.deepEqual((await jobs.batch(input)).tasks.map(j=>j.id),tasks.map(j=>j.id));
 await assert.rejects(jobs.batch({...input,sourceIds:[f.b.eventId]}),/learning_conflict/);
 await jobs.tick();await jobs.tick();
 const units=pages.flatMap(p=>p.units);
 assert.equal(units.map(u=>u.text).join(''),user);
 assert.ok(units.every(u=>u.text.isWellFormed()&&u.speaker==='source'&&u.text.length<=3000));
 assert.ok(pages.every(p=>p.characters<=6000&&p.section.total===2));
 for(const u of units)assert.equal(user.slice(u.partOffset,u.partOffset+u.text.length),u.text);
 const jobsAfter=await Promise.all(tasks.map(({id})=>jobs.inspect(id)));
 assert.ok(jobsAfter.every(j=>j.status==='ready'));
 const j1=await maintenance.inspect(jobsAfter[0].result.maintenanceId);
 const preview=await maintenance.preview({id:j1.id,nodes:j1.nodes});
 await maintenance.publish({id:j1.id,confirm:true,previewHash:preview.previewHash});
 const originalId=jobsAfter[1].result.maintenanceId;
 await assert.rejects(maintenance.inspect(originalId),/maintenance_stale/);
 const renewed=await jobs.refreshSection(tasks[1].id);
 assert.notEqual(renewed.result.maintenanceId,originalId);
 assert.equal((await jobs.refreshSection(tasks[1].id)).result.maintenanceId,renewed.result.maintenanceId);
 const m=await maintenance.inspect(renewed.result.maintenanceId),proof=m.nodes[0].provenance.evidence[0];
 assert.equal(proof.end,user.length);assert.equal(user.slice(proof.start,proof.end),proof.quote);
 assert.equal(proof.part,0);assert.equal(proof.sourceId,source.eventId);
 assert.equal((await f.tree.original(source.eventId)).text,raw);
 assert.equal((await f.tree.current()).generation,2);assert.equal(pages.length,2);
 await f.tree.restrict(source.eventId);
 await assert.rejects(jobs.refreshSection(tasks[1].id),/source_unavailable|learning_stale/);
});
test('batch discovery covers long whitespace prefixes and rejects a bad selection without queueing earlier sources',async t=>{
 const f=await fixture(t),late=await f.tree.appendOriginal(' '.repeat(6100)+'这里才有文字。');
 const jobs=createLearningJobs(f.tree,f.db,{link:{state:()=>({})},maintenance:createMaintenance(f.tree,f.db),knowledge:f.knowledge});
 t.after(()=>jobs.close());
 const id=randomUUID();
 await assert.rejects(jobs.batch({sourceIds:[late.eventId,'missing'],operationId:id}));
 assert.equal(jobs.state().jobs.length,0);
 const result=await jobs.batch({sourceIds:[late.eventId],operationId:id});
 assert.equal(result.tasks.length,2);
 // Fill the first history page, then insert a newer task between page reads.
 const insert=f.db.prepare('INSERT INTO learning_jobs VALUES(?,?,?)');
 function add(i){const j={id:'history-'+i,operationId:'history-'+i,kind:'organize',sourceIds:[late.eventId],status:'queued'};insert.run(j.id,j.operationId,JSON.stringify(j));}
 for(let i=0;i<101;i++)add(i);
 const first=jobs.state();add(101);
 const last=jobs.history(first.nextBefore);
 assert.equal(first.jobs.length,100);assert.equal(last.jobs.length,3);
 assert.equal(new Set([...first.jobs,...last.jobs].map(j=>j.id)).size,103);
 assert.equal(last.nextBefore,null);assert.throws(()=>jobs.history(-1),/learning_invalid/);
});
