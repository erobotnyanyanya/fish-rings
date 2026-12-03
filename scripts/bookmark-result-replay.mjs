import assert from 'node:assert/strict';
import {cpSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {mock} from 'node:test';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {attachModelReply,withRoom,storeTurn,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';

const [mode,root,prior]=process.argv.slice(2);
const report='那晚我们最后挑的是那道向左折回去的短线',question='上次那件事怎么样了？';
const data=join(root,'records'),lib=join(data,'library-owner');
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,x)=>writeFileSync(f,JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const at=async(now,fn)=>{mock.timers.enable({apis:['Date'],now});try{return await fn();}finally{mock.timers.reset();}};
async function checkAnswerSource(id,words){
 const tree=await MemoryTree.open(join(lib,'owner'),{dataHome:lib});
 try{const s=await tree.original(id);assert.ok(!s.corrected);assert.equal(JSON.parse(s.text).dialogue.at(-1).text,words);}finally{await tree.close();}
}
async function prepare(){
 const old=read(join(prior,'约定与实答.json')),[spoken]=await replay(join(prior,'model'));
 assert.equal(spoken.text,old.reply.text);assert.equal(spoken.requestSha256,old.reply.requestSha256);
 mkdirSync(data);
 for(const name of ['library-owner','promise','bridge-promise','next','bridge-next'])cpSync(join(prior,'agreed',name),join(data,name),{recursive:true});
 const promise=await verifySource(data,'promise'),query=await verifySource(data,'next');
 assert.deepEqual(promise,old.promise);assert.deepEqual(query,old.query);
 const previous=read(join(data,'next/record.json')),then=previous.event.time*1000;
 const inbound=previous.wire.messages.findLast(m=>m.source?.kind==='plugin:dsh-onebot');
 const toldAt=then+60000,askedAt=toldAt+86400000;
 let replyId;
 await withRoom(data,'result',async(lab,ctx,channels)=>{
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
  const follow=await at(toldAt,()=>storeTurn(data,'result','owner',report,940,lab,2));
  assert.equal(follow.wire.messages.findLast(m=>m.role==='assistant').content[0].text,spoken.text);
 });
 await checkAnswerSource(replyId,spoken.text);
 const capture=(id,words,mid)=>withRoom(data,id,lab=>storeTurn(data,id,'owner',words,mid,lab));
 const frame=await at(askedAt,()=>capture('later',question,941));
 const result=await verifySource(data,'result'),later=await verifySource(data,'later');
 assert.equal(result.words,report);assert.equal(later.words,question);assert.equal(result.session,query.session);assert.equal(later.session,query.session);
 assert.equal(read(join(data,'later/record.json')).event.time-read(join(data,'result/record.json')).event.time,86400);
 const evidence=frame.companionState.relationsView.evidence;
 save(join(root,'sources.json'),{suggestion:old.suggestion,agreementReply:{sourceId:replyId,text:spoken.text,request:spoken.requestSha256},promise,result,later,evidence});
 assert.deepEqual(evidence.map(e=>e.sourceId),[old.suggestion.sourceId,promise.sourceId,result.sourceId]);
 assert.equal(evidence.at(-1).afterReplySourceId,replyId);
 mkdirSync(join(root,'model'));const c=read(join(data,'later/input.json')).cases[0];
 save(join(root,'model/input.json'),{phase:'recall',cases:[{...c,id:'result'}]});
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
if(mode==='prepare')await prepare();else if(mode==='verify')await verify();else throw Error('expected prepare or verify');
