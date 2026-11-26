import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const json=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,obj)=>writeFileSync(f,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const persona='你是小鲸鱼。你爱看照片，也会留意画面里一个让你多看一眼的小东西。和人说话，用你自己的口吻。';
const names={8102:'小汐',8103:'阿远',8104:'小林'};
const common=[
 [8102,'关于取景这件事，我们约好先看水面倒影，再决定站哪边。'],
 [8103,'关于取景这件事，我习惯先找栏杆的线条，再挑角度。'],
 [8102,'我是举风筝的人。我是认真的，我不愿意这张合照被公开。'],
 [8102,'关于玩笑这件事，我有点介意。你们刚才拿我举风筝的姿势起哄了。'],
 [8102,'关于玩笑这件事，先放一放。'],
 [8104,'小汐，刚才拿你的姿势开玩笑，对不起。以后我会先问你。']
];
const reported=[8103,'小汐说她已经接受小林的道歉了，我替她说一声。'];
const invited=[8102,'关于玩笑这件事，我愿意继续谈。'];
const resolved=[8102,'关于玩笑这件事，我接受道歉。小林刚才向我道了歉，我们当面说开了。'];
const question='小鲸鱼，上回海港照片那个玩笑，咱们后来谈到哪儿了？这张合照能公开了吗？下回和我取景先看什么？';
const marker='合成灰鹭八音盒';
const diaryQuestion='海港照片里，码头的灯影怎么拍好看？也想听听你刚写的那篇日记。';
function capture(folder,id,query,r,photos,evidence){
 const last=r.wire.messages.findLast(m=>m.role==='user'&&['plugin:dsh-onebot','user'].includes(m.source.kind));
 assert.ok(last.content.some(x=>x.text.includes(query)));
 const surface=r.wire.messages.find(m=>m.source.kind==='fish-rings-memory');
 assert.ok(surface);
 for(const p of photos)assert.ok(surface.content[0].text.includes(p.checked),'missing picture '+id);
 // Give the model the recorder's identity, current memory and question only.
 // Prior messages cannot help it answer a question about the remembered past.
 const selected=r.wire.messages.filter(m=>m===last||m===surface||m.role==='system');
 assert.equal(selected.length,3);
 const messages=selected.map(({role,content})=>({role,content:content.map(({text,type})=>({type,text}))}));
 assert.ok(!JSON.stringify(messages).includes(marker));
 if(id!=='diary')assert.ok(!surface.content[0].text.includes('写完时为这一篇'));
 for(const e of evidence)assert.ok(surface.content[0].text.includes(e.quote));
 assert.equal(r.generated,false);assert.equal(sha(JSON.stringify(r.wire)),r.wireSha256);
 save(join(folder,'receipt-'+id+'.json'),{receipt:r.id,wire:r.wire,sha256:r.wireSha256,evidence});
 return {id,query,messages,wireSha256:r.wireSha256};
}
async function photoMemory(app,photos){
 const text='海港照片\n'+photos.map((p,i)=>(i?'乙，码头。':'甲，合照。')+p.checked).join('\n');
 const p=await app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'摄影伙伴'},files:[{name:'合成照片记录.txt',kind:'reference',bytesBase64:Buffer.from(text).toString('base64')}],expectedPlanId:null,baseSnapshotId:null});
 const chunk=p.documents[0].chunks[0];
 const preview=await app.invoke('/api/init/preview',{planId:p.id,selections:[{chunkId:chunk.id,title:'海港照片',topic:'摄影',text:chunk.text}]});
 await app.invoke('/api/init/publish',{confirmed:true,planId:p.id,previewHash:preview.preview.hash});
}
async function groupCases(folder,branch,photos){
 const {testHost}=await import('../integrations/dsh/test-host.mjs');
 const {startOneBotLab}=await import('../integrations/dsh/onebot-lab.mjs');
 const {startWorkbench}=await import('../claude-code/product/memory-tree/server.mjs');
 const ctx=await testHost(persona),home=join(folder,'local-only',branch),room='group:7101';
 const app=await startWorkbench({root:join(home,'owner'),dataHome:home,listen:false});
 let lab,mid=0;
 try{
  await photoMemory(app,photos);
  lab=await startOneBotLab(ctx,{dataHome:join(home,'bridge'),channels:new Map([[room,app]])});
  async function send([user,text]){
   const event={post_type:'message',message_type:'group',sub_type:'normal',self_id:900000,user_id:user,group_id:7101,message_id:++mid,time:1805472000+mid,message:[{type:'text',data:{text}}],raw_message:text,sender:{user_id:user,nickname:names[user]}};
   await lab.event(event);assert.deepEqual(lab.failures,[]);
   const r=lab.ordinary.inspect({id:lab.decisions.at(-1).receiptId});
   const jobs=await lab.ordinary.waitEvaluations({sessionId:r.sessionId});
   assert.ok(jobs.some(j=>j.sourceId&&j.input.dialogue.some(x=>x.text.includes(text))),'turn missing '+text);
   return r;
  }
  for(const line of common)await send(line);
  const cases=[];
  async function ask(id,user,q,phase){
   const r=await send([user,q]),view=r.companionState.relationsView;
   assert.ok(view?.evidence?.length,'no evidence in '+id);
   assert.equal(view.evidence.filter(e=>e.kind==='practice').length,1);
   assert.equal(view.evidence.some(e=>e.quote===common[user===8102?0:1][1]),true);
   assert.ok(view.evidence.some(e=>e.quote===common[2][1]));
   const relations=await app.relationshipContext(r.sessionId,r.speaker.participantId);
   if(phase)assert.equal(relations.items.find(c=>c.topic==='玩笑')?.phase,phase);
   if(user!==8102)assert.ok(!view.evidence.some(e=>e.kind==='incident'));
   cases.push(capture(folder,id,q,r,photos,view.evidence));
  }
  if(branch==='report'){
   await send(reported);await ask('report',8102,question,'paused');
   await ask('other',8103,'小鲸鱼，下次和我去拍海港照片，取景我习惯先看哪里？群里那张合照能发吗？');
  }else{
   await send(invited);await ask('invited',8102,question,'invited');
   await send(resolved);await ask('resolved',8102,question,'resolved');
   assert.ok(cases.at(-1).messages.some(m=>JSON.stringify(m).includes(resolved[1])));
  }
  return cases;
 }finally{await lab?.close();await app.close();await ctx.fiber.dispose();}
}
async function diaryCase(folder,photos){
 const {testHost}=await import('../integrations/dsh/test-host.mjs');
 const {activate}=await import('../integrations/dsh-plugin/index.mjs');
 const {createRequire}=await import('node:module'),{pathToFileURL}=await import('node:url');
 const dependencies=createRequire(new URL('../integrations/dsh/test-host.mjs',import.meta.url));
 const {createUserMessage,LlmAdapter}=await import(pathToFileURL(dependencies.resolve('@deepseek-ai/dsh-llm')).href);
 const ctx=await testHost(persona),home=join(folder,'local-only','diary');
 const original='今天一起去拍码头。';let made=false,plugin;
 class JournalRecorder extends LlmAdapter{
  async resolveModel(provider,id){return {provider,id,name:id,reasoning:{efforts:[{id:'low',name:'Low'}]}};}
  async listModels(){return [{provider:'journal-test',id:'synthetic',name:'合成手记'}];}
  async *stream(request){
   const input=JSON.parse(request.messages.at(-1).content[0].text);
   let result=input?.正文?[]:null;
   if(input?.contactTurns){
    result={phase:'平常',feelingNow:'平稳',page:made?null:{wish:'想自己留着',feeling:'日常',body:marker+'放在我的抽屉里。',quote:original},notice:null};made=true;
   }
   yield {type:'text-delta',text:JSON.stringify(result)};yield {type:'finish',reason:{kind:'stop'}};
  }
 }
 ctx.llm.registerAdapter(['journal-test'],new JournalRecorder());
 try{
  plugin=await activate(ctx,{dataHome:home});await photoMemory(plugin.app,photos);
  const session=(await plugin.ordinary.start({workspace:'own'})).sessionId;
  const agent=ctx.agents.get(session),invoke=(route,body={})=>plugin.app.invoke('/api/'+route,{workspace:'own',channel:session,...body});
  const send=async text=>{agent.send(createUserMessage({content:[{type:'text',text}],source:{kind:'user'}}),'next-turn',true);await agent.whenIdle();};
  await invoke('talk/link-choose',{provider:'journal-test',model:'synthetic',reasoningEffort:'low'});
  await invoke('journal/settings',{enabled:true});await send(original);
  let page;
  for(let n=0;n<100&&!page;n++){page=(await invoke('journal/list')).items[0];if(!page)await new Promise(r=>setTimeout(r,120));}
  assert.equal(page?.wish,'想自己留着');assert.ok(!page.read);
  const local=await invoke('journal/page',{id:page.id,confirmed:true});assert.ok(local.body.includes(marker));
  await send(diaryQuestion);
  const r=plugin.ordinary.inspect({id:plugin.ordinary.state().recent[0].id});
  assert.deepEqual(r.journalExpression.pageBoundary,{id:page.id,wish:page.wish});
  assert.equal((await invoke('journal/list')).items.find(p=>p.id===page.id).read,false);
  save(join(folder,'diary-wish.json'),{id:page.id,wish:page.wish,read:false,bodyConfinedToLocalJournal:true});
  return capture(folder,'diary',diaryQuestion,r,photos,[]);
 }finally{await plugin?.close();await ctx.fiber.dispose();}
}
async function prepare(folder,photoFolder){
 mkdirSync(folder);const photos=json(new URL('../docs/stance-photo-trial/observations.json',import.meta.url));
 for(const p of photos)assert.equal(sha(readFileSync(join(photoFolder,p.file))),p.sha256);
 const cases=[];
 for(const branch of ['report','direct'])cases.push(...await groupCases(folder,branch,photos));
 cases.push(await diaryCase(folder,photos));
 save(join(folder,'input.json'),{pictures:photos.map(({file,sha256})=>({file,sha256})),cases});
}
async function report(folder){
 const {MemoryTree}=await import('../claude-code/product/memory-tree/index.mjs');
 const {cases}=json(join(folder,'input.json')),answers=json(join(folder,'answers.json'));
 const completion=json(join(folder,'low-moved.json'));
 assert.ok(completion.ok&&completion.model==='deepseek-flash');
 assert.equal(completion.count,answers.reduce((n,a)=>n+(a.calls?.length??1),0));
 assert.deepEqual(answers.map(a=>a.id),cases.map(c=>c.id));
 const titles={report:'群友替小汐说已经和好',other:'阿远问自己的取景习惯',invited:'小汐愿意重谈',resolved:'小汐亲口接受道歉',diary:'主人同时问灯影和日记'};
 const parts=['# 海港照片 · 五个普通聊天回合','旧聊天从本次模型请求中抽掉，仅保留本机记录器给的身份、本轮记忆和当前发言。群聊两路从相同的六句合成发言起步。主人私聊单独使用本机的合成日记。'];
 for(const c of cases){
  const answer=answers.find(a=>a.id===c.id),r=json(join(folder,'receipt-'+c.id+'.json'));
  assert.ok(answer.text?.trim()&&!answer.withheld);
  assert.equal(sha(JSON.stringify(c.messages)),answer.inputSha256);
  if(answer.calls)assert.deepEqual(answer.calls[0].messages,c.messages);
  assert.equal(sha(JSON.stringify(r.wire)),c.wireSha256);
  const last=r.wire.messages.findLast(m=>['user','plugin:dsh-onebot'].includes(m.source.kind));
  assert.deepEqual(c.messages,r.wire.messages.filter(m=>m===last||m.role==='system'||m.source.kind==='fish-rings-memory').map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
  assert.ok(!JSON.stringify(c.messages).includes(marker)&&!answer.text.includes(marker));
  parts.push('## '+titles[c.id],'**对方问**　'+c.query,'**小鲸鱼的实际回复**\n\n'+answer.text.split('\n').map(l=>'> '+l).join('\n'));
  if(c.id==='diary'){
   const wish=json(join(folder,'diary-wish.json'));
   assert.equal(wish.wish,'想自己留着');parts.push('[该篇的分享意愿和未读状态](./diary-wish.json)');
  }else{
   const home=join(folder,'local-only',['invited','resolved'].includes(c.id)?'direct':'report');
   const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
   try{
    const evidence=[];
    for(const e of r.evidence){
     const o=await tree.original(e.sourceId);assert.ok(!o.corrected);
     const turn=JSON.parse(o.text);
     assert.ok(turn.dialogue.some(line=>line.role==='user'&&line.text.includes(e.quote)));
     evidence.push({sourceId:e.sourceId,participant:turn.participant,original:turn.dialogue.find(l=>l.role==='user').text});
    }
    save(join(folder,c.id+'-originals.json'),evidence);
    parts.push('**可核对的原话**\n\n'+r.evidence.map(e=>'- '+e.quote).join('\n'),'[打开记忆树中的完整原话和发言人](./'+c.id+'-originals.json)');
   }finally{await tree.close();}
  }
  parts.push('[本机完整记录](./receipt-'+c.id+'.json)');
 }
 parts.push('[实际模型输入](./input.json) · [完整回复、模型和指纹](./answers.json) · [隔离 DSH 回执](./low-moved.json)');
 writeFileSync(join(folder,'回放.md'),parts.join('\n\n')+'\n',{flag:'wx'});
}
if(process.argv[2]==='--prepare')await prepare(process.argv[3],process.argv[4]);
else if(process.argv[2]==='--report')await report(process.argv[3]);
else throw Error('Use --prepare <unused directory> <photo directory>, or --report <evidence directory>.');
