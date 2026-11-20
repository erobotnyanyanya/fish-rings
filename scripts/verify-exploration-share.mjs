import assert from 'node:assert/strict';
import {join} from 'node:path';
import {realpathSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

const quote='摄影练习里，用同一盏灯照两张纸，斜放的那张反光更明显。';
const lastLine='合成页末尾：练习只记录了这一次观察。';
const webTitle='纸面反光的小实验',url='https://example.org/synthetic/paper-light';

async function seed(root,home,web,video){
 const module=p=>import(pathToFileURL(join(root,p)).href);
 const {MemoryTree}=await module('claude-code/product/memory-tree/index.mjs');
 const {createCompanionState}=await module('claude-code/product/companion-state/index.mjs');
 const {createExploration}=await module('claude-code/product/memory-tree/exploration.mjs');
 const tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
 const DB=createRequire(join(root,'package.json'))('better-sqlite3'),db=new DB(join(home,'owner/workbench.sqlite'));
 const agency=createCompanionState({db,sources:tree});
 const ex=createExploration(tree,db,{agency,reader:async u=>{
  assert.equal(u,url);return {url,title:webTitle,text:quote+'\n'+lastLine,scope:'public-page-text',retrievedAt:'2026-11-19T12:00:00.000Z',links:[],truncated:false};
 }});
 try{
  for(const channel of [web,video]){
   const original=await tree.appendOriginal('合成练习：想一起了解摄影中的光线。');
   await agency.acceptModel({channel,operationId:'adopt-'+channel,sourceIds:[original.eventId],simulated:true,
    interestUpdates:[{key:'photo',title:'摄影',signal:'continue',note:'合成兴趣',confidence:'medium'}]});
   await agency.interestChoice({channel,key:'photo',action:'adopt',expectedRevision:0});
  }
  const w=await ex.enqueue({channel:web,key:'photo',urls:[url],operationId:'paper'});
  await ex.tick();const saved=await ex.keep({id:w.id,index:0,confirm:true});
  const queue=c=>ex.queueVisit({channel:c,key:'photo',platform:'youtube',mode:'recorder',operationId:'film-'+c});
  await queue(web);await ex.tick();await ex.feedback({id:w.id,useful:true,note:'这是主人对文章的评价',operationId:'liked'});
  const v=await queue(video);await ex.tick();assert.ok((await ex.inspect(v.id)).visit.frames.length);
  return {webJob:w.id,videoJob:v.id,webSource:saved.sourceId};
 }finally{await ex.close();await agency.close();db.close();await tree.close();}
}

// Exercise the same private turn with voice preview, memory, post-turn evaluation
// and background intake active. This tiny mono PCM fixture contains silence.
async function deferWhileBusy({invoke,turn,web}){
 const audio='UklGRigAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQQAAAAAAAAA';
 const before=(await invoke('/api/ordinary/state',{})).recent.length;
 const line='晚点聊。';
 await invoke('/api/library/intake-watch',{channel:web,enabled:true});
 const [receipt,voice]=await Promise.all([
  turn(web,line),
  invoke('/api/talk/speech-preview',{workspace:'own',audio})
 ]);
 assert.equal(voice.status,'unrecognized');assert.equal(voice.text,'');
 assert.equal(receipt.parts.filter(p=>p.role==='user').at(-1).text,line);
 assert.equal(receipt.checks.memoryBlocks,1);
 const end=Date.now()+30000;
 let pending,evaluation;
 while(Date.now()<end){
  const state=await invoke('/api/library/state',{});
  const jobs=state.learning.jobs.filter(j=>j.intakeKind==='future');
  assert.ok(jobs.length<=1,'one captured turn must enqueue at most one organizing job');
  pending=jobs.find(j=>j.status==='queued');
  const latest=(await invoke('/api/evaluation/state',{workspace:'own',channel:web})).jobs[0];
  if(latest?.status==='no_change'){
   const result=await invoke('/api/evaluation/inspect',{workspace:'own',id:latest.id});
   if(result.input.dialogue.some(m=>m.role==='user'&&m.text===line))evaluation=result;
  }
  if(pending&&evaluation)break;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(pending&&evaluation,'background intake and evaluation must finish for the deferred turn');
 assert.equal(evaluation.input.assistantKind,'recorder_ack');assert.equal(evaluation.automaticSend,false);
 assert.equal((await invoke('/api/ordinary/state',{})).recent.length,before+1);
 return receipt;
}

export async function verifyExplorationShare({root,home,invoke,send,whileClosed,onEvidence,combined=false}){
 const workspace='own',start=async()=>(await invoke('/api/ordinary/start',{workspace})).sessionId;
 const web=await start(),video=await start(),empty=await start();
 for(const channel of [web,video,empty])await send(channel,'本地演练开始。');
 const settings=(await invoke('/api/agency/state',{workspace,channel:web})).settings;
 await invoke('/api/agency/settings',{workspace,...settings,quietStart:0,quietEnd:0,expectedRevision:settings.revision});
 let jobs;await whileClosed(async()=>{jobs=await seed(realpathSync(root),home,web,video);});
 for(const sessionId of [web,video,empty])await invoke('/api/ordinary/open',{sessionId});
 const turn=async(channel,line)=>{const r=await send(channel,line);assert.equal(r.status,'recorded',r.error);return r;};
 const wire=r=>r.parts.find(p=>p.category==='memory').text;
 const defer=combined?await deferWhileBusy({invoke,turn,web}):await turn(web,'晚点聊。');assert.equal(defer.timing.action,'defer');assert.ok(!defer.timing.offer&&!wire(defer).includes(quote));
 const again=await turn(web,'嗯。');assert.ok(!again.timing.offer);
 assert.ok(!(await turn(empty,'我说完了。')).timing.offer);
 const wr=await turn(web,'现在可以听你说了。'),ws=wr.timing.offer?.story;assert.equal(ws?.kind,'web');assert.equal(ws.observation,quote);assert.ok(!ws.thought.includes('主人对文章的评价'));
 assert.match(ws.thought,/想换个例子/);assert.ok(wire(wr).includes(quote));assert.ok(!wire(wr).includes(lastLine));
 const evidence=id=>invoke('/api/ordinary/share-source',{id});
 const we=await evidence(wr.id);assert.equal(we.web.url,url);assert.ok(we.web.text.endsWith(lastLine));
 const vr=await turn(video,'这件事聊完了。'),vs=vr.timing.offer?.story;assert.equal(vs?.kind,'video');assert.ok(vs.synthetic);assert.ok(vs.caption?.text);assert.ok(!vs.url);
 const ve=await evidence(vr.id),frame=ve.video.frames[0];assert.equal(frame.time,vs.time);assert.equal(vs.observation,frame.subject?.status==='observed'?frame.subject.text:frame.text);assert.equal(frame.caption.text,vs.caption.text);assert.equal(vs.thought,frame.interestNote);assert.ok(!wire(vr).includes(frame.rgb));
 const next=await turn(video,'我说完了。');assert.ok(!next.timing.offer);const actual=next.parts.filter(p=>p.role==='assistant'&&p.text.includes('我的想法：'));
 assert.equal(actual.length,1);assert.ok(actual[0].text.includes(vs.observation)&&actual[0].text.includes(vs.caption.text));
 const follow=await turn(web,'嗯。');assert.ok(follow.parts.some(p=>p.role==='assistant'&&p.text.includes(quote)&&p.text.includes(ws.thought)&&p.text.includes(url)));
 if(onEvidence)await onEvidence({web:wr.id,video:vr.id,quote,lastLine,time:vs.time});
 await invoke('/api/library/explore-feedback',{id:jobs.webJob,useful:false,note:'暂时放下',operationId:'later'});
 await assert.rejects(evidence(wr.id));assert.equal((await invoke('/api/ordinary/inspect',{id:wr.id})).contentUnavailable,true);
 return {...(combined?{voicePreviewCreatedNoTurn:true,oneOrganizingJob:true,transportAckLeftMoodAlone:true}:{}),postponed:true,otherChatIsolated:true,webOriginal:true,oneVideoFrame:true,captionSeparate:true,actualReply:true,noRepeat:true,withdrawnHidden:true,modelCalls:0,qq:false};
}
