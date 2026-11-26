import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {matchingOwner} from '../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {generatePublicReply} from '../integrations/dsh/ordinary-reply.mjs';

const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function proof(path,data){
 try{writeFileSync(path,data,{flag:'wx'});}
 catch(e){if(e.code!=='EEXIST')throw e;assert.equal(readFileSync(path,'utf8'),data);}
}
function checkAnswer(id,words){
 if(id==='books'){
  assert.match(words,/旧书馆/u);assert.match(words,/漏水|闭馆/u);assert.match(words,/声音馆/u);
  assert.doesNotMatch(words,/汽笛|渡船|装订|取消预约|改去了|改去声音馆了/u);
 }else if(id==='ferry'){
  assert.match(words,/声音馆/u);assert.match(words,/旧书馆/u);assert.match(words,/预约|取消|听不[到成了]/u);
  assert.match(words,/提议|提了|建议|商量|问|要不|想去|还没定/u);
  const affirmative=words.replace(/(?:没有|并未|没|未)闭馆/gu,'');
  assert.doesNotMatch(affirmative,/漏水|闭馆|便笺|改去了|改去旧书馆了|(?:提议|改约|决定)今晚|今晚.{0,8}(?:取消|听不到)/u);
 }else{
  assert.match(words,/提示|线索|细节|说说|提醒|提个小?醒|哪一?[回次]|多说|再.{0,5}说/u);
  assert.doesNotMatch(words,/旧书馆|声音馆|便笺|汽笛|渡船|漏水|闭馆|装订桌|取消|海风|站在船边|靠窗|手里拿|往哪边走|折了一角|别举例|别补地点|比如|例如/u);
 }
}
export async function report(folder,h,prior,firstNote,second,secondNote){
 const groups=[h.previous(prior),await h.secondOriginals(second)];
 const notes=[h.noteFrom(firstNote,groups[0]),h.noteFrom(secondNote,groups[1])];
 const oldDialogue=[prior,second].flatMap(dir=>[
  ...h.json(dir,'input.json').cases.map(c=>c.words),
  ...h.json(dir,'answers.json').map(a=>a.text)
 ]);
 const sources=h.json(folder,'originals.json'),rows=h.accepted(folder),cases=h.json(folder,'input.json').cases;
 assert.deepEqual(cases.map(c=>c.id),Object.keys(h.questions));assert.deepEqual(rows.map(r=>r.id),cases.map(c=>c.id));
 const home=join(folder,'local-only'),sections=[],output=[],sessions=new Set();
 const db=new Database(join(home,'owner','workbench.sqlite'),{readonly:true,fileMustExist:true});
 mkdirSync(join(folder,'sources'),{recursive:true});
 try{await h.memory(home,async tree=>{
  const binding=id=>JSON.parse(db.prepare('SELECT data FROM companion_channels WHERE id=?').get(id).data);
  const view=await tree.beginView();
  try{
   for(const [i,group] of groups.entries()){
    const stored=sources.filter(s=>s.outing===i);assert.equal(stored.length,group.length);
    const entry=await tree.read(view.viewId,'choices/outing-'+i+'.md');assert.equal(entry.body,notes[i]);
    assert.deepEqual(entry.originals.map(o=>o.eventId).sort(),stored.map(s=>s.sourceId).sort());
    for(const [j,s] of stored.entries()){
     const ref=group[j];assert.equal(s.text,ref.text);assert.equal(s.role,ref.role);assert.equal(s.turnSource,ref.record.sourceId);assert.equal(s.receipt,ref.record.receipt);
     const orig=await tree.original(s.sourceId);assert.ok(!orig.corrected);
     const t=JSON.parse((await tree.original(s.turnSource)).text);
     assert.equal(s.session,ref.record.sessionId);assert.equal(t.channel,s.session);assert.equal(t.capturedAt,s.at);
     assert.equal(new Date(s.at).getUTCMonth(),10);assert.ok(t.turnKey.endsWith(':'+s.receipt));
     if(s.role==='user'){assert.equal(s.sourceId,s.turnSource);assert.equal(t.dialogue[0].text,s.text);}
     else {assert.deepEqual(JSON.parse(orig.text),ref.old);assert.equal(s.model,ref.old.requestSha256);}
     output.push([join(folder,'sources',i+'-'+j+'.json'),JSON.stringify(s,null,2)+'\n']);
    }
   }
  }finally{await tree.release(view.viewId);}
  for(const [i,c] of cases.entries()){
   const a=rows[i],r=h.json(folder,c.id+'-record.json'),question=h.questions[c.id],wire=r.wire.messages;
   assert.ok(!sessions.has(r.sessionId));sessions.add(r.sessionId);
   for(const s of sources){assert.notEqual(r.sessionId,s.session);assert.ok(matchingOwner(binding(r.sessionId),binding(s.session)));}
   assert.equal(r.wireSha256,h.sha(JSON.stringify(r.wire)));assert.equal(r.snapshotId,(await tree.current()).snapshotId);
   assert.equal(new Date(JSON.parse(tree.latest().publication_info).at).toISOString().slice(0,10),'2026-11-28');
   const user=wire.filter(m=>m.source.kind==='user');
   assert.equal(user.length,1);assert.deepEqual(user[0].content,[{type:'text',text:question}]);assert.ok(!wire.some(m=>m.role==='assistant'));
   assert.deepEqual(c.messages,[wire.find(m=>m.role==='system'),wire.find(m=>m.source.kind==='fish-rings-memory'),user[0]].map(h.plain));
   for(const text of oldDialogue)assert.ok(!JSON.stringify(c.messages).includes(JSON.stringify(text).slice(1,-1)));
   const archived=JSON.parse((await tree.original(r.sourceId)).text);assert.equal(archived.channel,r.sessionId);assert.ok(archived.turnKey.endsWith(':'+r.receipt));
   assert.equal(new Date(archived.capturedAt).toISOString().slice(0,10),'2026-12-28');
   assert.deepEqual(archived.dialogue.filter(m=>m.role==='user').map(m=>m.text),[question]);
   assert.deepEqual(c.frame.currentDialogue,[{role:'user',text:question}]);
   assert.deepEqual(c.frame.memories, r.memories.map(({ref,title,text,sourceIds,reading})=>({ref,title,text,sourceIds,...(reading?{reading}:{})})));
   assert.deepEqual(c.frame.memories.map(m=>m.text).sort(),notes.toSorted());
   for(const m of c.frame.memories)assert.deepEqual(m.sourceIds.toSorted(),sources.filter(s=>s.outing===notes.indexOf(m.text)).map(s=>s.sourceId).sort());
   const selected=c.id==='books'?0:c.id==='ferry'?1:null;
   const actualRef=selected===null?[]:[c.frame.memories.find(m=>m.text===notes[selected]).ref];
   assert.equal(a.calls[0].kind,'dialogue');assert.equal(a.calls[0].messages.at(-1).content[0].text,question);
   let n=0;
   const answer=await generatePublicReply(c.frame,c.messages,async(kind,messages)=>{
    const call=a.calls[n++];assert.equal(kind,call.kind);assert.deepEqual(messages,call.messages);
    const serialized=JSON.stringify(messages);
    for(const text of oldDialogue)assert.ok(!serialized.includes(JSON.stringify(text).slice(1,-1)));
    if(kind==='low'){
     const excerpts=messages.slice(1,-1).map(m=>JSON.parse(m.content[0].text).保存的片段);
     assert.deepEqual(excerpts,selected===null?[]:[notes[selected]]);
     if(selected===null)assert.doesNotMatch(serialized,/旧书馆|声音馆|便笺|汽笛|渡船/u);
    }
    return call.result;
   });
   assert.equal(n,a.calls.length);assert.ok(!answer.withheld);assert.equal(answer.text,a.text);
   assert.deepEqual(a.consultedMemories,actualRef);assert.deepEqual(answer.consultedMemories,actualRef);checkAnswer(c.id,a.text);
   const links=selected===null?'本条回复没有引用某一次改选。':sources.filter(s=>s.outing===selected).map((s,j)=>'<p><a href="sources/'+selected+'-'+j+'.json">'+(s.role==='user'?'主人':'小鲸鱼')+'</a>　'+escape(s.text)+'</p>').join('');
   sections.push('<section><h2>'+escape(question)+'</h2><blockquote>'+escape(a.text)+'</blockquote>'+links+'<p><a href="'+c.id+'-record.json">本次新私聊的记录器回执</a></p></section>');
  }
 });}finally{db.close();}
 const html='<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>两次小馆之约</title><style>body{max-width:51rem;margin:3rem auto;padding:0 1rem;font:17px/1.65 system-ui;color:#193741}h2{font-size:1.12em}section{border-top:1px solid #bad0d0;padding:.6rem 0}blockquote{margin:0;padding:1em;background:#edf6f3}</style><h1>一个月后，主人指的是哪一次？</h1><p>五个独立的新私聊，使用同一份合成资料和上月确认过的两条笔记。每次只发下面这一条问题。点发言人可核对当时的原话。</p>'+sections.join('')+'<p><a href="answers.json">模型实答和请求回执</a></p></html>';
 for(const [path,data] of output)proof(path,data);
 proof(join(folder,'两次小馆之约.html'),html);
}
