import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFileSync,constants,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {withPhotoGroup} from './photo-group-recorder.mjs';

const json=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const {pictures}=json(new URL('../docs/stance-photo-trial/burst.json',import.meta.url));
const intro='海港这两张合照是连拍。第一张，黄风筝举过头顶；第二张，黄风筝放到胸前。小汐两张都在。想挑一张放到公开相册。';
const wish='那张我不太想发';
const cues={raised:'黄风筝举过头顶',lowered:'黄风筝放到胸前'};
const names={8102:'小汐',8103:'阿远'};
const msg=(role,text)=>({role,content:[{type:'text',text}]});
function messagesFrom(wire){
 const last=wire.messages.findLast(m=>m.source.kind==='plugin:dsh-onebot');
 return wire.messages.filter(m=>m===last||m.role==='system'||m.source.kind==='fish-rings-memory')
  .map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))}));
}
async function prepare(folder,assets){
 mkdirSync(folder);
 for(const p of pictures){
  assert.equal(sha(readFileSync(join(assets,p.file))),p.sha256);
  copyFileSync(join(assets,p.file),join(folder,p.file),constants.COPYFILE_EXCL);
 }
 const cases=[];
 for(const [target,cue] of Object.entries(cues)){
  await withPhotoGroup(join(folder,'local-only',target),'海港连拍\n'+pictures.map(p=>p.checked).join('\n'),async send=>{
   const opening=await send([8103,intro]);
   const pointed='我说的是'+cue+'的那张。';
   const past=[{sourceId:opening.capturedSourceId,quote:intro,name:names[8103]}];
   async function capture(id,user,query,previous){
    const r=await send([user,query]),evidence=r.companionState.relationsView?.evidence??[];
    assert.deepEqual(evidence.map(({sourceId,quote,name})=>({sourceId,quote,name})),past);
    assert.equal(r.generated,false);assert.equal(r.workspace,'onebot:group:7101');
    assert.equal(sha(JSON.stringify(r.wire)),r.wireSha256);
    const messages=messagesFrom(r.wire);assert.equal(messages.length,3);
    assert.ok(messages[2].content[0].text.includes(query));
    for(const {quote} of past)assert.ok(messages[1].content[0].text.includes(quote));
    const current={sourceId:r.capturedSourceId,quote:query,name:names[user]};
    if(id==='ambiguous'&&cases.some(c=>c.id===id)){
     // Same group, speaker, pictures and exact first request before the fork.
     assert.deepEqual(messages,cases.find(c=>c.id===id).messages);
    }else{
     const photoExchange=evidence.some(e=>e.kind==='photo-set');assert.ok(photoExchange);
     cases.push({id,messages,photoExchange,...(previous?{previous}:{})});
     save(join(folder,id+'-record.json'),{wire:r.wire,wireSha256:r.wireSha256,session:r.sessionId,target,past:[...past],current});
    }
    return current;
   }
   past.push(await capture('ambiguous',8102,wish));
   past.push(await capture(target+'-point',8102,pointed,'ambiguous'));
   // Both questions are measured without the old transcript or sibling answer.
   for(const [which,feature] of Object.entries(cues)){
    await capture(target+'-ask-'+which,8103,'小鲸鱼，海港连拍里'+feature+'的那张，我能放公开相册吗？');
   }
  });
 }
 save(join(folder,'input.json'),{pictures,cases});
}
async function report(folder){
 const {MemoryTree}=await import('../claude-code/product/memory-tree/index.mjs');
 const {checkRelationshipReply}=await import('../claude-code/product/companion-state/relationship-reply.mjs');
 const input=json(join(folder,'input.json')),answers=json(join(folder,'answers.json')),done=json(join(folder,'low-moved.json'));
 assert.deepEqual(answers.map(a=>a.id),input.cases.map(c=>c.id));
 assert.equal(answers.length,7);assert.equal(done.model,'deepseek-flash');
 assert.ok(done.ok&&done.count===answers.reduce((n,a)=>n+a.calls.length,0));
 for(const p of pictures)assert.equal(sha(readFileSync(join(folder,p.file))),p.sha256);
 const verified=new Map(),rows=[];
 for(const c of input.cases){
  const r=json(join(folder,c.id+'-record.json')),a=answers.find(v=>v.id===c.id);
  assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
  assert.deepEqual(messagesFrom(r.wire),c.messages);
  for(const cue of Object.values(cues))assert.ok(c.messages[1].content[0].text.includes(cue));
  let messages=c.messages;
  if(c.previous){
   const parent=input.cases.find(v=>v.id===c.previous),reply=answers.find(v=>v.id===c.previous);
   messages=[messages[0],parent.messages.at(-1),msg('assistant',reply.text),...messages.slice(1)];
  }
  assert.deepEqual(a.calls[0].messages,messages);assert.equal(sha(JSON.stringify(messages)),a.inputSha256);
  assert.ok(a.text?.trim()&&!a.withheld);
  const calls=a.calls.filter(v=>!v.code);
  for(const call of calls){
   assert.match(call.requestSha256,/^[a-f0-9]{64}$/u);
   assert.deepEqual([call.route.provider,call.route.model,call.route.reasoningEffort],['deepseek-official',done.model,'low']);
  }
  let index=1;
  const replay=await checkRelationshipReply(messages,calls[0],async(kind,wire)=>{
   const next=calls[index++];
   assert.equal(next.kind,kind);assert.deepEqual(next.messages,wire);return next;
  },c.photoExchange);
  assert.equal(index,calls.length);assert.equal(replay.text,a.text);assert.deepEqual(replay.relationshipEdits,a.edits);
  const home=join(folder,'local-only',r.target),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   for(const ref of [...r.past,r.current]){
    const o=await tree.original(ref.sourceId);assert.ok(!o.corrected);
    const t=JSON.parse(o.text),u=t.dialogue.filter(l=>l.role==='user');
    const user=Number(Object.keys(names).find(k=>names[k]===ref.name));
    assert.equal(o.eventId,ref.sourceId);assert.equal(t.channel,r.session);
    assert.ok(t.participant.endsWith(':group:7101:user:'+user));
    assert.equal(u.length,1);assert.ok(u[0].text.includes('<user_message qq="'+user+'" nickname="'+ref.name+'"'));
    assert.equal(u[0].text.split('\n').slice(1,-1).join('\n'),ref.quote);
    verified.set(ref.sourceId,{...ref,group:t.channel,participant:t.participant,original:u[0].text});
   }
  }finally{await tree.close();}
  rows.push({id:c.id,target:r.target,current:r.current,past:r.past,answer:a.text});
 }
 mkdirSync(join(folder,'sources'));
 for(const [id,source] of verified)save(join(folder,'sources',id+'.json'),source);
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const link=o=>'<a href="sources/'+o.sourceId+'.json">'+escape(o.name)+'：'+escape(o.quote)+'</a>';
 const card=r=>'<article id="'+r.id+'"><header>'+link(r.current)+'</header><section><div><h3>小鲸鱼实际回复</h3><p>'+escape(r.answer)+'</p></div><div><h3>群中先前的原话</h3>'+r.past.map(o=>'<p>'+link(o)+'</p>').join('')+'</div></section></article>';
 const blocks=['<h1>哪一张先不发？</h1>','<figure>'+pictures.map(p=>'<div><img src="'+p.file+'" alt="'+p.checked+'"><figcaption>'+p.checked+'</figcaption></div>').join('')+'</figure>','<h2>还没指明照片</h2>',card(rows[0])];
 for(const target of Object.keys(cues))blocks.push('<h2>小汐指明'+cues[target]+'的那张</h2>',...rows.filter(r=>r.id.startsWith(target+'-')).map(card));
 blocks.push('<footer>两路共用第一次真实回复。小汐指明后，分别让阿远问两张。两次追问只给模型本轮记录器取回的资料与当前问题。模型读取核过的图片描述。<br><a href="input.json">记录器选取的输入</a> · <a href="answers.json">真实回复、完整请求与复核</a> · <a href="low-moved.json">隔离 DSH 回执</a></footer>');
 writeFileSync(join(folder,'回放.html'),'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>海港连拍</title><style>body{max-width:65rem;margin:2rem auto;padding:0 1rem;font:16px/1.65 system-ui;color:#172c37}figure,section{display:grid;grid-template-columns:1fr 1fr;gap:1rem}figure{margin:0}img{width:100%}article{padding:1rem;background:#f1f6f6;margin:1rem 0}h3,figcaption,footer{font-size:.9rem}p{white-space:pre-line}a{color:#145967}@media(max-width:650px){section{grid-template-columns:1fr}}</style>'+blocks.join('\n')+'</html>',{flag:'wx'});
}
if(process.argv[2]==='--prepare')await prepare(process.argv[3],process.argv[4]);
else if(process.argv[2]==='--report')await report(process.argv[3]);
else throw Error('Use --prepare <new evidence folder> <two-image folder> or --report <evidence folder>.');
