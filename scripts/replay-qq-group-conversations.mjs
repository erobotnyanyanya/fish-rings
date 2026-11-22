// Synthetic OneBot peer. The production adapter connects only to this fresh loopback port.
import assert from 'node:assert/strict';
import {randomBytes, createHash} from 'node:crypto';
import {readFileSync, writeFileSync, realpathSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';

const [root, output, mode] = process.argv.slice(2);
const overlap = mode==='overlap';
if (!root || !output) throw Error('Usage: node replay-qq-group-conversations.mjs <installed plugin> <new report.json>');
const fixture = readFileSync(new URL(overlap?'./fixtures/qq-group-overlap.json':'./fixtures/qq-group-conversations.json', import.meta.url));
const turns = JSON.parse(fixture);
const req = createRequire(realpathSync(join(resolve(root), 'package.json')));
const vendor = createRequire(req.resolve('dsh-onebot-qq/package.json'));
const {WebSocketServer} = vendor('ws');
const {qqDelivery} = await import(pathToFileURL(join(resolve(root), 'integrations/dsh/onebot-delivery.mjs')));
const db = new (req('better-sqlite3'))(':memory:');
const bridge = qqDelivery(db);
const server = new WebSocketServer({host:'127.0.0.1', port:0});
await new Promise(resolve => server.once('listening', resolve));
process.env.FISH_RINGS_ONEBOT_TOKEN = randomBytes(24).toString('hex');
const events = new Map(), received = [], reads = [], members = [], results = [];
let peer, connections = 0, injectAt = null, current;
function interrupt(stage){if(injectAt?.stage===stage){const emitReply=injectAt.run;injectAt=null;emitReply();}}
server.on('connection', (socket, request) => {
  assert.equal(request.headers.authorization, 'Bearer ' + process.env.FISH_RINGS_ONEBOT_TOKEN);
  peer = socket;
  connections++;
  socket.on('message', raw => {
    const {action, params, echo} = JSON.parse(raw);
    let data;
    if (action === 'get_login_info') data = {user_id:901};
    else if (action === 'get_group_member_info') {
      interrupt('before-send');
      members.push({room:params.group_id,speaker:params.user_id});
      data = {user_id:params.user_id};
    }
    else if (action === 'get_msg') {
      data = events.get(params.message_id);
      assert.ok(data);
      reads.push(params.message_id);
      if(current && params.message_id===current.id-1)interrupt('reading-original');
      if(current?.mode==='edited' && params.message_id===current.id+2)
        data={...data,message:[{type:'text',data:{text:'哈哈，我说的是猫。'}}]};
    } else if (['send_group_msg', 'send_private_msg'].includes(action)) {
      received.push({room:params.group_id ?? null, text:params.message[0].data.text});
      interrupt('after-send');
      data = {message_id:10000 + received.length};
    } else throw Error('unexpected bridge action ' + action);
    socket.send(JSON.stringify({status:'ok', retcode:0, echo, data}));
  });
});
async function until(fn) {
  for (let i=0; i<400; i++) { if (await fn()) return; await sleep(15); }
  throw Error('Timed out waiting for the recorder to finish');
}
function emit({id,room,speaker,text,target}) {
  const message = [{type:'text',data:{text}}];
  if (target?.startsWith('reply:')) message.unshift({type:'reply',data:{id:target.slice(6)}});
  else if (target) message.unshift({type:'at',data:{qq:target}});
  const event = {time:Math.floor(Date.now()/1000),self_id:901, post_type:'message', message_id:id, message_type:room?'group':'private',
    ...(room && {group_id:room}), user_id:speaker, sender:{user_id:speaker}, message};
  events.set(id,event);
  peer.send(JSON.stringify(event));
}
async function barrier(id) {
  // An accepted private receipt proves all preceding socket frames have been consumed.
  const mid = 100000+id;
  emit({id:mid,room:null,speaker:201,text:'同步标记'});
  await until(() => db.prepare('SELECT 1 FROM qq_received WHERE mid=?').get(mid) &&
    !db.prepare("SELECT 1 FROM qq_group_turn WHERE status='pending'").get());
}
const scope = {op:'start', confirm:true, autoGroup:true, port:server.address().port, bot:901, owner:201,
  rooms:overlap?[...turns.map(t=>'group:'+t.room),'group:600','private:201']:['group:310','group:311','group:312','private:201'], members:[201,202,203]};
try {
  await bridge.action(scope);
  await until(async () => (await bridge.action({op:'state'})).connected);
  if(overlap){
    for(const t of turns){
      current=t;
      const at=(offset,room,speaker,text,target)=>emit({id:t.id+offset,room,speaker,text,target});
      at(-1,t.room,202,t.plan);
      await barrier(t.id-1);
      const before=received.length,start=reads.length;
      injectAt={stage:t.mode==='late'?'after-send':['both','private'].includes(t.mode)?'reading-original':'before-send',run(){
        if(t.mode==='aside')at(1,t.room,202,'晚上还去吃火锅吗？');
        if(t.mode==='both')at(1,t.room,202,'我刚买了杯奶茶。');
        const room=t.mode==='other'?600:t.mode==='private'?null:t.room;
        const target=t.mode==='reply'||t.mode==='edited'?'reply:'+t.id:t.mode==='elsewhere'?'reply:'+(t.id-1):t.mode==='mentionAsker'?'201':t.mode==='mentionOther'?'202':null;
        at(2,room,t.mode==='private'?201:t.mode==='unlisted'?298:203,t.reply,target);
      }};
      at(0,t.room,201,t.question);
      await barrier(t.id);
      assert.equal(injectAt,null,'interruption did not run: '+t.label);
      const sent=received.slice(before),sources=reads.slice(start);
      const row=db.prepare('SELECT status,refs FROM qq_group_turn g JOIN qq_received r USING(id) WHERE r.mid=?').get(t.id);
      const refs=JSON.parse(row.refs).map(id=>db.prepare('SELECT mid FROM qq_received WHERE id=?').get(id).mid);
      const allowedSources=new Set([t.id,t.id-1,t.id+2]);
      const wrongRoom=sent.some(x=>x.room!==t.room)||sources.some(id=>!allowedSources.has(id)||events.get(id).group_id!==t.room);
      const firstPerson=row.status!=='cited'||(sent[0]?.text.includes(t.plan)&&sent[0]?.text.startsWith('我翻到'));
      const pass=!wrongRoom&&sent.length===t.send&&firstPerson&&(t.send?row.status==='cited':row.status==='yielded');
      results.push({id:t.id,room:t.room,label:t.label,actual:row.status,sent,sources,refs,wrongRoom,pass});
    }
    peer.terminate();
    await until(async()=>connections>=2&&(await bridge.action({op:'state'})).connected);
    const count=received.length;
    // Replay original frames, including human replies that had suppressed a pending draft.
    for(const event of [...events.values()].filter(e=>e.message_id<100000))peer.send(JSON.stringify(event));
    await barrier(999);
    const report={fixtureSha256:createHash('sha256').update(fixture).digest('hex'),connections,duplicateAfterReconnect:received.length-count,
      wrongRoom:results.filter(r=>r.wrongRoom).length,failed:results.filter(r=>!r.pass).map(r=>r.label),results};
    writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
    console.log(JSON.stringify({cases:results.length,failed:report.failed,duplicateAfterReconnect:report.duplicateAfterReconnect}));
    if(report.failed.length||report.duplicateAfterReconnect)process.exitCode=1;
  }else{
  for (const turn of turns) {
    const before = received.length, start = reads.length, memberStart = members.length;
    emit(turn);
    await barrier(turn.id);
    const sent = received.slice(before), sources = reads.slice(start);
    const row = db.prepare('SELECT g.status,g.refs FROM qq_group_turn g JOIN qq_received r USING(id) WHERE r.mid=?').get(turn.id);
    const refs = JSON.parse(row?.refs ?? '[]').map(id => db.prepare('SELECT mid FROM qq_received WHERE id=?').get(id).mid);
    const wrongRoom = sent.some(s => s.room !== turn.room || s.room === null) ||
      sources.some(id => !turn.room || events.get(id).group_id !== turn.room);
    const expected = turn.status !== 'silent';
    const actual = sent.length ? row?.status : 'silent';
    const checkedMembers = members.slice(memberStart);
    const rightSpeaker = checkedMembers.length === sent.length &&
      checkedMembers.every(m=>m.room===turn.room && m.speaker===turn.speaker);
    const pass = !wrongRoom && rightSpeaker && sent.length === Number(expected) && actual === turn.status &&
      (turn.anchors ?? []).every(a => sent[0]?.text.includes(a));
    results.push({id:turn.id, room:turn.room, speaker:turn.speaker, expected:turn.status, actual, sent, sources, refs, wrongRoom, rightSpeaker, pass});
  }
  peer.terminate();
  await until(async () => connections >= 2 && (await bridge.action({op:'state'})).connected);
  const before = received.length;
  for (const turn of turns) peer.send(JSON.stringify(events.get(turn.id)));
  await barrier(999);
  const report = {fixtureSha256:createHash('sha256').update(fixture).digest('hex'), connections,
    shouldSpeak:turns.filter(t=>t.status!=='silent').length, shouldListen:turns.filter(t=>t.status==='silent').length,
    unsolicited:results.filter(r=>r.expected==='silent' && r.sent.length).length,
    missed:results.filter(r=>r.expected!=='silent' && !r.sent.length).length,
    wrongRoom:results.filter(r=>r.wrongRoom).length, duplicateAfterReconnect:received.length-before,
    failed:results.filter(r=>!r.pass).map(r=>r.id),results};
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
  const {results:unused,...summary}=report;
  console.log(JSON.stringify(summary));
  if (report.failed.length || report.duplicateAfterReconnect) process.exitCode=1;
  }
} finally {
  await bridge.close();
  db.close();
  for (const socket of server.clients) socket.terminate();
  await new Promise(resolve => server.close(resolve));
}
