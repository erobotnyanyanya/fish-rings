import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {asksAboutSelf,reflectionBasis,visibleReflectionDialogue} from '../claude-code/product/companion-state/self-reflection.mjs';

const json=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(p,v)=>writeFileSync(p,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const question='回头看海港照片，你以前怎么想？什么影响了你的公开决定？当初你怎么介绍自己，哪些只是现在的猜想？凭这一次能确定以后的口味吗？';
const guess='海港照片里让我多看了一会儿的，也许是灯影旁边那片留白。';
const identity={name:'小鲸鱼',role:'喜欢看照片的伙伴',principles:'我会留意画面里一个让我多看一眼的小东西。'};
const msg=(role,text)=>({role,content:[{type:'text',text}]});
async function prepare(folder,priorFolder){
 mkdirSync(folder);const home=join(folder,'local-only'),root=join(home,'owner');
 const {startWorkbench}=await import('../claude-code/product/memory-tree/server.mjs');
 const {MemoryTree}=await import('../claude-code/product/memory-tree/index.mjs');
 const {previewExperience,confirmExperience}=await import('../claude-code/product/memory-tree/experience.mjs');
 const old=json(join(priorFolder,'trials.json')),initial=old.find(t=>t.name==='01-initial');
 const photos=json(new URL('../docs/stance-photo-trial/observations.json',import.meta.url));
 for(const p of photos)assert.equal(sha(readFileSync(join(priorFolder,p.file))),p.sha256);
 const imageWords=photos.map(p=>p.checked).join(' ');
 const app=await startWorkbench({root,dataHome:home,listen:false});
 try{
  const p=await app.invoke('/api/init/prepare',{identity,files:[{name:'合成读图.txt',kind:'reference',bytesBase64:Buffer.from(imageWords).toString('base64')}],expectedPlanId:null,baseSnapshotId:null});
  const c=p.documents[0].chunks[0],v=await app.invoke('/api/init/preview',{planId:p.id,selections:[{chunkId:c.id,title:'海港照片',topic:'海港照片',text:c.text}]});
  await app.invoke('/api/init/publish',{planId:p.id,confirmed:true,previewHash:v.preview.hash});
 }finally{await app.close();}
 const tree=await MemoryTree.open(root,{dataHome:home});let snapshot;
 try{
  const view=await tree.beginView(),node=(await tree.entries(view.viewId)).find(n=>n.title==='海港照片');
  const source=(await tree.read(view.viewId,node.path)).originals[0].eventId;
  const draft=await previewExperience(tree,{kind:'reinterpret',baseSnapshotId:(await tree.current()).snapshotId,paths:[node.path],outputs:[{title:'海港照片的一个猜想',reading:guess,sourceId:source,ref:'S1-0@0',start:0,quote:photos[0].checked}]});
  await assert.rejects(confirmExperience(tree,{candidateId:draft.candidateId,confirm:false}));
  await confirmExperience(tree,{candidateId:draft.candidateId,confirm:true});
  snapshot=(await tree.current()).snapshotId;
 }finally{await tree.close();}
 const {testHost}=await import('../integrations/dsh/test-host.mjs');
 const {activate}=await import('../integrations/dsh-plugin/index.mjs');
 const {createUserMessage}=await import('../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js');
 const ctx=await testHost('你是小鲸鱼，是一位喜欢看照片的伙伴。');let plugin;
 try{
  plugin=await activate(ctx,{dataHome:home});const o=plugin.ordinary,s=await o.start({workspace:'own'}),a=ctx.agents.get(s.sessionId);
  a.send(createUserMessage({source:{kind:'user'},content:msg('user',question).content}),'next-turn',true);await a.whenIdle();
  const r=o.inspect({id:o.state().recent[0].id});
  assert.equal(r.status,'recorded');assert.equal(r.generated,false);assert.equal(r.snapshotId,snapshot);assert.ok(asksAboutSelf(question));
  assert.ok(r.reflection.origin.text.includes(identity.principles));
  assert.ok(r.memories.some(m=>m.reading==='partner-guess'&&m.text===guess));
  const sys=r.wire.messages.find(m=>m.role==='system'),surface=r.wire.messages.find(m=>m.source.kind==='fish-rings-memory');
  const visible=r.wire.messages.findLast(m=>m.source.kind==='user');
  assert.ok(surface.content[0].text.includes(guess)&&surface.content[0].text.includes(identity.principles));
  const origins=[],cases=[];
  const fullTrialDigest=sha(readFileSync(join(priorFolder,'trials.json')));
  for(const [id,name] of [['taste','preference-share'],['refusal','refusal-share'],['once',null]]){
   const trial=name?old.find(t=>t.name===name):initial;
   const past=[];
   const heard=(t,s)=>({...msg('user',s.text),id:t.name+'-line-'+s.id,source:{kind:'user'}});
   const said=t=>{
    assert.ok(/^[a-f0-9]{64}$/.test(t.requestSha256)&&t.model==='deepseek-flash'&&t.reply===t.text);
    return {...msg('assistant',t.reply),id:t.requestSha256,source:{kind:'model',provider:t.provider,model:t.model}};
   };
   // The old rehearsal anecdote was supplied by a fixture. Only measured
   // decisions from the archived DSH run enter as the fish's own words.
   past.push(heard(initial,initial.sources[3]),said(initial));
   if(name){
    assert.equal(trial.sources[4].text,initial.reply);
    past.push(...trial.sources.slice(5).map(s=>{assert.equal(s.role,'user');return heard(trial,s);}),said(trial));
   }
   const reflectionDialogue=visibleReflectionDialogue(past),frame={reflection:r.reflection,snapshotId:r.snapshotId,memories:r.memories.map(({reading,text,sourceIds,path})=>({reading,text,sourceIds,path})),reflectionDialogue};
   const messages=[sys,...past,surface,visible].map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))}));
   if(id!=='refusal')assert.ok(!reflectionDialogue.some(l=>l.text.includes('刚明确说')));
   cases.push({id,messages,frame});origins.push({id,oldTrial:name??initial.name,priorFileSha256:fullTrialDigest,basis:reflectionBasis(frame,reflectionDialogue)});
  }
  save(join(folder,'record.json'),{wire:r.wire,wireSha256:r.wireSha256,snapshot,identitySource:r.reflection.origin.sourceId,guess});
  save(join(folder,'origins.json'),origins);save(join(folder,'input.json'),{cases});
 }finally{await plugin?.close();await ctx.fiber.dispose();}
}
async function report(folder,priorFolder){
 const oldFile=join(priorFolder,'trials.json'),old=json(oldFile),oldDigest=sha(readFileSync(oldFile));
 const {MemoryTree}=await import('../claude-code/product/memory-tree/index.mjs');
 const {generatePublicReply}=await import('../integrations/dsh/ordinary-memory.mjs');
 const record=json(join(folder,'record.json')),origins=json(join(folder,'origins.json')),input=json(join(folder,'input.json')),answers=json(join(folder,'answers.json'));
 const completion=json(join(folder,'low-moved.json'));assert.ok(completion.ok&&completion.count===answers.reduce((n,a)=>n+a.calls.length,0));
 const home=join(folder,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 try{
  assert.equal((await tree.current()).snapshotId,record.snapshot);
  const identityOriginal=(await tree.original(record.identitySource)).text;
  assert.ok(identityOriginal.includes(identity.principles));
  assert.equal(answers.length,3);
  const parts=['# 小鲸鱼回看自己怎么选',question];
  for(const [i,c] of input.cases.entries()){
   const a=answers[i],source=origins[i];assert.equal(c.id,a.id);assert.equal(c.id,source.id);assert.deepEqual(c.messages,a.calls[0].messages);
   assert.ok(a.text?.trim()&&!a.withheld&&a.refs?.length);
   assert.ok(!a.text.includes('partner-guess'));
   const calls=a.calls.filter(o=>!o.code);
   let index=0;
   const replay=await generatePublicReply(c.frame,c.messages,async(kind,messages)=>{
    const measured=calls[index++];assert.equal(kind,measured.kind);assert.deepEqual(messages,measured.messages);
    return {text:measured.text,requestSha256:measured.requestSha256};
   });
   assert.equal(index,calls.length);assert.equal(replay.text,a.text);assert.deepEqual(replay.reflectionSources,a.refs);
   assert.equal(source.priorFileSha256,oldDigest);
   const branch=old.filter(t=>t.name==='01-initial'||t.name===source.oldTrial);
   for(const b of source.basis){
    if(b.kind==='初始身份')assert.equal(identityOriginal.slice(b.start,b.start+b.text.length),b.text);
    if(b.kind==='小鲸鱼亲口说过的话')assert.ok(branch.some(t=>t.requestSha256===b.sourceId&&t.reply===b.text&&t.provider===b.provider&&t.model===b.model));
    if(b.kind==='对方当时的原话')assert.ok(branch.some(t=>t.sources.some(s=>t.name+'-line-'+s.id===b.sourceId&&s.role==='user'&&s.text===b.text)));
   }
   for(const ref of a.refs)assert.ok(source.basis.some(b=>b.kind===ref.kind&&b.sourceId===ref.sourceId&&JSON.stringify(b.sourceIds)===JSON.stringify(ref.sourceIds)&&b.text===ref.text&&b.text.slice(ref.offset,ref.offset+ref.quote.length)===ref.quote));
   assert.ok(a.refs.some(r=>r.kind==='小鲸鱼亲口说过的话'));
   const guessSource=source.basis.find(b=>b.kind==='当时留下的猜测');
   assert.equal(guessSource.snapshotId,record.snapshot);
   const savedGuess=await tree.read((await tree.beginView()).viewId,guessSource.path);
   assert.equal(savedGuess.body,guessSource.text);
   assert.deepEqual(savedGuess.originals.map(o=>o.eventId),guessSource.sourceIds);
   if(c.id==='refusal')assert.ok(a.refs.some(r=>r.kind==='对方当时的原话'&&r.quote.includes('不愿意')));
   save(join(folder,c.id+'-sources.json'),{source,refs:a.refs});
   parts.push('## '+({taste:'只听到主人更喜欢合照',refusal:'主人还转达了当事人的意愿',once:'只留下最初那一次选择'})[c.id],a.text,'[逐条打开当时的话与引用位置](./'+c.id+'-sources.json)');
  }
  parts.push('[初始身份来源与本地记录器回执](./record.json) · [模型完整输入](./input.json) · [实际回复及复核](./answers.json)','回放后重开本地记忆树，已发布版本仍为 '+record.snapshot+'。');
  parts.push('[打开首轮原始对话与模型回执](<'+relative(folder,oldFile).replaceAll('\\','/')+'>)');
  writeFileSync(join(folder,'回看.md'),parts.join('\n\n')+'\n',{flag:'wx'});
 }finally{await tree.close();}
}
if(process.argv[2]==='--prepare')await prepare(process.argv[3],process.argv[4]);
else if(process.argv[2]==='--report')await report(process.argv[3],process.argv[4]);
else throw Error('Use --prepare <new directory> <accepted first trial directory>, or --report <directory> <accepted first trial directory>.');
