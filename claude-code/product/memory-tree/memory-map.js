(function(){
 'use strict';
 function layout(items,collapsed=new Set(),{compact=false}={}){
  const root={id:'root',label:'我们的记忆',kind:'root',depth:0,children:[]},map=new Map([['root',root]]);
  for(const item of items){
   const parts=item.kind==='identity'?['伙伴身份']:compact?[item.topic||'未分类']:(item.topic||'未分类').split('/');let parent=root,path='';
   for(const part of parts){path+=(path?'/':'')+part;const id='topic:'+path;let n=map.get(id);
    if(!n){n={id,label:part,kind:'topic',depth:parent.depth+1,children:[],parent};map.set(id,n);parent.children.push(n);}parent=n;}
   parent.children.push({id:'memory:'+item.path,label:item.title,kind:item.kind??'memory',path:item.path,depth:parent.depth+1,parent,item,children:[]});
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
 function render(parent,view,{select,selected=null,collapsed=new Set()}={}){
  const ns='http://www.w3.org/2000/svg',s=(tag,attrs={},text)=>{const n=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n;};
  const saved=parent.fishMapState,focused=document.activeElement?.dataset?.nodeId;
  parent.replaceChildren();const model=layout(view.items,collapsed,{compact:true}),frame=document.createElement('div');frame.className='branch-frame';
  const drawing=s('svg',{width:model.width+40,height:model.height,viewBox:'0 0 '+model.width+' '+model.height,role:'group','aria-label':'可展开的主题记忆树；滚动查看更多，Tab 选择节点，Enter 打开，空白处可拖动'}),group=s('g');drawing.append(group);
  for(const edge of model.edges){const a=edge.from,b=edge.to;group.append(s('path',{d:'M'+a.x+','+a.y+' C'+(a.x+110)+','+a.y+' '+(b.x-110)+','+b.y+' '+b.x+','+b.y,class:'branch-line'}));}
  if(selected)for(const edge of view.links??[]){if(edge.from!==selected&&edge.to!==selected)continue;const a=model.nodes.find(n=>n.path===edge.from),b=model.nodes.find(n=>n.path===edge.to);if(a&&b)group.append(s('path',{d:'M'+a.x+','+a.y+' Q'+(Math.max(a.x,b.x)+70)+','+(a.y+b.y)/2+' '+b.x+','+b.y,class:'source-link'}));}
  for(const n of model.nodes){
   const isBranch=n.kind==='topic'||n.kind==='root',g=s('g',{class:'branch-node '+n.kind+(n.path===selected?' selected':''),transform:'translate('+n.x+','+n.y+')',tabindex:'0',role:'button','aria-label':n.label+(isBranch?'，'+(n.collapsed?'展开':'收起'):'，查看原话')});
   if(isBranch)g.setAttribute('aria-expanded',String(!n.collapsed));
   g.append(s('rect',{x:-22,y:-25,width:190,height:50,rx:10,class:'node-hit'}),s('circle',{r:n.kind==='root'?14:isBranch?8:7,class:'node-dot'}));
   if(n.kind==='root')g.append(s('circle',{r:21,class:'root-ring'}),s('circle',{r:29,class:'root-ring'}));
   g.append(s('text',{x:n.kind==='root'?38:18,y:5,class:'node-title'},n.label.length>12?n.label.slice(0,11)+'…':n.label),s('title',{},n.label));
   if(isBranch&&n.children.length)g.append(s('text',{x:18,y:22,class:'node-count'},n.collapsed?'展开 '+n.children.length+' 项':'收起'));
   const open=()=>{if(isBranch){collapsed.has(n.id)?collapsed.delete(n.id):collapsed.add(n.id);render(parent,view,{select,selected,collapsed});const next=[...parent.querySelectorAll('[data-node-id]')].find(x=>x.dataset.nodeId===n.id);next?.focus();}else select(n.path);};
   g.dataset.nodeId=n.id;g.addEventListener('click',open);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});group.append(g);
  }
  frame.append(drawing);parent.append(frame);
  let box=saved?.viewId===view.viewId?{...saved.box}:{x:-20,y:0,w:model.width+40,h:model.height},drag;
  const apply=()=>{drawing.setAttribute('viewBox',[box.x,box.y,box.w,box.h].join(' '));parent.fishMapState={viewId:view.viewId,box:{...box},scrollTop:frame.scrollTop??0,scrollLeft:frame.scrollLeft??0};};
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
  const hint=document.createElement('span');hint.textContent='点主题展开 · 滚动查看更多';controls.append(hint);parent.append(controls);apply();if(saved?.viewId===view.viewId){frame.scrollTop=saved.scrollTop??0;frame.scrollLeft=saved.scrollLeft??0;}if(focused)[...parent.querySelectorAll('[data-node-id]')].find(n=>n.dataset.nodeId===focused)?.focus({preventScroll:true});
 }
 globalThis.FishMemoryMap={layout,render};
})();
