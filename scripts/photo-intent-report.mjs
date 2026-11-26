import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {cropHarbor} from './photo-crop.mjs';

export function interruptedPhotoPage(before,control,sender,topic){
 const get=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8'));
 const href=(dir,file)=>relative(topic,join(dir,file)).split(sep).map(encodeURIComponent).join('/');
 const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const link=(dir,file,title)=>'<a href="'+href(dir,file)+'">'+esc(title)+'</a>';
 const source=(dir,ref)=>link(dir,'sources/'+ref.sourceId+'.json',ref.name+'：'+ref.quote);
 const scenarios=[[control,'阿远紧接着补图（上轮对照）'],[sender,'小林接着发图'],[topic,'阿远换了话题，再发图']];
 const cards=['风筝举过头顶','风筝放到胸前'].map((name,i)=>{
  const id='sample-'+(i+1),original=readFileSync(join(control,id+'.png')),crop=readFileSync(join(before,id+'.png'));
  assert.deepEqual(cropHarbor(original),crop);
  const start=get(before,id+'-record.json'),first=get(before,'answers.json')[i];
  assert.equal(first.id,id);assert.equal(first.photoRelation,'unsure');
  const rows=scenarios.map(([dir,title])=>{
   const r=get(dir,id+'-record.json'),a=get(dir,'answers.json')[i];
   assert.deepEqual(readFileSync(join(dir,id+'.png')),original);
   assert.deepEqual(r.past.map(s=>s.priorId),start.past.map(s=>s.priorId));
   assert.equal(r.previous.sha256,start.image.sha256);assert.equal(r.previous.reply,first.reply);
   assert.equal(a.id,id);assert.ok(!a.withheld&&a.reply.trim());
   if(dir===control)assert.equal(a.photoRelation,i===0?'other':'same');
   else{
    assert.equal(r.previousPhotoQuestion,undefined);
    assert.deepEqual(a.messages.at(-1),{role:'user',content:[]});
    assert.doesNotMatch(a.reply,/小汐|不太想发|可以公开|同意公开|先别发|豆花|刚才让你/u);
   }
   return '<section><h3>'+title+'</h3>'+(r.intervening?'<p>'+source(dir,r.intervening)+'</p>':'')+
    '<p>'+source(dir,r.current)+'</p><blockquote>'+esc(a.reply)+'</blockquote></section>';
  });
  const pic=(d,label)=>'<figure><a href="'+href(d,id+'.png')+'"><img src="'+href(d,id+'.png')+'" alt="'+label+'"></a><figcaption>'+label+'</figcaption></figure>';
  return '<article><h2>'+name+'的那张</h2><div class="pics">'+pic(before,'阿远先前发的裁图')+pic(control,'三个分支收到的同一张原图')+'</div><p>'+source(before,start.current)+'</p><blockquote>'+esc(first.reply)+'</blockquote><div class="rows">'+rows.join('')+'</div><details><summary>昨天群里实际说过什么</summary>'+start.past.map(s=>'<p>'+source(before,s)+'</p>').join('')+'</details></article>';
 });
 return '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>换人、换话题后收到原图</title><style>body{max-width:76rem;margin:2rem auto;padding:0 1rem;font:16px/1.65 system-ui;color:#19343c}figure{margin:0}img{width:100%;height:clamp(11rem,26vw,20rem);object-fit:contain;background:#f1f3f3}.pics,.rows{display:grid;gap:1rem}.pics{grid-template-columns:1fr 1fr}.rows{grid-template-columns:repeat(3,1fr)}h3{font-size:1rem}blockquote{margin:0;background:#edf5f4;padding:1rem;white-space:pre-line}article{margin-bottom:2.5rem}details{margin-top:1rem}a{color:#126077}@media(max-width:690px){.rows{grid-template-columns:1fr}}</style><h1>换人、换话题后收到原图</h1>'+cards.join('')+'<footer>ENGCORE 隔离 DSH 请求与实答 · '+scenarios.map(([d,title])=>link(d,'answers.json',title)).join(' · ')+'</footer></html>';
}
