import type Database from 'better-sqlite3';
import {createHash} from 'node:crypto';

type Row = Record<string, unknown>;
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
export const tableExists=(db:Database.Database,name:string)=>Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const quoted=(name:string)=>'"'+name.replaceAll('"','""')+'"';

// A receipt may cite a job while its result cites only the receipt. Follow both
// directions until the surviving rows are independent of the erased evidence.
export class ErasureEvidence {
  readonly ids = new Set<string>();
  readonly phrases = new Set<string>();
  readonly sessions = new Set<string>();
  readonly jobs = new Set<string>();
  readonly paths = new Set<string>();
  constructor(sources:string[]) { for(const source of sources)this.ids.add(source); }
  mark(value:unknown) { if(typeof value==='string'&&value.length)this.ids.add(value); }
  matches(value:unknown,lookForCopies=true):boolean {
    if(typeof value==='string'){
      if(this.ids.has(value)||this.paths.has(value)||(lookForCopies&&value.length>=8&&this.phrases.has(value)))return true;
      const first=value.trimStart()[0];
      if(first==='{'||first==='['){try{return this.matches(JSON.parse(value),lookForCopies);}catch{/* ordinary prose */}}
      // IDs can occur inside operation keys and rendered prompts. Avoid matching
      // short labels or other independent words as substrings.
      for(const id of this.ids)if(id.length>=24&&value.includes(id))return true;
      if(lookForCopies)for(const phrase of this.phrases)if(phrase.length>=8&&value.includes(phrase))return true;
      return false;
    }
    if(Array.isArray(value))return value.some(v=>this.matches(v,lookForCopies));
    if(value&&typeof value==='object')return Object.values(value).some(v=>this.matches(v,lookForCopies));
    return false;
  }
}

