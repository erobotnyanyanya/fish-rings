import assert from 'node:assert/strict';
import test from 'node:test';
import {contentPreviewLinks} from './content-preview.mjs';
import {explainEdge} from './visual-links.mjs';

function entry(path,scope,speaker,quote){
 const text=speaker?speaker+'：'+quote+'\n'+quote:quote;
 return {path,title:path,status:'ready',topic:'项目/软件开发',
  provenance:{kind:'portable_import',exportLibrary:'fish-memory-store',semanticReview:{importTopic:scope}},
  originals:[{eventId:path,text}]};
}

test('gold lines require concrete overlap with two verbatim excerpts in the same archive and speaker partition',()=>{
 const entries=[
  entry('a','owner','主人','重启 qq-bridge 后 webhook 附件上传恢复正常'),
  entry('b','owner','主人','给 qq-bridge 的 webhook 追加附件重试配置'),
  entry('c','owner','主人','工作区的新项目准备改造聊天工具'),
  entry('d','owner','主人','给现有项目补上界面测试和文档'),
  entry('e','qq','阿甲','给 qq-bridge 的 webhook 追加附件重试配置'),
  entry('f','qq','阿乙','给 qq-bridge 的 webhook 追加附件重试配置')
 ];
 const links=contentPreviewLinks(entries,new Set(entries.map(e=>e.path)));
 assert.deepEqual(links.map(({from,to})=>[from,to]),[['a','b']]);
 assert.deepEqual(contentPreviewLinks(entries,new Set(['a'])),[]);
 const proof=explainEdge(links[0],entries[0],entries[1]);
 assert.match(proof.reason,/qq-bridge.*webhook/u);
 assert.equal(proof.verified,false);
 for(const side of proof.sides)assert.ok(entries.find(x=>x.path===side.path).originals[0].text.includes(side.quote));
 assert.throws(()=>explainEdge(links[0],{...entries[0],originals:[]},entries[1]),/source_unavailable/);
});
