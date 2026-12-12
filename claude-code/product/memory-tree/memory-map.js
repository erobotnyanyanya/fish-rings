(function(){
 'use strict';
 function relationDescription(e){if(e.proof?.plan)return e.proof.label+' · '+e.reason;if(['companion','progress','follow-up'].includes(e.kind))return window.FishWorkspace.relationNames[e.kind]+' · '+e.reason;if(e.kind==='preview_content')return '强关联预览 · '+e.reason;if(e.kind==='preview_topic')return '同主题预览 · '+e.topic;if(e.kind==='shared_quote')return '两端含有同一段引文';const parts=[];if(e.kind==='similar_words')return '词语线索（不是已确认关系）：'+(e.terms??[]).join('、');if(e.kind==='reviewed_relation')parts.push(({rescheduled:'同一计划改期',same_topic:'同一主题',continues:'后续进展',contradicts:'说法有冲突'}[e.relation]??'已核对的关联')+' · '+(e.relations?.map(r=>r.reason).join('；')||e.reason));if(e.kind==='imported_reference'||e.evidenceKinds?.includes('imported_reference'))parts.push('导出资料里已有的引用');if(e.sharedSourceCount)parts.push('共用 '+e.sharedSourceCount+' 段保存的原话');else if(e.kind==='shared_source')parts.push('共用保存的原话');return parts.join(' · ');}
 function layout(items,collapsed=new Set(),{compact=false}={}){
  const root={id:'root',label:'我们的记忆',kind:'root',depth:0,children:[]},map=new Map([['root',root]]);
  for(const item of items){
   const parts=item.kind==='identity'?['伙伴身份']:compact?[item.topic||'未分类']:(item.topic||'未分类').split('/');let parent=root,path='';
   for(const part of parts){path+=(path?'/':'')+part;const id='topic:'+path;let n=map.get(id);
    if(!n){n={id,label:part,kind:'topic',depth:parent.depth+1,children:[],parent};map.set(id,n);parent.children.push(n);}parent=n;}
   parent.children.push({id:'memory:'+item.path,label:item.graphTitle??item.title,kind:item.kind??'memory',path:item.path,depth:parent.depth+1,parent,item,children:[]});
  }
  const nodes=[],edges=[];let row=0;
  function visit(n){
   nodes.push(n);const children=collapsed.has(n.id)?[]:n.children;
   if(children.length){for(const c of children){visit(c);edges.push({from:n,to:c});}n.y=(children[0].y+children.at(-1).y)/2;}
   else n.y=60+row++*66;
   n.x=(compact?40:70)+n.depth*(compact?180:214);n.collapsed=collapsed.has(n.id);
  }
  visit(root);return {nodes,edges,width:Math.max(compact?600:700,...nodes.map(n=>n.x+210)),height:Math.max(420,row*66+70)};
 }
 function radial(items,collapsed=new Set()){
  const model=layout(items,collapsed,{compact:true}),root=model.nodes[0],topics=model.nodes.filter(n=>n.kind==='topic');
  const size=Math.max(720,Math.min(1500,660+items.length*14)),cx=size/2,cy=size/2;
  root.x=cx;root.y=cy;let angle=-Math.PI/2;const total=topics.reduce((sum,n)=>sum+Math.max(2,n.collapsed?1:n.children.length),0);
  for(const topic of topics){const weight=Math.max(2,topic.collapsed?1:topic.children.length),span=2*Math.PI*weight/Math.max(1,total),middle=angle+span/2;
   topic.x=cx+Math.cos(middle)*size*.23;topic.y=cy+Math.sin(middle)*size*.23;
   const leaves=model.nodes.filter(n=>n.parent===topic);for(const [i,n]of leaves.entries()){const a=angle+span*(i+.5)/leaves.length,r=size*(.34+(i%2)*.055);n.x=cx+Math.cos(a)*r;n.y=cy+Math.sin(a)*r;}angle+=span;
  }
  return {...model,width:size,height:size};
 }
 function render(parent,view,{select,selectTopic,selectEdge,leaveDetail,selected=null,collapsed=new Set(),shape='tree',motion=true}={}){
  if(shape==='radial')return clusterRender(parent,view,{select,selectEdge,leaveDetail,selected,motion});
  parent.fishCluster?.stop();parent.fishCluster=null;
  const ns='http://www.w3.org/2000/svg',s=(tag,attrs={},text)=>{const n=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n;};
  const saved=parent.fishMapState,focused=document.activeElement?.dataset?.nodeId;
  parent.fishMapObserver?.disconnect();parent.replaceChildren();const isRadial=shape==='radial',model=isRadial?radial(view.items,collapsed):layout(view.items,collapsed,{compact:true}),frame=document.createElement('div');frame.className='branch-frame'+(isRadial?' radial-frame':'');
  const drawing=s('svg',{width:model.width+40,height:model.height,viewBox:'0 0 '+model.width+' '+model.height,role:'group','aria-label':'可展开的主题记忆树；滚动查看更多，Tab 选择节点，Enter 打开，空白处可拖动'}),group=s('g');drawing.append(group);
  for(const edge of model.edges){const a=edge.from,b=edge.to;group.append(s('path',{d:isRadial?'M'+a.x+','+a.y+' L'+b.x+','+b.y:'M'+a.x+','+a.y+' C'+(a.x+110)+','+a.y+' '+(b.x-110)+','+b.y+' '+b.x+','+b.y,class:'branch-line'}));}
  if(selected)for(const edge of view.links??[]){if(edge.from!==selected&&edge.to!==selected)continue;const a=model.nodes.find(n=>n.path===edge.from),b=model.nodes.find(n=>n.path===edge.to);if(a&&b)group.append(s('path',{d:'M'+a.x+','+a.y+' Q'+(Math.max(a.x,b.x)+70)+','+(a.y+b.y)/2+' '+b.x+','+b.y,class:'source-link'}));}
  for(const n of model.nodes){
   const isBranch=n.kind==='topic'||n.kind==='root',g=s('g',{class:'branch-node '+n.kind+(n.path===selected?' selected':''),transform:'translate('+n.x+','+n.y+')',tabindex:'0',role:'button','aria-label':n.label+(isBranch?'，'+(n.collapsed?'展开':'收起'):'，查看原话')});
   if(isBranch)g.setAttribute('aria-expanded',String(!n.collapsed));
   const radius=n.kind==='root'?16:isBranch?10:Math.min(15,7+Math.sqrt(n.item?.characterCount??n.item?.preview?.length??0)/3);
   g.append(s('rect',{x:isRadial?-55:-22,y:-25,width:isRadial?110:190,height:isRadial?64:50,rx:10,class:'node-hit'}),s('circle',{r:isRadial?radius:n.kind==='root'?14:isBranch?8:7,class:'node-dot'}));
   if(n.kind==='root')g.append(s('circle',{r:21,class:'root-ring'}),s('circle',{r:29,class:'root-ring'}));
   g.append(s('text',{x:isRadial?0:n.kind==='root'?38:18,y:isRadial?31:5,'text-anchor':isRadial?'middle':'start',class:'node-title'},n.label.length>(isRadial?8:12)?n.label.slice(0,isRadial?7:11)+'…':n.label),s('title',{},n.label));
   if(isBranch&&n.children.length)g.append(s('text',{x:isRadial?0:18,y:isRadial?46:22,'text-anchor':isRadial?'middle':'start',class:'node-count'},n.collapsed?'展开 '+n.children.length+' 项':'收起'));
   const open=()=>{if(isBranch){collapsed.has(n.id)?collapsed.delete(n.id):collapsed.add(n.id);render(parent,view,{select,selected,collapsed,shape});const next=[...parent.querySelectorAll('[data-node-id]')].find(x=>x.dataset.nodeId===n.id);next?.focus();}else select(n.path);};
   g.dataset.nodeId=n.id;g.addEventListener('click',open);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});group.append(g);
  }
  frame.append(drawing);parent.append(frame);
  const restore=saved?.viewId===view.viewId&&saved.shape===shape;
  let box=restore?{...saved.box}:{x:-20,y:0,w:model.width+40,h:model.height},drag;
  const fitLabels=()=>{if(!isRadial)return;const bounds=drawing.getBoundingClientRect(),scale=Math.min(bounds.width/box.w,bounds.height/box.h);if(scale>0){frame.style.setProperty('--map-label-size',Math.max(16,11/scale)+'px');frame.style.setProperty('--map-count-size',Math.max(13,10/scale)+'px');}};
  const apply=()=>{drawing.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));fitLabels();parent.fishMapState={viewId:view.viewId,shape,box:{...box},scrollTop:frame.scrollTop??0,scrollLeft:frame.scrollLeft??0};};
  if(isRadial&&typeof ResizeObserver!=='undefined'){parent.fishMapObserver=new ResizeObserver(fitLabels);parent.fishMapObserver.observe(frame);}
  frame.addEventListener('scroll',()=>{if(parent.fishMapState){parent.fishMapState.scrollTop=frame.scrollTop;parent.fishMapState.scrollLeft=frame.scrollLeft;}});
  const zoom=f=>{const w=Math.max(280,Math.min(model.width*3,box.w*f)),h=w*model.height/(model.width+40);box={x:box.x+(box.w-w)/2,y:box.y+(box.h-h)/2,w,h};apply();};
  drawing.addEventListener('pointerdown',e=>{if(e.target.closest('.branch-node'))return;drag={x:e.clientX,y:e.clientY,box:{...box}};drawing.setPointerCapture(e.pointerId);});
  drawing.addEventListener('pointermove',e=>{if(!drag)return;const scale=drag.box.w/drawing.getBoundingClientRect().width;box.x=drag.box.x-(e.clientX-drag.x)*scale;box.y=drag.box.y-(e.clientY-drag.y)*scale;apply();});
  const stop=()=>{drag=null;};drawing.addEventListener('pointerup',stop);drawing.addEventListener('pointercancel',stop);
  drawing.addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();zoom(e.deltaY>0?1.12:.88);}},{passive:false});
  const controls=document.createElement('div');controls.className='map-controls';
  for(const[label,action]of [['放大',()=>zoom(.8)],['缩小',()=>zoom(1.25)],['适合窗口',()=>{box={x:-20,y:0,w:model.width+40,h:model.height};apply();}]]){
   const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;controls.append(b);
  }
  const hint=document.createElement('span');hint.textContent=isRadial?'拖动空白处移动 · Ctrl + 滚轮缩放':'点主题展开 · 滚动查看更多';controls.append(hint);parent.append(controls);apply();if(restore){frame.scrollTop=saved.scrollTop??0;frame.scrollLeft=saved.scrollLeft??0;}if(focused)[...parent.querySelectorAll('[data-node-id]')].find(n=>n.dataset.nodeId===focused)?.focus({preventScroll:true});
 }
 // Use a repeatable phase per family so revisiting a memory preserves its bearings.
 function phase(key){
  let hash=2166136261;
  for(const char of key)hash=Math.imul(hash^char.codePointAt(0),16777619);
  hash=Math.imul(hash^(hash>>>16),0x85ebca6b);
  return ((hash^(hash>>>13))>>>0)/4294967296;
 }
 // Both boxes and captions reserve rectangles in drawing coordinates. Check
 // nearby cells only, including when a library has thousands of memories.
 function occupancy(cellSize){
  const cells=new Map();
  function visit(r,fn){
   for(let x=Math.floor(r.x/cellSize);x<=Math.floor((r.x+r.width)/cellSize);x++){
    for(let y=Math.floor(r.y/cellSize);y<=Math.floor((r.y+r.height)/cellSize);y++){
     if(fn(x+','+y))return true;
    }
   }
   return false;
  }
  return {
   add(r){visit(r,key=>{if(!cells.has(key))cells.set(key,[]);cells.get(key).push(r);});},
   overlaps(r){return visit(r,key=>cells.get(key)?.some(b=>r.x<b.x+b.width&&b.x<r.x+r.width&&r.y<b.y+b.height&&b.y<r.y+r.height));}
  };
 }
 // Place larger islands first. Each starts its search at a different angle.
 // The seed belongs to the topic, so a refresh doesn't shuffle the map.
 function placeFamilies(groups,aspect){
  const gap=32,occupied=occupancy(320),axes=occupancy(320);
  const sorted=[...groups].sort((a,b)=>b.width*b.height-a.width*a.height||a.key.localeCompare(b.key));
  let area=0,left=0,right=0,top=0,bottom=0;
  for(const g of sorted){
   const start=phase(g.key)*2*Math.PI,step=Math.max(24,Math.min(g.width/aspect,g.height)*.18);
   let radius=Math.max(0,Math.sqrt(area/(Math.PI*aspect))-2*Math.max(g.width/aspect,g.height));
   let found=false;
   for(let ring=0;!found;ring++,radius+=step){
    const probes=radius===0?1:24;
    for(let i=0;i<probes;i++){
     const angle=start+(i+ring*.37)*2*Math.PI/probes;
     const cx=radius*Math.cos(angle)*aspect,cy=radius*Math.sin(angle);
     g.x=cx-g.width/2;g.y=cy-g.height/2;
     if(!occupied.overlaps(g)&&!axes.overlaps({x:cx,y:cy,width:1,height:1})){found=true;break;}
    }
   }
   occupied.add({x:g.x-gap,y:g.y-gap,width:g.width+2*gap,height:g.height+2*gap});
   // Leave the neighbouring centres off these two axes, even for equally
   // populated topics. Otherwise the tightest fit degenerates into a grid.
   const cx=g.x+g.width/2,cy=g.y+g.height/2;
   axes.add({x:cx-g.width*1.4,y:cy-g.height*.25,width:g.width*2.8,height:g.height*.5});
   axes.add({x:cx-g.width*.22,y:cy-g.height*1.4,width:g.width*.44,height:g.height*2.8});
   left=Math.min(left,g.x);right=Math.max(right,g.x+g.width);
   top=Math.min(top,g.y);bottom=Math.max(bottom,g.y+g.height);
   area+=(g.width+gap)*(g.height+gap);
  }
  const width=Math.max(320,right-left+48),height=Math.max(240,bottom-top+40);
  for(const g of groups){g.x+=(width-right-left)/2;g.y+=(height-bottom-top)/2;}
  return {width,height};
 }
 function caption(title,budget){
  const chars=Array.from(title);
  if(chars.length<=budget)return title;
  if(budget<3)return chars[0]+'…';
  const serial=title.match(/\d+$/u)?.[0].length??0;
  const tail=Math.min(budget-2,Math.max(1,serial,Math.floor((budget-1)*.45))),head=budget-tail-1;
  return chars.slice(0,head).join('')+'…'+chars.slice(-tail).join('');
 }
 // Reserve the selected endpoints first, then the shortest complete names.
 // All dot and text bounds share drawing coordinates across zoom levels.
 function placeNames(group,font,measure,gutter,headingBottom,priority){
  const occupied=occupancy(128),placements=new Map();
  const left=group.x+gutter,right=group.x+group.width-gutter;
  const bottom=group.y+group.height-gutter,height=font*1.35+2*gutter;
  const candidates=group.members.map(n=>{
   const r=n.radius+gutter;
   occupied.add({x:n.x-r,y:n.y-r,width:2*r,height:2*r});
   return {n,width:measure(n.title)*font+2*gutter};
  });
  candidates.sort((a,b)=>Number(priority.has(b.n.id))-Number(priority.has(a.n.id))||a.width-b.width||a.n.id.localeCompare(b.n.id));
  for(const {n,width} of candidates){
   if(width>right-left)continue;
   const important=priority.has(n.id);
   const maxShift=important?width*.5:Math.min(width*.28,font);
   const clearance=n.radius+gutter+.25;
   function reserve(x,y){
    if(x<left||x+width>right||y<headingBottom||y+height>bottom)return false;
    const rect={x,y,width,height};
    if(occupied.overlaps(rect))return false;
    placements.set(n.id,{x:x+width/2-n.x,baseline:y-n.y+gutter+font,
     left:x-n.x,top:y-n.y,width,height});
    occupied.add(rect);return true;
   }
   const below=n.y+clearance,above=n.y-clearance-height;
   for(const y of n.preferAbove?[above,below]:[below,above]){
    for(const dx of [0,-maxShift,maxShift]){
     const x=Math.max(left,Math.min(right-width,n.x+dx-width/2));
     if(Math.abs(x+width/2-n.x)<=maxShift+.01&&reserve(x,y))break;
    }
    if(placements.has(n.id))break;
   }
   if(!placements.has(n.id)){
    const y=n.y-height/2;
    if(!reserve(n.x+clearance,y))reserve(n.x-clearance-width,y);
   }
   // Near a group heading, an endpoint can fit beside the dot on a diagonal.
   if(important&&!placements.has(n.id)){
    for(const y of [n.y-height+gutter,n.y-gutter]){
     if(reserve(n.x+clearance,y)||reserve(n.x-clearance-width,y))break;
    }
   }
   // A selected cross-group endpoint may lie directly below its heading.
   // Find the nearest open caption slot even if it needs a short leader.
   if(important&&!placements.has(n.id)){
    const step=Math.max(font*.32,Math.min(group.width,group.height)/45);
    let best=null,distance=Infinity;
    for(let y=headingBottom;y<=bottom-height;y+=step){
     for(let x=left;x<=right-width;x+=step){
      const d=(x+width/2-n.x)**2+(y+height/2-n.y)**2;
      if(d<distance&&!occupied.overlaps({x,y,width,height})){best={x,y};distance=d;}
     }
    }
    if(best){reserve(best.x,best.y);placements.get(n.id).leader=true;}
   }
  }
  return placements;
 }
 function clusters(view,aspect=1.45){
  const catalog=new Map((view.groups??[]).map(g=>[g.key,g]));
  const buckets=new Map();
  for(const item of view.items){
   const saved=catalog.get(item.browseGroupKey),topic=item.kind==='identity'?'伙伴身份':item.topic||'未分类';
   const key=saved?.key??topic;
   if(!buckets.has(key)){
    const name=saved?.name??topic.split('/').at(-1),family=saved?.family??topic.split('/').slice(0,-1).join(' / ');
    buckets.set(key,{key,name,family,items:[],members:[]});
   }
   buckets.get(key).items.push(item);
  }
  const groups=[...buckets.values()].sort((a,b)=>a.key.localeCompare(b.key)),nodes=[];
  for(const g of groups){
   g.count=g.items.length;
   const evidence=g.items.every(item=>item.kind==='event_evidence');
   const timeline=g.items.every(item=>item.planRole);
   const rows=timeline&&g.count<=3?1:evidence?Math.ceil(g.count/2):Math.max(1,Math.round(Math.sqrt(g.count)*(.83+.44*phase('shape:'+g.key))));
   // Wider through the middle. Offset the rows without moving names into
   // neighbouring slots, and keep every memory in the same plane.
   const rowSizes=Array(rows).fill(evidence?2:0);
   const weights=rowSizes.map((_,i)=>Math.sqrt(1-((2*i+1)/rows-1)**2));
   for(let i=0;!evidence&&i<g.count;i++){
    let next=0;
    for(let j=1;j<rows;j++)if(weights[j]/(rowSizes[j]+.5)>weights[next]/(rowSizes[next]+.5))next=j;
    rowSizes[next]++;
   }
   const titles=g.items.map(n=>(n.graphTitle??n.title)?.trim()||n.path.split('/').at(-1));
   g.pitch=Math.max(100,Math.min(145,Math.max(...titles.map(t=>Array.from(t).length))*13+24));
   if(timeline)g.pitch=145;
   g.heading=(g.family&&g.family!==g.name?g.family+' · ':'')+g.name;
   g.width=Math.max(150,Math.min(24,Array.from(g.heading).length)*15+56,(Math.max(...rowSizes)+.2)*g.pitch+20);
   const stage={'原约定':0,'当前计划':1,'待确认':2};
   const ordered=g.items.sort((a,b)=>timeline?stage[a.planRole]-stage[b.planRole]||a.at-b.at:a.path.localeCompare(b.path));
   // Give a single plan room to breathe in portrait view without changing
   // the reading order or spreading apart unrelated groups.
   const singlePlan=groups.length===1&&timeline&&g.count===3&&ordered.every((n,i)=>stage[n.planRole]===i);
   const rise=singlePlan?Math.round(Math.min(1,Math.max(0,(1.3-aspect)/.6))*100):0;
   g.height=78+rows*62+rise;
   let index=0;
   for(const [row,rowCount] of rowSizes.entries())for(let col=0;col<rowCount;col++){
    const item=ordered[index++],jitter=phase(item.path);
    const bytes=item.fileBytes;
    const radius=item.kind==='event_evidence'?7:!Number.isFinite(bytes)?8:bytes<512?7:bytes<2048?11:16;
    const fileKind=item.kind==='event_evidence'?'evidence':item.kind==='identity'?'identity':item.imported?'imported':
     g.family==='技能与做法'||item.topic?.split('/')[0]==='技能'?'skill':'memory';
    const offset=!timeline&&rowCount>1?((row%2-.5)*.19+(jitter-.5)*.1)*g.pitch:0;
    const tx=g.width/2+(col-(rowCount-1)/2)*g.pitch+offset;
    const preferAbove=rise>0&&col===1;
    const ty=84+row*62+(timeline?(preferAbove?0:rise):(phase('y'+item.path)-.5)*18);
    const title=(item.graphTitle??item.title)?.trim()||item.path.split('/').at(-1);
    const n={id:item.path,title,item,group:g,radius,fileKind,tx,ty,preferAbove,vx:0,vy:0};
    g.members.push(n);nodes.push(n);
   }
  }
  const {width,height}=placeFamilies(groups,aspect);
  // Use spare space on either axis for names and keep circles and type undistorted.
  const spread=Math.max(1,Math.min(1.4,aspect*height/width));
  const vertical=Math.max(1,Math.min(1.4,width/(aspect*height)));
  for(const g of groups){
   g.x*=spread;g.width*=spread;g.y*=vertical;g.height*=vertical;
   for(const n of g.members){
    n.tx=n.tx*spread+g.x;n.ty=n.ty*vertical+g.y;n.x=n.tx;n.y=n.ty;
   }
  }
  const byId=new Map(nodes.map(n=>[n.id,n])),seen=new Set(),edges=[];
  for(const edge of view.links??[]){const a=byId.get(edge.from),b=byId.get(edge.to),key=[edge.from,edge.to].sort().join('\0');if(!['shared_source','shared_quote','imported_reference','reviewed_relation','similar_words','preview_topic','preview_content','archive_source','archive_suggestion','companion','progress','follow-up','plan_change','plan_question'].includes(edge.kind)||!a||!b||a===b||seen.has(key))continue;seen.add(key);edges.push({a,b,proof:edge.proof,from:edge.from,to:edge.to,count:edge.count,kind:edge.kind,topic:edge.topic,sharedSourceCount:edge.sharedSourceCount,evidenceKinds:edge.evidenceKinds,relations:edge.relations,terms:edge.terms??[],relation:edge.relation,reason:edge.reason});}
  return {groups,nodes,edges,width:width*spread,height:height*vertical};
 }
 function relax(model){
  for(const n of model.nodes){if(n.held)continue;n.vx+=(n.tx-n.x)*.035;n.vy+=(n.ty-n.y)*.035;}
  const cells=new Map();
  for(const n of model.nodes){const cx=Math.floor(n.x/96),cy=Math.floor(n.y/96);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const other of cells.get((cx+dx)+','+(cy+dy))??[]){if(n.group!==other.group)continue;let x=n.x-other.x,y=n.y-other.y,d=Math.hypot(x,y);if(d<.01){x=1;y=.5;d=Math.hypot(x,y);}const gap=n.radius+other.radius+24;if(d>=gap)continue;const push=(gap-d)*.16;if(!n.held){n.vx+=x/d*push;n.vy+=y/d*push;}if(!other.held){other.vx-=x/d*push;other.vy-=y/d*push;}}const key=cx+','+cy;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(n);}
  for(const n of model.nodes){if(n.held)continue;n.vx*=.7;n.vy*=.7;n.x+=n.vx;n.y+=n.vy;const g=n.group;n.x=Math.max(g.x+n.radius+12,Math.min(g.x+g.width-n.radius-12,n.x));n.y=Math.max(g.y+n.radius+30,Math.min(g.y+g.height-n.radius-24,n.y));}
  return model;
 }
 function clusterRender(parent,view,{select,selectEdge,leaveDetail,selected,motion=true}){
  const key=view.viewId+'|'+view.items.map(n=>n.path).join('|');
  if(parent.fishCluster?.key===key){parent.fishCluster.selection(selected);return;}
  parent.fishCluster?.stop();parent.fishMapObserver?.disconnect();parent.fishMapState=null;parent.replaceChildren();
  const ns='http://www.w3.org/2000/svg',s=(tag,attrs={},text)=>{const n=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n;};
  const frame=document.createElement('div');frame.className='branch-frame cluster-frame';
  const viewport=document.createElement('div');viewport.className='map-viewport';
  const surface=document.createElement('div');surface.className='camera-surface';
  const svg=s('svg',{role:'group','aria-label':'分组记忆图，Tab 选择分组或记忆，Enter 打开'}),world=s('g',{class:'map-world'});
  const surfaces=s('g',{class:'glass-surfaces','aria-hidden':true}),connections=s('g'),headings=s('g');
  world.append(surfaces,connections,headings);svg.append(world);surface.append(svg);viewport.append(surface);frame.append(viewport);parent.append(frame);
  const bounds=svg.getBoundingClientRect();
  const model=clusters(view,Math.max(.5,Math.min(3,bounds.width/Math.max(1,bounds.height)||1.45)));
  const fileTypes={identity:'核心身份',memory:'日常记忆',imported:'导入资料',skill:'技能',evidence:'串联出处'};
  const defs=s('defs'),clip=s('clipPath',{id:'fish-group-windows'}),wash=s('linearGradient',{id:'fish-group-wash',x2:'.9',y2:'1'});
  const washStops=[[0,'#849ac0',.21],[.38,'#1e3156',.35],[1,'#112344',.48]];
  for(const [offset,color,opacity] of washStops)wash.append(s('stop',{offset,'stop-color':color,'stop-opacity':opacity}));
  defs.append(clip,wash);svg.prepend(defs);
  const frostUrl=/^url\(["']?(.*?)["']?\)$/.exec(getComputedStyle(frame).getPropertyValue('--frosted-sky').trim())?.[1];
  const glass=s('image',{preserveAspectRatio:'none',opacity:.30});
  if(frostUrl)glass.setAttribute('href',frostUrl);
  const windows=s('g',{'clip-path':'url(#fish-group-windows)','pointer-events':'none'});
  windows.append(glass);surfaces.append(windows);
  // One frosted layer remains underneath the sharp labels throughout a gesture.
  function glassRect(r){
   const scale=Math.max(innerWidth/1672,innerHeight/941),w=1672*scale,h=941*scale;
   return {x:(innerWidth-w)*.5-r.left,y:(innerHeight-h)*.55-r.top,w,h};
  }
  function alignGlass(){
   const r=viewport.getBoundingClientRect(),scale=Math.min(r.width/box.w,r.height/box.h);
   if(!scale)return;
   const sky=glassRect(r);
   glass.setAttribute('x',box.x+(sky.x-(r.width-box.w*scale)/2)/scale);
   glass.setAttribute('y',box.y+(sky.y-(r.height-box.h*scale)/2)/scale);
   glass.setAttribute('width',sky.w/scale);glass.setAttribute('height',sky.h/scale);
  }
  const fitScale=Math.min(bounds.width/model.width,bounds.height/model.height)||1;

  for(const g of model.groups){
   g.corner=Math.min(g.height*.27,g.width*.22,Math.max(20,21/fitScale));
   const shape={x:g.x,y:g.y,width:g.width,height:g.height,rx:g.corner};
   clip.append(s('rect',shape));
   g.pane=s('rect',{...shape,fill:'url(#fish-group-wash)',class:'group-surface','data-family':g.family});
   surfaces.append(g.pane);
   for(const n of g.members.filter(n=>n.item.filePath)){
    n.filingLine=s('line',{class:'archive-filing','aria-hidden':true});
    connections.append(n.filingLine);
   }
   const header=s('g',{class:'group-heading',role:'button',tabindex:0,'data-family':g.family,
    transform:'translate('+g.x+','+g.y+')','aria-label':'放大分组：'+g.heading+'，'+g.count+' 条记忆'});
   g.hit=s('rect',{class:'heading-hit'});g.ring=s('circle',{class:'family-ring'});
   g.titleText=s('text',{class:'glass-topic'});g.familyText=s('text',{class:'glass-family'});
   g.badge=s('rect',{class:'group-count-badge'});g.countText=s('text',{class:'group-count','text-anchor':'middle'},g.count);
   g.rule=s('line',{class:'group-hairline'});
   header.append(g.hit,g.ring,g.titleText,g.familyText,g.badge,g.countText,g.rule,s('title',{},g.heading));
   g.tint=getComputedStyle(g.pane).getPropertyValue('--family-color').trim()||'#a7c8eb';
   const enter=()=>focusFamily(g);
   header.addEventListener('click',enter);header.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();enter();}});
   headings.append(header);
   g.layer=s('g');world.append(g.layer);
  }
  // Dense shared-source groups can contain hundreds of nearly identical lines.
  // Keep real endpoints visible, and expose every incident link when its memory is selected.
  const dense=!view.volume&&model.edges.length>Math.max(100,Math.min(240,model.nodes.length*2));
  const incident=new Map(),pairCounts=new Map();
  const distance=e=>Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y);
  const priority=e=>e.kind==='reviewed_relation'?0:e.kind==='preview_topic'?1:e.a.group!==e.b.group?2:3;
  let baseEdges=model.edges;
  if(dense){
   baseEdges=model.edges.filter(e=>e.kind==='preview_content'||e.proof?.plan);
   const limit=Math.min(96,Math.max(12,model.groups.length*5,baseEdges.length+20));
   for(const edge of model.edges.filter(e=>e.kind!=='preview_content'&&!e.proof?.plan).sort((a,b)=>priority(a)-priority(b)||distance(a)-distance(b))){
    const key=JSON.stringify([edge.a.group.key,edge.b.group.key].sort()),count=pairCounts.get(key)??0;
    if(count>=2)continue;
    pairCounts.set(key,count+1);baseEdges.push(edge);
    if(baseEdges.length>=limit)break;
   }
  }
  for(const e of model.edges)for(const n of [e.a,e.b]){
   if(!incident.has(n.id))incident.set(n.id,[]);
   incident.get(n.id).push(e);
  }
  let selectedEdge=null;
  const edgeElements=new Map();
  function attachEdge(e){
   const label=e.proof?.volume?e.reason:e.a.title+' 与 '+e.b.title+' · '+(e.kind==='archive_suggestion'?'待核对的跨档案建议':e.kind==='archive_source'?e.reason:relationDescription(e));
   const event=e.proof?.reviewId;
   const line=s('line',{class:'memory-reference '+e.kind+(event?' reviewed-event':'')});
   const hit=s(e.proof?.plan?'rect':'line',{class:'inspect-edge'+(event?' reviewed-event-hit':''),role:'button',tabindex:0,'aria-label':'核对依据：'+(event?e.proof.title:label)});
   hit.append(s('title',{},label));
   const open=()=>{cancelCamera();selectedEdge=e;emphasize();selectEdge?.(e.proof??e);};
   hit.onclick=ev=>{ev.stopPropagation();open();};
   hit.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();open();}};
   connections.append(hit,line);
   if(e.proof?.plan){
    hit.classList.add('plan-hit');
    e.caption=s('text',{class:'plan-caption '+e.kind,'text-anchor':'middle','aria-hidden':true},e.proof.label);
    e.caption.onpointerdown=ev=>ev.stopPropagation();
    e.caption.onclick=hit.onclick;
    connections.append(e.caption);
   }
   edgeElements.set(e,{e,line,hit});paintEdge(e,line,hit);
  }
  function paintEdge(e,line,hit){
   if(e.caption){
    const wide=Math.abs(e.a.x-e.b.x)>76;
    e.caption.setAttribute('x',(e.a.x+e.b.x)/2);
    const slope=Math.abs(e.a.y-e.b.y)/Math.max(1,Math.abs(e.a.x-e.b.x));
    const clearance=Math.min(18,slope*e.caption.textContent.length*5);
    e.caption.setAttribute('y',(e.a.y+e.b.y)/2-6-clearance);
    e.caption.setAttribute('visibility',wide?'visible':'hidden');
   }
   if(e.caption){
    const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y;
    hit.setAttribute('transform','translate('+e.a.x+' '+e.a.y+') rotate('+Math.atan2(dy,dx)*180/Math.PI+')');
    hit.setAttribute('width',Math.hypot(dx,dy));
    hit.setAttribute('y',-17);hit.setAttribute('height',34);
   }
   for(const target of e.caption?[line]:[line,hit]){
    target.setAttribute('x1',e.a.x);target.setAttribute('y1',e.a.y);
    target.setAttribute('x2',e.b.x);target.setAttribute('y2',e.b.y);
   }
  }
  function visibleEdges(path){
   const wanted=new Set([...baseEdges,...(incident.get(path)??[])]);
   for(const [e,{hit,line}] of edgeElements)if(!wanted.has(e)){
    hit.remove();line.remove();edgeElements.delete(e);
   }
   for(const e of wanted)if(!edgeElements.has(e))attachEdge(e);
  }
  visibleEdges(selected);
  const elementById=new Map();let selectedPath=selected,hover=null,animation=null,remaining=0,drag=null,pan=null,stopped=false;
  const reducedQuery=matchMedia('(prefers-reduced-motion: reduce)');
  let onscreen=true,lastFrame=0;
  const fullBox={x:0,y:0,w:model.width,h:model.height};
  let box={...fullBox},zoomSteps=[];
  const paint=()=>{
   const moved=new Set();
   for(const n of model.nodes){
    if(n.x===n.paintedX&&n.y===n.paintedY)continue;
    elementById.get(n.id).setAttribute('transform','translate('+n.x+','+n.y+')');
    if(n.filingLine)setAttrs(n.filingLine,{x2:n.x,y2:n.y});
    n.paintedX=n.x;n.paintedY=n.y;moved.add(n);
   }
   if(moved.size)for(const {e,line,hit} of edgeElements.values()){
    if(moved.has(e.a)||moved.has(e.b))paintEdge(e,line,hit);
   }
  };
  let lastActive,lastSelected,lastEdge,neighbors=new Set(),connected=new Set();
  function updateMembers(previous,next,element,token){
   for(const key of previous)if(!next.has(key))element(key)?.classList.remove(token);
   for(const key of next)if(!previous.has(key))element(key)?.classList.add(token);
  }
  const emphasize=()=>{
   const active=selectedEdge?null:hover??selectedPath;
   const pressed=selectedEdge?null:selectedPath;
   if(active===lastActive&&pressed===lastSelected&&selectedEdge===lastEdge)return;
   const nextEdges=new Set(selectedEdge?[selectedEdge]:(incident.get(active)??[]).filter(e=>edgeElements.has(e)));
   const nextNodes=new Set(active?[active]:[]);
   for(const e of nextEdges){nextNodes.add(e.a.id);nextNodes.add(e.b.id);}
   updateMembers(connected,nextEdges,e=>edgeElements.get(e)?.line,'connected');
   updateMembers(neighbors,nextNodes,id=>elementById.get(id),'neighbor');
   world.classList.toggle('has-highlight',Boolean(active||selectedEdge));
   if(lastEdge!==selectedEdge){
    for(const [e,on] of [[lastEdge,false],[selectedEdge,true]])if(e){
     edgeElements.get(e)?.line.classList.toggle('selected-edge',on);
     for(const n of [e.a,e.b])elementById.get(n.id).classList.toggle('edge-end',on);
    }
    for(const g of model.groups)g.pane.classList.toggle('linked-pane',selectedEdge?.a.group===g||selectedEdge?.b.group===g);
   }
   if(lastSelected!==pressed){
    for(const [id,on] of [[lastSelected,false],[pressed,true]]){
     const node=elementById.get(id);
     if(node){node.classList.toggle('selected',on);node.setAttribute('aria-pressed',String(on));}
    }
   }
   const selectionChanged=lastSelected!==pressed||lastEdge!==selectedEdge;
   connected=nextEdges;neighbors=nextNodes;lastActive=active;lastSelected=pressed;lastEdge=selectedEdge;
   if(selectionChanged)updateLabels();
  };
  const movedGroups=new Set();
  function finishNamePlacement(){
   for(const g of movedGroups)updateLabels(g);
   movedGroups.clear();
  }
  const tick=time=>{animation=null;if(stopped||document.hidden||!onscreen)return;if(time-lastFrame>=32){lastFrame=time;relax(model);remaining--;paint();}if(remaining>0)schedule();else finishNamePlacement();};
  const schedule=()=>{if(animation===null&&!stopped&&!document.hidden&&onscreen&&remaining>0)animation=requestAnimationFrame(tick);};
  const settle=()=>{
   if(motion&&!reducedQuery.matches&&model.nodes.length<=120){remaining=24;schedule();return;}
   if(animation!==null){cancelAnimationFrame(animation);animation=null;}
   for(const n of model.nodes)if(!n.held){n.x=n.tx;n.y=n.ty;n.vx=n.vy=0;}
   remaining=0;paint();finishNamePlacement();
  };
  const visibility=()=>{if((document.hidden||!onscreen)&&animation!==null){cancelAnimationFrame(animation);animation=null;}else schedule();};
  document.addEventListener('visibilitychange',visibility);
  const media=()=>{if(remaining>0)settle();};reducedQuery.addEventListener('change',media);
  const point=e=>{const matrix=svg.getScreenCTM();if(!matrix)return null;return new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());};
  for(const n of model.nodes){
   const node=s('g',{class:'cluster-node '+(n.item.kind==='identity'?'identity':'memory'),role:'button',tabindex:0,'aria-pressed':'false','aria-label':n.title+'，'+n.group.heading+'，查看内容和原话'});
   node.dataset.memoryPath=n.id;node.dataset.family=n.group.family;node.dataset.fileKind=n.fileKind;
   if(n.item.planRole)node.dataset.planRole=n.item.planRole;
   node.style.setProperty('--bead','url(#fish-bead-'+n.fileKind+')');
   const fileInfo=fileTypes[n.fileKind]+' · '+(Number.isFinite(n.item.fileBytes)?n.item.fileBytes.toLocaleString()+' 字节':'大小未提供');
   node.setAttribute('aria-description',fileInfo);
   node.append(s('circle',{r:n.radius+10,class:'cluster-hit'}),
    s('rect',{class:'node-label-hit',fill:'transparent',stroke:'none'}),
    s('circle',{r:n.radius+5,class:'cluster-selection'}),
    s('circle',{r:n.radius,class:'cluster-dot'}),
    s('text',{y:n.radius+17,'text-anchor':'middle'},n.title),
    s('title',{},n.title+'\n'+n.group.heading+'\n'+fileInfo));
   n.group.layer.append(node);elementById.set(n.id,node);
   node.addEventListener('pointerenter',()=>{hover=n.id;emphasize();});node.addEventListener('pointerleave',()=>{hover=null;emphasize();});node.addEventListener('focus',()=>{hover=n.id;emphasize();});node.addEventListener('blur',()=>{hover=null;emphasize();});
   node.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.stopPropagation();cancelCamera();drag={n,startX:e.clientX,startY:e.clientY,moved:false};node.setPointerCapture(e.pointerId);});
   node.addEventListener('pointermove',e=>{if(drag?.n!==n)return;if(Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5&&!drag.moved)return;const p=point(e);if(!p)return;drag.moved=true;n.held=true;n.x=Math.max(n.group.x+n.radius+12,Math.min(n.group.x+n.group.width-n.radius-12,p.x));n.y=Math.max(n.group.y+n.radius+30,Math.min(n.group.y+n.group.height-n.radius-24,p.y));n.vx=n.vy=0;settle();paint();});
   const release=e=>{if(drag?.n!==n)return;const moved=drag.moved;node.dataset.dragged=String(moved);n.held=false;drag=null;if(node.hasPointerCapture(e.pointerId))node.releasePointerCapture(e.pointerId);if(moved){movedGroups.add(n.group);settle();}};node.addEventListener('pointerup',release);node.addEventListener('pointercancel',release);
   const choose=()=>{cancelCamera();select(n.id);};
   node.addEventListener('click',e=>{e.stopPropagation();if(node.dataset.dragged==='true'){node.dataset.dragged='false';return;}choose();});
   node.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}});
  }
  const metrics=document.createElement('canvas').getContext('2d'),widths=new Map();
  const sample=world.querySelector('.cluster-node text');
  // Measure at a common size and reuse at every zoom. Reserve the bold weight
  // so selecting an edge never makes its endpoints overlap their neighbours.
  if(metrics&&sample)metrics.font='650 100px '+getComputedStyle(sample).fontFamily;
  const measure=name=>{
   if(!widths.has(name))widths.set(name,metrics?metrics.measureText(name).width/100:Array.from(name).length);
   return widths.get(name);
  };
  const labelFont=scale=>Math.max(10,14/scale);
  const headingFont=scale=>Math.max(13,Math.min(56,13/scale));
  const priorityNames=()=>new Set(selectedEdge?[selectedEdge.a.id,selectedEdge.b.id]:selectedPath?[selectedPath]:[]);
  function groupLabels(g,scale,priority){
   const heading=headingFont(scale),basePad=Math.max(7,Math.min(g.width*.08,12/scale));
   const cy=basePad*.65+heading*.62,baseline=cy+heading*.34,bottom=cy+heading*.85;
   // Keep both the title and its badge inside the rounded glass at every zoom.
   const cornerY=Math.max(0,g.corner-Math.max(0,cy-heading*.65));
   const inset=g.corner-Math.sqrt(Math.max(0,g.corner*g.corner-cornerY*cornerY));
   const pad=Math.min(g.width*.27,Math.max(basePad,Math.ceil(inset+Math.max(3,heading*.18))));
   const desired=measure(g.name)*heading;
   const countWidth=Math.max(heading*1.7,measure(String(g.count))*heading*.82+heading*.85);
   const room=g.width-2*pad;
   let hasCount=room>=Math.min(desired,6*heading)+countWidth+heading*.45;
   const ring=room-(hasCount?countWidth+heading*.45:0)>=Math.min(desired,6*heading)+heading*1.1?heading*.29:0;
   const titleX=pad+(ring?ring*2+heading*.45:0);
   const countX=g.width-pad-countWidth,end=hasCount?countX-heading*.45:g.width-pad;
   const name=desired<=end-titleX?g.name:caption(g.name,Math.max(1,Math.floor((end-titleX)/heading)));
   const familyX=titleX+measure(name)*heading+heading*.65;
   let family=g.family!==g.name && familyX+measure(g.family)*heading*.78<end?g.family:'';
   const font=labelFont(scale),gutter=Math.max(2,1.5/scale);
   const names=placeNames(g,font,measure,gutter,g.y+bottom+2/scale,priority);
   // Use spare header space for an endpoint whose body has no free label slot.
   // Its original node keeps the name and hit target in both renderers.
   let cursor=familyX;
   if(priority.size)for(const n of g.members){
    if(!priority.has(n.id)||names.has(n.id))continue;
    const width=measure(n.title)*font+2*gutter,height=font*1.35;
    if(cursor+width>g.width-pad)continue;
    if(cursor+width>end)hasCount=false;
    family='';
    const left=g.x+cursor-n.x,base=g.y+baseline-n.y;
    names.set(n.id,{x:left+width/2,baseline:base,left,top:base-font,width,height,leader:true});
    cursor+=width+heading*.4;
   }
   return {heading,pad,cy,baseline,bottom,ring,titleX,name,familyX,family,countWidth,countX,hasCount,names};
  }
  function setAttrs(element,attrs){for(const [key,value] of Object.entries(attrs))element.setAttribute(key,value);}
  let lastLabelScale=0,previousPriority=new Set();
  function inView(g,r,scale){
   const cx=box.x+box.w/2,cy=box.y+box.h/2;
   const hw=(r.width*.65+40)/scale,hh=(r.height*.65+40)/scale;
   return g.x+g.width>=cx-hw&&g.x<=cx+hw&&g.y+g.height>=cy-hh&&g.y<=cy+hh;
  }
  const updateLabels=(movedGroup=null,checkPan=false)=>{
   const r=pan?.rect??viewport.getBoundingClientRect(),scale=Math.min(r.width/box.w,r.height/box.h);
   if(!scale)return;
   const font=labelFont(scale);
   frame.style.setProperty('--cluster-label-size',font+'px');

   const resized=Math.abs(scale-lastLabelScale)>=1e-6;
   const priority=priorityNames();
   const changedIds=new Set([...priority,...previousPriority].filter(id=>priority.has(id)!==previousPriority.has(id)));
   previousPriority=priority;
   if(!resized&&!changedIds.size&&!movedGroup&&!checkPan)return;
   lastLabelScale=scale;
   frame.style.setProperty('--cluster-heading-size',headingFont(scale)+'px');
   for(const g of model.groups){
    const priorityChanged=changedIds.size&&g.members.some(n=>changedIds.has(n.id));
    if(priorityChanged||movedGroup===g)g.labelScale=0;
    const outside=!inView(g,r,scale)&&!g.layer.contains(document.activeElement);
    if(g.outside!==outside){g.outside=outside;g.layer.classList.toggle('outside-view',outside);}
    if(outside||Math.abs((g.labelScale??0)-scale)<1e-6)continue;
    g.labelScale=scale;
    const {heading,pad,cy,baseline,bottom,ring,titleX,name,familyX,family,countWidth,countX,hasCount,names}=groupLabels(g,scale,priority);
    setAttrs(g.hit,{x:pad,y:Math.max(1,cy-heading*.68),width:g.width-2*pad,height:heading*1.6,rx:heading*.35});
    setAttrs(g.ring,{cx:pad+ring,cy,r:ring});
    setAttrs(g.titleText,{x:titleX,y:baseline});g.titleText.textContent=name;
    setAttrs(g.familyText,{x:familyX,y:baseline});g.familyText.textContent=family;
    setAttrs(g.badge,{x:countX,y:cy-heading*.62,width:countWidth,height:heading*1.24,rx:heading*.62,visibility:hasCount?'visible':'hidden'});
    setAttrs(g.countText,{x:countX+countWidth/2,y:cy+heading*.27,visibility:hasCount?'visible':'hidden'});
    setAttrs(g.rule,{x1:pad,y1:bottom,x2:g.width-pad,y2:bottom});
    for(const n of g.members){
     if(n.filingLine)setAttrs(n.filingLine,{x1:g.x+pad+ring,y1:g.y+cy+ring,x2:n.x,y2:n.y});
     const node=elementById.get(n.id),position=names.get(n.id);
     node.classList.toggle('label-deferred',!position);
     if(position?.leader){
      if(!n.leader){n.leader=s('line',{class:'caption-leader'});node.prepend(n.leader);}
      setAttrs(n.leader,{x2:position.x,y2:position.top>0?position.top:position.top+position.height});
     }else if(n.leader){n.leader.remove();n.leader=null;}
     if(!position)continue;
     const label=node.querySelector('text');
     label.setAttribute('x',position.x);label.setAttribute('y',position.baseline);
     const hit=node.querySelector('.node-label-hit');
     hit.setAttribute('x',position.left);hit.setAttribute('y',position.top);
     hit.setAttribute('width',position.width);hit.setAttribute('height',position.height);
    }
   }
  };
  const apply=()=>{svg.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));alignGlass();};
  let cameraFrame=null,zoomTarget=null,travelling=false;
  const zoomCanvas=document.createElement('canvas'),ink=zoomCanvas.getContext('2d');
  zoomCanvas.className='zoom-drawing';zoomCanvas.hidden=true;zoomCanvas.setAttribute('aria-hidden','true');viewport.append(zoomCanvas);
  let projection=null;
  // Share the same small set of glass colours between the SVG and the zoom
  // canvas. Bake the four possible bead faces once, outside the gesture loop.
  const beads=new Map();
  const fontFamily=sample?getComputedStyle(sample).fontFamily:'sans-serif';
  for(const n of model.nodes)if(!beads.has(n.fileKind)){
   const base=getComputedStyle(elementById.get(n.id)).getPropertyValue('--file-color').trim();
   const stops=[[0,'color-mix(in srgb,'+base+' 32%,white)'],[.38,base],[1,'color-mix(in srgb,'+base+' 65%,#23375b)']];
   const face=s('radialGradient',{id:'fish-bead-'+n.fileKind,cx:'.33',cy:'.28',r:'.81'});
   const stamp=document.createElement('canvas');stamp.width=64;stamp.height=64;
   const ctx=stamp.getContext('2d'),shine=ctx?.createRadialGradient(21.12,17.92,0,21.12,17.92,51.84);
   for(const [offset,color] of stops){
    face.append(s('stop',{offset,'stop-color':color}));
    shine?.addColorStop(offset,color);
   }
   defs.append(face);
   if(ctx){ctx.fillStyle=shine;ctx.beginPath();ctx.arc(32,32,32,0,2*Math.PI);ctx.fill();}
   beads.set(n.fileKind,stamp);
  }
  function startZoomDrawing(){
   if(!ink)return;
   const r=viewport.getBoundingClientRect(),scale=Math.min(r.width/box.w,r.height/box.h);
   if(!(scale>0))return;
   const dpr=window.devicePixelRatio||1;
   const w=Math.max(1,Math.round(r.width*dpr)),h=Math.max(1,Math.round(r.height*dpr));
   if(zoomCanvas.width!==w)zoomCanvas.width=w;
   if(zoomCanvas.height!==h)zoomCanvas.height=h;
   projection={base:{...box},r,scale,dx:w/r.width,dy:h/r.height,labels:new Map(),priority:priorityNames()};
  }
  function stopZoomDrawing(){
   if(!projection)return;
   projection=null;surface.classList.remove('zoom-hit-map');surface.style.removeProperty('transform');zoomCanvas.hidden=true;
  }
  function drawZoom(){
   if(!projection){apply();updateLabels();return;}
   const {base,r,scale:initial,dx,dy}=projection;
   const scale=Math.min(r.width/box.w,r.height/box.h),ratio=scale/initial;
   const tx=(r.width-box.w*scale)/2-box.x*scale,ty=(r.height-box.h*scale)/2-box.y*scale;
   // The soft glass follows the camera. The canvas redraws the crisp ink at
   // device resolution, while the SVG keeps all original input targets.
   const hitX=r.width*(1-ratio)/2+(base.x+base.w/2-box.x-box.w/2)*scale;
   const hitY=r.height*(1-ratio)/2+(base.y+base.h/2-box.y-box.h/2)*scale;
   surface.style.transform='matrix('+[ratio,0,0,ratio,hitX,hitY].join(',')+')';
   surface.classList.add('zoom-hit-map');zoomCanvas.hidden=false;
   ink.setTransform(dx,0,0,dy,0,0);ink.clearRect(0,0,r.width,r.height);
   const visible=(x,y,w,h)=>x<r.width&&y<r.height&&x+w>0&&y+h>0;
   const groups=model.groups.filter(g=>visible(g.x*scale+tx,g.y*scale+ty,g.width*scale,g.height*scale));
   for(const g of groups){
    const x=g.x*scale+tx,y=g.y*scale+ty,w=g.width*scale,h=g.height*scale;
    const linked=selectedEdge?.a.group===g||selectedEdge?.b.group===g;
    ink.beginPath();ink.roundRect(x,y,w,h,g.corner*scale);
    ink.strokeStyle=linked?'#f5d6a6ce':'#c9dcf78c';ink.lineWidth=linked?1.2:.85;ink.stroke();
    for(const n of g.members){
     if(!n.filingLine)continue;
     ink.strokeStyle='rgba(197,217,241,.42)';ink.lineWidth=1;
     ink.beginPath();ink.moveTo(n.filingLine.x1.baseVal.value*scale+tx,n.filingLine.y1.baseVal.value*scale+ty);ink.lineTo(n.x*scale+tx,n.y*scale+ty);ink.stroke();
    }
   }
   for(const {e} of edgeElements.values()){
    const lit=connected.has(e),similar=e.kind==='similar_words',reviewed=e.kind==='reviewed_relation',preview=e.kind==='preview_topic',strong=e.kind==='preview_content'||e.kind==='plan_change';
    ink.globalAlpha=e.proof?.volume&&!connected.size?(reviewed ? .96 : preview ? .69 : .78):e.proof?.reviewId ? (lit ? .78 : .55) : lit ? .9 : connected.size ? .17 : strong ? .54 : preview ? .34 : similar ? .32 : .54;
    ink.strokeStyle=e.kind==='archive_suggestion'?(e===selectedEdge?'#e6cbff':'#c8acff'):e===selectedEdge?'#ffdaa2':strong?'#f4ce82':e.kind==='archive_source'?'#9ecaff':reviewed?'#d6bd88':preview?'#80dfde':similar?'#b5a477':'#91bbec';
    ink.lineWidth=e===selectedEdge?2.5:e.proof?.volume?(reviewed?2.6:preview?1.45:1.8):strong?1.7:lit||reviewed?1.65:preview?1.15:1;ink.setLineDash(e.kind==='plan_question'?[5,4]:e.kind==='archive_suggestion'?[3,3]:preview?[5,3]:similar?[4,5]:[]);
    ink.beginPath();ink.moveTo(e.a.x*scale+tx,e.a.y*scale+ty);ink.lineTo(e.b.x*scale+tx,e.b.y*scale+ty);ink.stroke();
   }
   ink.setLineDash([]);ink.globalAlpha=1;
   // Reserve room at the smallest scale of each zoom band. Positions stay
   // stable across frames, including when a wheel gesture reverses direction.
   const band=Math.floor(Math.log2(scale)*3),reserveScale=2**(band/3);
   if(projection.band!==band){projection.band=band;projection.labels.clear();}
   for(const g of groups){
    if(!projection.labels.has(g))projection.labels.set(g,groupLabels(g,reserveScale,projection.priority));
    const layout=projection.labels.get(g);
    const gx=g.x*scale+tx,gy=g.y*scale+ty;
    ink.save();ink.translate(gx,gy);ink.scale(scale,scale);
    const {heading,pad,cy,baseline,bottom,ring,titleX,name,familyX,family,countWidth,countX,hasCount}=layout;
    ink.beginPath();ink.moveTo(pad,bottom);ink.lineTo(g.width-pad,bottom);
    ink.lineWidth=1/scale;ink.strokeStyle='#deebff35';ink.stroke();
    if(ring){ink.beginPath();ink.arc(pad+ring,cy,ring,0,2*Math.PI);ink.strokeStyle=g.tint;ink.lineWidth=1.8/scale;ink.stroke();}
    ink.textAlign='left';ink.font='700 '+heading+'px '+fontFamily;ink.fillStyle='#f3f5ff';ink.fillText(name,titleX,baseline);
    if(family){ink.font='500 '+heading*.78+'px '+fontFamily;ink.fillStyle='#d0daeb';ink.fillText(family,familyX,baseline);}
    if(hasCount){
     ink.beginPath();ink.roundRect(countX,cy-heading*.62,countWidth,heading*1.24,heading*.62);
     ink.fillStyle='#d6e4ff24';ink.fill();ink.strokeStyle='#dce7ff59';ink.lineWidth=.8/scale;ink.stroke();
     ink.textAlign='center';ink.font='650 '+heading*.82+'px '+fontFamily;ink.fillStyle='#f0f3ff';ink.fillText(g.count,countX+countWidth/2,cy+heading*.27);
    }
    ink.restore();
    ink.textAlign='center';
    for(const n of g.members){
     const x=n.x*scale+tx,y=n.y*scale+ty,rad=n.radius*scale;
     const font=labelFont(scale)*scale,pos=layout.names.get(n.id);
     if(!visible(x-rad,y-rad,2*rad,2*rad)&&(!pos||!visible(x+pos.left*scale,y+pos.top*scale,pos.width*scale,pos.height*scale)))continue;
     ink.drawImage(beads.get(n.fileKind),x-rad,y-rad,2*rad,2*rad);
     ink.beginPath();ink.arc(x,y,rad,0,Math.PI*2);
     ink.lineWidth=neighbors.has(n.id)?1.4:.75;ink.strokeStyle=neighbors.has(n.id)?'#ceedff':'#dcefffad';ink.stroke();
     const end=selectedEdge&&(n===selectedEdge.a||n===selectedEdge.b);
     if(end||n.id===selectedPath){
      ink.beginPath();ink.arc(x,y,rad+8*scale,0,Math.PI*2);ink.fillStyle='#ffdc9c38';ink.fill();
      ink.beginPath();ink.arc(x,y,rad+5*scale,0,Math.PI*2);ink.strokeStyle=end?'#f4dfb0':'#b8dcff';ink.lineWidth=2;ink.stroke();
     }
     if(!pos)continue;
     if(pos.leader){
      ink.beginPath();ink.moveTo(x,y);ink.lineTo(x+pos.x*scale,y+(pos.top>0?pos.top:pos.top+pos.height)*scale);
      ink.strokeStyle='#ffd99bba';ink.lineWidth=.8;ink.stroke();
     }
     const lx=Math.round((x+pos.x*scale)*dx)/dx,ly=Math.round((y+pos.baseline*scale)*dy)/dy;
     ink.font=(end?'650 ':'')+font+'px '+fontFamily;
     ink.strokeStyle='#17254199';ink.lineWidth=1.15;ink.lineJoin='round';ink.strokeText(n.title,lx,ly);
     ink.fillStyle=end?'#fff0c9':'#e6eefb';ink.fillText(n.title,lx,ly);
    }
   }
  }
  // A pan can reuse sharp pixels at 1:1. Commit SVG coordinates on release.
  function commitPan(){
   if(!travelling)return;
   travelling=false;
   surface.style.removeProperty('transform');surface.classList.remove('is-moving');
   if(!stopped){apply();updateLabels(null,true);}
  }
  function cancelCamera(){
   if(cameraFrame!==null){cancelAnimationFrame(cameraFrame);cameraFrame=null;}
   const wasZooming=zoomTarget!==null||projection!==null;
   zoomTarget=null;pan=null;commitPan();stopZoomDrawing();
   if(wasZooming&&!stopped){apply();updateLabels();}
  }
  function moveCamera(target){
   cancelCamera();
   if(box.x===target.x&&box.y===target.y&&box.w===target.w&&box.h===target.h){updateLabels();return;}
   const initial={...box};
   let start=null;
   const finish=()=>{box=target;stopZoomDrawing();apply();updateLabels(null,true);};
   if(!motion||reducedQuery.matches){finish();return;}
   startZoomDrawing();
   const tick=now=>{
    cameraFrame=null;
    if(stopped)return;
    start??=now;
    const u=Math.max(0,Math.min(1,(now-start)/320));
    if(u===1||!motion||reducedQuery.matches){finish();return;}
    const t=u*u*(3-2*u);
    const w=initial.w*(target.w/initial.w)**t,h=initial.h*(target.h/initial.h)**t;
    box={x:initial.x+(target.x-initial.x)*t+(initial.w+(target.w-initial.w)*t-w)/2,
     y:initial.y+(target.y-initial.y)*t+(initial.h+(target.h-initial.h)*t-h)/2,w,h};
    drawZoom();cameraFrame=requestAnimationFrame(tick);
   };
   cameraFrame=requestAnimationFrame(tick);
  }
  function focusFamily(g){
   const r=viewport.getBoundingClientRect(),aspect=r.width/Math.max(1,r.height)||1;
   const fitWidth=Math.max(g.width+30,(g.height+30)*aspect,180);
   const w=Math.min(fitWidth,Math.max(box.w,box.h*aspect));
   if(zoomSteps.at(-1)?.family!==g.key){
    zoomSteps.push({family:g.key,from:{...box},width:w});
   }
   moveCamera({x:g.x+(g.width-w)/2,y:g.y+(g.height-w/aspect)/2,w,h:w/aspect});
  }
  const home=()=>{zoomSteps=[];moveCamera({...fullBox});};
  // Keep one moving destination for a wheel burst, including repeated button presses.
  function glideTo(target){
   if(!motion||reducedQuery.matches){cancelCamera();box=target;apply();updateLabels();return;}
   if(zoomTarget){zoomTarget=target;return;}
   cancelCamera();zoomTarget=target;
   startZoomDrawing();
   let last=performance.now();
   const tick=now=>{
    cameraFrame=null;
    const t=1-Math.exp(-Math.max(1,now-last)/55);last=now;
    const target=zoomTarget;
    if(!target||stopped)return;
    const settled=Math.abs(Math.log(target.w/box.w))<.0006;
    if(settled||!motion||reducedQuery.matches){
     box=target;zoomTarget=null;stopZoomDrawing();apply();updateLabels();return;
    }
    for(const k of ['x','y','w','h'])box[k]+=(target[k]-box[k])*t;
    drawZoom();cameraFrame=requestAnimationFrame(tick);
   };
   cameraFrame=requestAnimationFrame(tick);
  }
  const zoom=(factor,anchor)=>{
   const outward=factor>1;
   const step=zoomSteps.at(-1),limit=step?.width??fullBox.w,base=zoomTarget??box;
   if(outward&&step&&base.w>=limit-.01){
    zoomSteps.pop();moveCamera({...step.from});
    return true;
   }
   if(outward&&!step&&base.w*factor>=limit){
    if(base.w!==fullBox.w||base.h!==fullBox.h||base.x||base.y)glideTo({...fullBox});
    return;
   }
   const ax=anchor?(anchor.x-box.x)/box.w:.5,ay=anchor?(anchor.y-box.y)/box.h:.5;
   const w=Math.min(limit,Math.max(100,base.w*factor)),h=base.h*w/base.w;
   glideTo({x:base.x+(base.w-w)*ax,y:base.y+(base.h-h)*ay,w,h});
  };
  viewport.addEventListener('pointerdown',e=>{
   if(e.button!==0||e.target.closest('[role="button"]'))return;
   cancelCamera();
   const r=viewport.getBoundingClientRect(),scale=Math.min(r.width/box.w,r.height/box.h);
   if(scale>0){pan={x:e.clientX,y:e.clientY,box:{...box},rect:r,scale};viewport.setPointerCapture(e.pointerId);}
  });
  viewport.addEventListener('pointermove',e=>{
   if(!pan)return;
   if(!travelling){travelling=true;surface.classList.add('is-moving');}
   const dpr=window.devicePixelRatio||1;
   const dx=Math.round((e.clientX-pan.x)*dpr)/dpr,dy=Math.round((e.clientY-pan.y)*dpr)/dpr;
   box.x=pan.box.x-dx/pan.scale;box.y=pan.box.y-dy/pan.scale;
   surface.style.transform='translate('+dx+'px,'+dy+'px)';
   if(Math.abs(dx-(pan.lastX??0))>pan.rect.width*.12||Math.abs(dy-(pan.lastY??0))>pan.rect.height*.12){
    pan.lastX=dx;pan.lastY=dy;updateLabels(null,true);
   }
  });
  const finishPan=()=>{if(pan){pan=null;commitPan();}};
  viewport.addEventListener('pointerup',finishPan);viewport.addEventListener('lostpointercapture',finishPan);
  viewport.addEventListener('wheel',e=>{
   if(!e.deltaY||stopped)return;
   e.preventDefault();
   finishPan();
   const direction=Math.sign(e.deltaY),now=performance.now(),gesture=parent.fishWheelGesture;
   // A trackpad keeps sending deltas after entry, even to the replacement graph.
   if(gesture?.direction===direction&&now-gesture.lastAt<220){gesture.lastAt=now;return;}
   parent.fishWheelGesture=null;
   const units=e.deltaMode===1?16:e.deltaMode===2?svg.clientHeight:1;
   const delta=Math.max(-180,Math.min(180,e.deltaY*units));
   const rect=viewport.getBoundingClientRect(),scale=Math.min(rect.width/box.w,rect.height/box.h);
   if(scale<=0)return;
   const anchor={x:box.x+box.w/2+(e.clientX-rect.left-rect.width/2)/scale,
    y:box.y+box.h/2+(e.clientY-rect.top-rect.height/2)/scale};
   if(zoom(Math.exp(delta*.0018),anchor))parent.fishWheelGesture={direction,lastAt:now};
  },{passive:false});
  const controls=document.createElement('div');controls.className='map-controls';for(const[label,action]of [['放大',()=>zoom(.8)],['缩小',()=>zoom(1.25)],['适合窗口',home]]){const b=document.createElement('button');b.type='button';b.textContent=label;b.onclick=action;controls.append(b);}frame.append(controls);
  const legend=document.createElement('div');legend.className='map-legend';legend.setAttribute('aria-label','图例');
  const typesLabel=document.createElement('strong');typesLabel.textContent='类型';legend.append(typesLabel);
  for(const kind of new Set(model.nodes.map(n=>n.fileKind))){
   const key=document.createElement('span');key.dataset.fileKind=kind;key.textContent=fileTypes[kind];legend.append(key);
  }
  const sizeLabel=document.createElement('strong');sizeLabel.textContent='文件大小';legend.append(sizeLabel);
  for(const [size,label] of [['small','< 512 B'],['medium','512 B–< 2 KiB'],['large','≥ 2 KiB']]){
   const key=document.createElement('span');key.dataset.fileSize=size;key.textContent=label;legend.append(key);
  }
  if(dense){
   const coverage=document.createElement('small');coverage.textContent='总图显示 '+baseEdges.length+' / '+model.edges.length+' 条连线，点记忆看全部关联';legend.append(coverage);
  }
  if(view.volume||model.nodes.some(n=>n.filingLine)){
   const kinds=new Set(model.edges.map(edge=>edge.kind));
   for(const [kind,label] of [['companion','她的联系'],['progress','事项进展'],['follow-up','原话追问'],['archive-filing','档案归属'],['reviewed_relation','关联依据'],['archive_source',view.volume?'目录与出处':'档案引文'],['archive_suggestion',view.volume?'模型线索':'跨档案建议'],['preview_content','前后经过'],['preview_topic','同主题']]){
    if((view.volume||kind!=='archive-filing')&&!kinds.has(kind))continue;
    const sample=document.createElement('span');sample.dataset.lineKind=kind;sample.textContent=label;legend.append(sample);
   }
  }
  frame.append(legend);
  svg.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();home();}});
  const observer=new ResizeObserver(()=>{
   if(projection)cancelCamera();
   if(pan){
    const rect=viewport.getBoundingClientRect();
    if(rect.width!==pan.rect.width||rect.height!==pan.rect.height)cancelCamera();
   }
   alignGlass();updateLabels(null,true);
  });
  observer.observe(viewport);
  const visibilityObserver=new IntersectionObserver(entries=>{onscreen=entries[0]?.isIntersecting??false;visibility();if(onscreen)schedule();else if(animation!==null){cancelAnimationFrame(animation);animation=null;}});visibilityObserver.observe(frame);parent.fishCluster={key,selection:path=>{if(dense&&path!==selectedPath)visibleEdges(path);selectedPath=path;selectedEdge=null;emphasize();},motion:value=>{motion=value;media();},stop:()=>{stopped=true;cancelCamera();if(animation!==null)cancelAnimationFrame(animation);observer.disconnect();visibilityObserver.disconnect();document.removeEventListener('visibilitychange',visibility);reducedQuery.removeEventListener('change',media);}};
  paint();apply();updateLabels();emphasize();
 }
 globalThis.FishMemoryMap={layout,radial,render,clusters,relax,relationDescription,placeNames};
})();
