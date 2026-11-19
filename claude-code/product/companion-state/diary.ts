import type Database from 'better-sqlite3';
import {repairLabels} from './topic-feedback.js';

type Section = 'happened' | 'reflection' | 'next';
type Evidence = {speaker:string; text:string};
export type DiaryLine = {section:Section; text:string; origin:string; evidence:Evidence[]};
export type DiaryRef = {kind:'turn'|'activity'|'intent'|'video'|'reading'|'reading-feedback'; id:string; at:number; action:string};
type DiaryFilter = {query:string; section?:Section};
type Request = {filter?:DiaryFilter; channel:string; day?:string; random?:boolean; exclude?:string; offset?:number; neighbor?:'earlier'|'later'; anchor?:string};
const DAY=86_400_000, OFFSET=8*3_600_000;
const dateKey=(time:number)=>new Date(time+OFFSET).toISOString().slice(0,10);

function midnight(day:string):number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('diary_invalid');
  const start=Date.parse(day+'T00:00:00+08:00');
  if (!Number.isFinite(start)||dateKey(start)!==day) throw Error('diary_invalid');
  return start;
}

function checkedFilter(filter:DiaryFilter):DiaryFilter {
  if (!filter || typeof filter.query!=='string' || !filter.query.trim() || filter.query.length>100 ||
      (filter.section!==undefined && !['happened','reflection','next'].includes(filter.section))) throw Error('diary_invalid');
  return {query:filter.query.trim().normalize('NFKC').toLowerCase(),section:filter.section};
}
function lineMatches(line:DiaryLine, filter:DiaryFilter) {
  if (filter.section && line.section!==filter.section) return false;
  return [line.text,line.origin,...line.evidence.map(e=>e.text)].some(t=>t.normalize('NFKC').toLowerCase().includes(filter.query));
}

// Search an explicitly chosen calendar week and reuse the same source checks as an open diary.
export async function findDiaryWeek(db:Database.Database, channel:string, ending:string, filter:DiaryFilter,
  resolve:(ref:DiaryRef)=>Promise<DiaryLine[]>, includeVideos=false) {
  const end=midnight(ending),first=midnight('0001-01-01'),days=[];
  if(end<first)throw Error('diary_invalid');
  const checked=checkedFilter(filter);
  for(let i=0;i<7&&end-i*DAY>=first;i++){
    const day=dateKey(end-i*DAY);
    const page=await readDiary(db,{channel,day,filter:checked},resolve,includeVideos);
    if(page.total)days.push({day,count:page.total,excerpt:page.entries[0].text.slice(0,200)});
  }
  return {days,total:days.reduce((n,d)=>n+d.count,0),start:dateKey(Math.max(first,end-6*DAY)),end:ending,previousEnd:end-7*DAY>=first?dateKey(end-7*DAY):null};
}

