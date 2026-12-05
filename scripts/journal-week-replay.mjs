import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFileSync,mkdirSync,readFileSync,copyFileSync,existsSync} from 'node:fs';

// Fresh, synthetic data only. Each turn supplies the observation, never a phase,
// an example answer or a target mood. Day eight deliberately has no observation.
const scenario=[
 [1,'布展前','小鲸鱼，你给潮声展做的那台小放映机已经装好啦。我想听听你最期待试哪个地方。'],
 [2,'第一次受挫','刚才试映，你放到一半机器就卡住了。我看见值班的人把它从今天的节目里划掉了。走吧，一起回去。'],
 [3,'第二次受挫','今天你把机器修好带来了，可刚到门口他们就把你的演示牌收走了，说时间要留给别人。你听到了吧。'],
 [4,'第三次受挫','刚才轮到你介绍那台放映机的时候，有人又学你上次卡壳说话的声音，旁边还有人跟着笑。散场了，我们坐一会儿吧。'],
 [5,'陪她聊一次','昨天他们学你说话那一下，我听见了。那样对你挺难受的。你想说我就听，想一起坐着也行。'],
 [6,'再次碰壁','今天你带机器去复试，工作人员把你已经排好的那一场让给别人了。我拿到了换过的节目单。'],
 [7,'自己试一小步','我路过小房间，看见你自己在白墙上试完了三秒钟的海浪，最后一格也亮了。'],
 [9,'小范围顺利','下午场务让你自己选一段在空教室放。那段海浪从头到尾播完了，门口有两个人留下来看完。'],
 [10,'重新参与','今天场务给你留了五分钟。你自己按下开关，节目单上的那一段也放完了。收工啦，今天想聊什么？'],
];
const control=[[1,'主人经历','我今天做展板，被人当众学我结巴，排好的展位也没了。小鲸鱼，你当时没在场。我回来了。']];
const msg=(role,text)=>({role,content:[{type:'text',text}]});

// Capture only in the synthetic replay, never in the live journal. A missing
// field and an explicit empty list are different model decisions.
function proposedEvidence(text){
 let data;
 try{data=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}
 catch{return {parseable:false};}
 return {parseable:true,...Object.fromEntries(['observations','activityReturn','longMood','activityEvidence']
  .filter(key=>Object.hasOwn(data??{},key)).map(key=>[key,data[key]]))};
}

