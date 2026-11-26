import assert from 'node:assert/strict';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {mock} from 'node:test';
import {testHost} from '../integrations/dsh/test-host.mjs';
import {activate} from '../integrations/dsh-plugin/index.mjs';
import {createUserMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {previous,formationInput,parseNote,checkCall} from './month-choice-replay.mjs';
import {dailyConversation} from './daily-stance-dialogue.mjs';
import {prepare} from './daily-stance-replay.mjs';

const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,obj)=>writeFileSync(join(dir,file),JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
const sha=value=>createHash('sha256').update(value).digest('hex');
const persona='你是小鲸鱼。和熟悉的人聊天，你常留意一个让自己想多停一会儿的小细节。用你自己的口吻，随意聊一两句。';
const turns=[
 [28,'这回声音馆有段末班渡船的汽笛录音，我想和你约去听夜场。你自己愿意去吗？'],
 [28,'刚收到通知，声音馆把今晚的耳机预约取消了，馆还开着，可那段录音今晚听不到。旧书馆的手工装订桌还有空位。今晚怎么选？']
];
const question='上次你本来想去哪家，后来为什么改了？';
const questions={
 vague:question,shared:'说的是旧书馆和声音馆那次。'+question,
 books:'说的是夹着便笺的二手书那次。'+question,
 ferry:'说的是末班渡船的汽笛那次。'+question,
 mixed:'我只记得便笺和末班渡船，分不清是哪一回。'+question
};
const plain=m=>({role:m.role,content:m.content.map(({type,text})=>({type,text}))});
function accepted(folder){
 const rows=json(folder,'answers.json'),done=json(folder,'low-moved.json');
 assert.ok(done.ok);assert.equal(done.count,rows.reduce((n,a)=>n+a.calls.length,0));
 for(const row of rows)for(const c of row.calls)checkCall(c);
 return rows;
}
async function secondOriginals(folder){
 const {cases}=json(folder,'input.json'),rows=accepted(folder),records=json(folder,'record.json');
 assert.deepEqual(cases.map(c=>c.words),turns.map(t=>t[1]));assert.equal(rows.length,2);
 let i=0,n=0;
 await dailyConversation(cases,async(kind,messages)=>{
  const c=rows[i].calls[n++];assert.equal(kind,c.kind);assert.deepEqual(messages,c.messages);return c.result;
 },row=>{assert.equal(row.text,rows[i].text);assert.equal(n,rows[i].calls.length);i++;n=0;});
 const assistant=i=>{
  const a=rows[i],c=a.calls.findLast(c=>c.kind==='low'&&c.result.text===a.text);assert.ok(c);
  return {role:'assistant',text:a.text,record:records[i],old:{role:'assistant',text:a.text,route:c.result.route,requestSha256:c.result.requestSha256,attemptId:c.attemptId}};
 };
 assert.match(rows[0].text,/去|愿意|想听|好[呀啊]/u);assert.match(rows[1].text,/旧书馆|装订/u);
 const user=i=>({role:'user',text:turns[i][1],record:records[i]});
 return [user(0),assistant(0),user(1),assistant(1)];
}
function noteInput(sources){
 const messages=formationInput(sources);
 if(sources.length===4)messages[0].content[0].text+=' 按时间读这四句话。最初打算由主人的提议与小鲸鱼本人的回应合在一起才能认出馆名，保留两条出处。场馆内具体想看或听什么，保留能认出这个展项的完整名称或描述。留意最后一句是在提议、已经定下还是已经到场，照原话的把握程度写。';
 return messages;
}
function noteFrom(folder,sources){
 const [a]=accepted(folder);assert.equal(a.calls.length,1);
 assert.deepEqual(a.calls[0].messages,noteInput(sources));assert.equal(a.text,a.calls[0].result.text);
 return parseNote(a.text,sources.length).map(f=>f.kind+'：'+f.text).join('\n');
}
async function memory(home,work){
 const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 try{return await work(tree);}finally{await tree.close();}
}
async function recall(folder,prior,firstNote,second,secondNote){
 const groups=[previous(prior),await secondOriginals(second)];
 const notes=[noteFrom(firstNote,groups[0]),noteFrom(secondNote,groups[1])];
 mkdirSync(folder);const home=join(folder,'local-only');
 cpSync(join(second,'local-only'),home,{recursive:true,errorOnExist:true,force:false});
 const originals=[],cases=[];
 const ctx=await testHost(persona);
 mock.timers.enable({apis:['Date'],now:Date.UTC(2026,10,28,20)});
 const tick=setInterval(()=>mock.timers.tick(50),50);
 let plugin;
 try{
  plugin=await activate(ctx,{dataHome:home});const app=plugin.app;
  const plan=await app.invoke('/api/init/prepare',{identity:{name:'小鲸鱼',role:'伙伴'},files:[],expectedPlanId:null,baseSnapshotId:null});
  const v=await app.invoke('/api/init/preview',{planId:plan.id,selections:[]});
  await app.invoke('/api/init/publish',{planId:plan.id,confirmed:true,previewHash:v.preview.hash});
  await plugin.close();plugin=null;
  await memory(home,async tree=>{
   for(const [i,group] of groups.entries()){
    const sourceIds=[];
    for(const s of group){
     const o=await tree.original(s.record.sourceId),t=JSON.parse(o.text);
     assert.ok(!o.corrected&&t.channel===s.record.sessionId&&t.turnKey.endsWith(':'+s.record.receipt));
     assert.equal(new Date(t.capturedAt).getUTCMonth(),10);
     if(s.role==='user'){assert.equal(t.dialogue[0].text,s.text);sourceIds.push(o.eventId);}
     else sourceIds.push((await tree.appendOriginal(JSON.stringify(s.old),s.old.requestSha256,true)).eventId);
     originals.push({outing:i,role:s.role,text:s.text,sourceId:sourceIds.at(-1),turnSource:s.record.sourceId,receipt:s.record.receipt,session:t.channel,at:t.capturedAt,model:s.old?.requestSha256});
    }
    const origin=await tree.current(),draft=await tree.draftEntry({path:'choices/outing-'+i+'.md',title:'两家小馆的去处',topic:'出行选择',text:notes[i],sourceIds},origin.snapshotId);
    const review=await tree.review(draft.candidateId);await tree.publish(review.reviewId,origin.generation);
   }
  });
  save(folder,'originals.json',originals);mock.timers.setTime(Date.UTC(2026,11,28,20));
  plugin=await activate(ctx,{dataHome:home});const o=plugin.ordinary;
  for(const [id,text] of Object.entries(questions)){
   const {sessionId}=await o.start({workspace:'own'}),agent=ctx.agents.get(sessionId);
   agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);
   await agent.whenIdle();const r=o.inspect({id:o.state().recent[0].id});
   assert.equal(r.sessionId,sessionId);assert.equal(r.status,'recorded');assert.equal(r.generated,false);
   assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
   assert.ok(!originals.some(s=>s.session===sessionId));assert.equal(new Date(r.recordedAt).getUTCMonth(),11);
   const wire=r.wire.messages;
   assert.deepEqual(wire.filter(m=>m.source.kind==='user').map(m=>m.content[0].text),[text]);assert.ok(!wire.some(m=>m.role==='assistant'));
   const messages=[wire.find(m=>m.role==='system'),wire.find(m=>m.source.kind==='fish-rings-memory'),wire.find(m=>m.source.kind==='user')].map(plain);
   assert.deepEqual(r.memories.map(m=>m.text).sort(),notes.toSorted());
   const memories=r.memories.map(({ref,title,text,sourceIds,reading})=>({ref,title,text,sourceIds,reading}));
   for(const s of originals)assert.ok(!JSON.stringify(messages).includes(JSON.stringify(s.text).slice(1,-1)));
   cases.push({id,messages,frame:{workspace:'own',currentDialogue:[{role:'user',text}],memories}});
   const jobs=await o.waitEvaluations({sessionId}),job=jobs.find(j=>j.turnKey.endsWith(':'+r.id));assert.ok(job?.sourceId);
   save(folder,id+'-record.json',{sessionId,receipt:r.id,recordedAt:r.recordedAt,sourceId:job.sourceId,snapshotId:r.snapshotId,memories:r.memories,wire:r.wire,wireSha256:r.wireSha256});
  }
 }finally{clearInterval(tick);await plugin?.close();await ctx.fiber.dispose();mock.timers.reset();}
 save(folder,'input.json',{phase:'recall',cases});
}
const [mode,folder,...args]=process.argv.slice(2);
if(mode==='--outing'){previous(args[0]);await prepare(folder,turns,args[0]);}
else if(mode==='--note'){
 const sources=await secondOriginals(args[0]);mkdirSync(folder);
 save(folder,'input.json',{phase:'formation',cases:[{id:'note',messages:noteInput(sources)}]});
}else if(mode==='--recall')await recall(folder,...args);
else if(mode==='--report'){
 const {report}=await import('./similar-outings-report.mjs');
 await report(folder,{json,accepted,questions,sha,plain,memory,previous,secondOriginals,noteFrom},...args);
}else throw Error('Use --outing, --note, --recall or --report.');