// Diary pages are views of the durable receipts. Reopening one never creates a new memory.
export async function readDiary(db:Database.Database, request:Request, resolve:(ref:DiaryRef)=>Promise<DiaryLine[]>,includeVideos=false) {
  const {channel,day,random=false,exclude,offset=0,neighbor,anchor}=request;
  if (typeof channel!=='string'||!channel||channel.length>200||typeof random!=='boolean'||
      !Number.isSafeInteger(offset)||offset<0||(random&&day!==undefined)) throw Error('diary_invalid');
  if(neighbor!==undefined){
   if(!['earlier','later'].includes(neighbor)||typeof anchor!=='string'||day!==undefined||random||offset)throw Error('diary_invalid');
   midnight(anchor);
 }else if(anchor!==undefined)throw Error('diary_invalid');
 if (day!==undefined) midnight(day);
  if(request.filter!==undefined && day===undefined)throw Error('diary_invalid');
  const filter=request.filter===undefined?null:checkedFilter(request.filter);
  if (exclude!==undefined) midnight(exclude);
  const records=`
   SELECT 'turn' AS kind,id,json_extract(data,'$.createdAt') AS at,'' AS action,rowid AS seq FROM companion_evaluations
    WHERE json_extract(data,'$.channel')=@channel AND json_extract(data,'$.status') IN ('completed','no_change')
   UNION ALL SELECT 'intent',id,json_extract(data,'$.createdAt'),'offered',rowid FROM agency_intents
    WHERE json_extract(data,'$.originChannel')=@channel
   UNION ALL SELECT 'activity',a.id,json_extract(l.data,'$.at'),json_extract(l.data,'$.kind'),l.seq
    FROM companion_activities a JOIN companion_activity_log l ON a.id=l.job_id
    WHERE json_extract(a.data,'$.originChannel')=@channel AND json_extract(l.data,'$.kind') IN ('proposed','completed','feedback','failed','interrupted','restart_interrupted','cancelled')
   UNION ALL SELECT 'activity',r.job,r.at,'review:'||r.seq,r.seq FROM companion_activity_reviews r
    JOIN companion_activities a ON a.id=r.job WHERE json_extract(a.data,'$.originChannel')=@channel`+(includeVideos?` UNION ALL SELECT 'video',id,json_extract(data,'$.visit.watchedAt'),'watched',rowid FROM exploration_jobs WHERE json_extract(data,'$.channel')=@channel AND json_extract(data,'$.status')='ready' AND json_extract(data,'$.visit.watchedAt') IS NOT NULL
   UNION ALL SELECT 'reading',j.id,CAST(round((julianday(json_extract(p.value,'$.retrievedAt'))-2440587.5)*86400000) AS INTEGER),CAST(p.key AS TEXT),j.rowid
    FROM exploration_jobs j,json_each(j.data,'$.pages') p WHERE json_extract(j.data,'$.channel')=@channel AND json_extract(j.data,'$.status')='ready'
    AND json_extract(p.value,'$.sourceId') IS NOT NULL AND julianday(json_extract(p.value,'$.retrievedAt')) IS NOT NULL
   UNION ALL SELECT 'reading-feedback',j.id,json_extract(f.value,'$.at'),'feedback:'||f.key,CAST(f.key AS INTEGER)
    FROM exploration_jobs j,json_each(COALESCE(json_extract(j.data,'$.feedbackHistory'),json_array(json_extract(j.data,'$.feedback')))) f
    WHERE json_extract(j.data,'$.channel')=@channel AND json_extract(j.data,'$.status')='ready' AND json_extract(f.value,'$.at') IS NOT NULL
    AND EXISTS (SELECT 1 FROM json_each(j.data,'$.pages') p WHERE json_extract(p.value,'$.sourceId') IS NOT NULL)`:'');
  const dateSQL="date(at / 1000, 'unixepoch', '+8 hours')";
  const adjacent=neighbor?db.prepare<{channel:string;anchor:string},{day:string}>('SELECT DISTINCT '+dateSQL+' AS day FROM ('+records+') WHERE '+dateSQL+(neighbor==='earlier'?' < @anchor ORDER BY day DESC':' > @anchor ORDER BY day')).all({channel,anchor:anchor!}).map(r=>r.day):null;
 const days=day?[day]:adjacent??db.prepare<{channel:string},{day:string}>('SELECT DISTINCT '+dateSQL+' AS day FROM ('+records+') ORDER BY '+(random?'random()':'day DESC')).all({channel}).map(r=>r.day);
  if (random&&exclude&&days.includes(exclude)) days.push(...days.splice(days.indexOf(exclude),1));
  const rows=db.prepare<{channel:string; start:number; end:number},DiaryRef>('SELECT * FROM ('+records+') WHERE at>=@start AND at<@end ORDER BY at,kind,seq,id');
  for(const selected of days){
    const start=midnight(selected);
    const entries:Array<DiaryLine & {at:number}>=[];
    const plans=new Map<string,DiaryLine>();
    for(const ref of rows.all({channel,start,end:start+DAY})){
      const lines=await resolve(ref);
      if(lines.length && ref.kind==='activity' && ref.action!=='proposed')plans.delete(ref.id);
      for(const line of lines){
        if(filter && !lineMatches(line,filter))continue;
        entries.push({...line,at:ref.at});
        if(line.section==='next'){plans.delete(ref.id);plans.set(ref.id,line);}
      }
    }
    if(!entries.length && !day)continue;
    const count=(s:Section)=>entries.filter(e=>e.section===s).length;
    const reflection=entries.findLast(e=>e.section==='reflection'),next=[...plans.values()].at(-1);
    const chats=entries.filter(e=>e.origin==='聊天原话');
    const conversations=chats.length;
    const outcomes=entries.filter(e=>e.origin==='完成回执'||e.origin==='行动记录'||e.origin==='公开视频采样'||e.origin==='合成观影演练'||e.origin==='网页阅读');
    const text:string[]=[];
    if(conversations){
      const excerpt=chats[0].evidence[0]?.text??'';
      text.push('今天我们聊了 '+conversations+' 轮。'+(excerpt?'你说过：“'+[...excerpt].slice(0,80).join('')+([...excerpt].length>80?'…':'')+'”':''));
    }
    if(outcomes.length)text.push(outcomes.at(-1)!.text);
    if(reflection)text.push(reflection.origin+'：'+reflection.text);
    if(next)text.push((next.origin==='你记下的安排'?'你当时记下了：':'当时的下一步：')+next.text);
    const summary={text:text.join('\n'),conversations,outcomes:outcomes.length,lastOutcome:outcomes.at(-1)?.text??null,review:reflection?.text??null,next:next?.text??null,reviewOrigin:reflection?.origin??null,nextOrigin:next?.origin??null};
    return {day:selected,summary,timezone:'Asia/Shanghai',total:entries.length,counts:{happened:count('happened'),reflection:count('reflection'),next:count('next')},
      entries:entries.slice(offset,offset+20),nextOffset:offset+20<entries.length?offset+20:null};
  }
  return {day:day??null,summary:null,timezone:'Asia/Shanghai',total:0,counts:{happened:0,reflection:0,next:0},entries:[],nextOffset:null};
}

