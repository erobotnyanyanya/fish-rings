type Source = {eventId:string; text:string};
type Entry = {path:string; title:string; topic:string; body:string; status:string; originals:Source[];
  identityProfile?:boolean; provenance?:{kind?:string; type?:string; classification?:string; start?:number; end?:number;
    evidence?:{sourceId:string;quote:string;start?:number}[]}};
const sections = [
  ['人格与身份',['身份','人格','人设']], ['兴趣爱好',['兴趣','爱好','兴趣爱好']],
  ['说话风格',['说话风格','表达偏好','语言风格']], ['厌恶与边界',['厌恶','雷点','禁忌','边界','厌恶与边界']],
  ['技能与做法',['技能','技巧','技能与做法','操作步骤']], ['关系与相处',['关系','相处']],
  ['计划与约定',['计划','约定','安排']], ['经历与观察',['经历','观察','日记']],
] as const;

// Use the published topic or an explicit provenance field. A passing remark in the body
// is insufficient to classify the companion, the owner, or either of their preferences.
export function catalogSection(entry:Entry):string {
  if (entry.identityProfile || entry.provenance?.kind === 'role_card') return '人格与身份';
  const parts = entry.topic.split('/').map(part=>part.trim());
  for (const part of parts.reverse()) {
    for (const [name, aliases] of sections) if (aliases.some(alias=>alias===part)) return name;
  }
  if (entry.provenance?.classification === 'plan') return '计划与约定';
  return '其他已存主题';
}

function sourceExcerpt(entry:Entry, source:Source) {
  let start=0,end=source.text.length,located=false;
  const p=entry.provenance;
  const from=p?.start,to=p?.end;
  if(p?.type==='manual-import' && typeof from==='number' && typeof to==='number' &&
      Number.isSafeInteger(from) && Number.isSafeInteger(to) && from>=0 && from<to && to<=end){
    start=from;end=to;located=true;
  }else{
    const citation=Array.isArray(p?.evidence)?p.evidence.find(c=>c?.sourceId===source.eventId && typeof c.quote==='string' && c.quote.length>0):undefined;
    const quote=citation?.quote??entry.body;
    if(quote){
      const first=source.text.indexOf(quote),at=citation?.start;
      if(at!==undefined && at>=0 && source.text.slice(at,at+quote.length)===quote){start=at;located=true;}
      else if(first!==-1 && source.text.indexOf(quote,first+1)===-1){start=first;located=true;}
      if(located)end=start+quote.length;
    }
  }
  return {id:source.eventId,quote:source.text.slice(start,Math.min(start+420,end)),start,located,
    nextOffset:start+420<end?start+420:null};
}

export function compareSources(left:Entry,right:Entry) {
  if (left.path===right.path || left.status!=='ready' || right.status!=='ready') throw Error('maintenance_invalid');
  const rightIds=new Set(right.originals.map(s=>s.eventId));
  const shared=[...new Set(left.originals.map(s=>s.eventId).filter(id=>rightIds.has(id)))];
  const distinct=new Set([...left.originals,...right.originals].map(s=>s.eventId)).size;
  const describe=(entry:Entry)=>({path:entry.path,title:entry.title,topic:entry.topic,
    sources:entry.originals.map(source=>sourceExcerpt(entry,source))});
  return {left:describe(left),right:describe(right),shared,distinct,
    explanation:shared.length?'两篇整理稿引用了相同的原件。重复引用只算一份来源。':'两篇整理稿没有共用原件。不同原件仍可能转述同一人的说法。'};
}

type SpokenLine = {role:'user'|'assistant';text:string};
type ObservedQuoteSource = {dialogue:SpokenLine[];capturedAt:number;assistantKind:string;synthetic:boolean};
export function quoteOrigin(quote:string, claimedRole:string, claimedDay:string, observed:ObservedQuoteSource|null, document:string|null) {
  if(typeof quote!=='string'||!quote.trim()||quote.length>600||
     !['','user','assistant'].includes(claimedRole)||typeof claimedDay!=='string')throw Error('maintenance_invalid');
  if(claimedDay){
    const date=Date.parse(claimedDay+'T00:00:00Z');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(claimedDay)||!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==claimedDay)throw Error('maintenance_invalid');
  }
  const lines=observed?observed.dialogue.filter(line=>line.role==='user'||observed.assistantKind!=='recorder_ack')
     :document===null?[]:[{role:'document',text:document}];
  const matches=lines.flatMap(line=>{
    const offset=line.text.indexOf(quote);
    return offset<0?[]:[{role:line.role,offset,excerpt:line.text.slice(Math.max(0,offset-35),offset+quote.length+35)}];
  });
  const roles=new Set(matches.map(m=>m.role));
  const day=observed&&matches.length&&Number.isSafeInteger(observed.capturedAt)
    ?new Date(observed.capturedAt+8*3600000).toISOString().slice(0,10):null;
  const speaker=!observed||!matches.length?'unknown':roles.size>1?'both':!claimedRole?'located':roles.has(claimedRole)?'match':'mismatch';
  return {source:observed?'turn':document===null?'unverified':'document',matches,speaker,recordedDay:day,
    date:!day?'unknown':!claimedDay?'located':day===claimedDay?'match':'mismatch',rehearsal:observed?.synthetic===true};
}

type RecallHit = {path:string; recall:{method:string}};
export function exposureComparison(hits:RecallHit[], sources:Map<string,string[]>, times:Map<string,number>, now:number) {
  // Only the product's completed turn receipts supply times. Editing, publishing,
  // rereading, or copying a leaf does not manufacture another observed turn.
  const items=hits.map((hit,index)=>{
    const dates=[...new Set(sources.get(hit.path)??[])].map(id=>times.get(id))
      .filter((t):t is number=>typeof t==='number' && Number.isFinite(t) && t<=now);
    const weight=dates.reduce((sum,t)=>sum+1/Math.sqrt(1+(now-t)/86400000),0);
    return {path:hit.path,exact:hit.recall.method==='exact',baselineRank:index+1,turns:dates.length,weight};
  });
  return items.sort((a,b)=>Number(b.exact)-Number(a.exact)||b.weight-a.weight||a.baselineRank-b.baselineRank);
}
