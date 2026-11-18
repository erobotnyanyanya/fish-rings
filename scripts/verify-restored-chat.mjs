import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';

const digest=text=>createHash('sha256').update(text).digest('hex');

// Exercise owner-facing RPCs and the actual ordinary-chat recorder. A private
// run may supply a source from its disposable data copy. Emit only booleans.
export async function verifyRestoredChat({invoke,send,restart,existingSource}){
 const current=await invoke('/api/library/catalog'),baseSnapshotId=current.snapshotId??null;
 const init=await invoke('/api/init/prepare',{baseSnapshotId,identity:{name:'复验伙伴',role:'合成验收',relationship:'一起核对',principles:'保留依据',voice:'简短'},files:[]});
 const draft=await invoke('/api/init/preview',{planId:init.id,selections:[]});
 await invoke('/api/init/publish',{planId:init.id,confirmed:true,previewHash:draft.preview.hash});
 const blockedTitle='琥珀柜交接簿',allowedTitle='墨蓝尺核对簿';
 const blockedBody='合成核对标志 violet-perch-73162',allowedBody='合成可用标志 amber-kite-68251';
 const original=async text=>invoke('/api/original',{text,operationId:randomUUID()});
 const blocked=existingSource??{...await original('合成原话：银色扳手放在方格架三层。'),text:'合成原话：银色扳手放在方格架三层。'};
 const allowed=await original('合成原话：墨蓝尺放在工具台。');
 async function add(path,title,text,id){
  const s=await invoke('/api/library/catalog');
  const n=await invoke('/api/draft',{baseSnapshotId:s.snapshotId,path,title,text,topic:'合成验收',sourceIds:[id]});
  await invoke('/api/check',{candidateId:n.candidateId});await invoke('/api/publish',{candidateId:n.candidateId});
 }
 await add('verify/amber.md',blockedTitle,blockedBody,blocked.eventId);
 await add('verify/ruler.md',allowedTitle,allowedBody,allowed.eventId);
 const start=async()=>(await invoke('/api/ordinary/start',{workspace:'own'})).sessionId;
 const before=await start(),hit=await send(before,blockedTitle);
 assert.ok(hit.memories.some(m=>m.sourceIds.includes(blocked.eventId)));assert.ok(JSON.stringify(hit.wire).includes(blockedBody));
 const backup=await invoke('/api/library/backup'),options={id:backup.id,manifestSha256:backup.manifestSha256,confirm:true};
 const plan=await invoke('/api/library/removal-preview',{paths:['verify/amber.md'],mode:'source'});
 await invoke('/api/library/remove',{id:plan.id,previewHash:plan.previewHash,confirm:true});
 await assert.rejects(invoke('/api/ordinary/open',{sessionId:before}));
 const restored=await invoke('/api/library/restore',options);
 async function checkChat(){
  const sessionId=await start(),negative=await send(sessionId,blockedTitle);
  const wire=JSON.stringify(negative.wire);
  assert.ok(!negative.memories.some(m=>m.sourceIds.includes(blocked.eventId)));
  assert.ok(!wire.includes(blockedBody)&&!wire.includes(blocked.text));
  const positive=await send(sessionId,allowedTitle);
  assert.ok(positive.memories.some(m=>m.sourceIds.includes(allowed.eventId)));
  assert.ok(JSON.stringify(positive.wire).includes(allowedBody));
 }
 const swap=(expected,target)=>invoke('/api/library/switch',{expected,target,confirm:true});
 await swap('original',restored.libraryId);await checkChat();
 await restart();assert.equal((await invoke('/api/library/locations')).active,restored.libraryId);await checkChat();
 await swap(restored.libraryId,'original');await assert.rejects(invoke('/api/ordinary/open',{sessionId:before}));
 await checkChat();
 const archived=await invoke('/api/library/backup-inspect',{...options,query:blockedTitle});
 const item=archived.items.find(x=>x.title===blockedTitle);
 assert.ok(item?.body===blockedBody&&item.originals.some(s=>digest(s)===digest(blocked.text)));
 assert.equal((await invoke('/api/library/restore-preview',{id:backup.id})).manifestSha256,backup.manifestSha256);
 assert.equal((await invoke('/api/library/locations')).active,'original');
 return {beforeHit:true,restoreFiltered:true,restartFiltered:true,originalFiltered:true,unrelatedRecalled:true,oldSessionGuarded:true,archivedQuoteMatched:true,backupVerified:true};
}
