type Original = {text:string; corrected?:boolean};
export type WebCitation = {sourceId:string; url:string; title:string; quote:string; retrievedAt:string; kind:'web-observation'; medium?:'captions'|'video-description'|'product-listing'|'public-post'|'video-catalog'};

export function webCitation(id:string, original:Original, pageURL:string):WebCitation|null {
  if (original.corrected) return null;
  let page;
  try { page = JSON.parse(original.text); } catch { return null; }
  if (page?.format !== 'public-web-observation-v1' || page.url !== pageURL ||
      typeof page.title !== 'string' || typeof page.text !== 'string' || !page.text.trim() ||
      typeof page.retrievedAt !== 'string' || typeof pageURL !== 'string' || pageURL.length > 500) return null;
  return {sourceId:id, url:pageURL, title:page.title.slice(0,100), quote:page.text.slice(0,220),
    retrievedAt:page.retrievedAt, kind:'web-observation', ...(['captions','video-description','product-listing','public-post','video-catalog'].includes(page.medium)?{medium:page.medium}:{})};
}

export function readingRelevant(query:string, interest:string, pageTitle:string):boolean {
  const line=query.normalize('NFKC').toLowerCase();
  if (!line.trim()) return false;
  if (/读了什么|最近读|看了什么网页|字幕里|那段字幕|那篇(?:网页|文章)|读过的(?:文章|网页)/u.test(line)) return true;
  return [interest,pageTitle].some(s=>s.trim().length>=2 && line.includes(s.trim().normalize('NFKC').toLowerCase()));
}
