// The timing belongs to the owner's reply. A later willingness to listen
// does not change what a previous acknowledgment meant.
const first='(?:头一[回次]|第一[回次句]|第一次开口时|最初|最早|一开始|起初|最开始|前一[回次]|头一句)';
const second='(?:第二[次回句])';
const last='(?:最后(?:一[回次句])?)';
const later='(?:后来(?:那一?[次回])?|后(?:一|面那一?)[回次]|再提起来(?:的时候)?)';
const initial=new RegExp(first,'u'),next=new RegExp(second,'u'),final=new RegExp(last,'u'),after=new RegExp(later,'u');
export function replyRound(q){
 const early=initial.test(q),late=next.test(q)||final.test(q)||after.test(q);
 if(early&&late||/(?:前后|那|这)?两[次回句](?:的.{0,6})?(?:分别|各|有什么区别|有啥不同)|(?:分开|分别).{0,8}两[次回句]/u.test(q))return 'both';
 return early?'first':next.test(q)?'second':final.test(q)?'last':after.test(q)?'later':null;
}
export function asksOwnReply(q){
 if(/[“「"]|假如|如果|以后我要|(?:她|他)怎么回/u.test(q))return false;
 if(!replyRound(q)&&!/当时|记得|先前|那时|那会儿|那回/u.test(q))return false;
 const body=q.replace(new RegExp([first,second,last,later].join('|'),'gu'),'');
 return /我.{0,18}(?:怎么.{0,2}(?:接|答|回)|(?:回|答|接).{0,8}(?:什么|哪句|啥|区别|不同)|(?:反应|答话|回复).{0,5}(?:分别|各|有何|什么|一样|区别))/u.test(body);
}
export function roundChoice(q){
 const m=/^(?:我(?:是|想)?(?:问|指)(?:的)?(?:是)?|就)?(头一[回次]|第一[回次]|前一[回次]|后一次|后来那[次回]|第二[次回]|最后一[回次])[。！! ]*$/u.exec(q.trim());
 return m?replyRound(m[1]):null;
}
export function asksWhichRound(s){
 if(!/[？?]$/u.test(s.trim()))return false;
 const q=s.trim().slice(0,-1).replace(/您/u,'你').replace(/你刚才(?=问|指|说)/u,'你');
 return /^(?:(?:请问|那|主人)[，,]?)?(?:你)?(?:是)?(?:想(?:问|知道)|说|问|指)(?:的)?(?:是)?(?:我|你)?(?:刚才|当时)?(?:哪一?[回次]|哪个时候)(?:的)?(?:回(?:答|应|复)|答(?:话|复)|反应|说的话)?(?:呢|呀|啊|吗)?$/u.test(q)||
  /^(?:请问[，,]?)?哪一?[次回](?:的)?(?:回复|回应|答话|回答)(?:呢|呀)?$/u.test(q)||
  /^(?:你)?(?:是)?(?:想问|问|指|说)(?:的)?(?:是)?(?:头一[次回]|第一[次回]|最初那次)(?:的答话)?[，,]?还是(?:后(?:来那|一)[次回]|第二[次回])(?:的答话)?(?:呢|呀|吗)?$/u.test(q);
}
const tag=new RegExp('^(你|主人|我)?('+[first,second,last,later].join('|')+')(?:的(?:时候|答话))?[，,]?','u');
export const startsRound=s=>tag.test(s);
export function scopedWords(text,period,requireTime,implyOwner=true){
 const m=tag.exec(text);
 if(!m)return requireTime?null:text;
 const early=initial.test(m[2]);
 if(!period||(period==='first')!==early)return null;
 if(period==='second'&&final.test(m[2])||period==='last'&&next.test(m[2]))return null;
 let rest=text.slice(m[0].length).replace(/^才(?=说|答应|可以)/u,'');
 // Without an explicit speaker the historical question supplies “you”.
 if(m[1])rest=m[1]+rest;
 else if(implyOwner&&!/的(?:人)?是(?:你|我|您|主人)$/u.test(rest)&&/^(?:只|才|就|说|回我|愿意|答应|可以|能)/u.test(rest))rest='你'+rest;
 return rest;
}
