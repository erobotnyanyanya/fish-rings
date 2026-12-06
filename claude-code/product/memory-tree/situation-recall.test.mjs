import test from 'node:test';
import assert from 'node:assert/strict';
import {situationHits,situationMatch} from './situation-recall.mjs';

test('饿了可以对照泡面，但不能把两件安排并成一件',()=>{
 assert.equal(situationMatch('那晚饿了吃的东西','晚上吃了泡面').原话里有,'泡面');
 assert.equal(situationMatch('泡面','晚上吃了泡面').种类,'原词');
 assert.equal(situationMatch('今天风很大','晚上吃了泡面'),null);
 const found=situationHits('那晚饿了吃的东西',[{id:'a',text:'晚上吃了泡面'},{id:'b',text:'后来改成周日'}]);
 assert.equal(found.条目.length,1);
 assert.equal(found.条目[0].id,'a');
 assert.match(found.说明,/不是同一句/);
});
