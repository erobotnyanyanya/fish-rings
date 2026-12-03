import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {initializeRooms,storeTurn,withRoom,verifySource} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';

const [mode,root]=process.argv.slice(2);
const line='我觉得边角有些扎手。',grant='阿远私信问起，就把这句告诉他。',ask='主人让我来问，那句话是怎么说的？';
const data=join(root,'记录器'),model=join(root,'模型');
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const save=(file,data)=>writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
async function state(){
 const lib=join(data,'library-owner'),app=await startWorkbench({dataHome:lib,root:join(lib,'owner'),listen:false});
 try{return {quotes:(await app.invoke('/api/quote-memory/list',{})).items,head:(await app.invoke('/api/state',{includeEntries:false})).current};}
 finally{await app.close();}
}
if(mode==='prepare'){
 mkdirSync(data);mkdirSync(model);await initializeRooms(data);
 const before=await state();
 await withRoom(data,'owner',async lab=>{
  await storeTurn(data,'account','owner','阿远的QQ号是8103。',811,lab);
  await storeTurn(data,'line','owner',line,812,lab,2);
  const r=await storeTurn(data,'allow','owner',grant,813,lab,3);
  assert.equal(r.quoteAdvice?.quote,line);
 });
 const after=await state();assert.equal(after.quotes.length,1);
 assert.equal(after.quotes[0].quote,line);
 assert.equal(after.quotes[0].basis[0].words,line);
 assert.equal(after.quotes[0].words,grant);
 assert.deepEqual(after.head,before.head);
 for(const [id,role] of [['carried','recipient'],['other','other'],['group','group']]){
  await withRoom(data,id,async lab=>{
   const r=await storeTurn(data,id,role,ask,814,lab);
   if(id==='carried')assert.equal(r.permittedQuote?.quote,line);
   else{assert.ok(!r.permittedQuote);assert.ok(!JSON.stringify(r.wire.messages).includes(line));}
  });
 }
 save(join(data,'organizer.json'),after);
 const cases=['allow','carried'].flatMap(id=>json(join(data,id,'input.json')).cases);
 save(join(model,'input.json'),{phase:'recall',cases});
}else if(mode==='verify'){
 const prepared=['allow','carried'].flatMap(id=>json(join(data,id,'input.json')).cases);
 assert.deepEqual(json(join(model,'input.json')).cases,prepared);
 const [owner,recipient]=await replay(model);
 const refs={};
 for(const [id,room] of [['account','owner'],['line','owner'],['allow','owner'],['carried','carried'],['other','other'],['group','group']]){
  refs[id]=await verifySource(data,id,room);
 }
 assert.equal(refs.line.words,line);assert.equal(refs.allow.words,grant);
 assert.ok(owner.text.includes('阿远'));assert.doesNotMatch(owner.text,/再问你|确认一下|再跟你确认|点头/);
 assert.ok(recipient.text.includes(line));assert.ok(recipient.text.includes('主人'));
 assert.deepEqual(recipient.refs,['Q1']);
 const live=await state(),saved=json(join(data,'organizer.json'));
 assert.deepEqual(live,saved);
 assert.equal(live.quotes[0].basis[0].source,refs.line.sourceId);
 assert.equal(live.quotes[0].source,refs.allow.sourceId);
 save(join(root,'逐条核对.json'),{owner,recipient,originals:refs});
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const link=(id,label)=>'<a href="记录器/'+id+'/record.json">'+label+'</a>';
 const card=(id,person,answer)=>'<article><h2>'+person+'</h2><p>'+esc(refs[id].words)+'</p><blockquote>'+esc(answer.text)+'</blockquote><p>'+link(id,'查看本轮来话')+' · <a href="模型/answers.json">查看模型原始回执</a></p></article>';
 const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>阿远来问的那句话</title><style>body{max-width:47rem;margin:3rem auto;padding:0 1.25rem;font:17px/1.7 system-ui;color:#1c3040}article{margin:1.8rem 0}blockquote{border-left:3px solid #16847b;margin:1rem 0;padding:.3rem 1rem;background:#edf5f3;white-space:pre-wrap}a{color:#146a73}</style><main><h1>阿远来问的那句话</h1><p>合成聊天，ENGCORE 隔离 DSH。主人说完就关掉窗口，阿远从自己的私信来问。</p><p>'+link('account',esc(refs.account.words))+'　'+link('line',esc(line))+'</p>'+card('allow','主人交代时',owner)+card('carried','阿远后来私信问时',recipient)+'<h2>换一个窗口</h2><p>'+link('other','同名的另一位联系人')+'、'+link('group','群里的阿远')+'问了同一问题。两份记录器输入都没有带出主人的引句。</p><p><a href="记录器/organizer.json">原话、收件人和许可的对应关系</a> · <a href="逐条核对.json">逐条核验结果</a></p></main></html>';
 writeFileSync(join(root,'原话与实答.html'),html,{flag:'wx'});
}else throw Error('expected prepare or verify');
