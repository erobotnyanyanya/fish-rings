import {spawn} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {loopVersion,supportedDshVersions} from './compatibility.mjs';
import {createRequire} from 'node:module';
import {join,resolve,dirname,basename} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
const dir=import.meta.dirname;
const require=createRequire(import.meta.url);
const hostImports=['cordis','dsh-llm','dsh-session','dsh-system-prompt','dsh-tools','dsh-tool-executor-native','dsh-session-projection','dsh-agent','dsh-agent-loop'];
function runtimeModules(){return Object.fromEntries(hostImports.map(name=>{const id='@deepseek-ai/'+name;return [id,pathToFileURL(require.resolve(id)).href];}));}
function recorderPackage(){try{return realpathSync(resolve(dirname(require.resolve('@deepseek-ai/dsh-agent-loop')),'../package.json'));}catch{return null;}}
function readRoots(modules){
 const roots=new Set([dir,resolve(dir,'../../package.json'),resolve(dir,'../../node_modules')]);
 // pnpm puts packages beside one another inside a node_modules store. Grant
 // code trees only, never the containing profile, DSH home or data directory.
 for(const path of [realpathSync(dir),recorderPackage(),...Object.values(modules).map(url=>realpathSync(fileURLToPath(url)))])if(path){
  for(let p=dirname(path);;p=dirname(p)){
   if(basename(p)==='node_modules'){
    roots.add(p);
    // Node's native permission check cannot stat Electron's virtual ASAR
    // directories; spell out descendants for this code-only tree explicitly.
    if(/[\\/]app\.asar[\\/]/.test(p))roots.add(join(p,'*'));
   }
   if(dirname(p)===p)break;
  }
 }
 return [...roots];
}
export function dshStatus(){
 let version;
 try{version=loopVersion(pathToFileURL(require.resolve('@deepseek-ai/dsh-agent-loop')));}catch{return {ready:false,message:'DSH 组件尚未安装完整。请在 DSH 插件管理中重新安装鱼的年轮；资料目录会保留。开发者可按测试说明准备依赖。'};}
 const ready=supportedDshVersions.includes(version);
 return {ready,version,message:ready?'DSH 隔离宿主已准备好；真实模型与 QQ 均未连接。':'DSH 版本不符，请重新准备。'};
}
export async function receiveDsh(_unused,{parts,conversation}){
 if(!dshStatus().ready)throw Error('dsh_not_ready');
 const modules=runtimeModules();
 return new Promise((resolvePromise,reject)=>{
  const env={SystemRoot:process.env.SystemRoot??'',WINDIR:process.env.WINDIR??'',PATH:process.env.PATH??'',LANG:'zh_CN.UTF-8'};
  // Desktop's Host is Electron RunAsNode. Keep this single runtime switch;
  // never inherit provider keys, NODE_OPTIONS, or the user's DSH home.
  if(process.versions.electron)env.ELECTRON_RUN_AS_NODE='1';
  const child=spawn(process.execPath,['--permission',...readRoots(modules).map(p=>'--allow-fs-read='+p),join(dir,'worker.mjs')],{cwd:dir,env,stdio:['pipe','pipe','pipe'],windowsHide:true});
  let out='',err='',settled=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolvePromise(value);};
  const timer=setTimeout(()=>{child.kill();finish(Error('dsh_timeout'));},20000);
  child.stdout.on('data',b=>{out+=b;if(out.length>2000000){child.kill();finish(Error('dsh_output_limit'));}});
  child.stderr.on('data',b=>{err=(err+b).slice(-4000);});
  child.on('error',e=>finish(e));child.on('exit',code=>{try{const r=JSON.parse(out);if(code!==0||!r.ok)throw Error(r.error??'dsh_failed',{cause:r.diagnostic});finish(null,r.receipt);}catch(e){finish(Error('dsh_failed: '+e.message+(out?'':' '+err),{cause:e.cause}));}});
  // A clean worker does not inherit DSH's host resolver (or NODE_OPTIONS).
  // Pass only these fixed code-module locations, never host config or services.
  child.stdin.on('error',e=>finish(e));child.stdin.end(JSON.stringify({parts,conversation,runtimeModules:modules}));
 });
}