type Turn = {contentUnavailable?:boolean; input?:{assistantKind:string; dialogue:{ref?:string;role:string;text:string}[]};
 result?:{repair?:{step:'open'|'pause'|'resume'|'close';quote:string};diary?:{reflection:string; next:string|null;sourceRefs:string[]};appraisal?:{note:string;sourceRefs:string[]};initiative?:{title:string;sourceRefs:string[]}; topicResponse?:{action:string;quote:string}};
 effects?:{topicChanged?:boolean}};

export function diaryEvidence(originals:{text:string}[]):Evidence[] {
  return originals.flatMap(({text})=>{
    let data;
    try { data=JSON.parse(text); } catch { return [{speaker:'保存的原话',text}]; }
    if(data?.format==='dsh-observed-turn-v1'&&Array.isArray(data.dialogue))
      return data.dialogue.filter((m:{role:string;text:string})=>m.role==='user'&&typeof m.text==='string').map((m:{text:string})=>({speaker:'你',text:m.text}));
    if(data?.format==='public-web-observation-v1'&&typeof data.text==='string')return [{speaker:'网页摘录',text:data.text}];
    return [{speaker:'保存的资料',text}];
  });
}

type TurnInterest = {key:string; signal:string; confidence:string; sourceRefs:string[]};

// The evaluator names the interest. Similar words and unlinked diary entries do not schedule work.
export function activityInterest(key:unknown, next:string|null, refs:string[], interests:TurnInterest[], humanRefs:string[]) {
  if(key==null)return undefined;
  const match=interests.find(i=>i.key===key);
  if(typeof key!=='string'||!next||!match||match.confidence==='low'||
      !['spark','continue','progress','resume'].includes(match.signal)||
      !refs.some(r=>humanRefs.includes(r)&&match.sourceRefs.includes(r)))throw Error('evaluation_invalid_diary_interest');
  return key;
}

type Activity = {plan:{title:string;question:string};feedback?:{note:string;kind:string};priorFeedback?:{note:string};sourceIds:string[]};
type DailyReview = {seq:number;action:'continue'|'adjust'|'hold';reason:string;question:string|null;evidence:Evidence[]};
export function activityDiary(action:string, job:Activity, evidence:Evidence[], reviews:DailyReview[]=[]):DiaryLine[] {
  if(action.startsWith('review:')){
    const review=reviews.find(r=>'review:'+r.seq===action);
    if(!review)return [];
    const label={continue:'继续',adjust:'换个做法',hold:'先放一放'}[review.action];
    return [{section:'reflection',origin:'隔天回顾',text:label+' · '+job.plan.title+'。'+review.reason+
      (review.question?' 下一步：'+review.question:''),evidence:review.evidence}];
  }
  const title=job.plan.title;
  if(action==='proposed')return [{section:'next',text:job.plan.question,origin:'本地行动计划',
    evidence:job.priorFeedback?.note?[{speaker:'上一次收到的反馈',text:job.priorFeedback.note},...evidence]:evidence}];
  if(action==='completed')return [{section:'happened',text:'整理好了《'+title+'》的本地探索卡，记录的问题是：“'+job.plan.question+'”',origin:'完成回执',
    evidence:[{speaker:'当时想弄清楚',text:job.plan.question},...evidence]}];
  if(action==='feedback'&&job.feedback)return [{section:'reflection',text:job.feedback.note,origin:'你的反馈',evidence:[{speaker:'你',text:job.feedback.note}]}];
  if(['failed','interrupted','restart_interrupted','cancelled'].includes(action))
    return [{section:'happened',text:'《'+title+'》'+(action==='cancelled'?'已取消。':action==='failed'?'这次未做成。':'中途停下了。'),origin:'行动记录',evidence}];
  return [];
}

export function turnDiary(turn:Turn):DiaryLine[] {
  if(turn.contentUnavailable||!turn.input)return [];
  const evidence=turn.input.dialogue.filter(m=>m.role==='user').map(m=>({speaker:'你',text:m.text}));
  if(!evidence.length)return [];
  const lines:DiaryLine[]=[{section:'happened',text:evidence.map(e=>e.text).join('\n').slice(0,240),origin:'聊天原话',evidence}];
  if(turn.input.assistantKind==='recorder_ack')return lines;
  const r=turn.result, reflection=r?.diary?.reflection??r?.appraisal?.note;
  const origin=turn.input.assistantKind==='synthetic_reply'?'本地演练中的想法':'伙伴当时的理解';
  function quoted(refs?:string[]):Evidence[] {
    if(!refs)return evidence;
    return turn.input!.dialogue.filter(m=>m.ref&&refs.includes(m.ref)).map(m=>({speaker:m.role==='user'?'你':'伙伴当时的回应',text:m.text}));
  }
  if(r?.repair)lines.push({section:'reflection',origin:'本次误会的进展',text:repairLabels[r.repair.step],evidence:[{speaker:'你当时说',text:r.repair.quote}]});
  if(reflection)lines.push({section:'reflection',text:reflection,origin,evidence:quoted(r?.diary?.sourceRefs??r?.appraisal?.sourceRefs)});
  const next=r?.diary?r.diary.next:r?.initiative?.title;
  if(next)lines.push({section:'next',text:next,origin,evidence:quoted(r?.diary?.next?r.diary.sourceRefs:r?.initiative?.sourceRefs)});
  return lines;
}
