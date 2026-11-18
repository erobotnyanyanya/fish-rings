import {randomUUID} from 'node:crypto';

const str=(x,n)=>{if(typeof x!=='string'||!x.trim()||x.length>n)throw Error('continuity_invalid');return x.trim();};
// Only registered audience names and conversation identifiers belong in the picker.
export function registeredChannels(db,{query='',after=null,selected=null}={},limit=25){
 if(typeof query!=='string'||query.length>200)throw Error('continuity_invalid');
 const get=id=>db.prepare('SELECT rowid,data FROM companion_channels WHERE id=?').get(str(id,200));
 const info=row=>{const {id,audience}=JSON.parse(row.data);return {id,audience};};
 const chosen=selected?get(selected):null;
 let boundary=Number.MAX_SAFE_INTEGER;
 if(after!==null){const row=get(after);if(!row)throw Error('continuity_missing');boundary=row.rowid;}
 const normalize=s=>s.normalize('NFKC').toLowerCase();
 const needle=normalize(query.trim()),channels=[];
 const scan=db.prepare('SELECT rowid,data FROM companion_channels WHERE rowid<? ORDER BY rowid DESC LIMIT 100');
 while(true){
  const rows=scan.all(boundary);
  for(const row of rows){
   const item=info(row),kind=item.audience.kind==='group'?'群聊':'私聊';
   if(needle&&![item.id,item.audience.key,kind].some(value=>normalize(value).includes(needle)))continue;
   if(channels.length===limit)return {channels,next:channels.at(-1).id,selected:chosen?info(chosen):null};
   channels.push(item);
  }
  if(rows.length<100)return {channels,next:null,selected:chosen?info(chosen):null};
  boundary=rows.at(-1).rowid;
 }
}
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