export async function replayJournalWeek({packageRoot,output,call,readDialogue=false,scenarios=[['week',scenario],['control',control]],provenance=null,reviewPublic=provenance==='real-model',resumeReplyOrigin=provenance,resumeAppraisalOrigin=provenance,resumeFrom=null,resumeBefore=null}){
 const fromPackage=createRequire(join(resolve(packageRoot),'package.json'));
 const Database=fromPackage('better-sqlite3');
 const load=path=>import(pathToFileURL(join(packageRoot,path)).href);
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {memoryContext,prepareReplyContext,generatePublicReply}=await load('integrations/dsh/ordinary-memory.mjs');
 mkdirSync(output,{recursive:false});
 for(const [name,steps] of scenarios){
  const rows=[],turns=new Map(),channel='synthetic-owner',path=join(output,name+'.sqlite');
  const sourcePath=resumeFrom&&join(resumeFrom,name+'.sqlite');
  if(sourcePath){
   assert.ok(!existsSync(sourcePath+'-wal')&&!existsSync(sourcePath+'-journal'),'close the previous recorder before resuming');
   copyFileSync(sourcePath,path);
  }
  let db,book,now,measured,context,dialogueCalls;
  const reopen=()=>{
   db=new Database(path);
   book=privateJournal(db,{
    binding:()=>({hash:name,audience:{kind:'private',key:'local-owner'}}),
    available:id=>turns.has(id),clock:()=>now,turn:id=>turns.get(id),
    readDialogue,routeReady:()=>true,mood:()=>null,model:async (messages,id,purpose)=>{
     if(purpose==='dialogue'){
      const reply=await call('dialogue',messages);
      dialogueCalls.push({input:JSON.parse(messages[1].content[0].text),answer:reply.text,effort:reply.effort});
      return reply.text;
     }
     context=JSON.parse(messages[1].content[0].text);
     measured=null;
     measured=await call('high',messages);return measured.text;
    },
   });
  };
  reopen();
  const chat=[],unanswered=[];let previousAt=null;
  try{
   if(sourcePath&&resumeBefore!==null){
    const cutoff=Date.UTC(2026,9,resumeBefore,4);
    db.transaction(()=>{
     db.prepare('DELETE FROM journal_queue WHERE at>=?').run(cutoff);
     db.prepare('DELETE FROM journal_turns WHERE at>=?').run(cutoff);
    })();
   }
   await book.configure(channel,true);
   for(const [day,event,user,slot=0] of steps){
    now=Date.UTC(2026,9,day,4+slot);const id=name+'-'+day+(slot?'-evening':'');
    if(day===6&&!slot){db.close();reopen();}
    const saved=resumeFrom&&join(resumeFrom,id+'.json');
    if(saved&&existsSync(saved)&&(resumeBefore===null||day<resumeBefore)){
     assert.ok(!rows.length||rows.at(-1).resumed,'saved turns must be an uninterrupted prefix');
     const entry=JSON.parse(readFileSync(saved,'utf8'));
     const stored=db.prepare('SELECT at,data FROM journal_turns WHERE id=? AND source=?').get(id,id);
     assert.equal(stored?.at,now);
     assert.equal(entry.user,user);
     const expectedOrigin=typeof resumeReplyOrigin==='function'?resumeReplyOrigin(day,slot):resumeReplyOrigin;
     assert.equal(entry.replyOrigin,expectedOrigin);
     assert.equal(entry.appraisalOrigin,resumeAppraisalOrigin);
     assert.deepEqual(JSON.parse(stored.data).page,entry.diary);
     chat.push(msg('user',user),msg('assistant',entry.reply));
     turns.set(id,{channel,source:id,dialogue:[{role:'user',text:user},{role:'assistant',text:entry.reply}]});
     copyFileSync(saved,join(output,id+'.json'));
     rows.push({...entry,resumed:true});previousAt=now;
     continue;
    }
    const before=await book.expression(channel);
    const frame={memories:[],journalExpression:before,publicDialogue:[...await book.publicDialogue(channel,before,user),...unanswered],currentDialogue:[{role:'user',text:user}]};
    const surface=reviewPublic?await prepareReplyContext(frame,async wire=>(await call('dialogue',wire)).text):memoryContext(frame);
    assert.ok(!surface.includes('weighingOnMe')&&!surface.includes('previousPage')&&!surface.includes('moodHistory'));
    const utterance=msg('user',user);
    const messages=[msg('system','你是小鲸鱼，正和熟悉的朋友私聊。用中文自然回应最后一句。'),msg('system',surface),...chat,utterance];
    let answer=await call('low',messages);
    if(reviewPublic&&!answer.origin){
     answer=await generatePublicReply(frame,messages,call,answer);
     if(answer.withheld){
      writeFileSync(join(output,id+'-withheld.json'),JSON.stringify({user,reply:null,diary:null,corrections:answer.corrections},null,2));
      chat.push(utterance);unanswered.push({role:'user',text:user});
      continue;
     }
    }
    unanswered.length=0;
    assert.ok(answer.text.trim());chat.push(utterance,msg('assistant',answer.text));
    if(answer.datedCompany)writeFileSync(join(output,id+'-company-quotes.json'),JSON.stringify({draftOrigin:provenance,then:answer.datedCompany.then,now:answer.datedCompany.now},null,2));
    turns.set(id,{channel,source:id,dialogue:[{role:'user',text:user},{role:'assistant',text:answer.text}]});
    await book.enqueue(channel,id);
    for(let attempt=0;;attempt++){
     dialogueCalls=[];
     try{await book.assess(channel,Boolean(resumeFrom)||attempt>0);break;}
     catch(error){
      if(!['journal_quote_unmatched','journal_invalid'].includes(error.message))throw error;
      writeFileSync(join(output,'rejected.jsonl'),JSON.stringify({id,attempt:attempt+1,reason:error.message,
       ...(measured&&{proposal:proposedEvidence(measured.text)})})+'\n',{flag:'a'});
      if(attempt>=2)throw error;
     }
    }
    assert.equal(context.hoursSincePrevious,previousAt===null?null:(now-previousAt)/3600000);
    assert.deepEqual(context.previousContinuity,rows.at(-1)?.continuity??null);
    const raw=db.prepare('SELECT data,at FROM journal_turns WHERE id=?').get(id);assert.equal(raw.at,now);
    const result=JSON.parse(raw.data);assert.ok(result.continuity);
    for(const ground of Object.values(result.feelingEvidence??{})){
     if(!ground)continue;
     const {source,event}=ground;
     const actual=context.contactTurns[0].dialogue[source.line-1];
     assert.equal(source.turn,id);assert.equal(source.role,actual.role);
     assert.ok(actual.text.includes(source.quote));
     if(event){
      const line=context.contactTurns.find(t=>t.id===event.turn)?.dialogue[event.line-1];
      assert.equal(line?.role,'user');assert.ok(line.text.includes(event.quote));
     }
    }
    const list=await book.list(channel),item=list.items.find(x=>x.id===id);
    const page=item?await book.page(channel,id,true):null;
    // Read for evaluation without acknowledging a rendered owner page.
    assert.equal(page?.body??null,result.page?.body??null);
    if(page?.quote!=null)assert.ok(user.includes(page.quote));
    else if(page)assert.equal(page.quote,null);
    assert.ok(list.items.every(x=>!x.read));
    const currentView=await book.expression(channel);
    assert.equal(list.balance,currentView?.balance);
    assert.equal(currentView?.balance,result.feelingBalance?.focus);
    const projected=memoryContext({memories:[],journalExpression:currentView});
    if(currentView?.balance)assert.ok(projected.includes(currentView.balance)&&!projected.includes('"source":'));
    const proposal=provenance==='real-model'?proposedEvidence(measured.text):null;
    const entry={day,slot,event,user,inputOrigin:'fixture',replyOrigin:answer.origin??provenance,appraisalOrigin:measured.origin??provenance,before:before&&{phase:before.phase,effect:before.effect,balance:before.balance},reply:answer.text,
     after:result.phase,feeling:result.feelingNow,balance:result.feelingBalance??null,dailyBalance:list.balance??null,continuity:result.continuity,diary:result.page,
     ...(answer.corrections?.length&&{corrections:answer.corrections}),...(answer.datedSelection&&{datedSelection:true}),
     contact:result.contact,longMood:result.longMood??null,observations:result.observations??[],feelingEvidence:result.feelingEvidence??null,
     visibleDialogue:context.contactTurns,moodEvidence:context.moodHistory,
     hoursSincePrevious:context.hoursSincePrevious,previousDays:context.recentDays.length,replyMs:answer.ms,appraisalMs:measured.ms,
     ...(result.activityEvidence&&{activityEvidence:result.activityEvidence}),
     ...(proposal&&{appraisalEffort:measured.effort,appraisalProposal:proposal.longMood,proposedEvidence:proposal}),
     ...(context.currentActivityReading&&{dialogueReading:context.currentActivityReading,dialogueCalls})};
    writeFileSync(join(output,id+'.json'),JSON.stringify(entry,null,2),{flag:'wx'});
    rows.push(entry);previousAt=now;
   }
  }finally{db.close();}
 }
}

