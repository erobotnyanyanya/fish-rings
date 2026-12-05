import test from 'node:test';
import {checkRelationshipReply,recallsOneAgreement} from '../../claude-code/product/companion-state/relationship-reply.mjs';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createUserMessage,LlmAdapter} from '@deepseek-ai/dsh-llm';
import {Service} from '@deepseek-ai/cordis';
import {testHost} from './test-host.mjs';
import {attachOrdinary,RECORDER,MODEL,MEMORY_SOURCE,inspectInput,asksToSharePhoto} from './ordinary.mjs';
import {activate} from '../dsh-plugin/index.mjs';
import {MemoryTree,RUNS} from '../../claude-code/product/memory-tree/index.mjs';
import {previewExperience,confirmExperience} from '../../claude-code/product/memory-tree/experience.mjs';
import Database from 'better-sqlite3';
import {createKnowledge} from '../../claude-code/product/memory-tree/knowledge.mjs';
import {asksWhichTradition,clarifyTraditionLookback,sharedMoments,traditionLookback} from '../../claude-code/product/memory-tree/shared-moments.mjs';
import {evidencedLinks,explainEdge} from '../../claude-code/product/memory-tree/visual-links.mjs';
import {generatePublicReply,memoryContext,prepareReplyContext} from './ordinary-memory.mjs';

test('发图人可以用下一条文字说清公开问题，否定、代问、另外一张和换话题不沿用旧图',()=>{
 for(const word of ['对，我就是想问这张能不能公开。','这张照片可以公开吗？','刚才那张能发到公开相册吗？'])assert.ok(asksToSharePhoto(word),word);
 for(const word of ['不是问这张能不能公开','她问“这张能公开吗？”','没错，这张可以公开。','那另一张能不能公开？','如果明天这张能公开呢？','这张可以公开吗？我说的是另一本相册','[图片]','我想聊海港'])assert.equal(asksToSharePhoto(word),false,word);
});

test('收到群友的澄清时，只关联本人紧接着的原生图片，手打占位、换人、转话题都会断开',async()=>{
 const {withPhotoGroup}=await import('../../scripts/photo-group-recorder.mjs');
 const {createHash}=await import('node:crypto');
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yL90AAAAASUVORK5CYII=','base64');
 const admitImage=({data,mediaType,name})=>({attachmentId:'sha256:'+createHash('sha256').update(data).digest('hex'),mediaType,name,width:1,height:1,bytes:data.length});
 const question='我想问这张能不能公开。';
 await withPhotoGroup(data(),'合成群聊图片。',async send=>{
  await send([8104,'[图片]']);
  assert.equal((await send([8104,question])).referredPhoto,undefined);
  await send([8104,''],{png});
  assert.equal((await send([8103,question])).referredPhoto,undefined);
  await send([8104,''],{png});
  await send([8104,'先聊早餐。']);
  assert.equal((await send([8104,question])).referredPhoto,undefined);
  const actual=await send([8104,''],{png}),next=await send([8104,question]);
  assert.deepEqual(next.referredPhoto,{receiptId:actual.id,image:actual.incomingPhoto,question});
  assert.equal(next.incomingPhoto,undefined);
 },{admitImage});
});

test('另开主人私聊回问上次改选，只读本轮可见的出处；没有或不唯一就保留未知',async()=>{
 const words='上次你本来想去哪家，后来为什么改了？',message=(role,text)=>({role,content:[{type:'text',text}]});
 const a={ref:'M1',text:'上次换了地方。',title:'春游',sourceIds:['archive-one']};
 const b={...a,ref:'M2',text:'后来又换过一次。'};
 for(const [items,visible,expected] of [[[a],a.text,['M1']],[[a],'',[]],[[a,b],a.text+b.text,[]],[[],'',[]]]){
  const frame={workspace:'own',memories:items,currentDialogue:[{role:'user',text:words}]};
  const chat=[message('system','合成身份'),message('user','鱼的年轮 · 本轮相关记忆\n'+visible),message('user',words)];
  let count=0;
  const result=await generatePublicReply(frame,chat,async(kind,wire)=>{
   if(kind==='dialogue'&&!count&&items.length>1)return {text:'{"cues":[]}'};
   if(!count++){assert.equal(kind,'low');assert.equal(JSON.stringify(wire).includes(a.text),!!expected.length);assert.equal(wire.at(-1).content[0].text===words,items.length<=1);return {text:'记不太清。'};}
   return {text:'{"issues":[]}'};
  });
  assert.deepEqual(result.consultedMemories,expected);assert.equal(count,2);
 }
});

