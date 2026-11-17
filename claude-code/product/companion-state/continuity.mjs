import {randomUUID} from 'node:crypto';

const str=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)throw Error('continuity_invalid');return x.trim();};
// Explicit owner bindings, never name-based identity resolution. Old local
// events stay in their original channel; sharing starts after binding.
export function createContinuity(db){
 db.exec(`CREATE TABLE IF NOT EXISTS companion_channels(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS companion_partners(id TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS companion_bindings_log(seq INTEGER PRIMARY KEY AUTOINCREMENT,data TEXT NOT NULL);`);
 const read=(table,id)=>{const r=db.prepare('SELECT data FROM '+table+' WHERE id=?').get(id);return r?JSON.parse(r.data):null;};
 const put=(table,x)=>db.prepare('INSERT INTO '+table+' VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(x.id,JSON.stringify(x));
 const scope=x=>JSON.stringify({audience:x.audience,identityKey:x.identityKey});
 function register({channel,audience,identityKey}){
  const id=str(channel,200);if(id.startsWith('partner:')||!['private','group'].includes(audience?.kind))throw Error('continuity_invalid');
  const data={id,audience:{kind:audience.kind,key:str(audience.key,160)},identityKey:str(identityKey,200),partnerId:null,revision:0};
  const old=read('companion_channels',id);if(old){if(scope(old)!==scope(data))throw Error('continuity_scope_changed');return binding(id);}
  put('companion_channels',data);return binding(id);
 }
 function binding(c){const x=read('companion_channels',c);return {channel:c,stateChannel:x?.partnerId?'partner:'+x.partnerId:c,revision:x?.revision??0,partnerId:x?.partnerId??null,audience:x?.audience??null,identityKey:x?.identityKey??null};}
 function state(c){const x=read('companion_channels',c);return {registered:!!x,binding:binding(c),partners:x?db.prepare('SELECT data FROM companion_partners ORDER BY rowid').all().map(r=>JSON.parse(r.data)).filter(p=>scope(p)===scope(x)).map(p=>({id:p.id,label:p.label})):[],oldHistoryMerged:false};}
 function bind({channel,partnerId,expectedRevision,confirm}){
  const x=read('companion_channels',str(channel,200));if(!x)throw Error('continuity_missing');
  if(confirm!==true)throw Error('continuity_confirmation');if(x.revision!==expectedRevision)throw Error('continuity_stale');
  if(partnerId!==null){const p=read('companion_partners',str(partnerId,100));if(!p||scope(p)!==scope(x))throw Error('continuity_scope_mismatch');}
  if(x.partnerId===partnerId)return binding(channel);
  const previous=x.partnerId;x.partnerId=partnerId;x.revision++;
  db.transaction(()=>{put('companion_channels',x);db.prepare('INSERT INTO companion_bindings_log(data) VALUES(?)').run(JSON.stringify({channel,previous,partnerId,revision:x.revision,at:Date.now()}));})();return binding(channel);
 }
 function create({channel,label,expectedRevision,confirm}){
  const x=read('companion_channels',str(channel,200));if(!x)throw Error('continuity_missing');
  if(confirm!==true)throw Error('continuity_confirmation');if(x.revision!==expectedRevision)throw Error('continuity_stale');
  const p={id:randomUUID(),label:str(label,80),audience:x.audience,identityKey:x.identityKey};
  return db.transaction(()=>{put('companion_partners',p);bind({channel,partnerId:p.id,expectedRevision,confirm});return p;})();
 }
 return {register,binding,state,bind,create};
}
