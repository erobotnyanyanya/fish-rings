import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync,existsSync,readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join,resolve } from 'node:path';
import {nativeResult,nativePlan,nativeInput} from './native-profile.js';
export type Obj = Record<string, any>;
export class Client {
  child: ChildProcessWithoutNullStreams;
  seq=0;
  pending=new Map<string,{resolve:(x:Obj)=>void;reject:(x:Error)=>void;timer:NodeJS.Timeout}>();
  hooks:Obj[]=[];
  hookWaiters:{resolve:(x:Obj)=>void;reject:(e:Error)=>void;timer:NodeJS.Timeout}[]=[];
  lastResult:Obj|undefined;
  exit:Promise<void>;
  profile='codex-native';
  constructor(readonly entry:string,readonly directory:string,readonly trace:(kind:string,data:Obj)=>void) {
    const layout=resolve(entry,'../../storage-layout.json');
    if(existsSync(layout)&&JSON.parse(readFileSync(layout,'utf8')).implementationId==='claude-code')this.profile='claude-native';
    this.child=spawn(process.execPath,[entry],{stdio:['pipe','pipe','pipe'],windowsHide:true,cwd:directory});
    trace('spawn-owned-child',{pid:this.child.pid,entry});
    this.exit=new Promise(res=>this.child.once('exit',(code,signal)=>{
      trace('exit',{code,signal}); for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(new Error('child exited'));}this.pending.clear();
      for(const w of this.hookWaiters.splice(0)){clearTimeout(w.timer);w.reject(new Error('child exited before hook'));}res();
    }));
    this.child.stderr.on('data',b=>appendFileSync(join(directory,'child-stderr.txt'),b));
    this.child.once('error',e=>{trace('spawn-error',{message:e.message});for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(e);}this.pending.clear();});
    createInterface({input:this.child.stdout,crlfDelay:Infinity}).on('line',line=>{
      let f:Obj;try{f=JSON.parse(line);}catch{trace('invalid-stdout',{line});return;}
      trace('receive',f);
      if(this.profile==='claude-native'&&f.hook){f={...f.hook,type:'hook',nativeHook:true};trace('mapped-hook',f);}
      if(f.type==='hook'){const w=this.hookWaiters.shift();if(w){clearTimeout(w.timer);w.resolve(f);}else this.hooks.push(f);return;}
      const p=this.pending.get(f.requestId);if(p){clearTimeout(p.timer);this.pending.delete(f.requestId);this.lastResult=f.result.status==='armed'?undefined:f.result;const mapped=nativeResult(f.result,this.profile);if(this.profile==='claude-native')trace('mapped-result',{requestId:f.requestId,result:mapped});p.resolve(mapped);
       if(this.pending.size===0&&f.result.status!=='armed')for(const w of this.hookWaiters.splice(0)){clearTimeout(w.timer);w.reject(new Error('business result arrived without requested hook: '+JSON.stringify(f.result)));}}
    });
  }
  async call(command:string,context:Obj,input:Obj,testPlan?:Obj[]):Promise<Obj> {
    this.lastResult=undefined;
    if(this.profile==='claude-native'){
      input=nativeInput(command,input);
      if(testPlan){const armed=await this.call('armFaults',{}, {faultPlan:nativePlan(testPlan)});if(armed.status!=='armed')throw new Error('native fault plan was not armed');}
    }
    this.lastResult=undefined;
    const requestId='r'+(++this.seq),frame:Obj={protocol:'E0-AI-01',requestId,command,trustedContext:context,input};
    if(testPlan&&this.profile!=='claude-native')frame.testPlan=testPlan;
    this.trace('send',frame);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(requestId);reject(new Error('request timeout: '+command));},15000);
      this.pending.set(requestId,{resolve,reject,timer});
      this.child.stdin.write(JSON.stringify(frame)+'\n');
    });
  }
  nextHook():Promise<Obj> {
    const h=this.hooks.shift();if(h)return Promise.resolve(h);
    if(this.pending.size===0&&this.lastResult)return Promise.reject(new Error('request finished without hook: '+JSON.stringify(this.lastResult)));
    return new Promise((resolve,reject)=>{const waiter={resolve,reject,timer:setTimeout(()=>{this.hookWaiters=this.hookWaiters.filter(x=>x!==waiter);reject(new Error('hook timeout'));},15000)};this.hookWaiters.push(waiter);});
  }
  continue(h:Obj):void {
    if(h.nativeHook){const f={hookResponse:{hookId:h.hookId,action:'continue'}};this.trace('barrier-release',f);this.child.stdin.write(JSON.stringify(f)+'\n');return;}
    const f={protocol:'E0-AI-01',command:'testContinue',hookToken:h.hookToken};this.trace('barrier-release',f);this.child.stdin.write(JSON.stringify(f)+'\n');
  }
  async stop():Promise<void> {
    if(this.child.exitCode===null){this.trace('parent-terminate-owned-child',{pid:this.child.pid});this.child.kill();}
    await this.exit;
  }
}
