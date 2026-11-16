export function runState(s:{partial:boolean;diagnostic:boolean;interrupted:boolean;statuses:string[]}):string {
 if(s.interrupted)return 'incomplete';
 if(s.statuses.includes('fail'))return 'fail';
 if(s.statuses.includes('blocked'))return 'blocked';
 if(s.statuses.includes('not_run'))return 'not_run';
 if(s.partial)return 'partial';
 if(s.diagnostic)return 'diagnostic_unsealed';
 return 'candidate_only_pending_independent_review';
}
export function exitCode(s:{interrupted:boolean;available:boolean;selected:number;statuses:string[]}):number {
 if(s.interrupted)return 130;
 if(s.statuses.includes('fail'))return 1;
 if(!s.available||!s.selected||s.statuses.some(x=>['blocked','not_run','incomplete'].includes(x)))return 2;
 return 0;
}
export function canPublishLatest(s:{partial:boolean;diagnostic:boolean;interrupted:boolean;available:boolean}):boolean {
 return !s.partial&&!s.diagnostic&&!s.interrupted&&s.available;
}
