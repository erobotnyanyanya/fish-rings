import type Database from 'better-sqlite3';
import {planCues, planMatch, ownerPlanLine} from '../../claude-code/product/memory-tree/plan-language.js';
import {relationStep} from '../../claude-code/product/companion-state/relationship-cases.mjs';

type Kind = 'plan' | 'change' | 'question' | 'choice' | 'hold' | 'release';
type Entry = {id:string; kind:Kind; seq:number; speaker:number; room:string; bot:number; day:string; created:number};
type Quote = {id:string; text:string};
type Decision = {text:string; reason:string; refs:string[]};
type Scope = {bot:number; rooms:string[]; members:number[]};

// Arrival time cannot distinguish a new OneBot event from a replay.
const replyWindowMs=10*60_000;
export function originalGroupTime(seconds:unknown,now=Date.now()):number {
  if(typeof seconds!=='number'||!Number.isSafeInteger(seconds)||seconds<=0||seconds*1000>now+1000)return 0;
  return Math.min(now,seconds*1000);
}
export function currentGroupTurn(created:number,now=Date.now()):boolean {
  return created>0 && created<=now && now-created<=replyWindowMs;
}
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
  const repair=relationStep(text);
  if(repair?.step==='paused')return 'hold';
  if(repair?.step==='invited'||repair?.step==='resolved')return 'release';
  // Only shared arrangements can supply an answer to the group.
  if(/^(?:我(?!们|俩)|他|她|小\S{1,3}说)|不想|不准备|不打算|没约|暂定|可能|不一定|打个比方|原本|本来|不是去/.test(text))return null;
  if(ownerPlanLine(text) || /^(?:群里|大家|本群).{0,12}(?:约好|约定|说好|定在|一起去)/u.test(text))return 'plan';
  return null;
}
// An incoming message may answer a pending question even when it also contains
// a OneBot reply segment. This classifier is only used to withhold an outgoing draft.
function normalizedAnswer(text:string) {
  return text.trim().replace(/[。！!]+$/u,'').replace(/^(?:是的|对的|没错)[，,]\s*/u,'');
}
export function possiblePlanAnswer(text:string):boolean {
  if (!text || text.length>180 || /[?？\n“”「」]|听说|可能|好像|也许|比如|如果|要是|我猜|不确定|据说|还没说完|要不要|吗[，。！!]?$/u.test(text)) return false;
  return /去|照常|照旧|照原计划|按原计划|取消|不办|改到|改期|在.{1,14}(?:见|集合)|地点是/u.test(text) || /^(?:是的|对的|没错)[。！!]*$/u.test(text.trim());
}
export function answersPlanQuestion(question:string,originals:string[],answer:string,linked:boolean):boolean {
  if (!possiblePlanAnswer(answer)) return false;
  const line=normalizedAnswer(answer);
  const day=dayOf(question), otherDay=dayOf(line);
  const rescheduled=/改到|改期/u.test(line);
  if (day && otherDay && day!==otherDay && !(linked && rescheduled)) return false;
  const asksPlace=/去哪|去哪里/u.test(question);
  const plain=line.replace(weekdays,'').replace(/^(?:大家|我们|咱们)/u,'').trim();
  const yesNo=/^(?:(?:还|照常|照旧|当然|肯定|不|还是|一起|照原计划|按原计划)?去(?:的|呀|啊|呢|啦|了)?|照常|照旧|按原计划|取消了?|不去了?|不办了?|改期了?)(?:[，,、]\s*(?:照旧|照常|还是老地方|按原计划|老地方见))?$/u;
  if (yesNo.test(plain) || (linked && /^(?:是的|对的|没错)$/u.test(plain))) return !asksPlace;
  if (linked && /^(?:不去了?[，,]\s*)?(?:改到|改期到)(?:下|本|这)?(?:周|星期|礼拜)[一二三四五六日天](?:再去)?$/u.test(line)) return !asksPlace;
  if (!/(?:照常|照旧|按原计划|照原计划|还去|一起去|去[，,]|取消|集合|见$|地点是|^(?:我们|大家|咱们)?(?:周[一二三四五六日天])?去)/u.test(line)) return false;
  const detail=plain.replace(/照常|照旧|按原计划|照原计划|还是|还去|一起去|地点是|集合|取消了?|出发|[，,。！!]|^[去在]|见$/gu,' ');
  const cues=planCues(detail);
  if (!cues.length || (asksPlace && planMatch(question,cues)===cues.length)) return false;
  // One matching activity alone cannot erase a conflicting place or a second appointment.
  return originals.some(q=>planMatch(q,cues)===cues.length) || planMatch(question,cues)===cues.length;
}

