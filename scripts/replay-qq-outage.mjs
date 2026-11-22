// One simulated OneBot peer, two product processes, one durable library. All messages are synthetic.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdirSync,realpathSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

const [packageDir,outputArg,mode,portArg,offsetArg]=process.argv.slice(2);
if(!packageDir||!outputArg)throw Error('Usage: node replay-qq-outage.mjs <installed package> <new evidence directory>');
const pkg=realpathSync(packageDir),output=resolve(outputArg);
const scope={bot:901,owner:201,members:[201,202,203],rooms:['group:701','group:702','private:201']};
if(mode==='worker'){
 const wallNow=Date.now,offset=Number(offsetArg);
 Date.now=()=>wallNow()+offset;
 const {startWorkbench}=await import(pathToFileURL(join(pkg,'claude-code/product/memory-tree/server.mjs')));
 const dataHome=join(output,'library');
 const app=await startWorkbench({dataHome,root:join(dataHome,'owner'),listen:false});
 const api=b=>app.invoke('/api/library/qq-delivery',b);
 await api({...scope,op:'start',confirm:true,port:Number(portArg),autoGroup:true});
 for(let i=0;!(await api({op:'state'})).connected;i++){if(i===500)throw Error('peer not ready');await sleep(20);}
 process.on('message',async req=>{
  try{
   if(req.op==='close'){await app.close();process.send({id:req.id,ok:true},()=>process.disconnect());return;}
   const value=await api({op:'state'});process.send({id:req.id,value});
  }catch{process.send({id:req.id,error:'workbench action failed'});}
 });
 process.send({ready:true,pid:process.pid,clock:Date.now()});
}else{
 const req=createRequire(join(pkg,'package.json')),vendor=createRequire(req.resolve('dsh-onebot-qq/package.json'));
 mkdirSync(output); // An existing rehearsal is evidence.
 const ws=new (vendor('ws').WebSocketServer)({host:'127.0.0.1',port:0});
 await new Promise(r=>ws.once('listening',r));
 const token=randomBytes(24).toString('hex'),events=new Map(),sent=[],reads=[],connections=[],processes=[];
 const day=86400,now=Math.floor(Date.now()/1000),yesterday=now-day;
 const plan='我们约好周日去河口湿地拍白鹭。',other='我们约好周日去老码头画速写。',question='周日还去吗？';
 let socket,child,exitPromise,sequence=0,phase='昨天',hold=false;
 function frame(mid,group,user,text,time){
  return {self_id:901,post_type:'message',message_type:group?'group':'private',...(group?{group_id:group}:{}),
   user_id:user,sender:{user_id:user},message_id:mid,message:[{type:'text',data:{text}}],...(time===undefined?{}:{time})};
 }
 function emit(event){events.set(event.message_id,event);socket.send(JSON.stringify(event));}
 ws.on('connection',(peer,request)=>{
  assert.equal(request.headers.authorization,'Bearer '+token);
  socket=peer;connections.push(phase);
  peer.on('message',raw=>{
   const {action,params,echo}=JSON.parse(raw);let data;
   if(action==='get_login_info')data={user_id:901};
   else if(action==='get_group_member_info')data={user_id:params.user_id};
   else if(action==='get_msg'){
    reads.push({phase,mid:params.message_id});data=events.get(params.message_id);assert.ok(data);
    if(hold&&params.message_id===104)return;
   }else if(action==='send_group_msg'||action==='send_private_msg'){
    sent.push({phase,action,room:params.group_id??null,text:params.message[0].data.text});
    data={message_id:8000+sent.length};
   }else throw Error('unexpected action '+action);
   peer.send(JSON.stringify({status:'ok',retcode:0,echo,data}));
  });
 });
 async function boot(offset){
  child=fork(fileURLToPath(import.meta.url),[pkg,output,'worker',String(ws.address().port),String(offset)],{
   windowsHide:true,env:{...process.env,FISH_RINGS_ONEBOT_TOKEN:token},stdio:['ignore','ignore','inherit','ipc']});
  exitPromise=new Promise(r=>child.once('exit',r));
  const ready=await receive(x=>x.ready);processes.push({pid:ready.pid,clock:ready.clock});
 }
 function receive(matches,send){
  const target=child;
  return new Promise((resolve,reject)=>{
   const done=(err,value)=>{clearTimeout(timer);target.off('exit',exited);target.off('message',message);err?reject(err):resolve(value);};
   const exited=code=>done(Error('worker exited: '+code));
   const message=value=>{if(matches(value))done(value.error?Error(value.error):null,value);};
   const timer=setTimeout(()=>done(Error('worker did not answer')),45000);
   target.once('exit',exited);target.on('message',message);if(send)target.send(send);
  });
 }
 function rpc(op){const id=++sequence;return receive(x=>x.id===id,{id,op});}
 async function until(predicate){
  const end=performance.now()+20000;
  while(!await predicate()){if(performance.now()>=end)throw Error('timed out in '+phase);await sleep(20);}
 }
 async function statuses(){return new Map((await rpc('state')).value.items.map(x=>[x.mid,x.autoStatus]));}
 async function waitFor(mid,status){await until(async()=>(await statuses()).get(mid)===status);}
 const marker=(mid)=>frame(mid,null,201,'同步标记',now);
 try{
  await boot(-day*1000);
  const agreed=frame(101,701,202,plan,yesterday-60),answered=frame(103,701,201,question,yesterday);
  emit(agreed);emit(frame(102,702,203,other,yesterday-50));emit(answered);
  await waitFor(103,'cited');
  assert.equal(sent.length,1);assert.equal(sent[0].room,701);
  hold=true;emit(frame(104,701,201,question,yesterday));await until(()=>reads.some(x=>x.mid===104));
  assert.equal((await statuses()).get(104),'pending');
  socket.terminate();child.kill();await exitPromise;child=null;hold=false;
  phase='隔天补送';
  await boot(0);await waitFor(104,'silent');
  assert.notEqual(processes[0].pid,processes[1].pid);
  assert.ok(processes[1].clock-processes[0].clock>=day*1000);
  const deliveriesBefore=sent.length;
  const missing=frame(106,701,201,question);
  const backlog=[agreed,answered,frame(105,701,201,question,yesterday+120),missing,
   frame(107,702,203,question),frame(108,701,201,'第一个'),frame(109,701,201,question,0),
   frame(110,701,201,question,now+3600),frame(111,701,201,question,now-601),
   frame(112,702,203,question,yesterday),missing,answered];
  for(const event of backlog)emit(event);
  emit(marker(900));await until(async()=>(await statuses()).has(900));
  const seen=await statuses();
  for(const [mid,status] of [[103,'cited'],[104,'silent'],[105,'silent'],[106,'time_unknown'],[107,'time_unknown'],
    [108,'time_unknown'],[109,'time_unknown'],[110,'time_unknown'],[111,'silent'],[112,'silent']])assert.equal(seen.get(mid),status,'message '+mid);
  assert.equal(sent.length,deliveriesBefore);
  assert.deepEqual(reads.filter(x=>x.phase===phase),[]);
  phase='今天重问';
  const fresh=frame(113,701,201,question,Math.floor(Date.now()/1000));
  emit(fresh);await waitFor(113,'cited');assert.equal(sent.length,deliveriesBefore+1);
  const reply=sent.at(-1);assert.equal(reply.room,701);assert.equal(reply.action,'send_group_msg');
  assert.ok(reply.text.includes(plan));assert.ok(!reply.text.includes(other));
  const sourceIds=reads.filter(x=>x.phase===phase).map(x=>x.mid);
  assert.deepEqual([...new Set(sourceIds)].sort(),[101,113]);
  phase='重复投递';for(const event of [...backlog,fresh])emit(event);
  emit(marker(901));await until(async()=>(await statuses()).has(901));
  assert.equal(sent.length,2);assert.deepEqual(reads.filter(x=>x.phase===phase),[]);
  await rpc('close');await exitPromise;child=null;
  const db=new (req('better-sqlite3'))(join(output,'library/owner/workbench.sqlite'),{readonly:true});
  let billed,outbox;
  try{billed=db.prepare('SELECT count(*) AS n FROM bill_calls').get().n;
   outbox=db.prepare('SELECT status,count(*) AS n FROM qq_sent GROUP BY status').all();}finally{db.close();}
  assert.equal(billed,0);assert.deepEqual(outbox,[{status:'acknowledged',n:2}]);
  const report={version:req('./package.json').version,offlineHours:24,processes,connections,
   backlogFrames:backlog.length,replayedFrames:backlog.length+1,backlogDeliveries:0,
   recoveryStatuses:Object.fromEntries(seen),sourceIds,deliveries:sent,duplicates:0,wrongRoom:0,billed,outbox};
  writeFileSync(join(output,'outage.json'),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({deliveries:sent.length,backlogDeliveries:0,duplicates:0,billed}));
 }finally{
  if(child&&child.exitCode===null&&!child.killed){child.kill();await exitPromise;}
  for(const peer of ws.clients)peer.terminate();await new Promise(r=>ws.close(r));
 }
}
