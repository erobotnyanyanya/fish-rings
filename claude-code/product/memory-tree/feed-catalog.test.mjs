import test from 'node:test';
import assert from 'node:assert/strict';
import {publicCatalog} from '../../../dist/plugin/claude-code/product/memory-tree/page-metadata.js';
import {publicURL} from './public-reader.mjs';
import {pageStory} from '../../../dist/plugin/claude-code/product/memory-tree/exploration-share.js';
const base='https://example.org/feed.xml';
test('RSS 目录只提供可选文章，来源筛选、转义、重复条目分别处理',()=>{
 const item=(url,title)=>'<item><link>'+url+'</link><title>'+title+'</title><description>未打开的全文</description></item>';
 const xml='<rss version="2.0"><channel><title>摄影</title>'+item('/one','光 &amp; 水')+item('/one','重复')+item('http://example.org/old','非 HTTPS')+item('/two','<![CDATA[下一篇]]>')+'</channel></rss>';
 const p=publicCatalog(xml,'application/rss+xml',base,publicURL);
 assert.deepEqual(p.links.map(l=>[l.title,l.url]),[['光 & 水','https://example.org/one'],['下一篇','https://example.org/two']]);
 assert.equal(p.title,'摄影');assert.ok(!p.text.includes('全文'));assert.equal(pageStory(p,'摄影'),null);
});
test('Atom 采用带命名空间的正文链接，相对地址沿用 xml:base，解析失败时整个目录作废',()=>{
 const xml='<a:feed xmlns:a="http://www.w3.org/2005/Atom" xml:base="/blog/"><a:title>相机</a:title><a:entry xml:base="series/"><a:link rel="self" href="metadata"/><a:link rel="alternate" href="first"/><a:title>第一期</a:title></a:entry></a:feed>';
 const read=s=>publicCatalog(s,'application/atom+xml',base,publicURL);
 assert.deepEqual(read(xml).links,[{title:'第一期',url:'https://example.org/blog/series/first',kind:'post'}]);
 assert.equal(read('<other/>'),null);assert.throws(()=>read(xml.slice(0,-3)),/unsupported/);
 assert.throws(()=>read('<!DOCTYPE root>'+xml),/unsupported/);
});
