// Amounts are integer millionths of one currency unit. Never mix currencies.
const integer = x => Number.isSafeInteger(x) && x >= 0;
const name = x => typeof x === 'string' && x.length > 0 && x.length <= 160;
const currencyCode = x => typeof x === 'string' && /^[A-Z]{3}$/.test(x);
function dayKey(time) { return new Date(time + 8 * 3600000).toISOString().slice(0,10); }
export function modelBilling(db, clock = Date.now) {
 db.exec(`CREATE TABLE IF NOT EXISTS bill_rates(provider TEXT,model TEXT,currency TEXT,input INTEGER,output INTEGER,maxinput INTEGER,PRIMARY KEY(provider,model));
 CREATE TABLE IF NOT EXISTS bill_caps(currency TEXT PRIMARY KEY,cap INTEGER);
 CREATE TABLE IF NOT EXISTS bill_calls(id TEXT PRIMARY KEY,provider TEXT,model TEXT,currency TEXT,day TEXT,reserved INTEGER,estimated INTEGER,actual INTEGER,revision INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS bill_units(id TEXT PRIMARY KEY,input_rate INTEGER,output_rate INTEGER,input_tokens INTEGER,output_tokens INTEGER);
 CREATE INDEX IF NOT EXISTS bill_day ON bill_calls(currency,day)`);
 const call = id => db.prepare('SELECT * FROM bill_calls WHERE id=?').get(id);
 function configure({provider,model,currency,input,output,maxInput,cap,confirm}) {
  if(confirm!==true || !name(provider)||!name(model)||!currencyCode(currency)||![input,output,maxInput,cap].every(integer)||maxInput<1) throw Error('billing_invalid');
  db.transaction(()=>{
   db.prepare('INSERT OR REPLACE INTO bill_rates VALUES(?,?,?,?,?,?)').run(provider,model,currency,input,output,maxInput);
   db.prepare('INSERT OR REPLACE INTO bill_caps VALUES(?,?)').run(currency,cap);
  }).immediate();
 }
 const total=(day,currency)=>db.prepare('SELECT coalesce(sum(coalesce(actual,reserved)),0) AS n FROM bill_calls WHERE day=? AND currency=?').get(day,currency).n;
 const price=(n,m,rate)=>{const amount=(BigInt(n)*BigInt(rate.input)+BigInt(m)*BigInt(rate.output)+999999n)/1000000n;if(amount>BigInt(Number.MAX_SAFE_INTEGER))throw Error('billing_invalid');return Number(amount);};
 const reserve=db.transaction(({attemptId,provider,model,maxTokens,messages=[]})=>{
  if(!name(attemptId)||!name(provider)||!name(model)||!integer(maxTokens))throw Error('billing_invalid');
  if(call(attemptId))throw Error('billing_attempt_pending');
  const rate=db.prepare('SELECT * FROM bill_rates WHERE provider=? AND model=?').get(provider,model);
  if(!rate){
   if(db.prepare('SELECT 1 FROM bill_caps LIMIT 1').get())throw Error('billing_rate_missing');
   db.prepare("INSERT INTO bill_calls(id,provider,model,currency,day,reserved) VALUES(?,?,?,'',?,0)").run(attemptId,provider,model,dayKey(clock()));
   return null;
  }
  const inputBound=Buffer.byteLength(JSON.stringify(messages),'utf8')+128*(messages.length+1);
  if(inputBound>rate.maxinput)throw Error('billing_input_limit');
  const day=dayKey(clock()), upper=price(rate.maxinput,maxTokens,rate);
  if(upper>db.prepare('SELECT cap FROM bill_caps WHERE currency=?').get(rate.currency).cap-total(day,rate.currency))throw Error('billing_limit');
  db.prepare('INSERT INTO bill_calls(id,provider,model,currency,day,reserved) VALUES(?,?,?,?,?,?)').run(attemptId,provider,model,rate.currency,day,upper);
  db.prepare('INSERT INTO bill_units(id,input_rate,output_rate) VALUES(?,?,?)').run(attemptId,rate.input,rate.output);
  return rate;
 });
 function reconcile({id,provider,currency,amount,revision,confirm}){
  if(confirm!==true||!currencyCode(currency)||!integer(amount)||!integer(revision)||revision<1)throw Error('billing_invalid');
  return db.transaction(()=>{const row=call(id);
   if(!row||row.provider!==provider||(row.currency&&row.currency!==currency)||revision<row.revision||(revision===row.revision&&amount!==row.actual))throw Error('billing_receipt_conflict');
   db.prepare('UPDATE bill_calls SET actual=?,revision=?,currency=? WHERE id=?').run(amount,revision,currency,id);return call(id);
  }).immediate();
 }
 function observe(id,receipt){
  const row=call(id);if(!row)return;
  const u=receipt?.usage??receipt?.result?.usage;
  if(u){
   const i=u.inputTokens??u.prompt_tokens,o=u.outputTokens??u.completion_tokens;
   db.prepare('INSERT INTO bill_units(id,input_tokens,output_tokens) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET input_tokens=coalesce(excluded.input_tokens,input_tokens),output_tokens=coalesce(excluded.output_tokens,output_tokens)').run(id,integer(i)?i:null,integer(o)?o:null);
   const units=db.prepare('SELECT * FROM bill_units WHERE id=?').get(id);
   if([units.input_rate,units.output_rate,units.input_tokens,units.output_tokens].every(integer))db.prepare('UPDATE bill_calls SET estimated=? WHERE id=?').run(price(units.input_tokens,units.output_tokens,{input:units.input_rate,output:units.output_rate}),id);
  }
  const charge=u?.charge;
  if(row.revision===0&&charge&&currencyCode(charge.currency)&&integer(charge.amountMicros)&&(!row.currency||row.currency===charge.currency))
   reconcile({id,provider:row.provider,currency:charge.currency,amount:charge.amountMicros,revision:1,confirm:true});
  else if(receipt?.dispatched===false)db.prepare('UPDATE bill_calls SET reserved=0 WHERE id=? AND actual IS NULL').run(id);
 }
 async function dispatch(request,send){
  reserve.immediate(request);const receipt=await send(request);observe(request.attemptId,receipt);return receipt;
 }
 const shown=n=>n==null?'—':String(n/1e6);
 function line(c){return c.day+' · '+c.provider+' / '+c.model+' · 预留 '+shown(c.reserved)+' · 估价 '+shown(c.estimated)+' · '+(c.actual==null?'未核销':'实付 '+shown(c.actual))+' '+(c.currency||'未定币种');}
 function state(){const day=dayKey(clock()),calls=db.prepare('SELECT c.*,u.input_tokens,u.output_tokens FROM bill_calls c LEFT JOIN bill_units u USING(id) ORDER BY c.rowid DESC LIMIT 100').all();return {day,rates:db.prepare('SELECT * FROM bill_rates').all(),limits:db.prepare('SELECT * FROM bill_caps').all().map(r=>({...r,committed:total(day,r.currency)})),calls,lines:calls.map(line)};}
 return {configure,reconcile,dispatch,observe,state};
}
