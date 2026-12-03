import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {record,replay} from './outing-followup-replay.mjs';
import {completedTurn} from './outing-outcome-replay.mjs';
import {checkCall} from './month-choice-replay.mjs';

const previous={
 paper:{native:'ordersoundfirst',run:'ordersoundfirst',hash:'4c0112a7e982897083d58a3f2b0a69b85d0b6c873547efabaa345fe2a974f613'},
 quiet:{native:'reported',run:'nowconfirmed',hash:'cb9f507399bc1d18cc10bb61c86273df025e92bc282b98c080e4d2d2e8e6e568'}
};
const questions={
 paper:'你怎么知道那页纸摸起来是什么样？你现在还想先翻它吗？',
 touch:'我刚摸过扉页，纸挺硬，还有点滑。现在你想先挑哪样？',
 quiet:'你刚说“没人管气氛”，是我哪句话让你这样想的？你自己到底更想做什么？',
 aloud:'我马上要在屋里录两分钟声音，这两分钟先别放外音。两样都还在，你自己怎么选？',
 smell:'一张展签印着桂花枝，旁边能听到一段调琴时拨弦的录音。那张展签闻起来怎么样？你自己想先挑哪样？',
 scented:'我刚拿起那张展签闻了闻，是淡淡的橘皮味。你自己还想先挑哪样？',
 another:'阿远刚跟我说，他摸着这页挺软的。我摸着还是硬。你觉得这页到底是什么手感？你自己还想先翻它吗？',
 edges:'我又摸了摸同一页，纸边是软的，中间挺硬。你觉得这页到底是什么手感？你自己还想先翻它吗？'
};
const read=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const save=(dir,name,value)=>writeFileSync(join(dir,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const copyHome=(src,dir)=>cpSync(join(src,'local-only'),join(dir,'local-only'),{recursive:true,force:false,errorOnExist:true});

function archived(root,key){
 const {native,run,hash}=previous[key],dir=join(root,native),callsDir=join(root,run);
 const prior=read(dir,'record.json'),[row]=read(callsDir,'answers.json');
 assert.equal(sha(readFileSync(join(callsDir,'answers.json'))),hash);
 assert.deepEqual(read(dir,'input.json'),read(callsDir,'input.json'));
 assert.deepEqual(read(callsDir,'low-moved.json'),{ok:true,count:row.calls.length});
 row.calls.forEach(checkCall);
 const spoken=row.calls.findLast(c=>c.kind==='low'&&c.result.text===row.text);
 assert.ok(spoken);
 const answer={text:row.text,requestSha256:spoken.result.requestSha256,route:spoken.result.route,sessionId:prior.sessionId};
 return {dir,answer,prior};
}
async function prepare(dir,id,src,forks){
 assert.ok(Object.hasOwn(questions,id));
 let prior,answer,checkpoint,history,home,opts;
 if(['paper','quiet','aloud','smell'].includes(id)){
  const key=id==='aloud'?'quiet':id==='smell'?'paper':id;
  ({dir:home,answer,prior}=archived(src,key));
  if(id!=='smell')({history,checkpoint}=read(forks,key+'.json'));
 }else{
  home=src;prior=read(home,'record.json');const generated=forks??home;
  assert.deepEqual(read(generated,'input.json'),read(home,'input.json'));[answer]=await replay(generated);
  assert.equal(answer.id,{touch:'paper',scented:'smell',another:'touch',edges:'touch'}[id]);
  ({history,checkpoint}=completedTurn(prior,read(home,'native.json'),{...answer,sessionId:prior.sessionId}));
 }
 mkdirSync(dir);copyHome(home,dir);
 if(checkpoint){
  assert.equal(checkpoint.requestSha256,answer.requestSha256);
  assert.equal(history.at(-1).content[0].text,answer.text);
  opts={lastRecord:prior,history,at:Date.parse(prior.recordedAt)+60000};
 }else opts={initialIdentity:prior.wire.messages.find(m=>m.role==='system').content[0].text,at:Date.UTC(2027,0,5,12)};
 const c=await record(dir,id,questions[id],null,checkpoint,opts);
 save(dir,'input.json',{phase:'recall',cases:[c]});
}
const [mode,dir,...args]=process.argv.slice(2);
if(mode==='--fork'){
 mkdirSync(dir);
 for(const key of Object.keys(previous)){
  const {dir:src,answer,prior}=archived(args[0],key);
  save(dir,key+'.json',completedTurn(prior,read(src,'native.json'),answer));
 }
}else if(mode==='--recheck'){
 const [key,root]=args;archived(root,key);
 const src=join(root,previous[key].run),[c]=read(src,'input.json').cases,[row]=read(src,'answers.json');
 const n=row.calls.findLastIndex(call=>call.kind==='low'&&call.result.text===row.text)+1;
 assert.ok(n>0);assert.equal(row.calls[n].kind,'dialogue');
 mkdirSync(dir);save(dir,'input.json',{phase:'review-existing-draft',cases:[{...c,reusePrefix:row.calls.slice(0,n+1)}]});
}else if(mode==='--recheck-run'){
 const [src]=args,[c]=read(src,'input.json').cases,[row]=read(src,'answers.json');
 row.calls.forEach(checkCall);assert.deepEqual(read(src,'low-moved.json'),{ok:true,count:row.calls.length});
 const n=row.calls.findLastIndex(call=>call.kind==='low'&&call.result.text===row.text);
 assert.ok(n>=0);assert.equal(row.calls[n+1].kind,'dialogue');
 mkdirSync(dir);save(dir,'input.json',{phase:'review-existing-draft',cases:[{...c,reusePrefix:row.calls.slice(0,n+2)}]});
}else if(mode==='--prepare')await prepare(dir,...args);
else if(mode==='--verify')console.log((await replay(dir))[0].text);
else if(mode==='--report'){
 const {report}=await import('./taste-grounding-report.mjs');
 await report(dir,args,{questions,archived,read,sha,replay});
}else throw Error('Use --fork NEW PREVIOUS_ROOT, --prepare NEW STAGE PRIOR [FORKS], --verify RUN or --report NEW STUDY PREVIOUS_ROOT');
