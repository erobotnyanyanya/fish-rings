---
name: "鱼的年轮"
description: "深蓝色记忆界面，让每件记住的事都有可核对的来处。"
colors:
  bg: "#0b1730"
  panel: "#12233e"
  line: "#314b70"
  muted: "#adc0dd"
  text: "#eaf2ff"
  mint: "#91bfff"
  gold: "#e5c58a"
  soft: "#203b61"
  button-bg: "#172c49"
  button-primary-bg: "#3468c4"
  button-hover-bg: "#29486f"
  button-selected-bg: "#2b4b77"
  input-bg: "#102039"
  nav-current-bg: "#243f66"
  canvas-bg: "#0c1b32"
  focus: "#b1d2ff"
  white: "#fff"
  host-edge: "#1b1b1b"
  hosted-nav-current-bg: "#20344e"
  hosted-nav-text: "#b3c2d6"
  relation-canvas-center: "#122239"
  relation-canvas-edge: "#090f19"
  relation-group-bg: "#101a2a"
  relation-group-line: "#344254"
  relation-group-label: "#b9cadd"
  relation-memory: "#b9cee4"
  relation-identity: "#e6bd77"
  relation-muted-node: "#8da3bb"
  relation-label: "#c9d9ed"
  relation-edge: "#9bb4d2"
  relation-focus: "#80b6ff"
  relation-label-outline: "#101b2b"
  diff-add-bg: "#153b37"
  diff-add-text: "#c2ecd7"
  diff-remove-bg: "#402a36"
  diff-remove-text: "#ffd4df"
typography:
  headline:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "27px"
    fontWeight: 650
    letterSpacing: "0"
  title:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "16px"
    fontWeight: 600
  reading-title:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "21px"
    fontWeight: 600
    lineHeight: 1.6
  body:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "15px"
    lineHeight: 1.8
  reading-body:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "14px"
    lineHeight: 1.95
  label:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "13px"
  button:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "14px"
  node-label:
    fontFamily: "'Microsoft YaHei UI','Segoe UI',sans-serif"
    fontSize: "13px"
  workbench-headline:
    fontFamily: "'Segoe UI Variable Text','Microsoft YaHei UI','PingFang SC',sans-serif"
    fontSize: "23px"
    fontWeight: 650
  change-code:
    fontFamily: "Consolas,'Microsoft YaHei UI',monospace"
    fontSize: "12px"
    lineHeight: 1.85
rounded:
  flat: "0"
  button: "8px"
  field: "9px"
  node: "10px"
  canvas: "12px"
  ring: "50%"
spacing:
  compact: "6px"
  control-gap: "8px"
  inline: "12px"
  section: "16px"
  canvas: "18px"
  reading: "24px"
components:
  button-default:
    backgroundColor: "{colors.button-bg}"
    textColor: "{colors.text}"
    typography: "{typography.button}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
  button-primary:
    backgroundColor: "{colors.button-primary-bg}"
    textColor: "{colors.white}"
    typography: "{typography.button}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
  button-hover:
    backgroundColor: "{colors.button-hover-bg}"
  button-selected:
    backgroundColor: "{colors.button-selected-bg}"
    rounded: "{rounded.button}"
    padding: "10px 14px"
  input-search:
    backgroundColor: "{colors.input-bg}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.field}"
    padding: "12px"
    height: "46px"
  nav-item:
    textColor: "{colors.muted}"
    rounded: "{rounded.field}"
    padding: "12px 10px"
  nav-current:
    backgroundColor: "{colors.nav-current-bg}"
    rounded: "{rounded.field}"
    padding: "12px 10px"
  chip-source:
    textColor: "{colors.gold}"
    padding: "0"
  memory-row:
    backgroundColor: "transparent"
    textColor: "{colors.text}"
    rounded: "{rounded.flat}"
    padding: "18px 8px"
  tree-canvas:
    backgroundColor: "{colors.canvas-bg}"
    rounded: "{rounded.canvas}"
    height: "520px"
  hosted-nav-current:
    backgroundColor: "{colors.hosted-nav-current-bg}"
    textColor: "{colors.hosted-nav-text}"
    rounded: "{rounded.field}"
    padding: "9px 10px"
  relation-canvas:
    backgroundColor: "{colors.relation-canvas-edge}"
    rounded: "{rounded.button}"
  relation-label:
    textColor: "{colors.relation-label}"
    typography: "{typography.node-label}"
  diff-add:
    backgroundColor: "{colors.diff-add-bg}"
    textColor: "{colors.diff-add-text}"
    typography: "{typography.change-code}"
    padding: "3px 8px"
  diff-remove:
    backgroundColor: "{colors.diff-remove-bg}"
    textColor: "{colors.diff-remove-text}"
    typography: "{typography.change-code}"
    padding: "3px 8px"
