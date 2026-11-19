import assert from 'node:assert/strict';
import {chooseMeaning} from '../../../dist/plugin/claude-code/product/memory-tree/word-choice.js';
import {quoteOrigin} from '../../../dist/plugin/claude-code/product/memory-tree/memory-lenses.js';
test('点名纠正一个黑话只影响本轮；同一句双方都说过时保留两个出处',()=>{
 const hints=['小灯','夜航'].map(term=>({term,meanings:['集合','返航'],ambiguous:true}));
 assert.deepEqual(chooseMeaning('小灯在这里指的是返航。',hints,'r'),{term:'小灯',meaning:'返航',revision:'r'});
 assert.equal(chooseMeaning('不是小灯在这里指返航。',hints,'r'),null);
 assert.equal(chooseMeaning('我指的是返航。',hints,'r'),null);
 const turn={dialogue:[{role:'user',text:'记得集合'},{role:'assistant',text:'集合好'}],capturedAt:Date.UTC(2026,0,1,16),assistantKind:'synthetic_reply',synthetic:true};
 const report=quoteOrigin('集合','user','2026-01-02',turn,null);
 assert.deepEqual([report.speaker,report.date,report.matches.length],['both','match',2]);
 assert.equal(quoteOrigin('集合好','assistant','',{...turn,assistantKind:'recorder_ack'},null).matches.length,0);
});
import test from 'node:test';
import {createOfflineExample} from './offline-example.mjs';
import {createMaintenance} from './maintenance.mjs';
import {catalogSection,exposureComparison} from '../../../dist/plugin/claude-code/product/memory-tree/memory-lenses.js';
import {captionExcerpt} from '../../../dist/plugin/claude-code/product/memory-tree/captions.js';
import {publicMetadata} from '../../../dist/plugin/claude-code/product/memory-tree/page-metadata.js';
import {webCitation} from '../../../dist/plugin/claude-code/product/memory-tree/web-observation.js';
import {parseEvaluation} from '../companion-state/post-turn-model.mjs';

test('目录、来源对照与试想共用当前库，假设不会出现在搜索或历史中',async t=>{
 const x=await createOfflineExample();t.after(()=>x.close());
 const m=createMaintenance(x.tree,x.db),before=await x.tree.current(),catalog=await m.files();
 const left=catalog.nodes.find(n=>n.title==='看海计划'),right=catalog.nodes.find(n=>n.title==='照片整理');
 const args={...before,controlHead:catalog.controlHead,left:left.path,right:right.path};
 assert.equal(right.section,'兴趣爱好');
 const identity=catalog.nodes.find(n=>n.section==='人格与身份');
 assert.match((await m.sourcePage({...args,path:identity.path})).text,/离线演示伙伴/);
 const pair=await m.compare(args);
 assert.equal(pair.shared.length,1);assert.equal(pair.distinct,1);
 assert.equal(pair.left.sources[0].located,true);assert.equal(pair.right.sources[0].located,true);
 assert.ok(pair.right.sources[0].start>pair.left.sources[0].start);assert.match(pair.right.sources[0].quote,/整理照片/);
 assert.ok(!pair.left.sources[0].quote.includes('整理照片'));
 assert.match(pair.left.sources[0].quote,/周日去看海/);
 const different=await m.compare({...args,right:identity.path});assert.equal(different.shared.length,0);
 const dream=await m.compare({...args,condition:'水面结冰'});assert.equal(dream.kind,'hypothetical');
 assert.ok(dream.questions.some(q=>q.includes('水面结冰')));assert.deepEqual(await x.tree.current(),before);
 assert.equal((await x.tree.requestMaterial('水面结冰')).memories.length,0);
 await x.tree.restrict(pair.shared[0]);
 await assert.rejects(m.compare(args),/maintenance_stale/);
 await assert.rejects(m.sourcePage({...args,path:left.path}),/maintenance_stale/);
 assert.ok(!(await m.files()).nodes.some(n=>n.path===left.path));
});