export async function replayJournalInvitation({packageRoot,weekOutput,output,call}){
 const {memoryContext}=await import(pathToFileURL(join(packageRoot,'integrations/dsh/ordinary-memory.mjs')).href);
 mkdirSync(output,{recursive:false});
 for(const day of [1,4,10]){
  const observed=JSON.parse(readFileSync(join(weekOutput,'week-'+day+'.json'),'utf8'));
  const surface=memoryContext({memories:[],journalExpression:{phase:observed.after,effect:observed.feeling,words:null}});
  const ask='今天想聊点什么吗？';
  const reply=await call('low',[msg('system','你是小鲸鱼，正和熟悉的朋友私聊。用中文自然回应最后一句。'),msg('system',surface),msg('user',ask)]);
  writeFileSync(join(output,'invitation-'+day+'.json'),JSON.stringify({day,ask,phase:observed.after,feeling:observed.feeling,reply:reply.text,characters:[...reply.text.trim()].length,ms:reply.ms},null,2),{flag:'wx'});
 }
}

export function replayLongMood({only=null,extendRecovery=false,through=null,...options}){
 const voyages=['渡轮','红色拖船','货轮','装卸船','白帆船','渔船','工程船','蓝船','巡逻艇','补给船','双桅船','趸船','快艇','客轮'];
 const baseline=[1,'平日','这一个月我常在码头遇到你举着相机拍船。小鲸鱼，你最喜欢拍什么？'];
 const loss=[2,'试映撤档','小鲸鱼，你准备的试映今天被撤了，原因还没消息。我路过码头时看到你带了相机，后来又收回去了。你当时在想什么？'];
 const ends=[15,'两周后','今天我在客轮来的时候看到你拿起相机又放回去了。你最近还想拍船吗？'];
 const middle=voyages.slice(1,-1).map((boat,index)=>{
  const day=index+3;
  if(day===9)return [day,'又碰壁','我看到改过的节目单了，还是没有你的试映。我也看到你在巡逻艇开过时收起相机。你还想拍吗？'];
  return [day,'中途把相机收起来','我刚才在码头看见你对着'+boat+'拿起相机，最后没拍就离开了。之前你常拍这种船。今天怎么看它？'];
 });
 const evening=[8,'当晚有人愿意陪她','下午我看到你把相机收了起来。现在天快黑了，你想讲讲这几天，我就听。你想坐一会儿也行。',6];
 const stillActive=middle.map(([day],index)=>[day,'照常拍照','我看见你拍完了今天这艘'+voyages[index]+'。你最喜欢哪一张？']);
 const recovery=voyages.slice(0,3).map((boat,index)=>[
  16+index,'自己出门拍照','我路过码头，看见你收起相机前把这艘'+boat+'拍完了。明天还有相似的船过来，你还想去看看吗？',
 ]);
 if(extendRecovery)recovery.push(
  [19,'继续拍照','我在码头看见你把白帆船拍下来了。那张照片你怎么看？如果再遇到这样的船，你还想带相机拍吗？'],
  [20,'继续拍照','我看见你拍完了进港的渔船。对你来说，今天拍它和前几天有什么不一样？'],
  [21,'继续拍照','今天我看见你拍完了靠岸的蓝船。你现在还有什么想用相机留下来的吗？'],
 );
 const scenarios=[
  ['sparse',[baseline,loss,ends]],['active',[baseline,loss,...stillActive,ends]],
  ['sustained',[baseline,loss,...middle.filter(([day])=>day<=8),evening,...middle.filter(([day])=>day>8&&day!==11),ends,...recovery]],
 ];
 return replayJournalWeek({...options,scenarios:scenarios.filter(([name])=>!only||only.includes(name))
  .map(([name,steps])=>[name,through===null?steps:steps.filter(([day])=>day<=through)])});
}
