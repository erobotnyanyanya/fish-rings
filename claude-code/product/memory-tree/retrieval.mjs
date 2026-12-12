// A deterministic view over already-authorized entries. No independent truth store.
export const UNCLASSIFIED='未分类';
// QQ exports may put "nickname: truncated message…" above the actual line.
// Only accept this wrapper if the next line repeats the prefix. Keep questions,
// explanations and multi-message records even when they mention the same error.
export function isAgentReceipt(text,exported=false){
 if(typeof text!=='string'||!text.includes('处理出错'))return false;
 const lines=text.trim().split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
 if(lines.length===2&&exported){
  const header=/^[^:：\r\n]{1,80}[:：]\s*(.+)$/u.exec(lines[0]);
  const prefix=header?.[1].replace(/(?:…+|\.{3})$/u,'').trimEnd();
  if(!prefix||!prefix.includes('处理出错')||!lines[1].startsWith(prefix))return false;
 }else if(lines.length!==1)return false;
 return /^(?:@\S{1,80}\s+)?⚠\uFE0F?\s*agent\s*处理出错\s*[:：]\s*(?:DeepSeek\s+)?(?:Messages|API)\s+request failed\s*\([45]\d\d\)$/iu.test(lines.at(-1));
}
export const isDiagnosticEntry=e=>isAgentReceipt(e.body??e.text,e.provenance?.kind==='portable_import');

// Strip the transport envelope before splitting at punctuation: a QQ nickname
// can itself end in "！". Returned lines remain exact substrings of the source.
export function relationLines(text){
 if(typeof text!=='string'||isAgentReceipt(text,true))return [];
 const lines=text.split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
 const heading=/^[^：:\n]{1,80}[:：]\s*(.+)$/u.exec(lines[0]??'');
 const prefix=heading?.[1].replace(/(?:…+|\.{3})$/u,'').trimEnd();
 if(prefix&&lines.slice(1).some(s=>s.startsWith(prefix)))lines.shift();
 return lines.map(line=>line
  .replace(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+(?:\[[^\]\n]{1,32}\]\s*)?[^\n]{1,100}?[）)]\s*[：:]\s*/u,'')
  .replace(/^(?:和主人|与主人|主人|[^：:\n]{1,80}(?=[：:]\s*[@＠]))[：:]\s*/u,'')
  .replace(/^(?:[@＠][^\s，,：:]{1,80}(?:[\s，,：:]+|$))+/u,'').trim()
 ).filter(s=>s&&!isAgentReceipt(s)&&!/(?:…|\.{3})$/u.test(s));
}
export function relationContent(quote){
 return relationLines(quote).join('').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
}
export function normalizeTopic(value=UNCLASSIFIED){
 if(typeof value!=='string')throw Error('invalid_topic');
 const parts=value.normalize('NFC').split('/').map(x=>x.trim());
 if(parts.length>4||parts.some(x=>!x||x==='.'||x==='..'||x.length>40||/[\\\u0000-\u001f\u007f]/.test(x))||value.length>160)throw Error('invalid_topic');
 return parts.join('/');
}
const fold=x=>x.normalize('NFKC').toLowerCase();
const compare=(a,b)=>a<b?-1:a>b?1:0;
export function browseOptions({query='',topic='',includeOriginals=true,offset=0,limit=20}={}){
 if(typeof query!=='string'||query.length>200||typeof includeOriginals!=='boolean'||!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>50)throw Error('invalid_search');
 const tokens=[...new Set(fold(query).trim().split(/\s+/u).filter(Boolean))];if(tokens.length>12)throw Error('invalid_search');
 return {query,tokens,topic:topic===''?'':normalizeTopic(topic),includeOriginals,offset,limit};
}
function excerpt(text,tokens){
 const index=tokens.reduce((best,t)=>{const at=fold(text).indexOf(t);return at<0?best:Math.min(best,at);},Infinity);
 const start=Number.isFinite(index)?Math.max(0,index-24):0;
 return (start?'…':'')+text.slice(start,start+150)+(text.length>start+150?'…':'');
}
export function browseEntries(entries,options,{resultLimit}={}){
 entries=entries.filter(e=>!isDiagnosticEntry(e));
 const o=browseOptions(options),counts=new Map(),found=[];
 const pageSize=resultLimit??o.limit;
 if(!Number.isInteger(pageSize)||pageSize<1||pageSize>2000)throw Error('invalid_search');
 for(const entry of entries){
  const topic=normalizeTopic(entry.topic??UNCLASSIFIED),parts=topic.split('/');
  for(let i=1;i<=parts.length;i++){const key=parts.slice(0,i).join('/');counts.set(key,(counts.get(key)??0)+1);}
  if(o.topic&&topic!==o.topic&&!topic.startsWith(o.topic+'/'))continue;
  const fields=[{field:'title',text:entry.title,weight:5},{field:'topic',text:topic,weight:2}];
  if(entry.status==='ready')fields.push({field:'body',text:entry.body,weight:3});
  if(o.includeOriginals)for(const source of entry.originals)fields.push({field:'original',sourceId:source.eventId,text:source.text,weight:1});
  if(!o.tokens.every(t=>fields.some(f=>fold(f.text).includes(t))))continue;
  const matches=o.tokens.length?fields.filter(f=>o.tokens.some(t=>fold(f.text).includes(t))).map(f=>({field:f.field,...(f.sourceId?{sourceId:f.sourceId}:{}),excerpt:excerpt(f.text,o.tokens)})):[];
  const score=o.tokens.reduce((sum,t)=>sum+Math.max(0,...fields.filter(f=>fold(f.text).includes(t)).map(f=>f.weight)),0);
  found.push({path:entry.path,title:entry.title,topic,status:entry.status,preview:entry.status==='ready'?excerpt(entry.body,o.tokens):entry.message,sourceCount:entry.originals.length,matches,score});
 }
 found.sort((a,b)=>b.score-a.score||compare(a.path,b.path));
 return {query:o.query,topic:o.topic,includeOriginals:o.includeOriginals,topics:[...counts].sort(([a],[b])=>compare(a,b)).map(([path,count])=>({path,label:path.split('/').at(-1),depth:path.split('/').length,count})),total:found.length,visibleTotal:entries.length,offset:o.offset,items:found.slice(o.offset,o.offset+pageSize).map(({score,...x})=>x),nextOffset:o.offset+pageSize<found.length?o.offset+pageSize:null,coverage:{method:'literal-keyword-v1',publishedReadableEntries:entries.length,unpublishedDrafts:false,allRawArchive:false}};
}
