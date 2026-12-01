import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {matchingOwner} from '../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {generatePublicReply} from '../integrations/dsh/ordinary-reply.mjs';
import {checkCall} from './month-choice-replay.mjs';

const json=(dir,path)=>JSON.parse(readFileSync(join(dir,path),'utf8'));
const sha=data=>createHash('sha256').update(data).digest('hex');
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const labels={original:'只留聊天原档',draft:'结果笔记仍在草稿',published:'已确认发布',stopped:'发布后停用结果出处'};
function keep(path,body){
 try{writeFileSync(path,body,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;assert.equal(readFileSync(path,'utf8'),body);}
}

export async function report(dir,old,branches,formation,{previous,noteFrom,questions,states,notePath}){
 const {sources,plan,snapshot,oldSession}=await previous(old,branches),body=noteFrom(formation,sources);
 const {variant='standard',...saved}=json(dir,'sources.json');
 assert.deepEqual(saved,{sources,plan,snapshot,oldSession,body});
 const question=questions[variant];assert.ok(question);
 const {cases}=json(dir,'input.json'),answers=json(dir,'answers.json');
 assert.deepEqual(cases.map(c=>c.id),states);assert.deepEqual(answers.map(r=>r.id),states);
 assert.deepEqual(json(dir,'low-moved.json'),{ok:true,count:answers.reduce((sum,r)=>sum+r.calls.length,0)});
 assert.equal(new Set(cases.map(c=>c.frame.sessionId)).size,states.length);
 const sections=[];
 for(const [i,c] of cases.entries()){
  const {id,frame}=c,arm=join(dir,id),home=join(arm,'local-only'),r=json(arm,'record.json');
  const db=new Database(join(home,'ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
  try{
   const rec=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.id).data);
   assert.ok(rec.status==='recorded'&&!rec.generated);
   for(const key of ['wire','wireSha256','memories','turn','sessionId','snapshotId','controlHead','recordedAt'])assert.deepEqual(r[key],rec[key]);
   assert.deepEqual(frame.memories,rec.memories.map(({ref,title,text,sourceIds,reading})=>({ref,title,text,sourceIds,...(reading?{reading}:{})})));
   for(const key of ['workspace','sessionId','currentDialogue','reflection','reflectionDialogue','journalExpression','publicDialogue','speaker'])assert.deepEqual(frame[key],rec[key]);
   assert.deepEqual(frame.companionState.relationsView,rec.companionState?.relationsView);
  }finally{db.close();}
  assert.equal(r.turn,1);assert.equal(r.sessionId,frame.sessionId);assert.notEqual(r.sessionId,oldSession);
  assert.equal(new Date(r.recordedAt).toISOString().slice(0,10),'2026-12-29');
  assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
  const wire=r.wire.messages;
  assert.deepEqual(wire.filter(m=>m.role==='assistant'||m.source.kind==='user').map(m=>m.content[0].text),[question]);
  assert.deepEqual(c.messages,wire.map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
  assert.deepEqual(frame.currentDialogue,[{role:'user',text:question}]);
  const published=id==='published',resultNote=r.memories.find(n=>n.path===notePath);
  assert.equal(!!resultNote,published);assert.equal(JSON.stringify(c.messages).includes(body),published);
  if(id==='original'||id==='draft')assert.equal(r.snapshotId,snapshot);
  if(id!=='original'){
   assert.ok(r.control.reviewId&&r.control.candidateId);
   assert.ok(r.control.reviewedAt>=Date.UTC(2026,11,28,21,10)&&r.control.reviewedAt<Date.parse(r.recordedAt));
  }
  if(id==='stopped'){assert.equal(r.control.stoppedSourceId,sources[1].sourceId);assert.ok(r.control.operationId);}
  const root=join(home,'owner'),bindings=new Database(join(root,'workbench.sqlite'),{readonly:true,fileMustExist:true});
  try{
   const get=bindings.prepare('SELECT data FROM companion_channels WHERE id=?');
   assert.ok(matchingOwner(JSON.parse(get.get(oldSession).data),JSON.parse(get.get(r.sessionId).data)));
  }finally{bindings.close();}
  const tree=await MemoryTree.open(root,{dataHome:home});
  try{
   assert.equal((await tree.current()).snapshotId,r.snapshotId);
   const view=await tree.beginView();
   try{
    if(published){
     assert.equal(resultNote.text,body);assert.deepEqual(resultNote.sourceIds.toSorted(),sources.map(s=>s.sourceId).sort());
     const entry=await tree.read(view.viewId,notePath);assert.equal(entry.body,body);assert.deepEqual(entry.originals.map(o=>o.eventId).sort(),resultNote.sourceIds.toSorted());
    }else if(id==='draft'||id==='original')assert.ok(!(await tree.entries(view.viewId)).some(n=>n.path===notePath));
   }finally{await tree.release(view.viewId);}
   if(published||id==='stopped'){
    assert.equal(new Date(JSON.parse(tree.latest().publication_info).at).toISOString().slice(0,10),'2026-12-28');
   }
   const proposed=await tree.original(plan.sourceId);assert.ok(!proposed.corrected);assert.equal(JSON.parse(proposed.text).text,plan.text);
   if(id==='stopped')await assert.rejects(tree.original(sources[1].sourceId),/source_unavailable/u);
   else{
    for(const s of sources){
     const original=await tree.original(s.sourceId),capture=JSON.parse(original.text);
     assert.ok(!original.corrected&&capture.turnKey.endsWith(':'+s.receipt));assert.equal(capture.channel,s.session);
     assert.deepEqual(capture.dialogue.filter(m=>m.role==='user').map(m=>m.text),[s.text]);
    }
   }
  }finally{await tree.close();}
  let n=0;const row=answers[i];
  const reply=await generatePublicReply(frame,c.messages,async(kind,messages)=>{
   const call=row.calls[n++];assert.equal(call.kind,kind);assert.deepEqual(call.messages,messages);checkCall(call);
   if(!published){assert.ok(!JSON.stringify(messages).includes(body));assert.ok(!JSON.stringify(messages).includes(sources[1].text));}
   return call.result;
  });
  assert.equal(n,row.calls.length);assert.ok(!reply.withheld&&reply.text.trim());assert.equal(reply.text,row.text);
  assert.deepEqual(reply.consultedMemories,row.consultedMemories);assert.deepEqual(reply.outingEvidence,row.outingEvidence);
  const spoken=row.calls.findLast(call=>call.kind==='low'&&call.result.text===row.text);assert.ok(spoken);
  const outcome=reply.outingEvidence.find(e=>e.kind==='结果'),proposal=reply.outingEvidence.find(e=>e.kind==='提议');
  assert.equal(!!outcome,published);if(outcome)assert.equal(outcome.ref,resultNote.ref);
  for(const e of reply.outingEvidence){
   const note=r.memories.find(n=>n.ref===e.ref);assert.ok(note.text.includes(e.cue)&&note.text.includes(e.quote));
   if(e.kind==='提议')assert.ok(note.sourceIds.includes(plan.sourceId));
  }
  if(variant==='venue'&&!published){
   assert.ok(proposal,'the published proposal is still readable');
   assert.match(reply.text,/旧书馆|装订桌/u);
  }
  assert.doesNotMatch(reply.text,/tool_call|fish_memory_|记岔了|路边听|原路回去|帽檐/u);
  if(published)assert.match(reply.text,/(?:哪[家儿里]|两家|一家|哪一个地方|都)[^。！？]{0,6}(?:没|未)去|哪里都没有去/u);
  else{
   assert.doesNotMatch(reply.text,/(?:哪[儿里家]|两家)[也都]没(?:有)?去/u);
   assert.match(reply.text,/想不|记不|不记|不太记|不.{0,3}清楚|说不|没(?:有)?把握|不敢|不确定|拿不准|核不准|没.{0,3}(?:印象|记准)|不晓得|不知道|没有.{0,10}结果/u);
  }
  const shown=[];
  if(proposal)shown.push('<p>当时小鲸鱼问<br>'+esc(plan.text)+' <a href="sources/plan.json">提议原件</a></p>');
  if(published)shown.push('<p>结果笔记<br>'+esc(body)+'</p><p>主人后来亲口说<br>'+esc(sources[1].text)+' <a href="sources/outcome.json">主人原件</a></p>');
  if(!shown.length)shown.push('<p>本轮没有读到能说明结果的已发布笔记。</p>');
  const proof={sessionId:r.sessionId,recordedAt:r.recordedAt,question,text:row.text,route:spoken.result.route,attemptId:spoken.attemptId,requestSha256:spoken.result.requestSha256,evidence:reply.outingEvidence};
  keep(join(arm,'reply.json'),JSON.stringify(proof,null,2)+'\n');
  sections.push('<section><div><h2>'+labels[id]+'</h2><blockquote>'+esc(row.text)+'</blockquote><a href="'+id+'/reply.json">这条模型实答</a></div><div>'+shown.join('')+'<a href="'+id+'/record.json">这轮实际输入</a></div></section>');
 }
 mkdirSync(join(dir,'sources'),{recursive:true});
 for(const [name,s] of [['plan',plan],['clue',sources[0]],['outcome',sources[1]]])keep(join(dir,'sources',name+'.json'),JSON.stringify(s,null,2)+'\n');
 const html='<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>隔天再问最后去了哪里</title><style>body{margin:2rem auto;max-width:62rem;padding:0 1rem;font:17px/1.65 system-ui;color:#203b40}section{border-top:1px solid #adc4c4;display:grid;grid-template-columns:1fr 1fr;gap:2rem;padding:1rem 0}blockquote{margin:0 0 .8rem;background:#edf5f1;padding:1rem}h2{font-size:1.15rem}a{color:#17586b}@media(max-width:700px){section{display:block}}</style><h1>隔天再问最后去了哪里</h1><p>主人在新的私聊里只问“'+esc(question)+'”</p>'+sections.join('')+'<p><a href="answers.json">整场模型调用</a> · <a href="input.json">四组新私聊输入</a></p></html>';
 keep(join(dir,'隔天再问最后去了哪里.html'),html);
}
