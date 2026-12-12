import {importedSourceParts,importedSummaryScope} from './topic-summary-plan.mjs';
import {relationLines} from './retrieval.mjs';

const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
const filler=new Set('为了 所以 因为 如果 已经 这个 那个 这样 那样 这么 那么 怎么 什么 还是 然后 后来 感觉 可能 可以 确实 知道 觉得 应该 其实 自己 现在 今天 昨天 明天 一下 一个 一些 一点 谁的 他们 你们 我们 这次 那次 已经 真的 不是 没有 不用 时候 时候 主人 管理 管理员 大肥鱼 聊天 内容 记录 消息 系统 提示 记忆 功能 模型 版本 项目 问题 测试 就是 之前 之后'.split(' '));
const fold=text=>text.normalize('NFKC').toLowerCase();
const specific=/[a-z][a-z\d]*[._-][a-z\d][a-z\d._-]{2,}|\d+(?:\.\d+){1,3}|\d{2,}\s*(?:gb|mb|端口|元|分钟|公里)/iu;
const scaffolding=/https?:\/\/|^(?:当前时间|系统提示|聊天记录如下|转发聊天记录)|\[图片\]|\[表情\]/u;
const useful=word=>word.length>=2&&!/^\d+$/u.test(word)&&!filler.has(word);
const pairKey=(a,b)=>[a,b].sort().join('\0');

function excerpts(entry){
 const scope=importedSummaryScope(entry);
 if(!scope||scope==='emotion'||entry.status!=='ready'||!entry.originals[0])return [];
 const {first,speaker}=importedSourceParts(entry,scope);
 const lines=relationLines(first.text);
 if(scope==='qq'&&!speaker)return [];
 const partition=JSON.stringify([scope,speaker]);
 const result=new Map();
 for(const line of lines){
  for(const raw of line.split(/[。！？!?；;]+/u)){
   const quote=raw.trim();
   if(quote.length<12||quote.length>200||scaffolding.test(quote)||!first.text.includes(quote))continue;
   const text=fold(quote);
   if(result.has(text))continue;
   const words=[...segmenter.segment(text)].filter(p=>p.isWordLike);
   const terms=new Set(words.map(w=>w.segment).filter(useful));
   if(terms.size<3)continue;
   const anchors=new Set(text.match(/[a-z][a-z\d]*[._-][a-z\d][a-z\d._-]{2,}|\d+(?:\.\d+){1,3}|\d{2,}\s*(?:gb|mb|端口|元|分钟|公里)/giu)??[]);
   for(let i=0;i<words.length;i++){
    if(!useful(words[i].segment))continue;
    for(const end of words.slice(i+1,i+4)){
     if(!useful(end.segment))continue;
     const phrase=text.slice(words[i].index,end.index+end.segment.length);
     if(phrase.length>=7&&phrase.length<=26&&/^[\p{L}\p{N} ._+-]+$/u.test(phrase))anchors.add(phrase);
    }
   }
   result.set(text,{entry,partition,sourceId:first.eventId,quote,text,terms,anchors});
   if(result.size===12)return [...result.values()];
  }
 }
 return [...result.values()];
}

export function contentPreviewLinks(entries,paths){
 const occurrences=new Map(),frequency=new Map();
 function index(key,item){
  const byPath=occurrences.get(key)??new Map();
  if(byPath.size<=6&&!byPath.has(item.entry.path))byPath.set(item.entry.path,item);
  occurrences.set(key,byPath);
 }
 for(const entry of entries){
  const rows=excerpts(entry);
  const words=new Set(rows.flatMap(row=>[...row.terms]));
  for(const term of words)frequency.set(term,(frequency.get(term)??0)+1);
  for(const row of rows){
   if(row.text.length>=18&&row.terms.size>=4&&new Set(row.text.match(/\p{L}/gu)).size>=10)index('quote\0'+row.text,row);
   for(const anchor of row.anchors)index('anchor\0'+anchor,row);
  }
 }
 const candidates=new Map();
 for(const [key,members] of occurrences){
  if(members.size<2||members.size>4)continue;
  const exact=key.startsWith('quote\0'),anchor=key.slice(key.indexOf('\0')+1);
  const visible=[...members.values()].filter(row=>paths.has(row.entry.path));
  for(let i=0;i<visible.length;i++)for(let j=i+1;j<visible.length;j++){
   const a=visible[i],b=visible[j];
   if(a.partition!==b.partition||a.sourceId===b.sourceId)continue;
   const shared=[...a.terms].filter(t=>b.terms.has(t)&&t.length>=3&&(frequency.get(t)??0)<=12&&!anchor.includes(t)&&!t.includes(anchor));
   const detail=shared.sort((x,y)=>frequency.get(x)-frequency.get(y)||y.length-x.length)[0];
   if(!exact&&(!detail||(!specific.test(anchor)&&shared.length<2)))continue;
   const score=exact?200+Math.min(anchor.length,80):50+Number(specific.test(anchor))*30+anchor.length+shared.length*4;
   const id=pairKey(a.entry.path,b.entry.path);
   if((candidates.get(id)?.score??0)>=score)continue;
   const reason=exact?'两端都保留了同一段具体文字。':
    '两端都明确提到「'+anchor+'」，并且都包含「'+detail+'」这个细节。';
   candidates.set(id,{score,edge:{kind:'preview_content',from:a.entry.path,to:b.entry.path,count:1,
    reason,basis:[a,b].map(({sourceId,quote})=>({sourceId,quote}))}});
  }
 }
 const chosen=[],degree=new Map();
 for(const {edge} of [...candidates.values()].sort((a,b)=>b.score-a.score||a.edge.from.localeCompare(b.edge.from)||a.edge.to.localeCompare(b.edge.to))){
  if((degree.get(edge.from)??0)>=2||(degree.get(edge.to)??0)>=2)continue;
  chosen.push(edge);
  for(const path of [edge.from,edge.to])degree.set(path,(degree.get(path)??0)+1);
  if(chosen.length===36)break;
 }
 return chosen;
}
