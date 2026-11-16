import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { platform, release, arch } from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { scenarios } from './src/scenarios.js';
import './src/extra-scenarios.js';
import './src/audit-scenarios.js';
import './src/ct-scenarios.js';
import './src/closure-scenarios.js';
import { Harness } from './src/harness.js';
import { catalog, fixture, lab, sha } from './src/fixtures.js';
import type { Obj } from './src/client.js';
import { verifySeal } from './src/seal.js';
import { runState,canPublishLatest,exitCode } from './src/report-state.js';
import { MappingBlocked,nativeScenarioBlock } from './src/native-profile.js';
import {verifyInput} from './src/input-identity.js';
import {standInCodeReview} from './src/standin-failures.js';
import {catalogCoverage as buildCoverage,catalogGaps} from './src/catalog-coverage.js';

const id=process.argv[2]??'codex';
if(!['codex','claude-code'].includes(id))throw new Error('Implementation must be codex or claude-code');
const filter=process.argv.slice(3).find(x=>!x.startsWith('--'));
const diagnostic=process.argv.includes('--diagnostic-unsealed');
const publishLatest=false; // Never overwrite a historical latest-report pointer.
const runId=new Date().toISOString().replaceAll(':','-')+'-'+randomUUID().slice(0,8);
const output=join(lab,'common-runner','runs','candidate',id,runId);mkdirSync(output,{recursive:true});
const option=(name:string)=>process.argv.slice(3).find(x=>x.startsWith('--'+name+'='))?.slice(name.length+3);
const root=resolve(option('implementation-root')??join(lab,id)),entry=join(root,'dist/acceptance-entry.js');
const inputCheck=verifyInput(join(lab,'common-input'),'4f7db93e1c25df4e44e22ca5a199832886eaff57a96716b41e19d100d8280ac3');
const fingerprint=(directory:string):Obj[]=>{
 const files:string[]=[];
 const walk=(dir:string):void=>{if(!existsSync(dir))return;for(const e of readdirSync(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())walk(p);else files.push(p);}};
 walk(join(directory,'src'));walk(join(directory,'tests'));
 walk(join(directory,'dist/src'));
 for(const f of ['acceptance-entry.ts','dist/acceptance-entry.js','package.json','package-lock.json','tsconfig.json','storage-layout.json','ACTIVATION.json',
 'Validate.ps1','Build-Ui.ps1','E0Validation.cs','E0Validation.exe','打开验证.cmd'])if(existsSync(join(directory,f)))files.push(join(directory,f));
 return files.sort().map(path=>({path:path.slice(directory.length+1).replaceAll('\\','/'),sha256:sha(readFileSync(path))}));
};
const sealCheck=verifySeal(root,id,option('seal'),option('expected-seal-sha256'));
const sourceReadable=sealCheck.verified||diagnostic;
// Native layout/transport differences are not implementation test failures. They remain a visible common-interface gate.
const interfaceBlock=null;
const fingerprints={inputManifest:inputCheck.actualSha256,fixture:sha(readFileSync(join(lab,'common-input/fixtures/fixture-data.json'))),
 runner:fingerprint(join(lab,'common-runner')),implementation:sourceReadable?fingerprint(root):[]};
