import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cpSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const hidden={path:'verify/slate.md',title:'靛青仓签收簿',body:'合成内容 quartz-tide-1048',quote:'合成原话：上锁的盒子放在三楼。'};
const visible={path:'verify/gauge.md',title:'蜜黄色气压计',body:'合成内容 amber-gauge-2592',quote:'合成原话：气压计在工坊的架子上。'};

export async function prepareSyntheticTransfer(invoke){
 const identity={name:'验收伙伴',role:'合成测试',relationship:'共同核对',principles:'有据可查',voice:'简短'};
 const init=await invoke('/api/init/prepare',{baseSnapshotId:null,identity,files:[]});
 const plan=await invoke('/api/init/preview',{planId:init.id,selections:[]});
 await invoke('/api/init/publish',{planId:init.id,confirmed:true,previewHash:plan.preview.hash});
 for(const entry of [hidden,visible]){
  const source=await invoke('/api/original',{text:entry.quote,operationId:randomUUID()});
  const {snapshotId}=await invoke('/api/library/catalog');
  const draft=await invoke('/api/draft',{baseSnapshotId:snapshotId,path:entry.path,title:entry.title,text:entry.body,topic:'换机验收',sourceIds:[source.eventId]});
  await invoke('/api/check',{candidateId:draft.candidateId});await invoke('/api/publish',{candidateId:draft.candidateId});
 }
 const channel='local',title='合成换机回访';
 const reminder=await invoke('/api/agency/offer',{workspace:'own',channel,title,note:'保留待办的取消决定',dueAt:Date.now()+3600000,kind:'interest',sourceIds:[],motives:{importance:.5},operationId:randomUUID()});
 async function backup(body={}){
  const deadline=Date.now()+20000;
  for(;;){try{return await invoke('/api/library/backup',body);}catch(error){
   if(!/backup_busy|正在处理对话或后台任务/.test(error.message)||Date.now()>=deadline)throw error;
   await new Promise(resolve=>setTimeout(resolve,100));
  }}
 }
 const full=await backup();
 const delta=await backup({baseId:full.id,baseManifestSha256:full.manifestSha256});
 assert.ok(delta.reusedFiles>0);
 const stop=await invoke('/api/library/removal-preview',{paths:[hidden.path],mode:'source'});
 await invoke('/api/library/remove',{id:stop.id,previewHash:stop.previewHash,confirm:true});
 await invoke('/api/agency/change',{workspace:'own',channel,id:reminder.id,action:'cancel'});
 const pack=await invoke('/api/library/transfer-prepare',{id:delta.id,manifestSha256:delta.manifestSha256,confirm:true});
 assert.equal(pack.stopped,1);
 const archive=await invoke('/api/library/backup-inspect',{id:delta.id,manifestSha256:delta.manifestSha256,confirm:true,query:hidden.title});
 assert.ok(archive.items.some(n=>n.originals.includes(hidden.quote)));
 return pack;
}

export async function receiveSyntheticTransfer({invoke,send,restart,code}){
 const preview=await invoke('/api/library/transfer-preview',{code});
 assert.equal(preview.stopped,1);
 await assert.rejects(invoke('/api/library/transfer-accept',{code}));
 const accept=()=>invoke('/api/library/transfer-accept',{code,confirm:true});
 const imported=await accept();assert.equal((await accept()).id,imported.id);
 assert.equal((await invoke('/api/library/backup-history')).backups.filter(b=>b.id===imported.id).length,1);
 const options={id:imported.id,manifestSha256:code,confirm:true};
 const old=await invoke('/api/library/backup-inspect',{...options,query:hidden.title});
 assert.ok(old.items.some(n=>n.originals.includes(hidden.quote)));
 const restore=await invoke('/api/library/restore',options);
 assert.equal((await invoke('/api/library/locations')).active,'original');
 const swap=(expected,target)=>invoke('/api/library/switch',{expected,target,confirm:true});
 await swap('original',restore.libraryId);
 async function check(){
  const queue=await invoke('/api/agency/state',{workspace:'own',channel:'local'});
  assert.equal(queue.intents.find(j=>j.title==='合成换机回访')?.status,'cancelled');
  const {sessionId}=await invoke('/api/ordinary/start',{workspace:'own'});
  const negative=await send(sessionId,hidden.title),wire=JSON.stringify(negative.wire);
  assert.ok(!wire.includes(hidden.body)&&!wire.includes(hidden.quote));
  const positive=await send(sessionId,visible.title);
  assert.ok(JSON.stringify(positive.wire).includes(visible.body));
 }
 await check();await restart();
 assert.equal((await invoke('/api/library/locations')).active,restore.libraryId);
 await check();await swap(restore.libraryId,'original');
 assert.equal((await invoke('/api/library/locations')).active,'original');
 assert.equal((await invoke('/api/library/restore-preview',{id:imported.id})).manifestSha256,code);
 return {differentialSelfContained:true,repeatReceivedOnce:true,archivedQuoteVerified:true,stoppedOnWire:true,
  positiveOnWire:true,restartVerified:true,switchedBack:true,modelCalls:0};
}

export async function copySyntheticTransfer(pack,invoke,{testDamage=false}={}){
 const {backups}=await invoke('/api/library/state');
 const folder=join(backups.transfer.inbox,pack.code);
 cpSync(pack.folder,folder,{recursive:true,force:false,errorOnExist:true});
 if(testDamage){
  const call=(name,code=pack.code)=>invoke('/api/library/transfer-'+name,{code,confirm:true});
  await assert.rejects(call('preview','0'.repeat(64)));
  const manifest=join(folder,'MANIFEST.json'),bytes=readFileSync(manifest);
  const m=JSON.parse(bytes);m.handoff.stops=[];writeFileSync(manifest,JSON.stringify(m));
  try{await assert.rejects(call('accept'));}finally{writeFileSync(manifest,bytes);}
  const f=join(folder,'data','owner','prototype.json'),keep=f+'.saved';
  renameSync(f,keep);
  try{
   await assert.rejects(call('preview'));writeFileSync(f,'changed');
   await assert.rejects(call('accept'));
  }finally{renameSync(keep,f);}
  assert.equal((await invoke('/api/library/backup-history')).backups.length,0);
 }
}
