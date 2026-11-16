import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,cpSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {verifyInput,approvedInput} from '../src/input-identity.js';
import {catalogCoverage,catalogGaps} from '../src/catalog-coverage.js';
const root=resolve(import.meta.dirname,'../..'),sha=(s:string)=>createHash('sha256').update(s).digest('hex');
mkdirSync(join(root,'runs'),{recursive:true});
const exportInputSha256='4f7db93e1c25df4e44e22ca5a199832886eaff57a96716b41e19d100d8280ac3';
test('pinned input rejects missing, malformed, substituted, altered and unlisted materials',()=>{
 const d=mkdtempSync(join(root,'runs/input-identity-'));assert.equal(verifyInput(d).verified,false);
 writeFileSync(join(d,'MANIFEST.json'),'{bad');assert.equal(verifyInput(d).verified,false);
 writeFileSync(join(d,'a.md'),'fixture');const m=JSON.stringify({files:[{path:'a.md',sha256:sha('fixture')}]});writeFileSync(join(d,'MANIFEST.json'),m);
 assert.equal(verifyInput(d).verified,false,'self-consistent substitute is not approved');assert.equal(verifyInput(d,sha(m)).verified,true);
 writeFileSync(join(d,'a.md'),'altered');assert.deepEqual(verifyInput(d,sha(m)).mismatches,['a.md']);writeFileSync(join(d,'a.md'),'fixture');
 writeFileSync(join(d,'extra.md'),'extra');assert.deepEqual(verifyInput(d,sha(m)).extras,['extra.md']);
 const traversal=JSON.stringify({files:[{path:'../outside',sha256:sha('x')}]});writeFileSync(join(d,'MANIFEST.json'),traversal);assert.equal(verifyInput(d,sha(traversal)).verified,false);
 const exported=verifyInput(resolve(root,'../common-input'),exportInputSha256);
 assert.equal(exported.actualSha256,exportInputSha256);assert.equal(exported.verified,true);
 assert.equal(verifyInput(resolve(root,'../common-input')).verified,false,'export subset must not impersonate the complete approved archive');
 assert.equal(approvedInput.sha256,'cb9d41826ed31170b826ca2b2c9ef471f73e3c43c7050fb929bded4e6c9d331a');
});
test('missing MANIFEST produces an actual blocked report in an isolated lab, without spawning an implementation',()=>{
 const base=mkdtempSync(join(root,'runs/missing-input-report-')),r=join(base,'common-runner');mkdirSync(r);
 cpSync(join(root,'dist'),join(r,'dist'),{recursive:true});cpSync(resolve(root,'../common-input/fixtures'),join(base,'common-input/fixtures'),{recursive:true});
 cpSync(resolve(root,'../node_modules'),join(base,'node_modules'),{recursive:true});
 const p=spawnSync(process.execPath,[join(r,'dist/acceptance-entry.js'),'claude-code','bytes-short','--no-publish-latest'],{encoding:'utf8',windowsHide:true,timeout:20000});
 assert.equal(p.status,2,p.stderr);const path=p.stdout.match(/REPORT (.+)report\.html/)?.[1];assert.ok(path);
 const report=JSON.parse(readFileSync(path+'report.json','utf8'));assert.equal(report.status,'blocked');assert.equal(report.inputManifest,null);assert.equal(report.summary.pass,0);assert.equal(report.summary.blocked,1);assert.equal(report.inputManifestVerification.verified,false);assert.equal(existsSync(path+'parent-trace.jsonl'),false);
 console.log('MISSING_INPUT_REPORT '+path);
});
test('catalog reports distinguish no mapping, blocked, unselected and failed cases',()=>{
 const cases=['absent','blocked','unselected','failed','done'].map(caseId=>({caseId}));
 const defs=cases.slice(1).map(c=>({caseId:'test-'+c.caseId,covers:[c.caseId]}));
 const result=defs.filter(d=>d.covers[0]!=='unselected').map(d=>({...d,status:d.covers[0]==='blocked'?'blocked':d.covers[0]==='failed'?'fail':'pass'}));
 assert.deepEqual(catalogGaps(catalogCoverage(cases,result,defs)),{unmappedCatalogEntries:['absent'],blockedCatalogEntries:['blocked'],incompleteCatalogEntries:['unselected'],failedCatalogEntries:['failed']});
});
test('N1 partial selection stays incomplete until every mapped subcase passed',()=>{
 const cases=[{caseId:'E-T06'}],defs=[{id:'CT-03-chain-issuer',covers:['E-T06']},{id:'second',covers:['E-T06']}];
 const one=[{caseId:defs[0]!.id,covers:['E-T06'],status:'pass'}];
 const partial=catalogCoverage(cases,one,defs);assert.equal(partial[0]!.executionStatus,'not_run');assert.deepEqual(partial[0]!.unselectedSubcases,['second']);assert.deepEqual(catalogGaps(partial).incompleteCatalogEntries,['E-T06']);
 const full=catalogCoverage(cases,[...one,{caseId:'second',covers:['E-T06'],status:'pass'}],defs);assert.equal(full[0]!.executionStatus,'executed_candidate');assert.deepEqual(catalogGaps(full).incompleteCatalogEntries,[]);
});
