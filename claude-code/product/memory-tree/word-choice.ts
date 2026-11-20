type Hint = {term:string; meanings:string[]; ambiguous:boolean};
export type WordChoice = {term:string; meaning:string; revision:string};

export function meaningQuestion(hints:Hint[]) {
  const hint=hints.find(h=>h.ambiguous && h.meanings.length>1);
  if (!hint) return null;
  return {term:hint.term, meanings:[...hint.meanings]};
}

export function chooseMeaning(line:string, previous:Hint[], revision:string, asked?:Pick<Hint,'term'|'meanings'>):WordChoice|null {
  const ordinal=/^(?:我选|选)?第([一二三123])(?:个|种|项)(?:意思)?[。！!]?$/u.exec(line.trim());
  if (ordinal && asked) {
    const n=({'一':1,'二':2,'三':3} as Record<string,number>)[ordinal[1]]??Number(ordinal[1]);
    const hint=previous.find(h=>h.ambiguous && h.term===asked.term);
    const meaning=asked.meanings[n-1];
    if (meaning && hint?.meanings.includes(meaning)) return {term:asked.term,meaning,revision};
  }
  // Accept an explicit selection. Negations, paraphrases and multiple matches stay open.
  const explicit=/^[“「]?([^「」“”：:，,。？?！!]{1,40}?)[”」]?(?:在这里|在这儿|这次)(?:是指|指的是|指|是)[：:\s]*(.+?)[。！!]?$/u.exec(line.trim());
  if(explicit){
    const term=explicit[1].trim(),meaning=explicit[2].trim();
    const hint=previous.find(h=>h.term===term&&h.ambiguous&&h.meanings.includes(meaning));
    return hint?{term,meaning,revision}:null;
  }
  const match = /^(?:我(?:这次)?(?:指的|说的)是|这次指的是|我选)[：:\s]*(.+)$/u.exec(line.trim());
  if (!match) return null;
  const answer = match[1].replace(/[。！!]$/u,'').trim();
  const matches = previous.filter(hint => hint.ambiguous && hint.meanings.includes(answer));
  return matches.length === 1 ? {term:matches[0].term,meaning:answer,revision} : null;
}

export function appliedMeaning(hints:Hint[], choice:WordChoice|null, revision:string):Hint[] {
  if (!choice || revision !== choice.revision) return hints;
  return hints.map(hint => hint.term === choice.term && hint.ambiguous && hint.meanings.includes(choice.meaning)
    ? {...hint, meanings:[choice.meaning], ambiguous:false, selectedForTurn:true} : hint);
}
