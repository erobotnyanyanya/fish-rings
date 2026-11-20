import {parseFeed,feedTypes} from './feed-catalog.js';
export {feedTypes};
type Item=Record<string,unknown>;
const line=(v:unknown,max:number)=>typeof v==='string'?v.replace(/\s+/gu,' ').trim().slice(0,max):'';
const object=(v:unknown):v is Item=>!!v && typeof v==='object' && !Array.isArray(v);

function* structuredItems(html:string):Generator<Item> {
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
      yield item;
    }
  }
}

type CatalogLink={title:string;url:string;kind:'post'|'product'|'entry'};
export function publicCatalog(raw:string,mediaType:string,base:string,check:(url:string)=>URL) {
  const links:CatalogLink[]=[],seen=new Set<string>();
  function add(href:unknown,label:unknown,kind:CatalogLink['kind']) {
    const title=line(label,200);
    if(!title||typeof href!=='string'||!href||links.length>=100)return;
    try{
      const url=check(new URL(href,base).href).href;
      if(url===base||seen.has(url))return;
      seen.add(url);links.push({url,title,kind});
    }catch{return;}
  }
  let title='',matched=false;
  if(feedTypes.has(mediaType)){
    const name=parseFeed(raw,base,(url,label)=>add(url,label,'post'));
    if(name===null)return null;
    title=line(name,200);matched=true;
  }else if(mediaType==='application/json'||mediaType==='application/feed+json'){
    let feed:unknown;
    try{feed=JSON.parse(raw);}catch{return null;}
    if(!object(feed)||!['https://jsonfeed.org/version/1','https://jsonfeed.org/version/1.1'].includes(String(feed.version))||!Array.isArray(feed.items))return null;
    title=line(feed.title,200);matched=true;
    for(const entry of feed.items.slice(0,300)){
      if(object(entry))add(entry.url??entry.external_url,entry.title||entry.summary||entry.content_text,'post');
    }
  }else if(mediaType==='text/html'){
    // A product or post may include a list of related entries under its main content.
    if(publicMetadata(raw))return null;
    for(const item of structuredItems(raw)){
      const types=Array.isArray(item['@type'])?item['@type']:[item['@type']];
      if(!types.includes('ItemList')||!Array.isArray(item.itemListElement))continue;
      matched=true;title||=line(item.name,200);
      for(const row of item.itemListElement.slice(0,300)){
        if(!object(row))continue;
        const entity=object(row.item)?row.item:row;
        const types=Array.isArray(entity['@type'])?entity['@type']:[entity['@type']];
        const kind=types.includes('Product')?'product':types.some(t=>t==='DiscussionForumPosting'||t==='SocialMediaPosting')?'post':'entry';
        add(entity.url??row.url??(typeof row.item==='string'?row.item:entity['@id']),entity.name||entity.headline||row.name,kind);
      }
    }
  }
  return matched?{title:title||'公开目录',text:links.map(l=>l.title).join('\n'),links,scope:'public-reading-catalog',truncated:true}:null;
}

export function publicMetadata(html:string) {
  for(const item of structuredItems(html)){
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
  return null;
}
