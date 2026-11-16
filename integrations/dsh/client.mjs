import {spawn} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
const dir=import.meta.dirname;
export function dshStatus(){
 const packagePath=[join(dir,'node_modules/@deepseek-ai/dsh-agent-loop/package.json'),resolve(dir,'../../node_modules/@deepseek-ai/dsh-agent-loop/package.json')].find(existsSync);
 if(!packagePath)return {ready:false,message:'尚未准备 DSH 组件。请关闭页面后双击“打开鱼的年轮”完成准备。'};
 const version=JSON.parse(readFileSync(packagePath,'utf8')).version;
 return {ready:version==='0.2.2-rc.1',version,message:version==='0.2.2-rc.1'?'DSH 隔离宿主已准备好；真实模型与 QQ 均未连接。':'DSH 版本不符，请重新准备。'};
}
export async function receiveDsh(_unused,{parts,conversation}){
 if(!dshStatus().ready)throw Error('dsh_not_ready');
 return new Promise((resolvePromise,reject)=>{
  const env={SystemRoot:process.env.SystemRoot??'',WINDIR:process.env.WINDIR??'',PATH:process.env.PATH??'',LANG:'zh_CN.UTF-8'};
  const child=spawn(process.execPath,['--permission','--allow-fs-read='+dir,'--allow-fs-read='+resolve(dir,'../../package.json'),'--allow-fs-read='+resolve(dir,'../../node_modules'),join(dir,'worker.mjs')],{cwd:dir,env,stdio:['pipe','pipe','pipe'],windowsHide:true});
  let out='',err='',settled=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolvePromise(value);};
  const timer=setTimeout(()=>{child.kill();finish(Error('dsh_timeout'));},20000);
  child.stdout.on('data',b=>{out+=b;if(out.length>2000000){child.kill();finish(Error('dsh_output_limit'));}});
  child.stderr.on('data',b=>{err=(err+b).slice(-4000);});
  child.on('error',e=>finish(e));child.on('exit',code=>{try{const r=JSON.parse(out);if(code!==0||!r.ok)throw Error(r.error??'dsh_failed');finish(null,r.receipt);}catch(e){finish(Error('dsh_failed: '+e.message+(out?'':' '+err)));}});
  child.stdin.on('error',e=>finish(e));child.stdin.end(JSON.stringify({parts,conversation}));
 });
}
