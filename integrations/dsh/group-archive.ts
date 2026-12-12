import type Database from 'better-sqlite3';

// Separate from the general memory tree. A group quote never becomes an
// owner profile, a diary source or a candidate for a different audience.
type Quote = {messageId:string; userId:string; sender?:string; plain:string; time:number; isSelf:boolean};
export function groupArchive(db:Database.Database) {
  db.exec('CREATE TABLE IF NOT EXISTS qq_group_quotes(space TEXT NOT NULL,room TEXT NOT NULL,mid TEXT NOT NULL,uid TEXT NOT NULL,sender TEXT NOT NULL,at INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(space,room,mid)); CREATE INDEX IF NOT EXISTS qq_group_quotes_at ON qq_group_quotes(space,room,at DESC)');
  // Old rows always came from other members, regardless of their nickname.
  if(!db.prepare("SELECT 1 FROM pragma_table_info('qq_group_quotes') WHERE name='sent_by_bot'").get()){
    db.exec('ALTER TABLE qq_group_quotes ADD COLUMN sent_by_bot INTEGER NOT NULL DEFAULT 0');
  }
  const insert=db.prepare('INSERT OR IGNORE INTO qq_group_quotes(space,room,mid,uid,sender,at,body,sent_by_bot) VALUES(?,?,?,?,?,?,?,?)');
  const search=db.prepare(`SELECT mid AS 消息编号,uid AS 发言人编号,sender AS 发言人,at AS 时间,body AS 原话,
    CASE sent_by_bot WHEN 1 THEN '小鲸鱼已发送' ELSE '群成员' END AS 来源
    FROM qq_group_quotes WHERE space=? AND room=? AND instr(body,?)>0 ORDER BY at DESC,rowid DESC LIMIT 9 OFFSET ?`);
  const save=db.transaction((space:string,room:string,rows:Quote[],self:boolean)=>{
    let saved=0;
    for(const r of rows){
      // The bridge truncates plain at 200. Do not turn a clipped sentence into a quote.
      if(!r||r.isSelf!==self||!/^[-]?[1-9]\d{0,19}$/.test(String(r.messageId))||
         !/^[1-9]\d{0,15}$/.test(String(r.userId))||!Number.isSafeInteger(r.time)||r.time<=0||
         typeof r.plain!=='string'||!r.plain.trim()||r.plain.length>=200)continue;
      saved+=insert.run(space,room,String(r.messageId),String(r.userId),
        typeof r.sender==='string'?r.sender.slice(0,64):'',r.time,r.plain,self?1:0).changes;
    }
    return saved;
  });
  function find(space:string,room:string,query:string,page=1){
    if(typeof query!=='string'||!query.trim()||query.length>100||!Number.isSafeInteger(page)||page<1||page>10000)throw Error('qq_group_query');
    const matches=search.all(space,room,query.trim(),(page-1)*8);
    return {页码:page,还有更多:matches.length>8,摘录:matches.slice(0,8)};
  }
  return {
    write:(space:string,room:string,rows:Quote[])=>save(space,room,rows,false),
    writeConfirmedReply:(space:string,room:string,rows:Quote[])=>save(space,room,rows,true),
    find
  };
}

export function groupNames(config:unknown){
  if(!config||typeof config!=='object'||Array.isArray(config))throw Error('qq_group_config');
  const names=new Map<string,string>();
  for(const [id,name] of Object.entries(config)){
    if(!/^[1-9]\d{4,14}$/.test(id)||typeof name!=='string'||!/^[\p{L}\p{N}_-]{1,23}群$/u.test(name)||
       [...names.values()].some(existing=>existing.includes(name)||name.includes(existing)))throw Error('qq_group_config');
    names.set('group:'+id,name);
  }
  return names;
}

// Only the latest verified owner utterance can select a group, never model arguments.
export function namedGroup(words:string,groups:Map<string,string>){
  if(!words||words.length>=200||/别查|不用查|不要查|不查|禁止|别翻|不要翻|不用翻|别搜|不要搜|转述|转发|引用|[「」“”"<>]/u.test(words))return;
  if(!/(?:查|搜|翻|找|回忆|说过|聊过|说了|约好|提过|谁说|记得|原话|群里|群中|群的)/u.test(words))return;
  const hits=new Set<string>();
  for(const [room,name] of groups){
    const at=words.indexOf(name);
    if(at<0)continue;
    const before=words.slice(0,at).trimEnd();
    if(before&&!/(?:查|查下|查一下|找|找下|找找|翻|翻翻|搜|搜搜|看|看看|记得|说到|在|问|问问|去|从|回忆|关于|[，。！？、：:])$/u.test(before))return;
    hits.add(room);
  }
  for(const m of words.matchAll(/(?:群(?:号)?[：:\s]*([1-9]\d{4,14})(?!\d)|(?<!\d)([1-9]\d{4,14})\s*群)/gu))hits.add('group:'+(m[1]??m[2]));
  if(hits.size===1){const [room]=hits;return groups.has(room)?room:undefined;}
}
