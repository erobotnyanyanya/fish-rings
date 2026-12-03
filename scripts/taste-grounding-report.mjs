import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const body=m=>m.content.map(b=>b.text).join('\n');
const plain=m=>({role:m.role,content:m.content.map(({type,text})=>({type,text}))});
const turns=r=>r.wire.messages.filter(m=>m.role==='assistant'||m.source.kind==='user');
const html=(title,content)=>'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+esc(title)+'</title><style>body{font:17px/1.7 system-ui,sans-serif;max-width:54em;margin:auto;padding:2em 1em;color:#1f3639}section{border-top:1px solid #ccd8d5;padding:1em 0}a{color:#185a71}blockquote{border-left:3px solid #86b7ac;margin:1em 0;padding-left:1em}summary{cursor:pointer}p{white-space:pre-wrap}</style><main><h1>'+esc(title)+'</h1>'+content+'</main></html>';

// Compare the native receipt with the memory-tree original and the actual chat
// sent to the provider. Only synthetic utterances go on the evidence page.
export async function report(out,[manifest,oldRoot],{questions,archived,read,sha,replay}){
 const root=dirname(resolve(manifest)),spec=JSON.parse(readFileSync(manifest,'utf8'));
 const parent={},verified=[],sections=[];
 const link=(file,label)=>'<a href="'+esc(relative(out,file).split(sep).map(encodeURIComponent).join('/'))+'">'+esc(label)+'</a>';
 const write=(name,data)=>writeFileSync(join(out,name),typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'});
 mkdirSync(out);
 for(const key of ['paper','quiet'])parent[key]=archived(oldRoot,key);
 for(const [index,item] of spec.entries()){
  const {title,stage,base,replyTo,record,run}=item;
  const dir=resolve(root,record),result=resolve(root,run),r=read(dir,'record.json'),history=turns(r);
  const {cases:[c],phase}=read(result,'input.json'),[row]=read(result,'answers.json');
  const [answer]=await replay(result);
  assert.equal(r.wireSha256,sha(JSON.stringify(r.wire)));assert.equal(c.frame.workspace,'own');assert.equal(c.frame.sessionId,r.sessionId);
  assert.deepEqual(c.messages,r.wire.messages.map(plain));
  const {reusePrefix,...originalCase}=c;
  assert.deepEqual(originalCase,read(dir,'input.json').cases[0]);
  const home=join(dir,'local-only');
  const db=new Database(join(home,'ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
  try{
   const data=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.receipt).data);
   assert.equal(data.status,'recorded');assert.equal(data.generated,false);assert.deepEqual(data.wire,r.wire);
   assert.deepEqual(data.choiceDialogue,c.frame.choiceDialogue);
  }finally{db.close();}
  const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  const name=String(index+1),words=body(history.at(-1));
  try{
   const original=await tree.original(r.sourceId),turn=JSON.parse(original.text);
   assert.ok(!original.corrected&&turn.channel===r.sessionId&&turn.turnKey.endsWith(':'+r.receipt));
   assert.equal(turn.dialogue.find(m=>m.role==='user').text,words);
   write(name+'-原件.json',{receipt:r.receipt,sourceId:r.sourceId,original:turn});
  }finally{await tree.close();}
  const evidence=base&&parent[base];
  const oldRun=item.previousRun?resolve(root,item.previousRun):base?resolve(oldRoot,base==='paper'?'ordersoundfirst':'nowconfirmed'):null;
  if(phase==='review-existing-draft'){
   const old=read(oldRun,'answers.json')[0];
   if(evidence)assert.equal(evidence.prior.receipt,r.receipt);
   else assert.deepEqual(read(oldRun,'input.json').cases[0],originalCase);
   assert.deepEqual(reusePrefix,old.calls.slice(0,reusePrefix.length));
   assert.equal(reusePrefix.findLast(c=>c.kind==='low').result.text,old.text);
   assert.notEqual(row.text,old.text);
  }
  if(replyTo){
   const prev=parent[replyTo],prior=prev.prior;
   assert.equal(r.sessionId,prior.sessionId);assert.equal(r.turn,prior.turn+1);
   assert.deepEqual(history.slice(0,-2),turns(prior));assert.equal(body(history.at(-2)),prev.answer.text);
   assert.equal(history.at(-2).source.provider,prev.answer.route.provider);
  }
  if(questions[stage])assert.equal(words,questions[stage]);
  const quotes=[...(row.decisionSources??[]),...(row.choiceReports??[])].map(ref=>{
   const pos=ref.sourceId?history.findIndex(m=>m.id===ref.sourceId):ref.id-1,m=history[pos];
   assert.ok(m&&ref.role===m.role&&(ref.original===undefined||body(m)===ref.original)&&body(m).slice(ref.offset,ref.offset+ref.quote.length)===ref.quote);
   return {pos,quote:ref.quote};
  });
  const page=name+'-对话.html';
  write(page,html(title,history.map((m,i)=>'<section id="m'+i+'"><b>'+(m.role==='user'?'主人':'小鲸鱼')+'</b><p>'+esc(body(m))+'</p><small>'+esc(m.id)+'</small></section>').join('')+link(join(dir,'record.json'),'核对原生收件')));
  const old=phase==='review-existing-draft'?'<p>上次发出的原答</p><blockquote>'+esc(read(oldRun,'answers.json')[0].text)+'</blockquote>'+link(join(oldRun,'answers.json'),'上次模型回执'):'';
  const anchors=quotes.map(q=>'<li><a href="'+encodeURIComponent(page)+'#m'+q.pos+'">'+esc(q.quote)+'</a></li>').join('');
  const receipts=link(join(out,name+'-原件.json'),'主人来信原件')+' · '+link(join(out,page),'完整对话原话')+' · '+link(join(result,'answers.json'),'模型回执');
  sections.push('<section><h2>'+esc(title)+'</h2>'+old+'<p>主人　'+esc(words)+'</p><blockquote>'+esc(answer.text)+'</blockquote><p>'+receipts+'</p>'+(anchors?'<details><summary>回复所引的原话</summary><ul>'+anchors+'</ul></details>':'')+'</section>');
  parent[run]={prior:r,answer};
  verified.push({run,receipt:r.receipt,sha256:sha(readFileSync(join(result,'answers.json'))),requestSha256:answer.requestSha256,text:answer.text,calls:row.calls.length,newCalls:row.calls.length-(reusePrefix?.length??0),quotes});
 }
 write('verified.json',verified);
 write('index.html',html('纸页的手感，谁想安静',sections.join('')));
}
