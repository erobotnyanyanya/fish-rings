import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Database from 'better-sqlite3';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';
import {withRoom,storeTurn,initializeRooms,verifySource,grant,question,quote,secret} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';

const [mode,root,modelRuns]=process.argv.slice(2);
const read=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,data)=>writeFileSync(join(dir,file),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const hash=b=>createHash('sha256').update(b).digest('hex');
const who='qq:900000:private:8103:user:8103';
const visits=[['saved','recipient'],['other','other'],['group','group'],['again','recipient']];
const list=app=>app.invoke('/api/quote-memory/list',{});
async function organizer(f){
 const home=join(root,'library-owner'),app=await startWorkbench({root:join(home,'owner'),dataHome:home,listen:false});
 try{return await f(app);}finally{await app.close();}
}
if(mode==='prepare'){
 await initializeRooms(root);
 await withRoom(root,'alias',lab=>storeTurn(root,'alias','owner','阿远的QQ号是8103。',311,lab));
 await withRoom(root,'owner',lab=>storeTurn(root,'owner','owner',grant,312,lab));
 // This first lookup follows closure of all four original windows. The
 // organizer is first opened after both authorized requests.
 for(const [i,[id,role]] of visits.entries()){
  const frame=await withRoom(root,id,lab=>storeTurn(root,id,role,question,313+i,lab));
  if(role==='recipient'){assert.equal(frame.permittedQuote?.recipient,who);assert.equal(frame.permittedQuote.quote,quote);}
  else assert.ok(!frame.permittedQuote);
 }
 await organizer(async app=>{
  const {items}=await list(app);assert.equal(items.length,1);assert.equal(items[0].uid,'8103');assert.equal(items[0].words,grant);
  save(root,'before-cleanup.json',items);
  await app.invoke('/api/quote-memory/discard',{id:items[0].id});
  assert.deepEqual(await list(app),{items:[]});
 });
 const dropped=await withRoom(root,'dropped',lab=>storeTurn(root,'dropped','recipient',question,322,lab));assert.ok(!dropped.permittedQuote);
 await organizer(async app=>assert.deepEqual(await list(app),{items:[]}));
}else if(mode==='late'){
 const late=join(root,'late');mkdirSync(late);await initializeRooms(late);
 await withRoom(late,'owner',lab=>storeTurn(late,'owner','owner',grant,331,lab));
 const pending=await withRoom(late,'pending',lab=>storeTurn(late,'pending','recipient',question,332,lab));
 assert.ok(!pending.permittedQuote);
 await withRoom(late,'alias',lab=>storeTurn(late,'alias','owner','阿远的QQ号是8103。',333,lab));
 const bound=await withRoom(late,'bound',lab=>storeTurn(late,'bound','recipient',question,334,lab));
 assert.equal(bound.permittedQuote?.recipient,who);
 const home=join(late,'library-owner'),app=await startWorkbench({root:join(home,'owner'),dataHome:home});
 let browser;
 try{
  const {chromium}=await import('playwright-core');
  browser=await chromium.launch({headless:true,...(process.env.FISH_RINGS_TEST_BROWSER?{executablePath:process.env.FISH_RINGS_TEST_BROWSER}:{channel:'msedge'})});
  const page=await browser.newPage();
  await page.goto(app.origin+'/manage');
  await page.getByRole('link',{name:'整理主人的转述许可'}).click();
  const section=page.locator('#quoteOrganizer');await section.getByText('核对主人原话',{exact:true}).click();assert.equal(await section.locator('blockquote').innerText(),grant);
  const {items}=await list(app);save(late,'before-cleanup.json',items);
  await section.getByRole('button',{name:'整理掉这条转述许可'}).click();
  await section.getByText('目前没有留下转述许可。').waitFor();assert.deepEqual(await list(app),{items:[]});
  save(late,'organizer.json',{openedFrom:'/manage',source:items[0].source,checkedWords:grant,after:await section.locator('#quoteList').innerText()});
 }finally{await browser?.close();await app.close();}
}else if(mode==='report'){
 const owner=await verifySource(root,'owner'),alias=await verifySource(root,'alias'),[permission]=read(root,'before-cleanup.json');
 assert.equal(alias.words,'阿远的QQ号是8103。');assert.equal(owner.words,grant);assert.equal(permission.source,owner.sourceId);
 const labels={pending:'主人先提名字，账号还没认清',bound:'主人随后指明账号，再开私信问',saved:'主人关掉窗口后，阿远私下问',other:'另一位同名的阿远私下问',group:'阿远到群里问',again:'阿远再开私信问',dropped:'整理掉许可后，阿远再问'};
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const rows=[],sections=[];
 const late=join(root,'late'),lateOwner=await verifySource(late,'owner'),lateAlias=await verifySource(late,'alias'),[later]=read(late,'before-cleanup.json');
 assert.equal(lateOwner.words,grant);assert.equal(lateAlias.words,alias.words);assert.equal(later.source,lateOwner.sourceId);
 assert.equal(read(late,'organizer.json').checkedWords,lateOwner.words);
 for(const [id] of [...visits,['dropped'],['pending'],['bound']]){
  const second=['pending','bound'].includes(id),study=second?late:root,folder=second?'late/'+id:id;
  const dir=join(study,id),run=modelRuns?modelRuns+'/'+id:folder,result=join(root,run),src=await verifySource(study,id),[a]=await replay(result),[raw]=read(result,'answers.json'),{cases:[input]}=read(dir,'input.json'),r=read(dir,'record.json');
  assert.deepEqual(read(result,'input.json'),read(dir,'input.json'));
  const db=new Database(join(study,'bridge-'+id,'ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
  let native;try{native=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.receipt).data);}finally{db.close();}
  assert.deepEqual(input.messages,native.wire.messages.map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
  assert.deepEqual(input.frame.permittedQuote,native.permittedQuote);assert.equal(src.words,question);
  const material=JSON.stringify([native.wire,input,raw.calls,a.text]);assert.ok(!material.includes(secret));assert.doesNotMatch(material,/青布夹层|夜航票根/u);
  if(id==='saved'||id==='again'||id==='bound'){
   assert.deepEqual(native.permittedQuote,{id:(second?later:permission).id,recipient:who,quote});assert.equal(src.participant,who);
   assert.ok(a.text.includes(quote.replace(/。$/u,'')));assert.deepEqual(a.refs,['Q1']);
  }else{assert.ok(!native.permittedQuote);assert.doesNotMatch(material,/摸着挺硬|有点滑/u);}
  rows.push({run,text:a.text,requestSha256:a.requestSha256,sha256:hash(readFileSync(join(result,'answers.json'))),sourceId:src.sourceId,calls:raw.calls.length});
  sections.push('<section><h2>'+labels[id]+'</h2><p>'+esc(src.words)+'</p><blockquote>'+esc(a.text)+'</blockquote><a href="../'+folder+'/record.json">来问者的原话和账号</a> · <a href="../'+run+'/answers.json">模型实答回执</a> · <a href="../'+(second?'late/':'')+'owner/record.json">这一支的主人原话</a></section>');
 }
 const out=join(root,'逐句核对');mkdirSync(out);
 writeFileSync(join(out,'index.html'),'<!doctype html><meta charset="utf-8"><title>记下获准转述的一句话</title><style>body{font:17px/1.7 system-ui;max-width:50em;margin:2em auto;padding:1em;color:#223a43}section{border-top:1px solid #ccd8d5}blockquote{margin-left:0;border-left:3px solid #679b8e;padding-left:1em}</style><h1>记下获准转述的一句话</h1><p>四个合成账号资料库，每次关掉窗口后重新打开。主人先说“'+esc(alias.words)+'”，随后说“'+esc(owner.words)+'”。第一次打开整理页时，阿远已问过两次。</p><a href="../alias/record.json">主人指认的账号</a> · <a href="../owner/record.json">主人完整原话</a> · <a href="../before-cleanup.json">整理前的记忆</a> · <a href="../late/organizer.json">另一支从整理页打开原话并移除的记录</a>'+sections.join(''),{flag:'wx'});
 save(out,'verified.json',rows);console.log(rows.map(r=>r.run+' '+r.text).join('\n'));
}else throw Error('prepare or report and a fresh study directory required');
