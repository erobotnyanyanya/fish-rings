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
 const active=()=>db.prepare('SELECT id FROM choice WHERE slot=1').get().id;
 const state=()=>({active:active(),libraries:[{id:'original',label:'原库'},...db.prepare('SELECT id,created FROM libraries ORDER BY rowid DESC').all().map(r=>({...r,label:'恢复副本 · '+r.created}))]});
 const pathFor=id=>{
  if(id==='original')return home;
  if(typeof id!=='string'||!/^fish-rings-restored-[a-f0-9-]{36}$/.test(id)||!db.prepare('SELECT 1 FROM libraries WHERE id=?').get(id))throw Error('library_missing');
  const dir=join(parent,id);if(!existsSync(dir)||lstatSync(dir).isSymbolicLink()||!existsSync(join(dir,'owner','prototype.json')))throw Error('library_missing');
  return dir;
 };
 return {active,state,pathFor,record(receipt){
  const id=basename(receipt.destination);
  if(!receipt.verified||resolve(parent,id)!==resolve(receipt.destination)||!/^fish-rings-restored-[a-f0-9-]{36}$/.test(id))throw Error('library_missing');
  const r=JSON.parse(readFileSync(join(receipt.destination,'RESTORE-RECEIPT.json'),'utf8'));if(r.id!==receipt.id||!r.verified)throw Error('library_missing');
  db.prepare('INSERT OR IGNORE INTO libraries VALUES(?,?)').run(id,r.restoredAt);return id;
 },select:id=>db.prepare('UPDATE choice SET id=? WHERE slot=1').run(id),close:()=>db.close()};
}
