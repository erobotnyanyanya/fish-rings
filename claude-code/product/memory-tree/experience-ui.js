(()=>{
 const kinds={reschedule:'改期',correct:'纠正',split:'拆分',merge:'合并',reinterpret:'重新理解',supplement:'补了一句',origin:'最初记下的内容',redirect:'旧路径'};
 const speakers={user:'对话中用户的原话',assistant:'对话中伙伴的原话',source:'保存的原话'};
 const sources=[],chosen=new Map();
 let base=null,nextMemory=null,nextSource=null,loaded=false,trail=[];
 let editRevision=0;
 const clearPreview=()=>{editRevision++;$('expPreviewResult').replaceChildren();};
 function quoteBox(side){
  const box=el('div');box.className='source';box.append(el('strong',side.title));
  if(side.dates){
   const v=side.dates;
   if(v.subjectDay)box.append(el('p',(v.kind==='planned'?'原定日期':'发生日期')+' · '+v.subjectDay+'（手动标注）'));
   if(v.learnedDay)box.append(el('p','得知日期 · '+v.learnedDay+'（手动标注）'));
  }
  if(side.reading==='guess')box.append(el('p','当时的猜测：'+side.body));
  else if(side.body&&!(side.quotes.length===1&&side.body===side.quotes[0].quote))box.append(el('p',side.body));
  for(const q of side.quotes){
   box.append(el('small',speakers[q.speaker]??'原话'),el('blockquote',q.quote));
   if(!side.snapshotId)continue;
   const context=el('div');
   async function open(page){
    context.replaceChildren();
    const value=await api('library/experience-original',{snapshotId:side.snapshotId,path:side.path,sourceId:q.sourceId,ref:q.ref,page});
    for(const u of value.units)context.append(el('small',speakers[u.speaker]??'原话'),el('blockquote',u.text));
    if(value.pages>1)context.append(el('small','原话第 '+(value.page+1)+' / '+value.pages+' 页'));
    if(value.page>0)context.append(button('上一页原话',()=>open(value.page-1)));
    if(value.page+1<value.pages)context.append(button('下一页原话',()=>open(value.page+1)));
    context.append(button('收起原话',()=>context.replaceChildren()));
   }
   box.append(button('展开原话上下文',()=>open()),context);
  }
  return box;
 }
 async function trace(ref,back=false){
  const frame=await api('library/experience-detail',ref);
  if(!back)trail.push(ref);
  const out=$('expTrace');out.replaceChildren(el('h3',kinds[frame.kind]));
  if(trail.length>1)out.append(button('回到上一步',async()=>{trail.pop();await trace(trail.at(-1),true);}));
  if(frame.kind==='redirect'){
   out.append(el('p','这条旧路径现在在这些记录里。'));
   for(const path of frame.to)out.append(button(path,()=>trace({snapshotId:ref.snapshotId,path})));
   return;
  }
  if(frame.kind==='origin'){out.append(quoteBox(frame.current));return;}
  out.append(el('small','第 '+frame.generation+' 次发布 · '+(frame.clocks??new Date(frame.publishedAt).toLocaleString())),el('h4','变化之前'));
  for(const side of frame.before){out.append(quoteBox(side));if(side.snapshotId)out.append(button('追溯「'+side.title+'」',()=>trace({snapshotId:side.snapshotId,path:side.path})));}
  out.append(el('h4','变化之后'));for(const side of frame.after)out.append(quoteBox(side));
 }
 async function startTrace(ref){trail=[];$('expTrace').replaceChildren();await trace(ref);}
 async function catalogPage(reset){
  const result=await api('library/catalog',{offset:reset?0:nextMemory,query:$('expSearch').value});
  if(base!==result.snapshotId){chosen.clear();clearPreview();if(!reset&&base)throw Error('记忆有了新版本，请重新查找。');}
  base=result.snapshotId;if(reset)$('expChoices').replaceChildren();
  for(const m of result.items.filter(n=>n.path!=='identity/companion.md'&&n.status!=='needs_revision')){
   const line=el('div'),label=el('label'),check=el('input');check.type='checkbox';check.value=m.path;check.checked=chosen.has(m.path);
   check.onchange=()=>{if(check.checked)chosen.set(m.path,m.title);else chosen.delete(m.path);clearPreview();hint();};
   label.append(check,el('span',m.title));line.append(label,button('看经过',()=>startTrace({snapshotId:base,path:m.path})));$('expChoices').append(line);
  }
  nextMemory=result.nextOffset;$('expMore').hidden=nextMemory==null;hint();
 }
 function hint(){
  const kind=$('expKind').value;
  $('expHint').textContent=(kind==='merge'?'选择要合并的几条旧记忆。':kind==='split'?'选择一条旧记忆，为每个分支分别指出原话。':kind==='supplement'?'选择要续写的一条记忆。新的一句会接在原来的正文后面。':'选择要更新的一条记忆。')+
   (chosen.size?' 已选：'+[...chosen.values()].join('、'):'');
 }
 function addOption(select,unit,index){
  const o=el('option',(speakers[unit.speaker]??'原话')+' · '+unit.text.slice(0,75));o.value=String(index);select.append(o);
 }
 function addOutput(){
  const box=el('fieldset'),index=$('expOutputs').children.length+1;box.append(el('legend','变化后的记忆 '+index));
  function field(label,control){const wrapper=el('label',label);wrapper.append(control);box.append(wrapper);return control;}
  const title=field('短标题',el('input'));title.maxLength=120;
  const reading=$('expKind').value==='reinterpret'?field('现在怎样理解这件事（猜测）',el('textarea')):null;
  if(reading)reading.maxLength=1500;
  const dateFields=el('details');dateFields.append(el('summary','补充日期（知道时才填）'));box.append(dateFields);
  const timing=(caption,control)=>{const label=el('label',caption);label.append(control);dateFields.append(label);return control;};
  const kind=timing('这段原话谈的是',el('select'));for(const [value,name] of [['happened','已发生的事'],['planned','计划中的事']]){const o=el('option',name);o.value=value;kind.append(o);}
  if($('expKind').value==='reschedule')kind.value='planned';
  const subjectDay=timing('发生或原定日期',el('input')),learnedDay=timing('当时哪天得知',el('input'));subjectDay.type=learnedDay.type='date';
  const source=field('依据哪段原话',el('select'));source.dataset.sourcePicker='';source.append(el('option','请选择一段原话'));source.options[0].value='';
  sources.forEach((u,i)=>addOption(source,u,i));const raw=el('blockquote');box.append(raw);
  const quote=field('逐字引用（可缩短）',el('textarea'));quote.maxLength=1500;
  source.onchange=()=>{const u=source.value===''?null:sources[Number(source.value)];raw.textContent=u?.text??'';quote.value=(u?.text??'').slice(0,1500);clearPreview();};
  box.oninput=clearPreview;box.readResult=()=>{
   const u=source.value===''?null:sources[Number(source.value)],start=u?.text.indexOf(quote.value)??-1;
   if(!title.value.trim()||!quote.value.trim()||start<0)throw Error('请为每条结果填写短标题，并从所选原话逐字摘录。');
   if(reading&&!reading.value.trim())throw Error('请写下这次不同的理解。');
   const dates=subjectDay.value||learnedDay.value?{kind:kind.value,...(subjectDay.value?{subjectDay:subjectDay.value}:{}),...(learnedDay.value?{learnedDay:learnedDay.value}:{})}:null;
   return {...(dates?{dates}:{}),...(reading?{reading:reading.value}:{}),title:title.value,sourceId:u.sourceId,ref:u.ref,start,quote:quote.value};
  };
  $('expOutputs').append(box);
 }
 async function loadSources(){
  const page=await api('library/experience-sources',{cursor:nextSource});nextSource=page.next;
  for(const unit of page.items){const index=sources.length;sources.push(unit);for(const sel of $('expOutputs').querySelectorAll('select[data-source-picker]'))addOption(sel,unit,index);}
  $('expSources').hidden=nextSource===null;
 }
 function resetOutputs(){clearPreview();$('expOutputs').replaceChildren();addOutput();if($('expKind').value==='split')addOutput();$('expAdd').hidden=$('expKind').value!=='split';hint();}
 async function enter(){
  if(loaded)return;
  resetOutputs();await catalogPage(true);await loadSources();loaded=true;
 }
 const tab=document.querySelector('[data-tab="experience"]'),switchTab=tab.onclick;
 tab.onclick=()=>{switchTab();return act(enter);};
 $('expFind').onclick=()=>act(()=>catalogPage(true));$('expMore').onclick=()=>act(()=>catalogPage(false));$('expSources').onclick=()=>act(loadSources);
 $('expKind').onchange=resetOutputs;$('expAdd').onclick=()=>{if($('expOutputs').children.length<8){addOutput();clearPreview();}};
 $('expPreview').onclick=()=>act(async()=>{
  clearPreview();const edit=editRevision;const res=await api('library/experience-preview',{baseSnapshotId:base,paths:[...chosen.keys()],kind:$('expKind').value,outputs:[...$('expOutputs').children].map(b=>b.readResult())});
  if(edit!==editRevision)return;
  const out=$('expPreviewResult');out.append(el('h3','核对这次'+kinds[res.kind]),el('h4','原先的记录'));res.before.forEach(s=>out.append(quoteBox(s)));
  out.append(el('h4','将用于聊天的记录'));res.after.forEach(s=>out.append(quoteBox({title:s.title,dates:s.dates,reading:s.reading?'guess':null,body:s.reading,quotes:[s]})));
  out.append(button('确认保存这次变化',async()=>{
   const receipt=await api('library/experience-confirm',{candidateId:res.candidateId,confirm:true});
   chosen.clear();resetOutputs();await catalogPage(true);out.replaceChildren(el('p','已保存为第 '+receipt.generation+' 次发布。'));
   await startTrace({snapshotId:receipt.snapshotId,path:res.after[0].path});
  }));
 });
 const hash=window.FISH_ROUTE_HASH||location.hash;
 const match=/^#experience\/([a-f0-9]{64})\/([a-z0-9-]+\/[a-z0-9-]+\.md)$/.exec(hash);
 if(match){switchTab();void enter().then(()=>startTrace({snapshotId:match[1],path:match[2]})).catch(e=>{$('expTrace').textContent=window.FishWorkspace.errorMessage(e.message);});}
})();
