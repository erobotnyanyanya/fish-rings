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
---

# Design System: 鱼的年轮

## Overview

**Creative North Star: "鱼的年轮"**

深蓝是用户已确认的品牌底色，也承接与 DeepSeek 的关联。年轮、枝条和有出处的记忆沿用产品已有名称与实现；这里没有新增品牌命名。界面使用中文系统字体和直白的动作词，帮助不熟悉电脑操作的人辨认入口、状态和结果。

这是一份从当前本地源码提取的设计记录。以记忆树页面加载的 `visual.css` 与随后加载的 `memory-garden.css` 的层叠结果为依据，结合 `memory.html`、`memory-map.js` 和 `PRODUCT.md`。前置区保存当前记忆树主题的规范值；旧页面仍使用基础样式，不据此宣称它们已经统一。具体页面任务和布局策略见 [记忆插件界面](docs/MEMORY-SURFACE-P0-09.md)。

本轮未获图形浏览器 origin 的自动批准，因此只做源码提取，没有访问或绕过该限制，也没有取得渲染验收结论。记录用于本地版准备；2026-11-18 的 ENGCORE 核验仍需检查实际字体、尺寸、缩放、交互和插件容器。本文不表示已经通过视觉发布验收。

**Key Characteristics:**

- 深蓝底色、浅蓝操作提示，来源信息用暖金强调。
- 通过细分隔线与明度差组织层次，当前实现不使用投影。
- 中文名称、明确文字状态、图形与列表并存。
- 动效短暂且由操作触发，尊重减少动态效果偏好。

## Colors

颜色以海底深蓝为基础，浅蓝帮助定位可操作内容，暖金提醒用户核对来处。前置区保留现有 CSS 变量名；历史名称 `mint` 当前实际是浅蓝，不能按变量名改回薄荷绿。

### Primary

- **记忆浅蓝（mint）**：链接、操作提示及关联的浅蓝强调；与深蓝底形成易辨认的前景。
- **操作蓝（button-primary-bg）**：主要动作的实色填充。
- **交互蓝（button-hover-bg / button-selected-bg）**：分别表示悬停和选中；选中同时保留文字与可访问状态。
- **焦点浅蓝（focus）**：键盘焦点轮廓，不能用悬停状态替代。

### Secondary

- **来源金（gold）**：原话标记、来源关联线及部分文字状态。颜色本身不等同于“正确”或“成功”，必须结合标签阅读。

### Neutral

- **海底蓝（bg）**：页面背景。
- **面板蓝（panel）**、**柔和蓝（soft）**：现有主题变量中的容器与柔和色层；当前树页面不要求每处都使用。
- **线条蓝（line）**：功能区之间的边界和列表分隔。
- **正文白（text）**、**次级蓝灰（muted）**：分别承载主要信息和辅助说明。
- **控件底色（button-bg / input-bg）**、**画布深蓝（canvas-bg）**：以轻微明度差区分可操作区域和绘图区。
- **当前导航蓝（nav-current-bg）**：当前页面入口的背景。白色（white）用于主要按钮文字。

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

正文按源内容保留换行，长内容允许折行。树节点超过当前标签上限时显示省略号，完整名称保留在 SVG 标题与可访问名称中；详情仍需承载完整内容。

**The 中文操作词 Rule.** 面向使用者的入口说清楚动作，例如“找回记忆”“放大”“适合窗口”；内部实现名不充当操作名称。

## Layout

当前记录的首个具体落点是记忆树页面。宽屏页面使用侧边导航、主题列、画布与阅读栏；这是该页面的空间安排，不是所有页面必须套用的模板。

- 默认导航宽度（180px）；主内容内距为上下左右分配的局部值（28px 28px 18px）。
- 工作区为主题列（180px）、可伸缩画布（最小 300px）与阅读栏（300px），最小高度（640px）。画布框默认高度由前置区定义。
- 大屏（至少 1650px）调整为主题列（210px）、画布（最小 500px）与阅读栏（350px），画布高度（650px）。
- 中等宽度（不超过 1200px）把阅读栏移到下方，阅读内容与最近变化分为两列；主题列（150px）、画布最小宽度（260px），画布高度（460px）。
- 基础样式在不超过 900px 时已经把外层壳体改为上下排列，导航横向展示；这是实际层叠行为。
- 不超过 800px 时，主题按钮换为可折行横排，工作区与阅读栏改为单列，画布高度（430px），搜索输入占据整行。导航仍可横向滚动。

间距前置区只提取已有的重复节奏；组件专属内距保留在对应组件条目。树图横向深度间隔（214px），叶节点纵向间隔（66px），节点交互矩形（190px × 50px）是该图的现有算法参数，不能据此保证任意窗口尺寸下都无拥挤。

