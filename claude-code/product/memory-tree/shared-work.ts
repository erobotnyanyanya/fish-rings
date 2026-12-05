import type Database from 'better-sqlite3';
import {randomUUID} from 'node:crypto';

type Kind='chat'|'speech'|'learning'|'exploration'|'maintenance'|'activity'|'evaluation';
export function sharedWork(db:Database.Database,chatBusy:()=>boolean,clock=Date.now){
 db.exec(`CREATE TABLE IF NOT EXISTS work_budget(slot INTEGER PRIMARY KEY,cap INTEGER);
  CREATE TABLE IF NOT EXISTS work_admissions(id TEXT PRIMARY KEY,day TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS work_turns(admission TEXT NOT NULL,turn TEXT NOT NULL,PRIMARY KEY(admission,turn));
  CREATE INDEX IF NOT EXISTS work_turns_turn ON work_turns(turn);
  CREATE INDEX IF NOT EXISTS work_admissions_day ON work_admissions(day,kind);
  UPDATE work_admissions SET state='interrupted' WHERE state='running'`);
 if(!db.prepare("SELECT 1 FROM pragma_table_info('work_budget') WHERE name='economy_mode'").get())
  db.exec('ALTER TABLE work_budget ADD COLUMN economy_mode INTEGER NOT NULL DEFAULT 0');
 const economyMode=()=>db.prepare<[],{enabled:number}>('SELECT economy_mode AS enabled FROM work_budget WHERE slot=1').get()?.enabled===1;
 const today=()=>new Date(clock()+8*3600000).toISOString().slice(0,10);
 const cap=()=>db.prepare<[],{cap:number|null}>('SELECT cap FROM work_budget WHERE slot=1').get()?.cap??null;
 const used=db.prepare<[string],{n:number}>('SELECT count(*) n FROM work_admissions WHERE day=?');
 function hasAllowance(kind:Kind){
  const limit=cap();return limit===null||used.get(today())!.n<Math.max(0,limit-(kind==='chat'?0:1));
 }
 const reserve=db.transaction((kind:Kind,turns:string[])=>{
  const day=today();
  // Leave one daily dispatch for the owner when a finite budget is set.
  if(!hasAllowance(kind))return null;
  const id=randomUUID();
  db.prepare("INSERT INTO work_admissions VALUES(?,?,?,'running')").run(id,day,kind);
  const attach=db.prepare('INSERT OR IGNORE INTO work_turns VALUES(?,?)');
  for(const turn of turns)if(/^[0-9a-f-]{36}$/i.test(turn))attach.run(id,turn);
  return (ok:boolean)=>db.prepare("UPDATE work_admissions SET state=? WHERE id=? AND state='running'").run(ok?'done':'failed',id);
 });
 const foreground:{wake:()=>void}[]=[];
 let activeChat=false,activeBackground=false;
 const isBackground=(kind:Kind)=>['learning','exploration','activity','maintenance'].includes(kind);
 function canBegin(kind:Kind){
  return hasAllowance(kind)&&(!isBackground(kind)||!(activeChat||foreground.length||chatBusy()||activeBackground));
 }
 function begin(kind:Kind,turns:string[]=[]){
  if(!canBegin(kind))return null;
  const background=isBackground(kind);
  const finish=reserve.immediate(kind,turns);
  if(!background||!finish)return finish;
  activeBackground=true;
  let open=true;
  return (ok:boolean)=>{if(open){open=false;try{finish(ok);}finally{activeBackground=false;}}};
 }
 async function chat(signal?:AbortSignal,turns:string[]=[]){
  signal?.throwIfAborted();
  if(activeChat||foreground.length)await new Promise<void>((resolve,reject)=>{
   const waiter={wake:()=>{signal?.removeEventListener('abort',cancel);resolve();}};
   function cancel(){const i=foreground.indexOf(waiter);if(i>=0)foreground.splice(i,1);reject(signal?.reason);}
   foreground.push(waiter);signal?.addEventListener('abort',cancel,{once:true});
  });
  activeChat=true;
  const next=()=>{const waiting=foreground.shift();activeChat=!!waiting;waiting?.wake();};
  try{
   signal?.throwIfAborted();
   const done=begin('chat',turns);if(!done)throw Error('shared_budget_full');
   return (ok:boolean)=>{try{done(ok);}finally{next();}};
  }catch(e){next();throw e;}
 }
 function state(){
  const day=today(),limit=cap(),count=used.get(day)!.n;
  const groups=db.prepare('SELECT kind,state,count(*) AS count FROM work_admissions WHERE day=? GROUP BY kind,state ORDER BY kind,state').all(day);
  const waiting=(table:'learning_jobs'|'exploration_jobs'|'companion_tasks'|'companion_evaluations',status='queued')=>db.prepare<[string],{n:number}>("SELECT count(*) n FROM "+table+" WHERE json_extract(data,'$.status')=?").get(status)!.n;
  return {day,limit,economyMode:economyMode(),used:count,remaining:limit===null?null:Math.max(0,limit-count),groups,
   queued:{chat:foreground.length,learning:waiting('learning_jobs'),exploration:waiting('exploration_jobs'),maintenance:waiting('companion_tasks'),evaluation:waiting('companion_evaluations','budget_wait')},chatActive:activeChat||chatBusy()};
 }
 function configure(limit:number|null|undefined, economy?:boolean){
  if(limit===undefined&&economy!==undefined)limit=cap();
  if(economy!==undefined&&typeof economy!=='boolean')throw Error('invalid_input');
  if(limit===undefined||limit!==null&&(!Number.isSafeInteger(limit)||limit<0||limit>100000))throw Error('invalid_input');
  db.prepare('INSERT OR REPLACE INTO work_budget(slot,cap,economy_mode) VALUES(1,?,?)').run(limit,Number(economy??economyMode()));return state();
 }
 function forTurn(turn:string){
  return db.prepare('SELECT a.kind,a.state,count(*) AS count FROM work_turns t JOIN work_admissions a ON a.id=t.admission WHERE t.turn=? GROUP BY a.kind,a.state ORDER BY a.kind,a.state').all(turn);
 }
 return {begin,canBegin,hasAllowance,chat,state,configure,economyMode,forTurn};
}
