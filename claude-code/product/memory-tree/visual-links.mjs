import {createHash} from 'node:crypto';
import {isAgentReceipt,isDiagnosticEntry,relationLines,relationContent} from './retrieval.mjs';
const passageHash=text=>createHash('sha256').update(text).digest('hex');
// Links describe evidence or a mechanical reading aid, never a new memory fact.
const stop=new Set('这个 那个 他们 我们 你们 自己 什么 一个 一些 时候 可以 但是 因为 所以 还是 已经 不是 没有 真的 感觉 知道 觉得 就是 记忆 主人 用户 小鲸鱼 进行 表示 相关 本次 记录 对话 聊天 事情 使用 内容'.split(' '));
const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
// Match long verbatim passages in the two saved sources. A repeated quote can
// explain a connection without identifying the two events or their speakers.
function sourceParts(original) {
 let parts=[original.text];
 try {
  const row=JSON.parse(original.text);
  if(row.format==='dsh-observed-turn-v1')parts=row.dialogue.filter(m=>m.role==='user'||m.role==='assistant'&&row.assistantKind!=='recorder_ack').map(m=>m.text);
 } catch {}
 return parts.filter(p=>typeof p==='string');
}
function passages(original){
 const parts=sourceParts(original);
 const found=new Set();
 for(const part of parts)for(const line of relationLines(part.slice(0,12000)))for(const sentence of line.split(/[。！？!?]+/u)){
  const quote=sentence.trim();
  if(quote.length<24||quote.length>320||new Set(quote.match(/[\p{L}]/gu)).size<12||/https?:\/\/|当前时间|系统提示|聊天记录如下/.test(quote))continue;
  if(!isAgentReceipt(quote))found.add(quote);
  if(found.size===40)return found;
 }
 return found;
}
function usableReference(ref){
 if(!ref.basis?.length)return true;
 return ref.basis.every(b=>relationContent(b.quote).length>0);
}
export function visibleLinks(entries,{similar=false}={}){
 entries=entries.filter(e=>!isDiagnosticEntry(e));
 const byPath=new Map(entries.map(e=>[e.path,e])),links=[],seen=new Set(),byPair=new Map();
 const priority={similar_words:0,shared_quote:1,shared_source:2,imported_reference:3,reviewed_relation:4};
 const add=(a,b,kind,extra={})=>{
  if(a===b||!byPath.has(a)||!byPath.has(b))return;const key=[a,b].sort().join('\0');let edge=byPair.get(key);
  if(!edge){edge={from:a,to:b,kind,count:0,sharedSourceCount:0,evidenceKinds:[],relations:[]};byPair.set(key,edge);seen.add(key);links.push(edge);}
  if(!edge.evidenceKinds.includes(kind))edge.evidenceKinds.push(kind);
  if(kind==='shared_source')edge.sharedSourceCount++;
  if(kind==='shared_quote')edge.quoteHash=extra.quoteHash;
  if(kind==='reviewed_relation'){
   const relation={kind:extra.relation,reason:extra.reason};
   if(!edge.relations.some(r=>r.kind===relation.kind&&r.reason===relation.reason))edge.relations.push(relation);
  }
  if(priority[kind]>=priority[edge.kind]){edge.kind=kind;Object.assign(edge,extra);}
  edge.count=edge.sharedSourceCount||extra.count||edge.count||1;
 };
 const sources=new Map(),nodeSources=new Map();for(const e of entries){const ids=new Set((e.originals??[]).map(o=>o.eventId));nodeSources.set(e.path,ids);for(const id of ids){if(!sources.has(id))sources.set(id,new Set());sources.get(id).add(e.path);}}
 // Very large shared-source cliques are represented by a chain, not O(n²) lines.
 for(const members of sources.values()){const paths=[...members];for(let i=1;i<paths.length;i++)for(let j=Math.max(0,i-(paths.length>20?1:20));j<i;j++)add(paths[j],paths[i],'shared_source');}
 for(const e of entries)for(const r of e.provenance?.references??[])if(['imported_reference','reviewed_relation'].includes(r.kind)&&usableReference(r))add(e.path,r.path,r.kind,{count:1,relation:r.relation,reason:r.reason});
 // A sparse drawing still reports the exact intersection for an emitted pair.
 // Another common source may not have selected this pair in its display chain.
 for(const edge of links){const a=nodeSources.get(edge.from),b=nodeSources.get(edge.to);edge.sharedSourceCount=[...(a.size<b.size?a:b)].filter(id=>(a.size<b.size?b:a).has(id)).length;if(edge.sharedSourceCount){edge.count=edge.sharedSourceCount;if(!edge.evidenceKinds.includes('shared_source'))edge.evidenceKinds.push('shared_source');}}
 const repeated=new Map();
 for(const e of entries)for(const original of e.originals??[])for(const quote of passages(original)){
  let paths=repeated.get(quote);if(!paths){paths=new Set();repeated.set(quote,paths);}
  if(paths.size<=5)paths.add(e.path);
 }
 for(const [quote,paths] of repeated){
  if(paths.size<2||paths.size>5)continue;
  const members=[...paths],quoteHash=passageHash(quote);for(let i=1;i<members.length;i++)for(let j=0;j<i;j++)add(members[j],members[i],'shared_quote',{quoteHash});
 }
 if(!similar)return links;
 const terms=new Map();
 for(const e of entries){const words=new Set();for(const part of segmenter.segment((e.title+' '+e.body).normalize('NFKC').toLowerCase().slice(0,1800)))if(part.isWordLike&&part.segment.length>=2&&part.segment.length<=24&&!stop.has(part.segment)&&!/^\d+$/.test(part.segment))words.add(part.segment);for(const word of words){if(!terms.has(word))terms.set(word,[]);terms.get(word).push(e.path);}}
 const pairs=new Map(),maxFrequency=Math.max(5,Math.min(35,Math.ceil(entries.length*.08)));
 for(const [word,paths]of terms){if(paths.length<2||paths.length>maxFrequency)continue;for(let i=0;i<paths.length;i++)for(let j=i+1;j<paths.length;j++){const [a,b]=[paths[i],paths[j]].sort(),key=a+'\0'+b;if(seen.has(key))continue;let p=pairs.get(key);if(!p){p={a,b,words:[],score:0};pairs.set(key,p);}p.words.push(word);p.score+=1/paths.length;}}
 const degree=new Map();for(const p of [...pairs.values()].filter(p=>p.words.length>=2).sort((a,b)=>b.score-a.score||a.a.localeCompare(b.a)||a.b.localeCompare(b.b))){if((degree.get(p.a)??0)>=2||(degree.get(p.b)??0)>=2)continue;add(p.a,p.b,'similar_words',{terms:p.words.slice(0,4),count:p.words.length});degree.set(p.a,(degree.get(p.a)??0)+1);degree.set(p.b,(degree.get(p.b)??0)+1);}
 return links;
}

