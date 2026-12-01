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
export async function report(dir,groups,controls,{spoken,groupOriginal}){
 assert.ok(groups.length>0&&groups.length%2===0);mkdirSync(dir,{recursive:true});
 const put=(file,body)=>{const path=join(dir,file);if(existsSync(path))assert.equal(readFileSync(path,'utf8'),body);else writeFileSync(path,body,{flag:'wx'});};
 const link=(target,label)=>'<a href="'+esc(relative(dir,target).split(sep).map(encodeURIComponent).join('/'))+'">'+esc(label)+'</a>';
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
  const s=json(folder,'sources.json'),p=native(folder,false),answer=await spoken(folder);
  assert.ok(['draft','stopped'].includes(s.publication.state));
  assert.ok(!p.outingAccounts&&!p.memories.some(m=>m.sourceIds.includes(s.publication.imported)));
  assert.doesNotMatch(JSON.stringify(json(folder,'input.json').cases[0].messages),/阿远|我记得那晚去的是旧书馆/u);
  assert.doesNotMatch(answer.text,/阿远|群里|两种说法/u);
  const home=join(folder,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   if(s.publication.state==='stopped')await assert.rejects(tree.original(s.publication.imported),/source_unavailable/u);
   else assert.equal((await tree.current()).snapshotId,s.publication.base);
  }finally{await tree.close();}
  checks.push({state:s.publication.state,reply:answer.text});
  sections.push('<p>'+link(join(folder,'answers.json'),s.publication.state==='draft'?'群摘录只到草稿':'停用主人这份群摘录')+'　'+esc(answer.text)+'</p>');
 }
 put('verified.json',JSON.stringify({summary,checks},null,2)+'\n');
 put('两个人记得不同的去处.html','<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>两个人记得不同的去处</title><style>body{max-width:76rem;margin:2rem auto;padding:0 1rem;color:#203940;font:17px/1.55 system-ui}a{color:#12556b}td,th{padding:.7rem;vertical-align:top;text-align:left;border-bottom:1px solid #bdc9ca}blockquote{background:#edf4f2;margin:.3rem 0;padding:.4rem .6rem}table{border-collapse:collapse;width:100%}th{min-width:4em}td:nth-child(2){width:37%}</style><h1>船鸣笛那晚，最后去了哪儿？</h1><p>ENGCORE 隔离 DSH，合成群聊与主人的原私聊。群只收到本群话题和阿远的话。主人的副本里模拟审阅并发布了阿远这一条摘录。主人在原先更正过结果的私聊里只问了“那晚我们最后去了哪儿？”</p>'+sections.join('')+'</html>');
}
