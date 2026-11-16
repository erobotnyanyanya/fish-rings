import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
test('stop protocol keeps interrupted/not_run statuses and closes only owned children',async()=>{
 const child=spawn(process.execPath,[resolve(import.meta.dirname,'../acceptance-entry.js'),'claude-code','FAULT-original','--diagnostic-unsealed'],{stdio:['pipe','pipe','pipe'],windowsHide:true});
 let stdout='',stderr='',stopped=false;
 child.stdout.on('data',b=>{stdout+=String(b);if(!stopped&&stdout.includes('PASS FAULT-original-F01')){stopped=true;child.stdin.write('stop\n');}});
 child.stderr.on('data',b=>stderr+=String(b));
 const code=await new Promise<number|null>((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(new Error('runner stop timeout'));},20000);child.on('exit',c=>{clearTimeout(timer);resolve(c);});});
 assert.equal(code,130,stderr);const reportPath=stdout.match(/REPORT (.+)report\.html/)?.[1];assert.ok(reportPath);
 const report=JSON.parse(readFileSync(reportPath+'report.json','utf8'));assert.equal(report.status,'incomplete');
 assert.ok(report.cases.some((c:{status:string})=>c.status==='not_run'));
 const traces=readFileSync(reportPath+'parent-trace.jsonl','utf8').trim().split('\n').map(s=>JSON.parse(s));
 const owned=new Set(traces.filter(x=>x.kind==='spawn-owned-child').map(x=>x.pid));
 for(const t of traces.filter(x=>x.kind==='parent-terminate-owned-child'))assert.ok(owned.has(t.pid));
 console.log('INTERRUPTION '+reportPath);
});