---

# Design System: 鱼的年轮

## Overview

**Creative North Star: "鱼的年轮"**

深蓝是用户已确认的品牌底色，也承接与 DeepSeek 的关联。年轮、枝条和有出处的记忆沿用产品已有名称与实现；这里没有新增品牌命名。界面使用中文系统字体和直白的动作词，帮助不熟悉电脑操作的人辨认入口、状态和结果。

这是一份从当前本地源码提取并按 P0-21 授权范围合并的设计记录。以 `visual.css`、`memory-garden.css`、`workbench-layout.css` 的层叠结果及 `page-shell.mjs` 为依据，结合记忆页的 HTML、关系图、阅读与差异实现。九个主要入口共用导航定义和表单基样式；各页仍保留自己的任务布局。已有基础令牌继续保留，新增关系图令牌记录实际使用值，并不要求旧组件改用新图形配色。页面策略见 [记忆插件界面](docs/MEMORY-SURFACE-P0-09.md) 与 [当前记忆页 brief](.impeccable/surfaces/claude-code-product-memory-tree-memory-html.md)。

早期文档只做源码提取，当时图形浏览器 origin 未获自动批准，没有渲染验收结论；此为历史记录。2026-11-18 的 P0-21 R7 私有截图保留在 `../local-evidence/P0-21-20261118/ui/R7/`，作为选中可读性修正前的阶段证据。R8 同尺寸复拍保存在相邻 `R8/`：`user-1280.png`（1280×720）、`desktop.png`（1600×1000）、`mobile.png`（420×900），另有内容、单条历史、移动历史与拖动状态图。截图留在私有证据目录，本次没有新增交付用栅格图片。

`../local-evidence/P0-21-20261118/ui/FINISH-VERDICT-R8.md` 的结论为 `ship`，仅覆盖 F1 选中时图形上下文可读、F2 拖动／平移／减少动态证据、F3 设计记录同步这三项修正。原生 Chrome 的 DSH 插件 iframe 中，`R8/DRAG-RECEIPT.json` 记录节点被拖离锚点后收敛、平移保留选择、“适合窗口”精确恢复视口；`R8/REDUCED-MOTION-VERIFIED.json` 在实际 iframe 上确认计算样式为 `transition: none`，原生拖动同步收敛，释放后及随后各节点位置一致，选择保留且媒体覆盖已重置。后者取代初次顶层模拟未生效的记录及前一回执中的减少动态部分。这是限定环境和三项问题的验收，不是整页重新评审、Letta 全功能对等认证、跨浏览器／设备／大数据量动态保证或 ENGCORE 部署验收。

**Key Characteristics:**

- 深蓝底色、浅蓝操作提示，来源信息用暖金强调。
- 通过细分隔线与明度差组织层次，当前实现不使用投影。
- 中文名称、明确文字状态、图形与列表并存。
- 动效短暂且由操作触发，尊重减少动态效果偏好。
- 宿主内横向导航与深色过渡边缘统一入口，关系图、当前原话与真实版本变化在同一工作区核对。

## Colors

颜色以海底深蓝为基础，浅蓝帮助定位可操作内容，暖金提醒用户核对来处。前置区保留现有 CSS 变量名；历史名称 `mint` 当前实际是浅蓝，不能按变量名改回薄荷绿。

### Primary

- **记忆浅蓝（mint）**：链接、操作提示及关联的浅蓝强调；与深蓝底形成易辨认的前景。
- **操作蓝（button-primary-bg）**：主要动作的实色填充。
- **交互蓝（button-hover-bg / button-selected-bg）**：分别表示悬停和选中；选中同时保留文字与可访问状态。
- **焦点浅蓝（focus）**：键盘焦点轮廓，不能用悬停状态替代。

### Secondary

- **来源金（gold）**：原话标记、来源关联线及部分文字状态。颜色本身不等同于“正确”或“成功”，必须结合标签阅读。
- **关系图身份金（relation-identity）**：关系图中的身份节点和当前关联线使用此局部强调色；图例与“伙伴身份”分组明确其含义，不替换基础来源金。

### Neutral

