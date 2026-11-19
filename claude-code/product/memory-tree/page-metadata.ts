type Item=Record<string,unknown>;
const line=(v:unknown,max:number)=>typeof v==='string'?v.replace(/\s+/gu,' ').trim().slice(0,max):'';
const object=(v:unknown):v is Item=>!!v && typeof v==='object' && !Array.isArray(v);

export function publicMetadata(html:string) {
  const scripts=html.matchAll(/<script\b([^>]{0,1200})>([\s\S]*?)<\/script\s*>/gi);
  let inspected=0;
  for(const [,attrs,body] of scripts){
    if(!/(?:^|\s)type\s*=\s*["']application\/ld\+json["']/i.test(attrs)||body.length>130000)continue;
    if(++inspected>24)break;
    let root:unknown;
    try{root=JSON.parse(body);}catch{continue;}
    const queue:unknown[]=Array.isArray(root)?root.slice(0,64):[root];
    for(let i=0;i<queue.length&&i<64;i++){
      const item=queue[i];if(!object(item))continue;
      for(const field of ['mainEntity','@graph']){
        const child=item[field];
        if(Array.isArray(child))queue.push(...child.slice(0,64-queue.length));
        else if(object(child)&&queue.length<64)queue.push(child);
      }
      const types=Array.isArray(item['@type'])?item['@type']:[item['@type']];
      const name=line(item.name,200)||line(item.headline,200),description=line(item.description,2000);
      if(types.includes('VideoObject')&&name){
        return {medium:'video-description' as const,title:name,text:['视频标题：'+name,description&&'发布者简介：'+description].filter(Boolean).join('\n')};
      }
      if(types.includes('Product')&&name){
        const offer=Array.isArray(item.offers)?item.offers[0]:item.offers;
        const price=object(offer)&&typeof offer.price==='number'&&Number.isFinite(offer.price)?String(offer.price):object(offer)?line(offer.price,32):'';
        const currency=object(offer)?line(offer.priceCurrency,12):'';
        return {medium:'product-listing' as const,title:name,text:['商品名称：'+name,description&&'商品说明：'+description,price&&'页面标价：'+[price,currency].filter(Boolean).join(' ')].filter(Boolean).join('\n')};
      }
      if(types.some(t=>t==='SocialMediaPosting'||t==='DiscussionForumPosting')){
        const text=line(item.articleBody,8000)||description;
        if(text)return {medium:'public-post' as const,title:name||'公开帖子',text:'公开帖文：'+text};
      }
    }
  }
  return null;
}
