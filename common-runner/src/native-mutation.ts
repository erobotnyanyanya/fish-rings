import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';
import type {Obj} from './client.js';
import {sha} from './fixtures.js';
// Independent checksum recipes from the sealed storage-layout.json. Never import implementation code.
const canonical=(x:any):string=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
const semanticFields='kind scope_id writer speaker subjects formation payload_encoding payload_length payload_sha256 display_time media relation behavior_policy_ref source_provenance extension control reported_source_key'.split(' ');
const envelopeFields='log_seq event_id kind scope_id identity_kind identity_key principal_ref purpose capability_refs conflict_of control_version control_position semantic_sha256 payload_sha256 payload_length'.split(' ');
const values=(row:Obj,fields:string[])=>Object.fromEntries(fields.map(k=>[k,row[k]??null]));
const semantic=(row:Obj)=>sha(canonical(values(row,semanticFields)));
const envelope=(db:Database.Database,row:Obj)=>sha(canonical({v:1,storeId:(db.prepare("SELECT value FROM store_meta WHERE key='storeId'").get() as Obj).value,streamId:(db.prepare("SELECT value FROM store_meta WHERE key='streamId'").get() as Obj).value,...values(row,envelopeFields)}));
export function mutateNativeAuthority(db:Database.Database,eventId:string,kind:'unknown-control'|'duplicate-source'):Obj {
 const row=db.prepare('SELECT * FROM archive_log WHERE event_id=?').get(eventId) as Obj;
 assert.ok(row);assert.equal(semantic(row),row.semantic_sha256,'independent semantic recipe matches seed');
 assert.equal(envelope(db,row),row.envelope_sha256,'independent envelope recipe matches seed');
 if(row.payload_bytes!==null)assert.equal(sha(row.payload_bytes),row.payload_sha256,'seed payload checksum');
 else {assert.equal(row.kind,'control');assert.equal(row.payload_sha256,null);assert.equal(row.payload_length,null);}
 if(kind==='unknown-control'){
  assert.equal(row.kind,'control');row.control_version=99;
  const control=JSON.parse(row.control);control.kind='future-required-control';control.controlVersion=99;row.control=canonical(control);
  row.semantic_sha256=semantic(row);row.envelope_sha256=envelope(db,row);
  db.prepare('UPDATE archive_log SET control=?,control_version=?,semantic_sha256=?,envelope_sha256=? WHERE event_id=?').run(row.control,99,row.semantic_sha256,row.envelope_sha256,eventId);
 }else{
  assert.notEqual(row.kind,'control');row.log_seq=(db.prepare('SELECT MAX(log_seq) AS n FROM archive_log').get() as Obj).n+1;row.event_id='duplicate-authority-event';row.envelope_sha256=envelope(db,row);
  const keys=Object.keys(row);for(const k of keys)assert.match(k,/^[a-z_][a-z_0-9]*$/);
  db.prepare('INSERT INTO archive_log ('+keys.map(k=>'"'+k+'"').join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...keys.map(k=>row[k]));
  db.prepare("UPDATE store_meta SET value=? WHERE key='logHead'").run(String(row.log_seq));
 }
 return {kind,eventId:row.event_id,logSeq:row.log_seq,semanticSha256:row.semantic_sha256,envelopeSha256:row.envelope_sha256,independentSeedChecksPassed:true};
}
