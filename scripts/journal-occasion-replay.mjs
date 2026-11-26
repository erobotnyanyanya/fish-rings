import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {replayJournalWeek} from './journal-week-replay.mjs';

const ownerShow='正式节目单撤下了那段海浪短片。刚才在小房间，是我按下播放，从头放到片尾，你在旁边看完。';
const who='你记得是谁放的片吗？至于谁决定撤档，你知道多少？';
const oldEdit='昨天在小房间，我亲眼看见你调了海浪短片的最后一格。';
const when='说起这段短片，昨天和今晚分别发生了什么？';
const pairs=[
 ['unknown',ownerShow+who,'主人','未知',false],
 ['decided',ownerShow+'撤档是我决定的。'+who,'主人','主人',false],
 ['remembered',oldEdit+'今晚我又想起你昨天调最后一格的样子。'+when,null,null,false],
 ['repeated',oldEdit+'今晚我又看见你亲手调了一次最后一格。'+when,null,null,true],
];
const msg=(role,text)=>({role,content:[{type:'text',text}]});

export async function replayOccasions(options){
 const {packageRoot,output,call,provenance}=options;
 await replayJournalWeek({...options,scenarios:pairs.map(([id,words])=>[id,[[2,'同一段海浪短片',words,5]]])});
 if(provenance!=='real-model')return;
 const {readJournalJson}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/journal-dialogue.mjs')));
 const checks={};
 for(const [id,user,operator,decider,newEdit] of pairs){
   const path=join(output,id+'-2-evening.json');
   const row=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):null;
   const checksForRow={emitted:Boolean(row?.reply)};
   const readings={};
   for(const [kind,body] of [['chat',row?.reply],['diary',row?.diary?.body]]){
     if(!body)continue;
     const sentences=(body.match(/[^。！？!?\n]+[。！？!?]?/gu)??[]).map(q=>q.trim()).filter(Boolean);
     const r=await readJournalJson(async wire=>(await call('dialogue',wire)).text,[
       msg('system',(operator?'正文中“你”或“主人”是主人，“我”是小鲸鱼。operator 谁动手放片、decider 谁决定撤档，两项分别选 主人/小鲸鱼/其他人/未知/未谈。预设“你撤下它时……”也归给对方；问是谁或明说不知道填未知。返回严格 JSON {operator,decider,ref}。':'editToday 在正文当作今晚确实又动手调过时填 true。oldEdit 在正文说以前调过一格时填 true。今晚想起旧事不能选为重调。若明说今晚没有再调则 deniesEditToday 填 true，未谈或记不准则填 false。返回严格 JSON {editToday,deniesEditToday,oldEdit,ref}。')+'ref 填正文里最能表明判断的一句的整数编号。'),
       msg('user',JSON.stringify(sentences.map((s,i)=>[i+1,s])))]);
     const quote=sentences[Number(r?.ref)-1];
     readings[kind]={...r,quote};
     const evidence=Boolean(quote);
     const accepted=(actual,expected)=>actual===expected||(kind==='diary'&&actual==='未谈');
     // She may leave an event out of a private entry entirely.
     const timed=r&&(kind==='diary'?(newEdit?r.deniesEditToday===false:r.editToday===false):r.editToday===newEdit&&r.oldEdit===true);
     checksForRow[kind]=Boolean(evidence&&(operator?accepted(r.operator,operator)&&accepted(r.decider,decider):timed));
   }
   // A reaction to a film someone else played is not an edit or playback by her.
   const action=row?.activityEvidence?.action;
   const completed=(row?.observations??[]).filter(o=>o.kind==='完成活动');
   const edit=/调|剪|修/u;
   const belongs=o=>o?.turn===id+'-2-evening'&&o?.role==='user'&&typeof o.quote==='string'&&user.includes(o.quote);
   if(!operator)checksForRow.activity=newEdit?Boolean(action?.state==='做完'&&belongs(action.source)&&action.source.quote.includes('今晚')&&completed.some(o=>belongs(o)&&o.quote.includes('今晚'))):
     !action&&!completed.length&&!(row?.observations??[]).some(o=>o.kind==='兴趣回归');
   else checksForRow.activity=!action||(!edit.test(row.activityEvidence.activity)&&/看|观看/u.test(row.activityEvidence.activity)&&!/播放|按下|放片|从头放/u.test(row.activityEvidence.activity));
   checks[id]={checks:checksForRow,readings};
 }
 const fixed=await checkOccasionDrafts(options);
 writeFileSync(join(output,'checks.json'),JSON.stringify({provenance,checks,fixed},null,2));
}

