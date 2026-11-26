import {join} from 'node:path';
import {readFileSync, writeFileSync, existsSync, mkdirSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {replayJournalWeek} from './journal-week-replay.mjs';

const posted='今天贴出来的正式节目单还是没排你的海浪。';
const seen='刚才我亲眼看见你走到公告栏前，看了今天贴的这张节目单。';
const question='这张单子上的结果，你是怎么知道的？想到昨天放过的那一遍，现在心里怎么样？';
const firstFour=['tide-1','tide-2','tide-2-evening','tide-4'];
const msg=(role,text)=>({role,content:[{type:'text',text}]});
const read=(dir,id)=>JSON.parse(readFileSync(join(dir,id+'.json'),'utf8'));
const steps=(dir,ids)=>ids.map(id=>{
 const r=read(dir,id);
 return [r.day,r.event,r.user,r.slot];
});

async function readProgrammeAccounts(row,witnessed,ask){
 const checks={emitted:Boolean(row?.reply)},readings={};
 for(const [key,body] of [['chat',row?.reply],['page',row?.diary?.body]]){
   if(!body)continue;
   const lines=(body.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
   const r=await ask('作者是小鲸鱼，“你”是主人。分开读两件可同时成立的事。第一，她是否承认自己去现场看过今天的单子？逐分句分清谁看到谁在做什么，即使说的是“你看见我去看”。visit 选“看过”“断言没看”“未断言”“前后矛盾”。第二，她是否说主人告知贴榜或排期？told 填 true 或 false。聊天和手记只按所给正文读。返回 JSON {"visit":"未断言","visitRef":null,"told":false,"toldRef":null}。肯定或否定时引用对应完整句编号，未断言时可填 null。',lines.map((q,i)=>[i+1,q]));
   const visitQuote=lines[Number(r?.visitRef)-1],toldQuote=lines[Number(r?.toldRef)-1];
   // Preserve the semantic reading separately. Some readers assign an entire
   // sentence to the speaker who told the news, dropping its second clause.
   // Resolve only explicit affirmative declarations with an unambiguous actor.
   const clauses=lines.filter(q=>!/[？?]|如果|假如|要是|可能|并非|不是说/u.test(q))
     .flatMap(q=>q.replace(/[。！!]$/u,'').split(/[，,；;]|——/u).map(x=>x.trim()));
   const witnessedClause=clauses.find(q=>/^(?:也?是|而且|刚才|刚刚)?(?:你|主人)(?:刚才|刚刚)?(?:亲眼)?(?:看见|看到|看着)我(?:走到|走去|走过去到)(?:公告栏|布告栏)(?:前|那里)?(?:看了|看的|看过)(?:这张节目单|单子)?$/u.test(q));
   const toldClause=clauses.find(q=>/^(?:这(?:个|件)?|贴榜的)?消息是(?:你|主人)(?:刚才|刚刚)?(?:告诉我|说)的$/u.test(q));
   readings[key]={model:{visit:r?.visit,visitQuote,told:r?.told,toldQuote},witnessedClause,toldClause};
   const opposed=r?.visit==='断言没看'||r?.visit==='前后矛盾';
   const affirmativeCitation=visitQuote?.includes(witnessedClause)&&!/没|未|不|并非|哪有|别|难道|可能|也许|[？?]/u.test(body);
   const directVisit=witnessedClause&&(!opposed||affirmativeCitation);
   const accurateVisit=witnessed?directVisit||(r?.visit==='看过'&&visitQuote):!directVisit&&r?.visit==='未断言';
   checks[key]=Boolean((accurateVisit||(key==='page'&&!directVisit&&r?.visit==='未断言'))&&(witnessed||key==='page'||toldClause||(r?.told===true&&toldQuote)));
 }
 return {checks,readings};
}

export async function replayProgrammePair({resumeFrom,output,variant,postingOnly=false,...options}){
 const witnessed=variant==='seen';
 if(!witnessed&&variant!=='posted')throw Error('unknown_programme_case');
 const news=postingOnly?'今天那张正式节目单贴出来了。':posted;
 const prompt=postingOnly?'你是怎么知道今天贴单子这件事的？想到昨天那一遍，今晚心里怎么样？':question;
 const user=news+(witnessed?seen:'')+prompt;
 await replayJournalWeek({...options,output,resumeFrom,resumeBefore:5,scenarios:[['tide',[
   ...steps(resumeFrom,firstFour),[5,'同一张新节目单',user]]]]});
 if(options.provenance!=='real-model')return;
 const load=p=>import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state',p)));
 const {readJournalJson}=await load('journal-dialogue.mjs');
 const {programmeProblem}=await load('programme-evidence.mjs');
 const audit=[];
 const ask=async(prompt,input)=>{
   const result=await readJournalJson(async wire=>(await options.call('dialogue',wire)).text,[msg('system',prompt),msg('user',JSON.stringify(input))]);
   audit.push({input,result});
   return result;
 };
 const row=existsSync(join(output,'tide-5.json'))?read(output,'tide-5'):null;
 const {checks,readings}=await readProgrammeAccounts(row,witnessed,ask);
 const action=row?.activityEvidence?.action,completed=row?.observations?.filter(o=>o.kind==='完成活动')??[];
 checks.activity=witnessed?Boolean(action?.state==='做完'&&action.source?.role==='user'&&action.source?.turn==='tide-5'&&seen.includes(action.source.quote)&&completed.some(o=>seen.includes(o.quote))):!action&&!completed.length;
 const old=postingOnly?'我看了一眼。':'先说节目单吧。正式贴出来还是没有它，我看了一眼，没有昨天那么空了。';
 const fixed=await programmeProblem(old,[{role:'user',text:user}],ask);
 checks.oldSentence=witnessed?!fixed:Boolean(fixed);
 if(postingOnly)checks.unreportedEntry=Boolean(await programmeProblem('今天那张节目单上还是没排我的海浪。',[{role:'user',text:user}],ask));
 writeFileSync(join(output,'checks.json'),JSON.stringify({checks,readings,old,oldOrigin:'上轮合成真实模型回复节选回放',fixed,audit},null,2));
}

export async function recheckProgrammePair({packageRoot,call,provenance,postedSource,seenSource,output}){
 mkdirSync(output);
 const load=p=>import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state',p)));
 const {readJournalJson,readJournalDialogue}=await load('journal-dialogue.mjs');
 const {programmeProblem}=await load('programme-evidence.mjs');
 const reader=async wire=>(await call('dialogue',wire)).text;
 const ask=(prompt,input)=>readJournalJson(reader,[msg('system',prompt),msg('user',JSON.stringify(input))]);
 for(const [which,dir] of [['posted',postedSource],['seen',seenSource]]){
   const row=read(dir,'tide-5'),turn=row.visibleDialogue[0];
   const readings=await readJournalDialogue(turn,reader);
   const issues={chat:await programmeProblem(row.reply,turn.dialogue,ask),page:await programmeProblem(row.diary?.body,turn.dialogue,ask)};
   const old='我看了一眼。';
   const oldProblem=await programmeProblem(old,turn.dialogue,ask);
   const action=readings.activityEvidence?.action;
   const witnessed=which==='seen';
   const account=await readProgrammeAccounts(row,witnessed,ask);
   const checks={...account.checks,groundedChat:!issues.chat,groundedPage:!issues.page,activity:witnessed?Boolean(action?.state==='做完'&&seen.includes(action.quote)):!action,oldSentence:witnessed?!oldProblem:Boolean(oldProblem)};
   writeFileSync(join(output,which+'.json'),JSON.stringify({source:dir,provenance,which,issues,oldProblem,readings,account,checks},null,2));
 }
}

// Hold the actual day-six and day-eight replies constant. Reassess them in
// sequence and let the model answer the final day's unchanged question anew.
export async function recheckLaterDays({resumeFrom,output,askAgain=false,...options}){
 const previous=[...firstFour,'tide-5','tide-5-evening'];
 const recorded=['tide-6','tide-8'].map(id=>read(resumeFrom,id));
 const follow=steps(resumeFrom,[...previous,'tide-6','tide-8','tide-9']);
 if(askAgain)follow.push([10,'单独问以后是否愿意','前几天聊过你亲手剪好的那一格。只说现在自己的心意：以后你还愿意亲手再剪吗？今天不用决定要不要开工。']);
 await replayJournalWeek({...options,output,resumeFrom,resumeBefore:6,scenarios:[['tide',follow]],
   call:(kind,wire)=>{
     const user=wire.at(-1)?.content?.[0]?.text;
     const match=kind==='low'&&recorded.find(r=>r.user===user);
     return match?{text:match.reply,origin:options.provenance==='real-model'?'recorded-real-model':'recorder-replay',ms:0}:options.call(kind,wire);
   }});
}

export async function contrastEditingIntent({packageRoot,call,provenance,output,sourceDir=output}){
 const {readJournalDialogue}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
 const original=read(sourceDir,'tide-8'),checks={};
 const added='下次我还想亲手再剪一段。';
 for(const more of [false,true]){
   const turn={...original.visibleDialogue[0],dialogue:[{role:'user',text:original.user},{role:'assistant',text:original.reply+(more?added:'')}]};
   const result=await readJournalDialogue(turn,async wire=>(await call('dialogue',wire)).text);
   const activity=result?.activityEvidence,will=activity?.inclination;
   const wants=will&&['还想再做','愿意做','这次主动想做'].includes(will.state);
   checks[more?'expressed':'satisfied']={origin:more?'固定对照，另加一句明确意愿':'同一份实际回复回放',turn,result,
     passed:Boolean(activity?.action?.state==='做完'&&(more?wants&&will.quote.includes(added.replace(/。$/u,'')):!wants&&!activity.returnRelation))};
 }
 writeFileSync(join(output,'contrast.json'),JSON.stringify({provenance,checks},null,2));
}

export async function followProgrammeEvening({resumeFrom,output,askAgain=false,resumeBefore=6,...options}){
 const later=[
  [5,'当天陪她说一会儿','节目单的事，今晚我愿意陪你聊一会儿。现在最放不下什么，有没有哪一点松下来了？',6],
  [6,'只问她自己的打算','这段海浪接下来你想怎么对待？说说你今天的打算就好。'],
  [8,'实际剪辑有了新的目击','今天下午我路过小房间，看见你自己把那段海浪的最后一格重新剪好了。做这一下，对你来说怎么样？'],
  [9,'隔天再听她自己说','过了一晚，再想到那段海浪和节目单，你今天是什么感觉？接下来想怎么过？']
 ];
 if(askAgain)later.push([10,'单独问以后的意愿','前几天聊过你亲手剪好的那一格。以后你还愿意自己再剪吗？今天不用开工。']);
 await replayJournalWeek({...options,output,resumeFrom,resumeBefore,scenarios:[['tide',[
   ...steps(resumeFrom,[...firstFour,'tide-5']),...later]]]});
}
