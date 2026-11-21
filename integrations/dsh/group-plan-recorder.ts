import type Database from 'better-sqlite3';
import {planCues, planMatch, ownerPlanLine} from '../../claude-code/product/memory-tree/plan-language.js';

type Kind = 'plan' | 'change' | 'question' | 'choice';
type Entry = {id:string; kind:Kind; seq:number; speaker:number; room:string; bot:number; day:string; created:number};
type Quote = {id:string; text:string};
type Decision = {text:string; reason:string; refs:string[]};
type Scope = {bot:number; rooms:string[]; members:number[]};

const weekdays = /(?:(?:本|这|下下|下|上)?(?:周|星期|礼拜))[一二三四五六日天]/gu;
function dayOf(text:string) {
  const matches=text.match(weekdays)??[];
  if(matches.length!==1)return '';
  return matches[0].replace(/星期|礼拜/,'周').replace('天','日').replace(/^[这本]/,'');
}
// Spoken names have no OneBot @ segment. Only unwrap our own vocative;
// a question handed to another speaker must never reach plan matching.
function questionBody(text:string):string {
  const body = text.trim()
    .replace(/^小鲸鱼[，,、！!\s]+/u, '')
    .replace(/[，,、]\s*小鲸鱼\s*([？?！!。]?)$/u, '$1');
  if (/[？?]\s*[^？?\s]/u.test(body)) return '';
  if (/(?:[吗么呢]|去不去)[，,、]\s*[^，,、？?。！!]+[？?。！!]?$/u.test(body)) return '';
  return body;
}
function turnKind(text:string):Kind|null {
  if(!text || text.length>340 || /[\n\r@「」“”]|转述|转发|听说|比如|例如|他说|她说|他们|她们|问问|别回复|别回我|没问你|不是问你|别插话|先听我说/.test(text))return null;
  if(/^(?:我说的是|我是说|就是|选)?第?[一二三四五六七八九123456789](?:个|条|件)[。！!\s]*$/.test(text))return 'choice';
  const question = questionBody(text);
  if(/^(?!.*(?:如果|要是|的话|晚点聊|我还没说完|你先听))(?=(?:我们|咱们|大家|那|对了|所以|上次|之前|约的|那个|这次|原来|定的|还是|周|星期|礼拜|本周|这周|下周|明天|后天|还去|还按|还要|还照|还约|说好)).{0,65}(?:还(?:去|要去|一起去|按|照|约|算数|继续)|照旧|照常|说好的是|还记得|去不去|去吗|去么|去哪|去哪里|还打|还拍|还看|还骑|还开)/u.test(question) && /[?？]|[吗么呢呀啊][。！!\s]*$|去不去/u.test(question))return 'question';
  if(/[?？]|也许|要不要|如果|要是|可能/.test(text))return null;
  if(/取消|改到|挪到|推迟|延期|改期|改成|改为|暂缓|先不去|不去了|别去了|作废|另约/.test(text))return 'change';
  // Only shared arrangements can supply an answer to the group.
  if(/^(?:我(?!们|俩)|他|她|小\S{1,3}说)|不想|不准备|不打算|没约|暂定|可能|不一定|打个比方|原本|本来|不是去/.test(text))return null;
  if(ownerPlanLine(text) || /^(?:群里|大家|本群).{0,12}(?:约好|约定|说好|定在|一起去)/u.test(text))return 'plan';
  return null;
}
const ask=(reason:string,text:string,refs:string[]=[]):Decision=>({reason,text,refs});
const quoted=(q:Quote):Decision=>ask('cited','群里上次约的是：“'+q.text+'”',[q.id]);
function decide(text:string,quotes:Quote[]):Decision {
  const cues=planCues(text).filter(c=>!['周日','周六','照常','照旧','算数','继续','去不去','还去','地方','大家'].includes(c));
  // A different place or activity should lead to a question, even if only one plan has that date.
  let possible=quotes;
  if(cues.length)possible=possible.filter(q=>planMatch(q.text,cues)===cues.length);
  const unique=possible.filter((q,i)=>possible.findIndex(x=>x.text===q.text)===i);
  if(unique.length===1)return quoted(unique[0]);
  if(unique.length>=2&&unique.length<=3)return ask('choices','你指哪一个约定？'+unique.map((q,i)=>(i+1)+'：“'+q.text+'”').join('；')+'。可以回“第一个”或对应编号。',unique.map(q=>q.id));
  return ask('clarify',unique.length?'这几件事我分不清。你指的是去哪儿，或做什么？':'这个群里我没找到能对上的约定。你说的是去哪儿，或做什么？');
}