- **海底蓝（bg）**：页面背景。
- **面板蓝（panel）**、**柔和蓝（soft）**：现有主题变量中的容器与柔和色层；当前树页面不要求每处都使用。
- **线条蓝（line）**：功能区之间的边界和列表分隔。
- **正文白（text）**、**次级蓝灰（muted）**：分别承载主要信息和辅助说明。
- **控件底色（button-bg / input-bg）**、**画布深蓝（canvas-bg）**：以轻微明度差区分可操作区域和绘图区。
- **当前导航蓝（nav-current-bg）**：当前页面入口的背景。白色（white）用于主要按钮文字。
- **宿主边缘与当前导航（host-edge / hosted-nav-current-bg / hosted-nav-text）**：嵌入 DSH 时从深灰边缘过渡到深蓝，当前入口保留独立底色。
- **关系图色层（relation-canvas-* / relation-group-*）**：画布中心与边缘的明度变化、低填充矩形和细边框区分主题分组。
- **关系图前景（relation-memory / relation-muted-node / relation-label / relation-edge / relation-focus）**：经历节点、非当前节点、标签、真实关联和选中环分别有明确颜色；标签描边（relation-label-outline）帮助跨线阅读。
- **变化对照（diff-add-* / diff-remove-*）**：新增与移除使用各自底色和文字色，同时保留正负号、行号与数量说明。

R8 的关系图不再把非关联节点整体降到早期的 0.32 透明度：节点组保持不透明，使用较柔和的节点与文字色区分层次。来源线默认透明度为 0.7，非当前关联为 0.55，当前关联为 0.9；不能把弱化状态当成隐藏内容。

**The 文字与形状共同说明 Rule.** 颜色需要与文字、线型、边框或可访问状态共同表达含义；不能把来源关系和选中状态仅交给颜色。

## Typography

**Body Font:** 使用前置区的中文系统字体栈。无需下载字体，实际呈现取决于宿主系统安装的字体。

**Label Font:** 操作说明沿用正文系统字体；SVG 节点使用独立的中文系统字体栈。当前界面没有单独的展示字体或大号装饰文字层级。

- **Headline**：页面标题；窄屏规则调整为较小字号（25px）。
- **Title**：主题目录和功能区域标题。
- **Reading title / Reading body**：详情标题和原话正文，使用更宽松的行距供核对。
- **Body**：页面普通段落的基准。前置区的行距来自基础段落规则，并非所有元素的全局行高。
- **Label**：辅助状态与选项文字；树上的计数和画布辅助文案还有更小的局部尺寸，不上升为通用正文规范。
- **Button**：常规操作按钮；主要按钮的字重更高（650）。图形控制和视图切换使用局部小字号（12px）。
- **Workbench headline / Change code**：记忆工作台标题使用较紧凑的局部层级，逐行变化使用等宽字体与中文回退。基础标题令牌继续供其他页面使用。

正文按源内容保留换行，长内容允许折行。树节点超过当前标签上限时显示省略号，完整名称保留在 SVG 标题与可访问名称中；详情仍需承载完整内容。关系图按实际缩放补偿标签字号；总览比例小于 0.65 时，普通节点标题隐藏，悬停、键盘焦点和选中标题仍显示。主题标题与图例不随这条总览规则隐藏；总览隐藏标签不等于隐藏节点或原话。

**The 中文操作词 Rule.** 面向使用者的入口说清楚动作，例如“找回记忆”“放大”“适合窗口”；内部实现名不充当操作名称。

## Layout

DSH 保留自己的外层侧栏，插件内导航横向排列并可滚动。九个主要入口复用这个宿主布局；独立 HTTP 预览仍保留基础侧栏与其响应式规则，不能将嵌入态截图推断为全部运行方式。

当前记忆工作台把可折叠主题筛选放在画布上方，活动日历与阅读区在另一栏。以下断点均指插件文档的 CSS 视口，不是包含 DSH 侧栏的整窗宽度。

- 宿主导航在不超过 999px 时，品牌与横向入口分行；主区域内距为（20px 16px）。宽于此值时品牌与入口同排，主区域基础内距（24px）；记忆页顶部另收紧到（14px）。
- 记忆工作台宽于 900px 时使用画布列（最小 360px）与阅读列（最小 440px），两列比例（1 : 1.1）。至少 1600px 时，列最小值分别提高到（450px / 530px）。
- 不超过 900px 时画布与阅读区上下排列，关系图高度（480px）。不超过 500px 时，版本列表与差异详情再上下排列；此前的树图（420px）规则被后续关系图（480px）规则覆盖。
- 桌面关系图使用 `clamp(330px, calc(100vh - 310px), 690px)`。阅读内容、版本列表与变化详情各自允许滚动，变化详情最大高度为 `calc(100vh - 370px)`；窄屏取消这个高度上限。宽于 900px 且高度不超过 800px 时进一步压缩页首与活动区留白。
- 搜索栏在不超过 800px 时换行，输入独占一行。关系图、目录树和列表在所有尺寸均可选择；当前默认是关系图，窄屏不再自动切到列表。
- 原话工作台与初始身份表单在不超过 950px 时从双列变为单列；不超过 550px 时搜索栏换行，身份操作按钮占满可用宽度。此规则属于这些表单页面。

