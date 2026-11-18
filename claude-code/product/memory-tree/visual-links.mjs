// Links describe evidence or a mechanical reading aid, never a new memory fact.
const stop=new Set('这个 那个 他们 我们 你们 自己 什么 一个 一些 时候 可以 但是 因为 所以 还是 已经 不是 没有 真的 感觉 知道 觉得 就是 记忆 主人 用户 小鲸鱼 进行 表示 相关 本次 记录 对话 聊天 事情 使用 内容'.split(' '));
const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
export function visibleLinks(entries,{similar=false}={}){
 const byPath=new Map(entries.map(e=>[e.path,e])),links=[],seen=new Set(),byPair=new Map();
 const priority={similar_words:0,shared_source:1,imported_reference:2,reviewed_relation:3};
 const add=(a,b,kind,extra={})=>{
  if(a===b||!byPath.has(a)||!byPath.has(b))return;const key=[a,b].sort().join('\0');let edge=byPair.get(key);
  if(!edge){edge={from:a,to:b,kind,count:0,sharedSourceCount:0,evidenceKinds:[],relations:[]};byPair.set(key,edge);seen.add(key);links.push(edge);}
  if(!edge.evidenceKinds.includes(kind))edge.evidenceKinds.push(kind);
  if(kind==='shared_source')edge.sharedSourceCount++;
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
 for(const e of entries)for(const r of e.provenance?.references??[])if(['imported_reference','reviewed_relation'].includes(r.kind))add(e.path,r.path,r.kind,{count:1,relation:r.relation,reason:r.reason});
 // A sparse drawing still reports the exact intersection for an emitted pair.
 // Another common source may not have selected this pair in its display chain.
 for(const edge of links){const a=nodeSources.get(edge.from),b=nodeSources.get(edge.to);edge.sharedSourceCount=[...(a.size<b.size?a:b)].filter(id=>(a.size<b.size?b:a).has(id)).length;if(edge.sharedSourceCount){edge.count=edge.sharedSourceCount;if(!edge.evidenceKinds.includes('shared_source'))edge.evidenceKinds.push('shared_source');}}
 if(!similar)return links;
 const terms=new Map();
 for(const e of entries){const words=new Set();for(const part of segmenter.segment((e.title+' '+e.body).normalize('NFKC').toLowerCase().slice(0,1800)))if(part.isWordLike&&part.segment.length>=2&&part.segment.length<=24&&!stop.has(part.segment)&&!/^\d+$/.test(part.segment))words.add(part.segment);for(const word of words){if(!terms.has(word))terms.set(word,[]);terms.get(word).push(e.path);}}
 const pairs=new Map(),maxFrequency=Math.max(5,Math.min(35,Math.ceil(entries.length*.08)));
 for(const [word,paths]of terms){if(paths.length<2||paths.length>maxFrequency)continue;for(let i=0;i<paths.length;i++)for(let j=i+1;j<paths.length;j++){const [a,b]=[paths[i],paths[j]].sort(),key=a+'\0'+b;if(seen.has(key))continue;let p=pairs.get(key);if(!p){p={a,b,words:[],score:0};pairs.set(key,p);}p.words.push(word);p.score+=1/paths.length;}}
 const degree=new Map();for(const p of [...pairs.values()].filter(p=>p.words.length>=2).sort((a,b)=>b.score-a.score||a.a.localeCompare(b.a)||a.b.localeCompare(b.b))){if((degree.get(p.a)??0)>=2||(degree.get(p.b)??0)>=2)continue;add(p.a,p.b,'similar_words',{terms:p.words.slice(0,4),count:p.words.length});degree.set(p.a,(degree.get(p.a)??0)+1);degree.set(p.b,(degree.get(p.b)??0)+1);}
 return links;
}
