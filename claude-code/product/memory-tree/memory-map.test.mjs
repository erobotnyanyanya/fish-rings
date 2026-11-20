import test from 'node:test';
import assert from 'node:assert/strict';
import './memory-map.js';
test('topic tree preserves every leaf, supports nested collapse and does not invent source relations',()=>{
 const entries=[{path:'a',title:'看海',topic:'生活/旅行',kind:'memory'},{path:'b',title:'相机',topic:'兴趣/摄影',kind:'memory'},{path:'c',title:'另一次看海',topic:'生活/旅行',kind:'memory'}];
 const a=FishMemoryMap.layout(entries);assert.deepEqual(a.nodes.filter(x=>x.path).map(x=>x.path).sort(),['a','b','c']);
 assert.equal(a.edges.length,a.nodes.length-1);assert.equal(new Set(a.nodes.filter(x=>x.path).map(x=>x.y)).size,3);
 const b=FishMemoryMap.layout(entries,new Set(['topic:生活']));assert.deepEqual(b.nodes.filter(x=>x.path).map(x=>x.path),['b']);
 assert.ok(b.nodes.find(x=>x.id==='topic:生活').collapsed);assert.ok(a.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)));
});
test('compact map preserves exact topic paths and all leaves while keeping a bounded horizontal depth',()=>{
 const entries=Array.from({length:50},(_,i)=>({path:String(i),title:'经历 '+i,topic:i%2?'生活/旅行/海边':'兴趣/摄影/构图',kind:'memory'}));
 const a=FishMemoryMap.layout(entries,new Set(),{compact:true});assert.equal(a.nodes.filter(n=>n.path).length,50);assert.ok(a.nodes.every(n=>n.depth<=2));assert.ok(a.width<700);assert.ok(a.height>2000);
 assert.ok(a.nodes.some(n=>n.label==='生活/旅行/海边'));const b=FishMemoryMap.layout(entries,new Set(['topic:生活/旅行/海边']),{compact:true});assert.equal(b.nodes.filter(n=>n.path).length,25);assert.ok(b.nodes.filter(n=>n.path).every(n=>n.item.topic==='兴趣/摄影/构图'));
});
test('selecting a memory retains the user viewport and keyboard focus (DOM contract, not a rendered screenshot)',()=>{
 const oldDocument=globalThis.document;
 class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.events={};}
  setAttribute(k,v){this.attributes[k]=String(v);}
  getAttribute(k){return this.attributes[k];}
  append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  addEventListener(type,fn){this.events[type]=fn;}
  getBoundingClientRect(){return {width:1000};}
  setPointerCapture(){}
  querySelectorAll(){return this.children.flatMap(n=>[...(n.dataset.nodeId?[n]:[]),...n.querySelectorAll()]);}
  focus(){document.activeElement=this;}
 }
 globalThis.document={activeElement:null,createElement:t=>new Element(t),createElementNS:(_,t)=>new Element(t)};
 try{
  const parent=new Element('div'),view={viewId:'same-view',items:[{path:'a',title:'旅行',topic:'生活',kind:'memory'}],links:[]};
  const select=selected=>FishMemoryMap.render(parent,view,{select,selected});
  FishMemoryMap.render(parent,view,{select});parent.children[1].children[0].onclick();
  const svg=parent.children[0].children[0];
  svg.events.pointerdown({target:{closest:()=>null},clientX:50,clientY:20,pointerId:1});
  svg.events.pointermove({clientX:110,clientY:45});svg.events.pointerup();
  parent.children[0].scrollTop=120;parent.children[0].scrollLeft=84;parent.children[0].events.scroll();
  const moved=svg.getAttribute('viewBox'),leaf=parent.querySelectorAll().find(n=>n.dataset.nodeId==='memory:a');leaf.focus();
  leaf.events.keydown({key:'Enter',preventDefault(){}});
  assert.equal(parent.children[0].children[0].getAttribute('viewBox'),moved);
  assert.equal(parent.children[0].scrollTop,120);assert.equal(parent.children[0].scrollLeft,84);assert.equal(document.activeElement.dataset.nodeId,'memory:a');assert.notEqual(document.activeElement,leaf);
 }finally{globalThis.document=oldDocument;}
});

test('总图以实际分类为节点，同一对分类只展示一条可回查的原始连线',()=>{
 const groups=['甲','乙','丙'].map(key=>({key,name:key,family:'主题',count:3}));
 const link={from:'a.md',to:'b.md',fromGroup:'甲',toGroup:'乙',kind:'shared_source'};
 const view=FishMemoryMap.groupOverview({viewId:'test',groups,links:[link,{...link,from:'c.md'}, {...link,toGroup:'甲'}, {...link,toGroup:'丙',kind:'similar_words'}]});
 assert.deepEqual(view.items.map(n=>n.path),['甲','乙','丙']);assert.equal(view.links.length,1);
 assert.deepEqual([view.links[0].from,view.links[0].to],['甲','乙']);assert.deepEqual(view.links[0].proof,link);
 assert.deepEqual(FishMemoryMap.groupOverview({viewId:'empty',groups:[],links:[]}).items,[]);
});
test('radial map retains all real topics and memories, including collapsed branches',()=>{const entries=Array.from({length:50},(_,i)=>({path:String(i),title:'合成 '+i,topic:'主题/'+i%5,kind:'memory',characterCount:i*50}));const m=FishMemoryMap.radial(entries);assert.equal(m.nodes.filter(n=>n.path).length,50);assert.equal(m.edges.length,m.nodes.length-1);assert.ok(m.nodes.every(n=>Number.isFinite(n.x)&&Number.isFinite(n.y)&&n.x>=0&&n.x<=m.width&&n.y>=0&&n.y<=m.height));const hidden=FishMemoryMap.radial(entries,new Set(['topic:主题/0']));assert.equal(hidden.nodes.filter(n=>n.path).length,40);});

test('grouped map keeps true topic frames separate from readable-source edges and settles inside bounds',()=>{
 const items=Array.from({length:50},(_,i)=>({path:String(i),title:'合成 '+i,topic:'主题/'+i%4,kind:i===0?'identity':'memory',characterCount:i*250}));
 const m=FishMemoryMap.clusters({items,links:[{from:'1',to:'2',kind:'shared_source',count:1},{from:'2',to:'1',kind:'shared_source',count:1},{from:'3',to:'missing',kind:'shared_source'},{from:'4',to:'4',kind:'shared_source'},{from:'5',to:'6',kind:'guessed'}]});
 assert.equal(m.nodes.length,50);assert.equal(m.groups.length,5);assert.equal(m.edges.length,1);assert.ok(m.groups.some(g=>g.key==='伙伴身份'));
 for(let i=0;i<180;i++)FishMemoryMap.relax(m);
 for(const n of m.nodes){assert.ok(Number.isFinite(n.x)&&Number.isFinite(n.y));assert.ok(n.x>=n.group.x&&n.x<=n.group.x+n.group.width);assert.ok(n.y>=n.group.y&&n.y<=n.group.y+n.group.height);assert.ok(Math.hypot(n.vx,n.vy)<.1);}
 const n=m.nodes[1];n.x=n.group.x+25;n.held=true;const x=n.x;FishMemoryMap.relax(m);assert.equal(n.x,x);n.held=false;for(let i=0;i<90;i++)FishMemoryMap.relax(m);assert.ok(Math.abs(n.x-n.tx)<1);
});
