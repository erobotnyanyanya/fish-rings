import {readFileSync} from 'node:fs';

const readPackage=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const rootPackage=readPackage('../../../package.json');
const pluginVersion=rootPackage.name==='dsh-fish-rings'?rootPackage.version:readPackage('../../../integrations/dsh-plugin/package.json').version;
// One navigation definition for the HTTP preview and the DSH iframe.
const sections=[
 ['记下与找回', [['/','记忆树'],['/workbench','记录原话'],['/manage','整理记忆'],['/library','整理与备份']]],
 ['与伙伴相处', [['/talk','对话与理解'],['/agency#panel=diary','鱼的日记'],['/agency#panel=mood','心情'],['/agency#panel=interests','兴趣'],['/agency#panel=plans','主动安排'],['/companion','相处设置']]],
 ['设置与检查', [['/init','伙伴档案'],['/ordinary','聊天里的记忆'],['/dsh','预览聊天内容']]],
];
export function pageShell(html,route){
 const selected=route==='/memory'?'/':route==='/offline'?'/dsh':route==='/agency'?'/agency#panel=mood':route;
 let current='';
 const groups=sections.map(([label,items])=>{
  const links=items.map(([href,title])=>{
   if(href===selected)current=title;
   return `<a href="${href}"${href===selected?' aria-current="page"':''}>${title}</a>`;
  }).join('');
  return `<div class="nav-group" role="group" aria-label="${label}"><span aria-hidden="true">${label}</span><div class="nav-links">${links}</div></div>`;
 }).join('');
 const rail=`<aside class="rail"><a class="brand" href="/"><span class="rings" aria-hidden="true"></span>鱼的年轮</a><button class="nav-toggle" id="navToggle" aria-controls="taskNav" aria-expanded="false">${current} · 切换页面</button><nav id="taskNav" class="task-nav" aria-label="主要功能">${groups}</nav><div class="foot"><small id="hostMode">DSH 记忆插件 · 本地预览</small></div></aside>`;
 html=html.replace(/<aside class="rail">[\s\S]*?<\/aside>/,rail);
 html=html.replace('鱼的年轮</a>','鱼的年轮 <small class="plugin-version">v'+pluginVersion+'</small></a>')
  .replace('<small id="results">','<small class="graph-version" aria-label="插件版本">v'+pluginVersion+'</small><small id="results">');
 if(route==='/init')html=html.replace('class="garden workbench-page"','class="garden workbench-page init-page"').replace('<title>鱼的年轮 · 记录原话</title>','<title>鱼的年轮 · 伙伴档案</title>').replace('<h1>记录原话</h1>','<h1>伙伴档案</h1>').replace('原话逐字保留，整理后的记忆由你确认。','告诉小鲸鱼怎么称呼她，以及你希望你们怎样相处。').replace('<details id="initFlow"','<details id="initFlow" open');
 return html.replace(/<script\b/, '<script nonce="__TOKEN__" src="/workspace-ui.js"></script><script');
}
