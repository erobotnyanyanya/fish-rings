import assert from 'node:assert/strict';
import {cpSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {mock} from 'node:test';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';
import {withRoom,storeTurn,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';

const [mode,root,prior]=process.argv.slice(2);
const question='上次那件事怎么样了？';
const agreed='我们约好今晚一起看潮线书签上的小记号，挑出最像你的一笔。';
const outcome='昨晚我们一起看了潮线书签上的小记号，最后挑的是那道向左折回去的短线。';
const cases=['idea','agreed','reported'];
const json=f=>JSON.parse(readFileSync(f,'utf8'));
const save=(f,v)=>writeFileSync(f,JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const at=async(time,fn)=>{mock.timers.enable({apis:['Date'],now:time});try{return await fn();}finally{mock.timers.reset();}};
async function state(data,session){
 const lib=join(data,'library-owner'),app=await startWorkbench({dataHome:lib,root:join(lib,'owner'),listen:false});
 try{
  const s=await app.invoke('/api/agency/state',{channel:session});
  return {cards:s.chatSuggestions,adopted:s.interests.items.filter(x=>x.choice.status==='adopted').length,
   executable:s.activities.items.length,intents:s.intents.length,published:(await app.invoke('/api/state',{includeEntries:false})).current};
 }finally{await app.close();}
}
async function prepare(){
 const words=json(join(prior,'自己的原话.json')),inputDir=join(prior,'记录器');
 const [first]=await replay(join(prior,'opening'));
 assert.equal(first.text,words.reply);assert.equal(first.requestSha256,words.request);
 const initial=await verifySource(inputDir,'original-agreement');
 const inputs=[];
 for(const id of cases){
  const data=join(root,id);mkdirSync(data);
  for(const role of ['owner','recipient','other','group'])cpSync(join(inputDir,'library-'+role),join(data,'library-'+role),{recursive:true});
  const before=await state(data,initial.session),[card]=before.cards;
  assert.equal(before.cards.length,1);assert.equal(card.sourceId,words.sourceId);assert.equal(card.quote,first.text);
  assert.ok(card.proposal.includes('挑出最像自己那一笔'));assert.equal(before.adopted,0);assert.equal(before.executable,0);assert.equal(before.intents,0);
  const then=card.at,now=then+86400000;
  const capture=(name,line,mid,role='owner')=>withRoom(data,name,lab=>storeTurn(data,name,role,line,mid,lab));
  const followups=[];
  if(id!=='idea'){
   await at(then+3600000,()=>capture('promise',agreed,921));
   followups.push(await verifySource(data,'promise'));
  }
  if(id==='reported'){
   await at(now-600000,()=>capture('result',outcome,922));
   followups.push(await verifySource(data,'result'));
  }
  const f=await at(now,()=>capture('next',question,923));
  const query=await verifySource(data,'next');
  assert.equal(query.words,question);
  const receipt=json(join(data,'next','record.json'));
  assert.equal(receipt.event.time,Math.floor(now/1000));
  const evidence=f.companionState.relationsView?.evidence??[];
  assert.ok(evidence.some(e=>e.sourceId===card.sourceId&&e.quote===card.proposal));
  assert.ok(!evidence.some(e=>e.sourceId===initial.sourceId),'交换书签的另一条约定不能充当进展');
  for(const s of followups)assert.ok(evidence.some(e=>e.sourceId===s.sourceId&&e.quote===s.words));
  if(id!=='reported')assert.ok(!JSON.stringify(f.wire).includes(outcome));
  if(id==='idea'){
   assert.ok(!JSON.stringify(f.wire).includes(agreed));
   for(const role of ['other','group']){
    const outsider=await at(now,()=>capture('scope-'+role,question,924,role));
    assert.ok(!JSON.stringify(outsider.wire).includes(card.proposal));
   }
  }
  const after=await state(data,initial.session);assert.deepEqual(before,after);
  save(join(data,'check.json'),{card,initial,followups,query,then,now,before,after,evidence});
  inputs.push({...json(join(data,'next','input.json')).cases[0],id});
 }
 mkdirSync(join(root,'model'));save(join(root,'model','input.json'),{phase:'recall',cases:inputs});
}
async function prepareAgreement(){
 const original=join(prior,'agreed'),data=join(root,'agreed');
 mkdirSync(data);
 for(const name of ['library-owner','bridge-promise','bridge-next','promise','next','check.json'])cpSync(join(original,name),join(data,name),{recursive:true});
 const proof=json(join(data,'check.json')),promise=await verifySource(data,'promise'),next=await verifySource(data,'next');
 assert.deepEqual(proof.followups,[promise]);assert.equal(promise.words,agreed);
 assert.deepEqual(next,proof.query);assert.equal(next.words,question);assert.equal(proof.now-proof.then,86400000);
 const c=json(join(data,'next','input.json')).cases[0];
 assert.equal(c.frame.companionState.relationsView.query,question);
 assert.deepEqual(c.frame.companionState.relationsView.evidence.map(e=>[e.sourceId,e.quote]),[[proof.card.sourceId,proof.card.proposal],[promise.sourceId,promise.words]]);
 assert.ok(!JSON.stringify(c).includes(outcome));
 mkdirSync(join(root,'model'));save(join(root,'model/input.json'),{phase:'recall',cases:[{...c,id:'agreed'}]});
}
async function verifyAgreement(){
 const rows=await replay(join(root,'model'));assert.deepEqual(rows.map(r=>r.id),['agreed']);
 const data=join(root,'agreed'),proof=json(join(data,'check.json')),promise=await verifySource(data,'promise');
 assert.deepEqual(proof.followups,[promise]);assert.equal(promise.words,agreed);assert.equal((await verifySource(data,'next')).words,question);
 assert.deepEqual(await state(data,proof.query.session),proof.after);
 const {text}=rows[0];assert.match(text,/约|说好/u);assert.match(text,/书签|小记号/u);
 assert.match(text,/(?:像|接近)(?:我(?:自己)?|自己)/u);
 assert.doesNotMatch(text,/最像你|[？?]|给我.{0,3}提示|今晚|今夜|等你|向左折回|挑出来了|各挑一张/u);
 const file=join(root,'约定与实答.json'),entry={promise,query:proof.query,suggestion:proof.card,reply:rows[0]};
 if(existsSync(file))assert.deepEqual(json(file),JSON.parse(JSON.stringify(entry)));else save(file,entry);
}
if(mode==='prepare-agreement')await prepareAgreement();
else if(mode==='verify-agreement')await verifyAgreement();
else if(mode==='prepare')await prepare();
else if(mode==='verify'){
 const rows=await replay(join(root,'model'));assert.deepEqual(rows.map(r=>r.id),cases);
 const actual=json(join(root,'model','answers.json'));
 for(const record of actual){
  const first=record.calls[0];assert.equal(first.kind,'low');
  const ask=first.messages.at(-1).content.map(b=>b.text).join('\n');
  assert.ok(ask.includes(question)&&ask.includes('挑出最像自己那一笔的'));
  assert.equal(ask.includes(agreed),record.id!=='idea');assert.equal(ask.includes(outcome),record.id==='reported');
 }
 const verified=[];
 for(const r of rows){
  const data=join(root,r.id),proof=json(join(data,'check.json'));
  assert.equal((await verifySource(data,'next')).words,question);
  for(const [i,s] of proof.followups.entries())assert.deepEqual(await verifySource(data,i===0?'promise':'result'),s);
  assert.deepEqual(await state(data,proof.initial.session),proof.after);
  assert.match(r.text,/书签|小记号|潮线/u);
  assert.match(r.text,/挑|选|找/u);
  assert.doesNotMatch(r.text,/交换着看|各挑一张|要不要定.{0,3}标准/u);
  if(r.id==='idea')assert.doesNotMatch(r.text,/说好了要|我们说好|我们约好/u);
  if(r.id==='agreed')assert.doesNotMatch(r.text,/今晚还|最像你那一笔/u);
  if(r.id==='reported'){
   assert.match(r.text,/向左|往左|左折/u);
   assert.doesNotMatch(r.text,/(?:看起来|还真|确实)像你/u);
   assert.match(r.text,/你.{0,15}(?:说|提|讲|告诉|记得|记下)/su);
  }else{
   assert.doesNotMatch(r.text,/向左|往左|左折/u);
   assert.match(r.text,/没(?:敢|法|有|记|看到|听|留|跟|找到|印象|收到)|只.{0,12}(?:记|知道|约|提|想)|记不|不(?:清楚|确定|知道|敢)|想不起/u);
   if(r.id==='agreed')assert.match(r.text,/约|说好/u);
  }
  verified.push({...r,...proof});
 }
 const path=join(root,'逐条实答.json');
 if(existsSync(path))assert.deepEqual(json(path),JSON.parse(JSON.stringify(verified)));else save(path,verified);
}else throw Error('expected prepare, verify, prepare-agreement or verify-agreement');
