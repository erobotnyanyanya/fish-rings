// A browsing aid for old exports whose saved topic only names the source.
import {catalogSection} from '../../../dist/plugin/claude-code/product/memory-tree/memory-lenses.js';
const rules=[
 ['项目与工具','记忆与助手',/记忆系统|记忆树|记忆插件|鱼的年轮|\b(?:letta|memfs|fish-memory)\b/gi],
 ['项目与工具','模型与推理',/思维链|大模型|模型推理|模型部署|推理速度|本地模型|\b(?:deepseek|gemini|claude|gpt|llama)\b/gi],
 ['项目与工具','软件开发',/编译|代码仓库|拉取请求|插件开发|调试器|版本控制|\b(?:github|python|javascript|typescript|git)\b/gi],
 ['设备与环境','服务器与系统',/服务器|系统盘|虚拟机|操作系统|磁盘阵列|\b(?:linux|windows|ubuntu|raid|engcore)\b/gi],
 ['设备与环境','硬件与电路',/主板|显卡|电路|芯片|处理器|焊接|硬件|\b(?:fpga|pcie|cpu|gpu|pcb)\b/gi],
 ['设备与环境','网络与连接',/路由器|交换机|网线|网络连接|局域网|\b(?:tailscale|ssh|wifi|http|vpn)\b/gi],
 ['兴趣与日常','音乐与节奏',/音乐|歌曲|音游|节奏游戏|谱面|曲目|\b(?:bemani|iidx|sound voltex|sdvx)\b/gi],
 ['兴趣与日常','游戏',/游戏|玩家|打游戏|通关|副本掉落|游戏机|街机|主机游戏/g],
 ['兴趣与日常','影像与创作',/摄影|拍照|相机|镜头|绘画|插画|动画片|剪辑/g],
 ['兴趣与日常','饮食与作息',/吃饭|晚饭|早餐|午饭|熬夜|睡觉|睡眠|失眠|睡着|食谱|烹饪/g],
 ['兴趣与日常','出行与安排',/出门|出差|旅行|行程|车票|高铁|上班|通勤/g],
 ['相处与表达','用词与称呼',/黑话|外号|绰号|昵称|称呼|用词习惯|口头禅/g],
 ['相处与表达','沟通方式',/回复方式|语气|说话方式|回应方式|交流方式|开玩笑|打招呼/g],
 ['相处与表达','感受与陪伴',/陪伴|安慰|心情|难过|焦虑|开心|伤心|心疼|委屈|沮丧/g]
];
export function browseGroup(entry){
 const topic=entry.topic||'未分类',parts=topic.split('/');
 if(entry.identityProfile)return {family:'身份',name:'伙伴身份',method:'保存的分类'};
 const section=catalogSection(entry);
 if(section!=='其他已存主题')return {family:section,name:parts.at(-1),method:'保存的分类'};
 if(!/^(fish-memory|xingxi)(\/|$)/i.test(topic)&&topic!=='未分类'&&topic!=='待分类')return {family:parts.length>1?parts.slice(0,-1).join(' / '):'已保存主题',name:parts.at(-1),method:'保存的分类'};
 const title=entry.title||'',body=entry.status==='ready'?(entry.body||'').slice(0,1800):'';
 let best=null,score=0,tied=false;
 for(const [family,name,pattern] of rules){
  const hits=new Set([...body.matchAll(pattern)].map(m=>m[0].toLowerCase())),titles=new Set([...title.matchAll(pattern)].map(m=>m[0].toLowerCase()));
  const points=hits.size+2*titles.size;if(points>score){score=points;tied=false;best={family,name,method:'按原文用词浏览'};}
  else if(points>0&&points===score)tied=true;
 }
 if(best&&!tied)return best;
 const origin=parts.at(-1),labels={owner:'主人私聊',qq:'群内交流',emotion:'感受记录'};
 return {family:'待细分',name:labels[origin]??origin,method:'沿用来源分类'};
}
export const groupKey=g=>JSON.stringify([g.family,g.name]);