// Only draw relations for which the reader can open both passages now.
export function evidencedLinks(entries,options){
 const byPath=new Map(entries.map(e=>[e.path,e])),visible=[];
 for(const edge of visibleLinks(entries,options)){
  if(options?.incident && !options.incident.has(edge.from) && !options.incident.has(edge.to))continue;
  const left=byPath.get(edge.from),right=byPath.get(edge.to);
  for(const kind of [edge.kind,...edge.evidenceKinds.filter(k=>k!==edge.kind)]){
   if(kind==='imported_reference')continue;
   const candidate=kind===edge.kind?edge:{from:edge.from,to:edge.to,kind,evidenceKinds:[kind],quoteHash:edge.quoteHash,sharedSourceCount:edge.sharedSourceCount,count:edge.sharedSourceCount||1};
   const proof=explainEdge(candidate,left,right);
   if(!proof.sides.every(s=>s.sourceId&&s.quote.trim())||!proof.verified&&kind!=='similar_words')continue;
   // A pair can have several older proposals; expose only the reason actually checked.
   visible.push(kind==='reviewed_relation'?{...candidate,relation:proof.relationKind,reason:proof.reason,relations:[{kind:proof.relationKind,reason:proof.reason}]}:candidate);break;
  }
 }
 return visible;
}