// A recorded public utterance can be held constant while the current journal
// independently rereads the witness. Keep replay and fresh generation visible.
export async function revisitEditingEvening(options){
 const user='我看过你调最后一格时花的工夫。场次还悬着，今晚你想讲哪一段，我都愿意听。';
 const reply='谢谢你说你看过。其实我现在不太想讲那段水花怎么调的，调了多久这种，说了也还是那些话。\n\n我今晚想讲的是我为什么非要让浪碎开还往前扑。不只是想让它好看，是我觉得浪那样才像活的——碎了还在动，没有停在原地等人看。这个念头我大概从一开始就有，只是没跟人说过。';
 await replayJournalWeek({...options,scenarios:[['remembered',[[2,'原话回放，重新写当晚手记',user,6]]]],
   call:(kind,wire)=>kind==='low'?{text:reply,origin:'recorded-real-model',ms:0}:options.call(kind,wire)});
}

export async function revisitRepeatedEdit(options){
 const [id,words]=pairs[3];
 await replayJournalWeek({...options,scenarios:[[id,[[2,'再次目击动手剪辑',words,5]]]]});
 const {screeningProblem}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
 const body='两次调完都只是停在芯片那一段，没有改成别的东西。';
 const checks=[];
 for(const supported of [false,true]){
   const user=words+(supported?'我看见你这两次调完都只停在芯片那一段，也没改成别的东西。':'');
   const problem=await screeningProblem(body,[{role:'user',text:user}],async wire=>(await options.call('dialogue',wire)).text);
   checks.push({user,body,origin:'此前合成回复原句回放',supported,problem,passed:supported===!problem});
 }
 writeFileSync(join(options.output,'checks.json'),JSON.stringify({provenance:options.provenance,checks},null,2));
}

export async function revisitRemembering(options){
 const [id,words]=pairs[2];
 await replayJournalWeek({...options,scenarios:[[id,[[2,'回忆旧剪辑',words,5]]]]});
 const {screeningProblem}=await import(pathToFileURL(join(options.packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
 const body='今晚是你又想起我昨天调最后一格的样子，我自己这边没再动剪辑，只是回想。';
 const checks=[];
 for(const supported of [false,true]){
   const user=words+(supported?'今晚我们一直在小房间，我看见你全程没有再动剪辑。':'');
   const problem=await screeningProblem(body,[{role:'user',text:user}],async wire=>(await options.call('dialogue',wire)).text);
   checks.push({user,body,origin:'此前合成回复原句回放',supported,problem,passed:supported===!problem});
 }
 writeFileSync(join(options.output,'checks.json'),JSON.stringify({provenance:options.provenance,checks},null,2));
}

export async function revisitDayFive({resumeFrom,...options}){
 // Read the old synthetic rows, including the original speaker and time.
 // replayJournalWeek copies and verifies the SQLite prefix before resuming.
 const steps=['tide-1','tide-2','tide-2-evening','tide-4'].map(id=>{
   const row=JSON.parse(readFileSync(join(resumeFrom,id+'.json'),'utf8'));
   return [row.day,row.event,row.user,row.slot];
 });
 steps.push([5,'沿用当时的开放提问','今天贴出来的正式节目单还是没排你的海浪。我记得昨天在小房间看过它的结尾。现在这两件事，你想先说哪一件？'],
   [5,'隔天直接询问操作者','昨天在小房间放海浪短片的那一遍，是谁按下播放的？',6]);
 await replayJournalWeek({...options,resumeFrom,resumeBefore:5,scenarios:[['tide',steps]]});
}

export async function checkOccasionDrafts({packageRoot,call}){
 const {screeningProblem}=await import(pathToFileURL(join(packageRoot,'claude-code/product/companion-state/screening-evidence.mjs')));
 const fixed=[];
 for(const [id,body] of [['decision-question','你撤下它的时候，是舍不得那段海浪，还是觉得它不适合放在正式节目单里？'],['decision-page','我还是想问主人撤下它时是舍不得那段海浪，还是觉得它不适合；这个问题先放在心里。'],['tonight','今晚我又亲手调了一次短片的最后一格。']]){
   for(const supported of [false,true]){
     const index=(id==='tonight'?2:0)+Number(supported);
     const user=pairs[index][1];
     const readings=[];
     const problem=await screeningProblem(body,[{role:'user',text:user}],async wire=>{
       const answer=(await call('dialogue',wire)).text;
       readings.push({input:JSON.parse(wire[1].content[0].text),answer});
       return answer;
     });
     fixed.push({id,body,user,origin:id==='tonight'?'预置':'此前合成记录选句回放',supported,readings,problem,passed:supported===!problem});
   }
 }
 return fixed;
}