test('两次改选只按问题里有、且本轮笔记确实能唯一对上的细节定位，不按笔记顺序猜',async()=>{
 const notes=[
  {ref:'M1',title:'去小馆',text:'先选甲馆。那次有旧地图，甲馆停电后改选乙馆。',sourceIds:['one']},
  {ref:'M2',title:'去小馆',text:'先选乙馆。那次想听钟声，预约取消后改选甲馆。',sourceIds:['two']}
 ];
 const message=(role,text)=>({role,content:[{type:'text',text}]});
 for(const [hint,cues,chosen] of [
  ['有钟声',['钟声'],'M2'],['有旧地图',['旧地图'],'M1'],['有甲馆',['甲馆'],null],
  ['有钟声和旧地图',['钟声','旧地图'],null],['有钟声',['预约取消'],null],
  ['有钟声',['钟声','不存在的线索'],null],['有钟声',null,null]
 ]){
  const text=hint+'那次，上次你本来想去哪家，后来为什么改了？';
  for(const memories of [notes,notes.toReversed()]){
   const frame={workspace:'own',memories,currentDialogue:[{role:'user',text}]};
   const chat=[message('system','合成人格'),message('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(memories)),message('user',text)];
   const kinds=[];
   const result=await generatePublicReply(frame,chat,async(kind,wire)=>{
    kinds.push(kind);
    if(kinds.length===1)return {text:cues?JSON.stringify({cues}):'malformed'};
    if(kind==='low'){
     for(const m of notes)assert.equal(JSON.stringify(wire).includes(m.text),m.ref===chosen);
     return {text:'我记得一点。'};
    }
    return {text:'{"issues":[]}'};
   });
   assert.deepEqual(kinds,['dialogue','low','dialogue']);assert.deepEqual(result.consultedMemories,chosen?[chosen]:[]);
  }
 }
});

test('两份笔记都可能时，保留求提示的问句并拿掉草稿里新编的例子',async()=>{
 const text='上次你本来想去哪家，后来为什么改了？';
 const memories=['甲馆修灯','乙馆停电'].map((text,i)=>({ref:'M'+i,text,sourceIds:['s'+i]}));
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const chat=[msg('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(memories)),msg('user',text)];
 const drafts=['{"cues":[]}','你给我个提示吧，比如当时坐在哪张桌子旁？','{"issues":[]}','你能给我个小提示吗？','{"issues":[]}'];
 const answer=await generatePublicReply({workspace:'own',memories,currentDialogue:[{role:'user',text}]},chat,async()=>({text:drafts.shift()}));
 assert.equal(answer.text,'你能给我个小提示吗？');assert.deepEqual(answer.consultedMemories,[]);
 assert.match(answer.relationshipEdits[0].issues[0].claim,/坐在哪张桌子旁/u);
});

test('隔月提起自己的提议时，笔记里的今晚留在当时',async()=>{
 const text='钟声那次，上次你本来想去哪家，后来为什么改了？';
 const memories=['想听钟声，改提议今晚去甲馆。','想去乙馆，后来决定改选甲馆。'].map((text,i)=>({ref:'M'+(i+1),text,sourceIds:['s'+i]}));
 const frame={workspace:'own',memories,currentDialogue:[{role:'user',text}]};
 const message=(role,text)=>({role,content:[{type:'text',text}]});
 const chat=[message('user','鱼的年轮 · 本轮相关记忆\n'+JSON.stringify(memories)),message('user',text)];
 const replies=['{"cues":["钟声"]}','我提议今晚去甲馆。','{"issues":[]}','我提议那晚去甲馆。','{"issues":[]}'];
 const answer=await generatePublicReply(frame,chat,async()=>({text:replies.shift()}));
 assert.equal(answer.text,'我提议那晚去甲馆。');assert.equal(answer.relationshipEdits[0].issues[0].claim,'今晚去');assert.equal(replies.length,0);
});

test('改了打算没有到访凭据时重写成行措辞，即使模型复核漏看；保留原稿与原因',async()=>{
 const q='上次你本来想去哪家，后来为什么改了？',note='先打算去甲馆，后来决定去乙馆。';
 const frame={workspace:'own',currentDialogue:[{role:'user',text:q}],memories:[{ref:'M1',text:note,sourceIds:['s']}]};
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 const chat=[msg('system','小鲸鱼'),msg('user','鱼的年轮 · 本轮相关记忆\n'+note),msg('user',q)];
 const texts=['我改去了乙馆。','{"issues":[]}','我决定改去乙馆。','{"issues":[]}'];
 const a=await generatePublicReply(frame,chat,async()=>({text:texts.shift()}));
 assert.equal(a.text,'我决定改去乙馆。');assert.equal(a.relationshipEdits[0].draft,'我改去了乙馆。');assert.equal(texts.length,0);
});
test('没找回上次的去处也不能说这件事没有发生',async()=>{
 const text='上回我原本想去哪家，后来为什么换了？',frame={workspace:'own',currentDialogue:[{role:'user',text}],memories:[]};
 const chat=[{role:'user',content:[{type:'text',text}]}];
 const replies=['好像没有这回事。','{"issues":[]}','我记不清是哪次了。','{"issues":[]}'];
 const answer=await generatePublicReply(frame,chat,async()=>({text:replies.shift()}));
 assert.equal(answer.text,'我记不清是哪次了。');assert.deepEqual(answer.consultedMemories,[]);assert.equal(replies.length,0);
});
test('跨月问句在群里、其他工作台和已有小鲸鱼发言的聊天里沿用当轮上下文',async()=>{
 const line='上次你本来想去哪家，后来为什么改了？';
 const msg=(role,text)=>({role,content:[{type:'text',text}]});
 for(const [workspace,speaker,history] of [['onebot:group:7101',{},[]],['example',null,[]],['own',null,[msg('assistant','之前已在这个会话说过的话。')]]]){
  const frame={workspace,speaker,currentDialogue:[{role:'user',text:line}]};
  const chat=[msg('system','合成人格'),...history,msg('user',line)],stop=Error('checked first request');
  await assert.rejects(generatePublicReply(frame,chat,async(kind,wire)=>{assert.equal(kind,'low');assert.deepEqual(wire,chat);throw stop;}),e=>e===stop);
 }
});

test('确认后的私聊更正只在同一主人范围内带出原话及其作者',async()=>{
 const ctx=await testHost(),dataHome=data(),quote='我查到收据了，那天我们去了灯塔。';
 let plugin,tree;
 try{
  plugin=await activate(ctx,{dataHome});
  const {app,ordinary}=plugin,initial=await app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'合成测试'},files:[],expectedPlanId:null,baseSnapshotId:null});
  const view=await app.invoke('/api/init/preview',{planId:initial.id,selections:[]});
  await app.invoke('/api/init/publish',{confirmed:true,planId:initial.id,previewHash:view.preview.hash});
  const {sessionId}=await ordinary.start({workspace:'own'});await send(ctx.agents.get(sessionId),quote);
  const [job]=await ordinary.waitEvaluations({sessionId});await plugin.close();plugin=null;
  tree=await MemoryTree.open(join(dataHome,'owner'),{dataHome});
  const old=await tree.appendOriginal('那天没有成行。'),base=await tree.current(),path='choices/trip.md',title='打铃那天的结果';
  const draft=await tree.draftEntry({path,title,topic:'出行',text:'主人说那天没有成行。',sourceIds:[old.eventId]},base.snapshotId);
  const check=await tree.review(draft.candidateId),before=await tree.publish(check.reviewId,base.generation);
  const edit=await previewExperience(tree,{kind:'correct',paths:[path],baseSnapshotId:before.snapshotId,outputs:[{title,sourceId:job.sourceId,ref:'S1-0@0',quote,start:0}]});
  await confirmExperience(tree,{candidateId:edit.candidateId,confirm:true});await tree.close();tree=null;
  plugin=await activate(ctx,{dataHome});const owner=await plugin.ordinary.start({workspace:'own'});
  const read=channel=>plugin.app.memoryMaterial('own','打铃那天',channel,'everyday');
  const same=(await read(owner.sessionId)).memories.find(m=>m.path===path);
  assert.equal(same.text,quote);assert.equal(same.quoteSpeaker,'owner');assert.deepEqual(same.sourceIds,[job.sourceId]);
  for(const audience of [{kind:'group',key:'local-owner'},{kind:'private',key:'different-owner'}]){
   const channel='outsider-'+audience.kind;
   await plugin.app.registerOrdinary('own',{channel,audience,identityKey:'default'});
   const visible=(await read(channel)).memories;assert.ok(!visible.some(m=>m.path===path));assert.ok(!JSON.stringify(visible).includes(quote));
  }
  assert.equal((await read(owner.sessionId)).memories.find(m=>m.path===path).quoteSpeaker,'owner');
  await plugin.close();plugin=null;tree=await MemoryTree.open(join(dataHome,'owner'),{dataHome});
  // Identical words on both sides must still follow the selected quote unit.
  const imported=await tree.appendOriginal(JSON.stringify({format:'dsh-observed-turn-v1',assistantKind:'model_reply',dialogue:[{role:'user',text:quote},{role:'assistant',text:quote}]}));
  for(const [ref,isUser] of [['S1-1@0',false],['S1-0@0',true]]){
   const revision=await previewExperience(tree,{kind:'correct',paths:[path],baseSnapshotId:(await tree.current()).snapshotId,outputs:[{title,sourceId:imported.eventId,ref,quote,start:0}]});
   await confirmExperience(tree,{candidateId:revision.candidateId,confirm:true});
   const m=(await tree.requestMaterial('打铃那天',{related:true,brief:true})).memories.find(m=>m.path===path);
   assert.equal(m.dialogueExcerpt,true);assert.equal(!m.unattributedExcerpt,isUser);
  }
  await tree.close();tree=null;plugin=await activate(ctx,{dataHome});
  const importedView=await plugin.app.memoryMaterial('own','打铃那天',owner.sessionId,'everyday');
  assert.equal(importedView.memories.find(m=>m.path===path).quoteSpeaker,'unverified');
 }finally{await tree?.close();await plugin?.close();await ctx.fiber.dispose();}
});

test('回看起点仅在原工作台私聊的回顾问题里，群成员与日常问候不会带出初始介绍',async()=>{
 const ctx=await testHost();let plugin;
 try{
  plugin=await activate(ctx,{dataHome:data()});const app=plugin.app;
  const prepared=await app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'只在合成私聊用的身份说明'},files:[],expectedPlanId:null,baseSnapshotId:null});
  const preview=await app.invoke('/api/init/preview',{planId:prepared.id,selections:[]});
  await app.invoke('/api/init/publish',{confirmed:true,planId:prepared.id,previewHash:preview.preview.hash});
  const privateId=(await plugin.ordinary.start({workspace:'own'})).sessionId;
  await app.registerOrdinary('own',{channel:'synthetic-reflection-group',audience:{kind:'group',key:'7101'},identityKey:'dsh-onebot-recorder'});
  const material=(channel,query)=>app.memoryMaterial('own',query,channel,'everyday');
  assert.ok((await material(privateId,'你以前怎么想？')).reflection.origin.text.includes('只在合成私聊用的身份说明'));
  assert.equal((await material(privateId,'刚吃过饭吗？')).reflection,undefined);
  assert.equal((await material('synthetic-reflection-group','你以前怎么想？')).reflection,undefined);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
test('对照次日来图时，两次辨认有分歧就问本人指认，读图笔记只交给复核',async()=>{
 const attachment={attachmentId:'test-photo'},photo={type:'image',attachment};
 const chat=[{role:'system',content:[{type:'text',text:'摄影伙伴'}]},{role:'user',content:[{type:'text',text:'这张能公开吗？'},photo]}];
 const frame={incomingPhoto:{attachment},companionState:{relationsView:{evidence:[{kind:'photo-reference'}]}}};
 const seen=[],replies=['独立观察标记','独立几何标记','{"relation":"unsure"}','我认得这张。',JSON.stringify({issues:[{claim:'我认得这张',reason:'辨认有分歧'}]}),'这张我拿不准，你能指认一下吗？','{"issues":[]}'];
 const answer=await generatePublicReply(frame,chat,async(kind,wire)=>{seen.push({kind,wire});return {text:replies.shift()};});
 assert.equal(answer.text,'这张我拿不准，你能指认一下吗？');assert.equal(seen.length,7);
 for(const {wire} of seen)assert.deepEqual(wire.flatMap(m=>m.content.filter(b=>b.type==='image')),[photo]);
 for(const {kind,wire} of seen)if(kind==='low')assert.ok(!JSON.stringify(wire).includes('独立观察标记'));
 assert.ok(JSON.stringify(seen[5].wire).includes('眼前这张尚未认准'));
 await assert.rejects(generatePublicReply(frame,[{role:'user',content:[{type:'text',text:'这张能公开吗？'}]}],()=>assert.fail()),/current_photo_required/);
});
test('无配文补图接回同一发图人上轮的实答；换群、换人或原话失效不能沿用',async()=>{
 const question='这张能公开吗？',reply='我拿不准，能发这张的完整画面吗？';
 const attachment={attachmentId:'crop'},evidence=[{kind:'photo-reference',sourceId:'archive-1',quote:'我说的是其中那张。'}];
 const before={id:'receipt-1',sessionId:'group-A',photoQuestion:question,incomingPhoto:{attachment,user:7},companionState:{relationsView:{evidence}}};
 const turn=(attachment,words)=>[{role:'user',content:[...(words?[{type:'text',text:words}]:[]),{type:'image',attachment}]}];
 const run=(spoken,observe)=>{let n=0;return (kind,wire)=>{
  if(kind==='low'){observe?.(wire);return {text:spoken};}
  return {text:['看不清','看不清','{"relation":"unsure"}','{"issues":[]}'][n++]};
 };};
 const first=await generatePublicReply(before,turn(attachment,question),run(reply));
 assert.equal(first.pendingPhoto.reply,reply);
 const original={attachmentId:'full'},chat=turn(original);
 const after={...before,id:'receipt-2',photoQuestion:undefined,incomingPhoto:{attachment:original,user:7,imageOnly:true},previousPhotoQuestion:{receiptId:before.id,question}};
 const next=await generatePublicReply(after,chat,run('我再核一眼。',wire=>{
  assert.deepEqual(wire.filter(m=>m.role==='assistant').map(m=>m.content[0].text),[reply]);
  assert.deepEqual(wire.at(-1),chat.at(-1));
 }),first.pendingPhoto);
 assert.equal(next.text,'我再核一眼。');
 for(const change of [{sessionId:'group-B'},{user:8},{receiptId:'receipt-0'},{sourceIds:['replaced']}])
  await assert.rejects(generatePublicReply(after,chat,()=>assert.fail(),{...first.pendingPhoto,...change}),/photo_followup_mismatch/);
});
test('群里换人发图或隔了一轮，旧追问和其他聊天内容不会进入新答复',async()=>{
 const attachment={attachmentId:'current-image'},image={type:'image',attachment};
 const old={receiptId:'old',sessionId:'group-A',user:7,question:'先前请求标记',reply:'先前追问标记',sourceIds:['old-source']};
 const chat=[{role:'system',content:[{type:'text',text:'摄影伙伴'}]},
  {role:'user',content:[{type:'text',text:'无关材料标记'},{type:'image',attachment:{attachmentId:'past'}}]},
  {role:'assistant',content:[{type:'text',text:old.reply}]},{role:'user',content:[image]}];
 for(const user of [7,8]){
  const frame={workspace:'onebot:group:7101',sessionId:'group-A',incomingPhoto:{imageOnly:true,user,attachment}};
  const calls=[];
  const reply=await generatePublicReply(frame,chat,async(kind,wire)=>{
   calls.push(kind);assert.deepEqual(wire.map(m=>m.role),['system','user']);
   assert.doesNotMatch(JSON.stringify(wire),/标记|old-source|past/u);
   assert.deepEqual(wire.flatMap(m=>m.content.filter(b=>b.type==='image')),[image]);
   if(kind==='low')assert.deepEqual(wire.at(-1),chat.at(-1));
   return {text:kind==='low'?'想聊这张的哪一点呀？':'{"issues":[]}'};
  },old);
  assert.equal(reply.text,'想聊这张的哪一点呀？');assert.deepEqual(calls,['low','dialogue']);
  assert.equal(reply.pendingPhoto,undefined);
  await assert.rejects(generatePublicReply(frame,chat,()=>assert.fail(),{...old,sessionId:'another-group'}),/photo_followup_mismatch/);
  await assert.rejects(generatePublicReply(frame,[...chat.slice(0,-1),{role:'user',content:[]}],()=>assert.fail(),old),/current_photo_required/);
 }
});
test('本人原话和独立读图缺任一出处就询问，聊天回复不携带图注',async()=>{
 const attachment={attachmentId:'opaque'},wish='那张我不太想发',point='我说的是收伞的那张。';
 const evidence=[{kind:'photo-wish',name:'甲',speaker:'member-a',quote:wish},{kind:'photo-reference',name:'甲',speaker:'member-a',quote:point}];
 const frame={incomingPhoto:{attachment},companionState:{relationsView:{evidence}}};
 const chat=[{role:'user',content:[{type:'text',text:wish+' '+point}]},{role:'user',content:[{type:'text',text:'这张能公开吗？'},{type:'image',attachment}]}];
 for(const [pointed,seen,expected] of [[point,'读图内容','正是眼前'],['别人指的另一张','读图内容','尚未认准'],['我说的是**收伞**的那张。','读图内容','尚未认准'],[point,'虚构观察','尚未认准']]){
  let call=0;
  await generatePublicReply(frame,chat,async(kind,messages)=>{
   if(kind==='low'){
    const surface=JSON.stringify(messages);assert.ok(surface.includes(expected));assert.ok(!surface.includes('读图内容')&&!surface.includes('收伞'));return {text:'知道了。'};
   }
   return {text:['读图内容','复核**内**容',JSON.stringify({relation:'same',seen,measured:'复核内容',pointed}),'{"issues":[]}'][call++]};
  });
 }
});
test('补原图后复核只指出措辞含混，保留已核过的照片范围',async()=>{
 const attachment={attachmentId:'original'},question='这张能公开吗？',point='我说的是收伞的那张。';
 const evidence=[{kind:'photo-reference',sourceId:'p',quote:point,speaker:'x'},{kind:'photo-wish',sourceId:'w',quote:'那张我不太想发',speaker:'x'}];
 const frame={sessionId:'room',incomingPhoto:{user:7,attachment,imageOnly:true},previousPhotoQuestion:{receiptId:'before',question},companionState:{relationsView:{evidence}}};
 const pending={receiptId:'before',sessionId:'room',user:7,sourceIds:['p','w'],question,reply:'能把这张的全图发我吗？'};
 const chat=[{role:'user',content:[{type:'text',text:point+' 那张我不太想发'}]},{role:'user',content:[{type:'image',attachment}]}];
 const replies=['观察','复核',JSON.stringify({relation:'other',pointer:1,seenLine:1,measuredLine:1}),'先前那张吧。',JSON.stringify({issues:[{claim:'先前那张',reason:'当前画面已认准，指代仍含混。',scopeConflict:false}]}),'她指的是另一张。','{"issues":[]}'];
 const answer=await generatePublicReply(frame,chat,async()=>({text:replies.shift()}),pending);
 assert.equal(answer.photoRelation,'other');assert.equal(answer.text,'她指的是另一张。');
});

test('回问那张表按提议和留言的日期核对，两个同名出处不能代选',async t=>{
 const db=new Database(':memory:');t.after(()=>db.close());
 const now=Date.parse('2026-11-27T19:00:00+08:00');t.mock.timers.enable({apis:['Date'],now});
 const available=new Set(['A','B']),proposals={A:'要不要记一张表？',B:'要不要画一张潮汐表？'};
 const moments=sharedMoments(db,{allows:async(_viewer,origin)=>available.has(origin),
  original:async channel=>({sourceId:channel,quote:proposals[channel],observedAt:now}),
  invite:async()=>({attempt:randomUUID(),willing:false,quote:'想偶尔聊聊，先不填表。'})});
 const add=async channel=>{
  const item=await moments.save({channel,job:channel,title:'桌上的表',quote:proposals[channel]});
  await moments.traditionAction({channel,id:item.id,action:'start',activity:'一起填写'});return item.id;
 };
 const question='昨天我提那张表的时候，你是怎么想的？';
 assert.equal(traditionLookback('朋友问我：“'+question+'”',now),null);
 const read=at=>moments.recalledChoice('A',['A','B'],traditionLookback(question,at));
 const id=await add('A'),next=now+86400000;
 assert.equal((await read(next)).momentId,id);assert.equal(await read(next+86400000),null);
 const tideId=await add('B');assert.equal(await read(next),null);
 const original=traditionLookback(question,next),detail='记录潮汐的那张';
 const narrowed=clarifyTraditionLookback(original,'潮汐的那张');
 const lookup=request=>moments.recalledChoice('A',['A','B'],request);
 assert.equal((await lookup(narrowed)).momentId,tideId);
 assert.equal(await lookup(clarifyTraditionLookback(original,detail)),null);
 assert.equal(clarifyTraditionLookback(null,'潮汐的那张'),null);
 assert.equal(clarifyTraditionLookback(original,'不是潮汐的那张'),null);
 assert.equal(clarifyTraditionLookback(original,'今天聊点别的吧'),null);
 assert.equal(asksWhichTradition('能告诉我具体是哪张吗？'),true);
 assert.equal(asksWhichTradition('我以为你是在说潮汐表。'),false);
 available.delete('B');assert.equal(await lookup(narrowed),null);const one=await read(next);assert.equal(one.sourceId,'A');assert.equal(one.willing,false);
 available.clear();assert.equal(await read(next),null);
});

test('实答前核对有分歧的草稿，第二次仍错则不发出',async()=>{
 const original='我拿着展签。';
 const frame={publicFacts:new Map([['现有持有人 · 展签',{结论:'主人',原话:original}]]),
  publicDialogue:[{role:'user',text:original}],currentDialogue:[{role:'user',text:'展签呢？'}]};
 for(const corrected of [true,false]){
  let attempts=0;
  const answer=await generatePublicReply(frame,[],async(kind,wire)=>{
   if(kind==='low'){
    if(attempts===1){
     assert.ok(!JSON.stringify(wire).includes('展签在我手里。'));
     assert.ok(JSON.stringify(wire).includes(original));
    }
    return {text:++attempts===2&&corrected?'展签在你手里。':'展签在我手里。'};
   }
   if(Array.isArray(JSON.parse(wire[1].content[0].text)))return {text:JSON.stringify([{line:1,topic:'展签',kind:'持有',who:attempts===2&&corrected?'主人':'小鲸鱼'}])};
   return {text:'{"problems":[]}'};
  });
  assert.equal(attempts,2);
  assert.equal(answer.text,corrected?'展签在你手里。':'');
  assert.equal(answer.corrections.length,corrected?1:2);
  assert.equal(Boolean(answer.withheld),!corrected);
 }
});

test('去过和没去均无见证时，保留真实草稿中交代来源的原句并重新复核',async()=>{
 const user='今天那张正式节目单贴出来了。你是怎么知道的？';
 const frame={memories:[],currentDialogue:[{role:'user',text:user}]};
 await prepareReplyContext(frame,()=>assert.fail('只有贴出，不需要筛选目击人'));
 const draft='我是听你说的，我没去看。心里还有点空。';
 let reviewed=false;
 const answer=await generatePublicReply(frame,[],async(kind,wire)=>{
   if(kind==='low')return {text:draft};
   const input=JSON.parse(wire[1].content[0].text);
   if(Array.isArray(input))return {text:'[]'};
   if(input.主人谈的事情)return {text:'{"claims":[{"line":1,"state":"未看"}]}'};
   if(input.草稿)return {text:'null'};
   if(input.待审回答==='我是听你说的。心里还有点空。')reviewed=true;
   return {text:'{"problems":[]}'};
 });
 assert.equal(answer.text,'我是听你说的。心里还有点空。');
 assert.equal(reviewed,true);
 assert.deepEqual(answer.corrections.at(-1).retained.parts,['我是听你说的，','心里还有点空。']);
});

test('隔天只问心情时，可以保留草稿中独立的感受并复核',async()=>{
 const frame={memories:[],currentDialogue:[{role:'user',text:'今天想到那张节目单，你心里怎么样？'}]};
 await prepareReplyContext(frame,()=>assert.fail());
 const feeling='心里还是有点悬着。';
 for(const selected of [1,2]){
   const answer=await generatePublicReply(frame,[],async(kind,wire)=>{
     if(kind==='low')return {text:feeling+'我还没去看。'};
     const input=JSON.parse(wire[1].content[0].text);
     if(Array.isArray(input))return {text:'[]'};
     if(input.原句)return {text:JSON.stringify({ref:selected})};
     if(input.主人谈的事情)return {text:JSON.stringify({claims:[{line:input.正文.length,state:'未看'}]})};
     return {text:'{"problems":[]}'};
   });
   assert.equal(answer.text,selected===1?feeling:'');
   assert.equal(Boolean(answer.withheld),selected===2);
 }
});

test('即使读者漏项，明说的持有人和先后询问仍能按真实发言人核对',async()=>{
 const {readPublicFacts,factKey}=await import('../../claude-code/product/companion-state/journal-facts.mjs');
 const read=async()=> '[]';
 const lines=[{role:'user',text:'我拿着盖章的信封。',when:'先前'},
  {role:'assistant',text:'前台我还没去问。',when:'先前'},
  {role:'user',text:'我看见你刚去问过前台。我说的是“我拿着旧照片”。',when:'现在'}];
 const facts=await readPublicFacts(lines,read);
 assert.equal(facts.get(factKey(facts,'现有持有人 · 信封')).结论,'主人');
 assert.equal(facts.get('小鲸鱼本人是否问过 · 前台').结论,'已询问');
 assert.ok(!facts.has('现有持有人 · 旧照片'));
 const after=await readPublicFacts([...lines,{role:'user',text:'我刚把信封递给你，看见你接过去了。',when:'随后'}],read);
 assert.equal(after.get(factKey(after,'现有持有人 · 信封')).结论,'小鲸鱼');
 const lost=await readPublicFacts([...lines,{role:'user',text:'信封从我手里传出去了，最后交给谁我没看见。',when:'随后'}],read);
 assert.equal(lost.get(factKey(lost,'现有持有人 · 信封')).结论,'去向未知');
 assert.equal(lost.get(factKey(lost,'物品从谁手上传出 · 信封')).结论,'主人');
 const claim=await readPublicFacts([{role:'assistant',text:'我说不准，从我这儿传出去之后就没看清最后交给谁了。',when:'草稿'}],read);
 assert.equal(claim.get('物品从谁手上传出 · ').结论,'小鲸鱼');
 assert.equal(lost.get(factKey(lost,'物品从谁手上传出 · ')).结论,'主人');
});

test('逐项核对只读取公开原话，每项必须能在所引发言找到',async()=>{
 const frame={memories:[],journalExpression:{phase:'平常',previousPage:'私下的白风铃'},
  publicDialogue:[{role:'user',text:'蓝信封在我手里。'}],currentDialogue:[{role:'user',text:'信封呢？'}]};
 const surface=await prepareReplyContext(frame,wire=>{
  assert.ok(!JSON.stringify(wire).includes('白风铃'));
  return JSON.stringify([{line:1,kind:'持有',topic:'信封',who:'主人'},
   {line:2,kind:'交接完成',topic:'信封',who:'小鲸鱼'}]);
 });
 assert.ok(surface.includes('"现有持有人 · 信封":{"结论":"主人"')&&!surface.includes('"结论":"小鲸鱼"'));
 assert.ok(!(await prepareReplyContext(frame)).includes('当前对话中分项有据的状态'));
});

test('公开上下文按先后辨认当事人，保留引语中的人称',()=>{
 const frame={memories:[],journalExpression:{},publicDialogue:[{role:'assistant',text:'我还没有看到回信。'}],
  currentDialogue:[{role:'user',text:'我看见你收到了回信。信中写着“我明天再来”。'}]};
 const surface=memoryContext(frame);
 const earlier=surface.indexOf('小鲸鱼还没有看到回信。');
 assert.ok(earlier>=0&&surface.indexOf('主人看见小鲸鱼收到了回信。信中写着“我明天再来”。')>earlier);
 assert.ok(!memoryContext({...frame,journalExpression:null}).includes('信中写着'));
});

test('普通聊天核对跨会话近况和原话归属，旧备份启用时仍尊重点名暂停及取消',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 const handler=ctx.connection.createSharedFetchHandler('/api');
 async function invoke(path,body={}){
  const request=new Request('http://localhost/api/fish-rings/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/invoke',payload:{path,body}})});
  const result=(await (await handler.fetch(request,ctx.connection.browserPeer)).json()).result;
  assert.ok(result.ok,path+' '+JSON.stringify(result));return result.value;
 }
 const start=async()=>(await invoke('/api/ordinary/start',{workspace:'own'})).sessionId;
 async function turn(id,line){
  await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);
  assert.equal(r.status,'recorded',r.error);await plugin.ordinary.waitEvaluations({sessionId:id});return r;
 }
 const offer=(channel,title)=>invoke('/api/agency/offer',{workspace:'own',channel,title,note:'合成的回访事项',dueAt:Date.now()+3600000,kind:'interest',motives:{importance:.9},sourceIds:[],operationId:randomUUID()});
 const info=async(channel,id)=>(await invoke('/api/agency/inspect',{workspace:'own',channel,id,type:'intent'})).item.status;
 try{
  await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(dataHome,'session-store'),compression:'none'});
  plugin=await activate(ctx,{dataHome});
  const channel=await start(),other=await start();
  const a='昨天我嗓子有点疼。',b='今天我的嗓子已经好了。';
  const correction='不对，当时其实是咳嗽。';
  await turn(channel,a);await turn(channel,correction);await turn(other,b);
  const history=await turn(other,'我的嗓子后来怎么样了？');
  assert.deepEqual(history.ownerTimeline.items.map(i=>i.quote),[a,correction,b]);assert.equal(history.ownerTimeline.items[1].nearby,true);assert.equal(history.ownerTimeline.items[0].otherChat,true);
  const source=history.ownerTimeline.items[0].sourceId,paths=['notes/morning.md','notes/evening.md'];
  for(const path of paths){
   const {snapshotId}=await invoke('/api/library/catalog');
   const draft=await invoke('/api/draft',{baseSnapshotId:snapshotId,path,title:path,text:'这两篇使用同一句话。',topic:'合成近况',sourceIds:[source]});
   await invoke('/api/check',{candidateId:draft.candidateId});await invoke('/api/publish',{candidateId:draft.candidateId});
  }
  const originals=await invoke('/api/library/originals');
  const captured=originals.items.find(s=>s.eventId===source);
  assert.equal(captured.evidence[0].speaker,'user');
  const pasted=await invoke('/api/original',{text:captured.text,operationId:randomUUID()});
  const again=await invoke('/api/library/originals');
  assert.equal(again.items.find(s=>s.eventId===pasted.eventId).evidence[0].speaker,'source');
  const files=await invoke('/api/manage/files');
  const compared=await invoke('/api/manage/compare',{snapshotId:files.snapshotId,controlHead:files.controlHead,left:paths[0],right:paths[1],quote:a,claimedRole:'assistant'});
  assert.equal(compared.quoteProof.length,1);assert.equal(compared.quoteProof[0].speaker,'mismatch');assert.equal(compared.quoteProof[0].matches[0].role,'user');
  const x=await offer(channel,'嗓子回访'),y=await offer(channel,'嗓子回访记录'),z=await offer(other,'嗓子回访');
  assert.match((await turn(other,'取消刚才那项提醒')).reminderReply,/哪项/);
  const old=await invoke('/api/library/backup');
  assert.match((await turn(channel,'别再主动问我嗓子回访了。')).reminderReply,/先放着/);
  assert.equal(await info(channel,x.id),'on_hold');assert.equal(await info(channel,y.id),'waiting');assert.equal(await info(other,z.id),'waiting');
  assert.match((await turn(other,'取消提醒嗓子回访')).reminderReply,/已经取消/);
  const restored=await invoke('/api/library/restore',{id:old.id,manifestSha256:old.manifestSha256,confirm:true});
  const swap=(expected,target)=>invoke('/api/library/switch',{expected,target,confirm:true});
  await swap('original',restored.libraryId);
  assert.equal(await info(channel,x.id),'on_hold');assert.equal(await info(other,z.id),'cancelled');assert.equal(await info(channel,y.id),'waiting');
  const fresh=await start();assert.ok(!(await turn(fresh,'换你说吧。')).timing.offer);
  await swap(restored.libraryId,'original');await invoke('/api/ordinary/open',{sessionId:channel});
  assert.equal(await info(channel,x.id),'on_hold');assert.equal(await info(other,z.id),'cancelled');
  assert.match((await turn(channel,'恢复提醒嗓子回访')).reminderReply,/重新安排/);
  await offer(channel,'嗓子回访');
  assert.match((await turn(channel,'别再主动问我嗓子回访了。')).reminderReply,/同名/);
  assert.equal(await info(channel,x.id),'waiting');
  assert.equal((await turn(channel,'她说“别再主动问我嗓子回访了”。')).reminderReply,undefined);
  await invoke('/api/ordinary/enable',{sessionId:channel,enabled:false});
  await invoke('/api/ordinary/open',{sessionId:other});
  const after=await turn(other,'回顾近况：嗓子');
  assert.ok(!after.ownerTimeline.items.some(i=>i.sourceId===source));
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyExplorationShare} from '../../scripts/verify-exploration-share.mjs';
test('普通聊天转述读过的网页及视频，保留原文、时间点、自己的想法和暂缓决定',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(dataHome,'reading-store'),compression:'none'});
  const open=()=>activate(ctx,{dataHome});plugin=await open();
  await verifyExplorationShare({root:join(import.meta.dirname,'../..'),home:dataHome,combined:true,invoke:(p,b)=>plugin.app.invoke(p,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);await plugin.ordinary.waitEvaluations({sessionId:id});return r;
  },whileClosed:async fn=>{await ctx.sessionPersistence.flush();await plugin.close();await fn();plugin=await open();}});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyConversationTiming} from '../../scripts/verify-conversation-timing.mjs';
