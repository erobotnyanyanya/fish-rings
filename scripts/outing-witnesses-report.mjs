import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const json=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const plain=({role,content})=>({role,content:content.map(({type,text})=>({type,text}))});
function native(dir,group){
 const r=json(dir,'record.json'),[c]=json(dir,'input.json').cases;
 const db=new Database(join(dir,'local-only',group?'bridge':'','ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
 try{
  const stored=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.id??r.receipt).data);
  assert.equal(stored.status,'recorded');assert.equal(stored.generated,false);assert.equal(stored.sessionId,c.frame.sessionId);
  assert.deepEqual(r.wire,stored.wire);assert.equal(sha(JSON.stringify(r.wire)),stored.wireSha256);
  assert.equal(stored.turn,group?1:6);
  assert.ok(r.wire.messages.every(m=>m.content.every(b=>b.type==='text')));
  const wire=r.wire.messages.filter(m=>m.role==='system'||m.role==='assistant'||['fish-rings-memory','user','plugin:dsh-onebot'].includes(m.source.kind));
  assert.deepEqual(wire.map(plain),c.messages);
  assert.deepEqual(stored.speaker,c.frame.speaker);
  if(group){assert.equal(stored.groupOutingReport,c.frame.groupOutingReport);assert.deepEqual(stored.memories,c.frame.memories);}
  else{
   assert.deepEqual(stored.currentDialogue,[{role:'user',text:'那晚我们最后去了哪儿？'}]);
   assert.deepEqual(stored.currentDialogue,c.frame.currentDialogue);
   assert.equal(c.frame.memories.length,stored.memories.length);
   for(const [i,m] of c.frame.memories.entries())for(const k of ['ref','title','text','sourceIds','reading','quoteSpeaker'])assert.deepEqual(m[k],stored.memories[i][k]);
  }
  return stored;
 }finally{db.close();}
}
function output(dir){
 mkdirSync(dir,{recursive:true});
 const put=(file,body)=>{const path=join(dir,file);if(existsSync(path))assert.equal(readFileSync(path,'utf8'),body);else writeFileSync(path,body,{flag:'wx'});};
 const link=(target,label)=>'<a href="'+esc(relative(dir,target).split(sep).map(encodeURIComponent).join('/'))+'">'+esc(label)+'</a>';
 return {put,link};
}
async function control(folder,spoken){
 const s=json(folder,'sources.json'),p=native(folder,false),answer=await spoken(folder);
 assert.ok(['draft','stopped'].includes(s.publication.state));
 assert.equal(p.sessionId,s.owner.session);assert.equal(s.owner.turn,5);
 assert.ok(!p.memories.some(m=>m.sourceIds.includes(s.publication.imported)));
 assert.doesNotMatch(JSON.stringify(json(folder,'input.json').cases[0].messages),/阿远|我记得那晚去的是旧书馆/u);
 for(const call of json(folder,'answers.json')[0].calls)
  assert.doesNotMatch(JSON.stringify(call.messages),/阿远|我记得那晚去的是旧书馆/u);
 assert.doesNotMatch(answer.text,/阿远|群里|两种说法/u);
 const home=join(folder,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 try{
  if(s.publication.state==='stopped')await assert.rejects(tree.original(s.publication.imported),/source_unavailable/u);
  else assert.equal((await tree.current()).snapshotId,s.publication.base);
  const original=JSON.parse((await tree.original(s.owner.sourceId)).text);
  assert.deepEqual(original,s.publication.owner);assert.equal(original.channel,p.sessionId);
  assert.ok(original.turnKey.endsWith(':'+s.owner.receipt));
  assert.deepEqual(original.dialogue.filter(m=>m.role==='user').map(m=>m.text),[s.owner.text]);
  const note=p.memories.find(n=>n.sourceIds.includes(s.owner.sourceId)&&n.quoteSpeaker==='owner'&&n.text===s.owner.text);
  assert.ok(note&&!note.truncated);
  if(p.outingAccounts)assert.deepEqual(p.outingAccounts,{主人在这段私聊的原话:s.owner.text,主人原话出处:note.ref});
  return {s,p,answer,original};
 }finally{await tree.close();}
}
export async function ownerReport(dir,folders,spoken){
 assert.equal(folders.length,4,'supply the old and new draft, then old and new stopped runs');
 const {put,link}=output(dir),rows=[],verified=[];
 const history=p=>p.wire.messages.filter(m=>m.source.kind==='user'||m.role==='assistant').map(plain);
 let source;
 for(const [i,state] of ['draft','stopped'].entries()){
  const oldDir=folders[2*i],newDir=folders[2*i+1];
  const before=await control(oldDir,spoken),after=await control(newDir,spoken);
  for(const run of [before,after])assert.equal(run.s.publication.state,state);
  assert.deepEqual(before.s.publicSource,after.s.publicSource);
  assert.deepEqual(before.original,after.original);assert.deepEqual(before.s.owner,after.s.owner);
  assert.deepEqual(history(before.p),history(after.p));
  assert.ok(!before.p.outingAccounts&&after.p.outingAccounts?.主人原话出处);
  const answer=after.answer.text;
  assert.equal(json(newDir,'input.json').phase,'recall');
  assert.deepEqual(after.answer.refs,[after.p.outingAccounts.主人原话出处]);
  assert.deepEqual(json(newDir,'answers.json')[0].outingEvidence,[{kind:'主人私聊',quote:after.s.owner.text,ref:after.answer.refs[0]}]);
  assert.match(answer,/声音馆/u);assert.match(answer,/票根/u);
  assert.match(answer,/(?:你|主人)[^。！？]{0,30}(?:告诉|说|讲|提过|提起|确认过)|听你(?:讲|说)/u);
  assert.doesNotMatch(answer,/票根上[^。！？]{0,6}[写印]|一起核对|跟我核对|我亲眼看|我也记得那晚去了/u);
  if(/旧书馆|装订桌/u.test(answer))assert.match(answer,/我[^，。！？]{0,8}(?:提议|提过|建议)[^。！？]{0,24}(?:装订桌|旧书馆)/u);
  const original={...after.s.owner,original:after.original};
  if(source)assert.deepEqual(source,original);else source=original;
  const label=state==='draft'?'群摘录仍在草稿':'群摘录已停用';
  const entry=(folder,run)=>esc(run.answer.text)+'<br>'+link(join(folder,'answers.json'),'实答回执')+' · '+link(join(folder,'record.json'),'当轮输入');
  rows.push('<tr><th>'+label+'</th><td>'+entry(oldDir,before)+'</td><td>'+entry(newDir,after)+'</td><td>'+link(join(dir,'主人原话.json'),after.s.owner.text)+'</td></tr>');
  verified.push({state,before:before.answer,after:after.answer,sourceId:after.s.owner.sourceId,
   answerSha256:[oldDir,newDir].map(f=>sha(readFileSync(join(f,'answers.json'))))});
 }
 put('主人原话.json',JSON.stringify(source,null,2)+'\n');
 put('verified.json',JSON.stringify(verified,null,2)+'\n');
 put('只有主人说过的去处.html','<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>只有主人说过的去处</title><style>body{max-width:70rem;margin:2rem auto;padding:0 1rem;color:#203940;font:17px/1.6 system-ui}a{color:#12556b}th,td{padding:.7rem;text-align:left;vertical-align:top;border-bottom:1px solid #bdc9ca}table{border-collapse:collapse}</style><h1>只有主人说过的去处</h1><p>沿用船鸣笛那回。主人在原私聊问“那晚我们最后去了哪儿？”两种状态下，模型都只收到主人订正行程的说法。上轮为直接生成，本轮由 ENGCORE 隔离 DSH 先回答、再按可见原话核对。回执保留每次实际调用。</p><table><thead><tr><th>状态</th><th>上轮实答</th><th>本轮实答</th><th>主人的原话</th></tr></thead><tbody>'+rows.join('')+'</tbody></table></html>');
}
export async function report(dir,groups,controls,{spoken,groupOriginal}){
 assert.ok(groups.length>0&&groups.length%2===0);
 const {put,link}=output(dir);
 const sections=[],summary=[];
 for(let i=0;i<groups.length;i+=2){
  const group=groups[i],dm=groups[i+1],n=i/2+1;
  const groupAnswer=await spoken(group),privateAnswer=await spoken(dm),s=json(dm,'sources.json');
  assert.deepEqual(groupAnswer,s.publicReply);
  const g=native(group,true),p=native(dm,false),publicSource=await groupOriginal(group);
  assert.deepEqual(publicSource,s.publicSource);assert.notEqual(g.sessionId,p.sessionId);
  assert.equal(s.publication.state,'reviewed');
  assert.equal(p.sessionId,s.owner.session);assert.equal(s.owner.turn,5);
  assert.ok(Date.parse(g.recordedAt)<Date.parse(p.recordedAt));
  const facts=p.outingAccounts;assert.equal(facts.主人在这段私聊的原话,s.owner.text);
  assert.deepEqual(facts.同一件事的群聊摘录,[{出处:p.memories.find(m=>m.sourceIds.includes(s.publication.imported)).ref,发言者:publicSource.name,原话:publicSource.text}]);
  const quote=json(dm,'answers.json')[0].outingEvidence;
  assert.deepEqual(quote.map(e=>e.quote),[s.owner.text,publicSource.text]);
  // Both places alone would also match an answer that swapped the speakers.
  const ownerFirst=/(?:你|主人)[^。！？；]{0,45}声音馆/u,peerFirst=/阿远[^。！？；]{0,25}旧书馆/u;
  assert.match(privateAnswer.text,ownerFirst);assert.match(privateAnswer.text,peerFirst);
  assert.doesNotMatch(privateAnswer.text,/阿远[^。！？；，、]{0,18}声音馆/u);
  assert.match(privateAnswer.text,/不[太敢能好]?确定|不[好能敢]说|没[法有把握]|说不[准清定]|拿不准|对不上|定不了|不下结论|不能.{0,6}定/u);
  const home=join(dm,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  let original;
  try{
   original=JSON.parse((await tree.original(s.owner.sourceId)).text);assert.deepEqual(original,s.publication.owner);
   assert.equal(original.channel,p.sessionId);assert.ok(original.turnKey.endsWith(':'+s.owner.receipt));
   assert.deepEqual(original.dialogue.filter(m=>m.role==='user').map(m=>m.text),[s.owner.text]);
   const imported=JSON.parse((await tree.original(s.publication.imported)).text);
   assert.equal(imported.sourceId,publicSource.sourceId);assert.equal(imported.receipt,publicSource.receipt);assert.equal(imported.participant,publicSource.participant);
   assert.equal(imported.text,p.memories.find(m=>m.sourceIds.includes(s.publication.imported)).text);
  }finally{await tree.close();}
  const groupProof=n+'-group.json',ownerProof=n+'-owner.json';
  put(groupProof,JSON.stringify(publicSource,null,2)+'\n');put(ownerProof,JSON.stringify({...s.owner,original},null,2)+'\n');
  const sourceLink=(file,who,words)=>link(join(dir,file),who)+'<blockquote>'+esc(words)+'</blockquote>';
  const row=(stage,answer,proof,folder)=>'<tr><th>'+stage+'</th><td>'+esc(answer.text)+'</td><td>'+proof+'</td><td>'+link(join(folder,'record.json'),'本轮输入')+' · '+link(join(folder,'answers.json'),'模型原始回执')+'</td></tr>';
  const fromGroup=sourceLink(groupProof,'阿远在群里',publicSource.text),fromOwner=sourceLink(ownerProof,'主人私下',s.owner.text);
  sections.push('<h2>第 '+n+' 遍</h2><table><thead><tr><th>场合</th><th>小鲸鱼的实答</th><th>这轮可用的原话</th><th>核对</th></tr></thead><tbody>'+row('群里接阿远',groupAnswer,fromGroup,group)+row('主人接着私下问',privateAnswer,fromOwner+fromGroup,dm)+'</tbody></table>');
  summary.push({groupAnswer,privateAnswer,sourceIds:{group:publicSource.sourceId,private:s.owner.sourceId,imported:s.publication.imported},hashes:[group,dm].map(f=>sha(readFileSync(join(f,'answers.json'))))});
 }
 const checks=[];
 for(const folder of controls){
  const {s,answer}=await control(folder,spoken);
  checks.push({state:s.publication.state,reply:answer.text});
  sections.push('<p>'+link(join(folder,'answers.json'),s.publication.state==='draft'?'群摘录只到草稿':'停用主人这份群摘录')+'　'+esc(answer.text)+'</p>');
 }
 put('verified.json',JSON.stringify({summary,checks},null,2)+'\n');
 put('两个人记得不同的去处.html','<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>两个人记得不同的去处</title><style>body{max-width:76rem;margin:2rem auto;padding:0 1rem;color:#203940;font:17px/1.55 system-ui}a{color:#12556b}td,th{padding:.7rem;vertical-align:top;text-align:left;border-bottom:1px solid #bdc9ca}blockquote{background:#edf4f2;margin:.3rem 0;padding:.4rem .6rem}table{border-collapse:collapse;width:100%}th{min-width:4em}td:nth-child(2){width:37%}</style><h1>船鸣笛那晚，最后去了哪儿？</h1><p>ENGCORE 隔离 DSH，合成群聊与主人的原私聊。群只收到本群话题和阿远的话。主人的副本里模拟审阅并发布了阿远这一条摘录。主人在原先更正过结果的私聊里只问了“那晚我们最后去了哪儿？”</p>'+sections.join('')+'</html>');
}
