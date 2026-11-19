import {spawn,spawnSync} from 'node:child_process';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {ROOT,checkEnvironment} from './check-environment.mjs';

const action=process.argv[2];
const product=join(ROOT,'claude-code/product/memory-tree');
function run(args,cwd=ROOT){
 const r=spawnSync(process.execPath,args,{cwd,stdio:'inherit',windowsHide:true});
 if(r.error)throw r.error;
 if(r.status!==0)throw Error(`命令未通过（退出码 ${r.status??r.signal}）：${args.join(' ')}`);
}
function verifyCore(){
 const baseline=JSON.parse(readFileSync(join(ROOT,'baseline/core-build.json'),'utf8'));
 for(const f of baseline.builtFiles){const path=join(ROOT,'claude-code',f.path);
  if(!existsSync(path))throw Error('缺少底座构建，请先运行 npm run build。');
  const actual=createHash('sha256').update(readFileSync(path)).digest('hex');
  if(actual!==f.sha256)throw Error(`底座构建与 ${baseline.label} 不符：${f.path}。不要更改基准摘要来跳过核验。`);
 }
 console.log(`CORE VERIFIED ${baseline.builtFiles.length}/${baseline.builtFiles.length} (${baseline.label})`);
}
function productTests(){
 const files=readdirSync(product).filter(x=>x.endsWith('.test.mjs')).sort().map(x=>join(product,x));
 if(!files.length)throw Error('没有产品测试，不能记为通过。');
 run(['--test',...files]);
}
try{
 checkEnvironment();
 if(['build','start','test','product','dsh','demo','boundary'].includes(action))run([join(ROOT,'node_modules/typescript/bin/tsc'),'-p','tsconfig.plugin.json']);
 if(action==='build'){
  for(const name of ['claude-code','common-runner'])run([join(ROOT,'node_modules/typescript/bin/tsc'),'-p','tsconfig.json'],join(ROOT,name));
  verifyCore();
 }else if(action==='start'){
  verifyCore();
  const child=spawn(process.execPath,[join(product,'server.mjs')],{cwd:ROOT,stdio:'inherit',windowsHide:true});
  let closing=false;
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(!closing){closing=true;child.kill(signal);}});
  child.on('error',e=>{console.error(e.message);process.exitCode=1;});
  child.on('exit',code=>{process.exitCode=closing?0:code??1;});
 }else{
  verifyCore();
  const tests={core:()=>run(['tools/run-tests.mjs'],join(ROOT,'claude-code')),
   runner:()=>run(['tools/run-tests.mjs'],join(ROOT,'common-runner')),product:productTests,
   dsh:()=>run(['--test',...readdirSync(join(ROOT,'integrations/dsh')).filter(x=>x.endsWith('.test.mjs')).sort().map(x=>join(ROOT,'integrations/dsh',x))]),
   candidates:()=>run(['dist/acceptance-entry.js','claude-code','--diagnostic-unsealed','--no-publish-latest'],join(ROOT,'common-runner')),
   demo:()=>run([join(product,'demo.mjs')]),boundary:()=>run([join(product,'boundary-demo.mjs')])};
  if(action==='test'){tests.core();tests.runner();tests.product();tests.dsh();}
  else if(Object.hasOwn(tests,action))tests[action]();
  else throw Error('未知任务；参见 README 中的启动和测试命令。');
 }
}catch(e){console.error(e.message);process.exitCode=1;}
