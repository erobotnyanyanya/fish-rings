// A rebuildable ranking of already-authorized records. It never creates facts,
// joins two experiences, reads a second archive, or bypasses source controls.
import {aliasGroups} from '../../../dist/plugin/claude-code/product/memory-tree/plan-language.js';
import {isDiagnosticEntry} from './retrieval.mjs';
const groups=[
 ...aliasGroups,
 ['周日','星期日','星期天','礼拜天'],['周一','星期一','礼拜一'],
 ['周二','星期二','礼拜二'],['周三','星期三','礼拜三'],
 ['周四','星期四','礼拜四'],['周五','星期五','礼拜五'],['周六','星期六','礼拜六'],
 ['约定','约好','计划']
];
const fold=s=>String(s).normalize('NFKC').toLowerCase();
const stop=new Set(['什么','怎么','时候','我们','你们','他们','那个','这个','记得','记忆','一下','以前','能否','可以','有关','想起','还有','哪里','哪些','是不是']);
const segmenter=new Intl.Segmenter('zh-CN',{granularity:'word'});
export function recallTerms(text){
 const input=fold(text),tokens=new Set();
 for(const x of segmenter.segment(input))if(x.isWordLike&&x.segment.length>=2&&!stop.has(x.segment))tokens.add(x.segment);
 for(const group of groups)if(group.some(x=>input.includes(x)))tokens.add('@'+group[0]);
 return tokens;
}
const terms=recallTerms;
const englishFunctionWords=new Set('the to of on at for by with from in into and or but if as be am is are was were been being do does did has have had can could would should will shall may might must that this those these there it its me my we our us you your he she his her they their them what when where who whom which how many much about any some than then please tell remember recall'.split(' '));
export function recallQueryTerms(query){
 const words=terms(query);
 if(words.size>1)for(const word of words)if(englishFunctionWords.has(word))words.delete(word);
 return words;
}
function overlap(a,b){return [...a].filter(x=>b.has(x));}
export function relatedEntries(entries,query,{limit=50,offset=0,includeOriginals=true}={},{resultLimit}={}){
 if(typeof query!=='string'||query.length>200||!Number.isInteger(limit)||limit<1||limit>50||!Number.isSafeInteger(offset)||offset<0||typeof includeOriginals!=='boolean')throw Error('invalid_search');
 const pageSize=resultLimit??limit;
 if(!Number.isInteger(pageSize)||pageSize<1||pageSize>2000)throw Error('invalid_search');
 const q=fold(query).trim();if(!q)return {items:[],total:0,offset,nextOffset:null,method:'related-lexical-v2'};
 const qt=recallQueryTerms(q),ranked=[],frequency=new Map();
 let readableCount=0;
 for(const e of entries){
  if(e.status!=='ready'||isDiagnosticEntry(e))continue;
  readableCount++;
  const fields=[e.title,e.topic,e.body,...(includeOriginals?e.originals.map(o=>o.text):[])].map(fold);
  const direct=fields.some(f=>f.includes(q)),matches=overlap(qt,terms(fields.join('\n')));
  if(!direct&&!matches.length)continue;
  const reason=matches.map(x=>x.startsWith('@')?'近义词：'+x.slice(1):'词语：'+x);
  for(const term of matches)frequency.set(term,(frequency.get(term)??0)+1);
  const titleScore=overlap(qt,terms(e.title)).length*2;
  ranked.push({path:e.path,title:e.title,topic:e.topic,status:e.status,preview:e.body.slice(0,150),sourceCount:e.originals.length,
   matches:[],matchedTerms:matches,titleScore,direct,score:0,recall:{method:direct?'exact':'related',reasons:direct?['原文包含检索文字',...reason]:reason,
    caution:'相关经历分别呈现；日期、人物和当前适用性需要核对原话。'}});
 }
 // Rare clues within these readable candidates carry more weight than ubiquitous words.
 for(const item of ranked)item.score=item.matchedTerms.reduce((sum,term)=>{
  const weight=1+Math.log((readableCount+1)/(frequency.get(term)+1));
  return sum+weight*(term.startsWith('@')?6:3);
 },item.titleScore);
 ranked.sort((a,b)=>Number(b.direct)-Number(a.direct)||b.score-a.score||(a.path<b.path?-1:a.path>b.path?1:0));
 return {items:ranked.slice(offset,offset+pageSize).map(({score,matchedTerms,titleScore,direct,...x})=>x),total:ranked.length,offset,nextOffset:offset+pageSize<ranked.length?offset+pageSize:null,method:'related-lexical-v2',
  limitation:'分词与公开近义词表；不是向量语义理解，不保证所有改写都能找回。'};
}
