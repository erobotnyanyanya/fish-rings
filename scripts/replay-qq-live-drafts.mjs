// DSH loads this one-shot rehearsal as a plugin in its own profile. Only synthetic QQ frames enter it.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

export const name='fish-rings-simulated-group-drafts';
export const inject=['llm'];
const cases=[
 {room:601,id:6100,plan:'我们约好周日上午九点去河口湿地拍白鹭，先在木栈道的蓝色路牌旁集合，再一起沿芦苇荡慢慢走。',reply:'去，照旧。',expect:'yielded'},
 {room:602,id:6200,plan:'我们约好周日下午三点去老码头画速写，在红砖钟楼门口集合，然后沿着河岸找个能看见吊桥的位置。',reply:'刚看到一张猫猫表情包，好好笑。',expect:'cited'},
 {room:603,id:6300,plan:'我们约好周日上午十点去花市选薄荷苗，在南门的种子摊前集合。',expect:'unknown'}
];
const members=[201,202,203],bot=901,rooms=cases.map(c=>'group:'+c.room);
async function until(predicate,ms=45000){
 const end=performance.now()+ms;
 do{if(await predicate())return;await sleep(8);}while(performance.now()<end);
 throw Error('rehearsal_timeout');
}
export function apply(ctx,config){
 const timer=setTimeout(()=>run(config,ctx.llm).catch(error=>writeFileSync(join(config.output,'live-error.json'),
  JSON.stringify({error:error.name,reason:String(error.message).slice(0,300)}),{flag:'wx'})),1200);
 ctx.effect(()=>()=>clearTimeout(timer));
}
export async function run(config,llm){
 assert.equal(config.syntheticLowDrafts,true);
 const output=resolve(config.output),pkg=realpathSync(config.packageRoot);
 const save=(file,data)=>writeFileSync(join(output,file),JSON.stringify(data,null,2),{flag:'wx'});
 for(const [file,count] of [['gate.json',30],['overlap.json',19]]){
  const g=JSON.parse(readFileSync(join(output,file)));
  assert.equal(g.results.length,count);assert.ok(g.results.every(r=>r.pass));
  assert.equal(g.failed.length+g.duplicateAfterReconnect+g.wrongRoom,0);
 }
 const req=createRequire(join(pkg,'package.json')),vendor=createRequire(req.resolve('dsh-onebot-qq/package.json'));
 const {WebSocketServer}=vendor('ws'),Database=req('better-sqlite3');
 const load=path=>import(pathToFileURL(join(pkg,path)));
 const {startBridge}=await load('integrations/dsh-cognition-plugin/index.mjs');
 const {startWorkbench}=await load('claude-code/product/memory-tree/server.mjs');
 save('live-start.json',{cases:cases.map(c=>c.id),maxRequests:cases.length});
 const token=randomBytes(32).toString('hex');
 const previousToken=process.env.FISH_RINGS_ONEBOT_TOKEN;process.env.FISH_RINGS_ONEBOT_TOKEN=token;
 const ws=new WebSocketServer({host:'127.0.0.1',port:0});
 await new Promise(r=>ws.once('listening',r));
 const port=ws.address().port,events=new Map(),sends=[],reads=[],trials=[];
 let peer,connections=0,current,model,app,db,calls=0;
 function emit(room,id,speaker,text){
  const event={time:Math.floor(Date.now()/1000),self_id:bot,post_type:'message',message_id:id,message_type:'group',group_id:room,user_id:speaker,
   sender:{user_id:speaker},message:[{type:'text',data:{text}}]};
  events.set(id,event);peer.send(JSON.stringify(event));
 }
 ws.on('connection',(socket,request)=>{
  assert.equal(request.headers.authorization,'Bearer '+token);peer=socket;connections++;
  socket.on('message',raw=>{
   const {action,params,echo}=JSON.parse(raw);
   let data;
   if(action==='get_login_info')data={user_id:bot};
   else if(action==='get_msg'){data=events.get(params.message_id);assert.ok(data);reads.push(data.group_id);}
   else if(action==='get_group_member_info'){assert.equal(params.user_id,201);data={user_id:params.user_id};}
   else if(action==='send_group_msg'){
    const {room,id,expect}=current.test;
    assert.equal(params.group_id,room);
    sends.push({id,room,text:params.message[0].data.text,at:performance.now()});
    if(expect==='unknown'){socket.terminate();return;} // Peer received it, the acknowledgment never left.
    data={message_id:50000+id};
   }else throw Error('unexpected OneBot action: '+action);
   socket.send(JSON.stringify({status:'ok',retcode:0,echo,data}));
  });
 });
 const lookup=(id)=>db.prepare('SELECT g.status FROM qq_received r LEFT JOIN qq_group_turn g USING(id) WHERE r.mid=?').get(id);
 const observed={
  async prepareCall(options,signal){
   assert.ok(current && ++calls<=cases.length);
   const row=current;
   const prepared=await llm.prepareCall(options,signal);
   assert.equal(prepared.config.provider,'deepseek-official');assert.equal(prepared.config.model,'deepseek-flash');
   assert.equal(prepared.config.reasoningEffort,'low');
   return {...prepared,async *stream(input){
    for await(const chunk of prepared.stream(input)){
     if(chunk.type==='text-delta'&&chunk.text){
      const now=performance.now(),c=row.test;
      row.first??=now;
      if(row.inserted && !row.captured && lookup(c.id+1)){
       row.captured=now;row.charactersBeforeReceipt=row.text.length;
      }
      row.text+=chunk.text;
      const threshold=Math.ceil(c.plan.length/2);
      if(c.reply && !row.inserted && row.text.length>=threshold){
       row.inserted=now;row.charactersAtInsert=row.text.length;
       emit(c.room,c.id+1,203,c.reply);
      }
     }
     yield chunk;
    }
    row.end=performance.now();
   }};
  }
 };
 try{
  model=await startBridge(observed,{listen:false,pairCode:randomBytes(32).toString('hex'),timeoutMs:35000});
  const home=join(output,'workbench'),root=join(home,'owner');
  app=await startWorkbench({root,dataHome:home,listen:false,simulatedQq:{bot,rooms,members,port,bridge:model}});
  db=new Database(join(root,'workbench.sqlite'),{readonly:true});
  const qq=b=>app.invoke('/api/library/qq-delivery',b);
  const scope={op:'start',confirm:true,autoGroup:true,bot,owner:201,rooms,members,port};
  await assert.rejects(qq({...scope,port:port===65535?port-1:port+1}),/qq_simulation_scope/);
  await qq(scope);
  const online=async()=>(await qq({op:'state'})).connected;
  await until(online);
  for(const c of cases){
   emit(c.room,c.id-1,202,c.plan);
   await until(()=>lookup(c.id-1)?.status!=='pending'&&lookup(c.id-1));
   current={test:c,text:'',start:performance.now()};
   const before=sends.length,readAt=reads.length;
   emit(c.room,c.id,201,'周日还去吗？');
   await until(()=>{const status=lookup(c.id)?.status;return status&&status!=='pending';});
   const done=performance.now(),row=current,sent=sends.slice(before);
   const ms=t=>t===undefined?null:Math.round((t-row.start)*10)/10;
   const result={id:c.id,room:c.room,plan:c.plan,interruption:c.reply??null,status:lookup(c.id).status,
    firstTextMs:ms(row.first),insertMs:ms(row.inserted),receiptObservedMs:ms(row.captured),
    insertedAtChars:row.charactersAtInsert??null,charsAfterReceipt:row.captured?row.text.length-row.charactersBeforeReceipt:0,
    modelFinishedMs:ms(row.end),terminalObservedMs:ms(done),draft:row.text,
    sends:sent.map(s=>({room:s.room,text:s.text,receivedMs:ms(s.at)})),sourceRooms:[...new Set(reads.slice(readAt))]};
   save('live-'+c.id+'.json',result);trials.push(result);
   assert.equal(result.status,c.expect);assert.ok(result.draft.trim());assert.deepEqual(result.sourceRooms,[c.room]);
   assert.doesNotMatch(result.draft,/没人确认|无人确认|还没[有人]*确认/);
   if(c.reply){
    assert.ok(row.captured && result.charsAfterReceipt>0,'human frame must be captured before a later visible model token');
    const fraction=result.insertedAtChars/result.draft.length;
    assert.ok(fraction>=0.30 && fraction<=0.75,'expected interruption in the middle of the draft');
   }
   assert.equal(sent.length,Number(c.expect!=='yielded'));
   if(sent.length)assert.equal(sent[0].text,row.text);
  }
  await until(async()=>connections>=2&&await online());
  const before=sends.length,bills=db.prepare('SELECT count(*) AS n FROM bill_calls').get().n;
  for(const event of [...events.values()])peer.send(JSON.stringify(event));
  emit(601,6900,203,'同步结束。');
  await until(()=>lookup(6900));
  assert.equal(db.prepare("SELECT count(*) AS n FROM qq_group_turn WHERE status='pending'").get().n,0);
  assert.equal(bills,cases.length);assert.equal(calls,cases.length);assert.equal(sends.length,before);
  for(const c of cases)assert.equal(lookup(c.id).status,c.expect);
  const receipts=db.prepare('SELECT status,count(*) AS n FROM qq_sent GROUP BY status ORDER BY status').all();
  assert.deepEqual(receipts,[{status:'acknowledged',n:1},{status:'unknown',n:1}]);
  save('live-results.json',{connections,bills,duplicateAfterReconnect:sends.length-before,wrongRoom:0,receipts,trials});
 }finally{
  try{await app?.close();}finally{
   db?.close();await model?.close();
   for(const socket of ws.clients)socket.terminate();
   await new Promise(r=>ws.close(r));
   if(previousToken===undefined)delete process.env.FISH_RINGS_ONEBOT_TOKEN;else process.env.FISH_RINGS_ONEBOT_TOKEN=previousToken;
  }
 }
}
