import type Database from 'better-sqlite3';

type OwnerBinding={audience:{kind:string;key:string}|null;identityKey:string|null;partnerId:string|null};
export function matchingOwner(a:OwnerBinding,b:OwnerBinding){
 return [a,b].every(x=>x.audience?.kind==='private'&&x.audience.key==='local-owner')&&
  !!a.identityKey&&a.identityKey===b.identityKey&&a.partnerId===b.partnerId;
}
export function ownerPeers(db:Database.Database,channel:string,who:OwnerBinding):string[]{
 if(who.audience?.kind!=='private'||who.audience.key!=='local-owner'||!who.identityKey)return [];
 return db.prepare<[string,string,string|null],{id:string}>(
  "SELECT id FROM companion_channels WHERE id<>? AND json_extract(data,'$.audience.kind')='private' AND json_extract(data,'$.audience.key')='local-owner' AND json_extract(data,'$.identityKey')=? AND json_extract(data,'$.partnerId') IS ?"
 ).all(channel,who.identityKey,who.partnerId).map(row=>row.id);
}

const uncertain=/[?？]|要不要|要不然|或许|也许|没定|不确定|如果|假如|可能|考虑|要是|假设|例如|比如|举例|不要改|别改|不改|没有改|没改|不用改|不必改|不是要改|要改吗|的话|要不|另一件事|另一个计划|别人说|他说[：:“「]|她说[：:“「]|转述/;
export const looksBack=(line:string)=>/(?:上(?:一)?次|之前|昨天|前天|先前|那天|前几天|原来)(?:[^。！？?！]{0,16})(?:件事|计划|安排|说的|说过|提过|约[的好定]|那次)|还是(?:那件事|原计划)/u.test(line);
export function changeKind(line: string){
 if(typeof line!=='string'||line.length>400||uncertain.test(line))return null;
 if(/另起|另开|新的(?:计划|约定|活动)|再约一次|另一次|不是(?:说|指)?上次|照旧|原样|按原计划|另约|另外约|取消|不去|不再去|再说吧/.test(line))return null;
 if(looksBack(line)&&/(?:下下|这|下|本)?(?:周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天]|明天|后天)(?:上午|下午|晚上)?(?:再去|再来|再做|再出发|再见面|再过去|再一起去)(?:吧|好了)?[。！!\s]*$/u.test(line))return 'reschedule';
 if(/(?:不是)(?:下|这|本)?(?:周|星期|礼拜)[一二三四五六日天][，, ]+(?:而)?是(?:下|这|本)?(?:周|星期|礼拜)[一二三四五六日天]/u.test(line))return 'correct';
 if(/(?:我)?(?:记错了|说错了|弄错了)|更正(?:一下)?[，,:： ]|纠正(?:一下)?[，,:： ]|(?:(?:时间|地点|日子)写错了)/u.test(line)&&/(?:应该|应为|其实|正确|而是|是|改为|改成).{1,100}/u.test(line))return 'correct';
 if(/(?:改到|挪到|推迟到|提前到|延期到|改成|改为|调整到)\s*(?:下下|这|下|本)?(?:周[一二三四五六日天末]|星期[一二三四五六日天]|礼拜[一二三四五六日天]|明天|后天|今天|下月|\d{1,4}[月日号点时:/-]|(?:早|中|晚)上|下午|上午)/u.test(line))return 'reschedule';
 return null;
}
export function freshPlan(line:string){
 if(typeof line!=='string'||line.length>400||uncertain.test(line)||/转述|他说|她说/.test(line))return false;
 return /另起|另开|新的(?:计划|约定|活动)|再约一次|另一次|不是(?:说|指)?上次|另约|另外约/.test(line);
}
export function unmarkedPlan(line:string,priorQuotes:string[]){
 if(!ownerPlanLine(line)||freshPlan(line)||looksBack(line)||changeKind(line)||planIntent(line))return null;
 const cues=planCues(line);
 if(!cues.length||!priorQuotes.some(quote=>typeof quote==='string'&&quote!==line&&planLine(quote)&&planMatch(quote,cues)>0))return null;
 return '这句和已有安排用了相同的词，但没有写明是另起一件，也没有写明还是上次那件。这次不改原来的安排。';
}
// A question can recall a commitment without proposing to change it.
export function planIntent(line:string){
 const change=changeKind(line);
 if(change)return change;
 if(typeof line!=='string'||line.length>400||/转述|他说|她说|比如|例如|如果|假如|别改|不要改|改到|改为|改成|换到|推迟到/u.test(line))return null;
 const recalled=/(?:上次|以前|之前|那次|当初|当时|上回|那回|几个月前|去年|很久以前|很久前)/u.test(line);
 return recalled&&/(?:记得|想起|还记|哪件|哪个|那[个件次项]|那场|没去成|约的|约好|计划|约定|安排)/u.test(line)?'recall':null;
}
const words=new Intl.Segmenter('zh-CN',{granularity:'word'});
export const aliasGroups=[['观鸟','观察野生鸟类','带望远镜数飞来的鸟','数候鸟','观察候鸟'],['天文观测','带天文望远镜看夜空','用望远镜找星星','夜观星空'],['看展','逛博物馆','参观展览','去美术馆看展品'],['划船','湖上泛舟','去湖里摇桨'],['下雨','大雨','暴雨','雨天','雨太大','雨停','淋雨'],['拍照','拍摄','摄影','照相','拍相片','拿相机留影','用镜头记录','带相机取景','相机','照片'],['骑车','骑行','自行车'],['看海','海边','海滨','海滩'],['吃饭','用餐','吃东西'],['散步','走走','溜达'],['睡觉','休息','睡眠'],['旅行','出游','旅游'],['上班','工作']];
function normalizeCue(text:string){
 let s=text.normalize('NFKC').toLowerCase();
 for(const group of aliasGroups)for(const word of group)s=s.replaceAll(word,group[0]);
 return s;
}
export function planCues(line:string){
 const raw=normalizeCue(line).replace(/(?:改到|挪到|推迟到|提前到|调整到|改为|改成|延期到).{0,25}$/u,'')
  .replace(/很久以前|几个月前|当时|上次|昨天|前天|那次|以前|之前|上回|那回|当初|去年|很久前|还是|原来|那天|再去吧|再去|还记得吗|还记得|记得|想起来|想起|说过|说的|没去成|那[个件次项场]|件事|一件事|那件|那个|哪个|什么|安排|约好|计划|约定|我们|是不是|怎么|因为|后来|本来|当年|的事|(?:下下|上|下|这|本)?(?:周|星期|礼拜)[一二三四五六日天末]/gu,' ');
 const tokens=Array.from(words.segment(raw)).filter(w=>w.isWordLike).map(w=>w.segment);
 return [...new Set([...aliasGroups.map(g=>g[0]).filter(t=>raw.includes(t)),...tokens].filter(t=>t.length>=2&&!['没有','那边','还有','可以','记错','纠正','明天','后天','一起','那件事'].includes(t)))];
}
export function unresolvedDays(text:string){
 if(typeof text!=='string'||text.length>2000||/改成|改到|改为|挪到|推迟到|提前到|延期到/.test(text)||!/约好|原定|定在|约定/.test(text))return [];
 const days=new Set([...text.matchAll(/(下下|上上|本|这|下|上)?(?:周|星期|礼拜)([一二三四五六日天])/gu)].map(m=>{
  const prefix=m[1]==='这'?'本':(m[1]??'');
  return prefix+'周'+m[2].replace('天','日');
 }));
 for(const day of days)if(day.startsWith('本')&&days.has(day.slice(1)))days.delete(day.slice(1));
 return days.size>1?[...days]:[];
}
export function recallGap({cues,matched,sawPlan,disconnected,dropped,published}:{cues:number;matched:number;sawPlan:boolean;disconnected:boolean;dropped:boolean;published:boolean}){
 if(matched)return null;
 if(!cues)return 'no_cue';
 if(dropped)return 'unreadable';
 if(disconnected)return 'disconnected';
 if(sawPlan||published)return 'no_shared_words';
 return 'none';
}
export function recallGapText(gap:string|null){
 return ({
  no_cue:'这句话里没有地点或活动这类能对上原话的词。',
  no_shared_words:'有记下的安排，但这句话和那些原话没有共同用词。',
  disconnected:'后面提到了线索，但已经换了话题，接不回原来的安排。',
  unreadable:'有记录，但原话已经对不上，或那段聊天已经停用。',
  none:'还没有记下可核对的安排。',
 } as Record<string,string>)[gap??'']??'';
}
export function planMatch(quote:string,cues:string[]){
 const text=normalizeCue(quote);
 return cues.reduce((n,c)=>n+(text.includes(c)?1:0),0);
}
export function planLine(line: string){
 if(typeof line!=='string'||line.length>450||uncertain.test(line)||changeKind(line)||/取消|已经结束|不打算|不计划|不去了|没打算|原本.*但是|本来.*但是/.test(line))return false;
 return /(?:约好|约定|原定|定在|计划|打算|安排在|说好).{1,110}/u.test(line)||/(?:周[一二三四五六日天末]|明天|后天|星期[一二三四五六日天]).{0,14}(?:去|一起|参加|看展|开会|拍照|见面|打球|聚餐|排练|培训|取件).{0,80}/u.test(line);
}
export function ownerPlanLine(line: string){
 if(!planLine(line)||/[“「"]|转告|听说|听他|听她|听朋友|替别人|他(?:们)?(?:说|约|打算)|她(?:们)?(?:说|约|打算)/u.test(line))return false;
 // A subjectless commitment is common in a private conversation. A named third party is not evidence of the owner's plan.
 return /^(?:(?:昨天|前天|之前|当时|上次)[，, ]*)?(?:我(?:们|俩)?|咱(?:们|俩)?|咱俩|咱两|咱仨|约好|说好|原定|计划|打算|周[一二三四五六日天末]|星期[一二三四五六日天]|明天|后天|下周|这周)/u.test(line.trim());
}