// Follow two individually evidenced links in the same readable snapshot, including
// memories outside the current graph page. The endpoints acquire no new relation.
export function citationTrail(entries,paths,offset=0){
 if(!Array.isArray(paths)||![2,3].includes(paths.length)||new Set(paths).size!==paths.length||
  paths.some(p=>typeof p!=='string'||!p)||!Number.isSafeInteger(offset)||offset<0)throw Error('invalid_input');
 const ready=entries.filter(e=>e.status==='ready'),byPath=new Map(ready.map(e=>[e.path,e]));
 if(paths.some(p=>!byPath.has(p)))throw Error('source_unavailable');
 const edges=evidencedLinks(ready),steps=[];
 for(let i=1;i<paths.length;i++){
  const a=paths[i-1],b=paths[i];
  const edge=edges.find(e=>(e.from===a&&e.to===b)||(e.from===b&&e.to===a));
  if(!edge)throw Error('source_unavailable');
  const proof=explainEdge(edge,byPath.get(edge.from),byPath.get(edge.to));
  if(proof.sides[0].path!==a)proof.sides.reverse();
  steps.push(proof);
 }
 const pivot=paths.at(-1),choices=[];
 if(paths.length===2)for(const edge of edges){
  const to=edge.from===pivot?edge.to:edge.to===pivot?edge.from:null;
  if(to&&!paths.includes(to))choices.push({path:to,title:byPath.get(to).title});
 }
 choices.sort((a,b)=>a.path.localeCompare(b.path));
 return {steps,choices:choices.slice(offset,offset+12),nextOffset:offset+12<choices.length?offset+12:null};
}

export function explainEdge(edge,left,right) {
 if(left.status!=='ready'||right.status!=='ready')throw Error('source_unavailable');
 const sides=[left,right],paths=[edge.from,edge.to];
 const role=entry=>entry.provenance?.originalChat===false||entry.provenance?.sourceKind==='external-exported-memory-not-original-chat'||/^(fish-memory|xingxi)\//i.test(entry.topic)?'导入时保存的文字':'保存的原话';
 const sourceMatch=(entry,proof)=>entry.originals.find(o=>o.eventId===proof.sourceId&&sourceParts(o).some(t=>t.includes(proof.quote)));
 const common=new Set(right.originals.map(o=>o.eventId));
 let excerpts,reason,relationKind,verified=false;
 if(edge.kind==='preview_topic'||edge.kind==='preview_content'){
  if(edge.basis?.length!==2||!sides.every((side,i)=>sourceMatch(side,edge.basis[i])))throw Error('source_unavailable');
  excerpts=edge.basis;reason=edge.kind==='preview_content'?edge.reason:'两条原记忆都归入预览主题「'+edge.topic+'」，可以对照两端的原话。';
 } else if(edge.kind==='reviewed_relation'){
  const refs=sides.flatMap((s,i)=>(s.provenance?.references??[]).filter(r=>r.path===paths[1-i]&&r.kind==='reviewed_relation'));
  for(const r of refs){
   if(!usableReference(r))continue;
   const choices=sides.map(s=>(r.basis??[]).filter(p=>p.quote&&sourceMatch(s,p)));
   for(const a of choices[0]){const b=choices[1].find(b=>b.sourceId!==a.sourceId||b.quote!==a.quote);if(b){excerpts=[a,b];reason=r.reason;relationKind=r.relation;verified=true;break;}}
   if(verified)break;
  }
  reason??='旧版关联没有保存可逐字复核的两端引文。';
 } else if(edge.kind==='shared_quote'){
  const first=new Map();for(const o of left.originals)for(const q of passages(o))first.set(q,o.eventId);
  for(const o of right.originals){const q=[...passages(o)].find(q=>first.has(q)&&(!edge.quoteHash||passageHash(q)===edge.quoteHash));if(q){excerpts=[{sourceId:first.get(q),quote:q},{sourceId:o.eventId,quote:q}];break;}}
  if(!excerpts)throw Error('source_unavailable');
  verified=true;reason='两份资料引用了相同的一段文字。两条记忆仍各自保留。';
 } else if(edge.kind==='shared_source'){
  const o=left.originals.find(o=>common.has(o.eventId));if(!o)throw Error('source_unavailable');
  const quote=(sourceParts(o).find(text=>text.trim())??'').slice(0,260);excerpts=sides.map(()=>({sourceId:o.eventId,quote}));verified=Boolean(quote);reason='两条记忆依据同一份保存的资料。';
 } else if(edge.kind==='imported_reference')reason='导入资料里保留了指向另一条记忆的引用。';
 else {
  reason='两边出现了相近用词。仅供寻找线索，事件是否有关仍待核对。';
  excerpts=sides.map(s=>{for(const o of s.originals)for(const t of sourceParts(o)){const term=(edge.terms??[]).find(w=>t.toLowerCase().includes(w));if(term){const i=t.toLowerCase().indexOf(term);return {sourceId:o.eventId,quote:t.slice(Math.max(0,i-36),i+term.length+60)};}}return null;});
 }
 return {kind:edge.kind,reason,relationKind,verified,sides:sides.map((s,i)=>({path:paths[i],title:s.title,label:role(s),quote:excerpts?.[i]?.quote??'',sourceId:excerpts?.[i]?.sourceId??null}))};
}
