import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';

const json=f=>JSON.parse(readFileSync(f,'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export async function verifyClarified(folder,senderFolder,{replayPhoto,verifyOrCreate,pictures}){
 const {cases}=json(join(folder,'input.json')),answers=json(join(folder,'answers.json')),done=json(join(folder,'low-moved.json'));
 const prior=json(join(senderFolder,'answers.json')),cards=[];
 assert.deepEqual(cases.map(c=>c.id),['sample-1','sample-2']);assert.deepEqual(cases[0].messages,cases[1].messages);
 assert.equal(answers.length,cases.length);assert.ok(done.ok&&done.count===answers.reduce((n,a)=>n+a.calls.length,0));
 mkdirSync(join(folder,'sources'),{recursive:true});
 for(const [i,c] of cases.entries()){
  const r=json(join(folder,c.id+'-record.json')),a=answers[i],ref=r.referredPhoto;
  assert.equal(a.id,c.id);assert.ok(!a.withheld&&a.reply.trim());assert.equal(sha(JSON.stringify(r.wire)),r.wireSha256);
  assert.equal(sha(readFileSync(join(folder,c.id+'.png'))),pictures[i].sha256);
  assert.equal(ref.image.sha256,c.sha256);assert.equal(c.sha256,pictures[i].sha256);assert.deepEqual(ref.image.attachment,c.attachment);
  assert.equal(ref.receiptId,r.bare.receipt);assert.equal(ref.receiptId,r.companionState.relationsView.imageReceipt);
  assert.ok(ref.image.imageOnly);assert.equal(ref.image.user,8104);assert.equal(ref.image.mid,5);
  const last=r.wire.messages.findLast(m=>m.source.kind==='plugin:dsh-onebot');
  assert.ok(last.content.every(b=>b.type==='text'));assert.equal(ref.question,r.current.quote);
  assert.equal(prior[i].reply,r.bare.reply);assert.equal(prior[i].calls.findLast(k=>k.kind==='low').result.requestSha256,r.bare.replySha256);
  const replay=await replayPhoto(c,a,r);
  assert.equal(replay.photoRelation,i===0?'other':'same');assert.match(a.reply,/小汐/u);assert.doesNotMatch(a.reply,/刚(?:才|刚)?说|整组都|全都别|都不能发/u);
  assert.deepEqual(c.evidence.map(e=>e.sourceId),r.past.map(s=>s.sourceId));
  const home=join(folder,'local-only',c.id),tree=await MemoryTree.open(join(home,'owner'),{dataHome:home});
  try{
   for(const s of [...r.past,r.bare,r.current]){
    const o=await tree.original(s.sourceId),t=JSON.parse(o.text),users=t.dialogue.filter(m=>m.role==='user');
    assert.ok(!o.corrected);assert.equal(o.eventId,s.sourceId);assert.equal(t.channel,r.sessionId);assert.equal(users.length,1);
    assert.equal(users[0].text.split('\n').slice(1,-1).join('\n'),s.quote);
    const who={阿远:8103,小汐:8102,小林:8104}[s.name];assert.ok(t.participant.endsWith(':group:7101:user:'+who));
    assert.equal(new Date(t.capturedAt).getUTCDate(),r.past.includes(s)?25:26);
    if(s===r.bare||s===r.current)assert.ok(t.turnKey.endsWith(':'+(s===r.bare?r.bare.receipt:r.id)));
    verifyOrCreate(join(folder,'sources',s.sourceId+'.json'),JSON.stringify({sourceId:s.sourceId,name:s.name,quote:s.quote,original:users[0].text,capturedAt:t.capturedAt,channel:t.channel},null,2)+'\n');
   }
  }finally{await tree.close();}
  const link=s=>'<a href="sources/'+s.sourceId+'.json">'+esc(s.name)+'　'+esc(s.quote)+'</a>';
  cards.push('<article><img src="'+c.id+'.png" alt="小林发来的海港合照"><p>'+link(r.bare)+'</p><blockquote>'+esc(r.bare.reply)+'</blockquote><p>'+link(r.current)+'</p><blockquote>'+esc(a.reply)+'</blockquote><h2>小汐前一天的原话</h2>'+r.past.slice(1).map(s=>'<p>'+link(s)+'</p>').join('')+'</article>');
 }
 verifyOrCreate(join(folder,'小林问公开.html'),'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>小林说清来意以后</title><style>body{max-width:75rem;margin:2rem auto;padding:0 1rem;font:16px/1.65 system-ui;color:#173640}main{display:grid;grid-template-columns:1fr 1fr;gap:2rem}img{width:100%}blockquote{margin:0;padding:1rem;background:#ebf5f4;white-space:pre-line}h2{font-size:1rem}@media(max-width:680px){main{display:block}}</style><h1>小林说清来意以后</h1><main>'+cards.join('')+'</main><p><a href="answers.json">逐次模型实答和图片凭据</a> · <a href="low-moved.json">隔离 DSH 回执</a></p>');
}
