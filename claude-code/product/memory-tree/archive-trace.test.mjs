import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {MemoryTree} from './index.mjs';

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
