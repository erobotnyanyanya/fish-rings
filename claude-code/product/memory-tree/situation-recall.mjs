const groups=[
 {名:'吃的东西',词:['饿','饿了','吃的东西','吃东西','吃饭','用餐','泡面','夜宵','零食','早饭','午饭','晚饭']},
 {名:'夜里',词:['那晚','夜里','半夜','睡不着','失眠','熬夜']},
 {名:'心情',词:['难过','低落','心情','闷','难受','伤心','挂念','轻松']},
 {名:'安排',词:['安排','约定','约好','改期','改成','改到','码头','周六','周日']},
 {名:'照片',词:['照片','拍照','相片','那张','合照']},
 {名:'下雨',词:['下雨','雨天','没去成','码头']}
];

export function situationMatch(query,text){
 const q=String(query??'').normalize('NFKC').toLowerCase();
 const body=String(text??'').normalize('NFKC').toLowerCase();
 if(!q||!body)return null;
 if(body.includes(q))return {种类:'原词',词:q.slice(0,40)};
 for(const group of groups){
  const asked=group.词.find(word=>q.includes(word));
  const found=group.词.find(word=>body.includes(word));
  if(asked&&found&&asked!==found)return {种类:'情境',组:group.名,问到:asked,原话里有:found};
 }
 return null;
}

export function situationHits(query,rows,limit=3){
 const hits=[];
 for(const row of rows){
  const matched=situationMatch(query,row.text);
  if(!matched||matched.种类==='原词')continue;
  hits.push({...row,对照:'情境',凭什么:'问到「'+matched.问到+'」，这条原话里有「'+matched.原话里有+'」。同属'+matched.组+'。不是同一个词。'});
  if(hits.length===limit)break;
 }
 return {条目:hits,说明:hits.length?'这是情境对照，不是同一句，也没有因此合成一件事。有几条就都列出来。':'没有对上的情境原话。不会用空泛相似猜。'};
}
