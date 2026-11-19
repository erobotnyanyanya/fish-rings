import assert from 'node:assert/strict';

export async function verifyChatTrail({invoke,send}){
 const call=(path,b={})=>invoke('/api/'+path,b);
 let base=(await call('library/catalog')).snapshotId;
 if(!base){
  const p=await call('init/prepare',{baseSnapshotId:null,identity:{name:'合成鱼',role:'验收',relationship:'伙伴',principles:'核对出处',voice:'简短'},files:[]});
  const v=await call('init/preview',{planId:p.id,selections:[]});
  await call('init/publish',{planId:p.id,confirmed:true,previewHash:v.preview.hash});
  base=(await call('library/catalog')).snapshotId;
 }
 const words=['合成原件上写着周六上山看雾。','另一份合成记录提到登山要带蓝色快装板。','这条合成记录也提相机，但描述不同活动。'];
 const ids=[];
 for(const [i,text] of words.entries())ids.push((await call('original',{text,operationId:'chat-trail-doc-'+i})).eventId);
 const nodes=[['a','赤槭信标',[ids[0]]],['b','山间笔记',ids.slice(0,2)],['c','行李清单',[ids[1]]],['d','近义相机',[ids[2]]]];
 for(const [id,title,sourceIds] of nodes){
  const d=await call('draft',{baseSnapshotId:base,path:'trail/'+id+'.md',title,text:title,topic:'合成/测试',sourceIds});
  await call('check',{candidateId:d.candidateId});base=(await call('publish',{candidateId:d.candidateId})).snapshotId;
 }
 const session=(await call('ordinary/start',{workspace:'own'})).sessionId;
 const normal=await send(session,'赤槭信标');assert.equal(normal.memoryCalls,0);
 const rec=await send(session,'沿出处查：赤槭信标');
 assert.equal(rec.memoryCalls,2);assert.equal(rec.checks.memoryBlocks,1);
 assert.deepEqual(rec.trail.map(h=>[h.from,h.ref,h.path]),[['M1','T1','trail/b.md'],['T1','T2','trail/c.md']]);
 assert.deepEqual(rec.trail.map(h=>h.sides.map(s=>s.text)),[[words[0],words[0]],[words[1],words[1]]]);
 const block=rec.parts.find(p=>p.category==='memory').text;assert.ok(block.includes(words[1]));assert.ok(!block.includes(words[2]));
 assert.ok(rec.wire.messages.filter(m=>m.role==='tool').every(m=>!JSON.stringify(m).includes(words[1])));
 const next=await send(session,'紫藤泡沫棉');assert.equal(next.memoryCalls,0);assert.ok(!JSON.stringify(next.wire).includes(words[1]));
 const stop=await call('library/removal-preview',{paths:['trail/c.md'],mode:'source'});
 await call('library/remove',{id:stop.id,previewHash:stop.previewHash,confirm:true});
 assert.ok((await call('ordinary/inspect',{id:rec.id})).contentUnavailable);
 await assert.rejects(call('ordinary/open',{sessionId:session}));
 const other=(await call('ordinary/start',{workspace:'own'})).sessionId;
 const after=await send(other,'沿出处查：赤槭信标');assert.equal(after.trail?.length??0,0);assert.ok(!JSON.stringify(after.wire).includes(words[1]));
 return {twoSteps:true,quotesFromBothSides:true,unrelatedAbsent:true,nextTurnClean:true,stoppedSourceBlocked:true};
}

