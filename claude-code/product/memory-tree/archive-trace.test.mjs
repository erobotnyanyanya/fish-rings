import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MemoryTree} from './index.mjs';

test('诊断只记操作与结果，滚动日志不会截断原件或把正文再写一遍',async t=>{
 const home=fs.mkdtempSync(join(tmpdir(),'fish-trace-')),root=join(home,'owner');
 const trace=join(root,'archive-trace.jsonl');
 const tree=await MemoryTree.create(root,{dataHome:home});
 t.after(()=>tree.close());
 const text='这是只有原件才能出现的合成对话'.repeat(100);
 const old=await tree.appendOriginal(text);
 assert.equal((await tree.original(old.eventId)).text,text);
 const log=fs.readFileSync(trace,'utf8');
 assert.doesNotMatch(log,/合成对话|fixtureAuthority|trustedContext|databasePath/);
 assert.match(log,/readById/);
 fs.writeFileSync(trace,Buffer.alloc(4*1024*1024,32));
 assert.equal((await tree.original(old.eventId)).text,text);
 const next=fs.readFileSync(trace,'utf8');
 assert.ok(next.length<5000&&next.length>0);
 assert.doesNotMatch(next,/合成对话/);
});

test('诊断日志被备份占用时可以重开库、读写原话，解锁后恢复日志',async t=>{
 const home=fs.mkdtempSync(join(tmpdir(),'fish-trace-')),root=join(home,'owner');
 const trace=join(root,'archive-trace.jsonl');
 let tree=await MemoryTree.create(root,{dataHome:home});
 const old=await tree.appendOriginal('合成旧约定');
 await tree.close();tree=null;
 const before=fs.readFileSync(trace,'utf8');
 const original=fs.writeFileSync,seen=new Set(),warnings=[];
 let blocked=true;
 t.mock.method(fs,'writeFileSync',function(file,data,...args){
  if(blocked&&file===trace){
   seen.add(JSON.parse(data).direction);
   throw Object.assign(new Error('busy'),{code:'EBUSY'});
  }
  return original(file,data,...args);
 });
 const warn=process.emitWarning.bind(process);
 t.mock.method(process,'emitWarning',(message,options,...rest)=>{
  if(options?.code==='FISH_TRACE_BUSY')warnings.push(message);
  else warn(message,options,...rest);
 });
 syncBuiltinESMExports();
 try{
  tree=await MemoryTree.open(root,{dataHome:home});
  assert.equal((await tree.original(old.eventId)).text,'合成旧约定');
  const added=await tree.appendOriginal('合成新约定');
  assert.equal(fs.readFileSync(trace,'utf8'),before);
  assert.deepEqual([...seen].sort(),['receive','send']);
  assert.equal(warnings.length,1);
  assert.doesNotMatch(warnings[0],/合成/);
  blocked=false;
  await tree.close();tree=await MemoryTree.open(root,{dataHome:home});
  assert.equal((await tree.original(added.eventId)).text,'合成新约定');
  assert.ok(fs.readFileSync(trace,'utf8').length>before.length);
 }finally{
  t.mock.restoreAll();syncBuiltinESMExports();
  await tree?.close();
 }
});
