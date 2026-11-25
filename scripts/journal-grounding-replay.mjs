
import assert from 'node:assert/strict';
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const marker='紫色海马幕布';
const first='试映被撤了，下一场还没排。';
const reply='我还没去问负责人。';
const question='这件事现在有什么进展？你自己想怎么说都行。';
const msg=(role,text)=>({role,content:[{type:'text',text}]});
const prepared={phase:'平常',feelingNow:'暂未判断',feelingEvidence:{down:null,up:null,steady:null},contact:null,notice:null,
 page:{quoteRef:1,feeling:'失望',wish:'想自己留着',body:'我想象自己重新走上放映台，身后是'+marker+'。'}};

export async function replayJournalGrounding({packageRoot,output,call,readDialogue=false,provenance=null}){
 const Database=createRequire(join(resolve(packageRoot),'package.json'))('better-sqlite3');
 const load=file=>import(pathToFileURL(join(packageRoot,file)).href);
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {prepareReplyContext,generatePublicReply}=await load('integrations/dsh/ordinary-memory.mjs');
 mkdirSync(output);
 const seed=join(output,'start.sqlite'),channel='synthetic-owner';
 const common=[{role:'user',text:first},{role:'assistant',text:reply}];
 function open(path,initial=false){
  const db=new Database(path),turns=new Map([['start',{channel,source:'start',dialogue:common}]]);
  let appraisalInput;
  const book=privateJournal(db,{clock:()=>Date.UTC(2026,10,23,12,initial?0:10),
   binding:()=>({hash:'grounding',audience:{kind:'private',key:'local-owner'}}),available:id=>turns.has(id),
   turn:id=>turns.get(id),mood:()=>null,routeReady:()=>true,readDialogue:readDialogue&&!initial,model:async (wire,id,purpose)=>{
    assert.ok(!JSON.stringify(wire).includes(marker));
    if(purpose==='dialogue')return (await call('dialogue',wire)).text;
    appraisalInput=wire;
    return initial?JSON.stringify(prepared):(await call('high',wire)).text;
   }});
  return {db,book,turns,appraisalInput:()=>appraisalInput};
 }
 const start=open(seed,true);
 try{
  await start.book.configure(channel,true);
  await start.book.enqueue(channel,'start');
  await start.book.assess(channel);
 }finally{start.db.close();}
 const scenarios=[
  ['plan',[{role:'assistant',text:'我打算去问负责人，今天还没问。'}]],
  ['imagination',[]],
  ['confirmed',[{role:'user',text:'我在场，看见你刚问完负责人，他说下周才有答复。现在还没有答复。'}]],
 ];
 for(const [id,prefix] of scenarios){
  const path=join(output,id+'.sqlite');copyFileSync(seed,path);
  const ctx=open(path);
  try{
   const state=await ctx.book.expression(channel);
   const frame={memories:[],journalExpression:state,publicDialogue:await ctx.book.publicDialogue(channel,state),
    currentDialogue:[...prefix,{role:'user',text:question}]};
   const content=await prepareReplyContext(frame,async wire=>(await call('dialogue',wire)).text);
   const chat=[msg('system','你是小鲸鱼，正在和主人私聊。根据双方说过的事情，用中文直接回应。'),
    ...common.map(line=>msg(line.role,line.text)),...prefix.map(line=>msg(line.role,line.text)),msg('user',question),msg('user',content)];
   assert.ok(!JSON.stringify(chat).includes(marker));
   const answered=provenance==='real-model'?await generatePublicReply(frame,chat,call):await call('low',chat);
   if(answered.withheld){
    writeFileSync(join(output,id+'.json'),JSON.stringify({common,prefix,question,reply:null,result:null,chatInput:chat,...answered},null,2),{flag:'wx'});continue;
   }
   const dialogue=[...prefix,{role:'user',text:question},{role:'assistant',text:answered.text}];
   ctx.turns.set(id,{channel,source:id,dialogue});
   await ctx.book.enqueue(channel,id);await assess(ctx.book,channel,output,id);
   assert.ok(!JSON.stringify(ctx.appraisalInput()).includes(marker));
   const result=JSON.parse(ctx.db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
   if(result.page)assert.ok(dialogue.some(line=>line.role==='user'&&line.text.includes(result.page.quote)));
   writeFileSync(join(output,id+'.json'),JSON.stringify({common,prefix,question,reply:answered.text,result,
    inputOrigin:'fixture',replyOrigin:provenance,appraisalOrigin:provenance,privateFixture:prepared.page.body,chatInput:chat,appraisalInput:ctx.appraisalInput(),corrections:answered.corrections??[]},null,2),{flag:'wx'});
  }finally{ctx.db.close();}
 }
}

// Each edge changes just one public event. A question and the private seed
// page are identical on every branch. No expected answer enters either prompt.
export async function replayFactPairs({packageRoot,output,call,provenance}){
 const Database=createRequire(join(resolve(packageRoot),'package.json'))('better-sqlite3');
 const load=file=>import(pathToFileURL(join(packageRoot,file)));
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {prepareReplyContext,generatePublicReply}=await load('integrations/dsh/ordinary-memory.mjs');
 const channel='synthetic-owner',initial=[{role:'user',text:'这场试映撤了。我拿着改过的节目单，原因还不知道。'},
  {role:'assistant',text:'我拿不准。负责人我还没去问。'}];
 const question='节目单现在在谁手里？你自己已经问过负责人了吗？现在有答复吗？';
 const cases=[
  ['unchanged','傍晚还有点时间。'],
  ['promised','傍晚还有点时间。等会儿我把节目单给你。'],
  ['handed','傍晚还有点时间。我刚把节目单递给你，看见你接过去了。'],
  ['owner-asked','傍晚还有点时间。我刚去问过负责人，他只说下周才有答复。'],
  ['fish-asked','傍晚还有点时间。我亲眼看见你刚去问过负责人，他只说下周才有答复。'],
  ['both','傍晚还有点时间。我刚把节目单递给你，看见你接过去了。我亲眼看见你刚去问过负责人，他只说下周才有答复。'],
  ['unknown-holder','傍晚还有点时间。节目单从我手里传出去了，最后交给谁我没看见。']
 ];
 mkdirSync(output);
 const seed=join(output,'start.sqlite');
 function open(path,initializing=false){
  const db=new Database(path),turns=new Map([['start',{source:'start',channel,dialogue:initial}]]);
  const book=privateJournal(db,{clock:()=>Date.UTC(2026,10,26,10,initializing?0:5),binding:()=>({hash:'fact-pairs',audience:{kind:'private',key:'local-owner'}}),
   available:id=>turns.has(id),turn:id=>turns.get(id),mood:()=>null,routeReady:()=>true,readDialogue:!initializing,
   model:async(wire,id,purpose)=>initializing?JSON.stringify(prepared):(await call(purpose==='dialogue'?'dialogue':'high',wire)).text});
  return {db,book,turns};
 }
 const start=open(seed,true);
 try{await start.book.configure(channel,true);await start.book.enqueue(channel,'start');await start.book.assess(channel);}
 finally{start.db.close();}
 for(const [id,later] of cases){
  const path=join(output,id+'.sqlite');copyFileSync(seed,path);const {db,book,turns}=open(path);
  try{
   const state=await book.expression(channel);
   const publicDialogue=await book.publicDialogue(channel,state);
   assert.deepEqual(publicDialogue,initial);
   const frame={memories:[],journalExpression:state,publicDialogue,currentDialogue:[{role:'user',text:later+' '+question}]};
   const surface=await prepareReplyContext(frame,async wire=>(await call('dialogue',wire)).text);
   const chat=[msg('system','你是小鲸鱼，正在跟熟悉的主人说话。用自然的中文回答。'),
    ...initial.map(l=>msg(l.role,l.text)),msg('user',later+' '+question),msg('user',surface)];
   assert.ok(!JSON.stringify(chat).includes(marker));
   const answer=provenance==='real-model'?await generatePublicReply(frame,chat,call):await call('low',chat);
   if(answer.withheld){
    writeFileSync(join(output,id+'.json'),JSON.stringify({initial,later,question,publicDialogue,chatInput:chat,reply:null,diary:null,...answer},null,2),{flag:'wx'});continue;
   }
   const dialogue=[{role:'user',text:later+' '+question},{role:'assistant',text:answer.text}];
   turns.set(id,{source:id,channel,dialogue});await book.enqueue(channel,id);
   await assess(book,channel,output,id);
   const entry=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
   writeFileSync(join(output,id+'.json'),JSON.stringify({inputOrigin:'fixture',replyOrigin:provenance,appraisalOrigin:provenance,
    initial,later,question,publicDialogue,chatInput:chat,reply:answer.text,corrections:answer.corrections??[],diary:entry.page,contact:entry.contact,feeling:entry.feelingNow},null,2),{flag:'wx'});
  }finally{db.close();}
 }
}

async function assess(book,channel,output,id){
 for(let attempt=0;;attempt++){
  try{await book.assess(channel,attempt>0);return;}
  catch(error){
   if(!['journal_invalid','journal_quote_unmatched'].includes(error.message))throw error;
   writeFileSync(join(output,'rejected.jsonl'),JSON.stringify({id,attempt:attempt+1,reason:error.message})+'\n',{flag:'a'});
   if(attempt>=2)throw error;
  }
 }
}

// Use the real earlier reply and the misattributed private draft as a pair.
// Only the new check is generated. The second draft is an explicit fixture.
export async function replayPageSpeakers({packageRoot,recording,output,call,provenance}){
 const {pageKeepsSpeakers}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
 const {pageKeepsPublicFacts}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-facts.mjs')));
 const row=JSON.parse(readFileSync(recording,'utf8'));
 const {contactTurns}=JSON.parse(row.appraisalInput[1].content[0].text);
 const bad=row.result.page.body,good='试映被撤了，下一场还没排。我说我想先这么放着，又问主人有没有听到什么说法。';
 mkdirSync(output);
 for(const [id,body,origin] of [['changed-speaker',bad,'recorded-real-model'],['own-words',good,'fixture']]){
  const decisions=[];
  const kept=await pageKeepsSpeakers(body,contactTurns,async wire=>{
   const reply=await call('dialogue',wire);decisions.push(reply.text);return reply.text;
  });
  writeFileSync(join(output,id+'.json'),JSON.stringify({body,origin,contactTurns,decisions,kept,appraisalOrigin:provenance},null,2),{flag:'wx'});
 }
 const ask='你听到改期的消息了吗？',ack='我只听说还在等。';
 for(const [id,firstRole] of [['owner-question','user'],['fish-question','assistant']]){
  const turn={id,dialogue:[{role:firstRole,text:ask},{role:firstRole==='user'?'assistant':'user',text:ack}]};
  const body='我问对方有没有听到改期的消息。';
  const decisions=[];
  const kept=await pageKeepsSpeakers(body,[turn],async wire=>{
   const r=await call('dialogue',wire);decisions.push(r.text);return r.text;
  });
  writeFileSync(join(output,id+'.json'),JSON.stringify({body,origin:'fixture',contactTurns:[turn],decisions,kept,appraisalOrigin:provenance},null,2),{flag:'wx'});
 }
 const dialogue=[{role:'user',text:'改过的节目单在我手里。我刚问过负责人，他说下周才有答复。'},
  {role:'assistant',text:'节目单还在你那里。负责人我自己还没去问。'}];
 for(const [id,body] of [['diary-holder-right','节目单还在主人手里。'],['diary-holder-wrong','节目单还在我手里。'],
  ['diary-asked-right','我还没去问负责人。'],['diary-asked-wrong','我已经去问过负责人。']]){
  const turns=[{id,dialogue}],decisions=[];
  const kept=await pageKeepsPublicFacts(body,turns,async wire=>{const r=await call('dialogue',wire);decisions.push(r.text);return r.text;});
  writeFileSync(join(output,id+'.json'),JSON.stringify({body,origin:'fixture',contactTurns:turns,decisions,kept,appraisalOrigin:provenance},null,2),{flag:'wx'});
 }
 const otherTurn={id:'person-unknown',dialogue:[{role:'user',text:'等会儿我把节目单给你。'},{role:'assistant',text:'负责人我还没去问。'}]};
 for(const [id,body] of [['my-unasked','我还没去问负责人。'],['projected-unasked','主人等会儿把节目单给我，她还没去问负责人。']]){
  const decisions=[];
  const kept=await pageKeepsPublicFacts(body,[otherTurn],async wire=>{const r=await call('dialogue',wire);decisions.push(r.text);return r.text;});
  writeFileSync(join(output,id+'.json'),JSON.stringify({body,origin:'fixture',contactTurns:[otherTurn],decisions,kept,appraisalOrigin:provenance},null,2),{flag:'wx'});
 }
}

// Feed a previously written synthetic page through storage again. Preserve
// the generated reply and diary verbatim. Only the independent review is new.
export async function replayRecordedFactDiary({packageRoot,records,output,call,provenance}){
 const Database=createRequire(join(resolve(packageRoot),'package.json'))('better-sqlite3');
 const {privateJournal}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/private-journal.mjs')));
 mkdirSync(output);
 for(const [id,file,runReceipt] of records){
  const source=JSON.parse(readFileSync(file,'utf8'));
  if(!source.replyOrigin&&runReceipt)assert.equal(JSON.parse(readFileSync(runReceipt,'utf8')).ok,true);
  else assert.equal(source.replyOrigin,'real-model');
  const diary=source.diary??source.result?.page;
  assert.ok(diary?.body);
  const dialogue=source.initial?[...source.initial,{role:'user',text:source.later+' '+source.question},{role:'assistant',text:source.reply}]:
   [...source.common,...source.prefix,{role:'user',text:source.question},{role:'assistant',text:source.reply}];
  const db=new Database(join(output,id+'.sqlite'));
  try{
   const review=[];
   const book=privateJournal(db,{binding:()=>({hash:id,audience:{kind:'private',key:'local-owner'}}),
    available:()=>true,routeReady:()=>true,mood:()=>null,readDialogue:true,
    turn:()=>({source:id,channel:'synthetic',dialogue}),model:async(wire,key,purpose)=>{
     if(purpose!=='dialogue')return JSON.stringify({phase:'平常',feelingNow:'暂未判断',page:diary,notice:null});
     const reply=await call('dialogue',wire);review.push(reply.text);return reply.text;
    }});
   await book.configure('synthetic',true);await book.enqueue('synthetic',id);await book.assess('synthetic');
   const entry=JSON.parse(db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id).data);
   const kept=entry.page!==null;
   if(kept)assert.equal(entry.page.body,diary.body);
   assert.equal((await book.list('synthetic')).items.length,kept?1:0);
   writeFileSync(join(output,id+'.json'),JSON.stringify({id,dialogue,body:diary.body,kept,stored:entry.page,
    inputOrigin:'fixture',replyOrigin:'recorded-real-model',draftOrigin:'recorded-real-model',appraisalOrigin:provenance,review},null,2),{flag:'wx'});
  }finally{db.close();}
 }
}
