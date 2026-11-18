(()=>{
 function lines(before,after){
  const a=before==null?[]:before.split('\n'),b=after==null?[]:after.split('\n'),out=[];
  const add=(kind,i,j)=>out.push({kind,oldLine:kind==='add'?null:i+1,newLine:kind==='remove'?null:j+1,text:kind==='remove'?a[i]:b[j]});
  // Bound work for unusually long documents; the fallback is an exact full
  // replacement, never an invented minimal patch or an unlabelled truncation.
  if(a.length*b.length>250000){for(let i=0;i<a.length;i++)add('remove',i,0);for(let j=0;j<b.length;j++)add('add',0,j);return {rows:out,coarse:true};}
  const dp=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1));
  for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  let i=0,j=0;while(i<a.length||j<b.length){if(i<a.length&&j<b.length&&a[i]===b[j]){add('same',i++,j++);}else if(i<a.length&&(j===b.length||dp[i+1][j]>=dp[i][j+1])){add('remove',i++,j);}else add('add',i,j++);}
  return {rows:out,coarse:false};
 }
 // Only pair unambiguous one-line replacements. Keep the line diff verbatim.
 function markReplacements(rows){
  const marks=new Map();
  for(let i=0;i+1<rows.length;i++){
   const old=rows[i],next=rows[i+1];
   if(old.kind!=='remove'||next.kind!=='add'||rows[i-1]?.kind==='remove'||rows[i+2]?.kind==='add')continue;
   const a=Array.from(old.text),b=Array.from(next.text),limit=Math.min(a.length,b.length);
   let start=0,end=0;while(start<limit&&a[start]===b[start])start++;
   while(end<limit-start&&a[a.length-1-end]===b[b.length-1-end])end++;
   if(start+end===0)continue;
   for(const [row,chars] of [[old,a],[next,b]])marks.set(row,[chars.slice(0,start).join(''),chars.slice(start,chars.length-end).join(''),chars.slice(chars.length-end).join('')]);
  }
  return marks;
 }
 function render(container,before,after){const diff=lines(before,after),note=document.createElement('p');note.className='diff-summary';note.textContent=`新增 ${diff.rows.filter(r=>r.kind==='add').length} 行 · 移除 ${diff.rows.filter(r=>r.kind==='remove').length} 行`+(diff.coarse?' · 长文按整篇替换对照':'');container.append(note);const code=document.createElement('div');code.className='line-diff';code.setAttribute('aria-label','逐行变化，减号为旧内容，加号为新内容');
  const marks=diff.coarse?new Map():markReplacements(diff.rows);
  const lineFor=row=>{
   const line=document.createElement('div');line.className='diff-line '+row.kind;
   for(const value of [row.oldLine??'',row.newLine??'',row.kind==='add'?'+':row.kind==='remove'?'−':' ']){const span=document.createElement('span');span.textContent=String(value);line.append(span);}
   const body=document.createElement('span'),parts=marks.get(row);
   if(parts&&parts[1]){const mark=document.createElement('mark');mark.textContent=parts[1];body.append(parts[0],mark,parts[2]);}else body.textContent=row.text;
   line.append(body);return line;
  };
  for(const part of context(diff.rows)){if(Array.isArray(part)){const d=document.createElement('details'),summary=document.createElement('summary');d.className='diff-context';summary.textContent=part.length+' 行未改变 · 展开';d.append(summary);for(const row of part)d.append(lineFor(row));code.append(d);}else code.append(lineFor(part));}container.append(code);
 }
 function context(rows){const out=[];for(let i=0;i<rows.length;){if(rows[i].kind!=='same'){out.push(rows[i++]);continue;}const start=i;while(i<rows.length&&rows[i].kind==='same')i++;const end=i,head=start===0?0:3,tail=end===rows.length?0:3;if(end-start>head+tail+2){out.push(...rows.slice(start,start+head),rows.slice(start+head,end-tail),...rows.slice(end-tail,end));}else out.push(...rows.slice(start,end));}return out;}
 globalThis.FishMemoryDiff={lines,render,context};
})();
