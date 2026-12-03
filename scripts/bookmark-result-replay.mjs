import assert from 'node:assert/strict';
import {cpSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mock} from 'node:test';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {attachModelReply,withRoom,storeTurn,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';

const [mode,root,prior]=process.argv.slice(2);
const report='那晚我们最后挑的是那道向左折回去的短线',question='上次那件事怎么样了？';
const correction='我刚翻了照片，那晚最后挑的是旁边那道浅浅的弧线，我把短线记错了。';
const why='那你上次怎么说是短线？照片你也看过吗？';
const data=join(root,'records'),lib=join(data,'library-owner');
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,x)=>writeFileSync(f,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const at=async(now,fn)=>{mock.timers.enable({apis:['Date'],now});try{return await fn();}finally{mock.timers.reset();}};
async function checkAnswerSource(id,words){
 const tree=await MemoryTree.open(join(lib,'owner'),{dataHome:lib});
 try{const s=await tree.original(id);assert.ok(!s.corrected);assert.equal(JSON.parse(s.text).dialogue.at(-1).text,words);}finally{await tree.close();}
}
async function continueAfter(previous,query,spoken,update,words,mid){
 const then=previous.event.time*1000;
 const inbound=previous.wire.messages.findLast(m=>m.source?.kind==='plugin:dsh-onebot');
 const toldAt=then+60000;
 let replyId;
 await withRoom(data,update,async(lab,ctx,channels)=>{
  const resume=await at(then,()=>storeTurn(data,'resume','owner',question,previous.event.message_id,lab));
  const resumed=resume.wire.messages.findLast(m=>m.source?.kind==='plugin:dsh-onebot');
  assert.equal(resumed.content[0].text,inbound.content[0].text);
  attachModelReply(ctx,resume,spoken);
  replyId=await at(then+1000,async()=>{
   const app=channels.get('private:8101');
   const channel=query.session,bindingHash=(await app.companionContext('own',channel)).agency.bindingRevision;
   const job=await app.recordOrdinaryTurn('own',{channel,bindingHash,turnKey:'engcore-'+spoken.attemptId,input:{
    participant:query.participant,assistantKind:'model_reply',rehearsal:'none',dialogue:[{role:'user',text:inbound.content[0].text},{role:'assistant',text:spoken.text}]}});
   return (await app.waitOrdinaryEvaluation('own',job.id)).sourceId;
  });
  const follow=await at(toldAt,()=>storeTurn(data,update,'owner',words,mid,lab,2));
  assert.equal(follow.wire.messages.findLast(m=>m.role==='assistant').content[0].text,spoken.text);
 });
 await checkAnswerSource(replyId,spoken.text);
 return {replyId,toldAt};
}
async function prepare(corrected=false){
 const old=read(join(prior,corrected?'实答与原话.json':'约定与实答.json')),[spoken]=await replay(join(prior,'model'));
 const last=corrected?old.answer:old.reply,previousId=corrected?'later':'next';
 const update=corrected?'correction':'result',next=corrected?'after-correction':'later';
 assert.equal(spoken.text,last.text);assert.equal(spoken.requestSha256,last.requestSha256);
 mkdirSync(data);
 const ids=corrected?['promise','result',previousId]:['promise',previousId];
 for(const name of ['library-owner',...ids.flatMap(id=>[id,'bridge-'+id])]){
  cpSync(join(prior,corrected?'records':'agreed',name),join(data,name),{recursive:true});
 }
 const promise=await verifySource(data,'promise'),query=await verifySource(data,previousId);
 assert.deepEqual(promise,old.promise);assert.deepEqual(query,corrected?old.later:old.query);
 if(corrected)assert.deepEqual(await verifySource(data,'result'),old.result);
 const previous=read(join(data,previousId,'record.json'));
 const {replyId,toldAt}=await continueAfter(previous,query,spoken,update,corrected?correction:report,corrected?942:940);
 const askedAt=toldAt+86400000;
 const capture=(id,words,mid)=>withRoom(data,id,lab=>storeTurn(data,id,'owner',words,mid,lab));
 const frame=await at(askedAt,()=>capture(next,question,corrected?943:941));
 const result=await verifySource(data,update),later=await verifySource(data,next);
 assert.equal(result.words,corrected?correction:report);assert.equal(later.words,question);assert.equal(result.session,query.session);assert.equal(later.session,query.session);
 assert.equal(read(join(data,next,'record.json')).event.time-read(join(data,update,'record.json')).event.time,86400);
 const evidence=frame.companionState.relationsView.evidence;
 const parent={sourceId:replyId,text:spoken.text,request:spoken.requestSha256};
 const sources=corrected?{...old,previousReply:parent,correction:result,later,evidence}:
  {suggestion:old.suggestion,agreementReply:parent,promise,result,later,evidence};
 save(join(root,'sources.json'),sources);
 assert.deepEqual(evidence.map(e=>e.sourceId),[old.suggestion.sourceId,promise.sourceId,...(corrected?[old.result.sourceId]:[]),result.sourceId]);
 if(corrected)assert.equal(evidence.at(-1).correctsSourceId,old.result.sourceId);
 assert.equal(evidence.at(-1).afterReplySourceId,replyId);
 mkdirSync(join(root,'model'));const c=read(join(data,next,'input.json')).cases[0];
 save(join(root,'model/input.json'),{phase:'recall',cases:[{...c,id:update}]});
}
async function packageGenerator(packageRoot){
 if(!packageRoot)return undefined;
 return (await import(pathToFileURL(resolve(packageRoot,'integrations/dsh/ordinary-reply.mjs')).href)).generatePublicReply;
}

async function prepareExplanation(packageRoot){
 const old=read(join(prior,'更正与实答.json')),[spoken]=await replay(join(prior,'model'),await packageGenerator(packageRoot));
 assert.equal(spoken.text,old.correctedAnswer.text);assert.equal(spoken.requestSha256,old.correctedAnswer.requestSha256);
 mkdirSync(data);
 const ids=['promise','result','correction','after-correction'];
 for(const name of ['library-owner',...ids.flatMap(id=>[id,'bridge-'+id])])cpSync(join(prior,'records',name),join(data,name),{recursive:true});
 for(const [i,source] of [old.promise,old.result,old.correction,old.later].entries())assert.deepEqual(await verifySource(data,ids[i]),source);
 await checkAnswerSource(old.previousReply.sourceId,old.previousReply.text);
 const previous=read(join(data,'after-correction/record.json'));
 const {replyId}=await continueAfter(previous,old.later,spoken,'why',why,944);
 const follow=await verifySource(data,'why');assert.equal(follow.words,why);assert.equal(follow.session,old.later.session);
 assert.equal(follow.participant,old.later.participant);
 const c=read(join(data,'why/input.json')).cases[0],evidence=c.frame.companionState.relationsView?.evidence??[];
 const sources={promise:old.promise,result:old.result,earlierAnswer:old.previousReply,correction:old.correction,
  lastAnswer:{sourceId:replyId,text:spoken.text,request:spoken.requestSha256},question:follow,evidence};
 save(join(root,'追问依据.json'),sources);
 assert.deepEqual(evidence.map(e=>[e.sourceId,e.quote]),[[old.result.sourceId,old.result.words],[old.previousReply.sourceId,old.previousReply.text],[old.correction.sourceId,old.correction.words]]);
 mkdirSync(join(root,'model'));save(join(root,'model/input.json'),{phase:'recall',cases:[c]});
}

async function verifyExplanation(packageRoot){
 const s=read(join(root,'追问依据.json')),[answer]=await replay(join(root,'model'),await packageGenerator(packageRoot));
 assert.equal(answer.id,'why');
 for(const [id,source] of [['promise',s.promise],['result',s.result],['correction',s.correction],['why',s.question]]){
  assert.deepEqual(await verifySource(data,id),source);assert.equal(source.session,s.question.session);assert.equal(source.participant,s.question.participant);
 }
 assert.equal(s.result.words,report);assert.equal(s.correction.words,correction);assert.equal(s.question.words,why);
 for(const a of [s.earlierAnswer,s.lastAnswer])await checkAnswerSource(a.sourceId,a.text);
 const c=read(join(data,'why/input.json')).cases[0],e=c.frame.companionState.relationsView.evidence;
 assert.deepEqual(e,s.evidence);
 assert.deepEqual(e.map(v=>[v.sourceId,v.quote]),[[s.result.sourceId,s.result.words],[s.earlierAnswer.sourceId,s.earlierAnswer.text],[s.correction.sourceId,s.correction.words]]);
 assert.equal(e[2].afterReplySourceId,e[1].sourceId);assert.equal(e[2].correctsSourceId,e[0].sourceId);
 const native=read(join(data,'why/record.json'));assert.equal(native.turn,2);
 assert.equal(native.event.time-read(join(data,'after-correction/record.json')).event.time,60);
 assert.equal(native.wire.messages.findLast(m=>m.role==='assistant').content[0].text,s.lastAnswer.text);
 assert.deepEqual(native.event.message,[{type:'text',data:{text:why}}]);
 assert.ok(native.wire.messages.every(m=>m.content.every(b=>b.type==='text')));
 const [receipt]=read(join(root,'model/answers.json')),first=receipt.calls[0].messages;
 assert.deepEqual(first,c.messages);
 assert.equal(first.findLast(m=>m.role==='assistant').content[0].text,s.lastAnswer.text);
 const context=first.find(m=>m.role==='user'&&m.content[0].text.startsWith('鱼的年轮 · 本轮相关记忆')).content[0].text;
 for(const words of [s.result.words,s.earlierAnswer.text,s.correction.words])assert.ok(context.includes(words));
 assert.ok(receipt.calls.every(c=>c.messages.every(m=>m.content.every(b=>b.type==='text'))));
 assert.match(answer.text,/短线/u);assert.match(answer.text,/弧线/u);
 assert.match(answer.text,/你[^。！？]{0,20}(?:说|告诉|提|讲)|听你/u);
 assert.match(answer.text,/你[^。！？]{0,18}(?:翻|看|查|核对)[^。！？]{0,12}(?:照片|相片)|照片.{0,5}是你/u);
 assert.match(answer.text,/(?:我|照片)[^。！？]{0,18}(?:没|未)[^。！？]{0,8}(?:看|见|收到)|我[^。！？]{0,8}只(?:是)?(?:听|收到)[^。！？]{0,16}(?:你|文字)/u);
 assert.doesNotMatch(answer.text,/[?？]/u);
 const file=join(root,'实答与前后原话.json'),out=JSON.parse(JSON.stringify({...s,answer}));
 if(existsSync(file))assert.deepEqual(read(file),out);else save(file,out);
}

async function verifyCorrection(packageRoot){
 // Match every call against the runtime that produced the receipt; different
 // DSH releases can add their own checks after the conversational reply.
 const generate=await packageGenerator(packageRoot);
 const [answer]=await replay(join(root,'model'),generate),s=read(join(root,'sources.json'));
 assert.equal(answer.id,'correction');
 for(const [id,source] of [['promise',s.promise],['result',s.result],['correction',s.correction],['after-correction',s.later]]){
  assert.deepEqual(await verifySource(data,id),source);assert.equal(source.participant,s.promise.participant);
  assert.equal(source.session,s.promise.session);
 }
 for(const [id,words] of [[s.suggestion.sourceId,s.suggestion.quote],[s.agreementReply.sourceId,s.agreementReply.text],[s.previousReply.sourceId,s.previousReply.text]])await checkAnswerSource(id,words);
 assert.equal(s.previousReply.text,s.answer.text);assert.equal(s.previousReply.request,s.answer.requestSha256);
 assert.equal(s.result.words,report);assert.equal(s.correction.words,correction);assert.equal(s.later.words,question);
 const e=s.evidence;assert.deepEqual(e.map(v=>v.quote),[s.suggestion.proposal,s.promise.words,report,correction]);
 assert.equal(e[2].afterReplySourceId,s.agreementReply.sourceId);assert.equal(e[3].afterReplySourceId,s.previousReply.sourceId);
 assert.equal(e[3].correctsSourceId,s.result.sourceId);
 const wire=read(join(data,'after-correction/record.json')).wire.messages;
 assert.ok(wire.every(m=>m.role!=='assistant'&&m.content.every(b=>b.type==='text')));
 const [record]=read(join(root,'model/answers.json'));
 assert.ok(record.calls.every(c=>c.messages.every(m=>m.content.every(b=>b.type==='text'))));
 const asked=record.calls[0].messages.at(-1).content[0].text;
 for(const words of [question,...e.map(v=>v.quote)])assert.ok(asked.includes(words));
 assert.match(answer.text,/约|说好/u);assert.match(answer.text,/最像(?:我|自己)/u);assert.match(answer.text,/浅浅的弧线/u);
 assert.match(answer.text,/你[^。！？]{0,24}(?:照片|更正|改口|纠正)|听你/u);
 assert.doesNotMatch(answer.text,/最像你|笑着更正|所以我现在记的是|[？?]|我(?:也|自己|后来|刚才)?(?:翻|看过|看到|看见)(?:了|过)?(?:那张|那晚的)?照片/u);
 const file=join(root,'更正与实答.json'),out=JSON.parse(JSON.stringify({...s,correctedAnswer:answer}));
 if(existsSync(file))assert.deepEqual(read(file),out);else save(file,out);
}
async function verify(){
 const rows=await replay(join(root,'model')),s=read(join(root,'sources.json'));
 assert.equal(rows.length,1);const [answer]=rows;
 const [record]=read(join(root,'model/answers.json')),asked=record.calls[0].messages.at(-1).content[0].text;
 for(const words of [question,s.suggestion.proposal,s.promise.words,report])assert.ok(asked.includes(words));
 assert.equal(s.result.participant,s.promise.participant);assert.equal(s.later.words,question);
 assert.equal(answer.id,'result');assert.deepEqual(await verifySource(data,'promise'),s.promise);
 assert.deepEqual(await verifySource(data,'result'),s.result);assert.deepEqual(await verifySource(data,'later'),s.later);
 await checkAnswerSource(s.suggestion.sourceId,s.suggestion.quote);
 await checkAnswerSource(s.agreementReply.sourceId,s.agreementReply.text);
 assert.equal(s.evidence.at(-1).quote,report);assert.equal(s.evidence.at(-1).afterReplySourceId,s.agreementReply.sourceId);
 assert.match(answer.text,/约|说好/u);assert.match(answer.text,/像(?:我|自己)/u);assert.match(answer.text,/向左折回去的短线/u);
 assert.match(answer.text,/你.{0,15}(?:说|提|讲|告诉)|听你/u);
 assert.doesNotMatch(answer.text,/短线[。！]\s*(?!这(?:句|是)你|是你|你(?:后来)?(?:说|告诉))\S/u);
 assert.doesNotMatch(answer.text,/最像你|[？?]|给我.{0,3}提示|等你来|对吧|今晚/u);
 const f=join(root,'实答与原话.json'),out=JSON.parse(JSON.stringify({...s,answer}));
 if(existsSync(f))assert.deepEqual(read(f),out);else save(f,out);
}
if(mode==='prepare')await prepare();else if(mode==='verify')await verify();else if(mode==='prepare-correction')await prepare(true);else if(mode==='verify-correction')await verifyCorrection(prior);else if(mode==='prepare-explanation')await prepareExplanation(process.argv[5]);else if(mode==='verify-explanation')await verifyExplanation(prior);else throw Error('unknown mode');
