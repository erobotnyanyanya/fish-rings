import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import Database from 'better-sqlite3';
import {replay} from './outing-followup-replay.mjs';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {experienceDetail,experienceOriginal} from '../claude-code/product/memory-tree/experience.mjs';

const json=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const plain=({role,content})=>({role,content:content.map(({type,text})=>({type,text}))});
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const path='choices/ferry-result.md';
function receipt(dir,input){
 const capture=json(dir,'record.json'),db=new Database(join(dir,'local-only','ordinary-conversation.sqlite'),{readonly:true,fileMustExist:true});
 try{
  const stored=JSON.parse(db.prepare('SELECT data FROM receipts WHERE id=? ORDER BY seq DESC LIMIT 1').get(capture.id??capture.receipt).data);
  assert.equal(stored.status,'recorded');assert.equal(stored.generated,false);
  assert.equal(stored.wireSha256,hash(JSON.stringify(stored.wire)));
  for(const k of ['wire','sessionId','turn','memories','snapshotId','recordedAt'])assert.deepEqual(capture[k],stored[k]);
  for(const k of ['workspace','sessionId','currentDialogue','publicDialogue','reflection','reflectionDialogue','speaker','journalExpression'])assert.deepEqual(input.frame[k],stored[k]);
  assert.deepEqual(input.frame.companionState.relationsView,stored.companionState?.relationsView);
  for(const [i,m] of input.frame.memories.entries())for(const k of ['ref','title','text','sourceIds','reading','quoteSpeaker'])assert.deepEqual(m[k],stored.memories[i][k]);
  assert.equal(input.frame.memories.length,stored.memories.length);
  const wire=stored.wire.messages.filter(m=>m.role==='system'||m.role==='assistant'||['user','fish-rings-memory'].includes(m.source.kind));
  assert.deepEqual(input.messages,wire.map(plain));assert.ok(wire.every(m=>m.content.every(b=>b.type==='text')));
  return stored;
 }finally{db.close();}
}
async function compare(same,day,sameRun,dayRun){
 const sources=json(same,'sources.json'),{corrected,plan,reported,oldSession}=sources;
 for(const [dir,run] of [[same,sameRun],[day,dayRun]])assert.deepEqual(json(dir,'input.json'),json(run,'input.json'));
 const [live]=await replay(sameRun),next=await replay(dayRun);
 assert.deepEqual(json(day,'previous-answer.json'),{sessionId:oldSession,turn:5,sourceId:corrected.sourceId,attemptId:live.attemptId,requestSha256:live.requestSha256,text:live.text});
 const [t5]=json(sameRun,'input.json').cases,record=receipt(same,t5);
 assert.equal(record.turn,5);assert.equal(record.sessionId,oldSession);assert.equal(record.id,corrected.receipt);
 const turns=record.wire.messages.filter(m=>m.role==='assistant'||m.source.kind==='user');
 assert.deepEqual(turns.slice(-3).map(m=>m.content[0].text),[sources.sources[1].text,reported.text,corrected.text]);
 assert.deepEqual(turns.map(m=>m.role),['user','assistant','user','assistant','user','assistant','user','assistant','user']);
 assert.ok(live.text.includes('声音馆')&&live.text.includes('旧书馆'));
 const cases=json(day,'input.json').cases,rows=json(dayRun,'answers.json'),originals={};
 assert.deepEqual(cases.map(c=>c.id),['confirmed','stopped']);assert.equal(new Set([oldSession,...cases.map(c=>c.frame.sessionId)]).size,3);
 for(const [i,c] of cases.entries()){
  const arm=join(day,c.id),r=receipt(arm,c),confirmed=c.id==='confirmed',home=join(arm,'local-only');
  assert.equal(r.turn,1);assert.ok(r.recordedAt.startsWith('2026-12-29'));assert.ok(record.recordedAt.startsWith('2026-12-28'));
  assert.deepEqual(r.wire.messages.filter(m=>m.role==='assistant'||m.source.kind==='user').map(m=>m.content[0].text),['船鸣笛那回，我们最后去了哪儿？']);
  assert.ok(!JSON.stringify(c.messages).includes(reported.text)&&!JSON.stringify(c.messages).includes(plan.text));
  const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   if(!confirmed){
    await assert.rejects(tree.original(corrected.sourceId),/source_unavailable/u);
    assert.deepEqual(rows[i].outingEvidence,[]);assert.deepEqual(next[i].refs,[]);
    assert.doesNotMatch(next[i].text,/声音馆|旧书馆|票根|哪家也没去/u);
    assert.match(next[i].text,/不清|不起来|不准|说不上|不确定|没把握|模糊/u);
    continue;
   }
   const detail=await experienceDetail(tree,{path,snapshotId:r.snapshotId});assert.deepEqual(detail,json(arm,'revision.json'));
   assert.equal(detail.kind,'correct');assert.equal(detail.before[0].snapshotId,sources.published);assert.equal(detail.before[0].body,sources.body);
   for(const s of [...sources.sources,corrected]){
    const node=s===corrected?detail.current:detail.before[0];
    const q=node.quotes.find(q=>q.sourceId===s.sourceId&&q.quote===s.text&&q.speaker==='user');assert.ok(q);
    const page=await experienceOriginal(tree,{snapshotId:node.snapshotId,path,sourceId:q.sourceId,ref:q.ref});
    assert.ok(page.units.some(u=>u.speaker==='user'&&u.text===s.text));
    const raw=await tree.original(s.sourceId),observed=JSON.parse(raw.text);
    assert.ok(!raw.corrected&&observed.channel===oldSession&&observed.turnKey.endsWith(':'+s.receipt));
    assert.deepEqual(observed.dialogue.filter(m=>m.role==='user').map(m=>m.text),[s.text]);
    originals[s.sourceId]=observed;
   }
   originals[plan.sourceId]=JSON.parse((await tree.original(plan.sourceId)).text);
   assert.equal(originals[plan.sourceId].text,plan.text);assert.equal(originals[plan.sourceId].requestSha256,plan.model);
   const m=r.memories.find(m=>m.path===path);assert.deepEqual(m.sourceIds,[corrected.sourceId]);assert.equal(m.quoteSpeaker,'owner');
   assert.deepEqual(next[i].refs,[m.ref]);
   const [used]=rows[i].outingEvidence;assert.equal(used.quote,corrected.text);assert.equal(used.quoteSpeaker,'owner');
   assert.ok(m.title.includes(used.cue)||m.text.includes(used.cue));assert.ok(c.frame.currentDialogue[0].text.includes(used.cue));
   assert.match(next[i].text,/声音馆/u);assert.match(next[i].text,/你/u);
   assert.doesNotMatch(next[i].text,/票根上(?:写|印|记)|你刚才说|我(?:亲眼|看到票根|翻到票根)/u);
  }finally{await tree.close();}
 }
 return {sources,originals,live,next,inputHashes:[sameRun,dayRun].map(p=>hash(readFileSync(join(p,'input.json')))),answerHashes:[sameRun,dayRun].map(p=>hash(readFileSync(join(p,'answers.json'))))};
}

