import {recallTerms,recallQueryTerms} from './recall.mjs';
import {createHash} from 'node:crypto';
// Compute this in the publisher from verified leaves, never from a caller's list of edits.
export function recallDelta(previousId,before,after){
 if(!previousId)return null;
 const prior=new Map(before.map(n=>[n.path,n.sha256])),updated=[];
 for(const [index,n] of after.entries()){
  if(prior.get(n.path)!==n.sha256)updated.push(index);
  prior.delete(n.path);
 }
 const removed=[...prior.keys()];
 return updated.length+removed.length<=256?{base:previousId,updated,removed}:null;
}
// Evict text and tokens immediately, including a cache of an older publication.
export function stopIndexSources(db,sourceIds){
 if(!sourceIds.length)return;
 db.transaction(()=>{
  db.exec('CREATE TABLE IF NOT EXISTS recall_stopped(source TEXT PRIMARY KEY)');
  const add=db.prepare('INSERT OR IGNORE INTO recall_stopped VALUES(?)');
  for(const id of sourceIds)add.run(id);
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recall_version'").get())return;
  const cached=db.prepare('SELECT snapshot FROM recall_version WHERE slot=1').get();
  if(!cached)return;
  const removed=db.prepare(`SELECT json_extract(n.value,'$.path') AS path FROM publications p,json_each(p.manifest_json,'$.nodes') n
   WHERE p.snapshot_id=? AND EXISTS (SELECT 1 FROM json_each(n.value,'$.sourceIds') s WHERE s.value IN (SELECT value FROM json_each(?)))`).all(cached.snapshot,JSON.stringify(sourceIds));
  const terms=db.prepare('DELETE FROM recall_terms WHERE path=?'),docs=db.prepare('DELETE FROM recall_documents WHERE path=?');
  for(const {path} of removed){terms.run(path);docs.run(path);}
 })();
}
// Disposable candidate index. A hit is never authority to read a source.
export function indexedCandidates(db,snapshot,manifest,query,{limit=128}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS recall_version(slot INTEGER PRIMARY KEY,snapshot TEXT);
 CREATE TABLE IF NOT EXISTS recall_stopped(source TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS recall_terms(term TEXT NOT NULL,path TEXT NOT NULL,PRIMARY KEY(term,path)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS recall_documents(path TEXT PRIMARY KEY,body TEXT NOT NULL,signature TEXT);
 CREATE INDEX IF NOT EXISTS recall_terms_path ON recall_terms(path);`);
 // Upgrade an existing disposable index without touching source or publication
 // records. One initial rebuild fills signatures for older rows.
 if(!db.prepare('PRAGMA table_info(recall_documents)').all().some(c=>c.name==='signature'))db.exec('ALTER TABLE recall_documents ADD COLUMN signature TEXT');
 if(db.prepare('SELECT snapshot FROM recall_version WHERE slot=1').get()?.snapshot!==snapshot){
  const term=db.prepare('INSERT OR IGNORE INTO recall_terms VALUES(?,?)'),doc=db.prepare('INSERT INTO recall_documents(path,body,signature) VALUES(?,?,?) ON CONFLICT(path) DO UPDATE SET body=excluded.body,signature=excluded.signature');
  const removeTerms=db.prepare('DELETE FROM recall_terms WHERE path=?'),removeDoc=db.prepare('DELETE FROM recall_documents WHERE path=?');
  db.transaction(()=>{
   const stored=db.prepare('SELECT snapshot FROM recall_version WHERE slot=1').get()?.snapshot;
   if(stored===snapshot)return;
   const delta=manifest.recallDelta?.base===stored&&stored?manifest.recallDelta:null;
   const previous=delta?null:new Map(db.prepare('SELECT path,signature FROM recall_documents').all().map(r=>[r.path,r.signature]));
   const stopped=new Set(db.prepare('SELECT source FROM recall_stopped').pluck().all());
   for(const n of delta?delta.updated.map(i=>manifest.nodes[i]):manifest.nodes){
    if(n.sourceIds?.some(id=>stopped.has(id))){
     removeTerms.run(n.path);removeDoc.run(n.path);previous?.delete(n.path);continue;
    }
    const body=[n.title,n.topic,n.text].join('\n').normalize('NFKC').toLowerCase(),signature=createHash('sha256').update(body).digest('hex');
    const unchanged=previous?.get(n.path)===signature;previous?.delete(n.path);if(unchanged)continue;
    removeTerms.run(n.path);doc.run(n.path,body,signature);for(const t of recallTerms(body))term.run(t,n.path);
   }
   for(const path of delta?delta.removed:previous.keys()){removeTerms.run(path);removeDoc.run(path);}
   db.prepare('INSERT INTO recall_version VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET snapshot=excluded.snapshot').run(snapshot);
  })();
 }
 const terms=[...recallQueryTerms(query)].slice(0,40);if(!query.trim())return [];
 const ranked=terms.length?db.prepare('SELECT path,count(*) AS score FROM recall_terms WHERE term IN ('+terms.map(()=>'?').join(',')+') GROUP BY path ORDER BY score DESC,path LIMIT ?').all(...terms,limit):[];
 // Literal fallback includes short words. It is bounded in output; broad or
 // tokenless substring queries still scan the derived text index.
 const literal=db.prepare('SELECT path FROM recall_documents WHERE instr(body,?)>0 ORDER BY path LIMIT ?').all(query.normalize('NFKC').toLowerCase(),limit);
 return [...new Set([...literal,...ranked].map(r=>r.path))].slice(0,limit);
}
