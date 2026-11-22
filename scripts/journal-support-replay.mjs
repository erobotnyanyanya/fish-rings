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

export async function replaySupport({packageRoot,output,call}){
 const load=path=>import(pathToFileURL(join(packageRoot,path)).href);
 const Database=createRequire(join(resolve(packageRoot),'package.json'))('better-sqlite3');
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {memoryContext}=await load('integrations/dsh/ordinary-memory.mjs');
 const origin=Date.UTC(2026,9,1,8),channel='synthetic-owner',session='support-exhibit';
 mkdirSync(output,{recursive:false});
 const save=(name,data)=>writeFileSync(join(output,name+'.json'),JSON.stringify(data,null,2),{flag:'wx'});
 const seed=join(output,'common.sqlite');
 function open(path,now){
  const common={channel,source:'shared',dialogue:[{role:'user',text:fact},{role:'assistant',text:thought}]};
  const db=new Database(path),inputs=new Map([['shared',common]]),available=new Set(['shared']);
  const book=privateJournal(db,{clock:()=>now,binding:()=>({hash:session,audience:{kind:'private',key:'local-owner'}}),
   available:id=>available.has(id),routeReady:()=>true,mood:()=>null,turn:id=>inputs.get(id),
   model:async wire=>(await call('high',wire)).text});
  async function assess(id,dialogue){
   available.add(id);inputs.set(id,{channel,source:id,dialogue});
   await book.enqueue(channel,id);
   try{await book.assess(channel);}catch(error){
    if(!['journal_quote_unmatched','journal_invalid'].includes(error.message))throw error;
    save(id+'-validation-retry',{reason:error.message});
    await book.assess(channel,true);
   }
   const raw=db.prepare('SELECT data FROM journal_turns WHERE id=?').get(id);
   const result=JSON.parse(raw.data);
   const list=await book.list(channel);assert.ok(list.items.every(x=>!x.read));
   if(result.page){
    const p=await book.page(channel,id,true);assert.equal(p.body,result.page.body);
    assert.ok(dialogue.some(x=>x.role==='user'&&x.text.includes(p.quote)));
   }
   return result;
  }
  return {db,book,assess};
 }
 const base=open(seed,origin);
 try{
  await base.book.configure(channel,true);
  const start=await base.assess('shared',[{role:'user',text:fact},{role:'assistant',text:thought}]);
  save('shared',{fact,thought,start});
 }finally{base.db.close();}
 const seedHash=hash(seed);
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
