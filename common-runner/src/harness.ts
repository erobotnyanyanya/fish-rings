import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync, copyFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { Client, type Obj } from './client.js';
import { authority, archive, context, controlContext, fixture, sha, record } from './fixtures.js';
import {assertNativeInput,nativePlan} from './native-profile.js';
import {assertionView,recordPair,verifyReadDenied,type DegradedCause} from './ct-assertions.js';
export interface Scenario { id:string; covers:string[]; description:string; evidence:string; run:(h:Harness)=>Promise<void>; }
export class Harness {
 client!:Client;
 clients:Client[]=[];
 assertions:Obj[]=[];
 steps:Obj[]=[];
 environment:Obj={};
 databasePath:string;
 layout:Obj;
 degradedCause:DegradedCause|undefined;
 constructor(readonly entry:string,readonly directory:string,readonly caseId:string,readonly globalTrace:(kind:string,data:Obj)=>void,readonly calibrationOptions?:{layout:Obj;createOptions:Obj}) {
  this.databasePath=join(directory,'archive.sqlite');
  this.layout=calibrationOptions?.layout??JSON.parse(readFileSync(resolve(entry,'../../storage-layout.json'),'utf8'));
  if(this.layout.implementationId==='claude-code'){
   const native=this.layout;
   this.layout={layoutVersion:'E0-SQL-LAYOUT-01',nativeProfile:'claude-native',declaration:native,
    authoritative:{log:{table:'archive_log',eventId:'event_id',body:'payload_bytes',header:'envelope_sha256'}},
    derived:native.derivedTables.map((d:Obj)=>({table:d.table,role:d.table==='source_index'?'source':d.table}))};
  }
  assert.equal(this.layout.layoutVersion,'E0-SQL-LAYOUT-01','supported declared storage layout');
 }
 identifier(value:string):string {assert.match(value,/^[A-Za-z_][A-Za-z0-9_]*$/);return '"'+value+'"';}
 async eraseDerived():Promise<void> {
  await this.mutate('F08',db=>{for(const d of this.layout.derived)db.exec('DELETE FROM '+this.identifier(d.table));});
 }
 async damage(kind:string,originalId:string,controlId:string):Promise<void> {
  const l=this.layout.authoritative.log,q=(v:string)=>this.identifier(v);
  await this.mutate('F09-'+kind,db=>{
   if(kind==='ordinary'||kind==='control')db.prepare('UPDATE '+q(l.table)+' SET '+q(kind==='control'&&this.layout.nativeProfile==='claude-native'?'control':l.body)+'=? WHERE '+q(l.eventId)+'=?').run('BROKEN',kind==='ordinary'?originalId:controlId);
   else if(kind==='scope')db.prepare('UPDATE '+q(l.table)+' SET '+q(l.header)+'=? WHERE '+q(l.eventId)+'=?').run('BROKEN',controlId);
   else if(kind==='missing-row')db.prepare('DELETE FROM '+q(l.table)+' WHERE '+q(l.eventId)+'=?').run(controlId);
   else if(kind==='source-index') {const d=this.layout.derived.find((x:Obj)=>x.role==='source');assert.ok(d);db.exec('DELETE FROM '+q(d.table));}
  },({control:'control-row',scope:'envelope','missing-row':'missing-row'} as Record<string,DegradedCause>)[kind]);
 }
 trace=(kind:string,data:Obj):void=>{
  const item:Obj={caseId:this.caseId,step:this.steps.length+1,kind,...data};
  if(kind==='send'){item.ctxRef='ctx-'+sha(JSON.stringify(data.trustedContext)).slice(0,16);item.inputs=data.input;}
  this.steps.push(item);
  appendFileSync(join(this.directory,'trace.jsonl'),JSON.stringify(item)+'\n');this.globalTrace(kind,item);
 };
 eq(actual:any,expected:any,label:string):void {
  this.assertions.push({label,expected,actual});assert.deepEqual(actual,expected,label);
 }
 ok(actual:any,label:string):void{this.eq(Boolean(actual),true,label);}
 recordEq(actual:Obj,expected:Obj,label:string):void {const [a,e]=recordPair(actual,expected);this.eq(a,e,label+' (CT-04 metadata semantics)');}
 deniedRead(r:Obj,label:string):void {this.assertions.push({label:label+' (CT-16 affected-scope refusal)',expected:'rejected or restricted recovery diagnostic, no handle or body',actual:r});verifyReadDenied(r);}
 view(result:Obj,command:string):Obj {
  const view=assertionView(result,command,this.degradedCause);
  if(JSON.stringify(view)!==JSON.stringify(result))this.trace('assertion-equivalence',{clause:'CT-04',command,degradedCause:this.degradedCause??null,observed:result,assertionView:view});
  return view;
 }
 snapshot(label:string):void {
  const dir=join(this.directory,'snapshots',label);mkdirSync(dir,{recursive:true});const files:Obj[]=[];
  for(const suffix of ['','-journal','-wal','-shm','.coordinator.lock']){
   const src=this.databasePath+suffix;if(!existsSync(src))continue;
   const dst=join(dir,'archive.sqlite'+suffix);copyFileSync(src,dst);files.push({source:src,copy:dst,sha256:sha(readFileSync(dst))});
  }
  this.trace('database-snapshot',{label,files});writeFileSync(join(dir,'MANIFEST.json'),JSON.stringify({label,files},null,2));
 }
 authorityCount(eventId?:string):number {
  const l=this.layout.authoritative.log,db=new Database(this.databasePath,{readonly:true,fileMustExist:true});
  try{const sql='SELECT COUNT(*) AS n FROM '+this.identifier(l.table);const row=(eventId===undefined?db.prepare(sql).get():db.prepare(sql+' WHERE '+this.identifier(l.eventId)+'=?').get(eventId)) as Obj;return row.n;}finally{db.close();}
 }
 async start(options:Obj={}):Promise<void> {
  this.client=new Client(this.entry,this.directory,this.trace);this.clients.push(this.client);
  const result=await this.call('create',{}, {databasePath:this.databasePath,storeId:'fixture-store',streamId:'fixture-stream',schemaVersion:1,
    fixtureAuthority:authority(),testIdSequence:fixture.idSequence,...this.calibrationOptions?.createOptions,...options});
  this.eq(result.status,'created','explicit create succeeds');this.environment={implementationReported:result.environment??null};
  if(!this.calibrationOptions){const db=new Database(this.databasePath,{readonly:true,fileMustExist:true});try{this.environment.runnerObserved={source:'runner read-only connection to the created SQLite file; connection-local pragmas are not implementation settings',...db.prepare('SELECT sqlite_version() AS sqliteVersion, sqlite_source_id() AS sqliteSourceId').get() as Obj,journalMode:db.pragma('journal_mode',{simple:true}),schemaVersion:db.pragma('schema_version',{simple:true})};}finally{db.close();}}
 }
 async reopen(options:Obj={}):Promise<Obj> {
  await this.client.stop();this.client=new Client(this.entry,this.directory,this.trace);this.clients.push(this.client);
  return this.call('open',{}, {databasePath:this.databasePath,...options});
 }
 call(command:string,c:Obj,input:Obj,plan?:Obj[]):Promise<Obj>{
  if(this.client.profile==='claude-native'){assertNativeInput(command,input);if(plan)nativePlan(plan);}
  return this.client.call(command,c,input,plan).then(r=>this.view(r,command));
 }
 save(id:string,r=record(),c=archive(),plan?:Obj[]):Promise<Obj>{return this.call('appendOriginal',c,{record:r,localOperationId:id},plan);}
 async pin(c=context(),query:Obj={stream:'archive',order:'logSeq-asc'}):Promise<string>{
  const r=await this.call('pinRead',c,{scopeId:c.scopeId,purpose:c.purpose,query});this.eq(r.status,'pinned','legal pin');return r.readHandle;
 }
 read(handle:string,id:string,c=context(),extra:Obj={}):Promise<Obj>{return this.call('readById',c,{readHandle:handle,eventId:id,...extra});}
 control(id:string,kind:string,targets:Obj[],extra:Obj={},c=controlContext(),plan?:Obj[]):Promise<Obj>{
  return this.call('acceptControl',c,{operationId:id,kind,targets,purposes:['history'],basisRefs:[],...extra},plan);
 }
 async list(c=context(),query:Obj={stream:'archive',order:'logSeq-asc'},pageSize=16):Promise<Obj[]> {
  const handle=await this.pin(c,query),out:Obj[]=[];let cursor=null;let count=0;
  do{const r=await this.call('readPage',c,{readHandle:handle,cursor,pageSize});this.eq(r.status,'page','legal page');
    out.push(...r.items);cursor=r.nextCursor;this.ok(++count<10000,'pagination terminates');}while(cursor);
  writeFileSync(join(this.directory,'controlled-export-'+sha(JSON.stringify(query)).slice(0,12)+'.jsonl'),out.map(x=>JSON.stringify(x)).join('\n')+'\n');return out;
 }
 async mutate(name:string,mutate:(db:Database.Database)=>void,degradedCause?:DegradedCause):Promise<void> {
  this.eq((await this.call('close',{},{})).status,'closed','close before external mutation');await this.client.stop();
  const before=join(this.directory,name+'-before.sqlite'),after=join(this.directory,name+'-after.sqlite');copyFileSync(this.databasePath,before);
  const d=new Database(this.databasePath);try{mutate(d);}finally{d.close();}
  copyFileSync(this.databasePath,after);
  const m={name,before,after,beforeSha256:sha(readFileSync(before)),afterSha256:sha(readFileSync(after)),externalClosedCopy:true};
  writeFileSync(join(this.directory,name+'-mutation.json'),JSON.stringify(m,null,2));this.trace('external-mutation',m);
  this.degradedCause=degradedCause;if(degradedCause)this.trace('integrity-cause',{clause:'CT-04',cause:degradedCause,mutation:name});
 }
 async finish():Promise<void>{for(const c of this.clients)await c.stop();}
}
