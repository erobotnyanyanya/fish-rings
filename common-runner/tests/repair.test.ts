import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,readFileSync,writeFileSync,existsSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { authority,fixture } from '../src/fixtures.js';
import { verifySeal } from '../src/seal.js';
const root=resolve(import.meta.dirname,'../..'),hash=(x:string)=>createHash('sha256').update(x).digest('hex');
test('default authority never widens frozen capabilities and does not mutate the fixture',()=>{
 const before=JSON.stringify(fixture.capabilities);assert.deepEqual(authority().capabilities,fixture.capabilities);authority();assert.equal(JSON.stringify(fixture.capabilities),before);
});
test('both seal formats verify live bytes; missing, altered and wrong-id seals fail identically',()=>{
 mkdirSync(join(root,'runs'),{recursive:true});const base=mkdtempSync(join(root,'runs/seal-regression-'));
 for(const id of ['codex','claude-code']){const r=join(base,id);mkdirSync(join(r,'records'),{recursive:true});mkdirSync(join(r,'dist'),{recursive:true});
  for(const name of ['acceptance-entry.ts','dist/acceptance-entry.js','package-lock.json'])writeFileSync(join(r,name),'original');
  assert.equal(verifySeal(r,id).verified,false);
  const files=['acceptance-entry.ts','dist/acceptance-entry.js','package-lock.json'].map(path=>({path,sha256:hash('original')}));
  if(id==='codex'){mkdirSync(join(r,'sealed/dist'),{recursive:true});for(const f of files)writeFileSync(join(r,'sealed',f.path),'original');const m=JSON.stringify({project:id,files});writeFileSync(join(r,'sealed/MANIFEST.json'),m);
   writeFileSync(join(r,'SEAL.json'),JSON.stringify({project:id,snapshotPath:join(r,'sealed'),manifestPath:join(r,'sealed/MANIFEST.json'),manifestSha256:hash(m)}));}
  else writeFileSync(join(r,'records/SEAL-seal-v1.json'),JSON.stringify({implementationId:id,sourceFiles:files,builtFiles:[],implementationRevision:hash(files.map(f=>f.path+':'+f.sha256).join('\n'))}));
  assert.equal(verifySeal(r,id).verified,true);assert.equal(verifySeal(r,id==='codex'?'claude-code':'codex').verified,false);
  writeFileSync(join(r,'dist/acceptance-entry.js'),'changed');assert.equal(verifySeal(r,id).verified,false);assert.ok(verifySeal(r,id).mismatches.includes('dist/acceptance-entry.js'));
 }
});
test('actual filtered diagnostic run is partial and leaves latest-report untouched',()=>{
 const latest=join(root,'latest-report.json'),before=existsSync(latest)?readFileSync(latest,'utf8'):null;
 const r=spawnSync(process.execPath,[join(root,'dist/acceptance-entry.js'),'claude-code','bytes-short','--diagnostic-unsealed'],{encoding:'utf8',windowsHide:true,timeout:20000});
 assert.equal(r.status,0,r.stderr);const p=r.stdout.match(/REPORT (.+)report\.html/)?.[1];assert.ok(p);
 const report=JSON.parse(readFileSync(p+'report.json','utf8'));assert.equal(report.status,'partial');assert.equal(report.selection.partial,true);assert.equal(report.selection.selected,1);
 assert.equal(existsSync(latest)?readFileSync(latest,'utf8'):null,before);
});
test('invalid explicit seal blocks execution without falling back to a current pointer',()=>{
 const r=spawnSync(process.execPath,[join(root,'dist/acceptance-entry.js'),'claude-code','bytes-short','--seal=records/SEAL-does-not-exist.json'],{encoding:'utf8',windowsHide:true,timeout:20000});
 assert.equal(r.status,2,r.stderr);const p=r.stdout.match(/REPORT (.+)report\.html/)?.[1];assert.ok(p);
 const report=JSON.parse(readFileSync(p+'report.json','utf8'));assert.equal(report.status,'blocked');assert.equal(report.summary.pass,0);assert.equal(report.summary.blocked,1);
 assert.ok(report.sealCheck.reason.includes('explicit seal missing'));assert.equal(existsSync(p+'parent-trace.jsonl'),false);
});

test('multiple native seals require an explicit selection; selected digest and bytes are both verified',()=>{
 const r=mkdtempSync(join(root,'runs/seal-selection-'));mkdirSync(join(r,'records'));mkdirSync(join(r,'dist'));
 const files=['acceptance-entry.ts','dist/acceptance-entry.js','package-lock.json'].map(path=>({path,sha256:hash('fixture')}));
 for(const f of files)writeFileSync(join(r,f.path),'fixture');
 const text=JSON.stringify({implementationId:'claude-code',sourceFiles:files,builtFiles:[],implementationRevision:hash(files.map(f=>f.path+':'+f.sha256).join('\n'))});
 for(const v of ['v1','v7'])writeFileSync(join(r,'records/SEAL-seal-'+v+'.json'),text);
 assert.match(verifySeal(r,'claude-code').reason!,/multiple seal records/);
 const selected=verifySeal(r,'claude-code','records/SEAL-seal-v7.json',hash(text));assert.equal(selected.verified,true);assert.equal(selected.sealSha256,hash(text));
 assert.equal(verifySeal(r,'claude-code','records/SEAL-seal-v7.json','0'.repeat(64)).verified,false);
 assert.equal(verifySeal(r,'claude-code','../outside.json').verified,false);
 writeFileSync(join(r,'dist/acceptance-entry.js'),'altered');assert.equal(verifySeal(r,'claude-code','records/SEAL-seal-v7.json').verified,false);
});