export async function verifyRecallReading({invoke,send,modelChoice=false}){
 const root=await invoke('/api/library/catalog',{});
 if(!root.snapshotId){
  const plan=await invoke('/api/init/prepare',{baseSnapshotId:null,identity:{name:'小鱼',role:'合成验收',relationship:'伙伴',principles:'保留原话',voice:'简短'},files:[]});
  const d=await invoke('/api/init/preview',{planId:plan.id,selections:[]});
  await invoke('/api/init/publish',{planId:plan.id,confirmed:true,previewHash:d.preview.hash});
 }
 const start=async()=>(await invoke('/api/ordinary/start',{workspace:'own'})).sessionId;
 const origin=await start(),reader=await start();
 const name='松塔观测夜',original='松塔观测夜我只睡了三个小时，想早点回去。',guess='我后来猜，对方是困了，也许并没有生我的气。';
 await send(origin,original);
 let source;
 for(let trial=0;trial<100&&!source;trial++){
  let cursor=null;
  do{const page=await invoke('/api/library/experience-sources',{cursor});source=page.items.find(s=>s.speaker==='user'&&s.text===original);cursor=page.next;}while(cursor&&!source);
  if(!source)await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(source);
 const job=await invoke('/api/manage/prepare',{workspace:'own',sourceIds:[source.sourceId]});
 const request=await invoke('/api/manage/model-request',{workspace:'own',id:job.id});
 const unit=request.units.find(u=>u.text===original);
 const candidate={title:name+'时的心情',topic:'合成/相处',kind:'interpretation',subject:'未确定',time:'未确定',text:guess,basis:[{ref:unit.ref,start:0,quote:original}]};
 const staged=await invoke('/api/manage/model-result',{workspace:'own',id:job.id,operationId:'reading-fixture',requestHash:request.requestHash,output:{version:1,candidates:[candidate],questions:[]}});
 const p=await invoke('/api/manage/preview',{workspace:'own',id:job.id,nodes:staged.nodes});
 await invoke('/api/manage/publish',{workspace:'own',id:job.id,confirm:true,previewHash:p.previewHash});
 const version=(await invoke('/api/library/catalog',{})).snapshotId,path=p.nodes[0].path;
 const find=r=>r.memories.find(m=>m.path===path),block=r=>r.parts.find(p=>p.category==='memory')?.text??'';
 const everyday=await send(reader,name);
 assert.equal(find(everyday)?.reading,'partner-guess');assert.ok(block(everyday).includes(guess));assert.equal(everyday.checks.memoryBlocks,1);
 await invoke('/api/ordinary/memory-probe',{sessionId:reader,enabled:true});
 const checked=await send(reader,'核对原话');
 assert.equal(checked.reading,'verify');assert.equal(find(checked)?.text,original);assert.equal(find(checked).reading,'owner-quote');
 assert.ok(!block(checked).includes(guess));assert.ok(!block(checked).includes(candidate.title));assert.equal(checked.checks.memoryBlocks,1);
 assert.equal(checked.expansions[0]?.text,original);assert.equal(checked.expansions[0]?.kind,'owner-quote');
 const body=await invoke('/api/ordinary/source',{id:checked.id,ref:find(checked).ref,source:-1,offset:0});assert.equal(body.text,original);
 await invoke('/api/ordinary/memory-probe',{sessionId:reader,enabled:false});
 const sameLine=name+'这件事很重要';
 if(modelChoice){
  const withoutTool=await send(reader,sameLine);assert.equal(withoutTool.reading,'everyday');assert.equal(find(withoutTool)?.reading,'partner-guess');assert.equal(withoutTool.memoryCalls,0);
  await invoke('/api/ordinary/memory-probe',{sessionId:reader,enabled:true,verifyTopic:name});
  const selected=await send(reader,sameLine);assert.equal(selected.readingRequestedBy,'model');assert.equal(selected.reading,'verify');
  assert.equal(selected.memoryCalls,1);assert.equal(selected.checks.memoryBlocks,1);assert.equal(find(selected)?.text,original);
  assert.ok(!block(selected).includes(guess));assert.ok(!block(selected).includes(candidate.title));
  await invoke('/api/ordinary/memory-probe',{sessionId:reader,enabled:false});
  assert.equal(checked.readingRequestedBy,'user');
 }else{
  const important=await send(reader,sameLine);assert.equal(important.reading,'verify');assert.equal(find(important)?.text,original);
 }
 const normalAgain=await send(reader,name);assert.equal(find(normalAgain)?.reading,'partner-guess');
 await invoke('/api/ordinary/enable',{sessionId:origin,enabled:false});
 assert.equal((await invoke('/api/ordinary/inspect',{id:checked.id})).contentUnavailable,true);
 const missing=await send(reader,'核对原话：'+name);
 assert.ok(!find(missing));assert.ok(!block(missing).includes(guess));assert.equal((await invoke('/api/library/catalog',{})).snapshotId,version);
 return {labelledGuess:true,originalSpeaker:true,sourceOnlyTools:true,...(modelChoice?{sameWordsDifferentChoice:true,modelToolSelected:true,explicitUserCheck:true}:{naturalAndExplicit:true}),normalAgain:true,pausedSourceHidden:true,publicationUnchanged:true};
}
