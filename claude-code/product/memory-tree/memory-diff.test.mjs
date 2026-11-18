import test from 'node:test';import assert from 'node:assert/strict';import './memory-diff.js';
test('folded context preserves every line and leaves changed lines visible',()=>{const a=Array.from({length:100},(_,i)=>'line '+i),b=[...a];b[50]='changed';const rows=FishMemoryDiff.lines(a.join('\n'),b.join('\n')).rows,parts=FishMemoryDiff.context(rows);assert.deepEqual(parts.flat(),rows);assert.ok(parts.some(Array.isArray));assert.ok(parts.filter(x=>!Array.isArray(x)).some(x=>x.kind==='add'&&x.text==='changed'));});
test('line comparison preserves exact old/new text, including repeated and blank lines',()=>{
 for(const [old,current]of [[null,'新内容'],['a\nb\na','a\nc\na'],['第一行\n\n末行','第一行\n增加\n\n末行'],['不变','不变']]){const d=FishMemoryDiff.lines(old,current);assert.equal(d.rows.filter(r=>r.kind!=='add').map(r=>r.text).join('\n'),old??'');assert.equal(d.rows.filter(r=>r.kind!=='remove').map(r=>r.text).join('\n'),current);}
 const long=Array.from({length:600},(_,i)=>String(i)).join('\n'),d=FishMemoryDiff.lines(long,long+'\nend');assert.equal(d.coarse,true);assert.equal(d.rows.filter(r=>r.kind==='add').map(r=>r.text).join('\n'),long+'\nend');
});
