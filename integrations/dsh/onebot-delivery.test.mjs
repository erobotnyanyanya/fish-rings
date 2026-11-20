import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import Database from 'better-sqlite3';
import {qqDelivery} from './onebot-delivery.mjs';
const req=createRequire(import.meta.url);
const {WebSocketServer}=createRequire(req.resolve('dsh-onebot-qq/package.json'))('ws');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){for(let n=0;n<120;n++){if(await fn())return;await delay(25);}throw Error('fixture_timeout');}
test('真实 OneBot 客户端对接本地桥，单条语音预览及发往原私聊的回执',async t=>{
 const root=await mkdtemp(join(tmpdir(),'fish-rings-voice-'));
 const prev=[process.env.FISH_RINGS_ONEBOT_TOKEN,process.env.FISH_RINGS_ONEBOT_VOICE_DIR];process.env.FISH_RINGS_ONEBOT_TOKEN='synthetic-secret';process.env.FISH_RINGS_ONEBOT_VOICE_DIR=root;
 const wav=Buffer.alloc(46);wav.write('RIFF');wav.writeUInt32LE(38,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(2,40);
 const file=join(root,'silence.wav');await writeFile(file,wav);
 const db=new Database(':memory:'),srv=new WebSocketServer({host:'127.0.0.1',port:0});await new Promise(r=>srv.once('listening',r));
 let peer,deliveries=0,fileToReturn=file;
 const msg={post_type:'message',message_type:'private',user_id:2,sender:{user_id:2},self_id:1,message_id:85,message:[{type:'record',data:{file:'rec1'}}]};
 srv.on('connection',(ws,request)=>{assert.equal(request.headers.authorization,'Bearer synthetic-secret');peer=ws;ws.on('message',raw=>{
  const {action,echo,params}=JSON.parse(raw);let data;
  if(action==='get_login_info')data={user_id:1};else if(action==='get_msg')data=msg;else if(action==='get_record')data={file:fileToReturn};
  else if(action==='send_private_msg'){assert.equal(params.user_id,2);assert.deepEqual(params.message,[{type:'text',data:{text:'听到了'}}]);deliveries++;data={message_id:42};}
  else throw Error(action);
  ws.send(JSON.stringify({status:'ok',retcode:0,echo,data}));
 });});
 const bridge=qqDelivery(db);t.after(async()=>{await bridge.close();for(const p of srv.clients)p.terminate();await new Promise(r=>srv.close(r));db.close();
 for(const [i,k] of ['FISH_RINGS_ONEBOT_TOKEN','FISH_RINGS_ONEBOT_VOICE_DIR'].entries()){if(prev[i]===undefined)delete process.env[k];else process.env[k]=prev[i];}});
 await bridge.action({op:'start',confirm:true,bot:1,owner:2,rooms:['private:2'],members:[2],port:srv.address().port});await until(async()=>(await bridge.action({op:'state'})).connected);
 peer.send(JSON.stringify(msg));await until(async()=>(await bridge.action({op:'state'})).items.length);
 const [row]=(await bridge.action({op:'state'})).items;assert.equal((await bridge.action({op:'voice',id:row.id})).status,'unrecognized');
 fileToReturn=process.execPath;await assert.rejects(bridge.action({op:'voice',id:row.id}),/qq_voice_unavailable/);
 const reply={op:'reply',id:row.id,text:'听到了',confirm:true};assert.equal((await bridge.action(reply)).mid,42);await bridge.action(reply);assert.equal(deliveries,1);
});
