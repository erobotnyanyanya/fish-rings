import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {RUNS} from '../claude-code/product/memory-tree/index.mjs';
import {startWorkbench} from '../claude-code/product/memory-tree/server.mjs';

mkdirSync(RUNS,{recursive:true});
const dir=mkdtempSync(join(RUNS,'memory-publish-ui-'));
const app=await startWorkbench({root:join(dir,'library'),dataHome:dir});
let browser;
try{
 browser=await chromium.launch(process.env.FISH_RINGS_TEST_BROWSER
  ? {executablePath:process.env.FISH_RINGS_TEST_BROWSER} : {channel:'msedge'});
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[],dialogs=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',async dialog=>{dialogs.push(dialog.type());await dialog.accept();});
 const status=text=>page.getByText(text,{exact:true}).waitFor();
 const atVersion=async generation=>{
  const current=(await app.invoke('/api/state',{})).current;
  assert.equal(current?.generation??0,generation);
 };
 const words='合成验收：退潮后去河边看白鹭。';
 await page.goto(app.origin+'/workbench');
 await page.locator('#originalText').fill(words);
 await page.locator('#saveOriginal').click();
 await status('原话已保存。需要整理时，可以接着写一条记忆。');
 await atVersion(0);
 // Merely storing a quotation must not create an unsaved-edit prompt.
 await page.reload();
 await page.getByRole('checkbox',{name:'选作来源：'+words}).check();
 await page.locator('#draftTitle').fill('白鹭等退潮');
 await page.locator('#draftText').fill('等潮水退了再出发。');
 await page.locator('#publish').click();
 await status('已加入记忆树。打开这条记忆就能看到原话。');
 await atVersion(1);
 // An optional draft survives reopening without publishing anything.
 const second='合成验收：带上望远镜。';
 await page.locator('#originalText').fill(second);
 await page.locator('#saveOriginal').click();
 await status('原话已保存。需要整理时，可以接着写一条记忆。');
 await page.locator('#draftTitle').fill('记得带望远镜');
 await page.locator('#draftText').fill('出门前检查背包。');
 await page.locator('#saveDraft').click();
 await status('草稿已保存，下次打开可以接着写。');
 await page.reload();
 await page.waitForFunction(()=>document.querySelector('#draftTitle').value==='记得带望远镜');
 await atVersion(1);
 await page.locator('#draftText').fill('把望远镜放进背包。');
 await page.locator('#publish').click();
 await status('已加入记忆树。打开这条记忆就能看到原话。');
 const saved=await app.invoke('/api/state',{});
 assert.equal(saved.entries.find(x=>x.title==='记得带望远镜').body,'把望远镜放进背包。');
 // Corrected evidence stops publication and keeps the editable draft.
 const stale='合成验收：计划周六出发。';
 await page.locator('#originalText').fill(stale);
 await page.locator('#saveOriginal').click();
 await status('原话已保存。需要整理时，可以接着写一条记忆。');
 await page.locator('#draftTitle').fill('出发日期');
 await page.locator('#draftText').fill('计划周六出发。');
 const old=(await app.invoke('/api/state',{})).originals.items.find(o=>o.text===stale);
 await app.invoke('/api/correct',{originalId:old.eventId,text:'合成验收：改为周日。',operationId:crypto.randomUUID()});
 await page.locator('#publish').click();
 await page.locator('#notice.error').waitFor();
 assert.match(await page.locator('#notice').innerText(),/更正|纠正/);
 assert.equal(await page.locator('#draftText').inputValue(),'计划周六出发。');
 await atVersion(2);
 // Organizing source excerpts uses the same single explicit publication action.
 await page.goto(app.origin+'/manage');
 async function prepare(){
  await page.locator('#sources label').filter({hasText:words}).getByRole('checkbox').check();
  await page.locator('#prepare').click();
  await page.locator('#edit-0-title').waitFor();
 }
 async function publish(generation){
  await page.locator('#publish').click();
  await status(`已加入记忆树，保存在第 ${generation} 版。`);
  await atVersion(generation);
 }
 await prepare();
 await publish(3);
 await prepare();
 await page.locator('#publish').click();
 await status('发现重复记忆。可以移除标出的草稿，也可以选择保留。');
 await status('与已有记忆重复');
 await atVersion(3);
 await page.locator('#edit-0-text').fill('退潮后在河边慢走。');
 await page.getByRole('button',{name:'确认加入记忆树',exact:true}).waitFor();
 assert.equal(await page.locator('[data-duplicate]').count(),0);
 await publish(4);
 await prepare();
 await page.getByRole('button',{name:'先检查来源和重复项'}).click();
 await page.getByRole('button',{name:'保留重复项并加入记忆树'}).waitFor();
 await atVersion(4);
 await page.locator('.review-panel').screenshot({path:join(dir,'duplicate-review.png')});
 await publish(5);
 assert.deepEqual(errors,[]);assert.deepEqual(dialogs,[]);
 console.log('PASS: save only, single-click publish, resume/edit, corrected source, batch publish, duplicate decisions. '+dir);
}finally{
 await browser?.close();
 await app.close();
}
