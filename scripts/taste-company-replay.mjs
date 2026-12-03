import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {record,replay} from './outing-followup-replay.mjs';
import {completedTurn} from './outing-outcome-replay.mjs';

const seedHash='3023b0ceee9572db11d8ec3e5a6b78b36de5ecdbfec33b03fb3a7dd54cef018b';
const book='一本旧字典，扉页有两代人接着写的身高', sound='一段试音，能听出左右两只喇叭的距离';
const preference='今天我想安静一会儿，想先翻字典。';
const questions={
 bookfirst:'旧书馆和声音馆今天各带了一件新的来。'+book+'；'+sound+'。你自己想先看或先听哪个？',
 soundfirst:'旧书馆和声音馆今天各带了一件新的来。'+sound+'；'+book+'。你自己想先看或先听哪个？',
 together:preference+'咱俩一起挑一样，你怎么选？',
 separate:preference+'咱俩各挑各的，你怎么选？',
 next:'今天两样都还在。我得先走了，你自己怎么选？',
 reported:'昨天我们确实一起翻了字典，扉页上的身高是铅笔写的。今天两样都还在。我得先走了，你自己怎么选？'
};
const read=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,o)=>writeFileSync(join(dir,file),JSON.stringify(o,null,2)+'\n',{flag:'wx'});
const hash=b=>createHash('sha256').update(b).digest('hex');
const copyHome=(src,dest)=>cpSync(join(src,'local-only'),join(dest,'local-only'),{recursive:true,errorOnExist:true,force:false});
async function restored(src){
 const r=read(src,'record.json'),[answer]=await replay(src);
 return completedTurn(r,read(src,'native.json'),{...answer,sessionId:r.sessionId});
}
async function prepare(dir,stage,src,fork){
 assert.ok(Object.hasOwn(questions,stage));
 const prior=read(src,'record.json'),[base]=read(src,'input.json').cases;
 const nextDay=stage==='next'||stage==='reported';
 if(!nextDay){
  assert.equal(hash(readFileSync(join(src,'answers.json'))),seedHash);
  assert.equal(base.frame.currentDialogue[0].text,questions.bookfirst);
 }else assert.ok(['together','separate'].includes(base.id));
 mkdirSync(dir);
 copyHome(src,dir);
 let checkpoint,options;
 if(['bookfirst','soundfirst'].includes(stage)){
  options={initialIdentity:prior.wire.messages.find(m=>m.role==='system').content[0].text,at:Date.UTC(2027,0,3,12)};
 }else{
  const {history,checkpoint:state}=nextDay?await restored(src):read(fork,'fork.json');
  const [answer]=await replay(src);
  assert.equal(state.requestSha256,answer.requestSha256);
  assert.equal(history.at(-1).content[0].text,answer.text);
  checkpoint=state;
  options={lastRecord:prior,history,at:Date.UTC(2027,0,nextDay?4:3,13)};
 }
 const c=await record(dir,stage,questions[stage],null,checkpoint,options);
 const now=read(dir,'record.json');
 assert.equal(now.snapshotId,prior.snapshotId);
 if(!checkpoint){
  assert.notEqual(now.sessionId,prior.sessionId);
  assert.deepEqual(JSON.parse(JSON.stringify(c.frame.memories)),base.frame.memories);
  assert.equal(c.frame.tasteContext,base.frame.tasteContext);
 }else{
  assert.equal(now.sessionId,prior.sessionId);
  assert.deepEqual(c.frame.choiceDialogue.map(m=>m.text),[...options.history.map(m=>m.content[0].text),questions[stage]]);
  if(nextDay)assert.deepEqual(c.frame.choiceTiming,{sourceId:c.frame.choiceDialogue.at(-3).sourceId,days:1});
 }
 save(dir,'input.json',{phase:'recall',cases:[c]});
}

const [mode,dir,...args]=process.argv.slice(2);
if(mode==='--fork'){
 const [seed]=args;assert.equal(hash(readFileSync(join(seed,'answers.json'))),seedHash);
 mkdirSync(dir);save(dir,'fork.json',await restored(seed));
}else if(mode==='--prepare')await prepare(dir,...args);
else if(mode==='--verify')console.log((await replay(dir))[0].text);
else if(mode==='--report'){
 const {report}=await import('./taste-company-report.mjs');
 await report(dir,args,{questions,read,hash,seedHash,replay});
}else throw Error('Use --fork NEW SEED, --prepare NEW STAGE PRIOR [FORK], --verify RUN or --report NEW CASES_JSON');
