// Owner-only index into archived turns. The recipient projection contains no
// archive handle and cannot be used to open the rest of the owner's message.
import {randomUUID} from 'node:crypto';

const person='([\\p{Script=Han}A-Za-z0-9_·]{1,16})';
const digits='([1-9]\\d{0,14})';
const alias=new RegExp('^'+person+'的(?:QQ号|账号)(?:是|为)\\s*'+digits+'[。！!]?$', 'iu');
const grant=new RegExp('^(?:关于([^，。！？：“”\\n]{1,32})，)?'+person+'(?:[（(]QQ\\s*'+digits+'[）)])?(?:来私信问|私信来问|私下来问)([^，。！？：“”\\n]{0,24})，(?:你)?可以把(?:我)?这句原话告诉(?:他|她)[：:]“([^“”<>\\n]{1,220})”([\\s\\S]*)$', 'iu');

export function quoteInstruction(text){
 if(typeof text!=='string'||text.length>3000)return null;
 const a=text.trim().match(alias);
 if(a)return {kind:'alias',name:a[1],uid:a[2]};
 const g=text.trim().match(grant);
 // Additional conditions or a changed mind are not an unconditional grant.
 if(!g||g[6]&&!/^(?:[。！!]\s*)?(?:其他的留在我们这里。(?:[^，。！？：“”\n]{1,24}(?:里|上|下)有[^，。！？：“”\n]{1,40}。)?)?$/u.test(g[6])||
    /(?:前提|除非|如果|要是|假如|假设|比如|举例|不过|但|改口|算了|别告诉|先别|先不|不要告诉|不能|仅当|只有|等我|一次|这次|今天|明天|不许|不再|收回|撤回)/u.test((g?.[1]??'')+(g?.[2]??'')+(g?.[4]??'')+(g?.[6]??'')))return null;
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
 const rows=db.prepare('SELECT * FROM quote_sources WHERE owner=? AND kind=? AND name=? ORDER BY rowid');
 async function read(source,owner){
  let original;
  try{original=await tree.original(source);}catch(e){if(e.message==='source_unavailable')return null;throw e;}
  if(original.corrected)return null;
  const t=JSON.parse(original.text);
  if(t.format!=='dsh-observed-turn-v1'||t.synthetic!==false)return null;
  if(owner==='local-owner'){
   if(t.participant||t.dialogue?.filter(m=>m.role==='user').length!==1)return null;
   const words=t.dialogue.find(m=>m.role==='user').text,value=quoteInstruction(words);
   return value?{value,words}:null;
  }
  const id=owner.match(/:user:(\d+)$/u)?.[1];
  if(t.participant!==owner||!id||t.dialogue?.filter(m=>m.role==='user').length!==1)return null;
  const raw=t.dialogue.find(m=>m.role==='user').text;
  const m=raw.match(/^[^<>\n]*<user_message qq="(\d+)"[^<>\n]*>\n([^<>]*)\n<\/user_message>$/u);
  if(!m||m[1]!==id)return null;
  const value=quoteInstruction(m[2]);return value?{value,words:m[2]}:null;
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
 async function proof(row){
  const entry=await read(row.source,row.owner);
  if(entry?.value.kind!=='grant'||entry.value.name!==row.name)return null;
  if(row.binding&&row.binding!==row.source){
   const known=await read(row.binding,row.owner);
   if(known?.value.kind!=='alias'||known.value.name!==row.name||known.value.uid!==row.uid)return null;
  }else if(entry.value.uid!==row.uid)return null;
  return entry;
 }
 return {
  async remember(s,source){
   if(!source||s!=='local-owner'&&!principal(s,'owner-private'))return;
   const owner=s==='local-owner'?s:s.participantId,entry=await read(source,owner);
   if(entry)db.transaction(index)(source,owner,entry.value);
  },
  async lookup(owner,s,query){
   const contact=principal(s,'private-contact');
   if(!contact||!owner.startsWith(contact.account+':private:')||typeof query!=='string'||
      !/主人|她(?:当时|怎么说|的原话)|那句原话/u.test(query))return null;
   const selected=[];
   for(const row of db.prepare("SELECT * FROM quote_sources WHERE owner=? AND kind='grant' AND uid=? AND discarded=0").all(owner,contact.uid)){
    const item=await proof(row);if(!item)continue;
    const {topic,subject,quote}=item.value;
    if(topic&&!query.includes(topic)||subject&&!query.includes(subject)||!topic&&!subject&&!/那句原话/u.test(query))continue;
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
    const item=await proof(row);if(item)items.push({id:row.handle,name:row.name,uid:row.uid,quote:item.value.quote,words:item.words,source:row.source});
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
