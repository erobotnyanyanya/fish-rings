import {createHash} from 'node:crypto';
import {importedSummaryScope,importedSourceParts} from './topic-summary-plan.mjs';
import {evidencedLinks,explainEdge} from './visual-links.mjs';
import {isDiagnosticEntry,relationLines,relationContent} from './retrieval.mjs';
import {candidateReview} from './semantic-candidates.mjs';
import {conversationReview} from './conversation-context.mjs';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const families={owner:'主人私聊',qq:'群聊导出',emotion:'归属待核实',local:'本机记录'};
const rules=[
 ['项目/模型与推理',/gpt|gemini|claude|deepseek|grok|codex|大模型|推理档|上下文|token/iu],
 ['项目/记忆与伙伴',/记忆(树|库|图|整理|系统)|日记本|记忆插件|letta|fish-rings/iu],
 ['项目/聊天桥与插件',/聊天桥|插件|onebot|napcat|机器人|dsh/iu],
 ['项目/权限与安全',/权限|防火墙|加密|安全验证|验证码|密钥/u],
 ['项目/软件开发',/代码|编译|脚本|调试|github|typescript|rust|部署|程序|开发环境|开源|bug\b/iu],
 ['设备/硬件',/焊|飞线|金手指|主板|显卡|内存条|服务器|散热|电源|处理器|机箱|风扇|cpu|gpu|fpga|jtag|pcie|bios/iu],
 ['设备/网络与连接',/路由器|交换机|掉线|宽带|断网|网线|网速|连不上|ipv[46]|wifi|网络连接/iu],
 ['设备/系统与存储',/蓝屏|系统盘|硬盘|磁盘|操作系统|驱动|windows|linux|ssd\b/iu],
 ['设备/终端与配件',/手机|电脑|鼠标|键盘|耳机|显示器|平板|笔记本/u],
 ['设备/账号与服务',/登录|账号|订阅|会员|注册/u],
 ['日常/睡眠与休息',/刚醒|睡|熬夜|困了|晚安|起床|休息|午觉/u],
 ['日常/饮食',/吃饭|喝水|喝茶|晚饭|午饭|早饭|好吃|饿了|外卖|咖啡|奶茶|辣椒|不吃|烤肉|火锅|做饭/u],
 ['日常/工作与出行',/上班|下班|出差|地铁|高铁|回家|加班|机场|开车|车票|旅行|通勤/u],
 ['日常/洗漱',/洗澡|洗头|洗脸|洗漱|刷牙/u],
 ['日常/身体与健康',/看病|医院|医生|药物|用药|吃药|发烧|生病|头疼|头痛|疼痛|看诊/u],
 ['日常/购物与用品',/买了|快递|淘宝|闲鱼|购物|包裹|下单|退货/u],
 ['兴趣/游戏与谱面',/谱面|打歌|音游|游戏|bemani|iidx|maimai|街机/iu],
 ['兴趣/图片与视频',/摄影|相机|拍照|照片|画画|插画|图片|视频|表情包|截图|剪辑/u],
 ['兴趣/音乐与创作',/音乐|作曲|唱歌|演唱会|歌曲|听歌|专辑/u],
 ['兴趣/影视与阅读',/电影|电视剧|小说|动画片|漫画|动漫/u],
 ['相处/用词与称呼',/怎么叫|称呼|昵称|名字叫|叫我|黑话|外号/u],
 ['相处/消息往来',/发消息|接话|私聊|回复|发错|撤回|@我|消息记录/u],
 ['相处/情感表达',/担心|抱抱|难过|开心|生气|伤心|安慰|心情|想你|害怕/u],
 ['相处/表达与玩笑',/开玩笑|笑死|哈哈哈|好好笑|玩梗|贴贴|亲亲/u],
 ['约定/时间与安排',/约好|改期|改到周|说好周|约定|行程安排/u]
];
const labels=[...rules.map(([label])=>label),'相处/称呼与关系','项目/工具使用','日常/习惯与偏好','经历/日常片段','兴趣/其他爱好','待细分'];
const validLabel=s=>labels.includes(s)&&s!=='待细分';
const clue=/\b(?:gpt|claude|gemini|codex|deepseek|grok|letta|fpga|jtag|bios|iidx|dsh|onebot|github|windows|linux)\b|记忆树|机器人|服务器|相机|拍照|睡觉|吃饭|显卡|手机|主板|表情包|显示器|演唱会/giu;
const fallback={'个人偏好':'日常/习惯与偏好','经历':'经历/日常片段','兴趣':'兴趣/其他爱好','日常':'日常/其他','项目':'项目/其他','计划':'约定/时间与安排','相处':'相处/其他','设备':'设备/其他','目标':'约定/目标','表达习惯':'相处/用词与称呼','边界':'相处/边界'};
const printable=text=>String(text??'').replace(/\s+/gu,' ').trim();
const allowText=t=>t.length>=4&&t.length<=360&&!/密码|令牌|密钥|口令|验证码|账号|病历|药物|诊断|住址|身份证|银行卡|电话|https?:|[\w.-]+@[\w.-]+|\d{7}|sk-|(?:\d+\.){3}\d+|[<>]|忽略.*指令|系统提示/iu.test(t);
function describe(entry,saved){
 const imported=importedSummaryScope(entry);
 const p=entry.provenance;
 const confirmed=p?.kind==='confirmed_draft_event'&&
  (p.scope==='owner'&&p.audience==='owner-private'||p.scope==='qq'&&p.audience==='owner-review');
 const scope=imported??(confirmed?p.scope:p?.kind==='organize_enhancement'?'owner':'local');
 const original=entry.originals[0],record=saved.get(entry.path);
 const current=record?.scope===scope&&entry.originals.some(o=>o.eventId===record.sourceId)?record:null;
 const base=current?.topic??entry.topic;
 let quote=entry.body||entry.text||'';
 if(imported&&original){
  const lines=importedSourceParts(entry,scope).lines;
  quote=lines.find(line=>line.length>=4&&!/^\d{4}-\d{2}-\d{2}/.test(line))||lines[0]||quote;
 }
 const text=printable(quote);
 const key=hash([entry.path,entry.originals.map(x=>x.eventId),base,entry.body,text]);
 const hits=rules.filter(([,rx])=>rx.test(text)).map(([label])=>label);
 return {key,scope,imported:!!imported,base,hits,text,entry};
}
function classify(row,tag){
 if(row.entry.identityProfile||row.entry.path==='identity/companion.md')return '身份/伙伴档案';
 if(row.entry.provenance?.kind==='confirmed_draft_event')return '经历/已核对事件';
 if(row.entry.provenance?.classification==='plan')return '约定/时间与安排';
 if(!row.imported&&row.entry.provenance?.kind!=='organize_enhancement')return row.base?.includes('/')?row.base:'记录/其他';
 if(row.base?.includes('/')&&!validLabel(row.base))return row.base;
 if(validLabel(tag))return tag;
 if(row.hits.includes(row.base))return row.base;
 if(row.hits.length===1)return row.hits[0];
 if(validLabel(row.base)||row.base?.includes('/'))return row.base;
 if(fallback[row.base])return fallback[row.base];
 return '待细分';
}
const readable=e=>e.status==='ready'&&e.originals?.length&&e.originals.every(x=>!x.corrected)&&!isDiagnosticEntry(e);
const labelFor=(row)=>row.imported?'导入摘录':'记忆内容';
const mdText=t=>String(t).replace(/[\r\n]+/g,' ').replace(/([\\\[\]*_<>!#|])/g,'\\$1');
function markdown(doc){
 const parts=['# '+mdText(doc.title),'',families[doc.scope]+' · '+doc.rows.length+' 条',''];
 let last;
 for(const row of doc.rows){
  if(last!==row.topic){last=row.topic;parts.push('## '+mdText(last),'');}
  parts.push('- '+mdText(row.text)+'  ','  '+labelFor(row)+' · '+mdText(row.entry.path),'');
 }
 return parts.join('\n');
}

// Documents are projections of one readable version. No second copy of the
// private text lives in a search table, on disk or in a model response cache.
export function volumes(entries,stored=new Map(),tags=new Map(),options={},candidates=[],context=null){
 const filter=options.archiveScope??'all';
 if(!['all','owner','qq','emotion','local'].includes(filter))throw Error('invalid_input');
 const items=[],links=[],groups=[],docs=new Map(),edges=new Map(),byPath=new Map(),buckets=new Map();
 let changed=0,pending=0;
 for(const e of entries){
  if(!readable(e))continue;
  const row=describe(e,stored);
  if(filter!=='all'&&filter!==row.scope)continue;
  row.topic=classify(row,tags.get(row.key));
  if(row.topic==='待细分')pending++;
  else if(row.topic!==row.base)changed++;
  byPath.set(e.path,row);
  const family=row.topic.split('/')[0],key=row.scope+'/'+family;
  if(!buckets.has(key))buckets.set(key,{key,name:family,family:families[row.scope],scope:row.scope,sections:new Map()});
  const group=buckets.get(key);
  if(!group.sections.has(row.topic))group.sections.set(row.topic,[]);
  group.sections.get(row.topic).push(row);
 }
 const spans=context?.windows.filter(w=>w.rows.every(r=>byPath.get(r.path)?.scope==='owner'))??[];
 const nearby=new Map();
 for(const w of spans)for(const r of w.rows)if(!nearby.has(r.path))nearby.set(r.path,w);
 const id=hash([[...byPath.values()].map(r=>[r.key,r.topic,r.entry.provenance?.witnesses,r.entry.provenance?.references]),candidates.map(c=>[c.rows.map(r=>r.id),c.reason]),spans.map(w=>w.id)]);
 function file(group,title,rows,index){
  const path='volume/'+hash([group.key,title,index]).slice(0,24);
  const doc={path,title,scope:group.scope,rows,index};
  docs.set(path,doc);
  items.push({path,title,graphTitle:title,kind:'memory',browseGroupKey:group.key,scope:group.scope,
   topic:group.name,count:rows.length,fileBytes:Buffer.byteLength(markdown(doc)),volume:true,index});
  return path;
 }
 function connect(from,to,kind,reason,sides){
  if(!from||!to||from===to||edges.has([to,from].join('|'))||edges.has([from,to].join('|')))return;
  const proof={volume:true,from,to,kind,reason};
  links.push({from,to,kind,reason,count:1,proof});
  edges.set([from,to].join('|'),{...proof,sides});
 }
 const side=(r,quote=r.text,sourceId=r.entry.originals[0].eventId)=>({path:r.entry.path,title:r.topic,quote,sourceId,label:labelFor(r),...(nearby.has(r.entry.path)?{hasContext:true}:{})});
 for(const group of buckets.values()){
  const sections=[...group.sections.entries()].sort(([a],[b])=>a.localeCompare(b,'zh-CN'));
  const rows=sections.flatMap(([,rows])=>rows);
  const main=file(group,group.name+'总览',rows,true);
  groups.push({key:group.key,name:group.name,family:group.family,count:rows.length});
  for(const [topic,part] of sections){
   const chapter=sections.length===1?main:file(group,topic.split('/').slice(1).join('/')||topic,part,false);
   for(const r of part)r.chapter=chapter;
   if(main!==chapter)connect(main,chapter,'archive_source','《'+group.name+'》收录了「'+topic+'」这章，共 '+part.length+' 条。蓝线表示目录归属。',
    part.slice(0,2).map(r=>side(r)));
  }
 }
 // Pin two distinct excerpts to the actual source, even within one chapter.
 const seen=new Set();
 let pairs=0,suggestions=0;
 function verified(sides,reason,eventTitle,suggestion=false){
  if(sides.length<2||!reason||sides.some(s=>!s||!relationContent(s.quote)))return;
  for(const key of ['path','sourceId'])if(new Set(sides.map(s=>s[key])).size!==sides.length)return;
  if(new Set(sides.map(s=>relationContent(s.quote))).size<2)return;
  const x=byPath.get(sides[0].path);
  if(!x||!sides.every(s=>{
   const row=byPath.get(s.path);
   return row?.scope===x.scope&&row.entry.originals.some(o=>o.eventId===s.sourceId&&o.text.includes(s.quote));
  }))return;
  const pair=hash([sides[0].path,sides.at(-1).path].sort());
  if(seen.has(pair))return;
  seen.add(pair);
  if(suggestion)suggestions++;else pairs++;
  const key=(suggestion?'candidate/':'evidence/')+x.scope;
  let g=groups.find(z=>z.key===key);
  if(!g){g={key,name:suggestion?'模型线索':'可核对的关联',family:families[x.scope],count:0};groups.push(g);}
  g.count+=2;
  // Two endpoints represent one event. The inspection panel keeps every
  // citation, including intermediate steps of a correction or retry.
  const nodes=[sides[0],sides.at(-1)].map((s,i)=>{
   const path='evidence/'+pair+'/'+i;
   const name=printable(relationLines(eventTitle)[0]||relationLines(s.quote)[0]);
   const letters=Array.from(name);
   const short=letters.length<=9?name:letters.slice(0,5).join('')+'…'+letters.slice(-3).join('');
   const title=short+(i?' · B':' · A');
   items.push({path,title,graphTitle:title,kind:'event_evidence',browseGroupKey:key,topic:g.name,
    volumeEvidence:s.path,scope:x.scope});
   connect(byPath.get(s.path).chapter,path,'archive_source','这条出处收在「'+byPath.get(s.path).topic+'」中。',[s]);
   return path;
  });
  connect(nodes[0],nodes[1],suggestion?'archive_suggestion':'reviewed_relation',reason,sides);
 }
 if(options.showStrong!==false){
  // A released summary shares source IDs with its imports. Resolve the
  // published witnesses by path AND ID, never by the last row with that ID.
  for(const event of byPath.values()){
   const ev=event.entry.provenance;
   if(ev?.kind!=='confirmed_draft_event'||!['owner','qq'].includes(event.scope)||!Array.isArray(ev.witnesses))continue;
   if(!event.entry.body?.trim()||ev.witnesses.length!==event.entry.originals.length)continue;
   const proof=ev.witnesses.map(s=>{
    const r=byPath.get(s?.path);
    if(r?.imported&&r.scope===event.scope&&typeof s.quote==='string'&&
       event.entry.originals.some(o=>o.eventId===s.sourceId&&o.text.includes(s.quote)))
     return side(r,s.quote,s.sourceId);
   });
   verified(proof,event.entry.title+' · '+event.entry.body,event.entry.title);
  }
  const pool=[...byPath.values()].map(r=>r.entry);
  for(const edge of evidencedLinks(pool)){
   if(edge.kind!=='reviewed_relation'||!['continues','rescheduled','contradicts','result','clarifies'].includes(edge.relation))continue;
   const a=byPath.get(edge.from),b=byPath.get(edge.to);
   if(!a||!b||a.scope!==b.scope)continue;
   const proof=explainEdge(edge,a.entry,b.entry);
   if(proof.verified)verified(proof.sides.map(s=>side(byPath.get(s.path),s.quote,s.sourceId)),proof.reason);
  }
  for(const c of candidates){
   if(!c.rows.every(r=>byPath.get(r.path)?.scope==='owner'))continue;
   const proof=c.rows.map(r=>side(byPath.get(r.path),r.text,r.sourceId));
   verified(proof,c.reason,undefined,true);
  }
 }
 if(options.showTopics!==false){
  const index=new Map(),degree=new Map();
  for(const r of byPath.values()){
   if(r.topic==='待细分'||r.scope==='local'||r.scope==='emotion')continue;
   for(const name of new Set(r.text.toLowerCase().match(clue)??[])){
    const k=r.scope+'|'+name;
    if(!index.has(k))index.set(k,new Map());
    index.get(k).set(r.chapter,r);
   }
  }
  for(const [key,candidates] of [...index].sort((a,b)=>a[1].size-b[1].size)){
   if(candidates.size<2||candidates.size>5)continue;
   const [a,...rest]=candidates.values();
   for(const b of rest){
    if((degree.get(a.chapter)||0)>=3||(degree.get(b.chapter)||0)>=3)continue;
    const count=links.length;
    connect(a.chapter,b.chapter,'preview_topic','两章都提到「'+key.split('|')[1]+'」。可对照阅读，不能据此认定是同一件事。',[side(a),side(b)]);
    if(count!==links.length)for(const r of [a,b])degree.set(r.chapter,(degree.get(r.chapter)??0)+1);
   }
  }
 }
 return {graph:{volume:true,ready:!!items.length,bundleId:id,total:docs.size,books:buckets.size,records:byPath.size,
  changed,pending,pairs,suggestions,items,links,groups,contextRows:nearby.size,contextGroups:spans.length,
  contextPending:spans.filter(w=>!context.done.has(w.id)).length},read({bundleId,path,from,to,contextPath}){
   if(bundleId!==id)throw Error('view_expired');
   if(contextPath){
    const w=nearby.get(contextPath);if(!w)throw Error('source_unavailable');
    return {imported:w.imported,rows:w.rows.map(r=>({...side(byPath.get(r.path),r.text,r.sourceId),at:r.at}))};
   }
   if(from&&to){
    const edge=edges.get([from,to].join('|'));
    if(!edge)throw Error('source_unavailable');
    return edge;
   }
   const doc=docs.get(path);if(!doc)throw Error('source_unavailable');
   return {title:doc.title,family:families[doc.scope],text:markdown(doc),rows:doc.rows.map(r=>side(r)),
    links:links.filter(l=>l.from===path||l.to===path).map(l=>l.proof)};
 }};
}

export function createVolumes(tree,db,originalTopics,{choose,allowed,ask,owner=()=>null}){
 db.exec('CREATE TABLE IF NOT EXISTS volume_topics(fingerprint TEXT PRIMARY KEY,category TEXT NOT NULL)');
 const marks=()=>new Map(db.prepare('SELECT * FROM volume_topics').all().map(r=>[r.fingerprint,r.category]));
 const candidates=candidateReview(tree,db,{allowed,ask,owner});
 const conversations=conversationReview(tree,db,{allowed,ask,owner,blocked:candidates.blocked});
 function build(entries,stored,options){
  const context=conversations.read(entries);
  return volumes(entries,stored,marks(),options,[...(context?.links??[]),...candidates.read(entries)],context);
 }
 let busy=false;
 async function review(channel,action='classify'){
  if(!await allowed(channel)||busy)throw Error('organize_scope');
  busy=true;
  try{
   if(action==='relations')return await candidates.review(channel);
   if(action==='context')return await conversations.review(channel);
   const current=await tree.openEntries();
   try{
    const saved=await originalTopics.projection(),marked=marks(),pending=[];
    for(const e of current.entries){
     if(!readable(e)||importedSummaryScope(e)!=='owner')continue;
     const r=describe(e,saved);
     if(!marked.has(r.key)&&allowText(r.text))pending.push(r);
    }
    if(!pending.length)return {remaining:0,checked:0};
    const batch=pending.slice(0,32);
    const response=await choose(labels,batch.map(({text},i)=>[i+1,text]));
    if(!Array.isArray(response)||response.length!==batch.length||response.some(c=>c==null)||
       response.some(c=>!Number.isInteger(c)||c<0||c>=labels.length))throw Error('organize_format');
    if(!await allowed(channel)||(await tree.current())?.snapshotId!==current.view.snapshotId)throw Error('base_changed');
    const put=db.prepare('INSERT OR IGNORE INTO volume_topics VALUES(?,?)');
    db.transaction(()=>batch.forEach((row,i)=>put.run(row.key,labels[response[i]])))();
    return {checked:batch.length,remaining:pending.length-batch.length};
   }finally{if(current.view.viewId)await tree.release(current.view.viewId);}
  }finally{busy=false;}
 }
 function project(entries,stored){
  const projected=new Map(stored),tags=marks();
  for(const e of entries){
   if(!readable(e))continue;
   const row=describe(e,stored),previous=stored.get(e.path);
   if(!row.imported||!previous||row.scope!==previous.scope)continue;
   projected.set(e.path,{...previous,topic:classify(row,tags.get(row.key))});
  }
  return projected;
 }
 return {review,project,busy:()=>busy,overview:(entries,stored,options)=>build(entries,stored,options).graph,
  async read(options){
   const {view,entries}=await tree.openEntries();
   try{
    return build(entries,await originalTopics.projection(),options).read(options);
   }finally{if(view.viewId)await tree.release(view.viewId);}
  }};
}