const protectedTables=new Set(['source_media','source_media_links','source_media_blocks','full_backups','backup_retention','carried_stops','erased_turn_jobs','bindings','archived_bindings','ordinary_options','stopped_chat_sessions','cleaned_chat_diaries','companion_channels','companion_partners','companion_bindings_log','agency_channels']);
export function scrubReceipts(dbs:Database.Database[],evidence:ErasureEvidence) {
  const tables=dbs.flatMap(db=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'").all()
    .map(r=>(r as {name:string}).name).filter(n=>!protectedTables.has(n)).map(name=>({db,name})));
  let changed=true;
  while(changed){
    changed=false;
    for(const {db,name} of tables){
      const fields=(db.pragma('table_info('+quoted(name)+')') as {name:string;pk:number}[]).filter(x=>x.pk).map(x=>x.name);
      if(!fields.length)throw Error('erasure_schema');
      const table=quoted(name),remove=db.prepare('DELETE FROM '+table+' WHERE '+fields.map(k=>quoted(k)+' IS ?').join(' AND '));
      // Pages are read outside a write cursor, so deleting a row cannot skip
      // another row. All mutations here apply only to the offline staging copy.
      const touched:Row[]=[];
      for(const row of db.prepare('SELECT * FROM '+table).iterate() as Iterable<Row>){
        if(name==='outbox'&&JSON.parse(String(row.data)).erased===true)continue;
        if((name==='ordinary_completed_turns'||name==='receipts')&&JSON.parse(String(row.data)).workspace==='example')continue;
        const linked=['companion_evaluations','companion_evaluation_attempts','ordinary_completed_turns','maintenance_jobs','organization_attempts','language_meanings','language_suggestions','knowledge_proposals','learning_jobs','learning_calls'].includes(name);
        const transcriptMayContainCopies=name!=='receipts'||evidence.sessions.has(String(row.session_id));
        let affected=evidence.matches(row,!linked&&transcriptMayContainCopies);
        if(name==='ordinary_completed_turns'||name==='companion_evaluations'){
          const data=JSON.parse(String(row.data));
          const request={...(data.request??data)};
          delete request.previousPrivateTurnKey;
          // A delivery key ends with its diagnostic frame ID. Its frame contains
          // the entire host transcript; an unrelated turn's own dialogue may be clean.
          const turnKey=request.turnKey;
          delete request.turnKey;delete request.id;
          affected=evidence.ids.has(String(row.id))||evidence.ids.has(turnKey)||evidence.matches(request,false)||evidence.ids.has(data.jobId);
        }
        if(!affected)continue;
        touched.push(Object.fromEntries(fields.map(k=>[k,row[k]])));
        if(!['companion_interest_choices','ordinary_options'].includes(name)){
          for(const key of ['id','job','job_id','intent_id','candidate','receipt','operation_id','operation'])
            if(typeof row[key]==='string'&&String(row[key]).length>=12)evidence.mark(row[key]);
        }
        if(name==='receipts'||name==='ordinary_completed_turns'){
          evidence.sessions.add(String(row.session_id));
          if(name==='ordinary_completed_turns'){
            const turn=JSON.parse(String(row.data));evidence.mark(turn.jobId);
            if(turn.jobId)evidence.jobs.add(turn.jobId);
            evidence.mark(String(row.id).split(':').at(-1));
          }
        }
        if(name==='companion_evaluations'){
          const job=JSON.parse(String(row.data));evidence.jobs.add(String(row.id));evidence.mark(job.turnKey);
          // Only a captured DSH turn has authority to identify its host session.
          if(job.sourceId&&job.turnKey?.startsWith(job.channel+':')){
            evidence.mark(job.turnKey.split(':').at(-1));evidence.sessions.add(job.channel);
          }
        }
      }
      for(const key of touched){
        if(name==='outbox'){
          const id=String(key.id),row=db.prepare('SELECT data FROM outbox WHERE id=?').get(id) as {data:string};
          const receipt=JSON.parse(row.data).receipt;
          // Preserve the delivery key. Resending an already delivered item would
          // violate the outbox's idempotency contract.
          db.prepare('UPDATE outbox SET data=? WHERE id=?').run(JSON.stringify({erased:true,...(receipt?.message_id!=null?{receipt:{message_id:receipt.message_id}}:{})}),id);
        }else remove.run(...fields.map(k=>key[k]));
      }
      changed ||= touched.length>0;
    }
  }
  for(const db of dbs){
    for(const name of ['companion_evaluations','ordinary_completed_turns']){
      if(!tableExists(db,name))continue;
      const field=name==='ordinary_completed_turns'?'$.request.previousPrivateTurnKey':'$.previousPrivateTurnKey';
      const detach=db.prepare('UPDATE '+name+' SET data=json_remove(data,?) WHERE json_extract(data,?)=?');
      for(const key of evidence.ids)detach.run(field,field,key);
    }
    if(tableExists(db,'source_media')){
      // The trigger drops only blocks belonging to this attachment in the staged copy.
      const remove=db.prepare('DELETE FROM source_media WHERE source=?');
      const links=tableExists(db,'source_media_links')?db.prepare('DELETE FROM source_media_links WHERE source=?'):null;
      for(const source of evidence.ids){remove.run(source);links?.run(source);}
    }
    if(tableExists(db,'companion_evaluations')){
      db.exec('CREATE TABLE IF NOT EXISTS erased_turn_jobs(id TEXT PRIMARY KEY)');
      for(const id of evidence.jobs)db.prepare('INSERT OR IGNORE INTO erased_turn_jobs VALUES(?)').run(id);
    }
    if(tableExists(db,'bindings')){
      db.exec('CREATE TABLE IF NOT EXISTS cleaned_chat_diaries(id TEXT PRIMARY KEY)');
      for(const id of evidence.sessions){
        db.prepare("INSERT OR IGNORE INTO cleaned_chat_diaries SELECT id FROM bindings WHERE id=? AND workspace='own' AND id NOT IN (SELECT id FROM stopped_chat_sessions)").run(id);
        db.prepare('INSERT OR IGNORE INTO stopped_chat_sessions SELECT id FROM bindings WHERE id=?').run(id);
      }
    }
  }
}

export function remapReferences(value:unknown,refs:Map<string,string>):unknown{
  if(typeof value==='string')return refs.get(value)??value;
  if(Array.isArray(value))return value.map(v=>remapReferences(v,refs));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remapReferences(v,refs)]));
  return value;
}
export function remapStoredReferences(db:Database.Database,refs:Map<string,string>){
  for(const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'").all() as {name:string}[]){
    if(protectedTables.has(name)||['receipts','ordinary_completed_turns','companion_evaluation_attempts','organization_attempts','learning_calls'].includes(name))continue;
    const cols=db.pragma('table_info('+quoted(name)+')') as {name:string;pk:number}[];
    const keys=cols.filter(c=>c.pk);
    if(!keys.length)continue;
    for(const col of cols.filter(c=>!c.pk)){
      const table=quoted(name),field=quoted(col.name);
      const write=db.prepare('UPDATE '+table+' SET '+field+'=? WHERE '+keys.map(k=>quoted(k.name)+' IS ?').join(' AND '));
      for(const row of db.prepare('SELECT * FROM '+table+' WHERE typeof('+field+")='text'").all() as Row[]){
        const old=String(row[col.name]);let next=refs.get(old);
        if(next===undefined&&/^[{[]/.test(old)){
          let parsed:unknown;try{parsed=JSON.parse(old);}catch{continue;}
          const mapped=remapReferences(parsed,refs);
          if(JSON.stringify(mapped)!==JSON.stringify(parsed))next=JSON.stringify(mapped);
        }
        if(next!==undefined&&next!==old)write.run(next,...keys.map(k=>row[k.name]));
      }
    }
  }
}
export const erasedOperationHash=digest;