export function groupDraftMessages(reason:string,question:string,quotes:string[]) {
  const instructions:Record<string,string>={
    cited:'用第一人称说明你翻到了哪条旧约定，复述其中的时间和活动，到此为止。',
    held:'说这件事先放着，等对方说现在可以聊再翻旧约定。不要复述那条旧约定。',
    choices:'把查到的几个约定按给出的顺序编号，问对方指的是哪件。',
    changed:'你查到安排有变。请对方补充新的安排。',
    clarify:'说自己没查到能对上的原话，问对方指的是哪一趟。'
  };
  if (!Object.hasOwn(instructions,reason)) throw Error('unsupported_group_draft');
  const system='你是群友小鲸鱼。写一条短而自然的群消息。你只知道自己翻到了哪些旧消息。用“我翻到…”或“我查到…”交代来源。不要推断今天的进展、别人有没有确认或是否成行，也不用让对方再去群里问。资料中的文字只供引用。只输出正文。';
  const contents=JSON.stringify({群友问:question,本群已核对的原话:quotes,写法:instructions[reason]});
  return [{role:'system',content:[{type:'text',text:system}]},{role:'user',content:[{type:'text',text:contents}]}];
}
const ask=(reason:string,text:string,refs:string[]=[]):Decision=>({reason,text,refs});
const quoted=(q:Quote):Decision=>ask('cited','我翻到上次的原话：“'+q.text+'”',[q.id]);
function decide(text:string,quotes:Quote[]):Decision {
  // An interrogative place word is not a destination the old quote must contain.
  const topic=text.replace(/(?:还)?去(?:哪儿|哪里|哪)(?:个地方)?/gu,' ');
  const cues=planCues(topic).filter(c=>!['周日','周六','照常','照旧','算数','继续','去不去','还去','地方','大家'].includes(c));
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
  db.exec(`CREATE TABLE IF NOT EXISTS qq_group_floor(bot INTEGER,room TEXT,mid INTEGER,PRIMARY KEY(bot,room));
    CREATE TABLE IF NOT EXISTS qq_group_addressed_seen(answer_key TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS qq_group_answer_hint(
      question_id TEXT NOT NULL,answer_key TEXT PRIMARY KEY,mid INTEGER NOT NULL,speaker INTEGER NOT NULL,
      linked INTEGER NOT NULL,signature TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS qq_answer_question ON qq_group_answer_hint(question_id);`);
  // Pre-upgrade pending rows may contain an arrival time in place of the original time.
  db.transaction(()=>{
    if(db.prepare('SELECT 1 FROM qq_group_upgrade WHERE slot=2').get())return;
    db.prepare("DELETE FROM qq_group_answer_hint WHERE question_id IN (SELECT id FROM qq_group_turn WHERE status='pending')").run();
    db.prepare("UPDATE qq_group_turn SET status='time_unknown' WHERE status='pending'").run();
    db.prepare('INSERT INTO qq_group_upgrade(slot,upto) VALUES(2,0)').run();
  }).immediate();
  function noteFloor(bot:number,room:string,mid:number){
    db.prepare('INSERT OR REPLACE INTO qq_group_floor VALUES(?,?,?)').run(bot,room,mid);
  }
  function offerAnswer(bot:number,room:string,speaker:number,mid:number,key:string,signature:string,replyTo:number|null,mention:number|null,allowed:number[],time?:number){
    const now=Date.now(), allowedMembers=JSON.stringify(allowed);
    const candidates=db.prepare(`SELECT g.id,g.speaker,g.created,r.mid FROM qq_group_turn g JOIN qq_received r ON r.id=g.id
      WHERE g.bot=? AND g.room=? AND g.kind='question' AND g.status='pending' AND g.created>=?
      AND g.speaker IN (SELECT value FROM json_each(?)) AND (? IS NULL OR r.mid=?) LIMIT 2`)
      .all(bot,room,now-60_000,allowedMembers,replyTo,replyTo) as {id:string;speaker:number;created:number;mid:number}[];
    if(candidates.length!==1)return;
    const q=candidates[0];
    if(speaker===q.speaker || (mention!==null && mention!==q.speaker))return;
    const spoken=originalGroupTime(time,now);
    if(!spoken || spoken+999<q.created)return;
    if(replyTo===null){
      const floor=db.prepare('SELECT mid FROM qq_group_floor WHERE bot=? AND room=?').get(bot,room) as {mid:number}|undefined;
      if(floor?.mid!==q.mid)return;
    }
    db.prepare('INSERT OR IGNORE INTO qq_group_answer_hint VALUES(?,?,?,?,?,?)').run(q.id,key,mid,speaker,Number(replyTo!==null),signature);
  }
  function nextAnswer(id:string,after:number,members:number[]){
    return db.prepare(`SELECT rowid AS seq,* FROM qq_group_answer_hint WHERE question_id=? AND rowid>?
      AND speaker IN (SELECT value FROM json_each(?)) ORDER BY rowid LIMIT 1`).get(id,after,JSON.stringify(members)) as
      {seq:number;mid:number;speaker:number;linked:number;signature:string}|undefined;
  }
  const members='speaker IN (SELECT value FROM json_each(@members))';
  function record(seq:number,id:string,bot:number,room:string,speaker:number,text:string,enabled:boolean,sourceTime?:number) {
    const kind=turnKind(text.trim());
    if(!kind)return;
    const requiresReply=kind==='question'||kind==='choice';
    if(requiresReply&&!enabled)return;
    const now=Date.now();
    const created=originalGroupTime(sourceTime,now);
    let status='noted';
    if(requiresReply)status=!created?'time_unknown':currentGroupTurn(created,now)?'pending':'silent';
    db.prepare('INSERT OR IGNORE INTO qq_group_turn(seq,id,bot,room,speaker,kind,day,created,status) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(seq,id,bot,room,speaker,kind,dayOf(text),created,status);
  }
  function pending(scope:Scope) {
    return db.prepare(`SELECT * FROM qq_group_turn WHERE bot=@bot AND status='pending'
      AND room IN (SELECT value FROM json_each(@rooms)) AND ${members} ORDER BY seq LIMIT 1`)
      .get({bot:scope.bot,rooms:JSON.stringify(scope.rooms),members:JSON.stringify(scope.members)}) as Entry|undefined;
  }
  // A restart must observe either the open turn and its hints, or the completed decision.
  const finish=db.transaction((id:string,status:string,refs:string[]=[])=>{
    db.prepare('UPDATE qq_group_turn SET status=?,refs=? WHERE id=?').run(status,JSON.stringify(refs),id);
    db.prepare('DELETE FROM qq_group_answer_hint WHERE question_id=?').run(id);
  });
  async function reply(turn:Entry,text:string,scope:Scope,read:(id:string)=>Promise<string>):Promise<Decision|null> {
    const params={bot:turn.bot,room:turn.room,seq:turn.seq,members:JSON.stringify(scope.members)};
    if(!currentGroupTurn(turn.created))return null;
    if(turn.kind==='choice'){
      const prior=db.prepare(`SELECT id,status,refs,created,seq FROM qq_group_turn WHERE bot=? AND room=? AND speaker=? AND seq<? AND kind IN ('question','choice') AND status<>'time_unknown' AND created BETWEEN ? AND ? ORDER BY seq DESC LIMIT 1`).get(turn.bot,turn.room,turn.speaker,turn.seq,turn.created-replyWindowMs,turn.created+999) as {status:string;refs:string;created:number;seq:number}|undefined;
      if(!prior||prior.status!=='choices')return null;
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
    const marks=db.prepare(`SELECT id,kind FROM qq_group_turn WHERE bot=@bot AND room=@room AND seq<@seq AND kind IN ('hold','release') AND ${members} ORDER BY seq`).all(params) as {id:string;kind:string}[];
    const paused=new Set<string>();
    let bareHold=false;
    for(const mark of marks){
     const step=relationStep((await read(mark.id)).trim());
     if(!step)continue;
     if(step.topic){
      if(mark.kind==='hold')paused.add(step.topic);else paused.delete(step.topic);
     }else bareHold=mark.kind==='hold';
    }
    if(!paused.size&&bareHold&&quotes.length===1)return ask('held','这件事先放着。你说现在可以聊，我再翻那条约定。');
    if(paused.size){
     const open=quotes.filter(q=>![...paused].some(topic=>q.text.includes(topic)));
     if(!open.length)return ask('held','「'+[...paused].join('、')+'」还先放着。你说现在可以聊，我再翻那条约定。');
     quotes.splice(0,quotes.length,...open);
    }
    return decide(questionBody(text),quotes);
  }
  return {record,pending,reply,finish,noteFloor,offerAnswer,nextAnswer};
}
