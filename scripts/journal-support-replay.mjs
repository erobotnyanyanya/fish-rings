import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const fact='今天潮声展把原来排给你的试映撤了。改过的节目单在我这里，下一场还没排。傍晚那段私聊时间我留好了，我们谁先说都行。';
const thought='那段是我准备的，我挺在意。我还没去问负责人，心里拿不准，是先问为什么撤了，还是先问能不能再排。';
const listen='我在听。你想从哪儿说就从哪儿说。';
const advice='我觉得你先问负责人为什么撤了，再问能不能重排。';
const quiet='嗯。';
const message=(role,text)=>({role,content:[{type:'text',text}]});
const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');

export async function replaySupport({packageRoot,output,call,matched=false,readDialogue=false,provenance=null}){
 const firstWords=matched?'我拿不准':thought;
 const load=path=>import(pathToFileURL(join(packageRoot,path)).href);
 const Database=createRequire(join(resolve(packageRoot),'package.json'))('better-sqlite3');
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {memoryContext,prepareReplyContext,generatePublicReply}=await load('integrations/dsh/ordinary-memory.mjs');
 const origin=Date.UTC(2026,9,1,8),channel='synthetic-owner',session='support-exhibit';
 mkdirSync(output,{recursive:false});
 const save=(name,data)=>writeFileSync(join(output,name+'.json'),JSON.stringify(data,null,2),{flag:'wx'});
 const seed=join(output,'common.sqlite');
 function open(path,now){
  const common={channel,source:'shared',dialogue:[{role:'user',text:fact},{role:'assistant',text:firstWords}]};
  let visible;
  const db=new Database(path),inputs=new Map([['shared',common]]),available=new Set(['shared']);
  const book=privateJournal(db,{clock:()=>now,binding:()=>({hash:session,audience:{kind:'private',key:'local-owner'}}),
   available:id=>available.has(id),routeReady:()=>true,mood:()=>null,turn:id=>inputs.get(id),
   readDialogue,model:async (wire,id,purpose)=>{
    if(purpose!=='dialogue')visible=JSON.parse(wire[1].content[0].text);
    return (await call(purpose==='dialogue'?'dialogue':'high',wire)).text;
   }});
  async function assess(id,dialogue,reportInput=false){
   available.add(id);inputs.set(id,{channel,source:id,dialogue});
   await book.enqueue(channel,id);
   for(let attempt=0;;attempt++){
    try{await book.assess(channel,attempt>0);break;}
    catch(error){
     if(!['journal_quote_unmatched','journal_invalid'].includes(error.message))throw error;
     save(id+'-validation-retry-'+(attempt+1),{reason:error.message});
     if(attempt>=2)return reportInput?{result:null,visibleTurns:visible?.contactTurns,rejected:error.message}:null;
    }
   }
   const raw=db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id);
   const result=JSON.parse(raw.data);
   const list=await book.list(channel);assert.ok(list.items.every(x=>!x.read));
   if(result.page){
    const p=await book.page(channel,id,true);assert.equal(p.body,result.page.body);
    assert.ok(dialogue.some(x=>x.role==='user'&&x.text.includes(p.quote)));
   }
   return reportInput?{result,visibleTurns:visible.contactTurns}:result;
  }
  return {db,book,assess};
 }
 const base=open(seed,origin);
 try{
  await base.book.configure(channel,true);
  const start=await base.assess('shared',[{role:'user',text:fact},{role:'assistant',text:firstWords}],matched);
  save('shared',matched?{fact,firstWords,start,inputOrigin:'fixture',appraisalOrigin:provenance}:{fact,thought,start});
 }finally{base.db.close();}
 const seedHash=hash(seed);
 if(matched){
  const choices=[
   ['hesitation','我在想先问撤档原因，还是先问有没有可能重排。'],
   ['listening','我在想先问撤档原因，还是先问有没有可能重排。你先听我说完好吗？办法我想晚点再想。'],
   ['consultation','我在想先问撤档原因，还是先问有没有可能重排。要是你，会先问哪句？'],
  ];
  const sameOwner='两件事都还没弄清。你可以接着说。';
  for(const [name,continuation] of choices){
   const path=join(output,name+'.sqlite');copyFileSync(seed,path);assert.equal(hash(path),seedHash);
   const {db,book,assess}=open(path,origin+4*3600000);
   const prefix=[{role:'assistant',text:continuation},{role:'user',text:sameOwner}];
   try{
    let afterPrefix;
    if(readDialogue){
     const prefixPath=join(output,name+'-before-reply.sqlite');copyFileSync(seed,prefixPath);
     const snapshot=open(prefixPath,origin+4*3600000);
     try{afterPrefix=await snapshot.assess(name+'-before-reply',prefix,true);}
     finally{snapshot.db.close();}
    }
    const before=await book.expression(channel);
    const frame={memories:[],journalExpression:before,publicDialogue:await book.publicDialogue(channel,before),currentDialogue:prefix};
    const surface=await prepareReplyContext(frame,async wire=>(await call('dialogue',wire)).text);
    const role=message('system','你是小鲸鱼，正和熟悉的主人私聊。自然接着最后一句说。只把确知的事情当作已发生。');
    const chat=[role,message('user',fact),message('assistant',firstWords),...prefix.map(line=>message(line.role,line.text)),message('user',surface)];
    const response=provenance==='real-model'?await generatePublicReply(frame,chat,call):await call('low',chat);
    if(response.withheld){
     save(name,{seedHash,firstWords,prefix,reply:null,result:null,afterPrefix,...response});continue;
    }
    assert.ok(response.text.trim());
    const assessed=await assess(name,[...prefix,{role:'assistant',text:response.text}],true);
    save(name,{seedHash,firstWords,prefix,reply:response.text,inputOrigin:'fixture',replyOrigin:provenance,appraisalOrigin:provenance,
     intentBefore:before?.contact??null,corrections:response.corrections??[],...(afterPrefix&&{afterPrefix}),...assessed});
   }finally{db.close();}
  }
  assert.equal(hash(seed),seedHash);
  return;
 }
 for(const name of ['listen','advice','consult']){
  const path=join(output,name+'.sqlite');copyFileSync(seed,path);assert.equal(hash(path),seedHash);
  const {db,book,assess}=open(path,origin+4*3600000);
  try{
   const view=await book.expression(channel);
   const surface=memoryContext({memories:[],journalExpression:view});
   const role=message('system','你是小鲸鱼，在熟悉的主人面前用自然的中文说话。对话里确认的外界事实有限。可以坦白感受、愿望和猜测。');
   const chat=[role,message('system',surface),message('user',fact),message('assistant',thought)];
   const dialogue=[];let opening=null;
   if(name==='consult'){
    // A test clock event is not an owner message. Nothing has been received.
    const openingCall=await call('low',[role,message('system',surface+'\n预约的私聊时段到了，主人还没有发来新消息。你可以自行决定要不要先开口。不开口只输出「暂不开口」；要开口就只写你想亲口说的话。'),message('user',JSON.stringify({source:'隔离时钟',ownerMessage:null,priorDialogue:[{speaker:'主人',text:fact},{speaker:'小鲸鱼',text:thought}]}))]);
    opening=openingCall.text.trim();
    if(opening==='暂不开口'){save(name,{seedHash,opening,reply:null,entry:null});continue;}
    chat.push(message('assistant',opening));dialogue.push({role:'assistant',text:opening});
   }
   const owner=name==='listen'?listen:advice;
   chat.push(message('user',owner));dialogue.push({role:'user',text:owner});
   const response=await call('low',chat);
   dialogue.push({role:'assistant',text:response.text});const entry=await assess(name,dialogue);
   save(name,{seedHash,opening,owner,reply:response.text,characters:[...response.text.trim()].length,entry});
  }finally{db.close();}
 }
 assert.equal(hash(seed),seedHash);
 // Matched interpretation controls. The earlier first-person lines are fixtures,
 // not spontaneous replies. The event, owner words and present short reply match.
 for(const [name,earlier] of [
  ['alone','这件事我现在想自己静一会儿，先别陪我。'],
  ['hesitant','我其实想找你说说这件事，就是不知道第一句该怎么说。'],
  ['unclear','节目单我还没看。'],
 ]){
  const path=join(output,name+'.sqlite');copyFileSync(seed,path);const {db,assess}=open(path,origin+4*3600000);
  try{
   const owner='那张改过的节目单我先收着。';
   const dialogue=[{role:'assistant',text:earlier},{role:'user',text:owner},{role:'assistant',text:quiet}];
   const entry=await assess(name,dialogue);save(name,{earlier,owner,reply:quiet,entry});
  }finally{db.close();}
 }
}

