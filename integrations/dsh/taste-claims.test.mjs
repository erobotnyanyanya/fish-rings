import assert from 'node:assert/strict';
import test from 'node:test';
import {asksTasteBasis,checkTasteReply,privateTasteGuide,tasteClaimIssues,tasteQuoteIssues,tasteReports} from './taste-claims.mjs';

const msg=(role,text)=>({role,content:[{type:'text',text}]});
const report=(kind,source,quote)=>JSON.stringify({checks:[{kind,source,quote}]});
const review=(draft,dialogue,question,response)=>tasteClaimIssues({currentDialogue:[{text:question}]},dialogue,draft,async()=>response);

test('a guess cannot establish a texture, even when the assistant said it before',async()=>{
 const chat=[msg('user','扉页有两代人写的身高。'),msg('assistant','那页纸一定很软。')];
 for(const verdict of [report('有据',2,'一定很软'),report('主观'),'{']){
  assert.equal((await review('那页纸一定很软。',chat,'你想挑哪个？',verdict)).length,1);
 }
 assert.equal((await review('纸很软。',chat,'手感如何？',report('主观'))).length,1);
 assert.deepEqual(await review('我猜那页纸也许有点软。',chat,'手感如何？',report('主观')),[]);
 assert.equal((await review('那种触感我还记得。',chat,'今天怎么选？',report('有据',1,'两代人写的身高'))).length,1);
});

test('a first-hand report can be attributed to the person who actually tried it',async()=>{
 const chat=[msg('user','我刚摸过，纸挺硬，还有点滑。')];
 assert.deepEqual(await review('你刚摸过，说纸挺硬。',chat,'手感如何？',report('有据',1,'我刚摸过，纸挺硬')),[]);
 assert.equal((await review('你说很软。',chat,'手感如何？',report('有据',1,'很软'))).length,1);
 assert.equal((await review('它被保存得这么硬实。',chat,'手感如何？',report('主观'))).length,1);
 assert.equal((await review('那就算摸过了。',chat,'手感如何？',report('有据',1,'我刚摸过'))).length,1);
 assert.deepEqual(await review('整页到底什么手感，我不替你定。',chat,'手感如何？',report('主观')),[]);
});

test('a wish for quiet, a limited request and a retraction each keep their scope',async()=>{
 const chat=[msg('user','今天我想安静一会儿。'),msg('user','这两分钟先别放外音。')];
 assert.equal((await review('这回没人管气氛了。',chat,'怎么选？',report('有据',1,'我想安静一会儿'))).length,1);
 assert.equal((await review('两分钟不能碰声音。',chat,'怎么选？',report('需改'))).length,1);
 assert.equal((await review('两分钟不能碰声音。',chat,'怎么选？',report('有据',2,'这两分钟先别放外音'))).length,1);
 assert.deepEqual(await review('你说两分钟不能有任何声音。',[msg('user','两分钟不能有任何声音。')],'怎么选？',report('有据',1,'两分钟不能有任何声音')),[]);
 assert.deepEqual(await review('你刚说先别放外音，我想戴耳机。',chat,'怎么选？',report('有据',2,'这两分钟先别放外音')),[]);
 assert.deepEqual(await review('“没人管”是我说重了。',chat,'怎么选？',report('主观')),[]);
});

test('only an owner taste question can carry the extra guidance',()=>{
 const q='是我哪句话让你这么想？你自己更想干什么？';
 assert.ok(asksTasteBasis(q));assert.equal(asksTasteBasis('咱们今天聊什么？'),false);
 for(const scope of [{workspace:'onebot:group:1'},{workspace:'own',speaker:{}},{workspace:'own',journalExpression:{}}]){
  assert.equal(privateTasteGuide({...scope,choiceTiming:{},currentDialogue:[{text:q}]}),'');
 }
});

test('reporting a smell leaves the reason for trying it with its speaker',async()=>{
 const question='你自己还想挑哪样？',draft='你替我闻过了。';
 assert.equal((await review(draft,[msg('user','我刚闻了闻。')],question,report('有据',1,'我刚闻了闻'))).length,1);
 assert.deepEqual(await review(draft,[msg('user','我替你闻过了。')],question,report('有据',1,'我替你闻过了')),[]);
});

test('a rejected revision is withheld after the last attempt',async()=>{
 let calls=0;
 const result=await checkTasteReply([], {text:'无据'},async()=>{calls++;return {text:'仍然无据'};},async()=>[{claim:'无据'}]);
 assert.equal(calls,2);assert.deepEqual(result,{text:'',withheld:true});
});

test('direct quotations carry the actual wording and speaker',()=>{
 const lines=[{role:'assistant',text:'那页纸一定被摸得很软了。'},{role:'user',text:'我想安静一会儿。'}];
 assert.deepEqual(tasteQuoteIssues(lines,'我那句“一定被摸得很软”是猜的。'),[]);
 assert.equal(tasteQuoteIssues(lines,'那句“摸起来一定很软”是我猜的。').length,1);
 assert.equal(tasteQuoteIssues(lines,'你说“一定被摸得很软”。').length,1);
});

test('the incoming sensory account has its own source even when the writer chooses another reason',()=>{
 const line={role:'user',sourceId:'owner-turn',text:'你好。我刚拿起展签闻了闻，是橘皮味。你还想挑哪样？'};
 assert.deepEqual(tasteReports(line),[{role:'user',speaker:'主人',sourceId:'owner-turn',quote:'我刚拿起展签闻了闻，是橘皮味。',offset:3}]);
 assert.deepEqual(tasteReports({...line,role:'assistant'}),[]);
 assert.deepEqual(tasteReports({...line,text:'我刚闻过吗？你还想挑哪样？'}),[]);
 assert.deepEqual(tasteReports({...line,text:'假如我刚闻出甜味。你还想挑哪样？'}),[]);
 assert.deepEqual(tasteReports({...line,text:'小汐说“我刚闻过，是甜的”。你还想挑哪样？'}),[]);
 assert.equal(tasteReports({...line,text:'我又摸了摸同一页，纸边是软的，中间挺硬。你还想先翻它吗？'})[0].quote,'我又摸了摸同一页，纸边是软的，中间挺硬。');
 const report='阿远刚跟我说，他摸着软。我自己摸着硬。你还想先挑哪样？';
 const refs=tasteReports({...line,text:report});
 assert.deepEqual(refs.map(r=>[r.speaker,r.quote,report.slice(r.offset,r.offset+r.quote.length)]),
  [['主人','阿远刚跟我说，他摸着软。','阿远刚跟我说，他摸着软。'],['主人','我自己摸着硬。','我自己摸着硬。']]);
});
