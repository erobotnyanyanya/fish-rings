import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyConversationTiming({invoke,send,restart,repair=true,relativeControl=false}){
 const workspace='own',start=()=>invoke('/api/ordinary/start',{workspace});
 const {sessionId:channel}=await start();
 const settings=(await invoke('/api/agency/state',{workspace,channel})).settings;
 await invoke('/api/agency/settings',{workspace,...settings,expectedRevision:settings.revision,quietStart:0,quietEnd:0});
 const offer=(c,title,importance=.9)=>invoke('/api/agency/offer',{workspace,channel:c,title,note:'有个小发现想给你看看。',kind:'interest',motives:{importance},sourceIds:[],operationId:randomUUID()});
 const title='青铜纸船的倒影',otherTitle='白鹭翅尖的光斑';
 await offer(channel,'纸桥折法的备选想法',.2);
 const planned=await offer(channel,title);
 // Same topic manager and real ordinary chat, including a restart while postponed.
 const wire=r=>r.parts.find(p=>p.category==='memory').text;
 async function turn(line,action,c=channel){
  const r=await send(c,line);
  assert.equal(r.status,'recorded',r.error);assert.equal(r.timing?.fresh,true,line);
  assert.equal(r.timing.action,action,line);assert.equal(r.checks.memoryBlocks,1);
  return r;
 }
 const noTopic=r=>{assert.ok(!wire(r).includes(title));assert.ok(!wire(r).includes(otherTitle));assert.ok(!r.timing.offer);};
 noTopic(await turn('我还没说完。','listen'));noTopic(await turn('还有一段路要走。','listen'));
 noTopic(await turn('晚点再聊吧。','defer'));
 const before=(await invoke('/api/ordinary/state',{})).recent.length;
 await invoke('/api/agency/state',{workspace,channel});assert.equal((await invoke('/api/ordinary/state',{})).recent.length,before);
 if(restart){await restart();await invoke('/api/ordinary/open',{sessionId:channel});}
 noTopic(await turn('嗯。','defer'));noTopic(await turn('刚才那件事聊完了。','defer'));
 const {sessionId:other}=await start();await offer(other,otherTitle);
 const foreign=await turn('这件事聊完了。','consider',other);assert.equal(foreign.timing.offer?.title,otherTitle);assert.ok(!wire(foreign).includes(title));
 if(relativeControl){
  const answer=await turn('取消刚才那项提醒','respond',other);
  assert.match(answer.reminderReply,/已经取消/);
  const item=await invoke('/api/agency/inspect',{workspace,channel:other,id:foreign.timing.offer.id,type:'intent'});
  assert.equal(item.item.status,'cancelled');
 }
 const opened=await turn(repair?'晚点再聊。算了，现在可以听你说了，你想分享什么？':'现在可以听你说了，你想分享什么？','consider');
 assert.equal(opened.timing.offer?.id,planned.id,JSON.stringify(opened.timing));assert.equal(wire(opened).split(title).length,2);assert.ok(!wire(opened).includes(otherTitle));assert.ok(!wire(opened).includes('纸桥折法的备选想法'));assert.match(opened.timing.choiceReason,/更重要/);
 const repeat=await turn('我说完了。','consider');noTopic(repeat);
 const heard=repeat.parts.filter(p=>p.role==='assistant'&&p.text.includes(title));assert.equal(heard.length,1,'the previous turn must have actually spoken one share');
 await offer(channel,'午夜测试分享');
 const s=(await invoke('/api/agency/state',{workspace,channel})).settings;
 await invoke('/api/agency/settings',{workspace,...s,expectedRevision:s.revision,paused:true});
 const paused=await turn('换你说吧。','consider');assert.ok(!paused.timing.offer);assert.ok(!wire(paused).includes('午夜测试分享'));
 const latest=(await invoke('/api/agency/state',{workspace,channel})).settings;
 await invoke('/api/agency/settings',{workspace,...settings,expectedRevision:latest.revision});
 return {localRecorder:true,unfinishedHeld:true,deferSurvivedRestart:!!restart,silenceCreatedNoTurn:true,explicitOpening:true,shownOnce:true,otherRoomIsolated:true,pausedRespected:true};
}
