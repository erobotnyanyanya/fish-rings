(()=>{
 const key=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
 function summarize(history,now=new Date()){
  const counts=new Map();for(const h of history){const time=new Date(h.publishedAt);const count=h.count??h.changes?.length;if(Number.isNaN(+time)||!count)continue;const day=key(time);counts.set(day,(counts.get(day)??0)+count);}
  const end=new Date(now.getFullYear(),now.getMonth(),now.getDate(),12),start=new Date(end);
  start.setDate(start.getDate()-((start.getDay()+6)%7)-25*7);
  const days=[];for(let i=0;i<182;i++){const d=new Date(start);d.setDate(d.getDate()+i);days.push({date:key(d),day:d.getDate(),month:d.getMonth()+1,count:counts.get(key(d))??0,future:d>end});}
  return {days,total:days.filter(d=>!d.future).reduce((sum,d)=>sum+d.count,0)};
 }
 const intensity=count=>count===0?0:count===1?1:count<=4?2:count<=12?3:4;
 function render(container,history,{selected=null,complete=false,onSelect,now=new Date()}={}){
  const data=summarize(history,now);container.replaceChildren();
  const description=document.createElement('p');description.className='calendar-caption';description.textContent=`近 26 周 · 已载入 ${data.total} 条可读变化`;
  const chooser=document.createElement('select');chooser.className='activity-date';chooser.setAttribute('aria-label','按活动日期筛选');
  const all=document.createElement('option');all.value='';all.textContent='全部活动日期';chooser.append(all);
  for(const day of data.days.filter(d=>!d.future&&(d.count||d.date===selected)).reverse()){const option=document.createElement('option');option.value=day.date;option.textContent=day.date+' · '+day.count+' 条';chooser.append(option);}chooser.value=selected??'';
  chooser.onchange=()=>{onSelect?.(chooser.value||null);container.querySelector('.activity-date')?.focus({preventScroll:true});};
  const caption=document.createElement('div');caption.className='activity-caption';caption.append(description,chooser);
  const months=document.createElement('div');months.className='calendar-months';let last;
  for(let week=0;week<26;week++){const day=data.days[week*7],label=document.createElement('span');label.textContent=day.month!==last&&!(week===0&&data.days[7].month!==day.month)?day.month+'月':'';last=day.month;months.append(label);}
  const grid=document.createElement('div');grid.className='activity-calendar';grid.setAttribute('aria-label','按日期查看已载入的变化');
  const focusDay=selected??data.days.filter(d=>!d.future).at(-1)?.date;
  for(const day of data.days){const button=document.createElement('button');button.type='button';button.className='calendar-day'+(day.future?' future':'');button.dataset.date=day.date;button.dataset.level=String(intensity(day.count));button.dataset.count=String(day.count);button.textContent='';button.tabIndex=day.date===focusDay?0:-1;
   const label=day.date+'，'+(day.future?'尚未到来':day.count?day.count+' 条已载入变化':complete?'没有当前可读的变化':'尚未载入可读变化');button.setAttribute('aria-label',label);button.title=label;button.setAttribute('aria-pressed',String(selected===day.date));button.disabled=day.future;button.onclick=()=>{onSelect?.(selected===day.date?null:day.date);container.querySelector('[data-date="'+day.date+'"]')?.focus({preventScroll:true});};grid.append(button);
   button.onkeydown=e=>{const movement={ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1};if(!(e.key in movement)&&e.key!=='Home'&&e.key!=='End')return;e.preventDefault();const available=[...grid.querySelectorAll('button:not(:disabled)')],index=available.indexOf(button),next=e.key==='Home'?0:e.key==='End'?available.length-1:Math.max(0,Math.min(available.length-1,index+movement[e.key]));for(const b of available)b.tabIndex=-1;available[next].tabIndex=0;available[next].focus({preventScroll:true});};
  }
  const note=document.createElement('p');note.className='calendar-caption';note.textContent=complete?'颜色只统计当前可读版本，按版本创建日期排列。':'颜色只统计已载入的版本；空格不代表没有活动。可继续载入更早的变化。';
  const legend=document.createElement('div');legend.className='activity-legend';legend.append('每日改动');
  for(const [level,label] of ['0','1','2–4','5–12','13+'].entries()){const item=document.createElement('span'),swatch=document.createElement('i');swatch.dataset.level=String(level);item.append(swatch,label);legend.append(item);}
  container.append(caption,months,grid,legend,note);
 }
 globalThis.FishHistoryCalendar={summarize,render,key,intensity};
})();
