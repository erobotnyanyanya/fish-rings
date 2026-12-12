export const markers={resolved:['没有误会了','误会解开了','已经和好','我接受道歉','已经说清楚'],paused:['先别提','晚点再谈','先不聊','先放一放','先缓缓'],invited:['现在可以聊','我想接着谈','咱们再说说','我愿意继续谈'],open:['我有意见','我有点介意','我很介意','我觉得被误解','我们有误会','有点误会','我很生气']};

export function personalStatement(line: string){
 if(typeof line!=='string'||line.length>800||/[?？“「"<>]|如果|假如|要是|除非|听说|转述|代.{0,3}说/u.test(line))return null;
 const words=line.trim();
 let named=words.match(/^(?:关于|说到|对于|因为|就)([^，。！：,:]{1,35}?)(?:这件事|那件事|的问题|这事|那事)?[，,：:]\s*(.+)$/u);
 if(!named){
  const plain=words.match(/^([^，。！：,:]{1,35}?)(?:这件事|那件事|这事|那事|的时候)?[，,：:]\s*((?:我|咱们|咱俩|已经|误会|现在可以聊|先别提).+)$/u);
  if(plain&&!/^(?:我|你|他|她|咱|已经|先别提)|说|转告|告诉|表示|提到|觉得|听到|听见/u.test(plain[1]))named=plain;
 }
 return {topic:named?.[1]?.trim(),words:(named?.[2]??line).trim()};
}
export function relationStep(line: string){
 const statement=personalStatement(line);
 if(!statement)return null;
 // Match what the speaker asserts, not a word embedded in a denial or report.
 for(const [step,phrases] of Object.entries(markers)){
  for(const phrase of phrases){
   if(!statement.words.startsWith(phrase))continue;
   const rest=statement.words.slice(phrase.length);
   if(!/^(?:了)?(?:[。，,！!；;\s]|$)/u.test(rest)&&!(step==='paused'&&/^(?:这个|这件事|那个|那件事)[了吧。！!，,\s]*$/u.test(rest)))continue;
   if(/才怪|这只是.{0,4}假设|我收回(?:这句|刚才)/u.test(rest))continue;
   return {step,topic:statement.topic};
  }
 }
 return null;
}
