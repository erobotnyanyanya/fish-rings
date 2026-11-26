import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {matchingOwner} from '../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function keep(file,data){
 try{writeFileSync(file,data,{flag:'wx'});}
 catch(e){if(e.code!=='EEXIST')throw e;assert.equal(readFileSync(file,'utf8'),data);}
}
const link=(path,label)=>'<a href="'+path+'">'+esc(label)+'</a>';
const words=m=>m.content[0].text;
function validateRecord(c,r,plain){
 assert.equal(c.frame.sessionId,r.sessionId);assert.equal(c.frame.workspace,'own');
 assert.deepEqual(c.messages,r.wire.messages.filter(m=>m.role==='system'||m.source.kind==='fish-rings-memory'||m.role==='assistant'||m.source.kind==='user').map(plain));
 assert.deepEqual(c.frame.memories,r.memories.map(({ref,text,title,sourceIds,reading})=>({ref,text,title,sourceIds,...(reading?{reading}:{})})));
}
export async function report(dir,prior,head,{json,sha,replay,question,hints,baseline,plain},joint){
 assert.equal(sha(readFileSync(join(prior,'answers.json'))),baseline);
 const src=json(prior,'originals.json'),native=json(head,'native.json'),before=json(head,'record.json');
 const [opening]=await replay(head),rows=await replay(dir),cases=json(dir,'input.json').cases,checkpoint=json(dir,'checkpoint.json');
 if(opening.sessionRun){
  for(const row of [opening,...rows]){assert.equal(row.sessionRun,opening.sessionRun);assert.equal(row.sessionId,before.sessionId);}
 }
 if(joint){
  assert.ok(opening.sessionRun);
  const all=[...json(head,'answers.json'),...json(dir,'answers.json')];
  assert.deepEqual(json(joint,'answers.json'),all);
  assert.deepEqual(json(joint,'low-moved.json'),{ok:true,count:all.reduce((n,r)=>n+r.calls.length,0)});
  const packet=json(joint,'continuation.json');assert.equal(packet.sessionRun,opening.sessionRun);assert.equal(packet.openingRequest,opening.requestSha256);assert.deepEqual(packet.cases,cases);
 }
 assert.deepEqual(rows.map(a=>a.id),Object.keys(hints));assert.deepEqual(opening.refs,[]);
 assert.match(opening.text,/提示|线索|提醒|提.{0,3}醒|细节|哪一?[回次]/u);assert.doesNotMatch(opening.text,/旧书馆|声音馆|漏水|便笺|汽笛|预约/u);
 assert.equal(checkpoint.header.id,before.sessionId);assert.deepEqual(checkpoint.header,native.header);assert.equal(checkpoint.reply,opening.text);assert.equal(checkpoint.requestSha256,opening.requestSha256);
 const originalAck=native.events.findLast(e=>e.type==='assistant/message');
 assert.deepEqual(checkpoint.events.slice(0,originalAck.seq),native.events.slice(0,originalAck.seq));
 const forkReply=checkpoint.events.filter(e=>e.type==='assistant/message');assert.equal(forkReply.length,1);
 const replyMessage=forkReply[0].data.message;assert.equal(words(replyMessage),opening.text);assert.equal(replyMessage.source.model,opening.route.model);assert.equal(replyMessage.source.provider,opening.route.provider);
 assert.equal(checkpoint.events.at(-1).type,'turn/end');
 const start=json(head,'input.json').cases[0];validateRecord(start,before,plain);
 assert.equal(before.wireSha256,sha(JSON.stringify(before.wire)));assert.equal(before.turn,1);assert.equal(before.snapshotId,json(prior,'vague-record.json').snapshotId);
 const [first]=before.wire.messages.filter(m=>m.source.kind==='user');
 assert.equal(words(first),question);assert.ok(!before.wire.messages.some(m=>m.role==='assistant'));
 const sections=[],output=[],receiptIds=new Set([before.receipt]);mkdirSync(join(dir,'sources'),{recursive:true});
 output.push(['sources/opening.json',{sessionId:before.sessionId,...opening}]);
 for(const [i,a] of rows.entries()){
  const r=json(join(dir,a.id),'record.json'),choice=hints[a.id],c=cases[i];
  assert.equal(r.sessionId,before.sessionId);assert.equal(r.turn,before.turn+1);assert.equal(r.snapshotId,before.snapshotId);
  assert.ok(!receiptIds.has(r.receipt));receiptIds.add(r.receipt);validateRecord(c,r,plain);
  assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
  const conversational=r.wire.messages.filter(m=>m.role==='assistant'||m.source.kind==='user');
  assert.deepEqual(conversational.map(words),[question,opening.text,choice]);assert.deepEqual(conversational[0],first);assert.deepEqual(conversational[1],replyMessage);
  assert.deepEqual(c.frame.currentDialogue,[{role:'user',text:choice}]);
  const m=r.memories.find(m=>m.path==='choices/outing-'+i+'.md');assert.deepEqual(a.refs,[m.ref]);assert.equal(a.alignment.ref,m.ref);
  assert.ok(choice.includes(a.alignment.cue)&&m.text.includes(a.alignment.quote));
  const orig=src.filter(s=>s.outing===i);assert.deepEqual(orig.map(s=>s.sourceId).sort(),m.sourceIds.toSorted());
  const row=json(dir,'answers.json')[i];
  for(const call of row.calls){
   const wire=JSON.stringify(call.messages);
   assert.ok(!wire.includes(hints[i?'books':'ferry']));
   for(const s of src)assert.ok(!wire.includes(JSON.stringify(s.text).slice(1,-1)),'old dialogue in branch request');
   if(call.kind==='low'){
    assert.deepEqual(call.messages.slice(-3).map(words),[question,opening.text,choice]);
    assert.equal(call.messages.length,5);
    assert.equal(JSON.parse(words(call.messages[1])).保存的片段,m.text);
   }
  }
  if(!i){
   assert.match(a.text,/旧书馆/u);assert.match(a.text,/漏水|闭馆/u);assert.match(a.text,/声音馆/u);assert.doesNotMatch(a.text,/汽笛|耳机预约|装订桌/u);
  }else{
   assert.match(a.text,/声音馆/u);assert.match(a.text,/预约|取消/u);assert.match(a.text,/旧书馆/u);assert.match(a.text,/提议|建议|想去|问你|要不/u);assert.doesNotMatch(a.text,/漏水|便笺|小纸条/u);
  }
  const home=join(dir,a.id,'local-only'),root=join(home,'owner');
  const db=new Database(join(root,'workbench.sqlite'),{readonly:true,fileMustExist:true});
  const tree=await MemoryTree.open(root,{dataHome:home});
  try{
   const binding=id=>JSON.parse(db.prepare('SELECT data FROM companion_channels WHERE id=?').get(id).data);
   assert.equal((await tree.current()).snapshotId,r.snapshotId);
   const view=await tree.beginView();
   try{
    const entry=await tree.read(view.viewId,m.path);assert.equal(entry.body,m.text);assert.deepEqual(entry.originals.map(o=>o.eventId).sort(),m.sourceIds.toSorted());
   }finally{await tree.release(view.viewId);}
   for(const [record,utterance] of [[before,question],[r,choice]]){
    const o=await tree.original(record.sourceId),turn=JSON.parse(o.text);
    assert.ok(!o.corrected&&turn.turnKey.endsWith(':'+record.receipt));assert.equal(turn.channel,before.sessionId);
    assert.deepEqual(turn.dialogue.filter(x=>x.role==='user').map(x=>x.text),[utterance]);assert.equal(new Date(turn.capturedAt).getUTCMonth(),11);
   }
   for(const [j,s] of orig.entries()){
    assert.deepEqual(s,json(prior,'sources/'+i+'-'+j+'.json'));assert.ok(matchingOwner(binding(s.session),binding(r.sessionId)));
    const source=await tree.original(s.sourceId),turn=JSON.parse((await tree.original(s.turnSource)).text);
    assert.ok(!source.corrected&&turn.turnKey.endsWith(':'+s.receipt));assert.equal(turn.channel,s.session);assert.equal(turn.capturedAt,s.at);assert.equal(new Date(s.at).getUTCMonth(),10);
    if(s.role==='user'){assert.equal(s.turnSource,s.sourceId);assert.equal(turn.dialogue[0].text,s.text);}
    else{const actual=JSON.parse(source.text);assert.equal(actual.text,s.text);assert.equal(actual.requestSha256,s.model);}
    output.push(['sources/'+i+'-'+j+'.json',s]);
   }
  }finally{db.close();await tree.close();}
  const quotes=orig.map((s,j)=>'<p>'+link('sources/'+i+'-'+j+'.json',s.role==='assistant'?'小鲸鱼':'主人')+'　'+esc(s.text)+'</p>').join('');
  sections.push('<section><h2>主人　'+esc(choice)+'</h2><blockquote>'+esc(a.text)+'</blockquote><p>主人这次说的“'+esc(a.alignment.cue)+'”，对应笔记中的“'+esc(a.alignment.quote)+'”。</p><h3>当时的原话</h3>'+quotes+'<p>'+link(a.id+'/record.json','本次第 2 轮的完整输入')+'</p></section>');
 }
 for(const [p,data] of output)keep(join(dir,p),JSON.stringify(data,null,2)+'\n');
 const html='<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>追问以后，再说是哪回</title><style>body{max-width:51rem;margin:3rem auto;padding:0 1rem;font:17px/1.7 system-ui;color:#193741}h2,h3{font-size:1.1em}section{border-top:1px solid #bad0d0;padding:1rem 0}blockquote{margin:0;padding:1em;background:#edf6f3}</style><h1>追问以后，再说是哪回</h1><p>主人　'+esc(question)+'</p><blockquote>'+esc(opening.text)+'</blockquote><p>'+link('sources/opening.json','这条共同追问的模型回执编号')+'。下列两路从同一条回复分开，保留相同会话编号、首句消息和模型回复。每路只补一句。</p>'+sections.join('')+'<p>'+link('answers.json','两路实答与逐次模型请求')+' · '+link('checkpoint.json','分路时的 DSH 会话记录')+'</p></html>';
 keep(join(dir,'追问后的两路私聊.html'),html);
}
