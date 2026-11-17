// No network transport or subprocess is available to this dedicated worker.
import {syncBuiltinESMExports,registerHooks} from 'node:module';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import child from 'node:child_process';
let blockedCalls=0;
const deny=()=>{blockedCalls++;throw Error('isolated_worker_external_io_denied');};
for(const [object,names] of [[net,['connect','createConnection','createServer']],[tls,['connect','createServer']],[http,['request','get','createServer']],[https,['request','get','createServer']],[dgram,['createSocket']],[child,['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork']]])for(const name of names)object[name]=deny;
net.Socket.prototype.connect=deny;globalThis.fetch=deny;globalThis.WebSocket=class{constructor(){deny();}};syncBuiltinESMExports();
try{
 let text='';for await(const chunk of process.stdin){text+=chunk;if(text.length>100000)throw Error('dsh_input_limit');}
 const {runtimeModules,...input}=JSON.parse(text),hostUrl=new URL('./host.mjs',import.meta.url).href;
 const allowed=new Set(['cordis','dsh-llm','dsh-session','dsh-system-prompt','dsh-tools','dsh-tool-executor-native','dsh-session-projection','dsh-agent','dsh-agent-loop'].map(n=>'@deepseek-ai/'+n));
 if(!runtimeModules||Object.keys(runtimeModules).length!==allowed.size||Object.entries(runtimeModules).some(([n,url])=>!allowed.has(n)||typeof url!=='string'||!url.startsWith('file:')))throw Error('dsh_runtime_invalid');
 registerHooks({resolve(specifier,context,next){
  if(context.parentURL===hostUrl&&allowed.has(specifier))return next(runtimeModules[specifier],context);
  return next(specifier,context);
 }});
 const {assembleDsh}=await import('./host.mjs');
 const receipt=await assembleDsh(input);
 if(blockedCalls)throw Error('dsh_unexpected_external_io');
 process.stdout.write(JSON.stringify({ok:true,receipt:{...receipt,isolation:{networkEntrypointsDenied:true,unexpectedIoAttempts:blockedCalls,homeConfigurationLoaded:false,externalProviders:0,qqPlugins:0,tools:0}}}));
}catch(e){process.stdout.write(JSON.stringify({ok:false,error:e.message,diagnostic:{code:e.code,resource:e.resource}}));process.exitCode=1;}
