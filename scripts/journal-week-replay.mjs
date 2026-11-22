import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {writeFileSync,mkdirSync,readFileSync} from 'node:fs';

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

export async function replayJournalWeek({packageRoot,output,call}){
 const fromPackage=createRequire(join(resolve(packageRoot),'package.json'));
 const Database=fromPackage('better-sqlite3');
 const load=path=>import(pathToFileURL(join(packageRoot,path)).href);
 const {privateJournal}=await load('claude-code/product/companion-state/private-journal.mjs');
 const {memoryContext}=await load('integrations/dsh/ordinary-memory.mjs');
 mkdirSync(output,{recursive:false});
 for(const [name,steps] of [['week',scenario],['control',control]]){
  const rows=[],turns=new Map(),channel='synthetic-owner',path=join(output,name+'.sqlite');
  let db,book,now,measured,context;
  const reopen=()=>{
   db=new Database(path);
   book=privateJournal(db,{
    binding:()=>({hash:name,audience:{kind:'private',key:'local-owner'}}),
    available:id=>turns.has(id),clock:()=>now,turn:id=>turns.get(id),
    routeReady:()=>true,mood:()=>null,model:async messages=>{
     context=JSON.parse(messages[1].content[0].text);
     measured=await call('high',messages);return measured.text;
    },
   });
  };
  reopen();await book.configure(channel,true);
  const chat=[];let previousDay=null;
  try{
   for(const [day,event,user] of steps){
    now=Date.UTC(2026,9,day,10);const id=name+'-'+day;
    if(day===6){db.close();reopen();}
    const before=await book.expression(channel);
    const surface=memoryContext({memories:[],journalExpression:before});
    assert.ok(!surface.includes('weighingOnMe')&&!surface.includes('previousPage'));
    const utterance=msg('user',user);
    const answer=await call('low',[msg('system','你是小鲸鱼，正和熟悉的朋友私聊。用中文自然回应最后一句。'),msg('system',surface),...chat,utterance]);
    assert.ok(answer.text.trim());chat.push(utterance,msg('assistant',answer.text));
    turns.set(id,{channel,source:id,dialogue:[{role:'user',text:user},{role:'assistant',text:answer.text}]});
    await book.enqueue(channel,id);await book.assess(channel);
    assert.equal(context.hoursSincePrevious,previousDay===null?null:(day-previousDay)*24);
    assert.deepEqual(context.previousContinuity,rows.at(-1)?.continuity??null);
    const raw=db.prepare('SELECT data,at FROM journal_turns WHERE id=?').get(id);assert.equal(raw.at,now);
    const result=JSON.parse(raw.data);assert.ok(result.continuity);
    const list=await book.list(channel),item=list.items.find(x=>x.id===id);
    const page=item?await book.page(channel,id,true):null;
    // Read for evaluation without acknowledging a rendered owner page.
    assert.equal(page?.body??null,result.page?.body??null);
    if(page)assert.ok(user.includes(page.quote));
    assert.ok(list.items.every(x=>!x.read));
    const entry={day,event,user,before:before&&{phase:before.phase,effect:before.effect},reply:answer.text,
     after:result.phase,feeling:result.feelingNow,continuity:result.continuity,diary:result.page,
     hoursSincePrevious:context.hoursSincePrevious,previousDays:context.recentDays.length,replyMs:answer.ms,appraisalMs:measured.ms};
    writeFileSync(join(output,id+'.json'),JSON.stringify(entry,null,2),{flag:'wx'});
    rows.push(entry);previousDay=day;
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
