let activity=null,historyPath=null,group='',overviewOffset=0;
function originalContains(text,quote){
 if(typeof text!=='string'||!quote)return false;
 if(text.includes(quote))return true;
 try{const turn=JSON.parse(text);return turn?.format==='dsh-observed-turn-v1'&&Array.isArray(turn.dialogue)&&turn.dialogue.some(m=>typeof m.text==='string'&&m.text.includes(quote));}catch{return false;}
}
function shortTitle(title){return title.replace(/^(?:和主人|和群友|群聊|私聊|与主人|主人)\s*[：:]\s*/u,'').trim()||title;}

let graphLimit=250,motionEnabled=!matchMedia('(prefers-reduced-motion: reduce)').matches;
try{if(localStorage.getItem('fish-motion')==='off')motionEnabled=false;}catch{}
document.body.classList.toggle('motion-paused',!motionEnabled);
let readerRevision=0,historyNext=0,historyLoaded=false,historyBusy=null,historyRows=[],historyDate=null;
const $=id=>document.getElementById(id);let workspace=window.FishWorkspace?.initial??'own',view=null,topic='',mode='radial',offset=0,busy=false,selected=null,detailTicket=0;const collapsed=new Set();
function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;if(tag==='button')e.disabled=busy;return e;}
async function api(route,body){const r=await fetch('/api/visual/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Memfs-Token':token},body:JSON.stringify({...body,workspace})});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
function resetDetail(){$('detail').replaceChildren(el('span','原话可核对','chip'),el('h2','点一条记忆，查看原话'),el('p','展开主题，选中记忆。这里会显示它的内容和保存的原话。','muted'));}
async function load(){
 if(busy)return;busy=true;datedHistory.replaceChildren();qqHistory.replaceChildren();const releaseViewId=view?.viewId;view=null;selected=null;detailTicket++;
 for(const e of document.querySelectorAll('button,input,select'))e.disabled=true;
 $('graph').fishCluster?.stop();
 for(const id of ['graph','cards','topics','history','historyCalendar','changeBody'])$(id).replaceChildren();
 for(const id of ['previous','next','changeDialog','empty'])$(id).classList.add('hidden');
 activity=null;historyRows=[];historyDate=null;historyPath=null;$('historyDateLabel').textContent='全部已载入变化';$('clearHistoryDate').classList.add('hidden');$('historyStatus').textContent='';$('olderHistory').classList.add('hidden');$('count').textContent='—';$('version').textContent='—';$('topicCount').textContent='—';$('results').textContent='正在读取…';resetDetail();reader('detail');$('status').textContent='正在读取记忆…';
 try{view=await api('state',{query:$('search').value,related:$('related').checked,topic,group,offset,releaseViewId,includeHistory:false,graphLimit,similarLinks:$('similarLinks').checked});render();$('status').textContent='';}
 catch(e){$('status').textContent=e.message;$('results').textContent='本次没有读到结果，请清空后重新读取。';}
 finally{busy=false;for(const e of document.querySelectorAll('button,input,select'))e.disabled=false;}if(view?.viewId){const key=view.viewId;void showHistory().then(async()=>{if(view?.viewId!==key||historyNext===null)return;try{const rows=await api('activity',{viewId:key});if(view?.viewId===key){activity=rows;renderHistory();}}catch{/* The loaded history and explicit retry remain available. */}});}
}
function reader(which){readerRevision++;$('detailTab').setAttribute('aria-pressed',String(which==='detail'));$('historyTab').setAttribute('aria-pressed',String(which==='history'));$('detail').classList.toggle('hidden',which!=='detail');$('historyPanel').classList.toggle('hidden',which!=='history');}
function originalText(o){try{const v=JSON.parse(o.text);if(v.format==='dsh-observed-turn-v1'&&Array.isArray(v.dialogue)&&v.dialogue.every(m=>['user','assistant'].includes(m.role)&&typeof m.text==='string'))return v.dialogue.map(m=>(m.role==='user'?'你：':v.assistantKind==='recorder_ack'?'记录器回执：':'伙伴当时的回应：')+m.text).join('\n');}catch{}return o.text;}
function render(){const items=view.items;$('linkSummary').textContent=`${view.links.filter(e=>e.kind!=='similar_words').length} 条来源或关联 · ${view.links.filter(e=>e.kind==='similar_words').length} 条词语线索`;if(view.total>items.length)$('linkSummary').textContent+=' · 当前范围内';$('count').textContent=view.visibleTotal??0;$('topicCount').textContent=view.topics.filter(t=>t.depth===1).length;$('version').textContent=view.generation??'—';$('results').textContent=view.total?`找到 ${view.total} 条 · 当前 ${offset+1}–${offset+items.length} 条`:'还没有符合条件的记忆';
 const topics=$('topics');topics.replaceChildren();for(const t of [{path:'',label:'全部',count:view.visibleTotal??0},...view.topics]){const b=el('button');b.append(el('span',t.label),el('span',String(t.count),'topic-count'));b.className='depth-'+(t.depth??0);b.setAttribute('aria-pressed',String(topic===t.path));b.onclick=()=>{topic=t.path;group='';offset=0;load();};topics.append(b);}
 $('cards').replaceChildren();for(const item of items){const b=el('button',undefined,'card');b.append(el('span',item.kind==='identity'?'伙伴身份':item.topic,'tag'),el('strong',item.title),el('span',item.preview,'preview'),el('span',item.status==='ready'?`${item.sourceCount} 份原话 · 点开核对 →`:'原话已更正，请重新整理','bottom'));if(item.recall)b.append(el('small',item.recall.reasons.join('；'),'recall-reason'));b.dataset.memoryPath=item.path;b.onclick=()=>showDetail(item.path);$('cards').append(b);}
 $('empty').classList.toggle('hidden',items.length>0);$('emptyTitle').textContent=view.status==='empty'?'第一圈年轮，从这里开始':'没有找到这条记忆';$('emptyText').textContent=view.status==='empty'?'先确认伙伴是谁，再挑选你愿意让它记住的资料。每次发布前都能预览。':'试试更短的关键词，或点“清空”查看全部主题。没有找到，不等于从未发生。';$('previous').classList.toggle('hidden',offset===0);$('next').classList.toggle('hidden',view.nextOffset==null);
 renderGraph();setMode(mode);historyNext=0;historyLoaded=false;$('olderHistory').classList.add('hidden');}

