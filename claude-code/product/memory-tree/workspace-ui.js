(()=>{
 if(!window.fishNavigate){
  try{document.body.classList.toggle('motion-paused',localStorage.getItem('fish-motion')==='off');}catch{}
 }
 const toggle=document.getElementById('navToggle');
 if(toggle){
  const nav=document.getElementById('taskNav');
  toggle.onclick=()=>toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
  nav.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&toggle.getAttribute('aria-expanded')==='true'&&toggle.getClientRects().length){
    toggle.setAttribute('aria-expanded','false');toggle.focus();
   }
  });
 }
 const supported=new Set(['/','/memory','/manage','/agency','/companion','/talk','/dsh']);
 const params=new URLSearchParams((window.FISH_ROUTE_HASH||location.hash).slice(1));
 let selected=params.get('workspace')==='example'?'example':'own';
 const navigation=[...document.querySelectorAll('.rail a')].map(link=>({link,href:link.getAttribute('href')}));
 function set(value,channel){
  selected=value==='example'?'example':'own';
  for(const {link,href} of navigation){
   const [path,fragment]=href.split('#');
   if(!supported.has(path))continue;
   const destination=new URLSearchParams(fragment);
   if(selected==='example')destination.set('workspace','example');
   if(path==='/agency'&&channel&&channel!=='local')destination.set('channel',channel);
   const hash=destination.toString();
   link.setAttribute('href',path+(hash?'#'+hash:''));
  }
  document.getElementById('own')?.setAttribute('aria-pressed',String(selected==='own'));
  document.getElementById('example')?.setAttribute('aria-pressed',String(selected==='example'));
  document.getElementById('exampleNotice')?.classList.toggle('hidden',selected!=='example');
 }
 window.FishWorkspace={initial:selected,set};set(selected,params.get('channel'));
})();

