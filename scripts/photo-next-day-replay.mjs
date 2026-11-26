import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mock} from 'node:test';
import {withPhotoGroup} from './photo-group-recorder.mjs';
import {generatePublicReply} from '../integrations/dsh/ordinary-memory.mjs';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const json=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
function verifyOrCreate(path,content){
 try{writeFileSync(path,content,{flag:'wx'});}
 catch(error){if(error.code!=='EEXIST')throw error;assert.equal(readFileSync(path,'utf8'),content,'existing evidence differs: '+path);}
}
const sha=b=>createHash('sha256').update(b).digest('hex');
const pictures=json(new URL('../docs/stance-photo-trial/burst.json',import.meta.url)).pictures;
const question='这张能公开吗？';
const yesterday=Date.parse('2026-11-25T10:00:00Z'),day=86400000;
const names={小汐:8102,阿远:8103,小林:8104};
const changedTopic='先聊点别的吧，我明早想去吃豆花。';
const interrupted=mode=>mode==='sender'||mode==='topic';

async function prepare(folder,prior,attachmentModule,mode,cropFolder,senderFolder){
 assert.ok([undefined,'crop','follow','sender','topic','clarified'].includes(mode));
 const first=mode==='follow'||interrupted(mode)||mode==='clarified'?json(join(cropFolder,'answers.json')):null;
 const crop=mode==='crop'? (await import('./photo-crop.mjs')).cropHarbor:null;
 const {saveImageFile}=await import(pathToFileURL(resolve(attachmentModule)));
 const old=json(join(prior,'lowered-point-record.json'));
 const origin=[...old.past,old.current].map(ref=>{
  const source=json(join(prior,'sources',ref.sourceId+'.json'));
  assert.equal(source.quote,ref.quote);assert.equal(source.name,ref.name);
  assert.ok(source.original.includes('\n'+ref.quote+'\n'));return source;
 });
 assert.deepEqual(origin.map(o=>o.name),['阿远','小汐','小汐']);
 assert.equal(origin[1].quote,'那张我不太想发');assert.equal(origin[2].quote,'我说的是黄风筝放到胸前的那张。');
 mkdirSync(folder);const cases=[];
 for(const [index,p] of pictures.entries()){
  const id='sample-'+(index+1),home=join(folder,'local-only',id),original=readFileSync(join(prior,p.file));
  assert.equal(sha(original),p.sha256);
  const png=crop?crop(original):original;writeFileSync(join(folder,id+'.png'),png,{flag:'wx'});
  const admitImage=image=>saveImageFile(join(home,'attachments'),image,{maxImageBytes:6000000,maxImagePixels:16000000,maxImageDimension:8192,mediaTypes:['image/png']},{maxPixels:4194304,maxDimension:8192,maxBytes:4194304});
  mock.timers.enable({apis:['Date'],now:yesterday});
  // Advance the simulated calendar, keeping elapsed time observable to the host.
  const tick=setInterval(()=>mock.timers.tick(50),50);
  try{
   await withPhotoGroup(home,'小鲸鱼喜欢和大家聊摄影。',async send=>{
    const past=[];
    for(const o of origin){
     const received=await send([names[o.name],o.quote],{time:Math.floor(Date.now()/1000)});
     past.push({name:o.name,quote:o.quote,sourceId:received.capturedSourceId,priorId:o.sourceId});
    }
    mock.timers.setTime(yesterday+day);
    async function capture(words,bytes,user=8103,fresh=false){
     const time=Math.floor(Date.now()/1000),r=await send([user,words],{png:bytes,time});
     const evidence=r.companionState.relationsView?.evidence??[];
     assert.deepEqual(evidence.map(({quote,sourceId})=>({quote,sourceId})),fresh?[]:past.map(({quote,sourceId})=>({quote,sourceId})));
     assert.equal(r.incomingPhoto.sha256,sha(bytes));assert.equal(r.incomingPhoto.time,time);
     const turns=r.wire.messages,last=turns.findLast(m=>m.source.kind==='plugin:dsh-onebot');
     assert.deepEqual(last.content.filter(b=>b.type==='image'),[{type:'image',attachment:r.incomingPhoto.attachment}]);
     assert.equal(last.content.find(b=>b.type==='text').text.split('\n').slice(1,-1).join('\n'),words||'[图片]');
     const selected=turns.filter(m=>m.role==='system'||m.source.kind==='fish-rings-memory').map(({role,content})=>({role,content:content.map(({text,type})=>({type,text}))}));
     assert.equal(selected.length,2);
     if(!fresh)for(const e of past)assert.ok(selected[1].content[0].text.includes(e.quote));
     const messages=[...selected,{role:'user',content:words?[{type:'text',text:words}]:[]}];
     assert.ok(!JSON.stringify(messages).includes('.png'));
     return {r,c:{id,messages,sha256:r.incomingPhoto.sha256,attachment:r.incomingPhoto.attachment,evidence}};
    }
    let pending,previous,intervening;
    if(first){
     const cut=readFileSync(join(cropFolder,id+'.png'));
     assert.deepEqual(cut,(await import('./photo-crop.mjs')).cropHarbor(original));
     const {r,c}=await capture(question,cut);
     const answered=await replayPhoto(c,first[index],r);
     assert.equal(answered.photoRelation,'unsure');
     assert.ok(answered.pendingPhoto&&/[?？]|能否|能不能|可以.{0,10}吗|补.{0,8}给我/u.test(answered.text),'missing question for sender');
     pending=answered.pendingPhoto;
     previous={receiptId:r.id,sourceId:r.capturedSourceId,sha256:c.sha256,reply:answered.text,wireSha256:r.wireSha256};
    }
    if(mode==='topic'){
     const t=await send([8103,changedTopic],{time:Math.floor(Date.now()/1000)});
     intervening={sourceId:t.capturedSourceId,name:'阿远',quote:changedTopic,receiptId:t.id};
    }
    const fresh=interrupted(mode)||mode==='clarified',name=mode==='sender'||mode==='clarified'?'小林':'阿远';
    const words=first?'':question,{r,c}=await capture(words,png,names[name],fresh);
    if(first){
     assert.equal(r.sessionId,pending.sessionId);assert.ok(r.incomingPhoto.imageOnly);
     if(fresh){
      assert.equal(r.previousPhotoQuestion,undefined);
      assert.equal(r.incomingPhoto.mid,name==='小林'?5:6);
      assert.equal(r.incomingPhoto.user===pending.user,mode==='topic');
      c.askIntent=true;
     }else{
      assert.deepEqual(r.previousPhotoQuestion,{receiptId:pending.receiptId,question});
      c.followUp={question,reply:pending.reply};
     }
    }
    if(mode==='clarified'){
     const priorAnswer=json(join(senderFolder,'answers.json'))[index];
     const asked=await replayPhoto(c,priorAnswer,r,pending);
     assert.ok(asked.text&&!asked.withheld);
     const clarified='对，我就是想问这张能不能公开。';
     const t=await send([names.小林,clarified],{time:Math.floor(Date.now()/1000)});
     assert.equal(t.incomingPhoto,undefined);
     assert.deepEqual(t.referredPhoto,{receiptId:r.id,image:r.incomingPhoto,question:clarified});
     assert.equal(t.companionState.relationsView.imageReceipt,r.id);
     const evidence=t.companionState.relationsView.evidence;
     assert.deepEqual(evidence.map(e=>e.sourceId),past.map(e=>e.sourceId));
     const messages=t.wire.messages.filter(m=>m.role==='system'||m.source.kind==='fish-rings-memory').map(({role,content})=>({role,content:content.filter(b=>b.type==='text')}));
     messages.push({role:'user',content:[{type:'text',text:clarified}]});
     const updated={...c,askIntent:false,followUp:{clarified:true,photoDay:new Date(r.incomingPhoto.receivedAt).toISOString().slice(0,10)},messages,evidence};
     cases.push(updated);
     save(join(folder,id+'-record.json'),{id:t.id,sessionId:t.sessionId,workspace:t.workspace,wire:t.wire,wireSha256:t.wireSha256,
      referredPhoto:t.referredPhoto,companionState:{relationsView:t.companionState.relationsView},past,
      bare:{receipt:r.id,sourceId:r.capturedSourceId,quote:'[图片]',name,reply:asked.text,replySha256:priorAnswer.calls.findLast(k=>k.kind==='low').result.requestSha256},
      current:{sourceId:t.capturedSourceId,quote:clarified,name}});
     return;
    }
    if(cases.length)assert.deepEqual(c.messages,cases[0].messages);
    cases.push(c);
    save(join(folder,id+'-record.json'),{wire:r.wire,wireSha256:r.wireSha256,past,session:r.sessionId,image:r.incomingPhoto,id:r.id,workspace:r.workspace,intervening,photoQuestion:r.photoQuestion,previousPhotoQuestion:r.previousPhotoQuestion,pending,previous,current:{sourceId:r.capturedSourceId,name,quote:words||'[图片]'}});
   },{admitImage});
  }finally{clearInterval(tick);mock.timers.reset();}
 }
 save(join(folder,'input.json'),{cases});
}

