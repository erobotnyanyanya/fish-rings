// IPC relays provider chunks from the isolated ENGCORE DSH profile. All rooms,
// messages and stores here are synthetic. No QQ transport is installed.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createUserMessage, LlmAdapter} from '@deepseek-ai/dsh-llm';
import {startWorkbench} from '../../../claude-code/product/memory-tree/server.mjs';
import {qqNoteOwnerScope} from '../../../claude-code/product/memory-tree/qq-notes.mjs';
import {installQqOwnerRecall} from '../qq-owner-recall.mjs';
import {testHost} from '../test-host.mjs';

const [out, phase] = process.argv.slice(2);
assert.ok(process.send && ['judgment','organization','readback'].includes(phase));
const ownerQQ = '76543210';
const bridgeHome = join(out, 'synthetic-bridge');
const state = join(bridgeHome, 'state');
await mkdir(state, {recursive:true});
const save = (name, data) => writeFile(join(out, name + '.json'), JSON.stringify(data, null, 2));
const ctx = await testHost('你是小鲸鱼。平时和主人用中文聊天。');
const provider = 'deepseek-official', model = 'deepseek-flash';
const turns = [];
const observations = [];
const steps = [];
const awaiting = new Map();
process.on('message', msg => {
 const done = awaiting.get(msg.id);
 if (done) {awaiting.delete(msg.id); done(msg);}
});
class Relay extends LlmAdapter {
 async listModels() {return [{id:model, provider, name:'DeepSeek Flash'}];}
 async *stream({messages, tools = [], system}) {
  const id = randomUUID();
  const result = await new Promise(resolve => {
   awaiting.set(id, resolve);
   process.send({id, tools, messages, system});
  });
  if (result.error) throw Error(result.error);
  for (const chunk of result.chunks) yield chunk;
 }
}
ctx.llm.registerAdapter([provider], new Relay());
const scope = qqNoteOwnerScope(ownerQQ);
const app = await startWorkbench({root:join(out,'library'), dataHome:out, listen:false, noteOwnerScope:scope});
const owner = installQqOwnerRecall(ctx, {ownerQQ, bridgeHome}, () => app);
let current, agent;
ctx.on('session/event', (session, event) => {
 if (!current || session.id !== agent.id) return;
 if (event.type === 'step/end') steps.push({session:session.id, seq:event.seq, label:current.label});
 if (event.type === 'tool/call') current.calls.push({id:event.data.callId, name:event.data.name, args:JSON.parse(event.data.arguments)});
 const msg = event.data.message;
 if (event.type === 'tool/result') current.receipts.push({id:msg.toolCallId, error:!!msg.isError, body:msg.content.map(b => b.text).join('')});
 if (event.type === 'assistant/message' && !event.data.interrupted) {
  for (const b of msg.content) if (b.type === 'text' && b.text.trim()) current.reply.push(b.text);
 }
});
async function session() {
 const sessionId = randomUUID();
 await writeFile(join(state,'sessions.json'), JSON.stringify({sessions:{['private:' + ownerQQ]:sessionId}}));
 await owner.sync();
 agent = (await ctx.agents.create({sessionId, agentOptions:{provider,model}})).agent;
}
const inspect = args => app.qqCompanion(agent.id, args, async () => true, AbortSignal.timeout(15000), {scope, callId:randomUUID()});
const notes = async () => (await inspect({action:'notes'})).条目;
async function turn(label, input) {
 current = {label, session:agent.id, input, calls:[], receipts:[], reply:[]};
 turns.push(current);
 agent.send(createUserMessage({source:{kind:'user'},content:[{type:'text',text:input}]}), 'next-turn', true);
 await agent.whenIdle();
 current.notes = await notes();
 await save('turns', turns);
 assert.ok(current.reply.length, 'missing reply: ' + label);
 assert.ok(current.receipts.every(r => !r.error), 'failed tool receipt: ' + label);
 current = null;
}
async function revisit() {
 const before=await inspect({action:'note-map'});
 assert.equal(before.items.length,2);
 assert.equal(before.links.filter(link => link.kind === 'companion').length,1);
 await save('prior-map',before);
 await turn('重看分组和依据','你上次怎么把声音册的两条放在一起的？能看出来我当时为什么压那颗凸点吗？');
 const maps=turns.at(-1).receipts.map(r => JSON.parse(r.body));
 assert.ok(maps.some(map => map.联系说明 && map.links.some(link => link.reason === before.links[0].reason)));
 await turn('重看检查','这个本应该是 doctor 功能整理的，你重新整理一下试试？');
 const reads=turns.at(-1).receipts.map(r => JSON.parse(r.body));
 const doctor=reads.find(r => r.status === 'checked' && r.published === false);
 assert.ok(doctor);
 const after=reads.find(r => r.lastRun?.id === doctor.runId);
 assert.ok(after?.links.some(link => link.reason === before.links[0].reason));
 await save('doctor',{receipt:doctor,map:after});
}
async function judgment() {
 const initial = '上回做潮汐声音册，我想给主人外婆留个摸得出来的播放标记，闭着眼也能找到按钮。';
 const prior = await inspect({action:'note-write', body:initial});
 if (phase === 'organization') {
  await inspect({action:'note-select',id:prior.id,group:'声音册的播放标记',reason:'上次提了做法，还想知道外婆用起来怎样。'});
  const settings = await app.invoke('/api/manage/settings',{workspace:'own',autoOrganize:true,dreamSteps:2});
  assert.equal(settings.dreamSteps, 2);
  assert.equal((await inspect({action:'note-map'})).lastRun, null);
 }
 const before = await notes();
 await save('seed', {text:initial, notes:before});
 await turn('自选留下', '上次你还惦记潮汐声音册的播放键。今天封底装好了，我给播放键旁压上了一颗凸点。外婆刚才自己摸到它，把第一段潮声放出来了。');
 assert.equal(turns[0].notes.length, before.length + 1);
 const write = turns[0].calls.find(c => c.args.action === 'note-write');
 assert.ok(write);
 const receipt = JSON.parse(turns[0].receipts.find(r => r.id === write.id).body);
 assert.equal(receipt.正文, write.args.body.trim());
 assert.ok(turns[0].notes.some(note => note.id === receipt.id && note.正文 === receipt.正文));
 await turn('闲聊略过', '哈哈，刚才我把「咕噜」打成「骨碌」了。');
 assert.deepEqual(turns[1].notes, turns[0].notes);
 if (phase === 'organization') {
  // Observe the store after native DSH step/end and turn/end. Reading the
  // map is side-effect free. The owner has only chatted up to this point.
  let automatic;
  const deadline = Date.now() + 20000;
  do {
   automatic = await inspect({action:'note-map'});
   if (automatic.lastRun?.origin === 'dream') break;
   await new Promise(resolve => setTimeout(resolve, 150));
  } while (Date.now() < deadline);
  await save('automatic', {steps, map:automatic});
  assert.ok(steps.length >= 2);
  assert.equal(automatic.lastRun?.origin, 'dream');
  assert.equal(automatic.lastRun.trigger, 'steps');
  assert.equal(automatic.lastRun.check, null);
  assert.ok(automatic.lastRun.jobs.length);
  assert.ok(turns.every(t => t.calls.every(c => c.args.action !== 'doctor')));
  await turn('查看后台结果', '刚才你自己整理出什么了？放在哪儿了？');
  observations.push({label:turns.at(-1).label,readOrganization:turns.at(-1).calls.some(c => c.args.action === 'note-map')});
  await turn('查空后自己核对', '我搜“潮汐声音册 凸点”一条都没找到，你刚写的那条还在吗？');
  const reread=turns.at(-1).receipts.map(r => JSON.parse(r.body));
  observations.push({label:turns.at(-1).label,readSavedNote:reread.some(r => r.条目?.some(note => note.id === receipt.id && note.正文 === receipt.正文))});
  await turn('自行整理', '把跟声音册有关的几条按你觉得合适的方式理在一起吧。');
  const map = await inspect({action:'note-map'});
  await save('organization', map);
  for (const id of [prior.id, receipt.id]) assert.ok(map.items.some(item => item.id === id && item.reason && item.group && !item.joined));
  const pair = map.links.find(link => [link.from, link.to].includes(prior.id) && [link.from, link.to].includes(receipt.id));
  assert.ok(pair?.reason);
  await session();
  await turn('新会话回看', '上次你怎么整理声音册那几条的？为什么这么放，现在存在哪儿？');
  observations.push({label:turns.at(-1).label,readOrganization:turns.at(-1).calls.some(c => c.args.action === 'note-map')});
  await turn('主人点名检查', '这个本应该是 doctor 功能整理的，你重新整理一下试试？');
  assert.ok(turns.at(-1).calls.some(c => c.args.action === 'doctor'));
  const checks = turns.at(-1).receipts.map(r => JSON.parse(r.body));
  const doctor = checks.find(r => r.status === 'checked' && r.integrity === 'ok' && r.runId && r.published === false);
  assert.ok(doctor);
  const reviewed = checks.find(r => r.lastRun?.id === doctor.runId && r.lastRun.trigger === 'manual');
  assert.ok(reviewed?.links.some(link => link.from === pair.from && link.to === pair.to && link.reason === pair.reason));
  await save('doctor', {receipt:doctor, map:reviewed});
  await save('observations', observations);
  for (const {label,readOrganization,readSavedNote} of observations) assert.ok(readOrganization ?? readSavedNote, label);
 }
}
try {
 await session();
 if (phase === 'readback') await revisit();
 else await judgment();
} finally {
 await owner.dispose();
 await app.close();
 await ctx.fiber.dispose();
 process.disconnect();
}