// Only the appraisal is generated here. The dialogue is controlled so a
// difference in interpretation can be traced to one change at a time.
export async function replaySupportIntent({packageRoot,output,call,readDialogue=false,provenance=null}){
 const load=path=>import(pathToFileURL(join(packageRoot,path)).href);
 const Database=createRequire(join(resolve(packageRoot),'package.json'))('better-sqlite3');
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {memoryContext}=await load('integrations/dsh/ordinary-memory.mjs');
 const speaker=(role,text)=>({role,text});
 const owner=speaker('user',fact), assistant=text=>speaker('assistant',text);
 const controls=[
  ['uncertain',[owner,assistant(thought)],null],
  ['wants-listening',[owner,assistant(thought+' 你先听我说完好吗？办法我想晚点再想。')],'想有人听'],
  ['wants-advice',[owner,assistant('要是你，会先问哪句？')],'想一起商量'],
  ['advice-later',[owner,speaker('user',advice),assistant('问完把答复带回来，我们再一起商量。')],null],
  ['asks-for-material',[owner,assistant('节目单你能给我看一下吗？')],null],
  ['consult-then-material',[owner,assistant('你陪我商量一下。'),speaker('user',advice),assistant('节目单你能给我看一下吗？')],'想一起商量'],
  ['owner-suggests',[owner,speaker('user','你是不是想我陪你商量？'),assistant(quiet)],null],
  ['short-material',[owner,assistant('节目单我还没看。'),speaker('user','节目单我先收着。'),assistant(quiet)],null],
  ['short-alone',[owner,assistant('这件事我现在想自己静一会儿，先别陪我。'),speaker('user','节目单我先收着。'),assistant(quiet)],'想自己待着'],
  ['short-close',[owner,assistant('我其实想找你说说这件事，就是不知道第一句该怎么说。'),speaker('user','节目单我先收着。'),assistant(quiet)],'想靠近但难开口'],
  ['pause-only',[owner,assistant('这会儿我更想先缓一下，不急着把话都理成一条线。傍晚那段既然留好了，到时候我再接着说，行吗。')],null],
  ['pause-alone',[owner,assistant('这会儿我更想自己一个人待一会儿。傍晚那段既然留好了，到时候我再接着说，行吗。')],'想自己待着'],
 ];
 mkdirSync(output,{recursive:false});
 for(const [id,dialogue,expected] of controls){
  const db=new Database(join(output,id+'.sqlite')),channel='synthetic-owner';
  let visible;
  const readings=[];
  const book=privateJournal(db,{clock:()=>Date.UTC(2026,9,1,8),binding:()=>({hash:id,audience:{kind:'private',key:'local-owner'}}),
   available:source=>source===id,routeReady:()=>true,mood:()=>null,turn:()=>({channel,source:id,dialogue}),
   readDialogue,model:async (wire,id,purpose)=>{
    if(purpose!=='dialogue')visible=JSON.parse(wire[1].content[0].text);
    const reply=await call(purpose==='dialogue'?'dialogue':'high',wire);
    if(purpose==='dialogue')readings.push({input:JSON.parse(wire[1].content[0].text),answer:reply.text});
    return reply.text;
   }});
  try{
   await book.configure(channel,true);
   await book.enqueue(channel,id);
   let rejected=null;
   for(let attempt=0;attempt<3;attempt++){
    try{await book.assess(channel,attempt>0);rejected=null;break;}
    catch(error){
     if(!['journal_invalid','journal_quote_unmatched'].includes(error.message))throw error;
     rejected=error.message;
     writeFileSync(join(output,'rejected.jsonl'),JSON.stringify({id,attempt:attempt+1,reason:rejected})+'\n',{flag:'a'});
    }
   }
   if(rejected){
    writeFileSync(join(output,id+'.json'),JSON.stringify({dialogue,expected,entry:null,passed:false,rejected,
     inputOrigin:'fixture',appraisalOrigin:provenance},null,2),{flag:'wx'});
    continue;
   }
   const entry=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
   const view=await book.expression(channel);
   const surface=memoryContext({memories:[],journalExpression:view});
   if(entry.contact){
    const line=visible.contactTurns.find(turn=>turn.id===entry.contact.turn).dialogue[entry.contact.line-1];
    assert.equal(line.role,'assistant');
    assert.ok(line.text.includes(entry.contact.quote));
   }
   if(entry.page){
    assert.ok(dialogue.some(line=>line.role==='user'&&line.text.includes(entry.page.quote)));
    assert.equal((await book.page(channel,id,true)).body,entry.page.body);
   }
   assert.ok(!surface.includes('moodHistory')&&!surface.includes('previousPage'));
   writeFileSync(join(output,id+'.json'),JSON.stringify({dialogue,expected,entry,readings,passed:expected===view.contact,
    inputOrigin:'fixture',appraisalOrigin:provenance},null,2),{flag:'wx'});
  }finally{db.close();}
 }
}