writeFileSync(join(output,'fingerprints.json'),JSON.stringify(fingerprints,null,2));
const revision=(list:Obj[])=>sha(JSON.stringify(list));
const results:Obj[]=[],resolved:Obj[]=[],environment:Obj={os:{platform:platform(),release:release(),arch:arch()},node:process.version,nodeBinarySha256:sha(readFileSync(process.execPath)),actualModel:'unknown',actualEffort:'unknown',legacyModelRecord:'ACTIVATION.json belongs to the original activation, not proof of this repair session',actual:{}};
environment.packages=Object.fromEntries(['typescript','better-sqlite3','node-addon-api','@types/node','@types/better-sqlite3','undici-types'].map(name=>[name,JSON.parse(readFileSync(join(lab,'node_modules',name,'package.json'),'utf8')).version]));
environment.npm=process.env['npm_config_user_agent']?.split(' ')[0]??'unknown (direct Node invocation)';
environment.sourceExport={mode:'standalone_diagnostic',originalInputManifestSha256:'cb9d41826ed31170b826ca2b2c9ef471f73e3c43c7050fb929bded4e6c9d331a',fullPrivateInputVerified:false};
environment.inputManifestVerification=inputCheck;
environment.sealCheck=sealCheck;environment.diagnosticUnsealed=diagnostic;
const active=new Set<Harness>();let interrupted=false;
const stop=()=>{interrupted=true;void Promise.all([...active].map(h=>h.finish()));};
process.on('SIGINT',stop);
process.on('SIGTERM',stop);
process.stdin.on('data',data=>{if(String(data).trim()==='stop')stop();});
const globalTrace=(kind:string,data:Obj)=>appendFileSync(join(output,'parent-trace.jsonl'),JSON.stringify({kind,...data})+'\n');
const esc=(s:unknown)=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function persist():void {
 const catalogCoverage=buildCoverage(catalog.cases,results,scenarios);
 const report={schemaVersion:1,packageId:'E0-CODE-02',locationRevision:'E01',implementationId:id,implementationRevision:revision(fingerprints.implementation),runnerRevision:revision(fingerprints.runner),
  fixtureRevision:fingerprints.fixture,inputManifest:fingerprints.inputManifest,inputManifestSha256:fingerprints.inputManifest,inputRevision:inputCheck.revision,inputBaselineLabel:inputCheck.approvedLabel,expectedInputManifestSha256:inputCheck.expectedSha256,environmentRef:'environment.json',authorizationRef:'standalone source export; copied CT-01..CT-18 normative input',formalAcceptance:'not_run',
  status:runState({partial:!!filter,diagnostic,interrupted,statuses:results.map(r=>r.status)}),
  selection:{filter:filter??null,partial:!!filter,scenarioTotal:scenarios.length,selected:scenarios.filter(s=>!filter||s.id.includes(filter)).length,diagnosticUnsealed:diagnostic},
  sealCheck,inputManifestVerification:inputCheck,interfaceBlock,nativeMappings:'CT-04 cause-bound assertion equivalence / CT-05+15 F04 / CT-16 refusal / CT-17 F03 stand-ins / CT-18 source event kinds; raw frames retained',protocolDisagreementsRef:'../../docs/PROVENANCE.md',standInErrorCodeReview:standInCodeReview(resolved),
  cases:results,groups:catalogCoverage.filter((c:Obj)=>/^E-T\d+$/.test(c.caseId)).map((c:Obj)=>({...c,status:c.executionStatus==='fail'?'fail':'not_run',reason:'Formal coverage and runner truth not independently reviewed'})),
  catalogCoverage,summary:{pass:results.filter(r=>r.status==='pass').length,fail:results.filter(r=>r.status==='fail').length,blocked:results.filter(r=>r.status==='blocked').length,notRun:results.filter(r=>r.status==='not_run').length,
   ...catalogGaps(catalogCoverage)},
  limitations:['Codex now maintains the selected Claude mainline and runner. This run is maintainer verification, not independent approval.',
   'EV3 internal SQLite I/O interruption, real power loss and real disk-full/OS permission failures not tested.',
   'EVH, real bot/chat/account/credentials/model API/ENGCORE not accessed.',
   'Frozen capability purposes/operations/targets are unchanged. Native interface mappings require common review; no formal dual comparison.',
   'Self-consistent old backup without external evidence cannot be detected as stale.',
   'CORRUPT follow-up coverage is limited to pinRead and appendOriginal, not every operation.',
   'Recovery reopen tests resupply a gap declaration; persistence without redeclaration remains untested.',
   'head-mismatch DEGRADED equivalence has unit coverage only; no physical head-mismatch scenario was injected.',
   'DEGRADED or RECOVERY_UNKNOWN for unknown required controls and duplicate sources is a runner interpretation, not an enumerated shared equivalence.',
   'CT-15 rejected with a contradictory commit field remains an open reading; receipt acceptance alone never overrides database truth.',
   'CT-17 stage placement still requires source-location review; frame tags and black-box results alone do not prove the hook location. Native FAIL hooks are not continued by the parent; a hook waiting for continuation times out and fails.',
   'CT-18 compares known record metadata and named delivery keys; arbitrary unknown envelope fields and natural-language delivery claims are not exhaustively recognized.',
   'Each scenario stops on its first failed assertion; assertion count is not a coverage measure.',
   'CT-17 errors are EV1 substitutes. All three classes and distinct error codes are checked only when their mapped subcases execute.']};
 writeFileSync(join(output,'report.json'),JSON.stringify(report,null,2));
 writeFileSync(join(output,'environment.json'),JSON.stringify(environment,null,2));
 writeFileSync(join(output,'resolved-cases.json'),JSON.stringify({schemaVersion:1,fixture:'E0-FIX-01',cases:resolved,catalogCoverage},null,2));
 writeFileSync(join(output,'report.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>E0 合成验证报告</title><style>body{font:16px system-ui;max-width:1200px;margin:40px auto;padding:0 24px;background:#f7f8fa;color:#192536}table{border-collapse:collapse;width:100%;background:white}td,th{border:1px solid #ccd4df;padding:9px;text-align:left}pre{white-space:pre-wrap}.pass{color:#17683b}.fail{color:#ad2631}</style><h1>E0 + 最小 K1 合成验证</h1><p>实现 '+esc(id)+' · '+esc(runId)+'</p><p><b>'+esc(report.status)+'</b> · 实际子项 pass '+report.summary.pass+' / fail '+report.summary.fail+' / blocked '+report.summary.blocked+' / not_run '+report.summary.notRun+'</p><p>运行器与真值尚待非实现方核对；十组正式验收未完成。本页不裁定赢家。</p><p><a href="report.json">完整 JSON</a> · <a href="resolved-cases.json">实际步骤与断言</a> · <a href="environment.json">环境</a> · <a href="fingerprints.json">指纹</a> · <a href="parent-trace.jsonl">父进程原始记录</a></p><table><tr><th>子项</th><th>结果</th><th>覆盖引用</th><th>说明</th></tr>'+results.map(r=>'<tr><td>'+esc(r.caseId)+'</td><td class="'+esc(r.status)+'">'+esc(r.status)+'</td><td>'+esc(r.covers.join(', '))+'</td><td>'+esc(r.error??r.description)+'</td></tr>').join('')+'</table><h2>未测与证据边界</h2><ul>'+report.limitations.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul><h2>目录映射与未完成项（分列）</h2><pre>'+esc(JSON.stringify(catalogGaps(catalogCoverage),null,2))+'</pre></html>');
}
const available=existsSync(entry)&&sourceReadable&&inputCheck.verified&&!interfaceBlock;
const selected=scenarios.filter(s=>!filter||s.id.includes(filter));
for(const s of selected){
 if(interrupted){results.push({caseId:s.id,covers:s.covers,status:'not_run',reason:'run interrupted before this subcase'});continue;}
 if(!available){results.push({caseId:s.id,covers:s.covers,status:'blocked',reason:!inputCheck.verified?'input fingerprint verification failed: '+[...inputCheck.errors,...inputCheck.mismatches].join('; '):!sourceReadable?sealCheck.reason:!existsSync(entry)?'compiled entry missing':interfaceBlock});continue;}
 const mappingBlock=id==='claude-code'?nativeScenarioBlock(s.id):null;
 if(mappingBlock){results.push({caseId:s.id,covers:s.covers,status:'blocked',reason:mappingBlock});continue;}
 const directory=join(output,s.id);mkdirSync(directory);let h:Harness|undefined;
 let status='pass',error:string|undefined;
 try{h=new Harness(entry,directory,s.id,globalTrace);active.add(h);await s.run(h);}catch(e){status=interrupted?'incomplete':e instanceof MappingBlocked?'blocked':h?'fail':'blocked';error=e instanceof Error?e.message:String(e);}
 finally{if(h){await h.finish();active.delete(h);}}
 if(!h){results.push({caseId:s.id,covers:s.covers,status,error,evidencePath:directory});persist();continue;}
 environment.actual=h.environment;
 const result:Obj={caseId:s.id,subcase:s.id,covers:s.covers,description:s.description,status,evidenceType:s.evidence,assertionCount:h.assertions.length,evidencePath:directory};if(error)result.error=error;
 result.ctxRefs=[...new Set(h.steps.filter(x=>x.ctxRef).map(x=>x.ctxRef))];result.inputTraceRef=join(directory,'trace.jsonl');
 result.faultBranches=h.steps.filter(x=>x.type==='hook').map(x=>({hookId:x.hookId,operationClass:x.operationClass,operationIdentity:x.operationIdentity}));
 results.push(result);resolved.push({caseId:s.id,covers:s.covers,description:s.description,contexts:Object.fromEntries(h.steps.filter(x=>x.ctxRef).map(x=>[x.ctxRef,x.trustedContext])),steps:h.steps,barriers:h.steps.filter(x=>x.type==='hook'||x.kind==='barrier-release'),assertions:h.assertions});
 console.log(status.toUpperCase()+' '+s.id+(error?' '+error:''));persist();
}
if(!selected.length)results.push({caseId:'selection',covers:[],status:'not_run',reason:'no matching scenarios'});
const codeReview=standInCodeReview(resolved);
for(const caseId of codeReview.badCaseIds){const r=results.find(r=>r.caseId===caseId);if(r){r.status='fail';r.error='CT-17 storage failure categories were not distinguishable; see standInErrorCodeReview';console.log('FAIL '+caseId+' '+r.error);}}
persist();if(publishLatest&&canPublishLatest({partial:!!filter,diagnostic,interrupted,available}))writeFileSync(join(lab,'common-runner','latest-report.json'),JSON.stringify({implementation:id,runId,path:join(output,'report.html')},null,2));
console.log('REPORT '+join(output,'report.html'));
process.stdin.destroy();
process.exitCode=exitCode({interrupted,available,selected:selected.length,statuses:results.map(r=>r.status)});