既有基础令牌和断点保留作其他页面与目录树的来源记录。早期三列布局（1200px / 1650px）及 P0-20 的“600px 以下默认列表”已经被本页后续规则覆盖，不再描述为当前记忆页布局。目录树当前使用紧凑横向间隔（180px）、叶节点纵向间隔（66px）及命中矩形（190px × 50px）；关系图使用独立分组算法，不能用树图尺寸推断它的空间布局。

间距前置区只提取已有的重复节奏；组件专属内距保留在对应组件条目。R7 保留阶段观察，R8 同样覆盖三个窗口尺寸并完成 F1–F3 的限定复核；这不扩展为任意长中文、缩放命中范围或所有动态状态的全面验收。

## Elevation & Depth

当前记忆树界面不使用 `box-shadow`。深度由相邻深蓝色块、细边框、分隔线和节点的圆环建立；阅读栏与列表保持平面。树上的根节点用同心细环呼应年轮，选中和键盘焦点则以底色与轮廓加强识别。宿主内页面边缘从深灰渐变到阅读蓝，关系图内部使用低对比的径向色层；这些渐变负责衔接空间，不表示状态或可信度。

**The 平面层次 Rule.** 延续已实现的色层和细线来组织层次；没有新的设计决定时，不额外为每个区域添加悬浮投影。

## Shapes

按钮采用温和圆角，输入框保留基础样式的略大圆角；基础树画布再放宽一级，关系图使用与按钮相同的圆角。列表行保持直边，使用底部分隔线，不把每一条记忆包成独立圆角卡片。目录树节点是小圆点，根节点配同心圆环；命中区域使用带圆角的矩形。关系图用小圆角矩形（4px）表示分组，圆形节点表示记忆，独立外环表示选择与键盘焦点；命中圆随缩放补偿，不等于可见节点尺寸。

具体圆角值由前置区负责。边框通常为细线（1px）；节点和焦点使用其组件自己的描边。禁止将这里的“无投影”和“列表直边”误推广为尚未设计的弹窗等全部页面类型。

## Components

### Buttons

常规按钮保持可辨认的深蓝填充和细边框。主要按钮使用操作蓝和白色文字；基础高度通过最小值约束（40px），而非固定高度。视图切换与画布控制为较紧凑的局部控件（最小高度 34px）。

悬停改变底色；选中通过 `aria-pressed` 对应背景和边框；禁用仍保留基础样式的半透明（0.5）。焦点轮廓为外移的细线（2px，外移 4px）。普通按钮和链接的颜色变化继承基础过渡（140ms）。

### Inputs / Fields

九个主要入口共用深色输入底、中文系统字体、细描边与焦点轮廓；文本框、下拉框、文件选择和复选框延续同一套色彩。原话工作台样式文件只补任务布局。基础搜索高度保留在前置区；记忆页局部声明高度（40px），仍受基础最小高度（44px）约束。输入的占位文字不能替代独立标签，光标为记忆浅蓝，长文本允许折行。日期选择在桌面也保留（40px）高度，窄屏最小高度为（44px）。共享样式不等于所有表单状态都已完成实际核验。

### Navigation

导航用中文短语表示功能，当前入口具有背景高亮和 `aria-current="page"`。`page-shell.mjs` 为记忆树、整理记忆、心情与主动安排、伙伴与后台、对话与理解、初始身份、记录原话、普通对话接入和本轮输入检查提供同一组入口。嵌入 DSH 时导航始终横向滚动，入口不因宽度变窄而消失；品牌可在窄视口独占一行。宿主态入口使用局部文字色与当前底色，保留下划线悬停和可见键盘焦点。独立预览的基础侧栏仍受原响应式规则控制。

### Chips / Tags

阅读栏“原话可核对”是轻量文字标记，使用来源金，没有实体胶囊背景。记忆列表标签沿用该色彩语义。它们不能单独证明内容已经验证，仍以详情中的实际来源为准。

### Cards / Containers

