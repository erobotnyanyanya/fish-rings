// Run against a separately downloaded LongMemEval oracle JSON file. No provider or network access.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {relatedEntries} from '../claude-code/product/memory-tree/recall.mjs';

const bytes=fs.readFileSync(process.argv[2]);
const cases=JSON.parse(bytes);
const counts={total:cases.length,overQueryLimit:0,withoutGoldLabels:0,scored:0,anyTop3:0,allTop3:0,unanswerable:0,unanswerableWithCandidates:0};
const byType={};
for(const row of cases){
 if(row.question.length>200){counts.overQueryLimit++;continue;}
 const entries=[],gold=new Set();
 for(const [session,turns] of row.haystack_sessions.entries())for(const [index,turn] of turns.entries()){
  const path=session+'/'+index;
  entries.push({path,title:'',topic:'',body:turn.content,status:'ready',originals:[]});
  if(turn.has_answer===true)gold.add(path);
 }
 const top=relatedEntries(entries,row.question,{limit:3,includeOriginals:false}).items.map(item=>item.path);
 if(row.question_id.endsWith('_abs')){
  counts.unanswerable++;if(top.length)counts.unanswerableWithCandidates++;continue;
 }
 if(!gold.size){counts.withoutGoldLabels++;continue;}
 const group=byType[row.question_type]??={cases:0,any:0,all:0};
 const hits=top.filter(path=>gold.has(path)).length;
 counts.scored++;group.cases++;
 if(hits){counts.anyTop3++;group.any++;}
 if(hits===gold.size){counts.allTop3++;group.all++;}
}
console.log(JSON.stringify({dataset:'LongMemEval oracle',sha256:createHash('sha256').update(bytes).digest('hex'),...counts,byType},null,2));
