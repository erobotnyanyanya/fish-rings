import assert from 'node:assert/strict';
import test from 'node:test';
import {parseDocumentRefinement,reviewBatches} from './document-refinement.mjs';

test('refined drafts require verbatim evidence and prevent reusing a source in repeated suggestions',()=>{
 const texts=['将贴图桥接切换到重试模式','开启重试后发送正常','周末有个行程安排'];
 const request={rows:texts.map((raw,i)=>({raw,excerpt:raw,source:{sourceId:'fixture-'+i}}))};
 const response=JSON.stringify({groups:[
  ['event','贴图复测','切换重试模式后重新发送',[[0,texts[0]],[1,texts[1]]]],
  ['merge','重复事件','这个条目在上一步用过',[[0,texts[0]],[2,texts[2]]]],
  ['merge','不存在的引文','在原话中找不到这句',[[2,'这句话从未出现'],[2,texts[2]]]],
  ['single','行程待确认','有一条周末行程记录',[[2,texts[2]]]]
 ]});
 const parsed=parseDocumentRefinement(request,response);
 assert.deepEqual(parsed.map(g=>g.kind),['event','single']);
 assert.equal(parsed[0].evidence[1].quote,texts[1]);
 assert.throws(()=>parseDocumentRefinement(request,'{"groups":1}'),/knowledge_invalid/);
});

test('review batches carry every part of the selected Markdown revision, including edited text at the end',()=>{
 const text='# 开头\n'+('当前 Markdown 中间正文 🐟\n').repeat(1000)+'\n最后一次保存的编辑\n';
 const file={card:{id:'fixture'},text,sources:[{path:'memories/example.md',sourceId:'evt-example',topic:'日常'}]};
 const original={kind:'original',payload:{bytesBase64:Buffer.from('保存的原话').toString('base64')}};
 const groups=reviewBatches(file,new Map([['evt-example',original]]));
 assert.ok(groups.length>1);
 assert.equal(groups.map(b=>b.request.wire.draft).join(''),text);
 assert.ok(groups.at(-1).request.wire.draft.includes('最后一次保存的编辑'));
 assert.ok(groups.every(b=>b.paths.length===1&&b.paths[0]==='memories/example.md'));
});
