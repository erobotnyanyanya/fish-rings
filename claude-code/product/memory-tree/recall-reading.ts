export type Reading = 'everyday' | 'verify';
type Origin = {kind?:string; classification?:string; transformation?:string};
type Memory = {
 path:string; title:string; topic:string; text:string; sourceIds:string[]; origin?:Origin;
 ref?:string; offset?:number; truncated?:boolean;
};
export type Quote = {text:string; speaker:'owner'|'document'};
type QuoteReader = (id:string)=>Promise<Quote|null>;

export function readingRequest(line:string):{mode:Reading; query:string} {
 const command = /^\s*(?:\/核对(?:原话)?|请?(?:帮我)?核对(?:一下)?原话|核实原话)\s*[：:，,]?\s*/u;
 const important = /这件事(?:对我)?很重要|(?:我|我们)(?:打算|需要|要)(?:据此|根据(?:这|它)).{0,6}(?:决定|决策)|(?:先|请|要)核对(?:一下)?(?:当时的)?原话|你当时的依据是什么/u;
 return {mode:command.test(line)||important.test(line)?'verify':'everyday',query:line.replace(command,'').trim().slice(0,200)};
}

function interpretation(m:Memory):boolean {
 const p=m.origin;
 return p?.kind==='manual_interpretation' || (p?.kind==='model_interpretation' && p.classification==='interpretation')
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

export function readingNote(mode:Reading,hasGuess:boolean):string {
 if(mode==='verify')return '这一轮要核对重要事情。只引用核到的原话。区分本人说过的话和保存的资料。原话没有说明的原因仍不确定，可以问本人。';
 return hasGuess?'标作 partner-guess 的内容是你后来形成的猜测。可以说“我后来猜……”，对方的感受以对方说的为准。':'';
}