function renderAtlas(parent){
 if(parent.querySelector('.atlas-directory'))return;
 const openGroup=key=>{overviewOffset=offset;group=key;offset=0;load();};
 FishMemoryMap.render(parent,FishMemoryMap.groupOverview(view),{select:openGroup,selectEdge:showEdge,shape:'radial',motion:motionEnabled});
 parent.querySelector('.atlas-directory')?.remove();
 const directory=el('details',undefined,'atlas-directory');directory.open=true;directory.append(el('summary','按名字找分类'));
 const atlas=el('div',undefined,'topic-atlas'),families=new Map();
 for(const g of view.groups){
  if(!families.has(g.family)){const section=el('section'),grid=el('div',undefined,'atlas-grid');section.append(el('h3',g.family),grid);atlas.append(section);families.set(g.family,grid);}
  const b=el('button',undefined,'atlas-topic');b.dataset.group=g.key;b.title=g.method;b.setAttribute('aria-label',g.family+' · '+g.name+' · '+g.count+' 条记忆');
  b.append(el('strong',g.name),el('span',String(g.count),'atlas-count'),el('small',(g.samples??[]).slice(0,2).map(t=>shortTitle(t).slice(0,14)).join(' · ')));
  b.onclick=()=>{overviewOffset=offset;group=g.key;offset=0;load();};families.get(g.family).append(b);
 }
 directory.append(atlas);parent.prepend(directory);
}
$('groupBack').onclick=async()=>{const previous=group;group='';offset=overviewOffset;await load();[...$('graph').querySelectorAll('[data-group]')].find(b=>b.dataset.group===previous)?.focus({preventScroll:true});};
async function showTrail(paths,offset=0){
 const v=view,ticket=++detailTicket,p=$('detail');
 reader('detail');p.replaceChildren(el('p','正在核对沿途的原话…'));
 try{
  const trail=await api('trail',{viewId:v.viewId,paths,offset});
  if(view!==v||ticket!==detailTicket)return;
  p.replaceChildren(el('h2','沿着出处查记忆'));
  for(const step of trail.steps){
   const block=el('section',undefined,'edge-side');block.append(el('h3',step.sides.map(s=>shortTitle(s.title)).join(' → ')),el('p',step.reason));
   for(const s of step.sides){const b=el('button',shortTitle(s.title));b.onclick=()=>showDetail(s.path);block.append(b,el('small',s.label),el('blockquote',s.quote));}
   p.append(block);
  }
  if(paths.length===3){
   p.append(el('p','每一步都有各自的依据。首尾是否在说同一件事，还要看原话。'));
   const b=el('button','返回选择另一条');b.onclick=()=>showTrail(paths.slice(0,2));p.append(b);
  }else{
   p.append(el('h3',trail.choices.length?'接下来可以核对':'没有其他可核对的关联'));
   for(const c of trail.choices){const b=el('button',shortTitle(c.title));b.onclick=()=>showTrail([...paths,c.path]);p.append(b);}
   if(offset){const b=el('button','上一批');b.onclick=()=>showTrail(paths,Math.max(0,offset-12));p.append(b);}
   if(trail.nextOffset!==null){const b=el('button','下一批关联');b.onclick=()=>showTrail(paths,trail.nextOffset);p.append(b);}
  }
 }catch{if(view===v&&ticket===detailTicket)p.replaceChildren(el('p','这条路径已无法核对，请刷新记忆树。'));}
}
async function showEdge(edge){
 const v=view;if(!v||busy)return;const ticket=++detailTicket;reader('detail');document.body.classList.remove('map-focus');$('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';
 const p=$('detail');p.replaceChildren(el('p','正在核对两端来源…'));
 if(innerWidth<=900)p.focus();
 try{const proof=await api('edge',{viewId:v.viewId,from:edge.from,to:edge.to});if(view!==v||ticket!==detailTicket)return;
  p.replaceChildren(el('h2',proof.kind==='similar_words'?'为什么用词相近':'这两条为什么有关'),el('p',proof.reason));
  if(!proof.verified)p.append(el('p','尚无定论 · 请对照两端原话。','notice'));
  for(const side of proof.sides){const block=el('section',undefined,'edge-side'),b=el('button','打开原话：'+side.title);b.onclick=()=>showDetail(side.path);block.append(el('small',side.label),b,el('blockquote',side.quote||'这里没有可核对的引文。'));p.append(block);}
  if(proof.verified)for(const s of proof.sides){
   const other=proof.sides.find(item=>item.path!==s.path);
   const b=el('button','从「'+shortTitle(s.title)+'」再找一步');b.onclick=()=>showTrail([other.path,s.path]);p.append(b);
  }
 }catch{if(view===v&&ticket===detailTicket)p.replaceChildren(el('p','这条关系暂时无法核对。请刷新后再试。'));}
}
const divider=$('viewDivider'),panes=document.querySelector('.garden-workspace');let ratio=50;
function resizePanes(value){
 ratio=Math.max(30,Math.min(70,Math.round(value)));divider.setAttribute('aria-valuenow',String(ratio));
 panes.style.setProperty('--map-share',ratio+'fr');panes.style.setProperty('--history-share',(100-ratio)+'fr');
 try{localStorage.setItem('fish-pane-share',String(ratio));}catch{}
}
try{resizePanes(Number(localStorage.getItem('fish-pane-share'))||50);}catch{}
if(window.fishNavigate){
 const saved=e=>{if(e.source!==parent||e.data?.nonce!==token||e.data?.type!=='fish-rings-size')return;resizePanes(e.data.value);};
 addEventListener('message',saved);parent.postMessage({type:'fish-rings-size-get',nonce:token},'*');
}
function savePaneSize(){if(window.fishNavigate)parent.postMessage({type:'fish-rings-size-save',nonce:token,value:ratio},'*');}
divider.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();divider.setPointerCapture(e.pointerId);};
divider.onpointermove=e=>{if(!divider.hasPointerCapture(e.pointerId))return;const box=panes.getBoundingClientRect();resizePanes((e.clientX-box.left)/box.width*100);};
divider.onpointerup=e=>{if(divider.hasPointerCapture(e.pointerId))divider.releasePointerCapture(e.pointerId);savePaneSize();};
divider.onkeydown=e=>{const delta={ArrowLeft:-3,ArrowRight:3,Home:30-ratio,End:70-ratio};if(e.key in delta){e.preventDefault();resizePanes(ratio+delta[e.key]);savePaneSize();}};
divider.ondblclick=()=>{resizePanes(50);savePaneSize();};
function formatTime(t){const d=new Date(t);return Number.isNaN(+d)?'时间未记录':d.toLocaleString('zh-CN',{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'});}
function setMode(m){mode=m;$('listMode').setAttribute('aria-pressed',String(m==='list'));$('radialMode').setAttribute('aria-pressed',String(m==='radial'));$('graphMode').setAttribute('aria-pressed',String(m==='graph'));$('cards').classList.toggle('hidden',m!=='list');$('graph').classList.toggle('hidden',m==='list'||!view?.items.length);}
function renderGraph(){
 const parent=$('graph');$('groupBack').classList.toggle('hidden',!group||mode!=='radial');
 if(mode==='radial'&&!group&&!view.query&&view.total>35&&view.groups?.length){renderAtlas(parent);return;}
 FishMemoryMap.render($('graph'),view,{select:showDetail,selectEdge:showEdge,selectTopic:path=>{topic=path;group='';offset=0;load();},selected,collapsed,shape:mode==='radial'?'radial':'tree',motion:motionEnabled});}
async function showDetail(path){if(busy)return;document.body.classList.remove('map-focus');$('focusMap').setAttribute('aria-pressed','false');$('focusMap').textContent='展开图谱';const key=view.viewId,selectedWorkspace=workspace,ticket=++detailTicket;selected=path;historyPath=path;if(historyLoaded)renderHistory();for(const c of $('cards').children)c.setAttribute('aria-current',String(c.dataset.memoryPath===path));renderGraph();reader('detail');$('detail').replaceChildren(el('p','正在读取这条记忆…','muted'));try{const r=await api('detail',{viewId:key,path});if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;reader('detail');const p=$('detail');p.replaceChildren();p.classList.remove('detail-reveal');void p.offsetWidth;p.classList.add('detail-reveal');if(r.status!=='ready'){p.append(el('h2',r.status==='needs_revision'?'原话有更正':'这条记忆暂不可用'),el('p',r.message??'请刷新列表，查看当前可用内容。'));return;}const historyButton=el('button','后来改了什么','file-history-button');historyButton.onclick=()=>{historyPath=path;historyDate=null;reader('history');renderHistory();showFirstMatchingChange();showHistory();};p.append(historyButton);if(workspace==='own'&&!r.identityProfile&&r.provenance?.kind!=='role_card'){const a=el('a','查看经历沿革','file-history-button');a.href='/library#experience/'+view.snapshotId+'/'+path;p.append(a);}
if(r.provenance?.sourceKind==='external-exported-memory-not-original-chat')p.append(el('p','导入的是旧记忆副本，下方保存的是导出文字，并非原始聊天逐字记录。','notice'));
if(r.provenance?.kind==='portable_import')p.append(el('p','这条记忆从交换文件导入。下方是文件保留的依据；说话人和聊天现场尚未核实。','notice'));
const review=r.provenance?.semanticReview;
if(review?.categoryEvidence?.length){const sources=new Map(r.originals.map(o=>[o.eventId,o.text]));const quotes=review.categoryEvidence.filter(q=>originalContains(sources.get(q.sourceId),q.quote));if(quotes.length){const why=el('details');why.className='category-evidence';why.append(el('summary','为什么归入「'+r.topic+'」'));for(const q of quotes){const who={export_head:'摘录前一句',export_reply:'摘录中的回话',user:'用户原话',assistant:'伙伴回话'}[q.speaker];if(who)why.append(el('strong',who));why.append(el('blockquote',q.quote));}p.append(why);}}
const relations=(view.links??[]).filter(e=>e.from===path||e.to===path);if(relations.length){const group=el('details',undefined,'related-memories');group.append(el('summary','相关记忆 · '+relations.length+' 条线索'));for(const edge of relations){const title=edge.from===path?edge.toTitle:edge.fromTitle;const b=el('button','核对依据 · '+shortTitle(title));b.onclick=()=>showEdge(edge);group.append(b,el('small',FishMemoryMap.relationDescription(edge)));}p.append(group);}p.append(el('span',r.identityProfile?'伙伴身份':r.topic,'chip'),el('h2',r.title),el('div',r.body,'prose'),el('hr',undefined,'divider'),el('h3',`当时的原话 · ${r.originals.length} 份`));for(const o of r.originals){const block=el('div',undefined,'source');block.append(el('small','保存的原话'),el('p',originalText(o),'prose'));if(o.eventId){const info=el('details',undefined,'source-reference');info.append(el('summary','查看来源编号'),el('p',o.eventId));block.append(info);}if(workspace==='own'&&o.mediaCount){const a=el('a','查看这段原话的附件（'+o.mediaCount+'）');a.href='/library#media/'+encodeURIComponent(o.eventId);block.append(a);}p.append(block);}if(innerWidth<=900){p.focus({preventScroll:true});p.scrollIntoView({behavior:motionEnabled?'smooth':'instant',block:'start'});}}catch(e){if(view?.viewId!==key||workspace!==selectedWorkspace||ticket!==detailTicket)return;$('detail').replaceChildren(el('h2','暂时没能读到这条记忆'),el('p','请重新点选；仍不可用时，清空搜索后再试。','muted'));$('status').textContent=e.message;}}
function showChange(h,scroll=true){
 reader('history');for(const b of $('history').children)b.setAttribute('aria-current',String(b.dataset.generation===String(h.generation)));
 $('changeTitle').textContent='第 '+h.generation+' 次发布';$('changeTime').textContent=(h.timeBasis==='publication'?'发布于 ':'旧版本创建于 ')+formatTime(h.publishedAt);$('changeCommit').textContent='Git '+(h.commit??'未记录');
 const body=$('changeBody');body.replaceChildren();const changes=h.changes.filter(c=>!historyPath||c.path===historyPath);
 const preview=el('article',undefined,'changed-memory');
 function open(c){preview.replaceChildren();const heading=el('h3'),current=el('button',c.title,'open-current-memory');current.setAttribute('aria-label','打开当前记忆与原话：'+c.title);current.onclick=()=>showDetail(c.path);heading.append(current);preview.append(heading);
 const diff=el('div');FishMemoryDiff.render(diff,c.before,c.after);preview.append(diff);
 const compare=el('details',undefined,'historical-content');compare.append(el('summary','预览当时的完整内容'),el('p',c.path,'memory-path'));for(const [title,text]of [['变更前',c.before??'尚未发布'],['这个版本',c.after??'已移出当前记忆']])compare.append(el('h4',title),el('p',text,'prose'));compare.append(el('h4','这个版本所依据的保存文字'));for(const o of c.originals??[])compare.append(el('p',originalText(o),'prose'));preview.append(compare);}
 if(changes.length>1){const picker=el('div',undefined,'change-picker'),label=el('label','在本次 '+changes.length+' 条变化中查找'),query=el('input'),list=el('select'),hint=el('small'),more=el('button','再显示 40 条');query.type='search';query.placeholder='输入标题筛选本次变化';query.setAttribute('aria-label','筛选本次变化');list.setAttribute('aria-label','选择本次变化的记忆');let shown=40,found=changes;const refresh=()=>{const previous=list.value;found=changes.filter(c=>c.title.toLowerCase().includes(query.value.toLowerCase()));list.replaceChildren();for(const c of found.slice(0,shown)){const option=el('option',c.title);option.value=c.path;list.append(option);}hint.textContent='找到 '+found.length+' 条，选择一条预览。';more.hidden=shown>=found.length;const current=found.slice(0,shown).find(c=>c.path===previous)??found[0];if(current){list.value=current.path;open(current);}else preview.replaceChildren(el('p','本次变化中没有匹配的标题。'));};query.oninput=()=>{shown=40;refresh();};more.onclick=()=>{shown+=40;refresh();};list.onchange=()=>{const c=found.find(c=>c.path===list.value);if(c)open(c);};label.append(query);picker.append(label,list,hint,more);body.append(picker);refresh();}else if(changes[0])open(changes[0]);else preview.append(el('p','这个版本没有当前筛选的可读变化。'));
 body.append(preview);$('changeDialog').classList.remove('hidden');if(scroll&&innerWidth<=900)$('changeDialog').scrollIntoView({block:'nearest'});
}

function select(w){if(busy)return;group='';workspace=w;window.FishWorkspace?.set(w);selected=null;detailTicket++;collapsed.clear();topic='';offset=0;$('search').value='';$('own').setAttribute('aria-pressed',String(w==='own'));$('example').setAttribute('aria-pressed',String(w==='example'));$('exampleNotice').classList.toggle('hidden',w!=='example');load();}
const scopeRow=el('div',undefined,'history-scope'),scopeLabel=el('strong'),allHistory=el('button','全部记忆的历史');scopeLabel.id='historyScope';allHistory.id='allMemoryHistory';allHistory.className='hidden';allHistory.onclick=()=>{historyPath=null;renderHistory();showFirstMatchingChange();};scopeRow.append(scopeLabel,allHistory);$('historyPanel').prepend(scopeRow);
$('related').onchange=()=>{offset=0;load();};
$('own').onclick=()=>select('own');$('example').onclick=$('emptyExample').onclick=()=>select('example');$('listMode').onclick=()=>setMode('list');$('radialMode').onclick=()=>{setMode('radial');renderGraph();};$('graphMode').onclick=()=>{setMode('graph');renderGraph();};function search(){group='';offset=0;if($('search').value.trim())setMode('list');load();}$('searchForm').onsubmit=e=>{e.preventDefault();search();};$('findMemory').onclick=search;$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search();}};$('clear').onclick=()=>{group='';topic='';offset=0;$('search').value='';load();};$('next').onclick=()=>{offset=view.nextOffset;load();};$('previous').onclick=()=>{offset=Math.max(0,offset-graphLimit);load();};$('closeDialog').onclick=()=>$('changeDialog').classList.add('hidden');
$('graphLimit').onchange=()=>{graphLimit=Number($('graphLimit').value);offset=0;load();};
$('similarLinks').onchange=()=>load();
$('motionToggle').setAttribute('aria-pressed',String(motionEnabled));$('motionToggle').textContent='动态：'+(motionEnabled?'开':'关');
$('motionToggle').onclick=()=>{motionEnabled=!motionEnabled;document.body.classList.toggle('motion-paused',!motionEnabled);$('motionToggle').setAttribute('aria-pressed',String(motionEnabled));$('motionToggle').textContent='动态：'+(motionEnabled?'开':'关');try{localStorage.setItem('fish-motion',motionEnabled?'on':'off');}catch{}$('graph').fishCluster?.motion(motionEnabled);};
$('focusMap').onclick=()=>{const focus=document.body.classList.toggle('map-focus');$('focusMap').setAttribute('aria-pressed',String(focus));$('focusMap').textContent=focus?'收回图谱':'展开图谱';};

$('detailTab').onclick=()=>reader('detail');$('historyTab').onclick=()=>{reader('history');renderHistory();showFirstMatchingChange();showHistory();showDatedChanges();};$('olderHistory').onclick=()=>{reader('history');showHistory(true);};
if(location.hash==="#map")setMode("graph");

const datedHistory=el('section');
($('history').closest('.change-workspace')??$('history')).before(datedHistory);
const qqHistory=el('section');
datedHistory.after(qqHistory);
const qqActions={correct:'纠正',moment:'共同纪念',question:'未来问题',revisit:'重访作答',tradition:'商量小传统',join:'参加这一次',skip:'跳过这一次',pause:'暂停小传统',resume:'继续小传统'};
function qqSource(line){
 const node=el('details',undefined,'source-reference');
 node.append(el('summary',line.sender+' · '+formatTime(line.at)+' · 查看 QQ 原话'),el('blockquote',line.text,'source'),el('small','QQ 消息 '+line.messageId+' · 发言人 '+line.userId));
 return node;
}
async function showQqHistory(){
 const opened=view,space=workspace,list=el('div');
 qqHistory.replaceChildren();
 if(space!=='own'||historyPath)return;
 qqHistory.append(list);
 const valid=()=>view===opened&&workspace===space&&qqHistory.contains(list);
 async function page(before){
  const batch=await api('qq-keepsakes',{before});
  if(!valid())return;
  if(!before&&batch.items.length)list.append(el('h3','QQ 陪伴记录'));
  for(const item of batch.items){
   const row=el('details',undefined,'changed-memory'),body=el('div');
   const room=item.room.replace('private:','私聊 ').replace('group:','群聊 ');
   row.append(el('summary',qqActions[item.kind]+' · '+item.title+' · '+room),body);
   row.ontoggle=async()=>{
    body.replaceChildren();if(!row.open)return;
    try{
     const result=await api('qq-keepsakes',{id:item.id});
     if(!valid()||!row.open)return;
     const entry=result.items[0];
     if(!entry){body.append(el('p','这条记录的出处暂时无法核对。'));return;}
     for(const event of entry.events){
      body.append(el('h4',formatTime(event.at)+' · '+qqActions[event.action]));
      if(event.prompt)body.append(el('p',event.prompt));
      if(['moment','question','tradition'].includes(event.action))body.append(el('p','主人选中的原话 · '+event.selected.quote));
      if(event.action==='tradition')body.append(el('p',event.reply.willing?'小鲸鱼愿意一起做。':'小鲸鱼婉拒了。'));
      if(event.reply)body.append(el('p',event.reply.quote?'小鲸鱼 · '+event.reply.quote:'小鲸鱼这次留空。'));
      else if(event.replyStatus==='unavailable')body.append(el('p','主人的原话已保存，当时没能取得小鲸鱼的回应。'));
      else if(event.action==='question')body.append(el('p','旧回答已封存，隔日作答后可查看。'));
      for(const source of event.sources)body.append(qqSource(source));
     }
     for(const revision of entry.revisions)body.append(el('h4','主人后来的纠正'),qqSource(revision.original));
    }catch{if(valid()&&row.open)body.replaceChildren(el('p','暂时没能核对，请合上后再打开。'));}
   };
   list.append(row);
  }
  if(batch.next){
   const more=el('button','更早的 QQ 记录');list.append(more);
   more.onclick=async()=>{more.disabled=true;try{await page(batch.next);more.remove();}catch{more.disabled=false;more.textContent='重新载入更早记录';}};
  }
 }
 try{await page();}catch{if(valid())list.textContent='QQ 陪伴记录暂时无法读取。';}
}
async function showDatedChanges(){
 void showQqHistory();
 const opened=view,space=workspace;
 datedHistory.replaceChildren();
 if(space!=='own'||historyPath)return;
 try{
  const {items}=await api('dated-changes',{});
  if(view!==opened||workspace!==space||historyPath)return;
  for(const item of items){
   const entry=el('details',undefined,'changed-memory');
   const body=el('div');
   entry.append(el('summary',formatTime(item.publishedAt)+' · '+item.title),body);
   entry.ontoggle=async()=>{
    body.replaceChildren();
    if(!entry.open)return;
    try{
     const result=await api('dated-changes',{id:item.id});
     if(!entry.open||view!==opened||workspace!==space)return;
     const detail=result.items[0];
     if(!detail){body.append(el('p','这条纠正的依据已不可用。'));return;}
     body.append(el('p',detail.reply));
     for(const source of detail.sources){
      const quote=el('details');
      quote.append(el('summary',source.date?source.date+' · 当时的原话':'主人的纠正原话'),el('blockquote',source.quote,'source'));
      body.append(quote);
     }
    }catch{if(entry.open)body.replaceChildren(el('p','暂时没能核对原话，请合上后再打开。'));}
   };
   datedHistory.append(entry);
  }
  if(items.length&&!$('history').children.length)$('historyStatus').textContent='';
 }catch{if(view===opened&&workspace===space)datedHistory.replaceChildren(el('p','暂时没能载入聊天纠正。'));}
}
async function showHistory(more=false){
 if(busy)return;if(!view?.viewId){$('history').replaceChildren(el('p','发布后，这里会留下可查看的变化。','muted'));return;}
 const key=view.viewId;if(historyBusy===key||historyLoaded&&!more)return;const space=workspace;historyBusy=key;$('olderHistory').disabled=true;$('historyStatus').textContent='正在读取变化记录…';
 try{const result=await api('history',{viewId:key,offset:more?historyNext:0});if(view?.viewId!==key||workspace!==space)return;
  if(!more)historyRows=[];for(const h of result.history)if(!historyRows.some(old=>old.generation===h.generation))historyRows.push(h);historyRows.sort((a,b)=>b.generation-a.generation);historyLoaded=true;historyNext=result.nextOffset;renderHistory();if(historyRows.length&&$('changeDialog').classList.contains('hidden')&&$('historyTab').getAttribute('aria-pressed')==='true')showFirstMatchingChange();
 }catch(e){if(view?.viewId===key&&workspace===space){$('historyStatus').textContent=e.message+' 请再次点“变化记录”重试。';historyLoaded=false;}}
 finally{if(historyBusy===key){historyBusy=null;$('olderHistory').disabled=false;}}
}

function showFirstMatchingChange(){
 const match=historyRows.find(h=>(!historyPath||h.changes.some(c=>c.path===historyPath))&&(!historyDate||FishHistoryCalendar.key(new Date(h.publishedAt))===historyDate));
 $('changeDialog').classList.add('hidden');if(match)showChange(match,false);
}
function renderHistory(){
 FishHistoryCalendar.render($('historyCalendar'),activity??historyRows,{selected:historyDate,complete:!!activity||historyNext===null,onSelect:async date=>{historyDate=date;const current=view;reader('history');const intent=readerRevision;
 if(date&&activity){historyPath=null;try{for(const h of activity.filter(h=>FishHistoryCalendar.key(new Date(h.publishedAt))===date)){if(historyRows.some(row=>row.generation===h.generation))continue;
  const page=await api('history',{viewId:current.viewId,offset:h.offset,limit:1});if(view!==current||historyDate!==date||readerRevision!==intent)return;
  for(const row of page.history)if(!historyRows.some(old=>old.generation===row.generation))historyRows.push(row);
 }historyRows.sort((a,b)=>b.generation-a.generation);}catch{if(view===current)$('historyStatus').textContent='读取这天的变化失败，请再选一次日期。';return;}}
 const focused=document.activeElement;$('changeDialog').classList.add('hidden');renderHistory();if(focused?.matches('.calendar-day,.activity-date')){const target=focused.matches('.activity-date')?$('historyCalendar').querySelector('.activity-date'):[...$('historyCalendar').querySelectorAll('.calendar-day')].find(b=>b.dataset.date===focused.dataset.date);target?.focus({preventScroll:true});}const match=historyRows.find(h=>(!historyPath||h.changes.some(c=>c.path===historyPath))&&(!date||FishHistoryCalendar.key(new Date(h.publishedAt))===date));if(match)showChange(match,false);}});
 const scopeTitle=historyPath?(view?.items.find(i=>i.path===historyPath)?.title??'这条记忆'):'全部记忆';$('historyScope').textContent=scopeTitle;$('allMemoryHistory').classList.toggle('hidden',!historyPath);$('historyDateLabel').textContent=historyDate?historyDate+' 的已载入变化':'全部已载入日期';$('clearHistoryDate').classList.toggle('hidden',historyDate===null);$('history').replaceChildren();
 for(const h of historyRows){if(historyPath&&!h.changes.some(c=>c.path===historyPath))continue;if(historyDate&&FishHistoryCalendar.key(new Date(h.publishedAt))!==historyDate)continue;const b=el('button',undefined,'history-item');b.disabled=false;b.dataset.generation=h.generation;b.append(el('small','版本创建于 '+formatTime(h.publishedAt)),el('span',h.changes.map(c=>c.title).slice(0,2).join('、')+(h.changes.length>2?' 等':'')),el('small','第 '+h.generation+' 次发布 · '+h.changes.length+' 条变化'));b.onclick=()=>showChange(h);$('history').append(b);}
 datedHistory.hidden=!!historyPath;
 qqHistory.hidden=!!historyPath;
 $('olderHistory').classList.toggle('hidden',historyNext===null);$('historyStatus').textContent=($('history').children.length||!datedHistory.hidden&&datedHistory.children.length)?'':historyDate?'这一天尚无符合筛选的可读变化。':'这一批没有符合筛选的可读变化，可继续载入更早记录。';
}
$('clearHistoryDate').onclick=()=>{historyDate=null;renderHistory();showFirstMatchingChange();};

$('completeActivity').onclick=async()=>{if(historyBusy||busy)return;reader('history');const key=view?.viewId;if(!key)return;$('completeActivity').disabled=true;try{if(!historyLoaded)await showHistory();for(let i=0;i<20&&historyNext!==null&&view?.viewId===key;i++){const before=historyNext;await showHistory(true);if(historyNext===before)break;}}finally{$('completeActivity').disabled=false;}if(view?.viewId===key)$('historyStatus').textContent=historyNext===null?'已载入这个浏览版本的全部可读变化。':'本次最多补入 60 个版本；可以继续补全，已读部分保留。';};
load();
