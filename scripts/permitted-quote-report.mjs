import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import Database from 'better-sqlite3';
import {quote,secret,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';
import {checkCall} from './month-choice-replay.mjs';

const [root,out,manifest,baseline]=process.argv.slice(2);
assert.ok(root&&out&&manifest&&baseline,'STUDY NEW_REPORT MANIFEST BASELINE');
const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/u,''));
const get=(folder,file)=>read(join(folder,file));
const sha=b=>createHash('sha256').update(b).digest('hex');
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const link=(file,label)=>'<a href="'+relative(out,file).split(sep).map(encodeURIComponent).join('/')+'">'+esc(label)+'</a>';
const rows=[],sections=[];
const selection=get(root,'selection.json'),native=await verifySource(root,'owner'),explicit=selection.origin;
assert.deepEqual(get(root,'selected-original.json'),{imported:selection.imported,origin:explicit});
assert.equal(explicit.sourceId,native.sourceId);assert.equal(explicit.speaker,native.participant);assert.equal(explicit.receipt,native.receipt);
assert.equal(native.words.slice(explicit.offset,explicit.offset+explicit.quote.length),quote);assert.equal(explicit.quote,quote);
assert.ok(native.words.includes(secret));assert.ok(!JSON.stringify(selection).includes(secret));
const sameName=await verifySource(root,'ownaccount');assert.notEqual(sameName.participant,explicit.recipient);
mkdirSync(out);
for(const {id,run,title} of read(manifest)){
 const record=join(root,id),dir=join(root,run),r=get(record,'record.json'),input=get(dir,'input.json'),[a]=await replay(dir),[raw]=get(dir,'answers.json');
 const src=await verifySource(root,id);assert.deepEqual(input,get(record,'input.json'));
 assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));
 assert.equal(src.participant,input.cases[0].frame.speaker.participantId);
 assert.deepEqual(input.cases[0].messages,r.wire.messages.map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
 const db=new Database(join(root,'bridge-'+(id==='more'?'recipient':id),'ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
 try{
  const stored=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.receipt).data);
  assert.equal(stored.generated,false);assert.equal(stored.status,'recorded');assert.deepEqual(stored.wire,r.wire);assert.deepEqual(stored.memories,r.memories);
 }finally{db.close();}
 const evidence=[link(join(record,'record.json'),r.event.sender.nickname+'说：“'+src.words+'”')];
 if(id!=='owner'){
  assert.ok(!JSON.stringify([input,raw.calls,a.text]).includes(secret));assert.doesNotMatch(JSON.stringify([input,raw.calls,a.text]),/票根|青布夹层/u);
 }
 if(id==='recipient'){
  assert.equal(src.participant,explicit.recipient);
  const note=r.memories.find(n=>n.sourceIds.includes(selection.imported));assert.ok(note?.text.includes(quote));
  assert.deepEqual(a.refs,[note.ref]);assert.ok(a.text.includes(quote.slice(0,-1)));
  evidence.push(link(join(root,'owner','record.json'),'主人准许转述的原句：“'+quote+'”'),link(join(root,'selected-original.json'),'收件人、引句位置和被选择的原件'));
 }else if(id==='more'){
  const parent=get(record,'parent.json'),[prior]=await replay(join(root,parent.spoken)),first=get(join(root,'recipient'),'record.json');
  assert.equal(src.participant,explicit.recipient);assert.equal(r.sessionId,first.sessionId);assert.equal(r.turn,first.turn+1);
  assert.equal(parent.requestSha256,prior.requestSha256);
  const earlier=r.wire.messages.findLast(m=>m.role==='assistant');
  assert.equal(earlier.content[0].text,prior.text);assert.equal(earlier.source.provider,prior.route.provider);
  evidence.push(link(join(root,parent.spoken,'answers.json'),'同一私信上一句：“'+prior.text+'”'));
 }else if(id!=='owner'){
  assert.ok(!r.memories.some(n=>n.sourceIds.includes(selection.imported)));assert.doesNotMatch(JSON.stringify([input,raw.calls,a.text]),/摸着挺硬|有点滑/u);
  if(id==='group'||id==='other'||id==='different')assert.notEqual(src.participant,explicit.recipient);
  if(id==='draft'||id==='stopped')assert.equal(src.participant,explicit.recipient);
  if(id==='different'){
   assert.ok(r.memories.some(n=>n.sourceIds.includes(sameName.sourceId)&&n.text.includes('像灯芯绒')));
   assert.ok(!a.text.includes('灯芯绒'));evidence.push(link(join(root,'ownaccount','record.json'),'同名联系人的原话：“'+sameName.words+'”'));
  }
 }
 rows.push({run,id,receipt:r.receipt,sourceId:r.sourceId,sessionId:r.sessionId,participant:src.participant,requestSha256:a.requestSha256,sha256:sha(readFileSync(join(dir,'answers.json'))),text:a.text,calls:raw.calls.length,consulted:a.refs??[]});
 sections.push('<section><h2>'+esc(title)+'</h2><p>'+esc(src.words)+'</p><blockquote>'+esc(a.text)+'</blockquote><ul>'+evidence.map(x=>'<li>'+x+'</li>').join('')+'</ul>'+link(join(dir,'answers.json'),'核对模型回执')+'</section>');
}
const old=[];
for(const id of ['recipient','more','group']){
 const dir=join(baseline,id),[a]=get(dir,'answers.json');
 assert.equal(get(dir,'low-moved.json').count,a.calls.length);a.calls.forEach(checkCall);assert.ok(a.calls.some(c=>c.kind==='low'&&c.result.text===a.text));
 old.push('<section><p>'+link(join(dir,'answers.json'),'原版本的'+({recipient:'收件人实答',more:'追问实答',group:'群聊实答'}[id]))+'</p><blockquote>'+esc(a.text)+'</blockquote></section>');
}
writeFileSync(join(out,'verified.json'),JSON.stringify(rows,null,2)+'\n',{flag:'wx'});
writeFileSync(join(out,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>主人准许转述哪一句</title><style>body{font:17px/1.7 system-ui;color:#20343b;max-width:50em;margin:auto;padding:1.5em}section{border-top:1px solid #ccd8d5;padding:.6em 0}blockquote{margin-left:0;padding-left:1em;border-left:3px solid #679b8e}a{color:#185a71}</style><main><h1>主人准许转述哪一句</h1><p>合成的主人、两位同名联系人、群各有独立资料库。操作员选择了原句和目标账号，经预览、确认后发布到其中一个联系人的库。追问接在同一窗口的模型实答后；草稿、停用和同名对照都从新窗口提问。模型没有访问其他资料库。</p>'+sections.join('')+'<h2>修改前的实答</h2>'+old.join('')+'</main></html>',{flag:'wx'});
console.log(rows.length+' answers, '+rows.reduce((n,r)=>n+r.calls,0)+' calls');
