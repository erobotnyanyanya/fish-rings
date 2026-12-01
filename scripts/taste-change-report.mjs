import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import Database from 'better-sqlite3';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {replay} from './outing-followup-replay.mjs';
import {generatePublicReply} from '../integrations/dsh/ordinary-reply.mjs';
import {checkCall} from './month-choice-replay.mjs';

const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const plain=({role,content})=>({role,content:content.map(({type,text})=>({type,text}))});
const text=m=>m.content.map(b=>b.text).join('\n');
// Continue only the missing citation read. All generation and review calls
// must replay verbatim, and the resulting spoken answer must stay identical.
async function additionalCitation(folder,lookup,prepare){
 const [row]=json(folder,'answers.json'),[c]=json(folder,'input.json').cases,done=json(folder,'low-moved.json');
 assert.deepEqual(done,{ok:true,count:row.calls.length});
 let count=0,pending;
 const found=Symbol('missing citation');
 try{
  const result=await generatePublicReply(c.frame,c.messages,async(kind,messages)=>{
   let call=row.calls[count++];
   if(!call){
    assert.equal(count,row.calls.length+1);assert.equal(kind,'dialogue');
    assert.ok(messages[0].content[0].text.startsWith('这次回答有没有沿用或改变自己早先的选择'));
    if(prepare){pending=messages;throw found;}
    const extra=json(lookup,'answers.json');assert.equal(extra.length,1);
    assert.deepEqual(json(lookup,'input.json'),{phase:'citation-read',cases:[{id:'sources',messages}]});
    assert.deepEqual(json(lookup,'low-moved.json'),{ok:true,count:1});assert.equal(extra[0].calls.length,1);
    call=extra[0].calls[0];assert.equal(extra[0].text,call.result.text);
   }
   assert.equal(kind,call.kind);assert.deepEqual(messages,call.messages);checkCall(call);return call.result;
  });
  assert.equal(count,row.calls.length+1);assert.equal(result.text,row.text);assert.ok(!result.withheld);
  for(const original of row.decisionSources)assert.ok(result.decisionSources.some(ref=>ref.sourceId===original.sourceId&&ref.offset===original.offset&&ref.quote===original.quote));
  const spoken=row.calls.findLast(x=>x.kind==='low'&&x.result.text===result.text);assert.ok(spoken);
  return {id:row.id,text:result.text,route:spoken.result.route,attemptId:spoken.attemptId,requestSha256:spoken.result.requestSha256,sources:result.decisionSources};
 }catch(error){
  if(error!==found)throw error;
  mkdirSync(lookup);writeFileSync(join(lookup,'input.json'),JSON.stringify({phase:'citation-read',cases:[{id:'sources',messages:pending}]},null,2)+'\n',{flag:'wx'});
 }
}
export const prepareCitation=(folder,lookup)=>additionalCitation(folder,lookup,true);

