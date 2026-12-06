import {recallQueryTerms} from './recall.mjs';

const clip=text=>typeof text==='string'?text.replace(/\s+/gu,' ').slice(0,80):'';
const textOf=entry=>[entry.title,entry.topic,entry.body,entry.text,...(entry.originals??[]).map(item=>item.text??item.quote??'')].filter(Boolean).join('\n');

export function recallStep({entries=[],query}={}){
 if(typeof query!=='string'||!query.trim()||query.length>200)return {可核对:false,说明:'没有可检索的问题。不会回头扫旧聊天。'};
 const terms=[...recallQueryTerms(query)].filter(word=>word.length>=2);
 const hits=(entries??[]).filter(entry=>entry.status!=='missing'&&terms.some(word=>textOf(entry).includes(word.startsWith('@')?word.slice(1):word)));
 if(!terms.length||!hits.length)return {可核对:false,用过的词:terms,缺的依据:'已发布记忆里没有这些词',下一步:null,说明:'没有共同用词就不猜。不会回头扫旧聊天。'};
 if(hits.length>1){
  const bridge=hits.find(entry=>hits.some(other=>other!==entry&&excerpts(textOf(other)).some(quote=>textOf(entry).includes(quote))));
  if(!bridge)return {可核对:false,相似但不是同一件:hits.slice(0,4).map(entry=>({标题:entry.title??entry.path,摘录:clip(entry.body??entry.text)})),缺的依据:'多条都沾到词，但没有一句原话把它们接成同一件',说明:'相似不能并成一件事。'};
 }
 const one=hits[0];
 const quoted=excerpts(textOf(one))[0]??null;
 const next=quoted?entries.find(entry=>entry!==one&&textOf(entry).includes(quoted)):null;
 return {可核对:true,命中:{路径:one.path??null,标题:one.title??null,摘录:clip(one.body??one.text)},下一步:next?{路径:next.path??null,标题:next.title??null,依据:quoted}:null,说明:next?'下一步只因为后一条逐字带了前一条的原话。':'这一条对上了。没有下一跳，就不继续猜。'};
}
function excerpts(text){return [...String(text).matchAll(/[「“]([^」”\n]{4,40})[」”]/gu)].map(item=>item[1]);}

export function experienceLine({path,versions=[],quote}={}){
 const rows=(versions??[]).filter(item=>item.path===path||!path);
 if(rows.length>1&&!quote)return {同一条:false,沿革:rows.slice(-4).map(showVersion),说明:'没有共同原话，不能把几次发布并成一段经历。'};
 if(quote&&!rows.some(item=>String(item.text??'').includes(quote)))return {同一条:false,未发布:true,说明:'这句原话不在这条经历里。这次没有改写。'};
 return {同一条:rows.length<=1||!!quote,路径:path??rows[0]?.path??null,沿革:rows.slice(-4).map(showVersion),未发布:true,说明:'沿革只列已发布版本。新的理解在确认前不是正式记忆。'};
}
function showVersion(item){return {代:item.generation??null,标题:item.title??null,摘录:clip(item.text)};}

export function personBoard(items=[]){
 const open=items.filter(item=>item.step!=='resolved');
 return {件数:open.length,分开记:true,事项:open.map(item=>({人:item.person??'未点名',话题:item.topic,状态:item.step,原话:clip(item.quote)})),说明:'人和事一起分开。恢复一个人的一件事，不会把另一个人的事打开。'};
}
export function personNote(items,input){
 const person=typeof input?.person==='string'?input.person.trim():'';
 const topic=typeof input?.topic==='string'?input.topic.trim():'';
 const quote=typeof input?.quote==='string'?input.quote.trim():'';
 if(!person||person.length>20||!topic||topic.length>40||!['paused','invited','resolved'].includes(input?.step)||!quote||quote.length>200)throw Error('person_invalid');
 if(/他说|她说|群友/u.test(person))throw Error('person_invalid');
 const next=items.filter(item=>!(item.person===person&&item.topic===topic));
 next.push({person,topic,step:input.step,quote});
 return {写入:true,只影响:{人:person,话题:topic},事项:personBoard(next).事项};
}

