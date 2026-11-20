import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve,join} from 'node:path';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const root=resolve(process.argv[2]??''),dataHome=resolve(process.argv[3]??'');
if(!process.argv[2]||!process.argv[3]||root===dataHome)throw Error('Pass package directory and a separate synthetic data directory');
const manifest=JSON.parse(readFileSync(join(root,'PACKAGE-MANIFEST.json'),'utf8'));
const stageMatch=/^DSH-FISH-RINGS-P0-(\d+)(?:-R\d+)?$/.exec(manifest.label);
assert.ok(stageMatch,'Unknown package label');
const releaseStage=Number(stageMatch[1]);
for(const f of manifest.files){const b=readFileSync(join(root,f.path));assert.equal(createHash('sha256').update(b).digest('hex'),f.sha256,f.path);}
// Optional runtime anchor verifies the installed Desktop's services rather
// than accidentally taking the package's isolated recorder dependencies.
const req=createRequire(process.argv[4]?resolve(process.argv[4]):join(root,'package.json'));
const {Context}=await import(pathToFileURL(req.resolve('@deepseek-ai/cordis')).href);
const {HostConnectionService}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-client-connection')).href);
const pluginModule=await import(pathToFileURL(join(root,'integrations/dsh-plugin/index.mjs')).href);
const ctx=new Context();
for(const [name,config]of [['llm',{}],['session',{}],['system-prompt',{includeHarnessIdentity:false,includeRuntimeContext:true,personaPrefix:'Synthetic package persona'}],['tools',{}],['tool-executor-native',{}],['session-projection',{}],['agent',{}],['agent-loop',{agents:[]}]]){const p=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-'+name)).href);await ctx.plugin(p.default??p,config);}
await ctx.plugin({apply(ctx){new HostConnectionService(ctx,[],{});}},{});
const persistence=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-session-persistence-jsonl')).href);
await ctx.plugin(persistence,{root:join(dataHome,'session-store'),compression:'none'});
const {createUserMessage}=await import(pathToFileURL(req.resolve('@deepseek-ai/dsh-llm')).href);
const handler=ctx.connection.createSharedFetchHandler('/api');
ctx.connection.rpc.intercept('/api',endpoint=>endpoint==='host/ping',async()=>({ok:true,value:'host-alive'}));
async function rpc(endpoint,payload){
 const response=await handler.fetch(new Request('http://localhost/api/fish-rings/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/'+endpoint,payload})}),ctx.connection.browserPeer);
 assert.equal(response.status,200);const envelope=await response.json();assert.equal(envelope.result.ok,true,JSON.stringify(envelope));return envelope.result.value;
}
async function invoke(path,body={}){
 // A just-finished chat can still have a background evaluation. The backup
 // guard explicitly rejects before creating anything; other errors must fail.
 const deadline=Date.now()+15000;
 for(;;){
  try{return await rpc('invoke',{path,body});}
  catch(e){
   if(path!=='/api/library/backup'||!e.message.includes('正在处理对话或后台任务，稍后再备份。')||Date.now()>=deadline)throw e;
   await new Promise(resolve=>setTimeout(resolve,200));
  }
 }
}
let plugin,mediaEvidence,stopCarryover,observedWords,learningIntake,readingPlan,backupHistory,learningReceipts,backupDifferences,wordBook,channelDirectory,dailyBackups,experience,conversationChange,crossChatPlans,recallReading,topicFeedback,diaryActivity,activityChoice,activityDays,activitySchedule,memoryRevisions;
try{
 plugin=ctx.plugin(pluginModule,{dataHome});await plugin;
 const {html}=await rpc('page',{path:'/'});assert.match(html,/记忆树/);
 const agencyPage=await rpc('page',{path:'/agency'});assert.match(agencyPage.html,/心情与主动安排/);assert.match(agencyPage.html,/活泼主动/);assert.ok(!/<script[^>]+src=/.test(agencyPage.html));
 new vm.Script([...agencyPage.html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(x=>x[1]).join('\n')); // Parse only, not a browser/UI execution.
 const state=await invoke('/api/talk/state',{workspace:'example'});assert.equal(state.link.integration,'dsh-native');
 const session=await invoke('/api/talk/session',{workspace:'example'});
 const job=await invoke('/api/talk/start',{workspace:'example',sessionId:session.id,expectedSeq:0,mode:'demo',input:'海边拍照的计划还记得吗？',operationId:randomUUID()});
 let result;const deadline=Date.now()+60000;
 do{result=await invoke('/api/talk/inspect',{workspace:'example',id:job.id});if(!['queued','understand','retrieve','respond'].includes(result.status))break;await new Promise(r=>setTimeout(r,100));}while(Date.now()<deadline);
 assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.attempts.length,2);assert.ok(result.attempts.every(a=>a.simulated));
 assert.ok(result.memories.length>0);
 const ordinary=await invoke('/api/ordinary/start',{workspace:'example'}),agent=ctx.agents.get(ordinary.sessionId),ordinaryReceipts=[];
 await invoke('/api/agency/mood',{workspace:'example',channel:ordinary.sessionId,kind:'curiosity',note:'SYNTHETIC-PACKAGE-AGENCY',confidence:'low',sourceIds:[],operationId:randomUUID()});
 for(const text of ['海边拍照的计划还记得吗？','无关合成话题：火星矿石玉米酥']){agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);await agent.whenIdle();const state=await invoke('/api/ordinary/state');ordinaryReceipts.push(await invoke('/api/ordinary/inspect',{id:state.recent[0].id}));}
 assert.ok(ordinaryReceipts.every(r=>r.status==='recorded'));assert.ok(ordinaryReceipts[0].memories.length>0);assert.equal(ordinaryReceipts[1].memories.length,0);assert.equal(ordinaryReceipts[1].retired,1);assert.ok(ordinaryReceipts.every(r=>r.checks.currentDialogueOnce&&r.checks.memoryBlocks===1));
 assert.ok(ordinaryReceipts.every(r=>r.companionState.agency.mood==='好奇'&&r.companionState.agency.style==='lively'));assert.equal((await invoke('/api/agency/state',{workspace:'own',channel:ordinary.sessionId})).view.basis.length,0);
 mkdirSync(dataHome,{recursive:true});writeFileSync(join(dataHome,'ORDINARY-PACKAGE-REPLAY.json'),JSON.stringify(ordinaryReceipts,null,2),{flag:'wx'});
 const registrations=[];vm.runInNewContext(readFileSync(join(root,'integrations/dsh-plugin/client.cjs'),'utf8'),{window:{__ModuleLoader__:{load:r=>registrations.push(r)}}});
 assert.equal(registrations.length,1);assert.equal(registrations[0].id,'dsh-fish-rings');
 const face=registrations[0].factory(name=>{assert.equal(name,'react');return {};});assert.equal(typeof face.apply,'function');
 await plugin.dispose();plugin=null;
 const withdrawn=await handler.fetch(new Request('http://localhost/api/fish-rings/page',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:randomUUID(),method:'fish-rings/page',payload:{path:'/'}})}),ctx.connection.browserPeer);assert.equal(withdrawn.status,404);
 plugin=ctx.plugin(pluginModule,{dataHome});await plugin;const restored=await invoke('/api/talk/state',{workspace:'example'});assert.ok(restored.jobs.some(j=>j.id===job.id));
 assert.equal((await invoke('/api/agency/state',{workspace:'example',channel:ordinary.sessionId})).view.mood,'好奇');
 const before=(await invoke('/api/ordinary/state')).recent.length;await invoke('/api/ordinary/open',{sessionId:ordinary.sessionId});assert.equal((await invoke('/api/ordinary/state')).recent.length,before);
 const resumed=ctx.agents.get(ordinary.sessionId);resumed.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'火星矿石玉米酥继续'}]}),'next-turn',true);await resumed.whenIdle();const resumedState=await invoke('/api/ordinary/state'),resumedReceipt=await invoke('/api/ordinary/inspect',{id:resumedState.recent[0].id});assert.equal(resumedReceipt.status,'recorded');assert.equal(resumedReceipt.wire.messages.filter(m=>m.source?.kind==='user').length,3);assert.equal(resumedReceipt.memories.length,0);
 writeFileSync(join(dataHome,'ORDINARY-PACKAGE-RESUME.json'),JSON.stringify(resumedReceipt,null,2),{flag:'wx'});
 let postTurnVerified=false,repairFollowup,conversationTiming,explorationShare,chatTrail;
 if(releaseStage>=18){
  await invoke('/api/ordinary/memory-probe',{sessionId:ordinary.sessionId,enabled:true});
  resumed.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'海边拍照的计划还记得吗？'}]}),'next-turn',true);await resumed.whenIdle();
  const s=await invoke('/api/ordinary/state'),r=await invoke('/api/ordinary/inspect',{id:s.recent[0].id});
  assert.equal(r.status,'recorded');assert.equal(r.memoryCalls,1);assert.ok(r.expansions.length);assert.equal(r.checks.memoryBlocks,1);
  const source=await invoke('/api/ordinary/source',{id:r.id,ref:r.memories[0].ref,source:0,offset:0});assert.equal(source.text,r.expansions[0].text);
  await invoke('/api/ordinary/memory-probe',{sessionId:ordinary.sessionId,enabled:false});
  writeFileSync(join(dataHome,'DEMAND-PACKAGE.json'),JSON.stringify(r,null,2),{flag:'wx'});
 }
 if(releaseStage>=14){
  async function evaluation(channel){const end=Date.now()+30000;while(Date.now()<end){const state=await invoke('/api/evaluation/state',{workspace:'example',channel}),j=state.jobs[0];if(j&&!['queued','evaluating','received','applying'].includes(j.status))return invoke('/api/evaluation/inspect',{workspace:'example',id:j.id});await new Promise(r=>setTimeout(r,100));}throw Error('post-turn package timeout');}
  const partner=await invoke('/api/agency/partner-create',{workspace:'example',channel:ordinary.sessionId,label:'Synthetic package companion',expectedRevision:0,confirm:true});
  await invoke('/api/ordinary/rehearsal',{sessionId:ordinary.sessionId,rehearsal:'spark'});
  resumed.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'合成演练：想继续观察海边摄影的光线。'}]}),'next-turn',true);await resumed.whenIdle();
  const evaluated=await evaluation(ordinary.sessionId);assert.equal(evaluated.status,'completed');assert.equal(evaluated.input.dialogue.length,2);assert.equal(evaluated.result.appraisal.judgment.method,'post-turn-model-v1');
  await invoke('/api/agency/interest-choice',{workspace:'example',channel:ordinary.sessionId,key:'photography',action:'adopt',expectedRevision:0});
  if(releaseStage>=15){
   const s=await invoke('/api/agency/state',{workspace:'example',channel:ordinary.sessionId});await invoke('/api/agency/settings',{workspace:'example',...s.settings,expectedRevision:s.settings.revision,quietStart:0,quietEnd:0,dailyLimit:10});
   const activity=s.activities.items[0];assert.equal(activity.status,'suggested');await invoke('/api/activity/start',{workspace:'example',channel:ordinary.sessionId,id:activity.id,expectedRevision:activity.revision,operationId:randomUUID()});
   let completed;for(let n=0;n<100;n++){completed=await invoke('/api/activity/inspect',{workspace:'example',channel:ordinary.sessionId,id:activity.id});if(completed.job?.status==='completed')break;await new Promise(r=>setTimeout(r,50));}
   assert.equal(completed.job?.status,'completed','completed activity must become readable');assert.equal(completed.job.result.modelDispatched,false);await invoke('/api/activity/feedback',{workspace:'example',channel:ordinary.sessionId,id:activity.id,expectedRevision:completed.job.revision,operationId:randomUUID(),kind:'helpful',note:'Synthetic package activity feedback'});
   writeFileSync(join(dataHome,'ACTIVITY-PACKAGE.json'),JSON.stringify(completed,null,2),{flag:'wx'});
  }
  const other=await invoke('/api/ordinary/start',{workspace:'example'});await invoke('/api/agency/partner-bind',{workspace:'example',channel:other.sessionId,partnerId:partner.id,expectedRevision:0,confirm:true});
  ctx.agents.get(other.sessionId).send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'合成演练：换个窗口继续。'}]}),'next-turn',true);await ctx.agents.get(other.sessionId).whenIdle();
  const shared=await invoke('/api/ordinary/inspect',{id:(await invoke('/api/ordinary/state')).recent[0].id});assert.equal(shared.companionState.agency.interests[0].key,'photography');assert.equal(shared.checks.memoryBlocks,1);assert.equal((await evaluation(other.sessionId)).status,'no_change');
  if(releaseStage>=15)assert.equal(shared.companionState.agency.activities[0].feedback.note,'Synthetic package activity feedback');
  writeFileSync(join(dataHome,'POST-TURN-PACKAGE.json'),JSON.stringify({evaluated,shared,realModelCalls:0,additionalTurns:2},null,2),{flag:'wx'});postTurnVerified=true;
 }
 if(releaseStage>=19){
  const state=await invoke('/api/manage/state',{workspace:'example'}),source=state.originals.find(s=>s.organizable&&!s.corrected);
  const job=await invoke('/api/manage/prepare',{workspace:'example',sourceIds:[source.eventId]}),request=await invoke('/api/manage/model-request',{workspace:'example',id:job.id}),unit=request.units[0];
  await assert.rejects(invoke('/api/manage/model-request',{workspace:'own',id:job.id}));
  const candidate={title:'合成整理回放',topic:'验证/整理',text:unit.text,kind:'report',subject:'未确定',time:'未确定',basis:[{ref:unit.ref,quote:unit.text.slice(0,100),start:0}]};
  const rejected=await invoke('/api/manage/model-result',{workspace:'example',id:job.id,operationId:'bad-quote',requestHash:request.requestHash,output:{version:1,candidates:[{...candidate,basis:[{ref:unit.ref,quote:'FABRICATED-QUOTE-P019'}]}],questions:[]}});assert.equal(rejected.organizationAttempt.error,'organization_quote_mismatch');
  const staged=await invoke('/api/manage/model-result',{workspace:'example',id:job.id,operationId:'good-quote',requestHash:request.requestHash,output:{version:1,candidates:[candidate,candidate],questions:['这段话的具体日期仍待核对。']}});assert.equal(staged.nodes.length,1);assert.equal(staged.organization.review.duplicates.length,1);assert.equal(staged.organization.review.meaning,'human_review_required');
  const preview=await invoke('/api/manage/preview',{workspace:'example',id:job.id,nodes:staged.nodes});assert.ok(preview.nodes[0].provenance.evidence.length);
  writeFileSync(join(dataHome,'ORGANIZATION-PACKAGE.json'),JSON.stringify({request,rejected,staged,preview,realModelCalls:0,qq:false},null,2),{flag:'wx'});
 }
 if(releaseStage>=24){
  const saved=await invoke('/api/library/backup'),restored=await invoke('/api/library/restore',{id:saved.id,manifestSha256:saved.manifestSha256,confirm:true});
  const id=restored.libraryId;assert.ok(id);
  const oldToken=(await rpc('page',{path:'/'})).html.match(/const token='([a-f0-9]+)'/)[1];
  await invoke('/api/library/switch',{expected:'original',target:id,confirm:true});assert.equal((await invoke('/api/library/locations')).active,id);
  await assert.rejects(rpc('invoke',{panelToken:oldToken,path:'/api/state',body:{}}));
  const session=await invoke('/api/ordinary/start',{workspace:'own'});
  async function send(sessionId,text){const agent=ctx.agents.get(sessionId);agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),'next-turn',true);await agent.whenIdle();const s=await invoke('/api/ordinary/state');const rec=await invoke('/api/ordinary/inspect',{id:s.recent.find(r=>r.session_id===sessionId).id});assert.equal(rec.status,'recorded');return rec;}
  await send(session.sessionId,'合成恢复库聊天');await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome});await plugin;
  assert.equal((await invoke('/api/library/locations')).active,id);
  await invoke('/api/library/switch',{expected:id,target:'original',confirm:true});
  assert.ok(!(await invoke('/api/ordinary/state')).sessions.some(s=>s.id===session.sessionId));
  await invoke('/api/ordinary/open',{sessionId:ordinary.sessionId});await send(ordinary.sessionId,'合成切回原库聊天');
  if(releaseStage>=30){
   const {verifyRestoredChat}=await import('./verify-restored-chat.mjs');
   stopCarryover=await verifyRestoredChat({invoke,send,restart:async()=>{await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome});await plugin;}});
  }
  if(releaseStage>=49){const {verifyActivityChoice}=await import('./verify-activity-choice.mjs');activityChoice=await verifyActivityChoice({invoke,send});}
  if(releaseStage>=48){const {verifyDiaryActivity}=await import('./verify-diary-activity.mjs');diaryActivity=await verifyDiaryActivity({invoke,send});}
  if(releaseStage>=62){const {verifyRepairFollowup}=await import('./verify-topic-feedback.mjs');repairFollowup=await verifyRepairFollowup({invoke,send,restart:async()=>{await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome});await plugin;}});}
  if(releaseStage>=47){const {verifyTopicFeedback}=await import('./verify-topic-feedback.mjs');topicFeedback=await verifyTopicFeedback({invoke,send,explicitQuestion:releaseStage>=67});}
  if(releaseStage>=45){const {verifyRecallReading}=await import('./verify-recall-reading.mjs');recallReading=await verifyRecallReading({invoke,send,modelChoice:releaseStage>=46});}
  if(releaseStage>=44){const {verifyCrossChatPlans}=await import('./verify-cross-chat-plans.mjs');crossChatPlans=await verifyCrossChatPlans({invoke,send});}
  if(releaseStage>=43){const {verifyConversationChange}=await import('./verify-conversation-change.mjs');conversationChange=await verifyConversationChange({invoke,send});}
  if(releaseStage>=42){const {verifyExperience}=await import('./verify-experience.mjs');experience=await verifyExperience({invoke,send});}
  if(releaseStage>=32){const {verifyObservedWords}=await import('./verify-observed-words.mjs');observedWords=await verifyObservedWords({invoke,send});}
  if(releaseStage>=33){const {verifyLearningIntake}=await import('./verify-learning-intake.mjs');learningIntake=await verifyLearningIntake({invoke,send});}
  if(releaseStage>=69){
   const {verifySourceMedia}=await import('./verify-source-media.mjs');
   const open=async()=>{await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome:dataHome+'-attachments'});await plugin;};
   await open();mediaEvidence=await verifySourceMedia(invoke,open);
  }
  if(releaseStage>=66){
   const home=dataHome+'-read-share',open=async()=>{plugin=ctx.plugin(pluginModule,{dataHome:home});await plugin;};
   await plugin.dispose();await open();
   const {verifyExplorationShare}=await import('./verify-exploration-share.mjs');
   explorationShare=await verifyExplorationShare({root,home,invoke,send,combined:releaseStage>=69,whileClosed:async fn=>{await ctx.sessionPersistence.flush();await plugin.dispose();await fn();await open();}});
  }
  if(releaseStage>=65){
   const isolate=async()=>{await ctx.sessionPersistence.flush();await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome:dataHome+'-share-timing'});await plugin;};
   await isolate();const {verifyConversationTiming}=await import('./verify-conversation-timing.mjs');conversationTiming=await verifyConversationTiming({invoke,send,restart:isolate,repair:releaseStage>=67,relativeControl:releaseStage>=68});
 }
 if(releaseStage>=63){
   await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome:dataHome+'-chat-trail'});await plugin;
   const {verifyChatTrail}=await import('./verify-recall-reading.mjs');chatTrail=await verifyChatTrail({invoke,send});
  }
  if(releaseStage>=52){
   await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome:dataHome+'-memory-revisions'});await plugin;
   const {verifyMemoryRevisions}=await import('./verify-memory-revisions.mjs');
   memoryRevisions=await verifyMemoryRevisions({invoke,send});
  }
  if(releaseStage>=51){
   const {verifyActivitySchedule}=await import('./verify-activity-schedule.mjs');
   const restart=async()=>{await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome:dataHome+'-interest-schedule'});await plugin;};
   await restart();
   const {channel,bird,...verified}=await verifyActivitySchedule({invoke,send,restart});
   activitySchedule=verified;
  }
  if(releaseStage>=50){
   const {verifyActivityDays}=await import('./verify-activity-days.mjs');
   const restart=async()=>{await plugin.dispose();plugin=ctx.plugin(pluginModule,{dataHome:dataHome+'-activity-days'});await plugin;};
   await restart();
   const {actions,daysElapsed,cards,unchangedFirstDay,ordinarySawHold,restarts,hiddenChecked}=await verifyActivityDays({invoke,send,restart});
   activityDays={actions,daysElapsed,cards,unchangedFirstDay,ordinarySawHold,restarts,hiddenChecked};
  }
 }
 await plugin.dispose();plugin=null;
 if(releaseStage>=34){const {verifyReadingPlan}=await import('./verify-reading-plan.mjs');readingPlan=await verifyReadingPlan(root,dataHome+'-reading');}
 if(releaseStage>=35){const {verifyBackupHistory}=await import('./verify-backup-history.mjs');backupHistory=await verifyBackupHistory(root,dataHome+'-backup-history');}
 if(releaseStage>=36){const {verifyLearningReceipts}=await import('./verify-learning-receipts.mjs');learningReceipts=await verifyLearningReceipts(root,dataHome+'-receipts',{lateUsage:releaseStage>=68});}
 if(releaseStage>=37){const {verifyBackupDifferences}=await import('./verify-backup-differences.mjs');backupDifferences=await verifyBackupDifferences(root,dataHome+'-differences');}
 if(releaseStage>=38){const {verifyWordBook}=await import('./verify-word-book.mjs');wordBook=await verifyWordBook(root,dataHome+'-words');}
 if(releaseStage>=39){const {verifyChannelDirectory}=await import('./verify-channel-directory.mjs');channelDirectory=await verifyChannelDirectory(root,dataHome+'-channels');}
 if(releaseStage>=41){const {verifyDailyBackup}=await import('./verify-daily-backup.mjs');dailyBackups=await verifyDailyBackup(root,dataHome+'-daily');}
 let youtubePlaylist;
 if(releaseStage>=64){const {verifyPlaylist}=await import('./verify-playlist.mjs');youtubePlaylist=await verifyPlaylist(root,dataHome+'-playlist');}
 mkdirSync(dataHome,{recursive:true});const receipt={result:'passed',packageFilesVerified:manifest.files.length,standaloneInstall:true,nativeHostRpc:true,clientFactoryRegistered:true,fiberActivateDisposeReopen:true,hostModules:process.argv[4]?'explicit-runtime':'isolated-test-dependencies',runtime:{node:process.versions.node,electron:process.versions.electron??null,modules:process.versions.modules},listener:null,mediaEvidence,modelCalls:0,demoAttempts:2,memories:result.memories.length,ordinaryTurns:3,ordinaryMemoryCounts:[...ordinaryReceipts.map(r=>r.memories.length),resumedReceipt.memories.length],ordinaryDurableResume:true,restoredLibraryChatAndSwitchBack:releaseStage>=24,stopCarryover,observedWords,learningIntake,readingPlan,repairFollowup,conversationTiming,explorationShare,youtubePlaylist,chatTrail,backupHistory,learningReceipts,backupDifferences,wordBook,channelDirectory,dailyBackups,experience,conversationChange,crossChatPlans,recallReading,topicFeedback,diaryActivity,activityChoice,activityDays,activitySchedule,memoryRevisions,agencyNativeWire:true,agencyPersistence:true,agencyPageSyntax:true,postTurnVerified,postTurnAdditionalTurns:postTurnVerified?2:0,organizationVerified:releaseStage>=19,desktopUi:'not_run',actualProvider:'not_run'};
 writeFileSync(join(dataHome,'PACKAGE-SMOKE.json'),JSON.stringify(receipt,null,2),{flag:'wx'});console.log(JSON.stringify(receipt));
}finally{await plugin?.dispose();await ctx.fiber.dispose();}
