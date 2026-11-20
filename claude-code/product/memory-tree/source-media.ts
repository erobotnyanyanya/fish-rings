import {createHash} from 'node:crypto';
import type Database from 'better-sqlite3';

const blockBytes = 192 * 1024;
export const externalByteLimit = 128 * 1024 * 1024;
const maxBytes = 32 * 1024 * 1024;
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const fail = (reason: string): never => { throw new Error(reason); };
interface Attachment { id:string; source:string; name:string; size:number; sha256:string; mime:string|null }
interface Block { n:number; data:Buffer; sha256:string }

function mediaType(b:Buffer) {
  if (b.subarray(0,8).toString('hex')==='89504e470d0a1a0a') return 'image/png';
  if (b.subarray(0,3).toString('hex')==='ffd8ff') return 'image/jpeg';
  if (b.toString('ascii',0,4)==='RIFF' && b.toString('ascii',8,12)==='WAVE') return 'audio/wav';
  if (b.subarray(0,4).toString('hex')==='1a45dfa3') return 'video/webm';
  if (b.toString('ascii',4,8)==='ftyp') return 'video/mp4';
  return fail('media_format');
}
function verify(db:Database.Database, a:Attachment) {
  const h=createHash('sha256');
  let count=0, size=0, mime='';
  for (const part of db.prepare('SELECT n,data,sha256 FROM source_media_blocks WHERE media=? ORDER BY n').iterate(a.id) as Iterable<Block>) {
    if (part.n!==count++ || part.data.length!==Math.min(blockBytes,a.size-size) || digest(part.data)!==part.sha256) fail('media_corrupt');
    if (part.n===0) mime=a.mime==='text/plain'||a.mime==='text/html'?a.mime:mediaType(part.data);
    size+=part.data.length; h.update(part.data);
  }
  if (!mime || size!==a.size || h.digest('hex')!==a.sha256 || (a.mime && a.mime!==mime)) fail('media_corrupt');
  return mime;
}
export function mediaImpact(db:Database.Database,sources:Iterable<string>){
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='source_media'").get()) return null;
  const selected=JSON.stringify([...sources]);
  const rows=db.prepare('SELECT id,mime FROM source_media WHERE source IN (SELECT value FROM json_each(?)) ORDER BY id').all(selected) as Pick<Attachment,'id'|'mime'>[];
  const links=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='source_media_links'").get()
    ?db.prepare('SELECT id,media FROM source_media_links WHERE source IN (SELECT value FROM json_each(?)) ORDER BY id').all(selected):[];
  if (!rows.length&&!links.length) return null;
  const saved=rows.filter(row=>row.mime!==null).length;
  return {saved,pending:rows.length-saved,...(links.length?{externalLinks:links.length}:{}),revision:digest(JSON.stringify(links.length?[rows,links]:rows))};
}
export function verifyArchivedMedia(db:Database.Database) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='source_media'").get()) return;
  for (const a of db.prepare('SELECT * FROM source_media WHERE mime IS NOT NULL').iterate() as Iterable<Attachment>) verify(db,a);
}
export function sourceMedia(db:Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS source_media(id TEXT PRIMARY KEY,source TEXT NOT NULL,name TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,mime TEXT);
    CREATE INDEX IF NOT EXISTS source_media_source ON source_media(source);
    CREATE TABLE IF NOT EXISTS source_media_blocks(media TEXT NOT NULL,n INTEGER NOT NULL,data BLOB NOT NULL,sha256 TEXT NOT NULL,PRIMARY KEY(media,n));
    CREATE TRIGGER IF NOT EXISTS source_media_discard AFTER DELETE ON source_media BEGIN DELETE FROM source_media_blocks WHERE media=OLD.id; END;`);
  db.exec(`CREATE TABLE IF NOT EXISTS source_media_links(id TEXT PRIMARY KEY,source TEXT NOT NULL,url TEXT NOT NULL,media TEXT,saved_at TEXT);
    CREATE INDEX IF NOT EXISTS source_media_links_source ON source_media_links(source)`);
  type Link={id:string;source:string;url:string;media:string|null;saved_at:string|null};
  function link(source:string,id:string){
    const row=db.prepare<[string,string],Link>('SELECT * FROM source_media_links WHERE source=? AND id=?').get(source,id);
    if(!row)return fail('media_missing');
    return row;
  }
  function get(source:string,id:string) {
    const a=db.prepare('SELECT * FROM source_media WHERE id=? AND source=?').get(id,source) as Attachment|undefined;
    if (!a) return fail('media_missing');
    return a;
  }
  const blocks=(a:Attachment)=>Math.ceil(a.size/blockBytes);
  function summary(a:Attachment) {
    return {id:a.id,name:a.name,bytes:a.size,sha256:a.sha256,mime:a.mime,complete:a.mime!==null,blocks:blocks(a),blockBytes};
  }
  return {
    link,
    links:(source:string)=>db.prepare('SELECT id,url,media,saved_at FROM source_media_links WHERE source=? ORDER BY rowid').all(source),
    rememberLink(source:string,url:string){
      const id=digest(JSON.stringify([source,url]));
      db.prepare('INSERT OR IGNORE INTO source_media_links(id,source,url) VALUES(?,?,?)').run(id,source,url);
      return link(source,id);
    },
    keepExternal:db.transaction((source:string,id:string,bytes:Buffer,declared:string)=>{
      const reference=link(source,id);if(reference.media)return summary(get(source,reference.media));
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>externalByteLimit)return fail('media_invalid');
      const mime=['text/plain','text/html'].includes(declared)?declared:mediaType(bytes);
      if(mime!==declared&&!(mime==='audio/wav'&&declared==='audio/x-wav'))return fail('media_format');
      const sha=digest(bytes),media=digest(JSON.stringify([source,sha])),host=new URL(reference.url).hostname;
      db.prepare('INSERT OR IGNORE INTO source_media VALUES(?,?,?,?,?,NULL)').run(media,source,host+' · 网页或媒体原件',bytes.length,sha);
      const a=get(source,media);
      if(a.mime&&a.mime!==mime)return fail('media_format');
      if(!a.mime){
        const insert=db.prepare('INSERT OR REPLACE INTO source_media_blocks VALUES(?,?,?,?)');
        for(let start=0;start<bytes.length;start+=blockBytes){
          const part=bytes.subarray(start,start+blockBytes);insert.run(media,start/blockBytes,part,digest(part));
        }
        verify(db,{...a,mime});db.prepare('UPDATE source_media SET mime=? WHERE id=?').run(mime,media);
      }
      db.prepare('UPDATE source_media_links SET media=?,saved_at=? WHERE id=?').run(media,new Date().toISOString(),id);
      return summary(get(source,media));
    }),
    count(source:string) {
      return (db.prepare('SELECT count(*) AS n FROM source_media WHERE source=? AND mime IS NOT NULL').get(source) as {n:number}).n;
    },
    list(source:string) {
      return (db.prepare('SELECT * FROM source_media WHERE source=? ORDER BY rowid').all(source) as Attachment[]).map(summary);
    },
    begin(source:string,b:{name:string;bytes:number;sha256:string;confirm:boolean}) {
      if (b.confirm!==true || typeof b.name!=='string' || !b.name.trim() || b.name.length>180 || /[\\/\u0000-\u001f]/u.test(b.name) ||
          !Number.isSafeInteger(b.bytes) || b.bytes<1 || b.bytes>maxBytes || typeof b.sha256!=='string' || !/^[a-f0-9]{64}$/.test(b.sha256)) fail('media_invalid');
      const id=digest(JSON.stringify([source,b.sha256]));
      db.prepare('INSERT OR IGNORE INTO source_media VALUES(?,?,?,?,?,NULL)').run(id,source,b.name,b.bytes,b.sha256);
      const a=get(source,id); if (a.size!==b.bytes) fail('media_conflict');
      const done=db.prepare('SELECT n FROM source_media_blocks WHERE media=? ORDER BY n').all(id) as {n:number}[];
      return {...summary(a),received:done.map(p=>p.n)};
    },
    write(source:string,b:{id:string;n:number;data:string}) {
      const a=get(source,b.id);
      if (!Number.isSafeInteger(b.n)||b.n<0||b.n>=blocks(a)||typeof b.data!=='string'||b.data.length>Math.ceil(blockBytes/3)*4) fail('media_invalid');
      const bytes=Buffer.from(b.data,'base64');
      if (bytes.toString('base64')!==b.data||bytes.length!==Math.min(blockBytes,a.size-b.n*blockBytes)) fail('media_invalid');
      const sha=digest(bytes);
      const prior=db.prepare('SELECT sha256 FROM source_media_blocks WHERE media=? AND n=?').get(a.id,b.n) as {sha256:string}|undefined;
      if (prior){if(prior.sha256!==sha)fail('media_conflict');return {stored:true};}
      if(a.mime!==null)fail('media_corrupt');
      if(b.n===0)mediaType(bytes);
      db.prepare('INSERT INTO source_media_blocks VALUES(?,?,?,?)').run(a.id,b.n,bytes,sha);
      return {stored:true};
    },
    finish(source:string,id:string) {
      const a=get(source,id);
      const mime=verify(db,a);
      db.prepare('UPDATE source_media SET mime=? WHERE id=?').run(mime,id);
      return summary({...a,mime});
    },
    discard(source:string,id:string) {
      const a=get(source,id);if(a.mime!==null)fail('media_conflict');
      db.prepare('DELETE FROM source_media WHERE id=? AND mime IS NULL').run(a.id);return {discarded:true};
    },
    read(source:string,id:string,n:number) {
      const a=get(source,id);if(!a.mime||!Number.isSafeInteger(n)||n<0||n>=blocks(a))fail('media_missing');
      const part=db.prepare('SELECT data,sha256 FROM source_media_blocks WHERE media=? AND n=?').get(id,n) as Block|undefined;
      if (!part || digest(part.data)!==part.sha256) return fail('media_corrupt');
      return {data:part.data.toString('base64')};
    }
  };
}
