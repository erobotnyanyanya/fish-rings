import {recallTerms} from './recall.mjs';
import {createHash} from 'node:crypto';
// Disposable candidate index. A hit is never authority to read a source.
export function indexedCandidates(db,snapshot,manifest,query,{limit=128}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS recall_version(slot INTEGER PRIMARY KEY,snapshot TEXT);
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
   const previous=new Map(db.prepare('SELECT path,signature FROM recall_documents').all().map(r=>[r.path,r.signature]));
   for(const n of manifest.nodes){
    const body=[n.title,n.topic,n.text].join('\n').normalize('NFKC').toLowerCase(),signature=createHash('sha256').update(body).digest('hex');
    const unchanged=previous.get(n.path)===signature;previous.delete(n.path);if(unchanged)continue;
    removeTerms.run(n.path);doc.run(n.path,body,signature);for(const t of recallTerms(body))term.run(t,n.path);
   }
   for(const path of previous.keys()){removeTerms.run(path);removeDoc.run(path);}
   db.prepare('INSERT INTO recall_version VALUES(1,?) ON CONFLICT(slot) DO UPDATE SET snapshot=excluded.snapshot').run(snapshot);
  })();
 }
 const terms=[...recallTerms(query)].slice(0,40);if(!query.trim())return [];
 const ranked=terms.length?db.prepare('SELECT path,count(*) AS score FROM recall_terms WHERE term IN ('+terms.map(()=>'?').join(',')+') GROUP BY path ORDER BY score DESC,path LIMIT ?').all(...terms,limit):[];
 // Literal fallback includes short words. It is bounded in output; broad or
 // tokenless substring queries still scan the derived text index.
 const literal=db.prepare('SELECT path FROM recall_documents WHERE instr(body,?)>0 ORDER BY path LIMIT ?').all(query.normalize('NFKC').toLowerCase(),limit);
 return [...new Set([...literal,...ranked].map(r=>r.path))].slice(0,limit);
}