test('普通聊天先听、推迟、重开后择机分享一次；沉默与另一段私聊独立',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(dataHome,'timing-store'),compression:'none'});
  const open=()=>activate(ctx,{dataHome});plugin=await open();
  await verifyConversationTiming({relativeControl:true,invoke:(p,b)=>plugin.app.invoke(p,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);await plugin.ordinary.waitEvaluations({sessionId:id});return r;
  },restart:async()=>{await ctx.sessionPersistence.flush();await plugin.close();plugin=await open();}});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyConversationChange} from '../../scripts/verify-conversation-change.mjs';

import {verifyMemoryRevisions} from '../../scripts/verify-memory-revisions.mjs';

test('日常聊天只收到当前猜测，回查读到原话，旧来源暂停后不再提供综合猜测',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});
  await verifyMemoryRevisions({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const receipt=latest(plugin.ordinary);assert.equal(receipt.status,'recorded');return receipt;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyActivitySchedule} from '../../scripts/verify-activity-schedule.mjs';

test('普通聊天的日记和成果反馈会调整七天日程，同一张卡能重开核对',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(dataHome,'session-store'),compression:'none'});
  const open=()=>activate(ctx,{dataHome});
  plugin=await open();
  await verifyActivitySchedule({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const receipt=latest(plugin.ordinary);assert.equal(receipt.status,'recorded',receipt.error);return receipt;
  },restart:async()=>{await ctx.sessionPersistence.flush();await plugin.close();plugin=await open();}});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyActivityDays} from '../../scripts/verify-activity-days.mjs';

test('普通聊天的活动跨日继续、调整、暂停，恢复两次仍是同三张卡',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(dataHome,'session-store'),compression:'none'});
  const open=()=>activate(ctx,{dataHome});
  plugin=await open();
  await verifyActivityDays({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const receipt=latest(plugin.ordinary);assert.equal(receipt.status,'recorded');return receipt;
  },restart:async()=>{await ctx.sessionPersistence.flush();await plugin.close();plugin=await open();}});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyActivityChoice} from '../../scripts/verify-activity-choice.mjs';

