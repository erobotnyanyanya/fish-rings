export type Reading = 'everyday' | 'verify';
type Origin = {kind?:string; classification?:string; transformation?:string};
type Memory = {
 path:string; title:string; topic:string; text:string; sourceIds:string[]; origin?:Origin;
 ref?:string; offset?:number; truncated?:boolean;
};
export type Quote = {text:string; speaker:'owner'|'document'};
type QuoteReader = (id:string)=>Promise<Quote|null>;

export function historySubject(line:string):string|null {
 const m=/^(?:回顾近况|回顾经过|翻一下以前的原话)\s*[：:]\s*([^\r\n]{1,100})$/u.exec(line.trim())
   ?? /^我(?:之前|以前)怎么说(?:过)?的?[「“]([^」”\r\n]{1,100})[」”][？?。]?$/u.exec(line.trim());
 if(m)return m[1].trim()||null;
 const natural=/^(?:我(?:的)?|咱们(?:的)?)?([^，,。？?!！「」“”\s]{1,32}?)(?:后来怎么样了|后来有啥变化|之前什么情况)(?:来着)?[？?。]?$/u.exec(line.trim());
 return natural?.[1]??null;
}

export function readingRequest(line:string):{mode:Reading; query:string} {
 // Only an explicit user shortcut selects a reading before the model sees the turn.
 const command = /^\s*(?:\/核对(?:原话)?|(?:请)?(?:帮我)?核对(?:一下)?原话|核实原话)(?:\s*[：:，,]\s*|\s+|\s*[。！!]?\s*$)/u;
 return {mode:command.test(line)?'verify':'everyday',query:line.replace(command,'').trim().slice(0,200)};
}

export function interpretation(m:Pick<Memory,'text'|'origin'>):boolean {
 const p=m.origin;
 return (p?.kind==='portable_import' && p.classification==='interpretation') || p?.kind==='manual_interpretation' || (p?.kind==='model_interpretation' && p.classification==='interpretation')
  || (p?.kind==='model_candidate' && p.transformation==='inference')
  || /^(?:一种可能的理解|待核对的理解)[:：]/u.test(m.text);
}

// A chat receipt can attest who spoke. Plain imported notes can only attest
// what the saved document says. Unknown structured exports have neither label.
export function savedDocument(text:string):Quote|null {
 if (!text.trim() || /^[\s]*[\[{]/u.test(text)) return null;
 return {text,speaker:'document'};
}

export async function projectReadings(memories:Memory[],mode:Reading,read:QuoteReader,maxCharacters:number){
 const result=[];
 let used=0, unavailable=0;
 for(const m of memories){
  const guess=interpretation(m);
  if(mode==='everyday'&&!guess){result.push(m);used+=m.text.length;continue;}
  // Check every cited source before presenting a combined interpretation.
  const quotes:Quote[]=[];
  for(const id of m.sourceIds){
   const quote=await read(id);
   if(!quote)break;
   quotes.push(quote);
  }
  if(!quotes.length||quotes.length!==m.sourceIds.length){unavailable++;continue;}
  if(mode==='everyday'){result.push({...m,reading:'partner-guess'});used+=m.text.length;continue;}
  // Keep every source reachable by its original index. The initial excerpt
  // shows the first one; the reader can open the others in this turn.
  const quote=quotes[0],text=quote.text.slice(0,Math.min(300,maxCharacters-used));
  if(!text.length)continue;
  result.push({path:m.path,ref:m.ref,title:quote.speaker==='owner'?'当时你说的话':'保存的资料原文',text,sourceIds:m.sourceIds,
   reading:quote.speaker==='owner'?'owner-quote':'document-quote',offset:0,truncated:quote.text.length>text.length});
  used+=text.length;
 }
 return {memories:result,characters:used,unavailable};
}

export function quotePage(quote:Quote|null,source:number,offset:number){
 if(!quote)throw Error('source_unavailable');
 if(!Number.isSafeInteger(offset)||offset<0||offset>quote.text.length)throw Error('invalid_input');
 const text=quote.text.slice(offset,offset+1000);
 return {source,offset,text,nextOffset:offset+text.length<quote.text.length?offset+text.length:null,kind:quote.speaker==='owner'?'owner-quote':'document-quote'};
}

export function readingNote(mode:Reading|undefined,hasGuess:boolean):string {
 if(!mode)return '';
 const evidence=mode==='verify'?'已切到原文。区分本人说过的话和文档记载，原文未说明的原因仍是未知。'
  :hasGuess?'partner-guess 是你后来形成的猜测，提到时表明这是你的理解。':'';
 return evidence+'根据前后文判断怎样回应。可以直接接话、保留不确定性，或在对理解对方确有帮助时自然追问。想查看依据时可用 fish_memory_search，传 originalsOnly=true 和话题。';
}