源代码当前标题、列宽与动效时长和页面 brief 的早期描述有差异：本文按实现提取，不把 brief 的拟定尺寸伪装成已实现值。布局、长中文内容和缩放后的点击范围仍待渲染核验。

## Elevation & Depth

当前记忆树界面不使用 `box-shadow`。深度由相邻深蓝色块、细边框、分隔线和节点的圆环建立；阅读栏与列表保持平面。树上的根节点用同心细环呼应年轮，选中和键盘焦点则以底色与轮廓加强识别。

**The 平面层次 Rule.** 延续已实现的色层和细线来组织层次；没有新的设计决定时，不额外为每个区域添加悬浮投影。

## Shapes

按钮采用温和圆角，输入框保留基础样式的略大圆角；画布再放宽一级。列表行保持直边，使用底部分隔线，不把每一条记忆包成独立圆角卡片。图形节点是小圆点，根节点配同心圆环；命中区域使用带圆角的矩形，帮助视觉标记与实际点击范围分工。

具体圆角值由前置区负责。边框通常为细线（1px）；节点和焦点使用其组件自己的描边。禁止将这里的“无投影”和“列表直边”误推广为尚未设计的弹窗等全部页面类型。

## Components

### Buttons

常规按钮保持可辨认的深蓝填充和细边框。主要按钮使用操作蓝和白色文字；基础高度通过最小值约束（40px），而非固定高度。视图切换与画布控制为较紧凑的局部控件（最小高度 34px）。

悬停改变底色；选中通过 `aria-pressed` 对应背景和边框；禁用仍保留基础样式的半透明（0.5）。焦点轮廓为外移的细线（2px，外移 4px）。普通按钮和链接的颜色变化继承基础过渡（140ms）。

### Inputs / Fields

搜索输入使用深色底、细描边、内距与圆角。当前搜索高度在前置区记录；输入的占位文字不能替代标签，页面提供独立标签。光标为记忆浅蓝，聚焦使用统一可见轮廓。长文本与输入状态的实际可用性仍需在宿主中核验。

### Navigation

导航用中文短语表示功能，当前入口具有背景高亮和 `aria-current="page"`。默认文字较柔和；悬停保留下划线提示。窄窗口按基础响应式规则变为可横向滚动的导航，不隐藏主要入口。

### Chips / Tags

阅读栏“原话可核对”是轻量文字标记，使用来源金，没有实体胶囊背景。记忆列表标签沿用该色彩语义。它们不能单独证明内容已经验证，仍以详情中的实际来源为准。

### Cards / Containers

当前记忆列表是单列行式布局：透明底、底部分隔线、直角与足够纵向空间（最小高度 120px）。悬停出现较浅蓝色底。标题、摘要、主题标签和辅助信息各自有层次，摘要与长路径允许折行。

阅读来源区以顶部分隔线与留白组织，不在现有阅读栏内再叠放厚重卡片。空状态保留年轮图形、明确说明和下一步操作。

### Memory Tree

主题与根节点支持展开/收起，记忆节点打开详情。分类使用实线；选中后出现的共用原话关系使用金色虚线，同时保留页面文字解释。节点可通过 Tab 聚焦，通过 Enter 或空格激活；展开后代码尝试保留焦点。

图形提供“放大”“缩小”“适合窗口”按钮、空白拖动和平移视图；Ctrl 加滚轮也可缩放。列表入口作为另一种浏览方式保留。旁路入口不等于已经完成辅助技术验收。

当前枝条出现动画为（240ms ease-out），详情进入为（180ms ease-out），详情横向移动距离（8px）。这些是源码实际值，页面 brief 先前写的统一（220ms）尚未体现在全部实现中。没有持续漂浮动画；减少动态效果时关闭动画、过渡和顺滑滚动。

侧车中的组件片段提取这些外观与 CSS 状态，并使用独立前缀和变量回退；它们只是无业务逻辑的独立样例，不等同于可调用真实记忆数据的界面。侧车的八阶 OKLCH 色带从现有色值计算，仅供面板比较；项目尚未定义这些色阶，它们不是新增的运行时颜色规范。

## Do's and Don'ts

### Do:

- **Do** 沿用深蓝、中文系统字体与有出处的记忆意象。
- **Do** 用文字、线型和可访问状态共同说明关系、焦点与选择。
- **Do** 保留列表入口、键盘操作和减少动态效果规则。
- **Do** 先复用现有细线、色层、圆角和间距，再决定是否需要新样式。
- **Do** 在 ENGCORE 实际容器中核验窄屏、中文字体、缩放与来源阅读。

### Don't:

- **Don't** 因为变量名叫 mint 就把用户确认的浅蓝改成绿色。
- **Don't** 让装饰动画持续运行，或忽略减少动态效果偏好。
- **Don't** 把颜色、树枝或“原话可核对”标签单独当成事实可信度证明。
- **Don't** 把本次源码提取说成渲染验收，也不要宣称旧页面已全部统一。
