// One navigation definition for the HTTP preview and the DSH iframe.
const destinations=[
 ['/', '记忆树'], ['/workbench', '记录原话'], ['/manage', '整理记忆'], ['/library', '学习与保管'],
 ['/talk', '对话与理解'], ['/agency', '心情与主动安排'], ['/companion', '伙伴与后台'],
 ['/init', '初始身份'], ['/ordinary', '普通对话接入'], ['/dsh', '本轮输入检查'],
];
export function pageShell(html,route){
 const selected=route==='/memory'?'/':route==='/offline'?'/dsh':route;
 const links=destinations.map(([href,title])=>`<a href="${href}"${href===selected?' aria-current="page"':''}>${title}</a>`).join('');
 const rail=`<aside class="rail"><a class="brand" href="/"><span class="rings" aria-hidden="true"></span>鱼的年轮</a><nav aria-label="主要功能">${links}</nav><div class="foot"><p>记住的每件事，<br>都能找到来处。</p><small id="hostMode">DSH 记忆插件 · 本地预览</small></div></aside>`;
 html=html.replace(/<aside class="rail">[\s\S]*?<\/aside>/,rail);
 if(route==='/init')html=html.replace('class="garden workbench-page"','class="garden workbench-page init-page"').replace('<h1>记录原话</h1>','<h1>初始身份</h1>').replace('<details id="initFlow"','<details id="initFlow" open');
 return html.replace(/<script\b/, '<script nonce="__TOKEN__" src="/workspace-ui.js"></script><script');
}