(function startStarfield(){
 const canvas=document.createElement('canvas');
 const context=canvas.getContext('2d');
 if(!context)return;
 canvas.className='starfield';
 canvas.setAttribute('aria-hidden','true');
 document.body.prepend(canvas);

 // A shared sprite sheet caches the dots and halos separately. Each bright star
 // keeps its own halo size and opacity as it moves.
 const sheet=document.createElement('canvas');
 const brush=sheet.getContext('2d');
 if(!brush)return;
 const sprites=[];
 let sheetWidth=0,sheetHeight=0;
 function sprite(radius,stops){
  const size=Math.ceil(radius)*2;
  const entry={left:sheetWidth,size,radius,stops};
  sprites.push(entry);
  sheetWidth+=size;
  sheetHeight=Math.max(sheetHeight,size);
  return entry;
 }
 function dot(core,radius,color){
  return sprite(radius,[[0,color],[core/radius,color],[1,'transparent']]);
 }
 const distant=[dot(.7,1.5,'#abc4ddd6'),dot(.9,1.7,'#c1d8eeba')];
 const close=dot(1.2,2.1,'#c6dff6df');
 const bright=[
  [3,'#f4faff','#8ccaff'],[2.3,'#fff0d7','#ebbd78'],[2,'#e2edff','#b2befa'],
 ].map(([core,color,tint])=>({
  core:dot(core,core+1,color),
  halo:sprite(26,[[0,tint+'ef'],[.13,tint+'ba'],[.34,tint+'68'],[.68,tint+'24'],[1,'transparent']]),
 }));
 sheet.width=sheetWidth*2;sheet.height=sheetHeight*2;
 function paintSheet(){
  brush.setTransform(2,0,0,2,0,0);
  brush.clearRect(0,0,sheetWidth,sheetHeight);
  for(const {left,size,radius,stops} of sprites){
   const x=left+size/2,y=size/2;
   const glow=brush.createRadialGradient(x,y,0,x,y,radius);
   for(const [position,color] of stops)glow.addColorStop(position,color);
   brush.fillStyle=glow;
   brush.fillRect(left,0,size,size);
  }
 }
 paintSheet();
 const stars=[];
 let width=1,height=1;
 function newStar(index){
  const near=index%3===0;
  const star={core:near?close:distant[index%2],x:Math.random()*width,y:Math.random()*height,
   speed:near?4.76:2.51,angle:Math.random()*Math.PI*2,turn:0,turnIn:0};
  if(index%9===0){
   const style=bright[(index/9)%bright.length];
   star.core=style.core;
   star.halo=style.halo;
   star.haloSize=2*(11+Math.random()*12+Math.random()**4*19);
   star.haloOpacity=.55+Math.random()*.4;
  }
  return star;
 }
 function stamp(sprite,x,y,size){
  context.drawImage(sheet,sprite.left*2,0,sprite.size*2,sprite.size*2,x-size/2,y-size/2,size,size);
 }
 function draw(){
  context.clearRect(0,0,width,height);
  for(const star of stars){
   if(star.halo){
    context.globalAlpha=star.haloOpacity;
    stamp(star.halo,star.x,star.y,star.haloSize);
    context.globalAlpha=1;
   }
   stamp(star.core,star.x,star.y,star.core.size);
  }
 }
 const lostSurfaces=new Set();
 function resize(force=false){
  const nextWidth=canvas.clientWidth,nextHeight=canvas.clientHeight;
  if(!nextWidth||!nextHeight||lostSurfaces.size){
   delete document.body.dataset.skyReady;
   return;
  }
  const scale=Math.min(devicePixelRatio,2,Math.sqrt(6000000/(nextWidth*nextHeight)));
  const pixelsWide=Math.round(nextWidth*scale),pixelsHigh=Math.round(nextHeight*scale);
  if(!force&&document.body.dataset.skyReady&&width===nextWidth&&height===nextHeight&&
     canvas.width===pixelsWide&&canvas.height===pixelsHigh)return;
  canvas.width=pixelsWide;canvas.height=pixelsHigh;
  context.setTransform(pixelsWide/nextWidth,0,0,pixelsHigh/nextHeight,0,0);
  for(const star of stars){star.x*=nextWidth/width;star.y*=nextHeight/height;}
  width=nextWidth;height=nextHeight;
  const count=Math.min(1400,Math.ceil(width*height/8000));
  if(stars.length>count)stars.length=count;
  while(stars.length<count)stars.push(newStar(stars.length));
  draw();
  document.body.dataset.skyReady='true';
 }
 function advance(star,seconds){
  star.turnIn-=seconds;
  if(star.turnIn<=0){
   star.turnIn=5+Math.random()*10;
   star.turn=(Math.random()-.5)*.15;
  }
  star.angle+=star.turn*seconds;
  const step=star.speed*seconds;
  star.x+=Math.cos(star.angle)*step;
  star.y+=Math.sin(star.angle)*step;
  const margin=(star.haloSize??star.core.size)/2;
  if(star.x < -margin)star.x=width+margin;
  if(star.x > width+margin)star.x=-margin;
  if(star.y < -margin)star.y=height+margin;
  if(star.y > height+margin)star.y=-margin;
 }
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 let frame=0,lastTime=0;
 function tick(now){
  const elapsed=now-lastTime;
  if(elapsed>=32){
   const seconds=Math.min(elapsed,100)/1000;
   for(const star of stars)advance(star,seconds);
   draw();
   lastTime=now;
  }
  frame=requestAnimationFrame(tick);
 }
 function syncMotion(){
  if(!document.body.dataset.skyReady||document.hidden||reduced.matches||document.body.classList.contains('motion-paused')){
   cancelAnimationFrame(frame);
   frame=0;
  }else if(!frame){
   lastTime=performance.now();
   frame=requestAnimationFrame(tick);
  }
 }
 function refresh(){
  resize();
  syncMotion();
 }
 // The host can reveal or resize an existing panel without resizing its window.
 new ResizeObserver(refresh).observe(canvas);
 addEventListener('resize',refresh);
 addEventListener('pageshow',refresh);
 document.addEventListener('visibilitychange',refresh);
 for(const surface of [canvas,sheet]){
  surface.addEventListener('contextlost',()=>{lostSurfaces.add(surface);refresh();});
  surface.addEventListener('contextrestored',()=>{
   lostSurfaces.delete(surface);
   if(lostSurfaces.size)return;
   paintSheet();resize(true);syncMotion();
  });
 }
 reduced.addEventListener('change',syncMotion);
 new MutationObserver(syncMotion).observe(document.body,{attributes:true,attributeFilter:['class']});
 refresh();
})();
