// Owner-only index into archived turns. The recipient projection contains no
// archive handle and cannot be used to open the rest of the owner's message.
import {randomUUID} from 'node:crypto';

const person='([\\p{Script=Han}A-Za-z0-9_·]{1,16})';
const digits='([1-9]\\d{0,14})';
const alias=new RegExp('^'+person+'的(?:QQ号|账号)(?:是|为)\\s*'+digits+'[。！!]?$', 'iu');
const permissionHead='^(?:关于([^，。！？：“”\\n]{1,32})，)?'+person+'(?:[（(]QQ\\s*'+digits+'[）)])?(?:来私信问|私信来问|私下来问)([^，。！？：“”\\n]{0,24})，(?:你)?可以把(?:我)?这句原话告诉(?:他|她)';
const grant=new RegExp(permissionHead+'[：:]“([^“”<>\\n]{1,220})”([\\s\\S]*)$', 'iu');

// A separate permission must end here. A qualification or another clause
// needs a new, unambiguous statement from the owner.
const reference=new RegExp(permissionHead+'[。！!]?$','iu');
// “阿远私信问起，就把这句告诉他” grants the same narrow use in everyday speech.
// Keep the room and the recipient explicit, and consume the whole utterance.
const casualReference=new RegExp('^'+person+'(?:私信|私聊|私下)(?:来问|问起|来问起|问)(?:你)?[，,]\\s*(?:你)?(?:就|可以|就可以|直接)?把(?:我)?这句(?:原话|话)?(?:告诉|转述给|带给)(?:他|她)(?:就行|就好|吧)?[。！!]?$','iu');
const restricted=/(?:前提|除非|如果|要是|假如|假设|比如|举例|不过|但|改口|算了|别告诉|先别|先不|不要告诉|不能|仅当|只有|等我|一次|这次|今天|明天|不许|不再|收回|撤回)/u;

