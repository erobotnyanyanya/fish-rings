function seconds(stamp:string) {
  const parts=stamp.split(':').map(Number);
  const second=parts[parts.length-1];
  if((parts.length===3 && parts[1]>=60) || second>=60) return NaN;
  return parts.reduce((a,b)=>a*60+b,0);
}

// Preserve cue times next to the quoted words. Formatting, CSS, and notes are not speech.
export function captionExcerpt(raw:string, maxChars=24000) {
  const blocks=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/u);
  if (!/^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/.test(blocks.shift()??'')) throw Error('explore_invalid_captions');
  const stamp='((?:\\d{2,}:)?\\d{2}:\\d{2}\\.\\d{3})';
  const timing=new RegExp('^'+stamp+'[ \\t]+-->[ \\t]+'+stamp+'(?:[ \\t]+.*)?$');
  const lines:string[]=[];
  let chars=0,truncated=false;
  for(const block of blocks){
    if(/^(NOTE(?:[ \t\n]|$)|STYLE(?:\n|$)|REGION(?:\n|$))/.test(block)) continue;
    const parts=block.split('\n'),index=parts[0].includes('-->')?0:1;
    const match=timing.exec(parts[index]??'');
    if(!match || !(seconds(match[2])>seconds(match[1]))) continue;
    const words=parts.slice(index+1).join(' ').replace(/<[^>]*>/g,'').replace(/&lt;/g,'<')
      .replace(/&gt;/g,'>').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
    if(!words) continue;
    const line='['+match[1]+' → '+match[2]+'] '+words;
    if(chars+line.length+(lines.length?1:0)>maxChars){truncated=true;break;}
    chars+=line.length+(lines.length?1:0);lines.push(line);
  }
  if(!lines.length) throw Error('explore_empty_captions');
  return {text:lines.join('\n'),truncated,scope:'public-timed-captions',cues:lines.length};
}
