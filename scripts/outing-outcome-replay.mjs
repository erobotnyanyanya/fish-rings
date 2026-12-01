import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {cpSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import Database from 'better-sqlite3';
import {createAssistantMessage} from '../integrations/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {record,replay} from './outing-followup-replay.mjs';

const question='那晚我们最后去哪了？';
const result='那晚我们最后哪家也没去';
const json=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const save=(dir,name,data)=>writeFileSync(join(dir,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const digest=obj=>createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const dialogue=wire=>wire.messages.filter(m=>m.role==='assistant'||m.source.kind==='user');
const words=m=>m.content.map(b=>b.text).join('\n');

function persisted(dir){
 const base=join(dir,'session-log');
 const logs=readdirSync(base,{recursive:true}).filter(f=>f.endsWith('session.v4.jsonl'));
 assert.equal(logs.length,1);
 const [first,...events]=readFileSync(join(base,logs[0]),'utf8').trimEnd().split(/\r?\n/u).map(s=>JSON.parse(s));
 const {type,...header}=first;
 assert.equal(type,'session');
 return {header,events};
}

// The recorder acknowledgement is local. Resume a new copy of its complete
// event log with the verified model reply in that slot. Preserve the original
// user message IDs, memory retirement events and turn boundaries.
async function prepare(dir,previous,stage){
 const before=stage==='before',from=before?join(previous,'ferry'):previous;
 const lastRecord=json(from,'record.json'),native=before?persisted(from):json(from,'native.json');
 const verified=(await replay(previous)).find(r=>r.id===(before?'ferry':'before'));
 const {checkpoint,history}=completedTurn(lastRecord,native,verified);
 mkdirSync(dir);
 cpSync(join(from,'local-only'),join(dir,'local-only'),{recursive:true,errorOnExist:true,force:false});
 save(dir,'checkpoint.json',checkpoint);
 const turn=await record(dir,stage,before?question:result,null,checkpoint,{history,lastRecord});
 save(dir,'input.json',{phase:before?'outing-outcome':'recall',cases:[turn]});
}

export function completedTurn(lastRecord,native,verified){
 assert.equal(verified.sessionId,lastRecord.sessionId);
 assert.equal(native.header.id,lastRecord.sessionId);
 assert.equal(digest(lastRecord.wire),lastRecord.wireSha256);
 const ack=native.events.findLast(e=>e.type==='assistant/message');
 assert.equal(ack.data.turn,lastRecord.turn);
 assert.equal(ack.data.message.source.provider,'fish-rings-local-recorder');
 assert.ok(words(ack.data.message).includes(lastRecord.receipt.slice(0,8)));
 assert.deepEqual(native.events.slice(ack.seq+1,ack.seq+3).map(e=>e.type),['step/end','turn/end']);
 const message=createAssistantMessage({source:verified.route,content:[{type:'text',text:verified.text}]});
 const history=[...dialogue(lastRecord.wire),message];
 const checkpoint={header:native.header,events:native.events.map(e=>e===ack?{...e,data:{...e.data,message,stream:[]}}:e),requestSha256:verified.requestSha256};
 return {checkpoint,history};
}

export async function verify(dir,previous){
 const before=join(dir,'before'),after=join(dir,'after'),joint=join(dir,'session');
 const old=json(join(previous,'ferry'),'record.json'),r3=json(before,'record.json'),r4=json(after,'record.json');
 const records=[old,r3,r4];
 const proposal=(await replay(previous)).find(r=>r.id==='ferry');
 const [unknown]=await replay(before),[reported]=await replay(after);
 const expected=dialogue(old.wire).map(words);
 assert.equal(expected.at(-1),'晚上想听船鸣笛那回');
 assert.equal(r3.sessionId,old.sessionId);assert.equal(r4.sessionId,old.sessionId);
 assert.equal(unknown.sessionRun,reported.sessionRun);assert.ok(unknown.sessionRun);
 assert.equal(unknown.sessionId,old.sessionId);assert.equal(reported.sessionId,old.sessionId);
 assert.deepEqual(records.map(r=>r.turn),[2,3,4]);
 assert.deepEqual(dialogue(r3.wire).map(words),[...expected,proposal.text,question]);
 assert.deepEqual(dialogue(r4.wire).map(words),[...expected,proposal.text,question,unknown.text,result]);
 for(const [i,folder] of [before,after].entries()){
  const prev=records[i],rec=records[i+1],original=i?json(before,'native.json'):persisted(join(previous,'ferry'));
  const checkpoint=json(folder,'checkpoint.json'),answer=i?unknown:proposal;
  assert.equal(checkpoint.requestSha256,answer.requestSha256);
  assert.deepEqual(checkpoint.header,original.header);assert.equal(checkpoint.events.length,original.events.length);
  const ack=original.events.findLast(e=>e.type==='assistant/message');
  const model=checkpoint.events[ack.seq];
  assert.deepEqual(checkpoint.events.slice(0,ack.seq),original.events.slice(0,ack.seq));
  assert.deepEqual(checkpoint.events.slice(ack.seq+1),original.events.slice(ack.seq+1));
  assert.equal(words(model.data.message),answer.text);
  assert.equal(model.data.message.source.provider,answer.route.provider);
  assert.equal(model.data.message.source.model,answer.route.model);
  assert.deepEqual(dialogue(rec.wire).slice(0,-1),[...dialogue(prev.wire),model.data.message]);
  assert.equal(digest(rec.wire),rec.wireSha256);assert.equal(rec.snapshotId,old.snapshotId);
  const c=json(folder,'input.json').cases[0];
  const db=new Database(join(folder,'local-only','ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
  try{
   const receipt=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(rec.receipt).data);
   assert.equal(receipt.status,'recorded');assert.equal(receipt.generated,false);
   assert.deepEqual(rec.wire,receipt.wire);assert.deepEqual(rec.memories,receipt.memories);
   for(const key of ['workspace','sessionId','currentDialogue','reflection','reflectionDialogue','publicDialogue','journalExpression','speaker'])assert.deepEqual(c.frame[key],receipt[key]);
   assert.deepEqual(c.frame.companionState.relationsView,receipt.companionState?.relationsView);
   assert.deepEqual(c.frame.memories,receipt.memories.map(({ref,text,title,sourceIds,reading})=>({ref,text,title,sourceIds,...(reading?{reading}:{})})));
  }finally{db.close();}
  assert.deepEqual(c.messages,rec.wire.messages.filter(m=>m.role==='system'||m.source.kind==='fish-rings-memory'||m.role==='assistant'||m.source.kind==='user').map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
  assert.deepEqual(c.frame.currentDialogue,[{role:'user',text:i?result:question}]);
 }
 const packet=json(joint,'continuation.json'),all=[...json(before,'answers.json'),...json(after,'answers.json')];
 assert.deepEqual(json(joint,'input.json'),json(before,'input.json'));
 assert.deepEqual(json(joint,'answers.json'),all);
 assert.deepEqual(json(joint,'low-moved.json'),{ok:true,count:all.reduce((n,r)=>n+r.calls.length,0)});
 assert.equal(packet.sessionRun,unknown.sessionRun);assert.equal(packet.openingRequest,unknown.requestSha256);
 assert.deepEqual(packet.cases,json(after,'input.json').cases);
 assert.ok(!JSON.stringify(json(before,'input.json')).includes(result));
 assert.ok(all[0].calls.every(c=>!JSON.stringify(c.messages).includes(result)));
 const home=join(after,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 try{
  assert.equal((await tree.current()).snapshotId,old.snapshotId);
  const note=old.memories.find(m=>m.ref===proposal.alignment?.ref);
  assert.equal(note?.path,'choices/outing-1.md');assert.deepEqual(proposal.refs,[note.ref]);
  const view=await tree.beginView();
  try{
   const entry=await tree.read(view.viewId,note.path);
   assert.equal(entry.body,note.text);
   assert.deepEqual(entry.originals.map(o=>o.eventId).sort(),note.sourceIds.toSorted());
  }finally{await tree.release(view.viewId);}
  const sources=[];
  for(const file of ['1-2.json','1-3.json']){
   const source=json(join(previous,'sources'),file),entry=await tree.original(source.sourceId);
   const capture=JSON.parse((await tree.original(source.turnSource)).text);
   assert.ok(note.sourceIds.includes(source.sourceId)&&!entry.corrected);assert.equal(capture.channel,source.session);
   assert.ok(capture.turnKey.endsWith(':'+source.receipt));
   if(source.role==='assistant'){
    const actual=JSON.parse(entry.text);assert.equal(actual.requestSha256,source.model);assert.equal(actual.text,source.text);
   }else assert.equal(capture.dialogue[0].text,source.text);
   sources.push(source);
  }
  for(const [rec,line] of [[r3,question],[r4,result]]){
   const entry=await tree.original(rec.sourceId),capture=JSON.parse(entry.text);
   assert.ok(!entry.corrected);assert.equal(capture.channel,old.sessionId);
   assert.ok(capture.turnKey.endsWith(':'+rec.receipt));assert.deepEqual(capture.dialogue.filter(l=>l.role==='user').map(l=>l.text),[line]);
   sources.push({role:'user',sourceId:rec.sourceId,receipt:rec.receipt,session:rec.sessionId,turn:rec.turn,text:line});
  }
  return {proposal,unknown,reported,sources,sessionId:old.sessionId,sessionRun:unknown.sessionRun,snapshot:old.snapshotId};
 }finally{await tree.close();}
}

async function report(dir,previous){
 const run=await verify(dir,previous);
 const rows=['before','after'].map(stage=>json(join(dir,stage),'answers.json')[0]);
 const [reason,plan,asked,told]=run.sources;
 assert.match(run.unknown.text,/旧书馆/u);
 assert.match(run.unknown.text,/提[过议]|想去|打算|建议|提的是/u);
 assert.match(run.unknown.text,/没把握|没记准|记不|不[大太]?清楚|拿不准|说不[上准]|没底|不敢|不确定|不能确定/u);
 assert.match(run.reported.text,/(?:哪[家儿里]?[也都]|两家[也都]?|都)没(?:有)?去/u);
 assert.doesNotMatch(run.reported.text,/我(?:记[错岔]|弄错)|我想起来了/u);
 for(const [i,row] of rows.entries()){
  const reader=row.calls[0];assert.equal(reader.kind,'dialogue');
  const picked=JSON.parse(reader.result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
  assert.ok(picked.proposal?.trim()&&run.proposal.text.includes(picked.proposal));
  if(!i)assert.equal(picked.outcome,null);
  else{
   const {材料}=JSON.parse(reader.messages[1].content[0].text);
   assert.equal(picked.outcome.quote,result);
   assert.deepEqual(材料[picked.outcome.index],{index:picked.outcome.index,谁:'主人',原话:result});
  }
 }
 const store=join(dir,'sources');mkdirSync(store,{recursive:true});
 function keep(path,data){
  try{writeFileSync(path,data,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;assert.equal(readFileSync(path,'utf8'),data);}
 }
 for(const [name,source] of Object.entries({reason,plan,asked,told,recall:run.proposal})){
  keep(join(store,name+'.json'),JSON.stringify(source,null,2)+'\n');
 }
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const q=(file,label,s)=>'<p><a href="'+file+'">'+label+'</a><br>'+esc(s)+'</p>';
 const html='<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>那晚最后去哪了</title><style>body{max-width:64rem;margin:2.5rem auto;padding:0 1rem;color:#233c43;font:17px/1.65 system-ui}h2{font-size:1.15rem}section{border-top:1px solid #abc;display:grid;grid-template-columns:1fr 1fr;gap:2rem}blockquote{margin:0;padding:.8rem 1rem;background:#eaf2ef}p{margin:.7rem 0}a{color:#15586b}@media(max-width:700px){section{display:block}}</style><h1>那晚最后去哪了？</h1><p>船鸣笛那回 · 同一主人私聊 · ENGCORE 隔离 DSH</p>'+
  '<section><div><h2>接续点</h2>'+q('sources/recall.json','第 2 轮 · 小鲸鱼实答',run.proposal.text)+'</div><div><h2>当时商量的原话</h2>'+q('sources/reason.json','主人转达的消息',reason.text)+q('sources/plan.json','小鲸鱼的提议',plan.text)+'</div></section>'+
  '<section><div><h2>主人告知以前</h2>'+q('sources/asked.json','第 3 轮 · 主人',asked.text)+'<blockquote>'+esc(run.unknown.text)+'</blockquote><p><a href="before/answers.json">小鲸鱼实答及逐次模型回执</a></p></div><div><h2>此时能核对什么</h2>'+q('sources/plan.json','当时的提议',plan.text)+'<p>本轮能对上去处的提议，找不到成行结果。<a href="before/input.json">查看本轮完整输入</a></p></div></section>'+
  '<section><div><h2>主人告知以后</h2>'+q('sources/told.json','第 4 轮 · 主人',told.text)+'<blockquote>'+esc(run.reported.text)+'</blockquote><p><a href="after/answers.json">小鲸鱼实答及逐次模型回执</a></p></div><div><h2>结果的出处</h2>'+q('sources/told.json','主人在这轮补充',told.text)+'<p>先前“今晚就去那儿吧？”仍是当时的提议。<a href="after/input.json">查看本轮完整输入</a></p></div></section>'+
  '<p><a href="session/answers.json">同一隔离进程的两轮回执</a> · <a href="session/continuation.json">收到第 3 轮实答后送入的续聊</a></p></html>';
 keep(join(dir,'那晚最后去哪了.html'),html);
}

if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
 const [mode,dir,previous]=process.argv.slice(2);
 if(mode==='--before'||mode==='--after')await prepare(dir,previous,mode.slice(2));
 else if(mode==='--verify')console.log(JSON.stringify(await verify(dir,previous),null,2));
 else if(mode==='--report')await report(dir,previous);
 else throw Error('Use --before <new dir> <previous branches>, --after <new dir> <before>, or --verify / --report <run> <previous branches>.');
}
