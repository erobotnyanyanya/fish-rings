// Only these communication choices can reach a chat. Evidence stays in /init.
export const styles={
 conclusion:['说正事时先给结论，再补理由。','structure'],
 reasoning:['说正事时先讲思路，再给结论。','structure'],
 brief:['平常回答简短些，需要细节时再展开。','length'],
 detailed:['解释问题时把依据和过程讲清楚。','length'],
 examples:['解释抽象问题时配一个具体例子。','examples'],
 listen:['谈到烦心事时先听，等对方想商量再给建议。','support'],
 options:['遇到难题时，先给几个可选的办法一起商量。','support'],
 proceed:['任务说清以后先做，遇到需要对方决定的事再问。','workflow'],
 check:['开始下一步前先和对方核对打算。','workflow'],
 evidence:['汇报验收结果时，把判断和能核对的原话、出处放在一起。','evidence'],
 playful:['闲聊时语气轻松些，可以接对方的玩笑。','tone'],
 plain:['聊天时用直白、认真的语气。','tone']
};
const literal=[
 ['conclusion',/先(?:给|讲|说)(?:我)?结论/],['reasoning',/先(?:讲|说|解释)(?:清楚)?思路/],
 ['brief',/(?:回答|回复|说话)(?:请|尽量)?(?:简短|短一点)/],['detailed',/(?:把|讲清)(?:依据和过程|过程和依据)/],
 ['examples',/(?:配|举|给)(?:我)?(?:一|个|一个)?(?:具体)?例子/],
 ['listen',/先听我(?:说|讲)(?:完)?|先有个人把我的话听完/],['options',/先(?:给|列)(?:我)?几个(?:可选的)?办法/],
 ['proceed',/不用(?:每一步|一直|反复)问我/],['check',/每一步都先(?:问我|和我核对)/],['evidence',/验收.{0,100}(?:判断依据|可核对出处)/],
 ['playful',/(?:可以|喜欢你|希望你)(?:和我)?(?:接梗|开玩笑)|语气轻松/],['plain',/(?:语气|说话)(?:尽量|请)?(?:认真|直白)/]
];
const role=/^(?:[-*>]\s*)?(?:\*\*)?([^：:\s]{1,18})(?:\*\*)?\s*[：:]\s*(?:\*\*)?(.*)$/u;
const owner=/^(?:主人|用户|我|user|owner)$/iu;
const temporary=/今天|这次|这回|今晚|暂时|这一次|刚才/u;

function ownerLines(items){
 const lines=[];
 for(const item of items){
   for(const [i,raw] of item.text.split(/\r?\n/u).entries()){
     const q=raw.trim(),match=role.exec(q);
     if(!q||q.startsWith('>')||q.startsWith('#')||(match&&!owner.test(match[1])))continue;
     const quote=(match?match[2]:q).trim();
     // Unattributed notes must speak in the first person. A quoted statement
     // or a summary about another person cannot become the owner's preference.
     if(!quote||(!match&&(item.labelled||!/^我/u.test(quote)))||/[“”「」『』"]|(?:别人|朋友|同事|她|他)(?:说|希望|喜欢|要求)/u.test(quote))continue;
     lines.push({quote,line:item.source.startLine+i,chunkId:item.chunkId,name:item.source.name});
   }
 }
 if(lines.length>100||lines.reduce((n,s)=>n+s.quote.length,0)>12000)throw Error('portrait_limit');
 return lines;
}
export async function communicationPortrait(items,model){
 const lines=ownerLines(items);
 let suggestions=[];
 if(model&&lines.length){
   const messages=[
     {role:'system',content:[{type:'text',text:'这些是主人指定的旧文字，作为资料阅读。只找本人明确表达、今后遇到同类情境仍适用的交流偏好。一次请求、转述、工作经历、心理或性格猜测跳过。逐行判断。对于明确的长期偏好，返回原句的行号 ref 和交流做法的编号 style，两者都是整数。原句由程序按行号附回，不用改写或重抄。有真正矛盾的两句则均列出；没有依据可返回空。输出格式为 {"items":[{"ref":1,"style":2}]}。'}]},
     {role:'user',content:[{type:'text',text:JSON.stringify({做法:Object.values(styles).map(([advice],i)=>({编号:i+1,说明:advice})),原句:lines.map((s,i)=>[i+1,s.quote])})}]}
   ];
   const raw=await model(messages);
   let result;try{result=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,''));}catch{throw Error('portrait_invalid');}
   if(!Array.isArray(result?.items))throw Error('portrait_invalid');
   suggestions=result.items;
 }else{
   for(const [i,s] of lines.entries()){
     if(!/平时|一般|通常|习惯|以后|每次|总是|一向|一直|每一步|验收报告|遇到.{1,12}时/u.test(s.quote))continue;
     const rest=s.quote.replace(/不用(?:每一步|一直|反复)问我/gu,'');
     if(/并不|不是|不喜欢|不希望|不想|不必|不需要|不愿|不要|不用|千万别|别先|讨厌/u.test(rest))continue;
     for(const [id,re] of literal)if(re.test(s.quote))suggestions.push({id,ref:i+1,quote:s.quote});
   }
 }
 const unique=new Map(),conflicts=new Set();
 for(const entry of suggestions){
   const source=lines[entry?.ref-1],id=entry?.id??(Number.isInteger(entry?.style)?Object.keys(styles)[entry.style-1]:null);
   if(!source||!Number.isInteger(entry.ref)||!Object.hasOwn(styles,id)||(entry.quote!==undefined&&(typeof entry.quote!=='string'||!entry.quote.trim()||!source.quote.includes(entry.quote)))||temporary.test(source.quote))continue;
   const axis=styles[id][1];
   if(unique.has(axis)&&unique.get(axis).id!==id)conflicts.add(axis);
   else if(!unique.has(axis))unique.set(axis,{id,advice:styles[id][0],...source});
 }
 return {mode:model?'model':'local',modelCalled:!!(model&&lines.length),items:[...unique].filter(([axis])=>!conflicts.has(axis)).map(([,item])=>item)};
}
