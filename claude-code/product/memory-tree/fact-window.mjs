// Explicit owner annotations. Absence of a date never expires a memory.
export function factWindow(value){
 if(value==null)return null;
 if(!value||typeof value!=='object'||!['historical','needs_check','bounded'].includes(value.state))throw Error('invalid_fact_window');
 if(value.state!=='bounded')return {state:value.state};
 function date(input){
  if(input==null||input==='')return null;
  if(typeof input!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(input)||!Number.isFinite(Date.parse(input)))throw Error('invalid_fact_window');
  return new Date(input).toISOString();
 }
 const from=date(value.from),until=date(value.until);
 if((!from&&!until)||(from&&until&&from>=until))throw Error('invalid_fact_window');
 return {state:'bounded',from,until};
}
export function factStatus(value,now){
 if(!value)return {current:true,next:null};
 if(value.state!=='bounded')return {current:false,next:null};
 const from=Date.parse(value.from),until=Date.parse(value.until);
 if(now<from)return {current:false,next:from};
 if(now>=until)return {current:false,next:null};
 return {current:true,next:Number.isFinite(until)?until:null};
}
