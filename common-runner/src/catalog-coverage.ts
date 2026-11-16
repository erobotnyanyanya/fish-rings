import type {Obj} from './client.js';
export function catalogCoverage(cases:Obj[],results:Obj[],definitions:Obj[]=results):Obj[]{
 return cases.map(c=>{
  const mapped=results.filter(r=>r.covers.includes(c.caseId));
  const mappedSubcases=definitions.filter(d=>d.covers.includes(c.caseId)).map(d=>d.caseId??d.id),expandedSubcases=mapped.map(r=>r.caseId);
  const unselectedSubcases=mappedSubcases.filter(id=>!expandedSubcases.includes(id));
  return {caseId:c.caseId,mandatory:true,mappedSubcases,expandedSubcases,unselectedSubcases,
   executionStatus:!mapped.length?'not_run':mapped.some(r=>r.status==='fail')?'fail':unselectedSubcases.length||mapped.some(r=>r.status!=='pass')?'not_run':'executed_candidate',
   blockedSubcases:mapped.filter(r=>r.status==='blocked').map(r=>r.caseId),
   coverageReview:'not_run: non-implementer must verify all original branches',source:c.source??'case-catalog.json',sourceLine:c.sourceLine??null};
 });
}
export function catalogGaps(coverage:Obj[]){return {
 unmappedCatalogEntries:coverage.filter(r=>r.mappedSubcases.length===0).map(r=>r.caseId),
 blockedCatalogEntries:coverage.filter(r=>r.blockedSubcases.length>0).map(r=>r.caseId),
 incompleteCatalogEntries:coverage.filter(r=>r.mappedSubcases.length>0&&r.executionStatus==='not_run'&&r.blockedSubcases.length===0).map(r=>r.caseId),
 failedCatalogEntries:coverage.filter(r=>r.executionStatus==='fail').map(r=>r.caseId)
};}
