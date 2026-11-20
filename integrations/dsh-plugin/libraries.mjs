import {createHash} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import Database from 'better-sqlite3';

// This register belongs to the configured DSH profile, outside the backed-up data.
export function libraryRegister(home) {
 const parent=dirname(home),tag=createHash('sha256').update(home).digest('hex').slice(0,16);
 mkdirSync(parent,{recursive:true});
 const db=new Database(join(parent,'.fish-rings-libraries-'+tag+'.sqlite'));
 db.exec("CREATE TABLE IF NOT EXISTS libraries(id TEXT PRIMARY KEY,created TEXT); CREATE TABLE IF NOT EXISTS choice(slot INTEGER PRIMARY KEY,id TEXT NOT NULL); INSERT OR IGNORE INTO choice VALUES(1,'original')");
 db.exec('CREATE TABLE IF NOT EXISTS stopped_sources(source_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL)');
 // Confirmed removals live in each working library. The profile register is
 // outside all snapshots and carries only IDs across switches and restarts.
 function collectStops(location){
  const file=join(location,'owner','workbench.sqlite');
  if(!existsSync(file))return;
  const from=new Database(file,{readonly:true,fileMustExist:true});
  try{
   if(from.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='carried_stops'").get()){
    const insert=db.prepare('INSERT OR IGNORE INTO stopped_sources VALUES(?,?)');
    db.transaction(()=>{for(const row of from.prepare('SELECT source_id,operation_id FROM carried_stops').iterate())insert.run(row.source_id,row.operation_id);})();
   }
   if(!from.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='removal_plans'").get())return;
   const rows=from.prepare(`SELECT p.id, s.value AS source, s.key AS position
    FROM removal_plans p, json_each(p.data,'$.sourceIds') s
    WHERE json_extract(p.data,'$.mode')='source' AND json_extract(p.data,'$.status') IN ('applying','done')`);
   const insert=db.prepare('INSERT OR IGNORE INTO stopped_sources VALUES(?,?)');
   db.transaction(()=>{for(const item of rows.iterate())insert.run(item.source,item.id+'-'+item.position);})();
  }finally{from.close();}
 }
 // Retain only opaque task IDs and owner decisions outside restorable snapshots.
 db.exec("CREATE TABLE IF NOT EXISTS reminder_decisions(seq INTEGER PRIMARY KEY AUTOINCREMENT, intent TEXT UNIQUE NOT NULL, action TEXT NOT NULL CHECK(action IN ('hold','resume','dismiss','complete','cancel')))");
 const reminders={
  all:()=>db.prepare('SELECT seq,intent,action,? AS profile FROM reminder_decisions ORDER BY seq').all(tag),
  set(intent,action){
   const result=db.prepare('INSERT OR REPLACE INTO reminder_decisions(intent,action) VALUES(?,?)').run(intent,action);
   return {seq:Number(result.lastInsertRowid),intent,action,profile:tag};
  }
 };
 const active=()=>db.prepare('SELECT id FROM choice WHERE slot=1').get().id;
 const state=()=>({active:active(),libraries:[{id:'original',label:'原库'},...db.prepare('SELECT id,created FROM libraries ORDER BY rowid DESC').all().map(r=>({...r,label:'恢复副本 · '+r.created}))]});
 const pathFor=id=>{
  if(id==='original')return home;
  if(typeof id!=='string'||!/^fish-rings-restored-[a-f0-9-]{36}$/.test(id)||!db.prepare('SELECT 1 FROM libraries WHERE id=?').get(id))throw Error('library_missing');
  const dir=join(parent,id);if(!existsSync(dir)||lstatSync(dir).isSymbolicLink()||!existsSync(join(dir,'owner','prototype.json')))throw Error('library_missing');
  return dir;
 };
 const stops=()=>db.prepare('SELECT source_id AS source,operation_id AS operation FROM stopped_sources ORDER BY source_id').all();
 db.exec('CREATE TABLE IF NOT EXISTS daily_backup_plans(library TEXT PRIMARY KEY,data TEXT NOT NULL)');
 function dailyPlan(location){
  return {
   get:()=>{const row=db.prepare('SELECT data FROM daily_backup_plans WHERE library=?').get(location);return row?JSON.parse(row.data):null;},
   put:plan=>db.prepare('INSERT OR REPLACE INTO daily_backup_plans VALUES(?,?)').run(location,JSON.stringify(plan)),
   protectedFolders:()=>[transfer.root,...state().libraries.map(({id})=>id==='original'?home:join(parent,id))]
  };
 }
 const transfer={root:join(parent,'.fish-rings-transfer-'+tag),reminders:reminders.all,collect(){
  for(const {id} of state().libraries){
   if(id==='original'||existsSync(join(parent,id)))collectStops(pathFor(id));
  }
  return stops();
 }};
 return {accountingDb:db,active,state,pathFor,collectStops,stops,transfer,dailyPlan,reminders,record(receipt){
  const id=basename(receipt.destination);
  if(!receipt.verified||resolve(parent,id)!==resolve(receipt.destination)||!/^fish-rings-restored-[a-f0-9-]{36}$/.test(id))throw Error('library_missing');
  const r=JSON.parse(readFileSync(join(receipt.destination,'RESTORE-RECEIPT.json'),'utf8'));if(r.id!==receipt.id||!r.verified)throw Error('library_missing');
  db.prepare('INSERT OR IGNORE INTO libraries VALUES(?,?)').run(id,r.restoredAt);return id;
 },select:id=>db.prepare('UPDATE choice SET id=? WHERE slot=1').run(id),close:()=>db.close()};
}
