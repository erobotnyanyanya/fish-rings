let historyPath=null;
let readerRevision=0,historyNext=0,historyLoaded=false,historyBusy=false,historyRows=[],historyDate=null;
const $=id=>document.getElementById(id);let workspace=window.FishWorkspace?.initial??'own',view=null,topic='',mode='radial',offset=0,busy=false,selected=null,detailTicket=0;const collapsed=new Set();
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;if(tag==='button')e.disabled=busy;return e;}
async function api(route,body){const r=await fetch('/api/visual/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace})});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
function resetDetail(){$('detail').replaceChildren(el('span','原话可核对','chip'),el('h2','点一条记忆，查看原话'),el('p','展开主题，选中记忆。这里会显示它的内容和保存的原话。','muted'));}
async function load(){
 if(busy)return;busy=true;const releaseViewId=view?.viewId;view=null;selected=null;detailTicket++;
 for(const e of document.querySelectorAll('button,input'))e.disabled=true;
 for(const id of ['graph','cards','topics','history','historyCalendar','changeBody'])$(id).replaceChildren();
 for(const id of ['previous','next','changeDialog','empty'])$(id).classList.add('hidden');
 historyRows=[];historyDate=null;historyPath=null;$('historyDateLabel').textContent='全部已载入变化';$('clearHistoryDate').classList.add('hidden');$('historyStatus').textContent='';$('olderHistory').classList.add('hidden');$('count').textContent='—';$('version').textContent='—';$('topicCount').textContent='—';$('results').textContent='正在读取…';resetDetail();reader('detail');$('status').textContent='正在读取记忆…';
 try{view=await api('state',{query:$('search').value,related:$('related').checked,topic,offset,releaseViewId,includeHistory:false});render();$('status').textContent='';}
 catch(e){$('status').textContent=e.message;$('results').textContent='本次没有读到结果，请清空后重新读取。';}
 finally{busy=false;for(const e of document.querySelectorAll('button,input'))e.disabled=false;}if(view?.viewId)void showHistory();
}
function reader(which){readerRevision++;$('detailTab').setAttribute('aria-pressed',String(which==='detail'));$('historyTab').setAttribute('aria-pressed',String(which==='history'));$('detail').classList.toggle('hidden',which!=='detail');$('historyPanel').classList.toggle('hidden',which!=='history');}
function originalText(o){try{const v=JSON.parse(o.text);if(v.format==='dsh-observed-turn-v1'&&Array.isArray(v.dialogue)&&v.dialogue.every(m=>['user','assistant'].includes(m.role)&&typeof m.text==='string'))return v.dialogue.map(m=>(m.role==='user'?'你：':v.assistantKind==='recorder_ack'?'记录器回执：':'伙伴当时的回应：')+m.text).join('\n');}catch{}return o.text;}
function render(){const items=view.items;$('count').textContent=view.visibleTotal??0;$('topicCount').textContent=view.topics.filter(t=>t.depth===1).length;$('version').textContent=view.generation??'—';$('results').textContent=view.total?`找到 ${view.total} 条 · 当前 ${offset+1}–${offset+items.length} 条`:'还没有符合条件的记忆';
 const topics=$('topics');topics.replaceChildren();for(const t of [{path:'',label:'全部',count:view.visibleTotal??0},...view.topics]){const b=el('button');b.append(el('span',t.label),el('span',String(t.count),'topic-count'));b.className='depth-'+(t.depth??0);b.setAttribute('aria-pressed',String(topic===t.path));b.onclick=()=>{topic=t.path;offset=0;load();};topics.append(b);}
 $('cards').replaceChildren();for(const item of items){const b=el('button',undefined,'card');b.append(el('span',item.kind==='identity'?'伙伴身份':item.topic,'tag'),el('strong',item.title),el('span',item.preview,'preview'),el('span',item.status==='ready'?`${item.sourceCount} 份原话 · 点开核对 →`:'原话已更正，请重新整理','bottom'));if(item.recall)b.append(el('small',item.recall.reasons.join('；'),'recall-reason'));b.dataset.memoryPath=item.path;b.onclick=()=>showDetail(item.path);$('cards').append(b);}
 $('empty').classList.toggle('hidden',items.length>0);$('emptyTitle').textContent=view.status==='empty'?'第一圈年轮，从这里开始':'没有找到这条记忆';$('emptyText').textContent=view.status==='empty'?'先确认伙伴是谁，再挑选你愿意让它记住的资料。每次发布前都能预览。':'试试更短的关键词，或点“清空”查看全部主题。没有找到，不等于从未发生。';$('previous').classList.toggle('hidden',offset===0);$('next').classList.toggle('hidden',view.nextOffset==null);
 renderGraph();setMode(mode);historyNext=0;historyLoaded=false;$('olderHistory').classList.add('hidden');}

function formatTime(t){const d=new Date(t);return Number.isNaN(+d)?'时间未记录':d.toLocaleString('zh-CN',{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'});}
function setMode(m){mode=m;$('listMode').setAttribute('aria-pressed',String(m==='list'));$('radialMode').setAttribute('aria-pressed',String(m==='radial'));$('graphMode').setAttribute('aria-pressed',String(m==='graph'));$('cards').classList.toggle('hidden',m!=='list');$('graph').classList.toggle('hidden',m==='list'||!view?.items.length);}
function renderGraph(){FishMemoryMap.render($('graph'),view,{select:showDetail,selectTopic:path=>{topic=path;offset=0;load();},selected,collapsed,shape:mode==='radial'?'radial':'tree'});}
async function showDetail(path){if(busy)return;const key=view.viewId,selectedWorkspace=workspace,ticket=++detailTicket;selected=path;historyPath=path;if(historyLoaded)renderHistory();for(const c of $('cards').children)c.setAttribute('aria-current',String(c.dataset.memoryPath===path));renderGraph();reader('detail');$('detail').replaceChildren(el('p','正在读取这条记忆…','muted'));try{const r=await api('detail',{viewId:key,path});if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;reader('detail');const p=$('detail');p.replaceChildren();p.classList.remove('detail-reveal');void p.offsetWidth;p.classList.add('detail-reveal');if(r.status!=='ready'){p.append(el('h2',r.status==='needs_revision'?'原话有更正':'这条记忆暂不可用'),el('p',r.message??'请刷新列表，查看当前可用内容。'));return;}const historyButton=el('button','查看这条记忆的历史','file-history-button');historyButton.onclick=()=>{historyPath=path;reader('history');renderHistory();showFirstMatchingChange();showHistory();};p.append(historyButton);p.append(el('span',r.identityProfile?'伙伴身份':r.topic,'chip'),el('h2',r.title),el('div',r.body,'prose'),el('hr',undefined,'divider'),el('h3',`当时的原话 · ${r.originals.length} 份`));for(const o of r.originals){const block=el('div',undefined,'source');block.append(el('small','保存的原话'),el('p',originalText(o),'prose'));p.append(block);}if(innerWidth<=900)p.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});}catch(e){if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;$('detail').replaceChildren(el('h2','暂时没能读到这条记忆'),el('p','请重新点选；仍不可用时，清空搜索后再试。','muted'));$('status').textContent=e.message;}}
function showChange(h,scroll=true){
 reader('history');for(const b of $('history').children)b.setAttribute('aria-current',String(b.dataset.generation===String(h.generation)));
 $('changeTitle').textContent='第 '+h.generation+' 次发布';$('changeTime').textContent='版本创建于 '+formatTime(h.publishedAt);$('changeCommit').textContent='Git '+(h.commit??'未记录');
 const body=$('changeBody');body.replaceChildren();for(const c of h.changes.filter(c=>!historyPath||c.path===historyPath)){
  const article=el('article',undefined,'changed-memory'),heading=el('h3'),current=el('button',c.title,'open-current-memory');current.setAttribute('aria-label','打开当前记忆与原话：'+c.title);current.title='打开当前记忆与原话';current.onclick=()=>showDetail(c.path);heading.append(current);article.append(heading);
  const diff=el('div');FishMemoryDiff.render(diff,c.before,c.after);article.append(diff);
  const compare=el('details',undefined,'historical-content');compare.append(el('summary','预览当时的完整内容'),el('p',c.path,'memory-path'));
  for(const [title,text]of [['变更前',c.before??'尚未发布'],['这个版本',c.after]])compare.append(el('h4',title),el('p',text,'prose'));
  compare.append(el('h4','这个版本所依据的原话'));for(const o of c.originals??[])compare.append(el('p',originalText(o),'prose'));article.append(compare);body.append(article);
 }
 $('changeDialog').classList.remove('hidden');if(scroll&&innerWidth<=900)$('changeDialog').scrollIntoView({block:'nearest'});
}

function select(w){if(busy)return;workspace=w;window.FishWorkspace?.set(w);selected=null;detailTicket++;collapsed.clear();topic='';offset=0;$('search').value='';$('own').setAttribute('aria-pressed',String(w==='own'));$('example').setAttribute('aria-pressed',String(w==='example'));$('exampleNotice').classList.toggle('hidden',w!=='example');load();}
const scopeRow=el('div',undefined,'history-scope'),scopeLabel=el('strong'),allHistory=el('button','全部记忆的历史');scopeLabel.id='historyScope';allHistory.id='allMemoryHistory';allHistory.className='hidden';allHistory.onclick=()=>{historyPath=null;renderHistory();showFirstMatchingChange();};scopeRow.append(scopeLabel,allHistory);$('historyPanel').prepend(scopeRow);
$('related').onchange=()=>{offset=0;load();};
$('own').onclick=()=>select('own');$('example').onclick=$('emptyExample').onclick=()=>select('example');$('listMode').onclick=()=>setMode('list');$('radialMode').onclick=()=>{setMode('radial');renderGraph();};$('graphMode').onclick=()=>{setMode('graph');renderGraph();};function search(){offset=0;load();}$('searchForm').onsubmit=e=>{e.preventDefault();search();};$('findMemory').onclick=search;$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search();}};$('clear').onclick=()=>{topic='';offset=0;$('search').value='';load();};$('next').onclick=()=>{offset=view.nextOffset;load();};$('previous').onclick=()=>{offset=Math.max(0,offset-50);load();};$('closeDialog').onclick=()=>$('changeDialog').classList.add('hidden');load();

$('detailTab').onclick=()=>reader('detail');$('historyTab').onclick=()=>{reader('history');renderHistory();showFirstMatchingChange();showHistory();};$('olderHistory').onclick=()=>{reader('history');showHistory(true);};
if(location.hash==="#map")setMode("graph");

async function showHistory(more=false){
 if(historyBusy||busy)return;if(!view?.viewId){$('history').replaceChildren(el('p','发布后，这里会留下可查看的变化。','muted'));return;}
 if(historyLoaded&&!more)return;const key=view.viewId,space=workspace,intent=readerRevision;historyBusy=true;$('olderHistory').disabled=true;$('historyStatus').textContent='正在读取变化记录…';
 try{const result=await api('history',{viewId:key,offset:more?historyNext:0});if(view?.viewId!==key||workspace!==space)return;
  if(!more)historyRows=[];historyRows.push(...result.history);historyLoaded=true;historyNext=result.nextOffset;renderHistory();if(!more&&historyRows.length&&readerRevision===intent)showFirstMatchingChange();
 }catch(e){if(view?.viewId===key&&workspace===space){$('historyStatus').textContent=e.message+' 请再次点“变化记录”重试。';historyLoaded=false;}}
 finally{historyBusy=false;$('olderHistory').disabled=false;}
}

function showFirstMatchingChange(){
 const match=historyRows.find(h=>(!historyPath||h.changes.some(c=>c.path===historyPath))&&(!historyDate||FishHistoryCalendar.key(new Date(h.publishedAt))===historyDate));
 $('changeDialog').classList.add('hidden');if(match)showChange(match,false);
}
function renderHistory(){
 FishHistoryCalendar.render($('historyCalendar'),historyRows,{selected:historyDate,complete:historyNext===null,onSelect:date=>{historyDate=date;reader('history');$('changeDialog').classList.add('hidden');renderHistory();const match=historyRows.find(h=>(!historyPath||h.changes.some(c=>c.path===historyPath))&&(!date||FishHistoryCalendar.key(new Date(h.publishedAt))===date));if(match)showChange(match,false);}});
 const scopeTitle=historyPath?(view?.items.find(i=>i.path===historyPath)?.title??'这条记忆'):'全部记忆';$('historyScope').textContent=scopeTitle;$('allMemoryHistory').classList.toggle('hidden',!historyPath);$('historyDateLabel').textContent=historyDate?historyDate+' 的已载入变化':'全部已载入日期';$('clearHistoryDate').classList.toggle('hidden',historyDate===null);$('history').replaceChildren();
 for(const h of historyRows){if(historyPath&&!h.changes.some(c=>c.path===historyPath))continue;if(historyDate&&FishHistoryCalendar.key(new Date(h.publishedAt))!==historyDate)continue;const b=el('button',undefined,'history-item');b.disabled=false;b.dataset.generation=h.generation;b.append(el('small','版本创建于 '+formatTime(h.publishedAt)),el('span',h.changes.map(c=>c.title).slice(0,2).join('、')+(h.changes.length>2?' 等':'')),el('small','第 '+h.generation+' 次发布 · '+h.changes.length+' 条变化'));b.onclick=()=>showChange(h);$('history').append(b);}
 $('olderHistory').classList.toggle('hidden',historyNext===null);$('historyStatus').textContent=$('history').children.length?'':historyDate?'这一天尚无符合筛选的可读变化。':'这一批没有符合筛选的可读变化，可继续载入更早记录。';
}
$('clearHistoryDate').onclick=()=>{historyDate=null;renderHistory();showFirstMatchingChange();};

$('completeActivity').onclick=async()=>{if(historyBusy||busy)return;reader('history');const key=view?.viewId;if(!key)return;$('completeActivity').disabled=true;try{if(!historyLoaded)await showHistory();for(let i=0;i<20&&historyNext!==null&&view?.viewId===key;i++){const before=historyNext;await showHistory(true);if(historyNext===before)break;}}finally{$('completeActivity').disabled=false;}if(view?.viewId===key)$('historyStatus').textContent=historyNext===null?'已载入这个浏览版本的全部可读变化。':'本次最多补入 60 个版本；可以继续补全，已读部分保留。';};
