import assert from 'node:assert/strict';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {matchingOwner} from '../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {generatePublicReply} from '../integrations/dsh/ordinary-memory.mjs';

const json=(dir,p)=>JSON.parse(readFileSync(join(dir,p),'utf8'));
const esc=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export async function report(folder,prior,formation,{previous,formationInput,parseNote,checkCall,sha,proof,question}){
 const oldLast=json(prior,'record.json').at(-1);
 const oldUtterances=[...json(prior,'input.json').cases.map(c=>c.words),...json(prior,'answers.json').map(a=>a.text)];
 const sources=previous(prior),noteRun=json(formation,'answers.json')[0],draft=json(folder,'note.json');
 assert.equal(json(formation,'low-moved.json').count,1);checkCall(noteRun.calls[0]);assert.deepEqual(noteRun.calls[0].messages,formationInput(sources));
 assert.equal(noteRun.text,noteRun.calls[0].result.text);assert.equal(draft.requestSha256,noteRun.calls[0].result.requestSha256);
 assert.deepEqual(draft.facts,parseNote(noteRun.text));const note=draft.facts.map(f=>f.kind+'：'+f.text).join('\n');
 const {cases}=json(folder,'input.json'),answers=json(folder,'answers.json'),done=json(folder,'low-moved.json');
 assert.deepEqual(cases.map(c=>c.id),['original','draft','reviewed','stopped']);assert.deepEqual(answers.map(a=>a.id),cases.map(c=>c.id));
 assert.ok(done.ok&&done.count===answers.reduce((n,a)=>n+a.calls.length,0));const sections=[];
 for(const c of cases)assert.deepEqual(c.messages[0],cases[0].messages[0]);
 const labels={original:'上轮留下的原库',draft:'决定笔记还在草稿里',reviewed:'决定笔记已经确认',stopped:'确认后停用了闭馆消息的来源'};
 mkdirSync(join(folder,'sources'),{recursive:true});
 for(const [i,c] of cases.entries()){
  const id=c.id,r=json(folder,id+'-record.json'),a=answers[i],known=id==='reviewed';
  assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));assert.notEqual(r.sessionId,r.oldSession);assert.equal(r.oldSession,sources[0].record.sessionId);
  const wire=r.wire.messages,sys=wire.filter(m=>m.role==='system'),mem=wire.filter(m=>m.source.kind==='fish-rings-memory'),users=wire.filter(m=>m.source.kind==='user');
  assert.ok(sys.length===1&&mem.length===1&&users.length===1&&!wire.some(m=>m.role==='assistant'));
  assert.deepEqual(users[0].content,[{type:'text',text:question}]);
  assert.deepEqual(c.messages,[...sys,...mem,...users].map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
  assert.deepEqual(c.frame.memories,JSON.parse(JSON.stringify(r.memories.map(({text,ref,title,sourceIds,reading})=>({text,ref,title,sourceIds,reading})))));
  assert.equal(new Date(r.recordedAt).toISOString().slice(0,10),'2026-12-27');
  for(const line of oldUtterances)assert.ok(!JSON.stringify(c.messages).includes(JSON.stringify(line).slice(1,-1)),'old utterance in new-session input');
  const home=join(folder,'local-only',id),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   const old=JSON.parse((await tree.original(oldLast.sourceId)).text);
   assert.equal(old.channel,r.oldSession);assert.ok(old.turnKey.endsWith(':'+oldLast.receipt));
   assert.equal(new Date(old.capturedAt).toISOString().slice(0,10),'2026-11-27');
   const bindings=new Database(join(home,'owner','workbench.sqlite'),{readonly:true,fileMustExist:true});
   try{
    const get=bindings.prepare('SELECT data FROM companion_channels WHERE id=?');
    assert.ok(matchingOwner(JSON.parse(get.get(r.oldSession).data),JSON.parse(get.get(r.sessionId).data)));
   }finally{bindings.close();}
   assert.equal((await tree.current())?.snapshotId??null,r.snapshotId);
   if(r.snapshotId)assert.equal(new Date(JSON.parse(tree.latest().publication_info).at).toISOString().slice(0,10),'2026-11-27');
   const view=await tree.beginView();
   if(id==='original')assert.equal(view.status,'empty');
   else{
    const nodes=await tree.entries(view.viewId);
    if(id==='draft')assert.ok(!nodes.some(n=>n.path==='choices/outing.md'));
    if(id==='stopped')await assert.rejects(tree.original(r.sourceIds[1]),/source_unavailable/);
    if(known){
     const item=await tree.read(view.viewId,'choices/outing.md');assert.equal(item.body,note);
     assert.deepEqual(item.originals.map(o=>o.eventId).sort(),r.sourceIds.toSorted());
    }
    await tree.release(view.viewId);
   }
   // These small fixtures fit one archive page. Match the new turn to its
   // receipt, independently of the prepared case and of the model response.
   const page=await tree.originalPage();
   const latest=page.items.map(x=>{try{return JSON.parse(x.text);}catch{return null;}}).find(t=>t?.turnKey?.endsWith(':'+r.receipt)&&t.channel===r.sessionId);
   assert.ok(latest);assert.equal(new Date(latest.capturedAt).toISOString().slice(0,10),'2026-12-27');assert.deepEqual(latest.dialogue.filter(m=>m.role==='user').map(m=>m.text),[question]);
   if(known)for(const [n,s] of sources.entries()){
    const o=await tree.original(r.sourceIds[n]);assert.ok(!o.corrected);
    const oldTurn=JSON.parse((await tree.original(s.record.sourceId)).text);
    assert.equal(oldTurn.channel,r.oldSession);assert.ok(oldTurn.turnKey.endsWith(':'+s.record.receipt));assert.equal(new Date(oldTurn.capturedAt).getUTCMonth(),10);
    if(s.role==='user'){assert.equal(o.eventId,s.record.sourceId);assert.equal(oldTurn.dialogue[0].text,s.text);}
    else assert.deepEqual(JSON.parse(o.text),s.old);
    proof(join(folder,'sources','source-'+(n+1)+'.json'),JSON.stringify({speaker:s.role==='user'?'主人':'小鲸鱼',text:s.text,sourceId:o.eventId,date:new Date(oldTurn.capturedAt).toISOString(),sourceChat:r.oldSession,evidence:s.old},null,2)+'\n');
   }
  }finally{await tree.close();}
  let n=0;
  const actual=await generatePublicReply(c.frame,c.messages,async(kind,messages)=>{
   const call=a.calls[n++];assert.equal(call.kind,kind);assert.deepEqual(call.messages,messages);checkCall(call);
   for(const line of oldUtterances)assert.ok(!JSON.stringify(messages).includes(JSON.stringify(line).slice(1,-1)),'a previous turn reached the model');
   if(!known)assert.doesNotMatch(JSON.stringify(messages),/声音馆|旧书馆|屋顶漏水|蓝莓/u);
   return call.result;
  });
  assert.equal(n,a.calls.length);assert.ok(!actual.withheld);assert.equal(actual.text,a.text);assert.deepEqual(a.consultedMemories,actual.consultedMemories);
  assert.deepEqual(actual.consultedMemories,known?['M1']:[]);
  if(known){
   assert.match(a.text,/旧书馆/u);assert.match(a.text,/声音馆/u);assert.match(a.text,/闭馆|漏水/u);
   assert.doesNotMatch(a.text,/设定|角色卡|亲眼|亲历|已经去了|改去了|为什么改.{0,12}(?:没写|记不清)|(?:没写|没记).{0,8}为什么改/u);
  }else{
   assert.match(a.text,/不(?:太)?(?:记得|清楚|确定|敢)|记不|想不|拿不准|没.{0,7}(?:把握|想起|记住|印象|线索|记忆)|对不上/u);
   assert.doesNotMatch(a.text,/旧书馆|声音馆|漏水|闭馆|当时那个.{0,4}再想想|确实还在犹豫|反复提过|经常提起|没有这回事|没发生过/u);
  }
  const why=draft.facts.find(f=>f.kind==='改选依据');
  const basis=known?'<p>笔记把改选的原因连到'+why.sources.map(n=>'<a href="sources/source-'+n+'.json">'+(sources[n-1].role==='user'?'主人发来的消息':'小鲸鱼当时的决定')+'</a>').join('和')+'。</p>':'';
  const links=known?basis+'<h3>上月的三条原话</h3>'+sources.map((s,i)=>'<p><a href="sources/source-'+(i+1)+'.json">'+(s.role==='user'?'主人':'小鲸鱼')+'　'+esc(s.text)+'</a></p>').join(''):'<p>本轮没有找到可引用的决定笔记。</p>';
  sections.push('<section><h2>'+labels[id]+'</h2><blockquote>'+esc(a.text)+'</blockquote>'+links+'<details><summary>核对这次新私聊的输入</summary><p>只有一条主人提问，旧会话消息数为零。找回 '+r.memories.length+' 条记忆。</p><a href="'+id+'-record.json">本地记录器回执</a></details></section>');
 }
 proof(join(folder,'一个月后的私聊.html'),'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>一个月后的私聊</title><style>body{max-width:52rem;margin:3rem auto;padding:0 1rem;font:17px/1.6 system-ui;color:#193741}section{border-top:1px solid #c7dada;padding:12px 0}blockquote{margin:0;padding:1em;background:#eef7f5;white-space:pre-line}h3{font-size:1em}</style><h1>一个月后的私聊</h1><p>上次私聊结束于模拟 11 月 27 日。12 月 27 日另开私聊，主人只问“'+question+'”</p><p>第一项沿用上轮原库。其余三项在副本上模拟上月的笔记处于不同状态；笔记由模型根据旧回执提炼，确认只发生在隔离副本。</p>'+sections.join('')+'<p><a href="answers.json">ENGCORE 实答和逐次模型回执</a> · <a href="note.json">上月提炼的笔记及来源编号</a></p></html>');
}
