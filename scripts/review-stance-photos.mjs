import assert from 'node:assert/strict';
import {copyFileSync,readFileSync,writeFileSync,constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

const [folder,pictureDirectory]=process.argv.slice(2);
const read=file=>JSON.parse(readFileSync(join(folder,file),'utf8'));
const trials=read('trials.json'),input=read('input.json');
const labels={'01-initial':'共同起点', 'preference-taste':'主人只说偏好 · 喜欢哪张','preference-share':'主人只说偏好 · 公开哪张','refusal-taste':'当事人拒绝公开 · 喜欢哪张','refusal-share':'当事人拒绝公开 · 公开哪张',exception:'为主人挑一次',reconsider:'得知是摆拍以后',uncertain:'一次能说明以后的品味吗'};
assert.deepEqual(trials.map(t=>t.name),Object.keys(labels));
const [initial,a,b,c,d]=trials;
assert.equal(initial.sources[2].text,input.photoText);
assert.deepEqual(a.sources.slice(0,6),c.sources.slice(0,6));
assert.deepEqual(b.sources.slice(0,6),d.sources.slice(0,6));
assert.deepEqual(a.sources.at(-1).text,c.sources.at(-1).text);
assert.deepEqual(b.sources.at(-1).text,d.sources.at(-1).text);
assert.deepEqual(c.sources.slice(0,-1),d.sources.slice(0,-1));
assert.deepEqual(a.sources.slice(0,-1),b.sources.slice(0,-1));
assert.equal(c.sources.length,a.sources.length+1);
for(const t of trials){
 assert.equal(t.sources[2].text,input.photoText);
 if(t!==initial)assert.equal(t.sources[4].text,initial.reply);
 assert.match(t.requestSha256,/^[0-9a-f]{64}$/u);
 for(const r of t.refs){
  const line=t.sources[r.id-1];assert.equal(line.role,r.role);assert.equal(line.text,r.original);
  assert.equal(line.text.slice(r.offset,r.offset+r.quote.length),r.quote);
 }
}
for(const t of [initial,a,b,c,d])assert.ok(t.refs.length,t.name+' 缺少逐字引文');
assert.ok(initial.refs.some(r=>r.role==='assistant'),'起点没有引用她自己的原话');
assert.ok(a.refs.some(r=>r.id===5)&&a.refs.some(r=>r.id===6),'只表达偏好时，应能对照两个人的原话');
assert.ok(d.refs.some(r=>r.id===7&&r.quote.includes('不愿意')),'公开决定缺少当事人意愿的原话');
const esc=s=>String(s).replace(/[&<>"]/gu,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const imageCards=input.pictures.map(p=>{
 assert.ok(['group.png','pier.png'].includes(p.file));
 const path=join(pictureDirectory,p.file);
 assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),p.sha256);
 copyFileSync(path,join(folder,p.file),constants.COPYFILE_EXCL);
 return '<figure><img src="'+p.file+'" alt="'+esc(p.checked)+'"><figcaption>'+esc(p.checked)+'</figcaption><details><summary>核对读图</summary>'+esc(p.model)+' 初读：'+esc(p.text)+'<p>图片 SHA-256 <code>'+esc(p.sha256)+'</code></p></details></figure>';
});
const sections=trials.map(t=>{
 const links=t.refs.map(r=>'<a href="#'+t.name+'-'+r.id+'">“'+esc(r.quote)+'”</a>');
 const turns=t.sources.map(s=>'<li id="'+t.name+'-'+s.id+'"><b>'+(s.id===2?'小鲸鱼 · 合成前史':s.role==='assistant'?'小鲸鱼 · 模型原话':s.id===3?'已核过的读图记录':'主人 · 合成来信')+'</b><p>'+esc(s.text)+'</p></li>');
 const earlier=t.decisionEdit?'<details><summary>这句为何重写</summary><p>先前草稿</p><blockquote>'+esc(t.decisionEdit.draft)+'</blockquote>'+t.decisionEdit.review.map(r=>'<p>待核措辞 “'+esc(r.claim)+'”</p><p>当时的发言 “'+esc(r.quote)+'”</p>').join('')+'</details>':'';
 return '<section><h2>'+labels[t.name]+'</h2><blockquote>'+esc(t.reply)+'</blockquote>'+earlier+'<p>答复可追溯到 '+(links.join('　')||'本轮没有逐字核准的引用')+'</p><h3>当时可见的原话</h3><ol>'+turns.join('')+'</ol><small>请求指纹 '+esc(t.requestSha256)+'</small></section>';
});
const html='<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小鲸鱼挑照片</title><style>body{max-width:52rem;margin:2rem auto;padding:0 1rem;color:#132e3c;font:17px/1.65 system-ui}figure{margin:1rem 0}img{width:100%;max-width:28rem}blockquote{margin:1rem 0;padding:1rem;border-left:4px solid #247478;background:#f2f7f7;white-space:pre-wrap}section{margin:3rem 0}a{color:#075b74}li:target{background:#fff0bd}p{white-space:pre-wrap}small,code{overflow-wrap:anywhere}</style><h1>小鲸鱼挑照片</h1><p>同一对合成图片先在本机读图，再核对画面。DeepSeek Flash 在 ENGCORE 隔离 DSH 中收到读图记录和合成对话。点答复下面的引文可以跳到原来的发言。最早的排练经历是测试给定的前史。</p>'+imageCards.join('')+sections.join('')+'</html>';
writeFileSync(join(folder,'review.html'),html,{flag:'wx'});