test('分类只采用已保存的主题，正文提到某项技能不会给伙伴添加技能',()=>{
 const leaf={body:'别人喜欢画画，也很有耐心。',topic:'聊天记录',provenance:{}};
 assert.equal(catalogSection(leaf),'其他已存主题');
 for(const [topic,want] of [['伙伴/技能/画画','技能与做法'],['伙伴/说话风格','说话风格'],['主人/厌恶','厌恶与边界'],['兴趣/音乐','兴趣爱好']]){
  assert.equal(catalogSection({...leaf,topic}),want);
 }
});

test('接触时间试排保留字面命中，重读同一来源不会增加接触次数',()=>{
 const hits=['old','new','unknown','literal'].map(path=>({path,recall:{method:path==='literal'?'exact':'related'}}));
 const sources=new Map([['old',['a','a']],['new',['b','c']],['unknown',['x']]]);
 const day=86400000,now=day*30,times=new Map([['a',day],['b',day*29],['c',day*25]]);
 const result=exposureComparison(hits,sources,times,now);
 assert.deepEqual(result.map(i=>i.path),['literal','new','old','unknown']);assert.equal(result[2].turns,1);
});

test('字幕保留时间和原句，注释、无效时间和未保存的后文不会进入引用',()=>{
 const raw='WEBVTT\r\n\r\nNOTE 编辑备注\r\n不要引用\r\n\r\n1\r\n00:01.250 --> 00:03.500 align:start\r\n<v 小雨>先听鸟鸣</v>\r\n\r\n00:20.000 --> 00:02.000\r\n逆序时间\r\n\r\n00:04.000 --> 00:05.000\r\n第二句';
 const page=captionExcerpt(raw,32);assert.equal(page.cues,1);assert.equal(page.truncated,true);
 assert.equal(page.text,'[00:01.250 → 00:03.500] 先听鸟鸣');
 assert.throws(()=>captionExcerpt('WEBVTT\n\nNOTE 只有备注'),/empty_captions/);
 const url='https://example.org/birds.vtt';
 const text=JSON.stringify({...page,format:'public-web-observation-v1',medium:'captions',url,title:'鸟鸣',retrievedAt:'2026-11-19'});
 const citation=webCitation('s',{text},url);assert.equal(citation.medium,'captions');assert.equal(citation.quote,page.text);
 assert.equal(webCitation('s',{text,corrected:true},url),null);
});

test('公开资料区分商品、帖文及视频简介，缺失字段保持空缺',()=>{
 const page=x=>'<script type="application/ld+json">'+JSON.stringify(x)+'</script>';
 const product=publicMetadata(page({'@graph':[{'@type':'Product',name:'合成鲸鱼贴纸',offers:{price:0,priceCurrency:'CNY'}}]}));
 assert.equal(product.medium,'product-listing');assert.match(product.text,/0 CNY/);
 assert.equal(publicMetadata(page({'@type':'Product',name:'无价格'})).text,'商品名称：无价格');
 assert.equal(publicMetadata(page({'@type':'SocialMediaPosting',articleBody:'合成感想'})).medium,'public-post');
 assert.equal(publicMetadata(page({'@type':'VideoObject',name:'鸟鸣'})).medium,'video-description');
 assert.equal(publicMetadata('<script>这是网页代码</script>'),null);
});

test('相处意愿需要引用用户这轮的原话，单纯的传输回执不产生判断',()=>{
 const input={assistantKind:'synthetic_reply',dialogue:[{ref:'U0',role:'user',text:'先听我说完。'},{ref:'A0',role:'assistant',text:'好。'}]};
 const value={summary:'合成样本',uncertainties:[],affect:null,initiative:null,interests:[],support:{kind:'listen',sourceRef:'U0',quote:'先听我说完。'}};
 assert.deepEqual(parseEvaluation(JSON.stringify(value),input).support,value.support);
 for(const support of [{...value.support,quote:'给建议'},{...value.support,sourceRef:'A0',quote:'好。'}]){
  assert.throws(()=>parseEvaluation(JSON.stringify({...value,support}),input),/invalid_support/);
 }
 assert.throws(()=>parseEvaluation(JSON.stringify(value),{...input,assistantKind:'recorder_ack'}),/invalid_support/);
});
