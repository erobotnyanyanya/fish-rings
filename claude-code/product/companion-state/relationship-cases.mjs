import {observedOriginal} from '../memory-tree/observed-original.mjs';

const markers={resolved:['没有误会了','误会解开了','已经和好','我接受道歉','已经说清楚'],paused:['先别提','晚点再谈','先不聊','先放一放','先缓缓'],invited:['现在可以聊','我想接着谈','咱们再说说','我愿意继续谈'],open:['我有意见','我有点介意','我很介意','我觉得被误解','我们有误会','有点误会','我很生气']};
const detailStarts={boundary:['我不愿意','我不同意','我同意'],practice:['我习惯','我们约好','我们说好']};
const hints=[...Object.values(markers).flat(),...Object.values(detailStarts).flat()];
const predicate="json_extract(data,'$.sourceId') IS NOT NULL AND ("+hints.map(word=>"instr(json_extract(data,'$.input.dialogue'),'"+word+"')>0").join(' OR ')+")";
const indexed=new WeakSet();

function personalStatement(line){
 if(typeof line!=='string'||line.length>800||/[?？“「"<>]|如果|假如|要是|除非|听说|转述|代.{0,3}说/u.test(line))return null;
 const named=line.trim().match(/^(?:关于|说到|对于|因为|就)([^，。！：,:]{1,35}?)(?:这件事|那件事|的问题|这事|那事)?[，,：:]\s*(.+)$/u);
 return {topic:named?.[1]?.trim(),words:(named?.[2]??line).trim()};
}
export function relationStep(line){
 const statement=personalStatement(line);
 if(!statement)return null;
 // Match what the speaker asserts, not a word embedded in a denial or report.
 for(const [step,phrases] of Object.entries(markers)){
  for(const phrase of phrases){
   if(!statement.words.startsWith(phrase))continue;
   const rest=statement.words.slice(phrase.length);
   if(!/^(?:了)?(?:[。，,！!；;\s]|$)/u.test(rest)&&!(step==='paused'&&/^(?:这个|这件事|那个|那件事)[了吧。！!，,\s]*$/u.test(rest)))continue;
   if(/才怪|这只是.{0,4}假设|我收回(?:这句|刚才)/u.test(rest))continue;
   return {step,topic:statement.topic};
  }
 }
 return null;
}
function detail(line){
 const s=personalStatement(line);
 if(!s)return null;
 if(!s.topic){
  // An explicit first-person photo boundary also occurs in ordinary introductions.
  const match=s.words.match(/^(?:我是[^。，,！？<>]{1,32}[。，,！!]\s*)*(我(?:不愿意|不同意|同意))这张(合照|照片)(?:被)?(?:公开|发布|发出去)[。！!]?$/u);
  return match?{kind:'boundary',topic:match[2]}:null;
 }
 for(const [kind,starts] of Object.entries(detailStarts)){
  if(starts.some(word=>s.words.startsWith(word)))return {kind,topic:s.topic};
 }
 return null;
}
export function projectRelations(events){
 const cases=[],unassigned=[],statements=new Map();
 for(const e of events){
  const fact=detail(e.quote);
  if(fact)statements.set(JSON.stringify([e.participant,fact.topic,fact.kind]),{...e,...fact});
  const action=relationStep(e.quote);if(!action)continue;
  const active=cases.filter(c=>c.participant===e.participant&&c.phase!=='resolved');
  const matching=action.topic?active.filter(c=>c.topic===action.topic):active;
  if(action.step==='open'&&(action.topic?matching.length===0:!active.length)){
   cases.push({id:e.id,participant:e.participant,topic:action.topic??null,phase:'open',steps:[e]});continue;
  }
  if(matching.length!==1||(!action.topic&&action.step==='open')){unassigned.push(e);continue;}
  matching[0].phase=action.step;matching[0].steps.push(e);
 }
 return {items:cases,statements:[...statements.values()],unassigned,waiting:cases.some(c=>c.phase==='paused'),invited:cases.some(c=>c.phase==='invited')};
}
function userWords(job){
 const users=job.input.dialogue.filter(x=>x.role==='user');
 if(users.length!==1)return null;
 const line=users[0].text;
 if(!job.input.participant||!line.includes('<user_message'))return line;
 // The bridge attests the sender separately. Never take a nickname or quoted
 // forward as a first-person statement. Keep the unmodified capture in the tree.
 const wrapped=line.match(/^(?:\[[^\]\r\n]*\]\s*)?<user_message qq="(\d+)"[^<>]*>\s*([^<>]+?)\s*<\/user_message>$/u);
 return wrapped&&job.input.participant.endsWith(':user:'+wrapped[1])?wrapped[2]:null;
}
export async function relationshipCases(db,agency,sources,channel,participant){
 const bound=await agency.binding(channel),group=bound.audience?.kind==='group';
 if(!indexed.has(db)){
  db.exec("CREATE INDEX IF NOT EXISTS relation_source_channel ON companion_evaluations(json_extract(data,'$.channel'),json_extract(data,'$.bindingHash')) WHERE json_extract(data,'$.sourceId') IS NOT NULL");indexed.add(db);
 }
 const rows=db.prepare(`SELECT data FROM companion_evaluations WHERE json_extract(data,'$.channel')=?
 AND json_extract(data,'$.bindingHash')=? AND ${predicate} ORDER BY rowid`).all(channel,bound.hash);
 const events=[],visible=new Set();
 for(const row of rows){
  const job=JSON.parse(row.data),who=job.input.participant??'local-owner';
  if((group&&!job.input.participant)||(participant&&who!==participant)||job.input.rehearsal!=='none'||job.input.synthetic)continue;
  const line=userWords(job);
  if(!relationStep(line)&&!detail(line))continue;
  events.push({id:job.id,sourceId:job.sourceId,at:job.createdAt,participant:who,quote:line});
  if(await observedOriginal(sources,c=>agency.binding(c),channel,job.id,job))visible.add(job.id);
 }
 if((await agency.binding(channel)).hash!==bound.hash)throw Error('continuity_stale');
 const grouped=projectRelations(events),items=grouped.items.filter(c=>c.steps.every(s=>visible.has(s.id)));
 return {items,statements:grouped.statements.filter(s=>visible.has(s.id)),unassigned:grouped.unassigned.filter(s=>visible.has(s.id)),waiting:items.some(c=>c.phase==='paused'),invited:items.some(c=>c.phase==='invited')};
}
