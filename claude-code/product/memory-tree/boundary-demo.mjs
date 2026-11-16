// Explicit engineering test; never run against the normal demo or workbench store.
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {MemoryTree,RUNS} from './index.mjs';
mkdirSync(RUNS,{recursive:true});
const root=mkdtempSync(join(RUNS,'boundary-')),tree=await MemoryTree.create(root);
try {
 const source=await tree.appendOriginal('边界测试专用原话，不是日常记忆。');
 const draft=await tree.draft([{path:'tests/restriction.md',title:'限制测试',text:'仅供验证当前限制。',sourceIds:[source.eventId]}],null);
 const review=await tree.review(draft.candidateId);await tree.publish(review.reviewId,0);
 const view=await tree.beginView(),before=await tree.read(view.viewId,'tests/restriction.md');assert.equal(before.status,'ready');
 await tree.restrict(source.eventId);
 const after=await tree.read(view.viewId,'tests/restriction.md');assert.equal(after.status,'restricted');assert.equal(after.text,undefined);
 await assert.rejects(tree.original(source.eventId),/source_unavailable/);
 assert.deepEqual(await tree.entries(view.viewId),[],'catalog does not return a restricted leaf');
 const result={test:'explicit restriction applies to a pre-existing view',normalUse:false,root,before,after,sourceDenied:true};
 writeFileSync(join(root,'BOUNDARY-RESULTS.json'),JSON.stringify(result,null,2));
 writeFileSync(join(root,'边界测试.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>边界测试 · Memfs</title><style>body{max-width:760px;margin:70px auto;padding:20px;background:#f5f3ee;color:#25352d;font:18px/1.9 system-ui}h1{font-size:30px}aside{padding:20px;background:#fff0d2;border-radius:12px}a{color:#254b38}</style><h1>边界测试：限制是否作用于旧窗口</h1><aside>这是独立的合成测试库。只有本测试主动发出了限制指令，正常演示和操作页面不会自动执行它。</aside><ol><li>限制前：记忆和来源可正常读取。</li><li>人为发出限制指令。</li><li>用原来的阅读窗口再读：不再返回受限内容。</li></ol><p>上述成对检查通过。它验证限制指令的执行，不是日常使用步骤，也不决定什么时候应该限制。</p><p><a href="BOUNDARY-RESULTS.json">本次结果</a> · <a href="archive-trace.jsonl">原始请求和回执</a></p></html>');
 writeFileSync(join(import.meta.dirname,'LATEST-BOUNDARY.json'),JSON.stringify({directory:root,html:join(root,'边界测试.html'),results:join(root,'BOUNDARY-RESULTS.json')},null,2));
 console.log(join(root,'边界测试.html'));
} finally {await tree.close();}