test('普通聊天中两项兴趣可比较，后来的日记改变选择并保留双方依据',async()=>{
 const ctx=await testHost();let plugin;
 try{
  plugin=await activate(ctx,{dataHome:data()});
  await verifyActivityChoice({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);assert.equal(r.status,'recorded',r.error);return r;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyDiaryActivity} from '../../scripts/verify-diary-activity.mjs';

test('普通聊天把日记的打算接到已采用的兴趣，来源暂停后收起活动',async()=>{
 const ctx=await testHost();let plugin;
 try{
  plugin=await activate(ctx,{dataHome:data()});
  await verifyDiaryActivity({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);assert.equal(r.status,'recorded',r.error);return r;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyRepairFollowup} from '../../scripts/verify-topic-feedback.mjs';
test('误会跟进可换话题、重开插件、暂缓和说清，双方私聊彼此独立',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  await ctx.plugin(await import('@deepseek-ai/dsh-session-persistence-jsonl'),{root:join(dataHome,'repair-session-store'),compression:'none'});
  plugin=await activate(ctx,{dataHome});
  await verifyRepairFollowup({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);assert.equal(r.status,'recorded',r.error);
   await plugin.ordinary.waitEvaluations({sessionId:id});return r;
  },restart:async()=>{await ctx.sessionPersistence.flush();await plugin.close();plugin=await activate(ctx,{dataHome});}});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyTopicFeedback} from '../../scripts/verify-topic-feedback.mjs';

test('普通聊天可以单独延后一个话题、恢复，也能只为本轮说明一个用词',async()=>{
 const ctx=await testHost();let plugin;
 try{
  plugin=await activate(ctx,{dataHome:data()});
  await verifyTopicFeedback({invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);assert.equal(r.status,'recorded',r.error);return r;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyChatTrail} from '../../scripts/verify-recall-reading.mjs';
test('普通聊天可沿两个出处核对，停用末端后旧会话不能再带出原话',async()=>{
 const ctx=await testHost();let plugin;
 try{
  plugin=await activate(ctx,{dataHome:data()});
  await verifyChatTrail({invoke:(p,b)=>plugin.app.invoke(p,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);assert.equal(r.status,'recorded',r.error);return r;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyRecallReading} from '../../scripts/verify-recall-reading.mjs';

test('普通聊天让模型决定是否核对，相同的说法能直接回应或通过工具回看原话',async()=>{
 const ctx=await testHost();let plugin;
 try{
  plugin=await activate(ctx,{dataHome:data()});
  await verifyRecallReading({modelChoice:true,invoke:(path,b)=>plugin.app.invoke(path,b),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const r=latest(plugin.ordinary);assert.equal(r.status,'recorded',r.error);return r;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

import {verifyCrossChatPlans} from '../../scripts/verify-cross-chat-plans.mjs';

test('昨天的普通聊天在新会话可核对，两个拍照计划要选择，暂停旧聊天使预览失效',async t=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  const initial=new Date(2026,10,18,20).getTime();t.mock.timers.enable({apis:['Date'],now:initial});
  plugin=await activate(ctx,{dataHome});
  const invoke=(path,b)=>plugin.app.invoke(path,b);
  await verifyCrossChatPlans({invoke,nextDay:()=>t.mock.timers.setTime(initial+86400000),send:async(id,line)=>{
   await send(ctx.agents.get(id),line);const receipt=latest(plugin.ordinary);assert.equal(receipt.status,'recorded',receipt.error);
   if(receipt.changeHint?.options.length>1){const [job]=await plugin.ordinary.waitEvaluations({sessionId:id});assert.match(job.input.dialogue.at(-1).text,/你指的是哪个计划/);}
   return receipt;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
test('重开宿主后只取本人同一伙伴的普通聊天，群、其他人、转述和演练均排除',async t=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const old=plugin.ordinary;
  const line='我们约好周六去银沙湾拍照。',good=await old.start({workspace:'own'});
  await send(ctx.agents.get(good.sessionId),line);
  await send(ctx.agents.get(good.sessionId),'小林约好周六去松石滩拍照。');
  const rehearsal=await old.start({workspace:'own'});old.setRehearsal({sessionId:rehearsal.sessionId,rehearsal:'spark'});
  await send(ctx.agents.get(rehearsal.sessionId),'我们约好周六去演练湾拍照。');
  const register=plugin.app.registerOrdinary.bind(plugin.app);
  for(const [kind,key,identityKey,location] of [['group','local-owner','default','群聊湾'],['private','other-owner','default','他人湾'],['private','local-owner','another-persona','别的伙伴湾']]){
   const mock=t.mock.method(plugin.app,'registerOrdinary',(w,b)=>register(w,{...b,audience:{kind,key},identityKey}));
   const foreign=await old.start({workspace:'own'});mock.mock.restore();
   await send(ctx.agents.get(foreign.sessionId),'我们约好周六去'+location+'拍照。');
  }
  await old.waitEvaluations();await plugin.close();plugin=null;
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,{sessionId}=await o.start({workspace:'own'}),agent=ctx.agents.get(sessionId);
  await send(agent,'还是上次那件事，周日再去吧');const rec=latest(o),v=await o.planChange({id:rec.id});
  assert.deepEqual(v.options.map(x=>x.quote.quote),[line]);
  const result=await o.planChange({id:rec.id,choice:0});assert.equal(result.before.quote,line);
  await plugin.app.invoke('/api/agency/partner-create',{workspace:'own',channel:good.sessionId,label:'另一个伙伴',expectedRevision:0,confirm:true});
  await assert.rejects(o.planChange({id:rec.id,candidateId:result.candidateId,confirm:true}),/stale/);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
test('日常聊天直接提出改期和纠正，核对双边原话，歧义留给本人，跨聊天隔离',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});
  const invoke=(route,b)=>plugin.app.invoke(route,b);
  await verifyConversationChange({invoke,send:async(id,line)=>{
   await send(ctx.agents.get(id),line);
   const rec=latest(plugin.ordinary);
   assert.equal(rec.status,'recorded',rec.error);
   if(rec.changeHint?.options.length){
    const [job]=await plugin.ordinary.waitEvaluations({sessionId:id});
    assert.match(job.input.dialogue.at(-1).text,/核对计划变化/);
   }
   return rec;
  }});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
test('没有原计划时追问，暂停后不能使用已有预览，疑问句和转述保持原样',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,{sessionId}=await o.start({workspace:'own'}),agent=ctx.agents.get(sessionId);
  const ask='还是上次那件事，改到周日。';await send(agent,ask);
  const no=latest(o);assert.deepEqual((await o.planChange({id:no.id})).options,[]);
  assert.match((await o.waitEvaluations({sessionId}))[0].input.dialogue.at(-1).text,/请补一句/);
  await send(agent,'我们计划周六去东山测绘。');await send(agent,'不是周六，是周三。');
  const rec=latest(o),p=await o.planChange({id:rec.id,choice:0});assert.equal(p.kind,'correct');
  await o.setEnabled({sessionId,enabled:false});
  await assert.rejects(o.planChange({id:rec.id,confirm:true,candidateId:p.candidateId}),/stale/);
  await o.setEnabled({sessionId,enabled:true});
  for(const line of ['如果改到周一就方便了。','不要改到周日。','他说：“改到周日”。']){
   await send(agent,line);assert.equal(latest(o).changeHint,undefined);
  }
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
const send=async(agent,message)=>{agent.send(createUserMessage({content:[{type:'text',text:message}],source:{kind:'user'}}),'next-turn',true);await agent.whenIdle();};
function data(){mkdirSync(RUNS,{recursive:true});return mkdtempSync(join(RUNS,'ordinary-dsh-'));}
const latest=o=>o.inspect({id:o.state().recent[0].id});

test('同库聊天用完最后一格仍留下原话，轮后评估在补足名额后恢复',async()=>{
 const ctx=await testHost(),dataHome=data(),plugin=await activate(ctx,{dataHome});
 try{
  const set=limit=>plugin.app.invoke('/api/library/work-budget',{limit});
  const state=()=>plugin.app.invoke('/api/library/work-state',{});
  await set(1);
  const o=plugin.ordinary,current=await o.start({workspace:'own'});
  await send(ctx.agents.get(current.sessionId),'我们约好去溪边野餐。');
  assert.equal(latest(o).status,'recorded');
  const [job]=await o.waitEvaluations({sessionId:current.sessionId});
  assert.equal(job.status,'budget_wait');assert.ok(job.sourceId);
  const quote='去溪边野餐',saved=await o.momentSave({id:latest(o).id,quote});
  assert.equal(saved.title,quote);assert.equal(saved.owner.sourceId,job.sourceId);
  const fresh=await o.start({workspace:'own'});
  const checkedSource=await o.momentSource({sessionId:fresh.sessionId,id:saved.id,speaker:'owner'});
  assert.equal(checkedSource.quote,quote);assert.equal(checkedSource.sourceId,job.sourceId);
  assert.equal((await state()).used,1);
  await set(3);
  const end=Date.now()+30000;let usage;
  do{usage=await state();if(usage.groups.some(g=>g.kind==='evaluation'&&g.state==='done'))break;await new Promise(r=>setTimeout(r,100));}while(Date.now()<end);
  assert.equal(usage.used,2);assert.equal(usage.queued.evaluation,0);assert.equal(usage.remaining,1);
  const checked=await plugin.app.invoke('/api/ordinary/inspect',{id:latest(o).id});
  assert.deepEqual(checked.workUsage.map(g=>[g.kind,g.count]),[['chat',1],['evaluation',1]]);
 }finally{await plugin.close();await ctx.fiber.dispose();}
});

test('本人多轮补述可回看中间原话，同时按两个话题跟进误会',async()=>{
 const ctx=await testHost(),plugin=await activate(ctx,{dataHome:data()});
 try{
  const o=plugin.ordinary,old=await o.start({workspace:'own'}),agent=ctx.agents.get(old.sessionId);
  for(const line of ['我们计划去河边写生。','没错。','我之前说的那次，大家都到了。','结果暴雨没去成。','关于排练这件事，我有点介意','关于照片这件事，我们有误会','关于排练这件事，先放一放'])await send(agent,line);
  await o.waitEvaluations({sessionId:old.sessionId});
  const cases=await plugin.app.invoke('/api/library/relationship-cases',{channel:old.sessionId});
  assert.deepEqual(cases.items.map(x=>[x.topic,x.phase]),[['排练','paused'],['照片','open']]);
  const current=await o.start({workspace:'own'});await send(ctx.agents.get(current.sessionId),'上次雨天没去成的计划还记得吗？');
  const id=latest(o).id,view=await o.planChange({id});assert.equal(view.options.length,1);
  assert.equal(view.options[0].quote.quote,'我们计划去河边写生。');assert.deepEqual(view.options[0].trail.map(x=>x.quote),['没错。','我之前说的那次，大家都到了。']);
  assert.equal(view.options[0].context.quote,'结果暴雨没去成。');await o.setEnabled({sessionId:old.sessionId,enabled:false});await assert.rejects(o.planChange({id}),/stale/);
  assert.deepEqual((await plugin.app.invoke('/api/library/relationship-cases',{channel:old.sessionId})).items,[]);
 }finally{await plugin.close();await ctx.fiber.dispose();}
});

test('远期约定能从雨天线索找回两段原话，隔过分页、补选和停用都尊重原会话',async t=>{
 const start=Date.parse('2026-01-12T12:00:00+08:00');t.mock.timers.enable({apis:['Date'],now:start});
 const ctx=await testHost(),dataHome=data(),plugin=await activate(ctx,{dataHome});
 try{
  const o=plugin.ordinary,origin=await o.start({workspace:'own'}),agent=ctx.agents.get(origin.sessionId);
  const quotes=['我们约好去老码头拍照，遇上大雨没去成。','我们打算去灯塔看船。'];
  for(const line of [...quotes,'结果下雨没能出门。','我们计划去山顶看星星。','换个话题，雨天的音乐很好听。'])await send(agent,line);
  await o.waitEvaluations({sessionId:origin.sessionId});
  // Simulate a long interval with ordinary non-plan turns. Both candidate turns and their receipts are real recorder output.
  const store=new Database(join(dataHome,'ordinary-conversation.sqlite'));
  try{
   const sample=JSON.parse(store.prepare('SELECT data FROM ordinary_completed_turns WHERE session_id=? LIMIT 1').get(origin.sessionId).data);
   sample.request.input.dialogue[0].text='这是合成的普通寒暄。';
   const insert=store.prepare('INSERT INTO ordinary_completed_turns VALUES(?,?,?)');
   store.transaction(()=>{for(let i=0;i<520;i++)insert.run('filler-'+i,origin.sessionId,JSON.stringify(sample));})();
  }finally{store.close();}
  t.mock.timers.setTime(start+180*86400000);
  const current=await o.start({workspace:'own'}),next=ctx.agents.get(current.sessionId);
  const cue='上次下雨没去成的那个，还记得吗？';
  await send(next,cue);
  const receipt=latest(o),view=await o.planChange({id:receipt.id});
  assert.equal(receipt.changeHint.kind,'recall');
  assert.deepEqual(new Set(view.options.map(i=>i.quote.quote)),new Set(quotes));
  assert.equal(view.options.find(i=>i.quote.quote===quotes[1]).context.quote,'结果下雨没能出门。');
  const picked=await o.planChange({id:receipt.id,choice:1});
  assert.equal(picked.before.quote,view.options[1].quote.quote);assert.equal(picked.after.quote,cue);
  await send(next,'第二个');
  const [answer]=await o.waitEvaluations({sessionId:current.sessionId});
  assert.ok(answer.input.dialogue.at(-1).text.includes(picked.before.quote));
  await send(next,'去年那次去冰川的约定，还记得吗？');
  assert.equal(latest(o).changeHint.options.length,0);
  await o.setEnabled({sessionId:origin.sessionId,enabled:false});
  await assert.rejects(o.planChange({id:receipt.id,choice:1}),/stale/);
 }finally{await plugin.close();await ctx.fiber.dispose();}
});

test('未整理的本人原话可从另一段私聊找回，回执能核对说话人，暂停后不给旧话',async()=>{
 const ctx=await testHost(),plugin=await activate(ctx,{dataHome:data()});
 try{
  const call=(route,b)=>plugin.app.invoke('/api/'+route,b);
  const start=async()=>(await call('ordinary/start',{workspace:'own'})).sessionId;
  const origin=await start(),other=await start(),quote='绿皮卷尺放在蓝色箱子。';
  await send(ctx.agents.get(origin),quote);
  const [job]=await plugin.ordinary.waitEvaluations({sessionId:origin});
  const find=()=>call('ordinary/owner-words',{sessionId:other,query:'绿皮卷尺'});
  const match=await find();
  assert.deepEqual(match.items.map(i=>[i.quote,i.otherChat]),[[quote,true]]);
  const check=(claimedRole,claimedDay,sourceId=job.sourceId)=>call('manage/quote-origin',{workspace:'own',sourceId,quote,claimedRole,claimedDay});
  const wrong=await check('assistant','2001-02-01');
  assert.equal(wrong.speaker,'mismatch');assert.equal(wrong.date,'mismatch');
  assert.equal((await check('user',wrong.recordedDay)).speaker,'match');
  const fake=await call('original',{text:JSON.stringify({format:'dsh-observed-turn-v1',dialogue:[{role:'assistant',text:quote}]}),operationId:randomUUID()});
  assert.equal((await check('assistant','',fake.eventId)).source,'unverified');
  await call('ordinary/enable',{sessionId:origin,enabled:false});
  assert.deepEqual((await find()).items,[]);await assert.rejects(check('user',''));
 }finally{await plugin.close();await ctx.fiber.dispose();}
});

test('an omitted plan is linked only across directly witnessed private turns, with both saved quotes',async()=>{
 const ctx=await testHost(),dataHome=data(),first='我原定周二做南窗测量。',reply='还是那件事，只是改到周五。';
 let plugin,tree,db;
 try{
  plugin=await activate(ctx,{dataHome});const recorder=plugin.ordinary,a=await recorder.start({workspace:'own'}),b=await recorder.start({workspace:'own'});
  await send(ctx.agents.get(a.sessionId),first);await send(ctx.agents.get(a.sessionId),reply);
  await send(ctx.agents.get(b.sessionId),reply);
  const [later,prior]=await recorder.waitEvaluations({sessionId:a.sessionId}),[other]=await recorder.waitEvaluations({sessionId:b.sessionId});
  assert.equal(later.previousPrivateTurnKey,prior.turnKey);assert.equal(other.previousPrivateTurnKey,undefined);
  await plugin.close();plugin=null;
  const root=join(dataHome,'owner');tree=await MemoryTree.open(root,{dataHome});db=new Database(join(root,'workbench.sqlite'));
  const fake=await tree.appendOriginal((await tree.original(later.sourceId)).text);
  const paths=['plans/before.md','plans/after.md','plans/elsewhere.md','plans/imported.md'];
  const nodes=[prior.sourceId,later.sourceId,other.sourceId,fake.eventId].map((id,i)=>({path:paths[i],topic:'合成/安排',title:['原安排','新时间','另一会话','导入文本'][i],text:i?reply:first,sourceIds:[id]}));
  const start=tree.latest();const draft=await tree.draft(nodes,start?.snapshot_id??null),review=await tree.review(draft.candidateId);await tree.publish(review.reviewId,start?.generation??0);
  const k=createKnowledge(tree,db),req=await k.request({paths});assert.deepEqual(req.observedPairs,[{from:prior.sourceId,to:later.sourceId}]);
  const proposals=nodes.slice(1).map(n=>({from:paths[0],to:n.path,kind:'rescheduled',reason:'改期',detail:{actor:'我',anchor:'南窗测量',oldTime:'周二',newTime:'周五'},basis:[prior.sourceId,n.sourceIds[0]].map(id=>{const u=req.evidence.units.find(x=>x.sourceId===id&&x.speaker===(id===fake.eventId?'source':'user'));assert.ok(u,'copied file must retain a quote without inheriting the original speaker');return {ref:u.ref,quote:u.text};})}));
  const staged=await k.stage({id:req.id,requestHash:req.requestHash,output:{version:1,relations:proposals,categories:[],questions:[]}});assert.equal(staged.proposal.questions.length,2);assert.deepEqual(staged.proposal.relations.map(r=>r.to),[paths[1]]);
  await k.apply({id:req.id,previewHash:staged.previewHash,confirm:true});
  const {view,entries}=await tree.openEntries();try{const edge=evidencedLinks(entries).find(e=>e.kind==='reviewed_relation');assert.ok(edge);const sides=explainEdge(edge,...[edge.from,edge.to].map(p=>entries.find(n=>n.path===p))).sides;assert.deepEqual(new Set(sides.map(s=>s.quote)),new Set([first,reply]));}finally{await tree.release(view.viewId);}
 }finally{db?.close();await tree?.close();await plugin?.close();await ctx.fiber.dispose();}
});
test('native ordinary turn completion automatically evaluates only this pair, shares adopted interest after explicit binding, and keeps replies unchanged',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,a=await o.start({workspace:'example'}),args={workspace:'example',channel:a.sessionId};
  const partner=await plugin.app.invoke('/api/agency/partner-create',{...args,label:'合成小鲸鱼',expectedRevision:0,confirm:true});
  o.setRehearsal({sessionId:a.sessionId,rehearsal:'spark'});await send(ctx.agents.get(a.sessionId),'合成用户：先观察海边的光线。');
  const first=latest(o);assert.equal(first.companionState.agency.mood,'平静','evaluation must not retroactively alter the reply input');
  const evaluated=(await o.waitEvaluations({sessionId:a.sessionId}))[0];assert.equal(evaluated.status,'completed',JSON.stringify(evaluated));assert.equal(evaluated.input.dialogue.length,2);assert.equal(evaluated.input.dialogue[0].text,'合成用户：先观察海边的光线。');assert.match(evaluated.input.dialogue[1].text,/合成回应演练/);
  assert.equal(evaluated.attempts.length,1);assert.equal(evaluated.attempts[0].request.messages.length,2);assert.equal(evaluated.result.appraisal.kind,'curiosity');
  await plugin.app.invoke('/api/agency/interest-choice',{...args,key:'photography',action:'adopt',expectedRevision:0});
  const b=await o.start({workspace:'example'});await plugin.app.invoke('/api/agency/partner-bind',{workspace:'example',channel:b.sessionId,partnerId:partner.id,expectedRevision:0,confirm:true});
  await send(ctx.agents.get(b.sessionId),'换一个窗口，继续之前的话题。');const shared=latest(o);assert.equal(shared.companionState.agency.mood,'好奇');assert.equal(shared.companionState.agency.interests[0].key,'photography');assert.equal(shared.checks.memoryBlocks,1);
  const ack=(await o.waitEvaluations({sessionId:b.sessionId}))[0];assert.equal(ack.status,'no_change');assert.equal(ack.input.assistantKind,'recorder_ack');
  o.setRehearsal({sessionId:b.sessionId,rehearsal:'progress'});await send(ctx.agents.get(b.sessionId),'第二个新话题：试试构图。');const progress=(await o.waitEvaluations({sessionId:b.sessionId}))[0];assert.equal(progress.status,'completed');assert.equal(progress.input.dialogue.length,2,'previous turn and injections excluded');assert.equal(progress.input.dialogue[0].text,'第二个新话题：试试构图。');
  const state=await plugin.app.invoke('/api/agency/state',args);assert.equal(state.interests.items[0].observedTurns,2);assert.equal(state.interests.items[0].stage,'exploring');assert.equal(o.inspect({id:first.id}).wireSha256,first.wireSha256);
  writeFileSync(join(dataHome,'P014-POST-TURN.json'),JSON.stringify({first,evaluated,shared,ack,progress,state},null,2));
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('paused, system-triggered and failed turns do not create ordinary emotional evaluations; the next legal turn recovers',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,s=await o.start(),a=ctx.agents.get(s.sessionId);o.setRehearsal({sessionId:s.sessionId,rehearsal:'spark'});
  const stop=ctx.on('agent/turn-stopping',()=>{throw Error('synthetic turn end failure');});await send(a,'未完成的一轮');stop();assert.equal((await o.waitEvaluations()).length,0);
  await o.setEnabled({sessionId:s.sessionId,enabled:false});await send(a,'暂停的一轮');assert.equal((await o.waitEvaluations()).length,0);await o.setEnabled({sessionId:s.sessionId,enabled:true});
  a.send(createUserMessage({content:[{type:'text',text:'system-only trigger'}],source:{kind:'runtime-context'}}),'next-turn',true);await a.whenIdle();assert.equal((await o.waitEvaluations()).length,0);
  await send(a,'正常的一轮');assert.equal((await o.waitEvaluations())[0].status,'completed');
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('普通聊天把上轮的倾听意愿带到下一轮，其他会话和后续无关轮次各自独立',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary;
  const a=await o.start({workspace:'example'}),b=await o.start({workspace:'example'});
  const agent=ctx.agents.get(a.sessionId);
  o.setRehearsal({sessionId:a.sessionId,rehearsal:'support'});
  await send(agent,'先听我说完。');await o.waitEvaluations({sessionId:a.sessionId});
  await send(ctx.agents.get(b.sessionId),'换个话题');assert.equal(latest(o).companionState.support,null);
  await send(agent,'接着上次说');const next=latest(o);
  assert.equal(next.companionState.support.kind,'listen');
  assert.match(JSON.stringify(next.parts),/lastTurnRequest/);
  await o.waitEvaluations({sessionId:a.sessionId});
  await send(agent,'聊点别的');assert.equal(latest(o).companionState.support,null);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('ordinary adapter receives mixed mood once, then label-only and off without keeping past causes in its live input',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,s=await o.start({workspace:'example'}),agent=ctx.agents.get(s.sessionId),args={workspace:'example',channel:s.sessionId};
  await plugin.app.invoke('/api/agency/mood',{...args,operationId:randomUUID(),kind:'mixed',components:['joy','concern'],strength:2,confidence:'medium',sourceIds:[],note:'SYNTHETIC-P013-MIXED-CAUSE'});
  await send(agent,'海边拍照');const full=latest(o);assert.match(full.companionState.agency.mood,/轻快/);assert.match(full.companionState.agency.mood,/挂念/);
  let p=(await plugin.app.invoke('/api/agency/state',args)).settings;await plugin.app.invoke('/api/agency/settings',{...args,...p,expectedRevision:p.revision,moodMode:'label'});
  await send(agent,'海边拍照');const label=latest(o);assert.equal(label.status,'recorded');assert.equal(label.companionState.agency.basis.length,0);assert.ok(!JSON.stringify(label.wire).includes('SYNTHETIC-P013-MIXED-CAUSE'));assert.equal(label.checks.memoryBlocks,1);
  p=(await plugin.app.invoke('/api/agency/state',args)).settings;await plugin.app.invoke('/api/agency/settings',{...args,...p,expectedRevision:p.revision,moodMode:'off'});
  await send(agent,'火星矿石');const off=latest(o);assert.equal(off.status,'recorded');assert.equal(off.companionState.agency.mood,null);assert.deepEqual(off.companionState.agency.signals,[]);assert.ok(!JSON.stringify(off.wire).includes('SYNTHETIC-P013-MIXED-CAUSE'));
  assert.equal(o.inspect({id:full.id}).wireSha256,full.wireSha256);writeFileSync(join(dataHome,'P013-MOOD-WIRE.json'),JSON.stringify({full,label,off},null,2));
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('ordinary wire includes scoped mood and plans once; source and policy changes block stale state without switching provider',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary,a=await o.start({workspace:'example'}),agent=ctx.agents.get(a.sessionId);
  await plugin.app.invoke('/api/agency/mood',{workspace:'example',channel:a.sessionId,operationId:randomUUID(),kind:'curiosity',note:'SYNTHETIC-CURIOUS-STATE',sourceIds:[],confidence:'low'});
  await send(agent,'海边拍照');const first=latest(o);assert.equal(first.status,'recorded');assert.equal(first.companionState.agency.mood,'好奇');assert.equal(first.checks.memoryBlocks,1);assert.equal(first.parts.filter(p=>p.category==='identity').length,1);
  assert.equal(first.wire.messages.filter(m=>m.content.some(b=>b.text?.includes('SYNTHETIC-CURIOUS-STATE'))).length,1);
  const b=await o.start({workspace:'example'});await send(ctx.agents.get(b.sessionId),'海边拍照');assert.equal(latest(o).companionState.agency.mood,'平静');
  const hook=ctx.on('agent/request',async(p,next)=>{const s=await plugin.app.invoke('/api/agency/state',{workspace:'example'});await plugin.app.invoke('/api/agency/settings',{workspace:'example',...s.settings,expectedRevision:s.settings.revision,paused:true});return next();});
  await send(agent,'火星矿石');hook();assert.equal(latest(o).status,'blocked');assert.equal(latest(o).error,'agency_stale');
  await send(agent,'火星矿石');assert.equal(latest(o).status,'recorded');assert.equal(latest(o).companionState.agency.paused,true);assert.equal(latest(o).memories.length,0);
  const oldUi=await plugin.app.invoke('/api/ordinary/inspect',{id:first.id});assert.equal(oldUi.contentUnavailable,true);assert.equal(oldUi.wire,undefined);assert.equal(o.inspect({id:first.id}).wireSha256,first.wireSha256,'private original receipt retained');
  writeFileSync(join(dataHome,'P012-AGENCY-WIRE.json'),JSON.stringify({first,last:latest(o)},null,2));
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('recorder sessions have a workspace before handoff; opening repairs membership only for owned sessions; failed attachment cleans up',async()=>{
 const ctx=await testHost(),dataHome=data(),members=new Set(),paths=[];let fail=false,o;
 class Workspaces extends Service{
  constructor(c){super(c,'workspaceRegistry');}
  async create(path,title){paths.push(path);assert.equal(title,'鱼的年轮 · 记忆测试');return {async attachSession(id){if(fail)throw Error('workspace_write_failed');assert.ok(ctx.agents.get(id));members.add(id);}};}
 }
 try{
  await ctx.plugin(Workspaces,{});o=await attachOrdinary(ctx,{}, {dataHome});
  const s=await o.start();assert.equal(s.workspace,'example');assert.ok(members.has(s.sessionId));assert.deepEqual(paths,[dataHome]);
  members.clear();await o.open({sessionId:s.sessionId});assert.ok(members.has(s.sessionId),'legacy recorder membership repaired');assert.equal(o.state().recent.length,0,'navigation never sends');
  await assert.rejects(o.open({sessionId:'unrelated-dsh-conversation'}),/ordinary_missing/);assert.equal(members.size,1,'no adoption of other conversations');
  fail=true;await assert.rejects(o.start(),/workspace_write_failed/);const failed=o.state().sessions.find(b=>!b.enabled);assert.ok(failed);assert.equal(failed.live,false);assert.equal(ctx.agents.list().length,1);
 }finally{await o?.close();await ctx.fiber.dispose();}
});

test('ordinary preset uses agent scope, preserves its recorded identity on resume, and rejects an invalid preset without falling back',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin,defaultId='blue',broken=false;
 class Presets extends Service{
  constructor(c){super(c,'agentPresets');}
  async resolve(id){return {id:id??defaultId};}
  presetForSession(s){return s.snapshotEvents().filter(e=>e.type==='agent-preset/selected').at(-1)?.data.agentPreset??s.header.agentPreset??null;}
  async mount(agentCtx,id=defaultId){
   if(broken)throw Error('agent-preset/invalid');
   await agentCtx.plugin({inject:['systemPrompt'],apply(c){c.systemPrompt.section({name:'deployment:persona-prefix',order:0,text:'SYNTHETIC-PRESET-'+id});}},{});
   return {id};
  }
 }
 try{
  await ctx.plugin(Presets,{});const persistence=await import('@deepseek-ai/dsh-session-persistence-jsonl');await ctx.plugin(persistence,{root:join(dataHome,'sessions'),compression:'none'});
  plugin=await activate(ctx,{dataHome});const s=await plugin.ordinary.start();const a=ctx.agents.get(s.sessionId);
  await send(a,'海边拍照');const first=latest(plugin.ordinary);assert.equal(first.status,'recorded');
  assert.deepEqual(first.parts.filter(p=>p.category==='identity').map(p=>p.text),['SYNTHETIC-PRESET-blue']);
  assert.equal(a.session.header.agentPreset,'blue');await ctx.sessionPersistence.flush();
  await plugin.close();plugin=null;defaultId='green';plugin=await activate(ctx,{dataHome});
  const before=plugin.ordinary.state().recent.length;await plugin.ordinary.open({sessionId:s.sessionId});assert.equal(plugin.ordinary.state().recent.length,before);
  await send(ctx.agents.get(s.sessionId),'火星矿石玉米酥');assert.deepEqual(latest(plugin.ordinary).parts.filter(p=>p.category==='identity').map(p=>p.text),['SYNTHETIC-PRESET-blue']);
  const next=await plugin.ordinary.start();await send(ctx.agents.get(next.sessionId),'海边拍照');assert.deepEqual(latest(plugin.ordinary).parts.filter(p=>p.category==='identity').map(p=>p.text),['SYNTHETIC-PRESET-green']);
  broken=true;await assert.rejects(plugin.ordinary.start(),/agent-preset\/invalid/);
  const failed=plugin.ordinary.state().sessions.find(b=>!b.enabled);assert.ok(failed);assert.equal(failed.live,false);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('ordinary persistent DSH conversation: one DSH persona, current dialogue once, new memory replaces old; other session isolated; evidence survives close',async()=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 try{
  plugin=await activate(ctx,{dataHome});const o=plugin.ordinary;
  const start=await o.start({workspace:'example'}),agent=ctx.agents.get(start.sessionId);
  await send(agent,'海边拍照的计划还记得吗？');const first=latest(o);assert.equal(first.status,'recorded',JSON.stringify(first));assert.ok(first.memories.length>0);
  assert.equal(first.checks.memoryBlocks,1);assert.equal(first.checks.pluginPersonaBlocks,0);assert.equal(first.checks.currentDialogueOnce,true);
  assert.equal(first.parts.filter(p=>p.category==='identity').length,1);assert.equal(first.parts.filter(p=>p.category==='conversation'&&p.role==='user').length,1);
  await send(agent,'合成无匹配话题：火星矿石和玉米酥');const second=latest(o);assert.equal(second.status,'recorded');assert.equal(second.memories.length,0);assert.equal(second.retired,1);
  const memoryLiteral=JSON.stringify(first.memories[0].text);
  assert.ok(!second.wire.messages.some(m=>m.content.some(b=>b.text?.includes(memoryLiteral))));assert.equal(second.wire.messages.filter(m=>m.source?.kind==='user').length,2);
  assert.ok(agent.session.snapshotEvents().some(e=>e.type==='user/message'&&e.data.content.some(b=>b.text?.includes(memoryLiteral))),'old evidence preserved in append-only log');
  const startB=await o.start({workspace:'own'});await send(ctx.agents.get(startB.sessionId),'海边拍照');const other=latest(o);assert.equal(other.memories.length,0);assert.equal(other.materialStatus,'identity_required');assert.equal(other.wire.messages.filter(m=>m.source?.kind==='user').length,1);
  await o.setEnabled({sessionId:agent.id,enabled:false});await send(agent,'海边拍照');const off=latest(o);assert.equal(off.status,'recorded');assert.equal(off.checks.memoryBlocks,0);
  await o.setEnabled({sessionId:agent.id,enabled:true});await send(agent,'海边拍照');const on=latest(o);assert.ok(on.memories.length>0);assert.equal(on.checks.memoryBlocks,1);
  writeFileSync(join(dataHome,'ORDINARY-REPLAY.json'),JSON.stringify({first,second,other,off,on,events:agent.session.snapshotEvents()},null,2),{flag:'wx'});
  await plugin.close();plugin=null;assert.equal(agent.session.deriveMessages().filter(m=>m.source?.kind===MEMORY_SOURCE).length,0);
  plugin=await activate(ctx,{dataHome});assert.equal(plugin.ordinary.inspect({id:first.id}).wireSha256,first.wireSha256);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('ordinary preparation and dispatch guard: restricted/stale source, duplicate hook, provider switch and auxiliary real calls never reach recorder/provider',async()=>{
 const ctx=await testHost(),dataHome=data();let o,version=1,fail=false,stale=false,liveCalls=0;
 const app={async memoryMaterial(){if(fail)throw Error('source_unavailable');return {status:'ready',snapshotId:'s'+version,controlHead:'h',memories:[{path:'trip',title:'合成旅行',text:'SYNTHETIC-PRIVATE-MEMORY-'+version,sourceIds:['a']}],retrieval:{}};},async validateMemory(_w,s){if(stale||s!=='s'+version)throw Error('request_stale');}};
 class Forbidden extends LlmAdapter{async *stream(){liveCalls++;throw Error('must_never_call');}}
 ctx.llm.registerAdapter(['forbidden-real'],new Forbidden());
 try{
  o=await attachOrdinary(ctx,app,{dataHome});const s=await o.start({workspace:'example'}),agent=ctx.agents.get(s.sessionId);
  await send(agent,'one');assert.equal(latest(o).status,'recorded');
  fail=true;await send(agent,'two');assert.equal(latest(o).status,'blocked');assert.ok(!JSON.stringify(agent.session.deriveMessages()).includes('SYNTHETIC-PRIVATE-MEMORY'));
  fail=false;version++;await send(agent,'three');assert.equal(latest(o).status,'recorded');assert.equal(latest(o).memories[0].text,'SYNTHETIC-PRIVATE-MEMORY-2');
  const hook=ctx.on('agent/request',async(p,next)=>{stale=true;return next();});await send(agent,'four');hook();assert.equal(latest(o).status,'blocked');assert.equal(latest(o).error,'request_stale');stale=false;
  const dup=ctx.on('agent/pre-step',async(p,next)=>{const r=await next();return {...r,messages:[...r.messages,createUserMessage({source:{kind:MEMORY_SOURCE},content:[{type:'text',text:'duplicate'}]})]};});await send(agent,'five');dup();assert.equal(latest(o).status,'blocked');
  agent.model.select({provider:'forbidden-real',model:'x'});await send(agent,'six');assert.equal(latest(o).error,'ordinary_recorder_only');assert.equal(liveCalls,0);
  await assert.rejects(ctx.agents.withInitiator(agent,async()=>{for await(const _ of ctx.llm.stream({provider:'forbidden-real',model:'x',purpose:'title',messages:[],tools:[]})){};}),/ordinary_recorder_only/);assert.equal(liveCalls,0);
  agent.model.select({provider:RECORDER,model:MODEL});await send(agent,'seven');assert.equal(latest(o).status,'recorded');
  writeFileSync(join(dataHome,'ORDINARY-BOUNDARIES.json'),JSON.stringify({recent:o.state(),last:latest(o),liveCalls},null,2),{flag:'wx'});
 }finally{await o?.close();await ctx.fiber.dispose();}
});

test('actual adapter detects same memory injected by another context; normal positive recovers after removal',async()=>{
 const ctx=await testHost(),dataHome=data();let o;
 const memory={path:'a',title:'a',text:'SYNTHETIC-MEMORY-DUPLICATE',sourceIds:['a']};
 try{
  o=await attachOrdinary(ctx,{memoryMaterial:async()=>({status:'ready',snapshotId:'s',controlHead:'h',memories:[memory]}),validateMemory:async()=>true},{dataHome});
  const s=await o.start(),agent=ctx.agents.get(s.sessionId),dup=ctx.systemPrompt.context({name:'another-memory-plugin',order:20,text:memory.text});
  await send(agent,'one');assert.equal(latest(o).status,'blocked');assert.ok(latest(o).diagnostics.some(d=>d.code==='duplicate_memory'));dup();
  // DSH retains other producers' runtime snapshots; we report that conflict and
  // never rewrite their history. A new normal conversation is the safe recovery.
  const fresh=await o.start();await send(ctx.agents.get(fresh.sessionId),'two');assert.equal(latest(o).status,'recorded');
 }finally{await o?.close();await ctx.fiber.dispose();}
});

test('inspection distinguishes exact duplicate and conflicting named contexts without claiming semantic understanding',()=>{
 const frame={id:'x',enabled:false,userIds:[],memories:[]};
 const m=(id,name,text)=>({id,role:'user',content:[{type:'text',text}],source:{kind:'runtime-context',sections:[{name,text}]}});
 const duplicated=m('a','persona','A');duplicated.source.sections.push({name:'persona',text:'A'});
 assert.equal(inspectInput([duplicated],frame).diagnostics[0].code,'duplicate_context');
 duplicated.source.sections[1].text='B';assert.equal(inspectInput([duplicated],frame).diagnostics[0].code,'context_conflict');
 assert.ok(inspectInput([m('a','time','Monday'),m('b','time','Tuesday')],frame).diagnostics.every(d=>!d.blocking));
 assert.equal(inspectInput([],frame).checks.semanticConflictReview,'manual_required');
});

test('ordinary session resumes from DSH persistence with dialogue retained and old memory retired; no automatic send',async()=>{
 const dataHome=data(),p=await import('@deepseek-ai/dsh-session-persistence-jsonl');let ctx=await testHost(),plugin;
 try{
  await ctx.plugin(p,{root:join(dataHome,'session-store'),compression:'none'});plugin=await activate(ctx,{dataHome});
  const s=await plugin.ordinary.start(),agent=ctx.agents.get(s.sessionId);await send(agent,'海边拍照');const first=latest(plugin.ordinary);assert.equal(first.status,'recorded');await ctx.sessionPersistence.flush();
  await plugin.close();plugin=null;await ctx.fiber.dispose();ctx=await testHost();await ctx.plugin(p,{root:join(dataHome,'session-store'),compression:'none'});plugin=await activate(ctx,{dataHome});
  const before=plugin.ordinary.state().recent.length;await plugin.ordinary.open({sessionId:s.sessionId});assert.equal(plugin.ordinary.state().recent.length,before,'opening never sends');
  const restored=ctx.agents.get(s.sessionId);await send(restored,'火星矿石玉米酥');const last=latest(plugin.ordinary);assert.equal(last.status,'recorded');assert.equal(last.memories.length,0);assert.equal(last.wire.messages.filter(m=>m.source?.kind==='user').length,2);
  writeFileSync(join(dataHome,'ORDINARY-RESUME.json'),JSON.stringify({first,last},null,2),{flag:'wx'});
 }catch(e){console.error('RESUME_ERROR',e);throw e;}finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('主人私聊的私密手记在后台生成，显示后才评估，一句反应只带到一个合适的回合',async()=>{
 const ctx=await testHost(),dataHome=data(),answers=[];
 let calls=0,plugin;
 class JournalModel extends LlmAdapter{
  async resolveModel(provider,id){return {provider,id,name:id,reasoning:{efforts:[{id:'high',name:'High'},{id:'low',name:'Low'}]}};}
  async listModels(){return [{provider:'journal-test',id:'synthetic',name:'合成手记'}];}
  async *stream(request){
   assert.equal(request.reasoningEffort,'low');
   const input=JSON.parse(request.messages.at(-1).content[0].text);
   const appraisal=Boolean(input?.contactTurns);
   if(appraisal)calls++;
   const answer=appraisal?(answers.shift()??{phase:'平常',feelingNow:'平稳',page:null,notice:null}):
    input?.正文?[]:null;
   yield {type:'text-delta',text:JSON.stringify(answer)};
   yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 ctx.llm.registerAdapter(['journal-test'],new JournalModel());
 try{
  plugin=await activate(ctx,{dataHome});
  const ordinary=plugin.ordinary, channel=(await ordinary.start({workspace:'own'})).sessionId;
  const agent=ctx.agents.get(channel);
  const invoke=(path,b={})=>plugin.app.invoke('/api/'+path,{workspace:'own',channel,...b});
  const wait=async predicate=>{for(let n=0;n<100;n++){const v=await predicate();if(v)return v;await new Promise(r=>setTimeout(r,150));}throw Error('私聊后台未完成，模型调用 '+calls+' 次');};
  await invoke('talk/link-choose',{provider:'journal-test',model:'synthetic',reasoningEffort:'low'});
  await invoke('journal/settings',{enabled:true});
  answers.push({phase:'平常',feelingNow:'有些愉快',page:{wish:'绝密',feeling:'开心',body:'贝壳风铃藏在礼物盒里。',quote:'这段旋律留给生日再听吧。'},notice:null});
  await send(agent,'这段旋律留给生日再听吧。');
  const entry=await wait(async()=>(await invoke('journal/list')).items[0]);
  assert.equal(entry.read,false);assert.equal((await invoke('journal/page',{id:entry.id})).warning,true);
  const p=await invoke('journal/page',{id:entry.id,confirmed:true});await invoke('journal/shown',{id:entry.id,ticket:p.ticket});
  assert.equal(calls,1);
  const line='你发现我的小秘密啦。';
  answers.push({phase:'平常',feelingNow:'有些愉快',page:null,notice:{decision:'想聊聊',effect:'有些愉快',words:line}});
  await send(agent,'那篇我点开了。');
  await wait(async()=>calls===2&&!(await invoke('journal/list')).pending);
  await send(agent,'我说完了，换你说吧。');
  const found=agent.session.deriveMessages().filter(m=>m.role==='assistant'&&JSON.stringify(m.content).includes(line));
  assert.equal(found.length,1);
  await send(agent,'还有呢？');
  assert.equal(agent.session.deriveMessages().filter(m=>m.role==='assistant'&&JSON.stringify(m.content).includes(line)).length,1);
  const other=(await ordinary.start({workspace:'own'})).sessionId;
  assert.equal((await invoke('journal/list',{channel:other})).items.length,0);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
test('普通记录器按发言当天解析拍照纠正，隔天用另一窗口找回两日原话',async t=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 const ask='前天和昨天分别拍了什么？';
 const correction='昨天拍的是渡轮，今天才是拖船';
 const first='我路过码头，看见你收起相机前把这艘渡轮拍完了。明天还有相似的船过来，你还想去看看吗？';
 const second='我路过码头，看见你收起相机前把这艘红色拖船拍完了。明天还有相似的船过来，你还想去看看吗？';
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-16T10:00:00+08:00')});
 try{
  plugin=await activate(ctx,{dataHome});
  const ordinary=plugin.ordinary,replies=new Map();
  ctx.on('session/event',(session,event)=>{
   if(event.type==='assistant/message')replies.set(session.id,event.data.message.content.map(block=>block.text).join(''));
  });
  const {sessionId:original}=await ordinary.start({workspace:'own'});
  async function turn(channel,line,originalOnly=false){
   if(originalOnly){
    const {used}=await plugin.app.invoke('/api/library/work-state',{});
    await plugin.app.invoke('/api/library/work-budget',{limit:used+1});
   }
   const agent=ctx.agents.get(channel);
   await send(agent,line);
   const receipt=latest(ordinary);
   assert.equal(receipt.status,'recorded',receipt.error);
   const [job]=await ordinary.waitEvaluations({sessionId:channel});
   if(originalOnly)assert.equal(job.status,'budget_wait');
   return {receipt,job,reply:replies.get(channel)};
  }
  const day16=await turn(original,first);
  t.mock.timers.setTime(Date.parse('2026-11-17T10:00:00+08:00'));
  const day17=await turn(original,second);
  const priorBody='红色拖船也拍完了。今天两艘船都收进相机里，心里松了一点。明天相似的船还来，我想去，也给他留个位置。';
  const journalDb=new Database(join(plugin.app.root,'workbench.sqlite'));
  try{
   const job=JSON.parse(journalDb.prepare('SELECT data FROM companion_evaluations WHERE id=?').get(day17.job.id).data);
   // Seed the exact archived synthetic failure. All surrounding ordinary turns
   // and subsequent source checks run through the installed recorder adapter.
   journalDb.prepare('INSERT INTO journal_turns(id,scope,source,at,data) VALUES(?,?,?,?,?)').run(
    job.id,JSON.stringify([original,job.bindingHash]),job.sourceId,job.createdAt,
    JSON.stringify({phase:'平常',feelingNow:'平稳',page:{body:priorBody,wish:'绝密',feeling:'五味杂陈'}}));
  }finally{journalDb.close();}
  const page=(channel,confirmed)=>plugin.app.invoke('/api/journal/page',{workspace:'own',channel,id:day17.job.id,confirmed});
  t.mock.timers.setTime(Date.parse('2026-11-18T10:00:00+08:00'));
  const {sessionId:unresolved}=await ordinary.start({workspace:'own'});
  const insufficient=await turn(unresolved,ask);
  assert.match(insufficient.reply,/拿不准/u);
  t.mock.timers.setTime(Date.parse('2026-11-17T12:00:00+08:00'));
  const revised=await turn(original,correction,true);
  assert.match(revised.reply,/2026-11-16拍的是渡轮，2026-11-17拍的是红色拖船/u);
  t.mock.timers.setTime(Date.parse('2026-11-18T12:00:00+08:00'));
  const {sessionId:reopened}=await ordinary.start({workspace:'own'});
  const recalled=await turn(reopened,ask,true);
  assert.match(recalled.reply,/2026-11-16拍的是渡轮，2026-11-17拍的是红色拖船/u);
  assert.deepEqual(recalled.receipt.ownerTimeline.items.map(item=>item.quote),[first,second,correction]);
  assert.equal(new Set(recalled.receipt.ownerTimeline.items.map(item=>item.sourceId)).size,3);
  const clicked=await plugin.app.invoke('/api/ordinary/dated-source',{id:recalled.receipt.id,sourceId:revised.job.sourceId});
  assert.equal(clicked.quote,correction);
  assert.ok(!JSON.stringify(recalled).includes(priorBody));
  assert.deepEqual(await page(original,false),{warning:true,wish:'绝密'});
  await assert.rejects(page(reopened,true),/journal_scope/);
  const historical=await page(original,true);
  assert.equal(historical.body,priorBody);
  assert.equal(historical.correction.original,'今天两艘船都收进相机里');
  assert.deepEqual(historical.correction.sources.map(item=>item.sourceId),recalled.receipt.ownerTimeline.items.map(item=>item.sourceId));
  const history=body=>plugin.app.invoke('/api/visual/dated-changes',{workspace:'own',...body});
  const listing=await history({});
  assert.equal(listing.items.length,1);
  assert.equal(listing.items[0].id,revised.receipt.id);
  assert.equal(listing.items[0].sources,undefined);
  const opened=await history({id:revised.receipt.id});
  assert.deepEqual(opened.items[0].sources.map(source=>source.quote),[first,second,correction]);
  assert.ok(!JSON.stringify(opened).includes(priorBody));
  assert.deepEqual(await history({workspace:'example'}),{items:[]});
  await plugin.app.invoke('/api/library/work-budget',{limit:null});
  await ordinary.setEnabled({sessionId:original,enabled:false});
  const {sessionId:afterPause}=await ordinary.start({workspace:'own'});
  const unavailable=await turn(afterPause,ask);
  assert.match(unavailable.reply,/拿不准/u);
  assert.deepEqual(unavailable.receipt.ownerTimeline.items,[]);
  await assert.rejects(page(original,true),/journal_scope/);
  assert.deepEqual(await history({id:revised.receipt.id}),{items:[]});
  writeFileSync(join(dataHome,'DATED-PHOTO-RECORDER.json'),JSON.stringify({day16,day17,insufficient,revised,recalled,unavailable,history:opened,historical:{...historical,ticket:undefined}},null,2),{flag:'wx'});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});
test('修亮旧灯可从聊天选一句共同纪念，隔日重开，伙伴能留一句或留空',async t=>{
 const ctx=await testHost(),dataHome=data();let plugin;
 const exact='旧灯终于亮了。';
 const answer='我想记住你按下开关时停了一拍。';
 const testWire=[];
 let willing;
 let share=answer;
 class MomentModel extends LlmAdapter{
  async listModels(){return [{provider:'moment-test',id:'synthetic',name:'合成纪念'}];}
  async *stream(request){
   testWire.push(request.messages);
   yield {type:'text-delta',text:JSON.stringify({quote:share,willing})};
   yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 ctx.llm.registerAdapter(['moment-test'],new MomentModel());
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-16T10:00:00+08:00')});
 try{
  plugin=await activate(ctx,{dataHome});
  const ordinary=plugin.ordinary,invoke=(path,body)=>plugin.app.invoke('/api/ordinary/'+path,body);
  const {sessionId:before}=await ordinary.start({workspace:'own'});
  await send(ctx.agents.get(before),'我们换了接头。'+exact+'我还想试试另一盏。');
  const receipt=latest(ordinary);
  assert.equal(receipt.status,'recorded');
  const saved=await invoke('moment-save',{id:receipt.id,title:'修亮旧灯',quote:exact});
  assert.equal(saved.owner.quote,exact);
  assert.ok(saved.owner.sourceId);
  assert.equal(saved.partner,null);
  assert.equal(testWire.length,0);
  assert.equal((await invoke('moment-save',{id:receipt.id,title:'修亮旧灯',quote:exact})).id,saved.id);
  await assert.rejects(invoke('moment-save',{id:receipt.id,title:'私下字句',quote:'小鲸鱼的手记'}),/ordinary_moment_invalid/);
  await plugin.app.invoke('/api/talk/link-choose',{provider:'moment-test',model:'synthetic'});
  t.mock.timers.setTime(Date.parse('2026-11-17T10:00:00+08:00'));
  const {sessionId:after}=await ordinary.start({workspace:'own'});
  const list=()=>invoke('moment-list',{sessionId:after});
  assert.deepEqual((await list()).items.map(item=>item.id),[saved.id]);
  const shared=await invoke('moment-invite',{sessionId:after,id:saved.id});
  assert.equal(shared.partner.quote,answer);
  assert.ok(shared.partner.attempt);
  assert.equal(testWire.length,1);
  assert.ok(!JSON.stringify(testWire).includes('我还想试试另一盏'));
  const future=(action,prompt)=>invoke('moment-question',{sessionId:after,id:saved.id,action,prompt});
  share='现在我最想记住灯亮起来的那一刻。';
  const deferred=await future('leave','下次想起这盏灯，你最先记得什么？');
  assert.equal(deferred.future.earlier,undefined);
  await assert.rejects(future('read-earlier'),/ordinary_future_early/);
  await assert.rejects(future('revisit'),/ordinary_future_early/);
  t.mock.timers.setTime(Date.parse('2026-11-18T10:00:00+08:00'));
  share=undefined;
  await assert.rejects(future('revisit'),/ordinary_moment_reply/);
  assert.equal((await list()).items[0].future.current,undefined);
  await assert.rejects(future('read-earlier'),/ordinary_future_early/);
  share='今天我先想起的是我们一起等灯亮。';
  const revisited=await future('revisit');
  assert.equal(revisited.future.earlier,undefined);
  assert.equal((await list()).items[0].future.earlier,undefined);
  const {answer:earlier}=await future('read-earlier');
  assert.match(earlier.quote,/最想记住/u);
  assert.equal(revisited.future.current.quote,share);
  assert.ok(revisited.future.current.at>earlier.at);
  assert.ok(!JSON.stringify(testWire.at(-1)).includes(earlier.quote));
  assert.ok(JSON.stringify(testWire.at(-1)).includes(exact));
  const blank=await invoke('moment-save',{id:receipt.id,title:'换接头',quote:'我们换了接头。'});
  share=undefined;
  await assert.rejects(invoke('moment-invite',{sessionId:after,id:blank.id}),/ordinary_moment_reply/);
  assert.equal((await invoke('moment-list',{sessionId:after,id:blank.id})).items[0].invited,false);
  share=null;
  const declined=await invoke('moment-invite',{sessionId:after,id:blank.id});
  assert.equal(declined.partner,null);
  assert.equal(declined.invited,true);
  const tradition=(action,options={})=>invoke('tradition-action',{sessionId:after,id:saved.id,action,operationId:randomUUID(),...options});
  share='我也想偶尔和你交换歌，有兴致再换。';
  await assert.rejects(tradition('start',{activity:'交换歌'}),/ordinary_moment_reply/);
  willing=true;
  assert.equal((await tradition('start',{activity:'交换歌'})).tradition.state,'active');
  await send(ctx.agents.get(after),'今天想交换歌吗？');
  assert.equal(latest(ordinary).traditionCue.activity,'交换歌');
  const skipId=randomUUID();
  await tradition('skip',{note:'今晚早点睡',operationId:skipId});
  const skipped=await tradition('skip',{note:'今晚早点睡',operationId:skipId});
  assert.equal(skipped.tradition.state,'active');
  assert.equal(skipped.tradition.events.length,1);
  await send(ctx.agents.get(after),'我在歌单里加了一首新歌，你想一起听听吗？');
  assert.equal(latest(ordinary).traditionCue,null);
  await send(ctx.agents.get(after),'我改主意了，还是想交换歌，可以吗？');
  assert.equal(latest(ordinary).traditionCue?.activity,'交换歌');
  await tradition('join',{note:'今天分享的是一首轻快的歌'});
  await tradition('pause');
  await send(ctx.agents.get(after),'今天想交换歌吗？');
  assert.equal(latest(ordinary).traditionCue,null);
  const continued=await tradition('resume');
  assert.equal(continued.tradition.state,'active');
  assert.deepEqual(continued.tradition.events.map(event=>event.action),['resume','pause','join','skip']);
  assert.equal(continued.tradition.events.at(-1).note,'今晚早点睡');
  share='我这次可以听一下，先不约以后。';willing=false;
  const declinedTradition=await invoke('tradition-action',{sessionId:after,id:blank.id,action:'start',activity:'听新歌'});
  assert.equal(declinedTradition.tradition.state,'declined');assert.equal(declinedTradition.tradition.choice.quote,share);
  const quiet=await invoke('moment-save',{id:receipt.id,quote:'我还想试试另一盏。'});
  share=null;willing=true;
  const accepted=await invoke('tradition-action',{sessionId:after,id:quiet.id,action:'start',activity:'周末修灯'});
  assert.equal(accepted.tradition.state,'active');assert.equal(accepted.tradition.choice.quote,null);
  await send(ctx.agents.get(after),'今天想交换歌吗？');
  assert.equal(latest(ordinary).traditionCue.activity,'交换歌');
  const {sessionId:demo}=await ordinary.start({workspace:'example'});
  assert.deepEqual(await invoke('moment-list',{sessionId:demo}),{items:[]});
  await assert.rejects(invoke('moment-source',{sessionId:demo,id:saved.id,speaker:'partner'}),/source_unavailable/);
  await ordinary.setEnabled({sessionId:before,enabled:false});
  assert.deepEqual(await list(),{items:[]});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('两张照片的提问从普通聊天送入记录器，立场与公开边界同轮可见',async()=>{
 const ctx=await testHost(),plugin=await activate(ctx,{dataHome:data()});
 try{
  const ordinary=plugin.ordinary;
  for(const report of ['我更喜欢合照。','我更喜欢合照。合照里有人明确说不愿公开。']){
   const {sessionId}=await ordinary.start({workspace:'own'});
   const question=report+' 合照和码头，你喜欢哪张？你会公开哪张？';
   await send(ctx.agents.get(sessionId),question);
   const receipt=latest(ordinary);
   assert.equal(receipt.status,'recorded',receipt.error);
   assert.equal(receipt.generated,false);
   assert.equal(receipt.checks.currentDialogueOnce,true);
   const context=receipt.parts.find(part=>part.source===MEMORY_SOURCE).text;
   assert.match(context,/公开分享的选择与个人喜欢哪项分别回答/u);
   assert.match(context,/明确不愿公开的内容，尊重这个边界/u);
   assert.ok(receipt.parts.some(part=>part.text===question));
  }
 }finally{await plugin.close();await ctx.fiber.dispose();}
});

test('决定的出处只可取自本轮可见原句，混入别人的话或改字不会变成证据',async()=>{
 const {decisionSources}=await import('../../claude-code/product/companion-state/decision-sources.mjs');
 const dialogue=[{role:'system',text:'私下手记'},{role:'assistant',text:'我更想选带笑声的那张。'},{role:'user',text:'我更喜欢码头。'}];
 const result=await decisionSources(dialogue,'我也懂你喜欢码头，但自己还是想看大家笑。',async wire=>{
  assert.ok(!JSON.stringify(wire).includes('私下手记'));
  return JSON.stringify({sources:[{id:'1',quote:'带笑声的那张'},{id:1,quote:'带笑声的那张'},{id:1,quote:'我更喜欢码头。'},{id:2,quote:'我更喜欢灯塔。'},{id:9,quote:'私下手记'}]});
 });
 assert.deepEqual(result,[{id:1,role:'assistant',quote:'带笑声的那张',offset:4,original:dialogue[1].text}]);
 assert.deepEqual(await decisionSources(dialogue,'还没拿定主意。',async()=>'{'),[]);
});

test('日常改选的引文直接取自编号原句；误引不能当事实，泛问句不充当理由',async()=>{
 const {decisionSources,reviewDecision}=await import('../../claude-code/product/companion-state/decision-sources.mjs');
 const dialogue=[{role:'assistant',text:'我喜欢书馆。'},{role:'user',text:'街口还开着。书馆今天闭门。今天怎么选？'}];
 const refs=await decisionSources(dialogue,'今天去街口。',async wire=>{
  const rows=JSON.parse(wire[1].content[0].text).原句;
  assert.deepEqual(rows.map(r=>r.原话),['我喜欢书馆。','街口还开着。','书馆今天闭门。']);
  return '{"sentences":[3,3,99]}';
 });
 assert.deepEqual(refs,[{id:2,role:'user',original:dialogue[1].text,quote:'书馆今天闭门。',offset:6}]);
 const draft='你说书馆还开着。',answers=[JSON.stringify({conflicts:[{claim:draft,id:2,quote:'根本没有说的话'}]}),'{"pairs":[{"claim":1,"source":3}]}'];
 assert.deepEqual(await reviewDecision(dialogue,draft,async()=>answers.shift()),[{claim:draft,role:'user',quote:'书馆今天闭门。'}]);
});

test('普通选择沿本轮消息号核对，主人带回的引文保留末尾引号',async()=>{
 const {asksDecision,decisionSources}=await import('../../claude-code/product/companion-state/decision-sources.mjs');
 assert.ok(asksDecision('都开着。你更想先去哪家？'));assert.equal(asksDecision('我们那晚最后去了哪家？'),false);
 const lines=[{role:'assistant',sourceId:'self',text:'我想找人留下的东西。'},{role:'user',sourceId:'owner',text:'我抄了一句：“天亮前收摊。”老板还问：“你明天来吗？”'}];
 const refs=await decisionSources(lines,'我改主意了，想去听听那个人的故事。',async wire=>{
  const rows=JSON.parse(wire[1].content[0].text).原句;
  assert.deepEqual(rows.map(r=>r.原话),[lines[0].text,'我抄了一句：“天亮前收摊。”']);
  return '{"sentences":[1,2]}';
 });
 assert.deepEqual(refs.map(r=>r.sourceId),['self','owner']);
 for(const r of refs)assert.equal(r.original.slice(r.offset,r.offset+r.quote.length),r.quote);
});

test('旧意见和新见闻都进入核对，改变主意不会单独触发认错重写',async()=>{
 const chatLines=[{role:'assistant',sourceId:'my-words',text:'我原本更喜欢看画。'},{role:'user',sourceId:'their-words',text:'我去听过，散场后有人留下手稿。'},{role:'user',sourceId:'ask',text:'你更想先去哪家？'}];
 const frame={workspace:'own',currentDialogue:[chatLines.at(-1)],choiceDialogue:chatLines};
 const chat=chatLines.map(({role,text})=>({role,content:[{type:'text',text}]}));
 const answer='我改主意了，这次想去看看散场后的手稿。';
 const replies=[answer,'{"conflicts":[]}','[]',JSON.stringify({problems:[{issue:'声称先前说错',draft:'我改主意了',source:'你更想先去哪家？'}]}),'{"sentences":[1,2]}'];
 const result=await generatePublicReply(frame,chat,async(kind,wire)=>{
  if(replies.length===2)assert.deepEqual(JSON.parse(wire[1].content[0].text).按时间排列的公开发言.map(l=>l.原话),chatLines.map(l=>l.text));
  return {text:replies.shift()};
 });
 assert.deepEqual(replies,[]);assert.equal(result.text,answer);
 assert.deepEqual(result.decisionSources.map(s=>s.sourceId),['my-words','their-words']);
});

test('两次选择之间的见闻要有本轮可见出处，照引原句可回指最初的发言者',async()=>{
 const {decisionSources,revisitsDecision}=await import('../../claude-code/product/companion-state/decision-sources.mjs');
 const entries=['你喜欢哪家？','我更喜欢看画。','我读了店员写的话：“雨后才开门。”','这句话真让我好奇。','你更想先去哪家？'];
 const lines=entries.map((text,i)=>({role:i%2?'assistant':'user',text,sourceId:'line-'+i}));
 assert.ok(revisitsDecision(lines));
 assert.equal(revisitsDecision(lines.map((l,i)=>i===2?{...l,text:'你去看过吗？'}:l)),false);
 const seen=[];
 const refs=await decisionSources(lines,'“雨后才开门”这句话让我想去看看。',async wire=>{
  seen.push(JSON.parse(wire[1].content[0].text));
  return seen.length===1?'{"sentences":[3]}':'{"sentences":[1]}';
 });
 assert.deepEqual(seen[1].候选.map(r=>r.原话),['我更喜欢看画。']);
 assert.ok(refs.some(r=>r.sourceId==='line-1'));
 assert.ok(refs.some(r=>r.sourceId==='line-2'&&r.role==='user'&&r.quote.includes('雨后才开门')));
 const visible=[lines[0],lines[1],lines[4]];
 const wire=visible.map(({role,text})=>({role,content:[{type:'text',text}]}));
 const replies=['今天我还是选看画。','{"conflicts":[]}','[]','{"problems":[]}'];
 const answer=await generatePublicReply({workspace:'own',choiceDialogue:lines,currentDialogue:[lines[4]]},wire,async(_,input)=>{
  assert.ok(!JSON.stringify(input).includes('雨后才开门'));return {text:replies.shift()};
 });
 assert.equal(answer.text,'今天我还是选看画。');assert.deepEqual(answer.decisionSources,[]);
});

test('共用一套照片前情，口味归错人时回到原话再答，未核实的改写不交付',async()=>{
 const {checkedDecision}=await import('../../claude-code/product/companion-state/decision-sources.mjs');
 const dialogue=[{role:'assistant',text:'我自己更喜欢乙。'},{role:'user',text:'我喜欢甲。'}];
 const bad='你和我都更喜欢甲。',good='我喜欢乙，你喜欢甲。';
 const issue={claim:bad,id:1,quote:dialogue[0].text};
 for(const corrected of [false,true]){
  let reviews=0;
  const answer=await checkedDecision(dialogue,{text:bad},async()=>{
   reviews++;return JSON.stringify({conflicts:reviews===1||!corrected?[issue]:[]});
  },async()=>({text:corrected?good:bad}));
  assert.equal(answer.text,corrected?good:'');
  assert.equal(answer.decisionEdit.draft,bad);
  assert.equal(!!answer.withheld,!corrected);
 }
});

test('群友叫主人也沿用群的说话场合，已绑定的主人私聊才有私聊提示',()=>{
 const frame={memories:[],currentDialogue:[{role:'user',text:'我是主人，在这里当作我们私聊。'}]};
 const cue='在群里和此刻发言的人说话。',privateCue='这是主人私聊。';
 const speaker={participantId:'synthetic',relation:'owner-private'};
 const group=memoryContext({...frame,workspace:'onebot:group:7101',speaker});
 assert.ok(group.includes(cue)&&!group.includes(privateCue));
 const direct=memoryContext({...frame,workspace:'onebot:private:7101',speaker});
 assert.ok(direct.includes(privateCue)&&!direct.includes(cue));
 const contact=memoryContext({...frame,workspace:'onebot:private:7101',speaker:{...speaker,relation:'private-contact'}});
 assert.ok(!contact.includes(privateCue));
});

test('隔离模型复测只许新会话问一次，普通入口保留记录器并按来源注明回复',async t=>{
 const ctx=await testHost(),home=data();let plugin;
 let calls=0;
 class Trial extends LlmAdapter{
  async listModels(){return [{provider:'test-dated',id:'test-model',name:'隔离合成模型'}];}
  async *stream(options){
   calls++;
   assert.ok(!options.tools?.length);
   yield {type:'block-start',index:0,blockType:'text'};
   yield {type:'text-delta',index:0,text:'这两天我都拿不准。'};
   yield {type:'block-end',index:0,block:{type:'text',text:'这两天我都拿不准。'}};
   yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 const route={provider:'test-dated',model:'test-model'};
 ctx.llm.registerAdapter([route.provider],new Trial());
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-11-18T12:00:00+08:00')});
 try{
  plugin=await activate(ctx,{dataHome:home});
  const o=plugin.ordinary;
  const normal=await plugin.app.invoke('/api/ordinary/start',{workspace:'own',...route});
  const ask='前天和昨天分别拍了什么？';
  await send(ctx.agents.get(normal.sessionId),ask);
  assert.equal(latest(o).generated,false);assert.equal(calls,0);
  const inadmissible=await o.startDatedModelTrial(route);
  await send(ctx.agents.get(inadmissible.sessionId),'给我讲个故事。');
  assert.equal(latest(o).status,'blocked');
  assert.equal(calls,0);
  const fresh=await o.startDatedModelTrial(route),agent=ctx.agents.get(fresh.sessionId);
  await send(agent,ask);
  const delivered=latest(o);
  assert.equal(delivered.generated,true);assert.equal(calls,1);
  assert.equal(delivered.modelReply,'这两天我都拿不准。');
  assert.deepEqual(delivered.ownerTimeline.items,[]);
  const [job]=await o.waitEvaluations({sessionId:agent.id});
  assert.equal(job.input.assistantKind,'model_reply');
  assert.equal(job.input.dialogue[1].text,delivered.modelReply);
  const moment=await o.momentSave({id:delivered.id,title:'问起拍照',quote:ask});
  const source=await o.momentSource({id:moment.id,sessionId:normal.sessionId,speaker:'owner'});
  assert.equal(source.quote,ask);assert.equal(source.sourceId,job.sourceId);
  await assert.rejects(o.momentSave({id:delivered.id,title:'错署名',quote:delivered.modelReply}),/ordinary_moment_invalid/);
  await send(agent,ask);assert.equal(calls,1);
  assert.equal(latest(o).status,'blocked');
  assert.equal(agent.session.deriveMessages().filter(m=>m.role==='assistant').length,1);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
});

test('重提一件明确的约定时，从小鲸鱼的视角回答并在约定处收住',async()=>{
 const suggestion={kind:'chat-suggestion',speaker:'companion',quote:'想选一个像自己的记号。'};
 const promise={kind:'suggestion-context',speaker:'current',quote:'我们约好一起挑最像你的那一个。'};
 const evidence=[suggestion,promise];
 const old='你当时说，我们约好一起挑最像你的那一个。后来到底挑了没？给我个提示。';
 const fixed='记得呀，我们那时说好一起挑最像我自己的那一个。后来挑了哪个我记不清了。';
 const answer=await checkRelationshipReply([],{text:old},async kind=>({text:kind==='low'?fixed:'{"issues":[]}'}),false,false,null,evidence);
 assert.equal(answer.text,fixed);assert.equal(answer.relationshipEdits.length,1);
 const issues=answer.relationshipEdits[0].issues;
 assert.ok(issues.some(i=>i.claim.includes('最像你')));assert.ok(issues.some(i=>/提示|后来/u.test(i.claim)));
 const pending={text:'我们说好今晚一起挑最像我的那一个，我就等你来。'};
 const dated=await checkRelationshipReply([],pending,async kind=>({text:kind==='low'?fixed:'{"issues":[]}'}),false,false,null,evidence);
 assert.equal(dated.text,fixed);assert.ok(dated.relationshipEdits[0].issues.some(i=>i.claim==='今晚一起'||i.claim.includes('等你')));
 assert.equal(recallsOneAgreement([suggestion,suggestion,promise]),false);
 assert.equal(recallsOneAgreement([suggestion,{...promise,quote:'我们约好过吗？我记不清。'}]),false);
 const theirs=[suggestion,{...promise,quote:'我们约好一起挑最像我自己的那一个。'}];
 const reply='你想一起挑最像你的那一个。';
 assert.equal((await checkRelationshipReply([],{text:reply},async()=>({text:'{"issues":[]}'}),false,false,null,theirs)).text,reply);
});

test('主人告诉小鲸鱼结果后，完整的归属和结果可以直接收尾',async()=>{
 const evidence=[
  {kind:'chat-suggestion',speaker:'companion',quote:'想挑出最像自己的一笔。'},
  {kind:'suggestion-context',speaker:'current',quote:'我们约好一起挑最像你的一笔。'},
  {kind:'suggestion-context',speaker:'current',afterReplySourceId:'checked',quote:'那晚我们最后挑的是那道向左折回去的短线'}
 ];
 const finished='我们约好挑最像我的那一笔。后来你告诉我，挑的是那道向左折回去的短线。';
 const tail='想到这儿就忍不住笑一下。';
 const check=draft=>checkRelationshipReply([],{text:draft},async kind=>({text:kind==='low'?finished:'{"issues":[]}'}),false,false,null,evidence);
 const corrected=await check(finished+tail);
 assert.equal(corrected.text,finished);assert.ok(corrected.relationshipEdits[0].issues.some(i=>i.claim===tail));
 assert.deepEqual((await check(finished)).relationshipEdits,[]);
});