export function senseBook(notes=[],speaker='主人'){
 const mine=notes.filter(item=>item.speaker===speaker);
 const others=notes.filter(item=>item.speaker!==speaker);
 const byTerm=new Map();
 for(const item of mine){const list=byTerm.get(item.term)??[];list.push(item.meaning);byTerm.set(item.term,[...new Set(list)]);}
 return {词:[...byTerm].map(([词,意思])=>({词,意思,还要问:意思.length>1})),别人的意思不套用:others.slice(0,4).map(item=>({人:item.speaker,词:item.term})),说明:'一个词有几种意思就分开列，不替对方选定。别人的释义不套到这段。'};
}
export function senseNote(notes,input){
 const term=typeof input?.term==='string'?input.term.trim():'';
 const meaning=typeof input?.meaning==='string'?input.meaning.trim():'';
 const quote=typeof input?.quote==='string'?input.quote.trim():'';
 const speaker=input?.speaker==='小鲸鱼'?'小鲸鱼':'主人';
 if(!term||term.length>20||!meaning||meaning.length>80||!quote||quote.length>200||!quote.includes(term))return {ok:false,说明:'释义必须带这句原话，而且原话里要有这个词。这次没有记下。'};
 if(/[？?]|什么意思|指什么/u.test(quote))return {ok:false,说明:'问句不是释义。这次没有记下。'};
 return {ok:true,note:{term,meaning,speaker,quote,未发布:true},词条:senseBook([...notes,{term,meaning,speaker,quote}],speaker)};
}

export function billingView(rows=[]){
 const groups=new Map();
 for(const row of rows){
  const key=JSON.stringify([row.provider??'未知',row.model??'未知',row.currency||'']);
  const item=groups.get(key)??{提供方:row.provider??'未知',模型:row.model??'未知',币种:row.currency||null,次数:0,有实际金额:false};
  item.次数+=1;
  if(Number.isSafeInteger(row.actual))item.有实际金额=true;
  groups.set(key,item);
 }
 const list=[...groups.values()];
 return {金额未知:list.every(item=>!item.有实际金额),次数:list.reduce((sum,item)=>sum+item.次数,0),分组:list.map(({有实际金额,...item})=>item),说明:list.some(item=>item.有实际金额)?'只报告已记下的次数。金额要有账单回执才说。':'没有实际账单，不能报钱。'};
}

export function timeConflict(lines=[]){
 const days=new Map();
 for(const line of lines){
  const day=line.day??'未标日期';
  const bucket=days.get(day)??[];
  bucket.push(line.text??'');
  days.set(day,bucket);
 }
 const found=[];
 for(const [day,texts] of days){
  const joined=texts.join('\n');
  if(/改成|改到/u.test(joined))continue;
  const daysNamed=[...joined.matchAll(/周[一二三四五六日]/gu)].map(item=>item[0]);
  if(new Set(daysNamed).size>1)found.push({日期:day,对不上:[...new Set(daysNamed)],不选边:true});
 }
 return {对不上:found,说明:found.length?'同一天出现了两个日子，又没有改期原话。这次不选哪一个算数。':'没有发现这种日期冲突。'};
}

export function daySplit(lines=[]){
 const bucket=name=>lines.filter(line=>line.when===name).map(line=>({谁:line.role==='assistant'?'小鲸鱼':'主人',原话:clip(line.text),是完成:/了|完毕|完成/u.test(line.text??'')&&!/[？?]/u.test(line.text??'')&&line.role==='assistant'}));
 return {今天:bucket('今天'),昨天:bucket('昨天发言'),说明:'今天的打算和昨天的结果分开。问句不是完成。没有当天原话就不要用另一天补。'};
}

export function featureTodo(){
 return {这版能调用:[
  'find notes 词不一样时做情境对照，不是同一句就不合成一件事',
 'trace 没有两句原话就不能写成沿革',
 'note-why note-split 看凭什么，不对就拆，原话还在',
 'note-select 已有分组时，reason 不写明原组名就不改组',
  'experience 同一条经历的已发布沿革，没有共同原话就不合并',
  'people 按人和事分开搁置',
  'senses sense-note 一个词的几种意思分开，别人的释义不套用',
  'ledger 只计调用次数，没有账单不报金额',
  'conflict 同一天两个日子又没有改期原话时不选边',
  'day-split 今天和昨天分开，问句不是完成',
  'mood can-do organize-preview changes 仍可用'
 ],还要主人:['确认后才发布正式记忆','真实 QQ 账号和群权限','模型费率由主人写入后才有金额'],
 不能假装:['登录后的淘宝、闲鱼或社交流','陌生视频里的动作','独立客户端和跨机同步','回头扫描未交出的旧聊天'],
 说明:'表上没有写成能调用的，就说还没有，不要自己补。'};
}
