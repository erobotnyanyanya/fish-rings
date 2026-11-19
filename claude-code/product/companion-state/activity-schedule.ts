import type Database from 'better-sqlite3';

const DAY = 86400000;
export const calendarDay = (time:number) => Math.floor((time + 8*3600000) / DAY);
export const dayLabel = (day:number) => new Date(day*DAY).toISOString().slice(0,10);

type Ranked = {id:string; level:number; why:string};
export function scheduledOrder<T extends Ranked>(items:T[], created:Map<string,number>, today:number) {
  function wait(item:T) {
    const since=created.get(item.id);
    return item.level>0 && since!==undefined ? Math.max(0,today-calendarDay(since)) : 0;
  }
  // At the start of the third waiting day, reserve a turn for the oldest eligible suggestion.
  return [...items].sort((a,b)=>Math.max(0,wait(b)-2)-Math.max(0,wait(a)-2))
    .map(item=>wait(item)>=3 ? {...item,why:'这张卡已经等了至少三天，先给这个兴趣留一天。'+item.why} : item);
}
export function appointmentDay(value:unknown,today:number):number {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw Error('activity_date_invalid');
  const day=Date.parse(value+'T00:00:00Z')/DAY;
  if(!Number.isSafeInteger(day)||dayLabel(day)!==value||day<today)throw Error('activity_date_invalid');
  return day;
}

type Entry = {id:string; day:number|null; state:'scheduled'|'waiting'|'held'; why:string; hash:string; fixedDay?:number};
export function assignDays(items:(Ranked & {hash:string})[], today:number, used:boolean, dates:ReadonlyMap<string,number>=new Map()):Entry[] {
  let next=today+Number(used);
  const reserved=new Set<number>();
  const fixed=new Map<string,number>();
  for(const {id,level} of items){
    const day=dates.get(id);
    if(level>0&&day!==undefined&&day>=next&&!reserved.has(day)){
      reserved.add(day);
      fixed.set(id,day);
    }
  }
  return items.map(({id,level,why,hash})=>{
    if(level===0)return {id,day:null,state:'held',why,hash};
    const day=fixed.get(id);
    if(day!==undefined)return {id,day,state:'scheduled',why:'你把这张卡约在 '+dayLabel(day)+'。',hash,fixedDay:day};
    const requested=dates.get(id);
    if(requested!==undefined&&requested>=today)return {id,day:null,state:'waiting',why:'约定当天的位置已被占用，等你另选日期。',hash};
    if(requested!==undefined)why='约定日期已过，重新找一个空档。'+why;
    while(reserved.has(next))next++;
    if(next>=today+7)return {id,day:null,state:'waiting',why,hash};
    return {id,day:next++,state:'scheduled',why,hash};
  });
}
type Revision={seq:number; at:number; body:string};
type Move={seq:number;at:number;previous:number|null;data:string};
type Change={from:Entry|null;to:Entry|null;cause:string|null;reason:string;status:string|null};
function changes(old:Entry[], next:Entry[], today:number, used:boolean, status:(id:string)=>string|null) {
  const prior=new Map(old.map((e,i)=>[e.id,i])), now=new Map(next.map((e,i)=>[e.id,i]));
  const result=new Map<string,Change>();
  for(const id of new Set([...prior.keys(),...now.keys()])) {
    const p=prior.get(id)??-1, n=now.get(id)??-1;
    const from=old[p]??null, to=next[n]??null;
    if(from&&to&&from.day===to.day&&from.state===to.state&&from.hash===to.hash&&from.why===to.why)continue;
    let cause:string|null=null, reason:string, ended:string|null=null;
    if(!to){ended=status(id);reason='这张卡已退出待办日程。';}
    else if(!from)reason='首次排入日程。'+to.why;
    else if(to.fixedDay!==undefined)reason=to.why;
    else if(from.fixedDay!==undefined&&to.state==='scheduled')reason='原来的固定日期已释放。'+to.why;
    else if(to.state==='held'||to.hash!==from.hash)reason=to.why;
    else if(from.day!==null&&from.day<today&&to.day!==from.day)reason='原定日期已过，按当前空档重新排。';
    else {
      const advanced = next.slice(0,n).find(e=>(prior.get(e.id)??Infinity)>=p);
      const cleared = old.slice(0,p).find(e=>(now.get(e.id)??Infinity)>=n);
      if (advanced) {
        cause=advanced.id;
        reason='另一件事优先，这张卡往后排。';
      } else if (cleared) {
        cause=cleared.id;
        if(!now.has(cause)) ended=status(cause);
        reason='前面的安排有变，这张卡可以提前。';
      } else {
        reason=used&&to.day!==null&&to.day>today?'今天的日程已开始执行，从下一个空档安排。':to.why;
      }
    }
    result.set(id,{from,to,cause,reason,status:ended});
  }
  return result;
}

export function openActivitySchedule(db:Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS companion_schedules(seq INTEGER PRIMARY KEY,scope TEXT NOT NULL,at INTEGER NOT NULL,body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS companion_schedule_scope ON companion_schedules(scope,seq);
    CREATE TABLE IF NOT EXISTS companion_schedule_changes(seq INTEGER NOT NULL,scope TEXT NOT NULL,job TEXT NOT NULL,previous INTEGER,data TEXT NOT NULL,PRIMARY KEY(seq,job));
    CREATE INDEX IF NOT EXISTS companion_schedule_job ON companion_schedule_changes(scope,job,seq);
    CREATE TABLE IF NOT EXISTS companion_schedule_starts(scope TEXT NOT NULL,day INTEGER NOT NULL,job TEXT NOT NULL,PRIMARY KEY(scope,day));`);
  const latest=(scope:string)=>db.prepare('SELECT seq,at,body FROM companion_schedules WHERE scope=? ORDER BY seq DESC LIMIT 1').get(scope) as Revision|undefined;
  return {
    used:(scope:string,day:number)=>!!db.prepare('SELECT 1 FROM companion_schedule_starts WHERE scope=? AND day=?').get(scope,day),
    started(scope:string,id:string,day:number){
      const last=latest(scope);
      if(last&&(JSON.parse(last.body) as Entry[]).some(e=>e.id===id&&e.day===day))
        db.prepare('INSERT OR IGNORE INTO companion_schedule_starts VALUES(?,?,?)').run(scope,day,id);
    },
    save:db.transaction((scope:string,at:number,entries:Entry[],used:boolean,status:(id:string)=>string|null)=>{
      const previous=latest(scope),body=JSON.stringify(entries);
      if(previous?.body===body||(!previous&&!entries.length))return;
      const diff=changes(previous?JSON.parse(previous.body):[],entries,calendarDay(at),used,status);
      const seq=db.prepare('INSERT INTO companion_schedules(scope,at,body) VALUES(?,?,?)').run(scope,at,body).lastInsertRowid;
      const write=db.prepare('INSERT INTO companion_schedule_changes VALUES(?,?,?,?,?)');
      for(const [job,move] of diff)write.run(seq,scope,job,previous?.seq??null,JSON.stringify(move));
    }),
    history:(scope:string,id:string)=>db.prepare(`SELECT c.seq,s.at,c.previous,c.data FROM companion_schedule_changes c
      JOIN companion_schedules s ON s.seq=c.seq WHERE c.scope=? AND c.job=? ORDER BY c.seq DESC LIMIT 12`).all(scope,id) as Move[],
    entries:(scope:string,seq:number):Entry[]=>{
      const v=db.prepare('SELECT body FROM companion_schedules WHERE scope=? AND seq=?').get(scope,seq) as {body:string}|undefined;
      return v?JSON.parse(v.body):[];
    },
  };
}
