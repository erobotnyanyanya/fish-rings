import {observedOriginal} from '../memory-tree/observed-original.mjs';
// Each incident has a speaker, a conversation and a first-hand opening statement.
const markers={resolved:['没有误会了','误会解开了','已经和好','我接受道歉','已经说清楚'],paused:['先别提','晚点再谈','先不聊','先放一放','先缓缓'],invited:['现在可以聊','我想接着谈','咱们再说说','我愿意继续谈'],open:['我有意见','我有点介意','我很介意','我觉得被误解','我们有误会','有点误会','我很生气']};
const predicate="json_extract(data,'$.sourceId') IS NOT NULL AND ("+Object.values(markers).flat().map(word=>"instr(json_extract(data,'$.input.dialogue'),'"+word+"')>0").join(' OR ')+")";
const indexed=new WeakSet();
export function relationStep(line) {
 if (typeof line!=='string'||line.length>800||/[?？“「]|他说|她说|转述/.test(line)) return null;
 const topic=line.match(/(?:关于|说到|因为|对于|就)([^，。！：,:]{1,35}?)(?:这件事|那件事|的问题|这事|那事|[，,：:])/u)?.[1]?.trim();
 const step=Object.keys(markers).find(step=>markers[step].some(word=>line.includes(word)));
 return step?{step,topic}:null;
}
export function projectRelations(events) {
 const cases=[],unassigned=[];
 for(const e of events){
  const action=relationStep(e.quote); if(!action)continue;
  const active=cases.filter(c=>c.participant===e.participant&&c.phase!=='resolved');
  const matching=action.topic?active.filter(c=>c.topic===action.topic):active;
  if(action.step==='open'&&(action.topic?matching.length===0:!active.length)){
   cases.push({id:e.id,participant:e.participant,topic:action.topic??null,phase:'open',steps:[e]});continue;
  }
  if(matching.length!==1||(!action.topic&&action.step==='open')){unassigned.push(e);continue;}
  matching[0].phase=action.step;matching[0].steps.push(e);
 }
 return {items:cases,unassigned,waiting:cases.some(c=>c.phase==='paused'),invited:cases.some(c=>c.phase==='invited')};
}
export async function relationshipCases(db,agency,sources,channel,participant){
 const bound=await agency.binding(channel), group=bound.audience?.kind==='group';
 if(!indexed.has(db)){
  db.exec("CREATE INDEX IF NOT EXISTS relation_statements ON companion_evaluations(json_extract(data,'$.channel'),json_extract(data,'$.bindingHash')) WHERE "+predicate);indexed.add(db);
 }
 const rows=db.prepare(`SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=?
 AND json_extract(data,'$.bindingHash')=? AND ${predicate} ORDER BY rowid`).all(channel,bound.hash);
 const events=[],visible=new Set();
 for(const row of rows){
  const job=JSON.parse(row.data),who=job.input.participant??'local-owner';
  if((group&&!job.input.participant)||(participant&&who!==participant)||job.input.rehearsal!=='none'||job.input.synthetic)continue;
  const line=job.input.dialogue.find(x=>x.role==='user')?.text;
  if(!relationStep(line))continue;
  events.push({id:job.id,sourceId:job.sourceId,at:job.createdAt,participant:who,quote:line});
  const original=await observedOriginal(sources,c=>agency.binding(c),channel,job.id,job);
  if(original)visible.add(job.id);
 }
 if((await agency.binding(channel)).hash!==bound.hash)throw Error('continuity_stale');
 const grouped=projectRelations(events),items=grouped.items.filter(c=>c.steps.every(s=>visible.has(s.id)));
 return {items,unassigned:grouped.unassigned.filter(s=>visible.has(s.id)),waiting:items.some(c=>c.phase==='paused'),invited:items.some(c=>c.phase==='invited')};
}