function ownSentences(words,assistant){
 // Only whole, adjacent first-person observations. Reported speech,
 // exclusions or fragments must not silently select the remaining sentence.
 if(typeof words!=='string'||words.length>500||/[：“”「」"'<>？！?!\n]|(?:告诉|说过|他说|她说|别转|别发|私下|不能|不要|不想让|只给|保密)/u.test(words))return [];
 const parts=words.match(/[^。]+。?/gu)??[];
 if(assistant){
  // Inside this same DM “这句” may point to the companion's alternative.
  const quoted=[...assistant.matchAll(/[“「]([^”」]+)[”」]/gu)];
  const rest=assistant.replace(/[“「][^”」]+[”」]/gu,'');
  if(quoted.some(m=>!parts.includes(m[1]))||/[“”「」]|换(?:成|个说法)|不如说|可以说|我的原话|我(?:倒|更|会|觉得|喜欢|摸着|想说)/u.test(rest))return [];
 }
 return parts.length<=3&&parts.every(p=>p.length<=220&&/^我(?:摸|觉得|感觉|听|闻|看|尝|喜欢|更喜欢|想选)/u.test(p))?parts:[];
}

export function quoteInstruction(text){
 if(typeof text!=='string'||text.length>3000)return null;
 const a=text.trim().match(alias);
 if(a)return {kind:'alias',name:a[1],uid:a[2]};
 const literal=text.trim().match(/^(?:(?:我指(?:的是)?|就是))?“([^“”<>\n]{1,220})”(?:那句)?[。！!]?$/u);
 if(literal)return {kind:'choose',literal:literal[1]};
 const pick=text.trim().match(/^我指(?:的是)?我(?:刚才|原话里)说的第([一二三])句[。！!]?$/u);
 if(pick)return {kind:'choose',at:'一二三'.indexOf(pick[1])};
 const casual=text.trim().match(casualReference);
 if(casual&&!restricted.test(text)&&!/(?:如果|要是|等到|等|万一|即使|不让|别让)/u.test(casual[1]))return {kind:'reference',name:casual[1],uid:null,topic:'',subject:''};
 const ref=text.trim().match(reference);
 if(ref&&!restricted.test(text))return {kind:'reference',name:ref[2],uid:ref[3]??null,topic:ref[1]??'',subject:ref[4]};
 const g=text.trim().match(grant);
 // Additional conditions or a changed mind are not an unconditional grant.
 if(!g||g[6]&&!/^(?:[。！!]\s*)?(?:其他的留在我们这里。(?:[^，。！？：“”\n]{1,24}(?:里|上|下)有[^，。！？：“”\n]{1,40}。)?)?$/u.test(g[6])||
    restricted.test((g?.[1]??'')+(g?.[2]??'')+(g?.[4]??'')+(g?.[6]??'')))return null;
 return {kind:'grant',name:g[2],uid:g[3]??null,topic:g[1]??'',subject:g[4],quote:g[5]};
}

function principal(s,relation){
 const m=s?.speakerId?.match(/^(qq:[1-9]\d*):user:([1-9]\d*)$/u);
 if(!m||s.relation!==relation||s.room!=='private:'+m[2]||s.audienceId!==m[1]+':'+s.room||
    s.participantId!==s.audienceId+':user:'+m[2])return null;
 return {account:m[1],uid:m[2]};
}

export function createQuoteMemory(tree,db){
 db.exec('CREATE TABLE IF NOT EXISTS quote_sources(source TEXT PRIMARY KEY, handle TEXT UNIQUE NOT NULL, owner TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, uid TEXT, binding TEXT, discarded INTEGER NOT NULL DEFAULT 0)');
 db.exec('CREATE TABLE IF NOT EXISTS quote_links(source TEXT PRIMARY KEY, previous TEXT NOT NULL)');
 const previous=db.prepare('SELECT previous FROM quote_links WHERE source=?');
 const rows=db.prepare('SELECT * FROM quote_sources WHERE owner=? AND kind=? AND name=? ORDER BY rowid');
 async function read(source,owner){
  let original;
  try{original=await tree.original(source);}catch(e){if(e.message==='source_unavailable')return null;throw e;}
  if(original.corrected)return null;
  let t;try{t=JSON.parse(original.text);}catch{return null;}
  if(t?.format!=='dsh-observed-turn-v1'||t.synthetic!==false)return null;
  const assistant=t.assistantKind==='recorder_ack'?null:t.dialogue?.findLast(m=>m.role==='assistant')?.text;
  if(owner==='local-owner'){
   if(t.participant||t.dialogue?.filter(m=>m.role==='user').length!==1)return null;
   const words=t.dialogue.find(m=>m.role==='user').text,value=quoteInstruction(words);
   return {value,words,channel:t.channel,assistant};
  }
  const id=owner.match(/:user:(\d+)$/u)?.[1];
  if(t.participant!==owner||!id||t.dialogue?.filter(m=>m.role==='user').length!==1)return null;
  const raw=t.dialogue.find(m=>m.role==='user').text;
  const m=raw.match(/^[^<>\n]*<user_message qq="(\d+)"[^<>\n]*>\n([^<>]*)\n<\/user_message>$/u);
  if(!m||m[1]!==id)return null;
  const value=quoteInstruction(m[2]);return {value,words:m[2],channel:t.channel,assistant};
 }
 const insert=db.prepare('INSERT OR IGNORE INTO quote_sources(source,handle,owner,kind,name,uid,binding) VALUES(?,?,?,?,?,?,?)');
 function index(source,owner,g){
  if(!insert.run(source,randomUUID(),owner,g.kind,g.name,g.uid,g.uid?source:null).changes)return;
  const accounts=rows.all(owner,'alias',g.name);
  if(new Set(accounts.map(a=>a.uid)).size!==1)return;
  const existing=accounts[0];
  // Freeze the binding on the original decision; another person with the same
  // name can never take over that decision by providing a later number.
  db.prepare("UPDATE quote_sources SET uid=?,binding=? WHERE owner=? AND name=? AND kind='grant' AND uid IS NULL AND discarded=0")
   .run(existing.uid,existing.source,owner,g.name);
 }
 async function resolve(owner,current,priorId){
  let request=current,linesId=priorId,requestId=null;
  if(current.value?.kind==='choose'){
   if(!priorId)return null;
   request=await read(priorId,owner);requestId=priorId;
   if(!request?.channel||request.channel!==current.channel||request.value?.kind!=='reference')return null;
   linesId=previous.get(priorId)?.previous;
  }
  if(request.value?.kind!=='reference')return null;
  const source=linesId?await read(linesId,owner):null;
  const options=source?.channel&&source.channel===current.channel?ownSentences(source.words,source.assistant):[];
  let pick;
  if(!requestId){
   if(options.length===1)pick=options[0];
  }else if(options.length>1){
   if(current.value.literal){
    const matches=options.filter(line=>line===current.value.literal);
    if(matches.length===1)pick=matches[0];
   }else pick=options[current.value.at];
  }else if(!options.length&&(!linesId||source?.channel===current.channel)){
   // In a new window the owner's freshly pasted quotation is itself the
   // source. A stopped or corrected earlier source cannot take this path.
   pick=current.value.literal;
  }
  if(!pick)return {advice:{kind:'ask',name:request.value.name,options}};
  const basis=source?[{source:linesId,words:source.words}]:[];
  if(requestId)basis.push({source:requestId,words:request.words});
  return {entry:{...current,value:{...request.value,kind:'grant',quote:pick},basis},advice:{kind:'understood',name:request.value.name,quote:pick}};
 }
 async function proof(row){
  let entry=await read(row.source,row.owner);
  if(entry&&['reference','choose'].includes(entry.value?.kind)){
   entry=(await resolve(row.owner,entry,previous.get(row.source)?.previous))?.entry;
  }
  if(entry?.value?.kind!=='grant'||entry.value.name!==row.name)return null;
  if(row.binding&&row.binding!==row.source){
   const known=await read(row.binding,row.owner);
   if(known?.value?.kind!=='alias'||known.value.name!==row.name||known.value.uid!==row.uid)return null;
  }else if(entry.value.uid!==row.uid)return null;
  return entry;
 }
 return {
  async preview(s,channel,words,priorId){
   if(s!=='local-owner'&&!principal(s,'owner-private'))return null;
   const value=quoteInstruction(words);
   if(!['reference','choose'].includes(value?.kind))return null;
   return (await resolve(s==='local-owner'?s:s.participantId,{value,words,channel},priorId))?.advice??null;
  },
  async remember(s,source,priorId){
   if(!source||s!=='local-owner'&&!principal(s,'owner-private'))return;
   const owner=s==='local-owner'?s:s.participantId,entry=await read(source,owner);
   if(!entry?.value)return;
   if(['reference','choose'].includes(entry.value.kind)){
    if(!priorId)return;
    const linked=await resolve(owner,entry,priorId);
    if(!linked)return;
    db.transaction(()=>{
     db.prepare('INSERT OR IGNORE INTO quote_links VALUES(?,?)').run(source,priorId);
     if(previous.get(source).previous===priorId&&linked.entry)index(source,owner,linked.entry.value);
    })();
   }else db.transaction(index)(source,owner,entry.value);
  },
  async lookup(owner,s,query){
   const contact=principal(s,'private-contact');
   const askingForQuote=typeof query==='string'&&(/那句原话/u.test(query)||/^(?:主人让我(?:来)?问(?:问)?[，,]?)?(?:那|这)(?:一)?句(?:原)?话(?:是(?:怎么|怎样)说的|是什么|怎么说的|是怎么讲的)[呀呢吗]?[？?。]?$/u.test(query));
   if(!contact||!owner.startsWith(contact.account+':private:')||typeof query!=='string'||
      !askingForQuote&&!/主人|她(?:当时|怎么说|的原话)/u.test(query))return null;
   const selected=[];
   for(const row of db.prepare("SELECT * FROM quote_sources WHERE owner=? AND kind='grant' AND uid=? AND discarded=0").all(owner,contact.uid)){
    const item=await proof(row);if(!item)continue;
    const {topic,subject,quote}=item.value;
    if(topic&&!query.includes(topic)||subject&&!query.includes(subject)||!topic&&!subject&&!askingForQuote)continue;
    if(!db.prepare('SELECT 1 FROM quote_sources WHERE source=? AND discarded=0').get(row.source))continue;
    selected.push({id:row.handle,recipient:s.participantId,quote});
   }
   if(selected.length!==1)return null;
   const [item]=selected;
   return db.prepare('SELECT 1 FROM quote_sources WHERE handle=? AND discarded=0').get(item.id)?item:null;
  },
  async list(){
   const items=[];
   for(const row of db.prepare("SELECT * FROM quote_sources WHERE kind='grant' AND discarded=0 ORDER BY rowid DESC").all()){
    const item=await proof(row);if(item)items.push({id:row.handle,name:row.name,uid:row.uid,quote:item.value.quote,words:item.words,source:row.source,...(item.basis?{basis:item.basis}:{})});
   }
   return items;
  },
  discard(handle){
   if(typeof handle!=='string'||!handle)throw Error('invalid_input');
   db.prepare("UPDATE quote_sources SET discarded=1 WHERE handle=? AND kind='grant'").run(handle);
   return {discarded:true};
  }
 };
}
