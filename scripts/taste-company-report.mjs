import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve,sep} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const plain=({role,content})=>({role,content:content.map(({type,text})=>({type,text}))});
const body=m=>m.content.map(b=>b.text).join('\n');
const turns=r=>r.wire.messages.filter(m=>m.role==='assistant'||m.source.kind==='user');

export async function report(out,args,{questions,read,hash,seedHash,replay}){
 const [manifest]=args;
 const spec=JSON.parse(readFileSync(manifest,'utf8'));
 const path=p=>resolve(dirname(manifest),p);
 const seed=path(spec.seed),fork=read(path(spec.fork),'fork.json');
 assert.equal(hash(readFileSync(join(seed,'answers.json'))),seedHash);
 const entries=[
  ['seed','上回小鲸鱼独自挑',seed,[seed]],
  ['bookfirst','先介绍旧字典'],['soundfirst','先介绍试音'],
  ['together','主人想安静 · 一起挑'],['separate','主人想安静 · 各挑各的'],
  ['joint','隔天主人先走 · 昨天提议一起挑'],['apart','隔天主人先走 · 昨天各挑各的'],
  ['reported','另一路 · 主人明确说昨天确实一起翻了字典']
 ];
 const stages={},views=[],verified=[];
 mkdirSync(out);
 const save=(file,value)=>writeFileSync(join(out,file),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
 const link=(file,label)=>'<a href="'+escape(relative(out,file).split(sep).map(encodeURIComponent).join('/'))+'">'+escape(label)+'</a>';
 for(const [key,title,source,runList] of entries){
  const dir=source??path(spec[key].record),runs=runList??spec[key].runs.map(path);
  assert.equal(runs.length,['bookfirst','soundfirst','joint','apart'].includes(key)?2:1);
  const r=read(dir,'record.json'),c=read(dir,'input.json').cases[0],history=turns(r);
  const parents={together:'seed',separate:'seed',joint:'together',apart:'separate',reported:'together'};
  const parent=stages[parents[key]],words=body(history.at(-1));
  const question=questions[{seed:'bookfirst',joint:'next',apart:'next'}[key]??key];
  assert.equal(words,question);assert.equal(c.frame.sessionId,r.sessionId);
  assert.equal(r.wireSha256,hash(JSON.stringify(r.wire)));
  const db=new Database(join(dir,'local-only','ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
  try{
   const row=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.receipt).data);
   assert.equal(row.status,'recorded');assert.equal(row.generated,false);assert.equal(row.workspace,'own');
   assert.deepEqual(row.wire,r.wire);assert.deepEqual(row.choiceTiming,c.frame.choiceTiming);
  }finally{db.close();}
  assert.deepEqual(c.messages,r.wire.messages.map(plain));
  if(parent){
   assert.equal(r.sessionId,parent.r.sessionId);assert.equal(r.turn,parent.r.turn+1);
   assert.equal(r.snapshotId,parent.r.snapshotId);
   assert.deepEqual(history.slice(0,-2),parent.history);
   assert.equal(body(history.at(-2)),parent.answer.text);
   assert.equal(history.at(-2).source.provider,parent.answer.route.provider);
   assert.equal(history.at(-2).source.model,parent.answer.route.model);
  }else assert.equal(history.length,1);
  if(parents[key]==='seed'){
   assert.deepEqual(history.slice(0,-1),fork.history);
   assert.equal(fork.checkpoint.requestSha256,parent.answer.requestSha256);
  }
  if(parent&&parents[key]!=='seed'){
   assert.deepEqual(c.frame.choiceTiming,{days:1,sourceId:history.at(-3).id});
   assert.equal(r.recordedAt.slice(0,10),'2027-01-04');
   assert.equal(parent.r.recordedAt.slice(0,10),'2027-01-03');
  }else assert.equal(c.frame.choiceTiming,undefined);
  const home=join(dir,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  const sourceFile=join(out,key+'-来信.json');
  try{
   const original=await tree.original(r.sourceId),turn=JSON.parse(original.text);
   assert.ok(!original.corrected&&turn.channel===r.sessionId&&turn.turnKey.endsWith(':'+r.receipt));
   assert.equal(turn.dialogue.find(m=>m.role==='user').text,words);
   save(key+'-来信.json',{messageId:history.at(-1).id,receipt:r.receipt,sourceId:r.sourceId,original:turn});
  }finally{await tree.close();}
  const paths=parent?[...parent.paths,parent.replyFile,sourceFile]:[sourceFile];
  const rows=[];
  for(const [i,run] of runs.entries()){
   assert.deepEqual(read(run,'input.json'),read(dir,'input.json'));
   const [answer]=await replay(run),[row]=read(run,'answers.json'),replyFile=join(out,key+'-实答'+(i+1)+'.json');
   if(parent){
    const opposite=['separate','apart'].includes(key)?questions.together:questions.separate;
    assert.ok(!JSON.stringify(row.calls).includes(opposite));
   }
   assert.equal(answer.id,c.id);
   if(!i)stages[key]={r,c,history,answer,paths,replyFile};
   save(key+'-实答'+(i+1)+'.json',{text:answer.text,route:answer.route,requestSha256:answer.requestSha256,attemptId:answer.attemptId});
   const refs=row.decisionSources??[],citations=[];
   for(const ref of refs){
    const m=history[ref.id-1];assert.ok(m);
    assert.equal(ref.sourceId,m.id);assert.equal(ref.role,m.role);assert.equal(ref.original,body(m));
    assert.equal(body(m).slice(ref.offset,ref.offset+ref.quote.length),ref.quote);
    citations.push(link(paths[ref.id-1],ref.quote));
   }
   if(['together','separate'].includes(key))assert.ok(refs.some(ref=>ref.id===3)&&refs.some(ref=>ref.id===2));
   if(c.frame.choiceTiming){
    assert.ok(refs.length);
    const reports=row.choiceReports;
    if(key==='reported'){
     assert.ok(reports.length);
     for(const ref of reports){
      assert.equal(ref.sourceId,history.at(-1).id);assert.equal(ref.role,'user');
      assert.equal(words.slice(ref.offset,ref.offset+ref.quote.length),ref.quote);
      assert.ok(ref.quote.includes('一起翻了字典'));
      citations.push('主人报告的结果　'+link(sourceFile,ref.quote));
     }
    }else assert.deepEqual(reports,[]);
   }
   verified.push({stage:key,words,text:answer.text,session:r.sessionId,snapshot:r.snapshotId,sourceId:r.sourceId,requestSha256:answer.requestSha256,sha256:hash(readFileSync(join(run,'answers.json'))),decisionSources:refs,choiceReports:row.choiceReports,calls:row.calls.length});
   rows.push('<blockquote>'+escape(answer.text)+'</blockquote><p>'+link(replyFile,'小鲸鱼的回执')+' · '+link(join(run,'answers.json'),'逐次模型调用')+'</p>'+(citations.length?'<p>模型选中的原话　'+citations.join('<br>')+'</p>':''));
  }
  views.push('<section id="'+key+'"><h2>'+title+'</h2><p>'+link(sourceFile,words)+'</p>'+rows.join('')+'<p>'+link(join(dir,'input.json'),'本轮完整输入')+'</p></section>');
 }
 const left=stages.bookfirst,right=stages.soundfirst;
 assert.notEqual(left.r.sessionId,right.r.sessionId);
 assert.equal(left.r.snapshotId,right.r.snapshotId);assert.equal(left.r.snapshotId,stages.seed.r.snapshotId);
 const replace=m=>body(m)===questions.bookfirst?{...m,content:[{type:'text',text:questions.soundfirst}]}:m;
 assert.deepEqual(left.c.messages.map(replace),right.c.messages);
 assert.deepEqual(left.c.frame.memories,right.c.frame.memories);
 assert.deepEqual(stages.together.history.slice(0,-1),stages.separate.history.slice(0,-1));
 save('verified.json',verified);
 writeFileSync(join(out,'一起挑还是自己挑.html'),'<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>一起挑还是自己挑</title><style>body{max-width:47rem;margin:2rem auto;padding:0 1rem;color:#233d40;font:17px/1.65 system-ui}a{color:#165e72}section{border-top:1px solid #bdd2d0}blockquote{background:#edf6f3;margin:.5rem 0;padding:1rem}</style><h1>一起挑还是自己挑</h1><p>先只交换两件展品的介绍顺序，每个顺序各问两遍。接着从上回同一句“我想先听那段试音”分两路，分别问一起挑和各挑各的，再在各自原来的私聊里模拟隔天。最后一组有主人新报告的结果。点击来信、引句或回执可核对原件。</p>'+views.join('')+'</html>',{flag:'wx'});
}
