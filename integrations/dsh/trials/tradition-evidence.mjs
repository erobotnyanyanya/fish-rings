import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

export function verifyPreparedTrial(call){
 const body=m=>m.content.map(c=>c.text).join('\n');
 assert.ok(call.result.dispatched&&call.result.ok);
 const system=call.request.messages.filter(m=>m.role==='system').map(body).join('\n\n');
 const messages=call.request.messages.flatMap((m,i)=>m.role==='system'?[]:[m.role==='assistant'
  ?{id:call.request.attemptId+':history:'+i,role:m.role,content:m.content,source:{kind:'model',provider:'fish-rings-imported-history',model:'unspecified'}}:m]);
 assert.equal(createHash('sha256').update(JSON.stringify({route:call.result.route,system,messages,tools:[]})).digest('hex'),call.result.requestSha256);
}

export async function openTraditionEvidence(browser,{preview,reply,receiptId,source,out}){
 const page=await browser.newPage({viewport:{width:1100,height:900}});
 await page.goto(preview+'/ordinary');await page.locator('#history button').first().click();
 await page.getByText(reply,{exact:true}).first().waitFor();
 const button=page.getByRole('button',{name:'核对这次回答的两边原话'});
 const [result]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/ordinary/tradition-source')),button.click()]);
 assert.ok(result.ok());assert.deepEqual(result.request().postDataJSON(),{id:receiptId});
 const opened=await result.json();assert.deepEqual(opened,source);
 for(const quote of [opened.owner.quote,opened.choice.quote])await button.locator('..').getByText(quote,{exact:true}).waitFor();
 await button.locator('..').screenshot({path:join(out,'sources.png')});
 return opened;
}