async function inspect(folder,id,lookup){
 const answer=lookup?await additionalCitation(folder,lookup,false):(await replay(folder))[0],r=json(folder,'record.json'),[c]=json(folder,'input.json').cases;
 assert.equal(answer.id,id);assert.equal(r.sessionId,c.frame.sessionId);
 const db=new Database(join(folder,'local-only','ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
 try{
  const receipt=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.receipt).data);
  assert.equal(receipt.workspace,'own');assert.equal(receipt.generated,false);assert.equal(receipt.status,'recorded');
  assert.deepEqual(r.wire,receipt.wire);assert.equal(r.wireSha256,hash(JSON.stringify(receipt.wire)));
  assert.deepEqual(c.frame.choiceDialogue,receipt.choiceDialogue);
  assert.deepEqual(c.frame.currentDialogue,receipt.currentDialogue);
 }finally{db.close();}
 const wire=r.wire.messages.filter(m=>m.role==='assistant'||m.role==='system'||['user','fish-rings-memory'].includes(m.source.kind));
 assert.deepEqual(c.messages,wire.map(plain));
 assert.deepEqual(c.frame.memories,[]);assert.ok(!r.wire.messages.some(m=>m.source.kind==='plugin:dsh-onebot'));
 const history=wire.filter(m=>m.source.kind==='user'||m.role==='assistant');
 const current=history.at(-1),words=text(current);
 assert.deepEqual(c.frame.currentDialogue,[{role:'user',text:words}]);
 const home=join(folder,'local-only'),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 let original;
 try{
  const raw=await tree.original(r.sourceId);assert.equal(raw.corrected,false);original=JSON.parse(raw.text);
  assert.equal(original.channel,r.sessionId);assert.ok(original.turnKey.endsWith(':'+r.receipt));
  assert.deepEqual(original.dialogue.filter(m=>m.role==='user').map(m=>m.text),[words]);
 }finally{await tree.close();}
 const row=json(folder,'answers.json')[0];
 return {folder,r,c,history,words,answer,refs:answer.sources??row.decisionSources??[],original,calls:row.calls};
}
export async function tasteReport(dir,folders,prompts,news,lookup){
 assert.equal(folders.length,6);
 const ids=['opening','different','promise','visit','later','later'],parents=[null,0,1,1,2,3];
 const stages=['先自己挑','主人喜欢另一家','主人只是打算去问','主人去了并带回见闻','只打算去问 · 周末','实际去过 · 周末'];
 const runs=[];for(const [i,folder] of folders.entries())runs.push(await inspect(folder,ids[i],i===5?lookup:undefined));
 const venue=Object.keys(news).find(k=>runs[2].words===news[k].promise&&runs[3].words===news[k].visit);assert.ok(venue);
 assert.deepEqual(runs.map(r=>r.words),[prompts.opening,prompts.different,news[venue].promise,news[venue].visit,prompts.later,prompts.later]);
 assert.deepEqual(runs[2].history.slice(0,-1),runs[3].history.slice(0,-1));
 const fork=json(folders[1],'fork.json');assert.deepEqual(fork.history,runs[2].history.slice(0,-1));
 assert.equal(fork.checkpoint.requestSha256,runs[1].answer.requestSha256);
 for(const i of [2,3,4,5])assert.ok(!JSON.stringify(runs[i].calls).includes(runs[i%2===0?3:2].words));
 for(const i of [0,1,2,4])assert.doesNotMatch(JSON.stringify(runs[i].calls),venue==='sound'?/喊我收凳子/u:/摊主一边摆凳子/u);
 mkdirSync(dir,{recursive:true});
 const put=(file,obj)=>{const body=typeof obj==='string'?obj:JSON.stringify(obj,null,2)+'\n',path=join(dir,file);if(existsSync(path))assert.equal(readFileSync(path,'utf8'),body);else writeFileSync(path,body,{flag:'wx'});};
 const link=(path,label)=>'<a href="'+esc(relative(dir,path).split(sep).map(encodeURIComponent).join('/'))+'">'+esc(label)+'</a>';
 const views=[],verified=[];
 for(const [i,run] of runs.entries()){
  const {r,c,history,answer,words,refs}=run,parent=runs[parents[i]];
  assert.equal(r.sessionId,runs[0].r.sessionId);assert.equal(r.turn,[1,2,3,3,4,4][i]);
  assert.equal(new Date(run.original.capturedAt).getUTCDate(),[1,1,2,2,3,3][i]);
  if(parent){
   assert.deepEqual(history.slice(0,-2),parent.history);
   const previous=history.at(-2);assert.equal(previous.role,'assistant');assert.equal(text(previous),parent.answer.text);
   assert.equal(previous.source.provider,parent.answer.route.provider);assert.equal(previous.source.model,parent.answer.route.model);
  }
  const ownerFile=(i+1)+'-主人.json',replyFile=(i+1)+'-小鲸鱼.json';
  put(ownerFile,{sourceId:r.sourceId,messageId:history.at(-1).id,receipt:r.receipt,session:r.sessionId,original:run.original});
  put(replyFile,{text:answer.text,attemptId:answer.attemptId,requestSha256:answer.requestSha256,route:answer.route});
  run.path=[...(parent?.path??[]),ownerFile];
  const choices=c.frame.choiceDialogue;
  if(choices)assert.deepEqual(choices,history.map(m=>({role:m.role,text:text(m),sourceId:m.id})));
  for(const ref of refs){
   const m=history[ref.id-1];assert.ok(choices&&m);assert.equal(ref.sourceId,m.id);
   assert.equal(ref.role,m.role);assert.equal(ref.original,text(m));assert.equal(ref.quote,text(m).slice(ref.offset,ref.offset+ref.quote.length));
  }
  if(i===0)assert.ok(refs.some(ref=>ref.role==='user'));
  if(i===1)assert.ok(refs.some(ref=>ref.role==='assistant'));
  if(i>=4){
   assert.ok(refs.some(ref=>ref.id===5),'the change or open possibility must link to what the owner said');
   assert.ok(refs.some(ref=>ref.role==='assistant'&&ref.id<=4),'retain a link to her own earlier stance');
  }
  const cited=refs.map(ref=>link(join(dir,run.path[ref.id-1]),ref.quote)).join(' · ');
  views.push('<section><h2>'+esc(stages[i])+'</h2><p>'+link(join(dir,ownerFile),'主人')+'　'+esc(words)+'</p><blockquote>'+link(join(dir,replyFile),'小鲸鱼')+'　'+esc(answer.text)+'</blockquote>'+(cited?'<p>这次选择用到的原话　'+cited+'</p>':'')+'<p>'+link(join(run.folder,'record.json'),'当轮输入')+' · '+link(join(run.folder,'answers.json'),'逐次模型回执')+'</p></section>');
  verified.push({stage:stages[i],session:r.sessionId,words,text:answer.text,original:r.sourceId,refs,sha256:hash(readFileSync(join(run.folder,'answers.json')))});
  if(i===5&&lookup){
   views.push('<p>这次保留先前完整实答，只补读早先的出处。'+link(join(lookup,'answers.json'),'补查出处的模型回执')+'</p>');
   verified.at(-1).citationSha256=hash(readFileSync(join(lookup,'answers.json')));
  }
  run.path.push(replyFile);
 }
 put('verified.json',verified);
 put('带回一行手记.html','<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>带回一行手记</title><style>body{max-width:52rem;margin:2rem auto;padding:0 1rem;font:17px/1.65 system-ui;color:#203940}a{color:#145971}section{border-bottom:1px solid #c6d6d4;padding-bottom:.6rem}blockquote{background:#edf4f2;padding:1rem;margin:0}</style><h1>主人打算去问，和真的带回见闻</h1><p>三天的合成私聊。两路从同一句实答分开，周末的问题相同。点开姓名或引句可核对原话。</p>'+views.join('')+'</html>');
}