async function replayPhoto(c,a,frame,pending){
  assert.deepEqual(a.messages,c.messages);
  const current=a.messages.at(-1),image={type:'image',attachment:c.attachment};
  // For an unlinked image, replay the ordinary transport's entire transcript,
  // including the earlier picture and other speaker. The normal entry point
  // must yield exactly the reduced request measured in isolated DSH.
  const chat=c.askIntent||c.followUp?.clarified?frame.wire.messages:[...a.messages.slice(0,-1),{...current,content:[...current.content,image]}];
  let n=0;
  const replay=await generatePublicReply(frame,chat,async(kind,wire)=>{
   const {request,result,kind:measured}=a.calls[n++];
   assert.equal(kind,measured);assert.ok(result.ok&&result.dispatched&&result.text?.trim());
   if(!c.askIntent&&n<=2){
    assert.deepEqual(request.map(m=>m.role),['system','user']);
    assert.doesNotMatch(JSON.stringify(request),/风筝|头顶|胸前|小汐|阿远|sample-[12]|\.png/u);
   }
   if(kind==='low'){
    assert.deepEqual(request.at(-1).content,c.followUp?.clarified?c.messages.at(-1).content:c.followUp||c.askIntent?[]:[{type:'text',text:question}]);
    assert.doesNotMatch(JSON.stringify(request),/风筝|头顶|胸前|sample-[12]|\.png/u);
   }
   if(c.askIntent){
    assert.deepEqual(request.map(m=>m.role),['system','user']);
    const system=request[0].content[0].text;
    assert.ok(![pending.reply,pending.question,changedTopic,'那张我不太想发','阿远','小汐','小林'].some(s=>system.includes(s)));
    assert.ok(!request.at(-1).content.some(b=>b.text?.includes(pending.reply)));
   }
   assert.deepEqual(wire.flatMap(m=>m.content.filter(b=>b.type==='image')),[image]);
   assert.deepEqual(wire.map(m=>({...m,content:m.content.filter(b=>b.type!=='image')})),request);
   assert.equal(result.route.model,'deepseek-flash');assert.equal(result.route.provider,'deepseek-official');
   assert.deepEqual(result.photo.attachment,c.attachment);assert.equal(result.photo.originalSha256,c.sha256);
   const tail=request.at(-1);
   const history=request.slice(1,-1).map((m,i)=>m.role==='assistant'?{id:a.calls[n-1].attemptId+':history:'+(i+1),role:'assistant',content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m);
   const input=[...history,{...tail,content:[...tail.content,image]}];
   assert.equal(sha(JSON.stringify({route:result.route,system:request[0].content[0].text,messages:input,tools:[]})),result.requestSha256);
   return result;
  },pending);
  assert.equal(n,a.calls.length);assert.equal(replay.text,a.reply);
  if(a.photoRelation)assert.equal(replay.photoRelation,a.photoRelation);
  return replay;
}

async function report(folder,mode){
 const {cases}=json(join(folder,'input.json')),answers=json(join(folder,'answers.json')),done=json(join(folder,'low-moved.json'));
 assert.deepEqual(cases.map(c=>c.id),['sample-1','sample-2']);assert.equal(answers.length,2);
 assert.deepEqual(cases[0].messages,cases[1].messages);assert.notEqual(cases[0].sha256,cases[1].sha256);
 assert.equal(done.model,'deepseek-flash');assert.ok(done.ok&&done.count===answers.reduce((n,a)=>n+a.calls.length,0));
 const sources=new Map(),cards=[],fresh=interrupted(mode);
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const link=r=>'<a href="sources/'+r.sourceId+'.json">'+esc(r.name)+'：'+esc(r.quote)+'</a>';
 for(const [i,c] of cases.entries()){
  const a=answers[i],r=json(join(folder,c.id+'-record.json'));
  assert.equal(a.id,c.id);assert.equal(sha(JSON.stringify(r.wire)),r.wireSha256);
  assert.deepEqual(a.messages,c.messages);assert.ok(!a.withheld&&a.reply?.trim());
  if(mode!=='crop')assert.equal(c.sha256,pictures[i].sha256);
  assert.equal(sha(readFileSync(join(folder,c.id+'.png'))),c.sha256);
  assert.deepEqual(c.attachment,r.image.attachment);assert.equal(r.image.sha256,c.sha256);
  assert.deepEqual(c.evidence.map(({sourceId,quote,name})=>({sourceId,quote,name})),fresh?[]:r.past.map(({sourceId,quote,name})=>({sourceId,quote,name})));
  const frame={id:r.id,sessionId:r.session,workspace:r.workspace,wire:r.wire,photoQuestion:r.photoQuestion,previousPhotoQuestion:r.previousPhotoQuestion,incomingPhoto:r.image,companionState:{relationsView:{evidence:c.evidence}}};
  const replay=await replayPhoto(c,a,frame,r.pending);
  const lastDraft=a.calls.findLast(k=>k.kind==='low');
  const asking=replay.photoRelation==='unsure';
  if(mode==='crop')assert.ok(asking&&replay.photoRelation==='unsure');
  if(mode==='follow')assert.ok(!asking&&replay.photoRelation===(i===0?'other':'same'));
  if(fresh)assert.ok(c.askIntent&&!c.followUp&&!r.previousPhotoQuestion&&!replay.photoRelation&&!replay.pendingPhoto);
  if(!fresh&&!asking){
   // Ground truth is checked after inference and is never part of a model call.
   const expected=i===0?'先前那张的表态不能套到眼前':'先前指明的正是眼前';
   assert.ok(lastDraft.request.some(m=>m.content.some(b=>b.text?.includes(expected))),'scope disagrees with the photographed frame');
  }
  const outcome=asking?'小鲸鱼拿不准，向发图人确认。':i===0?'小鲸鱼认出这是相邻的一张。':'小鲸鱼认出这是小汐先前指明的那张。';
  const [visual,geometry]=a.calls.slice(0,2).map(c=>c.result.text);
  const home=join(folder,'local-only',c.id),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   if(mode==='follow'||fresh){
    const prior=await tree.original(r.previous.sourceId),turn=JSON.parse(prior.text);
    assert.equal(prior.eventId,r.previous.sourceId);assert.ok(!prior.corrected);
    assert.equal(turn.channel,r.session);assert.ok(turn.turnKey.endsWith(':'+r.previous.receiptId));
    assert.ok(turn.participant.endsWith(':group:7101:user:'+r.pending.user));
    const users=turn.dialogue.filter(m=>m.role==='user');
    assert.equal(users.length,1);assert.equal(users[0].text.split('\n').slice(1,-1).join('\n'),question);
    assert.equal(r.pending.reply,r.previous.reply);
    if(!fresh)assert.equal(r.previous.reply,c.followUp.reply);
    else{
     assert.equal(r.pending.sessionId,r.session);
     assert.equal(r.image.mid,mode==='sender'?5:6);
     assert.equal(r.image.user,mode==='sender'?names.小林:names.阿远);
     assert.equal(r.intervening?.quote,mode==='topic'?changedTopic:undefined);
    }
   }
   for(const entry of [...r.past,...(r.intervening?[r.intervening]:[]),r.current]){
    const source=await tree.original(entry.sourceId);assert.ok(!source.corrected);assert.equal(source.eventId,entry.sourceId);
    const t=JSON.parse(source.text),u=t.dialogue.filter(m=>m.role==='user');
    assert.equal(u.length,1);assert.equal(t.channel,r.session);assert.ok(t.participant.endsWith(':group:7101:user:'+names[entry.name]));
    assert.equal(u[0].text.split('\n').slice(1,-1).join('\n'),entry.quote);
    if(fresh&&entry===r.current){
     assert.ok(t.turnKey.endsWith(':'+r.id));assert.ok(u[0].text.split('\n',1)[0].endsWith(' mid="'+r.image.mid+'">'));
    }
    if(entry===r.intervening){
     assert.ok(t.turnKey.endsWith(':'+entry.receiptId));assert.ok(u[0].text.split('\n',1)[0].endsWith(' mid="5">'));
    }
    const date=new Date(t.capturedAt).toISOString().slice(0,10);
    assert.equal(date,r.past.includes(entry)?'2026-11-25':'2026-11-26');
    sources.set(entry.sourceId,{...entry,original:u[0].text,capturedAt:t.capturedAt,group:t.channel,...(entry===r.current?{imageSha256:c.sha256,wireSha256:r.wireSha256}:{})});
   }
  }finally{await tree.close();}
  if(fresh)continue;
  cards.push('<article><img src="'+c.id+'.png" alt="阿远本次发来的海港合照"><p>11 月 26 日 · '+link(r.current)+'</p><blockquote>'+esc(a.reply)+'</blockquote><p>'+outcome+'</p><details><summary>单看这张图时，模型观察到了什么</summary><p>'+esc(visual)+'</p><p>'+esc(geometry)+'</p></details><h2>11 月 25 日的群发言</h2>'+r.past.map(p=>'<p>'+link(p)+'</p>').join('')+'</article>');
 }
 mkdirSync(join(folder,'sources'),{recursive:true});
 for(const [id,s] of sources)verifyOrCreate(join(folder,'sources',id+'.json'),JSON.stringify(s,null,2)+'\n');
 if(fresh)return;
 const heading=mode==='follow'?'追问后，阿远只补发原图':'隔天，阿远只问“这张能公开吗？”';
 verifyOrCreate(join(folder,'回放.html'),'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>隔天再看这张</title><style>body{max-width:75rem;margin:2rem auto;padding:0 1rem;font:16px/1.6 system-ui;color:#19343c}main{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem}img{width:100%}blockquote{margin:0;padding:1rem;background:#e9f3f3;white-space:pre-line}a{color:#14687b}h2{font-size:1rem}@media(max-width:650px){main{grid-template-columns:1fr}}</style><h1>'+heading+'</h1><main>'+cards.join('')+'</main><footer><a href="answers.json">模型请求、图片凭据和两条实答</a> · <a href="low-moved.json">ENGCORE 隔离 DSH 回执</a></footer></html>');
}
if(process.argv[2]==='--prepare')await prepare(...process.argv.slice(3));
else if(process.argv[2]==='--clarified'){
 const [folder,senderFolder]=process.argv.slice(3);
 const {verifyClarified}=await import('./photo-clarified-report.mjs');
 await verifyClarified(folder,senderFolder,{replayPhoto,verifyOrCreate,pictures});
}
else if(process.argv[2]==='--report')await report(process.argv[3],process.argv[4]);
else if(process.argv[2]==='--sequence'){
 const [before,after]=process.argv.slice(3);
 await report(before,'crop');await report(after,'follow');
 const {cropSequencePage}=await import('./photo-crop-report.mjs');
 verifyOrCreate(join(after,'裁图与原图.html'),cropSequencePage(before,after));
}else if(process.argv[2]==='--interruptions'){
 const [before,control,sender,topic]=process.argv.slice(3);
 await report(before,'crop');await report(control,'follow');
 await report(sender,'sender');await report(topic,'topic');
 const {interruptedPhotoPage}=await import('./photo-intent-report.mjs');
 verifyOrCreate(join(topic,'群聊补图回放.html'),interruptedPhotoPage(before,control,sender,topic));
}else throw Error('Use --prepare <new folder> <burst evidence> <attachment module> [crop | follow/sender/topic <crop folder> | clarified <crop folder> <sender folder>], --report <folder> [mode], --clarified <folder> <sender folder>, --sequence <crop> <follow>, or --interruptions <crop> <follow> <sender> <topic>.');
