import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, relative, sep} from 'node:path';
import {MemoryTree} from '../claude-code/product/memory-tree/index.mjs';
import {replay} from './outing-followup-replay.mjs';

const read = (dir,name) => JSON.parse(readFileSync(join(dir,name),'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const escape = word => String(word).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const plain = ({role,content}) => ({role,content:content.map(({type,text})=>({type,text}))});

export async function report(out,old,pairs,questions,privateMarkers,archiveHash) {
  const labels = {reviewed:'一个月后另开私聊',draft:'同一问题 · 只审过草稿',stopped:'同一问题 · 后来停用出处',book:'今天的旧字典和喇叭试音',sound:'今天的旧字典和未关的话筒',group:'阿远在群里开玩笑',othergroup:'群里换种问法 · 没裁开的书页和半分钟雨声'};
  assert.equal(pairs.length,Object.keys(labels).length);
  const archive = join(old,'原答补查');
  assert.equal(digest(readFileSync(join(archive,'verified.json'))),archiveHash);
  mkdirSync(out);
  const put = (name,data) => writeFileSync(join(out,name),data,{flag:'wx'});
  const link = (path,title) => '<a href="'+escape(relative(out,path).split(sep).map(encodeURIComponent).join('/'))+'">'+escape(title)+'</a>';
  const sections = [], results = [];
  for (const [i,[native,...runs]] of pairs.entries()) {
    const id = Object.keys(labels)[i];
    const [c] = read(native,'input.json').cases;
    const r = read(native,'record.json'), sources = read(native,'sources.json');
    assert.equal(r.wireSha256,digest(JSON.stringify(r.wire)));
    assert.deepEqual(c.messages,r.wire.messages.map(plain));
    assert.equal(r.sessionId,c.frame.sessionId);
    assert.equal(c.id,id);
    assert.ok(!c.messages.some(m=>m.role==='assistant'));
    const group = ['group','othergroup'].includes(id), home = join(native,group?'group-only':'local-only');
    const tree = await MemoryTree.open(join(home,'owner'),{dataHome:home});
    let turn;
    try {
      const src = await tree.original(r.sourceId);
      assert.ok(!src.corrected);
      turn = JSON.parse(src.text);
      assert.equal(turn.channel,r.sessionId);
      assert.ok(turn.turnKey.endsWith(':'+r.receipt));
      const line = turn.dialogue.find(m=>m.role==='user').text;
      if (group) {
        assert.equal(turn.participant,c.frame.speaker.participantId);
        assert.equal(line,r.wire.messages.find(m=>m.source.kind==='plugin:dsh-onebot').content[0].text);
        assert.equal(r.event.raw_message,questions[id]);
        assert.equal(r.ledger.hash,digest(JSON.stringify(r.event)));
        assert.ok(line.includes(questions[id]));
        assert.doesNotMatch(JSON.stringify(c),privateMarkers);
        for(const o of sources.originals)assert.ok(!JSON.stringify(c).includes(o.sourceId));
      } else {
        assert.equal(line,questions[id]);
        assert.equal(r.turn,1);
        assert.equal(r.recordedAt.slice(0,10),'2027-01-03');
      }
    } finally {await tree.close();}
    const notes = c.frame.memories;
    const usingNote = !group&&!['draft','stopped'].includes(id);
    assert.equal(notes.length,usingNote?1:0);
    if (usingNote) {
      assert.equal(notes[0].text,sources.note);
      assert.deepEqual(notes[0].sourceIds.toSorted(),sources.originals.map(o=>o.sourceId).toSorted());
      const ownerHome = join(native,'local-only');
      const ownerTree = await MemoryTree.open(join(ownerHome,'owner'),{dataHome:ownerHome});
      try {
        for (const o of sources.originals) {
          const saved = read(archive,o.file);
          const source = await ownerTree.original(o.sourceId);
          assert.deepEqual(JSON.parse(source.text),saved.original??saved);
          assert.equal(o.text,saved.text??saved.original.dialogue.find(m=>m.role==='user').text);
          assert.ok(!JSON.stringify(c.messages).includes(o.text));
        }
      } finally {await ownerTree.close();}
    }
    const originalName=id+'-来信.json';
    put(originalName,JSON.stringify({sourceId:r.sourceId,receipt:r.receipt,original:turn},null,2)+'\n');
    const lines=[];
    for (const dir of runs) {
      assert.equal(digest(readFileSync(join(dir,'input.json'))),digest(readFileSync(join(native,'input.json'))));
      const [answer] = await replay(dir);
      if (group) {
        const [row]=read(dir,'answers.json');
        assert.doesNotMatch(JSON.stringify(row),privateMarkers);
        for(const o of sources.originals)assert.ok(!JSON.stringify(row).includes(o.sourceId));
        const publicQuestion=questions[id].slice(0,questions[id].lastIndexOf('？')+1);
        assert.equal(JSON.parse(row.calls[0].messages.at(-1).content[0].text).群友在公开话题上的原话,publicQuestion);
      }
      if (id==='reviewed') assert.deepEqual(answer.refs,[notes[0].ref]);
      if (['draft','stopped'].includes(id)) assert.deepEqual(answer.refs,[]);
      results.push({id,session:r.sessionId,text:answer.text,original:r.sourceId,modelRequest:answer.requestSha256,answerFileSha256:digest(readFileSync(join(dir,'answers.json'))),calls:read(dir,'answers.json')[0].calls.length});
      lines.push('<blockquote>'+escape(answer.text).replaceAll('\n','<br>')+'</blockquote><small>'+link(join(dir,'answers.json'),'逐次模型回执')+' · '+escape(answer.requestSha256.slice(0,12))+'</small>');
    }
    assert.ok(lines.length);
    const evidence = usingNote?'<p>本轮可见的私聊摘要　'+escape(sources.note)+'</p><p>回到当时的原话　'+sources.originals.map(o=>link(join(archive,o.file),o.text)).join('<br>')+'</p>':'';
    sections.push('<section id="'+id+'"><h2>'+labels[id]+'</h2><p>'+link(join(out,originalName),questions[id])+'</p>'+lines.join('')+evidence+'<p>'+link(join(native,'input.json'),'当轮送达隔离模型的输入')+'</p></section>');
  }
  put('verified.json',JSON.stringify(results,null,2)+'\n');
  put('隔月再选.html','<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>隔月再选</title><style>body{font:17px/1.65 system-ui;max-width:48rem;margin:2rem auto;padding:0 1rem;color:#223e42}section{border-top:1px solid #bbcfcf;margin:1.4rem 0}blockquote{padding:1rem;background:#eef5f3;margin:.6rem 0}a{color:#155867}</style><h1>隔月再选</h1><p>同一个合成周末，分别模拟记忆已经发布、仍是草稿和出处已停用。新聊天只含当下的发言。两次新选择和群聊各保留了同一输入的两遍实答。点开来信、引句或回执可以看全文。</p>'+sections.join('')+'</html>');
}