export function groupPlanRecorder(db:Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS qq_group_turn(
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, bot INTEGER NOT NULL, room TEXT NOT NULL,
    speaker INTEGER NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL, created INTEGER NOT NULL,
    status TEXT NOT NULL, refs TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS qq_group_history ON qq_group_turn(bot,room,kind,seq);
    CREATE INDEX IF NOT EXISTS qq_group_pending ON qq_group_turn(bot,status,seq);`);
  db.exec(`CREATE TABLE IF NOT EXISTS qq_group_upgrade(slot INTEGER PRIMARY KEY, upto INTEGER NOT NULL);
    INSERT OR IGNORE INTO qq_group_upgrade VALUES(1,(SELECT COALESCE(MAX(rowid),0) FROM qq_received));`);
  const members='speaker IN (SELECT value FROM json_each(@members))';
  function record(seq:number,id:string,bot:number,room:string,speaker:number,text:string,enabled:boolean,sourceTime?:number) {
    const kind=turnKind(text.trim());
    if(!kind)return;
    const requiresReply=kind==='question'||kind==='choice';
    if(requiresReply&&!enabled)return;
    const now=Date.now();
    const created=typeof sourceTime==='number'&&Number.isSafeInteger(sourceTime)&&sourceTime>0?Math.min(now,sourceTime*1000):now;
    db.prepare('INSERT OR IGNORE INTO qq_group_turn(seq,id,bot,room,speaker,kind,day,created,status) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(seq,id,bot,room,speaker,kind,dayOf(text),created,requiresReply?'pending':'noted');
  }
  function pending(scope:Scope) {
    return db.prepare(`SELECT * FROM qq_group_turn WHERE bot=@bot AND status='pending'
      AND room IN (SELECT value FROM json_each(@rooms)) AND ${members} ORDER BY seq LIMIT 1`)
      .get({bot:scope.bot,rooms:JSON.stringify(scope.rooms),members:JSON.stringify(scope.members)}) as Entry|undefined;
  }
  function finish(id:string,status:string,refs:string[]=[]){
    db.prepare('UPDATE qq_group_turn SET status=?,refs=? WHERE id=?').run(status,JSON.stringify(refs),id);
  }
  async function reply(turn:Entry,text:string,scope:Scope,read:(id:string)=>Promise<string>):Promise<Decision|null> {
    const params={bot:turn.bot,room:turn.room,seq:turn.seq,members:JSON.stringify(scope.members)};
    if(Date.now()-turn.created>10*60_000)return null;
    if(turn.kind==='choice'){
      const prior=db.prepare(`SELECT id,status,refs,created,seq FROM qq_group_turn WHERE bot=? AND room=? AND speaker=? AND seq<? AND kind IN ('question','choice') ORDER BY seq DESC LIMIT 1`).get(turn.bot,turn.room,turn.speaker,turn.seq) as {status:string;refs:string;created:number;seq:number}|undefined;
      if(!prior||prior.status!=='choices'||turn.created-prior.created>10*60_000)return null;
      const n=text.match(/[一二三四五六七八九123456789]/u)?.[0];
      const index=n?('一二三四五六七八九'.includes(n)?'一二三四五六七八九'.indexOf(n):Number(n)-1):-1;
      const id=(JSON.parse(prior.refs) as string[])[index];
      const changed=db.prepare(`SELECT 1 FROM qq_group_turn WHERE bot=@bot AND room=@room AND kind='change' AND seq BETWEEN @start AND @seq AND ${members} LIMIT 1`).get({...params,start:prior.seq});
      if(!id||changed)return ask('clarify','这次还没核准，你能再说一下具体的安排吗？');
      return quoted({id,text:await read(id)});
    }
    // Pre-upgrade receipts contain identity and a checksum only. Read their original messages
    // from the bridge, under today's permissions, without copying message bodies into SQLite.
    const legacy=db.prepare(`SELECT rowid AS seq,id,speaker FROM qq_received
      WHERE bot=@bot AND room=@room AND rowid<@seq AND rowid<=(SELECT upto FROM qq_group_upgrade WHERE slot=1)
      AND ${members} ORDER BY rowid DESC LIMIT 16`).all(params) as Pick<Entry,'seq'|'id'|'speaker'>[];
    for(const old of legacy){
      if(db.prepare('SELECT 1 FROM qq_group_turn WHERE id=?').get(old.id))continue;
      const original=await read(old.id),role=turnKind(original.trim());
      const kind=role==='plan'||role==='change'?role:'ignored';
      db.prepare('INSERT OR IGNORE INTO qq_group_turn(seq,id,bot,room,speaker,kind,day,created,status) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(old.seq,old.id,turn.bot,turn.room,old.speaker,kind,dayOf(original),0,'noted');
    }
    const history=db.prepare(`SELECT id,kind,day FROM qq_group_turn WHERE bot=@bot AND room=@room AND seq<@seq AND kind IN ('plan','change') AND ${members}
      AND (kind='change' OR @day='' OR day='' OR day=@day OR (substr(@day,1,1)='周' AND substr(day,-2)=@day)) ORDER BY seq DESC LIMIT 9`).all({...params,day:turn.day}) as Pick<Entry,'id'|'kind'|'day'>[];
    const change=history.findIndex(row=>row.kind==='change');
    if(change===0)return ask('changed','群里提过安排有变，我还没核准现在的约定。最后定的是哪天、去哪儿？');
    const active=change<0?history:history.slice(0,change);
    if(active.length>8)return ask('clarify','群里的约定有点多。你能说下地点或要做什么吗？');
    const quotes:Quote[]=[];
    for(const item of active){
      if(turn.day && !item.day)return ask('clarify','群里还有没说清日期的约定。你指的是去哪儿，或做什么？');
      quotes.push({id:item.id,text:await read(item.id)});
    }
    return decide(questionBody(text),quotes);
  }
  return {record,pending,reply,finish};
}
