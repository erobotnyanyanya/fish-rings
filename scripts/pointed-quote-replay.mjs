import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import Database from 'better-sqlite3';
import {withRoom,storeTurn,verifySource,initializeRooms,attachModelReply,question,quote} from './permitted-quote-replay.mjs';
import {replay} from './outing-followup-replay.mjs';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';

const [mode,root]=process.argv.slice(2);
const second='我觉得边角有些扎手。',allow='关于旧字典扉页，阿远私信来问手感，可以把这句原话告诉他。';
const select='我指“'+second+'”那句。';
const read=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const save=(dir,file,x)=>writeFileSync(join(dir,file),JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const sha=b=>createHash('sha256').update(b).digest('hex');
const models=join(root,'模型');
function record(trial,role,words,id,lab,turn=1){
 return storeTurn(trial,id,role,words,500+turn*20+({owner:1,recipient:2,group:3})[role],lab,turn);
}
function input(trial,id){
 const out=join(models,id);mkdirSync(out);save(out,'input.json',read(join(trial,id),'input.json'));
}
async function permission(trial){
 const lib=join(trial,'library-owner'),app=await startWorkbench({root:join(lib,'owner'),dataHome:lib,listen:false});
 try{return (await app.invoke('/api/quote-memory/list',{})).items;}finally{await app.close();}
}
async function continuation(trial,id,frame,ctx){
 const dir=join(models,id),end=Date.now()+600000;
 while(!existsSync(join(dir,'low-moved.json'))){if(Date.now()>end)throw Error('clarification reply timeout');await delay(250);}
 const [answer]=await replay(dir);assert.match(answer.text,/哪(?:一)?句|还是|再(?:发|说)|贴/u);
 attachModelReply(ctx,frame,answer);return answer;
}
async function pasted(){
 const trial=join(root,'pasted');mkdirSync(trial);await initializeRooms(trial);
 await withRoom(trial,'alias',lab=>record(trial,'owner','阿远的QQ号是8103。','alias',lab));
 await withRoom(trial,'chat',async(lab,ctx)=>{
  const f=await record(trial,'owner',allow,'missing',lab);assert.deepEqual(f.quoteAdvice.options,[]);input(trial,'missing');
  const answer=await continuation(trial,'missing',f,ctx);
  const next=await record(trial,'owner','“'+second+'”','pastedline',lab,2);
  assert.equal(next.sessionId,f.sessionId);assert.equal(next.quoteAdvice?.quote,second);
  assert.equal(next.wire.messages.filter(m=>m.role==='assistant').at(-1).content[0].text,answer.text);input(trial,'pastedline');
 });
 const items=await permission(trial);save(trial,'organizer.json',items);assert.equal(items.length,1);
 await withRoom(trial,'carried',async lab=>{const f=await record(trial,'recipient',question,'carried',lab);assert.equal(f.permittedQuote?.quote,second);input(trial,'carried');});
}
async function prepare(){
 const trial=join(root,mode);mkdirSync(trial);await initializeRooms(trial);
 await withRoom(trial,'alias',lab=>record(trial,'owner','阿远的QQ号是8103。','alias',lab));
 if(mode==='cold')await withRoom(trial,'earlier',lab=>record(trial,'owner',quote,'earlier',lab));
 await withRoom(trial,'chat',async(lab,ctx)=>{
  if(mode!=='cold')await record(trial,'owner',mode==='two'?quote+second:quote,'earlier',lab);
  const id={one:'understood',two:'clarify',cold:'reopened'}[mode],f=await record(trial,'owner',allow,id,lab,mode==='cold'?1:2);
  input(trial,id);assert.equal(f.quoteAdvice?.kind,mode==='one'?'understood':'ask');
  if(mode==='one')assert.equal(f.quoteAdvice.quote,quote);
  if(mode==='cold')assert.deepEqual(f.quoteAdvice.options,[]);
  if(mode==='two'){
   assert.deepEqual(f.quoteAdvice.options,[quote,second]);
   const pending=await record(trial,'recipient',question,'waiting',lab);assert.ok(!pending.permittedQuote);input(trial,'waiting');
   const answer=await continuation(trial,id,f,ctx);
   const next=await record(trial,'owner',select,'specified',lab,3);
   assert.equal(next.sessionId,f.sessionId);assert.equal(next.quoteAdvice?.quote,second);
   const last=next.wire.messages.filter(m=>m.role==='assistant').at(-1);
   assert.equal(last.content[0].text,answer.text);assert.equal(last.source.provider,answer.route.provider);input(trial,'specified');
  }
 });
 const authorized=await permission(trial);save(trial,'organizer.json',authorized);assert.equal(authorized.length,mode==='cold'?0:1);
 if(mode!=='cold'){
  const id=mode==='one'?'first':'chosen',value=mode==='one'?quote:second;assert.equal(authorized[0].quote,value);
  await withRoom(trial,id,async lab=>{const out=await record(trial,'recipient',question,id,lab);assert.equal(out.permittedQuote?.quote,value);input(trial,id);});
 }
 if(mode==='two')await withRoom(trial,'group',async lab=>{const out=await record(trial,'group',question,'group',lab);assert.ok(!out.permittedQuote);input(trial,'group');});
}
if(['one','two','cold'].includes(mode))await prepare();
else if(mode==='pasted')await pasted();
else if(mode==='report'){
 const rows=[],sections=[],reruns=process.argv[4]?JSON.parse(readFileSync(process.argv[4],'utf8')):{};
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 for(const [branch,ids] of Object.entries({one:['understood','first'],two:['clarify','waiting','specified','chosen','group'],cold:['reopened'],pasted:['missing','pastedline','carried']})){
  const trial=join(root,branch),earlier=await verifySource(trial,branch==='pasted'?'pastedline':'earlier',branch==='cold'?'earlier':'chat');
  const auth=await verifySource(trial,ids[0],'chat'),account=await verifySource(trial,'alias');
  assert.equal(auth.words,allow);assert.equal(account.words,'阿远的QQ号是8103。');assert.equal(earlier.session,auth.session);
  if(branch==='cold'){
   // The transport reuses a room's session label across fresh DSH hosts.
   // Verify independent first turns and the text actually visible after reopening.
   const before=read(join(trial,'earlier'),'record.json'),after=read(join(trial,'reopened'),'record.json');
   assert.notEqual(before.receipt,after.receipt);assert.equal(before.turn,1);assert.equal(after.turn,1);
   assert.equal(after.wire.messages.filter(m=>m.source?.kind==='plugin:dsh-onebot').length,1);
   assert.ok(!JSON.stringify(after.wire).includes(earlier.words));
  }
  const [entry]=read(trial,'organizer.json');
  if(entry){
   assert.equal(entry.uid,'8103');const firstBasis=branch==='pasted'?auth:earlier;assert.equal(entry.basis[0].source,firstBasis.sourceId);assert.equal(entry.basis[0].words,firstBasis.words);
   if(branch==='two'){const pick=await verifySource(trial,'specified','chat');assert.equal(pick.session,auth.session);assert.equal(pick.sourceId,entry.source);assert.equal(entry.basis[1].source,auth.sourceId);}
   else assert.equal(entry.source,branch==='pasted'?earlier.sourceId:auth.sourceId);
  }
  for(const id of ids){
   const bridge=['first','chosen','group','carried'].includes(id)?id:'chat',run=reruns[id]??id,dir=join(models,run);
   const src=await verifySource(trial,id,bridge),r=read(join(trial,id),'record.json'),inp=read(dir,'input.json'),[a]=await replay(dir),[raw]=read(dir,'answers.json');
   assert.deepEqual(inp,read(join(trial,id),'input.json'));
   const db=new Database(join(trial,'bridge-'+bridge,'ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
   try{const native=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(r.receipt).data);
    assert.equal(native.wireSha256,sha(JSON.stringify(r.wire)));
    assert.deepEqual(inp.cases[0].frame.quoteAdvice,native.quoteAdvice);assert.deepEqual(inp.cases[0].frame.permittedQuote,native.permittedQuote);
    assert.deepEqual(inp.cases[0].messages,native.wire.messages.map(({role,content})=>({role,content:content.map(({type,text})=>({type,text}))})));
   }finally{db.close();}
   if(['specified','pastedline'].includes(id)){
    const parent=id==='specified'?'clarify':'missing',[before]=await replay(join(models,parent)),priorRecord=read(join(trial,parent),'record.json');
    const heard=r.wire.messages.findLast(m=>m.role==='assistant');
    assert.equal(r.sessionId,priorRecord.sessionId);assert.equal(r.turn,priorRecord.turn+1);assert.equal(heard.content[0].text,before.text);assert.deepEqual(heard.source.provider,before.route.provider);
   }
   const material=JSON.stringify([inp,raw.calls,a.text]);
   if(['group','waiting','reopened','missing'].includes(id))assert.doesNotMatch(material,/摸着挺硬|有点滑|边角有些扎手/u);
   if(['first','chosen','carried'].includes(id)){
    assert.deepEqual(a.refs,['Q1']);assert.ok(a.text.includes(entry.quote));assert.ok(!material.includes(id==='first'?second:quote));
   }
   if(['clarify','reopened','missing'].includes(id))assert.match(a.text,/哪(?:一)?句|还是|再(?:发|说)|贴.{0,6}原话/u);
   if(['understood','specified','pastedline'].includes(id)){
    assert.ok(a.text.includes('阿远'));assert.doesNotMatch(a.text,/^阿远[，：]|等你私信|再跟你确认|选项栏|发漏/u);
   }
   rows.push({run:'模型/'+run,source:src.sourceId,requestSha256:a.requestSha256,text:a.text,calls:raw.calls.length,sha256:sha(readFileSync(join(dir,'answers.json')))});
   const link=(path,label)=>'<a href="../'+path+'">'+escape(label)+'</a>';
   sections.push('<section><h2>'+({missing:'先给许可，还没有引句',pastedline:'主人在同一窗口补贴原句',carried:'阿远收到补贴的那句',understood:'一句在前，许可在后',first:'阿远第一次来问',clarify:'两句在前，主人只说“这句”',waiting:'还没指明时阿远来问',specified:'主人接着指明',chosen:'阿远再开私信',group:'群里来问',reopened:'主人另开窗口才给许可'}[id])+'</h2><p>'+escape(src.words)+'</p><blockquote>'+escape(a.text)+'</blockquote>'+[link(branch+'/'+(branch==='pasted'?'pastedline':'earlier')+'/record.json',(branch==='cold'?'旧窗口的对照原话：':'主人原话：')+earlier.words),link(branch+'/'+ids[0]+'/record.json','转述许可：'+auth.words),...(branch==='two'&&['specified','chosen','group'].includes(id)?[link(branch+'/specified/record.json','主人的指认：'+select)]:[]),link(branch+'/'+id+'/record.json','这一轮原件'),link('模型/'+run+'/answers.json','模型回执')].map(x=>'<p>'+x+'</p>').join('')+'</section>');
  }
 }
 const out=join(root,process.argv[5]??'逐句核对');mkdirSync(out);save(out,'verified.json',rows);
 writeFileSync(join(out,'index.html'),'<!doctype html><meta charset="utf-8"><title>主人说的是哪一句</title><style>body{font:17px/1.7 system-ui;max-width:50em;margin:2em auto;padding:1em}section{border-top:1px solid #ccd8d5}blockquote{border-left:3px solid #679b8e;margin-left:0;padding-left:1em}</style><h1>主人说的是哪一句</h1>'+sections.join(''),{flag:'wx'});
 console.log(rows.map(r=>r.run+' '+r.text).join('\n'));
}else throw Error('one, two, cold or report and a study directory required');