当前记忆列表是单列行式布局：透明底、底部分隔线、直角与足够纵向空间（最小高度 120px）。悬停出现较浅蓝色底。标题、摘要、主题标签和辅助信息各自有层次，摘要与长路径允许折行。

阅读来源区以顶部分隔线与留白组织，不在现有阅读栏内再叠放厚重卡片。空状态保留年轮图形、明确说明和下一步操作。

### Memory Tree / Relation Map

目录树继续支持主题与根节点展开/收起，记忆节点打开详情。分类使用实线；选中后出现的共用原话关系使用金色虚线，同时保留页面文字解释。节点可通过 Tab 聚焦，通过 Enter 或空格激活；展开后代码尝试保留焦点。

当前默认关系图使用带标题的主题矩形，身份独立归入“伙伴身份”。主题标题可点击或用键盘筛选，节点打开当前内容及原话。矩形只说明成员归属；只有当前页中两个端点都可读、明确提供的共用原话关系才画虚线，不按同主题推造关系。图例说明“蓝：经历、金：身份、大小：字数、虚线：共用原话、框：主题”。节点半径随字数变化且有上限（23px），不是重要性或可信度评分。

关系图提供节点拖动、空白平移、滚轮缩放和“放大／缩小／适合窗口”。目录树仍以 Ctrl 加滚轮缩放。当前图的数据集合不变时，选中只更新外环、邻居描边与线条强调，保留视口；搜索、主题或分页形成新集合时重新布局。列表入口始终可用。旁路入口不等于已经完成辅助技术验收。

目录树枝条出现动画为（240ms ease-out），详情进入为（180ms ease-out），详情横向移动距离（8px）。关系图在进入和拖动后进行最多 90 个动画帧的有界位置收敛，结束后停止；这不是固定时长或持续漂浮。减少动态效果时同步完成 60 次布局迭代，并关闭过渡、动画与顺滑滚动。选中相关线条变化使用（160ms）过渡。上述是源码行为，不能代替动态核验结论。

### Current Content / History / Changes

当前内容与原话、变化记录共用阅读栏。选中记忆后，历史限定为该路径；“全部记忆的历史”明确恢复全库范围。日期筛选可与该范围叠加，“显示全部”清除日期筛选而不取消当前记忆范围。全局活动日历与单条历史是不同维度：日历统计已载入的全部可读变化，明确显示覆盖未补全的状态，不能把空格理解为没有发生过变化。

变化记录显示实际发布次数、版本创建时间与本地 Git 标识。每次变化提供逐行新增／移除、行号与正负号；较长的未变化范围折叠并可展开，另可预览变更前、该版本的完整内容与当时原话。标题入口回到当前记忆与原话，历史全文不会冒充当前内容。超长文本的对照采用明确标注的整篇替换，不伪装为精确最小差异。版本列表分批读取；“补全活动统计”有每次最多补入 60 个版本的界限，并提示仍可继续读取。查看与筛选本身不发布记忆。

侧车中的组件片段提取这些外观与 CSS 状态，并使用独立前缀和变量回退；它们只是无业务逻辑的独立样例，不等同于可调用真实记忆数据的界面。侧车的八阶 OKLCH 色带从现有色值计算，仅供面板比较；项目尚未定义这些色阶，它们不是新增的运行时颜色规范。

## Do's and Don'ts

### Do:

- **Do** 沿用深蓝、中文系统字体与有出处的记忆意象。
- **Do** 用文字、线型和可访问状态共同说明关系、焦点与选择。
- **Do** 保留列表入口、键盘操作和减少动态效果规则。
- **Do** 先复用现有细线、色层、圆角和间距，再决定是否需要新样式。
- **Do** 在 ENGCORE 实际容器中核验窄屏、中文字体、缩放与来源阅读。
- **Do** 复用九个主要入口的导航与表单基样式；保留各页为任务服务的布局。
- **Do** 区分主题归属、共用原话关系、当前内容和历史范围，并用文字说明统计覆盖。

### Don't:

- **Don't** 因为变量名叫 mint 就把用户确认的浅蓝改成绿色。
- **Don't** 让装饰动画持续运行，或忽略减少动态效果偏好。
- **Don't** 把颜色、树枝或“原话可核对”标签单独当成事实可信度证明。
- **Don't** 把 R8 对 F1–F3 的 `ship` 结论扩大为整页批准、Letta 全功能对等、全部动态验证或 ENGCORE 部署验收。
- **Don't** 根据同主题生成关系边，或将节点大小、颜色与历史活动当成事实可信度。
