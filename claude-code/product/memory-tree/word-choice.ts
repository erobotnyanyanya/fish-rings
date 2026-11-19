type Hint = {term:string; meanings:string[]; ambiguous:boolean};
export type WordChoice = {term:string; meaning:string; revision:string};

export function chooseMeaning(line:string, previous:Hint[], revision:string):WordChoice|null {
  // Accept an explicit selection. Negations, paraphrases and multiple matches stay open.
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