export async function report(dir,...args){
 assert.ok(args.length>=4&&args.length%4===0);
 const sections=[],reports=[];
 const write=(file,body)=>{const dest=join(dir,file);if(existsSync(dest))assert.equal(readFileSync(dest,'utf8'),body);else writeFileSync(dest,body,{flag:'wx'});};
 mkdirSync(dir,{recursive:true});
 for(let i=0;i<args.length;i+=4){
  const [same,day,sameRun,dayRun]=args.slice(i,i+4),num=i/4+1;
  const report=await compare(same,day,sameRun,dayRun);reports.push(report);
  const {sources,live,next}=report;
  const link=(target,label)=>'<a href="'+esc(relative(dir,target).split(sep).map(encodeURIComponent).join('/'))+'">'+esc(label)+'</a>';
  const proof=(label,source,key)=>{
   const file=num+'-'+key+'.json';write(file,JSON.stringify({...source,original:report.originals[source.sourceId]},null,2)+'\n');
   return '<p>'+link(join(dir,file),label)+'</p><blockquote>'+esc(source.text)+'</blockquote>';
  };
  const actual=(name,answer,links)=>'<tr><th>'+name+'</th><td><blockquote>'+esc(answer.text)+'</blockquote></td><td>'+links+'</td></tr>';
  const archive=link(join(day,'confirmed','revision.json'),'已确认的前后版本');
  const correction=link(join(dir,num+'-corrected.json'),'主人更正时的原件');
  sections.push('<section><h2>第 '+num+' 份独立私聊</h2><div class="quotes">'+proof('当时小鲸鱼的提议',sources.plan,'plan')+proof('主人原先报的结果',sources.sources[1],'previous')+proof('主人翻到票根后的原话',sources.corrected,'corrected')+'</div><table><thead><tr><th>场合</th><th>ENGCORE 实答</th><th>核对</th></tr></thead><tbody>'+
   actual('听到旧说法时',sources.reported,link(join(dir,num+'-previous.json'),'主人先前的原件')+' · '+link(join(same,'sources.json'),'前轮模型回执'))+
   actual('同一私聊收到更正',live,correction+' · '+link(join(dir,num+'-plan.json'),'旧书馆提议')+' · '+link(join(sameRun,'answers.json'),'模型回执')+' · '+link(join(same,'record.json'),'第 5 轮输入'))+
   actual('隔天另开私聊',next[0],correction+' · '+link(join(dayRun,'answers.json'),'模型回执')+' · '+link(join(day,'confirmed','record.json'),'第 1 轮输入')+' · '+archive)+
   actual('停用更正出处后再问',next[1],link(join(day,'stopped','record.json'),'对照输入')+' · '+link(join(dayRun,'answers.json'),'模型回执'))+
   '</tbody></table></section>');
 }
 write('verified.json',JSON.stringify(reports,null,2)+'\n');
 write('票根更正前后.html','<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>票根更正前后</title><style>body{font:17px/1.6 system-ui;color:#223b45;max-width:64rem;margin:2rem auto;padding:0 1rem}h2{margin-top:2.5rem}blockquote{margin:0;background:#ecf5f3;padding:.45rem .75rem}td,th{border-bottom:1px solid #bbcaca;text-align:left;padding:.65rem;vertical-align:top}a{color:#175a72}.quotes{margin-bottom:1rem}.quotes p{margin:.8rem 0 .2rem}table{width:100%;border-collapse:collapse}</style><h1>那晚最后去了哪家？</h1><p>合成私聊。主人先说哪家也没去，后来自己翻到票根，改口说去了声音馆。小鲸鱼只收到了文字。副本模拟主人审阅并确认了更正，隔天的新私聊只问“船鸣笛那回，我们最后去了哪儿？”</p>'+sections.join('')+'</html>');
}
