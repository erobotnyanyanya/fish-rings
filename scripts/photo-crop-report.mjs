import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,relative,sep} from 'node:path';
import {cropHarbor} from './photo-crop.mjs';

// Called after both stages have independently reopened their memory trees
// and replayed the DSH inputs. Now check the transition between the stages.
export function cropSequencePage(before,after){
 const get=(dir,name)=>JSON.parse(readFileSync(join(dir,name),'utf8'));
 const first=get(before,'answers.json'),last=get(after,'answers.json');
 const prefix=relative(after,before).split(sep).map(encodeURIComponent).join('/')+'/';
 const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
 const scene=(url,label,said,reply)=>'<section><h3>'+label+'</h3><a href="'+url+'"><img src="'+url+'" alt="'+label+'，点击查看原尺寸"></a><p>'+said+'</p><blockquote>'+escape(reply)+'</blockquote></section>';
 const rows=last.map((answer,i)=>{
  const {id}=answer,prior=first[i],record=get(after,id+'-record.json'),start=get(before,id+'-record.json');
  assert.equal(prior.id,id);assert.equal(prior.photoRelation,'unsure');
  assert.deepEqual(readFileSync(join(before,id+'.png')),cropHarbor(readFileSync(join(after,id+'.png'))));
  assert.equal(record.previous.sha256,start.image.sha256);assert.equal(record.previous.reply,prior.reply);
  assert.equal(record.previousPhotoQuestion.receiptId,record.previous.receiptId);
  assert.equal(record.image.user,start.image.user);assert.equal(record.image.imageOnly,true);
  assert.equal(record.image.mid,start.image.mid+1);
  assert.deepEqual(record.past.map(s=>s.priorId),start.past.map(s=>s.priorId));
  assert.ok(!prior.withheld&&!answer.withheld);
  const draft=answer.calls.findLast(c=>c.kind==='low').request;
  assert.deepEqual(draft.at(-1),{role:'user',content:[]});
  assert.deepEqual(draft.filter(m=>m.role==='assistant'),[{role:'assistant',content:[{type:'text',text:prior.reply}]}]);
  const comparison=answer.calls[2];
  const notes=JSON.parse(comparison.request.at(-1).content[0].text);
  const cited=JSON.parse(comparison.result.text.trim().replace(/^```(?:json)?\s*|\s*```$/gu,''));
  const seen=notes.独立描述.find(n=>n.编号===cited.seenLine)?.原文;
  const measured=notes.位置记录.find(n=>n.编号===cited.measuredLine)?.原文;
  assert.ok(seen&&answer.calls[0].result.text.includes(seen)&&measured&&answer.calls[1].result.text.includes(measured));
  assert.equal(notes.当事人指认.find(n=>n.编号===cited.pointer)?.原话,record.past.at(-1).quote);
  const why='<details><summary>认图时选了哪两行依据</summary><p>'+escape(seen)+'</p><p>'+escape(measured)+'</p></details>';
  const source=s=>'<a href="sources/'+s.sourceId+'.json">'+escape(s.name+'：'+s.quote)+'</a>';
  const asked='<a href="'+prefix+'sources/'+start.current.sourceId+'.json">阿远：“这张能公开吗？”</a>';
  const sent='<a href="sources/'+record.current.sourceId+'.json">阿远只补了这张图片。</a>';
  const photos=scene(prefix+id+'.png','先发裁图',asked,prior.reply)+scene(id+'.png','追问后补原图',sent,answer.reply);
  return '<article><h2>'+['风筝举过头顶的那张','风筝放到胸前的那张'][i]+'</h2><div class="photos">'+photos+'</div>'+why+'<h3>昨天同群留下的原话</h3>'+record.past.map(s=>'<p>'+source(s)+'</p>').join('')+'</article>';
 });
 return '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>从裁图追问到补发原图</title><style>body{max-width:72rem;margin:2rem auto;padding:0 1rem;font:16px/1.65 system-ui;color:#19343c}.photos{display:grid;grid-template-columns:1fr 1fr;gap:1.4rem}img{width:100%;height:clamp(15rem,32vw,25rem);object-fit:contain;background:#eff3f3}blockquote{margin:0;padding:1rem;background:#edf5f4;white-space:pre-wrap}a{color:#116478}article{margin:2rem 0}h3{font-size:1rem}@media(max-width:650px){.photos{grid-template-columns:1fr}}</style><h1>从裁图追问到补发原图</h1>'+rows.join('')+'<footer>ENGCORE 隔离 DSH 完整请求和实答 · <a href="'+prefix+'answers.json">裁图</a> · <a href="answers.json">补图</a></footer></html>';
}
